'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadRuntimeVm, ROSTER_ORIG5 } = require('../lib/harness.js');

const FF = loadRuntimeVm([
  'sim', 'cels', 'emissions', 'stance',
  ...ROSTER_ORIG5.flatMap(id => [id + '-frames', id]),
  'anim'
]);
const { anim, sim } = FF;

function playStrike(id, input, gap, face, steps) {
  const ch = sim.CH.findIndex(c => c.id === id);
  const rex = sim.CH.findIndex(c => c.id === 'rex');
  const state = sim.newMatch(ch, rex, 1);
  state.phase = 'fight';
  const [attacker, defender] = state.f;
  attacker.x = (sim.W - gap * face) / 2;
  defender.x = sim.W - attacker.x;
  attacker.f = face;
  defender.f = -face;
  const actor = anim.makeActor(ch);
  const rows = [];

  for (let frame = 0; frame < steps; frame++) {
    const wasStopped = state.stop > 0;
    state.ev.length = 0;
    sim.step(state, frame === 0 ? input : 0, 0);
    anim.advance(actor, attacker, state);
    const { clip, number, dx, lift, smear } = actor.pose;
    const { rect } = actor.art.drawing(actor.pose);
    rows.push({
      tick: attacker.t,
      facing: attacker.f,
      move: attacker.mv,
      stopped: wasStopped || state.stop > 0,
      hit: state.ev.some(ev => ev.k === 'hit' && ev.v === 1),
      smear: !!smear,
      drawing: rect?.slice(0, 4),
      pose: [clip, number, dx, lift]
    });
  }
  return rows;
}

for (const id of ROSTER_ORIG5) {
  for (const [move, input, hitGap, impact] of [
    ['jab', sim.B.P, 85, 4],
    ['kick', sim.B.K, 95, 8]
  ]) {
    test(`${id} ${move} shows one packed pre-contact smear on hit and whiff in both facings`, () => {
      const { dur, whiffRecovery = 0, hit: [hit] } = sim.M[move];
      const steps = dur + whiffRecovery + hit.hs + 2;
      for (const face of [1, -1]) {
        const connect = playStrike(id, input, hitGap, face, steps);
        const whiff = playStrike(id, input, 450, face, steps);
        for (const [label, rows] of [['hit', connect], ['whiff', whiff]]) {
          const context = `facing ${face}, ${label}`;
          const smears = rows.filter(r => r.smear);
          const setup = rows.find(r => r.move === move && r.tick === impact - 2);
          const contact = rows.find(r => r.move === move && r.tick === impact);
          assert.deepEqual(smears.map(r => [r.tick, r.facing, r.stopped]), [[impact - 1, face, false]], context);
          assert.ok(smears[0].drawing, `${context} smear has no atlas cell`);
          assert.ok(setup?.drawing && contact?.drawing, `${context} the anticipation and contact must have atlas cells`);
          assert.notDeepEqual(smears[0].drawing, setup.drawing, `${context} smear reuses the anticipation cel`);
          assert.notDeepEqual(smears[0].drawing, contact.drawing, `${context} smear reuses the solid contact cel`);
          assert.deepEqual(rows.filter(r => r.hit).map(r => r.tick), label === 'hit' ? [impact] : [], context);
        }
        const frozen = connect.filter(r => r.stopped);
        const impactDrawing = whiff.find(r => r.move === move && r.tick === impact).drawing;
        assert.deepEqual(frozen.map(r => [r.tick, r.smear, r.pose, r.drawing]),
          Array.from({ length: hit.hs + 1 }, () => [impact, false, frozen[0]?.pose, impactDrawing]),
          `facing ${face}, hitstop must hold the solid impact drawing`);
        assert.equal(whiff.some(r => r.stopped), false, `facing ${face}, whiff freezes`);
      }
    });
  }
}
