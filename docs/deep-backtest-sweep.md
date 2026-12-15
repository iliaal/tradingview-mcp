# Deep-backtest parameter sweep

Reusable, resumable parameter sweep over TradingView **Premium deep
backtests**, plus the MES1! sweep-manipulation case study that proved it.

```bash
# Print the full matrix without touching Desktop
tv strategy sweep --matrix examples/sweep-mes1.json --dry-run

# Live proof (first 3 trials on the first timeframe)
TV_CDP_HOST=<host-with-desktop> tv strategy sweep --matrix examples/sweep-mes1.json --smoke --out sweep-out

# Full run (sequential, resumable)
TV_CDP_HOST=<host-with-desktop> tv strategy sweep --matrix examples/sweep-mes1.json --out sweep-out
# Re-run after interruption: completed trials (resume key) are skipped.
```

## Why sequential

There is one Desktop chart, one Strategy Tester panel and one deep
recompute at a time. Parallel trials would fight over symbol/TF/inputs/
range state and produce unverifiable cells. Trials run one at a time and
each result is appended to `trials.jsonl` before the next starts, so an
interrupt loses at most the in-flight trial. Ctrl-C stops between trials.

## Per-trial discipline (verified live, MES1!)

1. Switch symbol/TF if needed; find the strategy entity by
   `strategy.entity_match` substring (entity IDs are session-specific).
2. Set inputs. Live strategies on this TradingView build expose **no
   `metaInfo()`**, so Pine variable names do not resolve — map them to
   positional machine ids (`in_0`, `in_1`, … in declaration order) with
   matrix `input_ids`, discovered via `tv indicator inputs <entity>`.
3. **Read inputs back and verify every requested value.** A mismatch fails
   the trial; it is never recorded as its parameter cell.
4. **Recompute tick.** `setInputValues` alone does **not** recompute the
   deep panel (verified: stats stayed at the previous cell indefinitely).
   Switching timeframe does. The runner round-trips TF after setting
   inputs (and again after an explicit-range commit), then waits for the
   panel to settle (two identical reads) and refuses to record a cell
   whose stats are identical to the previous trial's despite different
   inputs (stale-pad guard).
5. Set deep range (`range.preset` cheap path, or explicit
   `range.from/to` calendar), require `mode: "deep"` after a preset —
   standard numbers are never recorded as deep. Require non-empty
   `key_stats` with a parseable Total PnL (240m/Daily no-trade cells
   render empty cards and are recorded `failed`, not completed-with-nulls).
6. Parse panel cards (Unicode minus U+2212 handled; `null` ≠ 0) and append
   one JSONL record: trial id, timestamp, symbol, TF, range read back,
   inputs read back, broker settings, net/gross PnL, profit factor,
   total/win/loss trades, win rate, expectancy, max drawdown, equity
   summary, raw cards, elapsed/recompute waits, status/error.

Outputs in `--out`: `trials.jsonl` (append-only truth), `results.csv`,
`results.json`, `chart-snapshot-before/after.json`. Resume key =
sha256(symbol, TF, range, inputs, broker, strategy).

Broker settings: when `broker` is present in the matrix the runner writes
them via `strategy_set_broker_settings` and fails loud on rejection. On
the captain's build that dialog's commit/readback is unreliable
(Ok button not found; pyramiding/commission read back `null` — verified
live), so the MES1! matrix sets `broker: null` and the fixed basis is the
loaded entity's own properties, identical for every cell (see below).

## Matrix schema

```json
{
  "strategy": { "name": "SwpManipSt", "entity_match": "Sweep & Manipulation" },
  "input_ids": { "sigDirection": "in_0", "rr": "in_9" },
  "broker": null,
  "trials": [
    { "id": "stage0-15-baseline", "stage": "stage0", "symbol": "MES1!",
      "timeframe": "15", "range": { "preset": "last_365_days" },
      "inputs": { "sigDirection": "Same Direction", "rr": 2.0 } }
  ]
}
```

## Ranking / validation policy

Primary lens: cumulative net PnL **at fixed sizing**, gated by:
≥10 trades (`rankResults` flags smaller cells), profit factor and
drawdown reported alongside (never PnL alone), and split-half/recency
validation for any shortlisted cell. Claims are scoped: "best on this
365-day MES1! window" — never "optimal", never a profitability promise.
`qtyPercent` and capital are **not** optimisation axes.

## MES1! case study (live run 2026-12-15)

