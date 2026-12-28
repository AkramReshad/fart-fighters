'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { verifyLineupCoverage } = require('../../../tools/fighter-atlas.js');
const { pack } = require('../../../tools/pack-fighter.js');
const { packLineup } = require('../../../tools/pack-lineup.js');
const { decodePng, encodePng } = require('../../../tools/png.js');
const { readSheet } = require('../../../tools/webp-sheet.js');
const { loadRuntimeVm } = require('../lib/harness.js');
const { cloneRepoSandbox } = require('../lib/sandbox.js');

const marks = [
  { move: 'jump', file: '005.png', rgb: [255, 0, 255] },
  { move: 'jump', file: '012.png', rgb: [255, 255, 0], mark: 'cadence' },
  { move: 'jab', file: '005.png', rgb: [0, 255, 255] },
  { move: 'guard', file: '001.png', rgb: [0, 255, 0] }
];

function markSource(rootDir, { move, file, rgb }) {
  const png = path.join(rootDir, 'art', 'rex', 'frames', move, file);
  const { w, h, pixels } = decodePng(fs.readFileSync(png));
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] >= 245) pixels.set(rgb, i);
  }
  fs.writeFileSync(png, encodePng(w, h, pixels));
}

async function packRuntime(rootDir) {
  const src = path.join(rootDir, 'src');
  pack('rex', { rootDir, cacheDir: path.join(rootDir, 'cache'), quiet: true });
  packLineup({ rootDir, quiet: true });
  verifyLineupCoverage(src);

  class AtlasImage {
    set src(url) {
      this.sheet = readSheet(path.join(src, url));
      this.onload();
    }
  }
  const ff = loadRuntimeVm([
    'sim', 'cels', 'emissions', 'stance', 'rex-frames', 'rex', 'anim', 'lineup-frames'
  ], { Image: AtlasImage }, rootDir);
  await ff.cels.load(['rex', 'lineup']);
  return ff;
}

function inspectDrawing(draw) {
  let result;
  let facing;
  draw({
    save() {}, restore() {}, translate() {},
    scale(x) { facing = Math.sign(x); },
    drawImage(image, x, y, w, h) {
      const { pixels, w: sheetWidth } = image.sheet;
      const counts = marks.map(() => 0);
      for (let row = y; row < y + h; row++) {
        for (let col = x; col < x + w; col++) {
          const i = (row * sheetWidth + col) * 4;
          if (pixels[i + 3] < 245) continue;
          for (const [index, { rgb }] of marks.entries()) {
            if (rgb.every((channel, j) => Math.abs(pixels[i + j] - channel) <= 30)) counts[index]++;
          }
        }
      }
      // Lossy WebP preserves the marker's solid interior. Require a substantial area.
      result = { facing, marks: marks.filter((_, i) => counts[i] > 200).map(({ move, mark = move }) => mark) };
    }
  });
  assert.ok(result, 'the game must issue an atlas draw');
  return result;
}

function play(ff, face, inputs, gap = 600) {
  const { anim, sim } = ff;
  const ch = sim.CH.findIndex(({ id }) => id === 'rex');
  const state = sim.newMatch(ch, ch, 0);
  state.phase = 'fight';
  const [f, opponent] = state.f;
  f.x = (sim.W - face * gap) / 2;
  opponent.x = sim.W - f.x;
  f.f = face;
  opponent.f = -face;
  const actor = anim.makeActor(ch);
  function readDrawing(current, fighter) {
    const pose = current.pose;
    const drawn = inspectDrawing(canvas => anim.drawActor(canvas, current, {
      pose, face: fighter.f, x: fighter.x, y: fighter.y
    }));
    const { poseMove, poseId } = current.art.drawing(pose);
    return { state: fighter.st, move: fighter.mv, tick: fighter.t,
      slot: [pose.clip, pose.number], source: [poseMove, poseId], ...drawn };
  }
  anim.advance(actor, f, state);
  const idle = readDrawing(actor, f);
  const action = [];
  const rejoin = [];
  for (let elapsed = 0; elapsed < 80; elapsed++) {
    sim.step(state, inputs[elapsed] ?? 0, 0);
    anim.advance(actor, f, state);
    if (f.st === 'idle') break;
    action.push(readDrawing(actor, f));
    if (f.st === 'jump' && f.t === 17) {
      const snapshot = sim.snapshot(state);
      const restored = anim.makeActor(ch);
      anim.advance(restored, snapshot.f[0], snapshot, anim.footworkHint(actor));
      rejoin.push(readDrawing(restored, snapshot.f[0]));
      sim.step(snapshot, 0, 0);
      anim.advance(restored, snapshot.f[0], snapshot);
      rejoin.push(readDrawing(restored, snapshot.f[0]));
    }
  }
  assert.equal(f.st, 'idle', 'the fighter must return to idle after the input');
  return { idle, action, rejoin, landing: readDrawing(actor, f) };
}

