const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const context = vm.createContext({});
context.window = context;
for (const file of ['sim', 'cels', 'gas-frames', 'gas', 'anim']) {
  const path = join(__dirname, '../src', file + '.js');
  vm.runInContext(readFileSync(path, 'utf8'), context, { filename: path });
}
const { anim, sim, gasFrames: atlas } = context.FF;
const { B } = sim;
const gaston = sim.CH.findIndex(c => c.id === 'gas');
const rex = sim.CH.findIndex(c => c.id === 'rex');

function duel(gap, face = 1, opponent = rex) {
  const state = sim.newMatch(gaston, opponent, 1);
  state.phase = 'fight';
  const [f, rival] = state.f;
  f.f = face; rival.f = -face;
  f.x = (sim.W - face * gap) / 2; rival.x = f.x + face * gap;
  f.mt = 100;
  const actor = anim.makeActor(gaston);
  function step(a = 0, b = 0) {
    state.ev.length = 0;
    sim.step(state, a, b);
    actor.art.advance(actor, f, state);
    return actor.pose;
  }
  return { actor, f, rival, state, step };
}

// Use the actual packed width and pivot to locate the tip of each painted blade.
function effects({ actor, f }) {
  const calls = [];
  const art = {
    effect(ctx, name, tick, x, y, angle, size, width) {
      const clip = atlas[name], [, , w, , px] = clip[Math.floor(tick / 2) % clip.length];
      const length = ((w - 2) / atlas.density - px) * width;
      calls.push({ name, tick, x, y, angle, size, width,
        tipX: x + Math.cos(angle) * length, tipY: y + Math.sin(angle) * length });
    }
  };
  const ctx = { save() {}, beginPath() {}, rect() {}, clip() {}, restore() {} };
  actor.art.jet(ctx, { ...actor, art }, f);
  actor.art.foreground(ctx, { ...actor, art }, f);
  return calls;
}

test('a held direction starts a fresh step after rising, landing or changing sides', () => {
  for (const [action, gap] of [['rise', 420], ['land', 610], ['cross', 190]]) {
    const { f, step } = duel(gap);
    if (action === 'rise') {
      for (let i = 0; i < 9; i++) step(B.D);
    } else {
      step(B.U | B.R);
      for (let i = 0; i < 60 && sim.airborne(f); i++) step(B.R);
      assert.equal(f.st, 'idle');
    }
    const face = action === 'cross' ? -1 : 1;
    const fresh = duel(500, face), guard = fresh.step();
    let pose;
    for (let i = 0; i < 10; i++) {
      pose = step(B.R);
      if (pose.clip === guard.clip) break;
    }
    assert.equal(f.f, face);
    assert.deepEqual(pose, guard, action + ' skipped guard');
    for (let i = 0; i < 7; i++) {
      const actual = step(B.R), expected = fresh.step(B.R);
      assert.equal(actual.clip, expected.clip, action);
      assert.equal(actual.number, expected.number, action);
      assert.ok(Math.abs(actual.dx - expected.dx) < .01, action + ' skipped the plant');
    }
  }
});

test('a missed kick holds the support foot while its combat pivot moves forward', () => {
  for (const face of [1, -1]) {
    const { step, f } = duel(360, face);
    const start = f.x;
    for (let t = 0; t <= sim.M.kick.hit[0].a[1]; t++) {
      const pose = step(t ? 0 : B.K);
      assert.equal(f.x + face * pose.dx, start);
    }
    assert.ok((f.x - start) * face > 10);
  }
});

test('letting go against a wall finishes the same brake as holding the direction', () => {
  for (const side of [-1, 1]) for (const hold of [1, 2]) {
    const moving = duel(500, side), released = duel(500, side);
    for (const match of [moving, released]) {
      match.f.x = side > 0 ? sim.XL + 32 : sim.XR - 32;
      match.step();
    }
    const away = side > 0 ? B.L : B.R;
    for (let i = 0; i < 11 + hold; i++) {
      moving.step(away);
      released.step(away);
    }
    assert.equal(moving.f.x, side > 0 ? sim.XL : sim.XR);
    const plant = moving.actor.pose;
    assert.notEqual(plant.clip, 'idle');
    for (let i = hold; i < 3; i++) {
      assert.deepEqual(moving.step(away), plant);
      assert.deepEqual(released.step(), plant);
    }
    assert.equal(moving.step(away).clip, 'idle');
    assert.equal(released.step().clip, 'idle');
  }
});

