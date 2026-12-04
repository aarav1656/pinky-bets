const { json } = require("./_lib.js");
const S = require("../lib/sources.cjs");

const cache = new Map();

module.exports = async (req, res) => {
  const { league, eventId } = req.query;
  if (!S.SPORTS[league]) return json(res, 400, { error: "unknown league" });
  if (!/^\d{3,12}$/.test(String(eventId))) return json(res, 400, { error: "bad eventId" });
  const key = league + ":" + eventId, hit = cache.get(key);
  if (hit && Date.now() - hit.at < 15000) return json(res, 200, hit.v);
  try {
    const s = await S.espnSummary(league, eventId);
    const v = { status: s.status, detail: s.detail, teams: s.teams.map((t) => ({ id: t.id, abbr: t.abbr, name: t.name, score: t.score, winner: t.winner })), url: s.url };
    cache.set(key, { at: Date.now(), v });
    json(res, 200, v);
  } catch (e) {
    json(res, 502, { error: "score source unavailable" });
  }
};
