import { useEffect, useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { mapAnchorError } from "@pm-amm/sdk";
import { api, sideLabels, sourceLabel, type Card } from "./api";
import { cfg } from "./config";
import { useCardState, type CardState } from "./cardstate";
import { useLeaderboard, useNow, usePoll } from "./hooks";
import { betPayout } from "./bet";
import { fetchPositions, micro, money, nameOf, pct, quoteBuy, simulateBuy, readTokenBals, short, viewMarket, reader, retry } from "./chain";
import { Link } from "./router";
import { tg } from "./tg";
import { Chip, Empty, PriceLine, Rope, Stamp, Countdown, SwearButton, TxLink } from "./ui";
import { SolHelp } from "./WalletSheet";
import { useHub } from "./wallet";

const CHIPS = [2, 5, 10, 25];
const whistle = (c: Card | null) => (!c ? "until it closes" : c.descriptor.kind === "sports" ? "until the final whistle" : c.descriptor.kind === "oracle" ? "until the price check" : c.descriptor.kind === "hackathon" ? "until the count" : "until the referee calls it");

function errText(e: unknown): string {
  const m = mapAnchorError(e);
  if (m) return m.msg ? m.name + ": " + m.msg : m.name;
  const s = String((e as Error)?.message ?? e);
  if (/429|Too Many Requests|rate limit/i.test(s)) return "The public devnet RPC is rate limiting right now. Nothing was sent, tap again in a few seconds.";
  if (/User rejected|rejected the request/i.test(s)) return "Cancelled in the wallet.";
  if (/insufficient lamports|0x1\b|Attempt to debit/i.test(s)) return "Not enough devnet SOL for fees. Open the wallet and tap Get play money.";
  return s.length > 220 ? s.slice(0, 220) + "…" : s;
}

export function Detail({ pubkey }: { pubkey: string }) {
  const s = useCardState(pubkey);
  const now = useNow();
  if (!s.loaded) return <div className="slip-wrap"><div className="slip skeleton">Reading the account from devnet…</div></div>;
  if (!s.kind || !s.phase) return <Empty title="Nothing on chain at this address">{s.error ?? "Check the link."}</Empty>;
  return <Slip s={s} now={now} />;
}

function Slip({ s, now }: { s: CardState; now: number }) {
  const hub = useHub();
  const { card, vault, view, phase, kind } = s;
  const d = card?.descriptor ?? null;
  const labels = d ? sideLabels(d) : { yes: "", no: "" };
  const name = card?.name ?? (vault ? nameOf(vault.name) : view?.name ?? "Untitled");
  const yesT = vault ? micro(vault.yesTotal) : 0, noT = vault ? micro(vault.noTotal) : 0;
  const price = s.winning === "yes" ? 1 : s.winning === "no" ? 0 : view && phase !== "commit" && phase !== "waiting" ? view.price : yesT + noT > 0 ? yesT / (yesT + noT) : 0.5;
  const stubAt = phase === "commit" && vault ? vault.commitEndTs.toNumber() : view ? view.endTs : vault ? vault.marketEndTs.toNumber() : card?.endTs ?? now;
  const stubLabel = phase === "commit" ? "until the pot closes" : whistle(card);
  const share = cfg.miniAppUrl ? cfg.miniAppUrl + "?startapp=" + s.pubkey : location.origin + "/m/" + s.pubkey;
  const [copied, setCopied] = useState(false);

  const prices = usePoll(() => (s.marketPk ? api.prices(s.marketPk, 0) : Promise.resolve([])), 30000, [s.marketPk]);

  return (
    <div className="detail">
      <Link to="/" className="back">← the bar</Link>
      <div className="detail-grid">
      <div className="dg-main">
      <article className="slip-wrap">
        <div className="slip slip-feature">
          <div className="slip-top">
            {d ? <Stamp tone="red">{card?.sourceLabel ?? sourceLabel(d)}</Stamp> : <Stamp tone="ink">On chain</Stamp>}
            <span className="slip-chips">
              <Chip tone={phase === "trading" ? "good" : phase === "commit" ? "warn" : phase === "resolved" ? "good" : "ink"}>{phaseWord(phase)}</Chip>
              {kind === "bet" && <Chip>friends' pot</Chip>}
            </span>
          </div>
          <h1 className="slip-title">{name}</h1>
          <Rope p={price} yes={kind === "bet" && phase === "commit" ? labels.yes + " · " + money(yesT) : labels.yes} no={kind === "bet" && phase === "commit" ? labels.no + " · " + money(noT) : labels.no} />
          {s.winning && <div className="verdict"><Stamp tone="good" tilt={-5}>{s.winning.toUpperCase()} took it</Stamp></div>}
          <div className="slip-foot">
            {phase === "resolved" || phase === "void" || phase === "refund" ? null : <Countdown to={stubAt} now={now} label={stubLabel} doneLabel={phase === "waiting" ? "Launching" : "Called"} />}
            <div className="slip-meta">
              {phase !== "commit" && view && !view.resolved && <div><small>pool price now</small><b className="mono big">{pct(view.price)}</b></div>}
              {kind === "bet" && vault && <div><small>pot</small><b className="mono big">{money(yesT + noT)}</b></div>}
            </div>
          </div>
          <div className="slip-links">
            <button type="button" className="linkbtn" onClick={() => navigator.clipboard?.writeText(share).then(() => setCopied(true))}>{copied ? "Link copied" : "Copy the link"}</button>
            {(phase === "resolved" || phase === "void" || phase === "refund") && <Link to={"/proof/" + s.pubkey} className="linkbtn">See the proof</Link>}
          </div>
        </div>
      </article>

      {d?.kind === "sports" && <ScorePanel d={d} />}
      {kind === "bet" && vault && <PotPanel s={s} yesT={yesT} noT={noT} labels={labels} />}
      {s.marketPk && (
        <section className="panel">
          <h2 className="rule-title"><span>Price since open</span><small>sampled by the keeper every minute</small></h2>
          <PriceLine points={prices.data ?? []} live={view && !view.resolved ? view.price : null} />
        </section>
      )}
      </div>
      <div className="dg-side">
      {(phase === "commit" || phase === "trading") && <StakePanel s={s} labels={labels} />}
      {phase === "waiting" && <Empty title="The pot has closed">The keeper launches the market once both sides are in, or opens refunds if the pot cannot launch.</Empty>}
      {phase === "closed" && <Empty title="Trading is closed">The result is being read from the source. Claims open as soon as it settles.</Empty>}
      <PositionPanel s={s} labels={labels} />
      </div>
      </div>
    </div>
  );
}
const phaseWord = (p: CardState["phase"]) => ({ commit: "taking stakes", waiting: "launching", trading: "live", closed: "closed", resolved: "settled", void: "void", refund: "refund", null: "loading" } as const)[p ?? "null"];

function ScorePanel({ d }: { d: Extract<NonNullable<Card["descriptor"]>, { kind: "sports" }> }) {
  const sc = usePoll(() => api.score(d.league, d.eventId), 15000, [d.league, d.eventId]);
  const v = sc.data;
  return (
    <section className="panel scoreboard">
      <h2 className="rule-title"><span>The game</span><small>{v ? v.detail || v.status : "ESPN, refreshed every 15 s"}</small></h2>
      {sc.error && !v && <p className="note">The live score is not reachable right now. It retries on its own.</p>}
      {v && (
        <div className="score">
          {v.teams.map((t) => (
            <div key={t.id} className={"team" + (t.winner ? " won" : "") + (String(t.id) === String(d.pickTeamId) ? " picked" : "")}>
              <span className="abbr">{t.abbr}</span>
              <b className="mono pts">{t.score}</b>
              <small>{t.name}{String(t.id) === String(d.pickTeamId) ? " · your pick" : ""}</small>
            </div>
          ))}
        </div>
      )}
      {v && <a className="linkbtn" href={v.url} target="_blank" rel="noopener">Game page on ESPN</a>}
    </section>
  );
}

function PotPanel({ s, yesT, noT, labels }: { s: CardState; yesT: number; noT: number; labels: { yes: string; no: string } }) {
  const hub = useHub();
  const me = hub.publicKey?.toBase58();
  const pos = usePoll(() => fetchPositions(new PublicKey(s.pubkey)), 30000, [s.pubkey, yesT, noT]);
  const lb = useLeaderboard(tg.chatId ?? null);
  const names = useMemo(() => new Map((lb.data ?? []).map((r) => [r.pubkey, r.username ? "@" + r.username : null])), [lb.data]);
  const who = (o: string) => (o === me ? "you" : names.get(o) ?? short(o));
  const yes = (pos.data ?? []).filter((p) => p.yes > 0), no = (pos.data ?? []).filter((p) => p.no > 0);
  const col = (rows: typeof yes, side: "yes" | "no") => (
    <div className={"potcol potcol-" + side}>
      <h3>{side === "yes" ? labels.yes : labels.no}<span className="mono">{money(side === "yes" ? yesT : noT)}</span></h3>
      {rows.length === 0 ? <p className="note">Nobody yet.</p> : (
        <ul>{rows.map((r) => <li key={r.owner} className={r.owner === me ? "me" : ""}><span>{who(r.owner)}</span><i className="dots" /><b className="mono">{money(side === "yes" ? r.yes : r.no)}</b></li>)}</ul>
      )}
    </div>
  );
  return (
    <section className="panel">
      <h2 className="rule-title"><span>Who's in</span><small>read from the vault's stake accounts</small></h2>
      <div className="potcols">{col(yes, "yes")}{col(no, "no")}</div>
    </section>
  );
}

function StakePanel({ s, labels }: { s: CardState; labels: { yes: string; no: string } }) {
  const hub = useHub();
  const [side, setSide] = useState<"yes" | "no">("yes");
  const [amt, setAmt] = useState(5);
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sig, setSig] = useState<string | null>(null);
  const commit = s.phase === "commit";
  const vault = s.vault;
  const amount = custom !== "" ? Number(custom) : amt;
  const have = hub.balances?.usdc ?? 0;

  const est = useMemo(() => (!commit && s.view ? quoteBuy(s.view, side, amount) : null), [commit, s.view, side, amount]);
  // The exact output comes from a simulation of the real swap; the formula only stands in until it answers.
  const [simOut, setSimOut] = useState<{ key: string; micro: number } | null>(null);
  const simKey = side + ":" + amount + ":" + (s.marketPk ?? "");
  useEffect(() => {
    if (commit || !hub.client || !hub.publicKey || !s.marketPk || !(amount > 0) || (hub.balances?.usdc ?? 0) < amount || (hub.balances?.sol ?? 0) < 0.004) return;
    let dead = false;
    const t = setTimeout(() => {
      simulateBuy(hub.client!, hub.publicKey!, new PublicKey(s.marketPk!), side, Math.round(amount * 1e6)).then((m) => { if (!dead) setSimOut({ key: simKey, micro: m }); }).catch(() => { /* the formula quote stays */ });
    }, 450);
    return () => { dead = true; clearTimeout(t); };
  }, [commit, hub.client, hub.publicKey, hub.balances, s.marketPk, side, amount, simKey]);
  const q = useMemo(() => {
    if (!est) return null;
    if (!simOut || simOut.key !== simKey || simOut.micro <= 0) return est;
    const tokens = simOut.micro / 1e6;
    return { ...est, tokens, avgPrice: amount / tokens, minOutMicro: Math.floor(simOut.micro * 0.99), collect: tokens, profit: tokens - amount };
  }, [est, simOut, simKey, amount]);
  const approx = !simOut || simOut.key !== simKey || simOut.micro <= 0;
  const bet = commit && vault ? betPayout(micro(vault.yesTotal), micro(vault.noTotal), side, amount > 0 ? amount : 0, vault.lpBps) : null;
  const invite = !!vault && vault.allowlistLen > 0 && !!hub.publicKey && !vault.allowlist.slice(0, vault.allowlistLen).some((k) => k.equals(hub.publicKey!));
  const tooSmall = commit ? !(amount >= 1) : !(amount > 0);
  const broke = have < amount;
  const noClient = !hub.client;
  const noGas = !!hub.balances && hub.balances.sol < 0.004;
  const stakeTotal = vault ? micro(vault.yesTotal) + micro(vault.noTotal) : 0;

  const seal = async () => {
    if (!hub.client) return;
    setBusy(true); setErr(null); setSig(null);
    try {
      let signature: string;
      if (commit) signature = await hub.client.send.betCommit(new PublicKey(s.pubkey), side, amount);
      else {
        if (!s.view || !s.marketPk) throw new Error("market not loaded");
        const mk = new PublicKey(s.marketPk), amountMicro = Math.round(amount * 1e6);
        let last: unknown = null; signature = "";
        for (let attempt = 0; attempt < 3 && !signature; attempt++) { // each attempt re-quotes from a fresh simulation
          try {
            const out = await simulateBuy(hub.client, hub.publicKey!, mk, side, amountMicro);
            if (!(out > 0)) throw new Error("This size cannot be quoted. Try a smaller amount.");
            signature = await hub.client.send.swap(mk, side === "yes" ? "usdcToYes" : "usdcToNo", amountMicro, Math.floor(out * 0.99));
          } catch (e) {
            last = e;
            if (!/Slippage/i.test(String((e as Error)?.message ?? e) + JSON.stringify((e as { logs?: string[] })?.logs ?? []))) throw e;
          }
        }
        if (!signature) throw last;
      }
      setSig(signature);
      tg.haptic("success");
      await hub.refresh();
      s.reload();
    } catch (e) { setErr(errText(e)); tg.haptic("error"); } finally { setBusy(false); }
  };

  return (
    <section className="panel stake">
      <h2 className="rule-title"><span>{commit ? "Put your stake in the pot" : "Take a side"}</span><small>{commit ? "stakes lock until the market launches" : "2% fee per buy"}</small></h2>
      <div className="sidepick" role="radiogroup" aria-label="Side">
        <button type="button" role="radio" aria-checked={side === "yes"} className={"side side-yes" + (side === "yes" ? " on" : "")} onClick={() => setSide("yes")}><b>YES</b>{labels.yes && <span>{labels.yes}</span>}</button>
        <button type="button" role="radio" aria-checked={side === "no"} className={"side side-no" + (side === "no" ? " on" : "")} onClick={() => setSide("no")}><b>NO</b>{labels.no && <span>{labels.no}</span>}</button>
      </div>
      <div className="chips" role="group" aria-label="Amount in mUSDC">
        {CHIPS.map((c) => <button type="button" key={c} className={"amt" + (custom === "" && amt === c ? " on" : "")} onClick={() => { setAmt(c); setCustom(""); }}><span className="mono">{c}</span><small>mUSDC</small></button>)}
        <label className="amt amt-custom"><input inputMode="decimal" className="mono" value={custom} placeholder="other" onChange={(e) => setCustom(e.target.value.replace(/[^0-9.]/g, ""))} aria-label="Custom amount" /></label>
      </div>

      <dl className="ledger quote">
        {commit && bet && <>
          <div><dt>If {side.toUpperCase()} wins you collect</dt><dd className="mono">{money(bet.win)} <small>mUSDC</small></dd></div>
          <div><dt>Profit on {money(amount || 0)}</dt><dd className={"mono " + (bet.profit >= 0 ? "up" : "down")}>{bet.profit >= 0 ? "+" : "−"}{money(Math.abs(bet.profit))}</dd></div>
          <div><dt>Odds the pot launches at</dt><dd className="mono">{pct(bet.oddsYes)} YES</dd></div>
          <div><dt>If it goes the other way</dt><dd className="mono down">−{money(amount || 0)}</dd></div>
          {stakeTotal > 0 && <div><dt>Pot right now</dt><dd className="mono">{money(stakeTotal)}</dd></div>}
        </>}
        {!commit && q && <>
          <div><dt>You get</dt><dd className="mono">{approx ? "≈ " : ""}{q.tokens.toFixed(2)} {side.toUpperCase()} <small>tokens{approx ? ", exact figure from a live simulation when you tap Buy" : ""}</small></dd></div>
          <div><dt>Each pays 1.00 mUSDC if {side.toUpperCase()} wins, so you collect</dt><dd className="mono">{money(q.collect)}</dd></div>
          <div><dt>Profit if it lands</dt><dd className={"mono " + (q.profit >= 0 ? "up" : "down")}>{q.profit >= 0 ? "+" : "−"}{money(Math.abs(q.profit))}</dd></div>
          <div><dt>Average price paid</dt><dd className="mono">{(q.avgPrice * 100).toFixed(1)}¢</dd></div>
          <div><dt>Price impact</dt><dd className={"mono " + (q.impact > 0.05 ? "down" : "")}>{(q.impact * 100).toFixed(2)}%<small> · pool moves to {pct(q.priceAfter)}</small></dd></div>
          <div><dt>Fee (2%)</dt><dd className="mono">{money(q.fee)}</dd></div>
          <div><dt>Slippage guard</dt><dd className="mono">{approx ? "1% under the simulated output" : "min " + (q.minOutMicro / 1e6).toFixed(2) + " tokens"}</dd></div>
        </>}
      </dl>

      <SolHelp />
      {invite && <p className="note note-bad">This pot is invite-only and this wallet is not on the list.</p>}
      {broke && !noClient && <p className="note note-bad">You hold {money(have)} mUSDC. Open the wallet and tap Get play money.</p>}
      <SwearButton
        label={(commit ? "Pinky swear " : "Buy ") + side.toUpperCase() + " · " + money(amount || 0) + " mUSDC"}
        disabled={noClient || noGas || tooSmall || broke || invite || (!commit && !q)}
        busy={busy}
        onSwear={seal}
      />
      {commit && <p className="fine">Stakes lock until the pot launches. If it cannot launch, every stake comes back 1:1.</p>}
      {err && <p className="note note-bad" role="alert">{err}</p>}
      {sig && <p className="note note-good" role="status">Sealed on devnet. <TxLink sig={sig} /></p>}
    </section>
  );
}

export function PositionPanel({ s, labels }: { s: CardState; labels: { yes: string; no: string } }) {
  const hub = useHub();
  const pk = hub.publicKey;
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sig, setSig] = useState<string | null>(null);
  const pos = usePoll(async () => {
    if (!pk) return null;
    const m = s.market;
    const [[yes, no], bet] = await Promise.all([
      m ? readTokenBals([m.yesMint, m.noMint], pk) : Promise.resolve([0, 0]),
      s.vault ? retry(() => reader.fetchBetPosition(new PublicKey(s.pubkey), pk)).catch(() => null) : Promise.resolve(null),
    ]);
    return { yes, no, betYes: bet ? micro(bet.yesAmount) : 0, betNo: bet ? micro(bet.noAmount) : 0 };
  }, 15000, [pk?.toBase58(), s.market?.yesMint.toBase58(), s.pubkey, s.phase]);
  const p = pos.data;
  if (!pk) return null;
  const held = p ? p.yes + p.no + p.betYes + p.betNo : 0;
  const v = s.vault;
  const win = s.winning;
  // Settled bet vault: payoutPool is split across the winning side's stakes.
  const winTotal = v && win ? micro(win === "yes" ? v.yesTotal : v.noTotal) : 0;
  const myWinStake = p && win ? (win === "yes" ? p.betYes : p.betNo) : 0;
  const betShare = v && win && winTotal > 0 ? (micro(v.payoutPool) * myWinStake) / winTotal : 0;
  const tokenWin = p && win ? (win === "yes" ? p.yes : p.no) : 0;
  const phase = s.phase;

  const run = async (label: string, fn: () => Promise<string>) => {
    setBusy(label); setErr(null); setSig(null);
    try { const g = await fn(); setSig(g); tg.haptic("success"); await hub.refresh(); pos.reload(); s.reload(); }
    catch (e) { setErr(errText(e)); tg.haptic("error"); } finally { setBusy(null); }
  };
  const c = hub.client;
  const canBet = !!v && (phase === "resolved" || phase === "void") && p && (p.betYes + p.betNo > 0);
  const canTok = !!s.marketPk && phase === "resolved" && tokenWin > 0;
  const canRefund = !!v && phase === "refund" && p && (p.betYes + p.betNo > 0);

  return (
    <section className="panel position">
      <h2 className="rule-title"><span>Your slip</span><small>{hub.mode === "burner" ? "burner wallet" : hub.adapter.connectedName}</small></h2>
      {!p && !pos.error && <p className="note">Reading your balances…</p>}
      {p && held === 0 && <p className="note">You have nothing riding on this one yet.</p>}
      {p && held > 0 && (
        <dl className="ledger">
          {(p.betYes > 0 || p.betNo > 0) && <div><dt>Pot stake</dt><dd className="mono">{p.betYes > 0 && <>{money(p.betYes)} on YES</>}{p.betNo > 0 && <>{money(p.betNo)} on NO</>}</dd></div>}
          {p.yes > 0 && <div><dt>YES tokens{labels.yes ? " (" + labels.yes + ")" : ""}</dt><dd className="mono">{p.yes.toFixed(2)}</dd></div>}
          {p.no > 0 && <div><dt>NO tokens{labels.no ? " (" + labels.no + ")" : ""}</dt><dd className="mono">{p.no.toFixed(2)}</dd></div>}
          {win && v && myWinStake > 0 && <div><dt>Your share of the pot</dt><dd className="mono up">{money(betShare)}</dd></div>}
          {win && tokenWin > 0 && <div><dt>Winning tokens pay 1:1</dt><dd className="mono up">{money(tokenWin)}</dd></div>}
          {win && held > 0 && myWinStake === 0 && tokenWin === 0 && <div><dt>Result</dt><dd className="mono down">this one went the other way</dd></div>}
        </dl>
      )}
      <div className="sheet-actions">
        {canBet && <button type="button" className="btn btn-red btn-big" disabled={!!busy || !c} onClick={() => run("bet", () => c!.send.claimBet(new PublicKey(s.pubkey)))}>{busy === "bet" ? "Claiming…" : phase === "void" ? "Take my stake back" : "Claim my share"}</button>}
        {canTok && <button type="button" className="btn btn-red btn-big" disabled={!!busy || !c} onClick={() => run("tok", () => c!.send.claimWinnings(new PublicKey(s.marketPk!)))}>{busy === "tok" ? "Claiming…" : "Claim winning tokens"}</button>}
        {canRefund && <button type="button" className="btn btn-red btn-big" disabled={!!busy || !c} onClick={() => run("refund", () => c!.send.refundBet(new PublicKey(s.pubkey)))}>{busy === "refund" ? "Refunding…" : "Refund my stake"}</button>}
      </div>
      {err && <p className="note note-bad" role="alert">{err}</p>}
      {sig && <p className="note note-good" role="status">Done. <TxLink sig={sig} /></p>}
    </section>
  );
}
