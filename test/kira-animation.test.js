const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const context = vm.createContext({ Image: class { set src(_) { this.onload(); } } });
context.window = context;
for (const file of ['sim', 'cels', 'kir-frames', 'kir', 'anim', 'fx']) {
  const path = join(__dirname, '../src', file + '.js');
  vm.runInContext(readFileSync(path, 'utf8'), context, { filename: path });
}

const { sim, anim, fx } = context.FF;
const { B, XL, XR, W } = sim;
const kira = sim.CH.findIndex(f => f.id === 'kir');
const rex = sim.CH.findIndex(f => f.id === 'rex');

function fight(face, gap, wall = false) {
  const state = sim.newMatch(kira, rex, 0);
  const [fighter, rival] = state.f;
  state.phase = 'fight';
  rival.x = wall ? (face > 0 ? XR : XL) : (W + gap * face) / 2;
  fighter.x = rival.x - gap * face;
  fighter.f = face;
  rival.f = -face;
  const actor = anim.makeActor(kira);
  anim.advance(actor, fighter, state);
  return { state, fighter, actor };
}

function play(match, input = 0, other = 0) {
  match.state.ev.length = 0;
  sim.step(match.state, input, other);
  anim.advance(match.actor, match.fighter, match.state);
}

test('a late blocked-kick cancel carries the same planted pose through rejoin', () => {
  const match = fight(1, 130);
  const { fighter, actor, state } = match;
  play(match, B.K, B.R);
  for (let tick = 0; tick < 40 && fighter.t < 27; tick++) play(match, 0, B.R);
  const recovery = actor.pose;
  play(match, B.S, B.R);
  assert.equal(fighter.mv, 'kir_sn');
  assert.deepEqual(actor.pose, recovery);
  const peer = anim.makeActor(kira);
  anim.advance(peer, fighter, state, JSON.parse(JSON.stringify(anim.footworkHint(actor))));
  assert.deepEqual(peer.pose, recovery);
});

test('a sweep from standing has the same startup after a previous crouch', () => {
  function startup(duck) {
    const match = fight(1, 480), poses = [];
    for (let t = 0; t < 34; t++) play(match, duck && t < 12 ? B.D : 0);
    for (let t = 0; t < 4; t++) {
      play(match, t === 0 ? B.K | B.D : B.D);
      if (t) poses.push(match.actor.pose);
    }
    assert.equal(match.fighter.mv, 'sweep');
    return poses;
  }
  assert.deepEqual(startup(true), startup(false));
});

test('a projectile restored without a valid age draws its first frame at normal scale', () => {
  const { art } = anim.makeActor(kira);
  function draw(kind, t) {
    let frame;
    const p = { t, x: 260, y: 300, vx: 7, vy: -6, h: 40, life: 20 };
    art.projectiles[kind]({ globalAlpha: 1, save() {}, restore() {} }, p, {
      effect(ctx, ...params) { frame = params; }
    });
    return frame;
  }
  for (const kind of ['nade', 'bomb', 'boom']) {
    const first = draw(kind, 0);
    assert.ok(first);
    for (const bad of [undefined, -1, '9', NaN]) assert.deepEqual(draw(kind, bad), first, kind);
  }
});

test('Stink Grenade launches from the rear seam of Kira’s shorts in both facings', () => {
  for (const face of [1, -1]) {
    const match = fight(face, 280);
    const { fighter, actor, state } = match;
    play(match, B.S);
    for (let i = 0; i < 15; i++) play(match);
    const shots = state.pr.filter(p => p.k === 'nade');
    assert.equal(shots.length, 1);
    const [capsule] = shots;
    assert.equal(fighter.t, 15);
    assert.equal(capsule.t, 1);
    assert.equal(Math.sign(capsule.vx), face);
    assert.ok(Math.abs(capsule.x - capsule.vx - actor.butt.x) <= 1,
      'capsule did not originate at the registered rear seam');
    assert.ok(Math.abs(capsule.y - capsule.vy - actor.butt.y) <= 1,
      'capsule changed height when it left the rear seam');
    assert.equal(actor.buttDir.x, face);
  }
});

