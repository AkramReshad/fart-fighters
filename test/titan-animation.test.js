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

function sameStep(actual, expected) {
  assert.equal(actual.clip, expected.clip);
  assert.equal(actual.number, expected.number);
  assert.ok(Math.abs(actual.dx - expected.dx) < .01);
}

test('crossing in the air turns before the first visible retreat step', () => {
  for (const face of [1, -1]) {
    const { f, step } = match(face, 146);
    const direction = face > 0 ? sim.B.R : sim.B.L;
    step(sim.B.U | direction);
    let turned = false, first;
    for (let tick = 0; tick < 65; tick++) {
      const pose = step(direction);
      if (f.f === face || f.st !== 'walk') continue;
      if (pose.clip === 'turn') turned = true;
      else { first = pose; break; }
    }
    assert.ok(turned && first, 'expected a pivot followed by a step');
    sameStep(first, match(-face, 430).step(direction));
  }
});

test('walking out of a crouch or landing completes the rise before spending a step', () => {
  for (const jump of [false, true]) {
    const { f, step, actor } = match(1, 430);
    if (jump) {
      step(sim.B.U);
      for (let t = 0; t < 60 && sim.airborne(f); t++) step(sim.B.R);
      assert.equal(f.st, 'idle');
    } else {
      for (let t = 0; t < 10; t++) step(sim.B.D);
    }
    const freshStep = match(1, 430).step(sim.B.R);
    let key, lowPoint = actor.head.y;
    for (let tick = 0; tick < 7; tick++) {
      const previous = actor.head.y;
      key = step(sim.B.R);
      assert.ok(previous - actor.head.y <= 35, 'snapped upright on tick ' + tick);
      lowPoint = Math.max(lowPoint, actor.head.y);
      if (key.clip === freshStep.clip) break;
    }
    assert.ok(lowPoint - actor.head.y > 38, 'missed the knee bend');
    sameStep(key, freshStep);
  }
});

test('the head stays clear of the health bar on a jump and during airborne attacks', () => {
  for (const face of [1, -1]) for (const input of [0, sim.B.P, sim.B.K]) {
    for (const delay of input ? [6, 15, 20, 23] : [0]) {
      const { actor, f, step } = match(face, 430);
      step(sim.B.U);
      let top = Infinity, attacked = false;
      for (let tick = 1; tick < 60 && sim.airborne(f); tick++) {
        step(tick === delay ? input : 0);
        if (f.mv) attacked = true;
        top = Math.min(top, actor.head.y - 22);
      }
      assert.equal(attacked, !!input);
      assert.ok(top >= 70, 'crown at ' + top + ' with input ' + input + ' on tick ' + delay);
    }
  }
});

test('Titan rises through the first airborne drawing without an extra body snap', () => {
  // Belt centers measured above the three packed drawing pivots in stage units.
  const belt = { 7: 149, 8: 171, 2: 205 };
  for (const face of [1, -1]) {
    const { state, f, actor } = match(face, 430);
    let previousHeight, previousY;
    const drawings = [];
    for (let tick = 1; tick <= 7; tick++) {
      sim.step(state, tick === 1 ? sim.B.U : 0, 0);
      anim.advance(actor, f, state);
      const pose = actor.pose, drawing = actor.art.drawing(pose);
      const { sy } = anim.effects(actor, f, state.frame, false);
      const root = Math.round(f.y - pose.lift);
      const y = root - belt[drawing.number] * sy;
      const height = (Math.round(f.y) - y) / sy;
      assert.equal(f.t, tick);
      assert.equal(drawing.clip, 'source_jump');
      drawings.push(drawing.number);
      if (tick > 1) {
        assert.ok(y < previousY, `the belt stopped rising at tick ${tick}`);
        assert.ok(Math.abs(height - previousHeight) <= 30, `the belt snapped relative to the root at tick ${tick}`);
        const [, , , heightPx, , pivotY] = drawing.rect;
        assert.ok(root + (heightPx / drawing.density - pivotY) * sy < sim.GY, 'a boot crossed the floor after liftoff');
      }
      if (tick >= 5) assert.equal(root, Math.round(f.y), 'the original rise placement did not return at tick 5');
      previousHeight = height;
      previousY = y;
    }
    assert.deepEqual(drawings, [7, 8, 2, 2, 2, 2, 2]);
  }
});

