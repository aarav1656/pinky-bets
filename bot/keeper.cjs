// Keeper loop (SPEC section 8). Every pass is idempotent: each step reads chain state first, so a restart
// converges from whatever point the previous run stopped at.
// Steps per tick: faucet top-up, launch bet vaults at commit end, price sampling, resolve + settle, LP residual claims.
const { PublicKey } = require("@solana/web3.js");
const C = require("../lib/chain.cjs");
const store = require("../lib/store.cjs");
const resolver = require("../lib/resolver.cjs");
const S = require("../lib/sources.cjs");
const M = require("../lib/markets.cjs");
const pots = require("../lib/pots.cjs");

const TICK_MS = 30000;
const SAMPLE_EVERY = 60;
const END_MARGIN = 5;            // seconds past on-chain end before the first resolve attempt
const LAUNCH_LEAD = 300;         // program requires marketEnd > now + 300 at launch
const REFEREE_DISPUTE_SECS = 7200;
const READ_GAP_MS = 60000;       // two ESPN reads at least this far apart must agree
const nowS = () => Math.floor(Date.now() / 1000);
const log = (...a) => console.log(new Date().toISOString(), "[keeper]", ...a);

const firstReads = new Map();    // pubkey -> ESPN read taken by the previous pass
let busy = false, lastSampleAt = 0, notifyFn = null;

async function notify(payload) {
  if (!notifyFn) return;
  try { await notifyFn(payload); } catch (e) { log("notify failed", payload.event, String(e.message || e)); }
}
const cardNow = (pubkey) => M.cardOf(store.getCard(pubkey));
const sideOf = (n) => (n === 1 ? "yes" : n === 2 ? "no" : null);
const big = (bn) => Number(bn.toString());
const pending = {
  get: (pk) => { const v = store.kvGet("keeper:pending:" + pk); return v ? JSON.parse(v) : null; },
  set: (pk, o) => store.kvSet("keeper:pending:" + pk, JSON.stringify(o)),
};

/** 1. Keep the keeper funded: faucet when mUSDC is below 300 (once per hour, 429 tolerated), airdrop fallback for SOL. */
async function faucetTopup() {
  const kp = M.keeperKeypair();
  const t = nowS();
  if (t - Number(store.kvGet("keeper:faucet_at") || 0) < 3600) return;
  const [usdc, sol] = [await C.usdcBalance(kp.publicKey), await C.solBalance(kp.publicKey)];
  if (usdc >= 300 && sol >= 0.05) return;
  store.kvSet("keeper:faucet_at", t);
  if (usdc < 300) {
    const r = await C.faucet(kp.publicKey);
    log("faucet", r.status, r.status === 200 ? "claimed " + r.amount + " mUSDC" : JSON.stringify(r).slice(0, 120));
  }
  if (sol < 0.05) {
    try { log("airdrop", await C.connection.requestAirdrop(kp.publicKey, 1e9)); } catch (e) { log("airdrop refused:", String(e.message || e).slice(0, 100)); }
  }
}

/** Pots started on the web live on chain until the keeper records them. */
async function adoptStep() {
  let n = 0;
  for (const p of await C.retry("listPots", () => pots.listPots())) {
    if (store.getCard(p.pubkey)) continue;
    store.upsertCard({ ...p, status: "open", market: null });
    log("adopted web pot", p.name, p.pubkey, "launches at", new Date(p.commitEndTs * 1000).toISOString());
    n++;
  }
  return n;
}

