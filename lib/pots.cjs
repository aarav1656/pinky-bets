// Web path to a friend pot, no Telegram needed. One transaction, co-signed by two wallets:
//   initialize_bet_vault (pot host pays, keeper is resolver) + bet_commit (host) + bet_commit (visitor) + memo.
// The host takes the other side at the source's own odds, so the pot opens at a fair price. The visitor's burner signs
// last, so nothing is created or spent unless their stake goes in with it. The memo carries the settlement descriptor,
// authenticated with an HMAC of the host key: the chain is the store, read by the Vercel card list and the keeper alike.
const crypto = require("crypto");
const path = require("path");
const { Connection, Keypair, PublicKey, Transaction, TransactionInstruction, ComputeBudgetProgram } = require("@solana/web3.js");
const chain = require("./chain.cjs");
const S = require("./sources.cjs");
const { betName } = require("../bot/cards.cjs");

const MEMO = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const TAG = "pinky-pot ";
const MIN_STAKE = 5, MAX_STAKE = 20;
const MIN_LEAD = 900;        // a game needs at least 15 minutes before kickoff
const SOL_COMMIT = 300;      // a SOL pot takes stakes for 5 minutes, then trades
const DAY = 86400, PER_IP_DAY = 4, PER_WALLET_DAY = 3, GLOBAL_DAY = 15;
const RPCS = [...new Set([process.env.RPC_URL, "https://api.devnet.solana.com", "https://solana-devnet.api.onfinality.io/public"].filter(Boolean))];
const nowS = () => Math.floor(Date.now() / 1000);

class PotError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

let _host = null;
function host() {
  if (_host) return _host;
  if (process.env.POT_HOST_KEY) return (_host = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(Buffer.from(process.env.POT_HOST_KEY, "base64").toString("utf8")))));
  try { return (_host = chain.loadKeypair(path.join(__dirname, "..", ".keys", "pot-host.json"))); } catch { throw new PotError(503, "the pot host wallet is not configured"); }
}
const mac = (body) => crypto.createHmac("sha256", Buffer.from(host().secretKey)).update(body).digest("hex").slice(0, 16);

async function rpc(fn) {
  let last;
  for (const url of [...RPCS, ...RPCS]) {
    try { return await fn(new Connection(url, { commitment: "confirmed", disableRetryOnRateLimit: true })); }
    catch (e) { if (e instanceof PotError) throw e; last = e; await chain.sleep(500); }
  }
  throw last;
}

// ---------- settlement sources ----------
const clamp = (p) => Math.min(0.75, Math.max(0.25, p));
let srcCache = null;
async function games(now) {
  const days = [0, 1, 2].map((i) => S.ymd(new Date((now + i * DAY) * 1000)));
  const boards = await Promise.all(Object.keys(S.SPORTS).flatMap((lg) => days.map((d) => S.espnScoreboard(lg, d).catch(() => []))));
  const seen = new Set();
  return boards.flat().filter((e) => e.status === "STATUS_SCHEDULED" && !seen.has(e.eventId) && seen.add(e.eventId));
}
/** Games kicking off at least 15 minutes from now (home team is YES) and three SOL strikes around spot. */
async function sources() {
  const now = nowS();
  if (!srcCache || now - srcCache.at > 300) {
    const [events, spot, sigma] = await Promise.all([games(now), S.coinbaseSol().then((c) => c.price), S.coinbaseDailyStdev()]);
    srcCache = { at: now, events, spot, sigma };
  }
  const { events, spot, sigma } = srcCache;
  const endTs = Math.ceil((now + DAY) / 3600) * 3600;
  const mid = Math.round(spot);
  const sol = [mid - 2, mid, mid + 2].map((strike) => ({
    id: "sol:" + strike, descriptor: { kind: "oracle", strike, dir: "above", endTs },
    name: betName({ kind: "oracle", dir: "above", strike, endTs }), commitEndTs: now + SOL_COMMIT, marketEndTs: endTs,
    pYes: clamp(S.probAbove(spot, strike, sigma, (endTs - now) / DAY)),
  }));
  const sports = events
    .map((e) => ({ e, kickoff: Math.floor(Date.parse(e.date) / 1000), home: e.teams.find((t) => t.homeAway === "home") }))
    .filter((x) => x.home && x.kickoff - now >= MIN_LEAD)
    .sort((a, b) => (b.e.odds ? 1 : 0) - (a.e.odds ? 1 : 0) || a.kickoff - b.kickoff)
    .slice(0, 12)
    .sort((a, b) => a.kickoff - b.kickoff)
    .map(({ e, kickoff, home }) => ({
      id: "sp:" + e.league + ":" + e.eventId,
      descriptor: { kind: "sports", league: e.league, eventId: e.eventId, pickTeamId: home.id, pickName: home.short || home.name },
      name: betName({ kind: "sports", event: e, pickTeamId: home.id, pickName: home.short || home.name }),
      commitEndTs: kickoff, marketEndTs: kickoff + S.GAME_WINDOW[e.league],
      pYes: clamp(S.devig(e.odds, "home") ?? 0.5),
    }));
  return [...sports, ...sol];
}

