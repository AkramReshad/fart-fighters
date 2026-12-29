const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

function workspace(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-factory-fighter-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function loadGameScripts(root, files) {
  const game = vm.createContext({ console });
  for (const file of files) {
    const filename = path.join(root, 'src', file);
    vm.runInContext(fs.readFileSync(filename, 'utf8'), game, { filename });
  }
  return game.FF;
}

function writeControllerInputs(artDir) {
  for (const move of ['guard', 'walk', 'walk-stop', 'jump', 'jab', 'kick']) {
    const dir = path.join(artDir, 'frames', move);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'move.json'), JSON.stringify({
      clip: move,
      cycleTicks: 8,
      strideLength: 54,
      poses: [{ id: 'entry', celNumber: 1 }, { id: 'hold', celNumber: 2 }],
      timeline: [{ tick: 0, pose: 'entry', distance: 0 }, { tick: 4, pose: 'hold', distance: 27 }]
    }));
  }
  const outlets = {
    thread: [8, 42, 96, 1, 0],
    rush: [5, -31, 101, -1, 0],
    geyser: [5, -23, 94, 0, 1],
    undertow: [9, 44, 100, 1, 0],
    spillway: [11, 36, 108, 1, 0]
  };
  return Object.fromEntries(Object.entries(outlets).map(([clip, [index, ...vent]]) => {
    const frames = [];
    frames[index] = { vent };
    return [clip, frames];
  }));
}

