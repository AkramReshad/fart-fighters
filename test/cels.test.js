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

test('PU 3000 returns from Skid Mark to guard before responding to crouch input', () => {
  for (const input of [0, B.D]) {
    const state = duel('bot'), f = state.f[1], actor = anim.makeActor(f.ch);
    f.x = 1000;
    sim.step(state, 0, B.L | B.S);
    assert.equal(f.mv, 'bot_ss');
    anim.advance(actor, f, state);
    for (let t = 1; t < sim.M.bot_ss.dur; t++) {
      sim.step(state, 0, 0);
      anim.advance(actor, f, state);
    }
    assert.deepEqual([f.st, actor.pose.clip, actor.pose.number], ['atk', 'drive', 12]);

    sim.step(state, 0, input);
    anim.advance(actor, f, state);
    assert.deepEqual([f.st, actor.pose.clip, actor.pose.number], ['idle', 'guard', 1]);

    sim.step(state, 0, input);
    anim.advance(actor, f, state);
    assert.deepEqual([f.st, actor.pose.clip, actor.pose.number],
      input ? ['crouch', 'low', 1] : ['idle', 'guard', 1]);
  }
});

test('crouching punch and sweep still rise from their crouched recovery', () => {
  for (const [move, input, lastCel] of [['cp', B.P, 3], ['sweep', B.K, 4]]) {
    const state = duel('bot'), f = state.f[1], actor = anim.makeActor(f.ch);
    f.x = 1000;
    sim.step(state, 0, B.D | input);
    assert.equal(f.mv, move);
    anim.advance(actor, f, state);
    for (let t = 1; t < sim.M[move].dur; t++) {
      sim.step(state, 0, 0);
      anim.advance(actor, f, state);
    }
    assert.deepEqual([f.st, actor.pose.clip, actor.pose.number], ['atk', 'low', lastCel]);

    const rise = [];
    for (let t = 0; t < 7; t++) {
      sim.step(state, 0, 0);
      anim.advance(actor, f, state);
      rise.push([actor.pose.clip, actor.pose.number]);
    }
    assert.deepEqual(rise, [['low', 4], ['low', 4], ['low', 2], ['low', 2], ['low', 1], ['low', 1], ['guard', 1]], move);
  }
});

test('crouching attacks descend from standing and stay low when entered from crouch', () => {
  for (const [move, button, crouchedNextCel] of [['cp', B.P, 5], ['sweep', B.K, 3]]) {
    for (const crouched of [false, true]) {
      const state = duel('wiz'), f = state.f[1], actor = anim.makeActor(f.ch);
      f.x = 1000;
      for (let t = 0; t < 6; t++) {
        sim.step(state, 0, crouched ? B.D : 0);
        anim.advance(actor, f, state);
      }

      for (const [tick, cel] of (crouched ? [3, crouchedNextCel] : [1, 2]).entries()) {
        sim.step(state, 0, B.D | (tick ? 0 : button));
        anim.advance(actor, f, state);
        const label = `${move}, ${crouched ? 'crouching' : 'standing'} entry, tick ${tick}`;
        assert.deepEqual([f.mv, f.t], [move, tick], label);
        assert.deepEqual([actor.pose.clip, actor.pose.number], ['low', cel], label);
        const cold = restoredOpponent(state, actor).pose;
        assert.deepEqual([cold.clip, cold.number], ['low', tick + 1], `${label}, cold snapshot`);
      }
    }
  }
});

test('Gasdini’s air kick continues downward through retraction and clears the floor', () => {
  const ch = CH.findIndex(fighter => fighter.id === 'wiz');
  for (const [delay, expectedRecoveryTicks] of [[19, 4], [46, 0]]) {
    const state = sim.newMatch(ch, 0, 1), [f] = state.f;
    const actor = anim.makeActor(ch), crowns = [];
    state.phase = 'fight';
    let kicked = false;
    for (let t = 0; t < 60; t++) {
      sim.step(state, t === 0 ? B.U : t === delay ? B.K : 0, 0);
      anim.advance(actor, f, state);
      if (f.mv !== 'jk') continue;
      kicked = true;
      const { rect, density } = actor.art.drawing(actor.pose);
      const top = Math.round(f.y - actor.pose.lift) - rect[5];
      assert.ok(top + rect[3] / density <= sim.GY + 1, `jump-kick delay ${delay}, tick ${f.t}`);
      if (f.t >= 26 && f.t <= 29) crowns.push(top);
    }
    assert.ok(kicked, `jump-kick delay ${delay} entered the attack`);
    assert.equal(crowns.length, expectedRecoveryTicks, `jump-kick delay ${delay} recovery frames`);
    assert.ok(crowns.every((y, i) => !i || y >= crowns[i - 1]),
      `jump-kick delay ${delay} reversed the crown trajectory: ${crowns.join(', ')}`);
  }
});

