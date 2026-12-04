// Pure text and keyboard rendering for Pinky cards. No Telegram, no chain, no network:
// every function takes plain objects (store rows, vault views, resolution rows) and returns text (HTML) and
// inline-keyboard objects shaped for grammy / the Bot API.

const SOURCE_LABELS = { sports: "ESPN", oracle: "Pyth + Coinbase", hackathon: "Hackathon page", referee: "Referee" };
const sourceLabel = (d) => SOURCE_LABELS[d.kind] || "Referee";

const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Store row (snake_case) to the camelCase API card. Rows already camelCase pass through. */
function toApiCard(r) {
  if (!r) return r;
  const c = {
    pubkey: r.pubkey, kind: r.kind, market: r.market || null, name: r.name, descriptor: r.descriptor,
    endTs: r.endTs !== undefined ? r.endTs : r.end_ts,
    commitEndTs: r.commitEndTs !== undefined ? r.commitEndTs : (r.commit_end_ts === undefined ? null : r.commit_end_ts),
    status: r.status, winningSide: r.winningSide !== undefined ? r.winningSide : (r.winning_side || null),
    chatId: r.chatId !== undefined ? r.chatId : (r.chat_id || null), messageId: r.messageId !== undefined ? r.messageId : (r.message_id || null),
    creatorTg: r.creatorTg !== undefined ? r.creatorTg : (r.creator_tg || null), createTx: r.createTx !== undefined ? r.createTx : (r.create_tx || null),
    createdAt: r.createdAt !== undefined ? r.createdAt : r.created_at,
  };
  c.sourceLabel = sourceLabel(c.descriptor || {});
  return c;
}

const usdc = (raw) => Number(raw) / 1e6;
const fmtUsdc = (raw) => usdc(raw).toFixed(2);

function fmtDur(secs) {
  secs = Math.max(0, Math.floor(secs));
  const d = Math.floor(secs / 86400), h = Math.floor((secs % 86400) / 3600), m = Math.floor((secs % 3600) / 60);
  if (d) return d + "d " + h + "h";
  if (h) return h + "h " + m + "m";
  if (m) return m + "m";
  return "under 1m";
}
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function fmtWhen(ts) {
  const d = new Date(ts * 1000), p = (n) => String(n).padStart(2, "0");
  return DOW[d.getUTCDay()] + " " + MON[d.getUTCMonth()] + " " + d.getUTCDate() + " " + p(d.getUTCHours()) + ":" + p(d.getUTCMinutes()) + " UTC";
}

function stakeBar(yes, no, width = 12) {
  const t = Number(yes) + Number(no);
  const n = t > 0 ? Math.round((Number(yes) / t) * width) : Math.round(width / 2);
  return "\u2588".repeat(n) + "\u2591".repeat(width - n);
}

const miniAppLink = (botUsername, pubkey) => "https://t.me/" + botUsername + "/app" + (pubkey ? "?startapp=" + pubkey : "");

/** Cut to a byte budget on a character boundary (on-chain market names are at most 64 bytes). */
function clipBytes(s, max = 64) {
  s = String(s).replace(/\s+/g, " ").trim();
  if (Buffer.byteLength(s) <= max) return s;
  let out = "";
  for (const ch of s) { if (Buffer.byteLength(out + ch + "...") > max) break; out += ch; }
  return out + "...";
}

/** On-chain question for a parsed sports / oracle / referee bet. */
function betName(parsed, text) {
  if (parsed.kind === "sports") {
    const opp = parsed.event.teams.find((t) => t.id !== parsed.pickTeamId);
    return clipBytes(parsed.pickName + " beat " + (opp ? opp.name : "?") + " " + MON[new Date(parsed.event.date).getUTCMonth()] + " " + new Date(parsed.event.date).getUTCDate());
  }
  if (parsed.kind === "oracle") return clipBytes("SOL " + parsed.dir + " $" + parsed.strike + " at " + fmtWhen(parsed.endTs));
  return clipBytes(text);
}

/**
 * Commit window for a bet that has a single close time (oracle, referee): takers commit during the first quarter
 * of the span (10 min to 6 h), the pm-AMM then runs until close. The market needs well over 300 s to live.
 * Returns {commitEndTs, marketEndTs} or null when the close is too near.
 */
function planWindow(now, endTs) {
  const span = endTs - now;
  if (span < 2400) return null;
  const commit = Math.min(21600, Math.max(600, Math.floor(span * 0.25)));
  return { commitEndTs: now + commit, marketEndTs: endTs };
}

