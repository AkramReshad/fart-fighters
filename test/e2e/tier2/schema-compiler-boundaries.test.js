'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const { requirePhase } = require('../lib/harness.js');
const { createTempDir, cloneRepoSandbox, writeSyntheticFighterPng } = require('../lib/sandbox.js');
const { runNodeScript } = require('../lib/cli-probes.js');

function setupFighterFrameSandbox(t, fighterId = 'rex', move = 'walk') {
  const { COVERED_MOVES } = require('../lib/harness.js');
  const sandbox = cloneRepoSandbox(t, { fighters: [fighterId] });
  const layoutPath = path.join(sandbox, 'art', fighterId, 'layout.json');
  const density = fs.existsSync(layoutPath) ? JSON.parse(fs.readFileSync(layoutPath, 'utf8')).density || 1 : 1;

  for (const mv of COVERED_MOVES) {
    const mvDir = path.join(sandbox, 'art', fighterId, 'frames', mv);
    fs.mkdirSync(mvDir, { recursive: true });
    const isStrike = mv === 'jab' || mv === 'kick';
    writeSyntheticFighterPng(path.join(mvDir, '001.png'));
    if (isStrike) writeSyntheticFighterPng(path.join(mvDir, '002_smear.png'));
    const poses = [{
      id: `${mv}_01`, file: '001.png', width: 360, height: 360,
      pivot: { x: 180, y: 340 }, dx: 0, lift: 0,
      footPlant: { planted: 'lead', anchorX: 16, anchorY: 0 },
      anchors: { head: [10, 240], hip: [0, 130], butt: [-18, 126], vent: [-22, 124] },
      smear: false
    }];
    const timeline = [{
      tick: 0, duration: 2, pose: `${mv}_01`, phase: 'contact',
      footPlantTick: mv === 'walk', brakeTick: mv === 'walk-stop', dust: mv === 'walk' || mv === 'walk-stop'
    }];
    if (isStrike) {
      poses.push({
        id: `${mv}_02`, file: '002_smear.png', width: 360, height: 360,
        pivot: { x: 180, y: 340 }, dx: 0, lift: 0,
        footPlant: { planted: 'lead', anchorX: 16, anchorY: 0 },
        anchors: { head: [10, 240], hip: [0, 130], butt: [-18, 126], vent: [-22, 124] },
        smear: true
      });
      timeline.push({ tick: 2, duration: 1, pose: `${mv}_02`, phase: 'smear', footPlantTick: false, brakeTick: false, dust: false });
    }
    fs.writeFileSync(path.join(mvDir, 'move.json'), JSON.stringify({
      schemaVersion: 1, fighter: fighterId, archetype: 'standard', move: mv, format: 'png-frames',
      atlasReady: ['webp', 'astc', 'ktx2'], strideLength: 64,
      cycleTicks: timeline.reduce((s, r) => s + r.duration, 0),
      poses, timeline,
      boxes: { hurt: [[-27, 0, 54, 178]], hit: isStrike ? [{ startTick: 2, endTick: 2, box: [14, 96, 72, 32] }] : [] }
    }, null, 2));
  }

  fs.writeFileSync(path.join(sandbox, 'art', fighterId, 'fighter.json'), JSON.stringify({
    schemaVersion: 1, id: fighterId, archetype: 'standard', scale: 1.44, density,
    strideLength: 64, atlasReady: ['webp', 'astc', 'ktx2'], coveredMoves: COVERED_MOVES, legacySheets: 'layout.json'
  }, null, 2));

  const moveDir = path.join(sandbox, 'art', fighterId, 'frames', move);
  const baseMove = JSON.parse(fs.readFileSync(path.join(moveDir, 'move.json'), 'utf8'));
  return { sandbox, moveDir, baseMove };
}

test('T2-01 [F1] Empty move.json ({}) or poses: [] is rejected nonzero by validate-source.js', (t) => {
  if (!requirePhase(t, 'A')) return;
  const { sandbox, moveDir, baseMove } = setupFighterFrameSandbox(t);
  fs.writeFileSync(path.join(moveDir, 'move.json'), '{}');
  let res = runNodeScript(path.join(sandbox, 'tools', 'validate-source.js'), ['rex'], { cwd: sandbox });
  assert.notEqual(res.status, 0, 'Empty move.json must fail validation');

  fs.writeFileSync(path.join(moveDir, 'move.json'), JSON.stringify({ ...baseMove, poses: [] }));
  res = runNodeScript(path.join(sandbox, 'tools', 'validate-source.js'), ['rex'], { cwd: sandbox });
  assert.notEqual(res.status, 0, 'Empty poses: [] must fail validation');
});

