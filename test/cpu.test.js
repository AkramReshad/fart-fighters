const assert = require('node:assert/strict');
const { test } = require('node:test');
const { create } = require('../src/cpu.js');
const { B, newMatch, step } = globalThis.FF.sim;

function exchange(cpuSide, gap, kickTick, ticks, random) {
  const match = newMatch(0, 0, 0);
  match.phase = 'fight';
  match.f[0].x = 640 - gap / 2;
  match.f[1].x = 640 + gap / 2;
  const cpu = match.f[cpuSide], player = match.f[1 - cpuSide];
  let seed = 2;
  const decide = create(1, random || (() => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32));
  const inputs = [], contacts = [];
  for (let tick = 0; tick < ticks; tick++) {
    const playerInput = tick === kickTick ? B.K : 0;
    const cpuInput = decide(match, cpuSide);
    const cpuMove = cpu.mv, playerMove = player.mv;
    inputs.push(cpuInput);
    step(match, cpuSide ? playerInput : cpuInput, cpuSide ? cpuInput : playerInput);
    for (const event of match.ev) {
      if (event.k === 'hit') contacts.push({ tick, blocked: event.blk, damage: event.p, cpuMove, playerMove });
    }
    match.ev.length = 0;
  }
  return { inputs, contacts, cpuHp: cpu.hp, playerHp: player.hp };
}

for (const [side, name, toward, away] of [[0, 'left', B.R, B.L], [1, 'right', B.L, B.R]]) {
  test(`Rex on the ${name} guards a kick that reaches after six observed ticks`, () => {
    const early = exchange(side, 230, 0, 9);
    assert.deepEqual(early.inputs, [...Array(7).fill(toward), away, away]);
    assert.equal(early.cpuHp, 100);
    assert.deepEqual(early.contacts, [{ tick: 8, blocked: 1, damage: 8, cpuMove: null, playerMove: 'kick' }]);
  });

  test(`Rex on the ${name} stops short, punishes the whiff, and can be hit after committing`, () => {
    const early = exchange(side, 249, 0, 41);
    const late = exchange(side, 249, 32, 41);
    assert.deepEqual(early.inputs.slice(0, 7), Array(7).fill(toward));
    assert.equal(early.inputs[7], 0);
    assert.equal(late.inputs[7], toward);
    assert.deepEqual(early.contacts, [{ tick: 22, blocked: 0, damage: 8, cpuMove: 'kick', playerMove: 'kick' }]);
    assert.deepEqual([early.cpuHp, early.playerHp], [100, 92]);
    assert.deepEqual(late.contacts, [{ tick: 40, blocked: 0, damage: 8, cpuMove: 'rex_sn', playerMove: 'kick' }]);
    assert.deepEqual([late.cpuHp, late.playerHp], [92, 100]);
  });
}

test('Rex waits before starting a new approach on the first active kick tick', () => {
  const rolls = [0.10, 0];
  const result = exchange(1, 217, 10, 19, () => rolls.shift() ?? 0.50);
  assert.equal(result.inputs[18], 0);
  assert.deepEqual(result.contacts, []);
  assert.equal(result.cpuHp, 100);
});

test('Rex finishes a queued step that stays clear of a kick', () => {
  const result = exchange(1, 253, 0, 14);
  assert.equal(result.inputs[7], B.L);
  assert.deepEqual(result.contacts, []);
  assert.equal(result.cpuHp, 100);
});

test('Rex withholds the second forward tap if its dash would enter the kick', () => {
  const rolls = [0.50, 0, 0, 0.50, 0, 0];
  const result = exchange(1, 260, 0, 14, () => rolls.shift() ?? 0);
  assert.deepEqual(result.inputs.slice(0, 5), Array(5).fill(B.L));
  assert.equal(result.inputs[11], 0);
  assert.deepEqual(result.contacts, []);
  assert.equal(result.cpuHp, 100);
});

function repeatKicks(kickTicks, { roundAt, guardRoll = 0.75 } = {}) {
  let match = newMatch(0, 0, 0);
  let tick = 0, rolls = 0;
  const decide = create(1, () => {
    const firstRoll = rolls++ === 0;
    return firstRoll && kickTicks.includes(tick - 7) ? guardRoll : 0.10;
  });
  const contacts = [];
  for (; tick <= kickTicks.at(-1) + 8; tick++) {
    if (tick === roundAt) {
      match.phase = 'ko';
      decide(match, 1);
      match = newMatch(0, 0, 0);
      match.round = 2;
    }
    match.phase = 'fight';
    const kick = kickTicks.includes(tick);
    if (kick) {
      match.f[0].x = 540;
      match.f[1].x = 740;
    }
    rolls = 0;
    step(match, kick ? B.K : 0, decide(match, 1));
    for (const event of match.ev) {
      if (event.k === 'hit') contacts.push([tick, event.blk]);
    }
    match.ev.length = 0;
  }
  return contacts;
}

// The first two unblocked kicks each add six frozen ticks to the input timeline.
test('Rex raises the stationary guard chance on the third kick 42 active ticks apart', () => {
  assert.deepEqual(repeatKicks([0, 48, 96]), [[8, 0], [56, 0], [104, 1]]);
});

test('Rex restarts the kick streak after a 43-active-tick gap', () => {
  assert.deepEqual(repeatKicks([0, 48, 97]), [[8, 0], [56, 0], [105, 0]]);
});

test('Rex can still decline an in-place guard against a repeated kick', () => {
  assert.deepEqual(repeatKicks([0, 48, 96], { guardRoll: 0.85 }), [[8, 0], [56, 0], [104, 0]]);
});

test('Rex forgets the previous round’s repeated kicks', () => {
  assert.deepEqual(repeatKicks([0, 48, 96], { roundAt: 96 }), [[8, 0], [56, 0], [104, 0]]);
});
