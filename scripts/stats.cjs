#!/usr/bin/env node
// On-chain traction numbers for /api/stats, recomputed from chain history. CLI prints JSON.
//
// Method: for every market and bet vault in the store, list all signatures that touch the account
// (getSignaturesForAddress, paginated), fetch each successful transaction once (getParsedTransactions),
// and decode every top-level instruction addressed to the pm-AMM program with the program's own Anchor
// coder. Instruction names counted: swap, betCommit, depositLiquidity. The acting wallet is the fee payer.
//   commits   = betCommit instructions by non-team wallets
//   swaps     = swap instructions by non-team wallets
//   wallets   = unique non-team fee payers across swap, betCommit and depositLiquidity
//   volumeUsdc= USDC leg of each swap: buys (usdcToYes/usdcToNo) use the amountIn argument, sells
//               (yesToUsdc/noToUsdc) use the signer's USDC token-balance increase in that transaction
//               (net of the 2% fee); yesToNo / noToYes swaps have no USDC leg
//   feesUsdc  = 2% of buy-leg volume (the program charges the swap fee on the USDC input of a buy)
// Team wallets (the keeper, every pubkey in .keys/*.json, and TEAM_WALLETS from the environment) are
// excluded from every figure and listed in the output. Parsed transactions are immutable, so they are cached
// on disk next to the database and each run only fetches signatures it has not seen.
const fs = require("fs");
const path = require("path");
const { PublicKey, Keypair } = require("@solana/web3.js");
const C = require("../lib/chain.cjs");
const store = require("../lib/store.cjs");

const PROGRAM = C.PROGRAM_ID.toBase58(), USDC = C.USDC_MINT.toBase58();
const CACHE_FILE = path.join(path.dirname(process.env.PINKY_DB || path.join(__dirname, "..", "data", "pinky.sqlite")), "stats-cache.json");
const FEE_BPS = 200;
const sleep = C.sleep;

function teamWallets() {
  const set = new Set();
  try { set.add(require("../lib/markets.cjs").keeperKeypair().publicKey.toBase58()); } catch {}
  const dir = path.join(__dirname, "..", ".keys");
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith(".json")) continue;
      try { set.add(Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")))).publicKey.toBase58()); } catch {}
    }
  }
  try { // data/team-wallets.txt: committed list of test wallets (public keys)
    for (const line of fs.readFileSync(path.join(__dirname, "..", "data", "team-wallets.txt"), "utf8").split("\n")) {
      const k = line.trim(); if (k && !k.startsWith("#")) set.add(new PublicKey(k).toBase58());
    }
  } catch (e) { if (e.code !== "ENOENT") throw e; }
  for (const k of String(process.env.TEAM_WALLETS || "").split(",").map((s) => s.trim()).filter(Boolean)) set.add(new PublicKey(k).toBase58());
  return [...set];
}

function loadCache() {
  try { return JSON.parse(fs.readFileSync(CACHE_FILE, "utf8")); } catch { return { txs: {}, addr: {} }; }
}
function saveCache(c) {
  fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
  fs.writeFileSync(CACHE_FILE + ".tmp", JSON.stringify(c));
  fs.renameSync(CACHE_FILE + ".tmp", CACHE_FILE);
}

/** Newest-first signatures for an address; only the ones newer than the cached head are fetched. */
async function signaturesFor(address, cache) {
  const known = cache.addr[address] || [];
  const fresh = [];
  let before;
  for (;;) {
    const page = await C.retry("sigs", () => C.connection.getSignaturesForAddress(new PublicKey(address), { limit: 1000, before, until: known[0] }, "confirmed"), 12);
    for (const s of page) if (!s.err) fresh.push(s.signature);
    if (page.length < 1000) break;
    before = page[page.length - 1].signature;
    await sleep(300);
  }
  cache.addr[address] = fresh.concat(known);
  return cache.addr[address];
}

