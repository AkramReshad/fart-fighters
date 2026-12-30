const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const { publish, SHARED_MOTION, verifyLineupCoverage } = require('../tools/fighter-atlas.js');
const { prepareDrawings } = require('../tools/factory/art.js');
const { auditCombat } = require('../tools/factory/balance.js');
const { reviewDrawings } = require('../tools/factory/drawings.js');
const { integrateFighter } = require('../tools/factory/integration.js');
const { digest } = require('../tools/qc/motion-inputs.js');
const { productionPlan, validateBrief } = require('../tools/factory/spec.js');
const { encodePng, readPng } = require('../tools/png.js');
const { compileFighterMeta } = require('../tools/compile-meta.js');
const { readPreviewInputs } = require('../tools/factory/previews.js');
const { detectSoles, trimImage } = require('../tools/register-frame.js');

const ROOT = path.resolve(__dirname, '..');
const CANDIDATE = 'pinstudy';
const SPECIALS = {
  sn: { distance: 240, cost: 20, tick: 12, clip: 'fire', cel: 6 },
  ss: { distance: 150, cost: 25, tick: 9, clip: 'drive', cel: 5 },
  sd: { distance: 105, cost: 25, tick: 11, clip: 'bucklift', cel: 5 },
  sb: { distance: 240, cost: 30, tick: 13, clip: 'fire', cel: 10 },
  sx: { distance: 360, cost: 100, tick: 20, clip: 'fire', cel: 11 }
};

function workspace(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-factory-fighter-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return fs.realpathSync(dir);
}

function copyIsolatedGame(gameRoot) {
  const src = path.join(gameRoot, 'src');
  fs.mkdirSync(src, { recursive: true });
  for (const file of [...SHARED_MOTION, 'cpu.js', 'page.html']) {
    fs.copyFileSync(path.join(ROOT, 'src', file), path.join(src, file));
  }
  fs.copyFileSync(path.join(ROOT, 'build.js'), path.join(gameRoot, 'build.js'));
  return src;
}

function loadGameScripts(root, files, globals = {}) {
  const game = vm.createContext(globals);
  for (const file of files) {
    const filename = path.join(root, 'src', file);
    vm.runInContext(fs.readFileSync(filename, 'utf8'), game, { filename });
  }
  return game.FF;
}

function installPintoAtlas(src) {
  const image = fs.readFileSync(path.join(ROOT, 'src', 'pin.webp'));
  const script = fs.readFileSync(path.join(ROOT, 'src', 'pin-frames.js'), 'utf8');
  const data = script.slice(script.indexOf('\n') + 1).replace(/\bpin(Frames|Meta)\b/g, CANDIDATE + '$1')
    .replace('"id":"pin"', '"id":"' + CANDIDATE + '"');
  publish(src, CANDIDATE, image, data);
}

function writePintoGameplay(dir) {
  let design;
  const { sim } = loadGameScripts(ROOT, ['sim.js', 'pin.js'], { FF: {
    cels: {
      sequence: keys => keys,
      sheet: (clip, keys) => keys.map(([tick, ...drawing]) => [tick, clip, ...drawing])
    },
    stance: { register: (_id, value) => { design = value; } }
  } });
  const pinto = sim.CH.find(fighter => fighter.id === 'pin');
  const slots = Object.keys(SPECIALS);
  const { mask, tint, normal, specials, ...stances } = design;
  const moves = {};
  const specialNames = {};
  for (const slot of slots) {
    const { nm, sp, sup, fn, ...move } = sim.M[pinto.mv[slot]];
    moves[slot] = slot === 'sd' ? { ...move, le: 14 } : move;
    specialNames[slot] = { name: nm };
  }
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'controller.json'), JSON.stringify({
    ...stances,
    palette: { channel: 'b', offsets: [3, 3], ranges: [8, 9], tint },
    specials: Object.fromEntries(slots.map(slot => [slot, specials[pinto.mv[slot]]])),
    projectileArt: {
      slug: { first: 5, width: 73 }, spur: { first: 5, width: 80 },
      bean: { first: 5, width: 92 }, stampede: { first: 5, width: 122 }
    }
  }));
  fs.writeFileSync(path.join(dir, 'combat.json'), JSON.stringify({ moves }));
  return validateBrief({
    schemaVersion: 1, id: CANDIDATE, name: 'Pinto Study', prompt: 'A Pinto combat and drawing fixture.',
    gameplay: { archetype: 'agile', scale: pinto.sc, strideLength: 48, density: 0.9,
      walk: pinto.walk, jv: pinto.jv, pow: pinto.pow, def: pinto.def, specials: specialNames }
  });
}

