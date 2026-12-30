const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { prepare } = require('../atlas-packer.js');
const { withFighterSourceRead } = require('../fighter-registration.js');
const { CORE_MOVES, genFighter } = require('../gen-fighter.js');
const { readPng } = require('../png.js');
const { validateFighterDir } = require('../validate-source.js');
const { ALPHA_CUTOFF, readLegacySheet, split, trimPng } = require('../webp-sheet.js');
const { directory, fingerprint, readJson, regular, treeDigest, writeJson } = require('./state.js');
const { productionReferences } = require('./drawings.js');

const SHEET = /^[a-z][a-zA-Z0-9_]*$/;
const PNG = /^[a-zA-Z0-9_.-]+\.png$/;
const PREVIEW_MOVES = ['guard', 'walk', 'jab'];
const ATLAS_FORMATS = ['webp', 'astc', 'ktx2'];

// These sheets supply poses that the shared stance controller selects directly.
const STANCE_SHEETS = {
  stride: { slots: [9, 10, 11, 12], action: 'Forward dash. Drive from a planted rear foot, gather both legs, then settle into guard.' },
  air: { slots: [3, 4], action: 'Apex and falling drawings used during a backdash. Keep limbs tucked and point the body along the retreat.' },
  low: { slots: [1, 2, 3, 4], action: 'Descent, grounded crouch and recovery. Lower the hips and keep the support stable.' },
  contact: { slots: [9, 10, 11, 12], action: 'Throw victim. Show the grip taking weight, the turn or lift, and the release.' },
  hurt: { slots: [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12], action: 'High cover, low cover, head recoil and body recoil. Make their silhouettes distinct.' },
  fall: { slots: [1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12], action: 'Launch, descent, bounce, grounded knockdown and rising. Show the floor receiving and supporting the body.' }
};

function artPath(sourceDir) {
  directory(sourceDir);
  return path.join(sourceDir, 'art');
}

function readDrawingInputs({ sourceDir }) {
  const artDir = artPath(sourceDir);
  const refs = path.join(sourceDir, 'references');
  const art = directory(artDir) ? withFighterSourceRead(artDir, () => treeDigest(artDir)) : null;
  const references = directory(refs) ? treeDigest(refs) : null;
  return fingerprint({ art, references });
}

function seedFighter(brief) {
  const { archetype, scale, density, strideLength } = brief.gameplay;
  return {
    schemaVersion: 1, id: brief.id, archetype, scale, density, pixelsPerUnit: 1, strideLength,
    atlasReady: ATLAS_FORMATS, coveredMoves: [], legacySheets: 'layout.json'
  };
}

function spriteHash(image, cell) {
  const hash = createHash('sha256').update(`${cell.width}x${cell.height}:`);
  const row = Buffer.alloc(cell.width * 4);
  for (let y = cell.y0; y < cell.y0 + cell.height; y++) {
    row.fill(0);
    const start = Math.max(cell.x0, cell.left(y));
    const end = Math.min(cell.x0 + cell.width, cell.right(y));
    for (let x = start; x < end; x++) {
      const pixel = (y * image.w + x) * 4;
      if (image.pixels[pixel + 3] >= ALPHA_CUTOFF) {
        image.pixels.copy(row, (x - cell.x0) * 4, pixel, pixel + 4);
      }
    }
    hash.update(row);
  }
  return hash.digest('hex');
}

function requireFiles(dir, allowed) {
  if (!directory(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!allowed(entry)) throw Error(`Unsupported drawing source entry ${path.join(dir, entry.name)}`);
  }
}

function reviewedMoves(artDir, framesDir) {
  const production = path.join(artDir, 'frames');
  const authoredGuard = path.join(production, 'guard');
  const reviewedGuard = path.join(framesDir, 'guard');
  const guardChanged = directory(authoredGuard) && treeDigest(authoredGuard) !== treeDigest(reviewedGuard);
  return Object.fromEntries(PREVIEW_MOVES
    .filter(move => !guardChanged && !directory(path.join(production, move)))
    .map(move => [move, path.join(framesDir, move)]));
}

