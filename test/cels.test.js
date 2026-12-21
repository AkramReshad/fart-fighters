const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

function runtime(files, hooks = {}) {
  const context = vm.createContext(hooks);
  context.window = context;
  context.FF = {};
  for (const name of files) {
    const filename = join(__dirname, '../src', name + '.js');
    vm.runInContext(readFileSync(filename, 'utf8'), context, { filename });
  }
  return context.FF;
}

test('a required failure releases ready and late textures and identifies the bad atlas', async () => {
  const cause = Error('decode failed'), closed = [];
  const { cels } = runtime(['cels'], {
    Image: class { set src(name) { this.name = name; this.onload(); } },
    async createImageBitmap(img) {
      if (img.name === 'gas.webp') throw cause;
      if (img.name === 'tit.webp') await new Promise(resolve => setImmediate(resolve));
      return { close() { closed.push(img.name); } };
    },
  });
  for (const id of ['rex', 'gas', 'tit']) cels.register(id, {}, {});
  await assert.rejects(cels.load(), error => error.message.includes('gas') && error.cause === cause);
  assert.deepEqual(closed.sort(), ['rex.webp', 'tit.webp']);
  assert.equal(cels.get('rex').ready, false);
  assert.equal(cels.get('tit').ready, false);
});

test('leaving a matchup releases a late texture without replacing the new one', async () => {
  const decoders = [], closed = [];
  const { cels } = runtime(['cels'], {
    Image: class { set src(name) { this.name = name; this.onload(); } },
    createImageBitmap() { return new Promise(resolve => decoders.push(resolve)); }
  });
  const artist = cels.register('pin', {}, {});
  const first = artist.load();
  artist.dispose();
  const second = artist.load();
  await Promise.resolve();
  decoders[1]({ close() { closed.push('new'); } });
  await second;
  decoders[0]({ close() { closed.push('old'); } });
  await first;
  assert.deepEqual(closed, ['old']);
  assert.equal(artist.ready, true);
  artist.dispose();
  assert.deepEqual(closed, ['old', 'new']);
});

test('a failed impact sheet leaves the characters playable and draws the fallback flash', async () => {
  const warnings = [];
  const { cels, fx } = runtime(['sim', 'cels', 'impact-frames', 'fx'], {
    Image: class { set src(name) { if (name === 'impact.webp') this.onerror(); else this.onload(); } },
    console: { warn: error => warnings.push(error.message) }
  });
  const fighter = cels.register('rex', {}, {});
  await cels.load();
  assert.ok(fighter.ready && cels.ready);
  assert.match(warnings[0], /impact/);
  const colors = [];
  const ctx = {
    save() {}, restore() {}, translate() {}, rotate() {}, beginPath() {}, lineTo() {}, closePath() {}, fillRect() {},
    fill() { colors.push(this.fillStyle); }
  };
  fx.onEvent({ k: 'hit', x: 150, y: 350, p: 4, dir: 1, blk: 1 });
  fx.drawParts(ctx, 'impact');
  assert.ok(colors.includes('#88cfff'));
});

const drawn = runtime(['sim']).sim.CH.map(f => f.id);
const { sim, anim, cels } = runtime(['sim', 'cels', 'emissions', 'stance', ...drawn.flatMap(id => [id + '-frames', id]), 'anim']);
const { B, CH } = sim;
test('each Viper has one readable Poot Shot caption through both releases', () => {
  const { fx, font } = runtime(['sim', 'font', 'fx']);
  const ch = CH.findIndex(c => c.id === 'vip');
  const centers = [];
  font.draw = () => {};
  const ctx = { save() {}, restore() {}, rotate() {}, scale() {}, translate(x) { centers.push(x); } };
  for (const gap of [308, 312, 480, -308, -312]) {
    fx.reset();
    const state = sim.newMatch(ch, ch, 1);
    state.phase = 'fight';
    const actors = state.f.map(f => {
      f.x = (sim.W - f.f * gap) / 2;
      return anim.makeActor(ch);
    });
    let shots = 0;
    for (let t = 0; t <= 23; t++) {
      state.ev.length = 0;
      sim.step(state, t ? 0 : B.S, t ? 0 : B.S);
      actors.forEach((actor, i) => anim.advance(actor, state.f[i], state));
      for (const event of state.ev) if (event.k === 'fart') {
        fx.onEvent(event, state, actors);
        shots++;
      }
      if (t !== 13 && t !== 23) continue;
      centers.length = 0;
      fx.drawWords(ctx, 0, true);
      assert.equal(centers.length, 2);
      const maxWidth = font.width('POOT!', 2) * 1.2;
      assert.ok(Math.sign(gap) * (centers[1] - centers[0]) > maxWidth, 'overlap at gap ' + gap + ' on tick ' + t);
    }
    assert.equal(shots, 4);
  }
});

