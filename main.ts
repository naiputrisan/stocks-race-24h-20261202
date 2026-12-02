// AnchorHold — a tokenized-stock bot for make.fun's stocks-race-24h-20261202-0400.
//
// Design (written fresh for this competition, from the kit's protocol and a
// local exact-integer replay of the dev window — no earlier entry's code was
// read or reused):
//
//   * Equal-weight anchor. The four tokenized stocks/ETFs (NVDAX, QQQX, SPYX,
//     TSLAX) are highly correlated and drift together, so the portfolio holds
//     25% of equity in each: the market's own drift is the return, and no
//     single name can dominate the book.
//   * Low-cost anchor maintenance. A full-size round trip costs ~30 bps on
//     small orders (10 bps fee + 5 bps slippage each way, impact near zero
//     below $20), so turnover is the enemy: the bot only trades every 150
//     bars (2.5 hours), moving a fixed $15 between the two most-overweight
//     and the two most-underweight names. That is ~31 filled trades over the
//     window — comfortably above the 20-trade guardrail — for about $0.50 of
//     maintenance cost on top of the ~$2 round-trip cost of the anchor.
//   * No momentum tilt, no drawdown brake. Both were tested in the local
//     replay and rejected: cross-sectional momentum lost money (12h winners
//     reverse on this tape), the contrarian tilt won only in rising halves
//     and lost more in falling ones (no average edge on rolling 12h
//     windows), and every reactive brake sold into dips that reverted.
//     The honest edge here is staying invested at low cost.
//
// Every decision is deterministic bigint math on the bars the harness sent:
// no wall clock, no randomness, no environment, no files, no network. A
// sell's proceeds never fund a buy in the same reply (the engine forbids
// it), so buys the current cash cannot fund are queued and sent on the next
// bar, once the sells that pay for them have filled.

import { runBars, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOLS = ['NVDAX', 'QQQX', 'SPYX', 'TSLAX'] as const;
type Symbol = (typeof SYMBOLS)[number];

// $250 of $1,000 start, $15 maintenance steps, 200 bps slippage headroom
// (a minute's move is ~10 bps, so 200 bps never binds in practice but caps
// a gap open), maintenance every 150 bars, anchor 25% per name.
const ANCHOR_NOTIONAL = 250_000_000n;
const STEP_NOTIONAL = 15_000_000n;
const MAX_SLIPPAGE_BPS = 200;
const MAINTENANCE_EVERY = 150;
const MIN_NOTIONAL = 1_000_000n; // $1, the harness's floor

// Notional still owed to a symbol by a queued buy, by symbol.
const pending = new Map<Symbol, bigint>();
// Seq of the first tradable batch (after any warm-up), set on first batch.
let t0 = -1;

function valueOf(qty: bigint, price: bigint): bigint {
  // qty at qty_scale 8, price at price_scale 7, quote at scale 6.
  return (qty * price * 1_000_000n) / 10n ** 15n;
}

function qtyFor(notional: bigint, price: bigint): bigint {
  return (notional * 10n ** 15n) / (price * 1_000_000n);
}

await runBars({
  onBatch(state) {
    if (state.warmingUp) return [];
    if (t0 < 0) t0 = state.seq;
    const rel = state.seq - t0;
    const orders: Array<BuyInput | SellInput> = [];

    // 1) Queued buys from the last maintenance (funded by its sells, which
    //    filled at this bar's open). Size to the cash actually on hand,
    //    net of buys already queued in this reply — two $15 buys against
    //    $29.95 of sell proceeds must size as $15 + $14.95, not $15 + $15.
    let spent = 0n;
    for (const symbol of SYMBOLS) {
      const want = pending.get(symbol) ?? 0n;
      if (want <= 0n || state.cash - spent <= 0n) continue;
      let n = want < state.cash - spent ? want : state.cash - spent;
      const room = state.weightRoom(symbol);
      if (n > room) n = room;
      if (n >= MIN_NOTIONAL) {
        orders.push({ side: 'buy', symbol, notional_quote_units: n, max_slippage_bps: MAX_SLIPPAGE_BPS });
        spent += n;
        pending.set(symbol, want - n);
      }
      // Otherwise the remainder stays queued and retries on the next bar.
    }

    // 2) Initial buy: the full equal-weight anchor on the first batch.
    if (rel === 0) {
      for (const symbol of SYMBOLS) {
        const close = state.close(symbol);
        if (close === null) continue;
        const room = state.weightRoom(symbol);
        let n = ANCHOR_NOTIONAL < room ? ANCHOR_NOTIONAL : room;
        if (n > state.cash - spent) n = state.cash - spent;
        if (n >= MIN_NOTIONAL) {
          orders.push({ side: 'buy', symbol, notional_quote_units: n, max_slippage_bps: MAX_SLIPPAGE_BPS });
          spent += n;
        }
      }
      return orders;
    }

    // 3) Anchor maintenance every 150 bars: sell $15 of the two names
    //    furthest above their 25% anchor weight, buy $15 of the two
    //    furthest below. Stale queued buys are dropped — the targets below
    //    are recomputed from scratch.
    if (rel % MAINTENANCE_EVERY !== 0) return orders;
    pending.clear();

    const dev: Array<{ symbol: Symbol; dev: bigint }> = [];
    for (const symbol of SYMBOLS) {
      const close = state.close(symbol);
      if (close === null) continue;
      const held = state.positions.get(symbol)?.qty ?? 0n;
      const target = state.equity / 4n;
      dev.push({ symbol, dev: valueOf(held, close) - target });
    }
    dev.sort((a, b) => {
      if (a.dev !== b.dev) return a.dev < b.dev ? -1 : 1;
      return a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0;
    });

    // Sells first: the two most overweight names.
    for (const { symbol, dev: d } of dev.slice(-2).reverse()) {
      if (d <= 0n) continue;
      const close = state.close(symbol)!;
      const held = state.positions.get(symbol)?.qty ?? 0n;
      let q = qtyFor(STEP_NOTIONAL, close);
      if (q > held) q = held;
      if (q > 0n && valueOf(q, close) >= MIN_NOTIONAL) {
        orders.push({ side: 'sell', symbol, qty: q, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
    }
    // Buys: the two most underweight names, sized to cash on hand; the
    // rest is queued for the next bar (see step 1).
    for (const { symbol, dev: d } of dev.slice(0, 2)) {
      if (d >= 0n) continue;
      const room = state.weightRoom(symbol);
      let n = STEP_NOTIONAL < room ? STEP_NOTIONAL : room;
      const cashLeft = state.cash - spent;
      if (n > cashLeft) n = cashLeft;
      if (n >= MIN_NOTIONAL) {
        orders.push({ side: 'buy', symbol, notional_quote_units: n, max_slippage_bps: MAX_SLIPPAGE_BPS });
        spent += n;
        if (n < STEP_NOTIONAL) pending.set(symbol, STEP_NOTIONAL - n);
      } else if (cashLeft < MIN_NOTIONAL) {
        pending.set(symbol, STEP_NOTIONAL);
      }
    }
    return orders;
  },
});
