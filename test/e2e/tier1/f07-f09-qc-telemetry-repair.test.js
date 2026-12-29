'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const {
  REPO_ROOT,
  ROSTER_ORIG5,
  QC_MOVES,
  RUBRIC_KEYS,
  requirePhase,
  withBrowserSession
} = require('../lib/harness.js');
const { cloneRepoSandbox, sha256File, writeSyntheticFighterPng } = require('../lib/sandbox.js');
const {
  readPng,
  assertRgbaPng,
  detectOnionSkinTints,
  detectFloorRuler
} = require('../lib/canvas-probes.js');
const { runNodeScript, runUvTelemetry, assertSilentMp4 } = require('../lib/cli-probes.js');

test('T1-33 [F7] test/animation.html side-by-side comparison renders candidate vs reference over numbered 20u floor ruler', async (t) => {
  if (!requirePhase(t, 'C')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/test/animation.html?fighter=wiz&compare=rex&play=walk');
    try {
      await sess.page.waitForFunction(() => Boolean(document.querySelector('iframe')?.contentWindow?.FF?.game?.S?.frame > 4), null, { timeout: 30000 });
      const shot = await sess.page.evaluate(() => {
        const doc = document.querySelector('iframe').contentDocument;
        const cv = doc.getElementById('game') || document.querySelector('canvas');
        if (!cv) return null;
        const c = cv.getContext('2d');
        return { width: cv.width, height: cv.height, hasCtx: !!c };
      });
      assert.ok(shot && shot.width >= 1280, 'Expected side-by-side canvas >= 1280px wide');
      const pngBuf = await sess.page.screenshot();
      const tmpPng = path.join(require('node:os').tmpdir(), `ff-sbs-${Date.now()}.png`);
      fs.writeFileSync(tmpPng, pngBuf);
      try {
        const decoded = readPng(tmpPng);
        const ruler = detectFloorRuler(decoded.rgba, decoded.width, decoded.height, Math.round(decoded.height * 612 / 720));
        assert.ok(ruler.lineInk > 100 && ruler.verticalTicks >= 5, `Expected visible floor ruler at GY=612, got ${JSON.stringify(ruler)}`);
      } finally {
        fs.rmSync(tmpPng, { force: true });
      }
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T1-34 [F7] tools/qc/capture.js produces silent 1x (60fps) MP4', (t) => {
  if (!requirePhase(t, 'C')) return;
  const outDir = path.join(require('node:os').tmpdir(), `ff-qc-1x-${Date.now()}`);
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }));
  const res = runNodeScript(
    path.join(REPO_ROOT, 'tools', 'qc', 'capture.js'),
    ['rex', '--ref', 'vip', '--moves', 'walk_fwd', '--out-dir', outDir]
  );
  assert.equal(res.status, 0, `qc/capture.js failed:\n${res.stdout}\n${res.stderr}`);
  const mp4 = path.join(outDir, 'rex_walk_fwd_1x.mp4');
  assertSilentMp4(mp4, { expectedFps: 60 });
});

test('T1-35 [F7] tools/qc/capture.js produces silent 0.25x (15fps) slow-motion MP4', (t) => {
  if (!requirePhase(t, 'C')) return;
  const outDir = path.join(require('node:os').tmpdir(), `ff-qc-025x-${Date.now()}`);
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }));
  const res = runNodeScript(
    path.join(REPO_ROOT, 'tools', 'qc', 'capture.js'),
    ['rex', '--ref', 'vip', '--moves', 'walk_fwd', '--out-dir', outDir]
  );
  assert.equal(res.status, 0, `qc/capture.js failed:\n${res.stdout}\n${res.stderr}`);
  const mp4 = path.join(outDir, 'rex_walk_fwd_025x.mp4');
  assertSilentMp4(mp4, { expectedFps: 15 });
});