function pintoProductionInputs(dir, artDir, brief) {
  const referencesDir = path.join(dir, 'references');
  fs.mkdirSync(referencesDir);
  const imagePath = path.join(artDir, 'frames', 'guard', '001.png');
  const plan = productionPlan(brief, {
    imagePath, sha256: digest(fs.readFileSync(imagePath)), variantId: 'concept-1', framesDir: path.join(artDir, 'frames')
  });
  const references = { turnaround: 'turnaround', 'action-reference': 'poses', expressions: 'expressions', specials: 'specials' };
  for (const job of plan.jobs) {
    const source = path.join(ROOT, 'docs', 'design', `pinto-${references[job.jobId]}.png`);
    fs.copyFileSync(source, path.join(referencesDir, job.relativeOutputPath));
  }
  return { plan, referencesDir, imagePath };
}

test('the isolated fighter plays its authored special cels and lands attacks on both sides', t => {
  const dir = workspace(t);
  const gameRoot = path.join(dir, 'game');
  const src = copyIsolatedGame(gameRoot);
  installPintoAtlas(src);
  const controllerDir = path.join(dir, 'controller');
  const brief = writePintoGameplay(controllerDir);
  const roster = loadGameScripts(ROOT, ['sim.js']).sim.CH;

  integrateFighter({ repoRoot: ROOT, gameRoot, brief, controllerDir });

  const { sim, cels } = loadGameScripts(gameRoot,
    ['sim.js', 'cels.js', 'emissions.js', 'stance.js', `${CANDIDATE}-frames.js`, `${CANDIDATE}.js`]);
  const { B, CH, GY, newMatch, step } = sim;
  const candidate = CH.findIndex(fighter => fighter.id === CANDIDATE);
  assert.equal(candidate, roster.length);
  assert.equal(loadGameScripts(ROOT, ['sim.js']).sim.CH.some(fighter => fighter.id === CANDIDATE), false);
  const art = cels.get(CANDIDATE);
  const guard = art.drawing(art.pose({ ch: candidate, st: 'idle', t: 0 }, { frame: 0 }));
  assert.equal(guard.poseId, 'guard_01');
  assert.ok(guard.rect, 'the initial standing guard needs its packed artwork');

  for (const side of [0, 1]) {
    const toward = side ? B.L : B.R;
    const away = side ? B.R : B.L;
    const inputs = { sn: B.S, ss: B.S | toward, sd: B.S | B.D, sb: B.S | away, sx: B.X };
    for (const [slot, special] of Object.entries(SPECIALS)) {
      const fight = side ? newMatch(0, candidate, 0) : newMatch(candidate, 0, 0);
      const attacker = fight.f[side];
      const defender = fight.f[1 - side];
      const context = `${slot} from player ${side + 1}`;
      const move = CH[candidate].mv[slot];
      fight.phase = 'fight';
      fight.f[0].x = 640 - special.distance / 2;
      fight.f[1].x = 640 + special.distance / 2;
      attacker.mt = 100;
      const actor = {};
      art.advance(actor, attacker, fight);

      step(fight, side ? 0 : inputs[slot], side ? inputs[slot] : 0);
      assert.equal(attacker.mv, move, context);
      assert.equal(attacker.mt, 100 - special.cost, context);
      let drawing;
      let hit = false;
      for (let frame = 0; frame < 180; frame++) {
        step(fight, 0, 0);
        art.advance(actor, attacker, fight);
        if (attacker.mv === move && attacker.t === special.tick) drawing = art.drawing(actor.pose);
        hit ||= fight.ev.some(event => event.k === 'hit' && event.v === 1 - side && !event.blk);
        fight.ev.length = 0;
      }

      assert.deepEqual([drawing?.clip, drawing?.number], [special.clip, special.cel], context);
      assert.ok(drawing.rect, `${context} must resolve to an actual packed cel`);
      assert.ok(hit && defender.hp < 100, `${context} must damage an opponent in reach`);
      assert.deepEqual([attacker.st, attacker.y], ['idle', GY], `${context} must recover to grounded guard`);
    }
  }

  assert.deepEqual(auditCombat({ gameRoot, fighter: CANDIDATE, reference: 'rex' }).diagnostics, []);
  fs.appendFileSync(path.join(src, 'sim.js'), `\nFF.sim.M.${CANDIDATE}_sn.spawn.forEach(shot => { shot.y = 1000; });\n`);
  const result = auditCombat({ gameRoot, fighter: CANDIDATE, reference: 'rex' });
  const issues = result.diagnostics.filter(entry => entry.slot === 'sn' && entry.code === 'no-hit-opportunity');
  assert.deepEqual(issues.map(({ facing }) => facing), ['right', 'left']);
});

