# Pinky

A friend pot becomes live pm-AMM liquidity at kickoff, so everyone else can trade the price while the game plays. The pot is the subsidy, and the scoreboard (ESPN, or Pyth for prices) settles it with the exact fields and transactions published. Live on Solana devnet at **https://pinky-lac.vercel.app**.

## What it does

- **Start a pot from the browser.** Pick an upcoming ESPN game (Champions League, Premier League, La Liga, NFL, college football, NBA) or a SOL strike, a side and 5 to 20 mUSDC. Pinky's pot host takes the other side, priced from the ESPN moneyline or the SOL spot within 25 to 75 percent, both stakes land in one transaction, and the pot is on the home page at once. The keeper launches it as a live pm-AMM market at kickoff (SOL pots five minutes after opening).
- **A live house board.** Real games and a SOL price line, each a pm-AMM market priced from the de-vigged DraftKings moneyline or the Pyth spot, with prices recomputed from chain.
- **Buy a side.** YES or NO from your wallet: one transaction, a Solscan link, your position on the card.
- **The chat trades the live price.** The pool reprices with every swap while the score moves, until the final whistle.
- **The source settles it.** ESPN for games, the Pyth oracle account on Solana for prices, a named referee for social bets. The proof page shows the exact fields that decided it and the resolve and settle transactions.
- **One tap pays.** Winners press Claim. A bet nobody took the other side of refunds everyone.

## The judge's 60-second path

