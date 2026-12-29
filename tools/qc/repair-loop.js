#!/usr/bin/env node
// Closed-loop surgical animation repair driver for Fart Fighters (M4).
// Repairs ONLY flaggedTicks[] via tools/repair-frame.js, repacks via tools/pack-fighter.js,
// conditionally re-captures and re-runs pose_telemetry.py when browser harness exists,
// and re-evaluates tools/qc/critic.js. Leaves unflagged PNGs byte-identical.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO_ROOT = path.resolve(__dirname, '../..');
const { ALLOWED_MOVES, DEFAULT_MOVES } = require('./capture.js');
const {
  VISUAL_ASSERTIONS,
  evaluateCritic,
  isCaptureCoverageFlag,
  isRenderedCapture,
  normalizeVerdict,
  readOptionalTelemetry,
  reviewCapturedVerdict,
  requireCriticApiEnv,
  requiresFullCoverage,
  snapshotReviewInputs,
  withCriticPublication
} = require('./critic.js');
const { API_ENV_KEYS, writeFileAtomic } = require('../gen-common.js');
const { withFighterRegistration, captureFighterSourceState, assertFighterSourceUnchanged } = require('../fighter-registration.js');
const { validateFighterDir } = require('../validate-source.js');

const CAPTURE_MOVE_FAMILIES = [
  ['walk_fwd', 'walk_back', 'retreat', 'walk_stop', 'walk'],
  ['guard', 'idle']
];
const VISUAL_ISSUE_RE = /chroma|flicker/i;

function buildSanitizedChildEnv(baseEnv = process.env) {
  const env = { ...baseEnv };
  for (const k of API_ENV_KEYS) delete env[k];
  return env;
}

function isImageGenModelName(name) {
  if (!name || typeof name !== 'string') return false;
  return /(?:nano-banana|gpt-image|imagen|image-gen|-image\b)/i.test(name.trim());
}

function resolveLoopModels(options = {}) {
  let imageModel = options.imageModel || undefined;
  let criticModel = options.criticModel || undefined;
  if (options.model) {
    if (isImageGenModelName(options.model)) {
      if (!imageModel) imageModel = options.model;
    } else if (!criticModel) {
      criticModel = options.model;
    }
  }
  return { imageModel, criticModel };
}

function resolveDefaultRoot() {
  if (fs.existsSync(path.join(process.cwd(), 'src', 'sim.js'))) {
    return process.cwd();
  }
  return REPO_ROOT;
}

function loadSiblingTool(rootDir, relPath) {
  const local = path.join(rootDir, relPath);
  if (fs.existsSync(local)) return require(local);
  return require(path.join(REPO_ROOT, relPath));
}

function resolveMatchingRepairedPng(repairedDir, job) {
  if (!repairedDir) return null;
  const candidate = path.join(repairedDir, job.move, `${job.poseId}_t${job.tick}.png`);
  return fs.statSync(candidate, { throwIfNoEntry: false })?.isFile() ? candidate : null;
}

function existingCaptureMoves(qcDir, fighter, telemetry) {
  const moves = new Set(Object.keys(telemetry?.moves ?? {}));
  if (!fs.existsSync(qcDir)) return moves;

  const entries = new Set(fs.readdirSync(qcDir));
  for (const move of ALLOWED_MOVES) {
    const stem = `${fighter}_${move}`;
    if (['_1x.mp4', '_025x.mp4', '.mp4', '_meta.json'].some(suffix => entries.has(stem + suffix))) {
      moves.add(move);
    }
  }
  if (entries.has('capture_meta.json')) {
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(qcDir, 'capture_meta.json'), 'utf8'));
      if (meta?.fighter === fighter) {
        for (const move of Object.keys(meta.moves ?? {})) moves.add(move);
      }
    } catch {}
  }
  return moves;
}

function fileChanged(file, previous) {
  const next = fs.statSync(file, { throwIfNoEntry: false });
  return next?.isFile() && (!previous || next.ino !== previous.ino
    || next.mtimeMs !== previous.mtimeMs || next.size !== previous.size);
}

