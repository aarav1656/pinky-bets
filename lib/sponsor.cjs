// Gas sponsorship for fresh burner wallets: a tiny SOL drip from the keeper so a first trade can pay rent and fees.
// Guards: valid pubkey, wallet holds mUSDC (it went through the faucet), wallet is below the threshold,
// one drip per wallet, a global SOL cap, and a floor the keeper wallet never drops under.
const { PublicKey } = require("@solana/web3.js");
const chain = require("./chain.cjs");
const store = require("./store.cjs");

const DRIP_SOL = Number(process.env.SPONSOR_DRIP_SOL || 0.006);
const MAX_TOTAL_SOL = Number(process.env.SPONSOR_MAX_SOL || 0.04);
const KEEPER_FLOOR_SOL = Number(process.env.SPONSOR_KEEPER_FLOOR || 0.012);
const NEEDS_BELOW = 0.004;

class SponsorError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

async function sponsor(pubkeyStr) {
  let owner;
  try { owner = new PublicKey(String(pubkeyStr)); if (!PublicKey.isOnCurve(owner.toBytes())) throw new Error("off curve"); } catch { throw new SponsorError(400, "invalid pubkey"); }
  const key = "sponsored:" + owner.toBase58();
  if (store.kvGet(key)) throw new SponsorError(429, "this wallet already received its gas drip");
  const [sol, usdc] = await Promise.all([chain.solBalance(owner), chain.usdcBalance(owner)]);
  if (sol >= NEEDS_BELOW) return { ok: true, sent: 0, note: "wallet already has gas" };
  if (usdc < 1) throw new SponsorError(412, "claim mUSDC from the faucet first");
  const spent = Number(store.kvGet("sponsor_total") || 0);
  if (spent + DRIP_SOL > MAX_TOTAL_SOL + 1e-9) throw new SponsorError(503, "gas sponsorship pool is empty");
  const keeper = chain.loadKeeper();
  if ((await chain.solBalance(keeper.publicKey)) - DRIP_SOL < KEEPER_FLOOR_SOL) throw new SponsorError(503, "gas sponsorship pool is empty");
  store.kvSet(key, "pending"); // claim the slot before the send so concurrent requests cannot double-drip
  try {
    const sig = await chain.retry("sponsor", () => chain.fund(keeper, owner, DRIP_SOL, 0));
    store.kvSet(key, sig);
    store.kvSet("sponsor_total", spent + DRIP_SOL);
    return { ok: true, sent: DRIP_SOL, signature: sig };
  } catch (e) {
    store.db.prepare("DELETE FROM kv WHERE k=?").run(key);
    throw e;
  }
}

module.exports = { sponsor, SponsorError, DRIP_SOL, MAX_TOTAL_SOL };
