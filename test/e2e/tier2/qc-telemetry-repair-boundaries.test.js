'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const { REPO_ROOT, requirePhase, withBrowserSession } = require('../lib/harness.js');
const { createTempDir, cloneRepoSandbox, writeSyntheticFighterPng } = require('../lib/sandbox.js');
const { runNodeScript, runUvTelemetry, createSyntheticTestVideo } = require('../lib/cli-probes.js');

test('T2-38 [F7] test/animation.html invalid query params display FAIL cleanly without unhandled page crash', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const badQueries = [
    'fighter=unknown',
    'fighter=rex&play=jab&gap=89',
    'fighter=rex&play=jab&gap=1001',
    'fighter=rex&meter=-1',
    'fighter=rex&meter=101',
    'fighter=rex&play=jab&hp=0',
    'fighter=rex&play=jab&hp=101',
    'fighter=rex&play=jp&airTick=0',
    'fighter=rex&play=round&seeds=bad'
  ];
  await withBrowserSession(async ({ openPage }) => {
    for (const q of badQueries) {
      const sess = await openPage(`/test/animation.html?${q}`);
      try {
        await sess.page.waitForFunction(
          () => /^(FAIL|Ready)/.test(document.querySelector('body > pre')?.innerText || document.title || ''),
          null,
          { timeout: 25000 }
        );
        const txt = await sess.page.locator('body > pre').innerText();
        assert.ok(txt.startsWith('FAIL —'), `Expected FAIL banner for query "${q}", got: ${txt}`);
        await sess.assertSilent();
        sess.assertClean();
      } finally {
        await sess.close();
      }
    }
  });
});

test('T2-39 [F7] test/animation.html ticks boundary: 12 ascending [0..300] passes, 13 ticks / descending / 301 fail cleanly', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    const okSess = await openPage('/test/animation.html?fighter=rex&moves=idle&ticks=0,1,2,3,4,5,6,7,8,9,10,300');
    try {
      await okSess.page.waitForFunction(() => document.title.startsWith('Ready') || document.title.startsWith('Preview failed'), null, { timeout: 25000 });
      assert.match(await okSess.page.title(), /^Ready/);
      okSess.assertClean();
    } finally {
      await okSess.close();
    }

    for (const badTicks of [
      '0,1,2,3,4,5,6,7,8,9,10,11,12',
      '5,3',
      '301'
    ]) {
      const badSess = await openPage(`/test/animation.html?fighter=rex&moves=idle&ticks=${badTicks}`);
      try {
        await badSess.page.waitForFunction(
          () => (document.querySelector('body > pre')?.innerText || '').startsWith('FAIL'),
          null,
          { timeout: 25000 }
        );
        badSess.assertClean();
      } finally {
        await badSess.close();
      }
    }
  });
});

test('T2-40 [F7] Side-by-side capture at &left and &wall / &wall=self keeps ruler and fighters in-frame', (t) => {
  if (!requirePhase(t, 'C')) return;
  const outDir = createTempDir(t, 'ff-qc-wall-');
  for (const extra of [['--left'], ['--wall'], ['--wall', 'self']]) {
    const res = runNodeScript(
      path.join(REPO_ROOT, 'tools', 'qc', 'capture.js'),
      ['rex', '--ref', 'vip', '--moves', 'walk_fwd', '--out-dir', outDir, ...extra]
    );
    assert.equal(res.status, 0, `capture.js ${extra.join(' ')} failed:\n${res.stderr}`);
  }
});

test('T2-41 [F7] Onion-skin composite at boundary ticks t=0 and t=dur-1 renders cleanly without crash', (t) => {
  if (!requirePhase(t, 'C')) return;
  const outDir = createTempDir(t, 'ff-qc-edge-onion-');
  const res = runNodeScript(
    path.join(REPO_ROOT, 'tools', 'qc', 'capture.js'),
    ['rex', '--ref', 'vip', '--moves', 'jab', '--out-dir', outDir]
  );
  assert.equal(res.status, 0, res.stderr);
  const onions = fs.readdirSync(outDir).filter(f => f.includes('onion_t'));
  assert.ok(onions.length >= 1, 'Expected onion-skin composites generated cleanly across boundary ticks');
});

test('T2-42 [F7] Capture failure when ffmpeg is absent from PATH exits nonzero with explicit diagnostic', (t) => {
  if (!requirePhase(t, 'C')) return;
  const emptyBin = createTempDir(t, 'ff-nobin-');
  const outDir = createTempDir(t, 'ff-qc-noff-');
  const res = runNodeScript(
    path.join(REPO_ROOT, 'tools', 'qc', 'capture.js'),
    ['rex', '--ref', 'vip', '--moves', 'walk_fwd', '--out-dir', outDir],
    { env: { PATH: `${path.dirname(process.execPath)}:${emptyBin}` } }
  );
  assert.notEqual(res.status, 0, 'Missing ffmpeg must fail nonzero');
  assert.match(res.stderr + res.stdout, /ffmpeg/i);
});

