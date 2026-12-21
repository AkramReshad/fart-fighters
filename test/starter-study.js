// node test/starter-study.js
// Isolated design study. Only one fighter attacks per replay because both
// players in the shipping simulation share the three standing attacks.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const source = readFileSync(join(__dirname, '../src/sim.js'), 'utf8');
const chain = ['jab', 'jab2', 'kick'];

// One entry per strike: first active tick, far and lower edges in unscaled
// fighter units, horizontal knockback, optional hitstop and hitstun ticks.
const proposals = {
  rex: [[4, 86, 100, 4], [5, 85, 66, 4], [10, 114, 88, 1.2]],
  gas: [[4, 81, 96, 5, 4, 18], [9, 106, 80, 6, 3], [7, 125, 46, 4.5]],
  vip: [[3, 86, 105, 4], [4, 91, 104, 5], [6, 107, 93, 3]],
  kir: [[5, 86, 101, 4], [7, 91, 100, 7, 4], [11, 115, 90, 8]],
  tit: [[6, 69, 85, 2, 3], [6, 88, 84, 3, 5, 20], [13, 68, 75, 13, 9]]
};

function simulation(profile) {
  const realm = {};
  runInNewContext(source, realm, { filename: 'src/sim.js' });
  const { sim } = realm.FF;
  if (!profile) return sim;
  profile.forEach(([first, reach, height, push, pause, stun], i) => {
    const move = sim.M[chain[i]], hit = move.hit[0];
    // Move the contact window and preserve its length and recovery.
    const shift = first - hit.a[0];
    hit.a = [first, hit.a[1] + shift];
    move.dur += shift;
    hit.b[1] = height;
    hit.b[2] = reach - hit.b[0];
    hit.kb = push;
    // These proposed strikes use the simulation's proportional block
    // pushback. The live standing kick has its own fixed block distance.
    delete hit.blockKb;
    if (pause) hit.hs = pause;
    if (stun) hit.st = stun;
  });
  return sim;
}

function replay(sim, ch, rival, {
  player = 0, face = 1, position = 'center', guard = 'idle', spacing = 0, gap = 121
} = {}) {
  const { B, W, XL, XR } = sim;
  const state = sim.newMatch(player ? rival : ch, player ? ch : rival, 0);
  state.phase = 'fight';
  const a = state.f[player], d = state.f[1 - player];
  a.f = face;
  d.f = -face;
  d.x = (W + gap * face) / 2;
  if (position === 'defender wall') d.x = face === 1 ? XR : XL;
  if (position === 'attacker wall') d.x = (face === 1 ? XL : XR) + gap * face;
  a.x = d.x - gap * face;
  const away = face === 1 ? B.R : B.L;
  const defense = guard === 'low' ? away | B.D : guard === 'standing' ? away : 0;
  const contacts = [];
  let down = false, recoveryGap;
  // Default to the four-tick presses in test/animation.html?play=combo.
  // A fixed spacing selects three single-tick taps at that cadence instead.
  const second = spacing || 6, kick = spacing ? 2 * spacing : 18;
  const hold = spacing ? 1 : 4;
  for (let tick = 0; tick < 150; tick++) {
    const punch = tick < hold || (tick >= second && tick < second + hold);
    const input = punch ? B.P : tick >= kick && tick < kick + hold ? B.K : 0;
    state.ev.length = 0;
    sim.step(state, player ? defense : input, player ? input : defense);
    for (const e of state.ev) if (e.k === 'hit') {
      contacts.push({ tick, move: a.mv, blocked: !!e.blk, count: d.cmb });
    }
    if (d.st === 'down') down = true;
    if (recoveryGap === undefined && contacts.length === 3 && a.st === 'idle') {
      recoveryGap = (d.x - a.x) * face;
    }
  }
  return { contacts, down, hp: d.hp, meter: a.mt, gap: (d.x - a.x) * face, recoveryGap, state };
}

