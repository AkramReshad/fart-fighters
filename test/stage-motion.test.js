const assert = require('node:assert/strict');
const { test } = require('node:test');
const { parseMotionCli } = require('../scripts/browser-use/motion.js');
const { scenes, controlsAt, stageSample, verifyStage, verifyPaint } = require('./stage-motion.js');
require('../src/sim.js');
const { sim } = FF;
const rex = sim.CH.findIndex(character => character.id === 'rex');

function take(scene, fighter, face) {
  const match = sim.newMatch(fighter, rex, 1);
  const [player, rival] = match.f;
  match.phase = 'fight';
  player.x = (sim.W - face * scene.gap) / 2;
  rival.x = sim.W - player.x;
  player.f = face;
  rival.f = -face;
  const { B } = sim;
  const controls = { forward: face > 0 ? B.R : B.L, back: face > 0 ? B.L : B.R,
    up: B.U, down: B.D, punch: B.P, kick: B.K };
  const rows = [];
  for (let tick = 0; tick < scene.ticks; tick++) {
    const prior = { move: player.mv, tick: player.t };
    const input = controlsAt(scene, tick).reduce((bits, key) => bits | controls[key], 0);
    match.ev.length = 0;
    sim.step(match, input, tick === scene.rivalJabAt ? B.P : 0);
    rows.push(stageSample(sim, match, tick + 1, prior));
  }
  return rows;
}

test('stage CLI selects only the built-stage diagnostic', () => {
  const parse = (...args) => parseMotionCli(['node', 'motion.js', ...args]);
  assert.deepEqual(parse('bri', '--stage').gates, [
    { name: 'stage', path: '/test/stage-motion.html?fighter=bri', selector: '#status' }
  ]);
  for (const args of [[], ['--check'], ['bri', 'all'], ['bri', '--all-gates'], ['bri', '--check'], ['bri', '--feet']]) {
    assert.throws(() => parse(...args, '--stage'), /fighter --stage/);
  }
  assert.throws(() => parse('--unknown'), /fighter --stage/);
  assert.equal(parse('bri', '--all-gates').gates.some(gate => gate.name === 'stage'), false);
});

test('the stage sequences prove the intended maneuvers for the roster in both facings', () => {
  for (const [fighter, character] of sim.CH.entries()) {
    for (const face of [1, -1]) {
      for (const scene of scenes) {
        assert.doesNotThrow(() => verifyStage(scene, take(scene, fighter, face), face),
          character.id + ' ' + face + ' ' + scene.name);
      }
    }
  }
});

test('coverage fails when the sequence reaches the kick startup without a normal interrupt', () => {
  const scene = { ...scenes.find(item => item.name === 'interrupt'), rivalJabAt: undefined };
  const bri = sim.CH.findIndex(character => character.id === 'bri');
  const rows = take(scene, bri, 1);
  assert.ok(rows.some(row => row.move === 'kick'));
  assert.throws(() => verifyStage(scene, rows, 1), /Missing jab interrupts kick startup/);
});

test('a jump and landing cannot pass without the requested airborne move', () => {
  const planned = scenes.find(item => item.name === 'jk');
  const scene = { ...planned, keys: planned.keys.filter(([, , key]) => key !== 'kick') };
  const bri = sim.CH.findIndex(character => character.id === 'bri');
  const rows = take(scene, bri, -1);
  assert.ok(rows.some(row => row.state === 'jump') && rows.at(-1).state === 'idle');
  assert.throws(() => verifyStage(scene, rows, -1), /Missing air kick/);
});

test('movement rejects an interrupted guard or a rearward walk held through brake timing', () => {
  const scene = scenes.find(item => item.name === 'movement');
  const bri = sim.CH.findIndex(character => character.id === 'bri');
  const jumped = { ...scene, keys: [[6, 9, 'up'], ...scene.keys] };
  assert.throws(() => verifyStage(scene, take(jumped, bri, 1), 1), /Missing held guard/);

  const walking = { ...scene, keys: scene.keys.map(([start, end, key]) =>
    [start, key === 'back' ? scene.ticks : end, key]) };
  assert.throws(() => verifyStage(scene, take(walking, bri, 1), 1), /Missing brake/);
});

test('the paint trace reports a wholly missed drawing even when a later exposure of the same drawing paints', () => {
  const guard = { key: 'idle:1 right', label: 'guard_01' };
  const smear = { key: 'cp:2 right', label: 'cp_smear' };
  const contact = { key: 'cp:3 right', label: 'cp_contact' };
  const selected = new Map([[1, guard], [2, smear], [3, contact], [4, contact], [5, smear], [6, guard], [7, contact]]);
  const painted = new Map([[1, { ...guard, now: 16.7 }], [3, { ...contact, now: 50 }],
    [5, { ...smear, now: 83.4 }], [6, { ...guard, now: 100 }]]);
  assert.equal(verifyPaint(7, selected, painted),
    '7 sim / 4 painted ticks, max paint gap 2 ticks / 33.4 ms, WARNING missed 1 whole exposures (cp_smear@2), ' +
    'WARNING unpainted scene boundary (cp_contact@7)');
});

test('the stage cannot pass without both selected drawing and matching canvas evidence', () => {
  const guard = { key: 'idle:1 right', label: 'guard_01' };
  const selected = new Map([[1, guard]]);
  assert.throws(() => verifyPaint(2, selected, new Map()), /Incomplete selected drawing evidence \(1\/2 ticks\)/);
  assert.throws(() => verifyPaint(1, selected, new Map()), /No player canvas paint evidence/);
  const painted = new Map([[1, { ...guard, key: 'idle:1 left', now: 16.7 }]]);
  assert.throws(() => verifyPaint(1, selected, painted), /Selected and painted drawings differ at tick 1/);
});
