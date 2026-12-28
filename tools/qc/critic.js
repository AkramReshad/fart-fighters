#!/usr/bin/env node
// Animation Director critic for Fart Fighters (M4).
// Scores 6 rubric dimensions (1..5), identifies flaggedTicks[], and emits critic_verdict.json.
// Supports offline review packets, independent verdict imports, and Gemini video review.
// Zero video synthesis.

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { writeFileAtomic } = require('../gen-common.js');
const { maybeLoadEnv } = require('../load-env.js');
const { listWriteContenders } = require('../write-contenders.js');
const { ALLOWED_MOVES, assertCapturePublished, assertCaptureScope } = require('./capture.js');

const REPO_ROOT = path.resolve(__dirname, '../..');

function loadMoveNames() {
  try {
    const { MOVE_NAMES } = require('../validate-source.js');
    if (MOVE_NAMES && typeof MOVE_NAMES[Symbol.iterator] === 'function') {
      return MOVE_NAMES;
    }
  } catch {}
  return new Set(['walk', 'walk-stop', 'guard', 'jump', 'jab', 'kick', 'jab2', 'pressure', 'whip']);
}

const ALLOWED_FLAGGED_MOVES = new Set([
  ...loadMoveNames(),
  ...ALLOWED_MOVES,
  'specials',
  'walk_fwd',
  'walk_back',
  'walk_stop',
  'idle',
  'retreat'
]);
const VALID_POSE_RE = /^[a-zA-Z0-9_:-]+$/;
const FIGHTER_ID_RE = /^[a-z][a-z0-9]*$/;
const GEMINI_KEY_VARS = ['GEMINI_API_KEY', 'GOOGLE_API_KEY'];
const GENAI_DEP_SPEC = 'google-genai>=3,<4';
const DEFAULT_CRITIC_TIMEOUT_MS = 300000;
const PUBLICATION = /^\.critic-publish-([1-9]\d*)-[a-zA-Z0-9]+$/;
const PUBLICATION_TIMEOUT_MS = 5000;
const PENDING_REVIEW_TOOL = 'qc-critic-pending-review';
const SHA256_RE = /^[0-9a-f]{64}$/;
const CORE_POSE_MOVES = new Set(['walk', 'walk_fwd', 'walk_back', 'retreat', 'walk_stop', 'jab', 'kick']);
const POSE_ASSERTIONS = ['ankle_stance_lock_pass', 'hip_y_smooth_pass', 'stride_alternation_pass', 'head_scale_stable_pass'];
const VISUAL_ASSERTIONS = ['chroma_green_clean_pass', 'palette_flicker_pass'];
const VISUAL_FLAG_PREFIXES = ['Chroma-green fringe detected', 'Palette flicker detected'];

function requireCriticApiEnv(options, rootDir) {
  const apiEnv = { ...process.env };
  maybeLoadEnv({ ...options, allowedKeys: GEMINI_KEY_VARS, targetEnv: apiEnv }, rootDir);
  delete apiEnv.OPENAI_API_KEY;
  if (!(apiEnv.GEMINI_API_KEY || apiEnv.GOOGLE_API_KEY)) {
    throw Error('GEMINI_API_KEY (or GOOGLE_API_KEY) is required for --mode api.');
  }
  return apiEnv;
}
const RUBRIC_KEYS = [
  'foot_lock',
  'leg_alternation',
  'hip_head_arc',
  'volume_consistency',
  'silhouette_readability',
  'weight_vs_reference'
];

function resolveDefaultRoot() {
  if (fs.existsSync(path.join(process.cwd(), 'src', 'sim.js'))) {
    return process.cwd();
  }
  return REPO_ROOT;
}

function buildCriticPrompt(fighter, reference, threshold) {
  return [
    `You are an independent Animation Director reviewing side-by-side 2D arcade fighting-game animation clips.`,
    `Left panel: candidate fighter "${fighter}". Right panel: gold-standard reference "${reference}".`,
    `Both panels share a numbered 20-unit floor ruler at GY=612.`,
    ``,
    `Score each of the 6 rubric dimensions from 1 (broken) to 5 (arcade masterwork), with passing threshold >= ${threshold}:`,
    `1. foot_lock: Does the planted stance foot stay locked against the 20u floor ruler ticks without sliding?`,
    `2. leg_alternation: During advances and retreats, does grounded support alternate between feet as the stance opens and closes while the lead foot stays in front?`,
    `3. hip_head_arc: Do hip and head follow smooth, weighty arcs without teleporting or vertical pops?`,
    `4. volume_consistency: Do head scale, limb thickness, and torso mass stay consistent across frames?`,
    `5. silhouette_readability: Are key poses, contact frames, and 1-frame smears readable at arcade speed?`,
    `6. weight_vs_reference: Does cadence (anticipation, snap, contact, follow-through) match the reference quality bar?`,
    ``,
    `Return verdict "PASS" only if ALL 6 scores are >= ${threshold} and flaggedTicks is empty.`,
    `Whenever any flaw exists, list exact { move, tick, pose, issue } entries in flaggedTicks[].`,
    `Use move for the capture name. When the tick-to-pose summary maps the frame to a different source move, include that source as poseMove. Use the mapped source moveTick for tick when available.`,
    `If a telemetry flag has captureMove, use it for move and use the flag's move for poseMove.`
  ].join('\n');
}