test('source validation snapshots genuine drawings and rejects unsupported or incomplete animation inputs', t => {
  const dir = workspace(t);
  const artDir = path.join(dir, 'art');
  fs.cpSync(path.join(ROOT, 'art', 'pin'), artDir, { recursive: true });
  const { archetype, density, scale, strideLength } = JSON.parse(fs.readFileSync(path.join(artDir, 'fighter.json'), 'utf8'));
  const brief = { schemaVersion: 1, id: 'pin', prompt: 'Pinto in the registered cowboy costume.',
    gameplay: { archetype, density, scale, strideLength } };
  const { plan, imagePath } = pintoProductionInputs(dir, artDir, brief);
  const reviewedFrames = path.join(dir, 'reviewed-frames');
  fs.cpSync(path.join(artDir, 'frames'), reviewedFrames, { recursive: true });
  plan.approvedConcept.framesDir = reviewedFrames;
  const productionJab = path.join(artDir, 'frames', 'jab');
  const manifestPath = path.join(artDir, 'fighter.json');
  const manifest = fs.readFileSync(manifestPath, 'utf8');
  const manifestData = JSON.parse(manifest);
  fs.writeFileSync(manifestPath, JSON.stringify({
    ...manifestData, coveredMoves: manifestData.coveredMoves.filter(move => move !== 'jab')
  }));
  fs.rmSync(productionJab, { recursive: true });
  const prepare = name => {
    const target = path.join(dir, name);
    fs.mkdirSync(target);
    return prepareDrawings({ repoRoot: ROOT, sourceDir: dir, brief, plan, target });
  };

  const clean = prepare('registered');
  assert.equal(clean.status, 'passed', clean.message);
  const registeredSource = path.join(dir, 'registered', 'source');
  assert.deepEqual(fs.readFileSync(path.join(registeredSource, 'frames', 'jab', '001.png')),
    fs.readFileSync(path.join(reviewedFrames, 'jab', '001.png')));
  assert.ok(JSON.parse(fs.readFileSync(path.join(registeredSource, 'fighter.json'), 'utf8')).coveredMoves.includes('jab'));
  assert.equal(fs.existsSync(productionJab), false);
  fs.cpSync(path.join(reviewedFrames, 'jab'), productionJab, { recursive: true });
  fs.writeFileSync(manifestPath, manifest);

  const writtenFrame = path.join(dir, 'registered', 'source', 'frames', 'guard', '002.png');
  const originalSecond = fs.readFileSync(writtenFrame);
  const guard = path.dirname(imagePath);
  assert.deepEqual(originalSecond, fs.readFileSync(path.join(guard, '002.png')));
  assert.notDeepEqual(originalSecond, fs.readFileSync(imagePath));

  const alternateAnimation = path.join(artDir, 'rig-poses.json');
  fs.writeFileSync(alternateAnimation, '{}');
  const unsupported = prepare('alternate-animation');
  assert.equal(unsupported.status, 'failed');
  assert.match(unsupported.message, /Unsupported drawing source entry .*rig-poses\.json/);
  fs.unlinkSync(alternateAnimation);

  const layoutPath = path.join(artDir, 'layout.json');
  const originalLayout = fs.readFileSync(layoutPath);
  const layout = JSON.parse(originalLayout);
  layout.sheets.fall.cels[0] = null;
  fs.writeFileSync(layoutPath, JSON.stringify(layout));
  const incomplete = prepare('missing-fall-cel');
  assert.equal(incomplete.status, 'failed');
  assert.equal(incomplete.message, 'Shared stance needs fall sheet cels 1');
  fs.writeFileSync(layoutPath, originalLayout);

  const metadata = path.join(guard, 'move.json');
  const move = JSON.parse(fs.readFileSync(metadata, 'utf8'));
  const [first, second] = move.poses;
  Object.assign(second, { width: first.width, height: first.height });
  fs.writeFileSync(metadata, JSON.stringify(move));
  fs.copyFileSync(imagePath, path.join(guard, second.file));

  const duplicate = prepare('duplicate');
  assert.equal(duplicate.status, 'failed');
  assert.match(duplicate.message, /guard has identical cels at tick 8/);
  assert.deepEqual(fs.readFileSync(writtenFrame), originalSecond);
});

