// Telegram Mini App initData verification (the trust boundary for linking a Telegram user to a wallet).
const crypto = require("crypto");
const bs58 = require("bs58").default || require("bs58");
const store = require("./store.cjs");

class LinkError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function hmac(key, data) { return crypto.createHmac("sha256", key).update(data).digest(); }

/**
 * secret = HMAC_SHA256(key="WebAppData", botToken); hash = HMAC_SHA256(secret, data_check_string).
 * data_check_string = every field except hash, sorted by key, "key=value" joined by newline.
 * Throws LinkError(401) on bad hash, stale auth_date or missing user.
 */
function verifyInitData(initData, botToken, opts = {}) {
  const maxAgeSecs = opts.maxAgeSecs === undefined ? 3600 : opts.maxAgeSecs;
  const now = opts.now === undefined ? Math.floor(Date.now() / 1000) : opts.now;
  if (typeof initData !== "string" || !initData) throw new LinkError(401, "initData missing");
  if (!botToken) throw new LinkError(500, "bot token not configured");
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) throw new LinkError(401, "hash missing or malformed");
  params.delete("hash");
  const check = [...params.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([k, v]) => k + "=" + v).join("\n");
  const expected = hmac(hmac("WebAppData", botToken), check);
  const given = Buffer.from(hash, "hex");
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) throw new LinkError(401, "bad hash");
  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate) || authDate <= 0) throw new LinkError(401, "auth_date missing");
  if (now - authDate > maxAgeSecs) throw new LinkError(401, "initData is stale");
  if (authDate - now > 300) throw new LinkError(401, "auth_date is in the future");
  let user;
  try { user = JSON.parse(params.get("user") || ""); } catch { throw new LinkError(401, "user missing"); }
  if (!user || user.id === undefined || user.id === null) throw new LinkError(401, "user missing");
  return { user: { id: String(user.id), username: user.username || null, first_name: user.first_name || null }, authDate };
}

function validPubkey(s) {
  if (typeof s !== "string" || s.length < 32 || s.length > 44) return false;
  try { return bs58.decode(s).length === 32; } catch { return false; }
}

/** Validate pubkey, verify initData, persist the link. Returns {ok:true,tgId}. Throws LinkError(400|401). */
function handleLink({ initData, pubkey }, { botToken, now } = {}) {
  if (!validPubkey(pubkey)) throw new LinkError(400, "pubkey is not a base58 32-byte public key");
  const { user } = verifyInitData(initData, botToken, { maxAgeSecs: 3600, now });
  store.linkWallet(user.id, user.username, pubkey);
  return { ok: true, tgId: user.id };
}

module.exports = { verifyInitData, handleLink, validPubkey, LinkError };