test('Brioche’s air kick folds into descent and clears the floor until landing', () => {
  const ch = CH.findIndex(fighter => fighter.id === 'bri');
  for (const [delay, foldFrames] of [[1, 6], [19, 6], [21, 4]]) {
    const state = sim.newMatch(ch, 0, 1), [f] = state.f;
    const actor = anim.makeActor(ch), crowns = [];
    state.phase = 'fight';
    let finalSole;
    for (let tick = 0; tick < 60; tick++) {
      sim.step(state, tick === 0 ? B.U : tick === delay ? B.K : 0, 0);
      anim.advance(actor, f, state);
      if (actor.landTick === 0) break;
      if (f.mv !== 'jk' || f.t < 24) continue;
      const { rect, density } = actor.art.drawing(actor.pose);
      const originY = Math.round(f.y - actor.pose.lift);
      if (f.t <= 29) crowns.push(originY - rect[5]);
      finalSole = originY + rect[3] / density - rect[5];
      assert.ok(finalSole <= sim.GY + 1, `jump-kick delay ${delay}, recovery tick ${f.t} penetrated the floor`);
    }
    assert.equal(actor.landTick, 0, `jump-kick delay ${delay} reached landing`);
    assert.equal(crowns.length, foldFrames, `jump-kick delay ${delay} displayed the full available fold`);
    assert.ok(crowns.every((y, i) => !i || y >= crowns[i - 1] - 2),
      `jump-kick delay ${delay} reversed its crown trajectory: ${crowns.join(', ')}`);
    if (delay >= 19) assert.ok(finalSole >= sim.GY - 5, `jump-kick delay ${delay} missed the landing pose`);
  }
});

