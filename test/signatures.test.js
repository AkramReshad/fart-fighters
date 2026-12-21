// Run: node --test test/signatures.test.js
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/sim');
const { B, CH, GY, XL, XR, newMatch, snapshot, step, checksum } = FF.sim;
const back = B.L | B.S, forward = B.R | B.S;

function duel(name, gap, rival = 'rex', side = 0) {
  const pair = [name, rival].map(id => CH.findIndex(c => c.id === id));
  const S = newMatch(...(side ? pair.reverse() : pair), 0);
  S.phase = 'fight';
  const f = S.f[side], other = S.f[1 - side];
  f.x = 640 - (side ? -1 : 1) * gap / 2;
  other.x = 1280 - f.x;
  function run(ticks, input = 0, response = 0) {
    for (let t = 0; t < ticks; t++) step(S, side ? response : input, side ? input : response);
  }
  return { S, f, other, run, events: kind => S.ev.filter(e => e.k === kind) };
}

test('Away is a grounded press, down wins, and an empty tank gives one dud even on hold', () => {
  const { f, run, events } = duel('kir', 300);
  f.mt = 29;
  run(1, back);
  assert.equal(f.mv, 'dud');
  run(50, back);
  assert.equal(events('fart').length, 1);
  assert.equal(f.mt, 29);
  run(1);
  run(1, back | B.D);
  assert.equal(f.mv, 'kir_sd');
});

test('a signature cannot cancel a landed jab, but a late buffer survives a side change', () => {
  for (const { id, mv } of CH) {
    const { f, other, run } = duel(id, 115);
    run(1, B.P);
    run(8);
    assert.ok(other.hp < 100);
    run(1, back);
    assert.equal(f.mv, 'jab', id);
    run(7);
    run(1, back);
    other.x = f.x - 125;
    run(2);
    assert.equal(f.mv, null);
    run(1);
    assert.equal(f.mv, mv.sb, id);
    assert.equal(f.f, -1);
  }
});

test('Kickback slips a jab, steps through the starting line and still needs space behind Rex', () => {
  for (const room of [100, 33, 0]) {
    const { f, other, run, events } = duel('rex', 145);
    const start = f.x = XL + room;
    other.x = start + 145;
    run(1, back, B.P);
    run(12);
    const travel = start - f.x;
    run(42);
    if (room) {
      assert.ok(travel > 30 && travel <= room);
      assert.equal(f.x, start + travel / 4);
      assert.equal(f.hp, 100);
      assert.equal(f.mt, 0);
      assert.deepEqual(events('hit').map(e => e.v), [1]);
    } else {
      assert.deepEqual(events('hit').map(e => e.v), [0]);
    }
  }
});

test('the hook catches a brief retreat but still falls short of a clean getaway', () => {
  for (const steps of [10, 16]) {
    const { run, events } = duel('rex', 155);
    run(1, back);
    run(steps, 0, B.R);
    run(45);
    assert.deepEqual(events('hit').map(e => e.v), steps === 10 ? [1] : []);
  }
});

test('only a fresh, affordable Kickback finish replaces the hook and pays once', () => {
  for (const [gas, choice, finish] of [[54, B.S, null], [55, B.S, 'TOOT CANNON'], [55, forward, 'RIPPER RUSH'], [55, back, null]]) {
    const { f, run, events } = duel('rex', 140);
    f.mt = gas;
    run(1, back);
    run(5);
    run(1, choice);
    run(90);
    assert.deepEqual(events('special').map(e => e.nm), finish ? ['KICKBACK', finish] : ['KICKBACK']);
    assert.equal(f.mt, gas - (finish ? 55 : 30));
    assert.equal(events('hit').length, 1);
  }
});

test('a Kickback choice tapped during a Super freeze survives release and pays only at the stamp', () => {
  const { S, f, other, run, events } = duel('rex', 420);
  f.mt = 55;
  other.mt = 100;
  run(1, back);
  run(5);
  run(1, 0, B.X);
  assert.equal(S.stop, 36);
  run(1, forward);
  run(S.stop);
  assert.equal(f.mt, 25);
  run(7);
  assert.deepEqual(events('special').map(e => e.nm), ['KICKBACK', 'RIPPER RUSH']);
  assert.equal(f.mt, 0);
});

