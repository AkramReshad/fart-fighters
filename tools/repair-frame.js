// Surgical single-frame animation repair driver for Fart Fighters (M2).
// Binds previous/next approved neighbor PNGs + target archetype template + locked model sheet
// + critic/QC issue description. Supports --mode manifest|api and direct --raw/--input surgical apply,
// updating ONLY the target pose PNG & pose metadata while leaving all unflagged PNGs, timeline,
// and boxes byte-identical. Strictly still-frame PNG generation: zero video generation.

const fs = require('node:fs');
const path = require('node:path');
const { resolveModelSheets, resolveGuardAnchor } = require('./gen-fighter.js');
const { resolveArchetype, registerFrame, assertUnsharedPoseOutput } = require('./register-frame.js');
const {
  withFighterRegistration, withFighterSourceRead, captureFighterSourceState, assertFighterSourceUnchanged
} = require('./fighter-registration.js');
const { withImageOutputOwnership } = require('./image-output.js');
const { validateFighterDir, MOVE_NAMES } = require('./validate-source.js');
const {
  DEFAULT_GEMINI_IMAGE_MODEL,
  validateApiOptions,
  validateImageAspectRatio,
  prepareImageApiEnv,
  imageRunnerPathOptions,
  runImageRunner,
  resolveTemplateMoveJson,
  footPlantInstruction,
  requireArg,
  writeFileAtomic
} = require('./gen-common.js');

const ROOT = path.resolve(__dirname, '..');
const UNREPAIRABLE_VERDICT_MOVES = new Set(['specials', 'sn', 'ss', 'sd', 'sb', 'sx', 'cp', 'sweep', 'jp', 'jk']);
const SAFE_POSE_ID_RE = /^[a-zA-Z0-9_:-]+$/;

function normalizeMoveName(move) {
  if (!move) return move;
  if (move === 'walk_fwd' || move === 'walk_back' || move === 'retreat') return 'walk';
  if (move === 'walk_stop') return 'walk-stop';
  if (move === 'idle') return 'guard';
  return move;
}

function validateRepairItem(item) {
  if (!MOVE_NAMES.has(item.move) && !(item.fromVerdict && UNREPAIRABLE_VERDICT_MOVES.has(item.move))) {
    throw Error(
      `Invalid --move "${item.move}". Expected one of: ${[...MOVE_NAMES].join(', ')}`
    );
  }
  if (item.pose !== undefined && item.pose !== null) {
    if (typeof item.pose !== 'string' || !SAFE_POSE_ID_RE.test(item.pose)) {
      throw Error(
        `Invalid --pose "${item.pose}". Pose ID must match ${SAFE_POSE_ID_RE}.`
      );
    }
  }
}

function parseRepairTick(tick) {
  if (tick == null) return undefined;
  if (typeof tick !== 'number' && (typeof tick !== 'string' || !tick.trim())) {
    throw Error(`Invalid --tick "${tick}". Expected a non-negative integer.`);
  }
  return Number(tick);
}

function resolveRepairTarget(moveMeta, { tick, pose, fromVerdict = false }) {
  const poseExists = Boolean(pose && moveMeta.poses.some(p => p.id === pose));

  if (tick !== undefined && (!Number.isInteger(tick) || tick < 0)) {
    if (!(fromVerdict && poseExists)) {
      throw Error(`Invalid --tick "${tick}". Expected a non-negative integer.`);
    }
  }

  if (Number.isInteger(tick) && tick >= 0) {
    const tlIdx = moveMeta.timeline.findIndex(e => e.tick <= tick && tick < e.tick + e.duration);
    if (tlIdx >= 0) {
      const targetId = moveMeta.timeline[tlIdx].pose;
      if (!pose || targetId === pose) {
        const poseIdx = moveMeta.poses.findIndex(p => p.id === targetId);
        if (poseIdx < 0) throw Error(`Timeline pose "${targetId}" missing from poses[]`);
        return { poseIdx, poseObj: moveMeta.poses[poseIdx], tlIdx, tick };
      }
      if (!(fromVerdict && poseExists)) {
        throw Error(`Tick ${tick} in ${moveMeta.move}/move.json belongs to pose "${targetId}", not "${pose}"`);
      }
    } else if (!(fromVerdict && poseExists)) {
      throw Error(`Tick ${tick} out of range for ${moveMeta.move} (cycleTicks=${moveMeta.cycleTicks})`);
    }
  }

  if (pose) {
    const poseIdx = moveMeta.poses.findIndex(p => p.id === pose);
    if (poseIdx < 0) throw Error(`Pose "${pose}" not found in ${moveMeta.move}/move.json`);
    const tlIdx = moveMeta.timeline.findIndex(e => e.pose === pose);
    const resolvedTick = tlIdx >= 0 ? moveMeta.timeline[tlIdx].tick : 0;
    return {
      poseIdx,
      poseObj: moveMeta.poses[poseIdx],
      tlIdx: tlIdx >= 0 ? tlIdx : 0,
      tick: resolvedTick
    };
  }
  throw Error('repairFrame requires --pose <poseId> or a valid non-negative integer --tick <T>');
}

