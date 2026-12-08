// Real public data sources: ESPN scoreboard, Pyth on-chain SOL/USD, Coinbase, hackathon page.

const ESPN = "https://site.api.espn.com/apis/site/v2/sports";
const PYTH_SOL_USD_ACCOUNT = "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE"; // Pyth push oracle, Solana mainnet
const MAINNET_RPC = process.env.MAINNET_RPC_URL || "https://api.mainnet-beta.solana.com";
const HACKATHON_URL = "https://hackathons.solana.com/hackathons/perps-and-prediction-markets";

const SPORTS = {
  nfl: ["football", "nfl"],
  cfb: ["football", "college-football"],
  nba: ["basketball", "nba"],
  epl: ["soccer", "eng.1"],
  laliga: ["soccer", "esp.1"],
  ucl: ["soccer", "uefa.champions"],
};
// minimum game length in seconds: trading closes here after kickoff, before the final whistle
const GAME_WINDOW = { nfl: 9900, cfb: 10800, nba: 7200, epl: 6600, laliga: 6600, ucl: 6600 };

async function getJson(url, tries = 4) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { "accept-encoding": "gzip", "user-agent": "pinky/0.1" } });
      if (!r.ok) throw new Error(url + " -> HTTP " + r.status);
      return await r.json();
    } catch (e) { last = e; await new Promise((s) => setTimeout(s, 1500 * (i + 1))); }
  }
  throw last;
}

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");

function teamOf(c) {
  const t = c.team || {};
  return { id: String(c.id || t.id), homeAway: c.homeAway, name: t.displayName, short: t.shortDisplayName, nick: t.name, abbr: t.abbreviation, score: c.score === undefined ? null : Number(c.score), winner: c.winner === undefined ? null : !!c.winner };
}

/** One day of one league. Returns normalised events (odds included when posted). */
async function espnScoreboard(league, day) {
  const [sport, lg] = SPORTS[league];
  const url = ESPN + "/" + sport + "/" + lg + "/scoreboard?dates=" + day;
  const j = await getJson(url);
  return (j.events || []).map((e) => {
    const comp = e.competitions[0];
    const teams = comp.competitors.map(teamOf);
    return { league, eventId: String(e.id), date: e.date, name: e.name, url, status: comp.status.type.name, teams, odds: comp.odds && comp.odds[0] && comp.odds[0].moneyline ? comp.odds[0].moneyline : null };
  });
}

/** Final-state read of one event from the summary endpoint. */
async function espnSummary(league, eventId) {
  const [sport, lg] = SPORTS[league];
  const url = ESPN + "/" + sport + "/" + lg + "/summary?event=" + eventId;
  const j = await getJson(url);
  const comp = j.header.competitions[0];
  return { league, eventId: String(eventId), url, status: comp.status.type.name, completed: !!comp.status.type.completed, state: comp.status.type.state, detail: comp.status.type.detail, date: comp.date, teams: comp.competitors.map(teamOf) };
}

function mlToProb(ml) {
  const n = Number(String(ml).replace("+", ""));
  if (!Number.isFinite(n)) return null;
  return n > 0 ? 100 / (n + 100) : -n / (-n + 100);
}
/** De-vig closing moneyline for one team (home/away/draw normalised). Returns probability 0..1 or null. */
function devig(moneyline, side) {
  if (!moneyline) return null;
  const raw = {};
  for (const k of ["home", "away", "draw"]) {
    const o = moneyline[k] && moneyline[k].close && moneyline[k].close.odds;
    if (o !== undefined) raw[k] = mlToProb(o);
  }
  const keys = Object.keys(raw);
  if (!raw[side] || keys.length < 2) return null;
  const tot = keys.reduce((a, k) => a + raw[k], 0);
  return raw[side] / tot;
}

