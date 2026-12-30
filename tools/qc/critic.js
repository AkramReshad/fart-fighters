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
const {
  ALLOWED_MOVES, DEFAULT_MOVES, SOLE_MASK_FORMAT, SOLE_MASK_MOVES, assertCapturePublished, assertCaptureScope
} = require('./capture.js');
const { REVIEW_MEDIA, isDigest, readMotionInputs } = require('./motion-inputs.js');
const { ROSTER_ORIG5 } = require('./roster.js');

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
  'retreat',
  'crouch', 'dash', 'hit', 'block', 'knockdown', 'throw'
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
const LEGACY_REVIEW_MOVES = ['walk_fwd', 'walk_back', 'walk_stop', 'jab', 'kick', 'specials'];
const POSE_ASSERTIONS = ['ankle_stance_lock_pass', 'hip_y_smooth_pass', 'stride_alternation_pass', 'head_scale_stable_pass'];
const VISUAL_ASSERTIONS = ['chroma_green_clean_pass', 'palette_flicker_pass'];
const VISUAL_FLAG_PREFIXES = ['Chroma-green fringe detected', 'Palette flicker detected'];
const CAPTURE_COVERAGE_ASSERTION = 'capture_coverage_pass';
const SPECIAL_LANDMARK_WARNINGS = /^(?:Stance ankle slide detected|Hip vertical discontinuity|Insufficient stride alternation|Head scale instability)\b/;
const POSE_LANDMARKS = ['hip_y', 'left_ankle_x', 'left_ankle_y', 'right_ankle_x', 'right_ankle_y', 'head_scale'];
const POSE_TICK_FIELDS = new Set([...POSE_LANDMARKS, 'tick', 'detected', 'interpolated', 'confidence', 'bbox', 'hip_y_root_relative']);
const ANKLE_METRICS = ['ankle_min_step_p25', 'ankle_min_step_p50'];
const POSE_METRICS = ['hip_y_max_d1', 'hip_y_max_d2', 'stride_ptp_norm', 'stride_iqr90_norm', 'stride_zero_crossings',
  'head_scale_cv', 'head_scale_ratio'];
const MEASUREMENT_METRICS = new Set([
  ...POSE_METRICS, ...ANKLE_METRICS, 'ankle_stance_samples', 'ankle_longest_unlocked_ticks',
  'ankle_longest_unlocked_ticks_raw', 'ankle_pixel_contact_ticks', 'sole_mask_grounded_samples',
  'hip_sample_scope', 'hip_loaded_fold_ticks', 'hip_contact_fold_ticks', 'hip_pixel_corroboration',
  'stride_repeated_cels_range_norm', 'stride_tracked_ticks', 'stride_max_phase_gap_ticks',
  'head_face_samples', 'head_scale_cv_raw', 'head_scale_ratio_raw', 'head_pixel_corroboration',
  'chroma_green_max_pixels', 'chroma_green_max_tick', 'chroma_green_ticks', 'palette_flicker_max_delta',
  'palette_flicker_tick', 'visual_sample_scope', 'visual_active_segments'
]);
const POSE_SUMMARY_FIELDS = ['schemaVersion', 'side', 'frameCount', 'detectedFrames', 'detectionRate',
  'medianBboxHeight', 'metrics', 'ticks'];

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
    `Watch each take at arcade speed and step through every distinct exposure, including the first and last ticks, loop seams, and guard, walk, jump, and attack transitions. Flag flaws even if they last a single tick.`,
    `Track the same anatomy, head and facial features, costume, and equipment across those exposures. Flag abrupt changes in their size, shape, or volume, extra or missing hands or gear, or a hand or piece of equipment abruptly switching sides. Check the candidate in its own pose sequence as well as against the reference.`,
    `Reject puppet-like motion, disconnected body parts, or mechanical posing that breaks the intended whole-body action or the character's drawn design. Flag the affected frames even when automated measurements pass.`,
    `Return verdict "PASS" only if ALL 6 scores are >= ${threshold} and flaggedTicks is empty.`,
    `Whenever any flaw exists, list exact { move, tick, pose, issue } entries in flaggedTicks[].`,
    `Use move for the capture name. When the tick-to-pose summary maps the frame to a different source move, include that source as poseMove. Use the mapped source moveTick for tick when available.`,
    `If a telemetry flag has captureMove, use it for move and use the flag's move for poseMove.`
  ].join('\n');
}