function resolveTemplatePose(tpl, targetPose, poseIdx, totalPoses) {
  const basePoseId = targetPose.id.replace(/(?:_t\d+|_fall)+$/, '');
  if (targetPose.smear) {
    const smearIdMatch = tpl.poses.find(
      p => p.smear === true && (p.id === basePoseId || p.id === `${basePoseId}_smear`)
    );
    if (smearIdMatch) return smearIdMatch;
    const smearMatch = tpl.poses.find(p => p.smear === true);
    if (smearMatch) return smearMatch;
  }
  let match = tpl.poses.find(p => !p.smear && (p.id === basePoseId || p.id === `${basePoseId}_smear`));
  if (match) return match;
  const planted = targetPose.footPlant?.planted;
  if (planted) {
    const samePlant = tpl.poses.filter(p => p.footPlant?.planted === planted);
    const smearFiltered = samePlant.filter(p => Boolean(p.smear) === Boolean(targetPose.smear));
    const candidates = smearFiltered.length ? smearFiltered : samePlant;
    if (candidates.length) {
      const ratio = totalPoses > 1 ? poseIdx / (totalPoses - 1) : 0;
      const scaledIdx = Math.round(ratio * (tpl.poses.length - 1));
      return candidates.reduce((best, p) => {
        const bIdx = tpl.poses.indexOf(best);
        const pIdx = tpl.poses.indexOf(p);
        return Math.abs(pIdx - scaledIdx) < Math.abs(bIdx - scaledIdx) ? p : best;
      });
    }
  }
  if (targetPose.celNumber !== undefined) {
    match = tpl.poses.find(p => Boolean(p.smear) === Boolean(targetPose.smear) && p.celNumber === targetPose.celNumber);
    if (match) return match;
  }
  const samePolarity = tpl.poses.filter(p => Boolean(p.smear) === Boolean(targetPose.smear));
  const pool = samePolarity.length ? samePolarity : tpl.poses;
  const scaledIdx = Math.round((totalPoses > 1 ? poseIdx / (totalPoses - 1) : 0) * (tpl.poses.length - 1));
  return pool.reduce((best, p) => {
    const bIdx = tpl.poses.indexOf(best);
    const pIdx = tpl.poses.indexOf(p);
    return Math.abs(pIdx - scaledIdx) < Math.abs(bIdx - scaledIdx) ? p : best;
  });
}

function findNeighborFrames(moveMeta, target, moveDir, guardAnchorPath, flaggedPoses = new Set()) {
  const tl = moveMeta.timeline;
  const isCyclic = moveMeta.move === 'walk' || moveMeta.move === 'guard';
  const poseById = new Map(moveMeta.poses.map(p => [p.id, p]));
  const targetId = target.poseObj.id;

  let prevPath = null;
  for (let step = 1; step < tl.length; step++) {
    const idx = target.tlIdx - step;
    const wrapped = isCyclic ? (idx + tl.length) % tl.length : idx;
    if (wrapped < 0 || wrapped >= tl.length) break;
    const candId = tl[wrapped].pose;
    if (candId === targetId || flaggedPoses.has(candId)) continue;
    const pObj = poseById.get(candId);
    const pFile = pObj ? path.join(moveDir, pObj.file) : null;
    if (pFile && fs.existsSync(pFile)) {
      prevPath = pFile;
      break;
    }
  }
  if (!prevPath && guardAnchorPath) {
    prevPath = guardAnchorPath;
  }

  let nextPath = null;
  for (let step = 1; step < tl.length; step++) {
    const idx = target.tlIdx + step;
    const wrapped = isCyclic ? idx % tl.length : idx;
    if (wrapped < 0 || wrapped >= tl.length) break;
    const candId = tl[wrapped].pose;
    if (candId === targetId || flaggedPoses.has(candId)) continue;
    const pObj = poseById.get(candId);
    const pFile = pObj ? path.join(moveDir, pObj.file) : null;
    if (pFile && fs.existsSync(pFile)) {
      nextPath = pFile;
      break;
    }
  }
  if (!nextPath && guardAnchorPath) {
    nextPath = guardAnchorPath;
  }

  return { prevNeighborPng: prevPath, nextNeighborPng: nextPath };
}

