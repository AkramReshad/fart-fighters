// Export legacy WebP cel sheets + layout.json into uncompressed RGBA PNG frames + move.json + fighter.json.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { encodePng } = require('./png.js');
const { readLegacySheet, split, scanFloorSpans } = require('./webp-sheet.js');
const { round3 } = require('./compile-meta.js');
const { ARCHETYPE_SPECS } = require('./gen-templates.js');
const { requireArg } = require('./gen-common.js');
const { withFighterRegistration } = require('./fighter-registration.js');
const { ARCHETYPES, MOVE_NAMES, defaultClipName, validateFighter, validateMove } = require('./validate-source.js');

const root = path.resolve(__dirname, '..');
const DEFAULT_MOVES = ['guard', 'walk', 'walk-stop', 'jump', 'jab', 'kick'];
const LOCOMOTION_MOVES = new Set(['walk', 'walk-stop']);
const ATLAS_READY = ['webp', 'astc', 'ktx2'];
const ARCHETYPE_BY_ID = new Map(Object.values(ARCHETYPE_SPECS).flatMap(spec =>
  [...spec.fighters, ...spec.legacyFighters].map(id => [id, spec.archetype])
));

function loadController(id, rootDir) {
  const ctx = vm.createContext({ console, Math, Number, Array, Object, Set, Map, JSON });
  ctx.window = ctx;
  ctx.FF = {};

  const loadScript = (rel) => {
    const p = path.join(rootDir, rel);
    if (!fs.existsSync(p)) return false;
    vm.runInContext(fs.readFileSync(p, 'utf8'), ctx, { filename: p });
    return true;
  };

  for (const core of ['src/sim.js', 'src/cels.js', 'src/emissions.js', 'src/stance.js']) {
    if (!loadScript(core)) throw Error('Missing core script ' + core + ' under ' + rootDir);
  }

  let capturedDesign = null;
  const origRegister = ctx.FF.stance.register;
  ctx.FF.stance.register = function (fighterId, design) {
    if (fighterId === id) capturedDesign = design;
    return origRegister.call(this, fighterId, design);
  };

  if (!loadScript('src/' + id + '-frames.js')) {
    throw Error('Missing src/' + id + '-frames.js under ' + rootDir);
  }
  delete ctx.FF[id + 'Meta'];
  if (!loadScript('src/' + id + '.js')) {
    throw Error('Missing src/' + id + '.js under ' + rootDir);
  }

  const ch = ctx.FF.sim.CH.findIndex(c => c.id === id);
  if (ch < 0) throw Error('Fighter "' + id + '" not found in src/sim.js CH');
  const artist = ctx.FF.cels.get(id);
  if (!artist) throw Error('Fighter "' + id + '" did not register with FF.cels');

  return { FF: ctx.FF, ch, fighterSim: ctx.FF.sim.CH[ch], artist, design: capturedDesign };
}

function detectSoles(image, cell, rootFromLeft, scaleToUnits) {
  const spans = scanFloorSpans(image, cell, { minBandHeight: 4 });
  const filtered = spans.filter(([a, b]) => b - a + 1 >= 4);
  const active = filtered.length ? filtered : spans;
  const rootPxInCell = rootFromLeft / scaleToUnits;
  return active.map(([a, b]) => round3((((a + b) / 2) - rootPxInCell) * scaleToUnits));
}

function extractCelPng(image, cell) {
  const margin = 4;
  const pngW = cell.width + margin * 2;
  const pngH = cell.height + margin * 2;
  const out = Buffer.alloc(pngW * pngH * 4);
  for (let dy = 0; dy < cell.height; dy++) {
    const sy = cell.y0 + dy;
    const minX = cell.left(sy);
    const maxX = cell.right(sy);
    for (let dx = 0; dx < cell.width; dx++) {
      const sx = cell.x0 + dx;
      if (sx < minX || sx >= maxX) continue;
      const si = (sy * image.w + sx) * 4;
      const di = ((dy + margin) * pngW + (dx + margin)) * 4;
      out[di] = image.pixels[si];
      out[di + 1] = image.pixels[si + 1];
      out[di + 2] = image.pixels[si + 2];
      out[di + 3] = image.pixels[si + 3];
    }
  }
  return { pngW, pngH, margin, png: encodePng(pngW, pngH, out) };
}