function menuIdle(ff, face) {
  const ch = ff.sim.CH.findIndex(({ id }) => id === 'rex');
  const actor = ff.anim.makeActor(ch);
  const pose = actor.art.pose({ ch, st: 'idle', t: 0 }, { frame: 0 });
  return inspectDrawing(canvas => ff.cels.get('lineup').draw(canvas, actor, {
    pose, face, x: 0, y: 0
  }));
}

test('T5 Rex renders edited source drawings only in their action, including shared idle slots', async (t) => {
  const rootDir = cloneRepoSandbox(t, { fighters: ['rex'] });
  const simPath = path.join(rootDir, 'src', 'sim.js');
  fs.appendFileSync(simPath, '\nFF.sim.CH = FF.sim.CH.filter(fighter => fighter.id === "rex");\n');

  const original = await packRuntime(rootDir);
  marks.forEach(mark => markSource(rootDir, mark));
  const edited = await packRuntime(rootDir);

  for (const face of [1, -1]) {
    const { B } = edited.sim;
    const { idle, action: jump, rejoin, landing } = play(edited, face, [B.U]);
    const { action: jab } = play(edited, face, [B.P]);
    const { action: kick } = play(edited, face, [B.K]);
    const { action: jabCombo } = play(edited, face, [B.P, 0, 0, 0, 0, B.P], 85);
    const originalJump = play(original, face, [B.U]);
    assert.equal(originalJump.idle.marks.length, 0);
    assert.ok(originalJump.action.every(row => row.marks.length === 0));
    assert.ok(play(original, face, [B.P]).action.every(row => row.marks.length === 0));
    const label = `Rex facing ${face}`;
    assert.deepEqual(jump.filter(row => row.marks.length).map(row => [row.state, row.tick, row.facing, row.marks]),
      [14, 15, 16].map(tick => ['jump', tick, face, ['jump']]).concat([['jump', 17, face, ['cadence']]]),
      `${label} should expose jump/005.png for three ticks and jump/012.png for one tick`);
    const transition = jump.filter(row => row.tick >= 16 && row.tick <= 18);
    assert.deepEqual(transition.map(row => row.source), [['jump', 'jump_05'], ['jump', 'jump_05_cadence'], ['jump', 'jump_06']],
      `${label} jump transfer QC identities`);
    assert.deepEqual(rejoin, transition.slice(1), `${label} restoring at the transfer tick preserves the next two drawings`);
    assert.equal(jump.length, 50, `${label} complete jump duration`);
    assert.deepEqual([landing.slot, landing.source, landing.facing, landing.marks], [['jump', 7], [null, null], face, []],
      `${label} must keep the original landing drawing`);
    assert.deepEqual(jab.filter(row => row.marks.length).map(row => [row.move, row.tick, row.facing, row.marks]),
      [8, 9, 10].map(tick => ['jab', tick, face, ['jab']]), `${label} jab/005.png exposure`);
    const jabFollowThrough = jab.find(row => row.tick === 8);
    const jabCrossEntry = jabCombo.find(row => row.move === 'jab2' && row.tick === 1);
    assert.deepEqual(jabCrossEntry?.slot, jabFollowThrough.slot, `${label} the cross must exercise the same jab:5 controller slot`);
    assert.deepEqual(jabCrossEntry.marks, [], `${label} the cross must draw the original jab:5 sheet cel`);
    assert.deepEqual(jabCrossEntry.source, [null, null], `${label} the cross must not report an unrelated jab QC identity`);
    assert.deepEqual(jab[0].marks, [], `${label} jab must keep its own unedited idle:1 drawing`);
    assert.ok(kick.every(row => row.marks.length === 0), `${label} kick must keep its own unedited idle:1 drawing`);
    assert.deepEqual([idle.facing, idle.marks], [face, ['guard']], `${label} guard/001.png exposure`);
    assert.deepEqual(menuIdle(original, face), { facing: face, marks: [] });
    assert.deepEqual(menuIdle(edited, face), { facing: face, marks: ['guard'] }, `${label} title lineup`);

    assert.deepEqual(jab[0].source, ['jab', 'jab_01'], `${label} jab QC identity`);
    assert.deepEqual(jabFollowThrough.source, ['jab', 'jab_05'], `${label} jab follow-through QC identity`);
    assert.deepEqual(kick[0].source, ['kick', 'kick_01'], `${label} kick QC identity`);
    assert.deepEqual(idle.source, ['guard', 'guard_01'], `${label} guard QC identity`);
  }
});
