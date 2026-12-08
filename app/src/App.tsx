import { useEffect, useState } from "react";
import { Board } from "./Board";
import { Detail } from "./Detail";
import { NewPot } from "./NewPot";
import { ProofPage } from "./Proof";
import { StatsPage } from "./Stats";
import { WalletChip, WalletSheet } from "./WalletSheet";
import { Link, go, useRoute } from "./router";
import { tg } from "./tg";
import { Empty } from "./ui";

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function App() {
  const route = useRoute();
  const [sheet, setSheet] = useState(false);

  // Deep link: ?startapp=<pubkey> (or Telegram start_param) opens that card once.
  useEffect(() => {
    const sp = tg.startParam;
    if (sp && B58.test(sp) && location.pathname === "/") go("/m/" + sp, true);
  }, []);

  return (
    <>
      <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
        <filter id="ink" x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="4" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="1.6" />
        </filter>
      </svg>
      <header className="masthead">
        <Link to="/" className="wordmark" aria-label="Pinky home">
          <svg viewBox="0 0 40 24" aria-hidden="true"><path d="M2 17 H15 C21 17 21 6 15 6" /><path d="M38 7 H25 C19 7 19 18 25 18" /></svg>
          <span>Pinky</span>
        </Link>
        <nav aria-label="Main">
          <Link to="/" className={route.name === "board" ? "on" : ""}>The bar</Link>
          <Link to="/new" className={route.name === "new" ? "on" : ""}>Start a pot</Link>
          <Link to="/stats" className={route.name === "stats" ? "on" : ""}>Stats</Link>
        </nav>
        <WalletChip onOpen={() => setSheet(true)} />
      </header>
      <main className="page">
        {route.name === "board" && <Board />}
        {route.name === "market" && <Detail key={route.pubkey} pubkey={route.pubkey} />}
        {route.name === "proof" && <ProofPage key={route.pubkey} pubkey={route.pubkey} />}
        {route.name === "stats" && <StatsPage />}
        {route.name === "new" && <NewPot />}
        {route.name === "missing" && <Empty title="No such page">Go back to the bar and pick a slip.</Empty>}
      </main>
      <footer className="footing">
        <span className="chip chip-warn">Solana devnet</span> Play money only. Shake on it, settle on chain.
      </footer>
      {sheet && <WalletSheet onClose={() => setSheet(false)} />}
    </>
  );
}
