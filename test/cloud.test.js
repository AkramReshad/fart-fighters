const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../src/sim.js');
require('../src/cpu.js');
const { B, CH, GY, newMatch, step, snapshot, checksum } = FF.sim;
const roster = id => CH.findIndex(c => c.id === id);
const center = 640;

function tick(S, side, input = 0, other = 0) {
  S.ev.length = 0;
  step(S, ...(side ? [other, input] : [input, other]));
  return S.ev;
}

function cloudMatch(caster, rival, side = 0, input = B.S) {
  const fighters = [roster(caster), roster(rival)];
  const S = newMatch(...(side ? fighters.reverse() : fighters), 1);
  while (S.phase !== 'fight') step(S, 0, 0);
  S.f[1 - side].x = side ? FF.sim.XL : FF.sim.XR;
  tick(S, side, input);
  for (let t = 0; t < 100; t++) {
    tick(S, side);
    const cloud = S.pr.find(p => p.k === (caster === 'bot' ? 'coolant' : 'cloud'));
    if (!cloud || S.f[side].st !== 'idle') continue;
    cloud.x = center;
    return { S, cloud };
  }
  assert.fail('The move did not leave a cloud after recovery');
}

function run(S, frames) {
  const events = [];
  for (let t = 0; t < frames; t++) events.push(...tick(S, 0));
  return events;
}

function resolutions(events) {
  return events.filter(e => e.k.startsWith('cloud')).map(e => e.k);
}

function charge(S, el, otherInput = 0) {
  return tick(S, el, B.S | (el ? B.L : B.R), otherInput);
}

test('El Rey del Gas ignites Kira’s grenade cloud once and lands one guardable burst', () => {
  const { S, cloud } = cloudMatch('kir', 'pep');
  const [kira, el] = S.f;
  assert.equal(cloud.o, 0);
  el.x = 790;
  kira.x = 310;
  charge(S, 1);
  const setup = run(S, 8);
  assert.deepEqual(resolutions(setup), ['cloudIgnite']);
  assert.equal(cloud.igniter, 1);
  assert.equal(cloud.fuse, 30);

  S.stop = 3;
  assert.deepEqual(resolutions(run(S, 3)), []);
  assert.equal(cloud.fuse, 30);
  assert.deepEqual(resolutions(run(S, 29)), []);
  assert.equal(cloud.fuse, 1);
  assert.equal(kira.hp, 100);

  const escaped = snapshot(S);
  assert.deepEqual(resolutions(tick(escaped, 0)), ['cloudBurst']);
  assert.equal(escaped.f[0].hp, 100);
  assert.equal(escaped.f[1].dealt, 0);

  const guarded = snapshot(S);
  for (const state of [S, guarded]) {
    state.f[0].x = center + 40;
    state.f[1].x = 410;
  }
  const replay = snapshot(S);
  const events = tick(S, 0).slice();
  assert.deepEqual(events, tick(replay, 0));
  assert.deepEqual(snapshot(S), snapshot(replay));
  assert.deepEqual(resolutions(events), ['cloudBurst']);
  assert.equal(kira.hp, 87.28);
  assert.equal(el.dealt, 12.72);
  assert.equal(S.pr.some(p => p.k === 'cloud'), false);
  assert.deepEqual(resolutions(run(S, 45)), []);
  assert.equal(kira.hp, 87.28);

  const block = tick(guarded, 0, B.R);
  assert.deepEqual(resolutions(block), ['cloudBurst']);
  assert.equal(guarded.f[0].hp, 96.82);
  assert.equal(block.some(e => e.k === 'hit' && e.blk), true);
});

test('Gaston disperses Kira’s grenade cloud before it can tick again', () => {
  const { S, cloud } = cloudMatch('kir', 'gas');
  S.f[0].x = 330;
  S.f[1].x = center + 140;
  tick(S, 1, B.D | B.S);
  assert.deepEqual(resolutions(run(S, 7)), []);
  cloud.x = S.f[1].x - 30;
  cloud.cd = 0;
  const hp = S.f[1].hp;
  const events = tick(S, 0);
  assert.deepEqual(resolutions(events), ['cloudDisperse']);
  assert.equal(S.f[1].hp, hp);
  assert.equal(S.pr.includes(cloud), false);
  assert.deepEqual(resolutions(run(S, 55)), []);
});

