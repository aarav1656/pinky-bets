import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Keypair, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { AnchorProvider } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { WalletProvider, useWallet } from "@solana/wallet-adapter-react";
import type { Wallet } from "@solana/wallet-adapter-react";
import bs58 from "bs58";
import { cfg, PROGRAM_ID, USDC_MINT } from "./config";
import { connection, readBalances, retry, confirmByPolling } from "./chain";

/** AnchorProvider that confirms by polling instead of a websocket subscription. */
class PollingProvider extends AnchorProvider {
  async sendAndConfirm(tx: Transaction | VersionedTransaction, signers?: Keypair[], opts?: ConstructorParameters<typeof AnchorProvider>[2]): Promise<string> {
    const o = opts ?? this.opts;
    if (tx instanceof VersionedTransaction) {
      if (signers) tx.sign(signers);
    } else {
      tx.feePayer = tx.feePayer ?? this.wallet.publicKey;
      if (!tx.recentBlockhash || tx.recentBlockhash === "11111111111111111111111111111111") tx.recentBlockhash = (await this.connection.getLatestBlockhash(o.preflightCommitment)).blockhash;
      if (signers) for (const s of signers) tx.partialSign(s);
    }
    const signed = await this.wallet.signTransaction(tx);
    const sig = await this.connection.sendRawTransaction(signed.serialize(), o);
    await confirmByPolling(sig);
    return sig;
  }
}
import { tg } from "./tg";
import { api } from "./api";

const KEY = "pinky_burner";
const MODE_KEY = "pinky_wallet_mode";
export type Mode = "burner" | "adapter";
export type Status = "loading" | "funding" | "ready" | "error";
export interface Balances { sol: number; usdc: number }
export type FundOutcome = { ok: true } | { ok: false; reason: string };

/** Burner key lives in Telegram CloudStorage inside Telegram, localStorage in a normal browser. */
async function loadBurner(): Promise<Keypair> {
  const saved = (await tg.cloudGet(KEY)) ?? localStorage.getItem(KEY);
  if (saved) {
    try { return Keypair.fromSecretKey(bs58.decode(saved)); } catch { /* corrupt entry: replace it */ }
  }
  const kp = Keypair.generate();
  await storeBurner(kp);
  return kp;
}
async function storeBurner(kp: Keypair) {
  const enc = bs58.encode(kp.secretKey);
  const cloud = await tg.cloudSet(KEY, enc);
  if (!cloud) localStorage.setItem(KEY, enc);
  else localStorage.removeItem(KEY);
}

function signerFor(kp: Keypair) {
  const sign = <T extends Transaction | VersionedTransaction>(tx: T): T => {
    if (tx instanceof VersionedTransaction) tx.sign([kp]); else tx.partialSign(kp);
    return tx;
  };
  return {
    publicKey: kp.publicKey,
    signTransaction: async <T extends Transaction | VersionedTransaction>(tx: T) => sign(tx),
    signAllTransactions: async <T extends Transaction | VersionedTransaction>(txs: T[]) => txs.map(sign),
  };
}

/** Asks the Pinky server for a one-time gas drip when the wallet cannot pay fees (the mUSDC faucet's SOL drip can run dry). */
export async function askGas(owner: PublicKey): Promise<string | null> {
  try {
    const r = await fetch(cfg.apiBase + "/api/sponsor", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pubkey: owner.toBase58() }) });
    const body = await r.json().catch(() => ({}));
    if (r.ok) await new Promise((res) => setTimeout(res, 1500));
    return r.ok ? null : ((body as { error?: string }).error ?? "gas drip answered " + r.status);
  } catch { return "gas drip unreachable"; }
}