/** What the host puts on the other side so the pot opens at pYes. */
function hostStake(stake, side, pYes) {
  const p = side === "yes" ? pYes : 1 - pYes;
  return Math.round((stake * (1 - p) / p) * 100) / 100;
}

// ---------- create ----------
/** Build the pot transaction, signed by the host and awaiting the visitor's signature. */
async function build(input, ip) {
  const { sourceId, side, stake, pubkey } = input || {};
  if (side !== "yes" && side !== "no") throw new PotError(400, "side must be yes or no");
  const amt = Number(stake);
  if (!(amt >= MIN_STAKE && amt <= MAX_STAKE) || Math.round(amt * 100) !== amt * 100) throw new PotError(400, "stake must be " + MIN_STAKE + " to " + MAX_STAKE + " mUSDC");
  let visitor;
  try { visitor = new PublicKey(String(pubkey)); if (!PublicKey.isOnCurve(visitor.toBytes())) throw new Error(); } catch { throw new PotError(400, "invalid pubkey"); }
  const h = host();
  if (visitor.equals(h.publicKey)) throw new PotError(400, "invalid pubkey");
  const src = (await sources()).find((s) => s.id === sourceId);
  if (!src) throw new PotError(409, "that line has closed, pick another one");
  const keeper = new PublicKey(process.env.KEEPER_PUBKEY || require("../data/public-snapshot.json").config.keeper);
  const other = hostStake(amt, side, src.pYes);
  const ih = crypto.createHash("sha256").update("pinky:" + ip).digest("hex").slice(0, 8);
  const wh = visitor.toBase58().slice(0, 8);

  return rpc(async (conn) => {
    const day = (await recent(conn)).filter((p) => p.at >= nowS() - DAY);
    if (day.length >= GLOBAL_DAY) throw new PotError(429, "today's pots are all taken, trade one on the home page");
    if (day.filter((p) => p.ip === ih).length >= PER_IP_DAY) throw new PotError(429, "this network opened " + PER_IP_DAY + " pots today");
    if (day.filter((p) => p.by === wh).length >= PER_WALLET_DAY) throw new PotError(429, "this wallet opened " + PER_WALLET_DAY + " pots today");
    const bal = await conn.getTokenAccountBalance(require("@solana/spl-token").getAssociatedTokenAddressSync(chain.USDC_MINT, visitor), "confirmed").catch(() => null);
    if (!bal || Number(bal.value.uiAmount) < amt) throw new PotError(412, "your wallet holds less than " + amt + " mUSDC, tap Get play money first");

    const client = chain.makeClient(h, conn);
    const vaultId = crypto.randomBytes(6).readUIntLE(0, 6);
    const vault = client.betVaultPda(vaultId);
    const now = nowS();
    const micro = (n) => Math.round(n * 1e6);
    const rec = { v: vault.toBase58(), n: src.name, d: src.descriptor, c: src.commitEndTs, e: src.marketEndTs, i: ih, b: wh, t: now };
    const body = JSON.stringify(rec);
    const tx = new Transaction().add(
      ComputeBudgetProgram.setComputeUnitLimit({ units: 400000 }),
      await client.ix.initializeBetVault({ authority: h.publicKey, vaultId, name: src.name, commitDurationSecs: src.commitEndTs - now, marketDurationSecs: src.marketEndTs - src.commitEndTs, minTotal: micro(2), lpBps: 5000, resolver: keeper, allowlist: [], voidGraceSecs: DAY }),
      await client.ix.betCommit({ signer: h.publicKey, betVault: vault, side: side === "yes" ? "no" : "yes", amount: micro(other) }),
      await client.ix.betCommit({ signer: visitor, betVault: vault, side, amount: micro(amt) }),
      new TransactionInstruction({ keys: [], programId: MEMO, data: Buffer.from(TAG + mac(body) + " " + body) }),
    );
    tx.feePayer = h.publicKey;
    tx.recentBlockhash = (await conn.getLatestBlockhash("confirmed")).blockhash;
    tx.partialSign(h);
    return { tx: tx.serialize({ requireAllSignatures: false }).toString("base64"), vault: vault.toBase58(), name: src.name, hostStake: other, commitEndTs: src.commitEndTs, marketEndTs: src.marketEndTs };
  });
}