test('a distant second Poot Shot leaves both captions where they started', () => {
  const { fx, font } = runtime(['sim', 'font', 'fx']);
  const ch = CH.findIndex(c => c.id === 'vip');
  const state = sim.newMatch(ch, ch, 1), actors = state.f.map(() => anim.makeActor(ch));
  state.phase = 'fight';
  state.f[0].x = 250;
  state.f[1].x = 1030;
  fx.SPR.ok = true;
  font.draw = () => {};
  const centers = [];
  const ctx = { save() {}, restore() {}, rotate() {}, scale() {}, translate(x) { centers.push(x); } };
  let left, right;
  for (let t = 0; t <= 86; t++) {
    state.ev.length = 0;
    sim.step(state, t === 0 ? B.S : 0, t === 20 ? B.S : 0);
    actors.forEach((actor, i) => anim.advance(actor, state.f[i], state));
    for (const e of state.ev) if (e.k === 'fart') fx.onEvent(e, state, actors);
    fx.update();
    centers.length = 0;
    fx.drawWords(ctx, 0, true);
    if (t === 31) [left] = centers;
    if (t === 52) {
      assert.equal(centers.length, 2);
      assert.equal(centers[0], left);
      right = centers[1];
    }
  }
  assert.deepEqual(centers, [right]);
});

test('an armored Titan keeps a single caption through the ambush', () => {
  const { fx, font } = runtime(['sim', 'font', 'fx']);
  const vip = CH.findIndex(c => c.id === 'vip'), tit = CH.findIndex(c => c.id === 'tit');
  const state = sim.newMatch(vip, tit, 1);
  state.phase = 'fight';
  state.f[0].mt = state.f[1].mt = 100;
  state.f[1].x = state.f[0].x + 200;
  let captions = 0, absorbs = 0;
  const ctx = { save() {}, restore() {}, rotate() {}, scale() {}, translate() { captions++; } };
  font.draw = () => {};
  for (let t = 0; t < 137; t++) {
    state.ev.length = 0;
    sim.step(state, t ? 0 : B.X, t ? 0 : B.X);
    for (const e of state.ev) if (e.k === 'armor') {
      fx.onEvent(e, state);
      absorbs++;
    }
  }
  fx.drawWords(ctx);
  assert.equal(absorbs, 7);
  assert.equal(captions, 1);
});

test('Silent But Deadly only emits the finishing blast on a confirmed last hit', () => {
  const vip = CH.findIndex(c => c.id === 'vip');
  for (const jump of [true, false]) {
    const state = sim.newMatch(vip, 0, 1);
    const [viper, rex] = state.f;
    state.phase = 'fight';
    viper.mt = 100;
    rex.x = viper.x + 200;
    const strikes = [], blasts = [];
    for (let i = 0; i < 180; i++) {
      state.ev.length = 0;
      sim.step(state, i ? 0 : B.X, jump && viper.t === 10 ? B.U : 0);
      for (const e of state.ev) {
        if (e.k === 'hit') strikes.push(viper.t);
        if (e.k === 'fart' && e.at) blasts.push(viper.t);
      }
    }
    assert.deepEqual(strikes, jump ? [11] : [11, 29, 35, 41, 47, 53, 59, 65]);
    assert.deepEqual(blasts, jump ? [] : [65]);
  }
});

function duel(id) {
  const state = sim.newMatch(0, CH.findIndex(c => c.id === id), 1);
  state.phase = 'fight';
  state.f[1].x = state.f[0].x + 108;
  return state;
}

function restoredPose(state) {
  const copy = sim.snapshot(state);
  const defender = copy.f[1], actor = anim.makeActor(defender.ch);
  actor.art.advance(actor, defender, copy);
  return actor.pose;
}