function buildRepairPrompt({ fighter, sheetInfo, move, tick, poseId, isSmear, footPlant, issueText, turnaroundBasename, guardAnchorBasename, templateBasename, prevBasename, nextBasename }) {
  const magClause = sheetInfo.disambiguate ? ` ${sheetInfo.disambiguate}` : '';
  const smearClause = isSmear
    ? '1-Frame Smear Cel: preserve crisp on-model head, torso, and support leg; apply hand-inked 1980s-90s arcade smear streaks ONLY to the striking limb.'
    : 'Crisp on-model pose (NO motion blur).';
  return [
    `SURGICAL SINGLE-FRAME ANIMATION REPAIR for ${sheetInfo.name} (${fighter}), move="${move}", tick=${tick}, pose="${poseId}" (facing SCREEN RIGHT, 1280x720 orthographic 3/4 side-on camera, GY=612).`,
    '',
    '[DEFECT TO FIX — CRITICAL]',
    issueText || 'Fix foot plant lock, limb alignment, and silhouette consistency to match template and neighbor frames.',
    '',
    '[NEIGHBOR & TEMPLATE LOCK]',
    `- Reference 1 (${turnaroundBasename}): locked character model & colors (${sheetInfo.landmarks}).${magClause}`,
    guardAnchorBasename ? `- Reference 2 (${guardAnchorBasename}): locked standing head scale, torso volume, and proportions.` : null,
    `- Reference (${templateBasename}): exact target joint placement, silhouette, and foot-plant positions for this frame.`,
    prevBasename ? `- Preceding Neighbor (${prevBasename}): APPROVED preceding frame (t-1).` : null,
    nextBasename ? `- Following Neighbor (${nextBasename}): APPROVED following frame (t+1).` : null,
    '',
    'Interpolate the pose smoothly between the approved preceding and following neighbor frames while snapping strictly to the template\'s joint/foot coordinates.',
    '- Match the exact head scale, limb thickness, ink weight, and color palette of the approved neighbor frames so there is ZERO pop or flicker across t-1 -> t -> t+1.',
    `- Foot support contract: ${footPlantInstruction(footPlant, 'repair')}`,
    `- ${smearClause}`,
    `- Style & background: Modern Arcade cel-shaded 2D ink art on a completely flat solid ${sheetInfo.chromaName} (${sheetInfo.chroma}) background, ZERO floor shadow, ZERO ground line, ZERO text, ZERO extra artifacts, >=8% margin.`
  ].filter(Boolean).join('\n');
}

function applyRepairedImage({ target, ...options }) {
  return withFighterRegistration(options.artDir, owner => applyRepairedImageUnderOwnership({
    ...options,
    item: { pose: target.poseObj.id }
  }, owner));
}

