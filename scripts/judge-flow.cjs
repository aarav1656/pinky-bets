// What a first-time visitor does, against the running server and live devnet:
// fresh wallet -> mUSDC -> gas sponsorship -> buy YES on a house market -> price moves.
// usage: node scripts/judge-flow.cjs [serverUrl] [marketNameSubstring]
const { Keypair, PublicKey } = require("@solana/web3.js");
const c = require("../lib/chain.cjs");
const base = process.argv[2] || "http://localhost:8787";
const want = process.argv[3] || "Lions beat";
const post = async (p, body) => { const r = await fetch(base + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const ok = (cond, msg) => { if (!cond) { console.error("FAIL " + msg); process.exit(1); } console.log("ok   " + msg); };
(async () => {
  const cards = await (await fetch(base + "/api/cards")).json();
  const card = cards.find((x) => x.kind === "house" && x.name.includes(want) && x.status === "open");
  ok(card, "server lists open house market '" + want + "'");
  const user = Keypair.generate();
  const fs = require("fs"), path = require("path"); // persisted under .keys/ so stats.cjs lists it as a team wallet
  fs.mkdirSync(path.join(__dirname, "..", ".keys"), { recursive: true });
  fs.writeFileSync(path.join(__dirname, "..", ".keys", "judge-flow-" + user.publicKey.toBase58().slice(0, 6) + ".json"), JSON.stringify([...user.secretKey]), { mode: 0o600 });
  const noMusdc = await post("/api/sponsor", { pubkey: user.publicKey.toBase58() });
  ok(noMusdc.status === 412, "sponsor refuses a wallet with no mUSDC (" + noMusdc.status + ")");
  const keeper = c.loadKeeper();
  await c.retry("fund", () => c.fund(keeper, user.publicKey, 0, 10)); // stands in for the faucet (its per-IP daily cap is 5)
  const sp = await post("/api/sponsor", { pubkey: user.publicKey.toBase58() });
  ok(sp.status === 200 && sp.body.sent > 0, "sponsor drips gas " + JSON.stringify(sp.body));
  const again = await post("/api/sponsor", { pubkey: user.publicKey.toBase58() });
  ok(again.status === 429, "second drip refused (" + again.status + ")");
  const client = c.makeClient(user);
  const market = new PublicKey(card.market);
  const m0 = await client.fetchMarket(market), p0 = c.marketPrice(m0);
  const sig = await c.retry("swap", () => client.send.swap(market, "usdcToYes", 5_000_000, c.minOutBuy(m0, "yes", 5_000_000, 0.02)));
  const m1 = await client.fetchMarket(market), p1 = c.marketPrice(m1);
  ok(p1 > p0, "buying YES moved the price " + p0.toFixed(4) + " -> " + p1.toFixed(4));
  console.log("swap tx https://solscan.io/tx/" + sig + "?cluster=devnet");
  console.log("user", user.publicKey.toBase58(), "SOL left", await c.solBalance(user.publicKey));
})().catch((e) => { console.error(e.logs || e.stack || e); process.exit(1); });