/** 2. Launch bet vaults whose commit window ended; mark refund when the vault can never launch. */
async function launchVault(card) {
  const client = M.client();
  const pk = new PublicKey(card.pubkey);
  const v = await C.retry("fetchBetVault", () => client.fetchBetVault(pk));
  if (!v) return log("vault account missing for", card.pubkey);
  if (v.launched) {
    store.setCard(card.pubkey, { status: "launched", market: v.market.toBase58() });
    log("vault already launched on chain", card.name, v.market.toBase58());
    return notify({ event: "launched", card: cardNow(card.pubkey) });
  }
  const t = nowS();
  const yes = big(v.yesTotal), no = big(v.noTotal), total = yes + no, bps = total ? (yes / total) * 10000 : 0;
  const marketEnd = big(v.marketEndTs);
  const refundReason = v.refunding ? "refunding" : total < big(v.minTotal) ? "below minTotal" : !yes || !no ? "one-sided" : bps < 100 || bps > 9900 ? "odds outside 1..99%" : t + LAUNCH_LEAD + 10 >= marketEnd ? "launch window closed" : null;
  if (refundReason) {
    store.setCard(card.pubkey, { status: "refund" });
    log("vault", card.name, "refund:", refundReason);
    return notify({ event: "refund", card: cardNow(card.pubkey), reason: refundReason });
  }
  const left = marketEnd - LAUNCH_LEAD - t;
  if (left < 120 && !store.kvGet("keeper:alert:" + card.pubkey)) {
    store.kvSet("keeper:alert:" + card.pubkey, t);
    await notify({ event: "alert", card: cardNow(card.pubkey), message: "launch window closes in " + left + " s and the vault has not launched" });
  }
  const r = await client.send.launchBetVault(pk);
  const after = await C.retry("fetchBetVault", () => client.fetchBetVault(pk));
  const mk = await C.retry("fetchMarket", () => client.fetchMarket(new PublicKey(r.marketPda)));
  if (!after.launched || !mk || !mk.authority.equals(pk)) throw new Error("launch post-condition failed for " + card.pubkey);
  store.setCard(card.pubkey, { status: "launched", market: r.marketPda });
  store.kvSet("keeper:tx:launch:" + card.pubkey, r.signature);
  log("launched", card.name, "market", r.marketPda, "priceBps", after.priceBps, "lpBps", after.effectiveLpBps, r.signature);
  await notify({ event: "launched", card: cardNow(card.pubkey), tx: r.signature });
}

async function launchStep() {
  for (const c of store.listCards()) {
    if (c.kind !== "bet" || c.status !== "open" || nowS() < c.commit_end_ts) continue;
    try { await launchVault(M.cardOf(c)); } catch (e) { log("launch error", c.name, String(e.message || e).slice(0, 200)); }
  }
}

/** 4. Price sampling every 60 s for every market that is still trading. */
async function sampleStep() {
  const t = nowS();
  if (t - lastSampleAt < SAMPLE_EVERY) return 0;
  lastSampleAt = t;
  const markets = store.listCards().filter((c) => c.market && t < c.end_ts && ((c.kind === "house" && c.status === "open") || (c.kind === "bet" && c.status === "launched"))).map((c) => c.market);
  let n = 0;
  for (let i = 0; i < markets.length; i += 90) {
    const chunk = markets.slice(i, i + 90);
    const infos = await C.retry("sample", () => C.connection.getMultipleAccountsInfo(chunk.map((k) => new PublicKey(k))));
    infos.forEach((info, j) => {
      if (!info) return;
      const m = M.client().program.coder.accounts.decode("market", info.data);
      if (m.resolved || t >= big(m.endTs)) return;
      store.addSample(chunk[j], t, C.marketPrice(m, t));
      n++;
    });
  }
  return n;
}

/** Decide the outcome of one card from its source. Returns {ready, side?, void?, proof}. */
async function decide(card) {
  const d = card.descriptor, t = nowS();
  if (d.kind === "referee") {
    const tapped = store.kvGet("referee:" + card.pubkey), at = Number(store.kvGet("referee_at:" + card.pubkey) || 0);
    if (!tapped || !at) return { ready: false };
    if (t < at + REFEREE_DISPUTE_SECS) return { ready: false, waiting: "dispute window open until " + (at + REFEREE_DISPUTE_SECS) };
    const side = /^\s*y/i.test(tapped) ? "yes" : /^\s*n/i.test(tapped) ? "no" : null;
    if (!side) return { ready: false, waiting: "unreadable referee tap " + tapped };
    return { ready: true, side, proof: { source: "referee", referee: d.referee, refereeName: d.refereeName, tappedSide: side, tappedAt: at, disputeWindowSecs: REFEREE_DISPUTE_SECS } };
  }
  if (d.kind !== "sports") return resolver.resolve(d);

  // sports: never from one read. The first read is cached across passes, the second must come >= 60 s later and agree.
  let fr = firstReads.get(card.pubkey);
  if (!fr) {
    const s = await S.espnSummary(d.league, d.eventId);
    const o = S.sportsOutcome(s, d.pickTeamId);
    if (o.void && /SUSPENDED/.test(o.reason)) return { ready: false, waiting: o.reason }; // suspended games resume
    if (!o.final && !o.void) return { ready: false, waiting: s.status };
    firstReads.set(card.pubkey, { read: { ...s, readAtMs: Date.now() } });
    return { ready: false, waiting: "first source read taken, confirming in " + READ_GAP_MS / 1000 + " s" };
  }
  if (Date.now() - fr.read.readAtMs < READ_GAP_MS) return { ready: false, waiting: "confirming read" };
  const o1 = S.sportsOutcome(fr.read, d.pickTeamId);
  if (o1.void) {
    const s2 = await S.espnSummary(d.league, d.eventId);
    if (s2.status !== fr.read.status) { firstReads.delete(card.pubkey); return { ready: false, waiting: "status changed " + s2.status }; }
    return { ready: true, void: true, proof: { url: s2.url, status: s2.status, reason: o1.reason, reads: 2, gapMs: Date.now() - fr.read.readAtMs } };
  }
  const r = await resolver.resolve(d, { firstRead: fr.read, minGapMs: READ_GAP_MS });
  if (!r.ready) firstReads.delete(card.pubkey);
  return r;
}

