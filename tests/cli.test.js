/**
 * CLI unit tests — no TradingView connection needed.
 * Tests: help output, pine analyze, pine check, error handling, exit codes.
 *
 * Run: node --test tests/cli.test.js
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, execSync } from 'child_process';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { writeFileSync, unlinkSync } from 'fs';

function require_fs() { return { writeFileSync, unlinkSync }; }

const __dirname = dirname(fileURLToPath(import.meta.url));
const CLI = join(__dirname, '..', 'src', 'cli', 'index.js');

function run(args, opts = {}) {
  try {
    const stdout = execFileSync('node', [CLI, ...args], {
      encoding: 'utf-8',
      timeout: 15000,
      ...opts,
    });
    return { stdout, exitCode: 0 };
  } catch (err) {
    return {
      stdout: err.stdout || '',
      stderr: err.stderr || '',
      exitCode: err.status,
    };
  }
}

describe('CLI — help and routing', () => {
  it('--help shows command list', () => {
    const { stdout, exitCode } = run(['--help']);
    assert.equal(exitCode, 0);
    assert.ok(stdout.includes('Usage: tv'));
    assert.ok(stdout.includes('status'));
    assert.ok(stdout.includes('pine'));
    assert.ok(stdout.includes('quote'));
  });

  it('-h is same as --help', () => {
    const { stdout, exitCode } = run(['-h']);
    assert.equal(exitCode, 0);
    assert.ok(stdout.includes('Usage: tv'));
  });

  it('no args shows help', () => {
    const { stdout, exitCode } = run([]);
    assert.equal(exitCode, 0);
    assert.ok(stdout.includes('Usage: tv'));
  });

  it('unknown command exits 1', () => {
    const { exitCode, stderr } = run(['nonexistent']);
    assert.equal(exitCode, 1);
    assert.ok(stderr.includes('Unknown command'));
  });

  it('pine --help shows subcommands', () => {
    const { stdout, exitCode } = run(['pine', '--help']);
    assert.equal(exitCode, 0);
    assert.ok(stdout.includes('get'));
    assert.ok(stdout.includes('set'));
    assert.ok(stdout.includes('compile'));
    assert.ok(stdout.includes('analyze'));
    assert.ok(stdout.includes('check'));
  });

  it('ohlcv --help shows options', () => {
    const { stdout, exitCode } = run(['ohlcv', '--help']);
    assert.equal(exitCode, 0);
    assert.ok(stdout.includes('--count'));
    assert.ok(stdout.includes('--summary'));
  });

  it('pane --help shows subcommands', () => {
    const { stdout, exitCode } = run(['pane', '--help']);
    assert.equal(exitCode, 0);
    assert.ok(stdout.includes('list'));
    assert.ok(stdout.includes('layout'));
    assert.ok(stdout.includes('focus'));
    assert.ok(stdout.includes('symbol'));
  });

  it('tab --help shows subcommands', () => {
    const { stdout, exitCode } = run(['tab', '--help']);
    assert.equal(exitCode, 0);
    assert.ok(stdout.includes('list'));
    assert.ok(stdout.includes('new'));
    assert.ok(stdout.includes('close'));
    assert.ok(stdout.includes('switch'));
  });

  it('pane layout missing arg exits 1', () => {
    const { exitCode, stderr } = run(['pane', 'layout']);
    assert.equal(exitCode, 1);
    assert.ok(stderr.includes('Layout required'));
  });

  it('tab switch missing arg exits 1', () => {
    const { exitCode, stderr } = run(['tab', 'switch']);
    assert.equal(exitCode, 1);
    assert.ok(stderr.includes('Index required'));
  });

  // Regression: leading-hyphen indicator names like "-4 CB Model" used to
  // error with "Indicator name required" because parseArgs ate the -4 as
  // a flag. The router now auto-shields ^-\d args with `--`. We can't run
  // a real add (no TV), but the error we expect is from a deeper layer —
  // either "CDP connection failed" (no TV running in CI) or a JS evaluation
  // error — proving the name made it through parseArgs.
  it('indicator add with leading-hyphen name passes through parser', () => {
    const { stderr, exitCode } = run(['indicator', 'add', '-4 CB Model Indicator']);
    // exitCode 2 = CDP connection failure (no TV in CI); exitCode 1 with
    // JS-evaluation error also acceptable. Critically, it MUST NOT be
    // the "Indicator name required" CLI parser error.
    assert.notEqual(exitCode, 0);
    assert.ok(
      !stderr.includes('Indicator name required'),
      `Expected indicator name to pass through; got: ${stderr.slice(0, 200)}`,
    );
  });
});

describe('CLI — pine analyze (offline)', () => {
  it('analyzes clean v6 script', () => {
    const source = '//@version=6\nindicator("test")\nplot(close)';
    const { stdout, exitCode } = run(['pine', 'analyze'], { input: source });
    assert.equal(exitCode, 0);
    const result = JSON.parse(stdout);
    assert.equal(result.success, true);
    assert.equal(result.issue_count, 0);
  });

  it('detects array out of bounds', () => {
    const source = '//@version=6\nindicator("test")\narr = array.from(1, 2, 3)\nval = array.get(arr, 5)';
    const { stdout, exitCode } = run(['pine', 'analyze'], { input: source });
    assert.equal(exitCode, 0);
    const result = JSON.parse(stdout);
    assert.equal(result.issue_count, 1);
    assert.ok(result.diagnostics[0].message.includes('out of bounds'));
  });

  it('detects strategy.entry without strategy()', () => {
    const source = '//@version=6\nindicator("test")\nstrategy.entry("long", strategy.long)';
    const { stdout, exitCode } = run(['pine', 'analyze'], { input: source });
    assert.equal(exitCode, 0);
    const result = JSON.parse(stdout);
    assert.ok(result.diagnostics.some(d => d.message.includes('strategy()')));
  });

  it('errors without input', () => {
    // When stdin is a TTY (no pipe), analyze should error
    const { exitCode, stderr } = run(['pine', 'analyze']);
    assert.equal(exitCode, 1);
    assert.ok(stderr.includes('No source provided'));
  });

  it('reads --file flag', () => {
    const { writeFileSync, unlinkSync } = require_fs();
    const tmpFile = join(__dirname, '_test_script.pine');
    writeFileSync(tmpFile, '//@version=6\nindicator("test")\nplot(close)');
    try {
      const { stdout, exitCode } = run(['pine', 'analyze', '--file', tmpFile]);
      assert.equal(exitCode, 0);
      const result = JSON.parse(stdout);
      assert.equal(result.success, true);
    } finally {
      unlinkSync(tmpFile);
    }
  });
});

// Offline-safe: SKIP_NETWORK_TESTS=1 (used by `npm run test:offline`) skips
// tests that call the live TradingView pine-facade API.
const OFFLINE_SKIP = process.env.SKIP_NETWORK_TESTS === '1'
  ? 'requires network access to TradingView (SKIP_NETWORK_TESTS=1)'
  : false;

describe('CLI — pine check (server compile)', { skip: OFFLINE_SKIP }, () => {
  it('compiles valid Pine Script', () => {
    const source = '//@version=6\nindicator("test")\nplot(close)';
    const { stdout, exitCode } = run(['pine', 'check'], { input: source });
    assert.equal(exitCode, 0);
    const result = JSON.parse(stdout);
    assert.equal(result.success, true);
    assert.equal(result.compiled, true);
  });

  it('returns errors for invalid Pine Script', () => {
    const source = '//@version=6\nindicator("test")\nplot(nonexistent_var)';
    const { stdout, exitCode } = run(['pine', 'check'], { input: source });
    assert.equal(exitCode, 0);
    const result = JSON.parse(stdout);
    assert.equal(result.compiled, false);
    assert.ok(result.error_count > 0);
  });
});