test('T1-36 [F7] tools/qc/capture.js generates 3-frame color-tinted onion-skin PNG (t-1 red, t full, t+1 cyan)', (t) => {
  if (!requirePhase(t, 'C')) return;
  const outDir = path.join(require('node:os').tmpdir(), `ff-qc-onion-${Date.now()}`);
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }));
  const res = runNodeScript(
    path.join(REPO_ROOT, 'tools', 'qc', 'capture.js'),
    ['rex', '--ref', 'vip', '--moves', 'walk_fwd', '--out-dir', outDir]
  );
  assert.equal(res.status, 0, `qc/capture.js failed:\n${res.stdout}\n${res.stderr}`);
  const onions = fs.readdirSync(outDir).filter(f => /^rex_walk_fwd_onion_t\d+\.png$/.test(f)).sort();
  assert.ok(onions.length >= 1, `Expected onion-skin PNGs in ${outDir}`);
  const mid = onions[Math.floor(onions.length / 2)];
  const img = assertRgbaPng(path.join(outDir, mid), { requireNonEmpty: true });
  const tints = detectOnionSkinTints(img.rgba, img.width, img.height);
  assert.ok(tints.redGhostPixels > 10 && tints.cyanGhostPixels > 10,
    `Onion skin ${mid} must contain red (t-1) and cyan (t+1) tinted ghosts: ${JSON.stringify(tints)}`);
});

test('T1-37 [F7] tools/qc/capture.js generates full stride/move strip PNG', (t) => {
  if (!requirePhase(t, 'C')) return;
  const outDir = path.join(require('node:os').tmpdir(), `ff-qc-strip-${Date.now()}`);
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }));
  const res = runNodeScript(
    path.join(REPO_ROOT, 'tools', 'qc', 'capture.js'),
    ['rex', '--ref', 'vip', '--moves', 'walk_fwd', '--out-dir', outDir]
  );
  assert.equal(res.status, 0, `qc/capture.js failed:\n${res.stdout}\n${res.stderr}`);
  const strip = path.join(outDir, 'rex_walk_fwd_strip.png');
  assert.ok(fs.existsSync(strip), `Missing stride strip ${strip}`);
  const img = readPng(strip);
  assert.ok(img.width >= img.height * 2, `Stride strip must be horizontal multi-frame layout, got ${img.width}x${img.height}`);
});

