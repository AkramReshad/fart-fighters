'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { poseToSpec, prepare, rasterize } = require('../../../tools/atlas-packer.js');
const { readPng, readSheet, trimPng } = require('../../../tools/pack-fighter.js');
const { loadRuntimeVm, REPO_ROOT, ROSTER_NEWER10 } = require('../lib/harness.js');

class AtlasImage {
  set src(url) {
    this.sheet = readSheet(path.join(REPO_ROOT, 'src', url));
    this.onload();
  }
}

const ff = loadRuntimeVm([
  'sim', 'cels', 'emissions', 'stance',
  ...ROSTER_NEWER10.flatMap(id => [`${id}-frames`, id]), 'anim'
], { Image: AtlasImage });

function expectedContact(id, move, tick) {
  const artDir = path.join(REPO_ROOT, 'art', id);
  const moveDir = path.join(artDir, 'frames', move);
  const fighter = JSON.parse(fs.readFileSync(path.join(artDir, 'fighter.json'), 'utf8'));
  const source = JSON.parse(fs.readFileSync(path.join(moveDir, 'move.json'), 'utf8'));
  const contact = source.timeline.find(entry => entry.tick <= tick && tick < entry.tick + entry.duration);
  assert.equal(contact?.phase, 'contact', `${id} ${move} needs a source drawing on impact tick ${tick}`);
  const pose = source.poses.find(entry => entry.id === contact.pose);
  const file = path.join(moveDir, pose.file);
  const image = readPng(file);
  const cell = trimPng(image, file);
  // Rasterize only the authored PNG named by the source timeline. No atlas
  // slot, packed move metadata or packed pixels participate in the reference.
  const { w, h, scale } = prepare(cell, poseToSpec(cell, pose, source, fighter), fighter.density, false);
  return { w, h, pixels: rasterize(image, cell, scale, w, h), pose: pose.id };
}

function drawContact(id, move, input, tick) {
  const { sim, anim } = ff;
  const ch = sim.CH.findIndex(fighter => fighter.id === id);
  const state = sim.newMatch(ch, 0, 0);
  state.phase = 'fight';
  const [f, opponent] = state.f;
  f.x = sim.W / 2 - 300;
  opponent.x = sim.W / 2 + 300;
  const actor = anim.makeActor(ch);
  for (let frame = 0; frame <= tick; frame++) {
    sim.step(state, frame === 0 ? input : 0, 0);
    anim.advance(actor, f, state);
  }
  assert.deepEqual([f.mv, f.t], [move, tick], `${id} must reach the intended impact tick without hitstop`);
  let drawing;
  anim.drawActor({
    save() {}, restore() {}, translate() {}, scale() {},
    drawImage(image, x, y, w, h) { drawing = { sheet: image.sheet, x, y, w, h }; }
  }, actor, { pose: actor.pose, face: f.f, x: f.x, y: f.y });
  assert.ok(drawing, `${id} ${move} must draw an atlas tile`);
  return drawing;
}

function meanPixelError({ sheet, x, y, w, h }, expected) {
  let error = 0;
  let alpha = 0;
  for (let row = 0; row < h; row++) {
    for (let col = 0; col < w; col++) {
      const i = ((y + row) * sheet.w + x + col) * 4;
      const j = (row * w + col) * 4;
      const actualAlpha = sheet.pixels[i + 3];
      const sourceAlpha = expected[j + 3];
      alpha += Math.max(actualAlpha, sourceAlpha);
      error += Math.abs(actualAlpha - sourceAlpha) * 255;
      for (let channel = 0; channel < 3; channel++) {
        error += Math.abs(sheet.pixels[i + channel] * actualAlpha - expected[j + channel] * sourceAlpha);
      }
    }
  }
  return error / (alpha * 4);
}

for (const id of ROSTER_NEWER10) {
  test(`T5 ${id} draws the authored jab and kick contact pixels from its game atlas`, async (t) => {
    t.after(() => ff.cels.get(id).dispose());
    await ff.cels.load([id]);
    for (const [move, input] of [['jab', ff.sim.B.P], ['kick', ff.sim.B.K]]) {
      const tick = ff.sim.M[move].hit[0].a[0];
      const expected = expectedContact(id, move, tick);
      const actual = drawContact(id, move, input, tick);
      const label = `${id} ${move} impact should draw ${expected.pose}`;
      assert.deepEqual([actual.w, actual.h], [expected.w, expected.h], `${label} at source dimensions`);
      const error = meanPixelError(actual, expected.pixels);
      // A small premultiplied RGB/alpha error is expected from lossy WebP.
      assert.ok(error <= 8, `${label} (mean pixel error ${error.toFixed(2)}, limit 8)`);
    }
  });
}