// ---------- read back ----------
/** Authenticated pot memos from the host's recent transactions, newest first. */
async function recent(conn) {
  const sigs = await conn.getSignaturesForAddress(host().publicKey, { limit: 200 }, "confirmed");
  const out = new Map();
  for (const s of sigs) {
    const at = s.memo ? s.memo.indexOf(TAG) : -1;
    if (s.err || at < 0) continue;
    const rest = s.memo.slice(at + TAG.length), tag = rest.slice(0, 16), body = rest.slice(17);
    if (tag !== mac(body)) continue;
    const r = JSON.parse(body);
    out.set(r.v, { vault: r.v, name: r.n, descriptor: r.d, commitEndTs: r.c, endTs: r.e, ip: r.i, by: r.b, at: r.t, createTx: s.signature });
  }
  return [...out.values()];
}

/** Every web pot as an API card, with stakes and state read from its vault account. */
async function listPots() {
  return rpc(async (conn) => {
    const pots = await recent(conn);
    if (!pots.length) return [];
    const coder = chain.readClient(conn).program.coder.accounts;
    const infos = await conn.getMultipleAccountsInfo(pots.slice(0, 100).map((p) => new PublicKey(p.vault)), "confirmed");
    return infos.flatMap((info, i) => {
      if (!info) return [];
      const v = coder.decode("betVault", info.data), p = pots[i];
      const side = v.winningSide === 1 ? "yes" : v.winningSide === 2 ? "no" : null;
      return [{
        pubkey: p.vault, kind: "bet", market: v.launched ? v.market.toBase58() : null, name: p.name, descriptor: p.descriptor,
        endTs: Number(v.marketEndTs.toString()), commitEndTs: Number(v.commitEndTs.toString()),
        status: v.voided ? "void" : v.settled ? "resolved" : v.refunding ? "refund" : v.launched ? "launched" : "open",
        winningSide: v.settled ? side : null, chatId: null, messageId: null, creatorTg: null, createTx: p.createTx, createdAt: p.at,
        stakes: { yes: Number(v.yesTotal.toString()) / 1e6, no: Number(v.noTotal.toString()) / 1e6 },
      }];
    });
  });
}

/** HTTP surface shared by api/pots.js (Vercel) and bot/server.cjs. */
async function handle(method, body, ip) {
  if (method === "GET") return { minStake: MIN_STAKE, maxStake: MAX_STAKE, sources: await sources() };
  if (method === "POST") return build(body, ip);
  throw new PotError(405, "GET the lines or POST a pot");
}

module.exports = { handle, sources, build, listPots, hostStake, recent, host, PotError, MIN_STAKE, MAX_STAKE, MEMO };
