const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { reviewCandidate } = require('../tools/factory/review.js');
const { productionPlan } = require('../tools/factory/spec.js');
const { DEFAULT_MOVES, SOLE_MASK_MOVES, SOLE_MASK_FORMAT } = require('../tools/qc/capture.js');
const { evaluateCritic } = require('../tools/qc/critic.js');
const { digest, readMotionInputs, REVIEW_MEDIA } = require('../tools/qc/motion-inputs.js');

const ROOT = path.resolve(__dirname, '..');
const FIGHTER = 'pin';
const REFERENCE = 'rex';
const FORMER_SCORES = {
  foot_lock: 4, leg_alternation: 4, hip_head_arc: 4,
  volume_consistency: 5, silhouette_readability: 4, weight_vs_reference: 4
};
const CHECKS = {
  all_pass: true, ankle_stance_lock_pass: true, hip_y_smooth_pass: true, stride_alternation_pass: true,
  head_scale_stable_pass: true, chroma_green_clean_pass: true, palette_flicker_pass: true,
  capture_coverage_pass: true
};
const FIGHT_SHOTS = ['travel', 'cross', 'jab-chain', 'low', 'jump-punch', 'jump-kick', 'whiff-retry',
  'interruption', 'sn', 'ss', 'sd', 'sb', 'sx'];

