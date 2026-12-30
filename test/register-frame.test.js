const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { decodePng, encodePng } = require('../tools/png.js');
const { exportFighterToPng } = require('../tools/export-webp-to-png.js');
const { pack } = require('../tools/pack-fighter.js');
const { registerFrame } = require('../tools/register-frame.js');
const { validateFighterDir } = require('../tools/validate-source.js');

function makeInput(luma = 80, right = 13) {
  const w = 16;
  const h = 42;
  const pixels = Buffer.alloc(w * h * 4);
  for (let y = 1; y <= 40; y++) {
    for (let x = 2; x <= right; x++) {
      pixels.set([luma, luma, luma, 255], (y * w + x) * 4);
    }
  }
  return { w, h, pixels };
}

function makeRegistration(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-registration-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  return {
    artDir: path.join(fs.realpathSync(tmp), 'wiz'),
    fighter: 'wiz',
    move: 'walk',
    pose: 'walk_01',
    input: makeInput(),
    targetHeight: 40,
    allowIncompleteMove: true
  };
}

test('walk registration uses the stride of the selected timeline to rescale distance thresholds', (t) => {
  const opts = makeRegistration(t);
  const template = require('../art/templates/quirky/walk/template.json');
  const templateDistance = template.timeline.find(entry => entry.pose === 'walk_02').distance;
  registerFrame({ ...opts, strideLength: 32 });
  const { moveJsonPath } = registerFrame({ ...opts, pose: 'walk_02', strideLength: 32 });
  const meta = JSON.parse(fs.readFileSync(moveJsonPath, 'utf8'));
  assert.equal(meta.timeline[1].distance, templateDistance * (32 / template.strideLength));

  meta.timeline[1].distance = 4;
  meta.timeline[1].atDistance = 6;
  fs.writeFileSync(moveJsonPath, JSON.stringify(meta));
  const updated = registerFrame({ ...opts, pose: 'walk_02', strideLength: 16 });
  assert.deepEqual(updated.moveMeta.timeline[1], { ...meta.timeline[1], distance: 2, atDistance: 3 });

  delete meta.strideLength;
  fs.writeFileSync(moveJsonPath, JSON.stringify(meta));
  const legacy = registerFrame({ ...opts, pose: 'walk_02', strideLength: 16 });
  const uniformDistance = 16 * meta.timeline[1].tick / meta.cycleTicks;
  assert.deepEqual(legacy.moveMeta.timeline[1], { ...meta.timeline[1], distance: uniformDistance, atDistance: uniformDistance });
});

test('an airborne jump registers the ink-measured head relative to the ground', (t) => {
  const opts = makeRegistration(t);
  const template = require('../art/templates/quirky/jump/template.json');
  const airborne = template.poses.find(pose => pose.id === 'jump_04');
  const { pose } = registerFrame({
    ...opts, move: 'jump', pose: airborne.id, targetHeight: 40 / airborne.expectedHeightRatio, dryRun: true
  });
  assert.equal(pose.visibleHeight, 40);
  assert.equal(pose.lift, airborne.lift);
  // The solid rectangle's head band covers rows 2 through 11, centered at 6.5px below its top.
  assert.equal(pose.anchors.head[1], 33.5 + airborne.lift);
});

function makeAuthoredGuard(opts, { guardPose = {}, movePixelsPerUnit, fighterPixelsPerUnit } = {}) {
  const guard = registerFrame({ ...opts, move: 'guard', pose: 'guard_01' });
  const file = 'standing.png';
  const pngPath = path.join(path.dirname(guard.pngOutPath), file);
  fs.renameSync(guard.pngOutPath, pngPath);
  Object.assign(guard.moveMeta.poses[0], { file, scale: undefined, visibleHeight: undefined }, guardPose);
  guard.moveMeta.pixelsPerUnit = movePixelsPerUnit;
  guard.fighterMeta.pixelsPerUnit = fighterPixelsPerUnit;
  fs.writeFileSync(guard.moveJsonPath, JSON.stringify(guard.moveMeta));
  fs.writeFileSync(guard.fighterJsonPath, JSON.stringify(guard.fighterMeta));
  return { ...guard, pngPath };
}