// ---------- keyboards ----------
const urlBtn = (text, url) => ({ text, url });
const cbBtn = (text, data) => ({ text, callback_data: data });
const kb = (...rows) => ({ inline_keyboard: rows });

// ---------- house card ----------
function renderHouseCard(card, view, o) {
  const now = o.now;
  const lines = ["<b>" + esc(card.name) + "</b>", "House board, shared by every group. Source: " + esc(sourceLabel(card.descriptor))];
  if (view && view.price !== undefined && view.price !== null) lines.push("YES " + Math.round(view.price * 100) + "% / NO " + Math.round((1 - view.price) * 100) + "%");
  if (card.status === "resolved") lines.push("Final: " + (card.winningSide === "yes" ? "YES" : "NO"));
  else lines.push(now < card.endTs ? "Trading closes in " + fmtDur(card.endTs - now) + " (" + fmtWhen(card.endTs) + ")" : "Trading closed, waiting for the source.");
  return { text: lines.join("\n"), keyboard: kb([urlBtn(card.status === "resolved" ? "Proof and claim" : "Trade live", miniAppLink(o.botUsername, card.pubkey))]) };
}

// ---------- bet card ----------
function line(label, names) { return names && names.length ? label + ": " + names.map(esc).join(", ") : null; }

/**
 * view: {yesTotal, noTotal (raw 6-decimal), commitCount, yesNames?, noNames?, price? (YES, 0..1 live pool), scoreLine?}
 * o: {botUsername, now}
 */
function renderBetCard(card, view, o) {
  const now = o.now, d = card.descriptor, v = view || { yesTotal: 0, noTotal: 0, commitCount: 0 };
  const yes = Number(v.yesTotal), no = Number(v.noTotal), pot = yes + no;
  const pct = pot > 0 ? Math.round((yes / pot) * 100) : 50;
  const L = ["<b>" + esc(card.name) + "</b>"];
  const refName = d.kind === "referee" ? " @" + esc(d.refereeName || d.referee) : "";
  L.push("Source: " + esc(sourceLabel(d)) + refName);
  L.push("YES " + stakeBar(yes, no) + " NO");
  L.push("YES " + fmtUsdc(yes) + " (" + pct + "%) | NO " + fmtUsdc(no) + " (" + (100 - pct) + "%) mUSDC");
  L.push("Pot " + fmtUsdc(pot) + " mUSDC, " + (v.commitCount || 0) + " in");
  for (const x of [line("YES", v.yesNames), line("NO", v.noNames)]) if (x) L.push(x);
  const app = miniAppLink(o.botUsername, card.pubkey);
  let keyboard;
  if (card.status === "open") {
    L.push(now < card.commitEndTs ? "Takers in for " + fmtDur(card.commitEndTs - now) + " (" + fmtWhen(card.commitEndTs) + ")" : "Takers closed, launching the live pool.");
    keyboard = kb([urlBtn("Take YES", app), urlBtn("Take NO", app)]);
  } else if (card.status === "launched") {
    if (v.price !== undefined && v.price !== null) L.push("Live pool price: YES " + Math.round(v.price * 100) + "% / NO " + Math.round((1 - v.price) * 100) + "%");
    if (v.scoreLine) L.push(esc(v.scoreLine));
    L.push(now < card.endTs ? "Anyone can trade the pool, closes in " + fmtDur(card.endTs - now) : "Trading closed, waiting for the source.");
    const row = [urlBtn("Trade live", app)];
    keyboard = kb(row);
    if (d.kind === "referee" && now >= card.endTs && !o.refereeDecided) keyboard = kb(row, [cbBtn("Referee: YES", "rf:" + card.pubkey + ":yes"), cbBtn("Referee: NO", "rf:" + card.pubkey + ":no")]);
  } else if (card.status === "resolved") {
    L.push("Result: " + (card.winningSide === "yes" ? "YES" : "NO") + ". Winners claim in one tap.");
    keyboard = kb([urlBtn("Claim", app), urlBtn("Proof", (o.publicUrl || "") + "/proof/" + card.pubkey)].filter((b) => !b.url.startsWith("/")));
  } else {
    L.push(card.status === "void" ? "Voided, every stake is refundable." : "Not enough takers, every stake is refundable.");
    keyboard = kb([urlBtn("Refund", app)]);
  }
  return { text: L.join("\n"), keyboard };
}

