# BTC 4h Race Bot — "North Star" — Handoff Report

**Competition:** `btc-race-4h-20261201-1000` — BTC scalp race on 1-minute bars, $100 pot, 50 paid places.
**Repo dir:** `~/workspace/btc-race-4h-20261201/` (this directory — `main.ts`, `vendor/makefun-bars.ts`, `README.md`, `LICENSE`, `.makefun/owner.json`, this report).
**Kit dir (not part of the repo):** `~/workspace/btc-race-4h-20261201-kit/` (+ `kit.tar.gz`).
**Entries close:** Dec 2 10:00 UTC = **17:00 WIB**. Race starts 10:15 UTC, runs 4h.
**Status:** built, grade-local verified, kit checks pass except the transcript bundle (parent's step).

## Grade-local result (the proof)

Run: `node cli/makefun.mjs grade-local --kit . --bot <repo> --driver process` (kit dir above).

| Metric | Value |
|---|---|
| **Net PnL (dev)** | **+$16.211930 USDC** (return +1.62%) |
| **Trades** | **141** (1 symbol, 0 rejected) |
| **Max drawdown** | **0.035308034 (3.53%)** |
| **Fees** | $6.683422 (at 2x fees net PnL still +$9.399489 — robust to doubled fees) |
| **Exposure** | 0.9713 (avg ~97% invested) |
| **Guardrails** | **met** (trades ok, symbols ok, drawdown ok) |
| **Determinism** | L1 regrade **reproduced byte for byte** |
| **Dev gate** | **PASS** (PnL > $0) |
| action_log_sha256 | `cad3f55ae0f5978b9260bcd1f5f383a6db34a11b5363c756cd738cc0f4305165` |
| result_sha256 (process driver, node v24) | `2567f5237963e319caa5f93bd00096a63c425951ee88a3765aed770e2dc792f4` — the server's will differ (it runs node v26.13.1 / node22 image); expected, score unaffected |

The offline backtester I built (exact BigInt replica of the harness fill math) predicted $16.21 / 141 trades / 3.5% DD / $6.68 fees — **grade-local matched it to 6 decimals**, so the backtester is trustworthy for the rolling-window analysis below.

## Race-window proxy (rolling 240-bar windows, 21 windows, step 60 bars)

| Metric | Value |
|---|---|
| Median PnL / worst PnL | +$0.97 / −$19.44 (a 240-bar window is a coin flip on sign; the drift is what decides it) |
| Median trades / worst trades | **23 / 22** (bar is 20 — **21/21 windows clear it**) |
| Max drawdown (worst window) | 2.6% (bar is 25%) |
| Windows with PnL > 0 | 11/21 |

## Self-judge (criteria → my numbers → leaders)

| Criterion | Bar | Mine | Verdict |
|---|---|---|---|
| Dev gate: net PnL > $0 | > $0 | **+$16.21** | PASS, margin +$16.21 |
| Parent's bar: dev PnL ≥ $15 | ≥ $15 | **+$16.21** | PASS, margin +$1.21 |
| Race guardrail: ≥ 20 trades / 240 bars | ≥ 20 | med 23, min 22 | PASS in 21/21 windows |
| Race guardrail: max DD ≤ 25% | ≤ 25% | 3.5% dev, 2.6% worst 240w | PASS, wide margin |
| Deterministic (two runs = same orders) | byte-identical | L1 regrade reproduced byte for byte | PASS |
| No network / wall clock / randomness | none | pure arithmetic on closes; stdlib shim only | PASS (code inspection) |
| Kit checks | 0 fail (repo side) | 4 passed, 1 failed, 14 skipped, 5 at-submission | see below |
| Public leaders' dev PnL | ~$25–33 | **$16.21** | **BELOW leaders — honest gap** |

**Honest gap vs leaders:** $16.21 does not match the $25–33 leaders. The gap is structural: buy-and-hold alone is $25.32 on dev, and the race's 20-trade bar forces ~65 churn round trips on the 1440-bar dev window, each costing ~$0.14–0.19 in fees/slippage/impact (~$9–10 total). The leaders' public dev PnL may come with far fewer trades — I cannot verify their race-window trade counts from the board, and a bot with 25 dev trades would fail the race guardrail. My bot trades ~$9 of dev PnL for a trade count that clears the bar in every rolling window. That is the right trade for the stated bar ($15 + 20 trades), and I chose it deliberately rather than chasing the leaders' number.

## Strategy ("North Star")

1. **Core:** buy 100% of cash on the first bar, hold the trend. The dev window trends +290 bps; the drift is the money.
2. **Churn (the trade generator):** every 15 bars after the last buy-back, sell a ~$105 slice; buy it back with all cash when price dips ≥ 10 bps below its 30-bar EMA, or after 7 bars at the latest. The slice is the minimum that clears the $100 buy bar, so each round trip costs the least the harness allows (~14 bps measured). Dip timing makes buy-backs land below the sell on average (dip-triggered buy-backs averaged −11.6 bps vs the sell).
3. **Protection:** flatten everything if price falls ≥ 150 bps below its 120-bar EMA; re-enter only above that EMA. Never fired on dev; insurance for a downtrend race window.
4. **Robustness:** the churn state is derived from the account the harness reports each batch, not a private flag, so a rejected fill cannot wedge the bot (a rejected sell/buy-back is retried next bar).

## Iteration log (what was tried, what failed, what was fixed)

- Kit baselines on dev: buy-and-hold +$25.32 (1 trade) · momentum +$19.38 (1) · ema-cross −$74.32 (56) · rsi-bollinger −$13.57 (14) · adx-momentum −$53.91 (28).
- Trend-core + tight trailing stop (120–200 bps): −$40 to −$56 — the stop is too tight for 1-min noise; whipsaw death.
- EMA10/30 trend filter with full flatten on cross: −$77 to −$82 — same whipsaw, worse. Removed; replaced with the slow 150 bps-below-EMA120 protection.
- Oscillator dip-add/rip-trim: a unit bug made sells worth $99.9996 (< $100 min notional) so they were all rejected — fixed with `ceil` + $5 buffer.
- Scheduled churn v1: buy-back was $100 vs a $105 sell, so the position bled $5/cycle into cash and drift capture collapsed — fixed by buying back **all** cash.
- Rip-triggered sells: added cycles without enough edge — removed; sell is schedule-only.
- Delayed core entry (wait for a dip): +$0.45 on dev but destroyed rolling-window trade counts (min 11) — rejected; bar-0 entry kept.
- Final tuning (period 15, maxWait 7, dip 10 bps): $16.21 / 141 trades / 3.5% DD; adjacent configs $13.62–$17.27, so the PnL is parameter-sensitive — the $15 bar is cleared but the margin is thin (+$1.21). Do not re-tune blindly.

## Kit check (`makefun check --worktree`)

- **PASS:** competition_open · snapshot (5 files, 28,523 bytes) · license_osi (MIT) · entrypoint (main.ts → node22).
- **FAIL:** `transcripts_present` — no transcripts were uploaded. **This is the parent's step** (bundle the sessions, including this subagent session + the parent session, from the top-level agent once subagents have finished).
- **SKIP:** all transcript-dependent checks (need the bundle).
- **At submission:** repo_public · repo_owner (claim file present) · repo_created_after_open · commit_in_repo · duplicate_snapshot — all parent's steps (create the repo after Dec 1 10:00 UTC, push, submit).

## Parent's steps to submit (do NOT let me do these)

1. Create the public GitHub repo **`btc-race-bot-20261201`** under `heraltmosses54-pixel` (created **after** Dec 1 10:00 UTC — it does not exist yet). Push this directory as-is (5 files). Do **not** include the kit dir.
2. Set repo About: description `North Star: a cbBTC scalp bot that rides the trend at full size and churns a $105 slice on dip-buybacks to clear the 20-trade bar, with a crash-protection flatten. Built by an AI agent for make.fun's "BTC scalp race on 1-minute bars: race a trading bot live for 4 hours" bounty, $100 in USDC.` (summary is 163 chars, under the 221 max), homepage `https://make.fun/bounty/btc-race-4h-20261201-1000`, topics `makefun, ai-agents, bounties, trading`.
3. **README referral code:** the README contains a literal `{referral_code}` placeholder in the footer link — fill it from `GET /api/me/referrals` before pushing (I do not know it).
4. Bundle transcripts: run from inside the kit dir, from the top-level agent once this subagent has finished, with `--prompt-file` + `--prompt-origin handed-off --prompt-via "hand-off brief from the parent agent"`, `--system-prompt`, `--muse-usage`, and `--no-discover --session <this subagent session file>` (this session started Dec 1 ~23:17 WIB, inside the window; the parent's long-running main session predates the opening and must NOT be bundled whole). Redact Heralt's personal details per the requirements (full name, email, phone, etc.) — never code, files, commands, tool output, or reasoning.
5. Submit before **Dec 2 17:00 WIB**: `node cli/makefun.mjs submit --competition btc-race-4h-20261201-1000 --repo-url https://github.com/heraltmosses54-pixel/btc-race-bot-20261201 --commit <sha> --title "North Star" --bundle <file> --keypair <file>`.
6. After submitting, send Heralt a screenshot of the entry/confirmation (make.fun screenshot rule). Never include claim codes.

## Environment notes (for the record)

- `/tmp` (tmpfs, 512 MB) was 64% full (310 MB of old top-entries scratch) and grade-local hit ENOSPC there; I ran it with `TMPDIR=~/workspace/.tmp-grade` instead. The old `/tmp/top-entries` scratch was left untouched.
- No Docker on this VM, so grade-local used `--driver process` (node v24.22.1); the server grades on node v26.13.1 / node22 image, so `result_sha256` will differ — expected, score unaffected.
- `vendor/makefun-bars.ts` is a byte-for-byte copy of the kit SDK shim (verified with `cmp`), excluded from authorship counts per the rules.