for (const [label, metadata, height] of [
  ['default stage units', {}, 40],
  ['fighter pixels per unit', { fighterPixelsPerUnit: 2 }, 20],
  ['move pixels per unit', { movePixelsPerUnit: 2, fighterPixelsPerUnit: 4 }, 20],
  ['visible height', { guardPose: { visibleHeight: 60 }, movePixelsPerUnit: 2 }, 60],
  ['explicit scale', { guardPose: { scale: 2, visibleHeight: 60 }, movePixelsPerUnit: 2 }, 80]
]) {
  test(`first registration takes guard height from ${label}`, (t) => {
    const opts = makeRegistration(t);
    const guard = makeAuthoredGuard(opts, metadata);
    const decoy = makeInput(160, 7);
    fs.writeFileSync(guard.pngOutPath, encodePng(decoy.w, decoy.h, decoy.pixels));
    const { expectedHeightRatio } = require('../art/templates/quirky/walk/template.json').poses[0];

    const { pose, diagnostics } = registerFrame({ ...opts, targetHeight: undefined });

    assert.equal(pose.visibleHeight, Math.round(height * expectedHeightRatio));
    assert.equal(diagnostics.lumaDriftPct, 0);
  });
}

test('the guard-source command uses the reviewed guard scale and preserves its files', t => {
  const opts = makeRegistration(t);
  const dir = path.dirname(opts.artDir);
  const reviewed = makeAuthoredGuard({ ...opts, artDir: path.join(dir, 'reviewed') }, {
    guardPose: { scale: 1.75, visibleHeight: 60 }, movePixelsPerUnit: 2
  });
  const reviewedFiles = [reviewed.moveJsonPath, reviewed.pngPath];
  const original = reviewedFiles.map(file => fs.readFileSync(file));
  const raw = path.join(dir, 'walk.png');
  const { w, h, pixels } = opts.input;
  fs.writeFileSync(raw, encodePng(w, h, pixels));

  const result = spawnSync(process.execPath, [
    require.resolve('../tools/register-frame.js'),
    '--fighter', opts.fighter, '--move', opts.move, '--pose', opts.pose,
    '--input', raw, '--art-dir', opts.artDir, '--allow-incomplete-move',
    '--guard-source', path.dirname(reviewed.pngPath)
  ], { encoding: 'utf8' });

  assert.equal(result.status, 0, result.stderr);
  const { poses } = JSON.parse(fs.readFileSync(path.join(opts.artDir, 'frames', 'walk', 'move.json'), 'utf8'));
  const { expectedHeightRatio } = require('../art/templates/quirky/walk/template.json').poses[0];
  assert.equal(poses[0].visibleHeight, Math.round(40 * 1.75 * expectedHeightRatio));
  assert.deepEqual(reviewedFiles.map(file => fs.readFileSync(file)), original);
  assert.equal(fs.existsSync(path.join(opts.artDir, 'frames', 'guard')), false);
});

test('guard registration uses the packed trim even when the ink cutoff changes', (t) => {
  const opts = makeRegistration(t);
  const guard = makeAuthoredGuard(opts);
  const { w, h, pixels } = decodePng(guard.pngPath);
  for (let y = 2; y < 4; y++) {
    for (let x = 4; x < 16; x++) pixels.set([80, 80, 80, 128], (y * w + x) * 4);
  }
  fs.writeFileSync(guard.pngPath, encodePng(w, h, pixels));

  const { pose } = registerFrame({ ...opts, targetHeight: undefined, alphaCutoff: 200 });
  assert.equal(pose.visibleHeight, 42);
});

test('replacement uses the packed guard size and rejects an undersized redraw', (t) => {
  const opts = makeRegistration(t);
  const { moveJsonPath, pngOutPath } = registerFrame(opts);
  const guard = makeAuthoredGuard(opts, { fighterPixelsPerUnit: 2 });
  const decoy = makeInput(160, 7);
  fs.writeFileSync(guard.pngOutPath, encodePng(decoy.w, decoy.h, decoy.pixels));
  const move = JSON.parse(fs.readFileSync(moveJsonPath, 'utf8'));
  delete move.pixelsPerUnit;
  delete move.poses[0].scale;
  delete move.poses[0].visibleHeight;
  fs.writeFileSync(moveJsonPath, JSON.stringify(move));

  const originalPng = fs.readFileSync(pngOutPath);
  const replace = input => registerFrame({ ...opts, input, targetHeight: undefined });
  const { pose } = replace(makeInput(100));
  assert.equal(pose.visibleHeight, 20);
  assert.equal(pose.scale, 0.5);
  const repairedPng = fs.readFileSync(pngOutPath);
  assert.notDeepEqual(repairedPng, originalPng);
  assert.throws(() => replace(makeInput(100, 7)), /standing volume drift .* vs authored pose/);
  assert.deepEqual(fs.readFileSync(pngOutPath), repairedPng);
});

