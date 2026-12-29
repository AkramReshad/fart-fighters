const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const { readSheet } = require('../tools/webp-sheet.js');

const context = vm.createContext({});
context.window = context;
for (const file of ['sim', 'cels', 'vip-frames', 'vip', 'anim']) {
  const path = join(__dirname, '../src', file + '.js');
  vm.runInContext(readFileSync(path, 'utf8'), context, { filename: path });
}
const { sim, anim } = context.FF;
const viper = sim.CH.findIndex(ch => ch.id === 'vip');
const rex = sim.CH.findIndex(ch => ch.id === 'rex');

test('the ambush draws only confirmed follow-up hits and resolves the killing contact', () => {
  const cases = [
    { gap: 548, hits: [22, 29, 35, 41, 47, 53, 59, 65] },
    { gap: 549, hits: [] },
    { gap: 290, block: true, hits: [16] },
    { gap: 218, wall: true, hp: 4, hits: [11] },
    { gap: 218, wall: true, hp: 10, hits: [11, 29, 35] },
    { gap: 200, wall: true, hits: [11, 29, 35, 41, 47, 53, 59, 65] }
  ];
  for (const { gap, block, wall, hp = 100, hits } of cases) for (const face of [1, -1]) {
    const state = sim.newMatch(viper, rex, 0), actor = anim.makeActor(viper);
    state.phase = 'fight';
    const [f, other] = state.f;
    f.f = face;
    other.f = -face;
    other.x = wall ? (face > 0 ? sim.XR : sim.XL) : sim.W / 2 + face * gap / 2;
    f.x = other.x - face * gap;
    other.hp = hp;
    f.mt = 100;
    const actual = [];
    for (let i = 0; i < 185; i++) {
      const stop = state.stop, previous = actor.presentation, pose = actor.pose;
      state.ev.length = 0;
      const defense = block ? (other.f > 0 ? sim.B.L : sim.B.R) : 0;
      sim.step(state, i === 0 ? sim.B.X : 0, defense);
      anim.advance(actor, f, state);
      const view = actor.presentation;
      if (!view) continue;
      assert.ok(view.x >= sim.XL && view.x <= sim.XR && Number.isFinite(view.y));
      for (const event of state.ev) if (event.k === 'hit') {
        actual.push(f.t);
        assert.equal(event.blk, Number(!!block));
        assert.equal(view.hidden, false, 'impact struck during a hidden cel');
        if (f.t >= 29) {
          assert.equal(view.impact.dir, view.face);
          assert.ok(Math.abs(view.impact.x - event.x) < 16, 'strike missed the visible target');
          assert.ok(view.impact.y < view.y - 75, 'impact left the striking limb');
        }
      }
      if (stop && previous && actual.at(-1) === f.t) {
        assert.deepEqual(actor.pose, pose, 'an impact cel kept animating during hit stop');
        assert.deepEqual(view, previous, 'the visible root moved during hit stop');
      }
      if (hp === 4 && other.st === 'ko' && f.t > actual[0] && f.t < 25) {
        assert.equal(view.hidden, false, 'opening knockout hid the recovery');
        assert.equal(actor.pose.number, 6);
      }
      if (f.t >= 27 && (f.hc !== 1 || other.st === 'ko' && other.t > 1)) {
        assert.notEqual(actor.pose.clip, 'ambushCombo', 'pursuit continued without a live target');
      }
    }
    assert.deepEqual(actual, hits, 'unexpected contacts at gap ' + gap);
    assert.equal(actor.presentation, null, 'the ambush root leaked into the next state');
  }
});

test('invalid restored special clocks select a safe body and projectile drawing', () => {
  const state = sim.newMatch(viper, rex, 0), actor = anim.makeActor(viper);
  state.phase = 'ko';
  const [f, other] = state.f;
  f.st = 'atk';
  f.mv = 'vip_sx';
  f.hc = 1;
  f.t = NaN;
  other.st = 'ko';
  other.t = 2;
  anim.advance(actor, f, state);
  assert.equal(actor.pose.clip, 'idle');
  const key = age => {
    let selected;
    actor.art.projectiles.shot({ globalAlpha: 1 }, { vx: -14, w: 30, t: age, life: 10 }, {
      effect(_, clip, tick) { selected = [clip, tick]; }
    });
    return selected;
  };
  assert.deepEqual(key(3), ['shotFx', 2]);
  assert.deepEqual(key(undefined), ['shotFx', 0]);
});

test('a real jab interruption restores the normal render root before the ambush crosses', () => {
  const state = sim.newMatch(viper, rex, 0), actor = anim.makeActor(viper);
  state.phase = 'fight';
  const [f, other] = state.f;
  f.x = 600;
  other.x = 704;
  f.mt = 100;
  sim.step(state, sim.B.X, sim.B.P);
  anim.advance(actor, f, state);
  assert.equal(actor.presentation.hidden, false);
  for (let i = 0; i < 48 && f.st !== 'hit'; i++) {
    sim.step(state, 0, 0);
    anim.advance(actor, f, state);
  }
  assert.equal(f.st, 'hit');
  assert.equal(actor.presentation, null);
});

