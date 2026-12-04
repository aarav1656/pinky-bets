// E2E proof: real devnet, three wallets, a bet vault resolved by the production resolver.
// E2E_FLIP=1 passes the wrong side to resolveBetVault: the payout assertions must go red.
const fs = require("fs");
const path = require("path");
const { Keypair, PublicKey, SystemProgram, Transaction, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const { getAssociatedTokenAddressSync, getAccount } = require("@solana/spl-token");
const c = require("../lib/chain.cjs");
const S = require("../lib/sources.cjs");
const { resolve } = require("../lib/resolver.cjs");

const FLIP = process.env.E2E_FLIP === "1";
const COMMIT_SECS = 60;
const MARKET_SECS = Number(process.env.E2E_MARKET_SECS || 420);
const SOL_TARGET = Number(process.env.E2E_SOL_TARGET || 0.01); // per wallet; measured spend is logged at the end
const KEEP_LAMPORTS = 2_000_000; // left in each wallet on sweep
const DESCRIPTOR = { kind: "sports", league: "nfl", eventId: "401873096", pickTeamId: "12" };
const KEYS_DIR = path.join(__dirname, "..", ".keys");
const solscan = (sig) => "https://solscan.io/tx/" + sig + "?cluster=devnet";
const usd = (n) => (n >= 0 ? "+" : "") + n.toFixed(4);
const t0 = Date.now();
const stamp = () => "[" + String(Math.round((Date.now() - t0) / 1000)).padStart(4) + "s]";
const log = (...a) => console.log(stamp(), ...a);
const txs = [];
const rec = (label, sig) => { txs.push({ label, sig }); log("tx", label.padEnd(22), solscan(sig)); return sig; };
// public devnet RPC is shared and rate limits by IP: wait out 429 bursts instead of aborting a 9 minute run
async function R(label, fn, tries = 40) {
  for (let i = 1; ; i++) {
    try { return await c.retry(label, fn, 3); } catch (e) {
      const msg = String((e && e.message) || e);
      if (i >= tries || !/429|Too Many Requests|rate limit|fetch failed|ECONNRESET|ETIMEDOUT|timed out|503|502|block height exceeded|Blockhash not found/i.test(msg)) throw e;
      await c.sleep(Math.min(4000 * i, 20000));
    }
  }
}

/** Chain-time gated instructions can land a slot early against local time: retry a few times on a program error. */
async function until(label, fn, tries = 10) {
  for (let i = 1; ; i++) {
    try { return await R(label, fn); } catch (e) {
      if (i >= tries) throw e;
      log("  " + label + " not accepted yet (" + String((e && e.message) || e).slice(0, 90) + "), retry " + i + "/" + tries);
      await c.sleep(5000);
    }
  }
}

// Confirm by polling getSignatureStatuses: signature websockets are rate limited on the shared public RPC and an unhandled ws rejection kills the process.
c.connection.confirmTransaction = async (strategy) => {
  const sig = typeof strategy === "string" ? strategy : strategy.signature;
  const lastValid = typeof strategy === "string" ? null : strategy.lastValidBlockHeight;
  for (;;) {
    const st = await R("status", () => c.connection.getSignatureStatuses([sig], { searchTransactionHistory: true }));
    const v = st.value[0];
    if (v) {
      if (v.err) throw new Error("Transaction " + sig + " failed: " + JSON.stringify(v.err));
      if (v.confirmationStatus === "confirmed" || v.confirmationStatus === "finalized") return { context: st.context, value: { err: null } };
    }
    if (lastValid && (await R("height", () => c.connection.getBlockHeight("confirmed"))) > lastValid) throw new Error("block height exceeded for " + sig);
    await c.sleep(1500);
  }
};

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  log((ok ? "PASS " : "FAIL ") + name + (detail ? "  [" + detail + "]" : ""));
}

function wallet(name) {
  fs.mkdirSync(KEYS_DIR, { recursive: true });
  const f = path.join(KEYS_DIR, "e2e-" + name + ".json");
  let kp;
  if (fs.existsSync(f)) kp = c.loadKeypair(f);
  else { kp = Keypair.generate(); fs.writeFileSync(f, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 }); }
  return { name, kp, pk: kp.publicKey, client: c.makeClient(kp) };
}
const tokBal = (ata) => R("balance", async () => {
  try { return Number((await getAccount(c.connection, ata)).amount) / 1e6; } catch (e) { if (/TokenAccountNotFound|could not find/i.test(String(e && (e.name || e.message)))) return 0; throw e; }
});
const solOf = (pk) => R("sol balance", () => c.solBalance(pk));
const keeperUsdc = (pk) => R("usdc balance", () => c.usdcBalance(pk));
const usdcOf = (pk) => tokBal(getAssociatedTokenAddressSync(c.USDC_MINT, pk, true));

