# Pinky

Pinky turns an argument into a pm-AMM pot on Solana, settled from the scoreboard. Live on devnet at **https://pinky-lac.vercel.app**.

## What it does

- **A live house board.** Real games and a SOL price line, each a pm-AMM market priced from the de-vigged DraftKings moneyline or the Pyth spot, with prices recomputed from chain.
- **Buy a side.** YES or NO from your wallet: one transaction, a Solscan link, your position on the card.
- **The chat trades the live price.** The pool reprices with every swap while the score moves, until the final whistle.
- **The source settles it.** ESPN for games, the Pyth oracle account on Solana for prices, a named referee for social bets. The proof page shows the exact fields that decided it and the resolve and settle transactions.
- **One tap pays.** Winners press Claim. A bet nobody took the other side of refunds everyone.

## The judge's 60-second path

1. Open https://pinky-lac.vercel.app in a browser. A burner wallet is created for you, or connect Phantom or Solflare on devnet.
2. The Board lists the live house markets with pm-AMM prices read from chain.
3. Open the wallet chip, tap **Get 1,000 mUSDC** (the in-app faucet, once an hour per wallet), then copy your address from the same sheet and request devnet SOL for the fees at https://faucet.solana.com (choose Devnet, paste the address). A few thousandths of a SOL covers dozens of trades.
4. Open a market, buy YES or NO with 5 mUSDC: the transaction confirms and the price moves.
5. Open the settled bet [/proof/YUnj93…](https://pinky-lac.vercel.app/proof/YUnj93yG5K7oniRANFNjeRewDJhHSN7wK3Udcy2H49Y): the ESPN fields that decided it, the resolve and settle transactions. `/stats` shows wallets, trades and volume counted from chain.
6. Run `pnpm e2e` to watch the full lifecycle on devnet: create, stake, launch, trade, resolve, settle, claim.

## How pm-AMM is used

Pinky is built on the pm-AMM bet vault (Paradigm's uniform-loss AMM for prediction markets, program `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`, SDK `@pm-amm/sdk` 0.2.0).

| Step | SDK call |
|---|---|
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
pnpm keeper         # launch, sample, resolve, settle loop
pnpm bot            # grammY bot, HTTP API and keeper loop
pnpm deploy:web     # export the public snapshot and deploy the web app
pnpm e2e:swap       # swap on a market whose last accrual is minutes old, first-attempt landing
pnpm judge-flow     # fresh wallet, gas drip, buy YES, price moves, against a running server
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
- Live house board: Arsenal beat Spurs `4eHiYCgfLzf7dmErN2yDEemkb4WVRgHVCWhLwgpNkipL`, Lions beat Falcons `34bDvXTVGj2dunkfxWEHBSPRkZ4vLUnZRiKyxkRZ7Lhm`, Seahawks beat Cowboys `3f2smHNFzu3DRFfSKStuSoayx8LqqdgSqsfq9vNrn1wL`, SOL above $60 `Hf6VJemdRP2M53JMgzauLgtUQJVGgbaDTvcvjazaAkde`, each seeded from the de-vigged DraftKings moneyline or the Pyth spot.
- A buy made from the public web app by a fresh burner wallet on the Lions market: [finalized swap](https://solscan.io/tx/58c4PZawznfFzgUBtQnufj6ZDowfyGZTbMzwMK93esk2CkPqwZDMN46mwPddJGNRTECWEcpZagdRLjJ2wi678h3U?cluster=devnet).
- Swaps quote from a devnet simulation of the exact transaction, because the program accrues LP yield before it prices a swap. On a market last touched 35 minutes earlier the program pays 5.79 YES for 3 mUSDC where a formula over the stored reserves says 6.74; the simulated quote lands on the first attempt ([swap](https://solscan.io/tx/bNASm8zzMTN7G9zFeCN9eCPKWrBbwBHn1L2cFfxxmyiFKTXwFVZ4bwrZwzEX8rhpaA2Hsmxj3CcWP5a5FHJ7cjH?cluster=devnet)) and the formula quote reverts with SlippageExceeded (`pnpm e2e:swap`, `E2E_LEGACY_QUOTE=1 pnpm e2e:swap`).

## Sources of truth

Prices and positions are read from chain. Sports settle from the ESPN summary `STATUS_FINAL` and winner flag. Crypto prices settle from the Pyth price account on Solana, cross-checked against Coinbase. Every resolution is published at `/proof/<vault>` with the exact JSON fields.