test('the ambush follows actual airborne contacts and clears its pursuit after landing or timeout', () => {
  for (const slot of [0, 1]) for (const face of [1, -1]) {
    const cases = [[5, false, true, 200], [10, false, false, 200], [-1, true, false, 200],
      [2, false, false, 500], [-1, false, false, 290, true]];
    for (const [jump, timeout, follow, gap, guard] of cases) {
      const state = sim.newMatch(slot ? rex : viper, slot ? viper : rex, 0);
      state.phase = 'fight';
      if (timeout) state.timer = 20;
      const f = state.f[slot], other = state.f[1 - slot], actor = anim.makeActor(viper);
      f.x = 640 - face * gap / 2;
      other.x = f.x + face * gap;
      f.f = face;
      other.f = -face;
      f.mt = 100;
      const hits = [];
      let jumped = false, fell = false, reachedFinisher = false;
      for (let i = 0; i < 235; i++) {
        const superInput = i === 0 ? sim.B.X : 0;
        const takeoff = f.t === jump && !state.stop && !jumped;
        if (takeoff) jumped = true;
        const defense = takeoff ? sim.B.U : guard ? (other.f > 0 ? sim.B.L : sim.B.R) : 0;
        const old = f.t;
        state.ev.length = 0;
        sim.step(state, slot ? defense : superInput, slot ? superInput : defense);
        anim.advance(actor, f, state);
        if (f.mv !== 'vip_sx') continue;
        const hit = state.ev.find(event => event.k === 'hit' && (event.v === 1 - slot || guard && event.blk));
        const view = actor.presentation;
        if (hit) hits.push(f.t);
        if (f.t === 18 && jump === 10) {
          assert.equal(other.st, 'down', 'the defender did not land before the reprises');
          assert.equal(view.hidden, true, 'a landing was shown as a second catch');
          fell = true;
        }
        if (f.t >= 29 && f.t !== old) assert.equal(!!view.impact, !!hit);
        if (f.t === 65) reachedFinisher = true;
        if (!follow && f.t >= 25) {
          assert.equal(view.hidden, false);
          assert.equal(view.x, f.x);
          assert.ok(actor.pose.clip === 'ambushEntry' || actor.pose.clip === 'idle');
          if (f.t === 65) {
            const restored = sim.snapshot(state);
            for (const hint of [undefined, { travel: 0, ambushContact: null },
              { travel: 0, ambushContact: { tick: 65, dir: face } }]) {
              const peer = anim.makeActor(viper);
              anim.advance(peer, restored.f[slot], restored, hint);
              assert.deepEqual(peer.presentation, view);
              assert.deepEqual(peer.pose, actor.pose);
            }
          }
        }
      }
      const expected = follow ? [11, 29, 35, 41, 47, 53, 59, 65] : guard ? [16] : gap === 500 ? [] : [11];
      assert.deepEqual(hits, expected);
      assert.ok(reachedFinisher, 'the clock never reached its final beat');
      if (jump === 10) assert.ok(fell);
      if (timeout) assert.equal(state.how, 'time');
      assert.equal(actor.presentation, null);
    }
  }
});

test('the mirror ambush finisher tracks the launch direction when a wall limits its stance', () => {
  for (const face of [1, -1]) {
    const state = sim.newMatch(viper, viper, 0), actor = anim.makeActor(viper);
    state.phase = 'fight';
    const [other, f] = state.f;
    const wall = face > 0 ? sim.XR : sim.XL;
    other.x = wall - face;
    f.x = other.x - face * 92;
    f.f = face;
    other.f = -face;
    f.mt = 100;
    let release;
    for (let i = 0; i < 150 && !release; i++) {
      state.ev.length = 0;
      sim.step(state, 0, i ? 0 : sim.B.X);
      anim.advance(actor, f, state);
      if (f.t !== 65) continue;
      release = state.ev.find(event => event.k === 'hit' && event.v === 0);
    }
    assert.ok(release);
    assert.equal(release.dir, -face);
    assert.equal(actor.presentation.impact.dir, release.dir);
    assert.equal(actor.presentation.x, wall);
  }
});