test('Kickback alternatives fire early with less recoil or cover more ground than the regular version', () => {
  for (const move of [B.S, forward]) {
    const results = [false, true].map(link => {
      const { f, run, S } = duel('rex', 680);
      f.mt = 55;
      if (link) { run(1, back); run(6); }
      run(1, move);
      for (let t = 0; t < 12 && f.mv === 'rex_sb'; t++) run(1);
      const start = f.x;
      let shot;
      for (let t = 0; t < 60; t++) {
        run(1);
        if (S.pr.length && shot === undefined) shot = t;
      }
      return { shot, dx: f.x - start };
    });
    const [regular, linked] = results;
    assert.ok(linked.dx > regular.dx);
    if (move === B.S) assert.ok(13 + linked.shot < regular.shot && linked.dx < 0);
  }
});

test('a stuffed Kickback loses its buffered finish and a blocked hook gives the defender a jab', () => {
  const stuffed = duel('rex', 120);
  stuffed.f.mt = 55;
  stuffed.f.x = XL;
  stuffed.other.x = XL + 120;
  stuffed.run(1, back, B.P);
  stuffed.run(1);
  stuffed.run(1, B.S);
  stuffed.run(95);
  assert.deepEqual(stuffed.events('special').map(e => e.nm), ['KICKBACK']);
  assert.equal(stuffed.f.hp, 96);

  const guarded = duel('rex', 106);
  guarded.run(1, back);
  guarded.run(18);
  guarded.run(1, 0, B.R);
  assert.equal(guarded.other.st, 'block');
  guarded.run(16);
  guarded.run(1, 0, B.P);
  guarded.run(4);
  assert.equal(guarded.f.hp, 96);
});

test('a glove raised on contact or up to 20 ticks early stops a kick and answers once', () => {
  for (const contact of [-1, 0, 20, 21]) {
    const { f, other, run, events } = duel('gas', 170);
    const kick = Math.max(0, contact - 8);
    const glove = kick + 8 - contact;
    for (let t = 0; t < 70; t++) run(1, t === glove ? back : 0, t === kick ? B.K : 0);
    const caught = contact === 0 || contact === 20;
    assert.equal(events('parry').length, caught ? 1 : 0, 'tick ' + contact);
    assert.equal(f.hp === 100, caught);
    assert.equal(other.hp < 100, caught);
    assert.equal(events('hit').length, 1);
  }
});

test('a missed glove commits Gaston for 36 ticks and never releases a blade', () => {
  const { f, run, events } = duel('gas', 135);
  run(36, back);
  assert.equal(f.mv, 'gas_sb');
  run(1);
  assert.equal(f.st, 'idle');
  assert.equal(events('fart').length, 0);
});

test('Gaston catches a descending boot but cannot reach the owner of a long kick', () => {
  const jump = duel('gas', 105);
  jump.run(1, 0, B.U);
  jump.run(23);
  jump.run(1, 0, B.K);
  jump.run(2);
  jump.run(1, back);
  jump.run(58);
  assert.equal(jump.events('parry').length, 1);
  assert.deepEqual(jump.events('hit').map(e => e.v), [1]);

  const tip = duel('gas', 238, 'tit');
  tip.f.mt = 60;
  tip.run(1, back, B.K);
  tip.run(22);
  tip.run(1, forward);
  tip.run(21);
  assert.equal(tip.events('parry').length, 1);
  assert.equal(tip.events('fart').length, 1);
  assert.equal(tip.events('hit').length, 0);
  assert.equal(tip.f.mt, 30);
});

test('low, armored and projectile contacts bypass an open glove', () => {
  for (const [id, input, wait, distance] of [['rex', B.D | B.K, 2, 130], ['tit', back, 6, 125], ['rex', B.S, 15, 110]]) {
    const { f, run, events } = duel('gas', distance, id);
    run(1, 0, input);
    run(wait - 1);
    run(1, back);
    run(8);
    assert.ok(f.hp < 100, id);
    assert.equal(events('parry').length, 0);
  }
});

test('Butt Blade only chains from a damaging riposte with another 30 gas', () => {
  for (const meter of [59, 60]) {
    const { f, run, events } = duel('gas', 135);
    f.mt = meter;
    run(1, back, B.K);
    for (let t = 0; t < 40 && !events('hit').length; t++) run(1);
    assert.equal(events('hit')[0]?.v, 1);
    run(1, forward);
    run(9);
    assert.equal(f.mv === 'gas_ss', meter === 60);
    assert.equal(f.mt, meter === 60 ? 0 : 29);
  }
});

