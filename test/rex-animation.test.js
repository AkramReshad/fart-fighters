const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const win = { Image: class {} };
win.window = win;
const context = vm.createContext(win);
for (const file of ['sim', 'cels', 'rex-frames', 'rex', 'anim']) {
  vm.runInContext(readFileSync(join(__dirname, '../src', file + '.js'), 'utf8'), context, { filename: file + '.js' });
}
const { sim, anim } = win.FF;
const { B } = sim;

function match(distance = 420) {
  const state = sim.newMatch(0, 0, 1);
  state.phase = 'fight';
  const [red, blue] = state.f;
  blue.x = red.x + distance;
  const actors = [anim.makeActor(0), anim.makeActor(0)];
  function step(a = 0, b = 0) {
    state.ev.length = 0;
    sim.step(state, a, b);
    actors.forEach((actor, i) => actor.art.advance(actor, state.f[i], state));
    return state.ev;
  }
  return { state, red, blue, actors, step };
}

test('the impact drawing holds through hit stop, then the buffered cross connects', () => {
  const { state, red, actors, step } = match(120);
  step(B.P);
  for (let i = 0; i < 4; i++) step();
  assert.ok(state.stop > 0);
  const contact = actors[0].pose;
  for (let i = 0; state.stop > 0; i++) {
    step(i === 0 ? B.P : 0);
    assert.deepEqual(actors[0].pose, contact);
  }
  step();
  assert.equal(red.mv, 'jab2');
  assert.deepEqual(actors[0].pose, contact, 'the cancel starts from the extended jab');
  for (let i = 0; i < 6; i++) step();
  assert.equal(state.f[1].cmb, 2);
  assert.notDeepEqual(actors[0].pose, contact);
});

test('a standing normal preserves the incoming guard on its first tick', () => {
  for (const [input, move] of [[B.P, 'jab'], [B.K, 'kick']]) {
    const { red, actors, step } = match();
    for (let tick = 0; tick < 25; tick++) step();
    const guard = actors[0].pose;
    step(input);
    assert.equal(red.mv, move);
    assert.deepEqual(actors[0].pose, guard);
    step();
    assert.notDeepEqual(actors[0].pose, guard);
  }
});

test('late cancels carry the recovered glove through the next move without a second strike', () => {
  for (const [input, move] of [[B.P, 'jab2'], [B.K, 'kick']]) {
    const { red, actors, step } = match(120);
    step(B.P);
    for (let i = 0; i < 16; i++) step();
    assert.equal(red.mv, 'jab');
    assert.equal(red.t, 12);
    const retracted = actors[0].pose;
    step(input);
    assert.equal(red.mv, move);
    assert.deepEqual(actors[0].pose, retracted);
  }
});

test('a standing kick holds the rear plant in street space until the front shoe lands', () => {
  for (const side of [0, 1]) {
    const { state, actors, step } = match();
    const fighter = state.f[side], start = fighter.x;
    for (let tick = 0; tick <= 22; tick++) {
      step(!side && !tick ? B.K : 0, side && !tick ? B.K : 0);
      assert.equal(fighter.mv, 'kick');
      const root = fighter.x + fighter.f * actors[side].pose.dx;
      assert.equal(root, tick < 22 ? start : fighter.x, 'side ' + side + ', tick ' + tick);
    }
    assert.ok((fighter.x - start) * fighter.f > 14);
  }
});

test('a reversal midway through a shuffle keeps the supporting shoe fixed', () => {
  for (const side of [0, 1]) {
    const { state, actors, step } = match();
    const f = state.f[side];
    const direction = forward => {
      const input = forward === (side === 0) ? B.R : B.L;
      step(side ? 0 : input, side ? input : 0);
    };
    step();
    for (let i = 0; i < 9; i++) direction(true);
    const stride = actors[side].pose, plant = f.x + f.f * stride.dx;
    direction(false);
    const reverse = actors[side].pose;
    assert.equal(f.st, 'walk');
    assert.equal(reverse.clip, stride.clip);
    assert.equal(reverse.number, stride.number);
    assert.equal(f.x + f.f * reverse.dx, plant);
  }
});

test('a dash holds each planted drawing still as the fighter advances or reaches a wall', () => {
  for (const atWall of [true, false]) {
    const { red, blue, actors, step } = match();
    if (atWall) { blue.x = sim.XR; red.x = blue.x - 180; }
    step(B.R);
    step();
    let plant;
    for (let tick = 0; tick <= 10; tick++) {
      step(tick ? 0 : B.R);
      assert.equal(red.st, 'dash');
      const x = red.x + actors[0].pose.dx;
      if (tick === 0 || tick === 2 || tick === 8) plant = x;
      if (tick < 4 || tick >= 8) assert.equal(x, plant);
    }
  }
});

