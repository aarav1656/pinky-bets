import { useCallback, useEffect, useRef, useState } from "react";
import { PublicKey } from "@solana/web3.js";

const validKeys = (pks: string[]) => pks.filter((p) => { try { new PublicKey(p); return true; } catch { return false; } });
import type { MarketAccount, BetVaultAccount } from "@pm-amm/sdk";
import { api, type Card, type LeaderRow, type Score, type Stats } from "./api";
import { fetchMarkets, fetchVaults, nowSecs } from "./chain";

const subs = new Set<(n: number) => void>();
let ticker: ReturnType<typeof setInterval> | null = null;
/** One shared 1 s clock for every countdown and price recompute on screen. */
export function useNow(): number {
  const [n, setN] = useState(nowSecs());
  useEffect(() => {
    subs.add(setN);
    if (!ticker) ticker = setInterval(() => { const t = nowSecs(); subs.forEach((f) => f(t)); }, 1000);
    return () => { subs.delete(setN); if (!subs.size && ticker) { clearInterval(ticker); ticker = null; } };
  }, []);
  return n;
}

export interface Polled<T> { data: T | null; error: string | null; loaded: boolean; reload(): void }
export function usePoll<T>(fn: () => Promise<T>, ms: number, deps: unknown[]): Polled<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    let dead = false;
    let fails = 0;
    let loadedOnce = false;
    let t: ReturnType<typeof setTimeout> | null = null;
    setLoaded(false);
    const run = async () => {
      if (typeof document !== "undefined" && document.hidden && ms > 0 && loadedOnce) { t = setTimeout(run, ms); return; } // no polling from a hidden tab
      try { const d = await fnRef.current(); fails = 0; if (!dead) { setData(d); setError(null); } }
      catch (e) { fails++; if (!dead) setError(String((e as Error)?.message ?? e)); }
      finally { loadedOnce = true; if (!dead) setLoaded(true); }
      // Next poll: the base period, doubled per consecutive failure (cap 2 min), with jitter so tabs never sync up.
      if (!dead && ms > 0) t = setTimeout(run, Math.min(ms * 2 ** fails, 120000) * (0.8 + Math.random() * 0.4));
    };
    run().catch(() => {});
    return () => { dead = true; if (t) clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, ms, tick]);
  return { data, error, loaded, reload: useCallback(() => setTick((t) => t + 1), []) };
}

export const useCards = () => usePoll<Card[]>(() => api.cards(), 10000, []);
export const useScore = (league: string, eventId: string, on = true) => usePoll<Score | null>(() => (on ? api.score(league, eventId) : Promise.resolve(null)), on ? 30000 : 0, [league, eventId, on]);
export const useStats = () => usePoll<Stats>(() => api.stats(), 30000, []);
export const useLeaderboard = (chat: string | null) => usePoll<LeaderRow[]>(() => api.leaderboard(chat), 30000, [chat]);

/** Market accounts for a list of PDAs, one batched RPC read every 15 s. */
export function useMarketAccounts(pks: string[]) {
  const key = pks.join(",");
  return usePoll<Record<string, MarketAccount | null>>(async () => {
    const ok = validKeys(pks);
    const rows = await fetchMarkets(ok.map((p) => new PublicKey(p)));
    return Object.fromEntries(ok.map((p, i) => [p, rows[i]]));
  }, 15000, [key]);
}
export function useVaultAccounts(pks: string[]) {
  const key = pks.join(",");
  return usePoll<Record<string, BetVaultAccount | null>>(async () => {
    const ok = validKeys(pks);
    const rows = await fetchVaults(ok.map((p) => new PublicKey(p)));
    return Object.fromEntries(ok.map((p, i) => [p, rows[i]]));
  }, 15000, [key]);
}
