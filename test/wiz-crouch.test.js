const assert = require('node:assert/strict');
const { join } = require('node:path');
const { test } = require('node:test');
const { readSheet } = require('../tools/webp-sheet.js');
const { loadRuntimeVm, REPO_ROOT } = require('./e2e/lib/harness.js');

function crouchLandmarks(atlas, actor, fighter) {
  const { pose } = actor;
  const { rect: [left, top, width, height, pivotX, pivotY], density, number } = actor.art.drawing(pose);
  let faceSum = 0, faceCount = 0, rearSole = 0;
  let leadLeft = Infinity, leadRight = -Infinity;
  for (let row = 0; row < height; row++) {
    const floorBand = pivotY + pose.lift - row / density;
    const atSole = floorBand > 0 && floorBand <= 8;
    const atFace = row > height * .16 && row < height * .33;
    if (!atSole && !atFace) continue;
    for (let col = 0; col < width; col++) {
      const pixel = ((top + row) * atlas.w + left + col) * 4;
      if (atlas.pixels[pixel + 3] < 160) continue;
      const x = pose.dx + Math.sign(number) * (col / density - pivotX);
      if (atSole && x >= -74 && x <= -60) rearSole++;
      if (atSole && x > 0) {
        leadLeft = Math.min(leadLeft, x);
        leadRight = Math.max(leadRight, x);
      }
      if (atFace && col > width * .4) {
        const [red, green, blue] = atlas.pixels.subarray(pixel, pixel + 3);
        if (red >= 165 && green >= 120 && green >= blue + 12 && red >= green + 25) {
          faceSum += x;
          faceCount++;
        }
      }
    }
  }
  assert.ok(faceCount > 0 && rearSole >= 20 && leadLeft < leadRight, 'Expected face ink and both planted boots');
  return {
    face: fighter.x + fighter.f * faceSum / faceCount,
    lead: fighter.x + fighter.f * (leadLeft + leadRight) / 2
  };
}

test('Gasdini settles into crouch or a low attack with planted boots and a progressive lean', () => {
  const { sim, anim } = loadRuntimeVm(['sim', 'cels', 'emissions', 'stance', 'wiz-frames', 'wiz', 'anim']);
  const atlas = readSheet(join(REPO_ROOT, 'src', 'wiz.webp'));
  const ch = sim.CH.findIndex(fighter => fighter.id === 'wiz');
  const { B } = sim;

  for (const face of [1, -1]) {
    for (const [action, button, ticks] of [['duck', 0, 4], ['cp', B.P, 2], ['sweep', B.K, 2]]) {
      const state = sim.newMatch(ch, 0, 1);
      state.phase = 'fight';
      const [fighter, rival] = state.f;
      fighter.f = face;
      rival.f = -face;
      fighter.x = (sim.W - face * 420) / 2;
      rival.x = sim.W - fighter.x;
      const actor = anim.makeActor(ch);
      const step = input => {
        sim.step(state, input, 0);
        anim.advance(actor, fighter, state);
      };
      step(0);
      assert.equal(actor.pose.clip, 'guard');
      const standing = crouchLandmarks(atlas, actor, fighter);
      let previous = standing;
      for (let tick = 0; tick < ticks; tick++) {
        step(B.D | (tick === 0 ? button : 0));
        const label = `${action} facing ${face}, tick ${tick}`;
        assert.equal(actor.pose.clip, 'low', label);
        const current = crouchLandmarks(atlas, actor, fighter);
        const lean = (current.face - previous.face) * face;
        assert.ok(lean >= 0 && lean <= 24, `${label}: head moved ${lean.toFixed(1)}u`);
        assert.ok(Math.abs(current.lead - standing.lead) <= 4, `${label}: lead sole slid off its plant`);
        previous = current;
      }
    }
  }
});
