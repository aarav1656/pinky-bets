const { json } = require("./_lib.js");
const pots = require("../lib/pots.cjs");

module.exports = async (req, res) => {
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  const ip = String((req.headers["x-forwarded-for"] || "").split(",")[0] || req.socket?.remoteAddress || "unknown").trim();
  try {
    json(res, 200, await pots.handle(req.method, body, ip));
  } catch (e) {
    if (!e.status) console.error("pots:", String(e.message).slice(0, 300));
    json(res, e.status || 502, { error: e.status ? e.message : "devnet is busy, retry in a few seconds" });
  }
};