test('an unobstructed advance or retreat displays every authored stride drawing in order', () => {
  function distinctCycle(drawings) {
    const changes = drawings.filter((drawing, i) => i === 0 || drawing !== drawings[i - 1]);
    if (changes.length > 1 && changes[0] === changes.at(-1)) changes.pop();
    return changes;
  }

  for (const [ch, fighter] of CH.entries()) {
    const art = cels.get(fighter.id);
    if (!art.handlesMeta) continue;
    const walk = art.meta.moves.walk;
    const key = drawing => `${drawing.clip}:${drawing.number}`;
    const authored = distinctCycle(Array.from(walk.timeline, entry => {
      const pose = walk.poses.find(pose => pose.id === entry.pose);
      return key(art.drawing({ clip: walk.clip, number: pose.flip ? -entry.cel : entry.cel }));
    }));
    for (const face of [1, -1]) for (const toward of [true, false]) {
      const state = sim.newMatch(ch, ch, 1), [f, other] = state.f;
      state.phase = 'fight';
      f.x = sim.W / 2 - face * sim.W / 5;
      other.x = sim.W - f.x;
      f.f = face;
      other.f = -face;
      const start = f.x, direction = toward ? face : -face;
      const expected = toward ? authored : authored.slice().reverse();
      const actor = anim.makeActor(ch), complete = [[], []];
      const label = `${fighter.name} ${toward ? 'advance' : 'retreat'} facing ${face > 0 ? 'right' : 'left'}`;
      let travel = 0;
      while (travel < 3 * walk.strideLength) {
        sim.step(state, direction > 0 ? B.R : B.L, 0);
        const next = (f.x - start) * direction;
        assert.ok(f.st === 'walk' && next > travel, `${label} lost its unobstructed walk`);
        travel = next;
        anim.advance(actor, f, state);
        const cycle = Math.floor(travel / walk.strideLength);
        const drawing = art.drawing(actor.pose);
        assert.ok(drawing.rect, `${label} drew an empty cel`);
        complete[cycle - 1]?.push(key(drawing));
      }
      for (const [i, cycle] of complete.entries()) {
        const displayed = distinctCycle(cycle);
        const inOrder = expected.some((_, start) =>
          displayed.every((drawing, offset) => drawing === expected[(start + offset) % expected.length]));
        assert.ok(displayed.length === expected.length && inOrder,
          `${label}, cycle ${i + 1}: expected ${expected.join(', ')}, displayed ${displayed.join(', ')}`);
      }
    }
  }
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

test('mirror-match recolor promotes hits via LRU so hot cels survive past 36 distinct drawings', () => {
  let paletteRuns = 0;
  const makeLayer = () => ({
    width: 0,
    height: 0,
    getContext() {
      return {
        drawImage() {},
        getImageData: () => ({ data: new Uint8ClampedArray(16) }),
        putImageData() {}
      };
    }
  });
  const { cels } = runtime(['sim', 'cels'], {
    document: { createElement: () => makeLayer() }
  });
  const rects = Array.from({ length: 38 }, (_, i) => [i * 10, 0, 10, 10, 5, 10]);
  const art = cels.register('rex', { density: 1, idle: rects }, {
    palette() { paletteRuns++; }
  });
  const ctx = { save() {}, restore() {}, translate() {}, scale() {}, drawImage() {} };
  const actor = { ch: 0, blue: true, art };
  const paintCel = number => art.draw(ctx, actor, { x: 400, y: 612, face: 1, pose: cels.cel('idle', number) });

  for (let n = 1; n <= 36; n++) paintCel(n);
  assert.equal(paletteRuns, 36);

  // Promote cel 1 to MRU, leaving cel 2 as LRU.
  paintCel(1);
  assert.equal(paletteRuns, 36);

  // Drawing cel 37 evicts cel 2 (LRU), not cel 1.
  paintCel(37);
  assert.equal(paletteRuns, 37);

  // Cel 1 remains cached; cel 2 must be recolored again.
  paintCel(1);
  assert.equal(paletteRuns, 37);
  paintCel(2);
  assert.equal(paletteRuns, 38);
});

test('decode uses single-decode fetch-blob fallback when Uint8Array.fromBase64 is absent', async () => {
  const dataUrl = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
  const fakeBlob = { kind: 'webp-blob' };
  const fetched = [], bitmaps = [];
  let imageCalls = 0;

  const { cels } = runtime(['cels'], {
    Uint8Array: {},
    fetch: async url => {
      fetched.push(url);
      return { blob: async () => fakeBlob };
    },
    createImageBitmap: async source => {
      bitmaps.push(source);
      return { close() {} };
    },
    Image: class {
      constructor() { imageCalls++; }
    }
  });
  const art = cels.register('rex', { src: dataUrl }, {});
  await art.load();
  assert.equal(art.ready, true);
  assert.deepEqual(fetched, [dataUrl]);
  assert.deepEqual(bitmaps, [fakeBlob]);
  assert.equal(imageCalls, 0);

  // Without fetch or Uint8Array.fromBase64, decode still falls back to Image.
  const imgSources = [];
  const fallback = runtime(['cels'], {
    Uint8Array: {},
    createImageBitmap: async img => {
      imgSources.push(img.src);
      return { close() {} };
    },
    Image: class {
      set src(v) { this._src = v; this.onload(); }
      get src() { return this._src; }
    }
  });
  const fallbackArt = fallback.cels.register('rex', { src: dataUrl }, {});
  await fallbackArt.load();
  assert.equal(fallbackArt.ready, true);
  assert.deepEqual(imgSources, [dataUrl]);
});

test('paint throws a contextual error naming id, clip and cel when a frame rect is missing or non-iterable', () => {
  const { cels } = runtime(['sim', 'cels']);
  const art = cels.register('rex', {
    density: 1,
    jab: [[0, 0, 10, 10, 5, 10], null, { bad: true }],
    spark: [null]
  }, {});
  const ctx = { save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, drawImage() {} };
  const actor = { ch: 0, blue: false, art };

  for (const [clip, number] of [['jab', 2], ['jab', 3], ['missingClip', 4]]) {
    assert.throws(
      () => art.draw(ctx, actor, { x: 400, y: 612, face: 1, pose: cels.cel(clip, number) }),
      err => !(err instanceof TypeError) &&
        err.message.includes('rex') && err.message.includes(clip) && err.message.includes(String(number))
    );
  }
  assert.throws(
    () => art.effect(ctx, 'spark', 0, 100, 100, 0, 1),
    err => !(err instanceof TypeError) &&
      err.message.includes('rex') && err.message.includes('spark') && err.message.includes('1')
  );
});

test('controller bindings select the authored flip before mirroring the opposite orientation', () => {
  const { cels, sim } = runtime(['sim', 'cels']);
  const bounds = x => [x, 0, 10, 10, 5, 10];
  const binding = { clip: 'idle', number: 1 };
  const art = cels.register('rex', {
    density: 1,
    idle: [bounds(0)],
    sourceGuard: [bounds(20), bounds(30)],
    sourceWalkStop: [bounds(40)]
  }, {
    meta: { moves: {
      guard: { clip: 'sourceGuard', poses: [
        { id: 'guard_forward', cel: 1, controllerCel: binding },
        { id: 'guard_reverse', cel: 2, controllerCel: binding, flip: true }
      ] },
      'walk-stop': { clip: 'sourceWalkStop', poses: [
        { id: 'braking', cel: 1, controllerCel: binding }
      ] }
    } }
  });
  const draws = [];
  const ctx = {
    save() {}, restore() {}, translate() {},
    scale(x) { draws.push(x); },
    drawImage(_, x) { draws.push(x); }
  };
  const actor = { ch: sim.CH.findIndex(f => f.id === 'rex'), art };
  const logical = cels.cel('idle', -1, 3, 4);
  const guard = cels.sourcePose('guard', logical);
  const stop = cels.sourcePose('walk-stop', logical);
  assert.deepEqual(guard, logical);
  assert.equal(art.drawing(guard).poseId, 'guard_reverse');
  assert.equal(art.drawing(stop).poseId, 'braking');
  assert.equal(art.drawing(logical).poseId, null);
  for (const [pose, face] of [[guard, 1], [stop, -1], [logical, 1]]) {
    art.draw(ctx, actor, { x: 100, y: 200, face, pose });
  }
  assert.deepEqual(draws, [-1, 30, 1, 40, -1, 0]);
});

test('isHitstopFreeze detects active hitstop, stop-to-zero release freezes and rejoin hints without extra scripts', () => {
  const { cels } = runtime(['cels']);
  const f = { st: 'atk', mv: 'jab', t: 4 };
  const prev = { round: 1, prevStop: 1, state: 'atk', move: 'jab', tick: 4 };

  assert.equal(cels.isHitstopFreeze({ stop: 3, sf: -1 }, f), true);
  assert.equal(cels.isHitstopFreeze({ stop: 3, sf: 0 }, f), false);
  assert.equal(cels.isHitstopFreeze({ round: 1, stop: 0, sf: -1 }, f), false);
  assert.equal(cels.isHitstopFreeze(null, f), false);

  // Stop 1 -> 0 unfreeze tick with unchanged round/state/move/tick
  assert.equal(cels.isHitstopFreeze({ round: 1, stop: 0, sf: -1 }, f, prev), true);
  assert.equal(cels.isHitstopFreeze({ round: 1, stop: 0, sf: -1 }, { ...f, t: 5 }, prev), false);
  assert.equal(cels.isHitstopFreeze({ round: 2, stop: 0, sf: -1 }, f, prev), false);
  assert.equal(cels.isHitstopFreeze({ round: 1, stop: 0, sf: 0 }, f, prev), false);

  // Snapshot rejoin hint applies only during stop === 0 attacks
  assert.equal(cels.isHitstopFreeze({ round: 1, stop: 0, sf: -1 }, f, null, { hitstopFreeze: true }), true);
  assert.equal(cels.isHitstopFreeze({ round: 1, stop: 0, sf: -1 }, { ...f, st: 'hit' }, null, { hitstopFreeze: true }), false);
});

test('pre-indexed smear and stance metadata stay in sync across repeated ticks and meta swaps', () => {
  // 1. WeakMap smear index in cels.js: handles whip second-half, flip, anchors, and meta replacement
  const FFo5 = runtime(['sim', 'cels']);
  const vipFrames = { density: 1, whip: [[0, 0, 10, 10, 5, 10], [10, 0, 10, 10, 5, 10], [20, 0, 10, 10, 5, 10]] };
  const vipArt = FFo5.cels.register('vip', vipFrames, {
    pose: () => FFo5.cels.cel('whip', 1, 2, 0),
    advance(actor) { actor.pose = FFo5.cels.cel('whip', 1, 2, 0); actor.motion = {}; }
  });
  FFo5.vipMeta = {
    moves: {
      whip: {
        clip: 'whip',
        poses: [{ id: 'w_smear', cel: 2, flip: true, smear: true, anchors: { head: [10, 170], hip: [2, 90], butt: [-12, 95] } }],
        timeline: [{ tick: 5, duration: 1, pose: 'w_smear', cel: 2, phase: 'smear' }]
      }
    }
  };
  const actor = { ch: 0 };
  const fighter = { st: 'atk', mv: 'vip_sb', t: 43, x: 400, y: 612, f: 1 };
  const state = { round: 1, frame: 10, stop: 0, sf: -1 };
  vipArt.advance(actor, fighter, state);
  assert.equal(actor.smear, true);
  assert.equal(actor.pose.number, -2);
  assert.deepEqual({ ...actor.head }, { x: 392, y: 442 });

  // Swapping FF.vipMeta to a new object invalidates the old WeakMap entry immediately
  FFo5.vipMeta = {
    moves: {
      whip: {
        clip: 'whip',
        poses: [{ id: 'w_smear2', cel: 3, flip: false, smear: true, anchors: { head: [14, 165] } }],
        timeline: [{ tick: 5, duration: 1, pose: 'w_smear2', cel: 3, phase: 'smear' }]
      }
    }
  };
  vipArt.advance(actor, fighter, { ...state, frame: 11 });
  assert.equal(actor.smear, true);
  assert.equal(actor.pose.number, 3);
  assert.deepEqual({ ...actor.head }, { x: 416, y: 447 });

  // 2. stance.js syncMeta() precomputed tables update cleanly when FF.wizMeta reference changes
  const FFs = runtime(['sim', 'cels', 'emissions', 'stance', 'wiz-frames', 'wiz', 'anim']);
  const wizCh = FFs.sim.CH.findIndex(c => c.id === 'wiz');
  const makeMeta = (smearTick, settleCel, brakeTickAt) => ({
    guardAnchors: { rearX: -20, leadX: 22 },
    moves: {
      walk: {
        clip: 'walk', strideLength: 64, cycleTicks: 16,
        poses: [{ id: 'w1', cel: 1, dx: 0, lift: 0, footPlant: { planted: 'rear', anchorX: -20 } }],
        timeline: [{ tick: 0, duration: 16, pose: 'w1', cel: 1, atDistance: 0, regDist: 0, phase: 'contact', footPlantTick: true, dust: true }]
      },
      'walk-stop': {
        clip: 'stride', cycleTicks: 6,
        poses: [
          { id: 'catch', cel: 1, dx: 0, lift: 0 },
          { id: 'settle', cel: settleCel, dx: 0, lift: 0 }
        ],
        timeline: [
          { tick: brakeTickAt, duration: 2, pose: 'catch', cel: 1, phase: 'contact', brakeTick: true, dust: true },
          { tick: 2, duration: 4, pose: 'settle', cel: settleCel, phase: 'recovery' }
        ],
        walkStop: [
          { pose: 'catch', cel: 1, foot: 'both', rearX: -20, leadX: 24 },
          { pose: 'settle', cel: settleCel, foot: 'both', rearX: -20, leadX: 22 }
        ]
      },
      jab: {
        clip: 'basics', cycleTicks: 15,
        poses: [
          { id: 'j_ant', cel: 1, smear: false },
          { id: 'j_smear', cel: 3, smear: true },
          { id: 'j_hit', cel: 4, smear: false }
        ],
        timeline: [
          { tick: 0, duration: smearTick, pose: 'j_ant', cel: 1, phase: 'anticipation' },
          { tick: smearTick, duration: 1, pose: 'j_smear', cel: 3, phase: 'smear' },
          { tick: smearTick + 1, duration: 10, pose: 'j_hit', cel: 4, phase: 'recovery' }
        ]
      }
    }
  });
  const brakeDustTick = () => {
    const match = FFs.sim.newMatch(wizCh, 0, 1);
    match.phase = 'fight';
    match.f[0].x = 400;
    const wizActor = FFs.anim.makeActor(wizCh);
    for (let i = 0; i < 6; i++) {
      FFs.sim.step(match, FFs.sim.B.R, 0);
      FFs.anim.advance(wizActor, match.f[0], match);
    }
    for (let s = 1; s <= 5; s++) {
      FFs.sim.step(match, 0, 0);
      FFs.anim.advance(wizActor, match.f[0], match);
      if (wizActor.dustCue?.kind === 'brake') return s;
    }
    return -1;
  };

  FFs.wizMeta = makeMeta(3, 3, 0);
  const p1 = FFs.cels.get('wiz').pose({ st: 'atk', mv: 'jab', t: 3, f: 1 }, { stop: 0, sf: -1 });
  assert.equal(p1.number, 3);
  assert.equal(p1.smear, true);
  // Hitstop skips precomputed isSmear entry onto non-smear recovery cel 4
  const p1Stop = FFs.cels.get('wiz').pose({ st: 'atk', mv: 'jab', t: 3, f: 1 }, { stop: 2, sf: -1 });
  assert.equal(p1Stop.number, 4);
  assert.equal(p1Stop.smear, undefined);
  // Walk-stop settle uses precomputed settleTarget cel 3 and brakeEntry tick 0 (stalled=2)
  const s1 = FFs.cels.get('wiz').pose({ st: 'idle', t: 4, f: 1, mt: 0 }, { stop: 0, sf: -1 }, { travel: 10, stalled: 4 });
  assert.equal(s1.clip, 'stride');
  assert.equal(s1.number, 3);
  assert.equal(brakeDustTick(), 2);

  // Swap FF.wizMeta reference: smear moves to t=2, settleTarget changes to cel 5, brakeTick moves to 1 (stalled=3)
  FFs.wizMeta = makeMeta(2, 5, 1);
  const p2 = FFs.cels.get('wiz').pose({ st: 'atk', mv: 'jab', t: 2, f: 1 }, { stop: 0, sf: -1 });
  assert.equal(p2.number, 3);
  assert.equal(p2.smear, true);
  const s2 = FFs.cels.get('wiz').pose({ st: 'idle', t: 4, f: 1, mt: 0 }, { stop: 0, sf: -1 }, { travel: 10, stalled: 4 });
  assert.equal(s2.clip, 'stride');
  assert.equal(s2.number, 5);
  assert.equal(brakeDustTick(), 3);
});

test('stance.js does not double-apply baked pose.lift while honoring runtimeLift and keeping anchors aligned', () => {
  const FFs = runtime(['sim', 'cels', 'emissions', 'stance', 'wiz-frames', 'wiz', 'anim']);
  const wizCh = FFs.sim.CH.findIndex(c => c.id === 'wiz');
  const wizArt = FFs.cels.get('wiz');
  const GY = FFs.sim.GY;

  FFs.wizMeta = {
    guardAnchors: { rearX: -20, leadX: 22 },
    moves: {
      walk: {
        clip: 'walk', strideLength: 64, cycleTicks: 16,
        poses: [{ id: 'w1', cel: 1, dx: 0, lift: 0, footPlant: { planted: 'rear', anchorX: -20 } }],
        timeline: [{ tick: 0, duration: 16, pose: 'w1', cel: 1, atDistance: 0, regDist: 0, phase: 'contact' }]
      },
      'walk-stop': {
        clip: 'stride', cycleTicks: 6,
        poses: [
          { id: 'catch', cel: 1, dx: 0, lift: 14 },
          { id: 'settle', cel: 2, dx: 0, lift: 9 }
        ],
        timeline: [
          { tick: 0, duration: 2, pose: 'catch', cel: 1, phase: 'brake', brakeTick: true },
          { tick: 2, duration: 4, pose: 'settle', cel: 2, phase: 'recovery' }
        ],
        walkStop: [
          { pose: 'catch', cel: 1, foot: 'both', rearX: -20, leadX: 24 },
          { pose: 'settle', cel: 2, foot: 'both', rearX: -20, leadX: 22 }
        ]
      },
      jump: {
        clip: 'jump', strideLength: 0, cycleTicks: 50,
        poses: [
          { id: 'jump_01', cel: 1, dx: 0, lift: 0, footPlant: { planted: 'both', anchorX: -20, anchorY: 0 }, anchors: { head: [10, 210], hip: [0, 110], butt: [-20, 106], vent: [-24, 106, -1, 0] } },
          { id: 'jump_03', cel: 3, dx: 0, lift: 18, footPlant: { planted: 'none', anchorX: null, anchorY: null }, anchors: { head: [12, 240], hip: [0, 150], butt: [-20, 146], vent: [-24, 146, -1, 0] } },
          { id: 'jump_04', cel: 4, dx: 0, lift: 32, footPlant: { planted: 'none', anchorX: null, anchorY: null }, anchors: { head: [15, 270], hip: [0, 160], butt: [-20, 156], vent: [-24, 156, -1, 0] } },
          { id: 'jump_05', cel: 5, dx: 0, lift: 16, footPlant: { planted: 'none', anchorX: null, anchorY: null }, anchors: { head: [14, 250], hip: [0, 148], butt: [-20, 144], vent: [-24, 144, -1, 0] } }
        ],
        timeline: [
          { tick: 0, duration: 2, pose: 'jump_01', cel: 1, phase: 'anticipation' },
          { tick: 2, duration: 10, pose: 'jump_03', cel: 3, phase: 'follow_through' },
          { tick: 12, duration: 20, pose: 'jump_04', cel: 4, phase: 'apex', runtimeLift: 7 },
          { tick: 32, duration: 18, pose: 'jump_05', cel: 5, phase: 'follow_through' }
        ]
      }
    }
  };

  // 1. Baked pose.lift without runtimeLift yields cel.lift === 0 and ground-relative anchors
  const riseActor = FFs.anim.makeActor(wizCh);
  const riseFighter = { ch: wizCh, st: 'jump', t: 4, x: 400, y: GY - 40, vy: -10, f: 1, mt: 0 };
  wizArt.advance(riseActor, riseFighter, { round: 1, frame: 1, stop: 0, sf: -1 });
  assert.equal(riseActor.pose.number, 3);
  assert.equal(riseActor.pose.lift, 0);
  assert.deepEqual({ ...riseActor.head }, { x: 412, y: (GY - 40) - 240 });
  assert.deepEqual({ ...riseActor.hip }, { x: 400, y: (GY - 40) - 150 });
  assert.deepEqual({ ...riseActor.butt }, { x: 376, y: (GY - 40) - 146 });

  // 2. Explicit entry.runtimeLift is honored without adding cp.lift (32)
  const apexActor = FFs.anim.makeActor(wizCh);
  const apexFighter = { ch: wizCh, st: 'jump', t: 15, x: 400, y: GY - 80, vy: 0, f: 1, mt: 0 };
  wizArt.advance(apexActor, apexFighter, { round: 1, frame: 2, stop: 0, sf: -1 });
  assert.equal(apexActor.pose.number, 4);
  assert.equal(apexActor.pose.lift, 7);
  assert.deepEqual({ ...apexActor.head }, { x: 415, y: (GY - 80) - 7 - 270 });
  assert.deepEqual({ ...apexActor.hip }, { x: 400, y: (GY - 80) - 7 - 160 });
  assert.deepEqual({ ...apexActor.butt }, { x: 376, y: (GY - 80) - 7 - 156 });

  // 3. stopAt catch and settle cels pass 0 lift even when pose.lift is set in metadata
  const catchPose = wizArt.pose({ st: 'idle', t: 2, f: 1, mt: 0 }, { stop: 0, sf: -1 }, { travel: 10, stalled: 2 });
  assert.equal(catchPose.lift, 0);
  const settlePose = wizArt.pose({ st: 'idle', t: 4, f: 1, mt: 0 }, { stop: 0, sf: -1 }, { travel: 10, stalled: 4 });
  assert.equal(settlePose.lift, 0);

  // 4. Legacy pose with explicit cel lift (backdash tick 2 -> air cel 3, lift=18) retains lift on anchors
  const bdActor = FFs.anim.makeActor(wizCh);
  const bdFighter = { ch: wizCh, st: 'backdash', t: 2, x: 400, y: GY, vy: 0, f: 1, mt: 0 };
  wizArt.advance(bdActor, bdFighter, { round: 1, frame: 3, stop: 0, sf: -1 });
  assert.equal(bdActor.pose.clip, 'air');
  assert.equal(bdActor.pose.number, 3);
  assert.equal(bdActor.pose.lift, 18);
  const airTop = FFs.wizFrames.air[2][5];
  assert.equal(bdActor.hip.y, GY - 18 - airTop * 0.48);
});

test('stance.js jumpRoles.fall selects airborne post-apex poses over grounded landing recovery', () => {
  const FFs = runtime(['sim', 'cels', 'emissions', 'stance', 'wiz-frames', 'wiz']);
  const wizArt = FFs.cels.get('wiz');
  const falling = { st: 'jump', t: 35, vy: 9, f: 1 };

  // 1. Template-style jump_01..jump_07 without "fall" in pose id prefers airborne follow_through (jump_05)
  FFs.wizMeta = {
    moves: {
      jump: {
        clip: 'jump', cycleTicks: 51,
        poses: [
          { id: 'jump_01', cel: 1, footPlant: { planted: 'both' } },
          { id: 'jump_03', cel: 3, footPlant: { planted: 'none' } },
          { id: 'jump_04', cel: 4, footPlant: { planted: 'none' } },
          { id: 'jump_05', cel: 5, footPlant: { planted: 'none' } },
          { id: 'jump_06', cel: 6, footPlant: { planted: 'none' } },
          { id: 'jump_07', cel: 7, footPlant: { planted: 'both' } }
        ],
        timeline: [
          { tick: 0, duration: 2, pose: 'jump_01', cel: 1, phase: 'anticipation' },
          { tick: 2, duration: 10, pose: 'jump_03', cel: 3, phase: 'follow_through' },
          { tick: 12, duration: 20, pose: 'jump_04', cel: 4, phase: 'apex' },
          { tick: 32, duration: 15, pose: 'jump_05', cel: 5, phase: 'follow_through' },
          { tick: 47, duration: 2, pose: 'jump_06', cel: 6, phase: 'transition_snap' },
          { tick: 49, duration: 2, pose: 'jump_07', cel: 7, phase: 'recovery' }
        ]
      }
    }
  };
  assert.equal(wizArt.pose(falling, {}).number, 5);
  assert.equal(wizArt.pose({ ...falling, vy: 14 }, {}).number, 5);

  // 2. When no post-apex follow_through exists, prefers airborne transition_snap (jump_06) over grounded jump_07
  FFs.wizMeta = {
    moves: {
      jump: {
        clip: 'jump', cycleTicks: 51,
        poses: [
          { id: 'jump_01', cel: 1, footPlant: { planted: 'both' } },
          { id: 'jump_04', cel: 4, footPlant: { planted: 'none' } },
          { id: 'jump_06', cel: 6, footPlant: { planted: 'none' } },
          { id: 'jump_07', cel: 7, footPlant: { planted: 'both' } }
        ],
        timeline: [
          { tick: 0, duration: 2, pose: 'jump_01', cel: 1, phase: 'anticipation' },
          { tick: 12, duration: 35, pose: 'jump_04', cel: 4, phase: 'apex' },
          { tick: 47, duration: 2, pose: 'jump_06', cel: 6, phase: 'transition_snap' },
          { tick: 49, duration: 2, pose: 'jump_07', cel: 7, phase: 'recovery' }
        ]
      }
    }
  };
  assert.equal(wizArt.pose(falling, {}).number, 6);

  // 3. When only grounded recovery exists after apex, falls back cleanly to recovery
  FFs.wizMeta = {
    moves: {
      jump: {
        clip: 'jump', cycleTicks: 51,
        poses: [
          { id: 'jump_01', cel: 1, footPlant: { planted: 'both' } },
          { id: 'jump_04', cel: 4, footPlant: { planted: 'none' } },
          { id: 'jump_07', cel: 7, footPlant: { planted: 'both' } }
        ],
        timeline: [
          { tick: 0, duration: 2, pose: 'jump_01', cel: 1, phase: 'anticipation' },
          { tick: 12, duration: 37, pose: 'jump_04', cel: 4, phase: 'apex' },
          { tick: 49, duration: 2, pose: 'jump_07', cel: 7, phase: 'recovery' }
        ]
      }
    }
  };
  assert.equal(wizArt.pose(falling, {}).number, 7);
});

test('decode falls back to Image when fetch(dataUrl) or blob decoding rejects under strict CSP', async () => {
  const dataUrl = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';

  // 1. fetch(dataUrl) rejects (e.g. connect-src CSP blocking data: URLs)
  const imgSources = [];
  const { cels } = runtime(['cels'], {
    Uint8Array: {},
    fetch: async () => { throw new TypeError('Refused to connect by CSP connect-src'); },
    createImageBitmap: async source => {
      imgSources.push(source.src);
      return { close() {} };
    },
    Image: class {
      set src(v) { this._src = v; this.onload(); }
      get src() { return this._src; }
    }
  });
  const art = cels.register('rex', { src: dataUrl }, {});
  await art.load();
  assert.equal(art.ready, true);
  assert.deepEqual(imgSources, [dataUrl]);

  // 2. fetch succeeds but createImageBitmap(blob) rejects -> still falls back to Image
  const fallbackSources = [];
  const fakeBlob = { kind: 'webp-blob' };
  const second = runtime(['cels'], {
    Uint8Array: {},
    fetch: async () => ({ blob: async () => fakeBlob }),
    createImageBitmap: async source => {
      if (source === fakeBlob) throw new Error('blob decode unsupported');
      fallbackSources.push(source.src);
      return { close() {} };
    },
    Image: class {
      set src(v) { this._src = v; this.onload(); }
      get src() { return this._src; }
    }
  });
  const secondArt = second.cels.register('rex', { src: dataUrl }, {});
  await secondArt.load();
  assert.equal(secondArt.ready, true);
  assert.deepEqual(fallbackSources, [dataUrl]);
});

test('wrappedPose suppresses Orig-5 smear on the stop 1 -> 0 unfreeze tick to match wrappedAdvance', () => {
  const FFo5 = runtime(['sim', 'cels']);
  const frames = { density: 1, jab: [[0, 0, 10, 10, 5, 10], [10, 0, 10, 10, 5, 10]] };
  const art = FFo5.cels.register('rex', frames, {
    pose: () => FFo5.cels.cel('jab', 1),
    advance(actor) {
      actor.pose = FFo5.cels.cel('jab', 1);
      if (!actor.motion) actor.motion = {};
    }
  });
  FFo5.rexMeta = {
    moves: {
      jab: {
        clip: 'jab',
        poses: [{ id: 'j_smear', cel: 2, smear: true }],
        timeline: [{ tick: 4, duration: 1, pose: 'j_smear', cel: 2, phase: 'smear' }]
      }
    }
  };

  const actor = { ch: 0 };
  const fighter = { st: 'atk', mv: 'jab', t: 4, x: 400, y: 612, f: 1 };

  // Hitstop tick (stop = 1): smear suppressed.
  const stopState = { round: 1, frame: 10, stop: 1, sf: -1 };
  art.advance(actor, fighter, stopState);
  assert.equal(actor.pose.number, 1);
  assert.equal(actor.smear, false);

  // Stop 1 -> 0 unfreeze tick with unchanged round/state/move/tick:
  // wrappedAdvance, wrappedActionHint, and wrappedPose must all stay unfrozen-suppressed.
  const unfreezeState = { round: 1, frame: 11, stop: 0, sf: -1 };
  art.advance(actor, fighter, unfreezeState);
  assert.equal(actor.pose.number, 1);
  assert.equal(actor.smear, false);
  assert.equal(art.actionHint(actor.motion)?.hitstopFreeze, true);
  assert.deepEqual(art.pose(fighter, unfreezeState, actor.motion), actor.pose);

  // Explicit motion.hitstopFreeze also suppresses smear.
  assert.equal(art.pose(fighter, unfreezeState, { hitstopFreeze: true }).number, 1);

  // Next normal stop = 0 tick clears _o5HitstopFreeze and allows the smear cel.
  const normalState = { round: 1, frame: 12, stop: 0, sf: -1 };
  art.advance(actor, fighter, normalState);
  assert.equal(actor.pose.number, 2);
  assert.equal(actor.smear, true);
  assert.deepEqual(art.pose(fighter, normalState, actor.motion), actor.pose);
});
