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
  function step(input = 0) {
    state.ev.length = 0;
    sim.step(state, input, 0);
    actor.art.advance(actor, f, state);
    return actor.pose;
  }
  return { f, other, step };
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
