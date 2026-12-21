// Run against the checkout or a previously exported src/ directory.
const assert = require('node:assert/strict');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { values } = parseArgs({ options: {
  'source-dir': { type: 'string' }, check: { type: 'boolean' }
} });
const source = path.resolve(values['source-dir'] ?? path.join(__dirname, '../src'));
require(path.join(source, 'sim.js'));
const { create } = require(path.join(source, 'cpu.js'));
const { B, CH, M, airborne, neutral, protectedTicks, newMatch, step } = globalThis.FF.sim;
const trials = 100;
const minimumRate = {
  rex: .45, gas: .35, vip: .35, kir: .45, tit: .35,
  wiz: .45, hip: .45, bee: .45, bot: .45, pep: .45,
  pin: .45, bri: .35, sku: .45, hon: .45, mag: .35
};

function approach(ch, opponent, seed, signature) {
  const decide = create(1, () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  });
  const state = newMatch(ch, opponent, 0);
  const [player, rival] = state.f;
  let start, blocked = false;
  for (let tick = 0; tick < 1300 && state.phase !== 'ko'; tick++) {
    const left = player.x <= rival.x;
    let input = 0;
    if (state.phase === 'fight' && start === undefined) {
      input = left ? B.R : B.L;
      if (!state.stop && neutral(player) && Math.abs(player.x - rival.x) <= 150 &&
          !airborne(rival) && !protectedTicks(rival) && !['hit', 'block', 'airhit'].includes(rival.st)) {
        input = signature ? (left ? B.L : B.R) | B.S : B.K;
        start = tick;
      }
    }
    step(state, input, decide(state, 1));
    if (tick === start) {
      const started = state.ev.some(e => e.i === 0 && (signature
        ? e.k === 'special' && e.nm === M[CH[ch].mv.sb].nm : e.k === 'swing'));
      assert.ok(started, CH[ch].id + ' lost the opening press against ' + CH[opponent].id);
    }
    if (start !== undefined) {
      if (state.ev.some(e => e.k === 'hit' && e.v === 1)) return { start, result: 'hit' };
      // Later shots or the returning croissant can still open up a guard.
      if (rival.st === 'block' && state.ev.some(e => e.k === 'hit' && e.blk)) blocked = true;
      if (!state.stop && neutral(player) && !state.pr.some(p => p.o === 0)) break;
    }
    state.ev.length = 0;
  }
  return { start, result: start === undefined ? 'noOpening' : blocked ? 'blocked' : 'miss' };
}

function compare(id) {
  const ch = CH.findIndex(f => f.id === id);
  const row = () => ({ hit: 0, blocked: 0, miss: 0, noOpening: 0 });
  const signature = row(), kick = row();
  for (let opponent = 0; opponent < CH.length; opponent++) {
    for (let trial = 0; trial < trials; trial++) {
      const seed = trial * 1000 + opponent + 1;
      const a = approach(ch, opponent, seed, true);
      const b = approach(ch, opponent, seed, false);
      assert.equal(a.start, b.start, 'Unpaired approach for ' + id + ' at seed ' + seed);
      signature[a.result]++;
      kick[b.result]++;
    }
  }
  return { id, signature, kick };
}

const rows = Object.keys(minimumRate).map(compare);
console.log(JSON.stringify(rows, null, 2));
if (values.check) {
  // Leave several percentage points for CPU changes. Replay failed
  // approaches to distinguish spacing problems from good defense.
  for (const { id, signature } of rows) {
    assert.equal(signature.noOpening, 0, id + ' could not find a playable approach');
    const required = Math.ceil(CH.length * trials * minimumRate[id]);
    assert.ok(signature.hit >= required, id + ' landed ' + signature.hit + ' clean hits, expected at least ' + required);
  }
}
