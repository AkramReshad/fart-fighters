'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadRuntimeVm, ROSTER_ALL } = require('../lib/harness.js');

const noop = () => {};
const wireCopy = value => JSON.parse(JSON.stringify(value));

function canvas() {
  const context = {
    save: noop, restore: noop, translate: noop, scale: noop, rotate: noop, transform: noop,
    setTransform: noop, resetTransform: noop, getTransform: () => ({}), drawImage: noop,
    getImageData: () => ({ data: new Uint8Array(0) }),
    putImageData: noop, clearRect: noop, fillRect: noop, strokeRect: noop, beginPath: noop, closePath: noop,
    rect: noop, moveTo: noop, lineTo: noop, quadraticCurveTo: noop, bezierCurveTo: noop,
    ellipse: noop, arc: noop, fill: noop, stroke: noop, clip: noop
  };
  const surface = {
    style: {}, addEventListener: noop, removeEventListener: noop, getContext: () => context,
    parentElement: {
      classList: { toggle: noop }, style: { setProperty: noop }, parentElement: { clientWidth: 1280, clientHeight: 720 }
    }
  };
  context.canvas = surface;
  return surface;
}

async function startMatch(local = null, opponent = 'rex', arrangeArt = noop) {
  let boot, nextFrame, now = 0;
  const surface = canvas();
  const draws = [];
  const runtime = loadRuntimeVm([
    'sim', 'cels', 'emissions', 'stance', 'impact-frames', 'lineup-frames',
    ...ROSTER_ALL.flatMap(id => [id + '-frames', id]), 'anim', 'fx', 'net', 'main'
  ], {
    document: { getElementById: () => surface, createElement: canvas },
    location: { hash: '', search: '' }, URLSearchParams,
    requestAnimationFrame(fn) { nextFrame = fn; }, addEventListener: noop,
    performance: { now: () => now }, navigator: { getGamepads: () => [] },
    claude: { hot: { ready(fn) { boot = fn; } } },
    Image: class { set src(value) { this.onload(); } },
    FF: {
      touch: { on: false, peek: () => 0, onInput: noop },
      font: { pick: () => [1, 1], draw: noop, width: s => s.length * 12 },
      cpu: { create: () => () => 0 },
      audio: { sfx: noop, fart: noop, say: noop, music: noop, unlock: noop, isMuted: () => true }
    }
  });
  arrangeArt(runtime);
  const { anim, cels, game, sim, fx } = runtime;
  const drawActor = anim.drawActor;
  anim.drawActor = (context, actor, options) => {
    const i = game.actors.indexOf(actor);
    if (i !== -1) draws[i] = options;
    drawActor(context, actor, options);
  };

  await boot();
  await cels.load(['wiz', opponent]);
  if (local !== null) {
    game.net.conn = { send: noop };
    game.net.local = local;
  }
  game.startFight(sim.CH.findIndex(f => f.id === 'wiz'), sim.CH.findIndex(f => f.id === opponent), 0,
    local === null ? 'test' : 'online');
  game.setScreen('fight');
  game.S.phase = 'fight';
  nextFrame(now += 1);

  function render() {
    draws.length = 0;
    nextFrame(now += 1000 / 60 + 0.05);
  }
  function step(remote = 0) {
    const ls = game.net.ls;
    const before = game.S.frame;
    if (ls) {
      ls.onMessage({ t: 'i', e: ls.epoch, s: before, n: before, a: before, v: [remote] });
      ls.maxFrame = before + 1;
    }
    render();
    assert.equal(game.S.frame, before + 1, 'expected one simulated frame');
  }
  function snapshot() {
    return wireCopy({ s: sim.snapshot(game.S), steps: game.actors.map(anim.footworkHint) });
  }
  function correct(packet) {
    const ls = game.net.ls;
    ls.onMessage(wireCopy({ ...packet, t: 'sync', e: ls.epoch + 1, f: packet.s.frame }));
    ls.maxFrame = packet.s.frame;
    render();
  }
  function presentation(i) {
    const { dustEmitted, dustTotal, ...frame } = game.renderTelemetry[i];
    return wireCopy({ frame, draw: draws[i], head: game.actors[i].head, meter: game.S.f[i].mt });
  }
  return { game, sim, step, render, snapshot, correct, presentation, dust: () => fx.getDustCount() };
}

function assertFrame(live, guest, fighter, context) {
  assert.equal(guest.sim.checksum(guest.game.S), live.sim.checksum(live.game.S), context);
  assert.deepEqual(guest.presentation(fighter), live.presentation(fighter), context);
}