function applyRepairedImageUnderOwnership({
  rootDir,
  artDir,
  templatesDir,
  fighter,
  move,
  archetype,
  item,
  rawInput,
  bgMode,
  volumeTolerance,
  preserveAnchors,
  batchMode = false
}, registration) {
  const moveDir = path.join(artDir, 'frames', move);
  const moveJsonPath = path.join(moveDir, 'move.json');
  if (!fs.existsSync(moveJsonPath)) {
    throw Error(`Missing move.json for ${fighter}/${move} at ${moveJsonPath}`);
  }
  const preMove = JSON.parse(fs.readFileSync(moveJsonPath, 'utf8'));
  const { poseIdx, poseObj: targetPose } = resolveRepairTarget(preMove, item);
  const targetPngPath = path.join(moveDir, targetPose.file);

  const tplJsonPath = resolveTemplateMoveJson(templatesDir, archetype, move);
  const tpl = JSON.parse(fs.readFileSync(tplJsonPath, 'utf8'));
  const tplPose = resolveTemplatePose(tpl, targetPose, poseIdx, preMove.poses.length);

  // Use registerFrame in dryRun mode to run full matte + scale + volume check + sole alignment
  const regResult = registerFrame({
    rootDir,
    artDir,
    templatesDir,
    fighter,
    move,
    pose: targetPose.id,
    templatePose: tplPose.id,
    allowSmearStretch: !!targetPose.smear,
    archetype,
    input: rawInput,
    out: targetPngPath,
    bgMode: bgMode || 'auto',
    volumeTolerance,
    preserveAnchors: preserveAnchors ?? false,
    allowIncompleteMove: true,
    dryRun: true
  });

  // Surgically update ONLY poses[target.poseIdx] while preserving timeline, boxes, and all unflagged poses verbatim
  const { celNumber: _ignoredCel, ...repairedPose } = regResult.pose;
  const updatedMove = {
    ...preMove,
    poses: preMove.poses.map((p, idx) => {
      if (idx !== poseIdx) return p;
      return {
        ...repairedPose,
        id: targetPose.id,
        file: targetPose.file,
        smear: !!targetPose.smear,
        ...(targetPose.celNumber !== undefined ? { celNumber: targetPose.celNumber } : {})
      };
    })
  };

  // Write ONLY the target pose PNG (leaving all other PNGs untouched!)
  registration.writeFile(targetPngPath, regResult.pngBuffer);
  registration.writeFile(moveJsonPath, JSON.stringify(updatedMove, null, 2) + '\n');
  if (!batchMode) {
    validateFighterDir(artDir, { allowPartial: true, expectedId: fighter });
  }

  return {
    targetPngPath,
    moveJsonPath,
    updatedPose: updatedMove.poses[poseIdx]
  };
}