test('an isolated candidate can spend meter and hit with its five specials from either side', async t => {
  const { generateController } = require('../tools/factory/controller.js');
  const { integrateFighter } = require('../tools/factory/integration.js');
  const { validateBrief } = require('../tools/factory/spec.js');
  const dir = workspace(t);
  const gameRoot = path.join(dir, 'game');
  const src = path.join(gameRoot, 'src');
  const controllerDir = path.join(dir, 'controller');
  const artDir = path.join(dir, 'art');
  fs.mkdirSync(src, { recursive: true });
  for (const file of ['sim.js', 'cpu.js', 'cels.js', 'fx.js', 'main.js', 'emissions.js', 'page.html']) {
    fs.copyFileSync(path.join(ROOT, 'src', file), path.join(src, file));
  }
  fs.copyFileSync(path.join(ROOT, 'build.js'), path.join(gameRoot, 'build.js'));
  const brief = validateBrief({
    schemaVersion: 1, id: 'current', prompt: 'A river fighter.',
    art: { renderProfile: 'water-dragon' }
  });
  const anchors = writeControllerInputs(artDir);
  const liveSim = fs.readFileSync(path.join(ROOT, 'src', 'sim.js'), 'utf8');

  generateController({ brief, artDir, artResult: { anchors }, outputDir: controllerDir });
  assert.throws(() => integrateFighter({
    repoRoot: ROOT, gameRoot, controllerDir,
    brief: { ...brief, art: { ...brief.art, renderProfile: 'unregistered' } }
  }), { code: 'FACTORY_UNSUPPORTED_RENDER_PROFILE' });
  assert.equal(fs.readFileSync(path.join(src, 'sim.js'), 'utf8'), liveSim);
  assert.equal(fs.existsSync(path.join(src, 'current.js')), false);
  integrateFighter({ repoRoot: ROOT, gameRoot, brief, controllerDir });

  assert.equal(fs.readFileSync(path.join(ROOT, 'src', 'sim.js'), 'utf8'), liveSim);
  const { sim, cels } = loadGameScripts(gameRoot, ['sim.js', 'cels.js', 'current.js']);
  const { B, CH, newMatch, step } = sim;
  const candidate = CH.findIndex(fighter => fighter.id === brief.id);
  assert.equal(candidate, loadGameScripts(ROOT, ['sim.js']).sim.CH.length);
  const art = cels.get(brief.id);
  const sample = newMatch(candidate, 0, 0);
  const release = art.pose(Object.assign(sample.f[0], { st: 'atk', mv: CH[candidate].mv.sn, t: 15 }), sample);
  assert.equal(release.clip, 'thread');
  assert.equal(release.number, 9);

  for (const side of [0, 1]) {
    const toward = side ? B.L : B.R;
    const away = side ? B.R : B.L;
    const specials = [
      ['sn', B.S, 240, 20],
      ['ss', B.S | toward, 185, 25],
      ['sd', B.S | B.D, 125, 25],
      ['sb', B.S | away, 240, 30],
      ['sx', B.X, 360, 100]
    ];
    for (const [slot, input, separation, cost] of specials) {
      const fight = side ? newMatch(0, candidate, 0) : newMatch(candidate, 0, 0);
      const attacker = fight.f[side], defender = fight.f[1 - side];
      const context = `${slot} from player ${side + 1}`;
      fight.phase = 'fight';
      fight.f[0].x = 640 - separation / 2;
      fight.f[1].x = 640 + separation / 2;
      attacker.mt = 100;

      step(fight, side ? 0 : input, side ? input : 0);
      assert.equal(attacker.mv, CH[candidate].mv[slot], context);
      assert.equal(attacker.mt, 100 - cost, context);

      let jet;
      for (let tick = 0; tick < 180; tick++) {
        step(fight, 0, 0);
        jet ??= fight.ev.find(event => event.k === 'draftJet' && event.i === side);
        fight.ev.length = 0;
      }
      assert.ok(defender.hp < 100, `${context} should damage an opponent in reach`);
      assert.equal(attacker.st, 'idle', `${context} should recover to neutral`);
      assert.equal(jet?.move, CH[candidate].mv[slot], `${context} should emit an effect for the active move`);
      const origin = art.releaseOrigin(jet);
      assert.ok(Math.abs(origin.x - jet.originX) <= 0.51 && Math.abs(origin.y - jet.originY) <= 0.51,
        `${context} should release at the rendered outlet`);
    }
  }

  await t.test('balance verification catches a shot that releases but cannot hit', () => {
    const { auditCombat } = require('../tools/factory/balance.js');
    fs.appendFileSync(path.join(src, 'sim.js'), '\nFF.sim.M.current_sn.spawn[0].y = 1000;\n');

    const result = auditCombat({ gameRoot, fighter: brief.id, reference: 'rex', requireJet: true });

    const issues = result.diagnostics.filter(entry => entry.slot === 'sn');
    assert.deepEqual(issues.map(({ code, facing }) => [code, facing]), [
      ['no-hit-opportunity', 'right'],
      ['no-hit-opportunity', 'left']
    ]);
  });
});

test('a controller refuses a backward outlet on the forward projectile release drawing', t => {
  const { generateController } = require('../tools/factory/controller.js');
  const dir = workspace(t);
  const artDir = path.join(dir, 'art');
  const outputDir = path.join(dir, 'controller');
  const anchors = writeControllerInputs(artDir);
  anchors.thread[8].vent = [42, 96, -1, 0];

  assert.throws(() => generateController({
    brief: { id: 'current' }, artDir, artResult: { anchors }, outputDir
  }), /water outlet for thread at tick 15/);
  assert.equal(fs.existsSync(outputDir), false);
});

test('the art exporter rejects a production plan for another concept variant', async t => {
  const { generateArt } = require('../tools/factory/art.js');
  const { productionPlan, validateBrief } = require('../tools/factory/spec.js');
  const dir = workspace(t);
  const artDir = path.join(dir, 'art');
  const brief = validateBrief({
    schemaVersion: 1,
    id: 'current',
    prompt: 'A river fighter.',
    art: { renderProfile: 'water-dragon' }
  });
  const concept = { variantId: 'concept-2', imagePath: path.join(dir, 'approved.png'), sha256: 'a'.repeat(64), board: true };
  const plan = productionPlan(brief, { ...concept, variantId: 'concept-1' });

  await assert.rejects(generateArt({ repoRoot: ROOT, design: brief, artDir, concept, plan }), {
    code: 'FACTORY_UNSUPPORTED_CONCEPT_VARIANT'
  });
  assert.equal(fs.existsSync(artDir), false);
});