test('Switch Heel spends a visible arc crossing, plants before a single high, and allows a jab on hit or block', () => {
  for (const guard of [B.R, B.L, B.L | B.D]) {
    const { f, other, run, events } = duel('vip', 206);
    run(1, back);
    let air = 0, planted = 0;
    for (let t = 0; t < 80 && !events('hit').length; t++) {
      run(1, 0, planted ? guard : 0);
      if (f.y < GY) air++;
      else if (air && f.x > other.x && !events('hit').length) planted++;
    }
    assert.ok(air > 20 && planted >= 12);
    assert.equal(f.f, -1);
    const blocked = guard === B.L;
    assert.deepEqual(events('hit').map(e => e.blk), [Number(blocked)]);
    for (let t = 0; t < 40 && (blocked ? other : f).st !== 'idle'; t++) run(1);
    run(1, blocked ? 0 : B.P, blocked ? B.P : 0);
    run(5);
    const jab = events('hit')[1];
    assert.deepEqual([jab?.p, jab?.v, jab?.n], [4, blocked ? 0 : 1, blocked ? 1 : 2]);
  }
});

test('Switch Heel requires twelve opportunities to act after the plant, excluding attack recovery', () => {
  for (const [move, input, gap, attackAt, freeTicks] of [
    ['cp', B.D | B.P, 206, 16, 12], ['cp', B.D | B.P, 206, 17, 11],
    ['kick', B.K, 420, 3, 4], ['kick', B.K, 206, 18, 0],
  ]) {
    const { f, other, run, events } = duel('vip', gap);
    run(1, back);
    run(attackAt - 1);
    run(1, 0, input);
    run(30 - attackAt);
    assert.ok(f.x > other.x && f.y === GY);
    assert.equal(other.mv, move);
    let chances = 0;
    for (let t = 31; t < 44; t++) {
      if (other.st === 'idle') chances++;
      run(1);
    }
    assert.equal(chances, freeTicks);
    run(5);
    assert.deepEqual(events('hit').map(e => e.v), chances >= 12 ? [1] : [], chances + ' free ticks');
  }
});

test('Switch Heel has no corner teleport, no tracking and no protection on the first plant', () => {
  const wall = duel('vip', 170);
  wall.other.x = XR - 50;
  wall.f.x = wall.other.x - 170;
  wall.run(1, back);
  for (let t = 0; t < 85; t++) {
    wall.run(1);
    assert.ok(wall.f.x < wall.other.x);
  }
  assert.equal(wall.other.hp, 100);

  const escape = duel('vip', 215);
  escape.run(1, back);
  escape.run(13);
  escape.run(55, 0, B.L);
  assert.equal(escape.other.hp, 100);
  assert.equal(escape.events('hit').length, 0);

  const jab = duel('vip', 125);
  jab.run(1, back, B.P);
  jab.run(25);
  assert.ok(jab.f.hp < 100);
  assert.equal(jab.f.y, GY);

  const rising = duel('vip', 175);
  rising.run(1, back);
  rising.run(16);
  assert.ok(rising.f.y < GY);
  rising.run(1, 0, B.D | B.S);
  rising.run(65);
  assert.deepEqual(rising.events('hit').map(e => e.v), [0]);
});

test('a crossover after Viper plants cannot redirect the heel', () => {
  const { f, other, run, events } = duel('vip', 180);
  run(1, back);
  run(30);
  assert.ok(f.x > other.x && f.y === GY);
  other.x = f.x + 18;
  run(1);
  other.x = f.x - 107;
  run(20);
  assert.equal(f.f, -1);
  assert.deepEqual(events('hit'), []);
});

function ejection(distance = 300, opponent) {
  const m = duel('kir', distance, opponent);
  m.run(1, back);
  for (let t = 0; t < 25 && !m.S.pr.length; t++) m.run(1);
  assert.equal(m.S.pr.length, 1);
  return m;
}

test('Fire Mission obeys wrist boundaries, gives six warning ticks, and ignores held or repeated input', () => {
  for (const [tap, burst] of [[0,28],[3,28],[4,10],[15,21],[16,28]]) {
    const { S, f, run, events } = ejection(355);
    const origin = f.x;
    for (let t = 1; t <= burst; t++) {
      run(1, t === tap || tap === 4 && t === 7 ? B.S : 0);
      if (t === burst - 6) assert.equal(S.pr[0].life, 6, 'warning onset');
      assert.equal(events('airburst').length, Number(t === burst), 'tap ' + tap + ', tick ' + t);
    }
    const x = events('airburst')[0].x - origin;
    if (burst === 28) assert.ok(Math.abs(x - 300) < 1);
    else assert.ok(x < 250);
    run(45);
    assert.equal(f.mt, 0);
    assert.equal(S.pr.length, 0);
    assert.equal(events('hit').length, burst === 28 ? 1 : 0);
  }
  const held = duel('kir', 300);
  held.run(43, back);
  assert.equal(held.other.hp < 100, true);
  assert.equal(held.events('airburst').length, 1);
});