function isCaptureCoverageFlag(flag) {
  return flag?.check === CAPTURE_COVERAGE_ASSERTION;
}

function captureCoverageDetails(flag) {
  if (!isCaptureCoverageFlag(flag)) return {};
  return {
    check: CAPTURE_COVERAGE_ASSERTION,
    ...(Number.isInteger(flag.videoTick) && flag.videoTick >= 0 ? { videoTick: flag.videoTick } : {})
  };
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
    ...(ALLOWED_MOVES.has(ft?.captureMove) ? { captureMove: ft.captureMove } : {}),
    ...(ft.tickSource === 'modelSimulation' ? { tickSource: ft.tickSource } : {}),
    ...captureCoverageDetails(ft)
  };
}

function validSpecialObservation(item) {
  return isRecord(item) && Number.isSafeInteger(item.videoTick) && item.videoTick >= 0
    && typeof item.observation === 'string' && item.observation.trim().length > 0;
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
        ...(item.captureMove != null ? { captureMove: item.captureMove } : {}),
        ...(item.tickSource === 'modelSimulation' ? { tickSource: item.tickSource } : {}),
        ...captureCoverageDetails(item)
      };
    });
  }

  let specialReview;
  if (raw.specialReview !== undefined) {
    if (!Array.isArray(raw.specialReview) || !raw.specialReview.every(validSpecialObservation)) {
      throw Error('Critic verdict "specialReview" entries require a montage videoTick and a nonblank observation.');
    }
    specialReview = raw.specialReview.map(({ videoTick, observation }) => ({ videoTick, observation: observation.trim() }));
  }

  const telemetryFailed = opts.telemetry?.assertions?.all_pass === false;
  const captureFailures = opts.captureFailures ?? [];
  if (telemetryFailed || captureFailures.length) {
    const known = new Set(flaggedTicks.map(ft => JSON.stringify(ft)));
    for (const flag of [...(telemetryFailed ? opts.telemetry.flaggedTicks ?? [] : []), ...captureFailures]) {
      const normalized = sanitizeTelemetryFlag(flag);
      if (!normalized) continue;
      const key = JSON.stringify(normalized);
      if (known.has(key)) continue;
      flaggedTicks.push(normalized);
      known.add(key);
    }
  }
  const anyBelowThreshold = RUBRIC_KEYS.some(k => scores[k] < threshold);
  const verdict = raw.verdict === 'FAIL' || anyBelowThreshold || flaggedTicks.length > 0
    || telemetryFailed || captureFailures.length ? 'FAIL' : 'PASS';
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
    ...(specialReview && { specialReview }),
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
      if (!getSidecarForStem(stem)?.reviewMedia && isStaleRelativeToMp4(stem, fullPath)) continue;
      media.push({ kind: 'video_025x', mimeType: 'video/mp4', path: fullPath });
    } else if (name.endsWith('_1x.mp4')) {
      media.push({ kind: 'video_1x', mimeType: 'video/mp4', path: fullPath });
    } else if (name.endsWith('_strip.png')) {
      const stem = name.slice(0, -'_strip.png'.length);
      if (!getSidecarForStem(stem)?.reviewMedia && isStaleRelativeToMp4(stem, fullPath)) continue;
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

function specialLandmarkWarnings(telemetry) {
  const reports = telemetryMoves(telemetry);
  if (!DEFAULT_MOVES.every(move => reports[move]?.move === move)) return [];
  const { frameCount, flaggedTicks } = reports.specials;
  if (!Number.isSafeInteger(frameCount) || !Array.isArray(flaggedTicks)) return [];
  return flaggedTicks.filter(flag => (
    !isCaptureCoverageFlag(flag) && typeof flag?.issue === 'string' && SPECIAL_LANDMARK_WARNINGS.test(flag.issue)
    && Number.isSafeInteger(flag.videoTick) && flag.videoTick >= 0 && flag.videoTick < frameCount
  )).sort((a, b) => a.videoTick - b.videoTick);
}

function specialReviewBlocker(verdict, telemetry) {
  const required = [...new Set(specialLandmarkWarnings(telemetry).map(flag => flag.videoTick))];
  if (!required.length) return null;
  const observations = verdict.specialReview;
  if (Array.isArray(observations) && observations.length === required.length && observations.every(validSpecialObservation)
      && required.every(videoTick => observations.some(item => item.videoTick === videoTick))) return null;
  return `Critic approval must include one specialReview observation for each alerted specials montage videoTick (${required.join(', ')}).`;
}

function isRenderedCapture(meta) {
  return isRecord(meta) && (Object.hasOwn(meta, 'atlasGeneration')
    || Object.hasOwn(meta, 'modelContinuity') || (Array.isArray(meta.onionTicks) && Array.isArray(meta.ticks)));
}

function requiresFullCoverage(captureMeta, moves) {
  return captureMeta?.requireFullCoverage === true
    || DEFAULT_MOVES.every(move => moves.has(move))
    || (Object.values(captureMeta?.moves ?? {}).some(isRenderedCapture)
      && LEGACY_REVIEW_MOVES.every(move => moves.has(move)));
}

function captureScenario(capture) {
  return [capture?.atlasGeneration, capture?.captureMode, capture?.facing, capture?.wall, capture?.motionInputs];
}

function validCaptureScenario(capture) {
  const [atlasGeneration, mode, facing, wall] = captureScenario(capture);
  return typeof atlasGeneration === 'string' && SHA256_RE.test(atlasGeneration)
    && ['built', 'draft'].includes(mode) && ['left', 'right'].includes(facing)
    && [null, 'self', 'rival'].includes(wall);
}

function captureReviewEvidence({ fighter, reference, threshold }, proof, telemetry) {
  return createHash('sha256').update(JSON.stringify([
    fighter, reference, threshold, proof.schemaVersion, proof.mediaSha256, captureScenario(proof), proof.complete, telemetry
  ])).digest('hex');
}

function capturedReviewMedia(reviewMedia, videoSha256, files, stem) {
  return reviewMedia?.videoSha256 === videoSha256 && Object.entries(REVIEW_MEDIA).every(([key, suffix]) => (
    isDigest(reviewMedia?.[key]) && (!files || files.get(stem + suffix)?.digest === reviewMedia[key])
  ));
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
  const captureMeta = files.get('capture_meta.json')?.json;
  const sidecars = [...ALLOWED_MOVES].map(move => files.get(`${fighter}_${move}_meta.json`)?.json);
  const rendered = sidecars.filter(isRenderedCapture);
  const takes = new Set([...ALLOWED_MOVES].filter(move => files.has(`${fighter}_${move}_1x.mp4`)));
  const incompleteMove = DEFAULT_MOVES.find(move => {
    const stem = `${fighter}_${move}`;
    const sidecar = files.get(`${stem}_meta.json`)?.json;
    return !capturedReviewMedia(sidecar?.reviewMedia, files.get(`${stem}_1x.mp4`)?.digest, files, stem);
  });
  const fullCoverage = requiresFullCoverage(captureMeta, takes);
  const realCapture = fullCoverage || rendered.length > 0;
  const captureFailures = rendered.flatMap(meta => (
    Array.isArray(meta.modelContinuity?.failures)
      ? meta.modelContinuity.failures.map(failure => ({ ...failure, captureMove: meta.move, tickSource: 'modelSimulation' }))
      : []
  ));
  const captureProof = realCapture ? {
    schemaVersion: 2,
    mediaSha256: createHash('sha256').update(JSON.stringify(reviewedInputs)).digest('hex'),
    atlasGeneration: rendered[0]?.atlasGeneration ?? null,
    captureMode: rendered[0]?.captureMode ?? null,
    facing: rendered[0]?.facing,
    wall: rendered[0]?.wall,
    motionInputs: rendered[0]?.motionInputs,
    complete: incompleteMove === undefined
  } : null;
  const analyzedMoves = Object.keys(telemetryMoves(telemetry)).sort();
  let reviewEvidence = null;
  if (media.some(item => item.mimeType === 'video/mp4')) {
    reviewEvidence = captureProof
      ? captureReviewEvidence({ fighter, reference, threshold }, captureProof, telemetry)
      : createHash('sha256').update(JSON.stringify([fighter, reference, threshold, reviewedInputs, analyzedMoves])).digest('hex');
  }
  return { media, captureMetaPath, files, reviewEvidence, captureProof, captureFailures, fullCoverage, incompleteMove };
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

function modelContinuityPass(proof, fighter) {
  return proof?.schemaVersion === 1 && proof.fighter === fighter
    && Number.isSafeInteger(proof.checks) && proof.checks > 0
    && isRecord(proof.metrics) && Object.keys(proof.metrics).length > 0
    && Array.isArray(proof.failures) && proof.failures.length === 0;
}

function matchingCaptureIdentity(report, capture) {
  return isDeepStrictEqual(captureScenario(report), captureScenario(capture));
}

function validGroundedSoleProof(report, sidecar) {
  const samples = report?.metrics?.sole_mask_grounded_samples;
  if (report?.soleMaskFormat !== SOLE_MASK_FORMAT || !Number.isSafeInteger(report.frameCount)
      || !Number.isSafeInteger(samples) || samples <= 0 || samples > report.frameCount) return false;
  if ((report.move === 'walk_fwd' || report.move === 'walk_back') && samples !== report.frameCount) return false;
  return !sidecar || (sidecar.soleMaskFormat === SOLE_MASK_FORMAT
    && samples === sidecar.ticks.filter(tick => tick?.grounded === true).length);
}

function hasCompetingMeasurements(report) {
  return Object.keys(report).some(key => /measurements(?:sha256)?$/i.test(key));
}

function validPoseTick(tick, index) {
  if (!isRecord(tick) || tick.tick !== index || typeof tick.detected !== 'boolean'
      || tick.interpolated !== !tick.detected || !POSE_LANDMARKS.every(key => Number.isFinite(tick[key]))
      || (Object.hasOwn(tick, 'hip_y_root_relative') && !Number.isFinite(tick.hip_y_root_relative))
      || !Object.keys(tick).every(key => POSE_TICK_FIELDS.has(key))) return false;
  if (!tick.detected) return tick.confidence === 0 && tick.bbox === null;
  return Number.isFinite(tick.confidence) && tick.confidence >= 0 && tick.confidence <= 1
    && Array.isArray(tick.bbox) && tick.bbox.length === 4 && tick.bbox.every(Number.isFinite)
    && tick.bbox[2] > tick.bbox[0] && tick.bbox[3] > tick.bbox[1];
}

function validPoseMeasurements(report, move) {
  if (report?.move !== move || report.schemaVersion !== 1 || report.side !== 'left'
      || !isRecord(report.metrics) || !Array.isArray(report.ticks)
      || !Number.isSafeInteger(report.frameCount) || report.frameCount <= 0
      || hasCompetingMeasurements(report)
      || !Object.keys(report.metrics).every(key => MEASUREMENT_METRICS.has(key))) return false;
  const { metrics, ticks, frameCount, detectedFrames, detectionRate, medianBboxHeight } = report;
  const visualOnly = move === 'specials';
  if (visualOnly && detectedFrames === 0) return detectionRate === 0 && medianBboxHeight === 0 && ticks.length === 0;
  return ticks.length === frameCount && ticks.every(validPoseTick)
    && detectedFrames === ticks.filter(tick => tick.detected).length && detectedFrames > 0
    && Number.isFinite(detectionRate) && Math.abs(detectionRate - detectedFrames / frameCount) <= 0.0001
    && Number.isFinite(medianBboxHeight) && medianBboxHeight > 0
    && (visualOnly || (detectedFrames >= 3 && detectionRate >= 0.5 && ticks.every(tick => tick.head_scale > 0)))
    && POSE_METRICS.every(key => Number.isFinite(metrics[key]) && metrics[key] >= 0)
    && ANKLE_METRICS.every(key => (visualOnly && metrics[key] === null) || (Number.isFinite(metrics[key]) && metrics[key] >= 0));
}

function poseMeasurementsBlocker(telemetry, reports) {
  const primary = reports[telemetry.move];
  if (!isRecord(primary) || hasCompetingMeasurements(telemetry)
      || !POSE_SUMMARY_FIELDS.every(key => isDeepStrictEqual(telemetry[key], primary[key]))) {
    return 'The telemetry summary must match the primary capture pose measurements.';
  }
  for (const [move, report] of Object.entries(reports)) {
    if (!validPoseMeasurements(report, move)) return `Telemetry for ${move} must contain rendered pose measurements.`;
  }
  return null;
}

function captureTelemetryBlocker(qcDir, scope, telemetry,
  { strictVisual = false, requiredMoves = [], rootDir = REPO_ROOT } = {}, inputs = snapshotReviewInputs(qcDir, scope, telemetry)) {
  const { fighter, reference } = scope;
  const { files, captureMetaPath, reviewEvidence, captureProof, captureFailures, fullCoverage, incompleteMove } = inputs;
  if (captureFailures.length) return 'Current rendered model continuity failed.';
  strictVisual ||= fullCoverage;
  if (!assertionsPass(telemetry, { strictVisual })) {
    return 'Current pose telemetry must pass all required assertions.';
  }
  const reports = telemetryMoves(telemetry);
  if (!Object.keys(reports).length) return 'Pose telemetry must identify the analyzed capture moves.';

  if (!reviewEvidence) return 'Current QC capture video is missing.';
  const captureMeta = files.get('capture_meta.json')?.json;
  if (captureMetaPath && (captureMeta?.fighter !== fighter || captureMeta.ref !== reference
      || !isRecord(captureMeta.moves) || Object.keys(captureMeta.moves).some(move => !ALLOWED_MOVES.has(move)))) {
    return 'Capture metadata must match the reviewed fighter, reference and move scope.';
  }
  if (captureProof) {
    if (fullCoverage && !captureProof.complete) {
      return `Full QC requires current captures for all ${DEFAULT_MOVES.length} moves. ${incompleteMove} needs matched 1x, 0.25x, strip and tick sidecar evidence.`;
    }
    const currentMotion = readMotionInputs(rootDir, fighter, reference, { draft: captureProof.captureMode === 'draft' });
    if (!captureMeta || !validCaptureScenario(captureProof)
        || !currentMotion || captureProof.atlasGeneration !== currentMotion.candidate.atlasGeneration
        || !isDeepStrictEqual(captureProof.motionInputs, currentMotion)) {
      return 'Capture metadata must identify the current packed fighter generation and loaded motion inputs for both fighters.';
    }
    if (fullCoverage && telemetry.assertions[CAPTURE_COVERAGE_ASSERTION] !== true) {
      return 'Full QC telemetry must prove rendered capture coverage.';
    }
  }

  const poseMoves = new Set([...requiredMoves, ...Object.keys(reports), ...(fullCoverage ? DEFAULT_MOVES : [])]);
  const scopedMoves = new Set([...poseMoves, ...Object.keys(captureMeta?.moves ?? {})]);
  for (const move of ALLOWED_MOVES) {
    const stem = `${fighter}_${move}`;
    if (files.has(`${stem}_1x.mp4`) || files.has(`${stem}_025x.mp4`) || files.has(`${stem}_meta.json`)) {
      scopedMoves.add(move);
      if (captureProof || CORE_POSE_MOVES.has(move)) poseMoves.add(move);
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
    if (captureProof && (!matchingCaptureIdentity(meta, captureProof) || !matchingCaptureIdentity(report, meta))) {
      return `Capture and pose telemetry for ${move} must match the reviewed generation and scenario.`;
    }
    if (fullCoverage && !isDeepStrictEqual(report.reviewMedia, meta.reviewMedia)) {
      return `Pose telemetry for ${move} must identify all captured review media.`;
    }
    if (captureProof && report.assertions?.[CAPTURE_COVERAGE_ASSERTION] !== true) {
      return `Pose telemetry for ${move} must prove rendered capture coverage.`;
    }
    if (fullCoverage && SOLE_MASK_MOVES.has(move) && !validGroundedSoleProof(report, meta)) {
      return `Pose telemetry for ${move} must prove grounded sole masks from the current tick sidecar.`;
    }
    if (captureProof && move === 'guard' && (!modelContinuityPass(meta.modelContinuity, fighter)
        || !isDeepStrictEqual(report.modelContinuity, meta.modelContinuity)
        || report.assertions?.model_continuity_pass !== true
        || (fullCoverage && telemetry.assertions.model_continuity_pass !== true))) {
      return 'Guard pose telemetry must prove current rendered model continuity.';
    }
    if (!assertionsPass(report, { strictVisual, visualOnly: move === 'specials' && specialsExempt })) {
      return `Pose telemetry for ${move} must pass all required assertions.`;
    }
  }
  return fullCoverage ? poseMeasurementsBlocker(telemetry, reports) : null;
}

function repairPassBlocker(qcDir, verdict, telemetry, options, inputs) {
  const blocker = captureTelemetryBlocker(qcDir, verdict, telemetry, options, inputs);
  if (blocker) return blocker;
  if (verdict.reviewEvidence !== inputs.reviewEvidence) return 'Critic approval must identify the current review packet.';
  return inputs.captureProof?.complete ? specialReviewBlocker(verdict, telemetry) : null;
}

function releaseMotionBlocker(rootDir, fighter, capture, reference = capture?.motionInputs?.reference?.id) {
  const currentMotion = readMotionInputs(rootDir, fighter, reference);
  if (!currentMotion || capture?.captureMode !== 'built'
      || capture?.atlasGeneration !== currentMotion.candidate.atlasGeneration
      || !isDeepStrictEqual(capture?.motionInputs, currentMotion)) {
    const changed = currentMotion && Object.keys(currentMotion).filter(key => (
      !isDeepStrictEqual(capture?.motionInputs?.[key], currentMotion[key])
    ));
    const detail = changed?.length ? ` (${changed.join(', ')} inputs differ)` : '';
    return `Release requires current loaded motion inputs for both fighters${detail}.`;
  }
  return null;
}

function releaseTelemetryBlocker(rootDir, fighter, telemetry, reference = telemetryMoves(telemetry).guard?.motionInputs?.reference?.id) {
  const reports = telemetryMoves(telemetry);
  const guard = reports.guard;
  if (!assertionsPass(telemetry, { strictVisual: true })
      || telemetry.assertions[CAPTURE_COVERAGE_ASSERTION] !== true
      || telemetry.assertions.model_continuity_pass !== true) {
    return 'Release requires passing pose, visual and rendered model continuity telemetry.';
  }
  const motionBlocker = releaseMotionBlocker(rootDir, fighter, guard, reference);
  if (motionBlocker) return motionBlocker;
  for (const move of DEFAULT_MOVES) {
    const report = reports[move];
    if (report?.move !== move || !validCaptureScenario(report) || report.captureMode !== 'built'
        || !matchingCaptureIdentity(report, guard)
        || !capturedReviewMedia(report.reviewMedia, report.captureEvidence?.videoSha256)
        || !isDigest(report.captureEvidence?.sidecarSha256)
        || report.assertions?.[CAPTURE_COVERAGE_ASSERTION] !== true
        || !assertionsPass(report, { strictVisual: true, visualOnly: move === 'specials' })) {
      return `Release requires passing ${move} telemetry for the current built fighter.`;
    }
    if (SOLE_MASK_MOVES.has(move) && !validGroundedSoleProof(report)) {
      return `Release requires validated grounded sole masks for ${move}.`;
    }
  }
  if (!modelContinuityPass(guard.modelContinuity, fighter) || guard.assertions?.model_continuity_pass !== true) {
    return 'Release guard telemetry must prove rendered model continuity.';
  }
  return poseMeasurementsBlocker(telemetry, reports);
}

function releaseReviewBlocker(rootDir, verdict, telemetry, fighter = verdict?.fighter) {
  if (!isRecord(verdict) || verdict.fighter !== fighter || !ROSTER_ORIG5.includes(verdict.reference)) {
    return 'Critic approval must identify the requested fighter and an original roster reference.';
  }
  if (verdict.verdict !== 'PASS' || !['imported', 'api'].includes(verdict.reviewSource)
      || !Array.isArray(verdict.flaggedTicks) || verdict.flaggedTicks.length) {
    return 'Critic approval requires an imported or API PASS with no flagged frames.';
  }
  if (!Number.isInteger(verdict.threshold) || verdict.threshold < 4 || verdict.threshold > 5
      || RUBRIC_KEYS.some(key => !Number.isInteger(verdict.scores?.[key])
        || verdict.scores[key] < verdict.threshold || verdict.scores[key] > 5)) {
    return 'Critic approval requires a release threshold of at least 4 and passing scores for every rubric dimension.';
  }
  const blocker = releaseTelemetryBlocker(rootDir, fighter, telemetry, verdict.reference);
  if (blocker) return blocker;
  const proof = verdict.captureProof;
  if (proof?.schemaVersion !== 2 || proof.complete !== true
      || !matchingCaptureIdentity(proof, telemetryMoves(telemetry).guard)
      || !SHA256_RE.test(proof.mediaSha256 ?? '')
      || captureReviewEvidence(verdict, proof, telemetry) !== verdict.reviewEvidence) {
    return 'Critic approval must identify all release captures and telemetry for the current built fighter.';
  }
  return specialReviewBlocker(verdict, telemetry);
}

function reviewCapturedVerdict(qcDir, verdict, telemetry, options, inputs) {
  const reviewBlocker = verdict.verdict === 'PASS' && (options || inputs.captureProof)
    ? repairPassBlocker(qcDir, verdict, telemetry, options, inputs)
    : null;
  if (!reviewBlocker && verdict.verdict === 'PASS' && inputs.captureProof) {
    verdict.captureProof = inputs.captureProof;
  }
  return reviewBlocker;
}

function buildTelemetrySummary(telemetry, { complete = false } = {}) {
  if (!telemetry || typeof telemetry !== 'object') return null;
  const flaggedTicks = Array.isArray(telemetry.flaggedTicks) ? telemetry.flaggedTicks : null;
  if (isRecord(telemetry.moves)) {
    const moves = Object.entries(telemetry.moves);
    const specialsExempt = moves.some(([key, report]) => (report?.move ?? key) !== 'specials');
    const specialCheck = flag => isVisualTelemetryFlag(flag) || isCaptureCoverageFlag(flag);
    const aggregateFlags = flaggedTicks?.filter(flag => (
      !specialsExempt || (flag?.captureMove || flag?.move) !== 'specials' || specialCheck(flag)
    ));
    const flagKey = ft => JSON.stringify([
      ft?.move, ft?.tick, ft?.pose, ft?.issue, ft?.videoTick, ft?.captureMove, ft?.poseMove, ft?.check
    ]);
    const aggregateFlagKeys = aggregateFlags && new Set(aggregateFlags.map(flagKey));
    const movesSummary = {};
    let assertions = telemetry.assertions;
    for (const [k, m] of moves) {
      if (!isRecord(m)) continue;
      const moveFlags = Array.isArray(m.flaggedTicks) ? m.flaggedTicks : [];
      if (specialsExempt && (m.move ?? k) === 'specials') {
        const specialAssertions = Object.fromEntries([...VISUAL_ASSERTIONS, CAPTURE_COVERAGE_ASSERTION]
          .filter(key => Object.hasOwn(m.assertions ?? {}, key)).map(key => [key, m.assertions[key]]));
        const specialFlags = moveFlags.filter(specialCheck);
        if (specialFlags.length || Object.keys(specialAssertions).length) {
          const metrics = Object.fromEntries(Object.entries(m.metrics ?? {}).filter(([key]) => (
            key.startsWith('chroma_green_') || key.startsWith('palette_flicker_')
          )));
          movesSummary[k] = { assertions: specialAssertions, metrics, flaggedTicks: specialFlags };
        }
        // Legacy mixed reports dropped all special flags from the aggregate.
        for (const flag of specialFlags) {
          if (aggregateFlagKeys && !aggregateFlagKeys.has(flagKey(flag))) {
            aggregateFlags.push(flag);
            aggregateFlagKeys.add(flagKey(flag));
          }
        }
        const failed = Object.entries(specialAssertions).filter(([, passed]) => passed !== true);
        if (specialFlags.length || failed.length) {
          assertions = { ...assertions, ...Object.fromEntries(failed), all_pass: false };
        }
        continue;
      }
      movesSummary[k] = {
        assertions: m.assertions,
        metrics: m.metrics,
        ...(m.modelContinuity && { modelContinuity: m.modelContinuity }),
        flaggedTicks: aggregateFlagKeys ? moveFlags.filter(ft => aggregateFlagKeys.has(flagKey(ft))) : moveFlags
      };
    }
    const specialWarnings = complete ? specialLandmarkWarnings(telemetry) : [];
    return {
      assertions,
      metrics: telemetry.metrics,
      flaggedTicks: aggregateFlags ?? Object.values(movesSummary).flatMap(m => m.flaggedTicks),
      ...(specialWarnings.length && { specialWarnings }),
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

function publishApiReview(review, outPath, { mode, rootDir, recovering = false }) {
  const { manifest, response, qcDir, telemetryPath, requireTelemetry, repairPassOptions } = review;
  const { fighter, reference, threshold, reviewEvidence } = manifest;
  let normalized;
  const outDir = path.dirname(outPath);
  const manifestPath = path.join(outDir, 'critic-manifest.json');
  const reviewBlocker = withCriticPublication(outDir, () => {
    const currentTelemetry = readOptionalTelemetry(telemetryPath);
    const currentInputs = snapshotReviewInputs(qcDir, manifest, currentTelemetry);
    if (currentInputs.reviewEvidence !== reviewEvidence) {
      throw Error('QC capture evidence changed during video review. Generate a fresh review packet.');
    }
    normalized = normalizeVerdict(JSON.parse(response), {
      fighter, reference, threshold, reviewSource: 'api', reviewEvidence,
      telemetry: requireTelemetry || currentInputs.captureProof ? manifest.telemetrySummary : undefined,
      captureFailures: currentInputs.captureFailures
    });
    const scope = requireTelemetry || currentInputs.captureProof ? { ...repairPassOptions, rootDir } : undefined;
    const blocker = reviewCapturedVerdict(qcDir, normalized, currentTelemetry, scope, currentInputs);
    if (recovering && blocker) throw Error(`Pending critic review could not be published. ${blocker}`);
    writeFileAtomic(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    writeFileAtomic(path.join(outDir, 'critic_raw_response.json'), response);
    if (!blocker) writeFileAtomic(outPath, JSON.stringify(normalized, null, 2) + '\n');
    return blocker;
  });
  return reviewBlocker
    ? { mode, manifestPath, outPath, status: 'AWAITING_REVIEW', reviewBlocker }
    : { mode, manifestPath, outPath, verdict: normalized };
}

function recoverPendingReview(review, { fighter, reference, threshold, qcDir, telemetryPath, outPath, mode, rootDir }) {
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
  return publishApiReview(review, outPath, { mode, rootDir, recovering: true });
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
        qcDir, telemetryPath, outPath, mode, rootDir
      });
    }
    return withCriticPublication(path.dirname(outPath), () => {
      const scope = { fighter, reference: options.ref ?? raw?.reference ?? reference, threshold };
      const telemetry = readOptionalTelemetry(telemetryPath);
      const inputs = snapshotReviewInputs(qcDir, scope, telemetry);
      const verdict = normalizeVerdict(raw, {
        ...scope, reviewSource: 'imported', captureFailures: inputs.captureFailures
      });
      const reviewBlocker = reviewCapturedVerdict(qcDir, verdict, telemetry,
        inputs.captureProof ? { rootDir } : undefined, inputs);
      if (reviewBlocker) return { mode, outPath, status: 'AWAITING_REVIEW', reviewBlocker };
      writeFileAtomic(outPath, JSON.stringify(verdict, null, 2) + '\n');
      return { mode, outPath, verdict };
    });
  }

  const telemetry = readOptionalTelemetry(telemetryPath);
  const reviewScope = { fighter, reference, threshold };
  const { media, captureMetaPath, reviewEvidence, captureProof } = snapshotReviewInputs(qcDir, reviewScope, telemetry);
  const telemetrySummary = buildTelemetrySummary(telemetry, { complete: captureProof?.complete });
  let prompt = buildCriticPrompt(fighter, reference, threshold);
  if (telemetrySummary?.specialWarnings?.length) {
    prompt += '\nInspect the specials montage at every unique videoTick in telemetrySummary.specialWarnings and inspect its neighboring frames. '
      + 'videoTick is the zero-based frame index in the full montage. The tick field identifies a position in the source action. '
      + 'For PASS include one specialReview entry { videoTick, observation } per alerted frame with a concrete visual observation. '
      + 'Record any visible defect in flaggedTicks and return FAIL.';
  }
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
      return publishApiReview(review, outPath, { mode, rootDir });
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
    if (res.reviewBlocker) {
      console.error(`CRITIC (${res.mode}): ${opts.fighter} -> ${res.status}. ${res.reviewBlocker}`);
      process.exitCode = 1;
    } else if (res.verdict) {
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
  isCaptureCoverageFlag,
  isRenderedCapture,
  requiresFullCoverage,
  snapshotReviewInputs,
  captureTelemetryBlocker,
  reviewCapturedVerdict,
  releaseMotionBlocker,
  releaseTelemetryBlocker,
  releaseReviewBlocker,
  requireCriticApiEnv,
  withCriticPublication,
  normalizeVerdict,
  evaluateCritic,
  parseCli
};
