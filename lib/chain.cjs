// Shared chain plumbing: connection, signing clients, retry, faucet, price math.
const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey, SystemProgram, Transaction, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const { getAssociatedTokenAddressSync, getAccount, createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction } = require("@solana/spl-token");
const anchor = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const math = require("@pm-amm/sdk/math");

try { // minimal .env.local / .env loader, never overrides the real environment
  for (const f of [".env.local", ".env"]) {
    const p = path.join(__dirname, "..", f);
    if (!fs.existsSync(p)) continue;
    for (const line of fs.readFileSync(p, "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
    }
  }
} catch {}

const RPC_URL = process.env.RPC_URL || "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const connection = new Connection(RPC_URL, "confirmed");

class NodeWallet {
  constructor(payer) { this.payer = payer; }
  get publicKey() { return this.payer.publicKey; }
  async signTransaction(tx) { if (tx.partialSign) tx.partialSign(this.payer); else tx.sign([this.payer]); return tx; }
  async signAllTransactions(txs) { for (const t of txs) await this.signTransaction(t); return txs; }
}

function loadKeypair(file) {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))));
}
function loadKeeper() {
  const f = process.env.KEEPER_KEYPAIR;
  if (!f) throw new Error("KEEPER_KEYPAIR is not set (path to a devnet keypair json)");
  return loadKeypair(f);
}
function makeClient(kp, conn = connection) {
  const provider = new anchor.AnchorProvider(conn, new NodeWallet(kp), { commitment: "confirmed" });
  return PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
}
function readClient(conn = connection) { return PmAmmClient.readOnly(conn, PROGRAM_ID, USDC_MINT); }

/** The public devnet RPC rate-limits hard: retry transient failures with backoff. */
async function retry(label, fn, tries = 7) {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (e) {
      const msg = String((e && e.message) || e);
      if (i >= tries || !/429|Too Many Requests|rate limit|block height exceeded|Blockhash not found|fetch failed|ECONNRESET|ETIMEDOUT|socket hang up|timed out|503|502/i.test(msg)) throw e;
      await sleep(3000 * i);
    }
  }
}

async function usdcBalance(owner) {
  const ata = getAssociatedTokenAddressSync(USDC_MINT, owner, true);
  try { return Number((await getAccount(connection, ata)).amount) / 1e6; } catch { return 0; }
}
async function solBalance(owner) { return (await connection.getBalance(owner, "confirmed")) / LAMPORTS_PER_SOL; }

async function faucet(wallet, role = "player") {
  const r = await fetch(FAUCET_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: String(wallet), role }) });
  const body = await r.json().catch(() => ({}));
  return { status: r.status, ...body };
}

/** One tx: SOL + mUSDC from funder to dest (creates dest ATA). */
async function fund(funderKp, dest, sol, usdc) {
  const ixs = [];
  if (sol > 0) ixs.push(SystemProgram.transfer({ fromPubkey: funderKp.publicKey, toPubkey: dest, lamports: Math.round(sol * LAMPORTS_PER_SOL) }));
  if (usdc > 0) {
    const src = getAssociatedTokenAddressSync(USDC_MINT, funderKp.publicKey, true);
    const dst = getAssociatedTokenAddressSync(USDC_MINT, dest, true);
    ixs.push(createAssociatedTokenAccountIdempotentInstruction(funderKp.publicKey, dst, dest, USDC_MINT));
    ixs.push(createTransferInstruction(src, dst, funderKp.publicKey, Math.round(usdc * 1e6)));
  }
  const tx = new Transaction().add(...ixs);
  tx.feePayer = funderKp.publicKey;
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.sign(funderKp);
  const sig = await connection.sendRawTransaction(tx.serialize());
  await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  return sig;
}

/** Live price of a market account: P(yes) in 0..1. */
function marketPrice(m, nowSecs = Math.floor(Date.now() / 1000)) {
  const end = Number(m.endTs.toString());
  const lEff = math.i80f48ToNumber(m.lZero) * Math.sqrt(Math.max(end - nowSecs, 1));
  return math.priceFromReserves(math.i80f48ToNumber(m.reserveYes), math.i80f48ToNumber(m.reserveNo), lEff);
}
/** Fee-aware minOutput (micro units) for a buy of amountMicro with slippage fraction. */
function minOutBuy(m, side, amountMicro, slippage = 0.01, nowSecs = Math.floor(Date.now() / 1000)) {
  const end = Number(m.endTs.toString());
  const lEff = math.i80f48ToNumber(m.lZero) * Math.sqrt(Math.max(end - nowSecs, 1));
  const { output } = math.estimateSwapOutput(math.i80f48ToNumber(m.reserveYes), math.i80f48ToNumber(m.reserveNo), lEff, amountMicro * 0.98, side);
  return Math.floor(output * (1 - slippage));
}
const nameOf = (m) => Buffer.from(m.name).toString("utf8").replace(/\0+$/, "");

module.exports = { RPC_URL, PROGRAM_ID, USDC_MINT, FAUCET_URL, sleep, connection, NodeWallet, loadKeypair, loadKeeper, makeClient, readClient, retry, usdcBalance, solBalance, faucet, fund, marketPrice, minOutBuy, nameOf, math, PmAmmClient, anchor };
