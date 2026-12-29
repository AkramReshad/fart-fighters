const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { writeFileAtomic } = require('../gen-common.js');
const { maybeLoadEnv } = require('../load-env.js');
const { DEFAULT_MOVES } = require('../qc/capture.js');
const { isDigest } = require('../qc/motion-inputs.js');
const { ROSTER_ORIG5 } = require('../qc/roster.js');
const { releaseMotionBlocker, releaseReviewBlocker, releaseTelemetryBlocker, snapshotReviewInputs } = require('../qc/critic.js');

const root = path.resolve(__dirname, '../..');
const threshold = 4;
const remoteKeys = ['GEMINI_API_KEY', 'GOOGLE_API_KEY'];

function readJson(file) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

function blocked(stage, issue, details = {}) {
  return { status: 'blocked', message: issue, ...(details.manifestPath && { evidence: details.manifestPath }),
    diagnostics: [{ stage, issue, ...details }] };
}

function commandIssue(error) {
  const output = String(error.stderr || error.stdout || '').trim();
  return output ? output.split('\n').slice(-5).join('\n') : error.message;
}

function frameDiagnostics(stage, flags, captureDir, fighter) {
  return flags.map(flag => {
    const captureMove = flag.captureMove ?? flag.move;
    const media = DEFAULT_MOVES.includes(captureMove) ? {
      clip: path.join(captureDir, `${fighter}_${captureMove}_1x.mp4`),
      sidecar: path.join(captureDir, `${fighter}_${captureMove}_meta.json`)
    } : {};
    return { ...flag, stage, ...media };
  });
}

function readPublishedCapture(captureDir, scope) {
  try {
    return snapshotReviewInputs(captureDir, scope, null);
  } catch (error) {
    if (!error.message.startsWith('QC directory has an incomplete capture publication:')) throw error;
    return null;
  }
}

function telemetryFailure(telemetry, captureDir, fighter, telemetryPath) {
  const diagnostics = frameDiagnostics('telemetry', telemetry.flaggedTicks ?? [], captureDir, fighter);
  for (const [move, report] of Object.entries(telemetry.moves ?? {})) {
    const checks = Object.entries(report.assertions ?? {}).filter(([check, passed]) => check !== 'all_pass' && passed === false);
    for (const [check] of checks) {
      if (!diagnostics.some(flag => (flag.captureMove ?? flag.move) === move && flag.check === check)) {
        diagnostics.push({ stage: 'telemetry', move, check, issue: `Rendered ${move} failed ${check}.` });
      }
    }
  }
  if (!diagnostics.length) diagnostics.push({ stage: 'telemetry', issue: 'Strict rendered telemetry failed.' });
  return { status: 'failed', message: 'Strict rendered telemetry failed.', evidence: telemetryPath, diagnostics };
}

function telemetryMatchesCapture(telemetry, inputs, fighter, requiresRig) {
  if (typeof telemetry?.assertions?.all_pass !== 'boolean' || isDigest(telemetry.rigMeasurementsSha256) !== requiresRig) return false;
  return DEFAULT_MOVES.every(move => {
    const stem = `${fighter}_${move}`;
    const report = telemetry.moves?.[move];
    const video = inputs.files.get(`${stem}_1x.mp4`);
    const sidecar = inputs.files.get(`${stem}_meta.json`);
    const rig = report?.rigMeasurements;
    return report?.move === move
      && video && sidecar && Number.isSafeInteger(report.frameCount) && report.frameCount === sidecar.json?.ticks?.length
      && report.captureEvidence?.videoSha256 === video.digest
      && report.captureEvidence?.sidecarSha256 === sidecar.digest
      && (!requiresRig || (report.rigMeasurementsSha256 === telemetry.rigMeasurementsSha256
        && rig?.videoSha256 === video.digest && rig.sidecarSha256 === sidecar.digest
        && rig.headSamples === report.frameCount && rig.hipSamples === report.frameCount));
  });
}

function verifyPacket(sandboxDir, captureDir, scope, telemetry, requiresRig) {
  const issue = releaseTelemetryBlocker(sandboxDir, scope.fighter, telemetry, scope.reference);
  if (issue) throw Error(issue);
  const inputs = snapshotReviewInputs(captureDir, scope, telemetry);
  if (!inputs.fullCoverage || !inputs.captureProof?.complete || !isDigest(inputs.reviewEvidence) || inputs.captureFailures.length) {
    throw Error('Review requires a complete current built capture with all required media and passing rendered continuity.');
  }
  if (!telemetryMatchesCapture(telemetry, inputs, scope.fighter, requiresRig)) {
    throw Error('Telemetry does not match the current capture and required measurement mode.');
  }
  return inputs.reviewEvidence;
}

function checkImportedResponse(file, scope, reviewEvidence) {
  const raw = readJson(file);
  if (raw?.fighter !== scope.fighter || raw.reference !== scope.reference || raw.reviewEvidence !== reviewEvidence
      || !['PASS', 'FAIL'].includes(raw.verdict) || !Array.isArray(raw.flaggedTicks)) {
    throw Error('Independent response must identify this fighter, reference and reviewEvidence and include an explicit verdict and flaggedTicks.');
  }
}