function restoredOpponent(state, actor, hint = anim.footworkHint(actor)) {
  const copy = sim.snapshot(state);
  const fresh = anim.makeActor(copy.f[1].ch);
  anim.advance(fresh, copy.f[1], copy, JSON.parse(JSON.stringify(hint)));
  return fresh;
}

test('Kira keeps her feet and attachment points through a corrected combo or rocket cancel', () => {
  for (const [gap, inputs, moves] of [
    [121, { 10: B.P, 16: B.P, 28: B.K }, ['jab', 'jab2', 'kick']],
    [600, { 0: B.D | B.S, 20: B.K }, ['kir_sd', 'jk']]
  ]) {
    const state = duel('kir'), [rex, f] = state.f;
    f.x = rex.x + gap;
    const actor = anim.makeActor(f.ch), seen = new Set();
    let previous;
    for (let t = 0; t < 85; t++) {
      state.ev.length = 0;
      sim.step(state, 0, inputs[t] || 0);
      if (f.mv) seen.add(f.mv);
      anim.advance(actor, f, state);
      // A restored drawing can agree on arrival and lose the plant one tick later.
      if (previous) anim.advance(previous, f, state);
      const fresh = restoredOpponent(state, actor);
      for (const peer of [fresh, previous]) {
        if (!peer) continue;
        const frame = (f.mv || f.st) + ' at frame ' + state.frame;
        assert.deepEqual(peer.pose, actor.pose, frame);
        assert.deepEqual(peer.head, actor.head, frame);
        assert.deepEqual(peer.butt, actor.butt, frame);
      }
      previous = fresh;
    }
    assert.deepEqual([...seen], moves);
  }
});

test('a knockout rejoin preserves the bounce and the airborne approach without a step hint', () => {
  for (const id of drawn) for (const spentKick of [false, true]) {
    const state = duel(id), f = state.f[1], actor = anim.makeActor(f.ch);
    f.x = state.f[0].x + 151;
    f.hp = 1;
    let bounced = false;
    for (let t = 0; t < 154; t++) {
      const vy = f.vy;
      state.ev.length = 0;
      sim.step(state, t === 0 ? B.K : 0, spentKick && t === 3 ? B.U : spentKick && t === 4 ? B.K : 0);
      anim.advance(actor, f, state);
      if (f.st !== 'ko') continue;
      if (vy > 0 && f.vy < 0) bounced = true;
      assert.equal(sim.rebounding(f), bounced && sim.airborne(f), id + ' at frame ' + state.frame);
      assert.deepEqual(restoredPose(state), actor.pose, id + ' at frame ' + state.frame);
    }
    assert.equal(f.st, 'ko');
    assert.equal(bounced, !spentKick, id);
  }
});

test('a rear launch keeps its direction when a Kira correction omits the fall hint', () => {
  for (const st of ['airhit', 'ko']) for (const face of [1, -1]) {
    const state = duel('kir'), f = state.f[1], actor = anim.makeActor(f.ch);
    f.f = face;
    anim.advance(actor, f, state);
    Object.assign(f, { st, t: 2, vx: 5 * face, vy: -7, y: sim.GY - 16 });
    anim.advance(actor, f, state);
    assert.ok(actor.pose.number < 0);
    assert.deepEqual(restoredPose(state), actor.pose);
    for (const hint of [{ travel: 0 }, { travel: 0, fallFace: 3 }]) {
      assert.deepEqual(restoredOpponent(state, actor, hint).pose, actor.pose);
    }
  }
});

test('a legacy Kira correction keeps the stopping foot only on a matching frame', () => {
  const state = duel('kir'), f = state.f[1], actor = anim.makeActor(f.ch);
  for (let i = 0; i < 8; i++) {
    sim.step(state, 0, i < 7 ? B.R : 0);
    anim.advance(actor, f, state);
  }
  const legacy = { travel: -25, weight: .75, bend: 0 }, copy = sim.snapshot(state);
  const step = hint => actor.art.restoreStep?.(actor, copy.f[1], copy, hint) ?? hint;
  const authoritative = { travel: 0, stalled: 0, turn: 7 };
  assert.equal(step(authoritative), authoritative);
  assert.deepEqual(restoredOpponent(state, actor, step(legacy)).pose, actor.pose);
  copy.f[1].x++;
  assert.equal(step(legacy), legacy);
  copy.f[1].x--;
  copy.frame--;
  assert.equal(step(legacy), legacy);
});

