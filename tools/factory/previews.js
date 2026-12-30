const fs = require('node:fs');
const path = require('node:path');
const { compileFighterMeta } = require('../compile-meta.js');
const { withFighterSourceRead } = require('../fighter-registration.js');
const { resolveTemplateMoveJson } = require('../gen-common.js');
const { genFighter } = require('../gen-fighter.js');
const { readPng } = require('../png.js');
const { detectSoles, trimImage } = require('../register-frame.js');
const { validateMove } = require('../validate-source.js');
const { SHA256, digest, directory, fingerprint, readJson, readVerdictFile, regular, writeJson } = require('./state.js');

const CANDIDATES = ['A', 'B', 'C'];
const MOVE_COUNTS = { guard: 6, walk: 8, jab: 8 };
const MOVES = Object.keys(MOVE_COUNTS);
const MIB = 1024 * 1024;
const PREVIEW_BYTES = 256 * MIB;
const READ_SOURCE = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;
const CEL_FILE = /^[a-zA-Z0-9_.-]+\.png$/;
const TIMING = ['pose', 'tick', 'duration', 'phase', 'footPlantTick', 'brakeTick'];
const REVIEW_RULES = {
  model: 'Name visible design landmarks and explain silhouette and character readability at game size.',
  source: 'Inspect the full-body source cels. Cite a pose and describe identity, anatomy, silhouette or cleanup. Verify original drawings and stable scale, alpha and pivot alignment.',
  guard: 'Watch the normal-speed loop. Cite a pose or tick and judge the breathing rhythm, fixed supports and loop seam.',
  walk: 'Watch normal-speed travel. Cite a pose or tick and judge planted feet, weight transfer and the stride seam.',
  jab: 'Watch normal-speed strikes. Cite a pose or tick and judge anticipation, contact, follow-through and the return to guard.',
  findings: 'Record every defect with its candidate, move, specific pose or tick and the observed issue.',
  response: 'Name the independent reviewer. Provide each design’s sourceObservation and each move’s sourcePose, sourceObservation, motionPose or motionTick, and motionObservation. Submit PASS with no unresolved findings, or FAIL with targeted findings.'
};

