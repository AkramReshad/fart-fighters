const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { writeFileAtomic } = require('../gen-common.js');
const { DEFAULT_MOVES } = require('../qc/capture.js');
const { captureTelemetryBlocker, evaluateCritic, normalizeVerdict, releaseMotionBlocker, releaseReviewBlocker, releaseTelemetryBlocker,
  reviewCapturedVerdict, snapshotReviewInputs } = require('../qc/critic.js');
const { isDigest } = require('../qc/motion-inputs.js');
const { ROSTER_ORIG5 } = require('../qc/roster.js');
const { evaluateFighterQuality } = require('./quality.js');
const { FACINGS, readFilm, motionReviewPacket, motionReviewBlocker } = require('./review-motion.js');
const { readJson, readVerdictFile, treeDigest } = require('./state.js');

const root = path.resolve(__dirname, '../..');
const threshold = 4;

function writeJson(file, value) {
  writeFileAtomic(file, `${JSON.stringify(value, null, 2)}\n`);
}

function blocked(stage, issue, details = {}) {
  return { status: 'blocked', message: issue, ...details, diagnostics: [{ stage, issue }] };
}

function commandIssue(error) {
  const output = String(error.stderr || error.stdout || '').trim();
  return output ? output.split('\n').slice(-5).join('\n') : error.message;
}

function frameDiagnostics(stage, flags, captureDir, fighter, facing) {
  return flags.map(flag => {
    const captureMove = flag.captureMove ?? flag.move;
    const stem = path.join(captureDir, `${fighter}_${captureMove}`);
    const media = DEFAULT_MOVES.includes(captureMove) ? {
      clip: `${stem}_1x.mp4`, sidecar: `${stem}_meta.json`
    } : {};
    return { ...flag, stage, facing, ...media };
  });
}

function telemetryFailure(telemetry, captureDir, fighter, facing, telemetryPath) {
  const diagnostics = frameDiagnostics('telemetry', telemetry.flaggedTicks ?? [], captureDir, fighter, facing);
  for (const [move, { assertions }] of Object.entries(telemetry.moves ?? {})) {
    for (const [check, passed] of Object.entries(assertions ?? {})) {
      if (check !== 'all_pass' && passed === false &&
          !diagnostics.some(flag => (flag.captureMove ?? flag.move) === move && flag.check === check)) {
        diagnostics.push({ stage: 'telemetry', move, check, facing, issue: `Rendered ${move} failed ${check}.` });
      }
    }
  }
  if (!diagnostics.length) diagnostics.push({ stage: 'telemetry', facing, issue: 'Strict rendered telemetry failed.' });
  return { status: 'failed', message: `Strict rendered telemetry failed facing ${facing}.`, evidence: telemetryPath, diagnostics };
}

function telemetryMatchesCapture(telemetry, inputs, fighter) {
  return typeof telemetry?.assertions?.all_pass === 'boolean' && DEFAULT_MOVES.every(move => {
    const stem = `${fighter}_${move}`;
    const report = telemetry.moves?.[move];
    const video = inputs.files.get(`${stem}_1x.mp4`);
    const sidecar = inputs.files.get(`${stem}_meta.json`);
    return report?.move === move && video && sidecar && Number.isSafeInteger(report.frameCount) &&
      report.frameCount === sidecar.json?.ticks?.length && report.captureEvidence?.videoSha256 === video.digest &&
      report.captureEvidence?.sidecarSha256 === sidecar.digest;
  });
}

function verifyCapture(directory, scope, sandboxDir, facing, telemetry = null) {
  const inputs = snapshotReviewInputs(directory, scope, telemetry);
  const capture = inputs.files.get('capture_meta.json')?.json;
  if (!inputs.fullCoverage || !inputs.captureProof?.complete || !isDigest(inputs.reviewEvidence) ||
      inputs.captureProof.facing !== facing || inputs.captureProof.wall !== null ||
      capture?.fighter !== scope.fighter || capture.ref !== scope.reference || capture.requireFullCoverage !== true) {
    throw Error(`Review requires all current built ${facing}-facing comparison takes.`);
  }
  const issue = releaseMotionBlocker(sandboxDir, scope.fighter, capture.moves?.guard, scope.reference);
  if (issue) throw Error(issue);
  return inputs;
}

function verifyPacket(directory, scope, sandboxDir, facing, telemetry) {
  const issue = releaseTelemetryBlocker(sandboxDir, scope.fighter, telemetry, scope.reference);
  if (issue) throw Error(issue);
  const inputs = verifyCapture(directory, scope, sandboxDir, facing, telemetry);
  const blocker = captureTelemetryBlocker(directory, scope, telemetry, { rootDir: sandboxDir }, inputs);
  if (blocker) throw Error(blocker);
  return { directory, inputs, telemetry };
}

