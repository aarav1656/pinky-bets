# Pinky

**Promise:** Reply "bet?" to any argument in your Telegram group and Pinky turns it into a pot your friends stake on and the rest of the chat can trade until the final whistle, settled from the scoreboard, on Solana.

Spec date: 2026-12-04 20:15 UTC (all live reads below were taken at that time). Deadline: 2026-12-08 21:00 UTC (4:00pm ET).
Folder: `/Users/aarav/Desktop/revenue/pmhack/pinky/`. The builder runs `git init` here and commits after every step (judges read commit dates).

---

## 0. Name

Named with the product-naming skill. Users' own words for the act: "bet?", "you're on", "shake on it", "pinky swear", "put up", "called it". Filter (`~/.claude/skills/product-naming/filter.sh`, 40 candidates) dropped Ante, Dibs, Hedge, Kitty, Pact, Wager (DefiLlama clash). Survivors for a human vote: **Pinky**, Shook, Putup, Saidso, Youreon. Default: **Pinky** (the promise two friends make when they bet; 2 syllables; spellable after hearing it once). GitHub has one unrelated devnet repo `beko-1enkosi/pinky-pact` (habit staking, not markets). Bot handle: register `@pinkybet_bot` in BotFather; fall back to `@PinkyBetsBot` if taken.

## 1. Named user segment

**Crypto-native Telegram group chats of 5 to 60 people who already argue about sports and prices every weekend**: Solana dev and hackathon chats (Solana Dev Community Chat, Superteam country groups), Spark's own community (@sparkdotfun, where pm-AMM builders ask questions), and the owner's friend and work groups. The person who types "bet?" is the user; the 2 to 8 friends who stake are the second user; the 50 lurkers who trade the live price are the third.

Their alternative today: "loser buys dinner", a Splitwise IOU, or a Polymarket link nobody in the group opens. None of those keep score, settle themselves, or let the lurkers in. Pinky does all three inside the chat they are already in.

## 2. Product win gate (paste into the progress ledger with `--product`)

| Field | Value |
|---|---|
| Named user | Members of @solanadevs (155 members) and @sparkdotfun (584 members) arguing about the weekend's games and SOL |
| Buyer | Spark / PREDICT bounty (fees on the pm-AMM), later the group admin who wants a sticky chat |
| Direct alternative | Verbal bet + manual Venmo; Polymarket link pasted in chat |
| New capability | Bet is created, staked, priced, traded by non-bettors, and settled from a public source without leaving Telegram, in under 30 seconds per person |
| Kill shot | If fewer than 10 non-team wallets commit or trade by 2026-12-07 18:00 UTC, the social loop does not work: cut to the live house board only |
| Evidence | (1) Spark names "markets between friends in Telegram" as a wanted direction, https://metadao.fi/companies/predict ; (2) pm-AMM HACKATHON.md section 7 lists "markets between friends (bet vault + a Telegram / mini-app front)"; (3) rivals duga and kawan are web apps whose READMEs mention no Telegram (`gh api repos/profit44/duga/readme`, `repos/naomi448/kawan/readme`, grep telegram = 0 hits, 2026-12-04); (4) `gh search repos "telegram prediction market solana" --updated ">2026-11-15"` = 0 results |

## 3. Data sources (all curl-verified live 2026-12-04 20:15 UTC)

