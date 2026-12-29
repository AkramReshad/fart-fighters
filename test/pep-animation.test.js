'use strict';

const assert = require('node:assert/strict');
const { join } = require('node:path');
const { test } = require('node:test');
const { readSheet } = require('../tools/webp-sheet.js');
const { loadRuntimeVm, REPO_ROOT } = require('./e2e/lib/harness.js');

function readLandingInk(FF, atlas, actor, fighter, frame) {
  const { pose } = actor;
  const { rect: [left, top, width, height, pivotX, pivotY], density, number } = actor.art.drawing(pose);
  const { sx, sy } = FF.anim.effects(actor, fighter, frame, false);
  const originX = Math.round(fighter.x + fighter.f * pose.dx);
  const originY = Math.round(fighter.y - pose.lift);
  let maskCount = 0, maskX = 0, maskY = 0, count = 0, centerX = 0, centerY = 0;
  const soles = [-Infinity, -Infinity];
  const handInk = [];
  for (let row = 0; row < height; row++) {
    const y = originY + ((row + .5) / density - pivotY) * sy;
    for (let col = 0; col < width; col++) {
      const offset = ((top + row) * atlas.w + left + col) * 4;
      const r = atlas.pixels[offset], g = atlas.pixels[offset + 1], b = atlas.pixels[offset + 2];
      if (atlas.pixels[offset + 3] < 160) continue;
      const x = ((col + .5) / density - pivotX) * Math.sign(number);
      const stageX = originX + fighter.f * x * sx;
      count++;
      centerX += stageX;
      centerY += y;
      soles[Number(x > 0)] = Math.max(soles[Number(x > 0)], y);
      // The upper band contains the mask. The green pants are below it.
      if (row < 58 * density && g > r * 1.13 && g > b * 1.03 && g > 30) {
        maskCount++;
        maskX += stageX;
        maskY += y;
      }
      if (r > g * 1.18 && g > b * 1.25 && r > 110 && g > 65) handInk.push([stageX, y]);
    }
  }
  assert.ok(maskCount >= 100, 'Rope Break needs visible mask ink through landing');
  maskX /= maskCount;
  maskY /= maskCount;
  let handReach = -Infinity;
  for (const [x, y] of handInk) {
    const ahead = (x - maskX) * fighter.f;
    if (ahead > 40 && y >= maskY - 26 && y <= maskY + 100) handReach = Math.max(handReach, ahead);
  }
  return { maskX, maskY, centerX: centerX / count, centerY: centerY / count, soles, handReach };
}

test('Rope Break follows the descent into a planted catch in either facing', () => {
  const FF = loadRuntimeVm(['sim', 'cels', 'emissions', 'stance', 'pep-frames', 'pep', 'anim']);
  const atlas = readSheet(join(REPO_ROOT, 'src', 'pep.webp'));
  const { sim, anim } = FF;
  const ch = sim.CH.findIndex(fighter => fighter.id === 'pep');
  for (const face of [1, -1]) {
    const state = sim.newMatch(ch, 0, 1);
    state.phase = 'fight';
    const [fighter, rival] = state.f;
    fighter.f = face;
    rival.f = -face;
    fighter.x = (sim.W - face * 320) / 2;
    rival.x = sim.W - fighter.x;
    fighter.mt = 100;
    const actor = anim.makeActor(ch);
    function step(input = 0) {
      sim.step(state, input, 0);
      anim.advance(actor, fighter, state);
    }
    step();
    step((face > 0 ? sim.B.L : sim.B.R) | sim.B.S);
    assert.equal(fighter.mv, 'pep_sb');
    for (let frame = 0; frame < 60 && fighter.t < 27 && fighter.mv === 'pep_sb'; frame++) step();
    assert.equal(fighter.t, 27);
    let previous = readLandingInk(FF, atlas, actor, fighter, state.frame);
    for (const tick of [28, 29, 30, 31, 43]) {
      step();
      assert.equal(fighter.t, tick, 'expected the final descent ticks followed by the grounded recovery');
      const now = readLandingInk(FF, atlas, actor, fighter, state.frame);
      const label = `Rope Break facing ${face}, tick ${tick}`;
      assert.ok(Math.abs(now.maskY - previous.maskY) <= 32, `${label} bounced the mask vertically`);
      assert.ok(Math.abs(now.maskX - previous.maskX) <= 34, `${label} snapped the mask sideways`);
      assert.ok(Math.hypot(now.centerX - previous.centerX, now.centerY - previous.centerY) <= 34,
        `${label} moved the silhouette too far in one tick`);
      const retraction = previous.handReach - now.handReach;
      assert.ok(retraction >= -8 && retraction <= 45, `${label} snapped the front hand during the catch`);
      if (tick < 43) {
        assert.ok(fighter.y < sim.GY && Math.max(...now.soles) <= sim.GY + 1, `${label} clipped a boot through the floor`);
      } else {
        assert.equal(fighter.y, sim.GY);
        assert.ok(now.soles.every(sole => sole >= sim.GY - 9 && sole <= sim.GY + 2), `${label} did not plant both boots`);
      }
      previous = now;
    }
  }
});