test('Titan keeps his torso on the jump arc through the tuck and carries that pose into air attacks', () => {
  for (const face of [1, -1]) {
    const { actor, f, step } = match(face, 430);
    const edges = new Map();
    step(sim.B.U);
    while (f.st === 'jump' && f.t < 35) {
      const previous = f.y - actor.head.y;
      const pose = step();
      if (f.t === 15 || f.t === 35) {
        edges.set(f.t, pose.number);
        assert.ok(Math.abs(f.y - actor.head.y - previous) <= 28, 'head snapped at jump tick ' + f.t);
      }
    }
    assert.deepEqual([...edges], [[15, 4], [35, 5]]);

    for (const [input, move] of [[sim.B.P, 'jp'], [sim.B.K, 'jk']]) {
      const jumpAttack = match(face, 430);
      jumpAttack.step(sim.B.U);
      for (let tick = 1; tick < 20; tick++) jumpAttack.step();
      const incoming = jumpAttack.actor.pose;
      assert.equal(incoming.number, 4);
      assert.deepEqual(jumpAttack.step(input), incoming, 'air attack dropped the incoming tuck placement');
      assert.equal(jumpAttack.f.mv, move);
      assert.equal(jumpAttack.f.t, 1);
    }
  }
});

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

test('Bunker Buster keeps the hip ahead from ignition through the last active tick', () => {
  for (const face of [1, -1]) {
    const { step, f, actor, other } = match(face, 398);
    const forward = face > 0 ? sim.B.R : sim.B.L;
    const start = f.x;
    step(sim.B.S | forward);
    assert.equal(f.mv, 'tit_ss');
    for (let tick = 1; tick <= 13; tick++) step();
    const [jet] = effectTrace(actor, f);
    assert.ok((f.x - start) * face > 0);
    assert.ok((actor.butt.x - f.x) * face > 75, 'hip must lead the charge');
    assert.ok((f.x - actor.head.x) * face > 0, 'head follows the hips');
    assert.equal(jet[0], 'bunkerFx');
    assert.equal(jet[2], actor.butt.x);
    assert.equal(jet[3], actor.butt.y);
    assert.equal(Math.sign(jet[6]), -face);
    const last = sim.M.tit_ss.hit[0].a[1];
    for (let tick = 14; tick <= last; tick++) {
      assert.equal(other.hp, 100);
      step();
      assert.ok((actor.butt.x - actor.head.x) * face > 100, 'leading hip on tick ' + tick);
    }
    assert.equal(f.t, last);
    assert.ok(other.hp < 100);
  }
});

test('Seismic Toot lands on the seat and keeps the two shockwaves centered on it', () => {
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
    assert.ok(Math.abs(actor.butt.x - f.x) < 8, 'seat over the point of impact');
    assert.ok(Math.abs(actor.butt.y - sim.GY) < 8, 'hips must hit the floor first');
    const [impact] = effectTrace(actor, f);
    assert.equal(impact[0], 'seismicFx');
    assert.equal(impact[2], f.x);
    assert.ok(Math.abs(impact[3] - sim.GY) <= 5);
    assert.equal(state.pr.length, 2);
    assert.ok(state.pr.every(p => p.k === 'quake' && p.t === 1));
    assert.equal(state.pr[0].vx, -state.pr[1].vx);
    assert.equal(state.pr[0].x + state.pr[1].x, f.x * 2);
    for (let tick = 0; tick < 8; tick++) {
      step();
      assert.ok(Math.abs(actor.butt.y - sim.GY) < 8, 'hold the seated impact through recoil');
    }
  }
});

test('The Big One flexes during the freeze, holds the windup and releases one growing ring', () => {
  const { step, state, f, actor } = match(1, 430);
  f.mt = 100;
  const start = step(sim.B.X);
  assert.equal(f.t, 0);
  const freeze = state.stop;
  assert.ok(freeze > 0);
  let mid, braced;
  for (let tick = 1; tick <= freeze; tick++) {
    const pose = step();
    if (tick === Math.floor(freeze / 2)) mid = pose;
    if (tick === freeze - 1) braced = pose;
    assert.equal(f.t, 0);
    assert.equal(state.pr.length, 0);
  }
  assert.equal(state.stop, 0);
  assert.notDeepEqual(mid, start, 'frozen torso');
  assert.notDeepEqual(braced, mid, 'end in the coiled pose');
  assert.deepEqual(actor.pose, braced, 'the last frozen tick should hold the windup');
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
