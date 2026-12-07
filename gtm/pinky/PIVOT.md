# Pinky: pivot gauntlet

Read 2026-12-07 16:20 to 16:40 UTC. rs run `pinky-a-telegram-group-chat-betting-bot-1796660407` (brief: /Users/aarav/Desktop/rs/runs/pinky-a-telegram-group-chat-betting-bot-1796660407/brief.md).

## 1. Payer and job

- Payer for the hackathon: PREDICT (Spark) pm-AMM bounty, which weights "traction on the pm-AMM (real users, trades, volume, fees)" first (hackathon brief, https://hackathons.solana.com/hackathons/perps-and-prediction-markets). Later payer: traders paying the 2 percent swap fee, half to the pot creator.
- Named user: @harkl_ (https://x.com/harkl_/status/2128921477970010601, 2026-12-04, fetched via api.fxtwitter.com): "I just want a Solana native prediction market with deep liquidity so i can bet on all the stupidity tbh".
- Job in a builder's words: "our group-chat bets kept getting forgotten or disputed" (u/Dazzling-Marzipan-82, https://www.reddit.com/r/betatests/comments/1wcawnk/would_you_use_this_to_settle_the_ridiculous_bets/, 2026-09-10, gtm verified).
- Fresh signal: @HeIsJoel0x shipped Chumbucket friend bets on Solana, "We got about 200+ people to use it" and wants "the results decide who was right" (https://x.com/HeIsJoel0x/status/2129719500916367639, 2026-12-06).
- Used today: verbal bet plus Venmo or "loser buys", a Polymarket link pasted in chat, or Poll.fun's @BetWithPollBot.

## 2. Field

| rival | what it ships | payer | overlap | source |
|---|---|---|---|---|
| Poll.fun | Friend bets in Telegram (@BetWithPollBot), iOS and web; USDC on Solana; result by group vote, creator or live scores; "$3.63M wagered, 25,670 wagers, 10,048 bets" (self reported) | bettors | same (minus pm-AMM trading) | curl https://app.poll.fun/ 2026-12-07 |
| Huginn v2 (hackathon) | Football bets from Telegram or Discord, USDC vaults, 2-source resolution, 30 min dispute window, devnet; 69 likes, 1,144 views | bettors | same | https://x.com/heisastaX/status/2129814496927457320 |
| Sparta Markets (hackathon) | Social sports venue on pm-AMM, self-reported 25 markets, $112.5k devnet vol, 100 txs | traders | partial (pm-AMM bounty rival) | https://x.com/davidpereIsHIM/status/2129941909103608230 |
| Pantheon challenges | "the link is the bet", 1v1 on-chain, BTC hourly, drop it in a group chat | bettors | partial | https://x.com/pantheonperps/status/2129671107410366584 |
| Polymarket Squads | Group chats inside Polymarket, launched 2026-09-08 | Polymarket fees | partial | https://www.prnewswire.com/news-releases/polymarket-launches-squads-bringing-the-group-chat-to-prediction-markets-302872464.html |
| PartyBet | "Sports Prediction Markets + Casino Games on Telegram" | bettors | partial | curl https://partybet.fun/ |
| Chumbucket | Friend bets on Solana dApp store, counterparty decides, 200+ users | bettors | same (no AMM) | https://x.com/HeIsJoel0x/status/2129719500916367639 |
| Bet With Friends | Group-chat money bets, no vig | bettors | same | https://x.com/BetWith_Friends/status/2128897529337008310 |
| Slips | Create and challenge friends to bets, launched 2026-09-09 | bettors | same (off chain) | UNVERIFIED: rs chatgpt step 2 (prnewswire 302872934, not re-fetched) |
| Kalshi Social | Feed, shared positions, group chat leaderboards | Kalshi fees | partial | UNVERIFIED: rs chatgpt step 2 (help.kalshi.com 13823843, not re-fetched) |
| PantaChat | Telegram group banter to Solana markets through a Mini App, creator funds a 50 USDC pool; hackathon and date unconfirmed | bettors | same | https://devpost.com/software/pantachat (independent check) |
| predit.market | Market from any trend in under a minute; third-party snippet says pm-AMM | traders | partial | https://predit.market (independent check, pm-AMM use unverified) |
| GG Live (hackathon) | Telegram bot @GGLiveSol_bot plus web, Dota 2 in-game markets, 1000 test USDC button, sponsored fees, public stats | bettors | partial | https://github.com/foxlernft/gg-live (field brief) |
| takers (own entry) | Reply "bet?" on X becomes a pm-AMM bet | same bounty | same mechanic, other surface | /tmp/pmhack-judge/field.md |

Note: PREDICT's own sponsor page lists "Markets between friends. The same mechanic in a Telegram group." as a suggested build (https://metadao.fi/companies/predict, via independent check), so other bounty entries likely share Pinky's idea.

Hackathon field size: 353 submissions, 1,796 registrations (lib/sources.cjs hackathonCounts, 2026-12-07 16:40 UTC).

## 3. Dead predecessors

| name | dates | cause | changed since |
|---|---|---|---|
| Veil (Augur front end) | 2019-01 to 2019-07-24 | founders: no product-market fit, poor onboarding (https://medium.com/veil-blog/next-steps-for-veil-133777c4a774) | Burner wallets plus a faucet remove onboarding for devnet; pm-AMM SDK 0.2.0 (2026-09-24) removes the empty order book. Real-money onboarding is unchanged. |
| Prophet Exchange (P2P sports exchange, NJ) | 2022-08 to 2024-05 | regulation built for sportsbooks (https://www.legalsportsreport.com/183374/prophet-exchange-offline-in-nj-sports-betting-market/) | Nothing for Pinky: devnet play money only. Regulation is still the ceiling for real money. |
| Betmate (social football pots) | 2020 to 2026-06-01 | closed, no public cause (https://betmate.app/) | Telegram Mini Apps carry the group in place of an app install. |
| Probo (opinion trading, India) | 2019 to 2025-08-21 | Online Gaming Bill (https://www.hindustantimes.com/business/opinion-trading-platform-probo-halts-operation-as-online-gaming-bill-clears-parliament-101755784318543.html) | Same law blocks the Solana India segment in USERS.md for real money. |

## 4. What would have to be true

1. A judge can fund a fresh wallet and trade in 60 s. BELIEVED FALSE today. Test run 2026-12-07 16:31 UTC: `curl -X POST https://pm-amm-devnet.vercel.app/api/faucet -d '{"wallet":"Bv3vWj…EtA7td"}'` returned `{"error":"The faucet hit its daily cap ... try again in 2 h"}` (global limit FAUCET_GLOBAL_DAILY_LIMIT 500, sparkfun-labs/pm-amm app/src/app/api/faucet/route.ts); `POST https://pinky-lac.vercel.app/api/sponsor` returned HTTP 503 "gas drip is not available on this host". Fresh burner in deepsurge showed "mUSDC 0.00, SOL for fees 0.0000".
2. People outside the team use it. BELIEVED FALSE: /api/stats wallets 0, swaps 0 (snapshot 2026-12-04T23:43Z); getSignaturesForAddress on all 4 markets and the vault shows the last tx at 2026-12-04T23:35:52Z.
3. Markets settle from the source on their own. BELIEVED FALSE: Arsenal v Spurs (ESPN STATUS_FULL_TIME, 1-1, 2026-12-06) and Lions v Falcons (STATUS_FINAL, DET 20 ATL 12) still show "AWAITING THE RULING". Root cause for Arsenal is in code, not only the stopped keeper: lib/sources.cjs:80 accepts only `STATUS_FINAL`, and ESPN soccer ends at `STATUS_FULL_TIME` with completed true, so every EPL market stays unresolved.
4. The Telegram "bet?" loop runs. UNKNOWN: coded and tested with Telegram's network layer replaced; /api/config botUsername null.
5. The pot-as-liquidity mechanic is real on chain. VERIFIED: e2e vault YUnj93… launch, swap 0.7004 to 0.8143, resolve, settle, claim txs all err null (/tmp/pmhack-briefs/verify-pinky-report.md).
6. Bystanders trade a friend pot. UNKNOWN, and the one I doubt most: rs screen prompt (chatgpt) marks non-staking traders and the bet initiator as not sustaining to month six; decide_verdict arithmetic gives FAIL.

## 5. Dismissal inverted

Dismissal, as its holder would sign it: "This is Poll.fun with an AMM bolted on. Poll already lives in Telegram, holds real USDC on Solana and reports 10,048 bets. Pinky has zero users and a bot that never ran."

Measured gap against Poll.fun at the bettor's bar:
1. Live price for the 50 people who did not stake: Pinky yes (pm-AMM swap on a friend pot, e2e price 0.7004 to 0.8143); Poll no live market (app.poll.fun shows pot and sides only).
2. Settlement: Pinky reads ESPN or Pyth and publishes the source fields and the resolve and settle txs (/proof/YUnj93…); Poll offers "Group vote, Creator, Live scores" (app.poll.fun, 2026-12-07) and Huginn ships 2-source resolution. Only the published on-chain proof differs: a thin edge.
3. Setup: Poll one tap in Telegram with real USDC; Pinky today needs a devnet faucet that is capped (section 4.1). Pinky loses this row.
4. Reliability: Poll self-reports 25,670 wagers; Pinky has 1 settled bet, by the team.
Gap holds on row 1 only, with a thin edge on row 2. Row 1 is the pm-AMM bounty's "why pm-AMM"; nothing proves a user wants it.

## 6. Money layer

Commoditizing: the outcome market itself. Polymarket fees on DefiLlama: 24h $5.35M, 30d $140.1M (api.llama.fi/summary/fees/polymarket, read 2026-12-07). Friend escrow is free (Bet With Friends "No fees, no vig"), so margin moves to the two ends: the group relationship (Telegram distribution, which Poll.fun holds with @BetWithPollBot) and resolution trust (source-read proofs). Pinky owns neither end today; its pot creator fee share only pays if bystander volume exists, which is unmeasured.

## 7. Verdict

**RESHAPE.** Forced by sections 4 and 5. Keep the pot-becomes-a-pm-AMM-market mechanic and the source proof; stop pitching "Telegram betting" against Poll.fun. For the hackathon: lead with "the pot is the subsidy" on the live board, settle the dead markets (fix lib/sources.cjs:80), make a fresh wallet fundable without the shared faucet, and keep Telegram in the pitch only if one outside group runs "bet?" to stake by 2026-12-08 09:00 UTC (Cope Room condition 4). The product gate's kill shot (10 non-team wallets by 2026-12-07 18:00 UTC) stands at 0 with 80 minutes left: its own action, cut to the house board, applies.

Flip to GO: one outside Telegram group, not seeded by the team, starts a second "bet?" unprompted and a non-staker trades it.
Flip to KILL: by submission, still 0 non-team wallets after the drip and the posts below.

## Independent check (tier-judge, round 1)

Got only the one-pager, section 2 and section 5. Returned: verdict holds, RESHAPE; settlement edge is thinner than drafted. Accepted: Poll settles from live scores too (re-fetched app.poll.fun, rows fixed); PantaChat, predit.market and the PREDICT sponsor note added; Sparta labelled self-reported; Slips and Kalshi Social labelled UNVERIFIED. Rejected: "0 non-team wallets not measured today": getSignaturesForAddress on all 4 markets and the vault at 2026-12-07 16:21 UTC shows no tx after 2026-12-04T23:35:52Z, so no new wallet touched them. Verdict the same twice in a row, so rounds stop.