test('armored ambush impacts hold and survive snapshots without the original hit events', () => {
  const titan = sim.CH.findIndex(ch => ch.id === 'tit');
  for (const slot of [0, 1]) for (const face of [1, -1]) {
    const state = sim.newMatch(slot ? titan : viper, slot ? viper : titan, 0);
    state.phase = 'fight';
    // Resetting the match round retains the previous resolution.
    state.how = 'time';
    const f = state.f[slot], other = state.f[1 - slot], actor = anim.makeActor(viper);
    f.x = 640 - face * 100;
    other.x = f.x + face * 200;
    f.f = face;
    other.f = -face;
    f.mt = other.mt = 100;
    const hits = [];
    let frozen = 0;
    for (let i = 0; i < 155; i++) {
      state.ev.length = 0;
      const prev = actor.presentation, wasFrozen = state.stop;
      const supers = i ? 0 : sim.B.X;
      sim.step(state, supers, supers);
      anim.advance(actor, f, state);
      const event = state.ev.find(e => e.k === 'hit' && e.sup && e.v === 1 - slot);
      if (event) {
        hits.push(f.t);
        assert.ok(state.ev.some(e => e.k === 'armor'));
        assert.equal(actor.presentation.hidden, false);
        assert.equal(!!actor.presentation.impact, f.t >= 29);
      }
      if (wasFrozen && prev?.impact) {
        frozen++;
        assert.deepEqual(actor.presentation, prev);
      }
      if (event || wasFrozen && prev?.impact) {
        const restored = sim.snapshot(state);
        const peer = anim.makeActor(viper);
        const hint = JSON.parse(JSON.stringify(anim.footworkHint(actor)));
        anim.advance(peer, restored.f[slot], restored, hint);
        assert.deepEqual(peer.pose, actor.pose);
        assert.deepEqual(peer.presentation, actor.presentation);
      }
      if (f.t >= 10 && f.t <= 34 && f.mv === 'vip_sx') {
        const restored = sim.snapshot(state);
        const hints = [undefined, { travel: 0, ambushContact: null },
          { travel: 0, ambushContact: { tick: '29', dir: face } },
          { travel: 0, ambushContact: { tick: 11, dir: face } }];
        for (const hint of hints) {
          const peer = anim.makeActor(viper);
          anim.advance(peer, restored.f[slot], restored, hint);
          assert.deepEqual(peer.pose, actor.pose);
          assert.deepEqual(peer.presentation, actor.presentation);
        }
      }
    }
    assert.deepEqual(hits, [11, 29, 35, 41, 47, 53, 59]);
    assert.ok(frozen > 0);
    assert.equal(actor.presentation, null);
  }
});

for (const [outcome, gap, impact] of [['hit', 155, 0], ['block', 106, 1], ['whiff', 156, null]]) {
  test('Viper’s standing jab keeps its contact drawing and recovers on ' + outcome, () => {
    for (const face of [1, -1]) {
      const state = sim.newMatch(viper, rex, 0);
      state.phase = 'fight';
      const [f, other] = state.f;
      f.x = (sim.W - gap * face) / 2;
      other.x = f.x + gap * face;
      f.f = face;
      other.f = -face;
      const actor = anim.makeActor(viper);
      anim.advance(actor, f, state);
      const guard = actor.pose;
      const origin = f.x;
      const drawings = new Map(), contacts = [];
      const defense = outcome === 'block' ? (face > 0 ? sim.B.R : sim.B.L) : 0;
      let frozen = 0;
      for (let tick = 0; tick <= 20; tick++) {
        const stop = state.stop;
        const previous = actor.pose;
        state.ev.length = 0;
        sim.step(state, tick === 0 ? sim.B.P : 0, defense);
        anim.advance(actor, f, state);
        assert.equal(f.x, origin, 'standing jab moved its root');
        for (const event of state.ev) if (event.k === 'hit') contacts.push([f.t, event.blk]);
        if (stop) {
          frozen++;
          assert.deepEqual(actor.pose, previous, 'contact drawing changed during hit stop');
        }
        if (f.mv === 'jab') drawings.set(f.t, actor.pose);
      }
      assert.deepEqual(contacts, impact === null ? [] : [[4, impact]]);
      assert.equal(frozen, outcome === 'hit' ? 4 : outcome === 'block' ? 2 : 0);
      assert.deepEqual(drawings.get(0), guard);
      assert.notDeepEqual(drawings.get(1), guard, 'missing anticipation');
      const contact = drawings.get(4);
      assert.deepEqual([...drawings].filter(([, pose]) => pose.smear).map(([tick]) => tick), [3],
        'jab must show a single smear before the active tick');
      assert.notDeepEqual(drawings.get(3), contact, 'smear must differ from held contact drawing');
      assert.notDeepEqual(contact, guard, 'missing contact');
      for (const tick of [5, 6, 7]) assert.deepEqual(drawings.get(tick), contact);
      assert.notDeepEqual(drawings.get(8), contact, 'missing retraction');
      assert.notDeepEqual(drawings.get(8), guard, 'snapped directly back to guard');
      assert.notDeepEqual(drawings.get(9), drawings.get(8), 'missing the second retraction drawing');
      assert.deepEqual(drawings.get(13), guard);
      assert.deepEqual(actor.pose, guard);
    }
  });
}

test('a jab or kick carries the open guard into its first tick', () => {
  for (const input of [sim.B.P, sim.B.K]) {
    const state = sim.newMatch(viper, rex, 0);
    state.phase = 'fight';
    const f = state.f[0], actor = anim.makeActor(viper);
    anim.advance(actor, f, state);
    const neutral = actor.pose;
    for (let t = 0; t < 21; t++) {
      sim.step(state, 0, 0);
      anim.advance(actor, f, state);
    }
    const incoming = actor.pose;
    assert.notDeepEqual(incoming, neutral);
    sim.step(state, input, 0);
    anim.advance(actor, f, state);
    assert.deepEqual(actor.pose, incoming);
  }
});

