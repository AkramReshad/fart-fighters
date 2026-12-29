'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const { parseQcCli, runRosterCapture } = require('../scripts/browser-use/qc.js');
const { DEFAULT_MOVES } = require('../tools/qc/capture.js');
require('../src/sim.js');

const rosterArgs = (...args) => ['node', 'qc.js', '--roster', ...args];
const parseRoster = (...args) => parseQcCli(rosterArgs(...args));

function parseRosterWithWizReport(t, report, change, ...args) {
  const readFileSync = fs.readFileSync;
  const reportPath = path.resolve(__dirname, '..', 'artifacts', 'qc', 'wiz', report);
  t.mock.method(fs, 'readFileSync', (file, ...options) => {
    const contents = readFileSync(file, ...options);
    if (file !== reportPath) return contents;
    const report = JSON.parse(contents);
    change(report);
    return JSON.stringify(report);
  });
  const cliPath = require.resolve('../scripts/browser-use/qc.js');
  const originalModule = require.cache[cliPath];
  delete require.cache[cliPath];
  try {
    return require(cliPath).parseQcCli(rosterArgs(...args));
  } finally {
    require.cache[cliPath] = originalModule;
  }
}

test('roster capture plans a full release packet per game fighter with its reviewed reference', t => {
  const evidenceRoot = path.resolve(__dirname, '..', 'artifacts', 'qc');
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qc roster evidence-'));
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }));
  const jobs = Math.min(3, os.availableParallelism());
  const plan = parseRoster('--capture', '--jobs=' + jobs, '--out-dir', outDir);
  const { CH } = globalThis.FF.sim;

  assert.equal(plan.jobs, jobs);
  assert.equal(plan.force, false);
  assert.deepEqual(plan.fighters.map(opts => opts.fighter).sort(), CH.map(fighter => fighter.id).sort());
  for (const opts of plan.fighters) {
    const verdictFile = path.join(evidenceRoot, opts.fighter, 'critic_verdict.json');
    const ref = fs.existsSync(verdictFile)
      ? JSON.parse(fs.readFileSync(verdictFile, 'utf8')).reference
      : opts.fighter === 'rex' ? 'vip' : 'rex';
    assert.equal(opts.ref, ref, opts.fighter);
    assert.deepEqual(opts.moves, DEFAULT_MOVES, opts.fighter);
    assert.equal(opts.outDir, path.join(outDir, opts.fighter));
    assert.equal(opts.draft, false);
    assert.equal(opts.left, false);
    assert.equal(opts.wall, null);
  }
  assert.equal(parseRoster('--capture', '--jobs', '1').outDir, evidenceRoot);
});

test('force refresh is available only for roster capture', () => {
  assert.equal(parseRoster('--capture', '--jobs', '1', '--force').force, true);
  assert.throws(() => parseQcCli(['node', 'qc.js', 'rex', '--capture', '--force']), /Unknown option.*--force/);
});

test('roster capture requires an explicit bounded job count and disallows scoped capture flags', () => {
  const maxJobs = Math.min(4, os.availableParallelism());
  assert.throws(() => parseRoster('--jobs', '1'), /--roster requires --capture/);
  assert.throws(() => parseRoster('--capture'), /requires one --jobs/);
  for (const jobs of ['1.5', String(maxJobs + 1)]) {
    assert.throws(() => parseRoster('--capture', '--jobs', jobs), /requires one --jobs/);
  }
  for (const flag of ['--moves=jab', '--ref=rex', '--draft']) {
    assert.throws(() => parseRoster('--capture', '--jobs', '1', flag), /Unknown option/);
  }
});

test('roster capture rejects a newer fighter as the release reference for another newer fighter', t => {
  assert.throws(
    () => parseRosterWithWizReport(t, 'pose_telemetry.json', evidence => {
      evidence.motionInputs.reference.id = 'hip';
    }, '--capture', '--jobs', '1'),
    /Invalid release capture pairing .*wiz\/pose_telemetry\.json/
  );
});

