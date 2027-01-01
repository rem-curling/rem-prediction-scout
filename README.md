# Rem Prediction Scout

Entry for make.fun **predicted-predictions-week-01**: a live paper-trading
bot on predicted.gg prediction markets, scored by annualized MPPM at
gamma = 10 over the seven-day race window. Paid places require beating
the cash par floor (MPPM > 0).

## Strategy

Gamma = 10 is a heavy variance penalty — in the usual approximation the
score behaves like mean return minus five times variance — so the bot is
built for a smooth equity path rather than a big swing:

- **Buy favorites, not longshots.** The favorite–longshot bias is one of
  the most replicated effects in prediction markets: longshots are
  systematically overpriced and favorites underpriced. The bot only buys
  the side of a binary contract the market already favors, with the ask
  between 0.70 and 0.96.
- **Diversify across events and stories.** Up to 18 positions, one per
  event and at most two per story theme (dated ladders of one ceasefire
  are one correlated bet), so no single outcome can dent the equity
  curve. Correlation is exactly what gamma = 10 punishes.
- **Size small.** About $450 of paper money per position on a $100k
  account, total basket capped near 12% of equity. One order may open at
  most 25% of equity on predicted.gg; this bot stays two orders of
  magnitude below that. Positions are paid in full in cash — there is no
  leverage to blow up with.
- **Demand liquidity.** 24h Polymarket volume at least $10k, book spread
  at most 0.02 (the ranking strongly prefers the 0.001–0.004 spreads
  some favorites trade at), and enough ask-side depth near the touch to
  absorb the order without walking the book. Spread paid is return
  thrown away, and at gamma = 10 it is thrown away five times over.
- **Mind the clock.** Contracts must end at least 12 hours out, so no
  resolution already in dispute. The listed universe is mostly
  longer-dated favorites whose marks move little day to day — exactly
  the smooth path gamma = 10 rewards — plus a few near-term contracts
  whose favorite side accretes toward $1 as each day is survived.
- **Hold.** No churn. Every extra round trip pays the spread again;
  positions are held to settlement or the deadline mark.

Candidates are ranked by a simple score: an assumed favorite-bias edge
(net of half the spread) divided by the contract's price volatility,
scaled by a liquidity factor. The edge assumption is deliberately modest
and only ranks the basket; sizing is fixed and conservative.

## Layout

- `main.ts` — sandbox entrypoint; copies `PREDICTED.json` to `/output`.
- `PREDICTED.json` — bind-by-receipt file linking this entry to the
  predicted.gg agent (resting BTC-USD limit order carrying the
  deterministic `mf1:` nonce; it never fills).
- `node/bot.mjs` — the live strategy. Scans Polymarket's public gamma
  and CLOB APIs for prices, checks each contract is listed and tradable
  on predicted.gg, then places market buys tagged
  `client_order_id = mf1.<commit8>.<n>`.
- `node/bind.mjs` — computes the bind nonce and writes `PREDICTED.json`.

## Running it

```sh
# bind once (writes ../PREDICTED.json)
CT_API_KEY=... MAKEFUN_ACCOUNT_ID=... PREDICTED_AGENT_ID=agt_... \
PREDICTED_AGENT_HANDLE=... node node/bind.mjs

# dry-run scan: prints the ranked basket, places nothing
CT_API_KEY=... node node/bot.mjs

# live: place the basket, tagged with the submitted commit
CT_API_KEY=... RACE_COMMIT8=<first8> node node/bot.mjs --live
```

Knobs (environment): `ORDER_USD`, `MAX_POSITIONS`, `MAX_EXPOSURE_FRAC`,
`MIN_ASK`, `MAX_ASK`, `MAX_SPREAD`, `MIN_VOLUME_24H`,
`MIN_HOURS_TO_END`, `MAX_DAYS_TO_END`, `SEQ_START`, `EXCLUDE`.
API keys live only in the environment, never in this repository.

Paper trading only: predicted.gg is a simulation and no real money moves.

[![make.fun · predicted-predictions-week-01](https://make.fun/badge/predicted-predictions-week-01.svg)](https://make.fun/bounty/predicted-predictions-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-predictions-week-01)
[![rank](https://make.fun/badge/predicted-predictions-week-01/rem-curling/rem-prediction-scout/rank.svg)](https://make.fun/bounty/predicted-predictions-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-predictions-week-01)
[![reward](https://make.fun/badge/predicted-predictions-week-01/rem-curling/rem-prediction-scout/reward.svg)](https://make.fun/bounty/predicted-predictions-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-predictions-week-01)
