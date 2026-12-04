import { useMemo } from "react";
import { PublicKey } from "@solana/web3.js";
import type { BetVaultAccount, MarketAccount } from "@pm-amm/sdk";
import type { Card } from "./api";
import { fetchMarkets, fetchVaults, isDefaultKey, reader, retry, viewMarket, type MarketView } from "./chain";
import { useCards, useNow, usePoll } from "./hooks";

export type Phase = "commit" | "waiting" | "trading" | "closed" | "resolved" | "void" | "refund";

export interface CardState {
  pubkey: string;
  card: Card | null;
  kind: "house" | "bet" | null;
  vault: BetVaultAccount | null;
  marketPk: string | null;
  market: MarketAccount | null;
  view: MarketView | null;
  phase: Phase | null;
  winning: "yes" | "no" | null;
  loaded: boolean;
  error: string | null;
  reload(): void;
}

interface Raw { kind: "house" | "bet" | null; vault: BetVaultAccount | null; marketPk: string | null; market: MarketAccount | null }

/** Chain truth for one card: the vault and/or market account, polled every 8 s. Works for cards the server has not listed too. */
export function useCardState(pubkey: string): CardState {
  const cards = useCards();
  const card = useMemo(() => cards.data?.find((c) => c.pubkey === pubkey || c.market === pubkey) ?? null, [cards.data, pubkey]);
  const hint = card?.kind ?? null;
  const raw = usePoll<Raw>(async () => {
    const pk = new PublicKey(pubkey);
    if (hint !== "house") {
      const [v] = await fetchVaults([pk]).catch(() => [null]);
      if (v) {
        let marketPk: string | null = null, market: MarketAccount | null = null;
        if (v.launched && !isDefaultKey(v.market)) { marketPk = v.market.toBase58(); [market] = await fetchMarkets([v.market]); }
        return { kind: "bet", vault: v, marketPk, market };
      }
    }
    const [m] = await fetchMarkets([pk]).catch(() => [null]);
    if (m) return { kind: "house", vault: null, marketPk: pubkey, market: m };
    if (hint === "house") throw new Error("market account not found on devnet");
    const v2 = await retry(() => reader.fetchBetVault(pk)).catch(() => null);
    if (v2) return { kind: "bet", vault: v2, marketPk: null, market: null };
    throw new Error("no pm-AMM market or bet vault at this address on devnet");
  }, 8000, [pubkey, hint]);
  const now = useNow();
  const d = raw.data;
  const view = d?.market ? viewMarket(d.market, now) : null;
  let phase: Phase | null = null;
  let winning: "yes" | "no" | null = null;
  if (d) {
    if (d.kind === "house" && view) {
      phase = view.resolved ? "resolved" : now < view.endTs ? "trading" : "closed";
      winning = view.winning;
    } else if (d.vault) {
      const v = d.vault;
      if (v.voided) phase = "void";
      else if (v.refunding) phase = "refund";
      else if (v.settled) { phase = "resolved"; winning = v.winningSide === 1 ? "yes" : v.winningSide === 2 ? "no" : null; }
      else if (v.launched) phase = view && now < view.endTs && !view.resolved ? "trading" : "closed";
      else phase = now < v.commitEndTs.toNumber() ? "commit" : "waiting";
    }
  }
  return { pubkey, card, kind: d?.kind ?? hint, vault: d?.vault ?? null, marketPk: d?.marketPk ?? null, market: d?.market ?? null, view, phase, winning, loaded: raw.loaded && (cards.loaded || !!d), error: d ? null : raw.error, reload: raw.reload };
}