/** Decide a "team X wins" market from a final summary. Draw/tie = NO. Postponed/cancelled = void. */
function sportsOutcome(sum, pickTeamId) {
  if (/POSTPONED|CANCELED|CANCELLED|SUSPENDED/.test(sum.status)) return { final: false, void: true, reason: sum.status };
  if (!sum.completed || sum.state !== "post") return { final: false, void: false, reason: sum.status };
  const t = sum.teams.find((x) => x.id === String(pickTeamId));
  if (!t) throw new Error("pick team " + pickTeamId + " not in event " + sum.eventId);
  const score = sum.teams.map((x) => x.abbr + " " + x.score + (x.winner ? " winner" : "")).join(" | ");
  return { final: true, void: false, side: t.winner === true ? "yes" : "no", score };
}

/** Pyth PriceUpdateV2 (push oracle) read straight from chain, no Hermes. */
async function pythSol() {
  const { Connection, PublicKey } = require("@solana/web3.js"); // lazy: the serverless score endpoint never needs it
  const conn = new Connection(MAINNET_RPC, "confirmed");
  const ctx = await conn.getAccountInfoAndContext(new PublicKey(PYTH_SOL_USD_ACCOUNT));
  const d = ctx.value.data;
  // 8 discriminator + 32 write_authority + 1 verification level, then PriceFeedMessage
  let o = 8 + 32;
  const verification = d.readUInt8(o); o += 1;
  if (verification !== 1) throw new Error("pyth account not fully verified: " + verification);
  const feedId = d.subarray(o, o + 32).toString("hex"); o += 32;
  const price = d.readBigInt64LE(o); o += 8;
  const conf = d.readBigUInt64LE(o); o += 8;
  const expo = d.readInt32LE(o); o += 4;
  const publishTime = Number(d.readBigInt64LE(o));
  const scale = Math.pow(10, expo);
  return { account: PYTH_SOL_USD_ACCOUNT, feedId, price: Number(price) * scale, conf: Number(conf) * scale, publishTime, slot: ctx.context.slot, url: "solana:mainnet:" + PYTH_SOL_USD_ACCOUNT };
}

async function coinbaseSol() {
  const j = await getJson("https://api.exchange.coinbase.com/products/SOL-USD/ticker");
  return { price: Number(j.price), time: j.time, url: "https://api.exchange.coinbase.com/products/SOL-USD/ticker" };
}
async function coinbaseDailyStdev(days = 30) {
  const c = await getJson("https://api.exchange.coinbase.com/products/SOL-USD/candles?granularity=86400");
  const closes = c.slice(0, days + 1).reverse().map((x) => x[4]);
  const r = []; for (let i = 1; i < closes.length; i++) r.push(Math.log(closes[i] / closes[i - 1]));
  const mean = r.reduce((a, b) => a + b, 0) / r.length;
  return Math.sqrt(r.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (r.length - 1));
}
/** Standard normal CDF. */
function Phi(z) { const t = 1 / (1 + 0.2316419 * Math.abs(z)); const d = 0.3989423 * Math.exp(-z * z / 2); const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; }
/** P(S_T > K) lognormal, zero drift. */
function probAbove(spot, strike, sigmaDaily, days) { return Phi(Math.log(spot / strike) / (sigmaDaily * Math.sqrt(days))); }

async function hackathonCounts() {
  const r = await fetch(HACKATHON_URL, { headers: { "user-agent": "pinky/0.1" } });
  const html = await r.text();
  const s = html.match(/submissionCount\\?":(\d+)/), g = html.match(/registrationCount\\?":(\d+)/);
  if (!s || !g) throw new Error("hackathon counts not found in page");
  return { submissions: Number(s[1]), registrations: Number(g[1]), url: HACKATHON_URL };
}

module.exports = { SPORTS, GAME_WINDOW, ymd, espnScoreboard, espnSummary, devig, mlToProb, sportsOutcome, pythSol, coinbaseSol, coinbaseDailyStdev, probAbove, Phi, hackathonCounts, getJson, HACKATHON_URL, PYTH_SOL_USD_ACCOUNT };
