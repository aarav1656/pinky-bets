import { Connection, PublicKey, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { ComputeBudgetProgram, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction } from "@solana/spl-token";
import { PmAmmClient, solscanTxUrl, solscanAccountUrl, type MarketAccount, type BetVaultAccount, type BetPositionAccount } from "@pm-amm/sdk";
import { i80f48ToNumber, priceFromReserves, estimateSwapOutput } from "@pm-amm/sdk/math";
import { cfg, PROGRAM_ID, RPC_FALLBACKS, USDC_MINT } from "./config";

let primary = 0;
/** fetch for web3.js: try the RPC list starting from the last one that answered, move on at 429 or network failure. */
const failoverFetch: typeof fetch = async (input, init) => {
  const urls = [cfg.rpcUrl, ...RPC_FALLBACKS];
  let last: Response | Error | null = null;
  for (let k = 0; k < urls.length; k++) {
    const i = (primary + k) % urls.length;
    try {
      const r = await fetch(urls[i], init);
      if (r.status === 429 || r.status >= 500) { last = r; continue; }
      primary = i;
      return r;
    } catch (e) { last = e as Error; }
  }
  if (last instanceof Response) return last;
  throw last ?? new Error("no RPC reachable");
};
export const connection = new Connection(cfg.rpcUrl, { commitment: "confirmed", fetch: failoverFetch, disableRetryOnRateLimit: true });
export const reader = PmAmmClient.readOnly(connection, PROGRAM_ID, USDC_MINT);
export const txUrl = (sig: string) => solscanTxUrl(sig, "devnet");
export const acctUrl = (a: string) => solscanAccountUrl(a, "devnet");

/** Confirm by polling getSignatureStatuses: no websocket, which the public devnet RPC refuses under load. */
export async function confirmByPolling(signature: string, timeoutMs = 60_000): Promise<void> {
  const t0 = Date.now();
  for (;;) {
    const st = (await retry(() => connection.getSignatureStatuses([signature], { searchTransactionHistory: true }))).value[0];
    if (st?.err) throw new Error("Transaction failed: " + JSON.stringify(st.err));
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return;
    if (Date.now() - t0 > timeoutMs) throw new Error("Transaction " + signature + " was not confirmed within " + Math.round(timeoutMs / 1000) + " s");
    await new Promise((r) => setTimeout(r, 1500));
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** The public devnet RPC rate-limits: back off on transient failures. */
export async function retry<T>(fn: () => Promise<T>, tries = 8): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      if (i >= tries || !/429|Too Many|rate limit|fetch failed|Failed to fetch|NetworkError|timed out|503|502|Blockhash not found/i.test(msg)) throw e;
      await sleep(Math.min(1200 * i, 6000) * (0.8 + Math.random() * 0.4));
    }
  }
}

export const nowSecs = () => Math.floor(Date.now() / 1000);
export const short = (s: string, n = 4) => (s.length > 2 * n + 1 ? s.slice(0, n) + "…" + s.slice(-n) : s);
export const nameOf = (n: number[]) => new TextDecoder().decode(Uint8Array.from(n)).replace(/\0+$/, "");
export const micro = (bn: { toString(): string }) => Number(bn.toString()) / 1e6;
export const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const pct = (p: number) => (p * 100).toFixed(p < 0.095 || p > 0.905 ? 1 : 0) + "%";

export interface MarketView {
  endTs: number; resolved: boolean; winning: "yes" | "no" | null;
  x: number; y: number; lEff: number; price: number; name: string;
}
/** Live pm-AMM price recomputed from reserves: P = Phi((y - x) / L_eff), L_eff = L0 * sqrt(T - t). */
export function viewMarket(m: MarketAccount, now = nowSecs()): MarketView {
  const endTs = m.endTs.toNumber();
  const x = i80f48ToNumber(m.reserveYes), y = i80f48ToNumber(m.reserveNo);
  const lEff = i80f48ToNumber(m.lZero) * Math.sqrt(Math.max(endTs - now, 1));
  const winning = m.resolved ? (m.winningSide === 1 ? "yes" : m.winningSide === 2 ? "no" : null) : null;
  const price = winning === "yes" ? 1 : winning === "no" ? 0 : priceFromReserves(x, y, lEff);
  return { endTs, resolved: m.resolved, winning, x, y, lEff, price, name: nameOf(m.name) };
}

export interface Quote { tokens: number; avgPrice: number; impact: number; priceAfter: number; minOutMicro: number; amountMicro: number; fee: number; collect: number; profit: number }
/** Fee-aware buy quote: 2% comes off the input, the rest walks the curve; 1% slippage guards minOut. */
export function quoteBuy(v: MarketView, side: "yes" | "no", usdc: number): Quote | null {
  if (!(usdc > 0)) return null;
  const amountMicro = Math.round(usdc * 1e6);
  const { output, priceAfter, priceImpact } = estimateSwapOutput(v.x, v.y, v.lEff, amountMicro * 0.98, side);
  if (!isFinite(output) || output <= 0) return null;
  const tokens = output / 1e6;
  return { tokens, avgPrice: usdc / tokens, impact: priceImpact, priceAfter, minOutMicro: Math.floor(output * 0.99), amountMicro, fee: usdc * 0.02, collect: tokens, profit: tokens - usdc };
}