test('roster capture rejects a critic verdict that disagrees with built telemetry', async t => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-qc-roster-verdict-'));
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }));
  for (const [field, value] of [['reference', 'rex'], ['fighter', 'hip']]) {
    await t.test(`different ${field}`, t => {
      assert.throws(
        () => parseRosterWithWizReport(t, 'critic_verdict.json', verdict => {
          verdict[field] = value;
        }, '--capture', '--jobs', '1', '--out-dir', outDir),
        /Critic verdict .*wiz\/critic_verdict\.json.*wiz vs vip/
      );
    });
  }
});

test('roster capture rejects a fighter directory that aliases another packet', t => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-qc-roster-'));
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(outDir, 'gas'));
  fs.symlinkSync('gas', path.join(outDir, 'rex'), 'dir');

  assert.throws(
    () => parseRoster('--capture', '--jobs', '1', '--out-dir', outDir),
    /Expected a fighter output directory .*rex/
  );
  assert.throws(() => parseRoster('--capture', '--jobs', '1', '--out-dir='), /--out-dir requires/);
});

test('a roster command rejects a live capture claim at the same output root', t => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-qc-roster-claim-'));
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }));
  const claim = `.qc-roster-${process.pid}-active`;
  fs.mkdirSync(path.join(outDir, claim));
  const cli = require.resolve('../scripts/browser-use/qc.js');

  const result = spawnSync(process.execPath, [cli, '--roster', '--capture', '--jobs', '1', '--out-dir', outDir], {
    encoding: 'utf8', timeout: 5000, env: { ...process.env, PATH: outDir }
  });

  assert.equal(result.status, 1, result.error?.message ?? result.stderr);
  assert.match(result.stderr, new RegExp(`QC roster output directory is in use by process ${process.pid}:`));
  assert.deepEqual(fs.readdirSync(outDir), [claim]);
});

test('roster workers keep the job bound and start the next fighter when any worker is free', async t => {
  const cancel = new AbortController();
  const fighters = ['rex', 'gas', 'vip'].map(fighter => ({
    fighter, started: Promise.withResolvers(), done: Promise.withResolvers()
  }));
  t.after(() => {
    cancel.abort();
    for (const { done } of fighters) done.resolve();
  });
  const active = new Set();
  let peak = 0;
  const capture = runRosterCapture({ fighters, jobs: 2 }, async ({ fighter, started, done }) => {
    active.add(fighter);
    peak = Math.max(peak, active.size);
    started.resolve();
    await done.promise;
    active.delete(fighter);
    return fighter;
  }, cancel);

  const [rex, gas, vip] = fighters;
  await Promise.all([rex.started.promise, gas.started.promise]);
  assert.deepEqual([...active], ['rex', 'gas']);
  gas.done.resolve();
  await vip.started.promise;
  assert.deepEqual([...active], ['rex', 'vip']);
  rex.done.resolve();
  vip.done.resolve();
  assert.deepEqual(await capture, ['rex', 'gas', 'vip']);
  assert.equal(peak, 2);
});

test('a roster capture failure cancels active work and waits for cleanup before reporting the error', async t => {
  const cancel = new AbortController();
  const failure = new Error('encoder failed');
  const fail = Promise.withResolvers();
  const cleaning = Promise.withResolvers();
  const cleaned = Promise.withResolvers();
  t.after(() => {
    fail.reject(failure);
    cleaned.resolve();
  });
  const events = [];
  const fighters = ['rex', 'gas', 'vip'].map(fighter => ({ fighter }));
  const capture = runRosterCapture({ fighters, jobs: 2 }, async ({ fighter }, signal) => {
    events.push(fighter + ' started');
    if (fighter === 'rex') return fail.promise;
    if (fighter === 'gas') {
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      cleaning.resolve();
      await cleaned.promise;
      events.push(fighter + ' cleaned');
    }
  }, cancel).catch(err => {
    events.push('capture failed');
    throw err;
  });

  const rejected = assert.rejects(capture, { message: 'rex: encoder failed', cause: failure });
  fail.reject(failure);
  await cleaning.promise;
  cleaned.resolve();
  await rejected;
  assert.deepEqual(events, ['rex started', 'gas started', 'gas cleaned', 'capture failed']);
});
