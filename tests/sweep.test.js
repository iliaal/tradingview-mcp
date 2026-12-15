import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expandTrials, parsePanelStats, rankResults, resumeKey, runSweep, buildCsv } from '../src/core/sweep.js';
import { getInputs } from '../src/core/indicators.js';

const baseInputs = { sigDirection: 'Same Direction', rr: 2.0, emaLen: 200 };
function matrix(n = 2) {
  const trials = [];
  for (let i = 0; i < n; i++) trials.push({ id: `t${i}`, stage: 'stage0', symbol: 'MES1!', timeframe: '60', range: { preset: 'last_365_days' }, inputs: { ...baseInputs, rr: 2 + i } });
  return { broker: { initial_capital: '100000' }, strategy: { entity_match: 'SwpManip' }, trials };
}
function fakeDeps({ mismatch = false, mode = 'deep' } = {}) {
  const inputs = { sigDirection: 'Same Direction', rr: 2, emaLen: 200 };
  return {
    getState: async () => ({ success: true, symbol: 'MES1!', resolution: '60', studies: [{ id: 'ent1', name: 'SwpManipSt' }] }),
    setSymbol: async () => ({ success: true }),
    setTimeframe: async () => ({ success: true, timeframe: '60' }),
    setBrokerSettings: async () => ({ success: true }),
    setInputs: async ({ inputs: inp }) => {
      Object.assign(inputs, inp);
      return { success: true, updated_inputs: inp, unmatched_keys: [], detected_inputs: [] };
    },
    getInputs: async () => ({ success: true, entity_id: 'ent1', inputs: [
      { id: 'in_0', name: 'sigDirection', value: inputs.sigDirection },
      { id: 'in_1', name: 'emaLen', value: inputs.emaLen },
      { id: 'in_2', name: 'rr', value: mismatch ? 9.9 : inputs.rr },
    ] }),
    setPreset: async () => ({ success: true, preset: 'last_365_days', display_range: 'Last 365 days' }),
    setRange: async () => ({ success: true }),
    readDeepStats: async () => ({ success: true, mode, range: 'Last 365 days', trade_count: '30', recomputing: false,
      key_stats: { 'Total PnL': '1,234.50 USD', 'Profit factor': '1.42', 'Max drawdown': '500.00 USD', 'Profitable trades': '40.00% 12/30' },
      analysis_cards: { 'Gross profit': '2000', 'Gross loss': '-765.50' } }),
    getEquitySummary: async () => ({ success: true, legend: { cumulative_pnl: '1,234.50' } }),
    getDeepEquityCurve: async () => ({ curve_available: false }),
  };
}

describe('sweep matrix expansion + resume key', () => {
  it('dedups identical cells and keys by symbol+TF+range+inputs+broker', () => {
    const m = matrix(1); m.trials.push({ ...m.trials[0], id: 'dup' });
    const cells = expandTrials(m);
    assert.equal(cells.length, 1);
    assert.equal(resumeKey(cells[0]), resumeKey(cells[0]));
    assert.notEqual(resumeKey({ ...cells[0], timeframe: '15' }), cells[0].resume_key);
  });
  it('rejects matrix without range', () => {
    assert.throws(() => expandTrials({ trials: [{ symbol: 'X', timeframe: '60', inputs: {} }] }), /range/);
  });
});

describe('parsePanelStats', () => {
  it('parses counts and distinguishes nulls', () => {
    const p = parsePanelStats({ mode: 'deep', range: 'Last 365 days', trade_count: '12/30', key_stats: { 'Total PnL': '-100 USD', 'Profit factor': '0.9', 'Profitable trades': '40% 12/30' } });
    assert.equal(p.total_trades, 30); assert.equal(p.winning_trades, 12); assert.equal(p.losing_trades, 18);
    assert.equal(p.net_pnl, -100); assert.equal(p.expectancy, -100 / 30);
    const empty = parsePanelStats({ key_stats: {} });
    assert.equal(empty.net_pnl, null); assert.equal(empty.total_trades, null);
  });
});

describe('runSweep with fakes', () => {
  it('completes a trial, persists JSONL + CSV, and resumes (skips completed)', async () => {
    const out = mkdtempSync(join(tmpdir(), 'sweep-'));
    const r1 = await runSweep({ matrix: matrix(1), outputDir: out, _deps: fakeDeps(), signal: false });
    assert.equal(r1.completed, 1);
    assert.ok(existsSync(join(out, 'trials.jsonl')));
    assert.match(readFileSync(join(out, 'results.csv'), 'utf8'), /MES1!/);
    const r2 = await runSweep({ matrix: matrix(1), outputDir: out, _deps: fakeDeps(), signal: false });
    // resume: no duplicate append
    const lines = readFileSync(join(out, 'trials.jsonl'), 'utf8').trim().split('\n');
    assert.equal(lines.length, 1);
    assert.equal(r2.completed, 1);
  });
  it('input mismatch fails trial, never records verified cell', async () => {
    const out = mkdtempSync(join(tmpdir(), 'sweep-'));
    const r = await runSweep({ matrix: matrix(1), outputDir: out, _deps: fakeDeps({ mismatch: true }), signal: false });
    assert.equal(r.failed, 1); assert.equal(r.completed, 0);
    const rec = JSON.parse(readFileSync(join(out, 'trials.jsonl'), 'utf8').trim());
    assert.equal(rec.status, 'failed'); assert.match(rec.error, /mismatch/);
  });
  it('standard mode after preset fails trial (no silent standard-as-deep)', async () => {
    const out = mkdtempSync(join(tmpdir(), 'sweep-'));
    const r = await runSweep({ matrix: matrix(1), outputDir: out, _deps: fakeDeps({ mode: 'standard' }), signal: false });
    assert.equal(r.failed, 1);
  });
  it('dry-run touches no deps', async () => {
    let touched = false;
    const deps = fakeDeps(); deps.getState = async () => { touched = true; };
    const r = await runSweep({ matrix: matrix(3), dryRun: true, _deps: deps, signal: false });
    assert.equal(r.trial_count, 3); assert.equal(touched, false);
  });
  it('smoke limits to first TF first 3', async () => {
    const r = await runSweep({ matrix: matrix(5), dryRun: true, smoke: true, signal: false });
    assert.equal(r.trial_count, 3);
  });
});

describe('ranking', () => {
  it('flags tiny-trade cells and ranks by net PnL at fixed sizing', () => {
    const recs = [
      { trial_id: 'a', status: 'completed', net_pnl: 1000, total_trades: 50 },
      { trial_id: 'b', status: 'completed', net_pnl: 99999, total_trades: 2 },
      { trial_id: 'c', status: 'failed', net_pnl: 5 },
    ];
    const { ranked, flagged } = rankResults(recs);
    assert.deepEqual(ranked.map(r => r.trial_id), ['a']);
    assert.ok(flagged.some(r => r.trial_id === 'b'));
  });
  it('csv escapes and keeps nulls empty', () => {
    const csv = buildCsv([{ trial_id: 'x,1', net_pnl: null, inputs_read_back: { rr: 2 } }]);
    assert.match(csv, /"x,1"/);
  });
});

describe('getInputs core', () => {
  it('returns schema from injected evaluate', async () => {
    const evaluate = async () => ({ inputs: [{ id: 'in_0', value: 200, name: 'EMA length (trend filter)', type: 'int', options: null }], study_name: 'SwpManipSt' });
    const r = await getInputs({ entity_id: 'e1', _deps: { evaluate } });
    assert.equal(r.inputs[0].value, 200);
    assert.equal(r.study_name, 'SwpManipSt');
  });
});
