// Live traction numbers: starts from the snapshot's parsed-transaction cache and reads everything newer from devnet,
// so every figure is recomputed from chain at request time. Falls back to the keeper-published snapshot if devnet is unreachable.
const { Connection } = require("@solana/web3.js");
const { snapshot, json } = require("./_lib.js");
const core = require("../lib/stats-core.cjs");

const RPCS = [process.env.RPC_URL, "https://solana-devnet.api.onfinality.io/public", "https://api.devnet.solana.com"].filter(Boolean);
let memo = null;

async function live(s) {
  const addrs = [...new Set(s.cards.flatMap((c) => [c.pubkey, c.market]).filter(Boolean))];
  let last;
  for (const url of [...RPCS, ...RPCS]) {
    try {
      const cache = JSON.parse(JSON.stringify(s.statsCache || { txs: {}, addr: {} }));
      return await core.compute({ conn: new Connection(url, { commitment: "confirmed", disableRetryOnRateLimit: true }), addrs, cache, team: new Set(s.stats.teamWallets), workers: 4, pause: 0 });
    } catch (e) { last = e; }
  }
  throw last;
}

module.exports = async (req, res) => {
  const s = snapshot();
  if (memo && Date.now() - memo.at < 60000) return json(res, 200, memo.value);
  let value;
  try { value = { ...(await Promise.race([live(s), new Promise((_, no) => setTimeout(() => no(new Error("devnet read over budget")), 20000))])), source: "chain" }; }
  catch { value = { ...s.stats, source: "snapshot", snapshotAt: s.exportedAt }; }
  memo = { at: Date.now(), value };
  res.setHeader("cache-control", "public, s-maxage=60, stale-while-revalidate=120");
  json(res, 200, value);
};
