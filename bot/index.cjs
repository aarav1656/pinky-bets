// Pinky Telegram bot: grammy long polling + HTTP server + keeper.
// Run: node bot/index.cjs   (BOT_TOKEN in .env). buildBot() is exported so every handler can be driven without Telegram.
//
// Referee and dispute conventions written to kv (the keeper reads them):
//   referee:<vault> = "yes"|"no"        the referee's ruling (or the poll's, after a dispute)
//   referee_at:<vault> = unix seconds   when the ruling was made; the 2 h dispute window runs from here
//   dispute:<vault> = "open"|"decided"  "open" means a stake-free poll is running (or ended without quorum): the keeper
//                                       must not resolve, and a vault left "open" is voided after its grace period
const fs = require("fs");
const path = require("path");

// BOT_TOKEN first: nothing else loads until it exists.
for (const f of [".env.local", ".env"]) {
  const p = path.join(__dirname, "..", f);
  if (!fs.existsSync(p)) continue;
  for (const l of fs.readFileSync(p, "utf8").split("\n")) {
    const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
  }
}
if (require.main === module && !process.env.BOT_TOKEN) {
  console.log("BOT_TOKEN missing: create a bot with BotFather and put BOT_TOKEN=... in .env");
  process.exit(1);
}

const crypto = require("crypto");
const { Bot } = require("grammy");
const { PublicKey } = require("@solana/web3.js");
const chain = require("../lib/chain.cjs");
const store = require("../lib/store.cjs");
const S = require("../lib/sources.cjs");
const { parseBet } = require("../lib/parse.cjs");
const C = require("./cards.cjs");
const server = require("./server.cjs");

const DISPUTE_WINDOW = 7200;
const POLL_SECS = 3600;
const QUORUM = 3;
const LEAGUES = Object.keys(S.SPORTS);

store.db.exec("CREATE TABLE IF NOT EXISTS seen_members (chat_id TEXT NOT NULL, tg_id TEXT NOT NULL, name TEXT NOT NULL, last_seen INTEGER NOT NULL, PRIMARY KEY (chat_id, tg_id))");

const HTML = { parse_mode: "HTML", link_preview_options: { is_disabled: true } };
const nameOfUser = (u) => (u.username ? "@" + u.username : [u.first_name, u.last_name].filter(Boolean).join(" ") || String(u.id));
const isBetTrigger = (t) => /^\/?bet\??$/i.test(t.trim()) || /(^|\s)bet\?(\s|$)/i.test(t);

function loadDraft(id) { const v = store.kvGet("draft:" + id); return v ? JSON.parse(v) : null; }
function saveDraft(d) { store.kvSet("draft:" + d.id, JSON.stringify(d)); }
function dropDraft(id) { store.db.prepare("DELETE FROM kv WHERE k=?").run("draft:" + id); }

/** Today plus three days of every league, one ESPN request per league-day, cached 5 minutes. */
const boardCache = new Map();
async function espnBoards(now) {
  const days = [0, 1, 2, 3].map((i) => S.ymd(new Date((now + i * 86400) * 1000)));
  const jobs = [];
  for (const lg of LEAGUES) for (const day of days) {
    const key = lg + day, hit = boardCache.get(key);
    if (hit && Date.now() - hit.at < 300000) { jobs.push(hit.events); continue; }
    jobs.push(S.espnScoreboard(lg, day).then((events) => { boardCache.set(key, { at: Date.now(), events }); return events; }).catch((e) => { console.error("[boards]", key, e.message); return hit ? hit.events : []; }));
  }
  return (await Promise.all(jobs)).flat();
}

