import { PublicKey } from "@solana/web3.js";

export const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
export const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");

/** Public devnet RPCs rate-limit shared IPs, so reads fail over down this list on 429 or a network error. */
export const RPC_FALLBACKS = ["https://solana-devnet.api.onfinality.io/public"];

export const cfg = {
  rpcUrl: (import.meta.env.VITE_RPC_URL as string | undefined) || "https://api.devnet.solana.com",
  faucetUrl: "https://pm-amm-devnet.vercel.app/api/faucet",
  apiBase: (import.meta.env.VITE_API_BASE as string | undefined) || "",
  botUsername: "pinkybet_bot",
  miniAppUrl: "", // set by /api/config only when a bot is running
  keeper: "",
};

/** Merge what the pinky server knows (bot username, faucet, keeper) over the defaults. The RPC stays the app's own. */
export async function loadConfig(): Promise<void> {
  try {
    const r = await fetch(cfg.apiBase + "/api/config", { signal: AbortSignal.timeout(3500) });
    if (!r.ok) return;
    const j = await r.json();
    if (typeof j.faucetUrl === "string" && j.faucetUrl) cfg.faucetUrl = j.faucetUrl;
    if (typeof j.botUsername === "string" && j.botUsername) cfg.botUsername = j.botUsername;
    if (typeof j.miniAppUrl === "string" && j.miniAppUrl) cfg.miniAppUrl = j.miniAppUrl;
    if (typeof j.keeper === "string") cfg.keeper = j.keeper;
  } catch {
    /* server down: defaults stay, screens show their own unreachable state */
  }
}
