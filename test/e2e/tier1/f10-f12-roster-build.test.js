'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const {
  REPO_ROOT,
  BROWSER_RUNTIME_MODULES,
  ROSTER_ALL,
  ROSTER_ORIG5,
  ROSTER_NEWER10,
  RUBRIC_KEYS,
  QC_MOVES,
  COVERED_MOVES,
  requirePhase,
  withBrowserSession
} = require('../lib/harness.js');
const { runCommand, runNodeScript } = require('../lib/cli-probes.js');
const { sha256File } = require('../lib/sandbox.js');
const { releaseReviewBlocker, releaseTelemetryBlocker } = require('../../../tools/qc/critic.js');

const BATCH_A = ['bee', 'sku', 'pin', 'pep', 'bot', 'bri'];
const BATCH_B = ['hip', 'mag', 'wiz', 'hon'];
const POSE_ASSERTIONS = [
  'all_pass', 'ankle_stance_lock_pass', 'hip_y_smooth_pass', 'stride_alternation_pass', 'head_scale_stable_pass'
];
const POSE_TICK_FIELDS = [
  'hip_y', 'left_ankle_x', 'left_ankle_y', 'right_ankle_x', 'right_ankle_y', 'head_scale'
];
const POSE_METRIC_RANGES = {
  ankle_min_step_p25: [0, 0.016],
  ankle_min_step_p50: [0, 0.020],
  hip_y_max_d1: [0, 0.090],
  hip_y_max_d2: [0, 0.130],
  head_scale_cv: [0, 0.180],
  head_scale_ratio: [1, 1.80]
};
const WALK_METRIC_RANGES = {
  stride_ptp_norm: [0.080, Infinity],
  stride_iqr90_norm: [0.050, Infinity],
  stride_zero_crossings: [1, Infinity]
};
const SHA256_RE = /^[0-9a-f]{64}$/;

function assertSha256(digest, label) {
  assert.ok(typeof digest === 'string' && SHA256_RE.test(digest), `${label} needs a lowercase SHA-256 digest`);
}

function assertPassingTelemetry(report, label) {
  const keys = new Set([...POSE_ASSERTIONS, ...Object.keys(report.assertions ?? {})]);
  for (const key of keys) {
    assert.equal(report.assertions?.[key], true, `${label} failed ${key}`);
  }
  assert.deepEqual(report.flaggedTicks, [], `${label} still has flagged frames`);
}

test('T1-48 [F10] Batch A newer fighters (bee, sku, pin, pep, bot, bri) pass validate-source.js', (t) => {
  if (!requirePhase(t, 'D')) return;
  for (const id of BATCH_A) {
    const res = runNodeScript(path.join(REPO_ROOT, 'tools', 'validate-source.js'), [id]);
    assert.equal(res.status, 0, `validate-source.js failed for ${id}:\n${res.stdout}\n${res.stderr}`);
  }
});

test('T1-49 [F10] Batch B newer fighters (hip, mag, wiz, hon) pass validate-source.js', (t) => {
  if (!requirePhase(t, 'D')) return;
  for (const id of BATCH_B) {
    const res = runNodeScript(path.join(REPO_ROOT, 'tools', 'validate-source.js'), [id]);
    assert.equal(res.status, 0, `validate-source.js failed for ${id}:\n${res.stdout}\n${res.stderr}`);
  }
});

test('T1-50 [F10] All 10 newer fighters pass footwork-check and motion-check (all groups)', async (t) => {
  if (!requirePhase(t, 'D')) return;
  await withBrowserSession(async ({ openPage }) => {
    for (const id of ROSTER_NEWER10) {
      const sess = await openPage(`/test/animation.html?fighter=${id}&draft&motion=all`);
      try {
        await sess.page.waitForFunction(
          () => /^(PASS|FAIL)/.test(document.querySelector('body > pre')?.innerText || ''),
          null,
          { timeout: 60000 }
        );
        const text = await sess.page.locator('body > pre').innerText();
        assert.ok(text.startsWith('PASS'), `${id} motion-check failed:\n${text}`);
        await sess.assertSilent();
        sess.assertClean();
      } finally {
        await sess.close();
      }
    }
  });
});