function assertEntries(dir, allowed) {
  if (!directory(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (!allowed(entry)) throw Error(`Unexpected animated preview input ${path.join(dir, entry.name)}.`);
  }
  return entries;
}

function readPreviewFile(file, remaining = PREVIEW_BYTES) {
  const modelSheet = path.basename(file) === 'model.png' && CANDIDATES.includes(path.basename(path.dirname(file)));
  const max = (file.endsWith('.json') ? 1 : modelSheet ? 32 : 8) * MIB;
  const limit = Math.min(max, remaining);
  const fd = fs.openSync(file, READ_SOURCE);
  try {
    const info = fs.fstatSync(fd);
    if (!info.isFile()) throw Error(`Expected a regular preview source file: ${file}`);
    if (info.size > limit) throw Error(`Preview source exceeds its ${limit} byte limit: ${file}`);
    const bytes = Buffer.allocUnsafe(info.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = fs.readSync(fd, bytes, length, bytes.length - length, null);
      if (!count) break;
      length += count;
    }
    if (length !== info.size) throw Error(`Preview source changed size while reading: ${file}`);
    return bytes.subarray(0, length);
  } finally {
    fs.closeSync(fd);
  }
}

function readPreviewJson(file) {
  return regular(file) ? JSON.parse(readPreviewFile(file).toString('utf8')) : null;
}

function visitPreviewFiles(root, visit) {
  let remaining = PREVIEW_BYTES;
  const read = rel => {
    const bytes = readPreviewFile(path.join(root, rel), remaining);
    remaining -= bytes.length;
    visit(rel, bytes);
  };
  assertEntries(root, entry => entry.isDirectory() && CANDIDATES.includes(entry.name));
  for (const id of CANDIDATES) {
    const base = path.join(root, id);
    assertEntries(base, entry => (entry.isDirectory() && ['art', '.fighter-registration'].includes(entry.name)) ||
      (entry.isFile() && entry.name === 'model.png'));
    const model = path.join(id, 'model.png');
    if (regular(path.join(root, model))) read(model);
    const art = path.join(base, 'art');
    withFighterSourceRead(art, () => {
      const entries = assertEntries(art, entry => (entry.isDirectory() && entry.name === 'frames') ||
        (entry.isFile() && entry.name === 'fighter.json'));
      if (entries.some(entry => entry.name === 'fighter.json')) read(path.join(id, 'art', 'fighter.json'));
      const frames = path.join(art, 'frames');
      assertEntries(frames, entry => entry.isDirectory() && MOVES.includes(entry.name));
      for (const move of MOVES) {
        const rel = path.join(id, 'art', 'frames', move);
        const files = assertEntries(path.join(root, rel), entry =>
          entry.isFile() && (entry.name === 'move.json' || CEL_FILE.test(entry.name)));
        if (files.filter(entry => entry.name !== 'move.json').length > MOVE_COUNTS[move]) {
          throw Error(`Too many preview source cels for ${move}: ${path.join(root, rel)}`);
        }
        for (const { name } of files) read(path.join(rel, name));
      }
    });
  }
}

function readPreviewInputs({ sourceDir }) {
  const root = path.join(sourceDir, 'previews');
  const files = [];
  visitPreviewFiles(root, (rel, bytes) => files.push([rel, digest(bytes)]));
  return fingerprint(files);
}

function readTemplates(repoRoot, archetype) {
  const root = path.join(repoRoot, 'art', 'templates');
  return Object.fromEntries(MOVES.map(move => {
    const file = resolveTemplateMoveJson(root, archetype, move);
    const data = readJson(file);
    if (data.poses.length !== MOVE_COUNTS[move]) throw Error(`Unexpected preview template size for ${move}.`);
    return [move, { file, data }];
  }));
}

function inspectInputs(root, templates) {
  const missing = [];
  for (const id of CANDIDATES) {
    const model = path.join(root, id, 'model.png');
    if (!regular(model)) missing.push({ candidate: id, path: model });
    for (const move of MOVES) {
      const dir = path.join(root, id, 'art', 'frames', move);
      const file = path.join(dir, 'move.json');
      const data = readPreviewJson(file);
      if (!data) missing.push({ candidate: id, move, path: file });
      else if (!Array.isArray(data.poses) || data.poses.some(pose => !CEL_FILE.test(pose?.file))) {
        throw Error(`Invalid preview pose files in ${file}.`);
      }
      for (const expected of templates[move].data.poses) {
        const pose = data?.poses.find(pose => pose.id === expected.id);
        if (!pose || !regular(path.join(dir, pose.file))) {
          missing.push({ candidate: id, move, pose: expected.id, path: pose ? path.join(dir, pose.file) : file });
        }
      }
    }
  }
  return missing;
}

function makeHandoff({ repoRoot, sourceDir, brief, target, plan, templates, missing }) {
  const source = path.join(sourceDir, 'previews');
  const candidates = plan.jobs.map(job => {
    const { variant: candidate, jobId } = job;
    const model = path.join(source, candidate, 'model.png');
    const artDir = path.join(source, candidate, 'art');
    const installSeedAt = path.join(artDir, 'fighter.json');
    let fighterSeed;
    if (!regular(installSeedAt)) {
      fighterSeed = path.join(target, `${candidate}-fighter-seed.json`);
      writeJson(fighterSeed, plan.registrationSeed);
    }
    const anchor = readPreviewJson(path.join(artDir, 'frames', 'guard', 'move.json'))?.poses.find(pose => pose.id === 'guard_01');
    const guard = anchor && path.join(artDir, 'frames', 'guard', anchor.file);
    let generation;
    if (regular(model) && missing.some(input => input.candidate === candidate && input.move)) {
      const design = brief.art.variants?.[jobId];
      generation = genFighter({
        rootDir: repoRoot,
        fighter: brief.id,
        archetype: brief.gameplay.archetype,
        artDir,
        outDir: path.join(target, 'generation', candidate),
        mode: 'manifest',
        moves: guard && regular(guard) ? MOVES : ['guard'],
        ...(!guard || !regular(guard) ? { poses: ['guard_01'] } : {}),
        strictRegistration: true,
        requireRegisteredGuard: true,
        ...(guard && regular(guard) ? { anchor: guard } : {}),
        modelSheet: {
          name: design?.name ?? brief.name,
          landmarks: design?.landmarks ?? brief.art.landmarks,
          chroma: brief.art.chroma,
          chromaName: brief.art.chromaName,
          sheets: [model],
          sha256: digest(readPreviewFile(model))
        }
      }).manifestPath;
    }
    return {
      ...job,
      model,
      artDir,
      ...(fighterSeed ? { fighterSeed, installSeedAt } : {}),
      ...(generation ? { generation } : {}),
      moves: MOVES.map(move => {
        const { file, data } = templates[move];
        return {
          ...job.moves?.find(row => row.move === move),
          move,
          path: path.join(artDir, 'frames', move, 'move.json'),
          template: file,
          poses: data.poses.map(pose => ({ id: pose.id, poseGuide: path.join(path.dirname(file), pose.file) }))
        };
      })
    };
  });
  const evidence = path.join(target, 'preview-plan.json');
  writeJson(evidence, {
    schemaVersion: 1, fighter: brief.id, candidates, missing,
    instructions: [
      'Create each model sheet as its own design. Keep the sheet beside its own registered action drawings.',
      'Establish guard_01 for each design, inspect it against its model sheet, and use it as that design’s action anchor.',
      'Register one original full-body drawing for every listed pose. Follow the generation manifest and preserve template exposure timing.',
      'Run the factory after all three designs have registered guard, walk and jab cels.'
    ]
  });
  return { status: 'blocked', evidence, message: 'Finish the original artwork in the animated preview plan.',
    diagnostics: missing };
}

function celInk(png) {
  const ink = trimImage(png);
  let area = 0;
  for (let offset = 0; offset < ink.pixels.length; offset += 4) {
    if (ink.pixels[offset + 3] < 64) ink.pixels.fill(0, offset, offset + 4);
    else {
      ink.pixels[offset + 3] = 255;
      area++;
    }
  }
  return { ...ink, area, drawing: fingerprint([ink.w, ink.h, digest(ink.pixels)]) };
}

function checkRegistration(pose, image, ink, label) {
  const { w, h, x0, y0, area } = ink;
  if (!x0 || !y0 || x0 + w === image.w || y0 + h === image.h || area / (w * h) < 0.08) {
    throw Error(`${label} has clipped or incomplete visible ink.`);
  }
  if (!Number.isFinite(pose.scale) || !Number.isFinite(pose.visibleHeight) ||
      Math.abs(h * pose.scale - pose.visibleHeight) > Math.max(1, pose.scale * 2)) {
    throw Error(`${label} visibleHeight must match the scaled alpha bounds.`);
  }
  const { footPlant: plant, pivot, lift, scale, dx } = pose;
  if (plant.planted === 'none' || plant.anchorY !== 0 || Math.abs(lift) > 0.01 || Math.abs(dx) > 0.01) {
    throw Error(`${label} is missing the registered grounded support.`);
  }
  const spans = detectSoles(ink);
  const sole = plant.planted === 'lead' ? spans.at(-1) : spans[0];
  const floor = (plant.planted === 'both' ? h : sole?.bottomY) + y0;
  if (!sole || Math.abs((sole.centerX + x0 - pivot.x) * scale - plant.anchorX) > Math.max(3, 4 * scale) ||
      Math.abs((floor - pivot.y) * scale) > Math.max(3, 4 * scale)) {
    throw Error(`${label} pivot and planted foot do not align to the drawn sole.`);
  }
  return {
    visibleHeight: pose.visibleHeight,
    inkArea: Math.round(area * scale ** 2),
    centerX: (x0 + w / 2 - pivot.x) * scale,
    head: pose.anchors.head,
    pivot,
    footPlant: plant
  };
}

function reviewMove({ id, move, dir, brief, template, guideDrawings, drawings, repoRoot }) {
  const label = `${id}/${move}`;
  const file = path.join(dir, 'move.json');
  const data = readPreviewJson(file);
  const { clip } = validateMove(data, {
    filePath: file, expectedMove: move, rootDir: repoRoot, strict: true, checkPng: false,
    fighterMeta: { id: brief.id, ...brief.gameplay }
  });
  const moveFiles = new Set(data.poses.map(pose => pose.file));
  if (data.poses.length !== MOVE_COUNTS[move] || moveFiles.size !== MOVE_COUNTS[move] ||
      data.poses.some((pose, index) => pose.id !== template.poses[index].id ||
        (pose.celNumber ?? index + 1) !== index + 1 || pose.flip || pose.controllerCel !== undefined)) {
    throw Error(`${label} must use all ${MOVE_COUNTS[move]} template poses as distinct, directly authored source cels.`);
  }
  if (fs.readdirSync(dir).some(name => name !== 'move.json' && !moveFiles.has(name))) {
    throw Error(`${label} contains an undeclared cel.`);
  }
  if (data.cycleTicks !== template.cycleTicks || data.timeline.length !== template.timeline.length ||
      data.timeline.some((entry, index) => TIMING.some(key => entry[key] !== template.timeline[index][key]) ||
        entry.runtimeLift !== undefined || entry.squashStretch !== undefined)) {
    throw Error(`${label} differs from the template exposure sequence.`);
  }
  if (move === 'walk' && data.timeline.some((entry, index) => {
    const expected = template.timeline[index].distance * data.strideLength / template.strideLength;
    return !Number.isFinite(entry.distance) || Math.abs(entry.distance - expected) > 0.01;
  })) throw Error(`${label} walk distances must follow the template scaled to its registered stride.`);
  if (clip !== move || (move !== 'walk' && data.strideLength !== 0)) {
    throw Error(`${label} must use the corresponding game move registration.`);
  }
  const frames = [];
  const metrics = [];
  const moveDrawings = new Set();
  for (const [index, pose] of data.poses.entries()) {
    const local = `${label}/${pose.id}`;
    const frame = path.join(dir, pose.file);
    const image = readPng(frame, { expectedWidth: pose.width, expectedHeight: pose.height });
    const ink = celInk(image);
    if (guideDrawings.has(ink.drawing)) throw Error(`${local} uses the template guide as artwork.`);
    if (moveDrawings.has(ink.drawing) || (drawings.has(ink.drawing) && drawings.get(ink.drawing) !== id)) {
      throw Error(`${local} repeats a drawing. Draw a separate full-body cel for every new pose and design.`);
    }
    moveDrawings.add(ink.drawing);
    drawings.set(ink.drawing, id);
    const expected = template.poses[index];
    if (pose.smear !== Boolean(expected.smear) || pose.footPlant.planted !== expected.footPlant.planted) {
      throw Error(`${local} disagrees with the template smear or support leg.`);
    }
    frames.push(frame);
    metrics.push(checkRegistration(pose, image, ink, local));
  }
  return { file, data, frames, metrics };
}

function measureContinuity(row, rect, template, label) {
  const current = row.metrics;
  for (let i = 0; i < current.length; i++) {
    const heightRatio = current[i].visibleHeight / rect.visibleHeight;
    const areaRatio = current[i].inkArea / rect.inkArea;
    const expected = template.poses[i].expectedHeightRatio ?? 1;
    if (Math.abs(heightRatio / expected - 1) > 0.25 || areaRatio < 0.53 || areaRatio > 1.72) {
      throw Error(`${label}/${row.data.poses[i].id} changes character size or ink mass excessively against its guard.`);
    }
  }
  const guard = row.data.move === 'guard';
  const walk = row.data.move === 'walk';
  const byPose = new Map(row.data.poses.map((pose, index) => [pose.id, current[index]]));
  const exposures = row.compiled.timeline.map(({ pose, tick, duration, phase, dx, regDist }) => ({
    pose, tick, duration, phase, stageX: guard ? 0 : (walk ? regDist : dx)
  }));
  const loop = (guard || walk) ? [{ ...exposures[0], tick: row.data.cycleTicks,
    stageX: exposures[0].stageX + (walk ? row.data.strideLength : 0) }] : [];
  const transitions = [...exposures.slice(1), ...loop].map((next, index) => {
    const previous = exposures[index];
    const before = byPose.get(previous.pose);
    const after = byPose.get(next.pose);
    const travel = next.stageX - previous.stageX;
    const heightShift = Math.abs(after.visibleHeight - before.visibleHeight);
    const centerShift = Math.abs(after.centerX - before.centerX + travel);
    const headShift = Math.hypot(after.head[0] - before.head[0] + travel, after.head[1] - before.head[1]);
    if (heightShift > rect.visibleHeight * (guard ? 0.14 : 0.30) ||
        centerShift > rect.visibleHeight * (guard ? 0.16 : 0.39) ||
        headShift > rect.visibleHeight * (guard ? 0.18 : 0.36)) {
      throw Error(`${label} shifts abruptly from ${previous.pose} to ${next.pose} in game placement. Check scale and alignment.`);
    }
    return { from: previous.pose, to: next.pose, tick: next.tick, heightShift, centerShift, headShift };
  });
  return { exposures, transitions };
}

async function collectEvidence({ repoRoot, target, brief, plan, templates, sourceDir }) {
  const source = path.join(sourceDir, 'previews');
  const sourceFiles = [];
  visitPreviewFiles(source, (rel, bytes) => {
    const file = path.join(target, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes, { flag: 'wx' });
    sourceFiles.push([rel, digest(bytes)]);
  });
  const drawings = new Map();
  const guideDrawings = new Set(MOVES.flatMap(move => templates[move].data.poses.map(pose =>
    celInk(readPng(path.join(path.dirname(templates[move].file), pose.file), { requireTransparency: false })).drawing)));
  const models = new Set();
  const candidates = CANDIDATES.map(id => {
    const candidate = path.join(target, id);
    const model = path.join(candidate, 'model.png');
    const image = readPng(model, { requireRgba: false, requireTransparency: false });
    const identity = fingerprint([image.w, image.h, digest(image.pixels)]);
    if (models.has(identity)) throw Error(`Preview ${id} repeats an existing model sheet.`);
    models.add(identity);
    const job = plan.jobs.find(job => job.variant === id);
    const artDir = path.join(candidate, 'art');
    const manifestPath = path.join(artDir, 'fighter.json');
    const manifest = readPreviewJson(manifestPath);
    if (manifest && ['archetype', 'scale', 'density', 'strideLength'].some(key => manifest[key] !== brief.gameplay[key])) {
      throw Error(`${manifestPath} does not match the brief gameplay settings.`);
    }
    if (manifest && manifest.id !== brief.id) throw Error(`${manifestPath} must identify ${brief.id}.`);
    const moves = Object.fromEntries(MOVES.map(move => [move, reviewMove({
      id, move, dir: path.join(artDir, 'frames', move), brief, repoRoot, template: templates[move].data, guideDrawings, drawings
    })]));
    const guard = moves.guard.metrics[0];
    const targetHeight = readJson(path.join(repoRoot, 'art', 'templates', brief.gameplay.archetype, 'archetype.json'))?.targetHeight ?? 290;
    if (guard.visibleHeight < targetHeight * 0.62 || guard.visibleHeight > targetHeight * 1.38) {
      throw Error(`Preview ${id} guard is outside the common camera’s playable size range.`);
    }
    const compilerInputs = new Map(MOVES.map(move => [move, { moveMeta: moves[move].data, clip: move }]));
    const { moves: compiled } = compileFighterMeta(brief.id, brief.gameplay, compilerInputs, brief.gameplay.density);
    for (const move of MOVES) {
      const row = moves[move];
      row.compiled = compiled[move];
      row.motion = measureContinuity(row, guard, templates[move].data, `${id}/${move}`);
    }
    return { id, name: brief.art.variants?.[job.jobId]?.name ?? job.name ?? `Design ${id}`, model, moves };
  });
  const { renderPreviewComparison } = require('./preview-render.js');
  const { playback, ...media } = await renderPreviewComparison({
    repoRoot, outputDir: target, candidates, walkSpeed: brief.gameplay.walk
  });
  const evidence = candidates.map(({ id, name, model, moves }) => ({
    id, name, model,
    moves: Object.fromEntries(MOVES.map(move => {
      const { file, data, frames, metrics, motion } = moves[move];
      const exposures = playback[id][move];
      const last = exposures.at(-1);
      return [move, {
        source: file,
        cels: data.poses.map((pose, index) => ({ id: pose.id, path: frames[index], ...metrics[index] })),
        exposures,
        transitions: motion.transitions,
        cycleTicks: data.cycleTicks,
        playbackTicks: last.tick + last.duration
      }];
    }))
  }));
  const mediaFiles = [media.clip, media.poster, media.metadata].map(file => {
    const rel = path.relative(target, file);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !regular(file) || !fs.statSync(file).size) {
      throw Error(`Missing preview comparison artifact: ${file}.`);
    }
    return [rel, digest(fs.readFileSync(file))];
  });
  return { sourceFiles, mediaFiles, media, candidates: evidence };
}