test('buffered Viper normals leave hit stop through the first jab recoil and land once', () => {
  for (const [input, follow, active] of [[sim.B.P, 'jab2', 6], [sim.B.K, 'kick', 8]]) {
    for (const face of [1, -1]) {
      const state = sim.newMatch(viper, rex, 0), actor = anim.makeActor(viper);
      state.phase = 'fight';
      const [f, other] = state.f;
      f.x = 640 - face * 60;
      other.x = f.x + face * 120;
      f.f = face;
      other.f = -face;
      const hits = [];
      let contact, entry, freeze;
      for (let i = 0; i < 30; i++) {
        state.ev.length = 0;
        sim.step(state, i === 0 ? sim.B.P : i === 6 ? input : 0, 0);
        anim.advance(actor, f, state);
        if (f.mv === 'jab' && f.t === 4) {
          contact ??= actor.pose;
          assert.deepEqual(actor.pose, contact);
          if (i === 6) freeze = state.stop;
        }
        if (f.mv === follow && f.t === 0) entry = actor.pose;
        for (const event of state.ev) if (event.k === 'hit') hits.push([f.mv, f.t]);
      }
      assert.ok(freeze > 0, 'the second input was not sent during hit stop');
      assert.deepEqual(entry, anim.targetPose({ ch: viper, st: 'atk', mv: 'jab', t: 8 }, state));
      assert.deepEqual(hits, [['jab', 4], [follow, active]]);
    }
  }
});

test('Viper restores the planted pose when cancelling a late blocked kick', () => {
  const state = sim.newMatch(viper, rex, 0), actor = anim.makeActor(viper);
  state.phase = 'fight';
  state.f[1].x = state.f[0].x + 130;
  const f = state.f[0], { B } = sim;
  for (let tick = 0; tick < 40 && f.t < 27; tick++) {
    sim.step(state, tick === 0 ? B.K : 0, B.R);
    anim.advance(actor, f, state);
  }
  const recovery = actor.pose;
  sim.step(state, B.S, B.R);
  anim.advance(actor, f, state);
  assert.equal(f.mv, 'vip_sn');
  assert.deepEqual(actor.pose, recovery);
  const peer = anim.makeActor(viper);
  anim.advance(peer, f, state, JSON.parse(JSON.stringify(anim.footworkHint(actor))));
  assert.deepEqual(peer.pose, recovery);
});

test('a walked jab restores its carried step and rejects a remote drawing override', () => {
  const state = sim.newMatch(viper, rex, 0), actor = anim.makeActor(viper);
  state.phase = 'fight';
  const f = state.f[0];
  for (let i = 0; i < 8; i++) {
    sim.step(state, sim.B.R, 0);
    anim.advance(actor, f, state);
  }
  for (const input of [sim.B.P, 0]) {
    sim.step(state, input, 0);
    anim.advance(actor, f, state);
    const hint = JSON.parse(JSON.stringify(anim.footworkHint(actor)));
    const peer = anim.makeActor(viper);
    assert.equal(f.mv, 'jab');
    assert.equal(hint.entry.st, 'walk');
    anim.advance(peer, f, state, hint);
    assert.deepEqual(peer.pose, actor.pose);

    const forged = { clip: 'unknown-sheet', number: 1, dx: 0, lift: 0 };
    const corrupted = {
      ...hint, entry: { ...hint.entry, st: 'atk', mv: 'jab', t: 1, entry: forged, jabPlant: forged }
    };
    const restored = anim.makeActor(viper);
    anim.advance(restored, f, state, corrupted);
    assert.deepEqual(restored.pose, anim.targetPose(f, state));
  }
});

test('an idle guard late in a full-length round is carried into a restored jab', () => {
  const state = sim.newMatch(viper, rex, 0), actor = anim.makeActor(viper);
  state.phase = 'fight';
  const f = state.f[0];
  f.t = sim.ROUND_FRAMES + 90;
  anim.advance(actor, f, state);
  const guard = actor.pose;
  sim.step(state, sim.B.P, 0);
  anim.advance(actor, f, state);
  const peer = anim.makeActor(viper);
  anim.advance(peer, f, state, anim.footworkHint(actor));
  assert.equal(f.mv, 'jab');
  assert.deepEqual(peer.pose, guard);
});

test('a peer without a step hint recovers the walked plant during a super freeze', () => {
  const state = sim.newMatch(viper, rex, 0), actor = anim.makeActor(viper);
  state.phase = 'fight';
  const [f, other] = state.f;
  other.mt = 100;
  for (let i = 0; i < 11; i++) {
    sim.step(state, sim.B.R, i === 9 ? sim.B.X : 0);
    anim.advance(actor, f, state);
  }
  assert.ok(state.stop > 0);
  assert.equal(f.st, 'walk');
  const peer = anim.makeActor(viper);
  anim.advance(peer, f, state);
  assert.deepEqual(peer.pose, actor.pose);
});