Strategy: external Pine (not copied here)
`projects/tradingview-coding/sweep-manipulation-candle/sweep-manipulation-candle-strategy.pine`
sha256 `8ae4e07241c86362de73e7b869d836ec9e39b8b31a15c27636c899fdcff53c0c`,
deployed entity "Sweep & Manipulation Candle — Strategy" (`dJzxuY` at
probe time) already loaded on `CME_MINI:MES1!`. Live input ids verified:
in_0 sigDirection, in_1 useWickFilter, in_2 wickMinRatio, in_3
useTrendFilter, in_4 emaBasis, in_5 emaLen, in_6 slMode, in_7 atrLen,
in_8 atrMult, in_9 rr, in_10 qtyPercent. Captain's settings at probe
(restored after the run): Any / wick on@1.0 / trend on Daily EMA20 /
Signal Candle / ATR14×1.0 / RR1.5 / qty 25.

Fixed basis for every cell: entity broker properties capital 100000,
order size 100, pyramiding 0, commission 0.05% (Pine declaration),
qtyPercent 25. Matrix: `examples/sweep-mes1.json` — Stage 0 baselines
(4 TFs), Stage 1 OFAT screen (36 cells: 15m/60m/240m × direction, wick,
trend off/Bar/Daily, Signal-vs-ATR, RR), Stage 2 pre-declared refine
template (45 cells), Stage 3 recency template (3). Dry-run: 88 trials.

**Executed live (full 365d deep, `Last 365 days` read back):** 85 cells
recorded `completed`, 3 Stage-3 preset cells `failed` (preset menu click
did not change header on this build — range stayed `Last 365 days`).
Raw grid: `live-full/trials.jsonl` (archived with the task data, not in
this repo).

Baselines (defaults: Same Direction, wick off, Bar EMA200, Signal-Candle
SL, RR2.0):

| TF | Net PnL | PF | Trades | Win% | MaxDD |
|---|---|---|---|---|---|
| 15m | −$1,011.01 | 0.629 | 13 | — | — |
| 60m | −$669.16 | 0.217 | 3 | — | — |
| 240m | no stats rendered (no-trade cell) | | | | |
| D | no stats rendered (no-trade cell) | | | | |

Notable Stage-1 cells (full grid + raw cards in the JSONL):

- 60m trend-off: **+$1,049.09, PF 3.185, 6 trades** — positive but only
  6 trades: tiny-sample, flagged by the ≥10 gate. Not a recommendation.
- 60m Bearish Only: +$311.80, PF 1.18, 6 trades — also below gate.
- 240m trend-off: +$1,651.97 on **1 trade** — meaningless as evidence.
- 15m Bearish Only: −$402.49, PF 0.894, 21 trades (best 15m cell by PnL,
  still negative).
- 15m wick-on@1.0: −$2,234.93, PF 0, 10 trades — wick filter hurts here.
- ATR-vs-Signal: ATR families (0.75/1.0/1.5 × 10/14/20) never beat the
  Signal-Candle baseline on 15m/60m in this window; no 240m ATR cell
  produced trades.
- Daily-EMA cells and most 240m cells rendered no trades in 365d.

**Robust shortlist: none.** No cell with ≥10 trades has positive net PnL
on 15m or 60m; the only positive cells are 1–6-trade samples. Naming a
"recommended default" from this evidence would be overfit theatre.

**Validation incomplete (stated plainly):** split-half explicit-range
runs were attempted twice. H1 ranges read back correctly but returned
the full-window stats; H2/recency ranges rendered empty `key_stats`
(panel shows the new range label with a year-like trade count). The
explicit-range + TF-tick path does not reliably recompute this panel.
Split-half and recency numbers are therefore **not** claimed. The
preset-recency cells also failed live (menu index 4 labels the symbol,
header never changed). Fixing the deep-panel recompute trigger for
explicit ranges is the follow-up; until then, treat every cell above as
single-window evidence only.

Chart state: symbol/TF left at MES1! 15m (as found), captain's input
settings restored (Any/wick-on/Daily20/RR1.5…), deep range left at
`Jun 16, 2026 — Dec 15, 2026` (preset re-click to restore `Last 365 days`
failed live — captain can re-select in the panel; no strategy/study was
added or removed, pre-existing studies untouched).

## Failure modes

Premium absent / standard mode → trial fails, sweep continues or stops on
disconnect-class errors; never fabricates stats. Input mismatch, wrong
entity, stale stats, empty cards → trial `failed` with reason in JSONL.
Desktop disconnect → sweep stops after recording that trial.