test('T1-51 [F10] All 15 fighters pass release telemetry for the thirteen default captures', (t) => {
  if (!requirePhase(t, 'D')) return;
  for (const id of ROSTER_ALL) {
    const qcDir = path.join(REPO_ROOT, 'artifacts', 'qc', id);
    const p = path.join(qcDir, 'pose_telemetry.json');
    assert.ok(fs.existsSync(p), `Missing ${p}`);
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    assert.equal(releaseTelemetryBlocker(REPO_ROOT, id, data), null, `${id} release telemetry failed`);
    for (const move of QC_MOVES) {
      const result = data.moves?.[move];
      const label = `${id}/${move}`;
      const stem = `${id}_${move}`;
      assert.ok(result, `${label} is missing capture telemetry`);
      assert.equal(result.move, move, `${label} has the wrong move identity`);
      assert.equal(path.basename(result.input ?? ''), `${stem}_1x.mp4`, `${label} has the wrong capture input`);

      const { videoSha256, sidecarSha256 } = result.captureEvidence ?? {};
      assertSha256(videoSha256, `${label} captureEvidence.videoSha256`);
      assertSha256(sidecarSha256, `${label} captureEvidence.sidecarSha256`);
      const video = path.join(qcDir, `${stem}_1x.mp4`);
      const sidecar = path.join(qcDir, `${stem}_meta.json`);
      if (fs.existsSync(video)) {
        assert.equal(videoSha256, sha256File(video), `${label} telemetry must match the local 1x clip`);
      }
      if (fs.existsSync(sidecar)) {
        assert.equal(sidecarSha256, sha256File(sidecar), `${label} telemetry must match the local tick sidecar`);
      }
      for (const [suffix, digest] of [['_025x.mp4', result.reviewMedia.slowSha256], ['_strip.png', result.reviewMedia.stripSha256]]) {
        const media = path.join(qcDir, stem + suffix);
        if (fs.existsSync(media)) assert.equal(digest, sha256File(media), `${label} telemetry must match ${stem}${suffix}`);
      }

      if (move === 'specials') continue;
      assertPassingTelemetry(result, label);
      assert.ok(Array.isArray(result.ticks), `${label} is missing tick telemetry`);
      assert.equal(result.frameCount, result.ticks.length, `${label} frame count does not match tick telemetry`);
      const detected = result.ticks.filter(tick => tick.detected === true).length;
      assert.equal(result.detectedFrames, detected, `${label} detection count does not match tick telemetry`);
      assert.ok(detected >= 3 && detected / result.frameCount >= 0.5, `${label} has too few detected poses`);
      for (const [index, tick] of result.ticks.entries()) {
        assert.equal(tick.tick, index, `${label} has an out-of-sequence tick`);
        for (const key of POSE_TICK_FIELDS) {
          assert.ok(Number.isFinite(tick[key]), `${label} tick ${index} needs a finite ${key}`);
        }
        assert.ok(tick.head_scale > 0, `${label} tick ${index} needs a positive head scale`);
      }

      const ranges = move.startsWith('walk_') ? { ...POSE_METRIC_RANGES, ...WALK_METRIC_RANGES } : POSE_METRIC_RANGES;
      for (const [key, [min, max]] of Object.entries(ranges)) {
        const value = result.metrics?.[key];
        assert.ok(Number.isFinite(value) && value >= min && value <= max, `${label} has invalid or failing ${key}: ${value}`);
      }
    }
    assertPassingTelemetry(data, id);
  }
});

