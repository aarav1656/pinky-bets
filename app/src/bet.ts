import { phi, phiInv } from "@pm-amm/sdk/math";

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
