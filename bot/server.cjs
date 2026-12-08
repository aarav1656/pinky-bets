// Pinky HTTP API (node:http, JSON, CORS *) and static server for app/dist with SPA fallback.
//
// Leaderboard computation (netUsdc): for every settled bet card (optionally only this chat's), read each linked
// wallet's BetPosition from chain. A winning-side stake earns its pro-rata share of the whole pot
// (stake / winning-side total * (yes total + no total)); a losing stake is lost. netUsdc = sum(payout - stake),
// in mUSDC. Pot-share is the vault's own settlement rule; AMM fees that flow back into the pot arrive on top at claim.
// Chain reads are cached for 2 minutes.
const http = require("http");
const fs = require("fs");
const path = require("path");
const { PublicKey } = require("@solana/web3.js");
const chain = require("../lib/chain.cjs");
const store = require("../lib/store.cjs");
const S = require("../lib/sources.cjs");
const link = require("../lib/link.cjs");
const cards = require("./cards.cjs");

const DIST = path.join(__dirname, "..", "app", "dist");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".txt": "text/plain", ".map": "application/json", ".wasm": "application/wasm" };

class Http extends Error { constructor(status, message) { super(message); this.status = status; } }

function send(res, status, body, headers = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
  res.writeHead(status, { "access-control-allow-origin": "*", "access-control-allow-methods": "GET,POST,OPTIONS", "access-control-allow-headers": "content-type", "content-type": "application/json; charset=utf-8", "content-length": buf.length, ...headers });
  res.end(buf);
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let n = 0; const parts = [];
    req.on("data", (c) => { n += c.length; if (n > limit) { reject(new Http(413, "body too large")); req.destroy(); } else parts.push(c); });
    req.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
    req.on("error", reject);
  });
}

// ---- small TTL cache ----
const cache = new Map();
async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.v;
  const v = await fn();
  cache.set(key, { at: Date.now(), v });
  return v;
}

let keeperPubkey = null;
function keeper() {
  if (keeperPubkey) return keeperPubkey;
  if (process.env.KEEPER_PUBKEY) return (keeperPubkey = process.env.KEEPER_PUBKEY);
  try { keeperPubkey = chain.loadKeeper().publicKey.toBase58(); } catch { keeperPubkey = null; }
  return keeperPubkey;
}

function config() {
  const botUsername = store.kvGet("botUsername") || process.env.BOT_USERNAME || null;
  return {
    programId: chain.PROGRAM_ID.toBase58(), usdcMint: chain.USDC_MINT.toBase58(), rpcUrl: process.env.PUBLIC_RPC_URL || chain.RPC_URL,
    faucetUrl: chain.FAUCET_URL, cluster: "devnet", keeper: keeper(), botUsername,
    miniAppUrl: process.env.PUBLIC_URL || (botUsername ? cards.miniAppLink(botUsername) : null),
  };
}

async function score(league, eventId) {
  if (!S.SPORTS[league]) throw new Http(400, "unknown league");
  if (!/^\d{3,12}$/.test(String(eventId))) throw new Http(400, "bad eventId");
  return cached("score:" + league + ":" + eventId, 15000, async () => {
    const s = await S.espnSummary(league, eventId);
    return { status: s.status, detail: s.detail, teams: s.teams.map((t) => ({ id: t.id, abbr: t.abbr, name: t.name, score: t.score, winner: t.winner })), url: s.url };
  });
}

async function computeLeaderboard(chatId) {
  const settled = store.listCards().filter((c) => c.kind === "bet" && c.status === "resolved" && c.winning_side && (!chatId || String(c.chat_id) === String(chatId)));
  const wallets = store.listWallets();
  if (!settled.length || !wallets.length) return [];
  const client = chain.readClient();
  const owners = wallets.map((w) => new PublicKey(w.pubkey));
  const out = new Map();
  for (const c of settled) {
    const vpk = new PublicKey(c.pubkey);
    const vault = await chain.retry("vault", () => client.fetchBetVault(vpk));
    if (!vault) continue;
    const pdas = owners.map((o) => client.betPosition(vpk, o)); // one batched getMultipleAccounts per card
    const positions = await chain.retry("positions", () => client.program.account.betPosition.fetchMultiple(pdas));
    positions.forEach((pos, i) => {
      if (!pos) return;
      const w = wallets[i];
      const net = cards.betNet(c.winning_side, { yesTotal: vault.yesTotal.toString(), noTotal: vault.noTotal.toString() }, { yesAmount: pos.yesAmount.toString(), noAmount: pos.noAmount.toString() });
      const cur = out.get(w.tg_id) || { tgId: w.tg_id, username: w.username, pubkey: w.pubkey, netUsdc: 0 };
      cur.netUsdc = Math.round((cur.netUsdc + net) * 100) / 100;
      out.set(w.tg_id, cur);
    });
  }
  return [...out.values()].sort((a, b) => b.netUsdc - a.netUsdc);
}