| Use | Source | Verified read |
|---|---|---|
| Sports fixtures, odds for seed prices | ESPN public scoreboard: `https://site.api.espn.com/apis/site/v2/sports/{sport}/{league}/scoreboard?dates=YYYYMMDD` with `football/nfl`, `football/college-football`, `basketball/nba`, `soccer/eng.1`, `soccer/esp.1` | 200, JSON. `events[].competitions[0].odds[0].moneyline.{home,away,draw}.close.odds` (provider "Draft Kings"). Use `curl --compressed`; a `dates=A-B` range returned an empty gzipped body, query one day at a time |
| Sports settlement | ESPN summary: `https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event={id}` | Event 401873096 (KC @ LAR, 2026-12-04) returned `header.competitions[0].status.type.name = "STATUS_FINAL"`, `completed: true`, competitors `KC score 17 winner true`, `LAR score 10 winner false` |
| Crypto price settlement (primary) | Pyth push oracle on Solana mainnet, SOL/USD price account `7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE` (owner `rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ`), read with `getAccountInfo` | Decoded PriceUpdateV2 (offset 8+32, verification byte 1 = Full, then feed id, i64 price, u64 conf, i32 expo, i64 publish_time): feed `ef0d8b6f...b56d`, **SOL = $61.5003 ± 0.0359**, publish_time 2026-12-04T20:15:50Z, slot 477504662 |
| Crypto price cross-check | Coinbase: `https://api.exchange.coinbase.com/products/SOL-USD/ticker` and `/candles?granularity=86400` | SOL 61.33 at 20:16:19Z. 30-day daily log-return stdev 3.675% (used for seed prices) |
| NOT usable | Pyth Hermes `hermes.pyth.network/v2/updates/price/latest` and `/api/latest_price_feeds` | **HTTP 401 "unauthorized"** on 2026-12-04. Do not build on Hermes; read the on-chain account |
| Hackathon meta market | `https://hackathons.solana.com/hackathons/perps-and-prediction-markets` HTML embeds `\"submissionCount\":160`, `\"registrationCount\":1530` | Regex on the raw HTML |
| pm-AMM devnet | RPC `https://api.devnet.solana.com`, program `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` | `getAccountInfo` executable=true, slot 529500585 |
| Faucet | `POST https://pm-amm-devnet.vercel.app/api/faucet` `{"wallet","role":"player"}` | Live: bad wallet returns 400 `{"error":"Missing or invalid wallet address"}`. 1,000 mUSDC + 0.02 SOL per player claim, 1/wallet/hour, 5/IP/day |
| Telegram | `https://api.telegram.org/bot<TOKEN>/...` | Reachable (invalid token returns 401 JSON) |

Resolution classes (the answer to "settlement source: NONE"):

1. **Scoreboard** (sports): ESPN summary `STATUS_FINAL` + `winner` flag. Draw or tie = NO. Postponed / canceled = NO for house markets (stated on the card); for bet vaults the keeper does not resolve and anyone can `voidBetVault` after grace, refunding all.
2. **Oracle** (SOL price): Pyth on-chain account at the first `publish_time >= endTs`, cross-checked against Coinbase. If they differ by more than 0.5% or the strike is inside Pyth's conf band, hold and escalate to class 3.
3. **Referee** (social arguments like "Dave ships by Friday"): creator names a referee who is in the chat and has no stake. After `marketEndTs` the referee taps YES/NO in the bot. A **2-hour dispute window** follows; any staker can `/dispute`, which opens a native Telegram poll (non-anonymous) for chat members with no stake; majority with quorum 3 decides. No quorum: the keeper never resolves and the vault is voided (`voidGraceSecs` = 24 h), everyone refunded. Every resolution posts the source URL + the exact JSON field values (or poll result) in the chat and in `/proof/<vault>`.

## 4. Market catalogue to launch on devnet now

Two primitives, both pm-AMM:

- **House board**: one `createMarket` per game, created by the keeper wallet, shared by every group (all groups trade one pool, so liquidity concentrates). Seed = de-vigged ESPN/DraftKings moneyline. 100 mUSDC liquidity each. `durationSecs` set so trading closes at kickoff + minimum game length (NFL 2h45m, CFB 3h00m, NBA 2h00m, soccer 1h50m): trading covers most of the game but closes before the final whistle, so nobody buys a known result. Resolution waits for `STATUS_FINAL` even if it lands later.
- **Group bet vaults**: created on demand from "bet?". For a game, `commitEnd = kickoff`, `marketEnd = kickoff + the same game window`. A "bet?" after kickoff is routed to that game's house board instead ("game's on, trade the live board").

De-vig: implied = 100/(ml+100) for +ml, -ml/(-ml+100) for -ml, normalised over all outcomes (3-way for soccer). Values below computed from the 2026-12-04 20:15 UTC reads; the seeding script recomputes from ESPN at run time and logs both.

