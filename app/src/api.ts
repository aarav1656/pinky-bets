import { cfg } from "./config";

export type Descriptor =
  | { kind: "sports"; league: string; eventId: string; pickTeamId: string; pickName: string; sport?: string }
  | { kind: "oracle"; strike: number; dir: "above" | "below"; endTs: number }
  | { kind: "hackathon"; threshold: number }
  | { kind: "referee"; referee: string; refereeName: string };

export interface Card {
  pubkey: string;
  kind: "house" | "bet";
  market: string | null;
  name: string;
  descriptor: Descriptor;
  endTs: number;
  commitEndTs: number | null;
  status: "open" | "launched" | "resolved" | "void" | "refund";
  winningSide: string | null;
  chatId: string | null;
  messageId: string | null;
  creatorTg: string | null;
  createTx: string | null;
  createdAt: number;
  sourceLabel?: string;
  stakes?: { yes: number; no: number };
}
export interface Line {
  id: string;
  descriptor: Descriptor;
  name: string;
  commitEndTs: number;
  marketEndTs: number;
  pYes: number;
}
export interface Lines { minStake: number; maxStake: number; sources: Line[] }
export interface PotTx { tx: string; vault: string; hostStake: number }
export interface Score {
  status: string;
  detail: string;
  teams: { id: string; abbr: string; name: string; score: string | number; winner?: boolean }[];
  url: string;
}
export interface Proof {
  card: Card;
  descriptor: Descriptor;
  side: string | null;
  proof: Record<string, unknown>;
  txs: { resolve?: string; settle?: string };
  resolvedAt: number;
}
export interface Stats {
  wallets: number;
  commits: number;
  swaps: number;
  volumeUsdc: number;
  feesUsdc: number;
  teamWallets: string[];
  computedFromChainAt: number | string;
  slot?: number;
  accounts?: number;
  transactions?: number;
  teamActionsExcluded?: number;
  source?: "snapshot";
  snapshotAt?: string;
}
export interface LeaderRow { tgId: string; username: string | null; pubkey: string; netUsdc: number }
export interface PricePoint { ts: number; price: number }

export class ApiError extends Error {
  constructor(public status: number, msg: string) { super(msg); }
}

async function get<T>(path: string, timeoutMs = 12000): Promise<T> {
  const r = await fetch(cfg.apiBase + path, { signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new ApiError(r.status, path + " " + r.status);
  const ct = r.headers.get("content-type") || "";
  if (!ct.includes("json")) throw new ApiError(502, path + " returned " + (ct || "no content type"));
  return r.json() as Promise<T>;
}

export const api = {
  cards: () => get<Card[]>("/api/cards"),
  lines: () => get<Lines>("/api/pots", 30000),
  async newPot(sourceId: string, side: "yes" | "no", stake: number, pubkey: string): Promise<PotTx> {
    const r = await fetch(cfg.apiBase + "/api/pots", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sourceId, side, stake, pubkey }), signal: AbortSignal.timeout(40000) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new ApiError(r.status, body.error ?? "pot builder answered " + r.status);
    return body as PotTx;
  },
  prices: (market: string, since = 0) => get<PricePoint[]>("/api/prices/" + market + "?since=" + since),
  score: (league: string, eventId: string) => get<Score>("/api/score?league=" + encodeURIComponent(league) + "&eventId=" + encodeURIComponent(eventId)),
  proof: (pubkey: string) => get<Proof>("/api/proof/" + pubkey),
  stats: () => get<Stats>("/api/stats", 60000),
  leaderboard: (chat?: string | null) => get<LeaderRow[]>("/api/leaderboard" + (chat ? "?chat=" + encodeURIComponent(chat) : "")),
  async link(initData: string, pubkey: string): Promise<boolean> {
    const r = await fetch(cfg.apiBase + "/api/link", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ initData, pubkey }) });
    return r.ok;
  },
};

/** What a YES and a NO mean for this card, in plain words. */
export function sideLabels(d: Descriptor): { yes: string; no: string } {
  switch (d.kind) {
    case "sports": return { yes: d.pickName + " win", no: "anyone else" };
    case "oracle": return d.dir === "above" ? { yes: "SOL above $" + d.strike, no: "SOL at or under $" + d.strike } : { yes: "SOL below $" + d.strike, no: "SOL at or over $" + d.strike };
    case "hackathon": return { yes: d.threshold + " or more", no: "under " + d.threshold };
    case "referee": return { yes: "gets it done", no: "does not" };
  }
}

export function sourceLabel(d: Descriptor): string {
  switch (d.kind) {
    case "sports": return "ESPN";
    case "oracle": return "Pyth + Coinbase";
    case "hackathon": return "Hackathon page";
    case "referee": return "Referee";
  }
}