async function finalize(card, side, proof, txs, extra = {}) {
  store.saveResolution({ pubkey: card.pubkey, descriptor: card.descriptor, side, proof, txs });
  store.setCard(card.pubkey, { status: extra.status || "resolved", winning_side: side });
  firstReads.delete(card.pubkey);
  const done = cardNow(card.pubkey);
  log(done.status, card.name, side, JSON.stringify(txs));
  await notify({ event: extra.event || "resolved", card: done, resolution: store.getResolution(card.pubkey) });
}

const chainProof = { source: "chain", note: "resolved on chain by an earlier keeper run; side read from the account" };

/** 5a. House market: resolve after endTs from the source, then claim the keeper's LP residuals. */
async function resolveHouse(card) {
  const client = M.client(), kp = M.keeperKeypair(), pk = new PublicKey(card.pubkey);
  const m = await C.retry("fetchMarket", () => client.fetchMarket(pk));
  if (!m) return;
  if (!m.authority.equals(kp.publicKey)) return log("skip", card.name, "authority is not the keeper");
  const p = pending.get(card.pubkey) || {};
  if (m.resolved) return finalize(card, sideOf(m.winningSide), p.proof || chainProof, { resolve: p.resolveTx || null });
  if (nowS() < big(m.endTs) + END_MARGIN) return;
  const dec = await decide(card);
  if (!dec.ready) return dec.waiting && log("wait", card.name, dec.waiting);
  const side = dec.void ? "no" : dec.side;
  const proof = dec.void ? { ...dec.proof, voided: true, note: "game postponed or cancelled: house market resolves NO as stated on the card" } : dec.proof;
  pending.set(card.pubkey, { side, proof });
  const sig = await client.send.resolveMarket(pk, side);
  pending.set(card.pubkey, { side, proof, resolveTx: sig });
  const after = await C.retry("fetchMarket", () => client.fetchMarket(pk));
  if (!after.resolved || sideOf(after.winningSide) !== side) throw new Error("resolve post-condition failed for " + card.pubkey);
  await finalize(card, side, proof, { resolve: sig });
}

/** 5b. Bet vault: resolve (never on a sports void), settle, or void after the grace period. */
async function resolveBet(card) {
  const client = M.client(), kp = M.keeperKeypair(), pk = new PublicKey(card.pubkey);
  const v = await C.retry("fetchBetVault", () => client.fetchBetVault(pk));
  if (!v || !v.launched) return;
  if (!v.resolver.equals(kp.publicKey)) return log("skip", card.name, "resolver is not the keeper");
  const p = pending.get(card.pubkey) || {};
  if (v.voided) return finalize(card, null, { source: "chain", voided: true, note: "vault voided on chain, all stakes refunded pro-rata" }, { void: p.voidTx || null }, { status: "void", event: "void" });
  if (v.settled) return finalize(card, sideOf(v.winningSide), p.proof || chainProof, { resolve: p.resolveTx || null, settle: p.settleTx || null });
  const mk = await C.retry("fetchMarket", () => client.fetchMarket(v.market));
  const t = nowS(), marketEnd = big(v.marketEndTs);
  if (!mk.authority.equals(pk)) return log("skip", card.name, "market authority is not the vault");
  let side = p.side, proof = p.proof, resolveTx = p.resolveTx;
  if (!mk.resolved) {
    if (t < marketEnd + END_MARGIN) return;
    const dec = await decide(card);
    if (dec.ready && dec.void) log("source says postponed or cancelled, vault left for void:", card.name);
    if (!dec.ready || dec.void) {
      if (t >= marketEnd + big(v.voidGraceSecs)) return voidVault(card, pk, client);
      return dec.waiting && log("wait", card.name, dec.waiting);
    }
    side = dec.side; proof = dec.proof;
    pending.set(card.pubkey, { side, proof });
    resolveTx = await client.send.resolveBetVault(pk, side);
    pending.set(card.pubkey, { side, proof, resolveTx });
    await C.sleep(1500);
  } else {
    side = sideOf(mk.winningSide);
  }
  const settleTx = await C.retry("settle", () => client.send.settleBetVault(pk));
  const after = await C.retry("fetchBetVault", () => client.fetchBetVault(pk));
  if (!after.settled || sideOf(after.winningSide) !== side) throw new Error("settle post-condition failed for " + card.pubkey);
  pending.set(card.pubkey, { side, proof, resolveTx, settleTx });
  await finalize(card, side, proof || chainProof, { resolve: resolveTx || null, settle: settleTx });
}