async function sweepSol(w, keeper) {
  const bal = await R("balance " + w.name, () => c.connection.getBalance(w.pk, "confirmed"));
  const lamports = bal - KEEP_LAMPORTS - 5000;
  if (lamports <= 0) return 0;
  const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: w.pk, toPubkey: keeper.publicKey, lamports }));
  tx.feePayer = w.pk;
  const { blockhash, lastValidBlockHeight } = await c.connection.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash; tx.sign(w.kp);
  const sig = await c.connection.sendRawTransaction(tx.serialize());
  await c.connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  rec("sweep " + w.name + " -> keeper", sig);
  return lamports / LAMPORTS_PER_SOL;
}

(async () => {
  log("pinky e2e" + (FLIP ? " (E2E_FLIP=1: resolveBetVault gets the wrong side, expect red)" : ""));
  const keeper = c.loadKeeper();
  const kc = c.makeClient(keeper);
  const keeperSol0 = await solOf(keeper.publicKey);
  log("keeper", keeper.publicKey.toBase58(), "SOL", keeperSol0.toFixed(4), "mUSDC", await keeperUsdc(keeper.publicKey));

  // 1. wallets: persisted under .keys/, topped up by exactly the shortfall
  const alice = wallet("alice"), bob = wallet("bob"), carol = wallet("carol");
  const need = [[alice, 70], [bob, 30], [carol, 20]];
  const solStart = {};
  for (const [w, usdcNeed] of need) {
    const sol = await solOf(w.pk), usdc = await usdcOf(w.pk);
    const addSol = Math.max(0, SOL_TARGET - sol), addUsdc = Math.max(0, Math.ceil((usdcNeed - usdc) * 1e6) / 1e6);
    if (addSol > 0.0005 || addUsdc > 0) {
      const sig = await R("fund " + w.name, () => c.fund(keeper, w.pk, addSol > 0.0005 ? addSol : 0, addUsdc));
      rec("fund " + w.name + " (" + addSol.toFixed(4) + " SOL, " + addUsdc + " mUSDC)", sig);
      await c.sleep(1500);
    }
    solStart[w.name] = await solOf(w.pk);
    const usdcNow = await usdcOf(w.pk);
    check(w.name + " funded on chain (SOL >= " + (SOL_TARGET - 0.001) + ", mUSDC >= " + usdcNeed + ")", solStart[w.name] >= SOL_TARGET - 0.001 && usdcNow >= usdcNeed, "SOL " + solStart[w.name].toFixed(4) + ", mUSDC " + usdcNow + ", " + w.pk.toBase58());
  }

  // 2. the real event
  const ev = await R("espn", () => S.espnSummary(DESCRIPTOR.league, DESCRIPTOR.eventId));
  const kc_ = ev.teams.find((t) => t.id === DESCRIPTOR.pickTeamId), other = ev.teams.find((t) => t.id !== DESCRIPTOR.pickTeamId);
  log("ESPN", ev.url, ev.status, kc_.abbr, kc_.score, "-", other.abbr, other.score);
  check("ESPN event is final and the picked team won", ev.status === "STATUS_FINAL" && ev.completed && kc_.winner === true && kc_.score > other.score);

  // 3. vault: keeper creates it and is the resolver
  const before = { alice: await usdcOf(alice.pk), bob: await usdcOf(bob.pk), carol: await usdcOf(carol.pk) };
  const created = await R("createBetVault", () => kc.send.createBetVault({
    name: "Chiefs beat Rams (e2e)", commitDurationSecs: COMMIT_SECS, marketDurationSecs: MARKET_SECS,
    minTotal: 2, lpBps: 5000, resolver: keeper.publicKey,
  }));
  rec("createBetVault", created.signature);
  const vault = new PublicKey(created.betVaultPda);
  log("bet vault", created.betVaultPda);
  await c.sleep(1500);
  rec("betCommit Alice YES 70", await R("commit alice", () => alice.client.send.betCommit(vault, "yes", 70)));
  await c.sleep(1500);
  rec("betCommit Bob NO 30", await R("commit bob", () => bob.client.send.betCommit(vault, "no", 30)));
  const v0 = await R("fetchBetVault", () => kc.fetchBetVault(vault));
  const commitEnd = Number(v0.commitEndTs.toString());
  check("vault holds 70 YES / 30 NO and resolver is the keeper", Number(v0.yesTotal.toString()) === 70e6 && Number(v0.noTotal.toString()) === 30e6 && v0.resolver.equals(keeper.publicKey), "yes " + v0.yesTotal + " no " + v0.noTotal);
  const waitCommit = Math.max(0, commitEnd - Math.floor(Date.now() / 1000) + 3);
  log("waiting " + waitCommit + "s for commit end");
  await c.sleep(waitCommit * 1000);

  const launched = await until("launchBetVault", () => kc.send.launchBetVault(vault));
  rec("launchBetVault", launched.signature);
  const market = new PublicKey(launched.marketPda);
  log("market", launched.marketPda);
  await c.sleep(1500);
  const v1 = await R("fetchBetVault", () => kc.fetchBetVault(vault));
  const m1 = await R("fetchMarket", () => kc.fetchMarket(market));
  const marketVault = kc.marketVault(market), vaultCollateral = kc.betVaultCollateral(vault, c.USDC_MINT);
  const marketEnd = Number(m1.endTs.toString());
  check("vault launched", v1.launched === true);
  check("priceBps == 7000", Number(v1.priceBps) === 7000, "priceBps " + v1.priceBps);
  check("effectiveLpBps == 5000", Number(v1.effectiveLpBps) === 5000, "effectiveLpBps " + v1.effectiveLpBps);
  check("market.authority == vault PDA", m1.authority.equals(vault), m1.authority.toBase58());
  log("market ends in " + (marketEnd - Math.floor(Date.now() / 1000)) + "s");

  // 4. Carol trades 20 mUSDC of YES, fee-aware minOut
  // minOut is time dependent (lEff shrinks as expiry nears): recompute from a fresh read right before each attempt
  // minOut comes from a simulation of the exact swap (the program accrues LP yield before pricing), re-quoted on SlippageExceeded
  let p0, p1, minOut, swapSig, now, m2;
  {
    const m = await R("fetchMarket", () => kc.fetchMarket(market));
    now = Math.floor(Date.now() / 1000);
    p0 = c.marketPrice(m, now);
    const bought = await c.buy(carol.client, carol.pk, market, "yes", 20_000_000, 0.01);
    swapSig = bought.signature;
    minOut = Math.floor(bought.quotedOut * 0.99);
  }
  rec("swap Carol usdcToYes 20", swapSig);
  await c.sleep(1500);
  m2 = await R("fetchMarket", () => kc.fetchMarket(market));
  p1 = c.marketPrice(m2, now);
  const carolYes = await tokBal(getAssociatedTokenAddressSync(kc.yesMint(market), carol.pk, true));
  check("Carol holds YES after the swap", carolYes > 0, carolYes.toFixed(4) + " YES, minOut " + (minOut / 1e6).toFixed(4));
  check("price moved up", p1 > p0, p0.toFixed(4) + " -> " + p1.toFixed(4));

  // 5. wait for marketEnd, run the production resolver (default 60 s two-read gap)
  const waitEnd = Math.max(0, marketEnd - Math.floor(Date.now() / 1000) + 5);
  log("waiting " + waitEnd + "s for market end");
  await c.sleep(waitEnd * 1000);
  log("resolver: lib/resolver.cjs resolve(descriptor), two ESPN reads 60 s apart");
  const res = await resolve(DESCRIPTOR);
  log("resolver ->", JSON.stringify(res));
  check("production resolver is ready and returns yes", res.ready === true && res.side === "yes" && res.proof && res.proof.reads === 2, "side " + res.side);
  const sideToSend = FLIP ? (res.side === "yes" ? "no" : "yes") : res.side;
  if (FLIP) log("E2E_FLIP: resolver said " + res.side + ", sending " + sideToSend + " to resolveBetVault");
  rec("resolveBetVault " + sideToSend, await until("resolveBetVault", () => kc.send.resolveBetVault(vault, sideToSend)));
  await c.sleep(1500);
  const resolveSig = txs[txs.length - 1].sig;
  const settleSig = rec("settleBetVault", await R("settle", () => kc.send.settleBetVault(vault)));
  await c.sleep(1500);
  const v2 = await R("fetchBetVault", () => kc.fetchBetVault(vault));
  log("settled:", v2.settled, "winningSide", v2.winningSide, "payoutPool", v2.payoutPool && v2.payoutPool.toString());
  check("on-chain winning side equals the resolver's side", (res.side === "yes" ? 1 : 2) === Number(v2.winningSide), "winningSide " + v2.winningSide + " vs resolver " + res.side);
  if (!FLIP) { // the app's /proof page reads this: a settled bet with the source fields that decided it
    const store = require("../lib/store.cjs");
    const stored = { ...DESCRIPTOR, pickName: kc_.name || "Kansas City Chiefs", sport: "NFL" };
    store.upsertCard({ pubkey: created.betVaultPda, kind: "bet", market: launched.marketPda, name: "Chiefs beat Rams (e2e)", descriptor: stored, endTs: marketEnd, commitEndTs: commitEnd, status: "resolved", createTx: created.signature });
    store.setCard(created.betVaultPda, { market: launched.marketPda, status: "resolved", winning_side: res.side });
    store.saveResolution({ pubkey: created.betVaultPda, descriptor: stored, side: res.side, proof: res.proof, txs: { resolve: resolveSig, settle: settleSig } });
    log("resolution stored: /proof/" + created.betVaultPda);
  }

  const claim = async (label, w, fn) => {
    try { rec(label, await R(label, fn)); } catch (e) { log(label + " not paid: " + String((e && (e.logs && e.logs.join(" | ") || e.message)) || e).slice(0, 160)); }
    await c.sleep(1500);
  };
  await claim("claimBet Alice", alice, () => alice.client.send.claimBet(vault));
  await claim("claimBet Bob", bob, () => bob.client.send.claimBet(vault));
  await claim("claimWinnings Carol", carol, () => carol.client.send.claimWinnings(market));

  // 6. post-conditions from on-chain token balances
  const d = { alice: (await usdcOf(alice.pk)) - before.alice, bob: (await usdcOf(bob.pk)) - before.bob, carol: (await usdcOf(carol.pk)) - before.carol };
  const left = { vault: await tokBal(vaultCollateral), market: await tokBal(marketVault) };
  log("deltas mUSDC  Alice " + usd(d.alice) + "  Bob " + usd(d.bob) + "  Carol " + usd(d.carol) + "  | left: bet vault " + left.vault.toFixed(4) + ", market vault " + left.market.toFixed(4));
  check("Alice delta in [+22.5, +25.5]", d.alice >= 22.5 && d.alice <= 25.5, usd(d.alice));
  check("Bob delta = -30.00 +- 0.01", Math.abs(d.bob + 30) <= 0.01, usd(d.bob));
  check("Carol delta in [+4.5, +7.0]", d.carol >= 4.5 && d.carol <= 7.0, usd(d.carol));
  check("bet vault balance <= 0.01", left.vault <= 0.01, left.vault.toFixed(4));
  check("market vault balance <= 0.01", left.market <= 0.01, left.market.toFixed(4));

  // sweep leftover SOL back to the keeper, report measured spend
  let swept = 0;
  for (const [w] of need) {
    const spent = solStart[w.name] - (await solOf(w.pk));
    log("SOL spent by " + w.name + ": " + spent.toFixed(5));
    swept += await R("sweep " + w.name, () => sweepSol(w, keeper));
  }
  const keeperSol1 = await solOf(keeper.publicKey);
  log("swept " + swept.toFixed(4) + " SOL to keeper; keeper SOL " + keeperSol0.toFixed(4) + " -> " + keeperSol1.toFixed(4));

  const failed = results.filter((r) => !r.ok);
  console.log("\n=== SUMMARY" + (FLIP ? " (E2E_FLIP=1)" : "") + " ===");
  console.log("vault  " + vault.toBase58() + "\nmarket " + market.toBase58());
  for (const t of txs) console.log(t.label.padEnd(34) + solscan(t.sig));
  console.log(results.length - failed.length + "/" + results.length + " assertions passed" + (failed.length ? "; FAILED: " + failed.map((f) => f.name).join("; ") : ""));
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error("E2E ABORTED:", (e && e.logs && e.logs.slice(-6).join("\n")) || (e && e.message) || e); process.exit(1); });