function sourceInputs(artDir, reused) {
  requireFiles(artDir, entry => (entry.isDirectory() && entry.name === 'frames') ||
    (entry.isFile() && (['fighter.json', 'layout.json'].includes(entry.name) ||
      (entry.name.endsWith('.webp') && SHEET.test(path.basename(entry.name, '.webp'))))));
  const framesDir = path.join(artDir, 'frames');
  requireFiles(framesDir, entry => entry.isDirectory() && CORE_MOVES.includes(entry.name));

  const manifest = path.join(artDir, 'fighter.json');
  const layoutPath = path.join(artDir, 'layout.json');
  const missing = [manifest, layoutPath].filter(file => !regular(file));
  const layout = readJson(layoutPath);
  if (!missing.includes(layoutPath) && (!layout?.sheets || typeof layout.sheets !== 'object' || Array.isArray(layout.sheets) ||
      !Number.isFinite(layout.density) || layout.density <= 0 ||
      Object.keys(layout).some(key => !['sheets', 'density'].includes(key)))) {
    throw Error(`Invalid supplemental sheet layout ${layoutPath}`);
  }
  const sheets = Object.entries(layout?.sheets ?? {});
  if (layout) {
    const unlisted = fs.readdirSync(artDir).filter(name => name.endsWith('.webp') &&
      !Object.hasOwn(layout.sheets, path.basename(name, '.webp')));
    if (unlisted.length) throw Error(`Undeclared supplemental sheets in ${layoutPath}: ${unlisted.join(', ')}`);
  }
  for (const [clip, sheet] of sheets) {
    if (!SHEET.test(clip) || ['density', 'src'].includes(clip) || !sheet || typeof sheet !== 'object' ||
        !Number.isInteger(sheet.columns) || sheet.columns < 1 || !Array.isArray(sheet.cels) ||
        !sheet.cels.length || sheet.cels.length % sheet.columns ||
        (sheet.effect !== undefined && typeof sheet.effect !== 'boolean') ||
        (sheet.seams !== undefined && !Array.isArray(sheet.seams)) ||
        Object.keys(sheet).some(key => !['columns', 'cels', 'effect', 'matteFloor', 'seams'].includes(key))) {
      throw Error(`Invalid sheet "${clip}" in ${layoutPath}`);
    }
    const sheetPath = path.join(artDir, `${clip}.webp`);
    if (!regular(sheetPath)) missing.push(sheetPath);
  }

  let guardAnchor;
  for (const move of CORE_MOVES) {
    const dir = reused[move] ?? path.join(framesDir, move);
    requireFiles(dir, entry => entry.isFile() && (entry.name === 'move.json' || PNG.test(entry.name)));
    const file = path.join(dir, 'move.json');
    const data = readJson(file);
    if (!data) {
      missing.push(file);
      continue;
    }
    if (!Array.isArray(data.poses) || !data.poses.length || data.poses.some(pose => !PNG.test(pose?.file))) {
      throw Error(`${file} must name the registered PNG for each pose`);
    }
    const expected = new Set(data.poses.map(pose => pose.file));
    const unlisted = fs.readdirSync(dir).filter(name => PNG.test(name) && !expected.has(name));
    if (unlisted.length) throw Error(`Undeclared frame files in ${dir}: ${unlisted.join(', ')}`);
    for (const png of expected) {
      const filePath = path.join(dir, png);
      if (!regular(filePath)) missing.push(filePath);
    }
    if (move === 'guard') {
      const first = data.poses.find(pose => pose.id === 'guard_01');
      if (first && regular(path.join(dir, first.file))) guardAnchor = path.join(dir, first.file);
    }
  }
  return { missing, guardAnchor };
}

