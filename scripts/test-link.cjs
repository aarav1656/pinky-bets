// POST /api/link against a live in-process server. The bot token here is generated locally for the test, never a real one.
const os = require("os");
const path = require("path");
const crypto = require("crypto");
process.env.PINKY_DB = path.join(os.tmpdir(), "pinky-test-link-" + process.pid + ".sqlite");
const assert = require("assert");
const { Keypair } = require("@solana/web3.js");
const { createServer } = require("../bot/server.cjs");
const store = require("../lib/store.cjs");

const TOKEN = crypto.randomInt(1e9, 9e9) + ":" + crypto.randomBytes(24).toString("base64url");
const hmac = (k, d) => crypto.createHmac("sha256", k).update(d).digest();

function signedInitData(token, { userId, authDate, extra = {} }) {
  const fields = { auth_date: String(authDate), query_id: "AAH" + crypto.randomBytes(6).toString("hex"), user: JSON.stringify({ id: userId, first_name: "Test", username: "tester" + userId }), ...extra };
  const check = Object.keys(fields).sort().map((k) => k + "=" + fields[k]).join("\n");
  const hash = hmac(hmac("WebAppData", token), check).toString("hex");
  return new URLSearchParams({ ...fields, hash }).toString();
}
const flip = (hex) => hex.slice(0, -1) + (hex.slice(-1) === "0" ? "1" : "0");
function withHash(initData, fn) { const p = new URLSearchParams(initData); p.set("hash", fn(p.get("hash"))); return p.toString(); }

(async () => {
  const server = await createServer({ botToken: TOKEN, port: 0 });
  const base = "http://127.0.0.1:" + server.address().port;
  const post = async (body) => { const r = await fetch(base + "/api/link", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() }; };
  const now = Math.floor(Date.now() / 1000);
  const pubkey = Keypair.generate().publicKey.toBase58();
  const good = signedInitData(TOKEN, { userId: 777001, authDate: now });
  const results = [];
  const check = (name, got, want) => { results.push(name + ": " + got.status); assert.strictEqual(got.status, want, name + " expected " + want + " got " + got.status + " " + JSON.stringify(got.json)); };

  const ok = await post({ initData: good, pubkey });
  check("valid", ok, 200);
  assert.deepStrictEqual(ok.json, { ok: true, tgId: "777001" });
  assert.strictEqual(store.walletOf("777001").pubkey, pubkey, "link persisted");

  const other = Keypair.generate().publicKey.toBase58();
  check("flipped hash char", await post({ initData: withHash(good, flip), pubkey: other }), 401);
  check("auth_date 2h old", await post({ initData: signedInitData(TOKEN, { userId: 777002, authDate: now - 7200 }), pubkey: other }), 401);
  check("signed with another token", await post({ initData: signedInitData("1:" + crypto.randomBytes(24).toString("base64url"), { userId: 777003, authDate: now }), pubkey: other }), 401);
  const tampered = new URLSearchParams(good); tampered.set("user", JSON.stringify({ id: 999999, first_name: "Evil" }));
  check("user swapped, hash kept", await post({ initData: tampered.toString(), pubkey: other }), 401);
  check("hash missing", await post({ initData: good.replace(/&?hash=[0-9a-f]+/, ""), pubkey: other }), 401);
  check("bad pubkey", await post({ initData: good, pubkey: "not-a-key" }), 400);
  check("pubkey wrong length", await post({ initData: good, pubkey: "11111111111111111111111111" }), 400);
  assert.strictEqual(store.walletOf("999999"), undefined, "tampered user must not be linked");
  assert.strictEqual(store.walletOf("777001").pubkey, pubkey, "rejected requests left the link untouched");
  assert.strictEqual(store.listWallets().length, 1, "only the valid request wrote a row");

  console.log(results.join("\n"));
  console.log("test-link: all assertions passed");
  server.close();
})().catch((e) => { console.error("test-link FAILED:", e.message); process.exit(1); });