test('T2-43 [F8] pose_telemetry.py fed empty/non-existent video path exits nonzero cleanly', (t) => {
  if (!requirePhase(t, 'C')) return;
  const dir = createTempDir(t);
  const outJson = path.join(dir, 'out.json');
  const res = runUvTelemetry(
    path.join(REPO_ROOT, 'tools', 'qc', 'pose_telemetry.py'),
    ['--input', path.join(dir, 'does_not_exist.mp4'), '--out', outJson]
  );
  assert.notEqual(res.status, 0, 'Non-existent input must exit nonzero');
});

function readTelemetryRejection(t, filename, { mode, frames }) {
  const dir = createTempDir(t);
  const mp4 = createSyntheticTestVideo(path.join(dir, filename), { mode, frames });
  const outJson = path.join(dir, 'telemetry.json');
  const res = runUvTelemetry(
    path.join(REPO_ROOT, 'tools', 'qc', 'pose_telemetry.py'),
    ['--input', mp4, '--out', outJson]
  );
  const diagnostics = [
    `pose_telemetry.py for ${filename} exited with status ${res.status}`,
    res.error && `Child error: ${res.error.message}`,
    res.stderr && `stderr:\n${res.stderr}`,
    res.stdout && `stdout:\n${res.stdout}`
  ].filter(Boolean).join('\n');
  assert.equal(res.status, 2, `Expected completed telemetry rejection\n${diagnostics}`);

  let report;
  assert.doesNotThrow(() => {
    report = JSON.parse(fs.readFileSync(outJson, 'utf8'));
  }, `Expected readable telemetry report at ${outJson}\n${diagnostics}`);
  assert.equal(report?.frameCount, frames, `Expected telemetry for all frames\n${diagnostics}`);
  assert.equal(report.assertions?.all_pass, false, `Expected failed telemetry report\n${diagnostics}`);
  return report;
}

test('T2-44 [F8] pose_telemetry.py rejects blank solid-color video with all pose assertions false', (t) => {
  if (!requirePhase(t, 'C')) return;
  const report = readTelemetryRejection(t, 'blank.mp4', { mode: 'blank', frames: 12 });
  assert.equal(report.detectedFrames, 0);
  assert.equal(report.assertions.ankle_stance_lock_pass, false);
  assert.equal(report.assertions.hip_y_smooth_pass, false);
  assert.equal(report.assertions.stride_alternation_pass, false);
  assert.equal(report.assertions.head_scale_stable_pass, false);
});

test('T2-45 [F8] pose_telemetry.py fed sliding-foot synthetic video flags ankle_stance_lock_pass === false', (t) => {
  if (!requirePhase(t, 'C')) return;
  const report = readTelemetryRejection(t, 'slide.mp4', { mode: 'sliding_foot', frames: 24 });
  assert.ok(report.detectedFrames > 0, 'Expected valid skeleton detections');
  assert.equal(report.assertions.ankle_stance_lock_pass, false);
});

test('T2-46 [F8] pose_telemetry.py fed teleporting-hip synthetic video flags hip_y_smooth_pass === false', (t) => {
  if (!requirePhase(t, 'C')) return;
  const report = readTelemetryRejection(t, 'hip_jump.mp4', { mode: 'teleport_hip', frames: 24 });
  assert.ok(report.detectedFrames > 0, 'Expected valid skeleton detections');
  assert.equal(report.assertions.hip_y_smooth_pass, false);
});

test('T2-47 [F8] pose_telemetry.py fed single-leg hop without stride crossing flags stride_alternation_pass === false', (t) => {
  if (!requirePhase(t, 'C')) return;
  const report = readTelemetryRejection(t, 'hop.mp4', { mode: 'hop_no_cross', frames: 24 });
  assert.ok(report.detectedFrames > 0, 'Expected valid skeleton detections');
  assert.equal(report.assertions.stride_alternation_pass, false);
});

test('T2-48 [F8] pose_telemetry.py fed shrinking-head synthetic video flags head_scale_stable_pass === false', (t) => {
  if (!requirePhase(t, 'C')) return;
  const report = readTelemetryRejection(t, 'head.mp4', { mode: 'shrinking_head', frames: 24 });
  assert.ok(report.detectedFrames > 0, 'Expected valid skeleton detections');
  assert.equal(report.assertions.head_scale_stable_pass, false);
});