test('T1-52 [F10] All 10 newer fighters pass independent critic review', (t) => {
  if (!requirePhase(t, 'D')) return;
  for (const id of ROSTER_NEWER10) {
    const qcDir = path.join(REPO_ROOT, 'artifacts', 'qc', id);
    const p = path.join(qcDir, 'critic_verdict.json');
    assert.ok(fs.existsSync(p), `Missing ${p}`);
    const v = JSON.parse(fs.readFileSync(p, 'utf8'));
    assert.equal(v.fighter, id, `${id} has the wrong fighter identity in its critic verdict`);
    assert.ok(ROSTER_ORIG5.includes(v.reference), `${id} needs an original reference fighter`);
    assert.equal(v.verdict, 'PASS', `${id} critic verdict was ${v.verdict}`);
    assert.ok(['imported', 'api'].includes(v.reviewSource), `${id} needs an imported or API critic review`);
    assertSha256(v.reviewEvidence, `${id} critic reviewEvidence`);
    assert.deepEqual(v.flaggedTicks, [], `${id} still has flagged frames`);
    assert.ok(Number.isInteger(v.threshold) && v.threshold >= 1 && v.threshold <= 5,
      `${id} has an invalid review threshold: ${v.threshold}`);
    for (const key of RUBRIC_KEYS) {
      const score = v.scores?.[key];
      assert.ok(Number.isInteger(score) && score >= Math.max(4, v.threshold) && score <= 5,
        `${id} invalid or failing ${key}: ${score}`);
    }
    const telemetry = JSON.parse(fs.readFileSync(path.join(qcDir, 'pose_telemetry.json'), 'utf8'));
    assert.equal(releaseReviewBlocker(REPO_ROOT, v, telemetry), null, `${id} release critic approval failed`);
  }
});

test('T1-53 [F10] All 10 newer fighters retain working 5 special slots (sn, ss, sd, sb, sx) via cast.test.js', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const res = runCommand(process.execPath, ['--test', path.join(REPO_ROOT, 'test', 'cast.test.js')]);
  assert.equal(res.status, 0, `cast.test.js failed:\n${res.stdout}\n${res.stderr}`);
});

test('T1-54 [F11] Original 5 (rex, vip, gas, kir, tit) have PNG+JSON covered moves passing validate-source.js', (t) => {
  if (!requirePhase(t, 'D')) return;
  for (const id of ROSTER_ORIG5) {
    for (const move of COVERED_MOVES) {
      assert.ok(fs.existsSync(path.join(REPO_ROOT, 'art', id, 'frames', move, 'move.json')),
        `Missing ${id}/frames/${move}/move.json`);
    }
    const res = runNodeScript(path.join(REPO_ROOT, 'tools', 'validate-source.js'), [id]);
    assert.equal(res.status, 0, `validate-source.js failed for ${id}:\n${res.stdout}\n${res.stderr}`);
  }
});

test('T1-55 [F11] Original 5 covered strikes include 1-frame smear cels on active swing/impact ticks', (t) => {
  if (!requirePhase(t, 'D')) return;
  for (const id of ROSTER_ORIG5) {
    for (const move of ['jab', 'kick']) {
      const meta = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'art', id, 'frames', move, 'move.json'), 'utf8'));
      const smearIds = new Set(meta.poses.filter(p => p.smear === true).map(p => p.id));
      assert.ok(smearIds.size >= 1, `${id}/${move} missing smear: true pose`);
      const smearTicks = meta.timeline.filter(r => smearIds.has(r.pose) || r.phase === 'smear');
      assert.ok(smearTicks.length >= 1, `${id}/${move} timeline missing smear entry`);
      assert.ok(smearTicks.every(r => r.duration === 1), `${id}/${move} smear entry must last 1 tick`);
    }
  }
});

test('T1-56 [F11] Original 5 pass strike-check (check=normals & standing strikes) via animation.html', async (t) => {
  if (!requirePhase(t, 'D')) return;
  await withBrowserSession(async ({ openPage }) => {
    for (const id of ROSTER_ORIG5) {
      const sess = await openPage(`/test/animation.html?fighter=${id}&draft&check=normals`);
      try {
        await sess.page.waitForFunction(
          () => /^(PASS|FAIL)/.test(document.querySelector('body > pre')?.innerText || ''),
          null,
          { timeout: 45000 }
        );
        const text = await sess.page.locator('body > pre').innerText();
        assert.ok(text.startsWith('PASS'), `${id} strike-check normals failed:\n${text}`);
        await sess.assertSilent();
        sess.assertClean();
      } finally {
        await sess.close();
      }
    }
  });
});

test('T1-57 [F11] Original 5 animation test suites pass', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const suites = [
    'test/rex-animation.test.js',
    'test/gaston-animation.test.js',
    'test/viper-animation.test.js',
    'test/kira-animation.test.js',
    'test/titan-animation.test.js'
  ].map(f => path.join(REPO_ROOT, f));
  const res = runCommand(process.execPath, ['--test', ...suites]);
  assert.equal(res.status, 0, `Original 5 animation tests failed:\n${res.stdout}\n${res.stderr}`);
});

