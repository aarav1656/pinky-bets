// Production resolver: the same module the keeper and the e2e script call.
// descriptor kinds: sports {league,eventId,pickTeamId} | oracle {strike,dir:"above"|"below",endTs} | hackathon {threshold}
const S = require("./sources.cjs");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Two reads at least minGapMs apart must show the same final score before a side is returned.
 * Returns { ready:boolean, side?, void?, proof } ; proof carries the source URL and the exact fields read.
 */
async function resolveSports(d, opts = {}) {
  const minGapMs = opts.minGapMs === undefined ? 60000 : opts.minGapMs;
  const first = opts.firstRead || (await S.espnSummary(d.league, d.eventId));
  const o1 = S.sportsOutcome(first, d.pickTeamId);
  if (o1.void) return { ready: true, void: true, proof: { url: first.url, status: first.status, reason: o1.reason } };
  if (!o1.final) return { ready: false, proof: { url: first.url, status: first.status } };
  const wait = Math.max(0, minGapMs - (Date.now() - (first.readAtMs || Date.now())));
  if (wait) await sleep(wait);
  const second = await S.espnSummary(d.league, d.eventId);
  const o2 = S.sportsOutcome(second, d.pickTeamId);
  if (!o2.final || o2.score !== o1.score || o2.side !== o1.side) return { ready: false, proof: { url: second.url, status: second.status, note: "reads disagree" } };
  return { ready: true, side: o2.side, proof: { url: second.url, status: second.status, completed: second.completed, teams: second.teams.map((t) => ({ abbr: t.abbr, score: t.score, winner: t.winner })), score: o2.score, picked: d.pickTeamId, reads: 2, gapMs: minGapMs } };
}

/** Pyth on-chain read at/after endTs, cross-checked against Coinbase. Holds on >0.5% disagreement or strike inside conf band. */
async function resolveOracle(d) {
  const py = await S.pythSol();
  if (py.publishTime < d.endTs) return { ready: false, proof: { url: py.url, note: "oracle publish_time " + py.publishTime + " < endTs " + d.endTs } };
  const cb = await S.coinbaseSol();
  const diff = Math.abs(py.price - cb.price) / py.price;
  if (diff > 0.005) return { ready: false, hold: "escalate", proof: { url: py.url, pyth: py.price, coinbase: cb.price, diff } };
  if (Math.abs(py.price - d.strike) <= py.conf) return { ready: false, hold: "escalate", proof: { url: py.url, pyth: py.price, conf: py.conf, strike: d.strike } };
  const above = py.price > d.strike;
  return { ready: true, side: (d.dir === "below" ? !above : above) ? "yes" : "no", proof: { url: py.url, account: py.account, pyth: py.price, conf: py.conf, publishTime: py.publishTime, slot: py.slot, coinbase: cb.price, strike: d.strike, dir: d.dir } };
}

async function resolveHackathon(d) {
  const c = await S.hackathonCounts();
  return { ready: true, side: c.submissions >= d.threshold ? "yes" : "no", proof: { url: c.url, submissionCount: c.submissions, registrationCount: c.registrations, threshold: d.threshold } };
}

async function resolve(d, opts) {
  if (d.kind === "sports") return resolveSports(d, opts);
  if (d.kind === "oracle") return resolveOracle(d);
  if (d.kind === "hackathon") return resolveHackathon(d);
  throw new Error("unknown market kind " + d.kind + " (referee markets resolve by referee tap)");
}

module.exports = { resolve, resolveSports, resolveOracle, resolveHackathon };