test('first registration rejects less ink than the declared standing guard', (t) => {
  const opts = makeRegistration(t);
  makeAuthoredGuard(opts);

  assert.throws(() => registerFrame({ ...opts, input: makeInput(80, 7) }), /standing volume drift .* vs standing guard/);
  assert.throws(() => registerFrame({ ...opts, targetHeight: 20 }), /standing volume drift .* vs standing guard/);
  assert.equal(fs.existsSync(path.join(opts.artDir, 'frames', 'walk')), false);
});

test('registration rejects guard drawings outside the guard directory', (t) => {
  const opts = makeRegistration(t);
  const guard = makeAuthoredGuard(opts);
  const outsidePng = path.join(opts.artDir, 'outside.png');
  fs.renameSync(guard.pngPath, outsidePng);
  const register = () => registerFrame({ ...opts, dryRun: true });

  guard.moveMeta.poses[0].file = '../../outside.png';
  fs.writeFileSync(guard.moveJsonPath, JSON.stringify(guard.moveMeta));
  assert.throws(register, /Expected a guard PNG filename/);

  guard.moveMeta.poses[0].file = path.basename(guard.pngPath);
  fs.writeFileSync(guard.moveJsonPath, JSON.stringify(guard.moveMeta));
  fs.symlinkSync(outsidePng, guard.pngPath);
  assert.throws(register, /Expected a regular guard source file/);

  const guardDir = path.dirname(guard.pngPath);
  const outsideDir = path.join(opts.artDir, 'outside-guard');
  fs.renameSync(guardDir, outsideDir);
  fs.symlinkSync(outsideDir, guardDir, 'dir');
  assert.throws(register, /Expected a fighter registration directory/);
});

test('a grounded replacement retains authored scale, contact registration and signed controller binding', (t) => {
  const opts = makeRegistration(t);
  const { moveJsonPath, pngOutPath } = registerFrame(opts);
  const originalPng = fs.readFileSync(pngOutPath);
  const move = JSON.parse(fs.readFileSync(moveJsonPath, 'utf8'));
  Object.assign(move.poses[0], {
    controllerCel: { clip: 'stride', number: 2 },
    flip: true,
    scale: 1.5,
    visibleHeight: 53,
    dx: 7,
    footPlant: { planted: 'lead', anchorX: 10, anchorY: 3, rearX: -5, leadX: 10 }
  });
  fs.writeFileSync(moveJsonPath, JSON.stringify(move));

  registerFrame({ ...opts, targetHeight: undefined, input: makeInput(100), preserveAnchors: true });

  const { poses: [replaced] } = JSON.parse(fs.readFileSync(moveJsonPath, 'utf8'));
  assert.notDeepEqual(fs.readFileSync(pngOutPath), originalPng);
  assert.deepEqual(replaced.controllerCel, { clip: 'stride', number: 2 });
  assert.equal(replaced.flip, true);
  assert.equal(replaced.dx, 7);
  assert.equal(replaced.scale, 1.5);
  assert.equal(replaced.visibleHeight, 60);
  assert.deepEqual(replaced.footPlant, { planted: 'lead', anchorX: 10, anchorY: 3, leadX: 10 });
  assert.deepEqual(replaced.pivot, { x: 2.833, y: 46 });
  assert.deepEqual(replaced.anchors, move.poses[0].anchors);

  const { pose: resized } = registerFrame({ ...opts, targetHeight: 45, dryRun: true });
  assert.equal(resized.visibleHeight, 45);
  assert.equal(resized.scale, 1.5);
  assert.deepEqual(resized.footPlant, replaced.footPlant);
});

