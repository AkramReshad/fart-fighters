// Run: node --test test/rex-combat.test.js
const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/sim');
const { B, CH, XL, newMatch, snapshot, step } = globalThis.FF.sim;
const throwButtons = B.P | B.K;

function exchange(side = 0, opponent = 1) {
  const S = newMatch(side ? opponent : 0, side ? 0 : opponent, 0);
  S.phase = 'fight';
  const rex = S.f[side], other = S.f[1 - side];
  S.f[0].x = 500;
  S.f[1].x = 500 + 31 * (CH[0].sc + CH[opponent].sc);
  const events = [];
  function advance(count, rexInput = 0, otherInput = 0) {
    for (let tick = 0; tick < count; tick++) {
      step(S, side ? otherInput : rexInput, side ? rexInput : otherInput);
      events.push(...S.ev);
      S.ev.length = 0;
    }
  }
  return { S, rex, other, events, advance, forward: side ? B.L : B.R, away: side ? B.R : B.L };
}

for (const side of [0, 1]) {
  test(`Rex throw beats standing guard on side ${side}`, () => {
    const { rex, other, events, advance, forward } = exchange(side);
    advance(1, throwButtons, forward);
    advance(8, 0, forward);
    assert.equal(other.st, 'grabbed');
    assert.equal(other.hp, 100);
    advance(7, 0, forward);
    assert.equal(other.st, 'airhit');
    assert.equal(other.hp, 87);
    assert.equal(rex.mt, 36);
    assert.equal(events.filter(e => e.k === 'hit' && !e.blk).length, 1);
  });
}

test('any fighter can escape on the last tick of a grab; one tick later takes damage', () => {
  for (const delay of [6, 7]) {
    const { S, other, events, advance, forward } = exchange();
    advance(1, throwButtons, forward);
    advance(8, 0, forward);
    assert.equal(other.st, 'grabbed');
    advance(delay);
    const copy = snapshot(S);
    step(copy, 0, throwButtons);
    advance(1, 0, throwButtons);
    assert.deepEqual(snapshot(S), snapshot(copy));
    assert.equal(other.hp, delay === 6 ? 100 : 87);
    assert.equal(events.some(e => e.k === 'throwEscape'), delay === 6);
  }
});

test('simultaneous Rex throws escape without player-order advantage', () => {
  const { rex, other, events, advance } = exchange(0, 0);
  advance(1, throwButtons, throwButtons);
  advance(16);
  assert.equal(rex.hp, 100);
  assert.equal(other.hp, 100);
  assert.equal(events.filter(e => e.k === 'throwEscape').length, 1);
});

test('a throw whiffs against an airborne opponent and leaves Rex in recovery', () => {
  const { rex, other, events, advance } = exchange();
  advance(1, throwButtons, B.U);
  advance(15);
  assert.equal(rex.mv, 'rex_throw');
  assert.equal(other.hp, 100);
  assert.ok(!events.some(e => e.k === 'grab'));
});

test('a close jab interrupts throw startup', () => {
  const { rex, other, events, advance } = exchange();
  advance(1, throwButtons, B.P);
  advance(15);
  assert.ok(rex.hp < 100);
  assert.equal(other.hp, 100);
  assert.ok(!events.some(e => e.k === 'grab'));
});

test('Rex backdash evades a throw at the corner and has punishable recovery', () => {
  const { rex, other, events, advance, away } = exchange(0, 0);
  rex.x = XL;
  other.x = XL + 31 * CH[0].sc * 2;
  advance(1, away, throwButtons);
  advance(5);
  advance(1, away);
  assert.equal(rex.st, 'backdash');
  advance(9);
  assert.equal(rex.x, XL);
  assert.equal(rex.hp, 100);
  assert.ok(!events.some(e => e.k === 'grab'));

  const chase = exchange();
  chase.advance(1, chase.away);
  chase.advance(1);
  chase.advance(1, chase.away);
  chase.advance(8, 0, chase.away);
  chase.advance(1, 0, B.K);
  chase.advance(8, 0, chase.away);
  assert.ok(chase.rex.hp < 100);
});

test('Rex overhead opens low guard and standing guard blocks it', () => {
  for (const down of [0, B.D]) {
    const { events, other, advance, forward } = exchange();
    advance(1, forward | B.K, forward | down);
    advance(22, 0, forward | down);
    const impact = events.find(e => e.k === 'hit');
    assert.equal(impact?.blk, down ? 0 : 1);
    assert.equal(other.hp, down ? 91 : 100);
  }
});

test('a jab can interrupt the overhead wind-up', () => {
  const { rex, other, advance, forward } = exchange();
  advance(1, forward | B.K, B.P);
  advance(23);
  assert.ok(rex.hp < 100);
  assert.equal(other.hp, 100);
});
