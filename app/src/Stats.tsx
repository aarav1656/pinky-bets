import { useStats } from "./hooks";
import { money } from "./chain";
import { AddrLink, Empty } from "./ui";

export function StatsPage() {
  const st = useStats();
  const d = st.data;
  const at = d ? new Date(typeof d.computedFromChainAt === "number" ? d.computedFromChainAt * (d.computedFromChainAt < 1e12 ? 1000 : 1) : d.computedFromChainAt).toLocaleString() : null;
  return (
    <div className="detail">
      <h1 className="page-title">The till, counted from chain</h1>
      <p className="lede">{d?.source === "snapshot" ? "A snapshot of the on-chain count, taken " + new Date(d.snapshotAt ?? "").toLocaleString() + ". " : "Every number below is recomputed from devnet accounts and transactions. "}Our own wallets are left out and listed.</p>
      {!st.loaded && !d && <p className="note" role="status">Counting from chain…</p>}
      {st.error && !d && <Empty title="The counter is not answering">The stats are computed on the server from chain reads. This page retries every half minute.</Empty>}
      {d && (
        <>
          <section className="tally">
            <div><b className="mono">{d.wallets}</b><span>unique wallets</span></div>
            <div><b className="mono">{d.commits}</b><span>pot stakes</span></div>
            <div><b className="mono">{d.swaps}</b><span>live trades</span></div>
            <div><b className="mono">{money(d.volumeUsdc)}</b><span>mUSDC volume</span></div>
            <div><b className="mono">{money(d.feesUsdc)}</b><span>mUSDC in fees</span></div>
          </section>
          <section className="panel">
            <h2 className="rule-title"><span>Team wallets, excluded</span><small>{d.teamWallets.length} addresses</small></h2>
            <ul className="addrlist">{d.teamWallets.map((a) => <li key={a}><AddrLink a={a} n={8} /></li>)}</ul>
            <p className="fine">Computed from chain at {at}{d.slot ? ", slot " + d.slot.toLocaleString() : ""}{d.accounts !== undefined && d.transactions !== undefined ? ", from " + d.accounts + " accounts and " + d.transactions + " transactions" : ""}{d.teamActionsExcluded ? "; " + d.teamActionsExcluded + " team " + (d.teamActionsExcluded === 1 ? "action" : "actions") + " left out" : ""}.</p>
          </section>
        </>
      )}
    </div>
  );
}