function buildBot(opts = {}) {
  const token = opts.token || process.env.BOT_TOKEN;
  const bot = new Bot(token, opts.botInfo ? { botInfo: opts.botInfo } : undefined);
  const now = opts.now || (() => Math.floor(Date.now() / 1000));
  const markets = () => opts.markets || require("../lib/markets.cjs");
  const boards = opts.boards || espnBoards;
  const publicUrl = () => process.env.PUBLIC_URL || "";
  const username = () => (bot.botInfo && bot.botInfo.username) || store.kvGet("botUsername") || process.env.BOT_USERNAME || "pinkybet_bot";
  const co = () => ({ botUsername: username(), now: now(), publicUrl: publicUrl() });
  const inflight = new Set();

  const send = (chatId, r, extra = {}) => bot.api.sendMessage(chatId, r.text, { ...HTML, reply_markup: r.keyboard, ...extra });
  const edit = async (chatId, messageId, r) => {
    try { await bot.api.editMessageText(chatId, Number(messageId), r.text, { ...HTML, reply_markup: r.keyboard }); }
    catch (e) { if (!/message is not modified/i.test(String(e.message))) throw e; }
  };

  // ---------- chain views ----------
  const viewCache = new Map();
  const stakeOf = (vaultPk, pubkey) => (opts.stakeOf || chainStakeOf)(vaultPk, pubkey);
  async function chainStakeOf(vaultPk, pubkey) {
    const client = chain.readClient();
    try {
      const pos = await chain.retry("pos", () => client.fetchBetPosition(new PublicKey(vaultPk), new PublicKey(pubkey)));
      return pos ? { yes: Number(pos.yesAmount.toString()), no: Number(pos.noAmount.toString()) } : { yes: 0, no: 0 };
    } catch { return { yes: 0, no: 0 }; }
  }
  async function namesOnChain(vaultPk) {
    const yesNames = [], noNames = [];
    const ws = store.listWallets();
    if (ws.length > 40) return { yesNames, noNames };
    for (const w of ws) {
      const s = await stakeOf(vaultPk, w.pubkey);
      const n = w.username ? "@" + w.username : "tg" + w.tg_id;
      if (s.yes > 0) yesNames.push(n);
      if (s.no > 0) noNames.push(n);
    }
    return { yesNames, noNames };
  }
  async function vaultView(card) {
    if (opts.view) return opts.view(card);
    const hit = viewCache.get(card.pubkey);
    if (hit && Date.now() - hit.at < 20000) return hit.v;
    const v = { yesTotal: 0, noTotal: 0, commitCount: 0 };
    try {
      const client = chain.readClient();
      const vault = await chain.retry("vault", () => client.fetchBetVault(new PublicKey(card.pubkey)));
      if (vault) {
        v.yesTotal = Number(vault.yesTotal.toString()); v.noTotal = Number(vault.noTotal.toString()); v.commitCount = Number(vault.commitCount);
        if (v.commitCount > 0) Object.assign(v, await namesOnChain(card.pubkey));
        const market = card.market || (vault.launched ? vault.market.toBase58() : null);
        if (market && card.status === "launched") {
          const m = await chain.retry("market", () => client.fetchMarket(new PublicKey(market)));
          if (m) v.price = chain.marketPrice(m, now());
        }
      }
    } catch (e) { console.error("[view]", card.pubkey, e.message); }
    if (card.descriptor.kind === "sports" && card.status === "launched") {
      try { const sc = await server.score(card.descriptor.league, card.descriptor.eventId); v.scoreLine = sc.teams.map((t) => t.abbr + " " + t.score).join(" - ") + (sc.detail ? " (" + sc.detail + ")" : ""); } catch {}
    }
    viewCache.set(card.pubkey, { at: Date.now(), v });
    return v;
  }
  async function houseView(card) {
    if (opts.view) return opts.view(card);
    try { const m = await chain.retry("market", () => chain.readClient().fetchMarket(new PublicKey(card.pubkey))); return m ? { price: chain.marketPrice(m, now()) } : {}; } catch { return {}; }
  }

  async function renderLive(card) {
    const view = await vaultView(card);
    return C.renderBetCard(card, view, { ...co(), refereeDecided: !!store.kvGet("referee:" + card.pubkey) });
  }

  // ---------- starting a bet ----------
  async function startBet(ctx) {
    const msg = ctx.message, reply = msg.reply_to_message;
    if (ctx.chat.type === "private") return ctx.reply("Add me to a group, then reply bet? to the message that starts the argument.");
    if (!reply) return ctx.reply("Reply bet? (or /bet) to the message that starts the argument.");
    const text = reply.text || reply.caption;
    if (!text || (reply.from && reply.from.is_bot)) return ctx.reply("Reply to a text message from a person, and I turn it into a pot.", { reply_parameters: { message_id: msg.message_id } });
    const t = now();
    const parsed = parseBet(text, { scoreboards: await boards(t), now: t });
    const base = { id: crypto.randomBytes(4).toString("hex"), chatId: ctx.chat.id, creatorTg: ctx.from.id, creatorName: nameOfUser(ctx.from), arguerTg: reply.from ? reply.from.id : null, text, minTotal: 2, lpBps: 5000, createdAt: t };
    const opts2 = { reply_parameters: { message_id: reply.message_id } };

    if (parsed.kind === "sports" && parsed.ambiguous) {
      const draft = { ...base, step: "pick-event", choices: parsed.picks.map((p) => ({ label: p.event.teams.map((x) => x.abbr).join(" @ ") + " (" + p.event.league.toUpperCase() + ")", event: p.event, pickTeamId: p.pickTeamId, pickName: p.pickName })) };
      saveDraft(draft);
      return send(ctx.chat.id, C.renderAmbiguous(draft), opts2);
    }
    if (parsed.kind === "sports") return sportsDraft(ctx.chat.id, base, parsed.event, parsed.pickTeamId, parsed.pickName, opts2);

    if (parsed.kind === "oracle") {
      const w = C.planWindow(t, parsed.endTs);
      if (!w) return ctx.reply("That closes too soon for a pot. Give it at least an hour.", opts2);
      const d = { kind: "oracle", strike: parsed.strike, dir: parsed.dir, endTs: parsed.endTs };
      const draft = { ...base, step: "confirm", descriptor: d, name: C.betName(parsed, text), commitEndTs: w.commitEndTs, marketEndTs: w.marketEndTs, yesMeaning: "SOL is " + parsed.dir + " $" + parsed.strike + " at " + C.fmtWhen(parsed.endTs) };
      saveDraft(draft);
      return send(ctx.chat.id, C.renderDraft(draft, co()), opts2);
    }
    const draft = { ...base, step: "referee-close", name: C.clipBytes(text), yesMeaning: C.clipBytes(text, 120) };
    saveDraft(draft);
    return send(ctx.chat.id, C.renderRefereeClose(draft), opts2);
  }

  async function sportsDraft(chatId, base, event, pickTeamId, pickName, replyOpts) {
    const t = now(), kickoff = Math.floor(Date.parse(event.date) / 1000);
    if (t >= kickoff - 60 || (event.status && event.status !== "STATUS_SCHEDULED")) return routeToHouse(chatId, event, replyOpts);
    const league = event.league;
    const parsed = { kind: "sports", event, pickTeamId, pickName };
    const draft = {
      ...base, step: "confirm", name: C.betName(parsed), commitEndTs: kickoff, marketEndTs: kickoff + S.GAME_WINDOW[league],
      descriptor: { kind: "sports", league, eventId: event.eventId, pickTeamId, pickName },
      yesMeaning: pickName + " win" + (/^(epl|laliga|ucl)$/.test(league) ? " in 90 minutes (a draw is NO)" : ""),
    };
    saveDraft(draft);
    return send(chatId, C.renderDraft(draft, co()), replyOpts);
  }

  async function routeToHouse(chatId, event, replyOpts) {
    const house = store.listCards().find((c) => c.kind === "house" && c.descriptor.kind === "sports" && String(c.descriptor.eventId) === String(event.eventId));
    if (!house) return bot.api.sendMessage(chatId, "That game is already on and has no house board. Reply bet? before kickoff next time.", replyOpts);
    const card = C.toApiCard(house);
    const r = C.renderHouseCard(card, await houseView(card), co());
    return send(chatId, { text: "The game's on. Trade the live board.\n\n" + r.text, keyboard: r.keyboard }, replyOpts);
  }

  // ---------- callbacks ----------
  async function onCallback(ctx) {
    const data = ctx.callbackQuery.data, from = ctx.from, chatId = ctx.chat && ctx.chat.id;
    const msgId = ctx.callbackQuery.message && ctx.callbackQuery.message.message_id;
    const [op, a, b] = data.split(":");
    const answer = (text, alert) => ctx.answerCallbackQuery(text ? { text, show_alert: !!alert } : {});

    if (op === "rf") return refereeTap(ctx, a, b);
    if (op === "dp") return disputeFrom(ctx, a);

    const draft = loadDraft(a);
    if (!draft) return answer("That draft expired. Reply bet? again.", true);
    if (String(draft.creatorTg) !== String(from.id)) return answer("Only " + draft.creatorName + " can answer this one.", true);

    if (op === "x") { dropDraft(draft.id); await answer("Cancelled"); return edit(chatId, msgId, { text: "Cancelled." }); }

    if (op === "pe") {
      const ch = draft.choices[Number(b)];
      if (!ch) return answer("Unknown choice", true);
      dropDraft(draft.id);
      await answer();
      const { choices, step, ...base } = draft;
      await bot.api.deleteMessage(chatId, msgId).catch(() => {});
      return sportsDraft(chatId, base, ch.event, ch.pickTeamId, ch.pickName, {});
    }

    if (op === "rt") {
      if (b === "custom") { draft.step = "await-custom"; saveDraft(draft); store.kvSet("await_custom:" + chatId + ":" + from.id, draft.id); await answer(); return edit(chatId, msgId, { text: "Send the close time as <code>YYYY-MM-DD HH:MM</code> (UTC) or <code>in 3h</code>, <code>in 2d</code>.", keyboard: undefined }); }
      if (b !== "again") {
        const end = C.refereeCloseTs(b, now());
        if (!end) return answer("Unknown option", true);
        const w = C.planWindow(now(), end);
        if (!w) return answer("That closes too soon.", true);
        Object.assign(draft, { commitEndTs: w.commitEndTs, marketEndTs: w.marketEndTs, closeTs: end });
      }
      return pickReferee(chatId, msgId, draft, answer);
    }

    if (op === "rr") {
      const m = draft.members.find((x) => String(x.id) === String(b));
      if (!m) return answer("Pick from the list", true);
      draft.descriptor = { kind: "referee", referee: String(m.id), refereeName: m.name.replace(/^@/, "") };
      draft.step = "confirm";
      saveDraft(draft);
      await answer();
      return edit(chatId, msgId, C.renderDraft(draft, co()));
    }

    if (op === "c") return confirm(ctx, draft, answer, chatId, msgId);
  }

  async function pickReferee(chatId, msgId, draft, answer) {
    const exclude = new Set([String(draft.creatorTg), String(draft.arguerTg)]);
    const since = now() - 7 * 86400;
    draft.members = store.db.prepare("SELECT tg_id, name FROM seen_members WHERE chat_id=? AND last_seen>=? ORDER BY last_seen DESC").all(String(chatId), since)
      .filter((r) => !exclude.has(r.tg_id)).slice(0, 8).map((r) => ({ id: r.tg_id, name: r.name }));
    draft.step = "referee-pick";
    saveDraft(draft);
    if (answer) await answer();
    return edit(chatId, msgId, C.renderRefereePick(draft));
  }

  async function confirm(ctx, draft, answer, chatId, msgId) {
    if (inflight.has(draft.id)) return answer("Opening it already", false);
    if (draft.step !== "confirm") return answer("Finish the steps above first.", true);
    if (now() > draft.commitEndTs - 60) { dropDraft(draft.id); await answer("Too late", true); return edit(chatId, msgId, { text: "That one is past its start time. Reply bet? again." }); }
    inflight.add(draft.id);
    try {
      await answer("Opening the pot on Solana");
      await edit(chatId, msgId, { text: "<b>" + C.esc(draft.name) + "</b>\nOpening the pot on Solana..." });
      let card;
      try {
        card = await markets().createBetVaultCard({ name: draft.name, descriptor: draft.descriptor, commitEndTs: draft.commitEndTs, marketEndTs: draft.marketEndTs, minTotal: draft.minTotal, lpBps: draft.lpBps, allowlist: [], chatId: String(chatId), messageId: String(msgId), creatorTg: String(draft.creatorTg) });
      } catch (e) {
        console.error("[confirm]", e.message);
        return edit(chatId, msgId, { ...C.renderDraft(draft, co()), text: "Could not open the pot: " + C.esc(String(e.message).slice(0, 200)) + "\nTap Confirm to try again." });
      }
      dropDraft(draft.id);
      store.setCard(card.pubkey, { chat_id: String(chatId), message_id: String(msgId) });
      const row = C.toApiCard(store.getCard(card.pubkey) || card);
      return edit(chatId, msgId, await renderLive(row));
    } finally { inflight.delete(draft.id); }
  }

  // ---------- custom close time ----------
  function parseCustomClose(text, t) {
    let m = text.match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) / 1000;
    m = text.match(/\bin\s+(\d+)\s*(h|hr|hours?|d|days?)\b/i);
    if (m) return t + Number(m[1]) * (/^h/i.test(m[2]) ? 3600 : 86400);
    return null;
  }
  async function customTime(ctx) {
    const key = "await_custom:" + ctx.chat.id + ":" + ctx.from.id, id = store.kvGet(key);
    if (!id) return false;
    const draft = loadDraft(id);
    if (!draft || draft.step !== "await-custom") return false;
    const end = parseCustomClose(ctx.message.text, now());
    if (!end) { await ctx.reply("I need <code>YYYY-MM-DD HH:MM</code> in UTC, or <code>in 3h</code>.", HTML); return true; }
    const w = C.planWindow(now(), end);
    if (!w) { await ctx.reply("That closes too soon. Give it at least an hour.", HTML); return true; }
    store.db.prepare("DELETE FROM kv WHERE k=?").run(key);
    Object.assign(draft, { commitEndTs: w.commitEndTs, marketEndTs: w.marketEndTs, closeTs: end });
    const sent = await bot.api.sendMessage(ctx.chat.id, "Closing " + C.fmtWhen(end) + ".");
    await pickReferee(ctx.chat.id, sent.message_id, draft, null);
    return true;
  }

  // ---------- referee and dispute ----------
  async function refereeTap(ctx, pk, side) {
    const card = store.getCard(pk);
    if (!card || card.descriptor.kind !== "referee") return ctx.answerCallbackQuery({ text: "Unknown bet", show_alert: true });
    if (String(ctx.from.id) !== String(card.descriptor.referee)) return ctx.answerCallbackQuery({ text: "Only the referee rules on this one.", show_alert: true });
    if (now() < card.end_ts) return ctx.answerCallbackQuery({ text: "Opens at " + C.fmtWhen(card.end_ts), show_alert: true });
    if (store.kvGet("referee:" + pk)) return ctx.answerCallbackQuery({ text: "You already ruled.", show_alert: true });
    if (!["yes", "no"].includes(side)) return ctx.answerCallbackQuery({ text: "Bad ruling", show_alert: true });
    store.kvSet("referee:" + pk, side);
    store.kvSet("referee_at:" + pk, now());
    await ctx.answerCallbackQuery({ text: "Ruled " + side.toUpperCase() });
    const c = C.toApiCard(card);
    if (card.chat_id) {
      await send(card.chat_id, C.renderDisputeWindow(c, side, now() + DISPUTE_WINDOW, co()), card.message_id ? { reply_parameters: { message_id: Number(card.message_id) } } : {}).catch((e) => console.error("[referee]", e.message));
      await editCard(c).catch(() => {});
    }
  }

  async function disputeFrom(ctx, pk) {
    if (!pk) { // /dispute: replied-to card, else the newest referee card in this chat that is inside its window
      const rep = ctx.message && ctx.message.reply_to_message;
      const cs = store.listCardsByChat(ctx.chat.id).filter((c) => c.descriptor.kind === "referee");
      const pick = (rep && cs.find((c) => String(c.message_id) === String(rep.message_id))) || cs.reverse().find((c) => store.kvGet("referee_at:" + c.pubkey));
      if (!pick) return ctx.reply("Nothing to dispute in this chat.");
      pk = pick.pubkey;
    }
    const isCb = !!ctx.callbackQuery;
    const say = (text) => (isCb ? ctx.answerCallbackQuery({ text, show_alert: true }) : ctx.reply(text));
    const card = store.getCard(pk), at = Number(store.kvGet("referee_at:" + pk));
    if (!card || card.descriptor.kind !== "referee" || !at) return say("No ruling to dispute.");
    if (now() > at + DISPUTE_WINDOW) return say("The dispute window is closed.");
    if (store.kvGet("dispute:" + pk)) return say("A dispute poll is already open.");
    const w = store.walletOf(ctx.from.id);
    const stake = w ? await stakeOf(pk, w.pubkey) : { yes: 0, no: 0 };
    if (stake.yes + stake.no <= 0) return say("Only stakers on this bet can dispute.");
    const poll = await bot.api.sendPoll(card.chat_id || ctx.chat.id, ("Did this happen? " + card.name).slice(0, 290), [{ text: "YES" }, { text: "NO" }], { is_anonymous: false, allows_multiple_answers: false });
    store.kvSet("dispute:" + pk, "open");
    store.kvSet("dispute_poll:" + poll.poll.id, JSON.stringify({ pk, chatId: String(poll.chat.id), messageId: poll.message_id, closeAt: now() + POLL_SECS, done: false }));
    if (isCb) await ctx.answerCallbackQuery({ text: "Poll opened" });
    return bot.api.sendMessage(poll.chat.id, "Dispute opened by " + C.esc(nameOfUser(ctx.from)) + ". Chat members with no stake: vote above. 3 votes decide it within the hour.", { reply_parameters: { message_id: poll.message_id } });
  }

  function onPollAnswer(ctx) {
    const pa = ctx.pollAnswer;
    if (!pa.user) return;
    const k = "pa:" + pa.poll_id + ":" + pa.user.id;
    if (!pa.option_ids.length) store.db.prepare("DELETE FROM kv WHERE k=?").run(k);
    else store.kvSet(k, JSON.stringify(pa.option_ids));
  }

  /** Close every dispute poll past its deadline: stake-free votes only, quorum 3, strict majority writes the ruling. */
  async function tickDisputes() {
    const rows = store.db.prepare("SELECT k, v FROM kv WHERE k LIKE 'dispute_poll:%'").all();
    for (const r of rows) {
      const pollId = r.k.slice("dispute_poll:".length), d = JSON.parse(r.v);
      if (d.done || now() < d.closeAt) continue;
      const card = store.getCard(d.pk);
      await bot.api.stopPoll(d.chatId, d.messageId).catch(() => {});
      let yes = 0, no = 0;
      const excluded = new Set([String(card.creator_tg), String(card.descriptor.referee)]);
      for (const a of store.db.prepare("SELECT k, v FROM kv WHERE k LIKE ?").all("pa:" + pollId + ":%")) {
        const uid = a.k.split(":")[2];
        if (excluded.has(uid)) continue;
        const w = store.walletOf(uid);
        if (w) { const s = await stakeOf(d.pk, w.pubkey); if (s.yes + s.no > 0) continue; }
        const opt = JSON.parse(a.v)[0];
        if (opt === 0) yes++; else if (opt === 1) no++;
      }
      d.done = true; store.kvSet(r.k, JSON.stringify(d));
      if (yes + no >= QUORUM && yes !== no) {
        const side = yes > no ? "yes" : "no";
        store.kvSet("referee:" + d.pk, side);
        store.kvSet("referee_at:" + d.pk, now() - DISPUTE_WINDOW);
        store.kvSet("dispute:" + d.pk, "decided");
        await bot.api.sendMessage(d.chatId, "Poll result on " + C.esc(card.name) + ": <b>" + side.toUpperCase() + "</b> (" + yes + " YES, " + no + " NO from stake-free voters). That settles it.", HTML);
      } else {
        await bot.api.sendMessage(d.chatId, "The poll on " + C.esc(card.name) + " ended with " + (yes + no) + " stake-free votes (" + yes + " YES, " + no + " NO), short of a decision. The pot stays unresolved and every stake is refundable after the grace period.", HTML);
      }
    }
  }

  // ---------- keeper notifications and card refresh ----------
  const lastEdit = new Map();
  async function editCard(card) {
    if (!card.chatId || !card.messageId || card.kind !== "bet") return;
    const r = await renderLive(card);
    await edit(card.chatId, card.messageId, r);
    lastEdit.set(card.pubkey, { at: Date.now(), key: stableKey(r.text) });
  }
  const stableKey = (text) => text.replace(/\b\d+[dhm]( \d+[hm])?\b/g, "T").replace(/under 1m/g, "T");

  async function notify({ event, card: raw, resolution }) {
    const card = C.toApiCard(raw);
    try { await editCard(card); } catch (e) { console.error("[notify:edit]", e.message); }
    if (!card.chatId || card.kind !== "bet") return;
    if (event === "resolved" || event === "void" || event === "refund") {
      const r = C.renderResolution(card, resolution, { ...co(), event });
      await send(card.chatId, r, card.messageId ? { reply_parameters: { message_id: Number(card.messageId) } } : {}).catch((e) => console.error("[notify:post]", e.message));
    }
    if (event === "resolved") await dmWinners(card, resolution);
  }

  async function dmWinners(card, resolution) {
    const side = (resolution && resolution.side) || card.winningSide;
    if (!side) return;
    for (const w of store.listWallets()) {
      const s = await stakeOf(card.pubkey, w.pubkey);
      if ((side === "yes" ? s.yes : s.no) <= 0) continue;
      await bot.api.sendMessage(w.tg_id, "You won " + C.esc(card.name) + ". Claim your payout.", { ...HTML, reply_markup: { inline_keyboard: [[{ text: "Claim", url: C.miniAppLink(username(), card.pubkey) }]] } }).catch(() => {});
    }
  }

  /** Re-render live cards whose content changed (stakes, price, score), at most once per 20 s per card and every 10 min for the countdown. */
  async function refreshCards() {
    for (const row of store.listCards()) {
      if (row.kind !== "bet" || !row.chat_id || !row.message_id || !["open", "launched"].includes(row.status)) continue;
      const card = C.toApiCard(row), last = lastEdit.get(card.pubkey), age = last ? Date.now() - last.at : Infinity;
      if (age < 20000) continue;
      const r = await renderLive(card);
      if (last && last.key === stableKey(r.text) && age < 600000) continue;
      await edit(card.chatId, card.messageId, r).catch((e) => console.error("[refresh]", card.pubkey, e.message));
      lastEdit.set(card.pubkey, { at: Date.now(), key: stableKey(r.text) });
    }
  }

  // ---------- handlers ----------
  bot.use(async (ctx, next) => {
    const m = ctx.message;
    if (m && m.from && !m.from.is_bot && m.chat && m.chat.type !== "private") {
      store.db.prepare("INSERT INTO seen_members VALUES (?,?,?,?) ON CONFLICT(chat_id,tg_id) DO UPDATE SET name=excluded.name, last_seen=excluded.last_seen").run(String(m.chat.id), String(m.from.id), nameOfUser(m.from), now());
    }
    return next();
  });

  bot.command("start", (ctx) => {
    const app = ctx.chat.type === "private" && publicUrl() ? { text: "Open Pinky", web_app: { url: publicUrl() } } : { text: "Open Pinky", url: C.miniAppLink(username()) };
    return ctx.reply("Pinky turns an argument into a pot on Solana.\n\nIn a group: reply bet? to any message. Pinky reads it, opens a pot your friends stake on, and the whole chat trades the live price until the source settles it.", { reply_markup: { inline_keyboard: [[app]] } });
  });
  bot.command("board", async (ctx) => {
    const all = store.listCards().map(C.toApiCard);
    return send(ctx.chat.id, C.renderBoard(all.filter((c) => c.kind === "house"), ctx.chat.type === "private" ? [] : all.filter((c) => String(c.chatId) === String(ctx.chat.id)), co()));
  });
  bot.command("bet", startBet);
  bot.command("dispute", (ctx) => disputeFrom(ctx, null));
  bot.on("message:text", async (ctx) => {
    if (await customTime(ctx)) return;
    if (ctx.message.reply_to_message && isBetTrigger(ctx.message.text)) return startBet(ctx);
  });
  bot.on("callback_query:data", onCallback);
  bot.on("poll_answer", onPollAnswer);
  bot.catch((e) => console.error("[bot]", e.message));

  return { bot, notify, tickDisputes, refreshCards, startBet, vaultView };
}

async function main() {
  const app = buildBot();
  await app.bot.init();
  store.kvSet("botUsername", app.bot.botInfo.username);
  const srv = await server.createServer({ botToken: process.env.BOT_TOKEN });
  console.log("pinky: @" + app.bot.botInfo.username + ", http :" + srv.address().port);
  try { require("../lib/markets.cjs").startKeeper({ notify: app.notify }); console.log("pinky: keeper started"); }
  catch (e) { console.error("pinky: keeper not running: " + e.message); }
  const guarded = (name, fn) => setInterval(() => fn().catch((e) => console.error("[" + name + "]", e.message)), name === "disputes" ? 30000 : 60000);
  guarded("disputes", app.tickDisputes);
  guarded("refresh", app.refreshCards);
  await app.bot.start({ allowed_updates: ["message", "callback_query", "poll_answer"], onStart: () => console.log("pinky: polling") });
}

module.exports = { buildBot, isBetTrigger };
if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
