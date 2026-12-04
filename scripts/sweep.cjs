// Return leftover SOL from the persisted e2e wallets (.keys/e2e-*.json) to the keeper, leaving 0.002 in each.
const fs = require("fs"), path = require("path");
const { SystemProgram, Transaction, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const c = require("../lib/chain.cjs");
(async () => {
  const keeper = c.loadKeeper();
  for (const f of fs.readdirSync(path.join(__dirname, "..", ".keys")).filter((x) => /^e2e-.*\.json$/.test(x))) {
    const kp = c.loadKeypair(path.join(__dirname, "..", ".keys", f));
    const bal = await c.retry("bal", () => c.connection.getBalance(kp.publicKey));
    const send = bal - 0.002 * LAMPORTS_PER_SOL - 5000;
    if (send <= 0) { console.log(f, "nothing to sweep"); continue; }
    const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: keeper.publicKey, lamports: send }));
    tx.feePayer = kp.publicKey;
    const { blockhash } = await c.retry("bh", () => c.connection.getLatestBlockhash());
    tx.recentBlockhash = blockhash; tx.sign(kp);
    const sig = await c.retry("send", () => c.connection.sendRawTransaction(tx.serialize()));
    console.log(f, "swept", (send / LAMPORTS_PER_SOL).toFixed(4), sig);
  }
  console.log("keeper SOL", await c.solBalance(keeper.publicKey));
})().catch((e) => { console.error(e); process.exit(1); });
