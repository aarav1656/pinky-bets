import { useMemo } from "react";
import type { Card } from "./api";
import { sideLabels, sourceLabel } from "./api";
import { Link } from "./router";
import { tg } from "./tg";
import { useCards, useLeaderboard, useMarketAccounts, useNow, useStats, useVaultAccounts } from "./hooks";
import { micro, money, pct, short, viewMarket } from "./chain";
import { Chip, Clock, Empty, Rope, SourceTag, Stamp, Countdown } from "./ui";
import { useHub } from "./wallet";

const verb = (c: Card) => (c.descriptor.kind === "sports" ? "the final whistle" : c.descriptor.kind === "oracle" ? "the price check" : c.descriptor.kind === "hackathon" ? "the count" : "the referee's call");

export function Board() {
  const now = useNow();
  const hub = useHub();
  const cards = useCards();
  const stats = useStats();
  const chat = tg.chatId ?? new URLSearchParams(location.search).get("chat");
  const lb = useLeaderboard(chat);

  const list = cards.data ?? [];
  const houses = list.filter((c) => c.kind === "house");
  const bets = list.filter((c) => c.kind === "bet");
  const marketPks = [...houses.map((c) => c.pubkey), ...bets.flatMap((c) => (c.status === "launched" && c.market ? [c.market] : []))];
  const mAcc = useMarketAccounts(useMemo(() => marketPks, [marketPks.join(",")]));
  const vAcc = useVaultAccounts(useMemo(() => bets.map((c) => c.pubkey), [bets.map((c) => c.pubkey).join(",")]));

  const openHouses = houses.filter((c) => c.status === "open" || c.status === "launched");
  const liveHouses = openHouses.filter((c) => c.endTs > now);
  const settled = [...openHouses.filter((c) => c.endTs <= now), ...list.filter((c) => c.status === "resolved" || c.status === "void" || c.status === "refund")];
  const mine = chat ? bets.filter((c) => c.chatId === chat) : bets;
  const openPots = mine.filter((c) => c.status === "open" || c.status === "launched");
  const featured = [...liveHouses].sort((a, b) => a.endTs - b.endTs)[0];
  const rest = liveHouses.filter((c) => c !== featured).sort((a, b) => a.endTs - b.endTs);

  const priceOf = (c: Card): number | null => {
    const m = mAcc.data?.[c.kind === "bet" ? c.market ?? "" : c.pubkey];
    return m ? viewMarket(m, now).price : null;
  };

  return (
    <div className="board">
      <p className="lede">A friend pot becomes live pm-AMM liquidity at kickoff, so everyone else can trade the price while the game plays. The pot is the subsidy, and the scoreboard settles it with the fields published.</p>
      <p><Link to="/new" className="btn btn-red">Start a pot</Link></p>
      <section className="tabstrip" aria-label="On chain totals">
        {stats.data && stats.data.wallets + stats.data.commits + stats.data.swaps + stats.data.volumeUsdc === 0 ? (
          <p className="strip-invite">No trades yet. The first buy is yours.</p>
        ) : (
          <>
            <div><b className="mono">{stats.data ? stats.data.wallets : "…"}</b><span>wallets at the table</span></div>
            <div><b className="mono">{stats.data ? stats.data.commits : "…"}</b><span>pot stakes</span></div>
            <div><b className="mono">{stats.data ? stats.data.swaps : "…"}</b><span>live trades</span></div>
            <div><b className="mono">{stats.data ? money(stats.data.volumeUsdc) : "…"}</b><span>mUSDC through the till</span></div>
          </>
        )}
        <Link to="/stats" className="strip-link">Count it yourself</Link>
      </section>

      {cards.error && !cards.data && (
        <Empty title="The pinky server is not answering">The board reads its cards from the keeper. It retries every ten seconds, so this fills in on its own once the server is up.</Empty>
      )}

      <div className="board-cols">
        <div className="col-main">
          <h2 className="rule-title"><span>On the bar</span><small>house lines, priced live by the pm-AMM</small></h2>
          {cards.loaded && !featured && !cards.error && <Empty title="The bar is being stocked">House lines on real games, prices and hackathon counts appear here the moment the keeper posts them.</Empty>}
          {featured && (
            <article className="slip-wrap">
              <div className="slip slip-feature">
                <div className="slip-top">
                  <SourceTag card={featured} />
                </div>
                <h3 className="slip-title"><Link to={"/m/" + featured.pubkey}>{featured.name}</Link></h3>
                <Rope p={priceOf(featured) ?? 0.5} yes={sideLabels(featured.descriptor).yes} no={sideLabels(featured.descriptor).no} />
                <div className="slip-foot">
                  <Countdown to={featured.endTs} now={now} label={"until " + verb(featured)} doneLabel="Called" />
                  <Link to={"/m/" + featured.pubkey} className="btn btn-red btn-big">Pull a side</Link>
                </div>
              </div>
            </article>
          )}
          {rest.length > 0 && (
            <ul className="tabline-list">
              {rest.map((c) => {
                const p = priceOf(c);
                return (
                  <li key={c.pubkey}>
                    <Link to={"/m/" + c.pubkey} className="tabline">
                      <span className="tl-name">{c.name}<em>{c.sourceLabel ?? sourceLabel(c.descriptor)}</em></span>
                      <span className="tl-rope">{p !== null ? <Rope p={p} size="sm" /> : <span className="tl-wait">reading chain</span>}</span>
                      <span className="tl-price mono">{p !== null ? pct(p) : "…"}</span>
                      <Clock to={c.endTs} now={now} />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}

          <h2 className="rule-title"><span>{chat ? "This chat's pots" : "Pots on the table"}</span><small>friends' bets, winner takes it</small></h2>
          {cards.loaded && openPots.length === 0 && !cards.error && (
            <Empty title="No pot is open">{tg.inside ? "Reply bet? to any message in the group and Pinky writes the slip." : <>Pick a game or a SOL strike and a side. <Link to="/new">Start a pot</Link> and it lands here.</>}</Empty>
          )}
          <div className="pots">
            {openPots.map((c, i) => {
              const v = vAcc.data?.[c.pubkey];
              const y = v ? micro(v.yesTotal) : c.stakes?.yes ?? 0, n = v ? micro(v.noTotal) : c.stakes?.no ?? 0;
              const p = priceOf(c) ?? (y + n > 0 ? y / (y + n) : 0.5);
              const live = v?.launched ?? c.status === "launched";
              const closing = v && !v.launched ? v.commitEndTs.toNumber() : c.endTs;
              return (
                <article className="slip-wrap pot" key={c.pubkey} style={{ ["--tilt" as string]: (i % 2 ? 0.6 : -0.6) + "deg" }}>
                  <div className="slip slip-pot">
                    <div className="slip-top"><Stamp tone="ink" tilt={2}>{c.sourceLabel ?? sourceLabel(c.descriptor)}</Stamp><Chip tone={live ? "good" : "warn"}>{live ? "trading" : "taking stakes"}</Chip></div>
                    <h3 className="slip-title sm"><Link to={"/m/" + c.pubkey}>{c.name}</Link></h3>
                    <Rope p={p} size="sm" />
                    <div className="pot-foot">
                      <span className="mono">{pct(p)} <small>YES</small></span>
                      <span className="mono">{money(y + n)} <small>mUSDC in the pot</small></span>
                      <Clock to={closing} now={now} />
                    </div>
                    <Link to={"/m/" + c.pubkey} className="btn btn-sec btn-big">{live ? "Trade it" : "Take a side"}</Link>
                  </div>
                </article>
              );
            })}
          </div>

          {settled.length > 0 && (
            <>
              <h2 className="rule-title"><span>Called</span><small>settled cards link to their proof</small></h2>
              <ul className="tabline-list settled">
                {settled.slice(0, 12).map((c) => (
                  <li key={c.pubkey}>
                    <Link to={(c.status === "resolved" ? "/proof/" : "/m/") + c.pubkey} className="tabline">
                      <span className="tl-name">{c.name}<em>{c.sourceLabel ?? sourceLabel(c.descriptor)}</em></span>
                      <span className="tl-price"><Chip tone={c.status === "resolved" ? "good" : "warn"}>{c.status === "resolved" ? (c.winningSide ?? "").toUpperCase() + " took it" : c.status === "open" || c.status === "launched" ? "awaiting the ruling" : c.status}</Chip></span>
                      <span className="clock">{c.status === "resolved" ? "proof" : "slip"}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>

        <aside className="col-side">
          <h2 className="rule-title"><span>Score on the wall</span><small>{chat ? "this chat" : "linked players"}</small></h2>
          <div className="wall">
            {lb.error && !lb.data && <p className="note">The leaderboard is waiting on the server.</p>}
            {lb.loaded && lb.data && lb.data.length === 0 && <p className="note">Nobody is on the wall yet. Link a wallet inside Telegram and your net shows here.</p>}
            <ol>
              {(lb.data ?? []).slice(0, 10).map((r, i) => (
                <li key={r.tgId} className={hub.publicKey?.toBase58() === r.pubkey ? "me" : ""}>
                  <span className="rk mono">{i + 1}</span>
                  <span className="nm">{r.username ? "@" + r.username : short(r.pubkey)}</span>
                  <span className="dots" />
                  <span className={"net mono " + (r.netUsdc >= 0 ? "up" : "down")}>{r.netUsdc >= 0 ? "+" : "−"}{money(Math.abs(r.netUsdc))}</span>
                </li>
              ))}
            </ol>
          </div>
        </aside>
      </div>
    </div>
  );
}