function sampleAnchors(actor, f, p) {
  const face = f.f || 1;
  const dir = face * (Math.sign(p.number) || 1);
  const head = [
    round3(((actor.head.x - f.x) - face * p.dx) * dir),
    round3(f.y - p.lift - actor.head.y)
  ];
  const hip = [
    round3(((actor.hip.x - f.x) - face * p.dx) * dir),
    round3(f.y - p.lift - actor.hip.y)
  ];
  const butt = [
    round3(((actor.butt.x - f.x) - face * p.dx) * dir),
    round3(f.y - p.lift - actor.butt.y)
  ];
  const vent = actor.buttDir
    ? [butt[0], butt[1], round3(actor.buttDir.x * dir), round3(actor.buttDir.y)]
    : [butt[0], butt[1]];
  return { head, hip, butt, vent };
}

function makeActor(ch) {
  return {
    ch,
    head: { x: 0, y: 0 },
    hip: { x: 0, y: 0 },
    butt: { x: 0, y: 0 },
    buttDir: { x: 0, y: 0 }
  };
}

function detectStrideLength(artist, ch, GY, design) {
  if (design?.steps?.length) {
    return Math.round(design.steps[design.steps.length - 1][0]);
  }
  const p0 = artist.pose({ ch, st: 'walk', t: 0, f: 1, x: 400, y: GY, vx: 1, walkStart: { x: 400, t: 0, back: false } }, { round: 1, frame: 0 });
  for (let d = 10; d <= 200; d++) {
    const p = artist.pose({ ch, st: 'walk', t: d, f: 1, x: 400 + d, y: GY, vx: 1, walkStart: { x: 400, t: 0, back: false } }, { round: 1, frame: d });
    if (p.clip === p0.clip && p.number === p0.number && Math.abs(p.dx - p0.dx) < 0.05) {
      return d;
    }
  }
  return 64;
}

