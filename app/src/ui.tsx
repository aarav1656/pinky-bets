import { useEffect, useRef, useState, type ReactNode } from "react";
import { pct, short, txUrl, acctUrl } from "./chain";
import { sourceLabel, type Card, type PricePoint } from "./api";
import { useScore } from "./hooks";
import { tg } from "./tg";

/** YES vs NO as a rope: blue strand is YES, graphite is NO, the red flag rides the live price. */
export function Rope({ p, yes, no, size = "lg" }: { p: number; yes?: ReactNode; no?: ReactNode; size?: "lg" | "sm" }) {
  const c = Math.min(0.985, Math.max(0.015, p));
  return (
    <div className={"rope rope-" + size} style={{ ["--p" as string]: c }} role="img" aria-label={"YES " + pct(p) + ", NO " + pct(1 - p)}>
      <div className="rope-line">
        <span className="strand strand-yes" />
        <span className="strand strand-no" />
        <span className="rope-mid" />
        <span className="rope-flag">
          <span className="flag-cloth">{pct(p)}</span>
          <span className="flag-knot" />
        </span>
      </div>
      {size === "lg" && (
        <div className="rope-ends">
          <div className="end end-yes"><b>YES</b>{yes ? <span>{yes}</span> : null}</div>
          <div className="end end-no"><b>NO</b>{no ? <span>{no}</span> : null}</div>
        </div>
      )}
    </div>
  );
}

function parts(secs: number) {
  const s = Math.max(0, Math.floor(secs));
  return { d: Math.floor(s / 86400), h: Math.floor((s % 86400) / 3600), m: Math.floor((s % 3600) / 60), s: s % 60 };
}
const two = (n: number) => String(n).padStart(2, "0");

/** The countdown as an object: a ticket with split-flap tiles. */
export function Countdown({ to, now, label, doneLabel = "Time" }: { to: number; now: number; label: string; doneLabel?: string }) {
  const left = to - now;
  const pt = parts(left);
  const cells: [string, string][] = pt.d > 0 ? [[String(pt.d), "d"], [two(pt.h), "h"], [two(pt.m), "m"]] : [[two(pt.h), "h"], [two(pt.m), "m"], [two(pt.s), "s"]];
  return (
    <div className={"stub" + (left <= 0 ? " stub-done" : "")} role="timer" aria-label={label}>
      <div className="stub-label">{left <= 0 ? doneLabel : label}</div>
      <div className="flaps">
        {cells.map(([v, u], i) => (
          <div className="flap" key={i}><b>{left <= 0 ? "00" : v}</b><i>{u}</i></div>
        ))}
      </div>
    </div>
  );
}
export function Clock({ to, now }: { to: number; now: number }) {
  const left = to - now;
  if (left <= 0) return <span className="clock">closed</span>;
  const p = parts(left);
  return <span className="clock">{p.d > 0 ? p.d + "d " : ""}{two(p.h)}:{two(p.m)}:{two(p.s)}</span>;
}

const LIVE = /IN_PROGRESS|HALFTIME|END_PERIOD|FIRST_HALF|SECOND_HALF|OVERTIME|SHOOTOUT|EXTRA_TIME/;
const DONE = /FINAL|FULL_TIME/;
/** Source stamp plus the game state ESPN reports: LIVE only in progress, kickoff time before, FINAL after. */
export function SourceTag({ card, tone = "red" }: { card: Card; tone?: "red" | "ink" }) {
  const d = card.descriptor;
  const sc = useScore(d.kind === "sports" ? d.league : "", d.kind === "sports" ? d.eventId : "", d.kind === "sports");
  const label = card.sourceLabel ?? sourceLabel(d);
  let chip: ReactNode = null;
  if (d.kind !== "sports") chip = <Chip tone="good">trading</Chip>;
  else if (sc.data) {
    const s = sc.data.status;
    chip = LIVE.test(s) ? <Chip tone="red">LIVE</Chip> : DONE.test(s) ? <Chip tone="ink">FINAL</Chip> : <Chip tone="warn">{sc.data.detail || "scheduled"}</Chip>;
  }
  return <><Stamp tone={tone} tilt={tone === "ink" ? 2 : -3}>{label}</Stamp>{chip}</>;
}

