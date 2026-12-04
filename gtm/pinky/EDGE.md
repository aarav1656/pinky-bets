# pinky: tools that put us ahead

swept: 2026-12-05

What shipped recently (SDKs, protocol features, precompiles, papers, APIs, models) that teams on the
default stack are not using. Each entry ends adopted, spiked, rejected with a reason, or candidate.

### pm-AMM bet vault v2 (Sprint 25)
https://github.com/sparkfun-labs/pm-amm/blob/main/doc/bet-vault-v2.md
released: 2026-09-23
edge: A friend pot that commits stakes, launches as a pm-AMM pool at the stake-implied odds, resolves, settles and refunds on chain. One program call per step, no custom escrow.
competitors: duga and kawan are friend-bet web apps with no Telegram mention in their READMEs (checked 2026-12-04); no Telegram bet-vault front found.
status: adopted lib/chain.cjs

### @pm-amm/sdk 0.2.0
https://registry.npmjs.org/@pm-amm/sdk
released: 2026-09-24
edge: Typed createBetVault, betCommit, launchBetVault, swap, resolveBetVault, settleBetVault, claimBet and the reserve math that prices a card live.
competitors: none found: gh search repos "telegram bet friends pm-amm" returned 0 repositories
status: adopted lib/chain.cjs

### Uniform-Loss Automated Market Making for Prediction Markets (Moallemi, Robinson, Zhu)
https://arxiv.org/html/2607.17428
released: 2026-07-23
edge: Liquidity that decays on a schedule keeps the LP loss rate uniform through a live game. The LP is the friends' pot, so the paper protects exactly the people who staked.
competitors: pm-AMM builders only; no friend-bet product cites it (exa query "arxiv prediction market automated market maker dynamic liquidity pm-AMM")
status: adopted lib/chain.cjs

### pm-AMM: A Uniform AMM for Prediction Markets (Paradigm)
https://www.paradigm.xyz/writing/pm-amm
released: 2024-11-05
edge: The L_eff = L0 * sqrt(T - t) rule that Pinky evaluates to show each card a live price between kickoff and the final whistle.
competitors: Polymarket and PredictBot style products run order books or other AMMs
status: adopted lib/chain.cjs

### Pyth Core push oracle account on Solana, read with getAccountInfo
https://docs.pyth.network/price-feeds/core/how-pyth-works/hermes
released: 2026-08-26
edge: SOL price bets settle from the on-chain PriceUpdateV2 account with one RPC read, no Hermes key. Pyth Core kept existing contracts and tools compatible through the 2026-08-26 upgrade.
competitors: teams on the default stack call Hermes, which returned HTTP 401 on 2026-12-04
status: adopted lib/sources.cjs

### Telegram Mini App CloudStorage (Bot API 6.9)
https://core.telegram.org/bots/webapps
released: 2023-09-22
edge: The Mini App keeps the burner wallet and its link state in the user's own Telegram cloud, so a returning user is funded and signed in with no install and no login.
competitors: none found: gh search repos "telegram prediction market solana" --updated ">2026-11-15" returned 0 repositories
status: adopted app/src/tg.ts

### @anchor-lang/core 1.2.2
https://registry.npmjs.org/@anchor-lang/core
released: 2026-10-28
edge: Current Anchor TypeScript client, the version the pm-AMM SDK targets, decodes vault and market accounts directly.
competitors: all pm-AMM SDK users
status: adopted lib/chain.cjs

### @solana/web3.js 3.2.1
https://registry.npmjs.org/@solana/web3.js
released: 2026-11-10
edge: Next major of the Solana client.
competitors: all new Solana apps
status: rejected @pm-amm/sdk 0.2.0 peers on web3.js ^1.98.4, so Pinky stays on the 1.99 line

### Telegram Bot API sendPoll with is_anonymous false (changelog)
https://core.telegram.org/bots/api-changelog
released: 2026-11-22
edge: Native non-anonymous polls let chat members with no stake settle a referee dispute without leaving the chat.
competitors: Telegram prediction bots (PredictBot, Polycule) use bot commands and web links only
status: adopted bot/index.cjs

## Sweep log

- exa "site:reddit.com bet with friends group chat settle who won argument app" -> 8 hits, two Reddit threads cited in DEMAND.md
- exa "site:news.ycombinator.com friends bet group chat prediction market telegram" -> 8 hits, one Show HN cited
- exa "arxiv prediction market automated market maker dynamic liquidity pm-AMM" -> 8 hits, arXiv 2607.17428 adopted
- gh "telegram prediction market solana" updated after 2026-11-15 -> 0 hits
- gh "telegram bet friends pm-amm" -> 0 hits
- npm "@pm-amm/sdk" -> 2 versions, 0.2.0 released 2026-09-24
- npm "@pythnetwork/pyth-solana-receiver" -> latest 0.17.0 released 2026-10-26
- jina "docs.pyth.network push feeds" -> 1 page, Pyth Core upgrade of 2026-08-26 kept contracts compatible