test('an older peer restores the first wall clamp, sustained push and release step', () => {
  for (const side of [1, -1]) for (const phase of ['clamp', 'pushing', 'leave']) {
    const state = sim.newMatch(viper, rex, 0), actor = anim.makeActor(viper);
    state.phase = 'fight';
    const [f, other] = state.f;
    const wall = side === 1 ? sim.XR : sim.XL;
    f.x = wall - side * 8;
    other.x = 640;
    f.f = -side;
    other.f = side;
    other.mt = 100;
    const outward = side === 1 ? sim.B.R : sim.B.L;
    const inward = side === 1 ? sim.B.L : sim.B.R;
    const freeze = phase === 'clamp' ? 1 : 17;
    for (let i = 0; i <= freeze; i++) {
      sim.step(state, i === freeze && phase === 'leave' ? inward : outward, i === freeze ? sim.B.X : 0);
      anim.advance(actor, f, state);
    }
    assert.ok(state.stop > 0);
    assert.equal(f.st, 'walk');
    assert.equal(f.x, phase === 'leave' ? wall - side * sim.CH[viper].walk : wall);
    assert.equal(Math.abs(anim.footworkHint(actor).travel), phase === 'clamp' ? 8 : phase === 'pushing' ? 0 : sim.CH[viper].walk);
    const restored = sim.snapshot(state);
    const peer = anim.makeActor(viper);
    anim.advance(peer, restored.f[0], restored);
    assert.deepEqual(peer.pose, actor.pose);
  }
});

test('a correction at the wall preserves a matched local step out of crouch on an older host', () => {
  for (const side of [1, -1]) {
    const state = sim.newMatch(viper, rex, 0), actor = anim.makeActor(viper);
    state.phase = 'fight';
    const [f, other] = state.f, wall = side > 0 ? sim.XR : sim.XL;
    f.x = wall - side * 20;
    other.x = 640;
    f.f = -side;
    other.f = side;
    const away = side > 0 ? sim.B.R : sim.B.L;
    for (let t = 0; t < 14; t++) {
      sim.step(state, t < 9 ? sim.B.D : away, 0);
      anim.advance(actor, f, state);
    }
    assert.equal(f.x, wall);
    assert.equal(f.t, 5);
    assert.equal(actor.pose.clip, 'idle');
    const snapshot = sim.snapshot(state), walker = snapshot.f[0];
    const old = { travel: -20, weight: 1, bend: 0 };
    const correct = hint => actor.art.restoreStep?.(actor, walker, snapshot, hint) ?? hint;
    for (const hint of [undefined, old]) {
      const restored = anim.makeActor(viper);
      anim.advance(restored, walker, snapshot, correct(hint));
      assert.deepEqual(restored.pose, actor.pose);
    }
    const remote = { ...anim.footworkHint(actor), travel: -20 };
    assert.deepEqual(correct(remote), remote);
    snapshot.frame++;
    assert.equal(correct(old), old);
    snapshot.frame--;
    walker.walkStart.x += side;
    assert.equal(correct(old), old);
    walker.walkStart.x -= side;
    walker.t++;
    assert.equal(correct(old), old);
  }
});

test('holding Down carries low attacks, hit and guard through idle; releasing rises normally', () => {
  const { D, P, K, L } = sim.B;
  for (const [action, attack, opponent] of [['cp', P, 0], ['sweep', K, 0], ['hit', 0, D | P], ['block', 0, D | P]]) {
    const state = sim.newMatch(viper, rex, 0), actor = anim.makeActor(viper);
    state.phase = 'fight';
    const [f, other] = state.f;
    f.x = 590;
    other.x = opponent ? 700 : 850;
    let performed = false, idleBridge = false, firstRise;
    for (let i = 0; i <= 59; i++) {
      const held = i < 55 ? D | (action === 'block' ? L : 0) : 0;
      sim.step(state, held | (i === 8 ? attack : 0), i === 8 ? opponent : 0);
      anim.advance(actor, f, state);
      if (f.st === action || f.mv === action) performed = true;
      if (!performed || !sim.neutral(f)) continue;
      const peer = anim.makeActor(viper);
      anim.advance(peer, f, state, anim.footworkHint(actor));
      assert.deepEqual(peer.pose, actor.pose);
      if (held) {
        assert.equal(actor.pose.clip, 'crouch');
        assert.equal(actor.pose.number, 3, action + ' stood up while Down was held');
        if (f.st === 'idle') idleBridge = true;
      } else if (!firstRise) firstRise = actor.pose;
    }
    assert.ok(performed && idleBridge);
    assert.equal(firstRise.clip, 'crouch');
    assert.equal(firstRise.number, 4);
    assert.equal(actor.pose.clip, 'idle');
  }
});

