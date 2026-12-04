// Deterministic "bet?" parser. No LLM. SPEC.md section 6.
// parseBet(text, {scoreboards, now}) ->
//   {kind:"sports", event, pickTeamId, pickName, side:"yes", ambiguous?:[events]}
//   {kind:"oracle", strike, dir, endTs}
//   {kind:"referee"}
// scoreboards: events from lib/sources.cjs espnScoreboard (flat array, or array of arrays).

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Position of the first whole-word, case-insensitive occurrence of alias in text, or -1.
 *  Abbreviations of 1-2 letters (LA, NO, IN) only count when typed in capitals, so "no way" is not New Orleans. */
function findWord(text, alias) {
  if (!alias) return -1;
  const re = new RegExp("(^|[^\\p{L}\\p{N}])(" + esc(alias) + ")(?![\\p{L}\\p{N}])", "iu");
  const m = re.exec(text);
  if (!m) return -1;
  const idx = m.index + m[1].length;
  if (alias.length <= 2 && text.substr(idx, alias.length) !== alias.toUpperCase()) return -1;
  return idx;
}

function teamHit(text, t) {
  let best = -1;
  for (const a of [t.name, t.short, t.nick, t.abbr]) {
    const i = findWord(text, a);
    if (i >= 0 && (best < 0 || i < best)) best = i;
  }
  return best;
}

function flatten(scoreboards) {
  const out = [], seen = new Set();
  for (const e of [].concat(...(scoreboards || []).map((x) => (Array.isArray(x) ? x : [x])))) {
    const k = e.league + ":" + e.eventId;
    if (!seen.has(k)) { seen.add(k); out.push(e); }
  }
  return out;
}

function matchSports(text, scoreboards) {
  const hits = [];
  for (const ev of flatten(scoreboards)) {
    if (ev.status === "STATUS_FINAL" || /CANCELED|CANCELLED|POSTPONED/.test(ev.status || "")) continue;
    const named = ev.teams.map((t) => ({ t, at: teamHit(text, t) })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at);
    if (named.length) hits.push({ ev, first: named[0].t, at: named[0].at });
  }
  if (!hits.length) return null;
  if (hits.length > 1) {
    hits.sort((a, b) => a.at - b.at);
    return { kind: "sports", event: null, pickTeamId: null, pickName: null, side: "yes", ambiguous: hits.map((h) => h.ev), picks: hits.map((h) => ({ event: h.ev, pickTeamId: h.first.id, pickName: h.first.name })) };
  }
  const h = hits[0];
  return { kind: "sports", event: h.ev, pickTeamId: h.first.id, pickName: h.first.name, side: "yes" };
}

function utcDay(ts) { const d = new Date(ts * 1000); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 1000; }

/** Next 20:00 UTC strictly after notBefore. */
function next2000(notBefore) {
  let t = utcDay(notBefore) + 20 * 3600;
  while (t <= notBefore) t += 86400;
  return t;
}

function oracleEnd(text, now) {
  const low = text.toLowerCase();
  for (let i = 0; i < 7; i++) {
    if (!new RegExp("\\b" + DAYS[i] + "\\b").test(low)) continue;
    const today = new Date(now * 1000).getUTCDay();
    let add = (i - today + 7) % 7;
    let t = utcDay(now) + add * 86400 + 20 * 3600;
    if (t <= now + 3600) t += 7 * 86400;
    return t;
  }
  if (/\btomorrow\b/.test(low)) return next2000(utcDay(now) + 86400 - 1);
  if (/\b(tonight|today)\b/.test(low)) return next2000(now + 3600);
  return next2000(now + 86400);
}

function matchOracle(text, now) {
  const m = /\b(sol|solana)\b[^\d$]*?\$?(\d+(?:\.\d+)?)/i.exec(text);
  if (!m) return null;
  const dm = /\b(above|over|higher|north of|reclaim|back above|hold above)\b|>|\b(below|under|lower|south of|drop below|fall below)\b|</i.exec(text);
  if (!dm) return null;
  const dir = /above|over|higher|north|reclaim|>|hold/i.test(dm[0]) ? "above" : "below";
  return { kind: "oracle", strike: Number(m[2]), dir, endTs: oracleEnd(text, now) };
}

function parseBet(text, opts = {}) {
  const now = opts.now === undefined ? Math.floor(Date.now() / 1000) : opts.now;
  const t = String(text || "");
  return matchSports(t, opts.scoreboards) || matchOracle(t, now) || { kind: "referee" };
}

module.exports = { parseBet, matchSports, matchOracle, oracleEnd, next2000, flatten, findWord };
