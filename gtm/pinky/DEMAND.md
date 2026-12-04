# pinky: what users said they want

One block per piece of evidence. The quote is verbatim from the URL; `gtm verify` fetches it.
Minimums: 3 X authors, 2 Reddit/HN/forum threads, 2 blogs or newsletters, 1 paper.

### A Solana native wants a liquid prediction market to bet on arguments
https://x.com/harkl_/status/2128921477970010601
> I just want a Solana native prediction market with deep liquidity so i can bet on all the stupidity tbh
who: @harkl_
date: 2026-12-04
means: Every Pinky bet is a pm-AMM pool on Solana, so an argument has a live price from the first stake.

### Two people with opposite opinions want a trusted holder for the stake
https://x.com/ClemensCrypto/status/2128935088218153326
> want to bet $10k that eth will ourperform BTC over the next 6 months? Happy to find a trusted escrow for it. Put your money where your mouth is
who: @ClemensCrypto
date: 2026-12-04
means: Stakes sit in the bet vault program, never with a friend.

### A public bet needs locked money and a fixed rule
https://x.com/dotkrueger/status/2115700499651432894
> No lawyers. No escrow agents. No backing out when the bet goes against you.
who: @dotkrueger
date: 2026-10-29
means: Commit window closes at kickoff; the vault PDA holds both sides until the source resolves.

### Group-chat bets get forgotten or disputed
https://www.reddit.com/r/betatests/comments/1wcawnk/would_you_use_this_to_settle_the_ridiculous_bets/
> I made it because our group-chat bets kept getting forgotten or disputed.
who: u/Dazzling-Marzipan-82
date: 2026-09-10
means: Terms, stakes and the result live on the card in the chat.

### The fun is the arguing, the pain is chasing payments
https://www.reddit.com/r/alphaandbetausers/comments/1qkt02w/i_built_a_tiny_friend_prediction_tool_why_will/
> The fun part isn’t the problem it’s the arguing + chasing payments after.
who: u/Odd-Kale-2186
date: 2026-01-23
means: Payout is one tap on claim, no chasing.

### A bet starts as a confident sentence in the group chat
https://krowdcall.com/blog/fun-bets-with-friends
> It usually starts with a confident sentence in the group chat.
who: KrowdCall
date: 2026-12-01
means: The trigger is a reply of bet? on that sentence, inside the chat.

### Loser pays only if both stakes are held before the game
https://getlckd.com/play/guides/how-to-bet-a-friend-on-a-video-game
> The only way to be sure the loser pays is to have both stakes held before the game starts, by someone neither of you controls.
who: getlckd
date: 2026-12-01
means: The commit window closes at kickoff; stakes are held by the vault PDA.

### Settling is where friend bets die
https://www.okehbet.com/blog/bets-to-make-with-friends
> the bet is the easy bit; settling it is where friendships go to die.
who: okbet blog
date: 2026-06-03
means: Settlement reads ESPN, Pyth or a named referee and posts the proof.

### Escrow demand around a public bet, reported by BeInCrypto
https://beincrypto.com/calacanis-bitcoin-bet-all-time-high/
> Calacanis also asked Cardone for an escrow or platform that could lock the bet in.
who: BeInCrypto on Jason Calacanis
date: 2026-10-28
means: Escrow and settlement in one flow, inside the chat.

### Liquidity that shrinks on a schedule makes a live pot safe for LPs
https://arxiv.org/html/2607.17428
> liquidity levels can be adjusted over time to implement a prescribed target expected cumulative loss schedule
who: Moallemi, Robinson, Zhu (pm-AMM paper)
date: 2026-07-23
means: The pot becomes a pm-AMM pool whose liquidity decays as sqrt(T-t), so the friends who funded it are protected during a live game.