test('Viper rises out of a sweep over the same rear boot patch in either facing', () => {
  const image = readSheet(join(__dirname, '../src/vip.webp'), 160);
  for (const face of [1, -1]) {
    const state = sim.newMatch(viper, rex, 0), actor = anim.makeActor(viper);
    state.phase = 'fight';
    const [f, other] = state.f;
    f.x = 640 - face * 200;
    other.x = 640 + face * 200;
    f.f = face;
    other.f = -face;
    function step(input = 0) {
      sim.step(state, input, 0);
      anim.advance(actor, f, state);
    }
    function rearSole() {
      const pose = actor.pose;
      const { rect: [left, top, width, height, pivotX, pivotY], density } = actor.art.drawing(pose);
      const { sx, sy } = anim.effects(actor, f, state.frame, false);
      const rootX = Math.round(f.x + face * pose.dx), rootY = Math.round(f.y - pose.lift);
      let heel = Infinity, toe = -Infinity;
      for (let row = 0; row < height; row++) {
        const y = rootY + ((row + .5) / density - pivotY) * sy;
        if (y < sim.GY - 3 || y > sim.GY + 1) continue;
        for (let col = 0; col < width; col++) {
          const offset = ((col + .5) / density - pivotX) * sx * Math.sign(pose.number);
          const x = rootX + face * offset;
          if (face * (x - f.x) >= 0 || !image.visible(left + col, top + row)) continue;
          heel = Math.min(heel, x);
          toe = Math.max(toe, x);
        }
      }
      assert.ok(toe - heel >= 20, 'rear boot lost ground contact');
      return (heel + toe) / 2;
    }
    for (let i = 0; i < 5; i++) step(sim.B.D);
    step(sim.B.D | sim.B.K);
    for (let i = 0; i <= 30; i++) {
      assert.equal(f.mv, 'sweep');
      if (i < 30) step();
    }
    assert.equal(f.t, 30);
    const support = rearSole();
    for (const [tick, drawing] of [[0, 4], [1, 4], [2, 1], [3, 1]]) {
      step();
      assert.equal(f.st, 'idle');
      assert.equal(f.t, tick);
      assert.deepEqual([actor.pose.clip, actor.pose.number], ['crouch', drawing]);
      const shift = Math.abs(rearSole() - support);
      assert.ok(shift <= 2, `facing ${face}, rise tick ${tick} shifted the rear sole ${shift} units`);
    }
  }
});

test('pressure changes the idle performance at each threshold and leaves the active jab clear', () => {
  const state = sim.newMatch(viper, rex, 0), actor = anim.makeActor(viper);
  state.phase = 'fight';
  const [f, other] = state.f;
  f.x = 575;
  other.x = 695;
  const tier = mt => anim.targetPose({ ...f, mt }, state);
  for (const edge of [50, 75, 100]) assert.notDeepEqual(tier(edge), tier(edge - 1));

  f.mt = 100;
  const full = [];
  for (let i = 0; i < 65; i++) {
    sim.step(state, 0, 0);
    anim.advance(actor, f, state);
    full.push(actor.pose);
  }
  assert.deepEqual(full[0], full[59]);
  assert.notDeepEqual(full[0], full.at(-1), 'the full-pressure ponytail stayed frozen');
  sim.step(state, sim.B.P, 0);
  anim.advance(actor, f, state);
  assert.deepEqual(actor.pose, full.at(-1));
  for (let i = 0; i < 4; i++) {
    sim.step(state, 0, 0);
    anim.advance(actor, f, state);
    assert.equal(actor.pose.clip, actor.pose.smear ? actor.art.meta.moves.jab.clip : 'jab');
  }
  assert.equal(other.cmb, 1);
});

test('Viper wakes and immediately attacks toward the opponent after a sweep from behind', () => {
  for (const face of [1, -1]) for (const crossed of [false, true]) {
    const state = sim.newMatch(viper, rex, 0), actor = anim.makeActor(viper);
    state.phase = 'fight';
    const [f, other] = state.f;
    f.x = 640;
    f.f = face;
    f.st = 'atk';
    f.mv = 'vip_sn';
    f.t = 1;
    other.x = 640 - 95 * face;
    other.f = face;
    const wake = new Map();
    let floor, standing;
    for (let i = 0; i < 100; i++) {
      const ready = wake.has(17) && f.st === 'idle';
      const chase = crossed && i >= 30 && i < 49 ? sim.B.U | (face > 0 ? sim.B.R : sim.B.L) : 0;
      sim.step(state, ready ? sim.B.P : 0, i ? chase : sim.B.D | sim.B.K);
      anim.advance(actor, f, state);
      if (f.st === 'down') floor = actor.pose;
      const peer = anim.makeActor(viper);
      anim.advance(peer, f, state, JSON.parse(JSON.stringify(anim.footworkHint(actor))));
      if (f.st === 'getup') {
        wake.set(f.t, actor.pose);
        assert.deepEqual(peer.pose, actor.pose);
      }
      if (wake.has(17) && f.st === 'idle') standing = f.f * Math.sign(actor.pose.number);
      if (ready) {
        const toward = Math.sign(other.x - f.x);
        assert.equal(f.mv, 'jab');
        assert.equal(standing, toward);
        assert.equal(f.f * Math.sign(actor.pose.number), toward);
        assert.deepEqual(peer.pose, actor.pose);
        break;
      }
    }
    assert.equal(Math.sign(floor.number), -1);
    assert.equal(Math.sign(wake.get(0).number), -1, 'the body flipped on its first waking tick');
    assert.equal(wake.get(6).clip, crossed ? 'risePivot' : 'fall');
    assert.equal(wake.get(15).clip, 'crouch');
    assert.ok(standing);
  }
});