function validateSource({ repoRoot, brief, artDir }) {
  const layout = readJson(path.join(artDir, 'layout.json'));
  const pngCache = new Map();
  const { fighterMeta, moves } = validateFighterDir(artDir, {
    expectedId: brief.id, strict: true, checkSim: true, rootDir: repoRoot, pngCache
  });
  for (const key of ['archetype', 'scale', 'density', 'strideLength']) {
    if (fighterMeta[key] !== brief.gameplay[key]) throw Error(`fighter.json ${key} must match the brief`);
  }
  if (fighterMeta.legacySheets !== 'layout.json') throw Error('fighter.json must reference layout.json');
  for (const [move, data] of moves) {
    const artByPose = new Map(data.poses.map(pose => {
      if (pose.controllerCel) throw Error(`${move}/${pose.id} must use the authored source cel directly.`);
      const file = path.join(artDir, 'frames', move, pose.file);
      const image = readPng(file, { cache: pngCache });
      const hash = spriteHash(image, trimPng(image, file));
      return [pose.id, `${hash}:${pose.flip === true}`];
    }));
    const shown = data.timeline.map(entry => artByPose.get(entry.pose));
    if (new Set(shown).size < 2) throw Error(`${move} is frozen. Draw distinct full-body poses.`);
    for (let i = 1; i < shown.length; i++) {
      if (shown[i] === shown[i - 1] && data.timeline[i].pose !== data.timeline[i - 1].pose) {
        throw Error(`${move} has identical cels at tick ${data.timeline[i].tick}. Use a held exposure or redraw the second pose.`);
      }
    }
  }
  const coreClips = new Set([...moves.values()].map(move => move.clip));
  const packedSheets = new Map();
  for (const [clip, sheet] of Object.entries(layout.sheets)) {
    const file = path.join(artDir, `${clip}.webp`);
    const image = readLegacySheet(file, sheet);
    const cells = split(image, sheet.columns, sheet.cels.length / sheet.columns, sheet.seams);
    const drawings = new Set();
    const slots = [];
    const preserved = fighterMeta.preserveLegacySlots?.[clip] ?? [];
    const overridden = coreClips.has(clip);
    const alias = fighterMeta.legacyAlias?.[clip];
    if (sheet.effect && sheet.cels.includes(null)) throw Error(`Effect sheet ${clip} needs art in every slot`);
    sheet.cels.forEach((spec, index) => {
      if (spec === null) return;
      const cell = cells[index];
      const slot = index + 1;
      if (!cell) throw Error(`${clip} ${slot} is an empty declared cel`);
      try {
        prepare(cell, spec, layout.density, sheet.effect === true);
      } catch (error) {
        throw Error(`Invalid registration for ${clip} ${slot}: ${error.message}`);
      }
      if (overridden && !alias && !preserved.includes(slot)) return;
      slots.push(slot);
      drawings.add(spriteHash(image, cell));
    });
    if (slots.length > 1 && drawings.size < 2) throw Error(`${clip} is a sequence of copies of one drawing`);
    if ((!overridden || alias) && !slots.length) throw Error(`${clip} has no registered drawings`);
    if (!sheet.effect) packedSheets.set(alias ?? clip, slots);
  }
  for (const [clip, { slots }] of Object.entries(STANCE_SHEETS)) {
    const supplied = packedSheets.get(clip) ?? [];
    const missing = slots.filter(slot => !supplied.includes(slot));
    if (missing.length) throw Error(`Shared stance needs ${clip} sheet cels ${missing.join(', ')}`);
  }
}

function copyInputs(source, target) {
  if (directory(source)) fs.cpSync(source, target, { recursive: true, errorOnExist: true, force: false });
}