test('drawing approval binds the selected model, submitted drawings, and gameplay file bytes', t => {
  const dir = workspace(t);
  const target = path.join(dir, 'drawings');
  fs.mkdirSync(target);
  const artDir = path.join(ROOT, 'art', 'pin');
  const brief = { schemaVersion: 1, id: 'pin', prompt: 'Pinto in the registered cowboy costume.' };
  const { plan, referencesDir } = pintoProductionInputs(dir, artDir, brief);
  const controls = path.join(dir, 'controller');
  writePintoGameplay(controls);
  const controllerFiles = Object.fromEntries(['controller.json', 'combat.json'].map(file => [file, path.join(controls, file)]));
  const options = { brief, plan, artDir, referencesDir, controllerFiles, target };

  const pending = reviewDrawings(options);
  assert.equal(pending.awaitingVerdict, true);
  const request = JSON.parse(fs.readFileSync(pending.evidence, 'utf8'));
  const jab = request.groups.find(group => group.id === 'move:jab');
  assert.equal(jab.drawings.find(drawing => drawing.pose === 'jab_01').sha256,
    digest(fs.readFileSync(path.join(artDir, 'frames', 'jab', '001.png'))));
  const verdictPath = path.join(dir, 'independent.json');
  const response = { schemaVersion: 1, fighter: 'pin', reviewer: 'Independent fixture reviewer', verdict: 'PASS',
    reviewEvidence: request.reviewEvidence, findings: [],
    observations: Object.fromEntries(request.groups.map(group => [group.id, `Observed the authored silhouette and hands in ${group.id}.`])) };
  const observations = { ...response.observations,
    'move:guard': 'Observed a grounded crouch.', 'move:jab': 'observed  A grounded crouch. ' };
  fs.writeFileSync(verdictPath, JSON.stringify({ ...response, observations }));
  const repeated = reviewDrawings({ ...options, verdictPath });
  assert.equal(repeated.awaitingVerdict, true);
  assert.match(repeated.message, /distinct visual observation for each drawing group/);
  assert.equal(fs.existsSync(path.join(target, 'drawing-review-verdict.json')), false);

  fs.writeFileSync(verdictPath, JSON.stringify(response));

  const combat = fs.readFileSync(controllerFiles['combat.json'], 'utf8');
  const edited = JSON.parse(combat);
  edited.moves.sn.spawn[0].t++;
  fs.writeFileSync(controllerFiles['combat.json'], JSON.stringify(edited));
  assert.throws(() => reviewDrawings({ ...options, verdictPath }), /source review packet changed/);
  assert.equal(fs.existsSync(path.join(target, 'drawing-review-verdict.json')), false);

  fs.writeFileSync(controllerFiles['combat.json'], combat);
  assert.equal(reviewDrawings({ ...options, verdictPath }).status, 'passed');
});

