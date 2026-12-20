const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const context = vm.createContext({});
context.window = context;
for (const file of ['sim', 'cels', 'tit-frames', 'tit', 'anim']) {
  const path = join(__dirname, '../src', file + '.js');
  vm.runInContext(readFileSync(path, 'utf8'), context, { filename: path });
}
const { sim, anim } = context.FF;
const titan = sim.CH.findIndex(ch => ch.id === 'tit');
const rex = sim.CH.findIndex(ch => ch.id === 'rex');

function match(face, gap = 175) {
  const state = sim.newMatch(titan, rex, 1);
  state.phase = 'fight';
  const [f, other] = state.f;
  f.x = (sim.W - face * gap) / 2;
  other.x = f.x + face * gap;
  f.f = face;
  other.f = -face;
  const actor = anim.makeActor(titan);
  function step(input = 0, response = 0) {
    state.ev.length = 0;
    sim.step(state, input, response);
    actor.art.advance(actor, f, state);
    return actor.pose;
  }
  return { state, actor, f, other, step };
}

test('jab and kick hold the incoming guard on their first tick, even at the top of a breath', () => {
  for (const input of [sim.B.P, sim.B.K]) {
    const { step } = match(1);
    const low = step();
    let high;
    for (let t = 2; t <= 24; t++) high = step();
    assert.notDeepEqual(high, low);
    assert.deepEqual(step(input), high);
    assert.notDeepEqual(step(), high);
  }
});

test('a buffered kick starts on the jab retraction and connects from either side', () => {
  for (const face of [1, -1]) {
    const chain = match(face), single = match(face);
    let guard, entry, retraction;
    for (let tick = 0; tick < 20; tick++) {
      const jab = tick === 0 ? sim.B.P : 0;
      const pose = chain.step(tick === 6 ? sim.B.K : jab);
      const normal = single.step(jab);
      if (tick === 0) guard = normal;
      if (chain.f.mv === 'kick' && chain.f.t === 0) entry = pose;
      if (single.f.mv === 'jab' && single.f.t === sim.M.jab.hit[0].a[1] + 1) retraction = normal;
    }
    assert.ok(entry && retraction, 'both the cancel and the natural retraction must occur');
    assert.notDeepEqual(retraction, guard);
    assert.deepEqual(entry, retraction);
    assert.equal(chain.other.cmb, 2);
  }
});

test('a late kick cancel keeps the guard Titan has already returned to', () => {
  for (const cancelAt of [12, 14]) {
    const { step, f } = match(1);
    const first = step(sim.B.P);
    let guard;
    for (let n = 0; n < 20 && f.t < cancelAt; n++) guard = step();
    assert.equal(f.mv, 'jab');
    assert.equal(f.t, cancelAt);
    assert.deepEqual(guard, first);
    const entry = step(sim.B.K);
    assert.equal(f.mv, 'kick');
    assert.equal(f.t, 0);
    assert.deepEqual(entry, guard);
  }
});

test('a missed kick stays planted through toe touch, then shifts onto the landing foot', () => {
  for (const face of [1, -1]) {
    const { f, step } = match(face, 350);
    const start = f.x;
    for (let t = 0; t <= 21; t++) {
      const pose = step(t === 0 ? sim.B.K : 0);
      assert.equal(f.t, t);
      const pivot = f.x + f.f * pose.dx;
      assert.equal(pivot, t < 21 ? start : f.x, 'kick tick ' + t + ', face ' + face);
    }
    assert.ok((f.x - start) * face > 10);
  }
});

test('holding down through a crouch punch or sweep keeps Titan low after recovery', () => {
  for (const input of [sim.B.P, sim.B.K]) {
    const { f, step } = match(1, 290);
    for (let tick = 0; tick < 8; tick++) step(sim.B.D);
    step(sim.B.D | input);
    const move = f.mv;
    assert.ok(sim.M[move].low);
    let pose;
    for (let tick = 0; tick < sim.M[move].dur + 1; tick++) pose = step(sim.B.D);
    assert.equal(f.st, 'crouch');
    assert.equal(pose.clip, 'crouch');
    assert.ok(pose.number >= 3);
  }
});

test('Fog Bank releases on the registered seat and travels toward the opponent', () => {
  const release = sim.M.tit_sn.spawn[0].t + 1;
  for (const face of [1, -1]) {
    const { step, state, f, actor } = match(face, 430);
    step(sim.B.S);
    for (let tick = 1; tick < release; tick++) {
      step();
      assert.equal(state.pr.length, 0);
    }
    step();
    assert.equal(f.t, release);
    assert.equal(actor.pose.clip, 'fogBank');
    const [fog] = state.pr;
    assert.equal(fog.k, 'fog');
    assert.equal(Math.sign(fog.vx), face);
    assert.ok(Math.abs(fog.x - actor.butt.x) < 45);
    assert.ok(Math.abs(fog.y - actor.butt.y) < 15);
    assert.equal(actor.buttDir.x, face);
  }
});

