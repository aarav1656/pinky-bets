import { api, ApiError, sideLabels, sourceLabel, type Proof as ProofT } from "./api";
import { useCardState } from "./cardstate";
import { PositionPanel } from "./Detail";
import { usePoll } from "./hooks";
import { Link } from "./router";
import { AddrLink, Chip, Empty, Stamp, TxLink } from "./ui";

/** Flatten the decisive JSON into receipt lines: dotted key, value. */
function flat(o: unknown, prefix = "", out: [string, string][] = []): [string, string][] {
  if (o === null || o === undefined) return out;
  if (Array.isArray(o)) { o.forEach((v, i) => flat(v, prefix + "[" + i + "]", out)); return out; }
  if (typeof o === "object") { for (const [k, v] of Object.entries(o)) flat(v, prefix ? prefix + "." + k : k, out); return out; }
  out.push([prefix, String(o)]);
  return out;
}

export function ProofPage({ pubkey }: { pubkey: string }) {
  const s = useCardState(pubkey);
  const pr = usePoll<ProofT | null>(async () => {
    try { return await api.proof(pubkey); } catch (e) { if (e instanceof ApiError && e.status === 404) return null; throw e; }
  }, 20000, [pubkey]);
  const p = pr.data;
  const d = p?.descriptor ?? s.card?.descriptor ?? null;
  const labels = d ? sideLabels(d) : { yes: "YES", no: "NO" };
  const url = p && typeof p.proof.url === "string" ? p.proof.url : null;
  const rows = p ? flat(Object.fromEntries(Object.entries(p.proof).filter(([k]) => k !== "url"))) : [];

  return (
    <div className="detail">
      <Link to={"/m/" + pubkey} className="back">\u2190 back to the slip</Link>
      <article className="slip-wrap">
        <div className="slip slip-feature">
          <div className="slip-top">
            {d && <Stamp tone="red">{p?.card?.sourceLabel ?? sourceLabel(d)}</Stamp>}
            {p ? <Chip tone="good">settled</Chip> : <Chip tone="warn">{pr.loaded ? "no ruling yet" : "reading"}</Chip>}
          </div>
          <h1 className="slip-title">{p?.card?.name ?? s.card?.name ?? "Proof"}</h1>
          {p && <p className="verdictline">Ruled <b>{(p.side ?? "void").toUpperCase()}</b>{p.side ? " (" + (p.side === "yes" ? labels.yes : labels.no) + ")" : ""} on {new Date(p.resolvedAt * 1000).toLocaleString()}</p>}
        </div>
      </article>

      {pr.error && !p && <Empty title="The proof desk is not answering">The server holds the signed source payloads. It retries on its own.</Empty>}
      {pr.loaded && !p && !pr.error && <Empty title="No ruling on file yet">The keeper writes the source payload and both transaction signatures here the moment it resolves this card.</Empty>}

      {p && (
        <section className="panel">
          <h2 className="rule-title"><span>What decided it</span><small>fields the resolver read</small></h2>
          {url && <p className="srcline">Source <a className="mono" href={url} target="_blank" rel="noopener">{url}</a></p>}
          <dl className="ledger receipt">
            {rows.map(([k, v]) => <div key={k}><dt className="mono">{k}</dt><dd className="mono">{v}</dd></div>)}
          </dl>
          <h2 className="rule-title"><span>On chain</span><small>devnet</small></h2>
          <dl className="ledger">
            {p.txs.resolve && <div><dt>Resolve</dt><dd><TxLink sig={p.txs.resolve} /></dd></div>}
            {p.txs.settle && <div><dt>Settle</dt><dd><TxLink sig={p.txs.settle} /></dd></div>}
            <div><dt>Card</dt><dd><AddrLink a={pubkey} n={6} /></dd></div>
          </dl>
        </section>
      )}
      {s.kind && <PositionPanel s={s} labels={labels} />}
    </div>
  );
}
