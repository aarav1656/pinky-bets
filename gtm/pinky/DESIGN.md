# pinky: design

What the user sees and does, screen by screen, and the visual system it uses.

## The core loop

Someone replies "bet?" to an argument in the group. Pinky posts a card in place. Friends tap Take YES or Take NO, the Mini App stakes in one button, the card edits itself with the split bar. At kickoff the vault launches as a pm-AMM pool and the rest of the chat trades the live price. After the final whistle the source resolves it, the card shows the proof and the winner taps Claim.

## Screens

1. Bet card in the group: question, source badge (ESPN, Pyth or the referee), YES and NO split bar with names, implied odds, pot, countdown, then live score and pool price, then result with the proof link and Claim.
2. Mini App Stake: side toggle, amount chips (2, 5, 10, 25), payout preview, one button, Solscan link.
3. Mini App Live: score, price line since launch, Buy YES and Buy NO with the fee in the quote, your position.
4. Mini App Proof and Claim: the source fields that decided it, resolve and settle transactions, Claim.
5. Mini App Board: live house markets with prices, this chat's open bets, group leaderboard.
6. /stats page: unique wallets, commits, swaps, volume and fees recomputed from chain.

## States (empty, loading, error, success)

- Empty: Board with no open bets shows the live house games and the line "Reply bet? to any message in your group".
- Loading: price line and balances read chain directly and show the last sampled price while the next read lands.
- Error: a failed transaction keeps the amount and side selected and shows the program error in plain words with a retry button.
- Success: a transaction shows its Solscan link and the position appears in place.

## Visual system

Courier Prime for numbers and proof fields, Young Serif for the question, Hanken Grotesk for interface text. One warm paper background, black ink, a single accent for YES and a second for NO. The pot split bar is the hero element on every card.