| # | Market name (≤64 bytes) | ESPN event | Kickoff (UTC) | Moneyline (home/away/draw) | Seed YES | Trading closes (endTs) |
|---|---|---|---|---|---|---|
| 1 | Man City beat Brentford Dec 5 (90 min) | eng.1 401879214 | 12-05 20:00 | +225 / +105 / +295 | 47% (4700) | 12-05 21:50 |
| 2 | Georgia beat Texas Dec 5 | CFB 401869545 | 12-05 21:00 | -345 / +275 | 74% (7400) | 12-06 00:00 |
| 3 | Celtics beat Pistons Dec 5 | NBA 401909452 | 12-06 00:30 | +124 / -148 | 57% (5700) | 12-06 02:30 |
| 4 | Indiana beat UCLA Dec 5 | CFB 401869534 | 12-06 01:00 | -650 / +470 | 83% (8300) | 12-06 04:00 |
| 5 | Blazers beat Grizzlies Dec 5 | NBA 401909453 | 12-06 03:00 | -205 / +171 | 65% (6500) | 12-06 05:00 |
| 6 | Real Madrid beat Athletic Dec 6 (90 min) | esp.1 401882785 | 12-06 15:15 | +425 / -180 / +370 | 61% (6100) | 12-06 17:05 |
| 7 | Arsenal beat Spurs Dec 6 (90 min) | eng.1 401879209 | 12-06 16:30 | +295 / -105 / +255 | 49% (4900) | 12-06 18:20 |
| 8 | Lions beat Falcons Dec 6 | NFL 401873098 | 12-06 18:00 | +254 / -317 | 73% (7300) | 12-06 20:45 |
| 9 | Bears beat Jaguars Dec 6 | NFL 401873100 | 12-06 18:00 | -166 / +140 | 60% (6000) | 12-06 20:45 |
| 10 | Commanders beat Titans Dec 6 | NFL 401873102 | 12-06 18:00 | +169 / -202 | 64% (6400) | 12-06 20:45 |
| 11 | Eagles beat Cardinals Dec 6 | NFL 401873104 | 12-06 21:05 | +177 / -212 | 65% (6500) | 12-06 23:50 |
| 12 | Bills beat Patriots Dec 6 | NFL 401873105 | 12-06 21:25 | +398 / -523 | 81% (8100) | 12-07 00:10 |
| 13 | Texans beat Steelers Dec 6 (SNF) | NFL 401873107 | 12-07 01:20 | +115 / -135 | 55% (5500) | 12-07 04:05 |
| 14 | Seahawks beat Cowboys Dec 7 (MNF) | NFL 401873108 | 12-08 01:15 | -293 / +239 | 72% (7200) | 12-08 04:00 |

Rows 1 to 5 only if the bot is live 30 minutes before kickoff; otherwise skip (no backdating). NBA 12-06 slate (PHX@HOU 401937096, LAL@OKC 401937101, SAC@DEN 401937102 and others) had no odds posted at spec time: the keeper's `seed` command adds any game whose odds appear, on the same rules. Row 14 (MNF, settles ~04:00 UTC 12-08) is the last full cycle before the deadline and the demo-video game.

Non-sports, one each (not a ladder):

| # | Market | Source | Seed | endTs |
|---|---|---|---|---|
| 15 | SOL above $60 at Mon Dec 7 20:00 UTC | Pyth on-chain SOL/USD, Coinbase cross-check | 65% (6500): spot 61.50, σ_daily 3.675%, T 2.99 d, P = Φ(ln(S/K)/(σ√T)) | 12-07 20:00 |
| 16 | SOL back above $65 at Mon Dec 7 20:00 UTC | same | 19% (1900) | 12-07 20:00 |
| 17 | Perps & PM hackathon closes with 400+ submissions | hackathon page `submissionCount` (160 now, 1,530 registered) read at 12-08 21:05 UTC | 50% (5000): Stocklana on the same platform closed at 604 submissions / 1,182 registered; most entries land in the final 48 h | 12-08 21:00 |

Row 16 is the "SOL fell 10% today (68.65 → 61.55 daily close), does it bounce?" argument; row 17 is the pinned starter bet for @sparkdotfun and the hackathon chats because every builder there has an opinion on it.