async function generateTelemetry({ directory, scope, sandboxDir, facing, inputs, execute }) {
  const output = path.join(directory, 'pose_telemetry.json');
  let failedAssertions = false;
  try {
    await execute('uv', ['run', '--offline', '--no-project', '--python', '3.12', '--with', 'rtmlib', '--with', 'onnxruntime',
      '--with', 'numpy', 'python3', path.join(sandboxDir, 'tools/qc/pose_telemetry.py'), '--input', directory,
      '--out', output, '--cache-dir', path.join(root, 'artifacts', 'pose-cache'), '--strict-visual'], 900_000);
  } catch (error) {
    if (error.code !== 2) throw error;
    failedAssertions = true;
  }
  const telemetry = readJson(output);
  if (telemetry?.assertions?.all_pass !== !failedAssertions || !telemetryMatchesCapture(telemetry, inputs, scope.fighter) ||
      verifyCapture(directory, scope, sandboxDir, facing).captureProof.mediaSha256 !== inputs.captureProof.mediaSha256) {
    throw Error(`Pose telemetry did not produce a current strict ${facing}-facing report consistent with its exit status.`);
  }
  return { telemetry, output, failedAssertions };
}

async function reviewCandidate({ sandboxDir, attemptDir, fighter, reference, buildDigest, drawingDigest, plan,
  artDir = path.join(sandboxDir, 'art', fighter), verdictPath, runCommand }) {
  const scope = { fighter, reference, threshold };
  if (!isDigest(buildDigest) || !isDigest(drawingDigest) || !ROSTER_ORIG5.includes(reference) || fighter === reference ||
      !/^[a-z][a-z0-9]*$/.test(fighter || '') || !plan?.approvedConcept || !plan.modelSheet) {
    return blocked('review', 'Review requires the approved fighter drawings, current build, and a distinct original roster reference.');
  }
  const attempt = { schemaVersion: 1, ...scope, buildDigest, drawingDigest, attempt: path.basename(attemptDir) };
  const requestPath = path.join(attemptDir, 'review-request.json');
  const simulationQualityPath = path.join(attemptDir, 'simulation-quality.json');
  const motionQualityPath = path.join(attemptDir, 'packed-motion.txt');
  const video = path.join(attemptDir, 'fight-film.mp4');
  const proofPath = path.join(attemptDir, 'fight-film.json');
  const publishedVerdict = path.join(attemptDir, 'critic_verdict.json');
  const execute = (file, args, timeout) => runCommand(file, args, {
    cwd: sandboxDir, timeout, env: { PYTHONDONTWRITEBYTECODE: '1' }
  });
  const node = (script, args, timeout) => execute(process.execPath, [path.join(sandboxDir, script), ...args], timeout);
  let stage = 'simulation';
  try {
    const captured = readJson(requestPath);
    if (verdictPath && !captured) throw Error('Independent review requires a complete current review packet.');
    if (captured && !isDeepStrictEqual(captured.attempt, attempt)) throw Error('Review packet belongs to a different attempt.');
    const sourceDigest = treeDigest(artDir);
    if (!captured) {
      const quality = evaluateFighterQuality({ sandboxDir, fighter, reference, artDir });
      writeJson(simulationQualityPath, quality);
      if (quality.status !== 'passed') {
        return { ...quality, message: 'Registered source or packed combat validation failed.', evidence: simulationQualityPath };
      }
      stage = 'packed-motion';
      const result = await node('scripts/browser-use/motion.js', [fighter, '--all-gates', '--built'], 480_000);
      writeFileAtomic(motionQualityPath, result.stdout);
    }

    const captures = {};
    for (const facing of FACINGS) {
      const directory = path.join(attemptDir, `capture-${facing}`);
      if (!captured) {
        stage = 'capture';
        await node('scripts/browser-use/qc.js', [fighter, '--ref', reference, '--capture', '--root', sandboxDir,
          '--out-dir', directory, ...(facing === 'left' ? ['--left'] : [])], 600_000);
        const inputs = verifyCapture(directory, scope, sandboxDir, facing);
        if (inputs.captureFailures.length) {
          return { status: 'failed', message: `Rendered model continuity failed facing ${facing}.`,
            evidence: inputs.captureMetaPath, diagnostics: frameDiagnostics('model-continuity', inputs.captureFailures, directory, fighter, facing) };
        }
        stage = 'telemetry';
        const { telemetry, output, failedAssertions } = await generateTelemetry({ directory, scope, sandboxDir, facing, inputs, execute });
        if (failedAssertions) return telemetryFailure(telemetry, directory, fighter, facing, output);
      }
      stage = 'telemetry';
      captures[facing] = verifyPacket(directory, scope, sandboxDir, facing, readJson(path.join(directory, 'pose_telemetry.json')));
    }

    stage = 'fight-film';
    if (!captured) {
      const result = await node('scripts/browser-use/fighter-showcase.js', ['--root', sandboxDir, '--fighter', fighter,
        '--opponent', reference, '--out', video], 480_000);
      writeJson(proofPath, JSON.parse(result.stdout));
    }
    const film = readFilm(video, proofPath, scope);

    stage = 'critic';
    const { right, left } = captures;
    const manifests = Object.fromEntries(FACINGS.map(facing => {
      const { directory, inputs } = captures[facing];
      const file = path.join(directory, 'critic-manifest.json');
      if (!captured) evaluateCritic({ fighter, ref: reference, threshold, rootDir: sandboxDir, qcDir: directory });
      const manifest = readJson(file);
      if (manifest?.reviewEvidence !== inputs.reviewEvidence) throw Error(`Critic manifest does not match the ${facing}-facing captures.`);
      return [facing, { file, manifest }];
    }));
    const { file: manifestPath, manifest } = manifests.right;
    const motionReview = motionReviewPacket({ scope: attempt, sourceDir: artDir, sourceDigest, film, captures });
    const request = { attempt, manifestPath, leftManifestPath: manifests.left.file, simulationQualityPath, motionQualityPath,
      reviewEvidence: manifest.reviewEvidence, motionReview, approvedConcept: plan.approvedConcept, modelSheet: plan.modelSheet,
      specialReviews: Object.fromEntries(FACINGS.map(facing => [facing,
        manifests[facing].manifest.telemetrySummary?.specialWarnings ?? []])) };
    if (!captured) writeJson(requestPath, request);
    else if (!isDeepStrictEqual(captured, request)) {
      throw Error('Review evidence changed. Start a fresh review attempt.');
    }

    const waiting = { awaitingVerdict: true, evidence: requestPath, manifestPath, requestPath };
    if (!verdictPath) return blocked('critic', 'Independent drawing and gameplay review is pending.', waiting);
    let raw;
    try {
      raw = JSON.parse(readVerdictFile(verdictPath).toString('utf8'));
    } catch (error) {
      return blocked('critic', `Independent response could not be read. ${error.message}`, waiting);
    }
    if (raw?.fighter !== fighter || raw.reference !== reference || raw.reviewEvidence !== request.reviewEvidence ||
        !['PASS', 'FAIL'].includes(raw.verdict) || !Array.isArray(raw.flaggedTicks)) {
      return blocked('critic', 'Independent response must identify this fighter, reference and current critic evidence.', waiting);
    }
    const motionIssue = motionReviewBlocker(raw.motionReview, motionReview);
    if (motionIssue) return blocked('critic', motionIssue, waiting);
    let verdict;
    try {
      verdict = normalizeVerdict(raw, { ...scope, reviewSource: 'imported' });
    } catch (error) {
      return blocked('critic', error.message, waiting);
    }
    if (verdict.verdict === 'FAIL' || raw.motionReview.verdict === 'FAIL') {
      const diagnostics = frameDiagnostics('critic', verdict.flaggedTicks, right.directory, fighter, 'right');
      diagnostics.push(...raw.motionReview.findings.map(flag => ({ stage: 'hand-drawn-motion', ...flag })));
      if (!diagnostics.length) diagnostics.push({ stage: 'critic', issue: verdict.notes ?? 'Independent critic scored below threshold.', scores: verdict.scores });
      writeJson(publishedVerdict, { ...verdict, verdict: 'FAIL', motionReview: raw.motionReview });
      return { status: 'failed', message: 'Independent review rejected the animation.', evidence: publishedVerdict, diagnostics };
    }
    const criticIssue = reviewCapturedVerdict(right.directory, verdict, right.telemetry, { rootDir: sandboxDir }, right.inputs) ??
      releaseReviewBlocker(sandboxDir, verdict, right.telemetry, fighter);
    if (criticIssue) return blocked('critic', criticIssue, waiting);
    let leftVerdict;
    try {
      leftVerdict = normalizeVerdict({ ...raw, specialReview: raw.leftSpecialReview, reviewEvidence: left.inputs.reviewEvidence },
        { ...scope, reviewSource: 'imported' });
    } catch (error) {
      return blocked('critic', error.message, waiting);
    }
    const leftIssue = reviewCapturedVerdict(left.directory, leftVerdict, left.telemetry, { rootDir: sandboxDir }, left.inputs);
    if (leftIssue) return blocked('critic', `Left-facing captures. ${leftIssue}`, waiting);
    if (treeDigest(artDir) !== sourceDigest) throw Error('Registered drawings changed during independent review.');
    writeJson(publishedVerdict, { ...verdict, leftCaptureEvidence: leftVerdict.reviewEvidence,
      leftSpecialReview: leftVerdict.specialReview, motionReview: raw.motionReview });
    return { status: 'passed', diagnostics: [], evidence: publishedVerdict, simulationQualityPath, motionQualityPath,
      manifestPath, requestPath, verdictPath: publishedVerdict, reviewEvidence: motionReview.evidence };
  } catch (error) {
    return blocked(stage, commandIssue(error));
  }
}

module.exports = { reviewCandidate };
