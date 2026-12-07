// Export the public, chain-derived state of the local store to data/public-snapshot.json for the static deployment.
// Contains no keys and no tokens: cards, resolutions, price samples, stats and public config only.
const fs = require("fs");
const path = require("path");
const C = require("../lib/chain.cjs");
const store = require("../lib/store.cjs");
const cards = require("../bot/cards.cjs");
const { computeStats } = require("./stats.cjs");

async function main() {
  const all = store.listCards();
  const resolutions = {}, samples = {};
  for (const c of all) {
    const rs = store.getResolution(c.pubkey);
    if (rs) resolutions[c.pubkey] = { descriptor: rs.descriptor, side: rs.side, proof: rs.proof, txs: rs.txs, resolvedAt: rs.resolvedAt };
    for (const k of new Set([c.pubkey, c.market].filter(Boolean))) {
      const s = store.samples(k, 0);
      if (s.length) samples[k] = s.slice(-300);
    }
  }
  let keeper = process.env.KEEPER_PUBKEY || "";
  if (!keeper) { try { keeper = C.loadKeeper().publicKey.toBase58(); } catch {} }
  const stats = await computeStats({ maxAgeMs: 0 });
  const snap = {
    cards: all.map(cards.toApiCard), resolutions, samples, stats, statsCache: require("./stats.cjs").loadCache(),
    config: { programId: C.PROGRAM_ID.toBase58(), usdcMint: C.USDC_MINT.toBase58(), rpcUrl: "https://api.devnet.solana.com", faucetUrl: C.FAUCET_URL, cluster: "devnet", keeper },
    exportedAt: new Date().toISOString(),
  };
  const out = path.join(__dirname, "..", "data", "public-snapshot.json");
  fs.writeFileSync(out, JSON.stringify(snap, null, 1) + "\n");
  console.log("snapshot:", snap.cards.length, "cards,", Object.keys(resolutions).length, "resolutions,", Object.keys(samples).length, "sample series ->", out);
}
main().then(() => process.exit(0), (e) => { console.error(e.stack || e); process.exit(1); });
