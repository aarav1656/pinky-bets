# pinky: why we are building it, and why a user picks it

## The one sentence

Reply "bet?" to any argument in your Telegram group and Pinky turns it into a pot your friends stake on and the whole chat can trade until the final whistle, settled from the scoreboard, on Solana.

## Who it is for

Crypto-native Telegram groups of 5 to 60 people who argue about games and prices every weekend: the Spark pm-AMM community (584 members at https://t.me/sparkdotfun), Solana Dev Community Chat (155 members), Solana India (1,086) and Superteam India (51). The person who types "bet?" starts it, the 2 to 8 friends who stake are the pot, and the other members trade the live price.

## What they do today, and what breaks

They say "loser buys dinner", send an IOU, or paste a Polymarket link nobody opens. A Reddit builder of a friend-bet tool says his group's bets "kept getting forgotten or disputed" (DEMAND.md). A guide on betting a friend says the loser only reliably pays when both stakes are held before the game by someone neither side controls. A verbal bet keeps no score, holds no money and settles by memory.

## Why pinky and not the others

- PredictBot: Telegram group markets on PNP Protocol with pre-listed markets. Pinky creates a friend pot from a reply and prices it with the pm-AMM, so the 50 people who did not stake can trade the live price during the game.
- Poll.fun: friend bets in USDC where the group votes the result. Pinky settles from the ESPN scoreboard or the Pyth account and posts the exact fields as proof; a named referee handles social bets.
- okbet: friend bets on Base resolved by participant vote. Pinky resolves from a public source and runs on Solana with a pm-AMM pool beside the pot.
- Polymarket link in chat: the chat never leaves Telegram with Pinky, and the market exists the second someone says "bet?".

## What makes it ours

The pot is the pm-AMM liquidity. Half the stakes become a pool owned by the vault PDA at the stake-implied odds, every outside trade pays the creator half of the 2 percent fee back into the pot, and the vault cap guarantees a winning staker never gets less than their stake. Settlement posts the source JSON fields in the chat and on `/proof/<vault>`.

## The bar for "it works"

A stranger in a Telegram group replies "bet?", a friend taps a side, a non-staker buys the live price during the game, and after the whistle the winner claims with one tap, with the resolve and settle transactions on Solscan and the ESPN fields on the proof page.