1. Open https://pinky-lac.vercel.app in a browser. A burner wallet is created and funded in the page: Pinky's own sponsor sends 25 mUSDC and 0.01 SOL for fees in one transaction, no external faucet.
2. The Board lists the open house markets with pm-AMM prices read from chain, from a SOL price line to NFL, college football and Premier League games running through 2026-12-13.
3. Open a market and buy YES or NO with 5 mUSDC: the transaction confirms in seconds, a Solscan link appears and the price moves.
4. Press **Start a pot**, pick a SOL strike and a side: your burner signs one transaction and the pot is on the table. Five minutes later it trades as a pm-AMM market.
5. Open a settled card: [Arsenal 1-1 Spurs, NO](https://pinky-lac.vercel.app/proof/4eHiYCgfLzf7dmErN2yDEemkb4WVRgHVCWhLwgpNkipL), [Lions 20 Falcons 12, YES](https://pinky-lac.vercel.app/proof/34bDvXTVGj2dunkfxWEHBSPRkZ4vLUnZRiKyxkRZ7Lhm), and the [bet vault settled end to end](https://pinky-lac.vercel.app/proof/YUnj93yG5K7oniRANFNjeRewDJhHSN7wK3Udcy2H49Y). Each shows the ESPN fields that decided it and the resolve and settle transactions. `/stats` counts wallets, trades and volume from chain, with every team wallet excluded and listed.
6. Run `pnpm e2e` to watch the full lifecycle on devnet: create, stake, launch, trade, resolve, settle, claim.

## How pm-AMM is used

Pinky is built on the pm-AMM bet vault (Paradigm's uniform-loss AMM for prediction markets, program `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`, SDK `@pm-amm/sdk` 0.2.0).

| Step | SDK call |
|---|---|
| Start a pot on the web | `initializeBetVault` plus two `betCommit` instructions in one transaction, co-signed by the pot host and the visitor; the keeper is resolver |
| "bet?" accepted | `createBetVault` with the keeper as resolver and an allowlist for 1v1 bets |
| A friend takes a side | `betCommit` |
| Kickoff | `launchBetVault`: the pot slice becomes pm-AMM liquidity owned by the vault PDA |
| The chat trades live | `swap` with the output quoted from a simulation of the exact transaction; half of the 2 percent fee flows back into the pot |
| Source final | `resolveBetVault`, then `settleBetVault` |
| Payout | `claimBet` |
| Never launched or referee no-show | `refundBet`, `voidBetVault` |
| House board | `createMarket`, `resolveMarket`, `claimWinnings` |

Why the pm-AMM fits a live game: its liquidity shrinks as L0 times sqrt(T minus t), so the LP loss rate is uniform through the game instead of spiking near the end. The LP here is the friends' own pot, so the curve protects the people who staked, and the vault cap guarantees a winning staker never gets less than their stake whatever outsiders do. Parimutuel has no exit and no live price, an order book is empty in a group of eight, and LMSR needs a subsidiser. The pot is the subsidy.

## Run it

```
pnpm install
pnpm build          # Mini App production build
pnpm e2e            # real devnet: create, stake, launch, trade, resolve, settle, claim
E2E_FLIP=1 pnpm e2e # the same run with the wrong side sent to resolve: must fail
pnpm seed           # house board from live ESPN and Pyth reads (idempotent)
pnpm server         # HTTP API plus the built app (also in any browser with Phantom or Solflare)
pnpm keeper         # launch, sample, resolve, settle loop (runs under launchd on the host)
pnpm publish        # re-export the snapshot and deploy when receipts or stats changed
pnpm bot            # grammY bot, HTTP API and keeper loop
pnpm deploy:web     # export the public snapshot and deploy the web app
pnpm e2e:swap       # swap on a market whose last accrual is minutes old, first-attempt landing
pnpm judge-flow     # fresh wallet, gas drip, buy YES, price moves, against a running server
pnpm e2e:pot        # start a pot over HTTP on the public URL, assert both stakes on chain and the card listed
```

Unit checks: `pnpm test:parse`, `pnpm test:cards`, `pnpm test:link`, `pnpm test:bot`, `pnpm test:seed`.

## What is in the repo

- `lib/` chain client, sources (ESPN, Pyth on-chain, Coinbase), resolver, store, markets, link and parse helpers
- `bot/` grammY bot (the "bet?" reply flow, group cards, Mini App launch), card renderers, keeper loop, HTTP API
- `api/` serverless read path behind the public URL, backed by `data/public-snapshot.json`
- `app/` web app and Telegram Mini App (Vite, React)
- `scripts/` e2e proof, house board seeding, stats from chain
- `gtm/pinky/` users, verified demand quotes, edge sweep, why, launch and design

## Evidence on devnet

The end to end run creates a bet vault, takes Alice 70 YES and Bob 30 NO, launches it at 70 percent, lets Carol buy 20 mUSDC of YES (price 0.7004 to 0.8143), resolves from the final ESPN scoreboard (KC 17, LAR 10) through the same resolver module the keeper runs, settles, and pays out: Alice +24.00, Bob -30.00, Carol +5.80, both vaults at 0.0000. The resolution is stored and published at [/proof/YUnj93yG5K7oniRANFNjeRewDJhHSN7wK3Udcy2H49Y](https://pinky-lac.vercel.app/proof/YUnj93yG5K7oniRANFNjeRewDJhHSN7wK3Udcy2H49Y) with the ESPN fields that decided it and the resolve and settle transactions. With the winner mapped to the wrong side the same script fails four assertions (Alice -70.00).

- Bet vault `YUnj93yG5K7oniRANFNjeRewDJhHSN7wK3Udcy2H49Y`, market `8gRk17VWRSfgNjVpH7j4uBVYFNWvJPtjGFSdP42GiWSc`
- [launchBetVault](https://solscan.io/tx/3Y9wPvpKrFXktZpQQUTm7HmCRHJfow99ryeRxz1wM9xX5dUqoWjqAwpz2annFxsPbRaFgLrfvumjL6G8bXpY8k1S?cluster=devnet), [swap](https://solscan.io/tx/YLzQ4E61P3HeYUWe67JQtfWJnDkDfQvvqxwiMK3kL2Bz3UyPMybZiiat7LWjsoVSEvKk9k9YpuPP3Lth4Xj7TBJ?cluster=devnet), [resolveBetVault](https://solscan.io/tx/661FgQoZV3jayZNwZQNKsqntMJMvVshQwhjxas5TY69UmYBbdrdaXrhXgRHw1Sv8QdzFk7fainBs6xnguzvjCHcf?cluster=devnet), [settleBetVault](https://solscan.io/tx/2KypGq1eAwZsfYaCJRBK6ZjojhqZG1QeP3ZUTyc2cEXcGM8uJeUnhx2qMVKLBnTvnu1SxiWwqunyjjCx4qo11dWf?cluster=devnet), [claimBet](https://solscan.io/tx/3A8G56KrsVcugFysz2EkyTdrnD6JseXxqhTbahHHS9jeJH3ezyc4NJgBxdgr5ZLyruabBXVQsYydD1SReXN6ajaB?cluster=devnet)
- A pot started over HTTP: vault `C8YbbkgzmgMfP9YaJjqpGtpaawESf17SgwaPbWN1HP7j`, [create plus both stakes](https://solscan.io/tx/5T1XZMNW8ZZDApcEr29BfHTpF8nhGBMhojDwNeRM34ZNsAR43DQzDAsCQ1MJja2MH4d3rDVAi13xcRHArqxKDPJv?cluster=devnet), [launched by the keeper](https://solscan.io/tx/3LhGGVUehgtNgNP123jYdvGSzjjtqvzbb6fwYeQsZDyyMcWEFkKeB7433DktiKJSkKHkzoaKWpe9V9nqeyMUN7w3?cluster=devnet) at 72.56 percent.
- Live house board: Vikings beat Patriots `Gdo6URMLuq8uCi2QBpoRQLigXAno3GWQ21X2a5TFQP8x`, Man City beat Chelsea `GMTpxrWr4afUmfdZxHLvVgfBvnX5FV5okWCLqb2rKQ4Q`, Army beat Navy `5fZEST2pbxxchpzrAaak56vej163Ku3Qps97ys3PBc4`, Chiefs beat Bengals `4FeoNAKp2Vgp1PgmFWtwvcDZegFLuhtFkSSeS2sYc8EG`, and the settled Arsenal beat Spurs `4eHiYCgfLzf7dmErN2yDEemkb4WVRgHVCWhLwgpNkipL`, Lions beat Falcons `34bDvXTVGj2dunkfxWEHBSPRkZ4vLUnZRiKyxkRZ7Lhm`, Seahawks beat Cowboys `3f2smHNFzu3DRFfSKStuSoayx8LqqdgSqsfq9vNrn1wL`, SOL above $60 `Hf6VJemdRP2M53JMgzauLgtUQJVGgbaDTvcvjazaAkde`, each seeded from the de-vigged DraftKings moneyline or the Pyth spot.
- A buy made from the public web app by a fresh burner wallet on the Lions market: [finalized swap](https://solscan.io/tx/58c4PZawznfFzgUBtQnufj6ZDowfyGZTbMzwMK93esk2CkPqwZDMN46mwPddJGNRTECWEcpZagdRLjJ2wi678h3U?cluster=devnet).
- Swaps quote from a devnet simulation of the exact transaction, because the program accrues LP yield before it prices a swap. On a market last touched 35 minutes earlier the program pays 5.79 YES for 3 mUSDC where a formula over the stored reserves says 6.74; the simulated quote lands on the first attempt ([swap](https://solscan.io/tx/bNASm8zzMTN7G9zFeCN9eCPKWrBbwBHn1L2cFfxxmyiFKTXwFVZ4bwrZwzEX8rhpaA2Hsmxj3CcWP5a5FHJ7cjH?cluster=devnet)) and the formula quote reverts with SlippageExceeded (`pnpm e2e:swap`, `E2E_LEGACY_QUOTE=1 pnpm e2e:swap`).

## Sources of truth

Prices and positions are read from chain. Sports settle from the ESPN summary once the event is completed and in its post-game state (`STATUS_FINAL`, or `STATUS_FULL_TIME` for soccer) and read the winner flag, confirmed by a second read a minute later. Crypto prices settle from the Pyth price account on Solana, cross-checked against Coinbase. Every resolution is published at `/proof/<vault>` with the exact JSON fields.
