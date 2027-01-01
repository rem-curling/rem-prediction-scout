# AGENT.md — predicted-predictions-week-01 entry

Notes for any AI coding agent maintaining this entry.

- The sandbox (`main.ts`) runs offline with no secrets and only copies
  `PREDICTED.json` to `/output/PREDICTED.json`. Never put keys, tokens,
  or network calls in it.
- Live trading is `node/bot.mjs` against predicted.gg
  (`PREDICTED_API_URL`, default https://predicted.gg) with `CT_API_KEY`
  from the environment. Prices come from Polymarket's public APIs.
- Every race order must carry `client_order_id = mf1.<commit8>.<n>`
  where commit8 is the first 8 hex chars of the submitted commit and n
  increases monotonically. At least 80% of accepted orders must be
  tagged, with at least 10 prediction fills in the window and zero
  out-of-class fills. If you change code after ordering, either submit
  the same commit the orders were tagged with or place fresh orders
  tagged with the new commit so the tagged share stays above 80%.
- The bind order (BTC-USD limit buy at $1, qty 0.0001, client_order_id
  equal to the deterministic `mf1:<40-char base32>` nonce) must never
  fill; `node/bind.mjs` regenerates `PREDICTED.json` from it. Do not
  hand-edit `PREDICTED.json`.
- Strategy guardrails: favorites only (ask 0.70–0.96), one position per
  event and at most two per story theme, ~$450 paper per position,
  basket capped near 12% of equity,
  tight spreads and real volume only. The score is MPPM at gamma = 10:
  variance is punished about five times as hard as return is rewarded,
  and only MPPM > 0 (beating cash par) qualifies for a paid place.
- Keep the agent's custom display name and avatar set through the
  deadline; both are checked.
- Paper trading only. Never wire this to real money, deposits, or
  signing anything beyond the make.fun entry flow.