test('a held crouch keeps the low guard on the idle tick after each low attack', () => {
  for (const key of [B.P, B.K]) {
    const { step, actor, f } = duel(480);
    for (let t = 0; t < 8; t++) step(B.D);
    step(B.D | key);
    let neutral = false;
    for (let t = 0; t < 38; t++) {
      step(B.D);
      if (f.st === 'idle') neutral = true;
      assert.ok(f.y - actor.head.y < 195, 'popped up on ' + f.st + ' tick ' + f.t);
    }
    assert.ok(neutral);
    assert.equal(f.st, 'crouch');
  }
});

test('the counter holds the incoming kick on the glove, then thrusts from the rear to its live reach', () => {
  for (const face of [1, -1]) {
    const match = duel(165, face), { state, f, rival, actor, step } = match;
    step(B.S | (face > 0 ? B.L : B.R), B.K);
    for (let i = 0; i < 8; i++) step();
    assert.equal(state.ev[0].k, 'parry');
    assert.ok(state.stop > 0);
    const contact = actor.pose;
    while (state.stop) {
      assert.equal(rival.mv, 'kick');
      assert.deepEqual(actor.pose, contact);
      assert.equal(effects(match).length, 0);
      step();
    }
    for (let i = 0; i < 8; i++) step();
    const [blade] = effects(match);
    assert.equal(blade.name, 'blade');
    assert.deepEqual([blade.x, blade.y], [actor.butt.x, actor.butt.y]);
    const [x, y, w, h] = sim.hitBox(f, sim.M[f.mv].hit[0]);
    assert.ok(Math.abs(blade.tipX - (face > 0 ? x + w : x)) < 5);
    assert.ok(blade.tipY >= y && blade.tipY <= y + h);
  }
});

test('Crescent Cut hands off a visible blade tip to the low projectile on both sides', () => {
  for (const face of [1, -1]) {
    const match = duel(540, face), { state, f, actor, step } = match;
    step(B.S);
    for (let t = 0; t < 25 && !state.pr.length; t++) step();
    const wave = state.pr[0], [blade] = effects(match);
    assert.equal(wave.k, 'wave');
    assert.equal(Math.sign(wave.vx), face);
    assert.ok((actor.butt.x - f.x) * face > 40);
    assert.equal(blade.x, actor.butt.x);
    assert.equal(blade.y, actor.butt.y);
    assert.deepEqual(actor.art.releaseOrigin({ mv: f.mv, t: f.t, x: f.x, y: f.y, dir: f.f }), actor.butt);
    assert.ok(Math.abs(blade.tipX - wave.x) < 30 && Math.abs(blade.tipY - wave.y) < 10);
    for (let i = 0; i < 8; i++) step();
    assert.equal(effects(match).length, 0);
    assert.ok((wave.x - actor.butt.x) * face > 125);
  }
});

test('the apex kick clears the HUD and meets a grounded defender on the way down', () => {
  for (const face of [1, -1]) {
    const { f, step, state } = duel(328, face);
    let contact = false;
    for (let tick = 0; tick < 50; tick++) {
      const pose = step(tick === 0 ? B.U | (face === 1 ? B.R : B.L) : tick === 18 ? B.K : 0);
      if (f.mv !== 'jk') continue;
      const [, , , h, , pivot] = atlas[pose.clip][pose.number - 1];
      const top = f.y - pose.lift - pivot;
      assert.ok(top > 75, 'clipped the HUD on kick tick ' + f.t);
      const hit = state.ev.find(e => e.k === 'hit');
      if (hit) {
        const toe = top + (h - 2) / atlas.density;
        assert.ok(Math.abs(toe - hit.y) < 12);
        contact = true;
      }
    }
    assert.ok(contact);
  }
});

test('the somersault turns upside down and stops emitting on the landing tick', () => {
  for (const face of [1, -1]) {
    const match = duel(570, face), { step, f, actor } = match;
    step((face === 1 ? B.R : B.L) | B.S);
    let inverted = false, landed = false;
    for (let t = 0; t < 44; t++) {
      step();
      if (sim.airborne(f)) {
        const [blade] = effects(match);
        assert.equal(blade.x, actor.butt.x);
        assert.equal(blade.y, actor.butt.y);
        if (actor.head.y > actor.butt.y + 75 && blade.tipY < blade.y) inverted = true;
      } else if (match.state.ev.some(e => e.k === 'land')) {
        landed = true;
        assert.equal(effects(match).length, 0);
      }
    }
    assert.ok(inverted && landed);
  }
});

