import { Connection, PublicKey, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PmAmmClient, solscanTxUrl, solscanAccountUrl, type MarketAccount, type BetVaultAccount, type BetPositionAccount } from "@pm-amm/sdk";
import { i80f48ToNumber, priceFromReserves, estimateSwapOutput, phi, capitalPhi, phiInv } from "@pm-amm/sdk/math";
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
export const connection = new Connection(cfg.rpcUrl, { commitment: "confirmed", fetch: failoverFetch });
export const reader = PmAmmClient.readOnly(connection, PROGRAM_ID, USDC_MINT);
export const txUrl = (sig: string) => solscanTxUrl(sig, "devnet");
export const acctUrl = (a: string) => solscanAccountUrl(a, "devnet");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** The public devnet RPC rate-limits: back off on transient failures. */
export async function retry<T>(fn: () => Promise<T>, tries = 5): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      if (i >= tries || !/429|Too Many|rate limit|fetch failed|Failed to fetch|NetworkError|timed out|503|502|Blockhash not found/i.test(msg)) throw e;
      await sleep(1200 * i);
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

/** Bet vault payout model (port of oracle/sim_bet_vault.py with no outside trades). Amounts in mUSDC. */
export function simBet(yes: number, no: number, lpShare: number) {
  const T = yes + no;
  if (T <= 0) return { potIfYes: 0, potIfNo: 0, p: 0.5 };
  const p = yes / T, lp = T * lpShare, kept = T - lp;
  let x = 0, y = 0, yesHeld = 0, noHeld = 0;
  if (lp > 0 && p > 0 && p < 1) {
    const u = phiInv(p);
    const cy = u * p + phi(u), cx = cy - u;
    const L = lp / Math.max(cx, cy);
    x = cx * L; y = cy * L; yesHeld = lp - x; noHeld = lp - y;
  }
  return { potIfYes: kept + yesHeld + x, potIfNo: kept + noHeld + y, p };
}
/** What a new stake pays if its side wins, given the tab as it stands. */
export function betPayout(yesTotal: number, noTotal: number, side: "yes" | "no", stake: number, lpBps: number) {
  const ny = yesTotal + (side === "yes" ? stake : 0), nn = noTotal + (side === "no" ? stake : 0);
  const T = ny + nn;
  const fav = T > 0 ? Math.max(ny, nn) / T : 1;
  const lp = Math.min(lpBps / 1e4, fav);
  const s = simBet(ny, nn, lp);
  const pot = side === "yes" ? s.potIfYes : s.potIfNo;
  const sideTotal = side === "yes" ? ny : nn;
  const win = sideTotal > 0 ? (stake / sideTotal) * pot : 0;
  return { win, profit: win - stake, oddsYes: s.p };
}
export { capitalPhi };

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
