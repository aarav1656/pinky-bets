#!/usr/bin/env node
// Seed the house board (SPEC section 4) from live sources.
//   node scripts/seed.cjs --dry                      print the plan with raw and de-vigged numbers, send nothing
//   node scripts/seed.cjs [--only a,b] [--max N] [--deposit N]
// Sports: live ESPN scoreboards for today + 3 days, closing DraftKings moneyline de-vigged over every outcome
// (3-way for soccer). The YES side is the favourite. Name "<Fav> beat <Other> <Mon D>" (+ " (90 min)" for soccer),
// the date is the Eastern calendar date of kickoff. endTs = kickoff + GAME_WINDOW[league].
// Non-sports: SOL strike markets seeded from probAbove(Pyth spot, strike, Coinbase 30d stdev, days to endTs),
// and the hackathon submission-count market seeded at 50%.
// Idempotent by name: skipped when the store holds an open/launched card or the chain holds a live keeper market.
const S = require("../lib/sources.cjs");

const NAME_MAX = 64;
const MIN_KICKOFF_LEAD = 600;            // skip games whose trading would close within 10 minutes
const USDC_FLOOR = 120;                  // keeper mUSDC stays above this
const SOL_FLOOR = 0.04;
const SOL_END = Date.UTC(2026, 11, 7, 20, 0, 0) / 1000;
const HACK_END = Date.UTC(2026, 11, 8, 21, 0, 0) / 1000;
const LEAGUE_LABEL = { nfl: "NFL", cfb: "CFB", nba: "NBA", epl: "EPL", laliga: "La Liga", ucl: "UCL" };

const clampBps = (p) => Math.min(9900, Math.max(100, Math.round(p * 10000)));
const dayLabel = (ts) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" }).format(new Date(ts * 1000));
const utcLabel = (ts) => {
  const d = new Date(ts * 1000);
  const wd = d.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short" }), mo = d.toLocaleDateString("en-US", { timeZone: "UTC", month: "short" });
  return wd + " " + mo + " " + d.getUTCDate() + " " + String(d.getUTCHours()).padStart(2, "0") + ":" + String(d.getUTCMinutes()).padStart(2, "0") + " UTC";
};
const bytes = (s) => Buffer.byteLength(s, "utf8");

/** Raw implied probabilities of the closing line, the overround, and the de-vigged home/away numbers. */
function oddsBreakdown(ml) {
  if (!ml) return null;
  const raw = {};
  for (const k of ["home", "away", "draw"]) {
    const o = ml[k] && ml[k].close && ml[k].close.odds;
    if (o !== undefined && S.mlToProb(o) !== null) raw[k] = { odds: String(o), implied: S.mlToProb(o) };
  }
  if (!raw.home || !raw.away) return null;
  const overround = Object.values(raw).reduce((a, x) => a + x.implied, 0);
  return { raw, overround, home: S.devig(ml, "home"), away: S.devig(ml, "away"), draw: raw.draw ? S.devig(ml, "draw") : null };
}

/** One scoreboard event to a plan row, or { skip: reason }. */
function planSports(ev, nowTs) {
  const kickoff = Math.floor(Date.parse(ev.date) / 1000);
  if (ev.status !== "STATUS_SCHEDULED" || kickoff <= nowTs) return { skip: "already started (" + ev.status + ")" };
  const endTs = kickoff + S.GAME_WINDOW[ev.league];
  if (endTs < nowTs + MIN_KICKOFF_LEAD) return { skip: "trading would close in under 10 minutes" };
  const b = oddsBreakdown(ev.odds);
  if (!b || b.home === null || b.away === null) return { skip: "no odds posted" };
  const home = ev.teams.find((t) => t.homeAway === "home"), away = ev.teams.find((t) => t.homeAway === "away");
  const pickHome = b.home >= b.away;
  const [pick, other] = pickHome ? [home, away] : [away, home];
  const p = pickHome ? b.home : b.away;
  const soccer = S.SPORTS[ev.league][0] === "soccer";
  const label = (t) => t.short || t.name;
  let name = label(pick) + " beat " + label(other) + " " + dayLabel(kickoff) + (soccer ? " (90 min)" : "");
  if (bytes(name) > NAME_MAX) name = (pick.abbr || label(pick)) + " beat " + (other.abbr || label(other)) + " " + dayLabel(kickoff) + (soccer ? " (90 min)" : "");
  if (bytes(name) > NAME_MAX) return { skip: "name over 64 bytes: " + name };
  return {
    name, endTs, kickoff, seedBps: clampBps(p), prob: p, breakdown: b, source: ev.url,
    descriptor: { kind: "sports", league: ev.league, eventId: ev.eventId, pickTeamId: pick.id, pickName: pick.name, sport: LEAGUE_LABEL[ev.league] },
  };
}