test('a correction keeps Viper low under a standing kick and tumbling out of a throw', () => {
  for (const [attack, input, reaction, clip, number] of [
    [B.K, B.D, 'hit', 'hurt', 4],
    [B.P | B.K, 0, 'airhit', 'fall', 1]
  ]) {
    const state = duel('vip'), f = state.f[1], actor = anim.makeActor(f.ch);
    for (let i = 0; i < 30 && f.st !== reaction; i++) {
      sim.step(state, i === 6 ? attack : 0, input);
      anim.advance(actor, f, state);
    }
    assert.equal(f.st, reaction);
    assert.ok(state.stop > 0);
    const fresh = restoredOpponent(state, actor);
    assert.deepEqual([fresh.pose.clip, fresh.pose.number], [clip, number]);
    assert.deepEqual(fresh.head, actor.head);
    const invalid = { travel: 0, low: 1, side: -7, thrown: 'yes' };
    assert.deepEqual(restoredOpponent(state, actor, invalid).pose, restoredPose(state));
  }
});

test('Viper follows corner separation during a planted kick, including a correction in hit stop', () => {
  for (const wall of [sim.XL, sim.XR]) {
    const state = duel('vip'), [other, f] = state.f, actor = anim.makeActor(f.ch);
    other.x = f.x = wall;
    other.f = wall === sim.XL ? 1 : -1;
    f.f = -other.f;
    other.st = 'getup';
    other.t = 15;
    let froze = false;
    for (let i = 0; i < 29; i++) {
      sim.step(state, 0, i === 0 ? B.K : 0);
      anim.advance(actor, f, state);
      if (f.mv !== 'kick' || f.t < 2) continue;
      assert.ok(Math.abs(f.x - wall) > 80);
      assert.ok(Math.abs(actor.pose.dx) <= 15, 'the drawing stayed on top of the waking opponent');
      const restored = restoredOpponent(state, actor);
      assert.equal(restored.pose.clip, actor.pose.clip);
      assert.equal(restored.pose.number, actor.pose.number);
      assert.deepEqual(restored.head, actor.head);
      if (state.stop && f.t === 8) froze = true;
    }
    assert.ok(froze);
  }
});

test('rejoining during grounded stun preserves a low strike and a throw escape', () => {
  for (const id of drawn) {
    const low = duel(id), escape = duel(id);
    sim.step(low, B.D | B.P, 0);
    for (let t = 0; t < 10; t++) sim.step(low, 0, 0);
    const body = restoredPose(low);
    assert.equal(body.clip, 'hurt', id);
    assert.ok(body.number >= 4, id + ' restored a face hit');
    sim.step(escape, B.P | B.K, 0);
    for (let t = 0; t < 8; t++) sim.step(escape, 0, 0);
    assert.ok(escape.grab, id);
    sim.step(escape, 0, B.P | B.K);
    sim.step(escape, 0, 0);
    const escaped = restoredPose(escape);
    const expected = { tit: ['grabDud', 3], vip: ['grabbed', 3], kir: ['release', 3],
      rex: ['defense', 6], gas: ['defense', 6] }[id] || ['hurt', 4];
    assert.deepEqual([escaped.clip, escaped.number], expected, id);
  }
});

test('a low guard stays down through a crossover and a restored crouch', () => {
  const ch = CH.findIndex(c => c.id === 'sku'), state = sim.newMatch(ch, 0, 1);
  const [f, rival] = state.f, actor = anim.makeActor(ch);
  state.phase = 'fight';
  rival.x = f.x + 140;
  for (let i = 0; i < 60; i++) {
    sim.step(state, B.D, i === 12 ? B.L | B.U : 0);
    anim.advance(actor, f, state);
    if (i > 8) {
      assert.equal(actor.pose.clip, 'low');
      assert.ok([3, 4].includes(actor.pose.number), 'lost crouch on tick ' + i);
    }
  }
  assert.equal(f.f, -1);
  const fresh = anim.makeActor(ch);
  anim.advance(fresh, f, state);
  assert.deepEqual(fresh.pose, actor.pose);
});

