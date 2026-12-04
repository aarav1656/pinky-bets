const c = require("../lib/chain.cjs");
(async () => {
  const kp = c.loadKeeper();
  console.log("keeper", kp.publicKey.toBase58(), "SOL", await c.solBalance(kp.publicKey), "mUSDC", await c.usdcBalance(kp.publicKey));
  const client = c.makeClient(kp);
  const before = await c.solBalance(kp.publicKey);
  const r = await c.retry("create", () => client.send.createMarket({ name: "pinky probe market", durationSecs: 330, initialPriceBps: 5000, depositUsdc: 5 }));
  console.log(r, "cost SOL", before - (await c.solBalance(kp.publicKey)));
  const m = await client.fetchMarket(new c.anchor.web3.PublicKey(r.marketPda));
  console.log("price", c.marketPrice(m), c.nameOf(m));
})().catch((e) => { console.error(e.logs || e.message || e); process.exit(1); });
