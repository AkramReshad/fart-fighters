const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const context = vm.createContext({});
context.window = context;
for (const file of ['sim', 'cels', 'kir-frames', 'kir', 'anim']) {
  const path = join(__dirname, '../src', file + '.js');
  vm.runInContext(readFileSync(path, 'utf8'), context, { filename: path });
}

const { sim, anim } = context.FF;
const { B, XL, XR, W } = sim;
const kira = sim.CH.findIndex(f => f.id === 'kir');
const rex = sim.CH.findIndex(f => f.id === 'rex');

function fight(face, gap, wall = false) {
  const state = sim.newMatch(kira, rex, 0);
  const [fighter, rival] = state.f;
  state.phase = 'fight';
  rival.x = wall ? (face > 0 ? XR : XL) : (W + gap * face) / 2;
  fighter.x = rival.x - gap * face;
  fighter.f = face;
  rival.f = -face;
  const actor = anim.makeActor(kira);
  anim.advance(actor, fighter, state);
  return { state, fighter, actor };
}

function play(match, input = 0) {
  match.state.ev.length = 0;
  sim.step(match.state, input, 0);
  anim.advance(match.actor, match.fighter, match.state);
}

test('a sweep from standing has the same startup after a previous crouch', () => {
  function startup(duck) {
    const match = fight(1, 480), poses = [];
    for (let t = 0; t < 34; t++) play(match, duck && t < 12 ? B.D : 0);
    for (let t = 0; t < 4; t++) {
      play(match, t === 0 ? B.K | B.D : B.D);
      if (t) poses.push(match.actor.pose);
    }
    assert.equal(match.fighter.mv, 'sweep');
    return poses;
  }
  assert.deepEqual(startup(true), startup(false));
});

test('a projectile restored without a valid age draws its first frame at normal scale', () => {
  const { art } = anim.makeActor(kira);
  function draw(kind, t) {
    let frame;
    const p = { t, x: 260, y: 300, vx: 7, vy: -6, h: 40, life: 20 };
    art.projectiles[kind]({ globalAlpha: 1, save() {}, restore() {} }, p, {
      effect(ctx, ...params) { frame = params; }
    });
    return frame;
  }
  for (const kind of ['nade', 'bomb', 'boom']) {
    const first = draw(kind, 0);
    assert.ok(first);
    for (const bad of [undefined, -1, '9', NaN]) assert.deepEqual(draw(kind, bad), first, kind);
  }
});

test('Stink Grenade launches from the rear seam of Kira’s shorts in both facings', () => {
  for (const face of [1, -1]) {
    const match = fight(face, 280);
    const { fighter, actor, state } = match;
    play(match, B.S);
    for (let i = 0; i < 15; i++) play(match);
    const shots = state.pr.filter(p => p.k === 'nade');
    assert.equal(shots.length, 1);
    const [capsule] = shots;
    assert.equal(fighter.t, 15);
    assert.equal(capsule.t, 1);
    assert.equal(Math.sign(capsule.vx), face);
    assert.ok(Math.abs(capsule.x - capsule.vx - actor.butt.x) <= 1,
      'capsule did not originate at the registered rear seam');
    assert.ok(Math.abs(capsule.y - capsule.vy - actor.butt.y) <= 1,
      'capsule changed height when it left the rear seam');
    assert.equal(actor.buttDir.x, face);
  }
});

test('Carpet Bomber drops six capsules below Kira’s active seat in both corners', () => {
  for (const face of [1, -1]) {
    const match = fight(face, 340, true);
    const { fighter, actor, state } = match;
    fighter.mt = 100;
    play(match, B.X);
    const releases = [];
    for (let i = 0; i < 200; i++) {
      play(match);
      for (const bomb of state.pr) {
        if (bomb.k !== 'bomb' || bomb.t !== 1 || releases.includes(fighter.t)) continue;
        releases.push(fighter.t);
        assert.ok(Math.abs(bomb.x - actor.butt.x) <= 7, 'drop detached sideways from the seat');
        assert.ok(Math.abs(bomb.y - bomb.vy - actor.butt.y) <= 1, 'drop detached vertically from the seat');
      }
    }
    assert.deepEqual(releases, [33, 41, 49, 57, 65, 73]);
    assert.equal(fighter.st, 'idle');
  }
});

test('Rocket Jump carries the airborne pose into the first controllable air attack', () => {
  const match = fight(1, 600);
  const { fighter, actor } = match;
  play(match, B.D | B.S);
  for (let i = 0; i < 19; i++) play(match);
  assert.equal(fighter.st, 'jump');
  assert.equal(fighter.t, 0);
  assert.ok(sim.airborne(fighter));
  const release = actor.pose;
  play(match, B.K);
  assert.equal(fighter.mv, 'jk');
  assert.equal(actor.pose.clip, release.clip);
  assert.equal(actor.pose.number, release.number);
  for (let i = 0; i < 80; i++) play(match);
  assert.equal(fighter.st, 'idle');
  assert.equal(fighter.y, sim.GY);
});

test('Kira checks the clock twice when time expires with the score tied', () => {
  const match = fight(1, 460);
  const { state, actor } = match;
  state.timer = 1;
  const gestures = [];
  for (let t = 0; t < 170; t++) {
    play(match);
    if (state.pt < 110) continue;
    const p = actor.pose;
    const key = p.clip + ' ' + p.number;
    if (key !== gestures.at(-1)) gestures.push(key);
  }
  assert.equal(state.how, 'time');
  assert.equal(state.rw, -1);
  assert.deepEqual(gestures, ['idle 6', 'idle 4', 'idle 5', 'idle 4', 'idle 6', 'idle 4', 'idle 5', 'idle 4', 'idle 6']);
});
