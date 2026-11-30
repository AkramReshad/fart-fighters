// Node-only lockstep test: two sessions over an in-memory lossy/jittery pipe, virtual clock.
// Run: node test/net/lockstep.test.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.join(__dirname, '..', '..');
function loadFF() {
  const win = { console: console, setTimeout: setTimeout, clearTimeout: clearTimeout, setInterval: setInterval, clearInterval: clearInterval };
  win.window = win; win.globalThis = win;
  const ctx = vm.createContext(win);
  for (const f of ['src/sim.js', 'src/net.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  return win.FF;
}

function rng(seed) { let s = seed >>> 0 || 1; return function () { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function inputGen(seed) { // held random inputs so moves actually come out
  const r = rng(seed); let cur = 0, hold = 0;
  return function () { if (hold-- <= 0) { cur = Math.floor(r() * 256); if (r() < 0.3) cur &= 0x0f; hold = Math.floor(r() * 12); } return cur; };
}

// lat: one-way ms, jit: ± ms, loss: probability. Messages may reorder under jitter (protocol must cope).
function run(name, o) {
  const FF = loadFF();
  const sim = FF.sim;
  const r = rng(o.seed || 7);
  let now = 0;
  const queue = []; // {at, to, data}
  let dropped = 0;
  function pipe(to) {
    return { send: function (obj) {
      if (r() < (o.loss || 0)) return;
      if (o.dropSyncs && obj.t === 'sync' && dropped < o.dropSyncs) { dropped++; return; }
      const d = (o.lat || 0) + (o.jit ? (r() * 2 - 1) * o.jit : 0);
      queue.push({ at: now + Math.max(0, d), to: to, data: JSON.parse(JSON.stringify(obj)) });
    } };
  }
  const peers = [0, 1].map(function (i) {
    const S = sim.newMatch(i ? 3 : 1, i ? 0 : 2, 1); // both build the same match
    return { i: i, S: S, cs: [], log: [] };
  });
  // both sides must start from the same state
  peers[1].S = sim.newMatch(3, 0, 1); peers[0].S = sim.newMatch(3, 0, 1);
  const TARGET = o.frames || 5000;
  peers.forEach(function (p) {
    const gen = inputGen(1000 + p.i * 77 + (o.seed || 0));
    p.ls = FF.net.lockstep({ now: function () { return now; }, conn: pipe(1 - p.i), sim: sim, S: p.S, local: p.i, delay: o.delay || 3, sample: gen,
      onStep: function (S, silent) {
        S.ev.length = 0;
        p.cs[p.ls.frame] = sim.checksum(S);
        p.log[p.ls.frame] = S.wins.join(',') + '|' + S.phase + '|' + S.round + '|' + JSON.stringify(sim.snapshot(S)).length;
        if (silent) p.silent = (p.silent || 0) + 1;
      } });
    p.ls.maxFrame = TARGET;
    p.period = 1000 / (p.i ? (o.hz1 || 58) : (o.hz0 || 60));
    p.next = p.i * 3.3;
    p.maxStall = 0;
  });
  const pauses = o.pauses || []; // [{peer, at, ms}]
  const limit = (TARGET / 58) * 1000 * (o.slow || 2) + 20000;
  let lastProgress = 0, lastFrames = -1;
  while (true) {
    now += 1;
    // deliver
    for (let k = 0; k < queue.length; k++) {
      if (queue[k].at <= now) { const m = queue[k]; queue.splice(k, 1); k--; const used = peers[m.to].ls.onMessage(m.data); assert(used, 'lockstep must consume its own messages'); }
    }
    for (const p of peers) {
      const pz = pauses.find(function (z) { return z.peer === p.i && now >= z.at && now < z.at + z.ms; });
      if (pz) { p.next = pz.at + pz.ms; continue; }
      while (p.next <= now) {
        p.next += p.period;
        p.ls.tick();
        if (o.catchup && p.ls.behind > 2) p.ls.tick(); // caller-side catch-up using ls.behind
        p.maxStall = Math.max(p.maxStall, p.ls.stalled);
        if (o.corrupt && p.i === 1 && !p.corrupted && p.ls.frame >= o.corrupt) { p.S.f[0].hp -= 17; p.S.f[1].x += 33; p.corrupted = true; p.corruptAt = p.ls.frame; }
      }
    }
    const fr = peers[0].ls.frame + peers[1].ls.frame;
    if (fr !== lastFrames) { lastFrames = fr; lastProgress = now; }
    if (peers[0].ls.frame >= TARGET && peers[1].ls.frame >= TARGET) break;
    assert(now - lastProgress < 5000, name + ': DEADLOCK at frames ' + peers[0].ls.frame + '/' + peers[1].ls.frame);
    assert(now < limit, name + ': too slow');
  }
  const a = peers[0], b = peers[1];
  assert.strictEqual(a.ls.frame, TARGET); assert.strictEqual(b.ls.frame, TARGET);
  let from = 1;
  if (o.corrupt) {
    assert(b.corrupted, 'corruption applied');
    assert(a.ls.syncs >= 1 + (o.dropSyncs || 0) && b.ls.syncs >= 1, name + ': sync happened (host ' + a.ls.syncs + ', guest ' + b.ls.syncs + ')');
    // guest re-simulated from the sync frame; everything after the last mismatch must agree
    let lastBad = 0;
    for (let f = 1; f <= TARGET; f++) if (a.cs[f] !== b.cs[f]) lastBad = f;
    assert(lastBad > 0 && lastBad < o.corrupt + 200, name + ': desync must be repaired soon (last bad frame ' + lastBad + ')');
    from = lastBad + 1;
  } else {
    assert.strictEqual(a.ls.syncs + b.ls.syncs, 0, name + ': no resync expected');
  }
  for (let f = from; f <= TARGET; f++) {
    assert.strictEqual(a.cs[f], b.cs[f], name + ': checksum mismatch at frame ' + f);
    assert.strictEqual(a.log[f], b.log[f], name + ': state mismatch at frame ' + f);
  }
  assert.strictEqual(a.S.wins.join(), b.S.wins.join()); assert.strictEqual(a.S.phase, b.S.phase);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(sim.snapshot(a.S))), JSON.parse(JSON.stringify(sim.snapshot(b.S))), name + ': final full state equal');
  console.log('ok  ' + name + '  frames=' + TARGET + ' vt=' + (now / 1000).toFixed(1) + 's maxStall=' + a.maxStall + '/' + b.maxStall +
    ' rtt=' + Math.round(a.ls.rtt) + ' wins=' + a.S.wins + ' phase=' + a.S.phase + ' round=' + a.S.round + ' syncs=' + a.ls.syncs + '/' + b.ls.syncs + (o.corrupt ? ' repairedBy=' + from : ''));
}

function passthroughTest() {
  const FF = loadFF();
  const ls = FF.net.lockstep({ conn: { send: function () {} }, sim: FF.sim, S: FF.sim.newMatch(0, 1, 0), local: 0, sample: function () { return 0; } });
  for (const t of ['pick', 'start', 'rematch', 'chat']) assert.strictEqual(ls.onMessage({ t: t }), false);
  assert.strictEqual(ls.onMessage(null), false);
  assert.strictEqual(ls.onMessage({ t: 'i', n: 3, s: 0, v: [0, 0, 0, 0], a: 2, e: 0 }), true);
  assert.strictEqual(ls.onMessage({ t: 'sync', f: 0, e: 0 }), true);
  // first `delay` frames simulate with no remote input at all
  let n = 0; for (let k = 0; k < 10; k++) if (ls.tick()) n++;
  assert.strictEqual(n, 4); // frames 0..2 prefilled + frame 3 we just received
  assert(ls.stalled > 0);
  assert.strictEqual(FF.net.available(), false); // no Peer / RTCPeerConnection in node
  assert.strictEqual(FF.net.normCode('  ab cd '), 'ABCD');
  console.log('ok  passthrough/api');
}

passthroughTest();
run('zero-latency', { lat: 0, jit: 0, loss: 0, hz0: 60, hz1: 60, seed: 1 });
run('80ms±40 5% loss 60/58Hz + 500ms pauses, delay 3', { slow: 3, lat: 80, jit: 40, loss: 0.05, hz0: 60, hz1: 58, seed: 2, catchup: true, pauses: [{ peer: 1, at: 20000, ms: 500 }, { peer: 0, at: 50000, ms: 500 }] });
run('250ms 2% loss, delay 3 (too small: slow but must not deadlock)', { lat: 250, jit: 10, loss: 0.02, hz0: 60, hz1: 58, seed: 3, frames: 1500, slow: 10, pauses: [{ peer: 0, at: 30000, ms: 500 }] });
run('250ms 2% loss, delay=suggestDelay(500)', { lat: 250, jit: 10, loss: 0.02, hz0: 60, hz1: 58, seed: 3, catchup: true, delay: loadFF().net.suggestDelay(500), pauses: [{ peer: 0, at: 30000, ms: 500 }] });
run('30% loss heavy jitter delay 6', { lat: 40, jit: 60, loss: 0.3, hz0: 59, hz1: 61, seed: 4, delay: 6, frames: 3000, catchup: true });
run('corrupt guest mid-match', { slow: 3, lat: 80, jit: 40, loss: 0.05, hz0: 60, hz1: 58, seed: 5, corrupt: 1500, catchup: true });
run('corrupt guest, 25% loss (sync may be dropped)', { slow: 4, lat: 60, jit: 30, loss: 0.25, hz0: 60, hz1: 60, seed: 6, corrupt: 2100, frames: 4000 });
run('corrupt guest, first 2 sync messages dropped (host re-sends)', { slow: 3, lat: 50, jit: 10, loss: 0, seed: 8, corrupt: 900, frames: 2500, dropSyncs: 2 });
console.log('all lockstep tests passed');
