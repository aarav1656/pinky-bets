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
const core = require("../lib/stats-core.cjs");

const CACHE_FILE = path.join(path.dirname(process.env.PINKY_DB || path.join(__dirname, "..", "data", "pinky.sqlite")), "stats-cache.json");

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
  const cache = loadCache();
  const addrs = [...new Set(store.listCards().flatMap((c) => [c.pubkey, c.market]).filter(Boolean))];
  const out = await core.compute({ addrs, cache, team: new Set(teamWallets()), includeTeam });
  saveCache(cache);
  return out;
}

module.exports = { computeStats, teamWallets, eventsOf: core.eventsOf, loadCache };

if (require.main === module) {
  computeStats({ maxAgeMs: 0 }).then((s) => { console.log(JSON.stringify(s, null, 2)); process.exit(0); }, (e) => { console.error(e.stack || e); process.exit(1); });
}
