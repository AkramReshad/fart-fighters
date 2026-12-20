const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../src/sim.js');
const { B, CH, GY, XL, XR, newMatch, step, snapshot } = FF.sim;
const rex = CH.findIndex(c => c.id === 'rex');
const bot = CH.findIndex(c => c.id === 'bot');

function duel(side, opponent = bot) {
  const S = newMatch(...(side ? [opponent, rex] : [rex, opponent]), 0);
  while (S.phase !== 'fight') step(S, 0, 0);
  S.ev.length = 0;
  return S;
}

function tick(S, side, input = 0, opponentInput = 0) {
  S.ev.length = 0;
  step(S, ...(side ? [opponentInput, input] : [input, opponentInput]));
  return S.ev;
}

for (const side of [0, 1]) {
  const dir = side ? -1 : 1;
  const label = side ? 'right' : 'left';

  test(`Cannon spends once and recoils on its release from the ${label}`, () => {
    const S = duel(side);
    const f = S.f[side], start = f.x;
    f.mt = 25;
    const events = tick(S, side, B.S);
    assert.equal(events.filter(e => e.k === 'special').length, 1);
    assert.equal(f.mt, 0);
    for (let t = 0; t < 20; t++) {
      assert.equal(tick(S, side, B.S).filter(e => e.k === 'fart').length, 0);
      assert.equal(f.x, start);
      assert.equal(S.pr.length, 0);
    }
    assert.equal(f.t, 20);
    const restored = snapshot(S);
    for (let t = 0; t < 48; t++) {
      const liveEvents = tick(S, side, B.S);
      assert.deepEqual(liveEvents, tick(restored, side, B.S));
      assert.deepEqual(snapshot(S), snapshot(restored));
      const releases = liveEvents.filter(e => e.k === 'fart');
      assert.equal(releases.length, t === 0 ? 1 : 0);
      if (t === 0) {
        assert.equal(f.x, start - 6 * dir);
        assert.equal(releases[0].dir, dir);
        assert.equal(S.pr.length, 1);
        assert.equal(S.pr[0].k, 'ball');
        assert.equal(S.pr[0].x, start + (48 * CH[rex].sc + 9.5) * dir);
        assert.equal(S.pr[0].y, GY - 92 * CH[rex].sc);
      }
    }
    assert.ok(Math.abs(f.x - (start - 30 * dir)) < 0.1);
    assert.equal(f.mt, 0);
  });

  test(`Cannon fires against the ${label} wall without moving past it`, () => {
    const S = duel(side);
    const f = S.f[side], wall = side ? XR : XL;
    f.x = wall + 3 * dir;
    tick(S, side, B.S);
    for (let t = 0; t < 20; t++) tick(S, side);
    assert.equal(tick(S, side).filter(e => e.k === 'fart').length, 1);
    assert.equal(f.x, wall);
    assert.equal(S.pr[0].vx, 9.5 * dir);
    for (let t = 0; t < 28; t++) {
      tick(S, side);
      assert.equal(f.x, wall);
    }
  });

  test(`PU 3000 can still reflect Cannon on time from the ${label}`, () => {
    for (const [reflect, hp] of [[null, [100, 90.4]], [45, [90, 100]], [51, [100, 90.4]]]) {
      const S = duel(side);
      const away = side ? B.L : B.R;
      let reflected = false;
      for (let t = 0; t < 160; t++) {
        tick(S, side, t === 0 ? B.S : 0, t === reflect ? away | B.S : 0);
        if (!reflected && S.pr.some(p => p.k === 'ball' && p.o === 1 - side && p.vx * dir < 0)) {
          reflected = true;
          assert.equal(snapshot(S).pr.find(p => p.k === 'ball').source, side, 'preserve the Cannon emitter through a restore');
        }
      }
      assert.equal(reflected, reflect === 45, `reflection tick ${reflect}`);
      assert.deepEqual([S.f[side].hp, S.f[1 - side].hp], hp, `reflection tick ${reflect}`);
    }
  });
}

test('A jab during Cannon startup prevents recoil and release', () => {
  const S = duel(0, rex);
  const [f, opponent] = S.f;
  opponent.x = f.x + 115;
  tick(S, 0, B.S, B.P);
  let interrupted = false;
  for (let t = 0; t < 60; t++) {
    const events = tick(S, 0);
    interrupted ||= f.st === 'hit';
    assert.equal(events.some(e => e.k === 'fart'), false);
    assert.equal(S.pr.length, 0);
    assert.ok(f.vx <= 0 && f.vx > -6, 'jab knockback stays below Cannon recoil');
  }
  assert.equal(interrupted, true);
  assert.equal(f.hp, 96);
  assert.equal(f.mt, 7, 'the interrupted Cannon cost stays spent');
});

test('Rex rumbles once on reaching 75, then again after spending below it', () => {
  const S = duel(0, rex);
  const [f, opponent] = S.f;
  f.mt = 68;
  const start = f.x;
  function jab() {
    f.x = start;
    opponent.x = start + 115;
    let rumbles = 0;
    for (let t = 0; t < 40; t++) {
      rumbles += tick(S, 0, t === 0 ? B.P : 0).filter(e => e.k === 'pressure' && e.i === 0).length;
    }
    return rumbles;
  }

  assert.equal(jab(), 1);
  assert.equal(f.mt, 75);
  assert.equal(jab(), 0);
  assert.equal(f.mt, 82);
  opponent.x = 880;
  tick(S, 0, B.S);
  assert.equal(f.mt, 57);
  for (let t = 0; t < 120; t++) tick(S, 0);
  assert.equal(jab(), 0);
  assert.equal(jab(), 0);
  assert.equal(jab(), 1);
});