test('T2-49 [F9] A low review score forces FAIL and retains the independently mapped tick', (t) => {
  if (!requirePhase(t, 'C')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['wiz'] });
  const inVerdict = path.join(sandbox, 'low_score.json');
  fs.writeFileSync(inVerdict, JSON.stringify({
    fighter: 'wiz',
    reference: 'vip',
    scores: {
      foot_lock: 2, leg_alternation: 5, hip_head_arc: 5,
      volume_consistency: 5, silhouette_readability: 5, weight_vs_reference: 5
    },
    flaggedTicks: [{ move: 'walk', tick: 2, pose: 'walk_02', issue: 'Foot slip' }]
  }));
  const outVerdict = path.join(sandbox, 'out.json');
  const res = runNodeScript(
    path.join(sandbox, 'tools', 'qc', 'critic.js'),
    ['wiz', '--mode', 'manifest', '--verdict-file', inVerdict, '--out', outVerdict],
    { cwd: sandbox }
  );
  assert.equal(res.status, 0, res.stderr);
  const v = JSON.parse(fs.readFileSync(outVerdict, 'utf8'));
  assert.equal(v.verdict, 'FAIL');
  assert.deepEqual(v.flaggedTicks, [{ move: 'walk', tick: 2, pose: 'walk_02', issue: 'Foot slip' }]);
});

test('T2-50 [F9] Strict repair exits nonzero and leaves the flagged frame unchanged while replacements are missing', (t) => {
  if (!requirePhase(t, 'C')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['wiz'], includeTemplates: true, includeDesign: true, includeFrames: false });
  const moveDir = path.join(sandbox, 'art', 'wiz', 'frames', 'walk');
  fs.mkdirSync(moveDir, { recursive: true });
  for (let i = 1; i <= 3; i++) writeSyntheticFighterPng(path.join(moveDir, `00${i}.png`));
  fs.writeFileSync(path.join(moveDir, 'move.json'), JSON.stringify({
    schemaVersion: 1, fighter: 'wiz', archetype: 'quirky', move: 'walk', format: 'png-frames',
    atlasReady: ['webp', 'astc', 'ktx2'], strideLength: 60, cycleTicks: 6,
    poses: [1, 2, 3].map(i => ({
      id: `walk_0${i}`, file: `00${i}.png`, width: 360, height: 360,
      pivot: { x: 180, y: 340 }, dx: 0, lift: 0,
      footPlant: { planted: 'lead', anchorX: 16, anchorY: 0 },
      anchors: { head: [10, 240], hip: [0, 130], butt: [-18, 126], vent: [-22, 124] },
      smear: false
    })),
    timeline: [
      { tick: 0, duration: 2, pose: 'walk_01', phase: 'contact', footPlantTick: true, brakeTick: false, dust: true },
      { tick: 2, duration: 2, pose: 'walk_02', phase: 'transition_snap', footPlantTick: false, brakeTick: false, dust: false },
      { tick: 4, duration: 2, pose: 'walk_03', phase: 'contact', footPlantTick: true, brakeTick: false, dust: true }
    ],
    boxes: { hurt: [[-27, 0, 54, 178]], hit: [] }
  }, null, 2));
  fs.writeFileSync(path.join(sandbox, 'art', 'wiz', 'fighter.json'), JSON.stringify({
    id: 'wiz', archetype: 'quirky', scale: 1.39, strideLength: 60,
    coveredMoves: ['walk'], legacySheets: 'layout.json'
  }, null, 2));
  const verdictFile = path.join(sandbox, 'persistent_fail.json');
  const before = fs.readFileSync(path.join(moveDir, '002.png'));
  fs.writeFileSync(verdictFile, JSON.stringify({
    fighter: 'wiz',
    reference: 'vip',
    verdict: 'FAIL',
    scores: {
      foot_lock: 1, leg_alternation: 1, hip_head_arc: 1,
      volume_consistency: 1, silhouette_readability: 1, weight_vs_reference: 1
    },
    flaggedTicks: [{ move: 'walk', tick: 2, pose: 'walk_02', issue: 'Persistent unrepairable fault' }]
  }));
  const res = runNodeScript(
    path.join(sandbox, 'tools', 'qc', 'repair-loop.js'),
    ['wiz', '--mode', 'manifest', '--verdict-file', verdictFile, '--max-iters', '1', '--strict-pass'],
    { cwd: sandbox }
  );
  assert.equal(res.status, 1);
  assert.match(res.stderr, /AWAITING_FRAMES/);
  assert.deepEqual(fs.readFileSync(path.join(moveDir, '002.png')), before);
  const report = JSON.parse(fs.readFileSync(path.join(sandbox, 'artifacts', 'qc', 'wiz', 'repair_loop_report.json'), 'utf8'));
  assert.equal(report.status, 'AWAITING_FRAMES');
  assert.equal(report.iterations[0].appliedCount, 0);
  assert.equal(report.finalVerdict.verdict, 'FAIL');
});

test('T2-51 [F9] Corrupt/invalid JSON in critic_verdict.json passed to repair-loop exits nonzero cleanly', (t) => {
  if (!requirePhase(t, 'C')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['wiz'] });
  const badJson = path.join(sandbox, 'corrupt.json');
  fs.writeFileSync(badJson, '{bad json');
  const res = runNodeScript(
    path.join(sandbox, 'tools', 'qc', 'repair-loop.js'),
    ['wiz', '--mode', 'manifest', '--verdict-file', badJson],
    { cwd: sandbox }
  );
  assert.notEqual(res.status, 0, 'Corrupt critic_verdict.json must exit nonzero');
});