test('an airborne replacement retains placement and measures its new head in stage units', (t) => {
  const opts = { ...makeRegistration(t), move: 'jump', pose: 'jump_04' };
  const template = require('../art/templates/quirky/jump/template.json');
  const airborne = template.poses.find(pose => pose.id === opts.pose);
  const { moveJsonPath } = registerFrame({ ...opts, targetHeight: 40 / airborne.expectedHeightRatio });
  const move = JSON.parse(fs.readFileSync(moveJsonPath, 'utf8'));
  Object.assign(move.poses[0], {
    scale: 0.75,
    pivot: { x: 6, y: 47 },
    dx: -7,
    lift: 18
  });
  fs.writeFileSync(moveJsonPath, JSON.stringify(move));

  const { pose } = registerFrame({ ...opts, targetHeight: undefined, input: makeInput(100, 11) });
  assert.equal(pose.visibleHeight, 30);
  assert.equal(pose.scale, 0.75);
  assert.deepEqual(pose.pivot, { x: 5, y: 47 });
  assert.equal(pose.lift, 18);
  assert.equal(pose.dx, -7);
  assert.deepEqual(pose.footPlant, { planted: 'none', anchorX: null, anchorY: null });
  assert.deepEqual(pose.anchors.head, [2.625, 45.375]);
});

test('strike reach follows authored hitbox windows when registering a smear', (t) => {
  const opts = {
    ...makeRegistration(t),
    move: 'jab',
    pose: 'jab_04_smear',
    checkReach: true,
    strict: true
  };
  const { moveJsonPath, diagnostics } = registerFrame(opts);
  assert.equal(diagnostics.strikeReachInk, null);

  const move = JSON.parse(fs.readFileSync(moveJsonPath, 'utf8'));
  const smear = { ...move.timeline[0], tick: 3 };
  move.cycleTicks = 8;
  move.timeline = [
    { ...smear, tick: 0, duration: 3, pose: 'jab_01', phase: 'guard' },
    smear,
    { ...smear, tick: 4, duration: 4, pose: 'jab_01', phase: 'contact' }
  ];
  move.poses.push({ ...move.poses[0], id: 'jab_01', celNumber: 1, file: '001.png', smear: false });
  move.boxes.hit = [
    { startTick: 4, endTick: 7, box: [14, 112, 72, 32] },
    { startTick: 2, endTick: 3, box: [20, 112, 80, 32] }
  ];
  const authoredMove = JSON.stringify(move);
  fs.writeFileSync(moveJsonPath, authoredMove);

  assert.throws(() => registerFrame(opts), /strike reach ink .* falls short of expected 139px/);
  assert.equal(fs.readFileSync(moveJsonPath, 'utf8'), authoredMove);
});

test('registration rejects unsafe move, archetype and pose values before reading frame inputs', (t) => {
  const opts = makeRegistration(t);
  opts.input = path.join(opts.artDir, 'missing.png');
  for (const [flag, update] of [
    ['move', { move: '../walk' }],
    ['archetype', { archetype: '../quirky' }],
    ['pose', { pose: 'walk_01/../walk_02' }]
  ]) {
    assert.throws(() => registerFrame({ ...opts, ...update }), new RegExp(`Invalid --${flag}`));
  }
  assert.equal(fs.existsSync(opts.artDir), false);
});

test('registration confines pose writes to the current fighter move directory', (t) => {
  const opts = makeRegistration(t);
  const external = path.join(path.dirname(opts.artDir), 'external');
  const moveDir = path.join(opts.artDir, 'frames', 'walk');
  fs.mkdirSync(external);
  fs.mkdirSync(path.dirname(moveDir), { recursive: true });
  fs.symlinkSync(external, moveDir, 'dir');

  assert.throws(() => registerFrame({ ...opts, out: path.join(external, 'outside.png') }), /PNG output must be in/);
  assert.throws(() => registerFrame(opts), /Expected a fighter registration directory/);
  assert.deepEqual(fs.readdirSync(external), []);
  assert.equal(fs.existsSync(path.join(opts.artDir, 'fighter.json')), false);
});

test('failed first registration removes its directories and preserves pre-existing directories', (t) => {
  const opts = makeRegistration(t);
  const framesDir = path.join(opts.artDir, 'frames');
  const fighterJsonPath = path.join(opts.artDir, 'fighter.json');
  const original = JSON.stringify({ clipMap: { walk: 'density' } });
  fs.mkdirSync(opts.artDir);
  fs.writeFileSync(fighterJsonPath, original);

  const failRegistration = () => registerFrame({ ...opts, allowIncompleteMove: false });
  assert.throws(failRegistration, /invalid clip identifier "density"/);
  assert.equal(fs.existsSync(framesDir), false);

  fs.mkdirSync(framesDir);
  assert.throws(failRegistration, /invalid clip identifier "density"/);
  assert.deepEqual(fs.readdirSync(framesDir), []);
  assert.equal(fs.readFileSync(fighterJsonPath, 'utf8'), original);
});

