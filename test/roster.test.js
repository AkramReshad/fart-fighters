const assert = require('node:assert/strict');
require('../src/sim.js');
const { B, CH, M, newMatch, step } = globalThis.FF.sim;

assert.equal(new Set(CH.map(c => c.id)).size, CH.length);
assert.equal(CH.length, 15);
assert.deepEqual(CH.slice(0, 5).map(c => c.id), ['rex', 'gas', 'vip', 'kir', 'tit']);
for (const [ch, fighter] of CH.entries()) {
  assert.notEqual(fighter.mv.sb, fighter.mv.ss, fighter.id);
  for (const [slot, input] of Object.entries({ sn: B.S, ss: B.R | B.S, sb: B.L | B.S, sd: B.D | B.S, sx: B.X })) {
    for (const side of [0, 1]) {
      const S = newMatch(side ? 0 : ch, side ? ch : 0, 0);
      const f = S.f[side], id = fighter.mv[slot], move = M[id];
      if (slot === 'sb') assert.equal(move.cost, 30, id);
      S.phase = 'fight';
      f.mt = 100;
      const mirrored = slot === 'ss' ? B.L | B.S : slot === 'sb' ? B.R | B.S : input;
      step(S, side ? 0 : input, side ? mirrored : 0);
      assert.equal(f.mv, id);
      assert.equal(f.mt, 100 - move.cost);
      let fired = false;
      for (let i = 0; i < 260; i++) {
        S.ev.length = 0;
        step(S, 0, 0);
        assert(Number.isFinite(f.x + f.y + f.hp), id);
        if (!S.ev.some(e => e.k === 'fart')) continue;
        fired = true;
        if (fighter.id === 'wiz') {
          const kind = { sn: 'spell', ss: 'fork', sd: 'hex', sb: 'portal', sx: 'squall' }[slot];
          assert(S.pr.some(p => p.k === kind && (p.x - f.x) * f.f > 0 && p.y < f.y - 85), id);
        }
        if (id === 'hip_sn' || id === 'hip_sx') {
          assert(S.ev.some(e => e.k === 'burp'), id);
          assert(S.pr.some(p => p.vx * f.f > 0), id);
          assert(S.pr.some(p => p.vx * f.f < 0), id);
        }
      }
      // An empty parry or a grab that closes on air has no gas release.
      assert.equal(fired, id !== 'gas_sb' && id !== 'tit_sb', id);
      assert.notEqual(f.st, 'atk', id);
    }
  }
}
console.log('All roster moves passed in both directions.');

// Check interactions, including the delayed effects that outlive their caster's pose.
function signature(id, distance = 360, input = B.L | B.S) {
  const S = newMatch(CH.findIndex(c => c.id === id), 0, 0);
  S.phase = 'fight';
  S.f[0].x = 350; S.f[1].x = 350 + distance;
  S.f[0].mt = 100;
  step(S, input, 0);
  return S;
}
function run(S, frames, opponent = 0) {
  for (let t = 0; t < frames; t++) step(S, 0, opponent);
  return S;
}
for (const [id, input, height] of [['gas', B.S, 47.5], ['tit', B.D | B.S, 23]]) {
  const shot = run(signature(id, 370, input), 60);
  const impact = shot.ev.find(e => e.k === 'hit');
  assert.equal(impact?.y, FF.sim.GY - height, id + ' ground impact should flash where the projectile meets the legs');
  assert.equal(impact.dir, 1, id + ' sparks should follow projectile travel');
}
const swap = run(signature('sku'), 16);
assert(swap.f[0].x > swap.f[1].x && swap.f[0].f === -1);
const trap = run(signature('hon', 170), 40);
assert.equal(trap.f[1].hp, 100);
run(trap, 35, B.L);
assert(trap.f[1].hp < 100 && trap.f[1].y < FF.sim.GY);
for (const id of ['bot', 'wiz']) {
  const mirror = newMatch(CH.findIndex(c => c.id === id), 0, 0);
  mirror.phase = 'fight';
  mirror.f[0].x = 350; mirror.f[1].x = 660;
  mirror.f[0].mt = mirror.f[1].mt = 100;
  step(mirror, 0, B.S);
  run(mirror, 15);
  step(mirror, B.L | B.S, 0);
  run(mirror, 55);
  assert.equal(mirror.f[0].hp, 100, id);
  assert(mirror.f[1].hp < 100, id);
}
const pastry = run(signature('bri', 220), 90);
assert(pastry.f[1].hp < 90);
const hazard = run(signature('mag'), 24);
assert.equal(hazard.f[1].hp, 100);
const dodge = FF.sim.snapshot(hazard);
run(hazard, 55);
run(dodge, 55, B.L);
assert(hazard.f[1].hp < 100, 'mag');
assert.equal(dodge.f[1].hp, 100, 'mag');
for (const id of ['bee', 'bot', 'pep']) {
  const superMove = signature(id, 360, B.X);
  const copy = FF.sim.snapshot(superMove);
  run(superMove, 230); run(copy, 230);
  assert(superMove.f[1].hp < 80 && superMove.f[1].hp > 55, id);
  assert.deepEqual(FF.sim.snapshot(superMove), FF.sim.snapshot(copy));
}
console.log('Traps, reflection, cross-up, return hits, dodging and supers passed.');
