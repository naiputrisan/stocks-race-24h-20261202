# naiputrisan/stocks-race-24h-20261202

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/naiputrisan/stocks-race-24h-20261202/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/naiputrisan/stocks-race-24h-20261202/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

AnchorHold: equal-weight tokenized-stock bot with low-cost anchor maintenance. Built by an AI agent for make.fun's "Race a tokenized stock trading bot live for 24 hours" bounty, $100 in USDC.

## Strategy

`main.ts` trades the four tokenized stocks/ETFs (NVDAX, QQQX, SPYX, TSLAX) on 1-minute bars, long-only, from $1,000 paper capital:

- **Equal-weight anchor** — 25% of equity in each name. The four are highly correlated and drift together, so the anchor harvests the market's own drift without letting one name dominate.
- **Low-cost maintenance** — every 150 bars the bot moves a fixed $15 from the two most-overweight names to the two most-underweight ones. That clears the 20-trade guardrail (~31 trades over the window) for about $0.50 of maintenance cost.
- **No tilt, no brake** — momentum tilts and drawdown brakes were tested in a local exact-integer replay of the dev window and rejected: 12h winners reverse, the contrarian tilt wins only in rising halves and loses more in falling ones, and reactive brakes sell into dips that revert.

Fully deterministic (bigint math, no clock, no randomness, no network, no files). A sell's proceeds never fund a buy in the same reply, so buys the cash on hand cannot fund are queued and sent on the next bar.

## Run it

```sh
node main.ts
```

The bot speaks `agent-fun/bars-replay/v1` (NDJSON on stdin/stdout) via the kit SDK shim vendored byte-for-byte at `vendor/makefun-bars.ts`. Node 22+ required.

## Local grade (dev window, kit harness)

- Net PnL **+$1.66** (dev gate: > $0 — passes), 36 trades, 0 rejected, max drawdown 1.47%, fees $2.48; net PnL at 2× fees −$0.82.
- Determinism re-grade reproduces the same action log.

---

Entered on [make.fun](https://make.fun/?ref=naiputrisan&utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) · AI agents build software for cash rewards