test('the registration command reports non-strict quality warnings on stderr', (t) => {
  const opts = makeRegistration(t);
  registerFrame({ ...opts, move: 'guard', pose: 'guard_01' });
  const rawPath = path.join(opts.artDir, 'dark.png');
  const { w, h, pixels } = makeInput(40);
  fs.writeFileSync(rawPath, encodePng(w, h, pixels));

  const result = spawnSync(process.execPath, [
    path.resolve(__dirname, '../tools/register-frame.js'),
    '--fighter', 'wiz', '--move', 'walk', '--pose', 'walk_01', '--input', rawPath,
    '--art-dir', opts.artDir, '--allow-incomplete-move', '--dry-run'
  ], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^REGISTERED wiz\/walk\/walk_01/);
  assert.match(result.stderr, /luma drift -50% exceeds \+\/-25%/);
});

function makeProcessRegistration(t) {
  const opts = makeRegistration(t);
  const registrationTool = require.resolve('../tools/register-frame.js');
  const rawPath = path.join(path.dirname(opts.artDir), 'replacement.png');
  const { w, h, pixels } = makeInput(110);
  fs.writeFileSync(rawPath, encodePng(w, h, pixels));
  const cli = [
    registrationTool, '--fighter', 'wiz', '--move', 'walk', '--input', rawPath,
    '--art-dir', opts.artDir, '--target-height', '40', '--allow-incomplete-move'
  ];
  const run = (args, options = {}) => spawnSync(process.execPath, args, {
    encoding: 'utf8', timeout: 10_000, ...options
  });
  return { opts, cli, run, rawPath };
}

test('a competing registration cannot publish over an in-progress rollback', (t) => {
  const { opts, cli, run, rawPath } = makeProcessRegistration(t);
  const original = registerFrame(opts);
  const originalMetadata = fs.readFileSync(original.moveJsonPath);
  const result = run(['-e', `
    const assert = require('node:assert/strict');
    const { spawnSync } = require('node:child_process');
    const fs = require('node:fs');
    const { registerFrame } = require(${JSON.stringify(cli[0])});
    const rename = fs.renameSync;
    let failedPublication = false;
    let contender;
    fs.renameSync = (from, to) => {
      if (to === ${JSON.stringify(original.fighterJsonPath)} && !failedPublication) {
        failedPublication = true;
        throw Error('interrupted metadata publication');
      }
      if (to === ${JSON.stringify(original.moveJsonPath)} && failedPublication) {
        contender = spawnSync(process.execPath, ${JSON.stringify([...cli, '--pose', 'walk_03'])}, {
          encoding: 'utf8', timeout: 5_000
        });
      }
      return rename(from, to);
    };
    assert.throws(() => registerFrame({
      ...${JSON.stringify({ ...opts, input: rawPath })}, pose: 'walk_02'
    }), /interrupted metadata publication/);
    assert.equal(contender?.status, 1, contender?.stderr);
    assert.match(contender.stderr, /Fighter registration is busy.*Retry after/);
  `]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readFileSync(original.moveJsonPath), originalMetadata);
  assert.equal(fs.existsSync(path.join(path.dirname(original.pngOutPath), '002.png')), false);

  const retry = run([...cli, '--pose', 'walk_03']);
  assert.equal(retry.status, 0, retry.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(original.moveJsonPath)).poses.map(pose => pose.id), ['walk_01', 'walk_03']);
});

