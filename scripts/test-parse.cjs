// Parser test against scoreboards captured live from ESPN (never hand-written).
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const S = require("../lib/sources.cjs");
const { parseBet } = require("../lib/parse.cjs");

const FIX = path.join(__dirname, "..", "test", "fixtures");
fs.mkdirSync(FIX, { recursive: true });

async function fixture(league, day) {
  const f = path.join(FIX, "espn-" + league + "-" + day + ".json");
  if (!fs.existsSync(f)) {
    const events = await S.espnScoreboard(league, day);
    assert(events.length > 0, "ESPN returned no events for " + league + " " + day);
    fs.writeFileSync(f, JSON.stringify({ capturedAt: new Date().toISOString(), league, day, events }, null, 2));
    console.log("captured", f, events.length, "events");
  }
  return JSON.parse(fs.readFileSync(f, "utf8")).events;
}

(async () => {
  const nfl = await fixture("nfl", "20261206");
  const epl = await fixture("epl", "20261206");
  const boards = [nfl, epl];
  const now = Date.UTC(2026, 11, 5, 12, 0, 0) / 1000; // Sat 2026-12-05 12:00 UTC
  const teamId = (ev, abbr) => ev.teams.find((t) => t.abbr === abbr).id;
  const lionsEv = nfl.find((e) => e.eventId === "401873098");
  assert(lionsEv, "fixture lacks event 401873098");

  // 1. Lions
  let r = parseBet("Lions win easy", { scoreboards: boards, now });
  assert.strictEqual(r.kind, "sports");
  assert.strictEqual(r.event.eventId, "401873098");
  assert.strictEqual(r.pickTeamId, teamId(lionsEv, "DET"));
  assert.strictEqual(r.pickName, lionsEv.teams.find((t) => t.abbr === "DET").name);
  assert(!r.ambiguous);

  // 2. first-named team is the YES side, also for the abbreviation
  r = parseBet("Falcons will get destroyed by the Lions", { scoreboards: boards, now });
  assert.strictEqual(r.event.eventId, "401873098");
  assert.strictEqual(r.pickTeamId, teamId(lionsEv, "ATL"));
  r = parseBet("DET by 10", { scoreboards: boards, now });
  assert.strictEqual(r.pickTeamId, teamId(lionsEv, "DET"));

  // 3. oracle
  r = parseBet("sol above 60 monday", { scoreboards: boards, now });
  assert.strictEqual(r.kind, "oracle");
  assert.strictEqual(r.strike, 60);
  assert.strictEqual(r.dir, "above");
  assert.strictEqual(r.endTs, Date.UTC(2026, 11, 7, 20, 0, 0) / 1000);
  r = parseBet("Solana drops below $55.5 tomorrow", { scoreboards: boards, now });
  assert.strictEqual(r.kind, "oracle"); assert.strictEqual(r.strike, 55.5); assert.strictEqual(r.dir, "below");
  assert.strictEqual(r.endTs, Date.UTC(2026, 11, 6, 20, 0, 0) / 1000);
  r = parseBet("sol over 70", { scoreboards: boards, now }); // default: next 20:00 UTC after 24 h
  assert.strictEqual(r.endTs, Date.UTC(2026, 11, 6, 20, 0, 0) / 1000);
  assert(r.endTs > now + 86400);

  // 4. referee
  r = parseBet("dave ships friday", { scoreboards: boards, now });
  assert.strictEqual(r.kind, "referee");
  r = parseBet("no way that happens", { scoreboards: boards, now }); // "no" must not match New Orleans
  assert.strictEqual(r.kind, "referee");

  // 5. a sentence naming two games is ambiguous
  const arsEv = epl.find((e) => e.teams.some((t) => t.abbr === "ARS"));
  assert(arsEv, "fixture lacks Arsenal");
  r = parseBet("Lions beat the Falcons and Arsenal beat Spurs", { scoreboards: boards, now });
  assert.strictEqual(r.kind, "sports");
  assert(r.ambiguous && r.ambiguous.length === 2, "expected 2 ambiguous events");
  assert.deepStrictEqual(r.ambiguous.map((e) => e.eventId).sort(), ["401873098", arsEv.eventId].sort());
  assert.strictEqual(r.event, null);

  // 6. a team that is not on the boards is not a sports bet
  r = parseBet("Lions win easy", { scoreboards: [epl], now });
  assert.strictEqual(r.kind, "referee");

  console.log("test-parse: all assertions passed");
})().catch((e) => { console.error("test-parse FAILED:", e.message); process.exit(1); });
