import { register } from '../router.js';
import * as core from '../../core/strategy.js';
import * as sweepCore from '../../core/sweep.js';
import { readFileSync } from 'node:fs';

register('strategy', {
  description: 'Strategy Tester deep-backtest surface (panel DOM reads + equity curve + broker settings)',
  subcommands: new Map([
    ['deep-stats', {
      description: 'Read panel key stats / performance cards / trade count (deep OR standard — reports which mode it read)',
      options: {
        wait: { type: 'boolean', short: 'w', description: 'Poll until the panel holds real values instead of returning recomputing:true' },
      },
      handler: (opts) => core.readDeepStats({ wait: opts.wait }),
    }],
    ['deep-trades', {
      description: 'Read the List of trades table (virtualised scroll/collect; deep OR standard)',
      options: {
        max: { type: 'string', short: 'n', description: 'Max trades to return (default 500, capped at 5000)' },
      },
      handler: (opts) => core.getDeepTrades({ max_trades: opts.max ? Number(opts.max) : undefined }),
    }],
    ['equity-summary', {
      description: 'Read the equity-chart LEGEND numbers (cumulative P&L / buy & hold / margin calls) — a spot read, not the curve',
      handler: () => core.getEquitySummary(),
    }],
    ['deep-equity-curve', {
      description: 'Read the Performance-tab equity curve as a time-stamped point series from the deep backtest report (value/high/low per bar); reports truncation, never fabricates when unavailable',
      options: {
        max: { type: 'string', short: 'n', description: 'Max equity points to return (default 500, capped at 5000)' },
      },
      handler: (opts) => core.getDeepEquityCurve({ max_points: opts.max ? Number(opts.max) : undefined }),
    }],
    ['broker-settings', {
      description: 'Write broker settings (capital, order size, pyramiding, commission, leverage, slippage) with read-back',
      options: {
        'initial-capital': { type: 'string', description: 'Initial capital, e.g. "100000"' },
        'order-size': { type: 'string', description: 'Default order size (% of equity), e.g. "100"' },
        pyramiding: { type: 'string', description: 'Max positions that may be added, e.g. "1"' },
        commission: { type: 'string', description: 'Commission value (unit is a separate dropdown), e.g. "0"' },
        'long-leverage': { type: 'string', description: 'Long leverage in "Nx" form, e.g. "1x"' },
        'short-leverage': { type: 'string', description: 'Short leverage in "Nx" form, e.g. "1x"' },
        slippage: { type: 'string', description: 'Slippage in ticks, e.g. "0"' },
      },
      handler: (opts) => core.setBrokerSettings({
        initial_capital: opts['initial-capital'],
        order_size: opts['order-size'],
        pyramiding: opts.pyramiding,
        commission: opts.commission,
        long_leverage: opts['long-leverage'],
        short_leverage: opts['short-leverage'],
        slippage: opts.slippage,
      }),
    }],
    ['set-deep-bt-range', {
      description: 'Set Deep Backtesting date range (YYYY-MM-DD from to)',
      handler: (opts, positionals) => {
        const [from, to] = positionals;
        if (!from || !to) throw new Error('Usage: tv strategy set-deep-bt-range YYYY-MM-DD YYYY-MM-DD');
        return core.setDeepBacktestRange({ from, to });
      },
    }],
    ['set-deep-bt-preset', {
      description: 'Set Deep Backtesting range from a named preset (last_7_days, last_30_days, last_90_days, last_365_days, entire_history) — no calendar walk',
      options: {
        preset: { type: 'string', description: 'Preset name: last_7_days | last_30_days | last_90_days | last_365_days | entire_history' },
      },
      handler: (opts, positionals) => {
        const preset = opts.preset || positionals[0];
        if (!preset) {
          throw new Error('Usage: tv strategy set-deep-bt-preset <preset> (last_7_days, last_30_days, last_90_days, last_365_days, entire_history)');
        }
        return core.setDeepBacktestPreset({ preset });
      },
    }],
    ['sweep', {
      description: 'Run a resumable deep-backtest parameter sweep from a matrix JSON file: try `tv strategy sweep --matrix examples/sweep-mes1.json --dry-run`',
      options: {
        matrix: { type: 'string', description: 'Path to matrix JSON (see examples/sweep-mes1.json)' },
        out: { type: 'string', description: 'Output directory for trials.jsonl/results.csv/results.json (default sweep-out)' },
        'dry-run': { type: 'boolean', description: 'Print expanded matrix + count without touching Desktop' },
        smoke: { type: 'boolean', description: 'Only first timeframe, first 3 trials (live proof mode)' },
        'no-resume': { type: 'boolean', description: 'Ignore completed trials in output dir and re-run all' },
      },
      handler: (opts, positionals) => {
        const path = opts.matrix || positionals[0];
        if (!path) throw new Error('Usage: tv strategy sweep --matrix <file.json> [--dry-run|--smoke] [--out <dir>]');
        const matrix = JSON.parse(readFileSync(path, 'utf8'));
        return sweepCore.runSweep({ matrix, outputDir: opts.out || 'sweep-out', dryRun: !!opts['dry-run'], smoke: !!opts.smoke, resume: !opts['no-resume'] });
      },
    }],
  ]),
});