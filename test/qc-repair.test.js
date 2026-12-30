const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { encodePng } = require('../tools/png.js');
const { DEFAULT_MOVES, SOLE_MASK_FORMAT, SOLE_MASK_MOVES } = require('../tools/qc/capture.js');
const { readMotionInputs } = require('../tools/qc/motion-inputs.js');
const { evaluateCritic, normalizeVerdict, releaseReviewBlocker } = require('../tools/qc/critic.js');
const { repairFrame } = require('../tools/repair-frame.js');

const ROOT = path.resolve(__dirname, '..');
const REPAIR_LOOP = path.join(ROOT, 'tools', 'qc', 'repair-loop.js');
const QC_STATUS = path.join(ROOT, 'tools', 'qc', 'status.js');
const SCORES = {
  foot_lock: 5, leg_alternation: 5, hip_head_arc: 5,
  volume_consistency: 5, silhouette_readability: 5, weight_vs_reference: 5
};
const POSE_PASS = {
  all_pass: true, ankle_stance_lock_pass: true, hip_y_smooth_pass: true,
  stride_alternation_pass: true, head_scale_stable_pass: true
};

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-qc-repair-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeFile(file, data, options) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data, options);
}

function writeJson(file, data) {
  writeFile(file, JSON.stringify(data));
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function sha256File(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function captureFixture(dir, move = 'jab') {
  const video = path.join(dir, `wiz_${move}_1x.mp4`);
  const sidecar = path.join(dir, `wiz_${move}_meta.json`);
  writeFile(video, 'capture-v1');
  writeJson(sidecar, {
    fighter: 'wiz', ref: 'vip', move,
    ticks: [{ tick: 0, moveTick: 4, poseMove: move, poseId: `${move}_01` }]
  });
  const report = () => ({
    move, frameCount: 1, flaggedTicks: [], assertions: { ...POSE_PASS },
    captureEvidence: { videoSha256: sha256File(video), sidecarSha256: sha256File(sidecar) }
  });
  return { video, sidecar, report };
}

function approvedRepairFixture(t) {
  const dir = tempDir(t);
  const { video, sidecar, report } = captureFixture(dir);
  const telemetry = path.join(dir, 'pose_telemetry.json');
  const verdict = path.join(dir, 'independent-review.json');
  const out = path.join(dir, 'critic_verdict.json');
  const reportPath = path.join(dir, 'repair_loop_report.json');
  const approve = () => {
    const packet = evaluateCritic({ rootDir: ROOT, fighter: 'wiz', ref: 'vip', qcDir: dir });
    const { reviewEvidence } = readJson(packet.manifestPath);
    assert.match(reviewEvidence, /^[0-9a-f]{64}$/);
    writeJson(verdict, { fighter: 'wiz', reference: 'vip', verdict: 'PASS', scores: SCORES, reviewEvidence });
  };
  const run = (...flags) => spawnSync(process.execPath, [
    REPAIR_LOOP, 'wiz', '--root', ROOT, '--qc-dir', dir, '--verdict-file', verdict, ...flags
  ], { encoding: 'utf8' });
  writeJson(telemetry, report());
  approve();
  return { dir, video, sidecar, telemetry, verdict, out, reportPath, report, approve, run };
}

function poseTrack(frameCount) {
  return {
    schemaVersion: 1, side: 'left', frameCount, detectedFrames: frameCount,
    detectionRate: 1, medianBboxHeight: 240,
    metrics: {
      ankle_min_step_p25: 0.001, ankle_min_step_p50: 0.003,
      hip_y_max_d1: 0.005, hip_y_max_d2: 0.002,
      stride_ptp_norm: 0.1, stride_iqr90_norm: 0.08, stride_zero_crossings: 1,
      head_scale_cv: 0.01, head_scale_ratio: 1.02
    },
    ticks: Array.from({ length: frameCount }, (_, tick) => ({
      tick, detected: true, interpolated: false, confidence: 0.8, bbox: [200, 370, 320, 610],
      hip_y: 490 + tick, head_scale: 0.18, left_ankle_x: 205, left_ankle_y: 605,
      right_ankle_x: 300 + tick * 10, right_ankle_y: 604
    }))
  };
}

function renderedReviewFixture(t, {
  missing, stale, failed, staleProof, scoped = false, missingSlow, changedStrip, specialFlags = []
} = {}) {
  const qcDir = tempDir(t);
  const fighter = 'wiz';
  const ref = 'vip';
  const motionInputs = readMotionInputs(ROOT, fighter, ref);
  const [, atlasGeneration] = fs.readFileSync(path.join(ROOT, 'src', 'wiz-frames.js'), 'utf8').match(/^\/\/ Generation ([0-9a-f]{64})/);
  const modelContinuity = {
    schemaVersion: 1, fighter, checks: 12, metrics: { maxScaleRatio: 1.03 },
    failures: failed ? [{ move: 'guard', tick: 4, pose: 'guard_02', issue: 'Extra right hand' }] : []
  };
  const visualPass = { chroma_green_clean_pass: true, palette_flicker_pass: true, capture_coverage_pass: true };
  const captures = scoped ? ['jump'] : DEFAULT_MOVES.filter(move => move !== missing);
  const capture = { schemaVersion: 1, fighter, ref, requireFullCoverage: !scoped, moves: {} };
  const reports = {};
  for (const move of captures) {
    const { video, sidecar, report } = captureFixture(qcDir, move);
    const slow = path.join(qcDir, `${fighter}_${move}_025x.mp4`);
    const strip = path.join(qcDir, `${fighter}_${move}_strip.png`);
    writeFile(slow, 'slowed capture');
    writeFile(strip, 'capture strip');
    const reviewMedia = { videoSha256: sha256File(video), slowSha256: sha256File(slow), stripSha256: sha256File(strip) };
    if (move === missingSlow) fs.unlinkSync(slow);
    if (move === changedStrip) writeFile(strip, 'unrelated strip with fresh timestamp');
    const scenario = {
      captureMode: 'built', facing: 'right', wall: null, motionInputs,
      atlasGeneration: stale ? 'f'.repeat(64) : atlasGeneration
    };
    const guard = move === 'guard';
    capture.moves[move] = { ...readJson(sidecar), ...scenario, reviewMedia, ...(guard && { modelContinuity }) };
    const [entry] = capture.moves[move].ticks;
    capture.moves[move].ticks = Array.from({ length: 3 }, (_, tick) => ({ ...entry, tick }));
    const hasSoles = !scoped && SOLE_MASK_MOVES.has(move);
    if (hasSoles) {
      const airborne = ['jump', 'jp', 'jk'].includes(move);
      const mask = Buffer.alloc(800, 0x80).toString('base64');
      const grounded = { ...entry, grounded: true, soleMask: mask, ...(airborne && { bodyScaleX: 1, bodyPivotX: 320 }) };
      capture.moves[move].soleMaskFormat = SOLE_MASK_FORMAT;
      capture.moves[move].ticks = Array.from({ length: 3 }, (_, tick) => (
        airborne && tick === 1 ? { ...entry, tick, grounded: false } : { ...grounded, tick }
      ));
    }
    if (move === 'specials' && specialFlags.length) {
      capture.moves[move].ticks = Array.from({ length: 6 }, (_, tick) => ({ ...entry, tick }));
    }
    writeJson(sidecar, capture.moves[move]);
    const track = poseTrack(capture.moves[move].ticks.length);
    if (hasSoles) track.metrics.sole_mask_grounded_samples = capture.moves[move].ticks.filter(tick => tick.grounded).length;
    reports[move] = {
      ...report(), ...scenario, ...track, reviewMedia,
      ...(hasSoles && { soleMaskFormat: SOLE_MASK_FORMAT }),
      assertions: { ...POSE_PASS, ...visualPass, ...(guard && { model_continuity_pass: true }) },
      ...(guard && { modelContinuity: { ...modelContinuity, checks: staleProof ? 1 : modelContinuity.checks, failures: [] } })
    };
    if (move === 'specials' && specialFlags.length) {
      const report = reports.specials;
      report.flaggedTicks = specialFlags;
      report.assertions = { ...report.assertions, all_pass: false, hip_y_smooth_pass: false };
      if (specialFlags.some(flag => flag.check === 'capture_coverage_pass')) {
        report.assertions.capture_coverage_pass = false;
      }
    }
  }
  writeJson(path.join(qcDir, 'capture_meta.json'), capture);
  const telemetry = {
    ...(reports.walk_fwd ?? Object.values(reports)[0]),
    assertions: { ...POSE_PASS, ...visualPass, ...(scoped ? {} : { model_continuity_pass: true }) },
    flaggedTicks: [], moves: reports, captureNotes: 'Fixture recorded on the training stage.'
  };
  const telemetryPath = path.join(qcDir, 'pose_telemetry.json');
  writeJson(telemetryPath, telemetry);
  const options = { rootDir: ROOT, fighter, ref, qcDir };
  const packet = readJson(evaluateCritic(options).manifestPath);
  const verdictFile = path.join(qcDir, 'independent-review.json');
  writeJson(verdictFile, { fighter, reference: ref, verdict: 'PASS', scores: SCORES, reviewEvidence: packet.reviewEvidence });
  return { options, packet, telemetry, telemetryPath, verdictFile };
}

test('an imported full review binds all thirteen current built captures and their telemetry', (t) => {
  const { options, telemetry, verdictFile } = renderedReviewFixture(t);
  const result = evaluateCritic({ ...options, verdictFile });
  assert.equal(readJson(result.outPath).verdict, 'PASS');
  assert.equal(releaseReviewBlocker(ROOT, result.verdict, telemetry), null);

  const { captureProof, ...legacyVerdict } = result.verdict;
  assert.match(releaseReviewBlocker(ROOT, legacyVerdict, telemetry), /all release captures and telemetry/);
  telemetry.moves.jump.reviewMedia.stripSha256 = '0'.repeat(64);
  assert.match(releaseReviewBlocker(ROOT, result.verdict, telemetry), /all release captures and telemetry/);
});

test('full QC rejects substituted or competing pose evidence even with a matching independent approval', async (t) => {
  const { options, telemetry, telemetryPath, verdictFile } = renderedReviewFixture(t);
  const raw = readJson(verdictFile);
  const { verdict: approved } = evaluateCritic({ ...options, verdictFile });
  assert.equal(approved.verdict, 'PASS');

  const cases = [
    ['missing measured series', report => { delete report.moves.guard.ticks; }, /for guard.*pose measurements/],
    ['competing landmark series', report => { report.moves.jab.ticks[0].hip_y_authored = 510; }, /for jab.*pose measurements/],
    ['competing metrics', report => { report.moves.jab.metrics.head_scale_authored_ratio = 1; }, /for jab.*pose measurements/],
    ['competing capture measurements', report => {
      report.authoredMeasurements = { ...report.captureEvidence, hipSamples: report.frameCount };
    }, /summary.*pose measurements/],
    ['competing move measurements', report => {
      report.moves.jab.authoredMeasurementsSha256 = report.moves.jab.captureEvidence.videoSha256;
    }, /for jab.*pose measurements/],
    ['separate summary measurements', report => { report.ticks[0].hip_y += 10; }, /summary.*pose measurements/]
  ];
  for (const [name, change, blocker] of cases) {
    await t.test(name, () => {
      const report = JSON.parse(JSON.stringify(telemetry));
      change(report);
      writeJson(telemetryPath, report);
      const { reviewEvidence } = readJson(evaluateCritic(options).manifestPath);
      writeJson(verdictFile, { ...raw, reviewEvidence });
      const result = evaluateCritic({ ...options, verdictFile });
      assert.equal(result.status, 'AWAITING_REVIEW');
      assert.match(result.reviewBlocker, blocker);
      assert.deepEqual(readJson(result.outPath), approved);
      assert.match(releaseReviewBlocker(ROOT, { ...approved, reviewEvidence }, report), blocker);
    });
  }
});

test('full QC rejects missing or inconsistent grounded sole proof despite a passing coverage assertion', (t) => {
  const { options, telemetry, telemetryPath, verdictFile } = renderedReviewFixture(t);
  const raw = readJson(verdictFile);
  const { verdict: approved } = evaluateCritic({ ...options, verdictFile });
  assert.equal(approved.verdict, 'PASS');

  const verifyCurrentReport = report => {
    writeJson(telemetryPath, report);
    const packet = readJson(evaluateCritic(options).manifestPath);
    writeJson(verdictFile, { ...raw, reviewEvidence: packet.reviewEvidence });
    const result = evaluateCritic({ ...options, verdictFile });
    assert.equal(result.status, 'AWAITING_REVIEW');
    assert.match(result.reviewBlocker, /Pose telemetry for jk must prove grounded sole masks/);
    assert.deepEqual(readJson(result.outPath), approved);
  };
  for (const change of [
    { soleMaskFormat: undefined },
    { soleMaskFormat: 'wrong-format' },
    ...[0, -1, 1.5, 4].map(samples => ({ metrics: { sole_mask_grounded_samples: samples } }))
  ]) {
    const report = structuredClone(telemetry);
    Object.assign(report.moves.jk, change);
    verifyCurrentReport(report);
    assert.match(releaseReviewBlocker(ROOT, approved, report), /validated grounded sole masks for jk/);
  }

  const mismatched = structuredClone(telemetry);
  mismatched.moves.jk.metrics.sole_mask_grounded_samples = 1;
  verifyCurrentReport(mismatched);
  const strict = spawnSync(process.execPath, [
    REPAIR_LOOP, 'wiz', '--root', ROOT, '--qc-dir', options.qcDir, '--verdict-file', verdictFile, '--strict-pass'
  ], { encoding: 'utf8' });
  assert.equal(strict.status, 1);
  assert.match(readJson(path.join(options.qcDir, 'repair_loop_report.json')).reviewBlocker, /grounded sole masks/);

  const sidecarPath = path.join(options.qcDir, 'wiz_jk_meta.json');
  const sidecar = readJson(sidecarPath);
  delete sidecar.soleMaskFormat;
  writeJson(sidecarPath, sidecar);
  const capturePath = path.join(options.qcDir, 'capture_meta.json');
  const capture = readJson(capturePath);
  capture.moves.jk = sidecar;
  writeJson(capturePath, capture);
  const oldCapture = structuredClone(telemetry);
  oldCapture.moves.jk.captureEvidence.sidecarSha256 = sha256File(sidecarPath);
  verifyCurrentReport(oldCapture);
});

test('QC status checks local bytes and accepts complete archived evidence with media unavailable', (t) => {
  const { options, telemetry, verdictFile } = renderedReviewFixture(t);
  evaluateCritic({ ...options, verdictFile });
  const qcRoot = tempDir(t);
  const dir = path.join(qcRoot, 'wiz');
  fs.cpSync(options.qcDir, dir, { recursive: true });
  const status = (...ids) => spawnSync(process.execPath, [QC_STATUS, ...ids, '--qc-dir', qcRoot], { encoding: 'utf8' });
  const files = fs.readdirSync(dir);
  const live = status('wiz');
  assert.equal(live.status, 0, live.stderr);
  assert.match(live.stdout, /wiz QC evidence current \| local media verified/);
  assert.deepEqual(fs.readdirSync(dir), files);

  const reportFile = path.join(dir, 'pose_telemetry.json');
  const partialReport = { ...telemetry, moves: { jump: telemetry.moves.jump } };
  writeJson(reportFile, partialReport);
  const partial = status('wiz');
  assert.equal(partial.status, 1);
  assert.match(partial.stdout, /missing pose telemetry for 12 takes.*--moves and --merge/);

  fs.appendFileSync(path.join(dir, 'wiz_jump_025x.mp4'), 'different bytes');
  const stale = status('wiz');
  assert.equal(stale.status, 1);
  assert.match(stale.stdout, /stale local capture or pose telemetry.*wiz_jump_025x\.mp4/);

  writeJson(reportFile, telemetry);
  for (const file of files.filter(name => /^wiz_/.test(name))) fs.unlinkSync(path.join(dir, file));
  const archived = status('wiz');
  assert.equal(archived.status, 0, archived.stderr);
  assert.match(archived.stdout, /wiz QC evidence current \| local media unavailable/);
  const incompleteRoster = status('wiz', 'bri');
  assert.equal(incompleteRoster.status, 1);
  assert.match(incompleteRoster.stdout, /bri missing capture and pose telemetry/);
});

test('QC status identifies the blocked stage, exact take tick, and stale approval', (t) => {
  const { options, telemetry, verdictFile } = renderedReviewFixture(t);
  evaluateCritic({ ...options, verdictFile });
  const qcRoot = tempDir(t);
  const dir = path.join(qcRoot, 'wiz');
  fs.cpSync(options.qcDir, dir, { recursive: true });
  const status = () => spawnSync(process.execPath, [QC_STATUS, 'wiz', '--qc-dir', qcRoot], { encoding: 'utf8' });
  const reportFile = path.join(dir, 'pose_telemetry.json');
  const approvedFile = path.join(dir, 'critic_verdict.json');
  const approved = readJson(approvedFile);

  fs.unlinkSync(reportFile);
  assert.match(status().stdout, /missing pose telemetry/);
  const flag = { move: 'sweep', tick: 1, videoTick: 7, pose: 'sweep:2', issue: 'Hip vertical discontinuity' };
  writeJson(reportFile, { ...telemetry, assertions: { ...telemetry.assertions, all_pass: false }, flaggedTicks: [flag] });
  const failed = status();
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /pose telemetry failed.*sweep videoTick 7 Hip vertical discontinuity/);

  const failingReport = readJson(reportFile);
  failingReport.moves.guard.motionInputs.reference.controllerSha256 = '0'.repeat(64);
  writeJson(reportFile, failingReport);
  const outdatedFailure = status();
  assert.equal(outdatedFailure.status, 1);
  assert.match(outdatedFailure.stdout, /stale capture motion inputs.*reference inputs differ/);
  assert.doesNotMatch(outdatedFailure.stdout, /sweep videoTick 7/);

  writeJson(reportFile, telemetry);
  writeJson(approvedFile, { ...approved, reviewEvidence: '0'.repeat(64) });
  const stale = status();
  assert.equal(stale.status, 1);
  assert.match(stale.stdout, /critic approval incomplete or stale/);
  fs.unlinkSync(approvedFile);
  assert.match(status().stdout, /missing critic verdict/);

  fs.unlinkSync(reportFile);
  const guardFile = path.join(dir, 'wiz_guard_meta.json');
  const guard = readJson(guardFile);
  const staleGuard = structuredClone(guard);
  staleGuard.motionInputs.shared['sim.js'] = '0'.repeat(64);
  writeJson(guardFile, staleGuard);
  assert.match(status().stdout, /stale capture motion inputs.*shared inputs differ/);
  fs.unlinkSync(guardFile);
  assert.match(status().stdout, /partial local capture.*51\/52 required take files/);
  const captureFile = path.join(dir, 'capture_meta.json');
  const capture = readJson(captureFile);
  capture.moves.guard = staleGuard;
  writeJson(captureFile, capture);
  assert.match(status().stdout, /stale capture motion inputs.*shared inputs differ/);
});

test('release approval checks identity, approval source, flags and rubric beyond the evidence digest', (t) => {
  const { options, telemetry, verdictFile } = renderedReviewFixture(t);
  const { verdict } = evaluateCritic({ ...options, verdictFile });
  for (const [changed, reason] of [
    [{ fighter: 'bri' }, /requested fighter/],
    [{ reference: 'bri' }, /original roster reference/],
    [{ reviewSource: 'manual' }, /imported or API PASS/],
    [{ flaggedTicks: [{ tick: 1 }] }, /no flagged frames/],
    [{ threshold: 3 }, /threshold of at least 4/],
    [{ scores: { ...SCORES, foot_lock: 3 } }, /passing scores for every rubric dimension/]
  ]) {
    assert.match(releaseReviewBlocker(ROOT, { ...verdict, ...changed }, telemetry, options.fighter), reason);
  }
});

test('a full review requires observations at exact specials montage warning ticks before PASS', (t) => {
  const warnings = [
    { move: 'sd', captureMove: 'specials', tick: 1, videoTick: 4, pose: 'sd:3', issue: 'Hip vertical discontinuity' },
    { move: 'sd', captureMove: 'specials', tick: 1, videoTick: 4, pose: 'sd:3', issue: 'Head scale instability' },
    { move: 'sn', captureMove: 'specials', tick: 0, videoTick: 2, pose: 'sn:1', issue: 'Stance ankle slide detected' }
  ];
  const { options, packet, telemetry, verdictFile } = renderedReviewFixture(t, { specialFlags: warnings });
  assert.deepEqual(packet.telemetrySummary.specialWarnings, [warnings[2], warnings[0], warnings[1]]);
  assert.deepEqual(packet.telemetrySummary.flaggedTicks, []);
  assert.equal(packet.telemetrySummary.assertions.all_pass, true);
  assert.match(packet.prompt, /zero-based frame index in the full montage/);

  const raw = readJson(verdictFile);
  const missing = evaluateCritic({ ...options, verdictFile });
  assert.equal(missing.status, 'AWAITING_REVIEW');
  assert.match(missing.reviewBlocker, /specialReview.*2, 4/);
  assert.equal(fs.existsSync(missing.outPath), false);

  const specialReview = [
    { videoTick: 2, observation: 'Leading foot pivots in place during the windup.' },
    { videoTick: 4, observation: 'The crouch folds at the hip while the head keeps its proportions.' }
  ];
  writeJson(verdictFile, { ...raw, specialReview: [specialReview[0], { ...specialReview[1], videoTick: 1 }] });
  const wrongTick = evaluateCritic({ ...options, verdictFile });
  assert.equal(wrongTick.status, 'AWAITING_REVIEW');
  assert.match(wrongTick.reviewBlocker, /specialReview.*2, 4/);

  const strict = spawnSync(process.execPath, [
    REPAIR_LOOP, 'wiz', '--root', ROOT, '--qc-dir', options.qcDir, '--verdict-file', verdictFile, '--strict-pass'
  ], { encoding: 'utf8' });
  assert.equal(strict.status, 1, strict.stderr);
  assert.match(readJson(path.join(options.qcDir, 'repair_loop_report.json')).reviewBlocker, /specialReview.*2, 4/);

  writeJson(verdictFile, { ...raw, specialReview: [specialReview[0], { ...specialReview[1], observation: ' ' }] });
  assert.throws(() => evaluateCritic({ ...options, verdictFile }), /nonblank observation/);

  writeJson(verdictFile, { ...raw, specialReview });
  const approved = evaluateCritic({ ...options, verdictFile }).verdict;
  assert.equal(approved.verdict, 'PASS');
  assert.deepEqual(approved.specialReview, specialReview);
  assert.equal(approved.reviewEvidence, packet.reviewEvidence);
  assert.equal(releaseReviewBlocker(ROOT, approved, telemetry), null);
  assert.match(releaseReviewBlocker(ROOT, { ...approved, specialReview: [] }, telemetry), /specialReview.*2, 4/);

  const defect = { move: 'specials', tick: 1, pose: 'sd:3', issue: 'A third glove appears beside the head.' };
  writeJson(verdictFile, { ...raw, specialReview, flaggedTicks: [defect] });
  const failing = evaluateCritic({ ...options, verdictFile }).verdict;
  assert.equal(failing.verdict, 'FAIL');
  assert.deepEqual(failing.flaggedTicks, [defect]);
});

test('a full review keeps actual specials coverage failures in the hard gate', (t) => {
  const coverage = {
    move: 'sd', captureMove: 'specials', tick: 1, videoTick: 4, pose: 'sd:3',
    check: 'capture_coverage_pass', issue: 'Special sd did not render a complete action'
  };
  const { options, packet, verdictFile } = renderedReviewFixture(t, { specialFlags: [coverage] });
  assert.deepEqual(packet.telemetrySummary.flaggedTicks, [coverage]);
  assert.equal(packet.telemetrySummary.specialWarnings, undefined);
  const blocked = evaluateCritic({ ...options, verdictFile });
  assert.equal(blocked.status, 'AWAITING_REVIEW');
  assert.match(blocked.reviewBlocker, /specials must prove rendered capture coverage/);
});

test('controller edits for either comparison fighter invalidate an atlas-identical review', (t) => {
  const { options, telemetry, verdictFile } = renderedReviewFixture(t);
  const { verdict } = evaluateCritic({ ...options, verdictFile });
  const rootDir = tempDir(t);
  const src = path.join(rootDir, 'src');
  fs.mkdirSync(src);
  for (const file of [
    ...Object.keys(verdict.captureProof.motionInputs.shared),
    ...[options.fighter, options.ref].flatMap(id => [id + '.js', id + '-meta.js', id + '-frames.js', id + '.webp'])
  ]) {
    const source = path.join(ROOT, 'src', file);
    if (fs.existsSync(source)) fs.copyFileSync(source, path.join(src, file));
  }
  writeFile(path.join(src, 'bri.js'), "FF.fixture = 'unrelated fighter controller';\n");
  assert.equal(releaseReviewBlocker(rootDir, verdict, telemetry), null);

  for (const file of ['wiz.js', 'vip.js', 'stance.js']) {
    const controller = path.join(src, file);
    const original = fs.readFileSync(controller);
    fs.appendFileSync(controller, "\nFF.fixture = 'controller revision';\n");
    const imported = evaluateCritic({ ...options, rootDir, verdictFile });
    assert.equal(imported.status, 'AWAITING_REVIEW');
    assert.match(imported.reviewBlocker, /loaded motion inputs for both fighters/);
    assert.match(releaseReviewBlocker(rootDir, verdict, telemetry), /current loaded motion inputs for both fighters/);
    writeFile(controller, original);
  }
});

test('a focused rendered review approves its captured take without meeting the release gate', (t) => {
  const { options, telemetry, verdictFile } = renderedReviewFixture(t, { scoped: true });
  const result = evaluateCritic({ ...options, verdictFile });
  assert.equal(readJson(result.outPath).verdict, 'PASS');
  assert.equal(result.verdict.captureProof.complete, false);
  assert.match(releaseReviewBlocker(ROOT, result.verdict, telemetry), /Release requires passing pose, visual and rendered model continuity telemetry/);
});

test('an optimistic full review stays unpublished when capture or rendered model proof is incomplete', async (t) => {
  for (const [name, change, expected] of [
    ['missing jump', { missing: 'jump' }, /Full QC requires current captures/],
    ['missing additional normal', { missing: 'cp' }, /cp needs matched/],
    ['missing slow clip', { missingSlow: 'guard' }, /guard needs matched/],
    ['changed strip', { changedStrip: 'jp' }, /jp needs matched/],
    ['old atlas', { stale: true }, /current packed fighter generation/],
    ['guard proof differs from rendered take', { staleProof: true }, /current rendered model continuity/]
  ]) {
    await t.test(name, t => {
      const { options, verdictFile } = renderedReviewFixture(t, change);
      const result = evaluateCritic({ ...options, verdictFile });
      assert.equal(result.status, 'AWAITING_REVIEW');
      assert.match(result.reviewBlocker, expected);
      assert.equal(fs.existsSync(result.outPath), false);
    });
  }
});

test('a rendered extra hand overrides perfect independent and pending API scores', (t) => {
  const { options, packet, telemetryPath, verdictFile } = renderedReviewFixture(t, { failed: true });
  const imported = evaluateCritic({ ...options, verdictFile });
  const pendingFile = path.join(options.qcDir, 'pending.json');
  writeJson(pendingFile, {
    schemaVersion: 1, tool: 'qc-critic-pending-review', status: 'AWAITING_PUBLICATION',
    qcDir: options.qcDir, telemetryPath, requireTelemetry: false,
    manifest: { ...packet, mode: 'api' }, response: JSON.stringify(readJson(verdictFile))
  });
  const recovered = evaluateCritic({ ...options, verdictFile: pendingFile });
  for (const result of [imported, recovered]) {
    assert.equal(result.verdict.verdict, 'FAIL');
    assert.deepEqual(result.verdict.scores, SCORES);
    assert.deepEqual(result.verdict.flaggedTicks, [
      { move: 'guard', tick: 4, pose: 'guard_02', issue: 'Extra right hand', captureMove: 'guard', tickSource: 'modelSimulation' }
    ]);
  }
  assert.equal(readJson(recovered.outPath).verdict, 'FAIL');
});

test('a review import only passes repair with affirmative current pose telemetry', async (t) => {
  for (const [label, update] of [
    ['missing report', fixture => fs.unlinkSync(fixture.telemetry)],
    ['unreadable report', fixture => writeFile(fixture.telemetry, '{invalid')],
    ['failing report', fixture => {
      const report = fixture.report();
      report.assertions.all_pass = false;
      report.assertions.hip_y_smooth_pass = false;
      writeJson(fixture.telemetry, report);
    }],
    ['inconsistent report', fixture => {
      const report = fixture.report();
      report.assertions.hip_y_smooth_pass = false;
      writeJson(fixture.telemetry, report);
    }]
  ]) {
    await t.test(label, t => {
      const fixture = approvedRepairFixture(t);
      update(fixture);
      const pending = fixture.run('--strict-pass');
      assert.equal(pending.status, 1);
      assert.match(pending.stderr, /AWAITING_REVIEW/);
      const report = readJson(fixture.reportPath);
      assert.equal(report.status, 'AWAITING_REVIEW');
      assert.match(report.reviewBlocker, /pose telemetry must pass all required assertions/);
      assert.equal(report.finalVerdict, null);
      assert.equal(fs.existsSync(fixture.out), false);
    });
  }
});

test('a changed clip or tick sidecar requires fresh pose telemetry and critic approval', async (t) => {
  for (const filename of ['video', 'sidecar']) {
    await t.test(filename, t => {
      const fixture = approvedRepairFixture(t);
      const first = fixture.run('--strict-pass');
      assert.equal(first.status, 0, first.stderr);
      assert.deepEqual(readJson(fixture.reportPath).iterations, []);

      const file = fixture[filename];
      const previous = fs.statSync(file);
      const original = fs.readFileSync(file, 'utf8');
      writeFile(file, filename === 'video' ? 'capture-v2' : original.replace('jab_01', 'jab_02'));
      fs.utimesSync(file, previous.atime, previous.mtime);

      const pending = fixture.run();
      assert.equal(pending.status, 0, pending.stderr);
      assert.match(readJson(fixture.reportPath).reviewBlocker, /must match the current clip and tick sidecar/);

      writeJson(fixture.telemetry, fixture.report());
      const staleReview = fixture.run('--strict-pass');
      assert.equal(staleReview.status, 1);
      assert.match(readJson(fixture.reportPath).reviewBlocker, /approval must identify the current review packet/);

      fixture.approve();
      const fresh = fixture.run('--strict-pass');
      assert.equal(fresh.status, 0, fresh.stderr);
      assert.equal(readJson(fixture.reportPath).status, 'PASS');
    });
  }
});

test('repair accepts a single analyzed take with optional visual coverage and enforces strict visual checks', (t) => {
  const fixture = approvedRepairFixture(t);
  const optional = captureFixture(fixture.dir, 'jump');
  fixture.approve();
  const imported = evaluateCritic({ fighter: 'wiz', qcDir: fixture.dir, verdictFile: fixture.verdict });
  assert.equal(imported.verdict.reviewEvidence, readJson(fixture.verdict).reviewEvidence);
  const result = spawnSync(process.execPath, [REPAIR_LOOP, 'wiz', '--qc-dir', fixture.dir, '--strict-pass'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);

  const strict = fixture.run('--strict-pass', '--strict-visual');
  assert.equal(strict.status, 1);
  assert.match(readJson(fixture.reportPath).reviewBlocker, /pose telemetry must pass all required assertions/);

  writeFile(optional.video, 'capture-v2');
  const stale = fixture.run('--strict-pass');
  assert.equal(stale.status, 1);
  assert.match(readJson(fixture.reportPath).reviewBlocker, /approval must identify the current review packet/);
});

test('combined repair requires passing special visuals when measured and permits manual special coverage', (t) => {
  const fixture = approvedRepairFixture(t);
  const special = captureFixture(fixture.dir, 'specials');
  const visualPass = { chroma_green_clean_pass: true, palette_flicker_pass: true };
  const jab = fixture.report();
  jab.assertions = { ...jab.assertions, ...visualPass };
  const mixed = { ...jab, moves: { jab } };
  writeJson(fixture.telemetry, mixed);
  fixture.approve();
  assert.equal(fixture.run('--strict-pass', '--strict-visual').status, 0);

  const report = special.report();
  report.assertions = { ...report.assertions, ...visualPass, all_pass: false, hip_y_smooth_pass: false };
  report.flaggedTicks = [{ move: 'specials', tick: 0, issue: 'Hip vertical discontinuity' }];
  mixed.moves.specials = report;
  writeJson(fixture.telemetry, mixed);
  fixture.approve();
  assert.equal(fixture.run('--strict-pass', '--strict-visual').status, 0);

  delete report.assertions.palette_flicker_pass;
  writeJson(fixture.telemetry, mixed);
  assert.equal(fixture.run('--strict-pass', '--strict-visual').status, 1);
  assert.match(readJson(fixture.reportPath).reviewBlocker, /Pose telemetry for specials must pass/);

  report.assertions.palette_flicker_pass = false;
  writeJson(fixture.telemetry, mixed);
  assert.equal(fixture.run('--strict-pass').status, 1);
  assert.match(readJson(fixture.reportPath).reviewBlocker, /Pose telemetry for specials must pass/);

  const flicker = { move: 'sn', captureMove: 'specials', tick: 0, pose: 'sn_01', issue: 'Palette flicker detected (max_delta=36.00)' };
  report.flaggedTicks.push(flicker);
  report.assertions.palette_flicker_pass = true;
  mixed.assertions = { ...POSE_PASS };
  writeJson(fixture.telemetry, mixed);
  assert.equal(fixture.run('--strict-pass').status, 1);
  const pending = readJson(fixture.reportPath);
  assert.match(pending.reviewBlocker, /Pose telemetry for specials must pass/);
  assert.equal(pending.finalVerdict, null);
  const summary = readJson(path.join(fixture.dir, 'critic-manifest.json')).telemetrySummary;
  assert.deepEqual(summary.flaggedTicks, [flicker]);
  assert.deepEqual(summary.moves.specials.flaggedTicks, [flicker]);
  assert.equal(summary.assertions.all_pass, false);
  assert.equal('hip_y_smooth_pass' in summary.moves.specials.assertions, false);
});

test('a mixed critic packet retains the exact specials coverage tick and omits advisory special biomechanics', (t) => {
  const qcDir = tempDir(t);
  const coverage = {
    move: 'guard', captureMove: 'specials', tick: 6, videoTick: 63, pose: 'guard_02',
    issue: 'Special sn did not render distinct action poses', check: 'capture_coverage_pass'
  };
  const advisory = { move: 'specials', tick: 2, pose: 'sn_01', issue: 'Hip vertical discontinuity' };
  writeJson(path.join(qcDir, 'pose_telemetry.json'), {
    assertions: { ...POSE_PASS }, flaggedTicks: [advisory], moves: {
      jab: { assertions: { ...POSE_PASS }, flaggedTicks: [] },
      specials: {
        assertions: { capture_coverage_pass: false, hip_y_smooth_pass: false }, flaggedTicks: [coverage, advisory]
      }
    }
  });
  const result = evaluateCritic({ qcDir, fighter: 'wiz' });
  const summary = readJson(result.manifestPath).telemetrySummary;
  assert.deepEqual(summary.moves.specials.assertions, { capture_coverage_pass: false });
  assert.deepEqual(summary.moves.specials.flaggedTicks, [coverage]);
  assert.deepEqual(summary.flaggedTicks, [coverage]);
  const verdict = normalizeVerdict({ fighter: 'wiz', scores: SCORES }, { telemetry: summary });
  assert.equal(verdict.verdict, 'FAIL');
  assert.deepEqual(verdict.flaggedTicks, [coverage]);
});

test('repair evidence must cover captured core moves and a real clip must still exist', async (t) => {
  await t.test('unaudited core clip in a freshly reviewed packet', t => {
    const fixture = approvedRepairFixture(t);
    captureFixture(fixture.dir, 'kick');
    fixture.approve();
    assert.equal(fixture.run('--strict-pass').status, 1);
    assert.match(readJson(fixture.reportPath).reviewBlocker, /Pose telemetry for kick must match/);
  });
  await t.test('only archived JSON artifacts are available', t => {
    const fixture = approvedRepairFixture(t);
    fs.unlinkSync(fixture.video);
    fs.unlinkSync(fixture.sidecar);
    assert.equal(fixture.run('--strict-pass').status, 1);
    assert.match(readJson(fixture.reportPath).reviewBlocker, /Current QC capture video is missing/);
  });
});

test('critic uses aggregate telemetry flags and retains the source pose through repair planning', (t) => {
  const dir = tempDir(t);
  const telemetryPath = path.join(dir, 'pose_telemetry.json');
  const actual = { move: 'guard', captureMove: 'walk_stop', tick: 6, pose: 'guard_02', issue: 'Head arc pop' };
  const stale = { move: 'walk_stop', tick: 4, pose: 'walk_stop_02', issue: 'Palette flicker detected' };
  writeJson(telemetryPath, {
    assertions: { all_pass: false, hip_y_smooth_pass: false },
    flaggedTicks: [actual],
    moves: { walk_stop: { flaggedTicks: [actual, stale] } }
  });

  const result = evaluateCritic({ rootDir: ROOT, fighter: 'wiz', qcDir: dir });
  const summary = readJson(result.manifestPath).telemetrySummary;
  assert.deepEqual(summary.flaggedTicks, [actual]);
  assert.deepEqual(summary.moves.walk_stop.flaggedTicks, [actual]);
  assert.equal(result.status, 'AWAITING_REVIEW');
  assert.equal(fs.existsSync(result.outPath), false);

  const artDir = path.join(dir, 'art');
  const templatesDir = path.join(dir, 'templates');
  const guardDir = path.join(artDir, 'frames', 'guard');
  const templateDir = path.join(templatesDir, 'quirky', 'guard');
  const png = encodePng(1, 1, Buffer.from([0, 0, 0, 255]));
  writeFile(path.join(guardDir, '001.png'), png);
  writeFile(path.join(guardDir, '002.png'), png);
  writeFile(path.join(templateDir, 'guard_02.png'), png);
  writeJson(path.join(templateDir, 'template.json'), { poses: [{ id: 'guard_02', file: 'guard_02.png' }] });
  writeJson(path.join(guardDir, 'move.json'), {
    move: 'guard', cycleTicks: 12,
    poses: [{ id: 'guard_01', file: '001.png' }, { id: 'guard_02', file: '002.png' }],
    timeline: [{ tick: 0, duration: 6, pose: 'guard_01' }, { tick: 6, duration: 6, pose: 'guard_02' }]
  });
  const geminiVerdictPath = path.join(dir, 'gemini_verdict.json');
  const telemetryVerdictPath = path.join(dir, 'telemetry_verdict.json');
  writeJson(telemetryVerdictPath, normalizeVerdict({ fighter: 'wiz', scores: SCORES }, { telemetry: summary }));
  writeJson(geminiVerdictPath, normalizeVerdict({
    fighter: 'wiz', scores: SCORES,
    flaggedTicks: [{ move: 'walk_stop', poseMove: 'guard', tick: 6, pose: 'guard_02', issue: 'Head arc pop' }]
  }));
  for (const verdict of [telemetryVerdictPath, geminiVerdictPath]) {
    const repair = repairFrame({
      rootDir: ROOT, verdict, artDir, templatesDir, archetype: 'quirky',
      outDir: path.join(dir, path.basename(verdict, '.json'))
    });
    assert.deepEqual(repair.jobs.map(job => [job.move, job.tick, job.poseId, job.targetPngPath]), [
      ['guard', 6, 'guard_02', path.join(guardDir, '002.png')]
    ]);
  }
});

test('offline critic ignores env-file and rejects unsafe reference IDs in imported verdicts', (t) => {
  const dir = tempDir(t);
  const envFile = path.join(dir, 'unavailable.env');
  const verdictFile = path.join(dir, 'input.json');
  const out = path.join(dir, 'imported.json');
  writeJson(verdictFile, { fighter: 'wiz', reference: 'vip', scores: SCORES });

  const imported = evaluateCritic({ fighter: 'wiz', mode: 'api', qcDir: dir, envFile, verdictFile, out });
  assert.equal(imported.verdict.reference, 'vip');
  assert.equal(imported.verdict.verdict, 'PASS');
  const preserved = fs.readFileSync(out, 'utf8');
  assert.equal(evaluateCritic({ fighter: 'wiz', qcDir: dir, envFile, out }).status, 'AWAITING_REVIEW');
  assert.equal(fs.readFileSync(out, 'utf8'), preserved);

  writeJson(verdictFile, { fighter: 'wiz', reference: '../vip', scores: SCORES });
  assert.throws(
    () => evaluateCritic({ fighter: 'wiz', mode: 'api', qcDir: dir, envFile, verdictFile, out }),
    /Invalid reference ID in verdict/
  );
  assert.equal(readJson(out).reference, 'vip');
  writeJson(verdictFile, { fighter: 'rex', reference: 'vip', scores: SCORES });
  assert.throws(() => evaluateCritic({ fighter: 'wiz', qcDir: dir, verdictFile, out }), /fighter "rex" does not match "wiz"/);
});

test('Gemini critic child receives only its allowed dotenv keys and no inherited OpenAI key', (t) => {
  const dir = tempDir(t);
  const runner = path.join(dir, 'bin', 'uv');
  const envFile = path.join(dir, '.env');
  const critic = path.join(ROOT, 'tools', 'qc', 'critic.js');
  writeFile(path.join(dir, 'wiz_walk_fwd_1x.mp4'), '');
  writeFile(envFile, 'GEMINI_API_KEY=fixture\nOPENAI_API_KEY=fixture\nFF_TEST_EXTRA=fixture\n');
  writeFile(runner, `#!${process.execPath}
    const assert = require('node:assert/strict');
    assert.equal(process.env.GEMINI_API_KEY, 'fixture');
    assert.equal(process.env.OPENAI_API_KEY, undefined);
    assert.equal(process.env.FF_TEST_EXTRA, undefined);
    const out = process.argv[process.argv.indexOf('--out') + 1];
    require('node:fs').writeFileSync(out, ${JSON.stringify(JSON.stringify({ fighter: 'wiz', scores: SCORES }))});
  `, { mode: 0o755 });

  const env = { ...process.env, OPENAI_API_KEY: 'inherited-fixture', PATH: `${path.dirname(runner)}${path.delimiter}${process.env.PATH}` };
  delete env.GEMINI_API_KEY;
  delete env.FF_TEST_EXTRA;
  const result = spawnSync(process.execPath, [critic, 'wiz', '--mode', 'api', '--qc-dir', dir, '--env-file', envFile], {
    encoding: 'utf8', env
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readJson(path.join(dir, 'critic_verdict.json')).verdict, 'PASS');
});

test('a successful runner exit without a fresh review response cannot reuse an old API approval', (t) => {
  const dir = tempDir(t);
  const runner = path.join(dir, 'bin', 'uv');
  const critic = path.join(ROOT, 'tools', 'qc', 'critic.js');
  writeFile(path.join(dir, 'wiz_walk_fwd_1x.mp4'), '');
  const earlierManifest = { reference: 'vip', reviewEvidence: 'a'.repeat(64) };
  writeJson(path.join(dir, 'critic-manifest.json'), earlierManifest);
  writeJson(path.join(dir, 'critic_raw_response.json'), { fighter: 'wiz', reference: 'rex', verdict: 'PASS', scores: SCORES });
  writeFile(runner, `#!${process.execPath}\nprocess.exit(0);\n`, { mode: 0o755 });

  const result = spawnSync(process.execPath, [critic, 'wiz', '--mode', 'api', '--qc-dir', dir], {
    encoding: 'utf8', env: { ...process.env, GEMINI_API_KEY: 'fixture', PATH: `${path.dirname(runner)}${path.delimiter}${process.env.PATH}` }
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /without writing a new review response/);
  assert.equal(fs.existsSync(path.join(dir, 'critic_verdict.json')), false);
  assert.deepEqual(readJson(path.join(dir, 'critic-manifest.json')), earlierManifest);
});

test('overlapping API reviews approve only the manifest each worker actually read', async (t) => {
  const dir = tempDir(t);
  const runner = path.join(dir, 'bin', 'uv');
  const critic = path.join(ROOT, 'tools', 'qc', 'critic.js');
  captureFixture(dir);
  writeFile(runner, `#!${process.execPath}
    const fs = require('node:fs');
    const arg = name => process.argv[process.argv.indexOf(name) + 1];
    if (arg('--model') === 'first') {
      fs.writeSync(1, 'Waiting to read manifest\\n');
      fs.readFileSync(0);
    }
    const packet = JSON.parse(fs.readFileSync(arg('--manifest'), 'utf8'));
    const notes = JSON.stringify([packet.threshold, packet.telemetrySummary.metrics.marker, packet.reviewEvidence]);
    fs.writeFileSync(arg('--out'), JSON.stringify({ fighter: packet.fighter, scores: ${JSON.stringify(SCORES)}, notes }));
  `, { mode: 0o755 });
  const env = { ...process.env, GEMINI_API_KEY: 'fixture', PATH: `${path.dirname(runner)}${path.delimiter}${process.env.PATH}` };
  const reviewArgs = (name, threshold) => {
    const telemetry = path.join(dir, `${name}-telemetry.json`);
    const out = path.join(dir, `${name}-verdict.json`);
    writeJson(telemetry, { move: 'jab', metrics: { marker: name } });
    return { out, args: [critic, 'wiz', '--mode', 'api', '--ref', 'vip', '--qc-dir', dir,
      '--out', out, '--telemetry', telemetry, '--threshold', String(threshold), '--model', name] };
  };
  const reviewedFirst = reviewArgs('first', 4);
  const reviewedSecond = reviewArgs('second', 5);
  const first = spawn(process.execPath, reviewedFirst.args, { env });
  const firstExit = once(first, 'close');
  let firstStderr = '';
  first.stderr.on('data', data => { firstStderr += data; });
  try {
    const [ready] = await Promise.race([
      once(first.stdout, 'data', { signal: AbortSignal.timeout(5000) }),
      firstExit.then(([status]) => { throw Error(`First critic exited ${status} before the worker was ready: ${firstStderr}`); })
    ]);
    assert.equal(ready.toString(), 'Waiting to read manifest\n');
    const second = spawnSync(process.execPath, reviewedSecond.args, { encoding: 'utf8', env, timeout: 5000 });
    assert.equal(second.status, 0, second.stderr || second.error?.message);
  } finally {
    first.stdin.end();
    await firstExit;
  }

  assert.equal((await firstExit)[0], 0, firstStderr);
  const firstVerdict = readJson(reviewedFirst.out);
  const secondVerdict = readJson(reviewedSecond.out);
  assert.deepEqual([firstVerdict.verdict, secondVerdict.verdict], ['PASS', 'PASS']);
  assert.notEqual(firstVerdict.reviewEvidence, secondVerdict.reviewEvidence);
  assert.deepEqual(JSON.parse(firstVerdict.notes), [4, 'first', firstVerdict.reviewEvidence]);
  assert.deepEqual(JSON.parse(secondVerdict.notes), [5, 'second', secondVerdict.reviewEvidence]);
  assert.equal(readJson(path.join(dir, 'critic-manifest.json')).reviewEvidence, firstVerdict.reviewEvidence);
  assert.equal(readJson(path.join(dir, 'critic_raw_response.json')).notes, firstVerdict.notes);
});

test('overlapping API publications leave a coherent public review packet', async (t) => {
  const dir = tempDir(t);
  const runner = path.join(dir, 'bin', 'uv');
  const critic = path.join(ROOT, 'tools', 'qc', 'critic.js');
  const preload = path.join(dir, 'pause-publication.js');
  const manifestPath = path.join(dir, 'critic-manifest.json');
  captureFixture(dir);
  writeFile(runner, `#!${process.execPath}
    const fs = require('node:fs');
    const arg = name => process.argv[process.argv.indexOf(name) + 1];
    const packet = JSON.parse(fs.readFileSync(arg('--manifest'), 'utf8'));
    fs.writeFileSync(arg('--out'), JSON.stringify({ scores: ${JSON.stringify(SCORES)}, notes: packet.reviewEvidence }));
  `, { mode: 0o755 });
  writeFile(preload, `
    const fs = require('node:fs');
    const rename = fs.renameSync;
    fs.renameSync = (source, destination) => {
      rename(source, destination);
      if (destination !== ${JSON.stringify(manifestPath)}) return;
      fs.writeSync(1, 'Replaced public manifest\\n');
      if (process.env.FF_TEST_PUBLISHER === 'first') fs.readFileSync(0);
    };
    const wait = Atomics.wait;
    let waiting = false;
    Atomics.wait = (...args) => {
      if (!waiting) fs.writeSync(1, 'Waiting to publish\\n');
      waiting = true;
      return wait(...args);
    };
  `);
  const start = (name, threshold) => {
    const env = { ...process.env, GEMINI_API_KEY: 'fixture', FF_TEST_PUBLISHER: name,
      PATH: `${path.dirname(runner)}${path.delimiter}${process.env.PATH}` };
    const child = spawn(process.execPath, ['--require', preload, critic, 'wiz', '--mode', 'api', '--ref', 'vip',
      '--qc-dir', dir, '--threshold', String(threshold)], { env });
    let stderr = '';
    child.stderr.on('data', data => { stderr += data; });
    const done = once(child, 'close').then(([status]) => {
      assert.equal(status, 0, stderr);
    });
    const ready = Promise.race([
      once(child.stdout, 'data', { signal: AbortSignal.timeout(5000) }).then(([message]) => message.toString()),
      done.then(() => { throw Error(`${name} critic exited before reaching publication`); })
    ]);
    return { child, done, ready };
  };

  const first = start('first', 4);
  let second;
  try {
    assert.equal(await first.ready, 'Replaced public manifest\n');
    second = start('second', 5);
    const secondState = await second.ready;
    // Complete the competing publication if it could reach the public files before the first released them.
    if (secondState.startsWith('Replaced public manifest')) await second.done;
    else assert.equal(secondState, 'Waiting to publish\n');
  } finally {
    first.child.stdin.end();
    await Promise.all([first.done, second?.done]);
  }

  const manifest = readJson(manifestPath);
  const raw = readJson(path.join(dir, 'critic_raw_response.json'));
  const verdict = readJson(path.join(dir, 'critic_verdict.json'));
  assert.equal(manifest.reviewEvidence, raw.notes);
  assert.equal(manifest.reviewEvidence, verdict.reviewEvidence);
  assert.equal(manifest.threshold, verdict.threshold);
  assert.equal(verdict.threshold, 5);
});

function loopFixture(t, {
  issue = 'Head arc pop', assertions = {}, captureExit = '', telemetryPass = true, staleTelemetry = false, criticChange = false
} = {}) {
  const root = tempDir(t);
  const qcDir = path.join(root, 'qc');
  const verdictFile = path.join(root, 'verdict.json');
  const captureLog = path.join(root, 'capture.json');
  const telemetryLog = path.join(root, 'telemetry.json');
  const criticLog = path.join(root, 'critic.json');
  const fakeBin = path.join(root, 'bin');
  writeFile(path.join(root, 'test', 'animation.html'), '');
  writeFile(path.join(root, 'src', 'page.html'), '');
  writeFile(path.join(root, 'tools', 'qc', 'capture.js'), `
    const fs = require('node:fs');
    const path = require('node:path');
    const args = process.argv.slice(2);
    fs.writeFileSync(${JSON.stringify(captureLog)}, JSON.stringify(args));
    ${captureExit}
    const out = args[args.indexOf('--out-dir') + 1];
    const ref = args[args.indexOf('--ref') + 1];
    const moves = {};
    for (const move of args[args.indexOf('--moves') + 1].split(',')) {
      for (const speed of ['1x', '025x']) {
        fs.writeFileSync(path.join(out, [args[0], move, speed].join('_') + '.mp4'), 'new capture');
      }
      moves[move] = { fighter: args[0], ref, move, ticks: [{ tick: 0 }] };
      fs.writeFileSync(path.join(out, [args[0], move, 'meta'].join('_') + '.json'), JSON.stringify(moves[move]));
    }
    fs.writeFileSync(path.join(out, 'capture_meta.json'), JSON.stringify({ fighter: args[0], ref, moves }));
  `);
  writeFile(path.join(fakeBin, 'uv'), `#!${process.execPath}
    const fs = require('node:fs');
    const path = require('node:path');
    const { createHash } = require('node:crypto');
    const args = process.argv.slice(2);
    const out = args[args.indexOf('--out') + 1];
    if (args.includes('--manifest')) {
      fs.writeFileSync(${JSON.stringify(criticLog)}, JSON.stringify(args));
      if (${criticChange}) fs.appendFileSync(${JSON.stringify(path.join(qcDir, 'wiz_walk_fwd_meta.json'))}, ' ');
      fs.writeFileSync(out, JSON.stringify({ fighter: 'wiz', verdict: 'PASS', scores: ${JSON.stringify(SCORES)} }));
    } else {
      fs.writeFileSync(${JSON.stringify(telemetryLog)}, JSON.stringify(args));
      const assertions = { ...${JSON.stringify(POSE_PASS)}, hip_y_smooth_pass: ${telemetryPass}, all_pass: ${telemetryPass} };
      if (args.includes('--strict-visual')) {
        assertions.chroma_green_clean_pass = true;
        assertions.palette_flicker_pass = true;
      }
      const sha256 = (name) => createHash('sha256').update(fs.readFileSync(path.join(path.dirname(out), name))).digest('hex');
      const moves = {};
      for (const move of args[args.indexOf('--moves') + 1].split(',')) {
        const stem = 'wiz_' + move;
        moves[move] = { move, frameCount: 1, assertions, flaggedTicks: [], captureEvidence: {
          videoSha256: ${staleTelemetry} ? '0'.repeat(64) : sha256(stem + '_1x.mp4'),
          sidecarSha256: sha256(stem + '_meta.json')
        } };
      }
      fs.writeFileSync(out, JSON.stringify({ assertions, flaggedTicks: [], moves }));
      process.exitCode = ${telemetryPass ? 0 : 2};
    }
  `, { mode: 0o755 });
  writeFile(path.join(root, 'tools', 'pack-fighter.js'), 'exports.pack = () => {};');
  writeFile(path.join(root, 'tools', 'repair-frame.js'), `
    exports.repairFrame = () => {
      const jobs = ['walk', 'guard'].map((move, index) => ({
        move, tick: [2, 6][index], poseId: move + '_02', rawOutputPath: ${JSON.stringify(path.join(root, 'prior.png'))}
      }));
      return { jobs, jobsCount: jobs.length };
    };
  `);
  writeFile(path.join(qcDir, 'wiz_walk_fwd_1x.mp4'), '');
  writeJson(path.join(qcDir, 'capture_meta.json'), { fighter: 'wiz', moves: { walk_back: {} } });
  writeJson(path.join(qcDir, 'pose_telemetry.json'), { assertions, moves: { retreat: {}, idle: {} } });
  writeJson(verdictFile, {
    fighter: 'wiz', scores: SCORES,
    flaggedTicks: [
      { move: 'walk', tick: 2, pose: 'walk_02', issue },
      { move: 'walk_stop', poseMove: 'guard', tick: 6, pose: 'guard_02', issue: 'Head arc pop' }
    ]
  });

  const run = (...flags) => spawnSync(process.execPath, [
    REPAIR_LOOP, 'wiz', '--root', root, '--qc-dir', qcDir, '--verdict-file', verdictFile,
    '--strict-pass', '--max-iters', '1', ...flags
  ], { encoding: 'utf8', env: { ...process.env, GEMINI_API_KEY: 'fixture', PATH: `${fakeBin}${path.delimiter}${process.env.PATH}` } });
  return { run, root, qcDir, verdictFile, captureLog, telemetryLog, criticLog };
}

test('a timed-out repair review can only publish offline while its capture and telemetry pass', (t) => {
  const fixture = loopFixture(t);
  writeJson(fixture.verdictFile, { ...readJson(fixture.verdictFile), threshold: 5 });
  const claim = path.join(fixture.qcDir, `.critic-publish-${process.pid}-held`);
  fs.mkdirSync(claim);
  const timeout = fixture.run('--mode', 'api');
  fs.rmdirSync(claim);
  assert.equal(timeout.status, 1);
  assert.match(timeout.stderr, /Timed out waiting to publish critic evidence/);
  const pending = fs.readdirSync(fixture.qcDir).find(name => name.endsWith('.pending-review.json'));
  assert.ok(pending, 'The timed-out API review must be retained as a pending envelope');
  const pendingPath = path.join(fixture.qcDir, pending);
  const saved = readJson(pendingPath);
  assert.equal(saved.status, 'AWAITING_PUBLICATION');
  assert.equal('scores' in saved, false);
  assert.equal('verdict' in saved, false);
  const out = path.join(fixture.qcDir, 'critic_verdict.json');
  assert.equal(fs.existsSync(out), false);

  const recover = () => spawnSync(process.execPath, [path.join(ROOT, 'tools', 'qc', 'critic.js'),
    'wiz', '--qc-dir', fixture.qcDir, '--verdict-file', pendingPath], {
    encoding: 'utf8', env: { ...process.env, GEMINI_API_KEY: '', GOOGLE_API_KEY: '' }
  });
  const telemetryPath = path.join(fixture.qcDir, 'pose_telemetry.json');
  const originalTelemetry = fs.readFileSync(telemetryPath);
  const telemetry = JSON.parse(originalTelemetry);
  telemetry.moves.walk_fwd.captureEvidence.videoSha256 = '0'.repeat(64);
  writeJson(telemetryPath, telemetry);
  const staleTelemetry = recover();
  assert.equal(staleTelemetry.status, 1);
  assert.match(staleTelemetry.stderr, /Pose telemetry for walk_fwd must match the current clip and tick sidecar/);
  assert.equal(fs.existsSync(out), false);

  const video = path.join(fixture.qcDir, 'wiz_walk_fwd_1x.mp4');
  const originalVideo = fs.readFileSync(video);
  const videoTimes = fs.statSync(video);
  fs.appendFileSync(video, 'updated capture');
  telemetry.moves.walk_fwd.captureEvidence.videoSha256 = sha256File(video);
  writeJson(telemetryPath, telemetry);
  const changedCapture = recover();
  assert.equal(changedCapture.status, 1);
  assert.match(changedCapture.stderr, /QC capture evidence changed during video review/);
  assert.equal(fs.existsSync(out), false);

  fs.writeFileSync(video, originalVideo);
  fs.utimesSync(video, videoTimes.atime, videoTimes.mtime);
  fs.writeFileSync(telemetryPath, originalTelemetry);
  const valid = recover();
  assert.equal(valid.status, 0, valid.stderr);
  const verdict = readJson(out);
  assert.equal(verdict.verdict, 'PASS');
  assert.equal(verdict.reviewSource, 'api');
  assert.equal(verdict.threshold, 5);
  assert.equal(verdict.reviewEvidence, saved.manifest.reviewEvidence);
});

test('repair iterations recapture affected siblings and keep strict visual telemetry active', async (t) => {
  const scenarios = [
    { name: 'explicit strict visual request', flags: ['--strict-visual'], strict: true },
    { name: 'existing visual assertions', assertions: { chroma_green_clean_pass: false }, strict: true },
    { name: 'verdict reports palette flicker', issue: 'Palette flicker on contact', strict: true },
    { name: 'verdict reports a biomechanical defect only', strict: false }
  ];
  for (const scenario of scenarios) {
    await t.test(scenario.name, (t) => {
      const fixture = loopFixture(t, scenario);
      const result = fixture.run('--mode', 'api', ...(scenario.flags ?? []));
      assert.equal(result.status, 0, result.stderr);

      const captureArgs = readJson(fixture.captureLog);
      const telemetryArgs = readJson(fixture.telemetryLog);
      const expectedMoves = 'walk_fwd,walk_back,retreat,walk_stop,guard,idle';
      assert.equal(captureArgs[captureArgs.indexOf('--moves') + 1], expectedMoves);
      assert.equal(telemetryArgs[telemetryArgs.indexOf('--moves') + 1], expectedMoves);
      assert.equal(telemetryArgs.includes('--strict-visual'), scenario.strict);
    });
  }
});

test('repair capture failures surface the child exit status or signal and skip telemetry', (t) => {
  for (const [captureExit, diagnostic] of [
    ['console.error("broken capture"); process.exit(23);', /repair iteration 1 \(exit 23\):\nbroken capture/],
    ['process.kill(process.pid, "SIGTERM");', /repair iteration 1 \(signal SIGTERM\)/]
  ]) {
    const fixture = loopFixture(t, { captureExit });
    const result = fixture.run('--mode', 'api');
    assert.equal(result.status, 1);
    assert.match(result.stderr, diagnostic);
    assert.equal(fs.existsSync(fixture.telemetryLog), false);
  }
});

test('manifest repair ignores cached and mismatched replacement frames', (t) => {
  const fixture = loopFixture(t);
  const repairedDir = path.join(fixture.root, 'repaired');
  writeFile(path.join(fixture.root, 'prior.png'), 'cached output');
  writeFile(path.join(repairedDir, 'walk', 'walk_02_t4.png'), 'wrong source tick');
  writeFile(path.join(repairedDir, 'guard', 'guard_02.png'), 'missing source tick');

  const result = fixture.run('--repaired-dir', repairedDir);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /AWAITING_FRAMES/);
  const report = readJson(path.join(fixture.qcDir, 'repair_loop_report.json'));
  assert.equal(report.iterations[0].appliedCount, 0);
  assert.deepEqual(report.finalVerdict.flaggedTicks, readJson(fixture.verdictFile).flaggedTicks);
  assert.equal(fs.existsSync(fixture.captureLog), false);
});

test('a video PASS after repair cannot override failing pose telemetry', (t) => {
  const fixture = loopFixture(t, { telemetryPass: false });
  const result = fixture.run('--mode', 'api');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /AWAITING_REVIEW/);
  assert.equal(fs.existsSync(fixture.criticLog), true);
  const approved = readJson(path.join(fixture.qcDir, 'critic_raw_response.json'));
  const finalVerdict = readJson(path.join(fixture.qcDir, 'critic_verdict.json'));
  assert.equal(approved.verdict, 'PASS');
  assert.deepEqual(finalVerdict.scores, approved.scores);
  assert.equal(finalVerdict.verdict, 'FAIL');
  assert.deepEqual(finalVerdict.flaggedTicks, []);
});

test('API repair with positive stale telemetry preserves the earlier approval and stays pending', (t) => {
  const fixture = loopFixture(t, { staleTelemetry: true });
  const verdictFile = path.join(fixture.qcDir, 'critic_verdict.json');
  const prior = { verdict: 'PASS', reviewSource: 'imported', reviewEvidence: 'a'.repeat(64), scores: SCORES };
  writeJson(verdictFile, prior);

  const result = fixture.run('--mode', 'api');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /AWAITING_REVIEW/);
  const report = readJson(path.join(fixture.qcDir, 'repair_loop_report.json'));
  assert.match(report.reviewBlocker, /must match the current clip and tick sidecar/);
  assert.equal(report.finalVerdict, null);
  assert.deepEqual(readJson(verdictFile), prior);
});

test('a capture change while the API critic is reviewing keeps its approval unresolved', (t) => {
  const fixture = loopFixture(t, { criticChange: true });
  const result = fixture.run('--mode', 'api');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /capture evidence changed during video review/);
  assert.equal(fs.existsSync(path.join(fixture.qcDir, 'critic_verdict.json')), false);
});