/** Interesting events of one parsed transaction (empty array when it holds none). */
function eventsOf(tx, coder) {
  if (!tx || !tx.meta || tx.meta.err) return [];
  const keys = tx.transaction.message.accountKeys;
  const wallet = keys[0].pubkey.toBase58();
  const out = [];
  for (const ix of tx.transaction.message.instructions) {
    if (!ix.programId || ix.programId.toBase58() !== PROGRAM || !ix.data) continue;
    let dec;
    try { dec = coder.decode(ix.data, "base58"); } catch { continue; }
    if (!dec) continue;
    if (dec.name === "betCommit") out.push({ w: wallet, k: "commit" });
    else if (dec.name === "depositLiquidity") out.push({ w: wallet, k: "deposit" });
    else if (dec.name === "swap") {
      const dir = Object.keys(dec.data.direction)[0];
      const ev = { w: wallet, k: "swap", dir };
      if (dir === "usdcToYes" || dir === "usdcToNo") ev.buyMicro = Number(dec.data.amountIn.toString());
      else if (dir === "yesToUsdc" || dir === "noToUsdc") {
        const bal = (arr) => (arr || []).filter((b) => b.owner === wallet && b.mint === USDC).reduce((a, b) => a + Number(b.uiTokenAmount.amount), 0);
        ev.sellMicro = Math.max(0, bal(tx.meta.postTokenBalances) - bal(tx.meta.preTokenBalances));
      }
      out.push(ev);
    }
  }
  return out;
}

/** One call per transaction: the public RPC counts a JSON-RPC batch as many requests and rate-limits it. */
async function fetchTxs(sigs, cache, coder) {
  for (const s of sigs) {
    const tx = await C.retry("tx", () => C.connection.getParsedTransaction(s, { maxSupportedTransactionVersion: 0, commitment: "confirmed" }), 12);
    if (tx) cache.txs[s] = eventsOf(tx, coder);
    await sleep(350);
  }
}

let inflight = null, last = null;
/** Recompute from chain. Concurrent callers share one run; a result younger than maxAgeMs is reused. */
async function computeStats({ maxAgeMs = 30000, includeTeam = false } = {}) {
  if (last && !includeTeam && Date.now() - last.at < maxAgeMs) return last.value;
  if (!inflight) inflight = run(includeTeam).finally(() => { inflight = null; });
  const v = await inflight;
  if (!includeTeam) last = { at: Date.now(), value: v };
  return v;
}

async function run(includeTeam) {
  const coder = C.readClient().program.coder.instruction;
  const cache = loadCache();
  const cards = store.listCards();
  const addrs = [...new Set(cards.flatMap((c) => [c.pubkey, c.market]).filter(Boolean))];
  const sigs = new Set();
  for (const a of addrs) { for (const s of await signaturesFor(a, cache)) sigs.add(s); await sleep(200); }
  await fetchTxs([...sigs].filter((s) => !(s in cache.txs)), cache, coder);
  saveCache(cache);

  const team = new Set(teamWallets());
  const wallets = new Set();
  let commits = 0, swaps = 0, buyMicro = 0, sellMicro = 0, teamActions = 0;
  for (const s of sigs) {
    for (const e of cache.txs[s] || []) {
      if (!includeTeam && team.has(e.w)) { teamActions++; continue; }
      wallets.add(e.w);
      if (e.k === "commit") commits++;
      else if (e.k === "swap") { swaps++; buyMicro += e.buyMicro || 0; sellMicro += e.sellMicro || 0; }
    }
  }
  const slot = await C.retry("slot", () => C.connection.getSlot("confirmed"));
  const r2 = (x) => Math.round(x * 100) / 100;
  return {
    wallets: wallets.size, commits, swaps,
    volumeUsdc: r2((buyMicro + sellMicro) / 1e6),
    feesUsdc: r2((buyMicro * FEE_BPS) / 10000 / 1e6),
    teamWallets: [...team],
    computedFromChainAt: new Date().toISOString(),
    slot, accounts: addrs.length, transactions: sigs.size, teamActionsExcluded: teamActions,
  };
}

module.exports = { computeStats, teamWallets, eventsOf };

if (require.main === module) {
  computeStats({ maxAgeMs: 0 }).then((s) => { console.log(JSON.stringify(s, null, 2)); process.exit(0); }, (e) => { console.error(e.stack || e); process.exit(1); });
}