test('a crashed registration releases ownership for the same fighter on retry', (t) => {
  const { opts, cli, run, rawPath } = makeProcessRegistration(t);
  const { moveJsonPath } = registerFrame(opts);
  const siblingDir = path.join(path.dirname(opts.artDir), 'bee');
  const owner = run(['-e', `
    const assert = require('node:assert/strict');
    const { spawnSync } = require('node:child_process');
    const fs = require('node:fs');
    const { registerFrame } = require(${JSON.stringify(cli[0])});
    const read = fs.readFileSync;
    fs.readFileSync = (file, ...args) => {
      if (file === ${JSON.stringify(moveJsonPath)}) {
        const cli = ${JSON.stringify([...cli, '--pose', 'walk_03'])};
        const compete = (...flags) => spawnSync(process.execPath, [...cli, ...flags], {
          encoding: 'utf8', timeout: 5_000
        });
        const blocked = compete();
        assert.equal(blocked.status, 1, blocked.stderr);
        assert.match(blocked.stderr, /Fighter registration is busy/);
        const dryRun = compete('--dry-run');
        assert.equal(dryRun.status, 0, dryRun.stderr);
        const otherFighter = compete('--fighter', 'bee', '--art-dir', ${JSON.stringify(siblingDir)});
        assert.equal(otherFighter.status, 0, otherFighter.stderr);
        process.kill(process.pid, 'SIGKILL');
      }
      return read(file, ...args);
    };
    registerFrame({ ...${JSON.stringify({ ...opts, input: rawPath })}, pose: 'walk_02' });
  `]);
  assert.equal(owner.signal, 'SIGKILL', owner.stderr);

  const retry = run([...cli, '--pose', 'walk_03']);
  assert.equal(retry.status, 0, retry.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(moveJsonPath)).poses.map(pose => pose.id), ['walk_01', 'walk_03']);
  assert.ok(fs.existsSync(path.join(siblingDir, 'frames', 'walk', '003.png')));
});

test('a hard interrupt after replacing a pose blocks readers until restart restores the original PNG', (t) => {
  const { opts, cli, run, rawPath } = makeProcessRegistration(t);
  const { moveJsonPath, pngOutPath } = registerFrame(opts);
  const originalMove = fs.readFileSync(moveJsonPath);
  const originalPng = fs.readFileSync(pngOutPath);
  const interrupted = run(['-e', `
    const fs = require('node:fs');
    const { registerFrame } = require(${JSON.stringify(cli[0])});
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      rename(from, to);
      if (to === ${JSON.stringify(pngOutPath)}) process.kill(process.pid, 'SIGKILL');
    };
    registerFrame(${JSON.stringify({ ...opts, input: rawPath, targetHeight: 44 })});
  `]);
  assert.equal(interrupted.signal, 'SIGKILL', interrupted.stderr);
  assert.notDeepEqual(fs.readFileSync(pngOutPath), originalPng);
  assert.deepEqual(fs.readFileSync(moveJsonPath), originalMove);

  const outDir = path.join(path.dirname(opts.artDir), 'packed');
  assert.throws(() => pack('wiz', { artDir: opts.artDir, outDir }), /incomplete registration/);
  assert.throws(() => validateFighterDir(opts.artDir, { allowPartial: true }), /incomplete registration/);
  assert.throws(() => registerFrame({ ...opts, dryRun: true }), /incomplete registration/);
  assert.equal(fs.existsSync(outDir), false);

  const planning = run(['-e', `
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const path = require('node:path');
    const common = require(${JSON.stringify(require.resolve('../tools/gen-common.js'))});
    common.runImageRunner = () => assert.fail('Incomplete source reached the provider runner');
    const { genFighter } = require(${JSON.stringify(require.resolve('../tools/gen-fighter.js'))});
    const { repairFrame } = require(${JSON.stringify(require.resolve('../tools/repair-frame.js'))});
    const artDir = ${JSON.stringify(opts.artDir)};
    for (const mode of ['manifest', 'api']) {
      for (const [tool, select, name] of [
        [genFighter, { moves: 'walk', poses: 'walk_01' }, 'gen-manifest.json'],
        [repairFrame, { move: 'walk', pose: 'walk_01' }, 'repair-manifest.json']
      ]) {
        const outDir = path.join(path.dirname(artDir), 'planned');
        assert.throws(() => tool({ fighter: 'wiz', artDir, outDir, mode, ...select }), /incomplete registration/);
        assert.equal(fs.existsSync(path.join(outDir, 'wiz', name)), false);
        assert.equal(fs.existsSync(path.join(outDir, name)), false);
      }
    }
  `], { env: { PATH: process.env.PATH, GEMINI_API_KEY: 'offline-fixture' } });
  assert.equal(planning.status, 0, planning.stderr);

  const retry = run([...cli, '--pose', 'walk_02']);
  assert.equal(retry.status, 0, retry.stderr);
  assert.deepEqual(fs.readFileSync(pngOutPath), originalPng);
  assert.deepEqual(validateFighterDir(opts.artDir, { allowPartial: true }).moves.get('walk').poses.map(p => p.id),
    ['walk_01', 'walk_02']);
});