function sanitizeTelemetryFlag(ft) {
  const move = typeof ft?.move === 'string' ? ft.move.trim() : '';
  const pose = typeof ft?.pose === 'string' ? ft.pose.trim() : '';
  const issue = typeof ft?.issue === 'string' ? ft.issue.trim() : '';
  if (!ALLOWED_FLAGGED_MOVES.has(move) || !VALID_POSE_RE.test(pose)
      || !Number.isInteger(ft.tick) || ft.tick < 0 || !issue) return null;
  return {
    move,
    tick: ft.tick,
    pose,
    issue,
    ...(ALLOWED_FLAGGED_MOVES.has(ft?.poseMove) ? { poseMove: ft.poseMove } : {}),
    ...(ALLOWED_MOVES.has(ft?.captureMove) ? { captureMove: ft.captureMove } : {})
  };
}

function normalizeVerdict(raw, opts = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw Error('Critic verdict must be a JSON object.');
  }
  const fighter = opts.fighter || raw.fighter;
  if (typeof fighter !== 'string' || !FIGHTER_ID_RE.test(fighter)) {
    throw Error(`Invalid fighter ID in verdict: "${fighter}"`);
  }
  if (raw.fighter != null && raw.fighter !== fighter) {
    throw Error(`Critic verdict fighter "${raw.fighter}" does not match "${fighter}"`);
  }
  const reference = opts.reference ?? raw.reference ?? (fighter === 'rex' ? 'vip' : 'rex');
  if (typeof reference !== 'string' || !FIGHTER_ID_RE.test(reference)) {
    throw Error(`Invalid reference ID in verdict: "${reference}"`);
  }
  if (raw.reference != null && raw.reference !== reference) {
    throw Error(`Critic verdict reference "${raw.reference}" does not match "${reference}"`);
  }
  const threshold = opts.threshold ?? 4;
  if (!Number.isInteger(threshold) || threshold < 1 || threshold > 5) {
    throw Error(`Invalid threshold "${threshold}". Expected integer 1..5.`);
  }

  if (!raw.scores || typeof raw.scores !== 'object') {
    throw Error('Critic verdict missing "scores" object.');
  }
  const scores = {};
  for (const key of RUBRIC_KEYS) {
    const val = raw.scores[key];
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 1 || val > 5) {
      throw Error(`Invalid rubric score for "${key}": expected number in [1, 5], got ${val}`);
    }
    scores[key] = val;
  }

  if (raw.verdict !== undefined && raw.verdict !== 'PASS' && raw.verdict !== 'FAIL') {
    throw Error(`Invalid verdict "${raw.verdict}". Expected PASS or FAIL.`);
  }

  let flaggedTicks = [];
  if (raw.flaggedTicks !== undefined) {
    if (!Array.isArray(raw.flaggedTicks)) {
      throw Error('Critic verdict "flaggedTicks" must be an array.');
    }
    flaggedTicks = raw.flaggedTicks.map((item, idx) => {
      if (!item || typeof item !== 'object') {
        throw Error(`flaggedTicks[${idx}] must be an object`);
      }
      const move = typeof item.move === 'string' ? item.move.trim() : '';
      if (!move) {
        throw Error(`flaggedTicks[${idx}].move must be a non-empty string`);
      }
      if (!ALLOWED_FLAGGED_MOVES.has(move)) {
        throw Error(`flaggedTicks[${idx}].move "${move}" is not an allowed move`);
      }
      if (item.poseMove != null && !ALLOWED_FLAGGED_MOVES.has(item.poseMove)) {
        throw Error(`flaggedTicks[${idx}].poseMove "${item.poseMove}" is not an allowed move`);
      }
      if (item.captureMove != null && !ALLOWED_MOVES.has(item.captureMove)) {
        throw Error(`flaggedTicks[${idx}].captureMove "${item.captureMove}" is not an allowed capture move`);
      }
      if (!Number.isInteger(item.tick) || item.tick < 0) {
        throw Error(`flaggedTicks[${idx}].tick must be a non-negative integer`);
      }
      const pose = typeof item.pose === 'string' ? item.pose.trim() : '';
      if (!pose) {
        throw Error(`flaggedTicks[${idx}].pose must be a non-empty string`);
      }
      if (!VALID_POSE_RE.test(pose)) {
        throw Error(`flaggedTicks[${idx}].pose "${pose}" contains invalid characters`);
      }
      const issue = typeof item.issue === 'string' ? item.issue.trim() : '';
      if (!issue) {
        throw Error(`flaggedTicks[${idx}].issue must be a non-empty string`);
      }
      return {
        move,
        tick: item.tick,
        pose,
        issue,
        ...(item.poseMove != null ? { poseMove: item.poseMove } : {}),
        ...(item.captureMove != null ? { captureMove: item.captureMove } : {})
      };
    });
  }

  const telemetryFailed = opts.telemetry?.assertions?.all_pass === false;
  if (telemetryFailed) {
    const known = new Set(flaggedTicks.map(ft => JSON.stringify(ft)));
    for (const flag of opts.telemetry.flaggedTicks ?? []) {
      const normalized = sanitizeTelemetryFlag(flag);
      if (!normalized) continue;
      const key = JSON.stringify(normalized);
      if (known.has(key)) continue;
      flaggedTicks.push(normalized);
      known.add(key);
    }
  }
  const anyBelowThreshold = RUBRIC_KEYS.some(k => scores[k] < threshold);
  const verdict = raw.verdict === 'FAIL' || anyBelowThreshold || flaggedTicks.length > 0 || telemetryFailed ? 'FAIL' : 'PASS';
  const reviewEvidence = opts.reviewEvidence ?? raw.reviewEvidence;

  return {
    schemaVersion: 1,
    noVideoGeneration: true,
    fighter,
    reference,
    threshold,
    verdict,
    scores,
    flaggedTicks,
    ...(typeof opts.reviewSource === 'string' ? { reviewSource: opts.reviewSource } : {}),
    ...(typeof reviewEvidence === 'string' && SHA256_RE.test(reviewEvidence) ? { reviewEvidence } : {}),
    ...(typeof raw.notes === 'string' && raw.notes.trim() ? { notes: raw.notes.trim() } : {})
  };
}