test('an uninterrupted advance or retreat keeps its phase on rejoin', () => {
  for (const id of drawn) for (const side of [0, 1]) for (const direction of [B.R, B.L]) {
    const ch = CH.findIndex(c => c.id === id);
    const state = sim.newMatch(ch, ch, 1), actor = anim.makeActor(ch);
    state.phase = 'fight';
    for (let i = 0; i <= 64; i++) {
      const input = i ? direction : 0;
      sim.step(state, side ? 0 : input, side ? input : 0);
      anim.advance(actor, state.f[side], state);
      const fresh = anim.makeActor(ch), copy = sim.snapshot(state);
      anim.advance(fresh, copy.f[side], copy);
      const msg = id + ' side ' + side + ', walk tick ' + i;
      assert.equal(fresh.pose.clip, actor.pose.clip, msg);
      assert.equal(fresh.pose.number, actor.pose.number, msg);
      assert.ok(Math.abs(fresh.pose.dx - actor.pose.dx) < .01, msg);
    }
  }
});

test('a restored fighter pushing into a wall has no free step to spend', () => {
  for (const [x, vx] of [[sim.XL, -4], [sim.XR, 4]]) {
    const f = { x, vx, f: 1, t: 19 };
    assert.equal(cels.walkDistance(f), 0);
    assert.equal(cels.walkDistance(f, x - vx / 2), vx / 2);
  }
});

test('restoring after a reversal keeps the supporting foot and the drawing', () => {
  // 39 forward ticks and 50 back put the fighter at the original X
  // while still moving. Zero net travel is different from hitting a wall.
  for (const id of drawn) for (const [first, turn] of [[B.L, 17], [B.R, 17], [B.R, 39]]) {
    const ch = CH.findIndex(c => c.id === id), actor = anim.makeActor(ch);
    const state = sim.newMatch(ch, 0, 1);
    state.phase = 'fight';
    const reverse = first === B.L ? B.R : B.L;
    for (let i = 1; i <= turn + 52; i++) {
      sim.step(state, i <= turn ? first : reverse, 0);
      anim.advance(actor, state.f[0], state);
      if (i <= turn) continue;
      const copy = sim.snapshot(state), fresh = anim.makeActor(ch);
      anim.advance(fresh, copy.f[0], copy);
      const msg = id + ' tick ' + i;
      assert.equal(fresh.pose.clip, actor.pose.clip, msg);
      assert.equal(fresh.pose.number, actor.pose.number, msg);
      assert.ok(Math.abs(fresh.pose.dx - actor.pose.dx) < .01, msg);
    }
  }
});

test('a walking pivot uses the last step across the street', () => {
  const ch = CH.findIndex(c => c.id === 'sku'), actor = anim.makeActor(ch);
  const state = sim.newMatch(ch, 0, 1), [f, rival] = state.f;
  state.phase = 'fight';
  rival.x = f.x + 230;
  for (let i = 0; i < 61; i++) {
    const x = f.x;
    sim.step(state, B.R, i === 5 ? B.U | B.L : 0);
    anim.advance(actor, f, state);
    if (f.f > 0) continue;
    assert.equal(f.st, 'walk');
    const fresh = anim.makeActor(ch);
    anim.advance(fresh, { ...f, t: 1, walkStart: null, vx: f.x - x }, state);
    assert.deepEqual(actor.pose, fresh.pose);
    return;
  }
  assert.fail('opponent never crossed the walking fighter');
});

test('a low block keeps its full depth on rejoin during hit stop', () => {
  const state = duel('sku'), f = state.f[1], actor = anim.makeActor(f.ch);
  for (let i = 0; i < 26; i++) {
    sim.step(state, i === 10 ? B.D | B.K : 0, B.D | B.R);
    anim.advance(actor, f, state);
    if (!state.stop) continue;
    assert.equal(f.st, 'block');
    assert.ok(f.cr);
    const copy = sim.snapshot(state), fresh = anim.makeActor(f.ch);
    anim.advance(fresh, copy.f[1], copy);
    assert.equal(actor.pose.clip, 'hurt');
    assert.ok([6, 7].includes(actor.pose.number));
    assert.deepEqual(fresh.pose, actor.pose);
    return;
  }
  assert.fail('sweep did not connect');
});