function sampleMoveFrames(moveName, ctrl, detectedStride) {
  const { FF, ch, fighterSim, artist, design } = ctrl;
  const GY = FF.sim.GY, GRAV = FF.sim.GRAV ?? 0.9, M = FF.sim.M;
  const strideLength = detectedStride ?? detectStrideLength(artist, ch, GY, design);

  const runs = [];
  const pushSample = (tick, f, actor, extra = {}) => {
    const p = actor.pose;
    const celNum = Math.abs(p.number);
    const flip = p.number < 0;
    const prev = runs.at(-1);
    if (prev && prev.clip === p.clip && prev.celNum === celNum && prev.flip === flip && !extra.forceNewRun) {
      prev.duration++;
    } else {
      runs.push({
        tick,
        duration: 1,
        clip: p.clip,
        celNum,
        dx: round3(p.dx),
        lift: round3(p.lift),
        flip,
        anchors: sampleAnchors(actor, f, p),
        ...extra
      });
    }
  };

  if (moveName === 'guard') {
    const cycle = design?.tempo?.at(-1) || 54;
    const actor = makeActor(ch);
    for (let t = 0; t < cycle; t++) {
      const f = { ch, st: 'idle', t, f: 1, x: 400, y: GY, vx: 0, mt: 0 };
      artist.advance(actor, f, { round: 1, frame: t });
      pushSample(t, f, actor, { phase: 'guard' });
    }
    return { strideLength, cycleTicks: cycle, runs };
  }

  if (moveName === 'walk') {
    const actor = makeActor(ch);
    const totalTicks = Math.max(8, Math.round(strideLength / fighterSim.walk));
    const dxPerTick = strideLength / totalTicks;
    for (let t = 0; t < totalTicks; t++) {
      const x = 400 + t * dxPerTick;
      const f = { ch, st: 'walk', t, f: 1, x, y: GY, vx: dxPerTick, walkStart: { x: 400, t: 0, back: false } };
      artist.advance(actor, f, { round: 1, frame: t });
      const dist = round3(t * dxPerTick);
      pushSample(t, f, actor, { distance: dist, phase: 'contact', footPlantTick: runs.length === 0 });
    }
    // Mark foot-plant transfer tick on the pose change around mid-stride
    if (runs.length > 1) {
      runs[Math.floor(runs.length / 2)].footPlantTick = true;
    }
    const walkSnapCandidates = runs.filter(r => !r.footPlantTick && r.duration <= 2);
    const walkOneTick = walkSnapCandidates.filter(r => r.duration === 1);
    for (const r of (walkOneTick.length ? walkOneTick : walkSnapCandidates.slice(0, 1))) {
      r.phase = 'transition_snap';
    }
    return { strideLength, cycleTicks: totalTicks, runs };
  }

  if (moveName === 'walk-stop') {
    const seen = new Map();
    const samples = Math.max(6, Math.min(16, strideLength));
    for (let s = 0; s < samples; s++) {
      const d = (s * strideLength) / samples;
      const actor = makeActor(ch);
      const fWalk = { ch, st: 'walk', t: 1, f: 1, x: 400 + d, y: GY, vx: fighterSim.walk, walkStart: { x: 400, t: 0, back: false } };
      artist.advance(actor, fWalk, { round: 1, frame: 1 });
      for (let stalled = 1; stalled <= 4; stalled++) {
        const fIdle = { ch, st: 'idle', t: stalled, f: 1, x: 400 + d, y: GY, vx: 0, mt: 0 };
        artist.advance(actor, fIdle, { round: 1, frame: 1 + stalled });
        const p = actor.pose;
        const key = p.clip + ':' + Math.abs(p.number) + (p.number < 0 ? ':flip' : '');
        if (!seen.has(key)) {
          seen.set(key, {
            clip: p.clip,
            celNum: Math.abs(p.number),
            dx: round3(p.dx),
            lift: round3(p.lift),
            flip: p.number < 0,
            anchors: sampleAnchors(actor, fIdle, p)
          });
        }
      }
    }
    const entries = [...seen.values()];
    const snapIdx = entries.length >= 3 ? Math.floor(entries.length / 2) : -1;
    let tickAcc = 0;
    const stopRuns = entries.map((e, i) => {
      const isLast = i === entries.length - 1;
      const duration = isLast ? 2 : 1;
      const run = {
        tick: tickAcc,
        duration,
        ...e,
        phase: isLast ? 'recovery' : i === snapIdx ? 'transition_snap' : 'brake',
        brakeTick: i === 0
      };
      tickAcc += duration;
      return run;
    });
    return { strideLength, cycleTicks: tickAcc, runs: stopRuns };
  }

  if (moveName === 'jump') {
    const actor = makeActor(ch);
    let y = GY;
    let vy = -fighterSim.jv;
    let t = 0;
    while (t < 80) {
      const f = { ch, st: 'jump', t, f: 1, x: 400, y, vx: 0, vy };
      artist.advance(actor, f, { round: 1, frame: t });
      const phase = t < 2 ? 'anticipation' : vy < 2 && vy > -4 ? 'apex' : 'follow_through';
      pushSample(t, f, actor, { phase });
      vy += GRAV;
      y += vy;
      t++;
      if (y >= GY && vy > 0) break;
    }
    if (!runs.some(r => r.phase === 'transition_snap')) {
      const shortRun = runs.find((r, i) => i > 0 && r.phase !== 'apex' && r.duration <= 2);
      if (shortRun) {
        shortRun.phase = 'transition_snap';
      } else {
        const splitIdx = runs.findIndex((r, i) => i > 0 && r.phase !== 'apex' && r.duration >= 3);
        if (splitIdx >= 0) {
          const orig = runs[splitIdx];
          runs.splice(
            splitIdx,
            1,
            { ...orig, duration: 1, phase: 'transition_snap' },
            { ...orig, tick: orig.tick + 1, duration: orig.duration - 1 }
          );
        } else if (runs.length > 0 && runs[0].duration <= 2) {
          runs[0].phase = 'transition_snap';
        }
      }
    }
    return { strideLength, cycleTicks: t, runs };
  }

  // Attacks: jab, kick, jab2, whip
  const moveDef = M[moveName];
  const dur = moveDef?.dur ?? 16;
  const actor = makeActor(ch);
  for (let t = 0; t < dur; t++) {
    const f = { ch, st: 'atk', mv: moveName, t, f: 1, x: 400, y: GY, vx: 0 };
    artist.advance(actor, f, { round: 1, frame: t });
    pushSample(t, f, actor, { phase: 'contact' });
  }
  // Give the artist a separate cel to ink on the last tick before contact.
  if (moveName === 'jab' || moveName === 'kick' || moveName === 'whip') {
    const [hitStart, hitEnd] = moveDef?.hit?.[0]?.a ?? [Math.min(4, dur - 1), dur - 1];
    if (hitStart < 1 || hitStart >= dur) {
      throw Error(moveName + ' requires a pre-contact tick for a smear');
    }
    const exposures = (start, end, phase) => runs.flatMap(run => {
      const tick = Math.max(start, run.tick);
      const duration = Math.min(end, run.tick + run.duration) - tick;
      return duration > 0 ? [{ ...run, tick, duration, phase }] : [];
    });
    const anticipation = exposures(0, hitStart, 'anticipation');
    const contact = exposures(hitStart, hitEnd + 1, 'contact');
    const recovery = exposures(hitEnd + 1, dur, 'recovery');
    // Shorten the latest setup hold to keep the quick drawings before the smear.
    const hold = anticipation.findLastIndex(run => run.duration > 1);
    if (hold < 0) {
      anticipation.pop();
    } else {
      anticipation[hold].duration--;
      for (const run of anticipation.slice(hold + 1)) run.tick--;
    }
    const smear = { ...contact[0], tick: hitStart - 1, duration: 1, phase: 'smear', isSmearPose: true };
    return { strideLength, cycleTicks: dur, runs: [...anticipation, smear, ...contact, ...recovery] };
  }

  return { strideLength, cycleTicks: dur, runs };
}