Demo group bet vaults (created by the keeper right after seeding, open allowlist, `minTotal` 2, `lpBps` 5000, resolver = keeper):
- In the team's own group: "Arsenal beat Spurs" (row 7) and "Seahawks beat Cowboys" (row 14), staked by team members from separate burners so judges see a vault already launched and tradeable.

## 5. pm-AMM instructions used

| Step | SDK call | Instruction |
|---|---|---|
| "bet?" accepted | `send.createBetVault({ name, commitDurationSecs, marketDurationSecs, minTotal: 2, lpBps: 5000, resolver: keeper, allowlist, voidGraceSecs })` | `initialize_bet_vault` |
| Friend takes a side | `send.betCommit(vault, "yes"|"no", amount)` | `bet_commit` |
| Kickoff / commit end | `send.launchBetVault(vault)` (keeper, must run before `marketEnd - 300 s`) | `launch_bet_vault` (pot slice becomes pm-AMM liquidity owned by the vault PDA) |
| Lurkers trade, in-game | `send.swap(market, "usdcToYes"|"usdcToNo"|..., raw, minOut)` | `swap` (2% fee; creator half flows back into the pot) |
| Source final | `send.resolveBetVault(vault, side)` | `resolve_bet_vault` |
| Payout | `send.settleBetVault` (keeper, permissionless) then `send.claimBet` (each winner, one tap) | `settle_bet_vault`, `claim_bet` |
| Never launched | `send.refundBet` | `refund_bet` (one-sided, below minTotal, odds outside 1..99%) |
| Referee no-show / no quorum | `send.voidBetVault` (anyone, after grace) | `void_bet_vault` |
| House board | `send.createMarket({ name, durationSecs, initialPriceBps, depositUsdc: 100 })`, `send.resolveMarket`, `send.claimWinnings`, keeper `send.claimLpResiduals` | `initialize_market`, `deposit_liquidity`, `resolve_market`, `claim_winnings`, `claim_lp_residuals` |
| "Back the pot" (optional, last) | `send.depositLiquidity(market, n)` | `deposit_liquidity` |

Allowlist: for a 1v1 ("bet?" reply between two members who both linked wallets), allowlist = their two pubkeys plus up to 6 who tap "I'm in" in the first minute; otherwise open. Live price on cards: `lEff = i80f48ToNumber(m.lZero) * sqrt(max(endTs - now, 1))`, `priceFromReserves(x, y, lEff)`; minOut = `estimateSwapOutput(x, y, lEff, amountIn * 0.98, side).output * 0.99`.

### Why pm-AMM beats the alternatives here