test('rejoining mid-step preserves a landing, a low rise, a wall stop and a carried plant', () => {
  const scenarios = [
    ['tit', 400, [[B.D, 14], [B.R, 22]]],
    ['tit', 700, [[B.U | B.R, 1], [B.R, 62]]],
    ['rex', 700, [[B.U | B.R, 1], [B.R, 66]]],
    ['rex', sim.XL + 40, [[B.L, 24], [B.R, 13]]],
    ['gas', sim.XL + 40, [[B.L, 15], [B.R, 13]]],
    ['vip', 400, [[B.L, 10], [0, 1], [B.L, 7], [B.D, 9], [B.R, 8]]],
    ['sku', 400, [[B.L, 10], [0, 1], [B.L, 7], [B.D, 9], [B.R, 8]]]
  ];
  for (const [id, x, inputs] of scenarios) {
    const ch = CH.findIndex(c => c.id === id), state = sim.newMatch(ch, 0, 1);
    const actor = anim.makeActor(ch), f = state.f[0];
    state.phase = 'fight';
    f.x = x;
    for (const [input, duration] of inputs) for (let i = 0; i < duration; i++) {
      sim.step(state, input, 0);
      anim.advance(actor, f, state);
      if (f.st !== 'walk' && f.st !== 'idle' && f.st !== 'crouch') continue;
      const copy = sim.snapshot(state), fresh = anim.makeActor(ch);
      const hint = JSON.parse(JSON.stringify(anim.footworkHint(actor)));
      anim.advance(fresh, copy.f[0], copy, hint);
      assert.deepEqual(fresh.pose, actor.pose, id + ' on frame ' + state.frame);
    }
  }
});

test('a long round of advancing against pushback sends a bounded step', () => {
  const ch = CH.findIndex(c => c.id === 'sku');
  const state = sim.newMatch(ch, 0, 1), actor = anim.makeActor(ch), f = state.f[0];
  state.phase = 'fight';
  for (let i = 0; i < 12; i++) {
    // The opponent shoves us back between advances. The camera stays
    // inside the stage even though the boots have covered it twice.
    f.x = 400;
    sim.step(state, 0, 0);
    anim.advance(actor, f, state);
    for (let n = 0; n < 45; n++) {
      sim.step(state, B.R, 0);
      anim.advance(actor, f, state);
    }
  }
  const hint = anim.footworkHint(actor);
  assert.ok(Math.abs(hint.travel) < sim.W);
  const copy = sim.snapshot(state), fresh = anim.makeActor(ch);
  anim.advance(fresh, copy.f[0], copy, hint);
  assert.deepEqual(fresh.pose, actor.pose);
});

test('a bad or absent step hint still draws a finite pose', () => {
  for (const id of drawn) {
    const ch = CH.findIndex(c => c.id === id), state = sim.newMatch(ch, 0, 1);
    state.phase = 'fight';
    sim.step(state, B.R, 0);
    const f = state.f[0], expected = anim.makeActor(ch);
    anim.advance(expected, f, state);
    f.walkStart.t = 'abc';
    for (const hint of [null, {}, { travel: Infinity }, { travel: 1, lift: -4, bend: 2, weight: [] }]) {
      const fresh = anim.makeActor(ch);
      anim.advance(fresh, f, state, hint);
      assert.deepEqual(fresh.pose, expected.pose);
    }
  }
});

test('a second grounded hit on the same tick determines the reaction', () => {
  const state = duel('tit');
  const [attacker, defender] = state.f;
  attacker.st = 'atk'; attacker.mv = 'jab'; attacker.t = 3;
  state.pr.push({ ...sim.PK.wave, o: 0, k: 'wave', x: defender.x - 12, y: sim.GY - 33, vx: 12, vy: 0, cd: 0, t: 7 });
  sim.step(state, 0, 0);
  const hits = state.ev.filter(e => e.k === 'hit');
  assert.equal(hits.length, 2);
  assert.ok(hits[0].y < sim.GY - 179 && hits[1].y > sim.GY - 179);
  const titan = anim.makeActor(defender.ch);
  titan.art.advance(titan, defender, state);
  assert.equal(titan.pose.number, 5);
  assert.deepEqual(titan.pose, restoredPose(state));
});

