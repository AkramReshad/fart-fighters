'use strict';

const assert = require('node:assert/strict');
const { join } = require('node:path');
const { test } = require('node:test');
const { readSheet } = require('../tools/webp-sheet.js');
const { loadRuntimeVm, REPO_ROOT } = require('./e2e/lib/harness.js');

const { sim, anim } = loadRuntimeVm(['sim', 'cels', 'emissions', 'stance', 'hip-frames', 'hip', 'anim']);
const atlas = readSheet(join(REPO_ROOT, 'src', 'hip.webp'));
const ch = sim.CH.findIndex(fighter => fighter.id === 'hip');

function rearSoleX(actor, fighter, frame) {
  const { pose } = actor;
  const { rect: [left, top, width, height, pivotX, pivotY], density, number } = actor.art.drawing(pose);
  const originX = Math.round(fighter.x + fighter.f * pose.dx);
  const originY = Math.round(fighter.y - pose.lift);
  const { sx, sy } = anim.effects(actor, fighter, frame, false);
  let first = Infinity, last = -Infinity;
  for (let col = 0; col < width; col++) {
    const offset = Math.sign(number) * ((col + .5) / density - pivotX) * sx;
    const x = originX + fighter.f * offset;
    if ((x - fighter.x) * fighter.f >= -25) continue;
    for (let row = 0; row < height; row++) {
      const y = originY + ((row + .5) / density - pivotY) * sy;
      if (y < sim.GY - 5 || y > sim.GY + 1) continue;
      if (atlas.pixels[((top + row) * atlas.w + left + col) * 4 + 3] < 160) continue;
      first = Math.min(first, x);
      last = Math.max(last, x);
      break;
    }
  }
  assert.ok(last - first > 5, `Expected a rear sole at ${fighter.mv} t${fighter.t}, facing ${fighter.f}`);
  return (first + last) / 2;
}

for (const [move, name, input] of [
  ['hip_ss', 'River Rush', face => (face > 0 ? sim.B.R : sim.B.L) | sim.B.S],
  ['hip_sd', 'Mud Splash', () => sim.B.D | sim.B.S]
]) {
  test(`${name} keeps the rear support planted through its grounded windup`, () => {
    for (const face of [1, -1]) {
      const state = sim.newMatch(ch, 0, 1);
      const [fighter, rival] = state.f;
      state.phase = 'fight';
      fighter.f = face;
      rival.f = -face;
      fighter.x = (sim.W - face * 600) / 2;
      rival.x = sim.W - fighter.x;
      fighter.mt = 60;
      const actor = anim.makeActor(ch);
      const release = sim.M[move].vel[0][0];
      const soles = [];
      for (let tick = 0; tick <= release; tick++) {
        sim.step(state, tick === 0 ? input(face) : 0, 0);
        anim.advance(actor, fighter, state);
        assert.equal(fighter.mv, move);
        assert.equal(fighter.t, tick);
        if (tick === release && fighter.y < sim.GY) break;
        soles.push(rearSoleX(actor, fighter, state.frame));
      }
      const displacements = soles.map(x => Math.abs(x - soles[0]));
      const worst = Math.max(...displacements);
      assert.ok(worst <= 8, `${name} facing ${face} slid ${worst.toFixed(1)}u at t${displacements.indexOf(worst)} ` +
        `(rear soles t0 onward ${soles.map(x => x.toFixed(1)).join(', ')})`);
    }
  });
}