function mapFlaggedMovesToCaptureMoves(flaggedTicks, jobs = [], existingMoves = new Set()) {
  const affectedMoves = [
    ...(flaggedTicks ?? []).flatMap(ft => [ft.captureMove, ft.move, ft.poseMove]),
    ...jobs.map(job => job.move)
  ];
  const out = new Set();
  for (const move of affectedMoves) {
    const captureMove = move === 'walk' ? 'walk_fwd' : move === 'walk-stop' ? 'walk_stop' : move;
    if (!ALLOWED_MOVES.has(captureMove)) continue;
    const family = CAPTURE_MOVE_FAMILIES.find(moves => moves.includes(captureMove));
    const existingSiblings = family?.filter(sibling => existingMoves.has(sibling)) ?? [];
    if (move !== 'walk' || existingSiblings.length === 0) out.add(captureMove);
    for (const sibling of existingSiblings) out.add(sibling);
  }
  if (!out.size) out.add('walk_fwd');
  return [...out];
}

function runRepairLoop(options = {}) {
  const fighter = options.fighter;
  if (!fighter || !/^[a-z][a-z0-9]*$/.test(fighter)) {
    throw Error('Usage: node tools/qc/repair-loop.js <id> [--max-iters <n>] [--verdict-file <json>] [--mode manifest|api] [--repaired-dir <path>] [--image-model <m>] [--critic-model <m>] [--strict-pass] [--strict-visual] [--load-env] [--env-file <path>]');
  }
  const mode = options.mode || 'manifest';
  if (mode !== 'manifest' && mode !== 'api') {
    throw Error(`Invalid --mode "${mode}". Expected manifest or api.`);
  }
  const maxIters = options.maxIters !== undefined ? Number(options.maxIters) : 3;
  if (!Number.isInteger(maxIters) || maxIters < 1) {
    throw Error(`Invalid --max-iters "${options.maxIters}". Expected positive integer.`);
  }

  const rootDir = path.resolve(options.rootDir || resolveDefaultRoot());
  const { imageModel, criticModel } = resolveLoopModels(options);

  if (mode === 'api') requireCriticApiEnv(options, rootDir);

  const qcDir = path.resolve(options.qcDir || path.join(rootDir, 'artifacts', 'qc', fighter));
  const outPath = path.resolve(options.out || path.join(qcDir, 'critic_verdict.json'));
  const outDir = path.dirname(outPath);
  const verdictInputPath = path.resolve(options.verdictFile || path.join(qcDir, 'critic_verdict.json'));
  const telemetryPath = path.join(qcDir, 'pose_telemetry.json');
  const reportPath = path.join(outDir, 'repair_loop_report.json');
  const iterations = [];
  let currentVerdict = null;
  let publishedVerdict = null;

  const writeVerdict = (verdict) => {
    writeFileAtomic(outPath, JSON.stringify(verdict, null, 2) + '\n');
    publishedVerdict = verdict;
  };

  const finish = (status, extra = {}, failure) => {
    fs.mkdirSync(outDir, { recursive: true });
    const finalVerdict = status === 'PASS' || currentVerdict?.verdict === 'FAIL' ? currentVerdict : null;
    if (finalVerdict && finalVerdict !== publishedVerdict) {
      withCriticPublication(outDir, () => writeVerdict(finalVerdict));
    }
    fs.writeFileSync(reportPath, JSON.stringify({
      schemaVersion: 1,
      noVideoGeneration: true,
      fighter,
      mode,
      status,
      ...extra,
      iterations,
      finalVerdict
    }, null, 2) + '\n');
    if (failure) throw Error(failure);
    if (status !== 'PASS' && (options.strictPass || mode === 'api')) {
      throw Error(`Repair loop ${status} for ${fighter} (${reportPath})`);
    }
    return { fighter, mode, status, iterations, verdict: finalVerdict, outPath, reportPath };
  };

  const prepareReview = () => evaluateCritic({
    rootDir, fighter, ref: currentVerdict?.reference ?? options.ref, mode: 'manifest',
    qcDir, telemetry: telemetryPath, threshold: currentVerdict?.threshold ?? options.threshold, out: outPath
  }).manifestPath;

  if (!fs.existsSync(verdictInputPath)) {
    if (options.verdictFile || mode === 'api') throw Error(`Initial verdict file not found: ${verdictInputPath}`);
    return finish('AWAITING_REVIEW', { manifestPath: prepareReview() });
  }
  const rawInitial = JSON.parse(fs.readFileSync(verdictInputPath, 'utf8'));
  let telemetry = readOptionalTelemetry(telemetryPath);
  let strictVisual = options.strictVisual || VISUAL_ASSERTIONS.some(key => (
    Object.hasOwn(telemetry?.assertions ?? {}, key) || Object.hasOwn(telemetry ?? {}, key)
  ));
  const reviewSource = options.verdictFile ? 'imported' : rawInitial?.reviewSource;
  const reviewed = reviewSource === 'imported' || reviewSource === 'api';
  currentVerdict = normalizeVerdict(rawInitial, {
    fighter,
    reference: options.ref,
    threshold: options.threshold ?? rawInitial?.threshold,
    reviewSource: reviewed ? reviewSource : undefined
  });

  if (currentVerdict.verdict === 'PASS' && reviewed) {
    const reviewBlocker = withCriticPublication(outDir, () => {
      const currentTelemetry = readOptionalTelemetry(telemetryPath);
      const inputs = snapshotReviewInputs(qcDir, currentVerdict, currentTelemetry);
      const blocker = reviewCapturedVerdict(qcDir, currentVerdict, currentTelemetry, { strictVisual, rootDir }, inputs);
      if (!blocker) writeVerdict(currentVerdict);
      return blocker;
    });
    if (!reviewBlocker) return finish('PASS');
    return finish('AWAITING_REVIEW', { manifestPath: prepareReview(), reviewBlocker });
  }
  if (currentVerdict.flaggedTicks.length === 0) {
    return finish('AWAITING_REVIEW', { manifestPath: prepareReview() });
  }

  const { repairFrame } = loadSiblingTool(rootDir, path.join('tools', 'repair-frame.js'));
  const { pack } = loadSiblingTool(rootDir, path.join('tools', 'pack-fighter.js'));
  const repairedDir = options.repairedDir ? path.resolve(options.repairedDir) : null;
  const artDir = path.join(rootDir, 'art', fighter);
  const hasBrowserHarness = !options.skipCapture
    && fs.existsSync(path.join(rootDir, 'test', 'animation.html'))
    && (
      fs.existsSync(path.join(rootDir, 'dist', 'fart-fighters.html'))
      || fs.existsSync(path.join(rootDir, 'src', 'page.html'))
    );

  for (let iter = 1; iter <= maxIters; iter++) {
    const flaggedTicks = currentVerdict.flaggedTicks.filter(flag => (
      !isCaptureCoverageFlag(flag) && (flag.tickSource !== 'modelSimulation' || flag.poseMove)
    ));
    if (!flaggedTicks.length) {
      if (currentVerdict.flaggedTicks.some(isCaptureCoverageFlag)) {
        return finish('FAIL', { unrepairable: true }, `QC capture coverage failed for ${fighter}. Record the affected take again.`);
      }
      return finish('FAIL', { unrepairable: true }, `Rendered model issues for ${fighter} need source drawing identification.`);
    }
    const iterDir = path.join(rootDir, 'artifacts', 'repair', fighter, `iter_${iter}`);
    fs.mkdirSync(iterDir, { recursive: true });
    const iterRepairDir = mode === 'api' ? fs.mkdtempSync(path.join(iterDir, 'run-')) : iterDir;
    const iterVerdictPath = path.join(iterRepairDir, 'input_verdict.json');
    fs.writeFileSync(iterVerdictPath, JSON.stringify({ ...currentVerdict, flaggedTicks }, null, 2) + '\n');

    const sourceState = mode === 'manifest' && repairedDir ? captureFighterSourceState(artDir) : null;
    const repairRes = repairFrame({
      rootDir,
      fighter,
      verdict: iterVerdictPath,
      mode,
      outDir: iterRepairDir,
      model: imageModel,
      loadEnv: mode === 'api' ? options.loadEnv : false,
      envFile: mode === 'api' ? options.envFile : undefined,
      apply: mode === 'api'
    });

    if (!repairRes.jobsCount) {
      return finish('FAIL', { unrepairable: true },
        `No repairable jobs produced for ${fighter} at iteration ${iter} (${currentVerdict.flaggedTicks.length} flagged ticks; e.g. unrepairable moves such as specials)`);
    }

    let appliedCount = mode === 'api' ? repairRes.jobsCount : 0;
    if (mode === 'manifest') {
      const readyJobs = [];
      for (const job of repairRes.jobs || []) {
        const rawCandidate = resolveMatchingRepairedPng(repairedDir, job);
        if (rawCandidate) readyJobs.push({ job, rawCandidate });
      }
      if (readyJobs.length > 0) {
        withFighterRegistration(artDir, owner => {
          assertFighterSourceUnchanged(artDir, sourceState);
          owner.snapshot(readyJobs.flatMap(({ job }) => [
            job.targetPngPath, path.join(artDir, 'frames', job.move, 'move.json')
          ]));
          for (const { job, rawCandidate } of readyJobs) {
            repairFrame({
              rootDir,
              fighter,
              move: job.move,
              tick: job.tick,
              pose: job.poseId,
              raw: rawCandidate,
              batchMode: true
            }, owner);
            appliedCount++;
          }
          validateFighterDir(artDir, { allowPartial: true, expectedId: fighter, rootDir });
        });
      }
    }

    if (appliedCount > 0) pack(fighter, { rootDir });

    let captureSkipped = true;
    let captureMoves = [];

    if (hasBrowserHarness && appliedCount > 0) {
      captureSkipped = false;
      const sanitizedEnv = buildSanitizedChildEnv(process.env);
      const existingMoves = existingCaptureMoves(qcDir, fighter, telemetry);
      captureMoves = mapFlaggedMovesToCaptureMoves(
        currentVerdict.flaggedTicks, repairRes.jobs, existingMoves
      );
      const captureMeta = readOptionalTelemetry(path.join(qcDir, 'capture_meta.json'));
      const renderedTake = Object.values(captureMeta?.moves ?? {}).find(isRenderedCapture);
      if (renderedTake) {
        // Repacking changes the generation shared by every retained take.
        const fullCoverage = requiresFullCoverage(captureMeta, existingMoves);
        strictVisual ||= fullCoverage;
        captureMoves = [...new Set([...captureMoves, ...existingMoves, ...(fullCoverage ? DEFAULT_MOVES : [])])]
          .filter(move => ALLOWED_MOVES.has(move));
      }
      const previousClips = captureMoves.flatMap(move => ['1x', '025x'].map(speed => {
        const clip = path.join(qcDir, `${fighter}_${move}_${speed}.mp4`);
        return [clip, fs.statSync(clip, { throwIfNoEntry: false })];
      }));
      const captureScript = fs.existsSync(path.join(rootDir, 'tools', 'qc', 'capture.js'))
        ? path.join(rootDir, 'tools', 'qc', 'capture.js')
        : path.join(REPO_ROOT, 'tools', 'qc', 'capture.js');
      const scenario = [];
      if (renderedTake?.facing === 'left') scenario.push('--left');
      if (renderedTake?.wall === 'self') scenario.push('--wall=self');
      if (renderedTake?.wall === 'rival') scenario.push('--wall');
      const capRes = spawnSync(process.execPath, [
        captureScript,
        fighter,
        '--ref', currentVerdict.reference,
        '--moves', captureMoves.join(','),
        '--out-dir', qcDir,
        '--draft',
        '--root', rootDir,
        ...scenario
      ], { encoding: 'utf8', cwd: rootDir, env: sanitizedEnv, timeout: 180000 });
      if (capRes.error || capRes.signal !== null || capRes.status !== 0) {
        const details = [
          capRes.error?.message,
          capRes.signal && `signal ${capRes.signal}`,
          Number.isInteger(capRes.status) && `exit ${capRes.status}`
        ].filter(Boolean).join(', ');
        const output = (capRes.stderr || capRes.stdout || '').trim();
        throw Error(`QC capture failed during repair iteration ${iter} (${details})${output ? `:\n${output}` : ''}`);
      }
      for (const [clip, previous] of previousClips) {
        if (!fileChanged(clip, previous)) {
          throw Error(`QC capture exited without updating ${clip} during repair iteration ${iter}`);
        }
      }

      const telScript = fs.existsSync(path.join(rootDir, 'tools', 'qc', 'pose_telemetry.py'))
        ? path.join(rootDir, 'tools', 'qc', 'pose_telemetry.py')
        : path.join(REPO_ROOT, 'tools', 'qc', 'pose_telemetry.py');
      const prevTelStat = fs.statSync(telemetryPath, { throwIfNoEntry: false });
      const telArgs = [
        'run', '--no-project', '--python', '3.12',
        '--with', 'rtmlib', '--with', 'onnxruntime', '--with', 'numpy',
        telScript,
        '--input', qcDir,
        '--out', telemetryPath,
        '--moves', captureMoves.join(','),
        '--merge'
      ];
      strictVisual ||= VISUAL_ISSUE_RE.test(currentVerdict.notes ?? '')
        || currentVerdict.flaggedTicks.some(ft => VISUAL_ISSUE_RE.test(ft.issue));
      if (strictVisual) telArgs.push('--strict-visual');
      // A strict 13-take packet took about 335s on one core. Allow for startup and all five montage segments.
      const segmentCount = captureMoves.length + (captureMoves.includes('specials') ? 4 : 0);
      const telemetryTimeoutMs = (135 + 45 * segmentCount) * 1000;
      const telRes = spawnSync('uv', telArgs, {
        encoding: 'utf8', cwd: rootDir, env: sanitizedEnv, timeout: telemetryTimeoutMs
      });
      if (telRes.error?.code === 'ETIMEDOUT') {
        throw Error(`Pose telemetry timed out after ${telemetryTimeoutMs / 1000}s during repair iteration ${iter} (${captureMoves.length} takes)`);
      }
      if (telRes.error) {
        throw Error(`Pose telemetry failed to launch: ${telRes.error.message}`);
      }
      if (telRes.signal !== null) {
        throw Error(`Pose telemetry terminated by signal ${telRes.signal}:\n${telRes.stderr || telRes.stdout}`);
      }
      if (telRes.status !== 0 && telRes.status !== 2) {
        throw Error(`Pose telemetry failed (exit ${telRes.status}):\n${telRes.stderr || telRes.stdout}`);
      }
      if (!fileChanged(telemetryPath, prevTelStat)) {
        throw Error(`Pose telemetry exited ${telRes.status} without updating ${telemetryPath}:\n${telRes.stderr || telRes.stdout}`);
      }
      telemetry = readOptionalTelemetry(telemetryPath);
      if (telemetry?.assertions?.all_pass !== (telRes.status === 0)) {
        throw Error(`Pose telemetry exit ${telRes.status} disagrees with assertions.all_pass in ${telemetryPath}`);
      }
    }

    if (mode === 'manifest' || captureSkipped) {
      const status = appliedCount < repairRes.jobsCount ? 'AWAITING_FRAMES' : 'AWAITING_REVIEW';
      iterations.push({
        iter, jobsCount: repairRes.jobsCount, appliedCount, captureSkipped, status,
        verdict: currentVerdict.verdict, flaggedTicksCount: currentVerdict.flaggedTicks.length
      });
      return finish(status, {
        repairManifestPath: repairRes.manifestPath,
        ...(captureSkipped ? {} : { manifestPath: prepareReview() })
      });
    }

    const evaluated = evaluateCritic({
      rootDir,
      fighter,
      ref: currentVerdict.reference,
      mode: 'api',
      qcDir,
      telemetry: telemetryPath,
      requireTelemetry: true,
      repairPassOptions: { strictVisual, requiredMoves: captureMoves },
      threshold: currentVerdict.threshold,
      model: criticModel,
      loadEnv: options.loadEnv,
      envFile: options.envFile,
      out: outPath
    });
    if (evaluated.reviewBlocker) {
      iterations.push({
        iter, jobsCount: repairRes.jobsCount, appliedCount, captureSkipped, status: 'AWAITING_REVIEW'
      });
      currentVerdict = null;
      return finish('AWAITING_REVIEW', { manifestPath: evaluated.manifestPath, reviewBlocker: evaluated.reviewBlocker });
    }
    currentVerdict = evaluated.verdict;
    publishedVerdict = currentVerdict;

    iterations.push({
      iter,
      jobsCount: repairRes.jobsCount,
      appliedCount,
      captureSkipped,
      verdict: currentVerdict.verdict,
      flaggedTicksCount: currentVerdict.flaggedTicks.length
    });

    if (currentVerdict.verdict === 'PASS') return finish('PASS');
    if (currentVerdict.flaggedTicks.length === 0) return finish('AWAITING_REVIEW', { manifestPath: evaluated.manifestPath });
  }

  return finish('FAIL', { maxItersExceeded: true },
    `max-iters (${maxIters}) exceeded for ${fighter}: critic verdict is still FAIL (${currentVerdict.flaggedTicks.length} flagged ticks)`);
}

