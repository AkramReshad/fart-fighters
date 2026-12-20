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