function repairFrame(options = {}, registration) {
  const rootDir = path.resolve(options.rootDir || ROOT);
  const templatesDir = path.resolve(options.templatesDir || path.join(rootDir, 'art', 'templates'));
  const rawInput = options.raw || options.input;
  if (options.verdict && rawInput) {
    throw Error('repairFrame cannot combine --verdict with --raw/--input; apply repaired frames individually with --move and --pose/--tick.');
  }

  let fighter = options.fighter;
  let verdict;

  if (options.verdict) {
    const verdictPath = path.resolve(options.verdict);
    verdict = JSON.parse(fs.readFileSync(verdictPath, 'utf8'));
    if (verdict === null || typeof verdict !== 'object' || Array.isArray(verdict)) {
      throw Error('Repair verdict must be a JSON object');
    }
    if (!Array.isArray(verdict.flaggedTicks)) {
      throw Error('Repair verdict flaggedTicks must be an array');
    }
    fighter = fighter || verdict.fighter;
  }

  if (typeof fighter !== 'string' || !/^[a-z][a-z0-9]*$/.test(fighter)) {
    throw Error('repairFrame requires --fighter <id> (or --verdict with fighter)');
  }
  if (verdict && !verdict.flaggedTicks.length) {
    return { fighter, jobsCount: 0, jobs: [], manifestPath: null };
  }

  const items = verdict ? verdict.flaggedTicks.map(ft => {
    if (ft === null || typeof ft !== 'object' || Array.isArray(ft)) {
      throw Error('Repair verdict flaggedTicks entries must be objects');
    }
    return {
      move: normalizeMoveName(ft.poseMove ?? ft.move),
      tick: parseRepairTick(ft.tick),
      pose: ft.pose,
      issue: ft.issue || 'Animation director flagged defect',
      fromVerdict: true
    };
  }) : [{
    move: normalizeMoveName(options.move),
    tick: parseRepairTick(options.tick),
    pose: options.pose,
    issue: options.issue || '',
    fromVerdict: false
  }];

  for (const item of items) {
    validateRepairItem(item);
  }

  const mode = options.mode || 'manifest';
  const apiBackend = options.apiBackend || 'auto';
  validateApiOptions({
    mode,
    apiBackend,
    openaiBackground: options.openaiBackground,
    openaiQuality: options.openaiQuality,
    concurrency: options.concurrency,
    allowSkipMode: Boolean(rawInput)
  });

  const model = options.model || process.env.FF_IMAGE_MODEL || DEFAULT_GEMINI_IMAGE_MODEL;
  const apiEnv = !rawInput && mode === 'api' ? prepareImageApiEnv({
    ...options, rootDir, model, apiBackend, fallbackHint: 'use --mode manifest or --raw/--input.'
  }) : null;
  const aspectRatio = options.aspectRatio ?? '1:1';
  if (!rawInput) validateImageAspectRatio(aspectRatio, { ...options, model, apiBackend, apiEnv });

  const artDir = path.resolve(options.artDir || path.join(rootDir, 'art', fighter));

  // Direct surgical apply path when --raw or --input is given
  if (rawInput) {
    const item = items[0];
    if (!item.move) throw Error('repairFrame requires --move when applying --raw/--input');
    const apply = owner => {
      const archetype = resolveArchetype(fighter, options.archetype, artDir, templatesDir);
      const applied = applyRepairedImageUnderOwnership({
        rootDir,
        artDir,
        templatesDir,
        fighter,
        move: item.move,
        archetype,
        item,
        rawInput,
        bgMode: options.bgMode,
        volumeTolerance: options.volumeTolerance,
        preserveAnchors: options.preserveAnchors,
        batchMode: Boolean(options.batchMode)
      }, owner);
      return { fighter, archetype, mode: 'apply', ...applied };
    };
    if (registration) {
      if (registration.artDir !== artDir) throw Error(`Registration does not own ${artDir}`);
      return apply(registration);
    }
    return withFighterRegistration(artDir, apply);
  }

  const sheetInfo = resolveModelSheets(fighter, rootDir);
  const outBase = path.resolve(options.outDir || path.join(rootDir, 'artifacts', 'repair', fighter));
  const outDir = path.basename(outBase) === fighter ? outBase : path.join(outBase, fighter);

  if (mode === 'api' && options.apply) withFighterRegistration(artDir, () => {});
  return generateRepairImages({
    options, rootDir, fighter, mode, apiBackend, model, apiEnv, aspectRatio, sheetInfo, artDir,
    templatesDir, outBase, outDir, items
  });
}