test('a wrist tap during Stink Grenade hitstop starts one six-tick warning when the capsule moves again', () => {
  const { S, f, run, events } = duel('kir', 465);
  f.mt = 55;
  run(1, B.S);
  run(42);
  run(1, back);
  run(19);
  const shot = S.pr.find(p => p.k === 'capsule');
  assert.equal(shot.t, 5);
  assert.equal(S.stop, 6);
  run(1, B.S);
  const restored = snapshot(S);
  run(S.stop);
  assert.equal(shot.t, 5);
  run(1);
  assert.deepEqual([shot.t, shot.life], [6, 6]);
  run(6);
  assert.equal(events('airburst').length, 1);
  for (let i = 0; i < 12; i++) step(restored, 0, 0);
  assert.deepEqual(restored.ev.filter(e => e.k === 'airburst'), events('airburst'));
  assert.equal(f.mt, 0);
});

test('Fire Mission sets a shorter flight at release and keeps flying to the original spot', () => {
  const close = ejection(120);
  close.run(40);
  assert.deepEqual(close.events('hit').map(e => e.v), [1]);
  assert.ok(Math.abs(close.events('airburst')[0].x - close.f.x - 180) < 1);
  const under = ejection(300);
  under.run(38, 0, B.L);
  assert.equal(under.other.hp, 100);
  assert.ok(Math.abs(under.events('airburst')[0].x - under.f.x - 300) < 1);
});

test('Fire Mission takes aim after the rival steps on the release tick in either player slot', () => {
  for (const side of [0, 1]) {
    const { other, run, events } = duel('kir', 224, 'rex', side);
    run(14, side ? forward : back);
    const before = other.x;
    run(1, 0, side ? B.R : B.L);
    const target = other.x;
    assert.ok(Math.abs(target - before) > 4);
    run(28, 0, side ? B.L : B.R);
    assert.ok(Math.abs(events('airburst')[0].x - target) < 1e-8);
  }
});

test('the capsule can be guarded and stops at the wall until the fuse expires', () => {
  const wall = duel('kir', 150);
  wall.other.x = XR;
  wall.f.x = XR - 150;
  wall.run(42, back, B.R);
  assert.equal(wall.S.pr[0].x, XR);
  assert.equal(wall.other.hp, 100);
  wall.run(1, 0, B.R);
  assert.deepEqual(wall.events('hit').map(e => e.blk), [1]);
  assert.equal(wall.events('airburst').length, 1);
});

test('the floor can shorten the capsule fuse or coincide with it without a second hit or cloud', () => {
  for (const age of [16, 27]) {
    const { S, other, run, events } = ejection();
    run(age);
    const [shot] = S.pr;
    shot.y = GY - 16;
    shot.vy = 6;
    other.x = shot.x + 30;
    run(1);
    assert.equal(events('airburst').length, 1);
    run(30);
    assert.equal(events('hit').length, 1);
    assert.equal(S.pr.length, 0);
  }
});

test('a jumper outside the round warning ring clears the corner of the burst', () => {
  for (const [gap, hit] of [[40, true], [65, false]]) {
    const { S, other, run, events } = ejection();
    run(27);
    const [p] = S.pr;
    other.x = p.x + p.vx + 27 * CH[other.ch].sc + gap;
    other.st = 'jump';
    other.y = p.y + p.vy + .5 - 45;
    run(1);
    assert.equal(events('airburst').length, 1);
    assert.equal(other.hp < 100, hit);
  }
});

test('interrupting Kira prevents ejection or breaks the remote without killing a live fuse', () => {
  const stuffed = duel('kir', 110);
  stuffed.run(1, back, B.P);
  stuffed.run(40);
  assert.equal(stuffed.S.pr.length, 0);
  assert.equal(stuffed.events('airburst').length, 0);
  const launched = ejection(120);
  launched.run(1, 0, B.D | B.P);
  launched.run(5);
  assert.ok(launched.f.hp < 100);
  launched.run(1, B.S);
  launched.run(28);
  assert.ok(Math.abs(launched.events('airburst')[0].x - (640 - 60) - 180) < 1);
});