function reaches(sim, state, button) {
  const next = sim.snapshot(state);
  for (let tick = 0; tick < 40; tick++) {
    sim.step(next, tick === 0 ? button : 0, 0);
    if (next.f[1].hp < state.f[1].hp) return true;
  }
  return false;
}

function rhythm(run) {
  return run.contacts.map(c => c.tick).join('/');
}

function summarize(run) {
  return rhythm(run) + ' at ' + Math.round(run.gap);
}

function check(run, guarding, label) {
  const { contacts, down, hp, meter, gap } = run;
  assert.deepEqual(contacts.map(c => c.move), chain, label + ' lost a contact');
  assert.deepEqual(contacts.map(c => c.blocked), Array(3).fill(guarding), label + ' guard');
  assert.equal(meter, guarding ? 42.5 : 55, label + ' gas');
  if (guarding) assert.equal(hp, 100, label + ' took damage');
  else assert.deepEqual(contacts.map(c => c.count), [1, 2, 3], label + ' broken combo');
  assert.equal(down, !guarding, label + ' knockdown');
  assert.ok(gap > 0, label + ' crossed sides');
}

const live = simulation();
let cases = 0, corners = 0;
const report = [];
const rhythms = new Set();
for (const [id, profile] of Object.entries(proposals)) {
  const sim = simulation(profile);
  const ch = sim.CH.findIndex(c => c.id === id);
  const rex = sim.CH.findIndex(c => c.id === 'rex');
  const before = replay(live, ch, rex);
  const after = replay(sim, ch, rex);
  check(after, false, id + ' vs Rex');
  assert.ok(!rhythms.has(rhythm(after)), id + ' duplicates another starter rhythm');
  rhythms.add(rhythm(after));
  assert.equal(reaches(sim, after.state, sim.B.P), id === 'rex', id + ' follow-up punch range');
  assert.equal(reaches(sim, after.state, sim.B.K), ['rex', 'gas', 'vip'].includes(id), id + ' follow-up kick range');
  if (id === 'kir') assert.ok(Math.abs(after.gap - 300) < 20, 'Push Boot missed the airburst lane');
  if (id === 'tit') assert.ok(after.gap > 340, 'Body Knee lost its carry');
  report.push({ fighter: sim.CH[ch].name, live: summarize(before), proposed: summarize(after) });

  for (const [rival, opponent] of sim.CH.entries()) {
    for (const player of [0, 1]) for (const face of [1, -1]) {
      if (id === 'tit') {
        // Check the hands alone, before a new Ring Toss takes its step.
        const touching = 31 * (sim.CH[ch].sc + opponent.sc);
        const catchRange = touching + 24;
        for (const guard of ['standing', 'low']) {
          const setup = { player, face, position: 'defender wall', guard, gap: touching };
          const run = replay(sim, ch, rival, setup);
          const label = ['Titan corner', opponent.id, player, face, guard].join(' / ');
          check(run, true, label);
          assert.ok(run.recoveryGap > catchRange, label + ' left a blocked knee in immediate grab range');
          corners++;
        }
      }
      for (const position of ['center', 'attacker wall', 'defender wall']) {
        const label = [id, opponent.id, 'player ' + player, 'face ' + face, position].join(' / ');
        const setup = { player, face, position };
        for (const guard of ['idle', 'standing', 'low']) {
          const run = replay(sim, ch, rival, { ...setup, guard });
          check(run, guard !== 'idle', label + ' / ' + guard);
          cases++;
        }
        for (let spacing = 7; spacing <= 16; spacing++) {
          const run = replay(sim, ch, rival, { ...setup, spacing });
          check(run, false, label + ' / taps every ' + spacing + ' ticks');
          cases++;
        }
      }
    }
  }
}
console.table(report);
console.log(corners + ' close corner guards forced Titan to step before he could grab.');
console.log(cases + ' proposed starter exchanges passed. Cells show hit ticks and final gap against idle Rex.');