test('T1-38 [F7] Default QC capture records all thirteen required move categories', (t) => {
  if (!requirePhase(t, 'C')) return;
  const outDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'ff-qc-all-'));
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }));
  const res = runNodeScript(
    path.join(REPO_ROOT, 'tools', 'qc', 'capture.js'),
    ['rex', '--ref', 'vip', '--out-dir', outDir],
    { timeout: 180000 }
  );
  assert.equal(res.status, 0, `qc/capture.js failed:\n${res.stdout}\n${res.stderr}`);
  const capture = JSON.parse(fs.readFileSync(path.join(outDir, 'capture_meta.json'), 'utf8'));
  const frames = fs.readFileSync(path.join(REPO_ROOT, 'src', 'rex-frames.js'), 'utf8');
  const generation = /^\/\/ Generation ([0-9a-f]{64})/.exec(frames)?.[1];
  assert.ok(generation, 'Rex needs a current packed atlas generation');
  assert.equal(capture.requireFullCoverage, true);
  assert.deepEqual(Object.keys(capture.moves).sort(), [...QC_MOVES].sort());
  for (const mv of QC_MOVES) {
    assert.ok(fs.existsSync(path.join(outDir, `rex_${mv}_1x.mp4`)), `Missing 1x MP4 for ${mv}`);
    assert.ok(fs.existsSync(path.join(outDir, `rex_${mv}_025x.mp4`)), `Missing 0.25x MP4 for ${mv}`);
    assert.ok(fs.existsSync(path.join(outDir, `rex_${mv}_strip.png`)), `Missing strip PNG for ${mv}`);
    const sidecar = JSON.parse(fs.readFileSync(path.join(outDir, `rex_${mv}_meta.json`), 'utf8'));
    assert.deepEqual(sidecar, capture.moves[mv], `${mv} metadata must match its tick sidecar`);
    const { fighter, ref, move, captureMode, atlasGeneration, facing, wall } = sidecar;
    assert.deepEqual({ fighter, ref, move, captureMode, atlasGeneration, facing, wall }, {
      fighter: 'rex', ref: 'vip', move: mv, captureMode: 'built', atlasGeneration: generation, facing: 'right', wall: null
    }, `${mv} must record the default built scenario`);
  }

  const guard = capture.moves.guard;
  const firstCel = guard.ticks[0]?.cel;
  const firstChange = guard.ticks.findIndex(tick => tick.cel !== firstCel);
  assert.ok(firstCel && firstChange > 0 && guard.ticks.slice(firstChange).some(tick => tick.cel === firstCel),
    'Guard must show a complete loop of rendered cels');
  assert.ok(guard.ticks.every(tick => tick.grounded === true), 'Guard must stay grounded');
  const model = guard.modelContinuity;
  assert.equal(model?.schemaVersion, 1);
  assert.equal(model.fighter, 'rex');
  assert.ok(Number.isInteger(model.checks) && model.checks > 0 && model.metrics.guardEdges > 0,
    'Guard must include actual rendered continuity checks');
  assert.ok(Array.isArray(model.failures), 'Guard continuity must carry its findings');

  const jump = capture.moves.jump.ticks;
  const airborne = jump.filter(tick => tick.grounded === false);
  assert.ok(new Set(airborne.map(tick => tick.cel)).size >= 2 && jump.at(-1)?.grounded === true,
    'Jump must show distinct flight cels and a grounded landing');
  assert.ok(airborne.some(tick => tick.rootY < jump.at(-1).rootY), 'Jump must rise above the floor');
  for (const move of ['jab', 'jab2', 'kick', 'cp', 'sweep', 'jp', 'jk']) {
    assert.ok(capture.moves[move].ticks.some(tick => tick.activeMove === move && tick.strikeActive === true),
      `${move} must record its actual strike window`);
  }

  const specials = capture.moves.specials;
  const segments = specials.ticks.filter((tick, i, ticks) => i === 0 || tick.segment !== ticks[i - 1].segment);
  assert.deepEqual(segments.map(tick => tick.segment), ['sn', 'ss', 'sd', 'sb', 'sx']);
  for (const [i, { tick, segment }] of segments.entries()) {
    const samples = specials.ticks.slice(tick, segments[i + 1]?.tick);
    const candidate = specials.specialMoves[segment];
    const reference = specials.referenceSpecialMoves[segment];
    assert.equal(candidate, `rex_${segment}`);
    assert.equal(reference, `vip_${segment}`);
    assert.ok(samples.some(t => t.activeMove === candidate && [0, 1].includes(t.actionTick)),
      `${candidate} must start on camera`);
    assert.ok(samples.some(t => t.referenceActiveMove === reference && [0, 1].includes(t.referenceActionTick)),
      `${reference} must start on camera`);
    assert.ok(samples.slice(-12).every(t => t.state === 'idle' && t.grounded && t.activeMove === null &&
      t.referenceState === 'idle' && t.referenceGrounded && t.referenceActiveMove === null),
      `${segment} must end with twelve ticks of grounded guard on both panels`);
  }
});

test('T1-39 [F8] tools/qc/pose_telemetry.py runs via uv rtmlib and outputs pose_telemetry.json', (t) => {
  if (!requirePhase(t, 'C')) return;
  const outDir = path.join(require('node:os').tmpdir(), `ff-pose-${Date.now()}`);
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }));
  const cap = runNodeScript(path.join(REPO_ROOT, 'tools', 'qc', 'capture.js'), ['rex', '--ref', 'vip', '--moves', 'walk_fwd', '--out-dir', outDir]);
  assert.equal(cap.status, 0, cap.stderr);
  const outJson = path.join(outDir, 'pose_telemetry.json');
  const res = runUvTelemetry(
    path.join(REPO_ROOT, 'tools', 'qc', 'pose_telemetry.py'),
    ['--input', path.join(outDir, 'rex_walk_fwd_1x.mp4'), '--out', outJson]
  );
  assert.equal(res.status, 0, `pose_telemetry.py failed:\n${res.stdout}\n${res.stderr}`);
  assert.ok(fs.existsSync(outJson), 'pose_telemetry.json was not written');
  JSON.parse(fs.readFileSync(outJson, 'utf8'));
});

test('T1-40 [F8] pose_telemetry.json contains per-tick hip_y, left/right ankle coords, and head_scale across orig-5', (t) => {
  if (!requirePhase(t, 'D')) return;
  for (const id of ROSTER_ORIG5) {
    const p = path.join(REPO_ROOT, 'artifacts', 'qc', id, 'pose_telemetry.json');
    assert.ok(fs.existsSync(p), `Missing ${p}`);
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    const series = data.ticks || data.frames || data.series || data.moves?.walk_fwd?.ticks;
    assert.ok(Array.isArray(series) && series.length > 0, `${id} expected non-empty per-tick telemetry array`);
    for (const tick of series) {
      for (const k of ['hip_y', 'left_ankle_x', 'left_ankle_y', 'right_ankle_x', 'right_ankle_y', 'head_scale']) {
        assert.ok(Number.isFinite(tick[k]), `${id} missing finite ${k} in tick telemetry`);
      }
    }
  }
});