test('Fire Mission stays a capsule from the rear seam through all six warning ticks', async () => {
  for (const face of [1, -1]) {
    const match = fight(face, 300);
    const { actor, state } = match;
    await actor.art.load();
    play(match, B.S | (face > 0 ? B.L : B.R));
    for (let i = 0; i < 14; i++) play(match);
    const [shot] = state.pr;
    assert.equal(shot.k, 'capsule');
    assert.ok(Math.hypot(shot.x - actor.butt.x, shot.y - actor.butt.y) < 1);
    assert.equal(actor.buttDir.x, face);
    for (let age = 0; age < 28; age++) {
      const { x, y, width, height, circles, strokes } = drawBomb(state, shot);
      assert.deepEqual([x, y], [shot.x, shot.y]);
      assert.ok(width > height && width <= 42, 'switched to a bomb or explosion on tick ' + age);
      assert.equal(circles.includes(70), age >= 22, 'burst radius at tick ' + age);
      const ready = age + 1 >= 4 && age + 1 <= 15;
      let wrist;
      actor.art.foreground({
        save() {}, restore() {}, fillRect(x, y, w, h) { wrist = [x + w / 2, y + h / 2]; },
        translate() {}, rotate() {}, beginPath() {}, moveTo() {}, lineTo() {}, arc() {}, stroke() {}
      }, actor, match.fighter);
      assert.equal(!!wrist, ready, 'wrist before input ' + (age + 1));
      // On the turn the bracer is still above the belt, before the knee goes down.
      if (age === 3) assert.ok(Math.hypot(wrist[0] - match.fighter.x - face * 19,
        wrist[1] - match.fighter.y + 129) < 6, 'first flash missed the turning wrist');
      assert.equal(strokes.includes('#61ffff'), ready, 'capsule before input ' + (age + 1));
      play(match);
    }
    assert.equal(state.pr.length, 0);
  }
});

function drawBomb(state, bomb) {
  fx.SPR.ok = true;
  const circles = [], strokes = [];
  let x, y, angle, sx, sy, shot;
  fx.drawProjectiles({
    save() {}, restore() {}, beginPath() {}, fill() {}, moveTo() {}, lineTo() {},
    stroke() { strokes.push(this.strokeStyle); },
    arc(_x, _y, radius) { circles.push(radius); },
    translate(tx, ty) { x = tx; y = ty; },
    rotate(radians) { angle = radians; },
    scale(w, h) { sx = w; sy = h; },
    drawImage(image, u, v, width, height) { shot = { x, y, angle, sx, sy, width, height, circles, strokes }; }
  }, { f: state.f, pr: [bomb] }, 1);
  assert.ok(shot, 'missing capsule at age ' + bomb.t);
  return shot;
}

test('Carpet Bomber fires all six capsules out of the rear seam in flight and at either wall', async () => {
  for (const face of [1, -1]) {
    const match = fight(face, 340, true);
    const { fighter, actor, state } = match;
    await actor.art.load();
    fighter.mt = 100;
    play(match, B.X);
    const releases = [];
    for (let i = 0; i < 200; i++) {
      const { x: dropX, y: dropY } = fighter;
      play(match);
      for (const bomb of state.pr) {
        if (bomb.k !== 'bomb') continue;
        if (bomb.t === 2) {
          const shot = drawBomb(state, bomb);
          assert.ok((fighter.x - shot.x) * face > 45 && shot.y < fighter.y - 35,
            'capsule must travel out along the jet before falling');
        }
        if (bomb.t === 16) {
          const { x, y } = drawBomb(state, bomb);
          assert.deepEqual([x, y], [bomb.x, bomb.y], 'missed the landing line');
        }
        if (bomb.t !== 1 || releases.includes(fighter.t)) continue;
        releases.push(fighter.t);
        assert.equal(bomb.x, dropX, 'shifted the simulated drop line');
        assert.equal(bomb.y - bomb.vy, dropY - 40, 'changed the simulated release height');
        // The rear edge on the flying drawing is 25 px behind and 49 px above the pivot.
        const shot = drawBomb(state, bomb);
        const seam = fighter.x - 25 * face;
        assert.equal(shot.angle, face * Math.PI / 2, 'capsule must point backwards');
        assert.deepEqual([shot.sx, shot.sy], [.78, .78], 'wrong capsule size on release');
        // The lit fuse is 21 px above the pivot on the upright capsule.
        assert.ok(Math.abs(shot.x + face * 21 * shot.sy - seam) < 3, 'fuse must touch the back of the shorts');
        assert.ok(Math.abs(shot.y - (fighter.y - 49)) <= 5, 'capsule must clear the thigh');
        assert.ok(Math.abs(actor.butt.x - seam) < 5 && Math.abs(actor.butt.y - shot.y) < 5,
          'capsule and exhaust must share the rear seam');
      }
    }
    assert.deepEqual(releases, [33, 41, 49, 57, 65, 73]);
    assert.equal(fighter.st, 'idle');
  }
});