/** Rubber stamp. The ink-wobble filter lives once in App. */
export function Stamp({ children, tone = "ink", tilt = -3 }: { children: ReactNode; tone?: "ink" | "red" | "good"; tilt?: number }) {
  return <span className={"stamp stamp-" + tone} style={{ transform: "rotate(" + tilt + "deg)" }}>{children}</span>;
}

export function Chip({ children, tone = "ink" }: { children: ReactNode; tone?: "ink" | "yes" | "no" | "good" | "warn" | "red" }) {
  return <span className={"chip chip-" + tone}>{children}</span>;
}

export function TxLink({ sig, label }: { sig: string; label?: string }) {
  return <a className="txlink" href={txUrl(sig)} target="_blank" rel="noopener" onClick={(e) => { if (tg.inside) { e.preventDefault(); tg.openLink(txUrl(sig)); } }}>{label ?? "Solscan"} <span className="mono">{short(sig, 5)}</span></a>;
}
export function AddrLink({ a, n = 4 }: { a: string; n?: number }) {
  return <a className="mono addr" href={acctUrl(a)} target="_blank" rel="noopener">{short(a, n)}</a>;
}

/** Price line since open. Honest: needs two samples. */
export function PriceLine({ points, live }: { points: PricePoint[]; live: number | null }) {
  const pts = [...points];
  if (live !== null) pts.push({ ts: Math.floor(Date.now() / 1000), price: live });
  if (pts.length < 2) return <div className="priceline-empty">The line draws itself once the keeper has two price samples.</div>;
  const W = 320, H = 72, t0 = pts[0].ts, t1 = pts[pts.length - 1].ts || t0 + 1;
  const x = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * (W - 8) + 4;
  const y = (p: number) => H - 6 - p * (H - 12);
  const d = pts.map((q, i) => (i ? "L" : "M") + x(q.ts).toFixed(1) + " " + y(q.price).toFixed(1)).join(" ");
  const last = pts[pts.length - 1];
  return (
    <svg className="priceline" viewBox={"0 0 " + W + " " + H} role="img" aria-label="YES price since open">
      <line x1="0" x2={W} y1={y(0.5)} y2={y(0.5)} className="pl-mid" />
      <path d={d} className="pl-path" />
      <circle cx={x(last.ts)} cy={y(last.price)} r="4" className="pl-dot" />
    </svg>
  );
}

/** The confirm control. Two pinkies hook and shake before the transaction is sent. */
export function SwearButton({ label, busyLabel, disabled, busy, onSwear, tone = "red" }: { label: string; busyLabel?: string; disabled?: boolean; busy?: boolean; onSwear(): void; tone?: "red" | "ink" }) {
  const [swearing, setSwearing] = useState(false);
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (t.current) clearTimeout(t.current); }, []);
  const fire = () => {
    if (disabled || busy || swearing) return;
    setSwearing(true);
    tg.haptic("light");
    t.current = setTimeout(() => { setSwearing(false); onSwear(); }, 620);
  };
  return (
    <button type="button" className={"btn btn-big btn-" + tone + " swear" + (swearing ? " is-swearing" : "") + (busy ? " is-busy" : "")} disabled={disabled || busy} onClick={fire}>
      <svg className="pinkies" viewBox="0 0 64 28" aria-hidden="true">
        <path className="pk pk-l" d="M3 19 H26 C33 19 33 8 26 8" />
        <path className="pk pk-r" d="M61 9 H38 C31 9 31 20 38 20" />
      </svg>
      <span>{busy ? busyLabel ?? "Sealing on devnet" : swearing ? "Shake on it" : label}</span>
    </button>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><b>{title}</b>{children && <p>{children}</p>}</div>;
}