test('T1-41 [F8] ankle_stance_lock_pass === true across orig-5 (rex, vip, gas, kir, tit) walk clips', (t) => {
  if (!requirePhase(t, 'D')) return;
  for (const id of ROSTER_ORIG5) {
    const p = path.join(REPO_ROOT, 'artifacts', 'qc', id, 'pose_telemetry.json');
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    const flags = data.assertions || data;
    assert.equal(flags.ankle_stance_lock_pass, true, `${id} must pass ankle_stance_lock_pass`);
  }
});

test('T1-42 [F8] hip_y_smooth_pass === true and stride_alternation_pass === true across orig-5 walk clips', (t) => {
  if (!requirePhase(t, 'D')) return;
  for (const id of ROSTER_ORIG5) {
    const p = path.join(REPO_ROOT, 'artifacts', 'qc', id, 'pose_telemetry.json');
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    const flags = data.assertions || data;
    assert.equal(flags.hip_y_smooth_pass, true, `${id} must pass hip_y_smooth_pass`);
    assert.equal(flags.stride_alternation_pass, true, `${id} must pass stride_alternation_pass`);
  }
});

test('T1-43 [F8] head_scale_stable_pass === true across orig-5 fighter clips', (t) => {
  if (!requirePhase(t, 'D')) return;
  for (const id of ROSTER_ORIG5) {
    const p = path.join(REPO_ROOT, 'artifacts', 'qc', id, 'pose_telemetry.json');
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    const flags = data.assertions || data;
    assert.equal(flags.head_scale_stable_pass, true, `${id} must pass head_scale_stable_pass`);
  }
});

test('T1-44 [F9] Video critic outputs critic_verdict.json with 6 rubric scores (1..5)', (t) => {
  if (!requirePhase(t, 'D')) return;
  const p = path.join(REPO_ROOT, 'artifacts', 'qc', 'wiz', 'critic_verdict.json');
  assert.ok(fs.existsSync(p), `Missing ${p}`);
  const verdict = JSON.parse(fs.readFileSync(p, 'utf8'));
  assert.ok(['PASS', 'FAIL'].includes(verdict.verdict), `Invalid verdict ${verdict.verdict}`);
  for (const key of RUBRIC_KEYS) {
    const score = verdict.scores?.[key];
    assert.ok(Number.isFinite(score) && score >= 1 && score <= 5, `Rubric score ${key} must be 1..5, got ${score}`);
  }
});

test('T1-45 [F9] Critic FAIL verdict populates flaggedTicks[] with { move, tick, pose, issue }', (t) => {
  if (!requirePhase(t, 'C')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['wiz'] });
  const failingVerdict = path.join(sandbox, 'failing_verdict.json');
  fs.writeFileSync(failingVerdict, JSON.stringify({
    fighter: 'wiz',
    reference: 'vip',
    verdict: 'FAIL',
    scores: {
      foot_lock: 2, leg_alternation: 4, hip_head_arc: 4,
      volume_consistency: 4, silhouette_readability: 4, weight_vs_reference: 4
    },
    flaggedTicks: [{ move: 'walk', tick: 2, pose: 'walk_02', issue: 'Ankle slipped on contact' }]
  }, null, 2));
  const outPath = path.join(sandbox, 'out_verdict.json');
  const res = runNodeScript(
    path.join(sandbox, 'tools', 'qc', 'critic.js'),
    ['wiz', '--mode', 'manifest', '--verdict-file', failingVerdict, '--out', outPath],
    { cwd: sandbox }
  );
  assert.equal(res.status, 0, res.stderr);
  const v = JSON.parse(fs.readFileSync(outPath, 'utf8'));
  assert.equal(v.verdict, 'FAIL');
  assert.ok(Array.isArray(v.flaggedTicks) && v.flaggedTicks.length >= 1);
  assert.ok(v.flaggedTicks[0].move && Number.isInteger(v.flaggedTicks[0].tick) && v.flaggedTicks[0].pose && v.flaggedTicks[0].issue);
});