test('Viper’s moving kick pins the support through the contact interval and on rejoin', () => {
  for (const face of [1, -1]) for (const [gap, contact] of [[204, 8], [207, 13], [208, null]]) {
    const state = sim.newMatch(viper, rex, 0);
    state.phase = 'fight';
    const [f, other] = state.f, actor = anim.makeActor(viper);
    f.x = (sim.W - gap * face) / 2;
    other.x = f.x + gap * face;
    f.f = face;
    other.f = -face;
    const origin = f.x, impacts = [], smears = [];
    for (let tick = 0; tick <= 35; tick++) {
      const stop = state.stop, previous = actor.pose;
      state.ev.length = 0;
      sim.step(state, tick === 0 ? sim.B.K : 0, 0);
      anim.advance(actor, f, state);
      for (const event of state.ev) if (event.k === 'hit') impacts.push(f.t);
      if (stop) assert.deepEqual(actor.pose, previous);
      if (actor.pose.smear) smears.push(f.t);
      if (f.mv !== 'kick' || f.t < 7 || f.t > 13) continue;
      assert.equal(actor.pose.clip, f.t === 7 ? actor.art.meta.moves.kick.clip : 'kickContact');
      assert.equal(f.x + f.f * actor.pose.dx, origin);
      const postHitstopUnfreeze = stop > 0 && state.stop === 0;
      const rejoin = anim.makeActor(viper);
      anim.advance(rejoin, f, state, postHitstopUnfreeze ? anim.footworkHint(actor) : undefined);
      assert.equal(rejoin.pose.clip, actor.pose.clip);
      assert.ok(Math.abs(rejoin.pose.dx - actor.pose.dx) < .001, 'rejoining moved the support');
    }
    assert.deepEqual(smears, [7], 'kick must show a single smear before the active window');
    assert.deepEqual(impacts, contact === null ? [] : [contact]);
    assert.equal(actor.pose.clip, 'idle');
  }
});

test('the real jump input exposes the planted push-off before the climbing drawing', () => {
  const state = sim.newMatch(viper, rex, 0), actor = anim.makeActor(viper);
  state.phase = 'fight';
  const f = state.f[0];
  sim.step(state, sim.B.U, 0);
  anim.advance(actor, f, state);
  assert.equal(f.st, 'jump');
  assert.equal(f.t, 1);
  assert.equal(f.y, sim.GY);
  assert.equal(actor.pose.clip, 'jump');
  assert.equal(actor.pose.number, 1);
  sim.step(state, 0, 0);
  anim.advance(actor, f, state);
  assert.ok(f.y < sim.GY);
  assert.equal(actor.pose.number, 2);
});