/** Pinky's own sponsor first (SOL for fees plus mUSDC in one transaction, no shared daily cap), the shared PREDICT faucet as the fallback. */
export async function callFaucet(owner: PublicKey): Promise<FundOutcome> {
  try {
    const r = await fetch(cfg.apiBase + "/api/sponsor", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pubkey: owner.toBase58() }) });
    const body = await r.json().catch(() => ({}));
    if (r.ok && body.signature) { await confirmByPolling(body.signature); return { ok: true }; }
    if (r.ok) return { ok: true };
    const out = await faucetCall(owner);
    if (out.ok) { await askGas(owner); return out; }
    return { ok: false, reason: (body as { error?: string }).error ?? out.reason };
  } catch {
    const out = await faucetCall(owner);
    await askGas(owner);
    return out;
  }
}

async function faucetCall(owner: PublicKey): Promise<FundOutcome> {
  try {
    const res = await fetch(cfg.faucetUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: owner.toBase58(), role: "player" }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const wait = Number(res.headers.get("Retry-After")) || 0;
      return { ok: false, reason: (body.error as string) || "faucet " + res.status + (wait ? ", try again in " + Math.ceil(wait / 60) + " min" : "") };
    }
    if (body.signature) await confirmByPolling(body.signature);
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: "faucet unreachable (" + ((e as Error)?.message ?? e) + ")" };
  }
}

export interface Hub {
  mode: Mode;
  setMode(m: Mode): void;
  publicKey: PublicKey | null;
  client: PmAmmClient | null;
  balances: Balances | null;
  status: Status;
  error: string | null;
  linked: boolean;
  refresh(): Promise<void>;
  faucet(): Promise<FundOutcome>;
  burner: { exportKey(): string | null; importKey(s: string): Promise<void>; reset(): Promise<void> };
  adapter: { wallets: Wallet[]; connectedName: string | null; connecting: boolean; pick(name: string): void; disconnect(): Promise<void> };
}
const Ctx = createContext<Hub | null>(null);
export const useHub = () => {
  const h = useContext(Ctx);
  if (!h) throw new Error("useHub outside WalletHub");
  return h;
};

export function WalletHub({ children }: { children: ReactNode }) {
  return (
    <WalletProvider wallets={[]} autoConnect={false}>
      <Inner>{children}</Inner>
    </WalletProvider>
  );
}