for (const el of [0, 1]) {
  for (const due of [false, true]) {
    test(`Gaston beats ${due ? 'detonation' : 'ignition'} on the same tick with El Rey del Gas on the ${el ? 'right' : 'left'}`, () => {
      const { S, cloud } = cloudMatch('pep', 'gas', el);
      const dir = el ? -1 : 1;
      S.f[el].mt = 30;
      S.f[el].x = center - dir * 150;
      S.f[1 - el].x = center + dir * 175;
      const whirlwind = B.D | B.S;
      if (due) {
        charge(S, el);
        assert.deepEqual(resolutions(run(S, 8)), ['cloudIgnite']);
        S.f[el].x -= dir * 200;
        assert.deepEqual(resolutions(run(S, 21)), []);
        assert.equal(cloud.fuse, 9);
        tick(S, 1 - el, whirlwind);
      } else {
        charge(S, el, whirlwind);
      }
      assert.deepEqual(resolutions(run(S, 7)), []);
      if (due) assert.equal(cloud.fuse, 1);
      const before = snapshot(S);
      const withoutBlade = snapshot(S);
      withoutBlade.f[1 - el].mv = null;
      withoutBlade.f[1 - el].st = 'idle';
      assert.deepEqual(resolutions(tick(withoutBlade, 0)), [due ? 'cloudBurst' : 'cloudIgnite']);

      const resolved = tick(S, 0).slice();
      assert.deepEqual(resolutions(resolved), ['cloudDisperse']);
      assert.deepEqual(resolved, tick(before, 0));
      assert.deepEqual(snapshot(S), snapshot(before));
      assert.equal(S.pr.includes(cloud), false);
      assert.deepEqual(resolutions(run(S, 60)), []);
    });
  }
}

test('Coolant Leak stays outside the grenade cloud interaction and checksum tracks fuse state', () => {
  const { S } = cloudMatch('bot', 'pep', 0, B.D | B.S);
  S.f[1].x = center + 150;
  S.f[0].x = 340;
  charge(S, 1);
  assert.deepEqual(resolutions(run(S, 45)), []);

  const grenade = cloudMatch('kir', 'pep');
  grenade.S.f[0].x = 340;
  grenade.S.f[1].x = center + 150;
  charge(grenade.S, 1);
  assert.deepEqual(resolutions(run(grenade.S, 8)), ['cloudIgnite']);
  const replay = snapshot(grenade.S);
  const restoredCloud = replay.pr.find(p => p.k === 'cloud');
  restoredCloud.fuse--;
  assert.notEqual(checksum(grenade.S), checksum(replay));
  restoredCloud.fuse = 1;
  delete restoredCloud.igniter;
  assert.deepEqual(resolutions(tick(replay, 0)), []);
  assert.equal(replay.pr.includes(restoredCloud), false);

  const invalidFuse = snapshot(grenade.S);
  const invalidCloud = invalidFuse.pr.find(p => p.k === 'cloud');
  invalidCloud.fuse = { ticks: 1 };
  assert.ok(Number.isFinite(checksum(invalidFuse)));
  assert.deepEqual(resolutions(tick(invalidFuse, 0)), []);
  assert.equal(invalidFuse.pr.includes(invalidCloud), false);
  assert.equal(grenade.cloud.y, GY - 58);
});


test('CPU El Rey del Gas avoids contact damage from Kira’s cloud after igniting it', () => {
  const { S, cloud } = cloudMatch('kir', 'pep');
  S.f[0].x = 330;
  const el = S.f[1];
  el.x = center + 150;
  charge(S, 1);
  assert.deepEqual(resolutions(run(S, 8)), ['cloudIgnite']);
  assert.equal(cloud.igniter, 1);
  el.x = center + 35;
  el.st = 'idle';
  el.mv = null;
  const cpu = FF.cpu.create(1, () => 0.4);
  assert.equal(cpu(S, 1), B.R);
});