test('skipped or stale captures leave the repair unresolved without invoking the video critic', (t) => {
  const skipped = loopFixture(t);
  const skippedResult = skipped.run('--mode', 'api', '--skip-capture');
  assert.equal(skippedResult.status, 1);
  assert.match(skippedResult.stderr, /AWAITING_REVIEW/);
  assert.equal(fs.existsSync(skipped.criticLog), false);
  assert.equal(readJson(path.join(skipped.qcDir, 'critic_verdict.json')).verdict, 'FAIL');

  const stale = loopFixture(t, { captureExit: 'process.exit(0);' });
  const staleResult = stale.run('--mode', 'api');
  assert.equal(staleResult.status, 1);
  assert.match(staleResult.stderr, /QC capture exited without updating .*_1x\.mp4/);
  assert.equal(fs.existsSync(stale.telemetryLog), false);
  assert.equal(fs.existsSync(stale.criticLog), false);
});

test('a failed manifest batch validation restores all applied PNG and move JSON writes', (t) => {
  const fixture = loopFixture(t);
  const moveDir = path.join(fixture.root, 'art', 'wiz', 'frames', 'walk');
  const moveJson = path.join(moveDir, 'move.json');
  const files = ['001.png', '002.png'];
  const repairedDir = path.join(fixture.root, 'repaired');
  writeFile(moveJson, 'original move');
  for (const file of files) {
    writeFile(path.join(moveDir, file), `original ${file}`);
    const index = files.indexOf(file);
    writeFile(path.join(repairedDir, 'walk', `walk_0${index + 1}_t${index}.png`), `repaired ${file}`);
  }
  writeFile(path.join(fixture.root, 'tools', 'repair-frame.js'), `
    const fs = require('node:fs');
    const path = require('node:path');
    const moveDir = ${JSON.stringify(moveDir)};
    const jobs = ${JSON.stringify(files)}.map((file, index) => ({
      move: 'walk', tick: index, poseId: 'walk_0' + (index + 1),
      targetPngPath: path.join(moveDir, file), rawOutputPath: path.join(moveDir, 'missing.png')
    }));
    exports.repairFrame = (options) => {
      if (!options.raw) return { jobs, jobsCount: jobs.length };
      fs.copyFileSync(options.raw, jobs[options.tick].targetPngPath);
      fs.writeFileSync(path.join(moveDir, 'move.json'), 'changed move');
    };
  `);

  const result = fixture.run('--repaired-dir', repairedDir);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Missing fighter manifest/);
  for (const file of files) {
    assert.equal(fs.readFileSync(path.join(moveDir, file), 'utf8'), `original ${file}`);
  }
  assert.equal(fs.readFileSync(moveJson, 'utf8'), 'original move');
  assert.equal(fs.existsSync(fixture.captureLog), false);
});