function writeJson(file, data) {
  const bytes = JSON.stringify(data);
  fs.writeFileSync(file, bytes);
  return digest(bytes);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function captureTransport(directory, outro) {
  const facing = path.basename(directory).slice('capture-'.length);
  const motionInputs = readMotionInputs(ROOT, FIGHTER, REFERENCE);
  const recorded = readJson(path.join(ROOT, 'artifacts', 'qc', FIGHTER, 'pose_telemetry.json'));
  const identity = { atlasGeneration: motionInputs.candidate.atlasGeneration, captureMode: 'built',
    facing, wall: null, motionInputs };
  const modelContinuity = { schemaVersion: 1, fighter: FIGHTER, checks: 2, metrics: { maxScaleRatio: 1.03 }, failures: [] };
  const capture = { schemaVersion: 1, fighter: FIGHTER, ref: REFERENCE, requireFullCoverage: true, moves: {} };
  const telemetry = { assertions: { ...CHECKS, model_continuity_pass: true }, flaggedTicks: [], moves: {} };
  const soleMask = Buffer.alloc(800, 0x80).toString('base64');
  fs.mkdirSync(directory, { recursive: true });

  for (const move of DEFAULT_MOVES) {
    const stem = path.join(directory, `${FIGHTER}_${move}`);
    const guard = move === 'guard';
    const soles = SOLE_MASK_MOVES.has(move);
    const { schemaVersion, side, frameCount, detectedFrames, detectionRate, medianBboxHeight, metrics, ticks } = recorded.moves[move];
    const reviewMedia = Object.fromEntries(Object.entries(REVIEW_MEDIA).map(([key, suffix]) => {
      const bytes = `${facing}/${move}${suffix}${outro ?? ''}`;
      fs.writeFileSync(stem + suffix, bytes);
      return [key, digest(bytes)];
    }));
    const model = guard ? { modelContinuity } : {};
    const sidecar = { fighter: FIGHTER, ref: REFERENCE, move, ...identity, reviewMedia, ...model,
      ...(soles && { soleMaskFormat: SOLE_MASK_FORMAT }),
      ticks: Array.from({ length: frameCount }, (_, tick) => {
        const grounded = soles && tick < metrics.sole_mask_grounded_samples;
        return { tick, grounded, ...(grounded && { soleMask }) };
      }) };
    capture.moves[move] = sidecar;
    const sidecarSha256 = writeJson(stem + '_meta.json', sidecar);
    telemetry.moves[move] = { move, ...identity, reviewMedia, ...model, flaggedTicks: [],
      schemaVersion, side, frameCount, detectedFrames, detectionRate, medianBboxHeight, metrics, ticks,
      captureEvidence: { videoSha256: reviewMedia.videoSha256, sidecarSha256 },
      assertions: { ...CHECKS, ...(guard && { model_continuity_pass: true }) },
      ...(soles && { soleMaskFormat: SOLE_MASK_FORMAT }) };
  }
  writeJson(path.join(directory, 'capture_meta.json'), capture);
  return { ...telemetry.moves[recorded.move], ...telemetry };
}

function completeMotionResponse(packet) {
  return {
    schemaVersion: 1, reviewer: 'Independent fixture reviewer', evidence: packet.evidence, verdict: 'PASS', findings: [],
    checks: Object.fromEntries(Object.keys(packet.checks).map(key => [key, true])),
    takes: Object.fromEntries(Object.entries(packet.takes).map(([facing, takes]) => [facing,
      Object.fromEntries(Object.keys(takes).map(move => [move, {
        videoTick: 1, observation: `Checked full-body silhouettes through ${facing} ${move} at the first transition.`
      }]))])),
    chapters: Object.fromEntries(packet.film.chapters.map(chapter => [chapter.id, {
      videoTick: chapter.actionTick, observation: `Checked input and recovery against the reference for ${chapter.id}.`
    }]))
  };
}

test('release rejects an old scores-only pass and requires current independent motion evidence for both facings', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-factory-motion-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const imagePath = path.join(ROOT, 'art', FIGHTER, 'frames', 'guard', '001.png');
  const brief = { schemaVersion: 1, id: FIGHTER, prompt: 'Pinto motion-review transport fixture.' };
  const plan = productionPlan(brief, {
    imagePath, sha256: digest(fs.readFileSync(imagePath)), variantId: 'concept-1',
    framesDir: path.join(ROOT, 'art', FIGHTER, 'frames')
  });
  const options = { sandboxDir: ROOT, attemptDir: dir, fighter: FIGHTER, reference: REFERENCE, brief, plan,
    buildDigest: digest('fixture built game'), drawingDigest: digest('fixture approved drawings') };

  // Substitute only the browser, external telemetry, and video tools. The review gate checks their publications.
  const telemetryReports = new Map();
  const pending = await reviewCandidate({ ...options, runCommand: async (_file, args) => {
    const script = path.basename(args[0]);
    if (script === 'motion.js') return { stdout: 'Packed motion gates passed.' };
    if (script === 'qc.js') {
      const target = args[args.indexOf('--out-dir') + 1];
      assert.equal(args.includes('--left'), target.endsWith('-left'));
      telemetryReports.set(target, captureTransport(target));
      return { stdout: '' };
    }
    if (args.includes('--input')) {
      const target = args[args.indexOf('--input') + 1];
      writeJson(args[args.indexOf('--out') + 1], telemetryReports.get(target));
      return { stdout: '' };
    }
    assert.equal(script, 'fighter-showcase.js');
    const film = Buffer.from('0000ftyp-motion-test-transport');
    fs.writeFileSync(args[args.indexOf('--out') + 1], film);
    const chapters = ['right', 'left'].flatMap(facing => FIGHT_SHOTS.map(shot => `${facing}/${shot}`))
      .map((id, index) => {
        const start = index * 5;
        return { id, start, end: start + 5, actionTick: start, interruptTick: start + 1,
          recoveryTick: start + 2, retryTick: start + 3 };
      });
    return { stdout: JSON.stringify({ fighter: FIGHTER, opponent: REFERENCE, fps: 60,
      width: 1280, height: 720, chapters, total: chapters.length * 5, videoSha256: digest(film) }) };
  } });
  assert.equal(pending.awaitingVerdict, true, JSON.stringify(pending));

  const request = readJson(pending.requestPath);
  const verdictPath = path.join(dir, 'response.json');
  const published = path.join(dir, 'critic_verdict.json');
  const scoredPass = { fighter: FIGHTER, reference: REFERENCE, verdict: 'PASS',
    scores: FORMER_SCORES, flaggedTicks: [], reviewEvidence: request.reviewEvidence };
  const run = async response => {
    writeJson(verdictPath, response);
    return reviewCandidate({ ...options, verdictPath, runCommand: () => assert.fail('Review must reuse the current packet') });
  };

  const scoresOnly = await run(scoredPass);
  assert.equal(scoresOnly.awaitingVerdict, true);
  assert.match(scoresOnly.message, /independent animation review must identify the current drawings/);
  assert.equal(fs.existsSync(published), false);

  const motionReview = completeMotionResponse(request.motionReview);
  const anonymous = await run({ ...scoredPass, motionReview: { ...motionReview, reviewer: ' ' } });
  assert.match(anonymous.message, /must name the reviewer/);
  assert.equal(fs.existsSync(published), false);

  const noLeft = structuredClone(motionReview);
  delete noLeft.takes.left;
  const oneFacing = await run({ ...scoredPass, motionReview: noLeft });
  assert.match(oneFacing.message, /comparison takes in both facings/);
  assert.equal(fs.existsSync(published), false);

  const stale = await run({ ...scoredPass, motionReview: { ...motionReview, evidence: digest('other motion packet') } });
  assert.equal(stale.awaitingVerdict, true);
  assert.match(stale.message, /must identify the current drawings, comparison captures and fight film/);
  assert.equal(fs.existsSync(published), false);

  const finding = { take: 'left/jab', videoTick: 1, issue: 'The hand separates from the wrist on impact.' };
  const defect = await run({ ...scoredPass, motionReview: { ...motionReview, verdict: 'FAIL', findings: [finding] } });
  assert.equal(defect.status, 'failed');
  assert.deepEqual(defect.diagnostics, [{ stage: 'hand-drawn-motion', ...finding }]);
  assert.equal(readJson(published).verdict, 'FAIL');

  const approved = await run({ ...scoredPass, motionReview });
  assert.equal(approved.status, 'passed', JSON.stringify(approved));
  const report = readJson(published);
  assert.deepEqual(report.motionReview, motionReview);
  assert.notEqual(report.leftCaptureEvidence, report.reviewEvidence);

  const leftDir = path.join(dir, 'capture-left');
  const revised = captureTransport(leftDir, ':new recording');
  writeJson(path.join(leftDir, 'pose_telemetry.json'), revised);
  evaluateCritic({ fighter: FIGHTER, ref: REFERENCE, rootDir: ROOT, qcDir: leftDir });
  const replaced = await run({ ...scoredPass, motionReview });
  assert.equal(replaced.status, 'blocked');
  assert.match(replaced.message, /Review evidence changed/);
  assert.deepEqual(readJson(published), report);
});