function buildMoveBoxes(moveName, cycleTicks, M) {
  const hurt = [[-27, 0, 54, 178]];
  const moveDef = M[moveName];
  const hit = (moveDef?.hit || []).map(h => ({
    startTick: Math.min(h.a[0], cycleTicks - 1),
    endTick: Math.min(h.a[1], cycleTicks - 1),
    box: h.b.slice()
  }));
  return { hurt, hit };
}

function exportFighterToPng(id, options = {}) {
  if (!/^[a-z][a-z0-9]*$/.test(id || '')) {
    throw Error('Usage: node tools/export-webp-to-png.js <fighter-id> [--moves ...] [--archetype <name>] [--force]');
  }
  const requestedMoves = options.moves ?? DEFAULT_MOVES;
  if (!Array.isArray(requestedMoves) || requestedMoves.length === 0) {
    throw Error('Expected a non-empty list of moves');
  }
  const exportedMoves = [...new Set(requestedMoves)];
  for (const move of exportedMoves) {
    if (!MOVE_NAMES.has(move)) throw Error(`Invalid move "${String(move)}". Expected one of: ${[...MOVE_NAMES].join(', ')}`);
  }
  const rootDir = path.resolve(options.rootDir || root);
  const artDir = path.join(rootDir, 'art', id);
  return withFighterRegistration(artDir, owner => exportUnderOwnership({
    id, options, rootDir, artDir, exportedMoves
  }, owner));
}