function Inner({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<Mode>(() => (localStorage.getItem(MODE_KEY) === "adapter" ? "adapter" : "burner"));
  const [kp, setKp] = useState<Keypair | null>(null);
  const [balances, setBalances] = useState<Balances | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [error, setError] = useState<string | null>(null);
  const [linked, setLinked] = useState(false);
  const exported = useRef<string | null>(null);

  const w = useWallet();
  const setMode = useCallback((m: Mode) => { localStorage.setItem(MODE_KEY, m); setModeState(m); }, []);

  useEffect(() => {
    let dead = false;
    loadBurner().then((k) => { if (!dead) { exported.current = bs58.encode(k.secretKey); setKp(k); } });
    return () => { dead = true; };
  }, []);

  // Keypair.publicKey builds a new object on every read, so pin it or every effect below re-fires each render.
  const burnerPk = useMemo(() => kp?.publicKey ?? null, [kp]);
  const adapterPk = w.publicKey;
  const publicKey = useMemo(() => (mode === "burner" ? burnerPk : adapterPk ?? null), [mode, burnerPk, adapterPk]);

  const client = useMemo(() => {
    if (mode === "burner" && kp) return PmAmmClient.fromProvider(new PollingProvider(connection, signerFor(kp), { commitment: "confirmed" }), PROGRAM_ID, USDC_MINT);
    if (mode === "adapter" && w.publicKey && w.signTransaction && w.signAllTransactions) {
      const wallet = { publicKey: w.publicKey, signTransaction: w.signTransaction, signAllTransactions: w.signAllTransactions };
      return PmAmmClient.fromProvider(new PollingProvider(connection, wallet as never, { commitment: "confirmed" }), PROGRAM_ID, USDC_MINT);
    }
    return null;
  }, [mode, kp, w.publicKey, w.signTransaction, w.signAllTransactions]);

  const refresh = useCallback(async () => {
    if (!publicKey) return;
    setBalances(await readBalances(publicKey));
    setStatus((s) => (s === "error" ? "ready" : s));
    setError(null);
  }, [publicKey]);

  const faucet = useCallback(async () => {
    if (!publicKey) return { ok: false, reason: "no wallet yet" } as FundOutcome;
    const out = await callFaucet(publicKey);
    await refresh();
    return out;
  }, [publicKey, refresh]);

  // Auto-fund a burner on first load (and whenever it is low); read balances for either wallet.
  useEffect(() => {
    if (!publicKey) { setStatus(mode === "adapter" ? "ready" : "loading"); setBalances(null); return; }
    let dead = false;
    (async () => {
      try {
        setStatus("loading");
        let b = await readBalances(publicKey);
        if (dead) return;
        setBalances(b);
        if (mode === "burner" && (b.sol < 0.003 || b.usdc < 10)) {
          setStatus("funding");
          const out = await callFaucet(publicKey);
          if (dead) return;
          b = await readBalances(publicKey);
          setBalances(b);
          if (!out.ok && (b.sol === 0 || b.usdc === 0)) { setError(out.reason); setStatus("error"); return; }
        }
        setError(null);
        setStatus("ready");
      } catch (e) {
        if (!dead) { setError(/429|rate limit/i.test(String((e as Error)?.message)) ? "The public devnet RPC is rate limiting right now. Balances load as soon as it lets us through." : String((e as Error)?.message ?? e)); setStatus("error"); }
      }
    })();
    return () => { dead = true; };
  }, [publicKey, mode]);

  useEffect(() => {
    if (!publicKey) return;
    const t = setInterval(() => { refresh().catch(() => {}); }, 30000);
    return () => clearInterval(t);
  }, [publicKey, refresh]);

  // Inside Telegram: link this wallet to the Telegram user once it is ready.
  useEffect(() => {
    if (!tg.inside || !publicKey) return;
    const k = "pinky_linked_" + publicKey.toBase58();
    if (sessionStorage.getItem(k)) { setLinked(true); return; }
    api.link(tg.initData, publicKey.toBase58()).then((ok) => { if (ok) { sessionStorage.setItem(k, "1"); setLinked(true); } }).catch(() => {});
  }, [publicKey]);

  // Adapter flow: select a wallet, then connect once the adapter is attached.
  const wantConnect = useRef(false);
  useEffect(() => {
    if (wantConnect.current && w.wallet && !w.connected && !w.connecting) {
      wantConnect.current = false;
      w.connect().catch((e: unknown) => { setError(String((e as Error)?.message ?? e)); });
    }
  }, [w.wallet, w.connected, w.connecting, w]);

  const hub: Hub = {
    mode, setMode, publicKey, client, balances, status, error, linked, refresh, faucet,
    burner: {
      exportKey: () => exported.current,
      async importKey(s: string) { const k = Keypair.fromSecretKey(bs58.decode(s.trim())); await storeBurner(k); exported.current = bs58.encode(k.secretKey); setKp(k); },
      async reset() {
        const k = Keypair.generate();
        await storeBurner(k);
        exported.current = bs58.encode(k.secretKey);
        setKp(k);
      },
    },
    adapter: {
      wallets: w.wallets,
      connectedName: w.connected ? w.wallet?.adapter.name ?? null : null,
      connecting: w.connecting,
      pick(name: string) {
        setMode("adapter");
        if (w.wallet?.adapter.name === name) { w.connect().catch((e: unknown) => setError(String((e as Error)?.message ?? e))); return; }
        wantConnect.current = true;
        w.select(name as never);
      },
      async disconnect() { await w.disconnect(); setMode("burner"); },
    },
  };
  return <Ctx.Provider value={hub}>{children}</Ctx.Provider>;
}