const lbRuns = new Map();
/** Fresh within 2 minutes; otherwise recompute, waiting up to 45 s and falling back to the last good answer. */
async function leaderboard(chatId) {
  const key = "lb:" + (chatId || "*"), hit = cache.get(key);
  if (hit && Date.now() - hit.at < 120000) return hit.v;
  if (!lbRuns.has(key)) {
    lbRuns.set(key, computeLeaderboard(chatId).then((v) => { cache.set(key, { at: Date.now(), v }); return v; }).finally(() => lbRuns.delete(key)));
    lbRuns.get(key).catch((e) => console.error("[leaderboard]", e.message));
  }
  const run = lbRuns.get(key);
  const done = await Promise.race([run.then((v) => ({ v }), () => ({ failed: true })), new Promise((r) => setTimeout(() => r({ late: true }), 45000))]);
  if (done.v) return done.v;
  if (hit) return hit.v;
  throw new Http(503, "leaderboard is computing from chain, retry shortly");
}

function serveStatic(req, res, pathname) {
  if (!fs.existsSync(path.join(DIST, "index.html"))) return send(res, 404, { error: "app not built: run the app build to create app/dist" });
  let rel = decodeURIComponent(pathname);
  let file = path.normalize(path.join(DIST, rel));
  if (file !== DIST && !file.startsWith(DIST + path.sep)) return send(res, 403, { error: "forbidden" });
  let isFile = false;
  try { isFile = fs.statSync(file).isFile(); } catch {}
  if (!isFile) {
    if (path.extname(rel)) return send(res, 404, { error: "not found" });
    file = path.join(DIST, "index.html");
  }
  const type = MIME[path.extname(file)] || "application/octet-stream";
  const cc = file.endsWith("index.html") ? "no-cache" : "public, max-age=3600";
  send(res, 200, fs.readFileSync(file), { "content-type": type, "cache-control": cc });
}

async function api(req, res, url, opts) {
  const p = url.pathname, m = req.method;
  let r;
  if (m === "GET" && p === "/api/config") r = config();
  else if (m === "GET" && p === "/api/cards") r = store.listCards().map(cards.toApiCard);
  else if (p === "/api/pots") {
    const pots = require("../lib/pots.cjs");
    let body;
    if (m === "POST") { try { body = JSON.parse(await readBody(req)); } catch (e) { if (e instanceof Http) throw e; throw new Http(400, "body is not JSON"); } }
    try { r = await pots.handle(m, body, req.socket.remoteAddress); } catch (e) { if (e instanceof pots.PotError) throw new Http(e.status, e.message); throw e; }
  }
  else if (m === "GET" && p.startsWith("/api/prices/")) {
    const since = Number(url.searchParams.get("since") || 0);
    r = store.samples(decodeURIComponent(p.slice("/api/prices/".length)), Number.isFinite(since) ? since : 0);
  } else if (m === "GET" && p === "/api/score") r = await score(url.searchParams.get("league"), url.searchParams.get("eventId"));
  else if (m === "GET" && p.startsWith("/api/proof/")) {
    const pk = decodeURIComponent(p.slice("/api/proof/".length));
    const card = store.getCard(pk), rs = store.getResolution(pk);
    if (!card || !rs) throw new Http(404, "no resolution for " + pk);
    r = { card: cards.toApiCard(card), descriptor: rs.descriptor, side: rs.side, proof: rs.proof, txs: rs.txs, resolvedAt: rs.resolvedAt };
  } else if (m === "POST" && p === "/api/sponsor") {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { if (e instanceof Http) throw e; throw new Http(400, "body is not JSON"); }
    const sp = require("../lib/sponsor.cjs");
    try { r = await sp.sponsor((body || {}).pubkey); } catch (e) { if (e instanceof sp.SponsorError) throw new Http(e.status, e.message); throw e; }
  } else if (m === "GET" && p === "/api/stats") {
    try { r = await require("../scripts/stats.cjs").computeStats(); } catch (e) { throw new Http(503, "stats unavailable: " + e.message); }
  } else if (m === "POST" && p === "/api/link") {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { if (e instanceof Http) throw e; throw new Http(400, "body is not JSON"); }
    try { r = link.handleLink(body || {}, { botToken: opts.botToken }); } catch (e) { if (e instanceof link.LinkError) throw new Http(e.status, e.message); throw e; }
  } else if (m === "GET" && p === "/api/leaderboard") r = await leaderboard(url.searchParams.get("chat"));
  else throw new Http(404, "no such endpoint");
  send(res, 200, r);
}

/** opts: {botToken, port}. Returns the http.Server (listening). */
function createServer(opts = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      if (req.method === "OPTIONS") return send(res, 204, "");
      if (url.pathname.startsWith("/api/")) return await api(req, res, url, opts);
      if (req.method !== "GET" && req.method !== "HEAD") throw new Http(405, "method not allowed");
      return serveStatic(req, res, url.pathname);
    } catch (e) {
      const status = e instanceof Http ? e.status : 500;
      if (status === 500) console.error("[server]", req.method, req.url, e.message);
      send(res, status, { error: status === 500 ? "internal error" : e.message });
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port === undefined ? Number(process.env.PORT || 8787) : opts.port, () => resolve(server));
  });
}

module.exports = { createServer, config, leaderboard, score };

if (require.main === module) {
  createServer({ botToken: process.env.BOT_TOKEN }).then((s) => console.log("pinky server on :" + s.address().port)).catch((e) => { console.error(e.message); process.exit(1); });
}