function named(value) {
  return typeof value === 'string' && value.trim().length >= 2 &&
    !/^(?:unknown|anonymous|reviewer|placeholder|tbd|n\/a)$/i.test(value.trim());
}

function validPose(move, id) {
  return move.cels.some(cel => cel.id === id);
}

function validTick(move, tick) {
  return Number.isSafeInteger(tick) && tick >= 0 && tick < move.playbackTicks;
}

function validLocation(move, pose, tick) {
  return (pose !== undefined || tick !== undefined) && move.exposures.some(exposure =>
    (pose === undefined || exposure.pose === pose) &&
    (tick === undefined || (validTick(move, tick) && exposure.tick <= tick && tick < exposure.tick + exposure.duration)));
}

function reviewObservations(candidates, request) {
  if (!candidates || Object.keys(candidates).length !== CANDIDATES.length) return false;
  const observations = [];
  for (const { id, moves } of request.candidates) {
    const design = candidates[id];
    if (!design?.moves || Object.keys(design.moves).length !== MOVES.length) return false;
    observations.push(design.sourceObservation);
    for (const move of MOVES) {
      const row = design.moves[move];
      const evidence = moves[move];
      if (!row || !validPose(evidence, row.sourcePose) || !validLocation(evidence, row.motionPose, row.motionTick)) return false;
      observations.push(row.sourceObservation, row.motionObservation);
    }
  }
  return observations.every(note => typeof note === 'string' && note.trim().length >= 20) &&
    new Set(observations.map(note => note.trim().replace(/\s+/g, ' ').toLowerCase())).size === observations.length;
}