test('T1-46 [F9] Offline repair changes only the flagged frame, repacks, and awaits independent review', (t) => {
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
  const density = JSON.parse(fs.readFileSync(path.join(sandbox, 'art', 'wiz', 'layout.json'), 'utf8')).density || 1;
  fs.writeFileSync(path.join(sandbox, 'art', 'wiz', 'fighter.json'), JSON.stringify({
    schemaVersion: 1, id: 'wiz', archetype: 'quirky', scale: 1.39, density, strideLength: 60,
    atlasReady: ['webp', 'astc', 'ktx2'],
    coveredMoves: ['walk'], legacySheets: 'layout.json'
  }, null, 2));

  const hash1Before = sha256File(path.join(moveDir, '001.png'));
  const hash2Before = sha256File(path.join(moveDir, '002.png'));
  const hash3Before = sha256File(path.join(moveDir, '003.png'));
  const packedPath = path.join(sandbox, 'src', 'wiz.webp');
  const packedBefore = sha256File(packedPath);
  const repairedDir = path.join(sandbox, 'repaired');
  writeSyntheticFighterPng(path.join(repairedDir, 'walk', 'walk_02_t2.png'), { bodyHeight: 184 });
  const verdictFile = path.join(sandbox, 'verdict.json');
  fs.writeFileSync(verdictFile, JSON.stringify({
    fighter: 'wiz',
    reference: 'vip',
    verdict: 'FAIL',
    scores: {
      foot_lock: 2, leg_alternation: 4, hip_head_arc: 4,
      volume_consistency: 4, silhouette_readability: 4, weight_vs_reference: 4
    },
    flaggedTicks: [{ move: 'walk', tick: 2, pose: 'walk_02', issue: 'Ankle slide' }]
  }));

  const res = runNodeScript(
    path.join(sandbox, 'tools', 'qc', 'repair-loop.js'),
    ['wiz', '--mode', 'manifest', '--verdict-file', verdictFile, '--repaired-dir', repairedDir, '--max-iters', '1'],
    { cwd: sandbox }
  );
  assert.equal(res.status, 0, `repair-loop.js failed:\n${res.stdout}\n${res.stderr}`);
  assert.equal(sha256File(path.join(moveDir, '001.png')), hash1Before, 'Unflagged frame 001.png must keep identical SHA-256');
  assert.notEqual(sha256File(path.join(moveDir, '002.png')), hash2Before);
  assert.equal(sha256File(path.join(moveDir, '003.png')), hash3Before, 'Unflagged frame 003.png must keep identical SHA-256');
  assert.notEqual(sha256File(packedPath), packedBefore);
  const qcDir = path.join(sandbox, 'artifacts', 'qc', 'wiz');
  const postVerdictPath = path.join(qcDir, 'critic_verdict.json');
  const postVerdict = JSON.parse(fs.readFileSync(postVerdictPath, 'utf8'));
  const report = JSON.parse(fs.readFileSync(path.join(qcDir, 'repair_loop_report.json'), 'utf8'));
  assert.equal(report.status, 'AWAITING_REVIEW');
  assert.equal(report.iterations[0].appliedCount, 1);
  assert.equal(postVerdict.verdict, 'FAIL');
  assert.deepEqual(postVerdict.flaggedTicks, JSON.parse(fs.readFileSync(verdictFile, 'utf8')).flaggedTicks);
});

test('T1-47 [F9] Critic runner supports offline manifest mode without requiring external API keys', (t) => {
  if (!requirePhase(t, 'C')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['rex'] });
  const res = runNodeScript(
    path.join(sandbox, 'tools', 'qc', 'critic.js'),
    ['rex', '--mode', 'manifest'],
    { cwd: sandbox, env: { GEMINI_API_KEY: '', GOOGLE_API_KEY: '' } }
  );
  assert.equal(res.status, 0, `critic.js --mode manifest failed:\n${res.stdout}\n${res.stderr}`);
  const qcDir = path.join(sandbox, 'artifacts', 'qc', 'rex');
  const packet = JSON.parse(fs.readFileSync(path.join(qcDir, 'critic-manifest.json'), 'utf8'));
  assert.equal(packet.status, 'AWAITING_REVIEW');
  assert.equal(fs.existsSync(path.join(qcDir, 'critic_verdict.json')), false);
});