async function reviewCandidate(options) {
  const {
    sandboxDir, attemptDir, fighter, reference, buildDigest, anatomy, brief, plan,
    artDir = path.join(sandboxDir, 'art', fighter), controllerDir, allowRemote, verdictPath, runCommand
  } = options;
  const scope = { fighter, reference, threshold };
  if (!isDigest(buildDigest) || !ROSTER_ORIG5.includes(reference) || fighter === reference) {
    return blocked('review', 'Review requires a built candidate digest and a distinct original roster reference.');
  }

  const captureDir = path.join(attemptDir, 'capture');
  const captureMetaPath = path.join(captureDir, 'capture_meta.json');
  const telemetryPath = path.join(captureDir, 'pose_telemetry.json');
  const manifestPath = path.join(captureDir, 'critic-manifest.json');
  const publishedVerdict = path.join(captureDir, 'critic_verdict.json');
  const requestPath = path.join(attemptDir, 'review-request.json');
  const scopePath = path.join(attemptDir, 'review-inputs.json');
  const simulationQualityPath = path.join(attemptDir, 'simulation-quality.json');
  const attemptScope = { schemaVersion: 1, ...scope, buildDigest };
  const execute = (file, args, timeout, env) => runCommand(file, args, {
    cwd: sandboxDir, timeout, env: { PYTHONDONTWRITEBYTECODE: '1', ...env }
  });
  const criticArgs = [path.join(sandboxDir, 'tools/qc/critic.js'), fighter,
    '--ref', reference, '--root', sandboxDir, '--qc-dir', captureDir, '--threshold', String(threshold)];
  let stage = 'review';

  try {
    const savedScope = readJson(scopePath);
    if (savedScope && !isDeepStrictEqual(savedScope, attemptScope)) {
      return blocked('review', 'Review attempt belongs to a different candidate build or reference. Start a fresh review attempt.');
    }
    if (!savedScope) {
      if (fs.existsSync(captureDir)) return blocked('review', 'Capture directory is missing its review input receipt. Start a fresh review attempt.');
      writeFileAtomic(scopePath, `${JSON.stringify(attemptScope, null, 2)}\n`);
    }

    stage = 'simulation';
    let quality;
    try {
      const { evaluateFighterQuality } = require('./quality.js');
      quality = await evaluateFighterQuality({
        sandboxDir, attemptDir, captureDir, artDir, controllerDir, fighter, reference, anatomy, brief, plan, runCommand
      });
      if (!['passed', 'failed', 'blocked'].includes(quality?.status)) throw Error('Quality evaluator did not report a result.');
    } catch (error) {
      quality = blocked('simulation', commandIssue(error));
    }
    writeFileAtomic(simulationQualityPath, `${JSON.stringify({ ...attemptScope, ...quality }, null, 2)}\n`);
    if (quality.status !== 'passed') {
      return { ...quality, message: quality.message ?? `Simulation quality ${quality.status}.`, evidence: simulationQualityPath };
    }

    stage = 'capture';
    let currentCapture = readPublishedCapture(captureDir, scope);
    if (!currentCapture?.captureProof?.complete) {
      await execute(process.execPath, [path.join(sandboxDir, 'scripts/browser-use/qc.js'), fighter,
        '--ref', reference, '--capture', '--root', sandboxDir, '--out-dir', captureDir], 600_000);
      currentCapture = readPublishedCapture(captureDir, scope);
    }
    const capture = currentCapture?.files.get('capture_meta.json')?.json;
    const proof = currentCapture?.captureProof;
    if (!currentCapture?.fullCoverage || !proof?.complete || proof.facing !== 'right' || proof.wall !== null
        || capture?.fighter !== fighter || capture.ref !== reference || capture.requireFullCoverage !== true) {
      throw Error('Capture did not publish all required default-scenario takes and review media for this fighter and reference.');
    }
    const guard = capture.moves?.guard;
    const motionIssue = releaseMotionBlocker(sandboxDir, fighter, guard, reference);
    if (motionIssue) throw Error(motionIssue);
    const continuityFailures = guard.modelContinuity?.failures;
    if (Array.isArray(continuityFailures) && continuityFailures.length) {
      return {
        status: 'failed', message: 'Rendered model continuity failed.', evidence: captureMetaPath,
        diagnostics: continuityFailures.map(flag => ({ ...flag, stage: 'model-continuity',
          tickSource: 'modelSimulation', sidecar: path.join(captureDir, `${fighter}_guard_meta.json`) }))
      };
    }

    stage = 'telemetry';
    const { requiresRenderedAnatomy } = require('./rendered-anatomy.js');
    const requiresRig = requiresRenderedAnatomy(brief);
    let telemetry = readJson(telemetryPath);
    if (!telemetryMatchesCapture(telemetry, currentCapture, fighter, requiresRig)) {
      const python = path.join(requiresRig ? root : sandboxDir, 'tools/qc/pose_telemetry.py');
      const rigArgs = requiresRig ? ['--verified-rig-root', sandboxDir, '--verified-rig-fighter', fighter] : [];
      const work = fs.mkdtempSync(path.join(captureDir, '.telemetry-'));
      const output = path.join(work, 'pose_telemetry.json');
      let failedAssertions = false;
      try {
        try {
          await execute('uv', ['run', '--offline', '--no-project', '--python', '3.12', '--with', 'rtmlib', '--with', 'onnxruntime',
            '--with', 'numpy', 'python3', python, '--input', captureDir,
            '--out', output, '--cache-dir', path.join(root, 'artifacts', 'pose-cache'), '--strict-visual', ...rigArgs], 900_000);
        } catch (error) {
          if (error.code !== 2) throw error;
          failedAssertions = true;
        }
        telemetry = readJson(output);
        if (telemetry?.assertions?.all_pass !== !failedAssertions
            || !telemetryMatchesCapture(telemetry, currentCapture, fighter, requiresRig)) {
          throw Error('Pose telemetry did not write a current report consistent with its exit status and required measurement mode.');
        }
        if (readPublishedCapture(captureDir, scope)?.captureProof?.mediaSha256 !== proof.mediaSha256) {
          throw Error('Capture evidence changed during pose telemetry.');
        }
        fs.renameSync(output, telemetryPath);
      } finally {
        fs.rmSync(work, { recursive: true, force: true });
      }
    }
    if (telemetry?.assertions?.all_pass === false) return telemetryFailure(telemetry, captureDir, fighter, telemetryPath);
    const reviewEvidence = verifyPacket(sandboxDir, captureDir, scope, telemetry, requiresRig);

    stage = 'critic';
    let verdict = readJson(publishedVerdict);
    if (verdict?.reviewEvidence !== reviewEvidence) verdict = null;
    if (!verdict) {
      await execute(process.execPath, [...criticArgs, '--mode', 'manifest'], 120_000);
      if (readJson(manifestPath)?.reviewEvidence !== reviewEvidence) throw Error('Critic manifest does not match current capture evidence.');
      writeFileAtomic(requestPath, `${JSON.stringify({
        ...attemptScope, simulationQualityPath, manifestPath, reviewEvidence,
        approvedConcept: plan?.approvedConcept ?? null,
        modelSheet: plan?.modelSheet ? { name: plan.modelSheet.name, sheets: plan.modelSheet.sheets, landmarks: plan.modelSheet.landmarks } : null,
        anatomy: anatomy ?? brief?.art?.anatomy ?? null
      }, null, 2)}\n`);
      if (verdictPath) {
        checkImportedResponse(verdictPath, scope, reviewEvidence);
        await execute(process.execPath, [...criticArgs, '--mode', 'manifest', '--verdict-file', verdictPath], 120_000);
      } else if (allowRemote) {
        const remoteEnv = {};
        for (const key of remoteKeys) {
          if (process.env[key] !== undefined) remoteEnv[key] = process.env[key];
        }
        maybeLoadEnv({ loadEnv: true, allowedKeys: remoteKeys }, root, remoteEnv);
        if (remoteKeys.some(key => remoteEnv[key])) {
          await execute(process.execPath, [...criticArgs, '--mode', 'api'], 330_000, remoteEnv);
        }
      }
      const submitted = readJson(publishedVerdict);
      if (submitted?.reviewEvidence === reviewEvidence) verdict = submitted;
    }
    if (!verdict) return blocked('critic', 'Independent review is pending. Review the footage in the manifest and submit its response.', { manifestPath, requestPath });
    if (verdict.reviewEvidence !== reviewEvidence || verdict.fighter !== fighter || verdict.reference !== reference) {
      return blocked('critic', 'Published critic response does not match the current packet.', { manifestPath, requestPath });
    }
    if (verdict.verdict === 'FAIL') {
      const diagnostics = frameDiagnostics('critic', verdict.flaggedTicks ?? [], captureDir, fighter);
      if (!diagnostics.length) diagnostics.push({ stage: 'critic', issue: verdict.notes ?? 'Independent review scored below the acceptance threshold.', scores: verdict.scores });
      return { status: 'failed', message: 'Independent review rejected the current animation.',
        evidence: publishedVerdict, diagnostics, manifestPath, verdictPath: publishedVerdict };
    }
    const verdictIssue = releaseReviewBlocker(sandboxDir, verdict, telemetry, fighter);
    if (verdictIssue) return blocked('critic', verdictIssue, { manifestPath, requestPath });
    if (verifyPacket(sandboxDir, captureDir, scope, readJson(telemetryPath), requiresRig) !== reviewEvidence) {
      return blocked('critic', 'Capture evidence changed during review.', { manifestPath, requestPath });
    }
    return { status: 'passed', diagnostics: [], simulationQualityPath, manifestPath, verdictPath: publishedVerdict, reviewEvidence };
  } catch (error) {
    return blocked(stage, commandIssue(error), stage === 'critic' ? { manifestPath, requestPath } : {});
  }
}

module.exports = { reviewCandidate };
