// Stale-accrual swap case. The program accrues LP yield before it prices a swap, so on a market last touched minutes ago
// a quote from the stored reserves overshoots what the program pays. This swaps on such a market on devnet:
//  - precondition: the market's lastAccrualTs is at least 120 s old (otherwise the case proves nothing and fails),
//  - the legacy formula minOut must exceed the simulated output (proves the bug condition is present),
//  - the production path (simulated quote) must land on the first attempt and pay at least its minOut.
// E2E_LEGACY_QUOTE=1 sends the legacy formula minOut instead: the swap must revert with SlippageExceeded (red).
const fs = require("fs");
const path = require("path");
const { Keypair, PublicKey } = require("@solana/web3.js");
const c = require("../lib/chain.cjs");
const store = require("../lib/store.cjs");

const fail = (m) => { console.error("FAIL " + m); process.exit(1); };
const pass = (m) => console.log("PASS " + m);
const bal = async (client, mint, owner) => { const { getAssociatedTokenAddressSync, getAccount } = require("@solana/spl-token"); try { return Number((await getAccount(c.connection, getAssociatedTokenAddressSync(mint, owner))).amount); } catch { return 0; } };

(async () => {
  const carol = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(__dirname, "..", ".keys", "e2e-carol.json"), "utf8"))));
  const keeper = c.loadKeeper();
  const AMOUNT = 3_000_000;
  const open = store.listCards().filter((x) => x.kind === "house" && x.status === "open" && x.end_ts > Date.now() / 1000 + 900);
  if (!open.length) fail("no open house market in the store");
  const reader = c.readClient();
  let pick = null;
  for (const card of open) {
    const m = await c.retry("market", () => reader.fetchMarket(new PublicKey(card.market)));
    const age = Date.now() / 1000 - Number(m.lastAccrualTs.toString());
    if (!pick || age > pick.age) pick = { card, m, age };
  }
  if (pick.age < 120) fail("precondition: no open market has a last accrual older than 120 s (oldest " + Math.round(pick.age) + " s)");
  pass("market '" + pick.card.name + "' last accrued " + Math.round(pick.age) + " s ago");

  const have = await c.usdcBalance(carol.publicKey);
  if (have < 3.5) await c.retry("fund mUSDC", () => c.fund(keeper, carol.publicKey, 0, 10));
  if ((await c.solBalance(carol.publicKey)) < 0.008) await c.retry("fund SOL", () => c.fund(keeper, carol.publicKey, 0.008, 0));
  const client = c.makeClient(carol);
  const market = new PublicKey(pick.card.market);

  const simOut = await c.simulateBuy(client, carol.publicKey, market, "yes", AMOUNT);
  const legacyMin = c.minOutBuy(pick.m, "yes", AMOUNT, 0.01);
  console.log("simulated out " + simOut + ", legacy formula minOut " + legacyMin);
  if (!(legacyMin > simOut)) fail("legacy formula minOut does not exceed the simulated output: the stale-quote condition is absent, the case would not catch the bug");
  pass("legacy formula would revert (minOut " + legacyMin + " > program output " + simOut + ")");

  const before = await bal(client, client.yesMint(market), carol.publicKey);
  if (process.env.E2E_LEGACY_QUOTE === "1") {
    try { await client.send.swap(market, "usdcToYes", AMOUNT, legacyMin); fail("legacy-quote swap unexpectedly succeeded"); }
    catch (e) { const t = String(e.message) + JSON.stringify(e.logs || []); if (/Slippage/i.test(t)) { console.error("FAIL legacy quote reverted: SlippageExceeded (this is the red case)"); process.exit(1); } throw e; }
  }
  const r = await c.buy(client, carol.publicKey, market, "yes", AMOUNT, 0.01);
  const got = (await bal(client, client.yesMint(market), carol.publicKey)) - before;
  if (r.attempts !== 1) fail("swap needed " + r.attempts + " attempts");
  pass("swap landed on the first attempt https://solscan.io/tx/" + r.signature + "?cluster=devnet");
  if (got < Math.floor(r.quotedOut * 0.99)) fail("received " + got + " below minOut " + Math.floor(r.quotedOut * 0.99));
  if (Math.abs(got - r.quotedOut) / r.quotedOut > 0.01) fail("received " + got + " deviates >1% from simulated " + r.quotedOut);
  pass("received " + got + " YES micro-tokens vs simulated " + r.quotedOut);
  process.exit(0);
})().catch((e) => { console.error("FAIL", e.logs ? e.logs.join("\n") : (e.stack || e)); process.exit(1); });
