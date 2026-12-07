// Asserts the seed math against live ESPN data. Every assertion can fail: a mutant that skips normalisation
// is run against the same checks and must be caught, then the real code must pass.
const assert = require("node:assert/strict");
const S = require("../lib/sources.cjs");
const { oddsBreakdown, planSports, clampBps } = require("./seed.cjs");

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, msg + ": " + a + " vs " + b);

function checkDevig(devig, events) {
  let multiway = 0, twoway = 0;
  for (const ev of events) {
    const ml = ev.odds;
    if (!ml) continue;
    const sides = ["home", "away", "draw"].filter((k) => ml[k] && ml[k].close && ml[k].close.odds !== undefined);
    if (sides.length < 2) continue;
    const sum = sides.reduce((a, k) => a + devig(ml, k), 0);
    near(sum, 1, 1e-9, ev.name + " outcomes must sum to 1");
    if (sides.length === 3) multiway++; else twoway++;
  }
  assert.ok(multiway > 0 && twoway > 0, "need both 2-way and 3-way events with odds, got " + twoway + "/" + multiway);
  return { twoway, multiway };
}

(async () => {
  // settlement (runs first: independent of whether ESPN still lists pre-game odds for old events): postponed is void, final maps winner, and a wrong pick flips the side
  const sum = await S.espnSummary("nfl", "401873096"); // KC 17, LAR 10, STATUS_FINAL
  const kc = sum.teams.find((t) => t.abbr === "KC"), lar = sum.teams.find((t) => t.abbr === "LAR");
  assert.equal(S.sportsOutcome(sum, kc.id).side, "yes");
  assert.equal(S.sportsOutcome(sum, lar.id).side, "no");
  const live = await S.espnSummary("nfl", "401873098"); // scheduled, real payload
  const pp = S.sportsOutcome({ ...live, status: "STATUS_POSTPONED", completed: false }, live.teams[0].id);
  assert.equal(pp.void, true);
  assert.equal(pp.final, false);
  assert.equal(S.sportsOutcome({ ...sum, status: "STATUS_IN_PROGRESS", completed: false }, kc.id).final, false);
  // soccer ends at STATUS_FULL_TIME, not STATUS_FINAL: a completed post-game state must settle, a live one must not
  const ft = S.sportsOutcome({ ...sum, status: "STATUS_FULL_TIME", completed: true, state: "post" }, kc.id);
  assert.equal(ft.final, true, "STATUS_FULL_TIME with completed+post must settle");
  assert.equal(ft.side, "yes");
  assert.equal(S.sportsOutcome({ ...sum, status: "STATUS_FULL_TIME", completed: true, state: "in" }, kc.id).final, false, "completed but not post must not settle");
  assert.equal(S.sportsOutcome({ ...sum, status: "STATUS_FULL_TIME", completed: false, state: "post" }, kc.id).final, false, "post but not completed must not settle");
  // live Arsenal v Spurs (soccer, STATUS_FULL_TIME) settles from the real ESPN read
  const ars = await S.espnSummary("epl", "401879209");
  assert.ok(ars.completed && ars.state === "post", "Arsenal event should be post: " + ars.status);
  const arsOut = S.sportsOutcome(ars, ars.teams.find((t) => /arsenal/i.test(t.name)).id);
  assert.equal(arsOut.final, true, "Arsenal event must resolve");
  console.log("settlement: final KC yes / LAR no, postponed void, in progress not final");

  // 1. Lions at Falcons, NFL 401873098 (spec: +254 / -317, away favourite)
  const nfl = await S.espnScoreboard("nfl", "20261206");
  const lions = nfl.find((e) => e.eventId === "401873098");
  assert.ok(lions, "Lions-Falcons not on the 2026-12-06 NFL scoreboard");
  const b = lions.odds ? oddsBreakdown(lions.odds) : null; // ESPN drops pre-game odds from finished events, so this block only runs while they are posted
  if (b) {
    assert.equal(b.raw.home.odds, "+254");
    assert.equal(b.raw.away.odds, "-317");
    near(b.away, 0.729, 0.002, "Lions de-vigged away");
    near(b.home + b.away, 1, 1e-12, "two-way de-vig sums to 1");
    console.log("lions de-vig: away", b.away.toFixed(4), "home", b.home.toFixed(4), "overround", b.overround.toFixed(4));
  }

  // 2. all outcomes sum to 1 over a 2-way slate and a 3-way (soccer) slate, live
  const upcoming = [];
  for (const [lg, offs] of [["nfl", [2, 3, 4, 5, 6]], ["nba", [1, 2, 3]], ["epl", [5, 6, 7, 12, 13, 14]], ["laliga", [5, 6, 7, 12, 13, 14]]]) for (const d of offs) { try { upcoming.push(...(await S.espnScoreboard(lg, S.ymd(new Date(Date.now() + d * 86400000))))); } catch {} }
  const epl = await S.espnScoreboard("epl", "20261205");
  const laliga = await S.espnScoreboard("laliga", "20261206");
  const counts = checkDevig(S.devig, [...nfl, ...epl, ...laliga, ...upcoming]);
  console.log("outcome sums verified on", counts.twoway, "two-way and", counts.multiway, "three-way events");

  // 3. the test can fail: a mutant that never normalises must be caught
  const mutant = (ml, side) => { const o = ml[side] && ml[side].close && ml[side].close.odds; return o === undefined ? null : S.mlToProb(o); };
  assert.throws(() => checkDevig(mutant, [...nfl, ...upcoming]), "mutant without normalisation must fail the sum check");
  console.log("mutant (no normalisation) rejected");

  // 4. plan rows: favourite is YES, name format, seed clamp
  if (b) {
  const row = planSports(lions, Math.floor(Date.parse("2026-12-05T00:00:00Z") / 1000));
  assert.equal(row.name, "Lions beat Falcons Dec 6");
  assert.equal(row.descriptor.pickTeamId, lions.teams.find((t) => t.abbr === "DET").id);
  assert.equal(row.endTs, Math.floor(Date.parse(lions.date) / 1000) + S.GAME_WINDOW.nfl);
  assert.equal(row.seedBps, Math.round(b.away * 10000));
  assert.equal(clampBps(0.9999), 9900);
  assert.equal(clampBps(0.0001), 100);
  assert.ok(planSports(lions, Math.floor(Date.parse(lions.date) / 1000) + 5).skip, "started game must be skipped");
  }
  const soccer = epl.find((e) => e.odds && e.teams.some((t) => /City/.test(t.name)));
  if (soccer) assert.match(planSports(soccer, Math.floor(Date.parse("2026-12-05T00:00:00Z") / 1000)).name || "", /\(90 min\)$/);

  console.log("PASS");
})().catch((e) => { console.error("FAIL", e.stack || e); process.exit(1); });
