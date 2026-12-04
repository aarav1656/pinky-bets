// Market creation and the shared card helpers used by the seed script, the bot and the keeper loop.
// House markets are created by the keeper wallet and shared by every group. Bet vaults are created on
// demand from "bet?" with the keeper as resolver, so the keeper alone can launch and resolve them.
const { PublicKey } = require("@solana/web3.js");
const C = require("./chain.cjs");
const store = require("./store.cjs");

const MIN_DURATION = 330; // on-chain minimum is strictly above 300 s
const nowS = () => Math.floor(Date.now() / 1000);

let _kp = null, _client = null;
function keeperKeypair() { return _kp || (_kp = C.loadKeeper()); }
function client() { return _client || (_client = C.makeClient(keeperKeypair())); }

const LABELS = { sports: "ESPN", oracle: "Pyth + Coinbase", hackathon: "Hackathon page", referee: "Referee" };
function sourceLabel(descriptor) {
  const l = LABELS[descriptor && descriptor.kind];
  if (!l) throw new Error("unknown descriptor kind " + (descriptor && descriptor.kind));
  return l;
}

/** Store row to the API card shape (camelCase). */
function cardOf(row) {
  if (!row) return null;
  return { pubkey: row.pubkey, kind: row.kind, market: row.market, name: row.name, descriptor: row.descriptor, endTs: row.end_ts, commitEndTs: row.commit_end_ts, status: row.status, winningSide: row.winning_side, chatId: row.chat_id, messageId: row.message_id, creatorTg: row.creator_tg, createTx: row.create_tx, createdAt: row.created_at };
}

function checkName(name) {
  const n = Buffer.byteLength(String(name), "utf8");
  if (n < 1 || n > 64) throw new Error("market name must be 1..64 bytes, got " + n + ": " + name);
}

/** Every market the keeper created, read from chain (authority filter keeps this far lighter than fetching all markets). */
async function keeperMarkets() {
  const kp = keeperKeypair();
  const rows = await C.retry("keeperMarkets", () => client().program.account.market.all([
    { dataSize: 443 },
    { memcmp: { offset: 8, bytes: kp.publicKey.toBase58() } },
  ]));
  return rows.map((r) => ({ pubkey: r.publicKey.toBase58(), name: C.nameOf(r.account), endTs: Number(r.account.endTs.toString()), resolved: r.account.resolved, account: r.account }));
}

/**
 * Create a house market on chain and record the card. Idempotent by name: a live keeper market with the
 * same name is adopted instead of created again, which also makes a retry after an ambiguous failure safe.
 */
async function createHouseMarket({ name, descriptor, endTs, seedBps, depositUsdc }) {
  checkName(name);
  sourceLabel(descriptor);
  if (descriptor.kind === "referee") throw new Error("house markets are never referee markets");
  if (!Number.isInteger(seedBps) || seedBps < 100 || seedBps > 9900) throw new Error("seedBps must be an integer 100..9900");
  const kp = keeperKeypair();
  const adopt = async () => {
    const hit = (await keeperMarkets()).find((m) => m.name === name && !m.resolved && m.endTs > nowS());
    if (!hit) return null;
    store.upsertCard({ pubkey: hit.pubkey, kind: "house", market: hit.pubkey, name, descriptor, endTs: hit.endTs, status: "open", createTx: null });
    return cardOf(store.getCard(hit.pubkey));
  };
  const existing = await adopt();
  if (existing) return existing;

  let r, lastErr;
  for (let attempt = 1; attempt <= 3 && !r; attempt++) {
    const dur = endTs - nowS();
    if (dur < MIN_DURATION) throw new Error("market would last " + dur + " s, need at least " + MIN_DURATION);
    try {
      r = await client().send.createMarket({ name, durationSecs: dur, initialPriceBps: seedBps, depositUsdc });
    } catch (e) {
      lastErr = e;
      if (!/429|Too Many Requests|fetch failed|ECONN|ETIMEDOUT|socket hang up|timed out|block height exceeded|Blockhash not found/i.test(String(e.message || e))) throw e;
      await C.sleep(4000 * attempt);
      const landed = await adopt(); // the failed send may still have landed
      if (landed) return landed;
    }
  }
  if (!r) throw lastErr;
  const market = new PublicKey(r.marketPda);
  const m = await C.retry("fetchMarket", () => client().fetchMarket(market));
  if (!m || !m.authority.equals(kp.publicKey)) throw new Error("created market " + r.marketPda + " not readable or not owned by the keeper");
  store.upsertCard({ pubkey: r.marketPda, kind: "house", market: r.marketPda, name, descriptor, endTs: Number(m.endTs.toString()), status: "open", createTx: r.signature });
  return cardOf(store.getCard(r.marketPda));
}

/** Create a bet vault (keeper is resolver) and record the card. marketEndTs is the market's end, commitEndTs the stake deadline. */
async function createBetVaultCard({ name, descriptor, commitEndTs, marketEndTs, minTotal = 2, lpBps = 5000, allowlist = [], voidGraceSecs = 86400, chatId, messageId, creatorTg }) {
  checkName(name);
  sourceLabel(descriptor);
  if (allowlist.length > 8) throw new Error("allowlist holds at most 8 keys");
  const kp = keeperKeypair();
  const now = nowS();
  const commitDurationSecs = commitEndTs - now;
  const marketDurationSecs = marketEndTs - commitEndTs;
  if (commitDurationSecs < 60) throw new Error("commit window must be at least 60 s, got " + commitDurationSecs);
  if (marketDurationSecs < MIN_DURATION) throw new Error("market must last at least " + MIN_DURATION + " s after commit end, got " + marketDurationSecs);
  const r = await C.retry("createBetVault", () => client().send.createBetVault({
    name, commitDurationSecs, marketDurationSecs, minTotal, lpBps, resolver: kp.publicKey,
    allowlist: allowlist.map((k) => new PublicKey(k)), voidGraceSecs,
  }));
  const v = await C.retry("fetchBetVault", () => client().fetchBetVault(new PublicKey(r.betVaultPda)));
  if (!v || !v.resolver.equals(kp.publicKey)) throw new Error("bet vault " + r.betVaultPda + " not readable or resolver is not the keeper");
  store.upsertCard({ pubkey: r.betVaultPda, kind: "bet", market: null, name, descriptor, endTs: Number(v.marketEndTs.toString()), commitEndTs: Number(v.commitEndTs.toString()), status: "open", chatId, messageId, creatorTg, createTx: r.signature });
  return cardOf(store.getCard(r.betVaultPda));
}

module.exports = {
  createHouseMarket, createBetVaultCard, sourceLabel, cardOf, keeperMarkets, keeperKeypair, client, MIN_DURATION,
  startKeeper: (opts) => require("../bot/keeper.cjs").startKeeper(opts),
  tick: (opts) => require("../bot/keeper.cjs").tick(opts),
};
