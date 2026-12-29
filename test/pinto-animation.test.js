'use strict';

const assert = require('node:assert/strict');
const { join } = require('node:path');
const { test } = require('node:test');
const { readSheet } = require('../tools/webp-sheet.js');
const { loadRuntimeVm } = require('./e2e/lib/harness.js');

const root = join(__dirname, '..');
const { sim, anim } = loadRuntimeVm(['sim', 'cels', 'emissions', 'stance', 'pin-frames', 'pin', 'anim'], {}, root);
const atlas = readSheet(join(root, 'src', 'pin.webp'));
const ch = sim.CH.findIndex(fighter => fighter.id === 'pin');

function fight(face) {
  const state = sim.newMatch(ch, 0, 1);
  const [fighter, rival] = state.f;
  state.phase = 'fight';
  fighter.f = face;
  rival.f = -face;
  fighter.x = (sim.W - face * 600) / 2;
  rival.x = sim.W - fighter.x;
  const actor = anim.makeActor(ch);
  function step(input = 0) {
    sim.step(state, input, 0);
    anim.advance(actor, fighter, state);
    return actor.art.drawing(actor.pose);
  }
  return { state, fighter, actor, step };
}

function jump(face) {
  const { fighter, step } = fight(face);
  const guard = step();
  let tuck = step(sim.B.U);
  for (let tick = 0; tick < 20 && fighter.st === 'jump' && fighter.t < 19; tick++) tuck = step();
  assert.equal(fighter.st, 'jump');
  assert.equal(fighter.t, 19);
  return { fighter, guard, tuck, step };
}

function inkSpan({ rect: [left, top, w, h, pivotX], density, number }, start, end) {
  let min = Infinity, max = -Infinity;
  for (let y = Math.max(0, Math.floor(start * density)); y < Math.min(h, end * density); y++) {
    for (let x = 0; x < w; x++) {
      if (atlas.pixels[((top + y) * atlas.w + left + x) * 4 + 3] < 160) continue;
      const offset = ((x + .5) / density - pivotX) * Math.sign(number);
      min = Math.min(min, offset);
      max = Math.max(max, offset);
    }
  }
  assert.ok(min < max, 'expected visible ink in the selected band');
  return { span: max - min, reach: max };
}

// Include the dipped front brim while staying above either hand.
const brim = drawing => inkSpan(drawing, 0, 47).span;

test('Pinto keeps his hat on scale from the jump tuck into either air attack', () => {
  for (const face of [1, -1]) {
    for (const [button, move] of [[sim.B.P, 'jp'], [sim.B.K, 'jk']]) {
      const { fighter, guard, tuck, step } = jump(face);
      const chamber = step(button);
      assert.equal(fighter.mv, move);
      const widths = [guard, tuck, chamber].map(brim);
      const [standing, folded, attacking] = widths;
      const label = `${move} facing ${face}: brim widths ${widths.map(width => width.toFixed(1)).join(', ')}`;
      assert.ok(Math.abs(folded - attacking) <= 7, label);
      assert.ok(Math.abs(standing - attacking) <= 11, label);
    }
  }
});

function crownAndRearSole(drawing, fighter, pose, { sx = 1, sy = 1 } = {}) {
  const { rect: [left, top, width, height, pivotX, pivotY], density, number } = drawing;
  const originY = Math.round(fighter.y - pose.lift);
  const originX = Math.round(fighter.x + fighter.f * pose.dx);
  let crown = Infinity, rearSum = 0, rearSamples = 0;
  for (let row = 0; row < height; row++) {
    const y = originY + ((row + .5) / density - pivotY) * sy;
    const floorBand = y >= sim.GY - 5 && y <= sim.GY + 1;
    if (!floorBand && y >= crown) continue;
    for (let col = 0; col < width; col++) {
      if (atlas.pixels[((top + row) * atlas.w + left + col) * 4 + 3] < 160) continue;
      crown = Math.min(crown, y);
      const x = originX + fighter.f * Math.sign(number) * ((col + .5) / density - pivotX) * sx;
      if (floorBand && (x - fighter.x) * fighter.f < -27) {
        rearSum += x;
        rearSamples++;
      }
    }
  }
  return { crown, rearSole: rearSamples ? rearSum / rearSamples : null };
}

