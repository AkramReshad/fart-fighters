const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/sim');
const { B, CH, newMatch, step } = globalThis.FF.sim;

const titan = CH.findIndex(fighter => fighter.id === 'tit');

function duel(gap) {
  const match = newMatch(titan, 0, 0);
  match.phase = 'fight';
  const [attacker, defender] = match.f;
  attacker.x = 520;
  defender.x = attacker.x + gap;
  return { match, attacker, defender };
}

test('Rex can punish a close blocked kick before Titan can guard again', () => {
  const { match, attacker, defender } = duel(175);
  const hits = [];
  for (let tick = 0; tick <= 40; tick++) {
    const titanInput = tick === 0 ? B.K : tick >= 14 ? B.L : 0;
    const rexInput = tick < 28 ? B.R : tick === 28 ? B.K : 0;
    step(match, titanInput, rexInput);
    hits.push(...match.ev.filter(event => event.k === 'hit'));
    match.ev.length = 0;
  }
  assert.deepEqual(hits.map(event => [event.blk, event.v]), [[1, undefined], [0, 0]]);
  assert.deepEqual([attacker.hp, defender.hp], [93.2, 100]);
});

test('Rex can walk in and punish a tip-range whiff while Titan is trying to guard', () => {
  const { match, attacker, defender } = duel(249);
  const hits = [];
  for (let tick = 0; tick <= 36; tick++) {
    const titanInput = tick === 0 ? B.K : tick >= 14 ? B.L : 0;
    const rexInput = tick >= 22 && tick < 27 ? B.L : tick === 27 ? B.K : 0;
    step(match, titanInput, rexInput);
    hits.push(...match.ev.filter(event => event.k === 'hit'));
    match.ev.length = 0;
  }
  assert.deepEqual(hits.map(event => [event.blk, event.v]), [[0, 0]]);
  assert.deepEqual([attacker.hp, defender.hp], [93.2, 100]);
});

test('A clean Titan kick keeps its damage, pushback, and recovery', () => {
  const { match, attacker, defender } = duel(200);
  for (let tick = 0; tick < 35; tick++) step(match, tick === 0 ? B.K : 0, 0);
  assert.deepEqual([attacker.st, defender.st, defender.hp], ['idle', 'idle', 90]);
  assert.equal(Math.round(defender.x - attacker.x), 252);
});

test('A blocked kick can still cancel on the last old recovery tick, before the extra recovery', () => {
  for (const [cancelAt, move] of [[27, 'tit_sn'], [28, 'kick']]) {
    const { match, attacker } = duel(145);
    step(match, B.K, B.R);
    for (let tick = 0; tick < 60 && attacker.t < cancelAt; tick++) step(match, 0, B.R);
    assert.equal(attacker.t, cancelAt);
    step(match, B.S, B.R);
    assert.equal(attacker.mv, move);
  }
});