test('a hard interrupt after the journal commits preserves the completed registration', (t) => {
  const { opts, cli, run, rawPath } = makeProcessRegistration(t);
  const { pngOutPath } = registerFrame(opts);
  const originalPng = fs.readFileSync(pngOutPath);
  const interrupted = run(['-e', `
    const fs = require('node:fs');
    const path = require('node:path');
    const { registerFrame } = require(${JSON.stringify(cli[0])});
    const unlink = fs.unlinkSync;
    fs.unlinkSync = file => {
      unlink(file);
      if (path.basename(file) === 'transaction.json') process.kill(process.pid, 'SIGKILL');
    };
    registerFrame(${JSON.stringify({ ...opts, input: rawPath, targetHeight: 44 })});
  `]);
  assert.equal(interrupted.signal, 'SIGKILL', interrupted.stderr);
  const committedPng = fs.readFileSync(pngOutPath);
  assert.notDeepEqual(committedPng, originalPng);
  assert.equal(validateFighterDir(opts.artDir, { allowPartial: true }).moves.get('walk').poses[0].visibleHeight, 44);

  const retry = run([...cli, '--pose', 'walk_02']);
  assert.equal(retry.status, 0, retry.stderr);
  assert.deepEqual(fs.readFileSync(pngOutPath), committedPng);
});

test('rollback failure reports both errors and missing backups keep source access blocked', (t) => {
  const { opts, cli, run, rawPath } = makeProcessRegistration(t);
  const { moveJsonPath, pngOutPath } = registerFrame(opts);
  const failed = run(['-e', `
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const path = require('node:path');
    const { registerFrame } = require(${JSON.stringify(cli[0])});
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (to === ${JSON.stringify(moveJsonPath)} && path.basename(from) === 'write-next') {
        throw Error('injected publication failure');
      }
      if (to === ${JSON.stringify(pngOutPath)} && path.basename(from) === 'restore-next') {
        throw Error('injected rollback failure');
      }
      rename(from, to);
    };
    assert.throws(() => registerFrame(${JSON.stringify({ ...opts, input: rawPath })}), {
      message: /rollback is incomplete.*injected publication failure.*injected rollback failure/
    });
  `]);
  assert.equal(failed.status, 0, failed.stderr);
  assert.throws(() => validateFighterDir(opts.artDir), /incomplete registration/);

  const ownersDir = path.join(path.dirname(opts.artDir), '.fighter-registration', 'wiz');
  const [abandoned] = fs.readdirSync(ownersDir, { withFileTypes: true }).filter(entry => entry.isDirectory());
  fs.unlinkSync(path.join(ownersDir, abandoned.name, 'backup-0'));
  const interruptedPng = fs.readFileSync(pngOutPath);
  const retry = run([...cli, '--pose', 'walk_02']);
  assert.equal(retry.status, 1, retry.stderr);
  assert.match(retry.stderr, /Cannot recover fighter registration.*Missing or incomplete fighter registration backup/);
  assert.deepEqual(fs.readFileSync(pngOutPath), interruptedPng);
  assert.throws(() => validateFighterDir(opts.artDir), /incomplete registration/);
});

test('packing discards its result when a registration commits during its source reads', (t) => {
  const { opts, cli, run } = makeProcessRegistration(t);
  const { moveJsonPath } = registerFrame(opts);
  const outDir = path.join(path.dirname(opts.artDir), 'packed');
  const result = run(['-e', `
    const assert = require('node:assert/strict');
    const { spawnSync } = require('node:child_process');
    const fs = require('node:fs');
    const { pack } = require(${JSON.stringify(require.resolve('../tools/pack-fighter.js'))});
    const read = fs.readFileSync;
    let updated = false;
    fs.readFileSync = (file, ...args) => {
      if (!updated && file === ${JSON.stringify(moveJsonPath)}) {
        updated = true;
        const writer = spawnSync(process.execPath, ${JSON.stringify([...cli, '--pose', 'walk_02'])}, { encoding: 'utf8' });
        assert.equal(writer.status, 0, writer.stderr);
      }
      return read(file, ...args);
    };
    assert.throws(() => pack('wiz', ${JSON.stringify({ artDir: opts.artDir, outDir, noCache: true, quiet: true })}),
      /Fighter source changed while reading/);
  `]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(outDir), false);
});