function writeAuthoredPreviews(sourceDir, strideLength) {
  const previews = path.join(sourceDir, 'previews');
  // Production timelines sometimes return through a prior drawing. Use a different
  // authored cel from the same character for each of those test preview exposures.
  const replacements = {
    pin: { guard_06: ['jab', 'jab_02'], jab_06: ['guard', 'guard_05'] },
    sku: { jab_06: ['guard', 'guard_05'] }
  };
  for (const [candidate, rosterId] of [['A', 'pin'], ['B', 'bee'], ['C', 'sku']]) {
    const folder = path.join(previews, candidate);
    for (const move of ['guard', 'walk', 'jab']) {
      const source = path.join(ROOT, 'art', rosterId, 'frames', move);
      const dest = path.join(folder, 'art', 'frames', move);
      const drawing = JSON.parse(fs.readFileSync(path.join(source, 'move.json'), 'utf8'));
      const template = JSON.parse(fs.readFileSync(path.join(ROOT, 'art', 'templates', 'agile', move, 'template.json'), 'utf8'));
      fs.mkdirSync(dest, { recursive: true });
      const poses = template.poses.map(pose => {
        const [sourceMove, sourcePose] = replacements[rosterId]?.[pose.id] ?? [move, pose.id];
        const input = path.join(source, '..', sourceMove);
        const inputMove = sourceMove === move ? drawing : JSON.parse(fs.readFileSync(path.join(input, 'move.json'), 'utf8'));
        const registered = inputMove.poses.find(row => row.id === sourcePose);
        const file = path.join(input, registered.file);
        fs.copyFileSync(file, path.join(dest, pose.file));
        const image = readPng(file);
        const ink = trimImage(image);
        const candidateScale = registered.visibleHeight / ink.h;
        const { planted } = pose.footPlant;
        const soles = detectSoles(ink);
        const rearX = (soles[0].centerX + ink.x0 - registered.pivot.x) * candidateScale;
        const leadX = (soles.at(-1).centerX + ink.x0 - registered.pivot.x) * candidateScale;
        const sole = planted === 'lead' ? soles.at(-1) : soles[0];
        const pivot = { x: registered.pivot.x, y: (planted === 'both' ? ink.h : sole.bottomY) + ink.y0 };
        if (candidate === 'A' && move === 'walk' && ['walk_05', 'walk_06'].includes(pose.id)) {
          // Color a patch of the actual lead boot so the encoded comparison can track it.
          const x = Math.round(sole.centerX + ink.x0);
          const y = Math.round(pivot.y - 12 / candidateScale);
          for (let row = y - 6; row <= y + 6; row++) {
            for (let col = x - 6; col <= x + 6; col++) {
              const i = (row * image.w + col) * 4;
              if (image.pixels[i + 3] > 240) image.pixels.set([255, 0, 255], i);
            }
          }
          fs.writeFileSync(path.join(dest, pose.file), encodePng(image.w, image.h, image.pixels));
        }
        const { controllerCel, ...metadata } = registered;
        return {
          ...metadata, id: pose.id, file: pose.file, celNumber: pose.celNumber, smear: pose.smear,
          dx: 0, lift: 0, scale: candidateScale, visibleHeight: ink.h * candidateScale, pivot,
          footPlant: { planted, anchorX: planted === 'lead' ? leadX : rearX, anchorY: 0, rearX, leadX }
        };
      });
      if (move === 'guard') fs.copyFileSync(path.join(dest, poses[0].file), path.join(folder, 'model.png'));
      fs.writeFileSync(path.join(dest, 'move.json'), JSON.stringify({
        ...drawing, fighter: CANDIDATE, poses, clip: move, cycleTicks: template.cycleTicks,
        timeline: move === 'walk' ? template.timeline.map(entry => ({
          ...entry, distance: entry.distance * strideLength / template.strideLength
        })) : template.timeline,
        strideLength: move === 'walk' ? strideLength : 0, boxes: template.boxes
      }));
    }
  }
}

test('oversized authored preview cels are rejected before hashing or decoding', t => {
  const sourceDir = workspace(t);
  const folder = path.join(sourceDir, 'previews', 'A', 'art', 'frames', 'guard');
  fs.mkdirSync(folder, { recursive: true });
  const cel = path.join(folder, 'guard_01.png');
  fs.closeSync(fs.openSync(cel, 'w'));
  fs.truncateSync(cel, 8 * 1024 * 1024 + 1);

  assert.throws(() => readPreviewInputs({ sourceDir }), error =>
    /exceeds its 8388608 byte limit/.test(error.message) && error.message.includes(cel));
});