function assertScale(match, takeoffT, landT, sx, sy) {
  const { frame, draw } = match.presentation(0);
  assert.deepEqual([frame.takeoffT, frame.landT, draw.sx, draw.sy], [takeoffT, landT, sx, sy]);
}

function hitWithJab(match) {
  match.game.S.f[0].x = 500;
  match.game.S.f[1].x = 585;
  match.game.keys.add('KeyF');
  match.step();
  match.game.keys.delete('KeyF');
  for (let i = 0; i < 12 && match.game.S.stop === 0; i++) match.step();
  assert.ok(match.game.S.stop > 1, 'jab must hit and start hitstop');
  assert.equal(match.game.S.f[1].st, 'hit');
  assert.ok(match.game.S.f[0].mt > 0, 'jab must build meter');
}

test('T5: a packed Wiz jump retains both takeoff and landing beats through corrections and replay', async () => {
  const [live, guest] = await Promise.all([startMatch(), startMatch(1)]);
  live.game.keys.add('KeyW');
  for (const [age, sx, sy] of [[0, 0.93, 1.07], [1, 0.95, 1.05], [null, 1, 1]]) {
    live.step();
    live.game.keys.delete('KeyW');
    assertScale(live, age, null, sx, sy);
    guest.correct(live.snapshot());
    assertFrame(live, guest, 0, `takeoff phase ${age}`);
    assert.equal(guest.dust(), 0, 'corrected takeoff emits no dust');
  }

  let beforeLand;
  for (let i = 0; i < 70 && live.game.S.f[0].st === 'jump'; i++) {
    beforeLand = live.snapshot();
    live.step();
  }
  assertScale(live, null, 0, 1.07, 0.93);
  guest.correct(beforeLand);
  guest.step();
  assertFrame(live, guest, 0, 'ordinary online landing after a correction');
  assert.equal(guest.dust(), 1, 'first landing emits one dust event');

  guest.correct(beforeLand);
  guest.step();
  assertFrame(live, guest, 0, 'replayed landing');
  assert.equal(guest.dust(), 1, 'replayed landing emits no dust');

  for (const [age, sx, sy] of [[0, 1.07, 0.93], [1, 1.05, 0.95], [null, 1, 1]]) {
    assertScale(live, null, age, sx, sy);
    guest.correct(live.snapshot());
    assertFrame(live, guest, 0, `landing phase ${age}`);
    assert.equal(guest.dust(), 1, 'corrected landing emits no dust');
    if (age !== null) {
      live.step();
      guest.step();
      assertFrame(live, guest, 0, `live recovery after landing phase ${age}`);
    }
  }
});

test('T5: a packed jab keeps the defender shudder through the stop 1 to 0 correction', async () => {
  const [live, guest] = await Promise.all([startMatch(0), startMatch(1)]);
  hitWithJab(live);

  let previousShake;
  for (let i = 0; i < 12; i++) {
    const packet = live.snapshot();
    const { frame, draw } = live.presentation(1);
    assert.equal(frame.hitstop, true);
    assert.equal(Math.abs(frame.shudderX), 3);
    assert.equal(draw.x - live.game.S.f[1].x, frame.shudderX);
    assert.equal(live.presentation(0).frame.shudderX, 0);
    if (previousShake !== undefined) assert.equal(frame.shudderX, -previousShake);
    previousShake = frame.shudderX;
    const final = packet.s.stop === 0;
    if (final) packet.steps[1] = null; // Older hosts marked the attacker's contact pose only.
    guest.correct(packet);
    guest.render(); // Renderer advances while lockstep is stalled on the corrected frame.
    assertFrame(live, guest, 1, `defender at stop ${packet.s.stop}`);
    assertFrame(live, guest, 0, `attacker at stop ${packet.s.stop}`);
    if (final) break;
    live.step();
  }
  assert.equal(live.game.S.stop, 0, 'expected the last frozen frame');
  live.step();
  guest.step();
  assertFrame(live, guest, 1, 'first live recovery frame');
  assert.equal(guest.presentation(1).frame.shudderX, 0);
  assert.equal(guest.presentation(1).frame.hitstop, false);
  assert.equal(guest.dust(), 0);
});