test('T2-02 [F1] Missing timeline: [] or non-positive duration: 0 is rejected cleanly', (t) => {
  if (!requirePhase(t, 'A')) return;
  const { sandbox, moveDir, baseMove } = setupFighterFrameSandbox(t);
  fs.writeFileSync(path.join(moveDir, 'move.json'), JSON.stringify({ ...baseMove, timeline: [] }));
  let res = runNodeScript(path.join(sandbox, 'tools', 'validate-source.js'), ['rex'], { cwd: sandbox });
  assert.notEqual(res.status, 0, 'Empty timeline must fail validation');

  fs.writeFileSync(path.join(moveDir, 'move.json'), JSON.stringify({
    ...baseMove,
    timeline: [{ tick: 0, duration: 0, pose: 'walk_01', phase: 'contact', footPlantTick: true, brakeTick: false, dust: false }]
  }));
  res = runNodeScript(path.join(sandbox, 'tools', 'validate-source.js'), ['rex'], { cwd: sandbox });
  assert.notEqual(res.status, 0, 'duration: 0 must fail validation');
});

test('T2-03 [F1] Corrupt/truncated PNG file (0 bytes or bad magic header) fails validate-source & pack-fighter', (t) => {
  if (!requirePhase(t, 'A')) return;
  const { sandbox, moveDir } = setupFighterFrameSandbox(t);
  fs.writeFileSync(path.join(moveDir, '001.png'), Buffer.from('NOT_A_PNG'));
  const vRes = runNodeScript(path.join(sandbox, 'tools', 'validate-source.js'), ['rex'], { cwd: sandbox });
  assert.notEqual(vRes.status, 0, 'Corrupt PNG must fail validate-source.js');
  const pRes = runNodeScript(path.join(sandbox, 'tools', 'pack-fighter.js'), ['rex'], { cwd: sandbox });
  assert.notEqual(pRes.status, 0, 'Corrupt PNG must fail pack-fighter.js');
});

test('T2-04 [F1] PNG gray-wash alpha boundary: minAlpha=64 rejected, minAlpha=0 accepted', (t) => {
  if (!requirePhase(t, 'A')) return;
  const { sandbox, moveDir } = setupFighterFrameSandbox(t);
  writeSyntheticFighterPng(path.join(moveDir, '001.png'), { bgAlpha: 64 });
  const bad = runNodeScript(path.join(sandbox, 'tools', 'validate-source.js'), ['rex'], { cwd: sandbox });
  assert.notEqual(bad.status, 0, 'minAlpha >= 64 gray wash must be rejected');

  writeSyntheticFighterPng(path.join(moveDir, '001.png'), { bgAlpha: 0 });
  const ok = runNodeScript(path.join(sandbox, 'tools', 'validate-source.js'), ['rex'], { cwd: sandbox });
  assert.equal(ok.status, 0, `minAlpha = 0 must be accepted, got:\n${ok.stdout}\n${ok.stderr}`);
});

test('T2-05 [F1] Negative width/height or strideLength <= 0 in move.json rejected without writing compiled JS', (t) => {
  if (!requirePhase(t, 'A')) return;
  const { sandbox, moveDir, baseMove } = setupFighterFrameSandbox(t);
  const badMove = structuredClone(baseMove);
  badMove.strideLength = -5;
  badMove.poses[0].width = -10;
  fs.writeFileSync(path.join(moveDir, 'move.json'), JSON.stringify(badMove));
  const res = runNodeScript(path.join(sandbox, 'tools', 'validate-source.js'), ['rex'], { cwd: sandbox });
  assert.notEqual(res.status, 0, 'Negative dimensions/strideLength must fail');
});

test('T2-06 [F1] Unregistered archetype or missing atlasReady array in move.json rejected cleanly', (t) => {
  if (!requirePhase(t, 'A')) return;
  const { sandbox, moveDir, baseMove } = setupFighterFrameSandbox(t);
  fs.writeFileSync(path.join(moveDir, 'move.json'), JSON.stringify({ ...baseMove, archetype: 'nonexistent_archetype' }));
  let res = runNodeScript(path.join(sandbox, 'tools', 'validate-source.js'), ['rex'], { cwd: sandbox });
  assert.notEqual(res.status, 0, 'Invalid archetype must fail');

  const noReady = structuredClone(baseMove);
  delete noReady.atlasReady;
  fs.writeFileSync(path.join(moveDir, 'move.json'), JSON.stringify(noReady));
  res = runNodeScript(path.join(sandbox, 'tools', 'validate-source.js'), ['rex'], { cwd: sandbox });
  assert.notEqual(res.status, 0, 'Missing atlasReady must fail');
});