function effectTrace(actor, fighter) {
  const calls = [];
  const context = {
    globalAlpha: 1,
    saved: [],
    save() { this.saved.push(this.globalAlpha); },
    restore() { this.globalAlpha = this.saved.pop(); }
  };
  actor.art.jet(context, {
    art: { effect(_c, ...args) { calls.push(args); } },
    butt: actor.butt,
  }, fighter);
  assert.equal(context.globalAlpha, 1);
  assert.equal(context.saved.length, 0);
  return calls;
}

test('Bunker Buster advances on both sides with its attached jet trailing the seat', () => {
  for (const face of [1, -1]) {
    const { step, f, actor, other } = match(face, 260);
    const forward = face > 0 ? sim.B.R : sim.B.L;
    const start = f.x;
    step(sim.B.S | forward);
    assert.equal(f.mv, 'tit_ss');
    for (let tick = 1; tick <= 13; tick++) step();
    const [jet] = effectTrace(actor, f);
    assert.equal(actor.pose.clip, 'bunker');
    assert.ok((f.x - start) * face > 0);
    assert.ok((f.x - actor.butt.x) * face > 0);
    assert.equal(jet[0], 'bunkerFx');
    assert.equal(jet[2], actor.butt.x);
    assert.equal(jet[3], actor.butt.y);
    assert.equal(Math.sign(jet[6]), -face);
    for (let tick = 0; tick < 55; tick++) step();
    assert.ok(other.hp < 100);
  }
});

test('Seismic Toot draws the floor impact only when the simulation lands', () => {
  for (const face of [1, -1]) {
    const { step, state, f, actor } = match(face, 430);
    step(sim.B.S | sim.B.D);
    assert.equal(f.mv, 'tit_sd');
    let wasAirborne = false;
    for (let tick = 0; tick < 70; tick++) {
      if (state.ev.some(event => event.k === 'slam')) break;
      wasAirborne ||= f.y < sim.GY;
      assert.equal(effectTrace(actor, f).length, 0);
      step();
    }
    assert.ok(wasAirborne);
    assert.equal(f.y, sim.GY);
    assert.equal(actor.pose.clip, 'seismic');
    assert.equal(actor.pose.number, 5);
    const [impact] = effectTrace(actor, f);
    assert.equal(impact[0], 'seismicFx');
    assert.equal(impact[2], f.x);
    assert.ok(Math.abs(impact[3] - sim.GY) <= 5);
    assert.equal(state.pr.length, 2);
    assert.ok(state.pr.every(p => p.k === 'quake' && p.t === 1));
    assert.equal(state.pr[0].vx, -state.pr[1].vx);
    assert.equal(state.pr[0].x + state.pr[1].x, f.x * 2);
  }
});

test('The Big One keeps its starting silhouette through freeze and releases one growing ring', () => {
  const { step, state, f, actor } = match(1, 430);
  f.mt = 100;
  const held = step(sim.B.X);
  assert.equal(held.clip, 'bigOne');
  assert.equal(f.t, 0);
  const freeze = state.stop;
  assert.ok(freeze > 0);
  for (let remaining = freeze; remaining > 0; remaining--) {
    assert.deepEqual(step(), held);
    assert.equal(f.t, 0);
  }
  const release = sim.M.tit_sx.spawn[0].t + 1;
  for (let tick = 1; tick <= release; tick++) step();
  assert.equal(state.pr.length, 1);
  const [nuke] = state.pr;
  assert.equal(nuke.k, 'nuke');
  assert.equal(actor.pose.number, 4);
  const startWidth = nuke.w;
  step();
  assert.ok(nuke.w > startWidth);
});

test('Rex can grab and Titan can draw the distinct escape or rise', () => {
  const throwKeys = sim.B.P | sim.B.K;
  for (const escape of [true, false]) {
    const { step, state, f, actor } = match(1, 102);
    step(0, throwKeys);
    for (let tick = 0; tick < 15 && !state.grab; tick++) step();
    assert.equal(f.st, 'grabbed');
    assert.equal(actor.pose.clip, 'grabDud');
    if (escape) {
      step(throwKeys);
      assert.equal(f.st, 'hit');
      assert.deepEqual(actor.pose, context.FF.cels.cel('grabDud', 3));
    } else {
      for (let tick = 0; tick < 110 && f.st !== 'getup'; tick++) step();
      assert.equal(f.st, 'getup');
      assert.equal(actor.pose.clip, 'rise');
    }
  }
});

test('the second-player cape shifts to blue while skin, metal and gold retain their colors', () => {
  const art = context.FF.cels.get('tit');
  const colors = new Uint8ClampedArray([
    150, 29, 31, 255,
    221, 75, 31, 255,
    188, 109, 61, 255,
    207, 156, 52, 255,
    213, 206, 199, 255,
    169, 135, 125, 255,
    98, 65, 64, 255
  ]);
  const materials = colors.slice(8);
  art.palette(colors);
  assert.ok(colors[2] > colors[0] * 3);
  assert.ok(colors[6] > colors[4] * 3);
  assert.deepEqual(colors.slice(8), materials);
});
