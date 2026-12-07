// Chain-derived traction numbers, shared by the local keeper (scripts/stats.cjs) and the serverless /api/stats.
// Parsed transactions are immutable, so a cache of per-signature events plus the newest known signature per
// account means a run only fetches what happened since: the deployed function starts from the snapshot's cache
// and reads the rest from devnet on every request.
const { PublicKey } = require("@solana/web3.js");
const C = require("./chain.cjs");

const PROGRAM = C.PROGRAM_ID.toBase58(), USDC = C.USDC_MINT.toBase58();
const FEE_BPS = 200;

/** Interesting events of one parsed transaction (empty array when it holds none). */
function eventsOf(tx, coder) {
  if (!tx || !tx.meta || tx.meta.err) return [];
  const keys = tx.transaction.message.accountKeys;
  const wallet = keys[0].pubkey.toBase58();
  const out = [];
  for (const ix of tx.transaction.message.instructions) {
    if (!ix.programId || ix.programId.toBase58() !== PROGRAM || !ix.data) continue;
    let dec;
    try { dec = coder.decode(ix.data, "base58"); } catch { continue; }
    if (!dec) continue;
    if (dec.name === "betCommit") out.push({ w: wallet, k: "commit" });
    else if (dec.name === "depositLiquidity") out.push({ w: wallet, k: "deposit" });
    else if (dec.name === "swap") {
      const dir = Object.keys(dec.data.direction)[0];
      const ev = { w: wallet, k: "swap", dir };
      if (dir === "usdcToYes" || dir === "usdcToNo") ev.buyMicro = Number(dec.data.amountIn.toString());
      else if (dir === "yesToUsdc" || dir === "noToUsdc") {
        const bal = (arr) => (arr || []).filter((b) => b.owner === wallet && b.mint === USDC).reduce((a, b) => a + Number(b.uiTokenAmount.amount), 0);
        ev.sellMicro = Math.max(0, bal(tx.meta.postTokenBalances) - bal(tx.meta.preTokenBalances));
      }
      out.push(ev);
    }
  }
  return out;
}

/** Newest-first signatures for an address; only the ones newer than the cached head are fetched. */
async function signaturesFor(conn, address, cache, pause) {
  const known = cache.addr[address] || [];
  const fresh = [];
  let before;
  for (;;) {
    const page = await C.retry("sigs", () => conn.getSignaturesForAddress(new PublicKey(address), { limit: 1000, before, until: known[0] }, "confirmed"), 12);
    for (const s of page) if (!s.err) fresh.push(s.signature);
    if (page.length < 1000) break;
    before = page[page.length - 1].signature;
    await C.sleep(pause);
  }
  cache.addr[address] = fresh.concat(known);
  return cache.addr[address];
}

/** One call per transaction (the public RPC counts a JSON-RPC batch as many requests); `workers` calls in flight. */
async function fetchTxs(conn, sigs, cache, coder, { workers, pause }) {
  let i = 0;
  await Promise.all(Array.from({ length: workers }, async () => {
    while (i < sigs.length) {
      const s = sigs[i++];
      const tx = await C.retry("tx", () => conn.getParsedTransaction(s, { maxSupportedTransactionVersion: 0, commitment: "confirmed" }), 12);
      if (tx) cache.txs[s] = eventsOf(tx, coder);
      await C.sleep(pause);
    }
  }));
}

/**
 * addrs: every market and bet-vault account to read. cache is updated in place. team: Set of excluded wallets.
 * Returns the stats object; includeTeam keeps team wallets in the figures.
 */
async function compute({ conn = C.connection, addrs, cache, team, includeTeam = false, workers = 1, pause = 350 }) {
  const coder = C.readClient(conn).program.coder.instruction;
  const sigs = new Set();
  for (const a of addrs) { for (const s of await signaturesFor(conn, a, cache, pause)) sigs.add(s); await C.sleep(pause ? 200 : 0); }
  await fetchTxs(conn, [...sigs].filter((s) => !(s in cache.txs)), cache, coder, { workers, pause });
  const wallets = new Set();
  let commits = 0, swaps = 0, buyMicro = 0, sellMicro = 0, teamActions = 0;
  for (const s of sigs) {
    for (const e of cache.txs[s] || []) {
      if (!includeTeam && team.has(e.w)) { teamActions++; continue; }
      wallets.add(e.w);
      if (e.k === "commit") commits++;
      else if (e.k === "swap") { swaps++; buyMicro += e.buyMicro || 0; sellMicro += e.sellMicro || 0; }
    }
  }
  const slot = await C.retry("slot", () => conn.getSlot("confirmed"));
  const r2 = (x) => Math.round(x * 100) / 100;
  return {
    wallets: wallets.size, commits, swaps,
    volumeUsdc: r2((buyMicro + sellMicro) / 1e6),
    feesUsdc: r2((buyMicro * FEE_BPS) / 10000 / 1e6),
    teamWallets: [...team],
    computedFromChainAt: new Date().toISOString(),
    slot, accounts: addrs.length, transactions: sigs.size, teamActionsExcluded: teamActions,
  };
}

module.exports = { eventsOf, compute };