function exportUnderOwnership({ id, options, rootDir, artDir, exportedMoves }, registration) {
  const framesDir = path.join(artDir, 'frames');
  const force = !!options.force;
  const fighterPath = path.join(artDir, 'fighter.json');
  const hasExistingFighter = fs.existsSync(fighterPath);
  if (!force) {
    if (hasExistingFighter) throw Error(fighterPath + ' already exists (pass --force to overwrite)');
    for (const move of exportedMoves) {
      const movePath = path.join(framesDir, move, 'move.json');
      if (fs.existsSync(movePath)) throw Error(movePath + ' already exists (pass --force to overwrite)');
    }
  }
  const existingFighter = hasExistingFighter && options.moves != null
    ? JSON.parse(fs.readFileSync(fighterPath, 'utf8'))
    : null;
  const archetype = options.archetype ?? existingFighter?.archetype ?? ARCHETYPE_BY_ID.get(id) ?? 'standard';
  if (!ARCHETYPES.has(archetype)) {
    throw Error(`Invalid archetype "${String(archetype)}". Expected one of: ${[...ARCHETYPES].join(', ')}`);
  }

  const layoutPath = path.join(artDir, 'layout.json');
  if (!fs.existsSync(layoutPath)) throw Error('Missing ' + layoutPath);
  const layout = JSON.parse(fs.readFileSync(layoutPath, 'utf8'));
  const ctrl = loadController(id, rootDir);
  const detectedStride = detectStrideLength(ctrl.artist, ctrl.ch, ctrl.FF.sim.GY, ctrl.design);
  const exportsLocomotion = exportedMoves.some(move => LOCOMOTION_MOVES.has(move));
  const existingMoves = Array.isArray(existingFighter?.coveredMoves) ? existingFighter.coveredMoves : [];
  const fighterMeta = {
    ...existingFighter,
    schemaVersion: 1,
    id,
    archetype,
    scale: ctrl.fighterSim.sc,
    density: layout.density,
    strideLength: exportsLocomotion ? detectedStride : existingFighter?.strideLength ?? detectedStride,
    atlasReady: ATLAS_READY,
    coveredMoves: [...new Set([...existingMoves, ...exportedMoves])],
    legacySheets: existingFighter?.legacySheets === undefined ? 'layout.json' : existingFighter.legacySheets
  };
  const preservedSlots = { ...existingFighter?.preserveLegacySlots };
  delete fighterMeta.preserveLegacySlots;
  validateFighter(fighterMeta, { dir: artDir, allowPartial: true, expectedId: id });

  for (const move of existingMoves) {
    if (exportedMoves.includes(move)) continue;
    if (archetype !== existingFighter.archetype) {
      throw Error(`Include ${move} in --moves when changing the fighter archetype`);
    }
    if (LOCOMOTION_MOVES.has(move) && fighterMeta.strideLength !== existingFighter.strideLength) {
      const movePath = path.join(framesDir, move, 'move.json');
      const moveMeta = JSON.parse(fs.readFileSync(movePath, 'utf8'));
      if (moveMeta.strideLength !== fighterMeta.strideLength) {
        throw Error(`Include ${move} in --moves when changing the fighter stride length`);
      }
    }
  }

  const sheetCache = new Map();
  function getSheet(clip) {
    if (sheetCache.has(clip)) return sheetCache.get(clip);
    const def = layout.sheets[clip];
    if (!def) throw Error('Sheet "' + clip + '" missing from ' + layoutPath);
    const img = readLegacySheet(path.join(artDir, clip + '.webp'), def);
    const cells = split(img, def.columns, def.cels.length / def.columns, def.seams);
    const entry = { img, cells, def };
    sheetCache.set(clip, entry);
    return entry;
  }

  for (const moveName of exportedMoves) {
    const moveDir = path.join(framesDir, moveName);
    const moveJsonPath = path.join(moveDir, 'move.json');

    const { cycleTicks, runs } = sampleMoveFrames(moveName, ctrl, detectedStride);

    const clip = defaultClipName(moveName);
    const legacySheet = layout.sheets[clip];
    let nextExtraCel = (legacySheet?.cels?.length ?? 0) + 1;
    const usedSlots = new Set();

    const poseMap = new Map();
    const poses = [];
    const frames = [];
    let poseIdx = 0;

    for (const run of runs) {
      const key = run.clip + ':' + run.celNum + (run.flip ? ':flip' : '') + (run.isSmearPose ? ':smear' : '');
      let pose = poseMap.get(key);
      if (!pose) {
        poseIdx++;
        const { img, cells, def } = getSheet(run.clip);
        const cell = cells[run.celNum - 1];
        const celSpec = def.cels[run.celNum - 1];
        if (!cell || !celSpec) {
          throw Error(id + ' ' + moveName + ': missing cel ' + run.clip + '[' + run.celNum + ']');
        }
        let celNumber;
        if (!run.isSmearPose && legacySheet && run.clip === clip && !usedSlots.has(run.celNum)) {
          celNumber = run.celNum;
        } else {
          while (usedSlots.has(nextExtraCel)) nextExtraCel++;
          celNumber = nextExtraCel++;
        }
        usedSlots.add(celNumber);

        const [visibleHeight, rootFromLeft, optionalLift = 0] = celSpec;
        const s = visibleHeight / cell.height;
        const suffix = run.isSmearPose ? '_smear.png' : '.png';
        const fileName = String(poseIdx).padStart(3, '0') + suffix;
        const { pngW, pngH, margin, png } = extractCelPng(img, cell);
        const pngPath = path.join(moveDir, fileName);
        frames.push({ path: pngPath, png });
        const spans = detectSoles(img, cell, rootFromLeft, s);

        let footPlant;
        if (optionalLift > 0) {
          footPlant = { planted: 'none', anchorX: null, anchorY: null };
        } else if (spans.length >= 2) {
          footPlant = {
            planted: moveName === 'walk' ? 'rear' : 'both',
            anchorX: spans[0],
            anchorY: 0,
            rearX: spans[0],
            leadX: spans[spans.length - 1]
          };
        } else {
          footPlant = {
            planted: 'rear',
            anchorX: spans[0] ?? 0,
            anchorY: 0
          };
        }

        const poseId = moveName.replace(/-/g, '_') + '_' + String(poseIdx).padStart(2, '0');
        pose = {
          id: poseId,
          file: fileName,
          celNumber,
          ...(!run.isSmearPose ? { controllerCel: { clip: run.clip, number: run.celNum } } : {}),
          width: pngW,
          height: pngH,
          pivot: {
            x: round3(margin + rootFromLeft / s),
            y: margin + cell.height
          },
          visibleHeight,
          dx: run.dx,
          lift: optionalLift,
          ...(run.flip ? { flip: true } : {}),
          footPlant,
          anchors: run.anchors,
          smear: !!run.isSmearPose
        };
        poseMap.set(key, pose);
        poses.push(pose);
      }
      run.poseId = pose.id;
    }

    poses.sort((a, b) => a.celNumber - b.celNumber);

    const preserved = [];
    if (legacySheet) {
      for (let slot = 1; slot <= legacySheet.cels.length; slot++) {
        if (legacySheet.cels[slot - 1] !== null && !usedSlots.has(slot)) {
          preserved.push(slot);
        }
      }
    }
    if (preserved.length) preservedSlots[clip] = preserved;
    else delete preservedSlots[clip];

    const timeline = runs.map(run => {
      const entry = {
        tick: run.tick,
        duration: run.duration,
        pose: run.poseId,
        phase: run.phase,
        footPlantTick: !!run.footPlantTick,
        brakeTick: !!run.brakeTick
      };
      if (run.footPlantTick || run.brakeTick) entry.dust = true;
      if (run.distance !== undefined) entry.distance = run.distance;
      return entry;
    });

    const moveMeta = {
      schemaVersion: 1,
      fighter: id,
      archetype,
      move: moveName,
      format: 'png-frames',
      atlasReady: ATLAS_READY,
      strideLength: LOCOMOTION_MOVES.has(moveName) ? detectedStride : 0,
      cycleTicks,
      poses,
      timeline,
      boxes: buildMoveBoxes(moveName, cycleTicks, ctrl.FF.sim.M)
    };

    registration.snapshot([...frames.map(frame => frame.path), moveJsonPath]);
    for (const frame of frames) registration.writeFile(frame.path, frame.png);
    validateMove(moveMeta, { moveDir, fighterMeta, legacyLayout: layout, checkPng: true });
    registration.writeFile(moveJsonPath, JSON.stringify(moveMeta, null, 2) + '\n');
  }

  if (Object.keys(preservedSlots).length) fighterMeta.preserveLegacySlots = preservedSlots;
  validateFighter(fighterMeta, { dir: artDir, allowPartial: true, expectedId: id });
  registration.writeFile(fighterPath, JSON.stringify(fighterMeta, null, 2) + '\n');

  return { id, fighterMeta, exportedMoves };
}

function parseCli(argv) {
  const args = argv.slice(2);
  let id = null;
  let force = false;
  let moves = null;
  let archetype = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--force') {
      force = true;
    } else if (a === '--archetype') {
      archetype = requireArg(args, i, a);
      i++;
    } else if (a === '--moves') {
      requireArg(args, i, a);
      const list = [];
      while (i + 1 < args.length && !args[i + 1].startsWith('--')) {
        list.push(...args[++i].split(',').map(move => move.trim()).filter(Boolean));
      }
      if (!list.length) throw Error('--moves requires at least one move');
      moves = [...(moves ?? []), ...list];
    } else if (a.startsWith('--')) {
      throw Error('Unknown flag ' + a);
    } else if (id === null) {
      id = a;
    } else {
      throw Error('Unexpected argument ' + a);
    }
  }
  return { id, force, moves, archetype };
}

if (require.main === module) {
  const opts = parseCli(process.argv);
  const res = exportFighterToPng(opts.id, opts);
  console.log('Exported ' + res.id + ': ' + res.exportedMoves.join(', '));
}

module.exports = { exportFighterToPng, sampleAnchors, sampleMoveFrames };