test('landing behind the opponent carries the landing pose across the facing change', () => {
  const { red, blue, actors, step } = match(155);
  step(B.U | B.R);
  for (let n = 0; n < 70 && red.st === 'jump'; n++) step();
  assert.ok(red.x > blue.x, 'Rex must land on the other side');
  const pose = actors[0].pose, face = red.f;
  step();
  const turning = actors[0].pose;
  assert.equal(red.f, -face);
  assert.equal(turning.clip, pose.clip);
  assert.equal(red.f * turning.number, face * pose.number);
});

test('a frozen grab loads into the throw, while a miss and escape have separate recoveries', () => {
  const success = match(100), escape = match(100), miss = match();
  for (const duel of [success, escape, miss]) {
    duel.step(B.P | B.K);
    for (let i = 0; i < 8; i++) duel.step();
  }
  const first = success.actors[0].pose;
  assert.equal(success.blue.st, 'grabbed');
  assert.equal(miss.state.grab, null);
  for (let i = 0; i < 6; i++) {
    success.step();
    miss.step();
    escape.step(0, i === 0 ? B.P | B.K : 0);
  }
  assert.equal(success.red.t, 8);
  assert.notDeepEqual(success.actors[0].pose, first, 'the clinch must move during the escape window');
  success.step();
  assert.equal(success.blue.st, 'airhit');
  assert.equal(escape.blue.hp, 100);
  assert.notDeepEqual(success.actors[0].pose, escape.actors[0].pose);
  assert.notDeepEqual(success.actors[0].pose, miss.actors[0].pose);
});

test('a close or extended grab pulls the same two gloves together from either side', () => {
  const roots = [];
  for (const gap of [96, 129]) for (const side of [0, 1]) {
    const { state, actors, step } = match(gap);
    const grab = B.P | B.K;
    step(side ? 0 : grab, side ? grab : 0);
    for (let i = 0; i < 8; i++) step();
    assert.equal(state.grab.i, side);
    const first = actors[1 - side].pose;
    const separation = () => {
      const [a, b] = state.f.map((f, i) => f.x + actors[i].pose.dx * f.f);
      return Math.round(b - a);
    };
    const contact = separation();
    for (let i = 0; i < 4; i++) step();
    assert.notDeepEqual(actors[1 - side].pose, first, 'the defender strains against the hold');
    assert.equal(separation(), contact);
    roots.push(contact);
  }
  assert.equal(new Set(roots).size, 1);
});

test('Cannon attaches effects to the release drawing before recoil on both sides', () => {
  for (const side of [0, 1]) {
    const { state, actors, step } = match();
    const f = state.f[side], start = f.x;
    step(side ? 0 : B.S, side ? B.S : 0);
    for (let i = 0; i < 20; i++) step();
    const event = step().find(e => e.k === 'fart');
    const origin = anim.releaseOrigin(actors[side], event, state);
    const seat = actors[side].butt;
    assert.equal(origin.x - seat.x, start - f.x);
    assert.equal(origin.y, seat.y);
    assert.ok((origin.x - start) * f.f > 0, 'Cannon turns toward its target');
    const ball = state.pr[0];
    assert.ok(Math.hypot(origin.x - ball.x, origin.y - ball.y) <= ball.w / 2, 'projectile touches emission point');
  }
});

test('Megaton Blast relaxes after the final hit while a missed beam is still firing', () => {
  const hit = match(120), miss = match(120);
  for (const duel of [hit, miss]) {
    const { red, state, actors, step } = duel;
    red.mt = 100;
    step(B.X);
    for (let i = 0; i < 160 && red.t < 73; i++) {
      step(0, duel === miss && !red.t ? B.U | B.L : 0);
      if (red.t === 31) {
        const beam = state.pr[0];
        assert.equal(beam.k, 'beam');
        const origin = beam.x - red.f * beam.w / 2;
        assert.ok(Math.hypot(origin - actors[0].butt.x, beam.y - actors[0].butt.y) < 4);
      }
    }
    assert.equal(red.t, 73);
  }
  assert.equal(hit.state.pr.length, 0);
  assert.equal(miss.state.pr[0].k, 'beam');
  assert.notDeepEqual(hit.actors[0].pose, miss.actors[0].pose);
});

test('landing recovery can be interrupted immediately and a held low guard stays low', () => {
  const { red, actors, step } = match();
  step(B.U);
  for (let n = 0; n < 60 && red.st !== 'idle'; n++) step(n === 32 ? B.K : 0);
  assert.equal(red.y, sim.GY);
  const landing = actors[0].pose;
  step(B.D | B.P);
  assert.equal(red.mv, 'cp');
  assert.notDeepEqual(actors[0].pose, landing);
  let crossover = false;
  for (let i = 0; i < sim.M.cp.dur + 4; i++) {
    step(B.D);
    if (red.st === 'idle') crossover = true;
    if (red.st !== 'atk') assert.ok(red.y - actors[0].head.y < 195, 'standing pop after a held low attack');
  }
  assert.ok(crossover, 'the test must observe the idle tick before crouch');
  assert.equal(red.st, 'crouch');
});