test('a clash removes the capsule and a mirror returns it with its original fuse', () => {
  const clash = duel('kir', 570);
  clash.run(1, back, B.S);
  clash.run(55);
  assert.equal(clash.events('airburst').length, 0);
  assert.equal(clash.S.pr.length, 0);
  const mirror = duel('kir', 215, 'bot');
  mirror.run(1, back, forward);
  mirror.run(26);
  const p = mirror.S.pr.find(p => p.k === 'capsule');
  assert.deepEqual([p.o, p.source], [1, 0]);
  mirror.run(1, B.S);
  mirror.run(14);
  assert.equal(mirror.events('airburst').length, 0);
  mirror.run(1);
  assert.equal(mirror.f.hp < 100, true);
});

test('a mirror already touching the launcher reverses the same arc on the ejection tick', () => {
  const speed = ejection(150, 'bot').S.pr[0].vx;
  for (const side of [0, 1]) {
    const { S, run } = duel('kir', 150, 'bot', side);
    run(1, side ? forward : back, side ? back : forward);
    run(14);
    const shot = S.pr.find(p => p.k === 'capsule');
    assert.deepEqual([shot.t, shot.o, shot.source, shot.vx], [0, 1 - side, side, side ? speed : -speed]);
  }
});

test('Ring Toss catches through guard at the reach limit, carries over the top and reverses either corner', () => {
  for (const side of [0, 1]) {
    const { S, f, other, run, events } = duel('tit', 120, 'rex', side);
    f.x = side ? XR : XL;
    const guardStep = side ? 4.4 * .78 : 0;
    other.x = f.x + f.f * (31 * (1.7 + 1.44) + 24 + 88 - guardStep);
    run(16, side ? forward : back);
    assert.equal(S.grab, null);
    run(1, 0, (side ? B.L : B.R) | (side ? 0 : B.D));
    assert.equal(other.st, 'grabbed');
    let highest = GY;
    for (let t = 0; t < 50; t++) {
      run(1, 0, t === 1 ? B.P | B.K : 0);
      highest = Math.min(highest, other.y);
      assert.ok(f.x >= XL && f.x <= XR && other.x >= XL && other.x <= XR);
    }
    assert.ok(highest < GY - 160);
    assert.equal(events('hit').length, 1);
    assert.equal(events('fart').length, 1);
    assert.equal(other.st, 'down');
    assert.equal(other.x, side ? XR : XL);
    assert.equal(f.f, side ? 1 : -1);
    assert.equal(other.f, -f.f);
    assert.equal(f.mt, 0);
  }
});

test('Ring Toss closes the gap against walking guard without pushing a stationary rival away', () => {
  for (const guard of [B.R, B.R | B.D]) {
    const { f, other, run } = duel('tit', 145);
    const start = f.x, rival = other.x;
    run(1, back, guard);
    run(16, 0, guard);
    assert.equal(other.st, 'grabbed');
    assert.ok(f.x > start && f.x <= start + 88);
    if (guard & B.D) assert.equal(other.x, rival);
  }
});

test('Ring Toss stops at body contact against standing guard at either wall', () => {
  for (const side of [0, 1]) {
    const { f, other, run } = duel('tit', 185, 'rex', side);
    const wall = side ? XL : XR;
    other.x = wall;
    f.x = wall - f.f * (97.34 + 86);
    run(17, side ? forward : back, side ? B.L : B.R);
    assert.equal(other.st, 'grabbed');
    assert.equal(other.x, wall);
    assert.ok(Math.abs(Math.abs(f.x - wall) - 97.34) < 1e-8, 'clinch entered the push box');
  }
});

test('jump, jab, range and early backdash beat Ring Toss, and a miss gives a full punish', () => {
  for (const beat of ['jump', 'jab', 'range', 'backdash']) {
    const { f, other, run, events } = duel('tit', beat === 'range' ? 210 : 110);
    if (beat === 'backdash') {
      other.x = XR;
      f.x = XR - 100;
    }
    run(1, back, beat === 'jab' ? B.P : 0);
    run(12);
    run(1, 0, beat === 'backdash' ? B.R : 0);
    run(1);
    run(1, 0, beat === 'backdash' ? B.R : 0);
    run(1, 0, beat === 'jump' ? B.U : 0);
    if (beat === 'backdash') assert.equal(other.st, 'backdash');
    run(24);
    assert.equal(events('grab').length, 0, beat);
    if (beat === 'jab') assert.ok(f.hp < 100);
    else assert.equal(f.mv, 'tit_sb');
  }
});