function verifyPlantedBoot(packet, playback, walkSpeed) {
  const first = packet.candidates[0];
  const source = new Map(Object.entries(first.moves).map(([move, info]) => {
    const moveMeta = JSON.parse(fs.readFileSync(info.source, 'utf8'));
    return [move, { moveMeta, clip: move }];
  }));
  const compiled = compileFighterMeta(CANDIDATE, null, source).moves.walk;
  const { moveMeta: walk } = source.get('walk');
  const chapter = playback.chapters.find(chapter => chapter.action === 'Advance' && chapter.facing === 'right');
  assert.equal(chapter.endTick - chapter.startTick, Math.ceil(2 * walk.strideLength / walkSpeed));
  const firstCycle = Array.from({ length: Math.ceil(walk.strideLength / walkSpeed) - 1 }, (_, tick) =>
    compiled.timeline.findLast(entry => entry.atDistance <= (tick + 1) * walkSpeed));
  const targets = ['walk_05', 'walk_06'];
  const ticks = targets.map(pose => firstCycle.findIndex(entry => entry.pose === pose));
  assert.ok(ticks.every(tick => tick >= 0), 'both marked cels must appear at the brief walk speed');
  assert.ok(ticks.some(tick => !targets.includes(walk.timeline.findLast(entry => entry.tick <= tick).pose)),
    'the fixture must distinguish distance-driven playback from the template clock');
  const unregisteredBoot = targets.map(id => {
    const exposure = walk.timeline.find(row => row.pose === id);
    const pose = walk.poses.find(row => row.id === exposure.pose);
    return exposure.distance + pose.footPlant.anchorX;
  });
  assert.ok(Math.abs(unregisteredBoot[1] - unregisteredBoot[0]) > 5, 'the fixture must expose unregistered sliding');
  const compiledBoot = ticks.map(tick => {
    const exposure = firstCycle[tick];
    const pose = compiled.poses.find(row => row.id === exposure.pose);
    return exposure.regDist + pose.footPlant.anchorX;
  });
  assert.ok(Math.abs(compiledBoot[1] - compiledBoot[0]) < 0.01, 'compiled lead support must stay planted');

  const start = chapter.startTick;
  const select = ticks.map(tick => `eq(n,${start + tick})`).join('+');
  const pixels = execFileSync('ffmpeg', [
    '-v', 'error', '-threads', '1', '-i', packet.media.clip, '-vf', `select='${select}'`,
    '-frames:v', '2', '-fps_mode', 'passthrough', '-threads', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'
  ], { maxBuffer: 8 * 1024 * 1024 });
  const { width, height } = playback;
  assert.equal(pixels.length, 2 * width * height * 3);
  const renderedBoot = ticks.map((tick, frame) => {
    const points = [];
    for (let y = Math.floor(height * 0.79); y < Math.floor(height * 0.85); y++) {
      for (let x = 0; x < width / 3; x++) {
        const i = ((frame * height + y) * width + x) * 3;
        if (pixels[i] > 180 && pixels[i + 1] < 75 && pixels[i + 2] > 180) points.push(x);
      }
    }
    assert.ok(points.length >= 8, `lead boot marker must be visible at walk tick ${tick}`);
    return points.reduce((sum, x) => sum + x, 0) / points.length;
  });
  assert.ok(Math.abs((renderedBoot[1] - renderedBoot[0]) - (compiledBoot[1] - compiledBoot[0])) < 2.5,
    `rendered lead support slid from ${renderedBoot[0]} to ${renderedBoot[1]}`);
}