function buildRepairManifest({
  options, rootDir, fighter, mode, aspectRatio, sheetInfo, artDir, templatesDir, outDir, items
}) {
  const archetype = resolveArchetype(fighter, options.archetype, artDir, templatesDir);
  const extraApplyFlags = [
    options.artDir ? `--art-dir ${artDir}` : '',
    options.templatesDir ? `--templates-dir ${templatesDir}` : '',
    options.archetype ? `--archetype ${archetype}` : ''
  ].filter(Boolean).join(' ');

  // Resolve, validate, and deduplicate items by (move, poseId), merging issue text,
  // while collecting all flagged poses per move so neighbor lookup skips flagged siblings.
  const flaggedByMove = new Map();
  const deduped = new Map();
  for (const item of items) {
    const move = item.move;
    if (UNREPAIRABLE_VERDICT_MOVES.has(move)) continue;
    const moveDir = path.join(artDir, 'frames', move);
    const moveJsonPath = path.join(moveDir, 'move.json');
    if (!fs.existsSync(moveJsonPath)) {
      throw Error(`Cannot repair ${fighter}/${move}: missing ${moveJsonPath}`);
    }
    const moveMeta = JSON.parse(fs.readFileSync(moveJsonPath, 'utf8'));
    const target = resolveRepairTarget(moveMeta, item);
    if (!SAFE_POSE_ID_RE.test(target.poseObj.id)) {
      throw Error(`Invalid pose ID "${target.poseObj.id}" in ${moveJsonPath}`);
    }
    assertUnsharedPoseOutput({
      moveDir, poses: moveMeta.poses, poseId: target.poseObj.id, pngOutPath: path.join(moveDir, target.poseObj.file)
    });
    if (!flaggedByMove.has(move)) flaggedByMove.set(move, new Set());
    flaggedByMove.get(move).add(target.poseObj.id);

    const key = `${move}\0${target.poseObj.id}`;
    const issueStr = typeof item.issue === 'string' ? item.issue.trim() : '';
    const existing = deduped.get(key);
    if (existing) {
      if (issueStr && !existing.issues.includes(issueStr)) {
        existing.issues.push(issueStr);
      }
    } else {
      deduped.set(key, {
        move,
        moveDir,
        moveMeta,
        target,
        issues: issueStr ? [issueStr] : []
      });
    }
  }

  const guardAnchor = resolveGuardAnchor(fighter, outDir, { rootDir, artDir, anchor: options.anchor });
  const jobs = [];

  for (const entry of deduped.values()) {
    const { move, moveDir, moveMeta, target, issues } = entry;
    const issueText = issues.join('; ');

    const tplJsonPath = resolveTemplateMoveJson(templatesDir, archetype, move);
    const tplDir = path.dirname(tplJsonPath);
    const tpl = JSON.parse(fs.readFileSync(tplJsonPath, 'utf8'));

    const tplPose = resolveTemplatePose(tpl, target.poseObj, target.poseIdx, moveMeta.poses.length);
    const templatePng = path.join(tplDir, tplPose.file);
    if (!fs.existsSync(templatePng)) {
      throw Error(`Missing template pose PNG: ${templatePng}`);
    }

    const { prevNeighborPng, nextNeighborPng } = findNeighborFrames(
      moveMeta,
      target,
      moveDir,
      guardAnchor.path,
      flaggedByMove.get(move) || new Set()
    );

    const turnaroundPng = sheetInfo.resolvedSheets[0];
    const refImages = [turnaroundPng];
    if (guardAnchor.path && !refImages.includes(guardAnchor.path)) refImages.push(guardAnchor.path);
    if (!refImages.includes(templatePng)) refImages.push(templatePng);
    if (prevNeighborPng && !refImages.includes(prevNeighborPng)) refImages.push(prevNeighborPng);
    if (nextNeighborPng && !refImages.includes(nextNeighborPng)) refImages.push(nextNeighborPng);

    const prompt = buildRepairPrompt({
      fighter,
      sheetInfo,
      move,
      tick: target.tick,
      poseId: target.poseObj.id,
      isSmear: !!target.poseObj.smear,
      footPlant: tplPose.footPlant,
      issueText,
      turnaroundBasename: path.basename(turnaroundPng),
      guardAnchorBasename: guardAnchor.path ? path.basename(guardAnchor.path) : null,
      templateBasename: path.basename(templatePng),
      prevBasename: prevNeighborPng ? path.basename(prevNeighborPng) : null,
      nextBasename: nextNeighborPng ? path.basename(nextNeighborPng) : null
    });

    const jobId = `${fighter}__repair__${move}__${target.poseObj.id}_t${target.tick}`;
    const rawOutputPath = path.join(outDir, 'raw', move, `${target.poseObj.id}_t${target.tick}.png`);

    const applyCmdBase = `node tools/repair-frame.js --fighter ${fighter} --move ${move} --tick ${target.tick} --pose ${target.poseObj.id} --raw ${rawOutputPath}`;
    jobs.push({
      jobId,
      fighter,
      archetype,
      move,
      poseId: target.poseObj.id,
      tick: target.tick,
      aspectRatio,
      referenceImages: refImages,
      rawOutputPath,
      targetPngPath: path.join(moveDir, target.poseObj.file),
      repairMeta: {
        sourceTick: target.tick,
        originalPoseId: target.poseObj.id,
        issue: issueText,
        templatePosePng: templatePng,
        prevNeighborPng,
        nextNeighborPng,
        guardAnchorPng: guardAnchor.path,
        untouchedPosesCount: Math.max(0, moveMeta.poses.length - 1)
      },
      applyCommand: extraApplyFlags ? `${applyCmdBase} ${extraApplyFlags}` : applyCmdBase,
      prompt
    });
  }

  const manifest = {
    schemaVersion: 1,
    tool: 'repair-frame',
    mode,
    noVideoGeneration: true,
    fighter,
    archetype,
    chromaKey: sheetInfo.chroma,
    jobs
  };
  return { manifest, guardAnchor };
}

