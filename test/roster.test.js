const assert = require('node:assert/strict');
require('../src/sim.js');
const { B, CH, M, newMatch, step } = globalThis.FF.sim;

assert.equal(new Set(CH.map(c => c.id)).size, CH.length);
for (const [ch, fighter] of CH.entries()) {
  for (const [slot, input] of Object.entries({ sn: B.S, ss: B.R | B.S, sd: B.D | B.S, sx: B.X })) {
    for (const side of [0, 1]) {
      const S = newMatch(side ? 0 : ch, side ? ch : 0, 0);
      const f = S.f[side], id = fighter.mv[slot], move = M[id];
      S.phase = 'fight';
      f.mt = 100;
      step(S, side ? 0 : input, side ? input : 0);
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
          assert(S.pr.some(p => (p.x - f.x) * f.f > 0 && p.y < f.y - 125 * fighter.sc), id);
        }
        if (id === 'hip_sn' || id === 'hip_sx') {
          assert(S.ev.some(e => e.k === 'burp'), id);
          assert(S.pr.some(p => p.vx * f.f > 0), id);
          assert(S.pr.some(p => p.vx * f.f < 0), id);
        }
      }
      assert(fired, id);
      assert.notEqual(f.st, 'atk', id);
    }
  }
}
console.log('All roster moves passed in both directions.');