function targeted(finding, request) {
  if (typeof finding?.issue !== 'string' || !finding.issue.trim()) return false;
  const design = request.candidates.find(row => row.id === finding.candidate);
  if (!design) return false;
  if (finding.move === 'model') return finding.pose === undefined && finding.tick === undefined;
  const move = design.moves[finding.move];
  if (!MOVES.includes(finding.move)) return false;
  if (finding.tick === undefined) return validPose(move, finding.pose);
  return validLocation(move, finding.pose, finding.tick);
}

function verifyPacket({ request, scope, target, sourceDir }) {
  if (!request || !SHA256.test(request.evidenceDigest)) throw Error('Missing current animated preview review request.');
  const { evidenceDigest, ...payload } = request;
  if (fingerprint(payload) !== evidenceDigest ||
      Object.keys(scope).some(key => !Object.hasOwn(payload, key) || fingerprint(scope[key]) !== fingerprint(payload[key]))) {
    throw Error('Animated preview evidence or review rules changed. Prepare a fresh review packet.');
  }
  if (!Array.isArray(request.candidates) || request.candidates.length !== CANDIDATES.length ||
      request.candidates.some(({ id, moves }, index) => id !== CANDIDATES[index] || MOVES.some(move =>
        moves?.[move]?.cels.length !== MOVE_COUNTS[move])) ||
      !Array.isArray(request.sourceFiles) || !Array.isArray(request.mediaFiles) || request.mediaFiles.length !== 3) {
    throw Error('Animated preview review requires all three designs and their full action evidence.');
  }
  if (fingerprint(request.sourceFiles) !== readPreviewInputs({ sourceDir })) {
    throw Error('Animated preview sources changed. Prepare a fresh review packet.');
  }
  const files = [...request.sourceFiles.map(row => [...row, readPreviewFile]),
    ...request.mediaFiles.map(row => [...row, fs.readFileSync])];
  for (const [rel, expected, read] of files) {
    if (path.isAbsolute(rel) || rel.split(path.sep).includes('..')) throw Error('Invalid preview evidence path.');
    const file = path.join(target, rel);
    if (!regular(file) || digest(read(file)) !== expected) {
      throw Error(`Animated preview evidence changed at ${rel}. Prepare a fresh review packet.`);
    }
  }
}