test('Viper aligns both air strike folds with the jump arc and reproduces them after a snapshot', () => {
  const { U, P, K } = sim.B;
  // Measured hip heights above the baked drawing baseline, including atlas lift.
  const jumpHip = [83, 104, 106, 119, 110];
  const entries = [
    { phase: 'push-off', press: f => f.y === sim.GY, jump: 1 },
    { phase: 'apex approach', press: f => f.vy >= -8, jump: 3 },
    { phase: 'landing during fold', press: f => f.vy >= -.2, jump: 3, landsInFold: true },
    { phase: 'late descent', press: f => f.vy > 16, jump: 5 }
  ];
  for (const face of [1, -1]) for (const entry of entries) {
    for (const [input, move, fold, foldHip, impact, firstActive, recovery, follow, followHip] of [
      [P, 'jp', ['airFold', 1], 135, 1, 5, 23, 2, 131],
      [K, 'jk', ['airAttack', 4], 136, 2, 6, 25, 4, 142]
    ]) {
      const label = `${move}, ${entry.phase}, facing ${face}`;
      const state = sim.newMatch(viper, rex, 0), actor = anim.makeActor(viper);
      state.phase = 'fight';
      const [f, other] = state.f;
      f.x = 640 - 240 * face;
      other.x = 640 + 240 * face;
      f.f = face;
      function step(bits = 0) {
        sim.step(state, bits, 0);
        anim.advance(actor, f, state);
      }
      step(U);
      while (f.t < 60 && f.st === 'jump' && !entry.press(f)) step();
      assert.equal(f.st, 'jump', label);
      assert.equal(actor.pose.number, entry.jump, label);
      const incoming = jumpHip[actor.pose.number - 1] + actor.pose.lift;
      step(input);
      assert.equal(f.mv, move, label);
      assert.equal(f.t, 1, label);
      assert.equal(f.f, face, label);
      assert.deepEqual([actor.pose.clip, actor.pose.number], fold, label);
      assert.ok(Math.abs(foldHip + actor.pose.lift - incoming) <= 1, label + ' moved the hip on the first chamber tick');

      const restored = sim.snapshot(state), peer = anim.makeActor(viper);
      anim.advance(peer, restored.f[0], restored);
      assert.deepEqual(peer.pose, actor.pose, label + ' disagreed after rejoin');
      function stepTogether() {
        step();
        sim.step(restored, 0, 0);
        anim.advance(peer, restored.f[0], restored);
        assert.deepEqual(peer.pose, actor.pose, label + ' disagreed after rejoin');
      }
      let lift = actor.pose.lift;
      while (f.mv === move && f.t < firstActive) {
        assert.deepEqual([actor.pose.clip, actor.pose.number], fold, label);
        assert.ok(actor.pose.lift >= lift && actor.pose.lift <= 0, label + ' chamber placement reversed');
        if (f.t === firstActive - 1) assert.equal(actor.pose.lift, 0, label + ' chamber did not settle before impact');
        lift = actor.pose.lift;
        stepTogether();
      }
      assert.equal(f.t, firstActive, label + ' pre-contact exposure changed');
      assert.deepEqual([actor.pose.clip, actor.pose.number, actor.pose.lift], ['airAttack', impact, 0], label);
      while (f.mv === move && f.t < recovery - 1) {
        assert.equal(actor.pose.lift, 0, label + ' active drawing moved');
        stepTogether();
      }
      if (entry.jump === 5) {
        assert.equal(f.y, sim.GY, label + ' late strike did not land during the active window');
        continue;
      }
      assert.deepEqual([actor.pose.clip, actor.pose.number, actor.pose.lift], ['airFollow', follow, 0], label);
      stepTogether();
      assert.equal(f.t, recovery, label + ' recovery exposure changed');
      const foldState = sim.snapshot(state), fresh = anim.makeActor(viper);
      anim.advance(fresh, foldState.f[0], foldState);
      assert.deepEqual(fresh.pose, actor.pose, label + ' recovery disagreed on a fresh snapshot');
      const maxStep = entry.landsInFold ? 17 : 8;
      let previous = followHip;
      while (f.mv === move && f.t < recovery + 6) {
        assert.deepEqual([actor.pose.clip, actor.pose.number], fold, label);
        const height = foldHip + actor.pose.lift;
        assert.ok(Math.abs(height - previous) <= maxStep, label + ' recovery fold shifted the hip');
        previous = height;
        stepTogether();
      }
      assert.equal(actor.pose.clip, 'jump', label);
      assert.equal(f.t, entry.landsInFold ? 0 : recovery + 6, label + ' fold exit timing changed');
      if (entry.landsInFold) assert.equal(f.y, sim.GY, label + ' recovery did not land');
      const outgoing = jumpHip[actor.pose.number - 1] + actor.pose.lift;
      assert.ok(Math.abs(outgoing - previous) <= maxStep, label + ' exit from the fold shifted the hip');
    }
  }
});

test('landing from a crossover keeps the old facing until the pivot', () => {
  for (const face of [1, -1]) {
    const state = sim.newMatch(viper, rex, 0);
    state.phase = 'fight';
    const [f, other] = state.f, actor = anim.makeActor(viper);
    f.x = (sim.W - 195 * face) / 2;
    other.x = f.x + 195 * face;
    f.f = face;
    other.f = -face;
    const forward = face > 0 ? sim.B.R : sim.B.L;
    let turned = false;
    for (let tick = 0; tick < 70; tick++) {
      sim.step(state, forward | (tick === 0 ? sim.B.U : 0), 0);
      anim.advance(actor, f, state);
      if (f.f === face) continue;
      assert.equal(actor.pose.clip, 'jump');
      assert.equal(Math.sign(actor.pose.number) * f.f, face);
      sim.step(state, forward, 0);
      anim.advance(actor, f, state);
      assert.equal(actor.pose.clip, 'turn');
      turned = true;
      break;
    }
    assert.ok(turned, 'the jump must cross and then turn');
  }
});

test('reversing and settling carry the sampled drawing across a footwork restore', () => {
  const state = sim.newMatch(viper, rex, 0);
  state.phase = 'fight';
  const f = state.f[0], actor = anim.makeActor(viper);
  const inputs = [sim.B.R, sim.B.L, 0];
  for (const input of inputs) {
    for (let n = 0; n < 11; n++) {
      sim.step(state, input, 0);
      anim.advance(actor, f, state);
      const rejoin = anim.makeActor(viper);
      anim.advance(rejoin, f, state, anim.footworkHint(actor));
      assert.deepEqual(rejoin.pose, actor.pose, 'restoring at frame ' + state.frame);
    }
  }
});