function copyWorkingCheckout(t) {
  const dir = workspace(t);
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  const git = (cwd, args, input) => execFileSync('git', args, { cwd, env, input, encoding: 'utf8', timeout: 15000 });
  const paths = ['.nvmrc', 'build.js', 'browser.config.mjs', 'src', 'tools', 'scripts', 'test', 'vendor', 'art'];
  git(dir, ['clone', '--quiet', '--shared', '--no-checkout', ROOT, '.']);
  git(dir, ['update-index', '-z', '--index-info'], git(ROOT, ['ls-files', '--stage', '-z', '--', ...paths]));
  const files = git(ROOT, ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', ...paths]).split('\0');
  for (const file of new Set(files.filter(Boolean))) {
    const source = path.join(ROOT, file);
    if (!fs.existsSync(source)) continue;
    const destination = path.join(dir, file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(source, destination, fs.constants.COPYFILE_FICLONE);
  }
  return dir;
}

function runFactoryBuildCli(repoRoot, briefPath, ...flags) {
  const result = spawnSync(process.execPath, ['tools/create-fighter.js', briefPath, '--json', ...flags], {
    cwd: repoRoot, encoding: 'utf8', timeout: 90000
  });
  assert.ifError(result.error);
  const report = result.stdout && JSON.parse(result.stdout);
  const log = report?.next?.log ? fs.readFileSync(report.next.log, 'utf8') : '';
  assert.equal(result.status, 0, [result.stderr, report?.next?.message, log].filter(Boolean).join('\n'));
  return report;
}

test('the factory CLI renders three authored previews and packs the selected candidate into the game bundles', {
  skip: process.env.FF_TEST_FACTORY_BUILD !== '1' && 'Set FF_TEST_FACTORY_BUILD=1 to run the full preview and roster build.'
}, t => {
  const repoRoot = copyWorkingCheckout(t);
  const baselineSim = path.join(repoRoot, 'src', 'sim.js');
  const baselineDigest = digest(fs.readFileSync(baselineSim));
  const originalRoster = loadGameScripts(repoRoot, ['sim.js']).sim.CH;
  const sourceDir = path.join(repoRoot, 'fighters', CANDIDATE);
  fs.mkdirSync(path.dirname(sourceDir), { recursive: true });
  const brief = writePintoGameplay(sourceDir);
  const briefPath = path.join(sourceDir, 'brief.json');
  fs.writeFileSync(briefPath, JSON.stringify(brief));
  const artDir = path.join(sourceDir, 'art');
  fs.cpSync(path.join(repoRoot, 'art', 'pin'), artDir, { recursive: true });
  const manifest = path.join(artDir, 'fighter.json');
  fs.writeFileSync(manifest, JSON.stringify({ ...JSON.parse(fs.readFileSync(manifest, 'utf8')), id: CANDIDATE }));
  const framesDir = path.join(artDir, 'frames');
  for (const move of fs.readdirSync(framesDir)) {
    const metadata = path.join(framesDir, move, 'move.json');
    fs.writeFileSync(metadata, JSON.stringify({ ...JSON.parse(fs.readFileSync(metadata, 'utf8')), fighter: CANDIDATE }));
  }
  pintoProductionInputs(sourceDir, artDir, brief);
  writeAuthoredPreviews(sourceDir, brief.gameplay.strideLength);

  const cli = (...flags) => runFactoryBuildCli(repoRoot, briefPath, ...flags);
  const preview = cli();
  assert.equal(preview.status, 'blocked');
  assert.equal(preview.next?.stage, 'previews', preview.next?.message);
  const packet = JSON.parse(fs.readFileSync(preview.next.evidence, 'utf8'));
  assert.deepEqual(packet.candidates.map(({ id }) => id), ['A', 'B', 'C']);
  for (const candidate of packet.candidates) {
    assert.deepEqual(Object.fromEntries(Object.entries(candidate.moves).map(([move, info]) => [move, info.cels.length])),
      { guard: 6, walk: 8, jab: 8 });
  }
  const playback = JSON.parse(fs.readFileSync(packet.media.metadata, 'utf8'));
  verifyPlantedBoot(packet, playback, brief.gameplay.walk);
  const playerSequence = ['Guard', 'Advance', 'Jab', 'Return to guard'];
  assert.deepEqual(playback.chapters.map(({ action, facing }) => [action, facing]),
    ['right', 'left'].flatMap(facing => playerSequence.map(action => [action, facing])));
  const media = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-show_entries', 'stream=codec_type,codec_name,r_frame_rate,nb_frames',
    '-of', 'json', packet.media.clip
  ], { encoding: 'utf8' }));
  assert.deepEqual(media.streams, [{
    codec_name: 'h264', codec_type: 'video', r_frame_rate: '60/1', nb_frames: String(playback.totalTicks)
  }]);
  const previewVerdictPath = path.join(sourceDir, 'preview-test-verdict.json');
  const verdict = {
    schemaVersion: 1, fighter: CANDIDATE, evidenceDigest: packet.evidenceDigest,
    reviewer: 'Build integration test fixture', verdict: 'PASS', findings: [],
    candidates: Object.fromEntries(['A', 'B', 'C'].map(candidate => [candidate, {
      sourceObservation: `Fixture model inspection for ${candidate}.`,
      moves: Object.fromEntries(['guard', 'walk', 'jab'].map(move => [move, {
        sourcePose: `${move}_01`, motionTick: 1,
        sourceObservation: `Fixture authored drawing inspection for ${candidate} ${move}.`,
        motionObservation: `Fixture exposure and motion inspection for ${candidate} ${move}.`
      }]))
    }]))
  };
  fs.writeFileSync(previewVerdictPath, JSON.stringify({ ...verdict, evidenceDigest: '0'.repeat(64) }));
  const wrongEvidence = cli('--through', 'previews', '--preview-verdict', previewVerdictPath);
  assert.equal(wrongEvidence.status, 'blocked');
  assert.equal(wrongEvidence.next.evidence, preview.next.evidence);
  const { C, ...incomplete } = verdict.candidates;
  fs.writeFileSync(previewVerdictPath, JSON.stringify({ ...verdict, candidates: incomplete }));
  const partialReview = cli('--through', 'previews', '--preview-verdict', previewVerdictPath);
  assert.equal(partialReview.status, 'blocked');
  assert.match(partialReview.next.message, /cover each design and action/);

  fs.writeFileSync(previewVerdictPath, JSON.stringify(verdict));
  const reviewed = cli('--through', 'previews', '--preview-verdict', previewVerdictPath);
  assert.equal(reviewed.stages.previews.status, 'complete', reviewed.next?.message);
  cli('--through', 'previews', '--approve', 'concept', '--digest', reviewed.concept.digest, '--select', 'A');
  const pending = cli('--through', 'drawings');
  assert.equal(pending.next?.stage, 'drawings', pending.next?.message);
  assert.equal(pending.stages.drawings.status, 'blocked');
  const request = JSON.parse(fs.readFileSync(pending.next.evidence, 'utf8'));
  const verdictPath = path.join(sourceDir, 'test-verdict.json');
  fs.writeFileSync(verdictPath, JSON.stringify({
    schemaVersion: 1, fighter: CANDIDATE, reviewEvidence: request.reviewEvidence,
    reviewer: 'Build integration test fixture', verdict: 'PASS', findings: [],
    observations: Object.fromEntries(request.groups.map(({ id }) => [id, `Synthetic build test observation for ${id}.`]))
  }));

  const built = cli('--through', 'build', '--drawing-verdict', verdictPath);
  assert.equal(built.status, 'built', built.next?.message);
  assert.equal(built.stages.motion, undefined);
  const { sim } = loadGameScripts(built.game, ['sim.js']);
  assert.deepEqual(Array.from(sim.CH, ({ id }) => id), [...Array.from(originalRoster, ({ id }) => id), CANDIDATE]);
  const src = path.join(built.game, 'src');
  assert.equal(verifyLineupCoverage(src).checkedFighters, originalRoster.length + 1);
  const webp = fs.readFileSync(path.join(src, `${CANDIDATE}.webp`));
  const embedded = new RegExp(`FF\\.${CANDIDATE}Frames\\.src = "data:image/webp;base64,([^"]+)"`);
  for (const file of ['index.html', 'dist/fart-fighters.html', 'dist/artifact.html']) {
    const payload = fs.readFileSync(path.join(built.game, file), 'utf8').match(embedded)?.[1];
    assert.ok(payload, `${file} must include the candidate texture`);
    assert.equal(digest(Buffer.from(payload, 'base64')), digest(webp), file);
  }
  assert.equal(digest(fs.readFileSync(baselineSim)), baselineDigest);
  assert.equal(fs.existsSync(path.join(repoRoot, 'src', `${CANDIDATE}.js`)), false);
  assert.equal(fs.existsSync(path.join(repoRoot, 'art', CANDIDATE)), false);
  assert.equal(fs.existsSync(path.join(repoRoot, 'index.html')), false);
});
