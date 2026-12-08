// Web pot end to end on real devnet, over HTTP, the way a browser does it: GET lines, POST a pot, sign as the visitor,
// then assert the vault on chain and the card list. BASE=https://pinky-lac.vercel.app (default) or a local server.
// POT_SOURCE picks the line (default: the first SOL strike, which launches 5 minutes later).
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const { Keypair, PublicKey, Transaction } = require("@solana/web3.js");
const c = require("../lib/chain.cjs");
const pots = require("../lib/pots.cjs");

const BASE = process.env.BASE || "https://pinky-lac.vercel.app";
const KEY = path.join(__dirname, "..", ".keys", "pot-visitor.json");
const http = async (p, body) => {
  const r = await fetch(BASE + p, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : undefined);
  return { status: r.status, body: await r.json() };
};

(async () => {
  // a memo anyone can write into the host's history must be ignored unless its HMAC checks out
  const forged = { getSignaturesForAddress: async () => [{ signature: "x", err: null, memo: "[90] pinky-pot 0000000000000000 {\"v\":\"x\",\"n\":\"forged\"}" }] };
  assert.deepStrictEqual(await pots.recent(forged), [], "forged memo was accepted");
  assert.strictEqual(pots.hostStake(10, "yes", 0.6), 6.67);
  assert.strictEqual(pots.hostStake(10, "no", 0.6), 15);
  console.log("PASS forged memo ignored, host stake math");

  if (!fs.existsSync(KEY)) fs.writeFileSync(KEY, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
  const visitor = c.loadKeypair(KEY), pubkey = visitor.publicKey.toBase58();
  if ((await c.usdcBalance(visitor.publicKey)) < 5 || (await c.solBalance(visitor.publicKey)) < 0.004) {
    const d = await fetch("https://pinky-lac.vercel.app/api/sponsor", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pubkey }) }).then((r) => r.json());
    console.log("drip", d.signature || d.error || d.note);
    await c.sleep(4000);
  }

  const lines = await http("/api/pots");
  assert.strictEqual(lines.status, 200, JSON.stringify(lines.body));
  const src = lines.body.sources.find((s) => (process.env.POT_SOURCE ? s.id === process.env.POT_SOURCE : s.id.startsWith("sol:")));
  assert.ok(src, "no matching line");
  assert.strictEqual((await http("/api/pots", { sourceId: src.id, side: "yes", stake: 4, pubkey })).status, 400, "stake under 5 accepted");
  assert.strictEqual((await http("/api/pots", { sourceId: "sp:nba:1", side: "yes", stake: 5, pubkey })).status, 409, "unknown line accepted");
  console.log("PASS stake under 5 and unknown line refused;", lines.body.sources.length, "lines");

  const made = await http("/api/pots", { sourceId: src.id, side: "yes", stake: 5, pubkey });
  assert.strictEqual(made.status, 200, JSON.stringify(made.body));
  const tx = Transaction.from(Buffer.from(made.body.tx, "base64"));
  tx.partialSign(visitor);
  const raw = tx.serialize();
  const sig = await c.retry("send", () => c.connection.sendRawTransaction(raw));
  for (let i = 0; ; i++) {
    const st = (await c.retry("status", () => c.connection.getSignatureStatuses([sig]))).value[0];
    if (st && st.err) throw new Error("pot tx failed " + JSON.stringify(st.err) + " " + sig);
    if (st && st.confirmationStatus !== "processed") break;
    assert.ok(i < 40, "pot tx never confirmed " + sig);
    await c.sleep(1500);
  }
  console.log("pot tx (create + both commits)", sig, "bytes", raw.length);

  const client = c.readClient(), vault = new PublicKey(made.body.vault);
  const v = await c.retry("vault", () => client.fetchBetVault(vault));
  const mine = await c.retry("pos", () => client.fetchBetPosition(vault, visitor.publicKey));
  const theirs = await c.retry("pos", () => client.fetchBetPosition(vault, pots.host().publicKey));
  assert.strictEqual(Number(mine.yesAmount), 5e6);
  assert.strictEqual(Number(theirs.noAmount), Math.round(made.body.hostStake * 1e6));
  assert.strictEqual(v.resolver.toBase58(), c.loadKeeper().publicKey.toBase58(), "keeper is not the resolver");
  const yes = Number(v.yesTotal) / 1e6, no = Number(v.noTotal) / 1e6;
  console.log("PASS vault", made.body.vault, "YES", yes, "NO", no, "opens at", (100 * yes / (yes + no)).toFixed(1) + "%", "launches", new Date(Number(v.commitEndTs) * 1000).toISOString());

  let card;
  for (let i = 0; i < 8 && !card; i++) { await c.sleep(i ? 6000 : 3000); card = (await http("/api/cards")).body.find((x) => x.pubkey === made.body.vault); }
  assert.ok(card, "pot is not in " + BASE + "/api/cards");
  assert.ok(card.stakes ? card.stakes.yes > 0 && card.stakes.no > 0 : true);
  console.log("PASS listed:", JSON.stringify({ name: card.name, status: card.status, stakes: card.stakes, source: card.descriptor.kind }));
  console.log(BASE + "/m/" + made.body.vault);
})().catch((e) => { console.error("FAIL", e.message); process.exit(1); });
