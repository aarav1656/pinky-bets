import { useState } from "react";
import { Transaction } from "@solana/web3.js";
import { api, sideLabels, sourceLabel } from "./api";
import { connection, confirmByPolling, money, pct } from "./chain";
import { usePoll } from "./hooks";
import { Link, go } from "./router";
import { Empty, Rope } from "./ui";
import { useHub } from "./wallet";

const when = (ts: number) => new Date(ts * 1000).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });

export function NewPot() {
  const hub = useHub();
  const lines = usePoll(() => api.lines(), 60000, []);
  const [pick, setPick] = useState<string | null>(null);
  const [side, setSide] = useState<"yes" | "no">("yes");
  const [stake, setStake] = useState(5);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const list = lines.data?.sources ?? [];
  const line = list.find((l) => l.id === pick) ?? list[0];
  const labels = line ? sideLabels(line.descriptor) : { yes: "", no: "" };
  const mine = line ? (side === "yes" ? line.pYes : 1 - line.pYes) : 0.5;
  const match = Math.round((stake * (1 - mine) / mine) * 100) / 100;
  const funding = hub.status === "loading" || hub.status === "funding";
  const broke = !!hub.balances && (hub.balances.usdc < stake || hub.balances.sol < 0.003);

  const start = async () => {
    if (!line || !hub.publicKey || !hub.client) return;
    setErr(null);
    try {
      setBusy("Writing the slip…");
      const built = await api.newPot(line.id, side, stake, hub.publicKey.toBase58());
      const tx = Transaction.from(Uint8Array.from(atob(built.tx), (c) => c.charCodeAt(0)) as Buffer);
      setBusy("Both stakes going in…");
      const signed = await hub.client.program.provider.wallet!.signTransaction(tx);
      const sig = await connection.sendRawTransaction(signed.serialize(), { preflightCommitment: "confirmed" });
      await confirmByPolling(sig);
      await hub.refresh().catch(() => {});
      go("/m/" + built.vault);
    } catch (e) {
      const m = String((e as Error)?.message ?? e);
      setErr(/429|rate limit/i.test(m) ? "Devnet is rate limiting right now. Tap again in a few seconds." : m.slice(0, 220));
    } finally { setBusy(null); }
  };

  return (
    <div className="detail">
      <Link to="/" className="back">← the bar</Link>
      <div className="detail-grid">
        <div className="dg-main">
          <h1 className="rule-title"><span>Start a pot</span><small>pick what settles it</small></h1>
          {lines.error && !lines.data && <Empty title="The lines are not loading">They retry on their own every minute.</Empty>}
          {!lines.loaded && <p className="note">Reading tonight's games and the SOL price…</p>}
          <ul className="tabline-list" role="radiogroup" aria-label="Settlement source">
            {list.map((l) => (
              <li key={l.id}>
                <button type="button" role="radio" aria-checked={l.id === line?.id} className={"tabline line-pick" + (l.id === line?.id ? " on" : "")} onClick={() => setPick(l.id)}>
                  <span className="tl-name">{l.name}<em>{sourceLabel(l.descriptor)} · locks {when(l.commitEndTs)}</em></span>
                  <span className="tl-price mono">{pct(l.pYes)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div className="dg-side">
          {line && (
            <section className="panel stake">
              <h2 className="rule-title"><span>Your side</span><small>the house takes the other</small></h2>
              <div className="sidepick" role="radiogroup" aria-label="Side">
                {(["yes", "no"] as const).map((s) => (
                  <button key={s} type="button" role="radio" aria-checked={side === s} className={"side side-" + s + (side === s ? " on" : "")} onClick={() => setSide(s)}><b>{s.toUpperCase()}</b><span>{labels[s]}</span></button>
                ))}
              </div>
              <div className="chips" role="group" aria-label="Stake in mUSDC">
                {[5, 10, 15, 20].map((c) => <button type="button" key={c} className={"amt" + (stake === c ? " on" : "")} onClick={() => setStake(c)}><span className="mono">{c}</span><small>mUSDC</small></button>)}
              </div>
              <Rope p={line.pYes} yes={labels.yes + " · " + money(side === "yes" ? stake : match)} no={labels.no + " · " + money(side === "no" ? stake : match)} />
              <p className="note">The pot opens at {pct(line.pYes)} YES with {money(stake + match)} mUSDC. At {when(line.commitEndTs)} it becomes a live pm-AMM market anyone can trade.</p>
              <button type="button" className="btn btn-red btn-big" disabled={!!busy || funding || broke || !hub.client} onClick={start}>
                {busy ?? (funding ? "Getting your play money…" : "Put " + stake + " mUSDC on " + side.toUpperCase())}
              </button>
              {broke && !funding && <button type="button" className="btn btn-sec btn-big" onClick={() => { hub.faucet().then((o) => { if (!o.ok) setErr(o.reason); }); }}>Get play money</button>}
              {err && <p className="note" role="alert">{err}</p>}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