function requireFlagValue(args, i, flag) {
  const next = args[i + 1];
  if (next === undefined || next === '' || next.startsWith('-')) {
    throw Error(`${flag} requires a value`);
  }
  return next;
}

const VALUE_FLAGS = {
  '--max-iters': (opts, val) => { opts.maxIters = Number(val); },
  '--verdict-file': (opts, val) => { opts.verdictFile = val; },
  '--mode': (opts, val) => { opts.mode = val; },
  '--repaired-dir': (opts, val) => { opts.repairedDir = val; },
  '--out': (opts, val) => { opts.out = val; },
  '--qc-dir': (opts, val) => { opts.qcDir = val; },
  '--ref': (opts, val) => { opts.ref = val; },
  '--threshold': (opts, val) => { opts.threshold = Number(val); },
  '--model': (opts, val) => { opts.model = val; },
  '--image-model': (opts, val) => { opts.imageModel = val; },
  '--critic-model': (opts, val) => { opts.criticModel = val; },
  '--root': (opts, val) => { opts.rootDir = val; },
  '--env-file': (opts, val) => { opts.envFile = val; }
};

function parseCli(argv) {
  const args = argv.slice(2);
  const opts = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('-') && !opts.fighter) {
      opts.fighter = a;
    } else if (a === '--strict-pass') {
      opts.strictPass = true;
    } else if (a === '--strict-visual') {
      opts.strictVisual = true;
    } else if (a === '--skip-capture') {
      opts.skipCapture = true;
    } else if (a === '--load-env') {
      opts.loadEnv = true;
    } else if (Object.prototype.hasOwnProperty.call(VALUE_FLAGS, a)) {
      VALUE_FLAGS[a](opts, requireFlagValue(args, i++, a));
    } else if (a.startsWith('--') && a.includes('=')) {
      const eq = a.indexOf('=');
      const flag = a.slice(0, eq);
      const val = a.slice(eq + 1);
      if (!Object.prototype.hasOwnProperty.call(VALUE_FLAGS, flag)) {
        throw Error(`Unknown option: ${a}`);
      }
      if (!val) {
        throw Error(`${flag} requires a value`);
      }
      VALUE_FLAGS[flag](opts, val);
    } else {
      throw Error(`Unknown option: ${a}`);
    }
  }
  return opts;
}

if (require.main === module) {
  try {
    const opts = parseCli(process.argv);
    const res = runRepairLoop(opts);
    console.log(`REPAIR LOOP (${res.mode}): ${res.fighter} -> ${res.status} after ${res.iterations.length} iter(s) -> ${res.reportPath}`);
  } catch (err) {
    console.error('REPAIR LOOP ERROR: ' + err.message);
    process.exit(1);
  }
}

module.exports = {
  runRepairLoop,
  parseCli,
  resolveLoopModels,
  mapFlaggedMovesToCaptureMoves,
  buildSanitizedChildEnv
};
