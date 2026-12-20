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

function duel(gap, face = 1) {
  const state = sim.newMatch(gaston, rex, 1);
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

test('Excali-butt performs a salute through the freeze and plunges into the slam point', () => {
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