test('Whirlwind freezes the complete two-layer slash during each hit', () => {
  const match = duel(171), { state, step, actor, rival } = match;
  step(B.D | B.S);
  let contacts = 0;
  for (let t = 0; t < 42; t++) {
    const pose = step();
    if (!state.stop) continue;
    contacts++;
    const art = effects(match);
    assert.equal(art.filter(v => v.name === 'blade').length, 1);
    assert.equal(art.filter(v => v.name === 'spiral').length, 2);
    while (state.stop > 0) {
      step();
      assert.deepEqual(actor.pose, pose);
      assert.deepEqual(effects(match), art);
    }
  }
  assert.equal(contacts, 2);
  assert.ok(rival.hp < 90);
});

test('Excali-Butt dives forward, inverts and sweeps the blade into the first active hit', () => {
  for (const face of [1, -1]) {
    const match = duel(540, face), { state, step, actor, f } = match;
    step(B.X);
    let dive = false, inverted = false, impact;
    for (let i = 0; i < 90 && !impact; i++) {
      const pose = step();
      if (!sim.airborne(f)) continue;
      const [blade] = effects(match);
      assert.equal(blade.x, actor.butt.x);
      assert.equal(blade.y, actor.butt.y);
      const top = f.y - pose.lift - atlas[pose.clip][pose.number - 1][5];
      assert.ok(top > 100 && blade.tipY > 100, 'clipped the nameplate on tick ' + f.t);
      const forward = (actor.head.x - actor.butt.x) * face;
      if (forward > 95 && actor.head.y < actor.butt.y) dive = true;
      if (dive && actor.head.y > actor.butt.y + 80 && blade.tipY < blade.y) inverted = true;
      impact = state.ev.find(e => e.k === 'hit');
      if (impact) {
        assert.ok(inverted, 'missing the head-first forward flip before contact');
        assert.equal(f.t, sim.M.gas_sx.hit[0].a[0]);
        assert.ok((blade.tipX - impact.x) * face >= -5, 'the sword fell short of the hit');
        while (state.stop > 0) {
          assert.deepEqual(step(), pose);
          assert.deepEqual(effects(match), [blade]);
        }
      }
    }
    assert.ok(impact);
  }
});

test('Excali-Butt lowers the point to the defender’s crouching guard', () => {
  for (const [face, gap] of [[1, 515], [-1, 330]]) {
    const match = duel(gap, face), { state, step } = match;
    const block = B.D | (face === 1 ? B.R : B.L);
    let hit;
    for (let t = 0; t < 90 && !hit; t++) {
      step(t ? 0 : B.X, block);
      hit = state.ev.find(e => e.k === 'hit');
    }
    assert.ok(hit?.blk);
    const [blade] = effects(match);
    assert.ok(Math.hypot(blade.tipX - hit.x, blade.tipY - hit.y) < 5);
  }
});

test('a super out of a step keeps the same salute on rejoin, starting at activation', () => {
  const { state, step, actor } = duel(560);
  for (let i = 0; i < 8; i++) step(B.R);
  step(B.X);
  assert.equal(state.stop, 36);
  while (state.stop > 0) {
    const copy = sim.snapshot(state), fresh = anim.makeActor(gaston);
    anim.advance(fresh, copy.f[0], copy);
    assert.deepEqual(fresh.pose, actor.pose, 'different salute at ' + state.stop);
    step();
  }
});

test('a crouching launch keeps the point on the low strike through the freeze, even on wake-up', () => {
  for (const face of [-1, 1]) for (const wake of [0, 9, 1]) {
    const match = duel(wake ? 370 : 460, face), { state, step } = match;
    if (wake) Object.assign(match.rival, { st: 'down', t: wake });
    let hit, prior;
    for (let i = 0; i < 100 && !hit; i++) {
      step(i ? 0 : B.X, B.D);
      hit = state.ev.find(e => e.k === 'hit');
      if (!hit && match.f.t > 33) prior = effects(match)[0];
    }
    assert.ok(hit && !hit.blk);
    assert.equal(match.rival.st, 'airhit');
    if (wake) assert.equal(match.f.t, 56 - wake);
    assert.ok(Math.abs(prior.tipY - hit.y) < 5, 'tip left the strike line before tick ' + match.f.t);
    assert.ok(state.stop > 0);
    do {
      const [blade] = effects(match);
      assert.ok(Math.hypot(blade.tipX - hit.x, blade.tipY - hit.y) < 5,
        'tip at ' + blade.tipY + ', low hit at ' + hit.y);
      step();
    } while (state.stop);
  }
});

