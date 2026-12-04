// Run: pnpm test. Checks the bet-vault payout model against closed-form expectations.
import { betPayout, simBet } from "../src/bet.ts";

let failed = 0;
const near = (a: number, b: number, tol: number, what: string) => {
  const ok = Math.abs(a - b) <= tol;
  console.log((ok ? "PASS " : "FAIL ") + what + " got " + a.toFixed(6) + " want " + b.toFixed(6));
  if (!ok) failed++;
};

// With no outside trades the vault's value is the whole pot, whichever side wins and whatever the LP share.
for (const lp of [0.3, 0.5, 1.0]) {
  const s = simBet(70, 30, lp);
  near(s.potIfYes, 100, 1e-9, "pot if YES, lp " + lp);
  near(s.potIfNo, 100, 1e-9, "pot if NO, lp " + lp);
}
// 10 more on YES into a 70/30 pot: the YES side holds 80 and the pot is 110, so 10 collects 10/80*110.
const y = betPayout(70, 30, "yes", 10, 5000);
near(y.win, 13.75, 1e-9, "10 on YES collects");
near(y.profit, 3.75, 1e-9, "10 on YES profit");
// 10 on NO into 70/30: NO holds 40, pot 110, so 10/40*110.
near(betPayout(70, 30, "no", 10, 5000).win, 27.5, 1e-9, "10 on NO collects");
// The long shot pays more than the favourite for the same stake.
const fav = betPayout(70, 30, "yes", 10, 5000).win, dog = betPayout(70, 30, "no", 10, 5000).win;
console.log((dog > fav ? "PASS" : "FAIL") + " underdog pays more than favourite");
if (!(dog > fav)) failed++;

if (failed) { console.log(failed + " check(s) failed"); process.exit(1); }
console.log("all bet payout checks passed");