async function collectSports(nowTs, log, days = 3, afterTs = 0) {
  const plans = [], seen = new Set();
  const day0 = new Date(nowTs * 1000);
  for (const league of Object.keys(S.SPORTS)) {
    for (let i = 0; i <= days; i++) {
      const day = S.ymd(new Date(day0.getTime() + i * 86400000));
      let events;
      try { events = await S.espnScoreboard(league, day); } catch (e) { log("scoreboard " + league + " " + day + " failed: " + e.message); continue; }
      for (const ev of events) {
        if (seen.has(ev.league + ev.eventId)) continue;
        seen.add(ev.league + ev.eventId);
        const p = planSports(ev, nowTs);
        if (!p.skip && p.endTs < afterTs) p.skip = "ends before the --after cutoff";
        if (p.skip) { log("  skip " + league + " " + ev.name + ": " + p.skip); continue; }
        plans.push(p);
      }
    }
  }
  return plans.sort((a, b) => a.kickoff - b.kickoff);
}

async function collectOther(nowTs, log) {
  const plans = [];
  if (SOL_END < nowTs + MIN_KICKOFF_LEAD) log("  skip SOL markets: endTs passed");
  else {
    const [py, sigma] = [await S.pythSol(), await S.coinbaseDailyStdev()];
    const days = (SOL_END - nowTs) / 86400;
    for (const [prefix, strike] of [["SOL above $60", 60], ["SOL back above $65", 65]]) {
      const p = S.probAbove(py.price, strike, sigma, days);
      plans.push({ name: prefix + " at " + utcLabel(SOL_END), endTs: SOL_END, seedBps: clampBps(p), prob: p, source: py.url,
        note: "pyth spot " + py.price.toFixed(4) + " (publish " + py.publishTime + ", slot " + py.slot + ") sigma_daily " + (sigma * 100).toFixed(3) + "% days " + days.toFixed(3),
        descriptor: { kind: "oracle", strike, dir: "above", endTs: SOL_END } });
    }
  }
  if (HACK_END < nowTs + MIN_KICKOFF_LEAD) log("  skip hackathon market: endTs passed");
  else {
    const h = await S.hackathonCounts();
    plans.push({ name: "Perps & PM hackathon closes with 400+ submissions", endTs: HACK_END, seedBps: 5000, prob: 0.5, source: h.url,
      note: "page now shows " + h.submissions + " submissions, " + h.registrations + " registered",
      descriptor: { kind: "hackathon", threshold: 400 } });
  }
  return plans;
}

function describe(p) {
  const end = new Date(p.endTs * 1000).toISOString().slice(5, 16).replace("T", " ");
  let s = "  " + p.name + "  [" + (p.descriptor.sport || p.descriptor.kind) + "] endTs " + end + "Z seed " + p.seedBps + " bps";
  if (p.breakdown) {
    const b = p.breakdown;
    s += "\n      raw implied " + ["home", "away", "draw"].filter((k) => b.raw[k]).map((k) => k + " " + b.raw[k].odds + "=" + b.raw[k].implied.toFixed(4)).join(" | ") + " | overround " + b.overround.toFixed(4);
    s += "\n      de-vigged   home " + b.home.toFixed(4) + " away " + b.away.toFixed(4) + (b.draw !== null ? " draw " + b.draw.toFixed(4) : "") + " | YES = " + p.descriptor.pickName + " " + p.prob.toFixed(4);
  } else s += "\n      p " + p.prob.toFixed(4) + " | " + p.note;
  return s;
}