/**
 * Exact output of a USDC buy, read from a devnet simulation of the very swap that will be sent.
 * The program accrues LP yield before it prices a swap, so reserves on chain are stale by up to the time since the
 * last touch and a client formula over them overshoots: the simulation is the only quote that includes accrual.
 */
export async function simulateBuy(client: PmAmmClient, owner: PublicKey, market: PublicKey, side: "yes" | "no", amountMicro: number): Promise<number> {
  const yes = client.yesMint(market), no = client.noMint(market);
  const outMint = side === "yes" ? yes : no;
  const outAta = getAssociatedTokenAddressSync(outMint, owner);
  const swap = await client.ix.swap({ signer: owner, market, direction: side === "yes" ? "usdcToYes" : "usdcToNo", amountIn: amountMicro, minOutput: 0 });
  const ixs = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }),
    createAssociatedTokenAccountIdempotentInstruction(owner, getAssociatedTokenAddressSync(yes, owner), owner, yes),
    createAssociatedTokenAccountIdempotentInstruction(owner, getAssociatedTokenAddressSync(no, owner), owner, no),
    swap,
  ];
  const { blockhash } = await retry(() => connection.getLatestBlockhash("confirmed"));
  const tx = new VersionedTransaction(new TransactionMessage({ payerKey: owner, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message());
  const [pre] = await retry(() => connection.getMultipleAccountsInfo([outAta], "confirmed"));
  const sim = await retry(() => connection.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed", accounts: { encoding: "base64", addresses: [outAta.toBase58()] } }));
  if (sim.value.err) throw new Error("swap simulation failed: " + JSON.stringify(sim.value.err) + " " + (sim.value.logs ?? []).slice(-3).join(" | "));
  const b64 = sim.value.accounts?.[0]?.data?.[0];
  if (!b64) throw new Error("swap simulation returned no token account");
  const post = tokenAmount(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
  return Math.floor((post - tokenAmount(pre?.data)) * 1e6 + 1e-6);
}

function tokenAmount(data: Uint8Array | undefined | null): number {
  if (!data || data.length < 72) return 0;
  return Number(new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(64, true)) / 1e6;
}
/** SOL and mUSDC in one RPC call. A missing token account is a real zero; an RPC failure throws instead of reading as zero. */
export async function readBalances(owner: PublicKey) {
  const ata = getAssociatedTokenAddressSync(USDC_MINT, owner);
  const [a, t] = await retry(() => connection.getMultipleAccountsInfo([owner, ata], "confirmed"), 6);
  return { sol: (a?.lamports ?? 0) / LAMPORTS_PER_SOL, usdc: tokenAmount(t?.data) };
}
/** Token balances (YES, NO) for several mints in one call. */
export async function readTokenBals(mints: PublicKey[], owner: PublicKey): Promise<number[]> {
  const atas = mints.map((m) => getAssociatedTokenAddressSync(m, owner));
  const rows = await retry(() => connection.getMultipleAccountsInfo(atas, "confirmed"), 6);
  return rows.map((r) => tokenAmount(r?.data));
}

type Fetcher<T> = { fetchMultiple(pks: PublicKey[]): Promise<(T | null)[]> };
export async function fetchMarkets(pks: PublicKey[]): Promise<(MarketAccount | null)[]> {
  if (!pks.length) return [];
  return retry(() => (reader.program.account.market as unknown as Fetcher<MarketAccount>).fetchMultiple(pks));
}
export async function fetchVaults(pks: PublicKey[]): Promise<(BetVaultAccount | null)[]> {
  if (!pks.length) return [];
  return retry(() => (reader.program.account.betVault as unknown as Fetcher<BetVaultAccount>).fetchMultiple(pks));
}
/** Every committer of a bet vault, straight from chain (memcmp on the vault field after the 8 byte discriminator). */
export async function fetchPositions(vault: PublicKey): Promise<{ owner: string; yes: number; no: number }[]> {
  const acc = reader.program.account.betPosition as unknown as { all(f: unknown[]): Promise<{ publicKey: PublicKey; account: BetPositionAccount }[]> };
  const rows = await retry(() => acc.all([{ memcmp: { offset: 8, bytes: vault.toBase58() } }]));
  return rows.map((r) => ({ owner: r.account.owner.toBase58(), yes: micro(r.account.yesAmount), no: micro(r.account.noAmount) }));
}
export const isDefaultKey = (pk: PublicKey) => pk.equals(PublicKey.default);
export { PROGRAM_ID, USDC_MINT };