test('a rejoin preserves the slash during recoil, armor, block stun and landing', () => {
  const titan = sim.CH.findIndex(c => c.id === 'tit');
  for (const [defender, gap, key, response] of [
    [rex, 460, B.D, 'airhit'], [rex, 460, B.D | B.R, 'block'], [titan, 730, B.L | B.S, 'atk']
  ]) {
    const match = duel(gap, 1, defender);
    const { state, step, rival } = match;
    rival.mt = 100;
    let struck = false, landed = false;
    for (let t = 0; t < 130 && !landed; t++) {
      const counter = defender === titan ? t === 60 : !struck;
      step(t ? 0 : B.X, counter ? key : 0);
      if (!struck) {
        if (!state.ev.some(e => e.k === 'hit')) continue;
        if (defender === titan) assert.ok(state.ev.some(e => e.k === 'armor'));
        assert.equal(rival.st, response);
        struck = true;
      }
      const copy = sim.snapshot(state), actor = anim.makeActor(gaston);
      actor.art.advance(actor, copy.f[0], copy);
      assert.deepEqual(effects({ actor, f: copy.f[0] }), effects(match), response + ' tick ' + t);
      landed = state.ev.some(e => e.k === 'slam');
    }
    assert.ok(landed, response);
  }
});

test('a miss over a downed opponent folds the blade toward the landing point', () => {
  for (const face of [-1, 1]) {
    const match = duel(370, face), { step, state } = match;
    Object.assign(match.rival, { st: 'down', t: 0 });
    let tip, landed = false;
    for (let i = 0; i < 120; i++) {
      step(i ? 0 : B.X, B.D);
      assert.equal(match.rival.hp, 100);
      if (match.f.t === 55) tip = effects(match)[0];
      const slam = state.ev.find(e => e.k === 'slam');
      if (!slam) continue;
      assert.ok(tip);
      assert.ok(Math.hypot(tip.tipX - slam.x, tip.tipY - slam.y) < 40, 'point snapped onto the floor');
      landed = true;
      break;
    }
    assert.ok(landed);
  }
});

test('Excali-Butt holds its edge through the last hit, a restore and the first miss', () => {
  for (const face of [1, -1]) {
    const match = duel(706, face), { state, step, f } = match;
    const miss = duel(707, face);
    step(B.X);
    miss.step(B.X);
    let hit;
    for (let i = 0; i < 95 && !hit; i++) {
      step();
      miss.step();
      hit = state.ev.find(e => e.k === 'hit');
    }
    assert.ok(hit);
    assert.equal(f.t, 55);
    const [blade] = effects(match);
    assert.ok(Math.hypot(blade.tipX - hit.x, blade.tipY - hit.y) < 5, 'late hit missed the tip');
    assert.ok(Math.abs(effects(miss)[0].tipX - blade.tipX) < 2, 'point retracted on a near miss');
    miss.step();
    assert.equal(miss.rival.hp, 100);
    const restored = sim.snapshot(state), actor = anim.makeActor(gaston);
    actor.art.advance(actor, restored.f[0], restored);
    assert.deepEqual(effects({ actor, f: restored.f[0] }), [blade]);
    while (state.stop > 0) {
      step();
      assert.deepEqual(effects(match), [blade]);
    }
    step();
    assert.ok(state.ev.some(e => e.k === 'slam'));
  }
});

test('Excali-Butt performs a salute through the freeze and plunges into the slam point', () => {
  for (const face of [1, -1]) {
    const match = duel(840, face), { state, step, f } = match;
    step(B.X);
    const drawings = new Set();
    while (state.stop > 0) {
      const p = step();
      assert.equal(f.t, 0);
      drawings.add(p.clip + p.number);
    }
    assert.ok(drawings.size >= 4);
    let slam;
    for (let t = 0; t < 70 && !slam; t++) {
      step();
      slam = state.ev.find(e => e.k === 'slam');
    }
    assert.ok(slam);
    const [blade] = effects(match);
    assert.ok(Math.abs(blade.tipX - slam.x) < 3 && Math.abs(blade.tipY - slam.y) < 3);
  }
});

test('the second coat changes colour without shifting gold, skin or scarlet lining', () => {
  const { actor } = duel(360);
  const fixed = [255,176,0,255, 247,178,132,255, 161,21,35,255];
  const pixels = new Uint8ClampedArray([84,49,91,255, ...fixed]);
  actor.art.palette(pixels);
  assert.ok(pixels[2] > pixels[1] && pixels[1] > pixels[0] + 60);
  assert.deepEqual(Array.from(pixels.slice(4)), fixed);
});
