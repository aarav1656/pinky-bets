// Card rendering on real card objects: descriptors from the live ESPN fixture, stakes from a real settled bet vault on devnet.
const os = require("os");
const path = require("path");
const fs = require("fs");
process.env.PINKY_DB = path.join(os.tmpdir(), "pinky-test-cards-" + process.pid + ".sqlite");
const assert = require("assert");
const { Keypair } = require("@solana/web3.js");
const store = require("../lib/store.cjs");
const chain = require("../lib/chain.cjs");
const C = require("../bot/cards.cjs");

const events = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "test", "fixtures", "espn-nfl-20261206.json"), "utf8")).events;
const lions = events.find((e) => e.eventId === "401873098");
const det = lions.teams.find((t) => t.abbr === "DET");
const kick = Math.floor(Date.parse(lions.date) / 1000);
const o = { botUsername: "pinkybet_bot", publicUrl: "https://pinky.example" };

(async () => {
  const pk = Keypair.generate().publicKey.toBase58();
  store.upsertCard({ pubkey: pk, kind: "bet", name: C.betName({ kind: "sports", event: lions, pickTeamId: det.id, pickName: det.name }), descriptor: { kind: "sports", league: "nfl", eventId: lions.eventId, pickTeamId: det.id, pickName: det.name }, endTs: kick + 9900, commitEndTs: kick, chatId: "-100", messageId: "5", creatorTg: "11" });
  let card = C.toApiCard(store.getCard(pk));
  assert.strictEqual(card.sourceLabel, "ESPN"); assert.strictEqual(card.commitEndTs, kick); assert.strictEqual(card.chatId, "-100");
  assert(/^Detroit Lions beat Atlanta Falcons Dec 6$/.test(card.name), card.name);

  // pull real stake numbers from the newest settled bet vault on devnet
  const all = await chain.retry("vaults", () => chain.readClient().fetchAllBetVaults());
  const real = all.map((x) => x.account || x).filter((a) => a.settled && a.launched && Number(a.commitCount) >= 2).pop();
  assert(real, "no settled vault on devnet to read");
  const view = { yesTotal: real.yesTotal.toString(), noTotal: real.noTotal.toString(), commitCount: Number(real.commitCount), yesNames: ["@alice"], noNames: ["@bob", "tg9"] };
  const yes = Number(view.yesTotal) / 1e6, no = Number(view.noTotal) / 1e6, pot = yes + no;

  // open: stake split, countdown, URL buttons into the Mini App
  let r = C.renderBetCard(card, view, { ...o, now: kick - 8100 });
  assert(r.text.includes("Detroit Lions beat Atlanta Falcons"));
  assert(r.text.includes("Source: ESPN"));
  assert(r.text.includes("Pot " + pot.toFixed(2) + " mUSDC, " + view.commitCount + " in"), r.text);
  assert(r.text.includes("YES " + yes.toFixed(2) + " (" + Math.round((yes / pot) * 100) + "%)"));
  assert(r.text.includes("Takers in for 2h 15m"), r.text);
  assert(r.text.includes("YES: @alice") && r.text.includes("NO: @bob, tg9"));
  const flat = r.keyboard.inline_keyboard.flat();
  assert.deepStrictEqual(flat.map((b) => b.text), ["Take YES", "Take NO"]);
  assert(flat.every((b) => b.url === "https://t.me/pinkybet_bot/app?startapp=" + pk));
  const bar = r.text.split("\n").find((l) => l.startsWith("YES \u2588") || l.startsWith("YES \u2591"));
  assert(bar && (bar.match(/\u2588/g) || []).length === Math.round((yes / pot) * 12), bar);

  assert.strictEqual((C.stakeBar(5, 3).match(/\u2588/g) || []).length, 8);

  // launched: price and score line
  store.setCard(pk, { status: "launched", market: Keypair.generate().publicKey.toBase58() });
  card = C.toApiCard(store.getCard(pk));
  r = C.renderBetCard(card, { ...view, price: 0.8123, scoreLine: "DET 7 - ATL 3 (Q2 4:10)" }, { ...o, now: kick + 600 });
  assert(r.text.includes("Live pool price: YES 81% / NO 19%") && r.text.includes("DET 7 - ATL 3"), r.text);
  assert.strictEqual(r.keyboard.inline_keyboard.flat()[0].text, "Trade live");

  // resolved: result + claim + proof
  store.setCard(pk, { status: "resolved", winning_side: "yes" });
  card = C.toApiCard(store.getCard(pk));
  r = C.renderBetCard(card, view, { ...o, now: kick + 20000 });
  assert(r.text.includes("Result: YES"));
  assert.deepStrictEqual(r.keyboard.inline_keyboard.flat().map((b) => b.text), ["Claim", "Proof"]);
  assert.strictEqual(r.keyboard.inline_keyboard.flat()[1].url, "https://pinky.example/proof/" + pk);

  // void / refund
  assert(C.renderBetCard({ ...card, status: "refund" }, view, { ...o, now: kick }).text.includes("Not enough takers"));
  assert(C.renderBetCard({ ...card, status: "void" }, view, { ...o, now: kick }).text.includes("Voided"));

  // HTML is escaped
  const evil = C.toApiCard({ ...card, name: "<b>x</b> & y" });
  assert(C.renderBetCard(evil, view, { ...o, now: kick }).text.includes("&lt;b&gt;x&lt;/b&gt; &amp; y"));

  // resolution proofs: sports, oracle, hackathon
  const sp = C.renderResolution(card, { side: "yes", proof: { url: "https://u", status: "STATUS_FINAL", completed: true, teams: [{ abbr: "DET", score: 24, winner: true }, { abbr: "ATL", score: 17, winner: false }] }, txs: { resolve: "AAA", settle: "BBB" } }, { ...o, event: "resolved" });
  assert(sp.text.includes("Source: https://u") && sp.text.includes("DET 24 (winner) | ATL 17") && sp.text.includes("tx/AAA?cluster=devnet"));
  const orc = C.proofLines({ kind: "oracle", dir: "above", strike: 60 }, { url: "solana:mainnet:7UV", pyth: 61.5, conf: 0.0359, publishTime: 1796500000, slot: 5, coinbase: 61.33, strike: 60, dir: "above" });
  assert(orc.some((l) => l.startsWith("Pyth SOL/USD: 61.5 +/- 0.0359")) && orc.some((l) => l === "Rule: SOL above 60"));
  assert(C.proofLines({ kind: "hackathon" }, { url: "u", submissionCount: 410, threshold: 400, registrationCount: 1600 }).includes("submissionCount: 410 (threshold 400)"));
  assert(C.renderResolution(card, null, { ...o, event: "void" }).text.includes("void"));

  // house card
  store.upsertCard({ pubkey: Keypair.generate().publicKey.toBase58(), kind: "house", name: "Lions beat Falcons Dec 6", descriptor: card.descriptor, endTs: kick + 9900 });
  const house = C.toApiCard(store.listCards().find((c) => c.kind === "house"));
  const hr = C.renderHouseCard(house, { price: 0.73 }, { ...o, now: kick - 100 });
  assert(hr.text.includes("YES 73% / NO 27%") && hr.text.includes("Trading closes in"));

  // referee card
  const rpk = Keypair.generate().publicKey.toBase58();
  store.upsertCard({ pubkey: rpk, kind: "bet", name: "dave ships friday", descriptor: { kind: "referee", referee: "13", refereeName: "eve" }, endTs: kick, commitEndTs: kick - 1000, status: "launched" });
  const rc = C.toApiCard(store.getCard(rpk));
  assert.strictEqual(rc.sourceLabel, "Referee");
  const before = C.renderBetCard(rc, view, { ...o, now: kick - 10 });
  assert(before.text.includes("Source: Referee @eve") && before.keyboard.inline_keyboard.length === 1);
  const after = C.renderBetCard(rc, view, { ...o, now: kick + 10 });
  assert.deepStrictEqual(after.keyboard.inline_keyboard[1].map((b) => b.callback_data), ["rf:" + rpk + ":yes", "rf:" + rpk + ":no"]);
  assert(Buffer.byteLength(after.keyboard.inline_keyboard[1][0].callback_data) <= 64);
  assert.strictEqual(C.renderBetCard(rc, view, { ...o, now: kick + 10, refereeDecided: true }).keyboard.inline_keyboard.length, 1);

  // windows and names
  assert.strictEqual(C.planWindow(1000, 1000 + 2000), null);
  const w = C.planWindow(1000, 1000 + 86400); assert(w.marketEndTs - w.commitEndTs > 300 && w.commitEndTs > 1000);
  assert(Buffer.byteLength(C.clipBytes("\u00e9".repeat(80))) <= 64);

  // net payout: winners split the whole pot, losers lose the stake (real vault totals)
  const netYes = C.betNet("yes", view, { yesAmount: "1000000", noAmount: "0" });
  assert(Math.abs(netYes - ((1 / yes) * pot - 1)) < 1e-9, "winner share");
  assert.strictEqual(C.betNet("yes", view, { yesAmount: "0", noAmount: "2000000" }), -2);
  assert.strictEqual(C.betNet("no", view, { yesAmount: "0", noAmount: "0" }), 0);
  const total = C.betNet("yes", view, { yesAmount: view.yesTotal, noAmount: "0" });
  assert(Math.abs(total - no) < 1e-9, "all winners together net exactly the losers' stake");

  console.log("test-cards: all assertions passed (real vault " + all.length + " on devnet, yes " + yes + " no " + no + ")");
})().catch((e) => { console.error("test-cards FAILED:", e.stack.split("\n").slice(0, 4).join("\n")); process.exit(1); });
