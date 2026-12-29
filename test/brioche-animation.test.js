'use strict';

const assert = require('node:assert/strict');
const { join } = require('node:path');
const { test } = require('node:test');
const { readSheet } = require('../tools/webp-sheet.js');
const { loadRuntimeVm, REPO_ROOT } = require('./e2e/lib/harness.js');

class AtlasImage {
  set src(url) {
    this.sheet = readSheet(join(REPO_ROOT, 'src', url));
    this.onload();
  }
}

// Brioche's pale toque is the largest cream island near the top of these
// drawings. Its principal-axis extent tolerates a tilted head and excludes
// the separate cream cuffs and colored mitts.
function crownWidth({ sheet, left, top, width, height, unitX, unitY }, label) {
  const rows = Math.min(height, Math.ceil(75 / unitY));
  const mask = new Uint8Array(rows * width);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < width; x++) {
      const i = ((top + y) * sheet.w + left + x) * 4;
      const r = sheet.pixels[i], g = sheet.pixels[i + 1], b = sheet.pixels[i + 2];
      if (sheet.pixels[i + 3] >= 128 && r >= 145 && g >= 112 && b >= 88 &&
          g >= .66 * r && b >= .55 * r && r > g) mask[y * width + x] = 1;
    }
  }
  let crown = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    mask[i] = 0;
    const patch = [i];
    for (let n = 0; n < patch.length; n++) {
      const x = patch[n] % width, y = Math.floor(patch[n] / width);
      for (let yy = Math.max(0, y - 1); yy <= Math.min(rows - 1, y + 1); yy++) {
        for (let xx = Math.max(0, x - 1); xx <= Math.min(width - 1, x + 1); xx++) {
          const next = yy * width + xx;
          if (mask[next]) {
            mask[next] = 0;
            patch.push(next);
          }
        }
      }
    }
    if (Math.floor(i / width) * unitY <= 38 && patch.length > crown.length) crown = patch;
  }
  assert.ok(crown.length * unitX * unitY >= 500, label + ' has no measurable toque crown');

  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  for (const i of crown) {
    const x = (i % width) * unitX, y = Math.floor(i / width) * unitY;
    sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
  }
  const horizontal = sxx - sx * sx / crown.length;
  const vertical = syy - sy * sy / crown.length;
  const tilt = Math.atan2(2 * (sxy - sx * sy / crown.length), horizontal - vertical) / 2;
  const cos = Math.cos(tilt), sin = Math.sin(tilt);
  let lo = Infinity, hi = -Infinity;
  for (const i of crown) {
    const offset = (i % width) * unitX * cos + Math.floor(i / width) * unitY * sin;
    lo = Math.min(lo, offset);
    hi = Math.max(hi, offset);
  }
  return hi - lo + Math.max(unitX, unitY);
}

function fighterInk({ anim }, actor, fighter, label) {
  let tile, scaleX, scaleY;
  // Measure the packed drawing at game scale, before the brief jump effects.
  anim.drawActor({
    save() {}, restore() {}, translate() {},
    scale(x, y) { scaleX = Math.abs(x); scaleY = Math.abs(y); },
    drawImage(image, left, top, width, height, _x, _y, drawWidth, drawHeight) {
      tile = { sheet: image.sheet, left, top, width, height,
        unitX: drawWidth * scaleX / width, unitY: drawHeight * scaleY / height };
    }
  }, actor, { pose: actor.pose, x: fighter.x, y: fighter.y, face: fighter.f });
  assert.ok(tile, label + ' did not draw from the combat atlas');
  return crownWidth(tile, label);
}

test('Brioche keeps his toque scale through jumps and both air normals', async t => {
  const FF = loadRuntimeVm(['sim', 'cels', 'emissions', 'stance', 'bri-frames', 'bri', 'anim'], { Image: AtlasImage });
  const { sim, anim, cels } = FF;
  const { B } = sim;
  const ch = sim.CH.findIndex(fighter => fighter.id === 'bri');
  await cels.load(['bri']);
  t.after(() => cels.get('bri').dispose());

  const issues = [];
  const show = width => width.toFixed(1) + 'u';
  // Measured steady guard spans 90–97u around a 93.5u opening crown.
  // Allow 10% either way across poses and up to 12% across one cel change.
  for (const face of [1, -1]) {
    const widths = new Map();
    for (const [label, move, gap, pressAt, hit] of [
      ['neutral', null, 600, 0, false],
      ['JP at apex', 'jp', 141, 20, true],
      ['JK at apex', 'jk', 118, 20, true],
      ['early JP on whiff', 'jp', 600, 8, false],
      ['early JK on whiff', 'jk', 600, 8, false]
    ]) {
      const state = sim.newMatch(ch, 0, 1);
      state.phase = 'fight';
      const [f, rival] = state.f;
      f.f = face;
      rival.f = -face;
      f.x = (sim.W - face * gap) / 2;
      rival.x = sim.W - f.x;
      const actor = anim.makeActor(ch);
      const input = move === 'jk' ? B.K : B.P;
      let guard, previous, lastAttackTick = -1;
      let airborne = false;
      const end = move ? 70 : 110;
      for (let frame = 0; frame <= end; frame++) {
        if (frame) {
          state.ev.length = 0;
          sim.step(state, frame === 1 ? B.U : frame === pressAt ? input : 0, 0);
        }
        anim.advance(actor, f, state);
        airborne ||= f.y < sim.GY;
        if (f.mv && f.mv === move) lastAttackTick = Math.max(lastAttackTick, f.t);
        const { clip, number } = actor.art.drawing(actor.pose);
        const cel = clip + ':' + number;
        if (cel === previous?.cel) continue;
        const at = label + ' facing ' + (face > 0 ? 'right' : 'left') + ' frame ' + frame +
          (f.mv ? ' (' + f.mv + ' t' + f.t + ')' : '');
        if (!widths.has(cel)) widths.set(cel, fighterInk(FF, actor, f, at + ' ' + cel));
        const width = widths.get(cel);
        guard ??= width;
        if (width / guard < .90 || width / guard > 1.10) {
          issues.push(at + ' ' + cel + ' crown ' + show(width) + ' vs guard ' + show(guard));
        }
        if (previous && Math.max(previous.width, width) / Math.min(previous.width, width) > 1.12) {
          issues.push(at + ' ' + previous.cel + ' ' + show(previous.width) + ' → ' + cel + ' ' + show(width));
        }
        previous = { cel, width };
      }
      assert.ok(airborne, label + ' did not leave the ground');
      assert.equal(f.st, 'idle', label + ' did not recover to guard');
      if (move) {
        assert.ok(lastAttackTick > sim.M[move].hit[0].a[1], label + ' did not expose attack recovery');
        assert.equal(rival.hp < 100, hit, label + ' did not exercise the intended hit or whiff');
      }
    }
  }
  assert.equal(issues.length, 0, 'Brioche crown scale changed across displayed poses:\n' + issues.join('\n'));
});
