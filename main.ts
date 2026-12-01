// "North Star" — a cbBTC scalp bot for make.fun's BTC 4h race (btc-race-4h-20261201-1000).
//
// Design (chosen by offline backtesting on the frozen 24h dev window, then verified
// with the kit's grade-local):
//   * CORE: buy 100% of cash on the first bar and hold. The dev window trends up
//     (+290 bps); the drift is where the money is. A bot that never rides it cannot
//     beat the 26 bps round-trip cost often enough to matter.
//   * CHURN: the race needs >= 20 trades per 240 bars, and a pure hold gives 1.
//     Every PERIOD bars the bot sells a ~$105 slice, then buys it back with all cash
//     when price dips >= DIP_BPS below its 30-bar EMA (mean-reversion bounce), or
//     after MAX_WAIT bars at the latest. The slice is the minimum that clears the
//     $100 buy bar, so each round trip costs the least the harness allows (~14 bps
//     measured). The dip timing makes the buy-back slightly profitable instead of a
//     pure cost: dip-triggered buy-backs bought ~12 bps below the sell on dev.
//   * PROTECTION: flatten everything if price falls >= PROT_BPS below its 120-bar
//     EMA (a real crash, not 1-minute noise), and re-enter only once price is back
//     above that EMA. Never fired on the dev window; insurance for a downtrend race.
//   * No network, no wall clock, no randomness, no environment reads: the orders are
//     a pure function of the bars seen. Two runs on the same data give the same orders.
//   * The churn state (trimmed / fully invested) is derived from the account the
//     harness reports each batch, not from a private flag, so a rejected fill cannot
//     wedge the bot: a rejected sell is retried next bar, a rejected buy-back too.
import { runBars } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const MIN_NOTIONAL_USDC = 100; // harness minimum buy, in USDC
const PERIOD = 15; // bars between churn sells (counted from the last buy-back)
const MAX_WAIT = 7; // longest the buy-back waits for a dip, in bars
const BUY_DELAY = 2; // bars after a sell before a buy-back may fire
const DIP_BPS = 10; // buy back when price is this far below the 30-bar EMA
const REF_EMA = 30; // reference EMA for the dip
const PROT_EMA = 120; // slow EMA for the crash protection
const PROT_BPS = 150; // flatten when price is this far below the slow EMA
const SELL_USD = 105; // slice sold each churn cycle (min notional + $5 buffer)
const MAX_SLIPPAGE_BPS = 300; // far above any 1-minute open/close gap on dev

// Exponential moving average over values[0..n], seeded at values[0].
function ema(values: number[], period: number): number[] {
  const k = 2 / (period + 1);
  const out = new Array<number>(values.length);
  let e = values[0];
  for (let i = 0; i < values.length; i++) {
    e = i === 0 ? values[0] : values[i] * k + e * (1 - k);
    out[i] = e;
  }
  return out;
}

const closes: number[] = []; // closes in USDC, in bar order
let nextSell = 0; // index (into closes) when the next churn sell is due
let lastSell = -99; // index of the last churn sell
let protOut = false; // true while the crash protection has flattened us

await runBars({
  onBatch(state) {
    const close = state.close(SYMBOL);
    if (close === null) return [];
    const price = Number(close) / 1e5; // USDC per cbBTC
    closes.push(price);
    const k = closes.length - 1;
    const e30 = ema(closes, REF_EMA);
    const e120 = ema(closes, PROT_EMA);
    const pos = state.positions.get(SYMBOL);
    const qty = pos?.qty ?? 0n;
    const cashUsd = Number(state.cash) / 1e6;
    const posUsd = qty > 0n ? Number(state.value(SYMBOL, qty)) / 1e6 : 0;

    // Crash protection: flatten, then stay out until price is back above the slow EMA.
    if (k >= PROT_EMA) {
      if (!protOut && qty > 0n && ((e120[k] - price) / e120[k]) * 1e4 >= PROT_BPS) {
        protOut = true;
        return [{ side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      if (protOut && price > e120[k]) protOut = false;
      if (protOut) return [];
    }

    // Core entry (also the re-entry after the protection): spend all cash.
    if (qty === 0n) {
      if (cashUsd < MIN_NOTIONAL_USDC) return [];
      nextSell = k + PERIOD;
      return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: state.cash, max_slippage_bps: MAX_SLIPPAGE_BPS }];
    }

    // Churn sell: a ~$105 slice, on schedule, only while fully invested.
    if (cashUsd < MIN_NOTIONAL_USDC && posUsd >= SELL_USD + MIN_NOTIONAL_USDC && k >= nextSell) {
      const sellQty = BigInt(Math.ceil((SELL_USD * 1e8) / price));
      if (sellQty > 0n && sellQty < qty) {
        lastSell = k;
        return [{ side: 'sell', symbol: SYMBOL, qty: sellQty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      return [];
    }

    // Churn buy-back: spend all cash on a dip below the 30-bar EMA, or after MAX_WAIT.
    if (cashUsd >= MIN_NOTIONAL_USDC && k - lastSell >= BUY_DELAY) {
      const dipBps = ((e30[k] - price) / e30[k]) * 1e4;
      if (dipBps >= DIP_BPS || k - lastSell >= MAX_WAIT) {
        nextSell = k + PERIOD;
        return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: state.cash, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
    }

    return [];
  },
});