test('T2-07 [F2] pack-fighter.js rejects invalid fighter IDs (Rex, ../etc, empty) immediately', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const sandbox = cloneRepoSandbox(t, {});
  for (const badId of ['Rex', '../etc', '']) {
    const res = runNodeScript(path.join(sandbox, 'tools', 'pack-fighter.js'), [badId], { cwd: sandbox });
    assert.notEqual(res.status, 0, `Invalid fighter ID "${badId}" must be rejected`);
  }
});

test('T2-08 [F2] Atlas pixel budget boundary: <= 4096x4096 passes, > 4096 throws without partial output', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const sandbox = cloneRepoSandbox(t, {});
  const { split, createAtlas } = require(path.join(sandbox, 'tools', 'pack-fighter.js'));
  const atlas = createAtlas(1);
  const pixel = { w: 1, h: 1, visible: () => true, pixels: Buffer.from([0, 0, 0, 255]) };
  const [cell] = split(pixel, 1, 1);
  atlas.add(pixel, cell, [1, 0]);
  const unreadable = { get pixels() { assert.fail('Must not rasterize an over-budget tile'); } };
  assert.throws(() => atlas.add(unreadable, cell, [4093, 0]), /exceed|4096|budget/i);
});

test('T2-09 [F2] createAtlas rejects invalid density (0, -1, NaN)', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const sandbox = cloneRepoSandbox(t, {});
  const { createAtlas } = require(path.join(sandbox, 'tools', 'pack-fighter.js'));
  for (const d of [0, -1, Number.NaN]) {
    assert.throws(() => createAtlas(d), /Invalid atlas density/);
  }
});

test('T2-10 [F2] Corrupted SHA-256 generation header in src/<id>-frames.js causes build.js/embed() to reject', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const sandbox = cloneRepoSandbox(t, { fullSrc: true });
  const framesPath = path.join(sandbox, 'src', 'rex-frames.js');
  const orig = fs.readFileSync(framesPath, 'utf8');
  fs.writeFileSync(framesPath, orig.replace(/^\/\/ Generation [a-f0-9]+/, '// Generation ' + '0'.repeat(64)));
  const res = runNodeScript(path.join(sandbox, 'build.js'), [], { cwd: sandbox });
  assert.notEqual(res.status, 0, 'build.js must fail on SHA-256 mismatch');
  assert.match(res.stderr + res.stdout, /Mismatched atlas and rectangles/);
});

test('T2-11 [F2] Concurrent lock .rex-packing or .publishing blocks writer and preserves existing lock', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const dir = createTempDir(t);
  const { publish, publishHosted } = require(path.join(cloneRepoSandbox(t), 'tools', 'fighter-atlas.js'));
  const packLock = path.join(dir, '.rex-packing');
  fs.mkdirSync(packLock);
  assert.throws(() => publish(dir, 'rex', Buffer.from('x'), 'FF.rexFrames={};'), /Atlas output is busy/);
  assert.ok(fs.existsSync(packLock), 'Must preserve active .rex-packing lock');

  const pubLock = path.join(dir, '.publishing');
  fs.mkdirSync(pubLock);
  assert.throws(() => publishHosted(dir, [], () => ''), /Atlas output is busy/);
  assert.ok(fs.existsSync(pubLock), 'Must preserve active .publishing lock');
});

test('T2-12 [F2] Atomic publish rollback restores previous bitmap when frames rename fails', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const dir = createTempDir(t);
  const { publish } = require(path.join(cloneRepoSandbox(t), 'tools', 'fighter-atlas.js'));
  const bitmap = path.join(dir, 'rex.webp');
  fs.writeFileSync(bitmap, 'previous-valid-webp');
  fs.mkdirSync(path.join(dir, 'rex-frames.js')); // causes renameSync to fail
  assert.throws(() => publish(dir, 'rex', Buffer.from('new-webp'), 'FF.rexFrames={};'));
  assert.equal(fs.readFileSync(bitmap, 'utf8'), 'previous-valid-webp');
});

test('T2-13 [F2] pack-fighter.js with hybrid PNG+JSON move missing one PNG fails cleanly before modifying src/<id>.*', (t) => {
  if (!requirePhase(t, 'A')) return;
  const { sandbox, moveDir } = setupFighterFrameSandbox(t, 'rex', 'walk');
  const beforeWebp = fs.readFileSync(path.join(sandbox, 'src', 'rex.webp'));
  fs.unlinkSync(path.join(moveDir, '001.png'));
  const res = runNodeScript(path.join(sandbox, 'tools', 'pack-fighter.js'), ['rex'], { cwd: sandbox });
  assert.notEqual(res.status, 0, 'Missing frame PNG must fail pack-fighter.js');
  assert.deepEqual(fs.readFileSync(path.join(sandbox, 'src', 'rex.webp')), beforeWebp, 'src/rex.webp must remain untouched');
});
