// Drives the real bot handlers with real Telegram-shaped updates and the real parser, store and renderers.
// Only the Telegram HTTP transport is replaced (grammy transformer) and the chain/keeper seam is injected:
// no token, no network to Telegram, no devnet transaction.
const os = require("os");
const path = require("path");
const fs = require("fs");
process.env.PINKY_DB = path.join(os.tmpdir(), "pinky-test-bot-" + process.pid + ".sqlite");
const assert = require("assert");
const { Keypair } = require("@solana/web3.js");
const store = require("../lib/store.cjs");
const { buildBot, isBetTrigger } = require("../bot/index.cjs");

const fx = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, "..", "test", "fixtures", n), "utf8")).events;
const BOARDS = [...fx("espn-nfl-20261206.json"), ...fx("espn-epl-20261206.json")];
const LIONS = BOARDS.find((e) => e.eventId === "401873098");
const KICK = Math.floor(Date.parse(LIONS.date) / 1000);

let T = Date.UTC(2026, 11, 5, 12, 0, 0) / 1000;
const CHAT = -1001234567890, ALICE = { id: 11, first_name: "Alice", username: "alice" }, DAVE = { id: 12, first_name: "Dave", username: "dave" }, EVE = { id: 13, first_name: "Eve", username: "eve" }, FRANK = { id: 14, first_name: "Frank" };

const calls = []; let mid = 1000, pollN = 0;
const created = [];
const staked = new Map(); // test seam for on-chain stakes: "vault:pubkey" -> {yes,no}
const app = buildBot({
  token: "123456:TEST_TOKEN_LOCAL_ONLY", botInfo: { id: 123456, is_bot: true, first_name: "Pinky", username: "pinkybot_test", can_join_groups: true, can_read_all_group_messages: true, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false },
  now: () => T, boards: async () => BOARDS,
  view: async () => ({ yesTotal: 0, noTotal: 0, commitCount: 0 }),
  stakeOf: async (v, pk) => staked.get(v + ":" + pk) || { yes: 0, no: 0 },
  markets: {
    async createBetVaultCard(a) {
      const pubkey = Keypair.generate().publicKey.toBase58();
      created.push({ ...a, pubkey });
      store.upsertCard({ pubkey, kind: "bet", name: a.name, descriptor: a.descriptor, endTs: a.marketEndTs, commitEndTs: a.commitEndTs, chatId: a.chatId, messageId: a.messageId, creatorTg: a.creatorTg, status: "open" });
      return store.getCard(pubkey);
    },
  },
});
app.bot.api.config.use(async (prev, method, payload) => {
  calls.push({ method, payload });
  const chat = { id: payload.chat_id || CHAT, type: "supergroup" };
  switch (method) {
    case "sendMessage": return { ok: true, result: { message_id: ++mid, date: T, chat, text: payload.text } };
    case "editMessageText": return { ok: true, result: { message_id: payload.message_id, date: T, chat, text: payload.text } };
    case "sendPoll": return { ok: true, result: { message_id: ++mid, date: T, chat, poll: { id: "poll" + ++pollN } } };
    default: return { ok: true, result: true };
  }
});

let uid = 0;
const msg = (from, text, reply) => ({ update_id: ++uid, message: { message_id: ++mid, date: T, chat: { id: CHAT, type: "supergroup", title: "t" }, from: { ...from, is_bot: false }, text, entities: text.startsWith("/") ? [{ type: "bot_command", offset: 0, length: text.split(" ")[0].length }] : undefined, reply_to_message: reply } });
const orig = (from, text) => ({ message_id: ++mid, date: T, chat: { id: CHAT, type: "supergroup", title: "t" }, from: { ...from, is_bot: false }, text });
const press = (from, data, messageId) => ({ update_id: ++uid, callback_query: { id: "cb" + uid, from: { ...from, is_bot: false }, chat_instance: "x", data, message: { message_id: messageId, date: T, chat: { id: CHAT, type: "supergroup", title: "t" }, text: "x" } } });
const last = (method) => [...calls].reverse().find((c) => c.method === method);
const since = (n, method) => calls.slice(n).filter((c) => c.method === method);
const btns = (payload) => (payload.reply_markup ? payload.reply_markup.inline_keyboard.flat() : []);
const h = (u) => app.bot.handleUpdate(u);