async function voidVault(card, pk, client) {
  const sig = await client.send.voidBetVault(pk);
  const after = await C.retry("fetchBetVault", () => client.fetchBetVault(pk));
  if (!after.voided) throw new Error("void post-condition failed for " + card.pubkey);
  pending.set(card.pubkey, { voidTx: sig });
  await finalize(card, null, { source: "chain", voided: true, note: "no resolution within the grace period: vault voided, all stakes refunded pro-rata" }, { void: sig }, { status: "void", event: "void" });
}

async function resolveStep() {
  for (const c of store.listCards()) {
    const card = M.cardOf(c);
    const live = (card.kind === "house" && card.status === "open") || (card.kind === "bet" && card.status === "launched");
    if (!live || nowS() < card.endTs) continue;
    try { await (card.kind === "house" ? resolveHouse(card) : resolveBet(card)); } catch (e) { log("resolve error", card.name, String(e.message || e).slice(0, 240)); }
  }
}

/** 5c. After a house market resolves, collect the keeper's LP residuals and winning tokens (best effort, 3 tries). */
async function residualStep() {
  const client = M.client(), kp = M.keeperKeypair();
  for (const c of store.listCards()) {
    if (c.kind !== "house" || c.status !== "resolved") continue;
    const key = "keeper:lp:" + c.pubkey, tries = "keeper:lp_tries:" + c.pubkey;
    if (store.kvGet(key) || Number(store.kvGet(tries) || 0) >= 3) continue;
    store.kvSet(tries, Number(store.kvGet(tries) || 0) + 1);
    try {
      const pk = new PublicKey(c.pubkey);
      const m = await C.retry("fetchMarket", () => client.fetchMarket(pk));
      if (!m || !m.resolved || !m.authority.equals(kp.publicKey)) continue;
      const a = await client.send.claimLpResiduals(pk);
      let b = null;
      try { b = await client.send.claimWinnings(pk); } catch (e) { log("claimWinnings skipped", c.name, String(e.message || e).slice(0, 100)); }
      store.kvSet(key, JSON.stringify({ residuals: a, winnings: b }));
      log("lp residuals claimed", c.name, a);
    } catch (e) { log("lp residuals failed", c.name, String(e.message || e).slice(0, 160)); }
  }
}

/** One pass. Safe to call concurrently: an overlapping call returns immediately. */
async function tick(opts = {}) {
  if (opts.notify) notifyFn = opts.notify;
  if (busy) return { skipped: true };
  busy = true;
  const out = {};
  try {
    for (const [name, fn] of [["faucet", faucetTopup], ["adopt", adoptStep], ["launch", launchStep], ["sample", sampleStep], ["resolve", resolveStep], ["residuals", residualStep]]) {
      try { out[name] = await fn(); } catch (e) { out[name] = "error: " + String(e.message || e).slice(0, 160); log(name, "step failed", out[name]); }
    }
  } finally { busy = false; }
  return out;
}

function startKeeper({ notify: n, intervalMs = TICK_MS } = {}) {
  notifyFn = n || null;
  log("keeper", M.keeperKeypair().publicKey.toBase58(), "every", intervalMs / 1000, "s");
  tick();
  const h = setInterval(() => tick(), intervalMs);
  return { stop: () => clearInterval(h) };
}

module.exports = { tick, startKeeper };

if (require.main === module) {
  startKeeper({ notify: (p) => log("notify", p.event, p.card && p.card.name) });
}
