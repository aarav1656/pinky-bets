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
3. Take the mUSDC from the in-app faucet. A few thousandths of devnet SOL pays the fees.
4. Open a market, buy YES or NO with 5 mUSDC: the transaction confirms and the price moves.
5. Open `/stats` to see wallets, trades and volume counted from chain.
6. Run `pnpm e2e` to watch the full lifecycle on devnet: create, stake, launch, trade, resolve, settle, claim.

## How pm-AMM is used

Pinky is built on the pm-AMM bet vault (Paradigm's uniform-loss AMM for prediction markets, program `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`, SDK `@pm-amm/sdk` 0.2.0).

| Step | SDK call |
|---|---|
| "bet?" accepted | `createBetVault` with the keeper as resolver and an allowlist for 1v1 bets |
| A friend takes a side | `betCommit` |
| Kickoff | `launchBetVault`: the pot slice becomes pm-AMM liquidity owned by the vault PDA |
| The chat trades live | `swap` with slippage from `estimateSwapOutput`; half of the 2 percent fee flows back into the pot |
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

The end to end run creates a bet vault, takes Alice 70 YES and Bob 30 NO, launches it at 70 percent, lets Carol buy 20 mUSDC of YES (price 0.7009 to 0.8043), resolves from the final ESPN scoreboard (KC 17, LAR 10) through the same resolver module the keeper runs, settles, and pays out: Alice +24.13, Bob -30.00, Carol +5.67, both vaults at 0.0000. With the winner mapped to the wrong side the same script fails four assertions (Alice -70.00).

- Bet vault `DtJq8zNaWNoVdw9EWaZacptUAhY1WYC7RRgEjg65sBka`, market `6K6fvb5i3wevLP5P9YkMbnCiREQmER2Nz5y7QLZfwiwv`
- [launchBetVault](https://solscan.io/tx/4vuP6LghUVqb1VHL9h3Ue9eFqLmvG5U9UpcPdpeFrxr5MF8Y4gnCyq4ayUvCD6F2ojm11gSXppAEeEPMzTbtfJrk?cluster=devnet), [swap](https://solscan.io/tx/8jQNcvXtzeC4kkgBs2AUM9xRHSHyyiJVcGyEse6onn9q1NqkRpf5b6UJzJbXSWhBCV8FJidVtFEifeKADhgPQe9?cluster=devnet), [resolveBetVault](https://solscan.io/tx/3hEY5Fczr3ivr2goKxU9DbWo9YkCQro1Ao4otN15USfHeHcYeGd95MVxAbhhAXTPTBHregeVFYLSZFqVfaCt458Q?cluster=devnet), [settleBetVault](https://solscan.io/tx/B3hkA4Z8NGodZ7JhfEezgEBeRaXNeK1S3cs72XW2TtyturkTzcFHWwYY3Dtfp3MB5FZnQpjaNZ4otawzWrXNMfQ?cluster=devnet), [claimBet](https://solscan.io/tx/8tkdCyHo8dprL9eoPZGKv7x6opyLzjBtBSh5DNhJm1PinfYQr9vWcHReGE36qprEHED7kWTTvbPUyJgvQ8zZowZ?cluster=devnet)
- Live house board: Arsenal beat Spurs `4eHiYCgfLzf7dmErN2yDEemkb4WVRgHVCWhLwgpNkipL`, Lions beat Falcons `34bDvXTVGj2dunkfxWEHBSPRkZ4vLUnZRiKyxkRZ7Lhm`, Seahawks beat Cowboys `3f2smHNFzu3DRFfSKStuSoayx8LqqdgSqsfq9vNrn1wL`, SOL above $60 `Hf6VJemdRP2M53JMgzauLgtUQJVGgbaDTvcvjazaAkde`, each seeded from the de-vigged DraftKings moneyline or the Pyth spot.
- A first-time visitor wallet with no SOL gets a gas drip, buys YES on the Lions market and moves it from 72.92 to 75.00 percent ([swap](https://solscan.io/tx/5cci2fjr8YkowqWFT6ykphTqGYvsqqnoDv7BUc4xYqDn1y51B62b7dVMXvL6v76LcUozGACcoqqyPLh4grHvus4i?cluster=devnet)).

## Sources of truth

Prices and positions are read from chain. Sports settle from the ESPN summary `STATUS_FINAL` and winner flag. Crypto prices settle from the Pyth price account on Solana, cross-checked against Coinbase. Every resolution is published at `/proof/<vault>` with the exact JSON fields.
