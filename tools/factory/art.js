const fs = require('node:fs/promises');
const path = require('node:path');
const { ALPHA_CUTOFF, trimPng } = require('../webp-sheet.js');
const { poseToSpec } = require('../atlas-packer.js');
const { validateFighterDir } = require('../validate-source.js');
const { clips: supplemental, loops } = require('./controller-clips.js');

const ATLAS_FORMATS = ['webp', 'astc', 'ktx2'];
const GUTTER = 4;
const PROFILES = {
  'water-dragon': {
    files: ['poses.js', 'dragon.js', 'dragon-head.js', 'dragon-limbs.js'],
    load(gameplayScale) {
      const { VIEW, poseFor } = require('./poses.js');
      return {
        poseFor,
        render: require('./dragon.js').renderDragon,
        ...VIEW,
        worldScale: 0.70 * (gameplayScale / 1.44)
      };
    }
  }
};
const RENDER_PROFILES = Object.freeze(Object.keys(PROFILES));
const CONCEPT_VARIANT = /^concept-[1-3]$/;

function getRenderProfileFiles(name) {
  return Object.hasOwn(PROFILES, name) ? [...PROFILES[name].files] : [];
}

// Each exposure starts at the specified simulation tick. Strike contact
// windows match the shared normals in src/sim.js.
const CORE = {
  guard: { cycleTicks: 44, exposures: [
    [0, 1, 'guard'], [8, 2, 'guard'], [13, 3, 'transition_snap'],
    [16, 4, 'guard'], [23, 5, 'guard'], [27, 6, 'transition_snap'],
    [29, 4, 'guard'], [35, 2, 'guard']
  ] },
  walk: { cycleTicks: 16, repeat: true, stride: true, exposures: [
    [0, 1, 'contact'], [2, 2, 'anticipation'], [4, 3, 'transition_snap'], [6, 4, 'apex'],
    [8, 5, 'contact'], [10, 6, 'anticipation'], [12, 7, 'transition_snap'], [14, 8, 'recovery']
  ] },
  'walk-stop': { clip: 'walkStop', cycleTicks: 6, stride: true, exposures: [
    [0, 1, 'brake'], [1, 2, 'brake'], [2, 3, 'transition_snap'],
    [3, 4, 'follow_through'], [4, 5, 'recovery']
  ] },
  jump: { cycleTicks: 55, hurtHeight: 128, exposures: [
    [0, 1, 'anticipation', 'takeoff'], [1, 2, 'transition_snap', 'launch'],
    [2, 3, 'follow_through', 'rise'], [12, 4, 'apex', 'apex'],
    [32, 5, 'follow_through', 'descend'], [46, 6, 'transition_snap', 'fall'],
    [50, 7, 'recovery', 'land'], [52, 8, 'recovery', 'land_rise'], [54, 9, 'recovery', 'settle']
  ] },
  jab: { cycleTicks: 15, hit: { startTick: 4, endTick: 7, box: [14, 112, 72, 32] }, exposures: [
    [0, 1, 'guard'], [1, 2, 'anticipation'], [2, 3, 'transition_snap'], [3, 4, 'smear'], [4, 5, 'contact'],
    [8, 6, 'follow_through'], [10, 7, 'recovery'], [12, 8, 'transition_snap'], [13, 1, 'guard']
  ] },
  kick: { cycleTicks: 28, hit: { startTick: 8, endTick: 13, box: [14, 88, 100, 50] }, exposures: [
    [0, 1, 'anticipation'], [2, 2, 'anticipation'], [4, 3, 'anticipation'], [6, 4, 'transition_snap'],
    [7, 5, 'smear'], [8, 6, 'contact'], [14, 7, 'follow_through'], [16, 8, 'follow_through'],
    [19, 9, 'recovery'], [21, 10, 'transition_snap'], [24, 11, 'guard']
  ] }
};

async function writeJson(file, value) {
  await fs.writeFile(file, JSON.stringify(value, null, 2) + '\n');
}

function rawImage(sharp, pixels, width, height) {
  return sharp(pixels, { raw: { width, height, channels: 4 } });
}

async function rasterize(context, clip, index, pose) {
  const { profile, sharp, design, concept, plan } = context;
  const { width, height } = profile;
  const geometry = {};
  const svg = profile.render(pose, design, { concept, plan, geometry });
  const { data, info } = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const label = `${clip} drawing ${index + 1}`;
  if (info.width !== width || info.height !== height || info.channels !== 4) {
    throw Error(`${label} rendered at ${info.width}×${info.height} with ${info.channels} channels. Expected ${width}×${height} RGBA.`);
  }
  const cell = trimPng({ w: width, h: height, pixels: data, alphaCutoff: ALPHA_CUTOFF }, label);
  if (cell.x0 < GUTTER || cell.y0 < GUTTER || cell.x0 + cell.width > width - GUTTER ||
      cell.y0 + cell.height > height - GUTTER) {
    throw Error(`${label} reaches the edge of its ${width}×${height} source canvas ` +
      `(ink at ${cell.x0},${cell.y0} with ${cell.width}×${cell.height} bounds)`);
  }
  return { data, cell, geometry };
}