// ---------- draft cards ----------
function renderDraft(draft, o) {
  const d = draft.descriptor, L = ["<b>" + esc(draft.name) + "</b>"];
  L.push("Source: " + esc(sourceLabel(d)) + (d.kind === "referee" && d.refereeName ? " @" + esc(d.refereeName) : ""));
  L.push("Takers commit until " + fmtWhen(draft.commitEndTs) + ", the pot becomes a live pool until " + fmtWhen(draft.marketEndTs) + ".");
  L.push("YES = " + esc(draft.yesMeaning) + ". Min pot " + draft.minTotal + " mUSDC, half of it seeds the pool.");
  L.push("Asked by " + esc(draft.creatorName) + ". Tap Confirm to open it.");
  return { text: L.join("\n"), keyboard: kb([cbBtn("Confirm", "c:" + draft.id), cbBtn("Cancel", "x:" + draft.id)]) };
}

function renderAmbiguous(draft) {
  const rows = draft.choices.map((c, i) => [cbBtn(c.label, "pe:" + draft.id + ":" + i)]);
  rows.push([cbBtn("Cancel", "x:" + draft.id)]);
  return { text: "That names more than one game. Which one?", keyboard: kb(...rows) };
}

const REFEREE_CLOSE_OPTIONS = ["tonight", "tomorrow", "friday", "custom"];
function renderRefereeClose(draft) {
  return {
    text: "<b>" + esc(draft.name) + "</b>\nA friend referees this one. When does it close? Times are UTC.",
    keyboard: kb([cbBtn("Tonight 23:59", "rt:" + draft.id + ":tonight"), cbBtn("Tomorrow 23:59", "rt:" + draft.id + ":tomorrow")], [cbBtn("Friday 23:59", "rt:" + draft.id + ":friday"), cbBtn("Custom", "rt:" + draft.id + ":custom")], [cbBtn("Cancel", "x:" + draft.id)]),
  };
}

/** UTC close times for the referee shortcuts (23:59 UTC). Returns unix seconds. */
function refereeCloseTs(opt, now) {
  const day0 = Math.floor(now / 86400) * 86400;
  if (opt === "tonight") return day0 + 86400 - 60 > now + 2400 ? day0 + 86400 - 60 : day0 + 2 * 86400 - 60;
  if (opt === "tomorrow") return day0 + 2 * 86400 - 60;
  if (opt === "friday") {
    const dow = new Date(now * 1000).getUTCDay();
    let add = (5 - dow + 7) % 7;
    let t = day0 + add * 86400 + 86400 - 60;
    if (t <= now + 2400) t += 7 * 86400;
    return t;
  }
  return null;
}

function renderRefereePick(draft) {
  if (!draft.members.length) return { text: "No one else has spoken in this chat this week. Ask your referee to say something here, then tap again.", keyboard: kb([cbBtn("Try again", "rt:" + draft.id + ":again")], [cbBtn("Cancel", "x:" + draft.id)]) };
  const rows = [];
  for (let i = 0; i < draft.members.length; i += 2) rows.push(draft.members.slice(i, i + 2).map((m) => cbBtn(m.name, "rr:" + draft.id + ":" + m.id)));
  rows.push([cbBtn("Cancel", "x:" + draft.id)]);
  return { text: "Who referees? Pick someone who is not in the argument and has no stake.", keyboard: kb(...rows) };
}

// ---------- resolution ----------
function fmtTs(ts) { return new Date(ts * 1000).toISOString().replace(".000Z", "Z"); }

/** The exact source fields that decided the card, one per line. */
function proofLines(descriptor, proof) {
  const p = proof || {}, L = [];
  if (p.url) L.push("Source: " + p.url);
  if (descriptor.kind === "sports") {
    if (p.status !== undefined) L.push("status.type.name: " + p.status);
    if (p.completed !== undefined) L.push("status.type.completed: " + p.completed);
    if (Array.isArray(p.teams)) L.push("competitors: " + p.teams.map((t) => t.abbr + " " + t.score + (t.winner ? " (winner)" : "")).join(" | "));
    if (p.reads) L.push("reads: " + p.reads + " identical final reads " + Math.round((p.gapMs || 0) / 1000) + " s apart");
    if (p.reason) L.push("reason: " + p.reason);
  } else if (descriptor.kind === "oracle") {
    if (p.pyth !== undefined) L.push("Pyth SOL/USD: " + p.pyth + " +/- " + p.conf + " (publish_time " + (p.publishTime ? fmtTs(p.publishTime) : "?") + ", slot " + p.slot + ")");
    if (p.coinbase !== undefined) L.push("Coinbase SOL-USD: " + p.coinbase);
    L.push("Rule: SOL " + (p.dir || descriptor.dir) + " " + (p.strike !== undefined ? p.strike : descriptor.strike));
  } else if (descriptor.kind === "hackathon") {
    L.push("submissionCount: " + p.submissionCount + " (threshold " + p.threshold + ")");
    if (p.registrationCount !== undefined) L.push("registrationCount: " + p.registrationCount);
  } else {
    for (const [k, v] of Object.entries(p)) if (k !== "url") L.push(k + ": " + (typeof v === "object" ? JSON.stringify(v) : v));
  }
  return L;
}