function readJsonSafe(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function discoverQcMedia(qcDir, scope) {
  if (!fs.existsSync(qcDir)) return [];
  assertCapturePublished(qcDir);
  const captureMeta = assertCaptureScope(qcDir, scope);
  const entries = fs.readdirSync(qcDir).sort();
  const sidecarCache = new Map();
  const mp4MtimeCache = new Map();

  const getSidecarForStem = (stem) => {
    if (sidecarCache.has(stem)) return sidecarCache.get(stem);
    let sc = readJsonSafe(path.join(qcDir, `${stem}_meta.json`));
    if (!sc && captureMeta?.moves && typeof captureMeta.moves === 'object') {
      const fighterPrefix = captureMeta.fighter ? `${captureMeta.fighter}_` : '';
      const moveKey = fighterPrefix && stem.startsWith(fighterPrefix)
        ? stem.slice(fighterPrefix.length)
        : stem;
      if (captureMeta.moves[moveKey]) sc = captureMeta.moves[moveKey];
    }
    sidecarCache.set(stem, sc || null);
    return sc || null;
  };

  const getMp41xMtime = (stem) => {
    if (mp4MtimeCache.has(stem)) return mp4MtimeCache.get(stem);
    const p = path.join(qcDir, `${stem}_1x.mp4`);
    const mt = fs.existsSync(p) ? fs.statSync(p).mtimeMs : null;
    mp4MtimeCache.set(stem, mt);
    return mt;
  };

  const isStaleRelativeToMp4 = (stem, fullPath) => {
    const mp4Mtime = getMp41xMtime(stem);
    if (mp4Mtime === null) return false;
    const itemMtime = fs.statSync(fullPath).mtimeMs;
    return itemMtime + 1500 < mp4Mtime;
  };

  const media = [];
  for (const name of entries) {
    const fullPath = path.join(qcDir, name);
    if (name.endsWith('_025x.mp4')) {
      const stem = name.slice(0, -'_025x.mp4'.length);
      if (isStaleRelativeToMp4(stem, fullPath)) continue;
      media.push({ kind: 'video_025x', mimeType: 'video/mp4', path: fullPath });
    } else if (name.endsWith('_1x.mp4')) {
      media.push({ kind: 'video_1x', mimeType: 'video/mp4', path: fullPath });
    } else if (name.endsWith('_strip.png')) {
      const stem = name.slice(0, -'_strip.png'.length);
      if (isStaleRelativeToMp4(stem, fullPath)) continue;
      media.push({ kind: 'stride_strip', mimeType: 'image/png', path: fullPath });
    } else {
      const onionMatch = /^(.+)_onion_t(\d+)\.png$/.exec(name);
      if (onionMatch) {
        const stem = onionMatch[1];
        const tick = Number(onionMatch[2]);
        const sidecar = getSidecarForStem(stem);
        if (sidecar) {
          if (Array.isArray(sidecar.onionTicks) && !sidecar.onionTicks.includes(tick)) continue;
          if (!Array.isArray(sidecar.onionTicks) && Array.isArray(sidecar.ticks) && tick >= sidecar.ticks.length) continue;
        }
        if (isStaleRelativeToMp4(stem, fullPath)) continue;
        media.push({ kind: 'onion_skin', mimeType: 'image/png', path: fullPath });
      }
    }
  }
  assertCapturePublished(qcDir);
  return media;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function telemetryMoves(telemetry) {
  if (!isRecord(telemetry)) return {};
  if (Object.hasOwn(telemetry, 'moves')) return isRecord(telemetry.moves) ? telemetry.moves : {};
  return typeof telemetry.move === 'string' ? { [telemetry.move]: telemetry } : {};
}

function snapshotReviewInputs(qcDir, { fighter, reference, threshold }, telemetry) {
  const captureMetaCandidate = path.join(qcDir, 'capture_meta.json');
  const revision = () => {
    const stat = fs.lstatSync(captureMetaCandidate, { bigint: true, throwIfNoEntry: false });
    return stat ? `${stat.dev}:${stat.ino}` : null;
  };
  const initialRevision = revision();
  const media = discoverQcMedia(qcDir, { fighter, ref: reference });
  const captureMetaPath = initialRevision !== null ? captureMetaCandidate : null;
  if (!media.some(item => item.mimeType === 'video/mp4')) {
    return { media, captureMetaPath, files: new Map(), reviewEvidence: null };
  }

  const names = new Set(media.map(item => path.basename(item.path)));
  if (captureMetaPath) names.add(path.basename(captureMetaPath));
  for (const move of ALLOWED_MOVES) {
    const name = `${fighter}_${move}_meta.json`;
    if (fs.existsSync(path.join(qcDir, name))) names.add(name);
  }
  const files = new Map();
  for (const name of [...names].sort()) {
    const bytes = fs.readFileSync(path.join(qcDir, name));
    let json;
    if (name.endsWith('_meta.json')) {
      try { json = JSON.parse(bytes.toString('utf8')); } catch {}
    }
    files.set(name, { json, digest: createHash('sha256').update(bytes).digest('hex') });
  }
  assertCapturePublished(qcDir);
  if (revision() !== initialRevision) throw Error('QC capture evidence changed during review discovery. Retry review.');
  const reviewedInputs = [...files].map(([name, file]) => [name, file.digest]);
  const analyzedMoves = Object.keys(telemetryMoves(telemetry)).sort();
  const reviewEvidence = createHash('sha256')
    .update(JSON.stringify([fighter, reference, threshold, reviewedInputs, analyzedMoves]))
    .digest('hex');
  return { media, captureMetaPath, files, reviewEvidence };
}

function isVisualTelemetryFlag(flag) {
  return typeof flag?.issue === 'string' && VISUAL_FLAG_PREFIXES.some(prefix => flag.issue.startsWith(prefix));
}

function assertionsPass(report, { strictVisual, visualOnly = false }) {
  if (!isRecord(report?.assertions) || !Array.isArray(report.flaggedTicks)) return false;
  if (visualOnly) {
    return VISUAL_ASSERTIONS.every(key => (
      (!strictVisual && !Object.hasOwn(report.assertions, key)) || report.assertions[key] === true
    )) && !report.flaggedTicks.some(isVisualTelemetryFlag);
  }
  const required = ['all_pass', ...POSE_ASSERTIONS, ...(strictVisual ? VISUAL_ASSERTIONS : [])];
  return required.every(key => report.assertions[key] === true)
    && Object.values(report.assertions).every(value => value === true)
    && (!Object.hasOwn(report, 'all_pass') || report.all_pass === true)
    && report.flaggedTicks.length === 0;
}

function repairPassBlocker(qcDir, verdict, telemetry, { strictVisual = false, requiredMoves = [] } = {}, inputs) {
  if (!assertionsPass(telemetry, { strictVisual })) {
    return 'Current pose telemetry must pass all required assertions.';
  }
  const reports = telemetryMoves(telemetry);
  if (!Object.keys(reports).length) return 'Pose telemetry must identify the analyzed capture moves.';

  const { fighter, reference } = verdict;
  const { files, captureMetaPath, reviewEvidence } = inputs ?? snapshotReviewInputs(qcDir, verdict, telemetry);
  if (!reviewEvidence) return 'Current QC capture video is missing.';
  const captureMeta = files.get('capture_meta.json')?.json;
  if (captureMetaPath && (captureMeta?.fighter !== fighter || captureMeta.ref !== reference
      || !isRecord(captureMeta.moves) || Object.keys(captureMeta.moves).some(move => !ALLOWED_MOVES.has(move)))) {
    return 'Capture metadata must match the reviewed fighter, reference and move scope.';
  }

  const poseMoves = new Set([...requiredMoves, ...Object.keys(reports)]);
  const scopedMoves = new Set([...poseMoves, ...Object.keys(captureMeta?.moves ?? {})]);
  for (const move of ALLOWED_MOVES) {
    const stem = `${fighter}_${move}`;
    if (files.has(`${stem}_1x.mp4`) || files.has(`${stem}_025x.mp4`) || files.has(`${stem}_meta.json`)) {
      scopedMoves.add(move);
      if (CORE_POSE_MOVES.has(move)) poseMoves.add(move);
    }
  }
  const specialsExempt = [...poseMoves].some(move => move !== 'specials');
  for (const move of scopedMoves) {
    if (!ALLOWED_MOVES.has(move)) return `Unknown capture move in pose telemetry: ${move}.`;
    const stem = `${fighter}_${move}`;
    const video = files.get(`${stem}_1x.mp4`);
    const sidecar = files.get(`${stem}_meta.json`);
    const meta = sidecar?.json;
    if (!video || meta?.fighter !== fighter || meta.ref !== reference || meta.move !== move
        || !Array.isArray(meta.ticks) || !meta.ticks.length
        || !meta.ticks.every((entry, tick) => entry?.tick === tick)
        || (captureMeta && !isDeepStrictEqual(captureMeta.moves[move], meta))) {
      return `A current 1x clip and valid tick sidecar are required for ${move}.`;
    }
    if (!poseMoves.has(move)) continue;
    const report = reports[move];
    if (report?.move !== move || report.frameCount !== meta.ticks.length
        || report.captureEvidence?.videoSha256 !== video.digest
        || report.captureEvidence?.sidecarSha256 !== sidecar.digest) {
      return `Pose telemetry for ${move} must match the current clip and tick sidecar.`;
    }
    if (!assertionsPass(report, { strictVisual, visualOnly: move === 'specials' && specialsExempt })) {
      return `Pose telemetry for ${move} must pass all required assertions.`;
    }
  }
  if (verdict.reviewEvidence !== reviewEvidence) return 'Critic approval must identify the current review packet.';
  return null;
}

function buildTelemetrySummary(telemetry) {
  if (!telemetry || typeof telemetry !== 'object') return null;
  const flaggedTicks = Array.isArray(telemetry.flaggedTicks) ? telemetry.flaggedTicks : null;
  if (isRecord(telemetry.moves)) {
    const moves = Object.entries(telemetry.moves);
    const specialsExempt = moves.some(([key, report]) => (report?.move ?? key) !== 'specials');
    const aggregateFlags = flaggedTicks?.filter(flag => (
      !specialsExempt || (flag?.captureMove || flag?.move) !== 'specials' || isVisualTelemetryFlag(flag)
    ));
    const flagKey = ft => JSON.stringify([ft?.move, ft?.tick, ft?.pose, ft?.issue, ft?.videoTick, ft?.captureMove, ft?.poseMove]);
    const aggregateFlagKeys = aggregateFlags && new Set(aggregateFlags.map(flagKey));
    const movesSummary = {};
    let assertions = telemetry.assertions;
    for (const [k, m] of moves) {
      if (!isRecord(m)) continue;
      const moveFlags = Array.isArray(m.flaggedTicks) ? m.flaggedTicks : [];
      if (specialsExempt && (m.move ?? k) === 'specials') {
        const visualAssertions = Object.fromEntries(VISUAL_ASSERTIONS.filter(key => Object.hasOwn(m.assertions ?? {}, key))
          .map(key => [key, m.assertions[key]]));
        const visualFlags = moveFlags.filter(isVisualTelemetryFlag);
        if (visualFlags.length || Object.keys(visualAssertions).length) {
          const metrics = Object.fromEntries(Object.entries(m.metrics ?? {}).filter(([key]) => (
            key.startsWith('chroma_green_') || key.startsWith('palette_flicker_')
          )));
          movesSummary[k] = { assertions: visualAssertions, metrics, flaggedTicks: visualFlags };
        }
        // Legacy mixed reports dropped all special flags from the aggregate.
        for (const flag of visualFlags) {
          if (aggregateFlagKeys && !aggregateFlagKeys.has(flagKey(flag))) {
            aggregateFlags.push(flag);
            aggregateFlagKeys.add(flagKey(flag));
          }
        }
        const failed = Object.entries(visualAssertions).filter(([, passed]) => passed !== true);
        if (visualFlags.length || failed.length) {
          assertions = { ...assertions, ...Object.fromEntries(failed), all_pass: false };
        }
        continue;
      }
      movesSummary[k] = {
        assertions: m.assertions,
        metrics: m.metrics,
        flaggedTicks: aggregateFlagKeys ? moveFlags.filter(ft => aggregateFlagKeys.has(flagKey(ft))) : moveFlags
      };
    }
    return {
      assertions,
      metrics: telemetry.metrics,
      flaggedTicks: aggregateFlags ?? Object.values(movesSummary).flatMap(m => m.flaggedTicks),
      moves: movesSummary
    };
  }
  return {
    assertions: telemetry.assertions,
    metrics: telemetry.metrics,
    flaggedTicks: flaggedTicks ?? []
  };
}

function readOptionalTelemetry(telemetryPath) {
  return readJsonSafe(telemetryPath);
}

function withCriticPublication(outDir, publish) {
  fs.mkdirSync(outDir, { recursive: true });
  const deadline = performance.now() + PUBLICATION_TIMEOUT_MS;
  const waitState = new Int32Array(new SharedArrayBuffer(4));
  while (true) {
    const claim = fs.mkdtempSync(path.join(outDir, `.critic-publish-${process.pid}-`));
    try {
      const entries = fs.readdirSync(outDir, { withFileTypes: true });
      const { alive } = listWriteContenders(entries, path.basename(claim), PUBLICATION);
      if (!alive.length) return publish();
    } finally {
      fs.rmdirSync(claim);
    }
    const remaining = deadline - performance.now();
    if (remaining <= 0) {
      const error = Error(`Timed out waiting to publish critic evidence in ${outDir}.`);
      error.code = 'CRITIC_PUBLICATION_BUSY';
      throw error;
    }
    // Withdraw the contender before retrying so competing writers can acquire publication.
    Atomics.wait(waitState, 0, 0, Math.min(remaining, 25 + Math.random() * 50));
  }
}

function publishApiReview(review, outPath, { mode, recovering = false }) {
  const { manifest, response, qcDir, telemetryPath, requireTelemetry, repairPassOptions } = review;
  const { fighter, reference, threshold, reviewEvidence } = manifest;
  const normalized = normalizeVerdict(JSON.parse(response), {
    fighter, reference, threshold, reviewSource: 'api', reviewEvidence,
    telemetry: requireTelemetry ? manifest.telemetrySummary : undefined
  });
  const outDir = path.dirname(outPath);
  const manifestPath = path.join(outDir, 'critic-manifest.json');
  const reviewBlocker = withCriticPublication(outDir, () => {
    const currentTelemetry = readOptionalTelemetry(telemetryPath);
    const currentInputs = snapshotReviewInputs(qcDir, manifest, currentTelemetry);
    if (currentInputs.reviewEvidence !== reviewEvidence) {
      throw Error('QC capture evidence changed during video review. Generate a fresh review packet.');
    }
    const blocker = repairPassOptions && normalized.verdict === 'PASS'
      ? repairPassBlocker(qcDir, normalized, currentTelemetry, repairPassOptions, currentInputs)
      : null;
    if (recovering && blocker) throw Error(`Pending critic review could not be published. ${blocker}`);
    writeFileAtomic(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    writeFileAtomic(path.join(outDir, 'critic_raw_response.json'), response);
    if (!blocker) writeFileAtomic(outPath, JSON.stringify(normalized, null, 2) + '\n');
    return blocker;
  });
  return { mode, manifestPath, outPath, verdict: normalized, ...(reviewBlocker ? { reviewBlocker } : {}) };
}

function recoverPendingReview(review, { fighter, reference, threshold, qcDir, telemetryPath, outPath, mode }) {
  const { manifest, repairPassOptions } = review;
  const validRepairScope = isRecord(repairPassOptions) && typeof repairPassOptions.strictVisual === 'boolean'
    && Array.isArray(repairPassOptions.requiredMoves) && repairPassOptions.requiredMoves.every(move => ALLOWED_MOVES.has(move));
  if (review.schemaVersion !== 1 || review.status !== 'AWAITING_PUBLICATION'
      || manifest?.tool !== 'qc-critic' || manifest.mode !== 'api' || manifest.noVideoGeneration !== true
      || typeof manifest.reference !== 'string' || !FIGHTER_ID_RE.test(manifest.reference)
      || !Number.isInteger(manifest.threshold) || manifest.threshold < 1 || manifest.threshold > 5
      || typeof manifest.reviewEvidence !== 'string' || !SHA256_RE.test(manifest.reviewEvidence)
      || typeof review.response !== 'string' || typeof review.requireTelemetry !== 'boolean'
      || (review.requireTelemetry ? !validRepairScope : repairPassOptions !== undefined)) {
    throw Error('Invalid pending critic review envelope.');
  }
  if (manifest.fighter !== fighter || (reference !== undefined && reference !== manifest.reference)
      || (threshold !== undefined && threshold !== manifest.threshold)
      || qcDir !== review.qcDir || telemetryPath !== review.telemetryPath) {
    throw Error('Pending critic review scope does not match. Use the original fighter, QC directory and telemetry path.');
  }
  return publishApiReview(review, outPath, { mode, recovering: true });
}

function evaluateCritic(options = {}) {
  const fighter = options.fighter;
  if (typeof fighter !== 'string' || !FIGHTER_ID_RE.test(fighter)) {
    throw Error('Usage: node tools/qc/critic.js <id> [--mode manifest|api] [--verdict-file <json>] [--out <json>]');
  }
  const mode = options.mode || 'manifest';
  if (mode !== 'manifest' && mode !== 'api') {
    throw Error(`Invalid --mode "${mode}". Expected manifest or api.`);
  }
  const threshold = options.threshold !== undefined ? Number(options.threshold) : 4;
  if (!Number.isInteger(threshold) || threshold < 1 || threshold > 5) {
    throw Error(`Invalid --threshold "${options.threshold}". Expected integer 1..5.`);
  }

  const rootDir = path.resolve(options.rootDir || resolveDefaultRoot());
  const apiEnv = mode === 'api' && !options.verdictFile ? requireCriticApiEnv(options, rootDir) : undefined;
  const reference = options.ref ?? (fighter === 'rex' ? 'vip' : 'rex');
  if (typeof reference !== 'string' || !FIGHTER_ID_RE.test(reference)) {
    throw Error(`Invalid --ref "${reference}"`);
  }
  const qcDir = path.resolve(options.qcDir || path.join(rootDir, 'artifacts', 'qc', fighter));
  const outPath = path.resolve(options.out || path.join(qcDir, 'critic_verdict.json'));
  const telemetryPath = options.telemetry ? path.resolve(options.telemetry) : path.join(qcDir, 'pose_telemetry.json');

  if (options.verdictFile) {
    const verdictFilePath = path.resolve(options.verdictFile);
    if (!fs.existsSync(verdictFilePath)) {
      throw Error(`Verdict file not found: ${verdictFilePath}`);
    }
    const raw = JSON.parse(fs.readFileSync(verdictFilePath, 'utf8'));
    if (raw?.tool === PENDING_REVIEW_TOOL) {
      return recoverPendingReview(raw, {
        fighter, reference: options.ref, threshold: options.threshold === undefined ? undefined : threshold,
        qcDir, telemetryPath, outPath, mode
      });
    }
    const normalized = normalizeVerdict(raw, { fighter, reference: options.ref, threshold, reviewSource: 'imported' });
    withCriticPublication(path.dirname(outPath), () => writeFileAtomic(outPath, JSON.stringify(normalized, null, 2) + '\n'));
    return { mode, outPath, verdict: normalized };
  }

  const telemetry = readOptionalTelemetry(telemetryPath);
  const telemetrySummary = buildTelemetrySummary(telemetry);
  const reviewScope = { fighter, reference, threshold };
  const { media, captureMetaPath, reviewEvidence } = snapshotReviewInputs(qcDir, reviewScope, telemetry);
  const prompt = buildCriticPrompt(fighter, reference, threshold);
  const manifest = {
    schemaVersion: 1,
    tool: 'qc-critic',
    mode,
    ...(mode === 'manifest' ? { status: 'AWAITING_REVIEW' } : {}),
    noVideoGeneration: true,
    fighter,
    reference,
    threshold,
    rubric: RUBRIC_KEYS,
    media,
    ...(captureMetaPath ? { captureMetaPath } : {}),
    ...(reviewEvidence ? { reviewEvidence } : {}),
    telemetrySummary,
    prompt: mode === 'manifest' && reviewEvidence
      ? `${prompt}\nCopy this manifest's reviewEvidence value into your verdict unchanged.`
      : prompt
  };
  const outDir = path.dirname(outPath);
  const manifestPath = path.join(outDir, 'critic-manifest.json');

  if (mode === 'api') {
    if (options.requireTelemetry && typeof telemetrySummary?.assertions?.all_pass !== 'boolean') {
      throw Error(`Pose telemetry assertions are required for review of repaired frames: ${telemetryPath}`);
    }
    const videos = media.filter(m => m.mimeType === 'video/mp4');
    if (videos.length === 0) {
      throw Error(`No captured MP4 clips found in ${qcDir}. Run tools/qc/capture.js ${fighter} first.`);
    }
    fs.mkdirSync(outDir, { recursive: true });
    const runDir = fs.mkdtempSync(path.join(outDir, '.critic-review-'));
    const runManifestPath = path.join(runDir, 'critic-manifest.json');
    const runOutput = path.join(runDir, 'response.json');
    const runner = fs.existsSync(path.join(rootDir, 'tools', 'qc', 'genai_critic_runner.py'))
      ? path.join(rootDir, 'tools', 'qc', 'genai_critic_runner.py')
      : path.join(REPO_ROOT, 'tools', 'qc', 'genai_critic_runner.py');
    const runnerArgs = [
      'run', '--no-project', '--python', '3.12',
      '--with', GENAI_DEP_SPEC,
      'python3', runner,
      '--manifest', runManifestPath,
      '--media-root', qcDir,
      '--out', runOutput
    ];
    if (options.model) runnerArgs.push('--model', options.model);
    let review;
    try {
      fs.writeFileSync(runManifestPath, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
      execFileSync('uv', runnerArgs, {
        stdio: 'inherit',
        cwd: rootDir,
        env: apiEnv,
        timeout: options.timeoutMs || DEFAULT_CRITIC_TIMEOUT_MS
      });
      if (!fs.existsSync(runOutput)) throw Error('Video critic exited without writing a new review response.');
      review = {
        schemaVersion: 1,
        tool: PENDING_REVIEW_TOOL,
        status: 'AWAITING_PUBLICATION',
        qcDir,
        telemetryPath,
        manifest,
        response: fs.readFileSync(runOutput, 'utf8'),
        requireTelemetry: Boolean(options.requireTelemetry),
        repairPassOptions: options.repairPassOptions
      };
      return publishApiReview(review, outPath, { mode });
    } catch (error) {
      if (error.code !== 'CRITIC_PUBLICATION_BUSY') throw error;
      const pendingPath = `${runDir}.pending-review.json`;
      writeFileAtomic(pendingPath, JSON.stringify(review, null, 2) + '\n');
      throw Error(`${error.message} Recover the pending review using --verdict-file ${pendingPath}`, { cause: error });
    } finally {
      fs.rmSync(runDir, { recursive: true, force: true });
    }
  }

  withCriticPublication(outDir, () => writeFileAtomic(manifestPath, JSON.stringify(manifest, null, 2) + '\n'));
  return { mode, manifestPath, outPath, status: manifest.status };
}

function requireFlagValue(args, i, flag) {
  const next = args[i + 1];
  if (next === undefined || next === '' || next.startsWith('-')) {
    throw Error(`${flag} requires a value`);
  }
  return next;
}

function parseCli(argv) {
  const args = argv.slice(2);
  const opts = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('-') && !opts.fighter) opts.fighter = a;
    else if (a === '--mode') opts.mode = requireFlagValue(args, i++, a);
    else if (a === '--verdict-file') opts.verdictFile = requireFlagValue(args, i++, a);
    else if (a === '--out') opts.out = requireFlagValue(args, i++, a);
    else if (a === '--ref') opts.ref = requireFlagValue(args, i++, a);
    else if (a === '--qc-dir') opts.qcDir = requireFlagValue(args, i++, a);
    else if (a === '--telemetry') opts.telemetry = requireFlagValue(args, i++, a);
    else if (a === '--threshold') opts.threshold = Number(requireFlagValue(args, i++, a));
    else if (a === '--model') opts.model = requireFlagValue(args, i++, a);
    else if (a === '--root') opts.rootDir = requireFlagValue(args, i++, a);
    else if (a === '--load-env') opts.loadEnv = true;
    else if (a === '--env-file') opts.envFile = requireFlagValue(args, i++, a);
    else throw Error(`Unknown option: ${a}`);
  }
  return opts;
}

if (require.main === module) {
  try {
    const opts = parseCli(process.argv);
    const res = evaluateCritic(opts);
    if (res.verdict) {
      console.log(`CRITIC (${res.mode}): ${res.verdict.fighter} vs ${res.verdict.reference} -> ${res.verdict.verdict} (${res.outPath})`);
    } else {
      console.log(`CRITIC (${res.mode}): ${opts.fighter} -> ${res.status} (${res.manifestPath})`);
    }
  } catch (err) {
    console.error('CRITIC ERROR: ' + err.message);
    process.exit(1);
  }
}

module.exports = {
  RUBRIC_KEYS,
  VISUAL_ASSERTIONS,
  ALLOWED_FLAGGED_MOVES,
  VALID_POSE_RE,
  GENAI_DEP_SPEC,
  discoverQcMedia,
  buildTelemetrySummary,
  readOptionalTelemetry,
  repairPassBlocker,
  requireCriticApiEnv,
  withCriticPublication,
  normalizeVerdict,
  evaluateCritic,
  parseCli
};