(async () => {
  // trigger recogniser
  assert(isBetTrigger("bet?") && isBetTrigger("/bet") && isBetTrigger("ok bet? lol") && isBetTrigger("BET?"));
  assert(!isBetTrigger("better") && !isBetTrigger("bet on it") && !isBetTrigger("i bet"));

  // 1. sports: reply "bet?" to "Lions win easy" -> draft -> confirm -> live card
  let n = calls.length;
  await h(msg(ALICE, "bet?", orig(DAVE, "Lions win easy")));
  let draft = last("sendMessage").payload;
  assert(/Lions beat/.test(draft.text) || /Detroit Lions beat/.test(draft.text), draft.text);
  assert(/ESPN/.test(draft.text));
  const confirmBtn = btns(draft).find((b) => b.text === "Confirm"), cancelBtn = btns(draft).find((b) => b.text === "Cancel");
  assert(confirmBtn && cancelBtn);
  const draftMsgId = mid;
  await h(press(DAVE, confirmBtn.callback_data, draftMsgId)); // not the creator
  assert.strictEqual(created.length, 0, "a different user must not confirm");
  assert(/Only @alice/.test(last("answerCallbackQuery").payload.text));
  await h(press(ALICE, confirmBtn.callback_data, draftMsgId));
  assert.strictEqual(created.length, 1);
  const c1 = created[0];
  const det = LIONS.teams.find((t) => t.abbr === "DET");
  assert.deepStrictEqual(c1.descriptor, { kind: "sports", league: "nfl", eventId: "401873098", pickTeamId: det.id, pickName: det.name });
  assert.strictEqual(c1.commitEndTs, KICK);
  assert.strictEqual(c1.marketEndTs, KICK + 9900);
  assert.strictEqual(c1.minTotal, 2); assert.strictEqual(c1.lpBps, 5000); assert.deepStrictEqual(c1.allowlist, []);
  assert.strictEqual(c1.creatorTg, String(ALICE.id)); assert.strictEqual(c1.chatId, String(CHAT)); assert.strictEqual(c1.messageId, String(draftMsgId));
  assert(Buffer.byteLength(c1.name) <= 64);
  const live = last("editMessageText").payload;
  assert.strictEqual(live.message_id, draftMsgId);
  const take = btns(live).filter((b) => /^Take (YES|NO)$/.test(b.text));
  assert.strictEqual(take.length, 2);
  for (const b of take) assert.strictEqual(b.url, "https://t.me/pinkybot_test/app?startapp=" + c1.pubkey);
  assert(/Pot 0\.00 mUSDC/.test(live.text) && /ESPN/.test(live.text));
  assert.strictEqual(store.getCard(c1.pubkey).message_id, String(draftMsgId));

  // double Confirm after success is a no-op
  await h(press(ALICE, confirmBtn.callback_data, draftMsgId));
  assert.strictEqual(created.length, 1);
  assert(/expired/.test(last("answerCallbackQuery").payload.text), "draft consumed");

  // 2. cancel path
  await h(msg(ALICE, "/bet", orig(DAVE, "Lions win easy")));
  const d2 = last("sendMessage").payload;
  await h(press(ALICE, btns(d2).find((b) => b.text === "Cancel").callback_data, mid));
  assert.strictEqual(last("editMessageText").payload.text, "Cancelled.");
  assert.strictEqual(created.length, 1);

  // 3. two games in one sentence -> choice buttons; picking one yields that game's draft
  await h(msg(ALICE, "bet?", orig(DAVE, "Lions beat the Falcons and Arsenal beat Spurs")));
  const amb = last("sendMessage").payload;
  const choices = btns(amb).filter((b) => b.callback_data.startsWith("pe:"));
  assert.strictEqual(choices.length, 2, amb.text);
  await h(press(ALICE, choices[1].callback_data, mid));
  const arsDraft = last("sendMessage").payload;
  assert(/Arsenal/.test(arsDraft.text), arsDraft.text);
  assert(/90 minutes/.test(arsDraft.text), "soccer draws are NO");

  // 4. kickoff passed -> routed to the house board card
  T = KICK + 600;
  store.upsertCard({ pubkey: Keypair.generate().publicKey.toBase58(), kind: "house", name: "Lions beat Falcons Dec 6", descriptor: { kind: "sports", league: "nfl", eventId: "401873098", pickTeamId: det.id, pickName: det.name }, endTs: KICK + 9900, status: "open" });
  n = calls.length;
  await h(msg(ALICE, "bet?", orig(DAVE, "Lions win easy")));
  const routed = last("sendMessage").payload;
  assert(/The game's on/.test(routed.text) && /Lions beat Falcons Dec 6/.test(routed.text), routed.text);
  assert(btns(routed).some((b) => b.text === "Trade live" && /startapp=/.test(b.url)));
  assert.strictEqual(created.length, 1, "no vault is created after kickoff");
  // no house card for that game -> plain message, still no vault
  store.db.prepare("DELETE FROM cards WHERE kind='house'").run();
  await h(msg(ALICE, "bet?", orig(DAVE, "Lions win easy")));
  assert(/no house board/.test(last("sendMessage").payload.text));
  assert.strictEqual(created.length, 1);
  T = Date.UTC(2026, 11, 5, 12, 0, 0) / 1000;

  // 5. oracle
  await h(msg(ALICE, "bet?", orig(DAVE, "sol above 60 monday")));
  const od = last("sendMessage").payload;
  assert(/SOL above \$60/.test(od.text) && /Pyth \+ Coinbase/.test(od.text), od.text);
  await h(press(ALICE, btns(od).find((b) => b.text === "Confirm").callback_data, mid));
  const c2 = created[1];
  assert.deepStrictEqual(c2.descriptor, { kind: "oracle", strike: 60, dir: "above", endTs: Date.UTC(2026, 11, 7, 20, 0, 0) / 1000 });
  assert(c2.marketEndTs - c2.commitEndTs > 300 && c2.commitEndTs > T, "valid on-chain window");

  // 6. referee: members seen in the last 7 days, arguers excluded
  await h(msg(EVE, "this is wild"));
  await h(msg(FRANK, "agreed"));
  await h(msg(DAVE, "i ship friday"));
  await h(msg(ALICE, "bet?", orig(DAVE, "dave ships friday")));
  const rc = last("sendMessage").payload;
  assert(/When does it close/.test(rc.text));
  const friday = btns(rc).find((b) => /Friday/.test(b.text));
  await h(press(ALICE, friday.callback_data, mid));
  const pick = last("editMessageText").payload;
  const names = btns(pick).map((b) => b.text);
  assert(names.includes("@eve") && names.includes("Frank"), names.join());
  assert(!names.includes("@alice") && !names.includes("@dave"), "arguers are never referees: " + names.join());
  const eveBtn = btns(pick).find((b) => b.text === "@eve");
  await h(press(ALICE, eveBtn.callback_data, mid));
  const rd = last("editMessageText").payload;
  assert(/Referee @eve/.test(rd.text), rd.text);
  await h(press(ALICE, btns(rd).find((b) => b.text === "Confirm").callback_data, mid));
  const c3 = created[2];
  assert.deepStrictEqual(c3.descriptor, { kind: "referee", referee: "13", refereeName: "eve" });
  assert.strictEqual(c3.marketEndTs, Date.UTC(2026, 11, 11, 23, 59, 0) / 1000);
  assert(c3.commitEndTs > T && c3.marketEndTs - c3.commitEndTs > 300);

  // 7. referee ruling: only the referee, only after close; then dispute poll with stake-free quorum
  const pk = c3.pubkey, cardMsg = Number(store.getCard(pk).message_id);
  T = c3.marketEndTs - 100;
  await h(press(EVE, "rf:" + pk + ":yes", cardMsg));
  assert(/Opens at/.test(last("answerCallbackQuery").payload.text));
  T = c3.marketEndTs + 5;
  await h(press(DAVE, "rf:" + pk + ":yes", cardMsg));
  assert(/Only the referee/.test(last("answerCallbackQuery").payload.text));
  assert.strictEqual(store.kvGet("referee:" + pk), null);
  await h(press(EVE, "rf:" + pk + ":yes", cardMsg));
  assert.strictEqual(store.kvGet("referee:" + pk), "yes");
  assert.strictEqual(Number(store.kvGet("referee_at:" + pk)), T);
  const win = last("sendMessage").payload;
  assert(/Dispute window open/.test(win.text) && btns(win).some((b) => b.callback_data === "dp:" + pk));
  await h(press(EVE, "rf:" + pk + ":no", cardMsg));
  assert.strictEqual(store.kvGet("referee:" + pk), "yes", "a second tap does not change the ruling");

  // non-staker cannot dispute
  await h(press(FRANK, "dp:" + pk, mid));
  assert(/Only stakers/.test(last("answerCallbackQuery").payload.text));
  assert.strictEqual(since(0, "sendPoll").length, 0);
  // linked staker can
  const aliceKey = Keypair.generate().publicKey.toBase58();
  store.linkWallet(ALICE.id, "alice", aliceKey); staked.set(pk + ":" + aliceKey, { yes: 0, no: 5e6 });
  const frankKey = Keypair.generate().publicKey.toBase58();
  store.linkWallet(FRANK.id, "Frank", frankKey); staked.set(pk + ":" + frankKey, { yes: 3e6, no: 0 });
  await h(press(ALICE, "dp:" + pk, mid));
  const poll = last("sendPoll").payload;
  assert.strictEqual(poll.is_anonymous, false);
  assert.strictEqual(store.kvGet("dispute:" + pk), "open");
  await h(press(ALICE, "dp:" + pk, mid));
  assert.strictEqual(since(0, "sendPoll").length, 1, "one poll per card");
  // votes: Frank has a stake (ignored), Eve is the referee (ignored), three stake-free members vote NO, one votes YES
  const vote = (u, opt) => h({ update_id: ++uid, poll_answer: { poll_id: "poll1", user: { ...u, is_bot: false }, option_ids: [opt] } });
  await vote(FRANK, 0); await vote(EVE, 0);
  const G = { id: 21, first_name: "G" }, H = { id: 22, first_name: "H" }, I = { id: 23, first_name: "I" }, J = { id: 24, first_name: "J" };
  await vote(G, 1); await vote(H, 1); await vote(I, 1); await vote(J, 0);
  n = calls.length;
  T += 600; await app.tickDisputes();
  assert.strictEqual(since(n, "sendMessage").length, 0, "poll still open before its deadline");
  T += 3600; await app.tickDisputes();
  assert.strictEqual(store.kvGet("referee:" + pk), "no", "stake-free majority overrides");
  assert.strictEqual(store.kvGet("dispute:" + pk), "decided");
  assert(Number(store.kvGet("referee_at:" + pk)) <= T - 7200);
  assert(/NO<\/b> \(1 YES, 3 NO/.test(last("sendMessage").payload.text), last("sendMessage").payload.text);

  // 8. no quorum: nothing written, dispute stays open so the keeper never resolves
  const c4 = (await (async () => { await h(msg(ALICE, "bet?", orig(DAVE, "dave ships friday"))); await h(press(ALICE, btns(last("sendMessage").payload).find((b) => /Friday/.test(b.text)).callback_data, mid)); await h(press(ALICE, btns(last("editMessageText").payload).find((b) => b.text === "@eve").callback_data, mid)); await h(press(ALICE, btns(last("editMessageText").payload).find((b) => b.text === "Confirm").callback_data, mid)); return created[3]; })());
  const pk2 = c4.pubkey; staked.set(pk2 + ":" + aliceKey, { yes: 0, no: 5e6 });
  T = c4.marketEndTs + 5;
  await h(press(EVE, "rf:" + pk2 + ":yes", Number(store.getCard(pk2).message_id)));
  await h(press(ALICE, "dp:" + pk2, mid));
  await h({ update_id: ++uid, poll_answer: { poll_id: "poll2", user: { ...G, is_bot: false }, option_ids: [1] } });
  await h({ update_id: ++uid, poll_answer: { poll_id: "poll2", user: { ...H, is_bot: false }, option_ids: [1] } });
  T += 3700; await app.tickDisputes();
  assert.strictEqual(store.kvGet("referee:" + pk2), "yes", "no quorum leaves the ruling and writes nothing");
  assert.strictEqual(store.kvGet("dispute:" + pk2), "open");
  assert(/short of a decision/.test(last("sendMessage").payload.text));

  // 9. notify(): resolution post carries the source URL and exact fields; winners get a DM with a Claim button
  const sc = created[0];
  store.setCard(sc.pubkey, { status: "resolved", winning_side: "yes" });
  const winnerKey = Keypair.generate().publicKey.toBase58();
  store.linkWallet(99, "winner", winnerKey); staked.set(sc.pubkey + ":" + winnerKey, { yes: 7e6, no: 0 });
  n = calls.length;
  await app.notify({ event: "resolved", card: store.getCard(sc.pubkey), resolution: { side: "yes", proof: { url: "https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=401873098", status: "STATUS_FINAL", completed: true, teams: [{ abbr: "DET", score: 31, winner: true }, { abbr: "ATL", score: 20, winner: false }], reads: 2, gapMs: 60000 }, txs: { resolve: "RESOLVESIG", settle: "SETTLESIG" } } });
  const res = since(n, "sendMessage");
  const post = res.find((c) => String(c.payload.chat_id) === String(CHAT)).payload;
  assert(/Result: <b>YES<\/b>/.test(post.text) && /status\.type\.name: STATUS_FINAL/.test(post.text) && /DET 31 \(winner\) \| ATL 20/.test(post.text) && /summary\?event=401873098/.test(post.text) && /RESOLVESIG/.test(post.text), post.text);
  assert(btns(post).some((b) => b.text === "Claim" && b.url.endsWith("startapp=" + sc.pubkey)));
  const dm = res.find((c) => String(c.payload.chat_id) === "99");
  assert(dm && /You won/.test(dm.payload.text) && btns(dm.payload)[0].text === "Claim");
  assert(!res.some((c) => String(c.payload.chat_id) === String(ALICE.id)), "losers are not DMed");

  // 10. /board and /start
  n = calls.length;
  await h(msg(ALICE, "/board"));
  assert(/Pinky board/.test(last("sendMessage").payload.text));
  await h(msg(ALICE, "/start"));
  assert(/reply bet\?/.test(last("sendMessage").payload.text));
  console.log("test-bot: all assertions passed (" + calls.length + " Telegram API calls observed)");
})().catch((e) => { console.error("test-bot FAILED:", e.stack.split("\n").slice(0, 4).join("\n")); process.exit(1); });
