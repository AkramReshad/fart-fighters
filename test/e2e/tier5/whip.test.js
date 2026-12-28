'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { readSheet } = require('../../../tools/webp-sheet.js');
const { REPO_ROOT, loadRuntimeVm } = require('../lib/harness.js');

function playSwitchHeel(ff, slot, wall) {
  const { sim, anim } = ff;
  const vip = sim.CH.findIndex(({ id }) => id === 'vip');
  const rex = sim.CH.findIndex(({ id }) => id === 'rex');
  const state = sim.newMatch(slot ? rex : vip, slot ? vip : rex, 0);
  const viper = state.f[slot];
  const opponent = state.f[1 - slot];
  const facing = viper.f;
  state.phase = 'fight';
  opponent.x = wall ? (facing > 0 ? sim.XR : sim.XL) - facing * 50 : sim.W / 2 + facing * 103;
  viper.x = opponent.x - facing * 206;
  const awayFart = (facing > 0 ? sim.B.L : sim.B.R) | sim.B.S;
  const actor = anim.makeActor(vip);
  const smears = [];
  const contacts = [];
  const hitstop = [];
  let windup;
  let drawing;
  for (let frame = 0; frame < 90; frame++) {
    const input = frame === 0 ? awayFart : 0;
    const wasStopped = state.stop > 0;
    state.ev.length = 0;
    sim.step(state, slot ? 0 : input, slot ? input : 0);
    anim.advance(actor, viper, state);
    if (viper.mv !== 'vip_sb') continue;
    const { clip, number, smear } = actor.pose;
    if (viper.t === 43) windup = [clip, number];
    if (smear) {
      smears.push([viper.t, viper.f, clip, number]);
      const canvas = {
        save() {}, restore() {}, translate() {},
        scale(x) { drawing = { x }; },
        drawImage(image, x, y, w, h) { Object.assign(drawing, { image, x0: x, y0: y, w, h }); }
      };
      anim.drawActor(canvas, actor, { pose: actor.pose, face: viper.f, x: viper.x, y: viper.y });
    }
    for (const event of state.ev) {
      if (event.k === 'hit') contacts.push([viper.t, event.v, event.blk, clip, number]);
    }
    if (wasStopped) hitstop.push([viper.t, clip, number, !!smear]);
  }
  return { facing, smears, drawing, contacts, hitstop, windup };
}

test('Switch Heel renders a dedicated whip for one tick and freezes the sharp contact in both directions', async () => {
  class AtlasImage {
    set src(url) {
      this.sheet = readSheet(path.join(REPO_ROOT, 'src', url));
      this.onload();
    }
  }
  const ff = loadRuntimeVm(['sim', 'cels', 'emissions', 'stance', 'vip-frames', 'vip', 'anim'], { Image: AtlasImage });
  await ff.cels.load(['vip']);
  for (const slot of [0, 1]) {
    const { facing, smears, drawing, contacts, hitstop } = playSwitchHeel(ff, slot, false);
    assert.deepEqual(smears.map(([tick, face, clip]) => [tick, face, clip]), [[43, -facing, 'whip']]);
    assert.ok(smears[0][3] > 4, 'the drawing must use a new slot after the four original whip cels');
    assert.equal(drawing.x, -facing, 'the painted cel must face back toward the crossed opponent');
    const legacy = Array.from(ff.vipFrames.whip[1]).slice(0, 4);
    assert.notDeepEqual([drawing.x0, drawing.y0, drawing.w, drawing.h], legacy, 'the atlas must use dedicated art');
    const { image: { sheet }, x0, y0, w, h } = drawing;
    assert.ok(x0 >= 0 && y0 >= 0 && x0 + w <= sheet.w && y0 + h <= sheet.h, 'the cel is inside the atlas');
    assert.ok(sheet.visible(x0 + Math.floor(w / 2), y0 + Math.floor(h / 2)), 'the atlas contains Viper at cel center');
    assert.deepEqual(contacts, [[44, 1 - slot, 0, 'heel', 4]]);
    assert.deepEqual(hitstop, Array.from({ length: 7 }, () => [44, 'heel', 4, false]));
  }
});

test('Switch Heel folds at the wall without flashing the whip or dealing damage', () => {
  const ff = loadRuntimeVm(['sim', 'cels', 'emissions', 'stance', 'vip-frames', 'vip', 'anim']);
  const { smears, contacts, windup } = playSwitchHeel(ff, 0, true);
  assert.deepEqual(windup, ['heel', 2]);
  assert.deepEqual(smears, []);
  assert.deepEqual(contacts, []);
});
