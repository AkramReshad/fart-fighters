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

const { sim, anim } = runtime(['sim', 'cels', 'rex-frames', 'rex', 'gas-frames', 'gas', 'tit-frames', 'tit', 'anim']);
const { B, CH } = sim;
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

test('rejoining during grounded stun preserves a low strike and a throw escape', () => {
  for (const id of ['rex', 'gas', 'tit']) {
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
    assert.equal(escaped.clip, id === 'tit' ? 'grabDud' : 'defense', id);
    assert.equal(escaped.number, id === 'tit' ? 3 : 6, id);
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
  for (const id of ['rex', 'gas', 'tit']) {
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
  for (const [id, move, t] of [['gas', 'kick', 8], ['gas', 'jab2', 6], ['tit', 'jab2', 6], ['tit', 'tit_ss', 14]]) {
    const ch = CH.findIndex(c => c.id === id);
    const pose = anim.targetPose({ ch, st: 'atk', mv: move, t }, { phase: 'fight' });
    assert.equal(pose.dx, 0, id + ' ' + move);
  }
});