function makeHandoff({ repoRoot, sourceDir, artDir, target, brief, plan, references, guardAnchor, missing, reused }) {
  const { id, name } = brief;
  let fighterSeed;
  const manifest = path.join(artDir, 'fighter.json');
  if (!regular(manifest)) {
    fighterSeed = path.join(target, 'fighter-seed.json');
    writeJson(fighterSeed, seedFighter(brief));
  }
  const moves = CORE_MOVES.filter(move => !Object.hasOwn(reused, move));
  const generation = moves.length && genFighter({
    rootDir: repoRoot, fighter: id, archetype: brief.gameplay.archetype, artDir, anchor: guardAnchor,
    guardSource: reused.guard,
    outDir: path.join(target, 'generation', id), mode: 'manifest', strictRegistration: true, requireRegisteredGuard: true,
    modelSheet: { ...plan.modelSheet, supportingSheets: references.map(({ path: file, sha256 }) => ({ file, sha256 })) },
    ...(guardAnchor ? { moves } : { moves: ['guard'], poses: ['guard_01'] })
  });
  const evidence = path.join(target, 'drawing-plan.json');
  const style = [
    `Draw original whole-body hand-inked arcade cels for ${name} from the selected concept and production reference sheets.`,
    `Hold this character's exact design: ${plan.modelSheet.landmarks}`,
    'Draw each new action with clean silhouette, anatomically continuous joints, matched face and body volumes, and deliberate weight transfer.',
    'Use the same screen-right three-quarter stage camera as guard. Keep the body separate from effects, separate the cels with clear gutters and preserve transparent edges.'
  ].join(' ');
  const referenceImages = [plan.approvedConcept.imagePath, ...references.map(entry => entry.path), ...(guardAnchor ? [guardAnchor] : [])];
  writeJson(evidence, {
    schemaVersion: 1, fighter: id, artDir, approvedConcept: plan.approvedConcept,
    references: plan.jobs.map(job => ({ ...job, outputPath: path.join(sourceDir, 'references', job.relativeOutputPath) })),
    ...(fighterSeed && { fighterSeed, installSeedAt: manifest }),
    coreManifest: generation ? generation.manifestPath : null,
    reusedMoves: reused, guardAnchor: guardAnchor ?? null, missing,
    instructions: [
      'Use the listed reviewed moves directly. Supply a complete production move directory to replace a reviewed move.',
      'When revising guard, register the production walk and jab against that guard.',
      'Use guard_01 to match the selected character’s scale and ground registration when drawing the other core poses.',
      'Put each raw drawing at the job rawOutputPath and run registerCommand from the repository. Inspect the registered alpha, floor supports, strike reach and pivot.',
      'Author supplemental poses in the layout.json and transparent WebP sheet format. Use one-based cel numbers and keep controller timelines aligned to the authored drawings.',
      'Make a separate whole-body drawing whenever an action changes weight, silhouette or contact. Reuse a declared cel for a deliberately held exposure.'
    ],
    supplemental: Object.entries(STANCE_SHEETS).map(([clip, { slots, action }]) => ({
      clip, slots, referenceImages, outputPath: path.join(artDir, `${clip}.webp`), prompt: `${style} ${action}`
    })),
    specialActions: Object.entries(brief.gameplay.specials).map(([slot, special]) => ({
      slot, referenceImages,
      prompt: `${style} Act out ${special.name} from this description. ${special.description} Draw the load, release, follow-through and return. Emission direction is ${special.direction} degrees relative to facing. Agree on contact and release with combat and register each drawing in the controller timeline.`
    }))
  });
  return { status: 'blocked', message: 'Finish the original drawing inputs in the art handoff and run the factory again.', evidence };
}

function prepareDrawings({ repoRoot, sourceDir, brief, plan, target }) {
  const artDir = artPath(sourceDir);
  const referencesDir = path.join(sourceDir, 'references');
  const input = readDrawingInputs({ sourceDir });
  try {
    return withFighterSourceRead(artDir, () => {
      const reused = reviewedMoves(artDir, plan.approvedConcept.framesDir);
      const { missing, guardAnchor } = sourceInputs(artDir, reused);
      const { references, missing: missingReferences } = productionReferences(plan, referencesDir);
      missing.push(...missingReferences);
      if (missing.length) {
        return makeHandoff({ repoRoot, sourceDir, artDir, target, brief, plan, references, guardAnchor, missing, reused });
      }

      const frozenArt = path.join(target, 'source');
      copyInputs(artDir, frozenArt);
      copyInputs(referencesDir, path.join(target, 'references'));
      const frozen = fingerprint({ art: treeDigest(frozenArt), references: treeDigest(path.join(target, 'references')) });
      if (input !== frozen) throw Error('Drawing inputs changed while taking the source snapshot. Run the factory again.');
      if (Object.keys(reused).length) {
        const manifest = path.join(frozenArt, 'fighter.json');
        const fighter = readJson(manifest);
        if (!Array.isArray(fighter?.coveredMoves)) throw Error('fighter.json must list coveredMoves.');
        for (const [move, source] of Object.entries(reused)) {
          const dest = path.join(frozenArt, 'frames', move);
          copyInputs(source, dest);
          if (treeDigest(source) !== treeDigest(dest)) throw Error(`Reviewed preview move changed while copying ${move}.`);
        }
        fighter.coveredMoves = [...new Set([...fighter.coveredMoves, ...Object.keys(reused)])];
        fs.rmSync(manifest);
        writeJson(manifest, fighter);
      }
      validateSource({ repoRoot, brief, artDir: frozenArt });
      return { status: 'passed' };
    });
  } catch (error) {
    return { status: 'failed', message: error.message, diagnostics: [{ stage: 'art', issue: error.message }] };
  }
}

module.exports = { prepareDrawings, readDrawingInputs };