test('T1-58 [F11] Original 5 signature & simulation contracts pass unchanged', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const suites = [
    'test/signatures.test.js',
    'test/rex.test.js',
    'test/rex-combat.test.js'
  ].map(f => path.join(REPO_ROOT, f));
  const res = runCommand(process.execPath, ['--test', ...suites]);
  assert.equal(res.status, 0, `Original 5 signature/combat tests failed:\n${res.stdout}\n${res.stderr}`);
});

test('T1-59 [F12] test/fighter-render.html passes across both dist builds for all 15 fighters', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/test/fighter-render.html');
    try {
      await sess.page.waitForFunction(
        () => /^(PASS|FAIL)/.test(document.getElementById('status')?.innerText || ''),
        null,
        { timeout: 120000 }
      );
      const status = await sess.page.locator('#status').innerText();
      assert.ok(status.startsWith('PASS'), `fighter-render.html failed:\n${status}`);
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T1-60 [F12] node scripts/browser-use/motion.js passes full suite cleanly', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const res = runNodeScript(path.join(REPO_ROOT, 'scripts', 'browser-use', 'motion.js'), [], { timeout: 150000 });
  assert.equal(res.status, 0, `motion.js failed:\n${res.stdout}\n${res.stderr}`);
  assert.match(res.stdout.trim(), /^PASS/);
});

test('T1-61 [F12] Draft preview (animation.html?fighter=<id>&draft&motion=jab) loads local src/<id>* over built game', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    for (const id of ['rex', 'wiz', 'mag']) {
      const sess = await openPage(`/test/animation.html?fighter=${id}&draft&motion=jab`);
      try {
        await sess.page.waitForFunction(
          () => /^(PASS|FAIL)/.test(document.querySelector('body > pre')?.innerText || ''),
          null,
          { timeout: 45000 }
        );
        const text = await sess.page.locator('body > pre').innerText();
        assert.ok(text.startsWith('PASS'), `Draft preview failed for ${id}:\n${text}`);
        await sess.assertSilent();
        sess.assertClean();
      } finally {
        await sess.close();
      }
    }
  });
});

test('T1-62 [F12] Core unit & roster suites (roster, cels, fighter-atlas, cpu, cloud, opening) pass', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const rosterRes = runNodeScript(path.join(REPO_ROOT, 'test', 'roster.test.js'));
  assert.equal(rosterRes.status, 0, `roster.test.js failed:\n${rosterRes.stdout}\n${rosterRes.stderr}`);

  const nodeTests = [
    'test/cast.test.js',
    'test/cels.test.js',
    'test/fighter-atlas.test.js',
    'test/cpu.test.js',
    'test/cloud.test.js',
    'test/opening.test.js'
  ].map(f => path.join(REPO_ROOT, f));
  const res = runCommand(process.execPath, ['--test', ...nodeTests], {
    env: { NODE_PATH: BROWSER_RUNTIME_MODULES }
  });
  assert.equal(res.status, 0, `Core node --test suite failed:\n${res.stdout}\n${res.stderr}`);
});

test('T1-63 [F12] Training mode Bean Street (index.html#bean-street) loads only rex+impact, refills (Q), resets (R), toggles CPU (C)', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/index.html#bean-street');
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'fight' && window.FF.game.S?.frame > 0, null, { timeout: 25000 });
      const resident = await sess.page.evaluate(() => {
        const readyIds = FF.sim.CH.map(c => c.id).filter(id => FF.cels.get(id)?.ready);
        return { readyIds, stageId: FF.stages[FF.game.S.stage]?.id, mt: FF.game.S.f[0].mt };
      });
      assert.deepEqual(resident.readyIds, ['rex']);
      assert.equal(resident.stageId, 'street');
      assert.equal(resident.mt, 30);

      await sess.page.keyboard.press('KeyQ');
      await sess.page.waitForFunction(() => FF.game.S.f[0].mt === 100, null, { timeout: 5000 });
      await sess.page.keyboard.press('KeyR');
      await sess.page.waitForFunction(() => FF.game.S.f[0].mt === 30, null, { timeout: 5000 });
      await sess.page.keyboard.press('KeyC');
      await sess.page.waitForTimeout(100);
      await sess.page.keyboard.press('KeyC');
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});