test('a jump punch on the release tick leaves the grenade clear of Kira’s boot during hitstop', async () => {
  const match = fight(1, 314);
  const { fighter, actor, state } = match;
  await actor.art.load();
  fighter.mt = 100;
  for (let t = 0; t <= 85; t++) play(match, t === 0 ? B.X : 0, t === 49 ? B.U : t === 64 ? B.P : 0);
  assert.equal(fighter.st, 'airhit');
  assert.ok(state.stop > 0);
  const bomb = state.pr.find(p => p.k === 'bomb' && p.t === 1);
  assert.ok(bomb, 'expected a simultaneous release');
  const shot = drawBomb(state, bomb);
  assert.ok(shot.x < fighter.x - 50, 'interrupted capsule appeared against the trailing boot');
  const freeze = state.stop;
  for (let t = 0; t <= freeze; t++) play(match);
  const next = drawBomb(state, bomb);
  assert.ok(next.y > shot.y && Math.hypot(next.x - shot.x, next.y - shot.y) < 20, 'jump after hitstop');
});

test('jump punch eases out of the tuck before the landing reach', () => {
  const match = fight(1, 600), { fighter, actor, state } = match;
  play(match, B.U);
  for (let t = 0; t < 18; t++) play(match);
  play(match, B.P);

  const expected = new Map([
    [11, ['airActive', 1, 0]], [28, ['airPunch', 6, 0]],
    [29, ['airPunch', 6, 6]], [30, ['airPunch', 6, 12]],
    [31, ['jump', 5, 0]], [32, ['jump', 5, 0]]
  ]);
  for (let t = 1; t <= 32; t++, play(match)) {
    assert.equal(fighter.mv, 'jp');
    assert.equal(fighter.t, t);
    if (!expected.has(t)) continue;
    const { clip, number, lift } = actor.pose;
    assert.deepEqual([clip, number, lift], expected.get(t), 'jump punch tick ' + t);
    const copy = sim.snapshot(state), peer = anim.makeActor(kira);
    anim.advance(peer, copy.f[0], copy);
    assert.deepEqual(peer.pose, actor.pose, 'rejoined jump punch tick ' + t);
  }
  assert.equal(fighter.y, sim.GY);
  assert.deepEqual([actor.pose.clip, actor.pose.number, actor.pose.lift], ['jump', 6, 0]);
});

test('a late jump punch keeps its tuck when it lands before the reach', () => {
  const match = fight(1, 600), { fighter, actor } = match;
  play(match, B.U);
  for (let t = 0; t < 20; t++) play(match);
  play(match, B.P);
  for (let t = 1; t < 29; t++) play(match);

  for (const tick of [29, 30]) {
    assert.equal(fighter.t, tick);
    assert.equal(fighter.mv, 'jp');
    assert.deepEqual([actor.pose.clip, actor.pose.number, actor.pose.lift], ['airPunch', 6, 0]);
    play(match);
  }
  assert.equal(fighter.y, sim.GY);
  assert.deepEqual([actor.pose.clip, actor.pose.number, actor.pose.lift], ['jump', 6, 0]);
});

test('Rocket Jump carries the airborne pose into the first controllable air attack', () => {
  const match = fight(1, 600);
  const { fighter, actor } = match;
  play(match, B.D | B.S);
  for (let i = 0; i < 19; i++) play(match);
  assert.equal(fighter.st, 'jump');
  assert.equal(fighter.t, 0);
  assert.ok(sim.airborne(fighter));
  const release = actor.pose;
  play(match, B.K);
  assert.equal(fighter.mv, 'jk');
  assert.equal(actor.pose.clip, release.clip);
  assert.equal(actor.pose.number, release.number);
  for (let i = 0; i < 80; i++) play(match);
  assert.equal(fighter.st, 'idle');
  assert.equal(fighter.y, sim.GY);
});

test('Kira checks the clock twice when time expires with the score tied', () => {
  const match = fight(1, 460);
  const { state, actor } = match;
  state.timer = 1;
  const gestures = [];
  for (let t = 0; t < 170; t++) {
    play(match);
    if (state.pt < 110) continue;
    const p = actor.pose;
    const key = p.clip + ' ' + p.number;
    if (key !== gestures.at(-1)) gestures.push(key);
  }
  assert.equal(state.how, 'time');
  assert.equal(state.rw, -1);
  assert.deepEqual(gestures, ['idle 6', 'idle 4', 'idle 5', 'idle 4', 'idle 6', 'idle 4', 'idle 5', 'idle 4', 'idle 6']);
});