test('a Super on the grab tick takes priority over Ring Toss and plays through one freeze', () => {
  for (const side of [0, 1]) {
    const { S, other, run, events } = duel('tit', 110, 'rex', side);
    other.mt = 100;
    run(16, side ? forward : back);
    run(1, 0, B.X);
    assert.equal(events('super').length, 1);
    assert.equal(events('grab').length, 0);
    assert.equal(other.mv, 'rex_sx');
    assert.equal(other.mt, 0);
    run(36);
    assert.deepEqual([S.stop, S.sf, other.t], [0, -1, 0]);
    run(1);
    assert.equal(other.t, 1);
  }
});

test('a cornered backdash has no extra throw immunity as it returns to idle', () => {
  const { f, other, run, events } = duel('tit', 107);
  other.x = XR;
  f.x = XR - 107;
  run(1, 0, B.R);
  run(1);
  run(1, 0, B.R);
  run(2);
  run(1, back);
  run(15);
  assert.equal(other.st, 'backdash');
  run(1);
  assert.equal(events('grab').length, 1);
  assert.equal(other.st, 'grabbed');
});

test('simultaneous Rex and Titan grabs separate in either slot', () => {
  for (const side of [0, 1]) {
    const { f, other, run, events } = duel('tit', 110, 'rex', side);
    run(8, side ? forward : back);
    run(1, 0, B.P | B.K);
    run(25);
    assert.equal(events('throwEscape').length, 1);
    assert.equal(f.hp + other.hp, 200);
    assert.ok(Math.abs(f.x - other.x) > 150);
  }
});

test('two Titans meet halfway without overlapping and break a simultaneous clinch', () => {
  const { S, f, other, run, events } = duel('tit', 240, 'tit');
  run(1, back, forward);
  for (let i = 0; i < 16; i++) {
    run(1);
    assert.ok(other.x - f.x >= 105.4 - 1e-9, 'overlap on step ' + i);
    assert.ok(Math.abs(640 - f.x - (other.x - 640)) < 1e-9, 'off-center on step ' + i);
  }
  assert.equal(events('throwEscape').length, 1);
  assert.equal(S.grab, null);
  assert.equal(f.hp + other.hp, 200);
});

test('Ring Toss cannot grab through wake-up protection or on the tick stun ends', () => {
  for (const state of ['getup', 'down', 'hit', 'block', 'protected']) {
    const { other, run, events } = duel('tit', 105);
    run(16, back);
    if (state === 'protected') other.inv = 2;
    else Object.assign(other, { st: state, stun: 1, t: 1 });
    run(12);
    assert.equal(events('grab').length, 0, state);
  }
});

test('a lethal toss scores only on touchdown, clears the hold and resets the next round', () => {
  const { S, other, run, events } = duel('tit', 108);
  other.hp = 4;
  run(1, back);
  run(35);
  assert.ok(other.y < GY && other.hp === 4 && S.grab);
  run(20);
  assert.deepEqual([S.rw, S.phase, other.y, S.grab], [0, 'ko', GY, null]);
  assert.equal(events('ko').length, 1);
  run(260);
  assert.equal(S.round, 2);
  assert.deepEqual(S.f.map(f => [f.st, f.hp]), [['idle', 100], ['idle', 100]]);
});

test('mid-move restores preserve the chosen finish, arc, fuse and throw through recovery', () => {
  for (const [id, gap, when, tap] of [
    ['rex',145,7,5], ['rex',185,17], ['vip',205,24], ['kir',210,24,22], ['tit',195,13], ['tit',110,34]
  ]) {
    const { S, f, run } = duel(id, gap);
    f.mt = 55;
    for (let t = 0; t < when; t++) run(1, t === 0 ? back : t === tap ? B.S : 0);
    const copy = snapshot(S);
    assert.equal(checksum(copy), checksum(S));
    for (let t = 0; t < 80; t++) {
      run(1);
      step(copy, 0, 0);
      assert.equal(checksum(copy), checksum(S), id + ' at ' + t);
    }
    assert.deepEqual(snapshot(copy), snapshot(S));
  }
});