test('Pinto stages the jump load and extension over his planted rear boot', () => {
  for (const face of [1, -1]) {
    const { state, fighter, actor, step } = fight(face);
    const sample = (input) => {
      const drawing = step(input);
      const scale = anim.effects(actor, fighter, state.frame, false);
      const ink = crownAndRearSole(drawing, fighter, actor.pose, scale);
      const [, , , height, , pivotY] = drawing.rect;
      const bottom = Math.round(fighter.y - actor.pose.lift) + (height / drawing.density - pivotY) * scale.sy;
      return { ...ink, bottom, rootY: fighter.y };
    };
    const guard = sample(0);
    const load = sample(sim.B.U);
    const extension = sample(0);
    const ascent = sample(0);
    const label = `jump facing ${face}`;
    assert.equal(load.rootY, sim.GY, label + ' skipped the grounded load');
    assert.ok(guard.rearSole !== null && load.rearSole !== null, label + ' lost rear-foot contact');
    assert.ok(Math.abs(load.rearSole - guard.rearSole) <= 8, label + ' slid the rear boot');
    const dip = load.crown - guard.crown;
    const rise = load.crown - extension.crown;
    assert.ok(dip >= 8 && dip <= 32 && rise >= 22 && rise <= 57, label + ` dipped ${dip.toFixed(1)}u then rose ${rise.toFixed(1)}u`);
    assert.ok(extension.rootY < sim.GY && extension.bottom <= sim.GY + 1, label + ' drew an airborne boot through the floor');
    assert.ok(ascent.crown <= extension.crown + 5, label + ' bounced down after extending');
  }
});

test('Buckaroo rises off a planted rear boot and keeps rising through its first tuck', () => {
  const release = sim.M.pin_sd.spawn[0].t;
  for (const face of [1, -1]) {
    const { state, fighter, actor, step } = fight(face);
    fighter.mt = 60;
    let drawing = step(sim.B.D | sim.B.S);
    assert.equal(fighter.mv, 'pin_sd');
    let previous;
    for (let tick = 0; tick <= release + 5; tick++) {
      assert.equal(fighter.t, tick);
      assert.equal(state.pr.filter(projectile => projectile.k === 'spur').length, tick > release ? 1 : 0);
      if (tick >= release - 3) {
        const sample = crownAndRearSole(drawing, fighter, actor.pose);
        const label = `Buckaroo facing ${face} at action tick ${tick}`;
        assert.ok(Number.isFinite(sample.crown), label + ' has no visible crown');
        assert.equal(fighter.y === sim.GY, tick <= release, label + ' changed takeoff timing');
        if (previous) {
          const change = sample.crown - previous.crown;
          assert.ok(change >= (tick <= release ? -30 : -45) && change <= 3, label + ` moved the crown ${change.toFixed(1)}u`);
        }
        if (tick <= release) {
          assert.notEqual(sample.rearSole, null, label + ' lost the rear boot plant');
          if (previous) assert.ok(Math.abs(sample.rearSole - previous.rearSole) <= 6, label + ' slid the rear boot');
        }
        previous = sample;
      }
      drawing = step();
    }
  }
});

test('Buckaroo keeps Pinto’s brim on scale from the loaded crouch to airborne recovery', () => {
  for (const face of [1, -1]) {
    const { fighter, step } = fight(face);
    fighter.mt = 60;
    const guard = brim(step());
    let drawing = step(sim.B.D | sim.B.S);
    let tick = 0;
    while (fighter.mv === 'pin_sd' && tick < sim.M.pin_sd.dur) {
      const span = brim(drawing);
      const label = `Buckaroo facing ${face} at action tick ${fighter.t}: brim ${span.toFixed(1)}u, guard ${guard.toFixed(1)}u`;
      assert.ok(Math.abs(span - guard) <= 13, label);
      drawing = step();
      tick++;
    }
    assert.ok(tick > sim.M.pin_sd.spawn[0].t, 'expected Buckaroo to progress into flight');
  }
});

test('Pinto withdraws his kicking boot through a partial recoil before closing the chamber', () => {
  for (const face of [1, -1]) {
    const { fighter, step } = jump(face);
    const reaches = new Map();
    let drawing = step(sim.B.K);
    for (let tick = 0; tick < 34 && fighter.mv === 'jk'; tick++) {
      if ([24, 25, 27].includes(fighter.t)) {
        const h = drawing.rect[3] / drawing.density;
        // The lower body band excludes a reaching wrist from the boot extent.
        reaches.set(fighter.t, inkSpan(drawing, h * .60, h).reach);
      }
      drawing = step();
    }
    assert.equal(reaches.size, 3, 'expected a complete air-kick retraction');
    const [extended, recoil, chamber] = reaches.values();
    const label = `facing ${face}: boot reaches ${[extended, recoil, chamber].map(reach => reach.toFixed(1)).join(', ')}`;
    assert.ok(extended > recoil + 8 && recoil > chamber + 10, label);
  }
});