function generateRepairImages({
  options, rootDir, fighter, mode, apiBackend, model, apiEnv, aspectRatio, sheetInfo, artDir,
  templatesDir, outBase, outDir, items
}) {
  const { sourceState, manifest, guardAnchor } = withFighterSourceRead(artDir, () => ({
    sourceState: mode === 'api' ? captureFighterSourceState(artDir) : null,
    ...buildRepairManifest({ options, rootDir, fighter, mode, aspectRatio, sheetInfo, artDir, templatesDir, outDir, items })
  }));
  const { archetype, jobs } = manifest;
  return withImageOutputOwnership(outBase, outDir, jobs, mode, ownerClaims => {
    if (guardAnchor.png && !fs.existsSync(guardAnchor.path)) writeFileAtomic(guardAnchor.path, guardAnchor.png);
    for (const { jobId, prompt } of jobs) {
      writeFileAtomic(path.join(outDir, 'prompts', `${jobId}.txt`), prompt + '\n');
    }

    const manifestPath = path.join(outDir, 'repair-manifest.json');
    const manifestJson = JSON.stringify(manifest, null, 2) + '\n';
    writeFileAtomic(manifestPath, manifestJson);
    if (outDir !== outBase) {
      writeFileAtomic(path.join(outBase, 'repair-manifest.json'), manifestJson);
    }

    if (mode === 'api' && jobs.length > 0) {
      if (sourceState) assertFighterSourceUnchanged(artDir, sourceState);
      runImageRunner({
        rootDir,
        manifestPath,
        ...imageRunnerPathOptions({
          rootDir, artDir, templatesDir, outBase, fighterOutDir: outDir, anchor: options.anchor, jobs
        }),
        ownerClaims,
        model,
        apiBackend,
        openaiModel: options.openaiModel,
        openaiBackground: options.openaiBackground,
        openaiQuality: options.openaiQuality,
        noOpenaiFallback: options.noOpenaiFallback,
        overwrite: options.overwrite,
        concurrency: options.concurrency,
        jobsCount: jobs.length,
        env: apiEnv
      });

      if (options.apply) {
        withFighterRegistration(artDir, owner => {
          assertFighterSourceUnchanged(artDir, sourceState);
          for (const job of jobs) {
            applyRepairedImageUnderOwnership({
              rootDir,
              artDir,
              templatesDir,
              fighter,
              move: job.move,
              archetype,
              item: { pose: job.poseId, tick: job.tick },
              rawInput: job.rawOutputPath,
              bgMode: options.bgMode,
              volumeTolerance: options.volumeTolerance,
              preserveAnchors: options.preserveAnchors,
              batchMode: true
            }, owner);
          }
          validateFighterDir(artDir, { allowPartial: true, expectedId: fighter });
        });
      }
    }

    return { fighter, manifestPath, manifest, jobsCount: jobs.length, jobs };
  });
}

function printHelp() {
  console.log([
    'Usage: node tools/repair-frame.js --fighter <id> (--move <move> --pose <pose>|--tick <T> | --verdict <json>) [options]',
    '',
    'Options:',
    '  --fighter <id>             Fighter ID',
    '  --archetype <name>         Override archetype (agile|standard|heavy|quirky)',
    '  --move <move>              Move name to repair',
    '  --tick <T>                 Non-negative timeline tick to repair',
    '  --pose <poseId>            Pose ID to repair',
    '  --issue <text>             Critic/QC defect description',
    '  --verdict <json>           Batch repair from critic_verdict.json',
    '  --mode <manifest|api>      Repair generation mode (default: manifest)',
    '  --out-dir, --out <dir>     Output artifacts directory',
    '  --art-dir <dir>            Fighter art directory',
    '  --templates-dir <dir>      Templates directory',
    '  --anchor <path>            Explicit guard anchor PNG',
    '  --raw, --input <path>      Directly apply an existing raw image to target pose',
    '  --bg-mode <mode>           Background matting mode',
    '  --volume-tolerance <frac>  Override standing volume tolerance',
    '  --model <name>             Image model (default: gemini-nano-banana-3)',
    '  --api-backend <backend>    auto|interactions|generate_content|openai',
    '  --openai-model <name>      OpenAI fallback/direct model',
    '  --openai-background <mode> transparent|opaque|auto',
    '  --openai-quality <q>       low|medium|high|xhigh|max|auto',
    '  --no-openai-fallback       Disable Gemini 402 -> OpenAI fallback',
    '  --concurrency <n>          Max concurrent API calls in runner (default: 1)',
    '  --load-env                 Opt-in load .env from repo root',
    '  --env-file <path>          Opt-in load specific .env file (fails if missing)',
    '  --aspect-ratio <ratio>     Aspect ratio (default: 1:1)',
    '  --preserve-anchors         Keep existing pose anchors when applying',
    '  --apply                    Apply generated raw frames after API run',
    '  --overwrite                Overwrite existing raw PNGs during API run',
    '  -h, --help                 Show this help message'
  ].join('\n'));
}