function parseArgs(argv) {
  const a = { dry: false, only: null, max: Infinity, deposit: 100, days: 3, after: 0 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--dry") a.dry = true;
    else if (argv[i] === "--only") a.only = String(argv[++i] || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    else if (argv[i] === "--max") a.max = Number(argv[++i]);
    else if (argv[i] === "--deposit") a.deposit = Number(argv[++i]);
    else if (argv[i] === "--days") a.days = Number(argv[++i]);
    else if (argv[i] === "--after") a.after = Math.floor(Date.parse(argv[++i]) / 1000);
    else throw new Error("unknown flag " + argv[i]);
  }
  if (!(a.max > 0) || !(a.deposit > 0)) throw new Error("--max and --deposit need positive numbers");
  return a;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const log = (m) => console.log(m);
  const nowTs = Math.floor(Date.now() / 1000);
  log("seed " + new Date(nowTs * 1000).toISOString() + (args.dry ? " (dry run, nothing is sent)" : ""));
  let plans = [...(await collectSports(nowTs, log, args.days, args.after)), ...(args.after ? [] : await collectOther(nowTs, log))];
  if (args.only) plans = plans.filter((p) => args.only.some((s) => p.name.toLowerCase().includes(s)));

  const C = require("../lib/chain.cjs"), store = require("../lib/store.cjs"), M = require("../lib/markets.cjs");
  const kp = M.keeperKeypair();
  const onChain = new Set((await M.keeperMarkets()).filter((m) => m.endTs > nowTs).map((m) => m.name));
  const inStore = new Set(store.listCards().filter((c) => c.status === "open" || c.status === "launched").map((c) => c.name));
  const todo = [];
  for (const p of plans) {
    const state = inStore.has(p.name) ? "in store" : onChain.has(p.name) ? "on chain" : null;
    log(describe(p) + (state ? "\n      SKIP: already " + state : ""));
    if (!state) todo.push(p);
  }
  todo.splice(args.max);
  const [usdc0, sol0] = [await C.usdcBalance(kp.publicKey), await C.solBalance(kp.publicKey)];
  log("\nplan: " + todo.length + " market(s) to create, keeper " + kp.publicKey.toBase58() + " SOL " + sol0.toFixed(4) + " mUSDC " + usdc0 + " (about 0.028 SOL per market, " + (todo.length * 0.028).toFixed(3) + " SOL total)");
  if (args.dry) { log("dry run: no transactions sent"); return; }

  let made = 0;
  for (const p of todo) {
    const [usdc, sol] = [await C.usdcBalance(kp.publicKey), await C.solBalance(kp.publicKey)];
    const dep = Math.min(args.deposit, Math.floor(usdc - USDC_FLOOR));
    if (sol < SOL_FLOOR) { log("stop: keeper SOL " + sol.toFixed(4) + " is under " + SOL_FLOOR); break; }
    if (dep < 10) { log("stop: keeper mUSDC " + usdc + " leaves under 10 to deposit above the " + USDC_FLOOR + " floor"); break; }
    try {
      const card = await M.createHouseMarket({ name: p.name, descriptor: p.descriptor, endTs: p.endTs, seedBps: p.seedBps, depositUsdc: dep });
      const m = await C.retry("fetchMarket", () => M.client().fetchMarket(new C.anchor.web3.PublicKey(card.pubkey)));
      const price = C.marketPrice(m);
      log("created " + p.name + "\n      pubkey " + card.pubkey + " tx " + card.createTx + " deposit " + dep + " seed " + p.seedBps + " on-chain price " + price.toFixed(4) + (Math.abs(price * 10000 - p.seedBps) > 150 ? "  MISMATCH" : ""));
      made++;
    } catch (e) { log("FAILED " + p.name + ": " + String(e.message || e).slice(0, 300)); }
    await C.sleep(2500);
  }
  log("\ncreated " + made + " of " + todo.length + "; keeper now SOL " + (await C.solBalance(kp.publicKey)).toFixed(4) + " mUSDC " + (await C.usdcBalance(kp.publicKey)));
}

module.exports = { oddsBreakdown, planSports, clampBps, dayLabel, utcLabel };

if (require.main === module) main().then(() => process.exit(0), (e) => { console.error(e.stack || e); process.exit(1); });