/** o: {botUsername, publicUrl?, event: 'resolved'|'void'|'refund'} */
function renderResolution(card, resolution, o) {
  const app = miniAppLink(o.botUsername, card.pubkey);
  if (o.event === "void" || o.event === "refund") {
    const why = o.event === "void" ? "The source never produced an answer, so the bet is void." : "Not enough takers on both sides, so the bet never launched.";
    return { text: "<b>" + esc(card.name) + "</b>\n" + why + " Every stake is refundable.", keyboard: kb([urlBtn("Refund", app)]) };
  }
  const side = (resolution && resolution.side) || card.winningSide;
  const L = ["<b>" + esc(card.name) + "</b>", "Result: <b>" + (side === "yes" ? "YES" : "NO") + "</b> (" + esc(sourceLabel(card.descriptor)) + ")"];
  const proof = resolution ? proofLines(card.descriptor, resolution.proof).map(esc) : [];
  if (proof.length) L.push("<pre>" + proof.join("\n") + "</pre>");
  const txs = resolution && resolution.txs ? resolution.txs : {};
  const links = [];
  if (txs.resolve) links.push('<a href="https://solscan.io/tx/' + esc(txs.resolve) + '?cluster=devnet">resolve tx</a>');
  if (txs.settle) links.push('<a href="https://solscan.io/tx/' + esc(txs.settle) + '?cluster=devnet">settle tx</a>');
  if (links.length) L.push(links.join(" | "));
  const row = [urlBtn("Claim", app)];
  if (o.publicUrl) row.push(urlBtn("Proof", o.publicUrl.replace(/\/$/, "") + "/proof/" + card.pubkey));
  return { text: L.join("\n"), keyboard: kb(row) };
}

function renderDisputeWindow(card, side, until, o) {
  return { text: "Referee ruled <b>" + (side === "yes" ? "YES" : "NO") + "</b> on " + esc(card.name) + ".\nDispute window open until " + fmtWhen(until) + ". Any staker can dispute and a poll of stake-free chat members decides (3 votes needed).", keyboard: kb([cbBtn("Dispute", "dp:" + card.pubkey)]) };
}

function renderBoard(houseCards, chatCards, o) {
  const L = ["<b>Pinky board</b>"];
  const open = houseCards.filter((c) => c.status === "open" || c.status === "launched").slice(0, 8);
  if (open.length) { L.push("", "House games:"); for (const c of open) L.push("- " + esc(c.name) + ", closes " + fmtWhen(c.endTs)); }
  const mine = chatCards.filter((c) => c.kind === "bet").slice(-8);
  if (mine.length) { L.push("", "This chat:"); for (const c of mine) L.push("- " + esc(c.name) + " [" + c.status + "]"); }
  if (!open.length && !mine.length) L.push("", "Reply bet? to any argument and Pinky opens the pot.");
  return { text: L.join("\n"), keyboard: kb([urlBtn("Open the board", miniAppLink(o.botUsername))]) };
}

/** Net mUSDC of one wallet on one settled vault: winners split the pot pro rata, losers lose their stake. Raw 6-decimal inputs. */
function betNet(winningSide, vault, pos) {
  const yes = Number(vault.yesTotal), no = Number(vault.noTotal);
  const myYes = Number(pos.yesAmount), myNo = Number(pos.noAmount), stake = myYes + myNo;
  if (!stake) return 0;
  const winTotal = winningSide === "yes" ? yes : no, mineWin = winningSide === "yes" ? myYes : myNo;
  const payout = winTotal > 0 ? (mineWin / winTotal) * (yes + no) : 0;
  return (payout - stake) / 1e6;
}

module.exports = { sourceLabel, esc, toApiCard, fmtUsdc, fmtDur, fmtWhen, stakeBar, miniAppLink, clipBytes, betName, planWindow, refereeCloseTs, renderHouseCard, renderBetCard, renderDraft, renderAmbiguous, renderRefereeClose, renderRefereePick, renderResolution, renderDisputeWindow, renderBoard, proofLines, betNet };