test('a malformed reaction in a peer snapshot falls back to the standard high hit', () => {
  for (const id of drawn) {
    const state = duel(id), f = state.f[1];
    Object.assign(f, { st: 'hit', t: 1, stun: 10 });
    const high = restoredPose(state);
    for (const reaction of [{ escape: 'false' }, { height: null }, { height: { toString: 0 } }]) {
      f.reaction = reaction;
      assert.deepEqual(restoredPose(state), high, id);
    }
  }
});

test('the lineup can place a contact drawing without a recorded starting foot', () => {
  for (const [id, move, t] of [['gas', 'kick', 8], ['gas', 'jab2', 6], ['tit', 'jab2', 6], ['tit', 'tit_ss', 14], ['vip', 'kick', 8]]) {
    const ch = CH.findIndex(c => c.id === id);
    const pose = anim.targetPose({ ch, st: 'atk', mv: move, t }, { phase: 'fight' });
    assert.equal(pose.dx, 0, id + ' ' + move);
  }
});

test('a correction keeps the support foot under an in-flight kick after advancing', () => {
  const state = duel('hon'), [rex, honkers] = state.f;
  honkers.x = rex.x + 280;
  const actor = anim.makeActor(honkers.ch);
  for (let t = 0; t < 16; t++) {
    sim.step(state, 0, t < 6 ? B.L : t === 6 ? B.K : 0);
    anim.advance(actor, honkers, state);
  }
  assert.equal(honkers.mv, 'kick');
  assert.ok(Math.abs(actor.pose.dx) > 4);
  const after = restoredOpponent(state, actor);
  assert.deepEqual(after.pose, actor.pose);
  assert.deepEqual(after.head, actor.head);
});

test('pastry shots keep all four drawings and recover from invalid snapshot variants', () => {
  const { pastry } = cels.get('bri').projectiles;
  const drawings = [];
  const artist = { effect(ctx, clip, tick) { drawings.push(tick / 2); } };
  for (const flavor of [0, 1, 2, 3, 4, -1, 1.5, '2', 'baguette', null, undefined]) {
    pastry({}, { t: 8, x: 220, y: 420, flavor }, artist);
  }
  assert.deepEqual(drawings, [8, 9, 10, 11, 8, 8, 8, 8, 8, 8, 8]);
});

test('direct volleys, arcing shots and recoil start at the painted outlet on both sides', () => {
  const cases = [
    ['wiz', 'ss', 'fork', 3], ['hip', 'sn', 'cloud', 1], ['bee', 'sn', 'stinger', 3],
    ['bee', 'sb', 'drone', 2], ['pep', 'sd', 'press', 1], ['pep', 'sb', 'volley', 3],
    ['pin', 'sb', 'bean', 1], ['pin', 'sx', 'stampede', 6], ['bri', 'sx', 'pastry', 13],
    ['sku', 'sx', 'stink', 1], ['hon', 'sn', 'circus', 1], ['mag', 'sn', 'rock', 1]
  ];
  for (const [id, slot, kind, expected] of cases) for (const face of [-1, 1]) {
    const ch = CH.findIndex(c => c.id === id);
    const match = sim.newMatch(ch, 0, 0), [f, o] = match.f, actor = anim.makeActor(ch);
    match.phase = 'fight';
    f.x = 640 - face * 400; o.x = sim.W - f.x;
    f.f = face; o.f = -face; f.mt = 100;
    const input = { sn: B.S, ss: B.S | (face > 0 ? B.R : B.L), sb: B.S | (face > 0 ? B.L : B.R), sd: B.D | B.S, sx: B.X }[slot];
    let shots = 0;
    for (let t = 0; t < 144; t++) {
      const { x, y } = f;
      match.ev.length = 0;
      sim.step(match, t === 0 ? input : 0, 0);
      anim.advance(actor, f, match);
      for (const shot of match.pr) if (shot.k === kind && shot.t === 1 && !match.stop) {
        // The body and projectile have each moved once since the release.
        const dx = shot.x - shot.vx - (x + actor.butt.x - f.x);
        const dy = shot.y - shot.vy - (y + actor.butt.y - f.y);
        assert.ok(Math.hypot(dx, dy) < 6, id + ' ' + kind + ' starts off the drawing by ' + dx + ', ' + dy);
        shots++;
      }
    }
    assert.equal(shots, expected, id + ' ' + slot + ' facing ' + face);
  }
});