- **vs parimutuel** (what duga/kawan-style friend bets default to): parimutuel fixes nothing until close and gives no exit. Pinky's pot settles winner-take-all like parimutuel for the stakers, but half the pot becomes a pm-AMM pool at the stake-implied odds, so the 50 people in the chat who did not stake can buy in at a live price during the game, and every trade pays the creator half of the 2% fee back into the pot. The bet vault's LP cap (`effective_lp_bps` ≤ favourite's share) guarantees a winning staker never gets less than their stake whatever outsiders do. Parimutuel cannot let latecomers in without diluting stakers at a stale price.
- **vs order book**: a group of 8 with 50 mUSDC has no market makers; the book would be empty at the moment a touchdown moves the price. The pool is the always-on counterparty, funded by the bet itself.
- **vs LMSR**: LMSR needs a subsidiser to fund the loss bound `b` per market. Here the liquidity is the friends' own pot, no house money, and it is reclaimed at settlement.
- **vs constant-product (CPMM)**: a binary outcome converges to 0 or 1 near the end; CPMM LPs get picked off hardest in the last minutes (LVR blows up). The pm-AMM's `L_eff = L0·√(T−t)` shrinks liquidity on schedule so the LP's expected loss rate is uniform over the game (Paradigm pm-AMM paper, https://www.paradigm.xyz/writing/pm-amm). A live game, where the score moves the probability in jumps, is exactly the case the paper was designed for. That LP is the pot, so this protects the friends.

## 6. Architecture (one service + one Mini App)

```
pinky/
  bot/        Node (CommonJS, grammy) : Telegram long polling, keeper loop, tiny HTTP API, serves app/dist
  app/        Vite + React Telegram Mini App (also works in a normal browser for judges without Telegram)
  scripts/    seed.cjs, e2e.cjs, stats.cjs
  data/       pinky.sqlite (users, bets, cards, resolutions)
```

- **One Node process** on any always-on host with HTTPS (Render, Fly or Railway, whichever the owner already has an account for; the Mini App URL must be HTTPS). Env: `BOT_TOKEN`, `KEEPER_KEYPAIR` (path to a devnet-only keypair file), `PUBLIC_URL`. No secrets in the repo. The owner places `BOT_TOKEN` in `.env`.
- **Keeper wallet**: a fresh devnet keypair, funded from the faucet (role default, 1,000 mUSDC + SOL drip) once per hour by the keeper itself, plus `solana airdrop` fallback. It is the house-market authority and every vault's resolver. ~0.05 SOL per market or vault created; budget 2 SOL for 40 vaults.
- **Wallets for users**: the pm-AMM burner kit (`examples/burner-wallet/burner.ts`, `useBurnerWallet.ts`), with storage swapped from `localStorage` to `Telegram.WebApp.CloudStorage` (key `pinky_burner`) so the wallet follows the user across their Telegram devices; `localStorage` fallback outside Telegram. Funded on first open via the faucet with `role: "player"`. Devnet only, stated on the wallet screen.
- **Linking Telegram user ↔ pubkey**: Mini App POSTs `{initData, pubkey}` to `/api/link`; server verifies `initData` per Telegram spec (`secret = HMAC_SHA256(key="WebAppData", BOT_TOKEN)`, `hash == HMAC_SHA256(secret, data_check_string)`, `auth_date` < 1 h). Reject otherwise. This is the trust boundary: validate it, test it with a tampered hash (must 401).
- **Group privacy**: in BotFather run `/setprivacy` → Disable before adding the bot to groups, so a plain "bet?" reply reaches it. `/bet` as a reply works even with privacy on (fallback).
- **Mini App launch from groups**: create the app with BotFather `/newapp` (short name `app`); group buttons are URL buttons to `https://t.me/pinkybet_bot/app?startapp=<vault-or-market-pubkey>` (`web_app` buttons only work in private chats).

### Parsing "bet?" (deterministic, no LLM)

On a reply "bet?" or "/bet" to message M:
1. Team match: load today's + next 3 days' ESPN scoreboards (cached 5 min); match M's text against each competitor's `displayName`, `shortDisplayName`, `name`, `abbreviation` (case-insensitive word match). One event matched → sports bet; side = the team named first in M ("Lions win easy" → YES = Lions win). Two events → ask with buttons.
2. Price match: `/\b(sol|solana)\b.*?\$?(\d+(\.\d+)?)/i` plus "above/over/below/under" plus a day word → oracle bet; default close = next 20:00 UTC after 24 h.
3. Otherwise → referee bet: bot asks for close time (buttons: tonight 23:59 local of the creator, Friday, custom) and referee (buttons: chat members seen in the last 7 days who are not the two arguers).
Bot replies with a draft card; creator taps Confirm; keeper sends `createBetVault`; card turns live.

## 7. Screens

1. **Bet card** (bot message in the group, edited in place): question, source badge (ESPN / Pyth / Referee @name), stake split bar YES vs NO with names, implied odds, pot, countdown to kickoff, buttons [Take YES] [Take NO] (URL → Mini App). After launch: live score line, current pool price, last trade, [Trade live]. After final: result, source proof link, [Claim].
2. **Mini App, Stake**: side toggle, amount chips (2, 5, 10, 25 mUSDC), payout preview from `oracle/sim_bet_vault.py` logic ported to TS (winner payout = stake share × pot), one button, then tx link to Solscan devnet.
3. **Mini App, Live**: score (from keeper API), price line since launch (keeper samples price every 60 s into SQLite), Buy YES / Buy NO with quote incl. 2% fee, your position.
4. **Mini App, Proof & Claim**: the source JSON fields that decided it (e.g. `status.type.name: STATUS_FINAL, SEA winner: true, 27-20`), resolve tx, settle tx, [Claim] → `claimBet` or `claimWinnings`.
5. **Mini App, Board** (home when opened without a param): live house markets with live prices, this chat's open bets, and the group leaderboard (net mUSDC per linked member from on-chain positions).
6. **/stats** web page: on-chain counts (unique wallets, commits, swaps, volume, fees) recomputed from chain by `stats.cjs`, team wallets excluded and listed.

### Judge's 60-second path

1. (0 s) Open the link in the submission: `https://t.me/pinkybet_bot/app` (or the same Mini App at `PUBLIC_URL` in any browser). Burner wallet is created and funded while the Board loads.
2. (10 s) Board shows live games with prices and "N groups, M bets, K wallets" from chain.
3. (20 s) Tap the MNF card "Seahawks beat Cowboys 72%" (or whatever is live): it shows the friends' pot, who took which side, and the pool price.
4. (30 s) Tap Buy YES 5 mUSDC: tx confirms, Solscan link, position appears.
5. (45 s) Tap a settled bet (Saturday/Sunday games): see ESPN proof fields, resolve/settle/claim txs, payouts that match the stakes.
6. (60 s) "Try it in a group": public demo group link where the judge can reply "bet?" to the pinned message and watch the card appear.

## 8. Keeper / resolver

One loop inside the bot process, every 30 s, idempotent (each step checks on-chain state before sending, so a restart re-converges):

1. **Faucet top-up**: if keeper mUSDC < 300, POST faucet (1/hour).
2. **Launch**: for each vault with `now >= commitEndTs` and `!launched`: if both sides committed and `minTotal` met → `launchBetVault`; else post "not enough takers, refunds open" and, after `commitEnd`, button for `refundBet`. Must happen before `marketEndTs - 300`, alert in the team chat if the window is at risk.
3. **Live updates**: for live ESPN events with open markets, on score change, edit each group's card (score, period, clock, price). Max 1 edit per card per 20 s (Telegram edit limits).
4. **Price sampling**: every 60 s write (market, ts, price) for each open market.
5. **Resolve**: after `endTs`: Scoreboard class → when summary shows `STATUS_FINAL` & `completed`, side from `winner`; Oracle class → Pyth on-chain read at/after endTs with Coinbase cross-check; Referee class → referee tap + 2 h dispute window + optional poll. Then `resolveBetVault` / `resolveMarket`, then `settleBetVault`, then edit cards and DM each linked winner a [Claim] button. Write the source payload, tx signatures and decision to `resolutions` (served at `/proof/<pubkey>`).
6. **Safety**: never resolve from a single ESPN read; require two reads ≥ 60 s apart with identical final score. Never resolve a market the keeper did not create.

## 9. E2E proof script (`scripts/e2e.cjs`, real devnet, ~7 min)

No mocks; every assertion is a post-condition only completion can produce.

1. Load keeper keypair. Create Alice, Bob, Carol keypairs. Fund each from the keeper: 0.05 SOL + 100 mUSDC (keeper claims the faucet first if short). Assert each balance on chain.
2. Pick a finished real event: read ESPN summary for NFL `401873096` (KC 17, LAR 10, STATUS_FINAL). The vault question is "Chiefs beat Rams (e2e)"; expected side YES.
3. `createBetVault` (commit 60 s, market 345 s, lpBps 5000, resolver keeper). Alice `betCommit` YES 70, Bob NO 30. Wait commit end. Keeper `launchBetVault`; assert `launched`, `priceBps == 7000`, `effectiveLpBps == 5000`, `market.authority == vault PDA`.
4. Carol `swap` usdcToYes 20 mUSDC with fee-aware minOut; assert Carol YES balance > 0 and market price moved up.
5. Wait for `marketEndTs`. Run the **production resolver module** (same code the bot uses) against the ESPN event; it must return YES. `resolveBetVault`, `settleBetVault`, Alice `claimBet`, Carol `claimWinnings`, Bob `claimBet` (expect 0 or failure handled).
6. Assert, against the reference run in `doc/bet-vault-v2.md` (Alice +23.99, Bob -30.00, Carol +5.80): Alice delta in [+22.5, +25.5], Bob delta = -30.00 ± 0.01, Carol delta in [+4.5, +7.0], bet vault and market vault mUSDC ≤ 0.01. Print every tx signature with Solscan devnet links.
7. **Must-fail check**: `E2E_FLIP=1` makes the resolver map the ESPN winner to the wrong side. Run once: assertions must go red (Alice ends at -70). Restore, run green. Record both outputs in `.progress/`.

Also:
- `scripts/test-link.cjs`: `/api/link` with a valid initData built from a test bot token → 200; with one flipped hash char → 401; `auth_date` 2 h old → 401.
- `scripts/test-parse.cjs`: "Lions win easy" → event 401873098 YES = DET; "sol above 60 monday" → oracle bet K=60; "dave ships friday" → referee. Use a saved ESPN scoreboard JSON from the live fetch as input (captured, not hand-written).
- **UI proof**: in the `deepsurge` browser profile, open `https://web.telegram.org/k/` (signed in), in the team test group reply "bet?" to "Arsenal win Sunday", confirm the card appears, open the Mini App, stake 2 mUSDC, read the DOM for the tx link, then confirm the commit on chain with `fetchBetPosition`. A card on screen is not proof; the position account is.

## 10. Traction plan (outside wallets trading by 2026-12-08)

Target by 2026-12-08 15:00 UTC: **40+ non-team wallets** with ≥1 `betCommit` or `swap`, **150+ trades**, **15+ settled vaults**, fees shown on `/stats` from chain. Team wallets listed and excluded.

Verified communities (t.me page reads, 2026-12-04):

| Community | Size | Action |
|---|---|---|
| @sparkdotfun "SparkIdeas" (official pm-AMM bounty support, topic `t.me/sparkdotfun/4496`) | 584 members, 74 online | Post the demo link + row 17 "hackathon closes with 400+ submissions" as a starter bet; builders there have devnet wallets already. Do not add the bot; link to the public Pinky group |
| @solanaindia "Solana India" | 1,086 members | Ask an admin to add the bot for the Sunday NFL + EPL slate; else post the public group link |
| @solanadevs "Solana Dev Community Chat" | 155 members | Same; seed "SOL back above $65 by Monday?" |
| @superteamIN "Superteam India" | 51 members | Same |
| Public "Pinky Lounge" group (team creates, bot admin) | new | Landing room for all links above; pinned MNF and Arsenal–Spurs cards |
| Owner's own crypto/friend/work Telegram groups | owner's | Add the bot Saturday morning; each group gets one live bet per evening game |
| X, owner's account via `social` (pre-authorized) | | Sat: 20-s clip of "bet?" → card → live price moving on a goal, tag @Predict_PM_AMM @JustSparkIdeas. Sun: settled-pot clip with ESPN proof. Mon: MNF thread + stats screenshot |
| @mathis_btc (Spark, listed support contact) | | Owner sends one message with the demo link (owner decides; it is a DM) |

Mechanics that make it spread: every bet needs ≥2 wallets by design; the card names who took which side (social pressure to take the other side); the loser's card says "run it back?" with one tap creating the rematch for the next game; the group leaderboard posts after each settlement. Burner + faucet means zero install: tap, funded, staked.

Schedule: Sat 12-05 bot live by 19:00 UTC (EPL/CFB evening); Sun 12-06 main day (La Liga, EPL, 12 NFL games, SNF); Mon 12-07 SOL price bets settle 20:00, MNF settles ~04:00 UTC 12-08; Tue 12-08 stats frozen 15:00 UTC, submission + video by 20:00 UTC.

## 11. Build order (about one day)

1. Keeper wallet + `seed.cjs` (house markets rows 6 to 17 from live ESPN/Pyth reads, idempotent by name) → commit.
2. `e2e.cjs` green + must-fail red → commit.
3. Bot: "bet?" parse → draft card → createBetVault; keeper loop (launch, live edits, resolve, settle) → commit.
4. Mini App: burner on CloudStorage, link with initData check, Stake, Live, Proof & Claim, Board → commit.
5. Deploy, BotFather privacy off + `/newapp`, add to team group, run the deepsurge UI proof → commit.
6. `stats.cjs` + `/stats` page; then traction push.

Out of scope (cut on purpose): mainnet, multi-outcome vaults (SDK lists them as deferred for bet vaults), LLM parsing, custom oracle program.