test('the walk rig holds its support foot against travel in advance and retreat', () => {
  const { poseFor, VIEW } = require('../tools/factory/poses.js');
  const strideLength = 72;
  const scale = 0.7;
  for (const travelSamples of [[0.2, 0.4], [-0.6, -0.8]]) {
    const support = travelSamples.map(travel => {
      const phase = travel < 0 ? travel + 1 : travel;
      const pose = poseFor('walk', phase, { strideLength, scale });
      assert.equal(pose.farLeg.planted, true);
      assert.equal(pose.nearLeg.planted, false);
      assert.ok(Math.abs(pose.farLeg.contact[1] - VIEW.groundY) < 1);
      assert.ok(pose.nearLeg.contact[1] < VIEW.groundY - 20);
      return pose.farLeg.contact[0] * scale + travel * strideLength;
    });
    assert.ok(Math.abs(support[1] - support[0]) < 1, `support foot slid at travel samples ${travelSamples}`);
  }
});

test('foot anchor registration preserves anatomical sides when the legs cross', () => {
  const { auditRig } = require('../tools/factory/quality.js');
  const { poseFor, VIEW } = require('../tools/factory/poses.js');
  const worldScale = 0.7;
  const rig = {
    schemaVersion: 1,
    canvas: { ...VIEW, worldScale },
    clips: {
      guard: [0, 8].map(tick => ({ tick, ...poseFor('guard', tick / 43, { tick }) })),
      walk: [{ tick: 6, ...poseFor('walk', 3 / 8, { tick: 6, strideLength: 54, scale: worldScale }) }]
    }
  };
  const project = ([x, y]) => [(x - VIEW.originX) * worldScale, (VIEW.groundY - y) * worldScale];
  const anchors = Object.fromEntries(Object.entries(rig.clips).map(([clip, frames]) => [clip, frames.map(frame => ({
    head: project(frame.head),
    hip: project(frame.hip),
    feet: { rear: project(frame.nearLeg.contact), lead: project(frame.farLeg.contact) }
  }))]));
  const { feet } = anchors.walk[0];
  assert.ok(feet.rear[0] > feet.lead[0], 'the anatomical rear foot must cross in front');
  const faults = () => auditRig({ rig, anchors }).diagnostics.filter(entry => entry.code === 'foot-registration');
  assert.deepEqual(faults(), []);

  anchors.walk[0].feet = { rear: feet.lead, lead: feet.rear };

  assert.deepEqual(faults().map(({ move, tick, landmark }) => [move, tick, landmark]),
    [['walk', 6, 'rear'], ['walk', 6, 'lead']]);
});

test('anatomy verification catches an arm stretching between ordinary guard drawings', () => {
  const { auditRig } = require('../tools/factory/quality.js');
  const { poseFor, VIEW } = require('../tools/factory/poses.js');
  const rig = {
    schemaVersion: 1,
    canvas: { ...VIEW, worldScale: 0.7 },
    clips: { guard: [0, 8, 13, 23].map(tick => ({ tick, ...poseFor('guard', tick / 43, { tick, cycleTicks: 44 }) })) }
  };

  const clean = auditRig({ rig, anatomy: 'biped' });
  assert.deepEqual(clean.diagnostics, []);
  rig.clips.guard.at(-1).nearArm.wrist[0] += 200;

  const stretched = auditRig({ rig, anatomy: 'biped' });
  assert.deepEqual(stretched.diagnostics.filter(entry => entry.code === 'bone-length')
    .map(({ move, tick, landmark }) => [move, tick, landmark]), [['guard', 23, 'nearArm.wrist']]);
});