function parseCli(argv) {
  const args = argv.slice(2);
  const opts = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--fighter') { opts.fighter = requireArg(args, i, a); i++; }
    else if (a === '--archetype') { opts.archetype = requireArg(args, i, a); i++; }
    else if (a === '--move') { opts.move = requireArg(args, i, a); i++; }
    else if (a === '--tick') { opts.tick = Number(requireArg(args, i, a)); i++; }
    else if (a === '--pose') { opts.pose = requireArg(args, i, a); i++; }
    else if (a === '--issue') { opts.issue = requireArg(args, i, a, { allowLeadingDash: true }); i++; }
    else if (a === '--verdict') { opts.verdict = requireArg(args, i, a); i++; }
    else if (a === '--mode') { opts.mode = requireArg(args, i, a); i++; }
    else if (a === '--out-dir' || a === '--out') { opts.outDir = requireArg(args, i, a); i++; }
    else if (a === '--art-dir') { opts.artDir = requireArg(args, i, a); i++; }
    else if (a === '--templates-dir') { opts.templatesDir = requireArg(args, i, a); i++; }
    else if (a === '--anchor') { opts.anchor = requireArg(args, i, a); i++; }
    else if (a === '--raw' || a === '--input') { opts.raw = requireArg(args, i, a); i++; }
    else if (a === '--bg-mode') { opts.bgMode = requireArg(args, i, a); i++; }
    else if (a === '--volume-tolerance') { opts.volumeTolerance = Number(requireArg(args, i, a)); i++; }
    else if (a === '--model') { opts.model = requireArg(args, i, a); i++; }
    else if (a === '--api-backend') { opts.apiBackend = requireArg(args, i, a); i++; }
    else if (a === '--openai-model') { opts.openaiModel = requireArg(args, i, a); i++; }
    else if (a === '--openai-background') { opts.openaiBackground = requireArg(args, i, a); i++; }
    else if (a === '--openai-quality') { opts.openaiQuality = requireArg(args, i, a); i++; }
    else if (a === '--no-openai-fallback') opts.noOpenaiFallback = true;
    else if (a === '--concurrency') { opts.concurrency = Number(requireArg(args, i, a)); i++; }
    else if (a === '--load-env') opts.loadEnv = true;
    else if (a === '--env-file') { opts.envFile = requireArg(args, i, a); i++; }
    else if (a === '--aspect-ratio') { opts.aspectRatio = requireArg(args, i, a); i++; }
    else if (a === '--preserve-anchors') opts.preserveAnchors = true;
    else if (a === '--apply') opts.apply = true;
    else if (a === '--overwrite') opts.overwrite = true;
    else throw Error(`Unknown option: ${a}`);
  }
  return opts;
}

if (require.main === module) {
  try {
    const opts = parseCli(process.argv);
    if (opts.help) {
      printHelp();
      process.exit(0);
    }
    const res = repairFrame(opts);
    if (res.mode === 'apply') {
      console.log(`REPAIRED ${res.fighter}: ${res.targetPngPath}`);
    } else if (!res.manifest) {
      console.log(`NO REPAIR JOBS: ${res.fighter}`);
    } else {
      console.log(`REPAIR MANIFEST (${res.manifest.mode}): ${res.fighter} -> ${res.jobsCount} jobs -> ${res.manifestPath}`);
    }
  } catch (err) {
    console.error('REPAIR ERROR: ' + err.message);
    process.exit(1);
  }
}

module.exports = {
  normalizeMoveName,
  resolveRepairTarget,
  resolveTemplatePose,
  findNeighborFrames,
  buildRepairPrompt,
  applyRepairedImage,
  repairFrame,
  parseCli
};