test('T5: a v11 correction without hitstop markers retains the contact drawing and shudder with matching local evidence', async () => {
  const contactSmear = ({ wizMeta }) => {
    const timeline = wizMeta.moves.jab.timeline;
    const smear = timeline.find(pose => pose.phase === 'smear');
    const contact = timeline.find(pose => pose.phase === 'contact');
    smear.duration++;
    contact.tick++;
    contact.duration--;
  };
  const [live, guest] = await Promise.all([startMatch(0, 'rex', contactSmear), startMatch(1, 'rex', contactSmear)]);
  hitWithJab(live);
  for (let stop = live.game.S.stop; stop > 1; stop--) live.step();
  assert.equal(live.game.S.stop, 1);
  const before = live.snapshot();
  live.step();
  assert.equal(live.game.S.stop, 0);
  assert.equal(live.presentation(0).frame.smear, false);
  assert.equal(Math.abs(live.presentation(1).frame.shudderX), 3);

  // The pre-upgrade v11 host supplied neither action hint for this matchup.
  const legacy = { ...live.snapshot(), steps: [null, null] };
  guest.correct(before);
  const mismatch = wireCopy(legacy);
  mismatch.s.f[0].t++;
  guest.correct(mismatch);
  assert.equal(guest.presentation(1).frame.shudderX, 0, 'different attack tick invalidates local freeze');

  guest.correct(before);
  guest.correct(legacy);
  assertFrame(live, guest, 1, 'correction immediately after stop=1');
  assertFrame(live, guest, 0, 'contact drawing immediately after stop=1');
  guest.correct(legacy);
  assertFrame(live, guest, 1, 'correction of the already observed frozen tick');
  assertFrame(live, guest, 0, 'contact drawing of the already observed frozen tick');

  live.step();
  guest.step();
  assertFrame(live, guest, 1, 'first recovery tick');
  assert.equal(guest.presentation(1).frame.shudderX, 0);
  assert.equal(guest.dust(), 0);
});

test('T5: a v11 correction at the end of a super freeze keeps the defender still', async () => {
  const [live, guest] = await Promise.all([startMatch(0), startMatch(1)]);
  live.game.S.f[0].mt = 100;
  live.game.S.f[1].st = 'hit';
  live.game.S.f[1].stun = 20;
  live.game.keys.add('KeyT');
  live.step();
  live.game.keys.delete('KeyT');
  for (let i = 0; i < 12 && live.game.S.stop === 0; i++) live.step();
  assert.ok(live.game.S.stop > 1, 'super must start its freeze');
  for (let stop = live.game.S.stop; stop > 1; stop--) live.step();
  assert.equal(live.game.S.stop, 1);
  assert.equal(live.game.S.sf, 0, 'the last positive stop belongs to P1’s super');
  guest.correct(live.snapshot());
  live.step();
  assert.equal(live.game.S.stop, 0);
  assert.equal(live.game.S.f[1].st, 'hit', 'defender remains in hitstun on the last frozen tick');
  guest.correct({ ...live.snapshot(), steps: [null, null] });
  assertFrame(live, guest, 1, 'super freeze reaches stop=0');
  assert.equal(guest.presentation(1).frame.shudderX, 0);
});

test('T5: a corrected armored hit keeps the shake while Titan holds his attack drawing', async () => {
  const [live, guest] = await Promise.all([startMatch(0, 'tit'), startMatch(1, 'tit')]);
  const { B } = live.sim;
  const [wiz, titan] = live.game.S.f;
  wiz.x = 500;
  titan.x = 590;
  titan.mt = 30;
  live.game.keys.add('KeyF');
  live.step();
  live.game.keys.delete('KeyF');
  for (let i = 0; i < 12 && live.game.S.stop === 0; i++) {
    live.step(i + 1 === live.game.net.delay ? B.L | B.S : 0);
  }
  assert.ok(live.game.S.stop > 1);
  assert.ok(titan.hp < 100);
  assert.equal(titan.st, 'atk');
  assert.equal(titan.mv, 'tit_ss');
  assert.equal(Math.abs(live.presentation(1).frame.shudderX), 3);

  guest.correct(live.snapshot());
  assertFrame(live, guest, 1, 'corrected armor impact');
  for (let i = 0; i < 12 && live.game.S.stop > 0; i++) {
    live.step();
    guest.step();
    assertFrame(live, guest, 1, `armor at stop ${live.game.S.stop}`);
    assert.equal(Math.abs(guest.presentation(1).frame.shudderX), 3);
  }
  assert.equal(live.game.S.stop, 0, 'expected armor hitstop to finish');
  guest.correct({ ...live.snapshot(), steps: [null, null] });
  assertFrame(live, guest, 1, 'markerless legacy correction of the observed armor freeze');
  live.step();
  guest.step();
  assertFrame(live, guest, 1, 'armor recovery');
  assert.equal(guest.presentation(1).frame.shudderX, 0);
});