function anatomy(pose, profile) {
  const { originX, groundY, worldScale } = profile;
  const round = n => Math.round(n * 1000) / 1000;
  const point = ([x, y]) => [round((x - originX) * worldScale), round((groundY - y) * worldScale)];
  const { nearLeg: rear, farLeg: lead } = pose;
  const rearFoot = point(rear.contact);
  const leadFoot = point(lead.contact);
  const planted = rear.planted ? (lead.planted ? 'both' : 'rear') : (lead.planted ? 'lead' : 'none');
  const root = rear.planted ? rearFoot : lead.planted ? leadFoot : [null, null];
  const directionLength = Math.hypot(...pose.jetDirection);
  if (!(directionLength > 0) || !Number.isFinite(directionLength)) throw Error('Pose is missing a finite outlet direction');
  const butt = point(pose.jetOrigin);
  return {
    head: point(pose.head),
    hip: point(pose.hip),
    butt,
    vent: [...butt, ...pose.jetDirection.map(n => round(n / directionLength))],
    footPlant: { planted, anchorX: root[0], anchorY: root[1],
      rearX: rear.planted ? rearFoot[0] : null, leadX: lead.planted ? leadFoot[0] : null },
    feet: { rear: rearFoot, lead: leadFoot },
    ankles: { rear: point(rear.ankle), lead: point(lead.ankle) }
  };
}

async function draw(context, { move, clip, index, count, tick, cycleTicks, phase, repeat }) {
  const { profile, design, concept } = context;
  const detail = {
    index, count, tick, celNumber: index + 1, phase, cycleTicks,
    tickProgress: tick / Math.max(1, cycleTicks - 1),
    strideLength: design.gameplay.strideLength, scale: profile.worldScale,
    variant: concept?.variantId
  };
  const pose = profile.poseFor(move, index / Math.max(1, count - (repeat ? 0 : 1)), detail);
  const raster = await rasterize(context, clip, index, pose);
  const anchors = anatomy(pose, profile);
  context.anchors[clip].push(anchors);
  context.rig[clip].push({ tick, phase, ...pose, geometry: raster.geometry });
  return { ...raster, anchors, pose };
}

function sourceCrop(cell, { width, height, originX, groundY }) {
  const left = Math.min(Math.floor(originX), cell.x0) - GUTTER;
  const top = Math.min(Math.floor(groundY), cell.y0) - GUTTER;
  const right = Math.max(Math.ceil(originX), cell.x0 + cell.width) + GUTTER;
  const bottom = Math.max(Math.ceil(groundY), cell.y0 + cell.height) + GUTTER;
  if (left < 0 || top < 0 || right > width || bottom > height) throw Error('Sprite crop exceeds the rig canvas');
  return { left, top, width: right - left, height: bottom - top };
}

async function exportCore(context, move, definition) {
  const { artDir, profile, design, sharp } = context;
  const { id, gameplay } = design;
  const { exposures, cycleTicks, stride, hit, repeat } = definition;
  const clip = definition.clip || move;
  const moveDir = path.join(artDir, 'frames', move);
  await fs.mkdir(moveDir, { recursive: true });
  const poses = [];
  const count = Math.max(...exposures.map(([, drawing]) => drawing));
  for (let index = 0; index < count; index++) {
    const [tick, , phase, role] = exposures.find(([, drawing]) => drawing === index + 1);
    const { data, cell, anchors } = await draw(context, {
      move, clip, index, count, tick, cycleTicks, phase, repeat: repeat || move === 'guard'
    });
    const smear = phase === 'smear';
    const number = String(index + 1).padStart(2, '0');
    const poseId = [move.replace('-', '_'), number, role || (smear ? 'smear' : '')].filter(Boolean).join('_');
    const file = `${poseId}.png`;
    const crop = sourceCrop(cell, profile);
    await rawImage(sharp, data, profile.width, profile.height).extract(crop).png().toFile(path.join(moveDir, file));
    const { head, hip, butt, vent, footPlant } = anchors;
    poses.push({
      id: poseId, file, celNumber: index + 1, width: crop.width, height: crop.height,
      pivot: { x: profile.originX - crop.left, y: profile.groundY - crop.top },
      scale: profile.worldScale, visibleHeight: cell.height * profile.worldScale,
      dx: 0, lift: 0, smear, footPlant, anchors: { head, hip, butt, vent }
    });
  }
  const timeline = exposures.map(([tick, drawing, phase], index) => ({
    tick, duration: (exposures[index + 1]?.[0] ?? cycleTicks) - tick,
    pose: poses[drawing - 1].id,
    phase, footPlantTick: move === 'walk' && phase === 'contact',
    brakeTick: move === 'walk-stop' && index === 0,
    ...(move === 'walk' ? { distance: gameplay.strideLength * index / count } : {})
  }));
  await writeJson(path.join(moveDir, 'move.json'), {
    schemaVersion: 1, fighter: id, archetype: gameplay.archetype, move, format: 'png-frames',
    atlasReady: ATLAS_FORMATS, clip, pixelsPerUnit: 1 / profile.worldScale,
    strideLength: stride ? gameplay.strideLength : 0,
    cycleTicks, poses, timeline, boxes: { hurt: [[-27, 0, 54, definition.hurtHeight || 178]], hit: hit ? [hit] : [] }
  });
}

