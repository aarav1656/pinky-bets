// Fresh-wallet drip: SOL for fees plus mUSDC to trade, from a dedicated devnet sponsor keypair (SPONSOR_KEY, base64 secret).
// Stateless caps read straight from chain: every drip carries a memo "pinky-drip <wallet> <ip-hash>", and the sponsor's recent
// signatures (memo included) give the per-wallet, per-IP and global limits for any serverless instance.
const crypto = require("crypto");
const { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction } = require("@solana/spl-token");
const { json } = require("./_lib.js");

const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const MEMO = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const DRIP_SOL = Number(process.env.DRIP_SOL || 0.01);
const DRIP_USDC = Number(process.env.DRIP_USDC || 25);
const PER_IP_DAY = Number(process.env.DRIP_PER_IP_DAY || 6), GLOBAL_DAY = 250, DAY = 86400;
const RPCS = [process.env.RPC_URL, "https://solana-devnet.api.onfinality.io/public", "https://api.devnet.solana.com"].filter(Boolean);
const inflight = new Set();

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

async function rpc(fn) {
  let last;
  for (let round = 0; round < 3; round++) {
    for (const url of RPCS) {
      try { return await fn(new Connection(url, { commitment: "confirmed", disableRetryOnRateLimit: true })); } catch (e) { last = e; if (e instanceof HttpError) throw e; }
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  console.error("sponsor rpc failed:", String(last && last.message).slice(0, 200));
  throw last;
}
const ipOf = (req) => String((req.headers["x-forwarded-for"] || "").split(",")[0] || req.socket?.remoteAddress || "unknown").trim();
const ipHash = (ip) => crypto.createHash("sha256").update("pinky:" + ip).digest("hex").slice(0, 10);

async function drip(req) {
  if (!process.env.SPONSOR_KEY) throw new HttpError(503, "sponsor wallet is not configured");
  const sponsor = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(Buffer.from(process.env.SPONSOR_KEY, "base64").toString("utf8"))));
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  let owner;
  try { owner = new PublicKey(String((body && (body.pubkey || body.wallet)) || "")); if (!PublicKey.isOnCurve(owner.toBytes())) throw new Error("off curve"); } catch { throw new HttpError(400, "invalid pubkey"); }
  const w = owner.toBase58();
  const ih = ipHash(ipOf(req));
  if (inflight.has(w)) throw new HttpError(429, "a drip for this wallet is already in flight");
  inflight.add(w);
  try {
    return await rpc(async (conn) => {
      const ata = getAssociatedTokenAddressSync(USDC_MINT, owner, true);
      const [sol, usdcAcc] = await Promise.all([conn.getBalance(owner, "confirmed"), conn.getTokenAccountBalance(ata, "confirmed").catch(() => null)]);
      const usdc = usdcAcc ? Number(usdcAcc.value.uiAmount || 0) : 0;
      if (sol >= 0.005 * LAMPORTS_PER_SOL && usdc >= 10) return { status: 200, body: { ok: true, sent: 0, note: "wallet already funded" } };
      const [sBal, sTok, sigs] = await Promise.all([
        conn.getBalance(sponsor.publicKey, "confirmed"),
        conn.getTokenAccountBalance(getAssociatedTokenAddressSync(USDC_MINT, sponsor.publicKey, true), "confirmed").catch(() => null),
        conn.getSignaturesForAddress(sponsor.publicKey, { limit: 1000 }, "confirmed"),
      ]);
      if (sBal < (DRIP_SOL + 0.01) * LAMPORTS_PER_SOL || !sTok || Number(sTok.value.uiAmount || 0) < DRIP_USDC) throw new HttpError(503, "the sponsor wallet is refilling, try again in a few minutes");
      const since = Math.floor(Date.now() / 1000) - DAY;
      const drips = sigs.filter((s) => !s.err && s.memo && s.memo.includes("pinky-drip ") && (s.blockTime || since + 1) >= since);
      if (sigs.some((s) => !s.err && s.memo && s.memo.includes("pinky-drip " + w + " "))) throw new HttpError(429, "this wallet already received its drip");
      if (drips.filter((s) => s.memo.endsWith(" " + ih)).length >= PER_IP_DAY) throw new HttpError(429, "this network already claimed " + PER_IP_DAY + " wallets today");
      if (drips.length >= GLOBAL_DAY) throw new HttpError(503, "today's drip pool is used up, it refills tomorrow");
      const ixs = [
        SystemProgram.transfer({ fromPubkey: sponsor.publicKey, toPubkey: owner, lamports: Math.round(DRIP_SOL * LAMPORTS_PER_SOL) }),
        createAssociatedTokenAccountIdempotentInstruction(sponsor.publicKey, ata, owner, USDC_MINT),
        createTransferInstruction(getAssociatedTokenAddressSync(USDC_MINT, sponsor.publicKey, true), ata, sponsor.publicKey, Math.round(DRIP_USDC * 1e6)),
        new TransactionInstruction({ keys: [], programId: MEMO, data: Buffer.from("pinky-drip " + w + " " + ih) }),
      ];
      const tx = new Transaction().add(...ixs);
      tx.feePayer = sponsor.publicKey;
      const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
      tx.recentBlockhash = blockhash;
      tx.sign(sponsor);
      const signature = await conn.sendRawTransaction(tx.serialize());
      const res = await conn.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
      if (res.value.err) throw new HttpError(502, "drip transaction failed: " + JSON.stringify(res.value.err));
      return { status: 200, body: { ok: true, sent: DRIP_SOL, usdc: DRIP_USDC, signature } };
    });
  } finally { inflight.delete(w); }
}

module.exports = async (req, res) => {
  if (req.method === "OPTIONS") { res.setHeader("access-control-allow-methods", "POST, OPTIONS"); res.setHeader("access-control-allow-headers", "content-type"); return json(res, 204, {}); }
  if (req.method !== "POST") return json(res, 405, { error: "POST a pubkey" });
  try {
    const r = await drip(req);
    json(res, r.status, r.body);
  } catch (e) {
    json(res, e.status || 502, { error: e.status ? e.message : "devnet RPC is busy, retry in a few seconds" });
  }
};