async function reviewPreviews({ repoRoot, sourceDir, brief, target, verdictPath, plan, planDigest }) {
  const requestPath = path.join(target, 'review-request.json');
  const scope = {
    schemaVersion: 1,
    fighter: brief.id,
    attempt: path.basename(target),
    conceptPlanDigest: planDigest ?? fingerprint(plan),
    rules: REVIEW_RULES
  };
  const waiting = message => ({ status: 'blocked', awaitingVerdict: true, evidence: requestPath, message });
  try {
    if (verdictPath) {
      const request = readPreviewJson(requestPath);
      verifyPacket({ request, scope, target, sourceDir });
      let review, reviewHash;
      try {
        const bytes = readVerdictFile(verdictPath);
        review = JSON.parse(bytes.toString('utf8'));
        reviewHash = digest(bytes);
      } catch (error) {
        return waiting(`Could not read the independent preview verdict. ${error.message}`);
      }
      if (review?.schemaVersion !== 1 || review.fighter !== brief.id || review.evidenceDigest !== request.evidenceDigest ||
          !named(review.reviewer) || !['PASS', 'FAIL'].includes(review.verdict) || !reviewObservations(review.candidates, request) ||
          !Array.isArray(review.findings) || !review.findings.every(finding => targeted(finding, request)) ||
          (review.verdict === 'PASS') !== (review.findings.length === 0)) {
        return waiting('Independent review must name the reviewer, cover each design and action, and identify current evidence and any targeted findings.');
      }
      if (review.verdict === 'FAIL') return { status: 'failed', evidence: requestPath, review, reviewHash,
        message: 'Independent review rejected the animated previews.', diagnostics: review.findings };
      return { status: 'passed', review, reviewHash };
    }

    const source = path.join(sourceDir, 'previews');
    const original = readPreviewInputs({ sourceDir });
    const templates = readTemplates(repoRoot, brief.gameplay.archetype);
    const missing = inspectInputs(source, templates);
    if (missing.length) return makeHandoff({ repoRoot, sourceDir, brief, target, plan, templates, missing });
    const packet = await collectEvidence({ repoRoot, target, brief, plan, templates, sourceDir });
    if (fingerprint(packet.sourceFiles) !== original || readPreviewInputs({ sourceDir }) !== original) {
      throw Error('Animated preview inputs changed during capture. Run the factory again.');
    }
    const payload = { ...scope, ...packet };
    writeJson(requestPath, { ...payload, evidenceDigest: fingerprint(payload) });
    return waiting('Independent source and motion review is pending for all three animated designs.');
  } catch (error) {
    return { status: 'failed', message: error.message, diagnostics: [{ stage: 'previews', issue: error.message }] };
  }
}

module.exports = { readPreviewInputs, reviewPreviews };