async function exportSheet(context, clip, ticks) {
  const { artDir, profile, sharp } = context;
  const { width, height, originX, groundY, worldScale } = profile;
  const columns = Math.min(5, Math.ceil(Math.sqrt(ticks.length * height / width)));
  const rows = Math.ceil(ticks.length / columns);
  const sheetWidth = columns * width;
  const sheetHeight = rows * height;
  const sheet = Buffer.alloc(sheetWidth * sheetHeight * 4);
  const cycleTicks = loops[clip] ?? ticks[ticks.length - 1] + 1;
  const cels = [];
  for (const [index, tick] of ticks.entries()) {
    const { data, cell } = await draw(context, {
      move: clip, clip, index, count: ticks.length, tick, cycleTicks, repeat: Boolean(loops[clip])
    });
    const targetX = width * (index % columns);
    const targetY = height * Math.floor(index / columns);
    for (let y = 0; y < height; y++) {
      data.copy(sheet, ((targetY + y) * sheetWidth + targetX) * 4, y * width * 4, (y + 1) * width * 4);
    }
    cels.push(poseToSpec(cell, { pivot: { x: originX, y: groundY }, scale: worldScale }, {}, null));
  }
  while (cels.length < rows * columns) cels.push(null);
  await rawImage(sharp, sheet, sheetWidth, sheetHeight).webp({ lossless: true, effort: 2 })
    .toFile(path.join(artDir, `${clip}.webp`));
  return { columns, cels };
}

async function generateArt({ repoRoot, design, artDir, concept, plan }) {
  const profileName = design.art.renderProfile;
  if (!Object.hasOwn(PROFILES, profileName)) {
    const error = Error(`Select a registered fighter render profile in art.renderProfile. Available profiles: ${RENDER_PROFILES.join(', ')}`);
    error.code = 'FACTORY_UNSUPPORTED_RENDER_PROFILE';
    throw error;
  }
  const approved = plan?.approvedConcept;
  if (!CONCEPT_VARIANT.test(concept?.variantId) || approved?.variantId !== concept.variantId ||
      approved.imagePath !== concept.imagePath || approved.sha256 !== concept.sha256) {
    const error = Error('Art generation requires a production plan for the selected concept variant');
    error.code = 'FACTORY_UNSUPPORTED_CONCEPT_VARIANT';
    throw error;
  }
  const profile = PROFILES[profileName].load(design.gameplay.scale);
  const sharp = require('sharp');
  sharp.concurrency(1);
  sharp.cache(false);
  const target = path.resolve(artDir);
  try {
    if ((await fs.readdir(target)).length) throw Error(`Fighter source directory is already populated: ${target}`);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await fs.mkdir(path.dirname(target), { recursive: true });
  const staged = await fs.mkdtemp(path.join(path.dirname(target), '.fighter-art-'));
  const anchors = {}, rig = {}, sheets = {};
  try {
    const context = { design, artDir: staged, concept, plan, profile, sharp, anchors, rig };
    for (const [move, definition] of Object.entries(CORE)) {
      const clip = definition.clip || move;
      anchors[clip] = [];
      rig[clip] = [];
      await exportCore(context, move, definition);
    }
    for (const [clip, ticks] of Object.entries(supplemental)) {
      anchors[clip] = [];
      rig[clip] = [];
      sheets[clip] = await exportSheet(context, clip, ticks);
    }
    const { id, gameplay: { archetype, scale, density, strideLength } } = design;
    await writeJson(path.join(staged, 'fighter.json'), {
      schemaVersion: 1, id, archetype, scale, density, strideLength, pixelsPerUnit: 1 / profile.worldScale,
      atlasReady: ATLAS_FORMATS, coveredMoves: Object.keys(CORE), legacySheets: 'layout.json'
    });
    await writeJson(path.join(staged, 'layout.json'), { density, sheets });
    await writeJson(path.join(staged, 'anchors.json'), anchors);
    const { width, height, originX, groundY, worldScale } = profile;
    await writeJson(path.join(staged, 'rig-poses.json'), {
      schemaVersion: 1, canvas: { width, height, originX, groundY, worldScale }, clips: rig
    });
    validateFighterDir(staged, { expectedId: id, strict: true, checkSim: true, rootDir: repoRoot });
    await fs.rename(staged, target);
  } finally {
    await fs.rm(staged, { recursive: true, force: true });
  }
  return { anchors, anchorsPath: path.join(target, 'anchors.json'), rigPath: path.join(target, 'rig-poses.json') };
}

module.exports = { RENDER_PROFILES, generateArt, getRenderProfileFiles };