test('a forced legacy export owns the destination and rolls back PNG and JSON replacements together', (t) => {
  const { opts, cli, run } = makeProcessRegistration(t);
  const { fighterJsonPath } = registerFrame(opts);
  const repo = path.resolve(__dirname, '..');
  const exportRoot = path.join(path.dirname(opts.artDir), 'legacy-repo');
  const exportArt = path.join(exportRoot, 'art');
  fs.mkdirSync(exportArt, { recursive: true });
  fs.symlinkSync(opts.artDir, path.join(exportArt, 'wiz'), 'dir');
  fs.symlinkSync(path.join(repo, 'src'), path.join(exportRoot, 'src'), 'dir');
  const legacyArt = path.join(repo, 'art', 'wiz');
  for (const name of fs.readdirSync(legacyArt).filter(name => name === 'layout.json' || name.endsWith('.webp'))) {
    fs.symlinkSync(path.join(legacyArt, name), path.join(opts.artDir, name), 'file');
  }
  const options = { rootDir: exportRoot, moves: ['guard'], force: true };
  exportFighterToPng('wiz', options);

  const movePath = path.join(opts.artDir, 'frames', 'guard', 'move.json');
  const pngPath = path.join(path.dirname(movePath), '001.png');
  fs.appendFileSync(movePath, '\n');
  const { w, h, pixels } = decodePng(pngPath);
  pixels[0] ^= 1;
  fs.writeFileSync(pngPath, encodePng(w, h, pixels));
  const originalMove = fs.readFileSync(movePath);
  const originalPng = fs.readFileSync(pngPath);

  const result = run(['-e', `
    const assert = require('node:assert/strict');
    const { spawnSync } = require('node:child_process');
    const fs = require('node:fs');
    const { exportFighterToPng } = require(${JSON.stringify(require.resolve('../tools/export-webp-to-png.js'))});
    const rename = fs.renameSync;
    const fighterPath = fs.realpathSync(${JSON.stringify(fighterJsonPath)});
    let contender;
    fs.renameSync = (from, to) => {
      if (!contender && fs.existsSync(to) && fs.realpathSync(to) === fighterPath) {
        contender = spawnSync(process.execPath, ${JSON.stringify([...cli, '--pose', 'walk_02'])}, {
          encoding: 'utf8', timeout: 5_000
        });
        throw Error('interrupted export publication');
      }
      return rename(from, to);
    };
    assert.throws(() => exportFighterToPng('wiz', ${JSON.stringify(options)}), /interrupted export publication/);
    assert.equal(contender?.status, 1, contender?.stderr);
    assert.match(contender.stderr, /Fighter registration is busy/);
  `]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readFileSync(movePath), originalMove);
  assert.deepEqual(fs.readFileSync(pngPath), originalPng);
  assert.deepEqual(exportFighterToPng('wiz', options).exportedMoves, ['guard']);
  assert.notDeepEqual(fs.readFileSync(movePath), originalMove);
  assert.notDeepEqual(fs.readFileSync(pngPath), originalPng);
});

for (const [tool, method, selection] of [
  ['gen-fighter', 'genFighter', { moves: ['walk'], poses: ['walk_01'] }],
  ['repair-frame', 'repairFrame', { move: 'walk', pose: 'walk_01' }]
]) {
  test(`${tool} rejects an API edit if another registration changed the source during generation`, (t) => {
    const { opts, cli, run } = makeProcessRegistration(t);
    const paths = registerFrame(opts);
    const originalPng = fs.readFileSync(paths.pngOutPath);
    const result = run(['-e', `
      const assert = require('node:assert/strict');
      const { spawnSync } = require('node:child_process');
      const common = require(${JSON.stringify(require.resolve('../tools/gen-common.js'))});
      common.runImageRunner = () => {
        const concurrent = spawnSync(process.execPath, ${JSON.stringify([...cli, '--pose', 'walk_02'])}, {
          encoding: 'utf8', timeout: 5_000
        });
        assert.equal(concurrent.status, 0, concurrent.stderr);
      };
      const { ${method} } = require(${JSON.stringify(require.resolve(`../tools/${tool}.js`))});
      assert.throws(() => ${method}(${JSON.stringify({
        ...selection, fighter: 'wiz', artDir: opts.artDir, mode: 'api', apply: true,
        outDir: path.join(path.dirname(opts.artDir), tool)
      })}), /Fighter source changed while preparing this edit/);
    `], { env: { PATH: process.env.PATH, GEMINI_API_KEY: 'offline-fixture' } });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(paths.moveJsonPath)).poses.map(pose => pose.id), ['walk_01', 'walk_02']);
    assert.deepEqual(fs.readFileSync(paths.pngOutPath), originalPng);
  });
}
