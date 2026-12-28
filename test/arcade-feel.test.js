'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { readFileSync } = fs;
const os = require('node:os');
const path = require('node:path');
const { join } = path;
const { test } = require('node:test');
const vm = require('node:vm');
const { pack } = require('../tools/pack-fighter.js');

function makeMockCanvas(log = []) {
  const createCtx = () => {
    let tx = 0, ty = 0, sx = 1, sy = 1;
    const stack = [];
    const ctx = {
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      font: '16px monospace',
      save() {
        stack.push({ tx, ty, sx, sy, alpha: ctx.globalAlpha });
        log.push({ op: 'save' });
      },
      restore() {
        const prev = stack.pop();
        if (prev) ({ tx, ty, sx, sy, alpha: ctx.globalAlpha } = prev);
        log.push({ op: 'restore' });
      },
      translate(x, y) {
        tx += x * sx;
        ty += y * sy;
        log.push({ op: 'translate', x, y });
      },
      scale(ax, ay) {
        sx *= ax;
        sy *= ay;
        log.push({ op: 'scale', sx: ax, sy: ay });
      },
      rotate(a) { log.push({ op: 'rotate', a }); },
      transform(a, b, c, d, e, f) {
        tx = e; ty = f; sx = a; sy = d;
        log.push({ op: 'transform', a, b, c, d, e, f });
      },
      setTransform(a, b, c, d, e, f) {
        tx = e; ty = f; sx = a; sy = d;
      },
      resetTransform() { tx = 0; ty = 0; sx = 1; sy = 1; },
      drawImage(img, srcX, srcY, sw, sh, dx, dy, dw, dh) {
        if (arguments.length === 9) {
          const x0 = tx + dx * sx;
          const x1 = tx + (dx + dw) * sx;
          const y0 = ty + dy * sy;
          const y1 = ty + (dy + dh) * sy;
          log.push({
            op: 'drawImage',
            dx, dy, dw, dh,
            screenMinX: Math.min(x0, x1),
            screenMaxX: Math.max(x0, x1),
            screenMinY: Math.min(y0, y1),
            screenMaxY: Math.max(y0, y1),
            centerX: (x0 + x1) / 2
          });
        }
      },
      clearRect() {},
      fillRect() {},
      strokeRect() {},
      beginPath() {},
      closePath() {},
      rect() {},
      moveTo() {},
      lineTo() {},
      quadraticCurveTo() {},
      bezierCurveTo() {},
      ellipse() {},
      arc() {},
      fill() {},
      stroke() {},
      clip() {},
      fillText() {},
      getImageData: () => ({ data: new Uint8ClampedArray(64) }),
      putImageData() {},
      canvas: { width: 1280, height: 720 }
    };
    return ctx;
  };
  return {
    width: 427,
    height: 240,
    style: {},
    classList: { toggle() {} },
    parentElement: {
      clientWidth: 1280,
      clientHeight: 720,
      classList: { toggle() {} },
      style: { setProperty() {} },
      parentElement: { clientWidth: 1280, clientHeight: 720 }
    },
    addEventListener() {},
    removeEventListener() {},
    getContext() { return createCtx(); },
    toDataURL: () => 'data:image/png;base64,'
  };
}

function runtime(files, hooks = {}) {
  const context = vm.createContext({
    Math,
    Number,
    String,
    Array,
    Object,
    Map,
    Set,
    JSON,
    URLSearchParams: class { get() { return null; } },
    performance: { now: () => 0 },
    console,
    ...hooks
  });
  context.window = context;
  context.FF = context.FF || {};
  for (const entry of files) {
    if (typeof entry === 'string') {
      const filename = join(__dirname, '../src', entry + '.js');
      vm.runInContext(readFileSync(filename, 'utf8'), context, { filename });
    } else {
      vm.runInContext(entry.code, context, { filename: entry.filename || 'compiled.js' });
    }
  }
  return context.FF;
}

function makeWizMetaFixture() {
  const gRear = -20;
  const gLead = 22;
  const stride = 64;
  return {
    schemaVersion: 1,
    id: 'wiz',
    archetype: 'quirky',
    strideLength: stride,
    guardAnchors: { rearX: gRear, leadX: gLead },
    moves: {
      guard: {
        move: 'guard',
        clip: 'guard',
        cycleTicks: 18,
        poses: [
          { id: 'guard_01', cel: 1, dx: 0, lift: 0, footPlant: { planted: 'both', anchorX: gRear, rearX: gRear, leadX: gLead }, anchors: { head: [10, 175], hip: [0, 90], vent: [-16, 95] }, smear: false },
          { id: 'guard_02', cel: 2, dx: 0, lift: 0, footPlant: { planted: 'both', anchorX: gRear, rearX: gRear, leadX: gLead }, anchors: { head: [11, 173], hip: [0, 89], vent: [-16, 94] }, smear: false }
        ],
        timeline: [
          { tick: 0, duration: 9, pose: 'guard_01', cel: 1, dx: 0, phase: 'contact' },
          { tick: 9, duration: 9, pose: 'guard_02', cel: 2, dx: 0, phase: 'follow_through' }
        ]
      },
      walk: {
        move: 'walk',
        clip: 'walk',
        strideLength: stride,
        cycleTicks: 16,
        poses: [
          { id: 'walk_01', cel: 1, dx: 0, lift: 0, footPlant: { planted: 'rear', anchorX: -20 }, anchors: { head: [10, 175], hip: [0, 90], vent: [-16, 95] }, smear: false },
          { id: 'walk_02', cel: 2, dx: 0, lift: 0, footPlant: { planted: 'rear', anchorX: -20 }, anchors: { head: [10, 177], hip: [0, 92], vent: [-16, 97] }, smear: false },
          { id: 'walk_03', cel: 3, dx: 0, lift: 0, footPlant: { planted: 'lead', anchorX: 22 }, anchors: { head: [12, 174], hip: [2, 90], vent: [-14, 95] }, smear: false },
          { id: 'walk_04', cel: 4, dx: 0, lift: 0, footPlant: { planted: 'lead', anchorX: 22 }, anchors: { head: [12, 176], hip: [2, 91], vent: [-14, 96] }, smear: false }
        ],
        timeline: [
          { tick: 0, duration: 4, pose: 'walk_01', cel: 1, atDistance: 0, regDist: 0, phase: 'contact', footPlantTick: true, dust: true },
          { tick: 4, duration: 4, pose: 'walk_02', cel: 2, atDistance: 16, regDist: 0, phase: 'transition_snap', footPlantTick: false, dust: false },
          { tick: 8, duration: 4, pose: 'walk_03', cel: 3, atDistance: 32, regDist: 64, phase: 'contact', footPlantTick: true, dust: true },
          { tick: 12, duration: 4, pose: 'walk_04', cel: 4, atDistance: 48, regDist: 64, phase: 'transition_snap', footPlantTick: false, dust: false }
        ]
      },
      'walk-stop': {
        move: 'walk-stop',
        clip: 'stride',
        cycleTicks: 6,
        poses: [
          { id: 'stop_catch_mid', cel: 1, dx: 0, lift: 0, footPlant: { planted: 'both', anchorX: -20, rearX: -20, leadX: 24 }, anchors: { head: [10, 174], hip: [0, 89], vent: [-16, 94] }, smear: false },
          { id: 'stop_catch_wide', cel: 2, dx: 0, lift: 0, footPlant: { planted: 'lead', anchorX: 26, rearX: -36, leadX: 26 }, anchors: { head: [11, 173], hip: [1, 88], vent: [-15, 93] }, smear: false },
          { id: 'stop_settle', cel: 3, dx: 0, lift: 0, footPlant: { planted: 'both', anchorX: -20, rearX: -20, leadX: 22 }, anchors: { head: [10, 175], hip: [0, 90], vent: [-16, 95] }, smear: false }
        ],
        timeline: [
          { tick: 0, duration: 2, pose: 'stop_catch_mid', cel: 1, dx: 0, phase: 'contact', brakeTick: true, dust: true },
          { tick: 2, duration: 4, pose: 'stop_settle', cel: 3, dx: 0, phase: 'recovery', brakeTick: false, dust: false }
        ],
        walkStop: [
          { pose: 'stop_catch_mid', cel: 1, foot: 'both', rearX: -20, leadX: 24, street: 0, planted: -2 },
          { pose: 'stop_catch_wide', cel: 2, foot: 'lead', rearX: -36, leadX: 26, street: 56, planted: -4 },
          { pose: 'stop_settle', cel: 3, foot: 'both', rearX: -20, leadX: 22, street: 0, planted: 0 }
        ]
      },
      jump: {
        move: 'jump',
        clip: 'air',
        cycleTicks: 10,
        poses: [
          { id: 'jump_takeoff', cel: 1, dx: 0, lift: 0, footPlant: { planted: 'both', anchorX: -20 }, anchors: { head: [10, 180], hip: [0, 95], vent: [-16, 98] }, smear: false },
          { id: 'jump_rise', cel: 2, dx: 0, lift: 0, footPlant: { planted: 'none', anchorX: null }, anchors: { head: [10, 182], hip: [0, 96], vent: [-16, 99] }, smear: false },
          { id: 'jump_apex', cel: 3, dx: 0, lift: 0, footPlant: { planted: 'none', anchorX: null }, anchors: { head: [10, 178], hip: [0, 92], vent: [-16, 95] }, smear: false },
          { id: 'jump_fall', cel: 4, dx: 0, lift: 0, footPlant: { planted: 'none', anchorX: null }, anchors: { head: [10, 174], hip: [0, 88], vent: [-16, 91] }, smear: false }
        ],
        timeline: [
          { tick: 0, duration: 2, pose: 'jump_takeoff', cel: 1, dx: 0, phase: 'anticipation' },
          { tick: 2, duration: 3, pose: 'jump_rise', cel: 2, dx: 0, phase: 'transition_snap' },
          { tick: 5, duration: 3, pose: 'jump_apex', cel: 3, dx: 0, phase: 'apex' },
          { tick: 8, duration: 2, pose: 'jump_fall', cel: 4, dx: 0, phase: 'recovery' }
        ]
      },
      jab: {
        move: 'jab',
        clip: 'basics',
        cycleTicks: 15,
        poses: [
          { id: 'jab_ant', cel: 1, dx: 0, lift: 0, footPlant: { planted: 'both', anchorX: -20 }, anchors: { head: [8, 174], hip: [-2, 90], vent: [-18, 95] }, smear: false },
          { id: 'jab_snap', cel: 2, dx: 2, lift: 0, footPlant: { planted: 'both', anchorX: -20 }, anchors: { head: [12, 175], hip: [2, 90], vent: [-16, 95] }, smear: false },
          { id: 'jab_smear', cel: 3, dx: 4, lift: 0, footPlant: { planted: 'both', anchorX: -20 }, anchors: { head: [16, 176], hip: [4, 90], vent: [-14, 95] }, smear: true },
          { id: 'jab_contact', cel: 4, dx: 6, lift: 0, footPlant: { planted: 'both', anchorX: -20 }, anchors: { head: [18, 176], hip: [5, 90], vent: [-14, 95] }, smear: false },
          { id: 'jab_follow', cel: 5, dx: 4, lift: 0, footPlant: { planted: 'both', anchorX: -20 }, anchors: { head: [14, 175], hip: [2, 90], vent: [-16, 95] }, smear: false },
          { id: 'jab_rec', cel: 1, dx: 0, lift: 0, footPlant: { planted: 'both', anchorX: -20 }, anchors: { head: [10, 175], hip: [0, 90], vent: [-16, 95] }, smear: false }
        ],
        timeline: [
          { tick: 0, duration: 2, pose: 'jab_ant', cel: 1, dx: 0, phase: 'anticipation' },
          { tick: 2, duration: 1, pose: 'jab_snap', cel: 2, dx: 2, phase: 'transition_snap' },
          { tick: 3, duration: 1, pose: 'jab_smear', cel: 3, dx: 4, phase: 'smear' },
          { tick: 4, duration: 4, pose: 'jab_contact', cel: 4, dx: 6, phase: 'contact' },
          { tick: 8, duration: 3, pose: 'jab_follow', cel: 5, dx: 4, phase: 'follow_through' },
          { tick: 11, duration: 4, pose: 'jab_rec', cel: 1, dx: 0, phase: 'recovery' }
        ]
      },
      kick: {
        move: 'kick',
        clip: 'kick',
        cycleTicks: 28,
        poses: [
          { id: 'kick_ant', cel: 1, dx: 0, lift: 0, footPlant: { planted: 'rear', anchorX: -20 }, anchors: { head: [8, 175], hip: [0, 90], vent: [-16, 95] }, smear: false },
          { id: 'kick_snap', cel: 2, dx: 2, lift: 0, footPlant: { planted: 'rear', anchorX: -20 }, anchors: { head: [10, 176], hip: [1, 91], vent: [-16, 95] }, smear: false },
          { id: 'kick_smear', cel: 3, dx: 4, lift: 0, footPlant: { planted: 'rear', anchorX: -20 }, anchors: { head: [12, 176], hip: [2, 91], vent: [-16, 95] }, smear: true },
          { id: 'kick_contact', cel: 4, dx: 6, lift: 0, footPlant: { planted: 'rear', anchorX: -20 }, anchors: { head: [14, 176], hip: [3, 91], vent: [-16, 95] }, smear: false },
          { id: 'kick_follow', cel: 5, dx: 4, lift: 0, footPlant: { planted: 'rear', anchorX: -20 }, anchors: { head: [12, 175], hip: [2, 90], vent: [-16, 95] }, smear: false },
          { id: 'kick_rec', cel: 6, dx: 0, lift: 0, footPlant: { planted: 'rear', anchorX: -20 }, anchors: { head: [10, 175], hip: [0, 90], vent: [-16, 95] }, smear: false }
        ],
        timeline: [
          { tick: 0, duration: 5, pose: 'kick_ant', cel: 1, dx: 0, phase: 'anticipation' },
          { tick: 5, duration: 2, pose: 'kick_snap', cel: 2, dx: 2, phase: 'transition_snap' },
          { tick: 7, duration: 1, pose: 'kick_smear', cel: 3, dx: 4, phase: 'smear' },
          { tick: 8, duration: 6, pose: 'kick_contact', cel: 4, dx: 6, phase: 'contact' },
          { tick: 14, duration: 6, pose: 'kick_follow', cel: 5, dx: 4, phase: 'follow_through' },
          { tick: 20, duration: 8, pose: 'kick_rec', cel: 6, dx: 0, phase: 'recovery' }
        ]
      }
    }
  };
}

async function createMainHarness(startFighter0 = 'rex', startFighter1 = 'vip') {
  const drawCalls = [];
  const log = [];
  const rafQueue = [];
  let nowMs = 0;
  const mainCanvas = makeMockCanvas(log);
  const drawnIds = runtime(['sim']).sim.CH.map(c => c.id);

  const hooks = {
    document: {
      getElementById: (id) => (id === 'game' ? mainCanvas : null),
      createElement: () => makeMockCanvas(log)
    },
    localStorage: { getItem: () => null, setItem() {} },
    location: { search: '', hash: '', protocol: 'http:', origin: 'http://localhost', pathname: '/' },
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    addEventListener() {},
    removeEventListener() {},
    performance: { now: () => nowMs },
    navigator: { getGamepads: () => [] },
    claude: { hot: { ready(boot) { hooks.__boot = boot; } } },
    Image: class { set src(v) { this._src = v; this.onload?.(); } },
    createImageBitmap: async () => ({ close() {} }),
    FF: {
      touch: { on: false, peek: () => 0, onInput() {}, point: () => ({ x: 0, y: 0 }), rects: {} },
      font: { pick: () => [1, 1], draw() {}, width: (s) => (s || '').length * 12, wrap: (s) => [s] },
      stages: [{ id: 'street', name: 'BEAN STREET', draw() {} }, { id: 'alley', name: 'ALLEY', draw() {} }],
      cpu: { create: () => () => 0 },
      audio: { sfx() {}, fart() {}, say() {}, music() {}, unlock() {}, setMuted() {}, isMuted: () => true, cancelSpeech() {} }
    }
  };

  const FF = runtime(
    ['sim', 'cels', 'emissions', 'stance', 'impact-frames', 'lineup-frames', ...drawnIds.flatMap(id => [id + '-frames', id]), 'anim', 'fx', 'main'],
    hooks
  );

  // Spy on anim.drawActor to capture exact draw coordinates and sx/sy
  const origDrawActor = FF.anim.drawActor;
  FF.anim.drawActor = (c, actor, opts) => {
    drawCalls.push({ ch: actor.ch, id: FF.sim.CH[actor.ch].id, x: opts.x, y: opts.y, face: opts.face, sx: opts.sx, sy: opts.sy, pose: opts.pose });
    return origDrawActor(c, actor, opts);
  };

  await hooks.__boot();

  const ch0 = FF.sim.CH.findIndex(c => c.id === startFighter0);
  const ch1 = FF.sim.CH.findIndex(c => c.id === startFighter1);
  FF.game.startFight(ch0, ch1, 0, 'test');
  for (let i = 0; i < 10; i++) await Promise.resolve();
  FF.game.setScreen('fight');
  FF.game.S.phase = 'fight';

  function stepFrames(count = 1) {
    for (let i = 0; i < count; i++) {
      nowMs += 1000 / 60 + 0.05;
      const fn = rafQueue.shift();
      if (fn) fn(nowMs);
    }
  }

  // Prime first frame
  stepFrames(1);

  return { FF, drawCalls, stepFrames, clearDrawCalls: () => { drawCalls.length = 0; } };
}

// =========================================================================
// Group 1: cels.draw floor-anchored sx/sy at GY=612
// =========================================================================
test('Group 1: cels.draw scales around floor contact (o.x, o.y=612) across squash, stretch, and both facings', () => {
  const log = [];
  const FF = runtime(['sim', 'cels'], { document: { createElement: () => makeMockCanvas(log) } });
  const ctx = makeMockCanvas(log).getContext('2d');
  // 100x200 rect with pivot at x=50, y=200 (sole baseline at local y=0, head at local y=-200)
  const frames = { density: 1, idle: [[0, 0, 100, 200, 50, 200]] };
  const art = FF.cels.register('rex', frames, {});

  for (const face of [1, -1]) {
    const drawCase = (sx, sy) => {
      log.length = 0;
      art.draw(ctx, { ch: 0 }, { x: 400, y: FF.sim.GY, face, pose: FF.cels.cel('idle', 1, 6, 0), sx, sy });
      return log.find(e => e.op === 'drawImage');
    };

    const base = drawCase(1, 1);
    const stretch = drawCase(0.93, 1.07);
    const squash = drawCase(1.07, 0.93);

    assert.ok(Math.abs(base.screenMaxY - 612) <= 0.5);
    assert.ok(Math.abs(stretch.screenMaxY - 612) <= 0.5, `stretch sole lifted: ${stretch.screenMaxY}`);
    assert.ok(Math.abs(squash.screenMaxY - 612) <= 0.5, `squash sole sank: ${squash.screenMaxY}`);

    const baseHeight = base.screenMaxY - base.screenMinY;
    const stretchHeight = stretch.screenMaxY - stretch.screenMinY;
    const squashHeight = squash.screenMaxY - squash.screenMinY;
    assert.ok(Math.abs(stretchHeight / baseHeight - 1.07) < 0.01);
    assert.ok(Math.abs(squashHeight / baseHeight - 0.93) < 0.01);
    assert.equal(stretch.centerX, base.centerX);
    assert.equal(squash.centerX, base.centerX);
    assert.equal(base.centerX, 400 + face * 6);
  }
});

// =========================================================================
// Group 2: cels.draw invalid sx/sy fallback safety
// =========================================================================
test('Group 2: cels.draw falls back invalid sx/sy (NaN, Infinity, 0, -1, bad, null, undefined) to 1', () => {
  const log = [];
  const FF = runtime(['sim', 'cels'], { document: { createElement: () => makeMockCanvas(log) } });
  const ctx = makeMockCanvas(log).getContext('2d');
  const frames = { density: 1, idle: [[0, 0, 100, 200, 50, 200]] };
  const art = FF.cels.register('rex', frames, {});

  for (const [sx, sy] of [
    [NaN, NaN],
    [Infinity, -Infinity],
    [0, 0],
    [-1, -2],
    ['bad', 'nope'],
    [undefined, null]
  ]) {
    log.length = 0;
    art.draw(ctx, { ch: 0 }, { x: 400, y: 612, face: 1, pose: FF.cels.cel('idle', 1, 0, 0), sx, sy });
    const sc = log.find(e => e.op === 'scale');
    assert.deepEqual([sc.sx, sc.sy], [1, 1], `Expected [1, 1] for sx=${String(sx)}, sy=${String(sy)}`);
  }
});

// =========================================================================
// Group 3: stance.js FF.<id>Meta cadence & 1-frame smears
// =========================================================================
test('Group 3: stance.js drives FF.<id>Meta cadence, 1-frame smears, kick recovery compression, and clears smear on hitstop/interrupt', () => {
  const wizMeta = makeWizMetaFixture();
  const FF = runtime(['sim', 'cels', 'emissions', 'stance', 'wiz-frames', 'wiz', 'anim']);
  FF.wizMeta = wizMeta;
  const { sim, anim } = FF;
  const { B, CH } = sim;
  const wizCh = CH.findIndex(c => c.id === 'wiz');

  // Test jab cadence + 1-frame smear + hitstop freeze + hit interrupt
  const state = sim.newMatch(wizCh, 0, 1);
  state.phase = 'fight';
  const [wiz, opp] = state.f;
  wiz.x = 500;
  opp.x = 595; // within jab reach
  const actor = anim.makeActor(wizCh);
  const trace = [];
  for (let i = 0; i < 15; i++) {
    sim.step(state, i === 0 ? B.P : 0, 0);
    anim.advance(actor, wiz, state);
    trace.push({ t: wiz.t, st: wiz.st, mv: wiz.mv, clip: actor.pose.clip, num: actor.pose.number, poseSmear: actor.pose.smear, actorSmear: actor.smear, stop: state.stop });
  }

  const preStop = trace.filter(r => r.stop === 0);
  // Expect t=0,1 cel 1 (anticipation), t=2 cel 2 (snap), t=3 cel 3 (smear!), t=4 cel 4 (contact)
  assert.equal(trace[0].num, 1);
  assert.equal(trace[1].num, 1);
  assert.equal(trace[2].num, 2);
  assert.equal(trace[3].num, 3);
  assert.equal(trace[3].poseSmear, true);
  assert.equal(trace[3].actorSmear, true);
  assert.equal(trace[4].num, 4);
  assert.equal(trace[4].poseSmear, undefined);
  assert.equal(trace[4].actorSmear, false);
  // Exactly 1 smear tick
  assert.equal(preStop.filter(r => r.poseSmear === true).length, 1);

  // Interrupting smear immediately with hit clears smear flag
  Object.assign(wiz, { st: 'hit', mv: null, t: 0, stun: 12 });
  anim.advance(actor, wiz, state);
  assert.equal(actor.pose.smear, undefined);
  assert.equal(actor.smear, false);

  // Whiffed kick compresses recovery smoothly over sim.attackDuration
  const whiffState = sim.newMatch(wizCh, 0, 1);
  whiffState.phase = 'fight';
  whiffState.f[0].x = 200;
  whiffState.f[1].x = 1000;
  const whiffActor = anim.makeActor(wizCh);
  const kickCels = [];
  for (let i = 0; i < 36; i++) {
    sim.step(whiffState, i === 0 ? B.K : 0, 0);
    anim.advance(whiffActor, whiffState.f[0], whiffState);
    if (whiffState.f[0].mv === 'kick') kickCels.push({ t: whiffState.f[0].t, num: whiffActor.pose.number, smear: !!whiffActor.pose.smear });
  }
  const kickSmears = kickCels.filter(c => c.smear);
  assert.equal(kickSmears.length, 1);
  assert.equal(kickSmears[0].t, 7);
  assert.equal(kickCels.at(-1).num, 6);

  // Jump takeoff/rise/apex/fall & post-air-attack vy guard (t=0 mid-air must NOT play takeoff)
  assert.equal(anim.targetPose({ ch: wizCh, st: 'jump', t: 1, vy: -22 }, { phase: 'fight' }).number, 1);
  assert.equal(anim.targetPose({ ch: wizCh, st: 'jump', t: 4, vy: -12 }, { phase: 'fight' }).number, 2);
  assert.equal(anim.targetPose({ ch: wizCh, st: 'jump', t: 0, vy: 2 }, { phase: 'fight' }).number, 3);
  assert.equal(anim.targetPose({ ch: wizCh, st: 'jump', t: 12, vy: 12 }, { phase: 'fight' }).number, 4);

  // Guard meter pacing uses shorter period at meter >= 100
  const lowMeter = anim.targetPose({ ch: wizCh, st: 'idle', t: 6, mt: 0 }, { phase: 'fight' });
  const maxMeter = anim.targetPose({ ch: wizCh, st: 'idle', t: 6, mt: 100 }, { phase: 'fight' });
  assert.equal(lowMeter.number, 1);
  assert.equal(maxMeter.number, 2);
});

// =========================================================================
// Group 4: stance.js 2-stage zero-slip walk-stop across all walk phases
// =========================================================================
test('Group 4: stance.js 2-stage zero-slip walk-stop keeps sole drift <= 4u across all walk phases', () => {
  const wizMeta = makeWizMetaFixture();
  const FF = runtime(['sim', 'cels', 'emissions', 'stance', 'wiz-frames', 'wiz', 'anim']);
  FF.wizMeta = wizMeta;
  const { sim, anim } = FF;
  const { B, CH } = sim;
  const wizCh = CH.findIndex(c => c.id === 'wiz');

  const walkAnchorByCel = new Map(wizMeta.moves.walk.poses.map(p => [p.cel, p.footPlant]));
  const stopAnchorByCel = new Map(wizMeta.moves['walk-stop'].walkStop.map(p => [p.cel, p]));

  for (let held = 2; held <= 20; held++) {
    const state = sim.newMatch(wizCh, 0, 1);
    state.phase = 'fight';
    const f = state.f[0];
    f.x = 400;
    const actor = anim.makeActor(wizCh);
    for (let i = 0; i < held; i++) {
      sim.step(state, B.R, 0);
      anim.advance(actor, f, state);
    }
    const walkPose = actor.pose;
    const fp = walkAnchorByCel.get(Math.abs(walkPose.number));
    const walkSoleX = f.x + f.f * walkPose.dx + fp.anchorX;
    const plantedSide = fp.planted;

    // Release walk and observe 6 stop ticks; check frame-to-frame sole continuity <= 4u
    let prevRearX = null, prevLeadX = null;
    for (let s = 0; s < 6; s++) {
      sim.step(state, 0, 0);
      anim.advance(actor, f, state);
      const sp = actor.pose;
      if (sp.clip === 'stride') {
        const sa = stopAnchorByCel.get(Math.abs(sp.number));
        const rearSoleX = f.x + f.f * sp.dx + sa.rearX;
        const leadSoleX = f.x + f.f * sp.dx + sa.leadX;
        if (s < 3) {
          const matchedSoleX = plantedSide === 'lead' ? leadSoleX : rearSoleX;
          assert.ok(Math.abs(matchedSoleX - walkSoleX) <= 4, `held=${held} stage1 s=${s} drift=${Math.abs(matchedSoleX - walkSoleX)}`);
        } else if (prevRearX !== null) {
          const settleSoleX = plantedSide === 'lead' ? rearSoleX : leadSoleX;
          const prevTransferX = plantedSide === 'lead' ? prevRearX : prevLeadX;
          assert.ok(Math.abs(settleSoleX - prevTransferX) <= 4, `held=${held} stage2 s=${s} drift=${Math.abs(settleSoleX - prevTransferX)}`);
        }
        prevRearX = rearSoleX;
        prevLeadX = leadSoleX;
      }
    }
    // Settles back to idle guard without jumping
    assert.equal(f.st, 'idle');
    assert.equal(actor.pose.clip, 'guard');
  }
});

// =========================================================================
// Group 5: stance.js & Orig-5 deterministic dust cues & wall non-spam
// =========================================================================
test('Group 5: stance.js (FF.wizMeta) and all Orig-5 emit deterministic plant/brake dust cues without wall spam', () => {
  const drawnIds = runtime(['sim']).sim.CH.map(c => c.id);
  const FF = runtime(['sim', 'cels', 'emissions', 'stance', ...drawnIds.flatMap(id => [id + '-frames', id]), 'anim']);
  FF.wizMeta = makeWizMetaFixture();
  const { sim, anim } = FF;
  const { B, CH } = sim;

  for (const id of ['wiz', 'rex', 'vip', 'gas', 'kir', 'tit']) {
    const ch = CH.findIndex(c => c.id === id);

    // 1. Walk 2 strides then release to idle
    const walkState = sim.newMatch(ch, 0, 1);
    walkState.phase = 'fight';
    walkState.f[0].x = 400;
    walkState.f[1].x = 1100;
    const walkActor = anim.makeActor(ch);
    const walkCues = [];
    for (let t = 0; t < 50; t++) {
      sim.step(walkState, t < 38 ? B.R : 0, 0);
      anim.advance(walkActor, walkState.f[0], walkState);
      if (walkActor.dustCue) walkCues.push({ t, ...walkActor.dustCue });
    }
    const plants = walkCues.filter(c => c.kind === 'plant');
    const brakes = walkCues.filter(c => c.kind === 'brake');
    assert.ok(plants.length >= 2 && plants.length <= 12, `${id} expected 2..12 plant cues, got ${plants.length}`);
    assert.equal(brakes.length, 1, `${id} expected 1 brake cue on release, got ${brakes.length}`);

    // 2. Push continuously from standstill at left wall XL -> 0 dust cues
    const wallRest = sim.newMatch(ch, 0, 1);
    wallRest.phase = 'fight';
    wallRest.f[0].x = sim.XL;
    const restActor = anim.makeActor(ch);
    const restCues = [];
    for (let t = 0; t < 30; t++) {
      sim.step(wallRest, B.L, 0);
      anim.advance(restActor, wallRest.f[0], wallRest);
      if (restActor.dustCue) restCues.push(restActor.dustCue);
    }
    assert.equal(restCues.length, 0, `${id} emitted dust while pushing from standstill at XL`);

    // 3. Walk into XL then hold into XL for 30 more ticks -> <= 1 brake cue, 0 cues after settling at wall
    const wallWalk = sim.newMatch(ch, 0, 1);
    wallWalk.phase = 'fight';
    wallWalk.f[0].x = sim.XL + 35;
    const wallActor = anim.makeActor(ch);
    const postWallCues = [];
    for (let t = 0; t < 45; t++) {
      sim.step(wallWalk, B.L, 0);
      anim.advance(wallActor, wallWalk.f[0], wallWalk);
      if (wallWalk.f[0].x === sim.XL && wallActor.dustCue) postWallCues.push({ t, ...wallActor.dustCue });
    }
    assert.ok(postWallCues.filter(c => c.kind === 'brake').length <= 1, `${id} spammed brake cues against wall XL`);
    assert.equal(postWallCues.filter(c => c.t >= 20).length, 0, `${id} kept emitting dust while holding into wall XL`);
  }
});

// =========================================================================
// Group 6: Orig-5 M5a smear readiness & non-breaking absent-meta baseline
// =========================================================================
test('Group 6: Orig-5 preserves exact baseline without Meta and auto-renders 1-frame smears when FF.<id>Meta is injected', () => {
  const FF = runtime(['sim', 'cels', 'rex-frames', 'rex', 'vip-frames', 'vip', 'anim']);
  const { sim, anim } = FF;
  const { B, CH } = sim;
  const rexCh = CH.findIndex(c => c.id === 'rex');
  const vipCh = CH.findIndex(c => c.id === 'vip');

  // M5a builds include FF.rexMeta and FF.vipMeta; delete them to verify the absent-meta baseline.
  assert.ok(FF.rexMeta?.moves?.jab && FF.vipMeta?.moves?.jab);
  delete FF.rexMeta;
  delete FF.vipMeta;
  assert.equal(FF.rexMeta, undefined);
  assert.equal(FF.vipMeta, undefined);
  const baseRex = anim.targetPose({ ch: rexCh, st: 'atk', mv: 'jab', t: 3, f: 1 }, { phase: 'fight' });
  assert.equal(baseRex.smear, undefined);

  // Inject synthetic smear cels into rexFrames & vipFrames + FF.rexMeta / FF.vipMeta
  FF.rexFrames.jab.push([0, 0, 100, 180, 50, 180]);
  FF.rexFrames.thrust.push([0, 0, 100, 180, 50, 180]);
  FF.vipFrames.jab.push([0, 0, 100, 180, 50, 180]);
  FF.vipFrames.kick.push([0, 0, 100, 180, 50, 180]);
  FF.vipFrames.whip.push([0, 0, 100, 180, 50, 180]);

  const rexJabSmearCel = FF.rexFrames.jab.length;
  const rexKickSmearCel = FF.rexFrames.thrust.length;
  const vipJabSmearCel = FF.vipFrames.jab.length;
  const vipKickSmearCel = FF.vipFrames.kick.length;
  const vipWhipSmearCel = FF.vipFrames.whip.length;

  FF.rexMeta = {
    moves: {
      jab: { clip: 'jab', poses: [{ id: 'jab_smear', cel: rexJabSmearCel, smear: true }], timeline: [{ tick: 3, duration: 1, pose: 'jab_smear', cel: rexJabSmearCel, phase: 'smear' }] },
      kick: { clip: 'thrust', poses: [{ id: 'kick_smear', cel: rexKickSmearCel, smear: true }], timeline: [{ tick: 7, duration: 1, pose: 'kick_smear', cel: rexKickSmearCel, phase: 'smear' }] }
    }
  };
  FF.vipMeta = {
    moves: {
      jab: { clip: 'jab', poses: [{ id: 'jab_smear', cel: vipJabSmearCel, smear: true }], timeline: [{ tick: 3, duration: 1, pose: 'jab_smear', cel: vipJabSmearCel, phase: 'smear' }] },
      kick: { clip: 'kick', poses: [{ id: 'kick_smear', cel: vipKickSmearCel, smear: true }], timeline: [{ tick: 7, duration: 1, pose: 'kick_smear', cel: vipKickSmearCel, phase: 'smear' }] },
      whip: { clip: 'whip', poses: [{ id: 'whip_smear', cel: vipWhipSmearCel, smear: true, anchors: { head: [8, 170], hip: [0, 90], butt: [-16, 95] } }], timeline: [{ tick: 43, duration: 1, pose: 'whip_smear', cel: vipWhipSmearCel, phase: 'smear' }] }
    }
  };

  // Rex jab smear at t=3, contact t=4..7 unchanged; kick smear at t=7
  const rs = sim.newMatch(rexCh, vipCh, 1);
  rs.phase = 'fight';
  rs.f[0].x = 400; rs.f[1].x = 900;
  const rexActor = anim.makeActor(rexCh);
  const rexPoses = [];
  for (let i = 0; i < 10; i++) {
    sim.step(rs, i === 0 ? B.P : 0, 0);
    anim.advance(rexActor, rs.f[0], rs);
    rexPoses.push({ t: rs.f[0].t, num: rexActor.pose.number, smear: !!rexActor.pose.smear });
  }
  assert.equal(rexPoses.find(p => p.t === 3).num, rexJabSmearCel);
  assert.equal(rexPoses.find(p => p.t === 3).smear, true);
  assert.equal(rexPoses.filter(p => p.smear).length, 1);
  for (const t of [4, 5, 6, 7]) assert.equal(rexPoses.find(p => p.t === t).smear, false);

  const rk = sim.newMatch(rexCh, vipCh, 1);
  rk.phase = 'fight';
  rk.f[0].x = 400; rk.f[1].x = 900;
  const rexKickActor = anim.makeActor(rexCh);
  sim.step(rk, B.K, 0);
  for (let i = 0; i < 10; i++) {
    anim.advance(rexKickActor, rk.f[0], rk);
    if (rk.f[0].t === 7) {
      assert.equal(rexKickActor.pose.clip, 'thrust');
      assert.equal(rexKickActor.pose.number, rexKickSmearCel);
      assert.equal(rexKickActor.pose.smear, true);
    }
    sim.step(rk, 0, 0);
  }

  // Viper jab, kick, and vip_sb whip at t=43 without throwing on vip marks/locate
  const vs = sim.newMatch(vipCh, rexCh, 1);
  vs.phase = 'fight';
  vs.f[0].x = 400; vs.f[1].x = 900; vs.f[0].mt = 100;
  const vipActor = anim.makeActor(vipCh);
  sim.step(vs, B.K, 0);
  for (let i = 0; i < 10; i++) {
    anim.advance(vipActor, vs.f[0], vs);
    if (vs.f[0].t === 7) {
      assert.equal(vipActor.pose.number, vipKickSmearCel);
      assert.equal(vipActor.pose.smear, true);
    }
    sim.step(vs, 0, 0);
  }
  // vip_sb whip at t=43
  Object.assign(vs.f[0], { st: 'atk', mv: 'vip_sb', t: 43, y: sim.GY, vy: 0 });
  assert.doesNotThrow(() => anim.advance(vipActor, vs.f[0], vs));
  assert.equal(vipActor.pose.clip, 'whip');
  assert.equal(vipActor.pose.number, vipWhipSmearCel);
  assert.equal(vipActor.pose.smear, true);
  assert.equal(vipActor.smear, true);
});

// =========================================================================
// Group 7: fx.js deterministic dust particles & spy compatibility
// =========================================================================
test('Group 7: fx.dust produces identical deterministic particles across resets and routes internal dust through fx.dust', () => {
  const FF = runtime(['sim', 'fx'], { document: { createElement: () => makeMockCanvas() } });
  const { fx } = FF;

  const runDustScript = () => {
    fx.reset();
    for (let tick = 0; tick < 12; tick++) {
      if (tick === 1 || tick === 5) fx.onEvent({ k: 'footDust', i: 0, x: 420 + tick * 4, y: FF.sim.GY }, null, null);
      if (tick === 8) fx.onEvent({ k: 'brakeDust', i: 0, x: 460, y: FF.sim.GY }, null, null);
      if (tick === 10) fx.onEvent({ k: 'land', i: 1, x: 700, y: FF.sim.GY }, null, null);
      fx.update();
    }
    return {
      particles: fx.getParticles(),
      count: fx.getDustCount(),
      events: fx.getDustEvents().map(({ tick, ...rest }) => rest)
    };
  };

  const r1 = runDustScript();
  const r2 = runDustScript();
  assert.equal(r1.count, 4);
  assert.deepEqual(r1, r2);

  // Verify external spy on FF.fx.dust captures internal onEvent dust calls
  let spied = 0;
  const origDust = fx.dust;
  fx.dust = (...args) => { spied++; return origDust(...args); };
  fx.onEvent({ k: 'footDust', i: 0, x: 500, y: FF.sim.GY }, null, null);
  fx.onEvent({ k: 'brakeDust', i: 0, x: 510, y: FF.sim.GY }, null, null);
  fx.onEvent({ k: 'jump', i: 0, x: 520, y: FF.sim.GY }, null, null);
  fx.onEvent({ k: 'land', i: 0, x: 530, y: FF.sim.GY }, null, null);
  assert.equal(spied, 4);
});

// =========================================================================
// Group 8: main.js 2-tick jump takeoff stretch & landing squash + interrupts
// =========================================================================
test('Group 8: main.js applies 2-tick 5-8% takeoff stretch and landing squash, resets on tick 2, and cancels on interrupts', async () => {
  const { FF, stepFrames } = await createMainHarness('rex', 'vip');
  const { game, sim } = FF;
  const f = game.S.f[0];

  // 1. Grounded jump takeoff -> 2 ticks stretch -> tick 3 resets to (1,1)
  game.keys.add('KeyW');
  const jumpSamples = [];
  for (let i = 0; i < 6; i++) {
    stepFrames(1);
    if (f.st === 'jump') {
      game.keys.delete('KeyW');
      const tel = game.renderTelemetry[0];
      jumpSamples.push({ t: f.t, takeoffT: tel.takeoffT, sx: tel.sx, sy: tel.sy });
    }
  }
  assert.ok(jumpSamples.length >= 3);
  assert.equal(jumpSamples[0].takeoffT, 0);
  assert.ok(jumpSamples[0].sx >= 0.92 && jumpSamples[0].sx <= 0.95);
  assert.ok(jumpSamples[0].sy >= 1.05 && jumpSamples[0].sy <= 1.08);
  assert.equal(jumpSamples[1].takeoffT, 1);
  assert.ok(jumpSamples[1].sx >= 0.92 && jumpSamples[1].sx <= 0.95);
  assert.ok(jumpSamples[1].sy >= 1.05 && jumpSamples[1].sy <= 1.08);
  assert.equal(jumpSamples[2].takeoffT, null);
  assert.equal(jumpSamples[2].sx, 1);
  assert.equal(jumpSamples[2].sy, 1);

  // 2. Landing -> 2 ticks squash -> tick 3 resets to (1,1)
  const landSamples = [];
  for (let i = 0; i < 80 && landSamples.length < 3; i++) {
    stepFrames(1);
    if (f.st !== 'jump' && f.y >= sim.GY) {
      const tel = game.renderTelemetry[0];
      landSamples.push({ t: f.t, landT: tel.landT, sx: tel.sx, sy: tel.sy });
    }
  }
  assert.equal(landSamples.length, 3);
  assert.equal(landSamples[0].landT, 0);
  assert.ok(landSamples[0].sx >= 1.05 && landSamples[0].sx <= 1.08);
  assert.ok(landSamples[0].sy >= 0.92 && landSamples[0].sy <= 0.95);
  assert.equal(landSamples[1].landT, 1);
  assert.ok(landSamples[1].sx >= 1.05 && landSamples[1].sx <= 1.08);
  assert.ok(landSamples[1].sy >= 0.92 && landSamples[1].sy <= 0.95);
  assert.equal(landSamples[2].landT, null);
  assert.equal(landSamples[2].sx, 1);
  assert.equal(landSamples[2].sy, 1);

  // 3. Interrupt takeoff stretch with mid-air jk -> immediately resets (1,1)
  game.keys.add('KeyW');
  stepFrames(1);
  game.keys.delete('KeyW');
  assert.equal(game.renderTelemetry[0].takeoffT, 0);
  game.keys.add('KeyG');
  stepFrames(1);
  game.keys.delete('KeyG');
  assert.equal(f.st, 'atk');
  assert.equal(f.mv, 'jk');
  assert.equal(game.renderTelemetry[0].sx, 1);
  assert.equal(game.renderTelemetry[0].sy, 1);

  // 4. Wait for landing from jk, then interrupt on landT=1 with jab (KeyF) -> cancels landing squash
  for (let i = 0; i < 80; i++) {
    stepFrames(1);
    if (f.y >= sim.GY && f.st === 'idle') break;
  }
  assert.equal(game.renderTelemetry[0].landT, 0);
  game.keys.add('KeyF');
  stepFrames(1);
  game.keys.delete('KeyF');
  assert.equal(f.st, 'atk');
  assert.equal(game.renderTelemetry[0].landT, null);
  assert.equal(game.renderTelemetry[0].sx, 1);
  assert.equal(game.renderTelemetry[0].sy, 1);
});

// =========================================================================
// Group 9: main.js hitstop + defender ±3px shudder
// =========================================================================
test('Group 9: main.js applies ±3px X shudder to defender during hitstop across hit, block, and KO, and 0 outside hitstop', async () => {
  const { FF, drawCalls, stepFrames, clearDrawCalls } = await createMainHarness('rex', 'vip');
  const { game } = FF;

  // Put fighters in jab range
  game.S.f[0].x = 500;
  game.S.f[1].x = 580;

  // 1. Land jab hit
  game.keys.add('KeyF');
  let hitstopSeen = [];
  for (let i = 0; i < 12; i++) {
    clearDrawCalls();
    stepFrames(1);
    if (i === 0) game.keys.delete('KeyF');
    const tel1 = game.renderTelemetry[1];
    const tel0 = game.renderTelemetry[0];
    if (tel1.hitstop && game.S.f[1].st === 'hit') {
      const defDraw = drawCalls.findLast(d => d.ch === game.S.f[1].ch);
      const atkDraw = drawCalls.findLast(d => d.ch === game.S.f[0].ch);
      hitstopSeen.push({
        shudderX: tel1.shudderX,
        drawOffset1: defDraw.x - game.S.f[1].x,
        drawOffset0: atkDraw.x - game.S.f[0].x,
        tel0Shudder: tel0.shudderX
      });
    }
  }
  assert.ok(hitstopSeen.length >= 2, 'Expected multiple hitstop frames on jab connect');
  for (const row of hitstopSeen) {
    assert.equal(Math.abs(row.shudderX), 3);
    assert.equal(row.drawOffset1, row.shudderX);
    assert.equal(row.drawOffset0, 0);
    assert.equal(row.tel0Shudder, 0);
  }
  assert.ok(hitstopSeen.some(r => r.shudderX === 3) && hitstopSeen.some(r => r.shudderX === -3), 'Shudder must alternate +3/-3');

  // Wait for hitstop to end -> shudder returns to 0
  for (let i = 0; i < 12; i++) stepFrames(1);
  assert.equal(game.renderTelemetry[1].hitstop, false);
  assert.equal(game.renderTelemetry[1].shudderX, 0);

  // 2. Super freeze (sf >= 0) must NOT shudder
  game.S.stop = 3;
  game.S.sf = 0;
  game.S.f[1].st = 'hit';
  stepFrames(1);
  assert.equal(game.renderTelemetry[1].hitstop, false);
  assert.equal(game.renderTelemetry[1].shudderX, 0);

  // 3. Block hitstop shudder
  game.S.stop = 2;
  game.S.sf = -1;
  game.S.f[1].st = 'block';
  stepFrames(1);
  assert.equal(game.renderTelemetry[1].hitstop, true);
  assert.equal(Math.abs(game.renderTelemetry[1].shudderX), 3);

  // 4. Armored hitstop shudder (and reset after hitstop expires)
  game.S.stop = 2;
  game.S.sf = -1;
  game.S.f[1].st = 'atk';
  game.S.f[1].mv = 'jab';
  game.S.f[1].t = 0;
  game.S.ev.push({ k: 'armor', i: 1, x: game.S.f[1].x, y: 500 });
  stepFrames(1);
  assert.equal(game.renderTelemetry[1].hitstop, true);
  assert.equal(Math.abs(game.renderTelemetry[1].shudderX), 3);
  stepFrames(2);
  assert.equal(game.renderTelemetry[1].hitstop, false);
  assert.equal(game.renderTelemetry[1].shudderX, 0);

  // 5. KO hitstop shudder
  game.S.stop = 2;
  game.S.sf = -1;
  game.S.f[1].st = 'ko';
  stepFrames(1);
  assert.equal(game.renderTelemetry[1].hitstop, true);
  assert.equal(Math.abs(game.renderTelemetry[1].shudderX), 3);
});

// =========================================================================
// Group 10: Determinism, sim.checksum invariance, and snapshot rejoin
// =========================================================================
test('Group 10: M3 presentation hooks never mutate sim.checksum and snapshot/footworkHint rejoin matches across states', () => {
  const drawnIds = runtime(['sim']).sim.CH.map(c => c.id);
  const FF1 = runtime(['sim']);
  const FF2 = runtime(['sim', 'cels', 'emissions', 'stance', ...drawnIds.flatMap(id => [id + '-frames', id]), 'anim', 'fx'], {
    document: { createElement: () => makeMockCanvas() }
  });
  FF2.wizMeta = makeWizMetaFixture();

  const { B } = FF1.sim;
  const wizCh = FF1.sim.CH.findIndex(c => c.id === 'wiz');
  const rexCh = FF1.sim.CH.findIndex(c => c.id === 'rex');

  const S1 = FF1.sim.newMatch(wizCh, rexCh, 1);
  const S2 = FF2.sim.newMatch(wizCh, rexCh, 1);
  S1.phase = S2.phase = 'fight';
  const actors = [FF2.anim.makeActor(wizCh), FF2.anim.makeActor(rexCh)];

  const script = (t) => {
    if (t < 30) return [B.R, 0];
    if (t < 45) return [0, 0];
    if (t < 75) return [B.L, 0];
    if (t === 80) return [B.U, 0];
    if (t === 150) return [B.P, 0];
    if (t === 168) return [B.K, 0];
    if (t >= 200 && t < 220) return [B.R, B.L];
    return [0, 0];
  };

  for (let t = 0; t < 240; t++) {
    const [a, b] = script(t);
    FF1.sim.step(S1, a, b);
    FF2.sim.step(S2, a, b);
    for (let i = 0; i < 2; i++) FF2.anim.advance(actors[i], S2.f[i], S2);
    for (const ev of S2.ev) FF2.fx.onEvent(ev, S2, actors);
    S2.ev.length = 0;
    FF2.fx.update(S2, actors);

    assert.equal(FF2.sim.checksum(S2), FF1.sim.checksum(S1), `Checksum diverged at frame ${t}`);

    // Snapshot rejoin check at walk, stop, jump, land, and attack frames
    if ([15, 33, 81, 131, 154, 175].includes(t)) {
      const snap = FF2.sim.snapshot(S2);
      const hint0 = JSON.parse(JSON.stringify(FF2.anim.footworkHint(actors[0])));
      const dustBefore = FF2.fx.getDustCount();
      const restored = FF2.anim.makeActor(wizCh);
      FF2.anim.advance(restored, snap.f[0], snap, hint0);
      assert.deepEqual(restored.pose, actors[0].pose, `Pose mismatch on rejoin at t=${t}`);
      assert.deepEqual(restored.head, actors[0].head, `Head mismatch on rejoin at t=${t}`);
      assert.deepEqual(restored.hip, actors[0].hip, `Hip mismatch on rejoin at t=${t}`);
      assert.deepEqual(restored.butt, actors[0].butt, `Butt mismatch on rejoin at t=${t}`);
      assert.equal(restored.landTick, actors[0].landTick, `landTick mismatch on rejoin at t=${t}`);
      // Restoring silently emits zero dust particles
      assert.equal(FF2.fx.getDustCount(), dustBefore);
    }
  }
});

// =========================================================================
// Compiled 4-archetype template helper (uses real tools/pack-fighter.js)
// =========================================================================
function compileTemplateFighterMeta(t, id, archetype) {
  const tmpDir = fs.mkdtempSync(join(os.tmpdir(), `ff-m3-${archetype}-`));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const tplRoot = join(__dirname, '../art/templates', archetype);
  const archMeta = JSON.parse(readFileSync(join(tplRoot, 'archetype.json'), 'utf8'));
  const coveredMoves = ['walk', 'walk-stop', 'guard', 'jump', 'jab', 'kick'];
  const artDir = join(tmpDir, 'art', id);
  const outDir = join(tmpDir, 'out');

  fs.mkdirSync(artDir, { recursive: true });
  fs.writeFileSync(join(artDir, 'fighter.json'), JSON.stringify({
    schemaVersion: 1,
    id,
    archetype,
    scale: archMeta.canonicalScale || archMeta.baseScale || 1.4,
    density: 1,
    pixelsPerUnit: 1,
    strideLength: archMeta.strideLength,
    atlasReady: ['webp', 'astc', 'ktx2'],
    coveredMoves,
    legacySheets: null
  }, null, 2));

  for (const move of coveredMoves) {
    const srcMoveDir = join(tplRoot, move);
    const tpl = JSON.parse(readFileSync(join(srcMoveDir, 'template.json'), 'utf8'));
    const dstMoveDir = join(artDir, 'frames', move);
    fs.mkdirSync(dstMoveDir, { recursive: true });
    for (const p of tpl.poses) {
      fs.copyFileSync(join(srcMoveDir, p.file), join(dstMoveDir, p.file));
    }
    const moveJson = {
      schemaVersion: 1,
      fighter: id,
      archetype,
      move,
      format: 'png-frames',
      atlasReady: ['webp', 'astc', 'ktx2'],
      strideLength: tpl.strideLength,
      cycleTicks: tpl.cycleTicks,
      poses: tpl.poses.map(p => ({
        id: p.id,
        file: p.file,
        celNumber: p.celNumber,
        width: tpl.canvas.width,
        height: tpl.canvas.height,
        pivot: p.pivot,
        dx: 0,
        lift: p.lift ?? 0,
        footPlant: p.footPlant,
        anchors: p.anchors,
        smear: p.smear
      })),
      timeline: tpl.timeline,
      boxes: tpl.boxes
    };
    fs.writeFileSync(join(dstMoveDir, 'move.json'), JSON.stringify(moveJson, null, 2));
  }

  const packed = pack(id, { rootDir: tmpDir, artDir, outDir, allowPartial: false });
  const framesCode = readFileSync(join(outDir, id + '-frames.js'), 'utf8');
  return {
    id,
    archetype,
    strideLength: archMeta.strideLength,
    framesCode,
    meta: packed.meta
  };
}

const ARCHETYPE_FIXTURES = [
  ['bee', 'agile'],
  ['pep', 'standard'],
  ['hip', 'heavy'],
  ['wiz', 'quirky']
];

// =========================================================================
// Group 11: Real compiled 4-archetype walk-stop <= 4u drift across all phases
// =========================================================================
test('Group 11: compiled 4-archetype walk-stop keeps planted-sole drift <= 4u across held=1..strideLength, both facings, fwd/back, and stalled=5 -> idle', (t) => {
  for (const [id, archetype] of ARCHETYPE_FIXTURES) {
    const compiled = compileTemplateFighterMeta(t, id, archetype);
    const FF = runtime([
      'sim', 'cels', 'emissions', 'stance',
      { code: compiled.framesCode, filename: `${id}-compiled-frames.js` },
      id, 'rex-frames', 'rex', 'anim'
    ]);
    const { sim, anim } = FF;
    const { B, CH } = sim;
    const ch = CH.findIndex(c => c.id === id);
    const rexCh = CH.findIndex(c => c.id === 'rex');
    const meta = compiled.meta;
    const stride = meta.strideLength;
    const gRear = meta.guardAnchors.rearX;
    const gLead = meta.guardAnchors.leadX;
    const walkPoseByCel = new Map(meta.moves.walk.poses.map(p => [p.cel, p]));
    const stopAnchorByCel = new Map(meta.moves['walk-stop'].walkStop.map(p => [p.cel, p]));

    const solesForPose = (f, pose) => {
      if (pose.clip === 'walk') {
        const wp = walkPoseByCel.get(Math.abs(pose.number));
        const sign = wp.flip ? -1 : 1;
        const locals = wp.footPlant.planted === 'both'
          ? [wp.footPlant.rearX ?? wp.footPlant.anchorX, wp.footPlant.leadX ?? wp.footPlant.anchorX]
          : [wp.footPlant.planted === 'lead'
              ? (wp.footPlant.leadX ?? wp.footPlant.anchorX)
              : (wp.footPlant.rearX ?? wp.footPlant.anchorX)];
        return {
          planted: wp.footPlant.planted,
          walkSoleX: f.x + f.f * (pose.dx + sign * wp.footPlant.anchorX),
          soles: locals.filter(v => v != null).map(lx => f.x + f.f * (pose.dx + sign * lx)),
          rearX: locals[0] != null && wp.footPlant.planted !== 'lead' ? f.x + f.f * (pose.dx + sign * locals[0]) : null,
          leadX: wp.footPlant.planted === 'lead'
            ? f.x + f.f * (pose.dx + sign * locals[0])
            : (locals[1] != null ? f.x + f.f * (pose.dx + sign * locals[1]) : null)
        };
      }
      if (pose.clip === 'walkStop') {
        const sa = stopAnchorByCel.get(Math.abs(pose.number));
        const rearX = sa.rearX != null ? f.x + f.f * (pose.dx + sa.rearX) : null;
        const leadX = sa.leadX != null ? f.x + f.f * (pose.dx + sa.leadX) : null;
        return {
          planted: sa.foot,
          soles: [rearX, leadX].filter(v => v != null),
          rearX,
          leadX
        };
      }
      assert.equal(pose.clip, 'guard');
      const rearX = f.x + f.f * (pose.dx + gRear);
      const leadX = f.x + f.f * (pose.dx + gLead);
      return { planted: 'both', soles: [rearX, leadX], rearX, leadX };
    };

    for (const side of [0, 1]) {
      for (const dir of ['fwd', 'back']) {
        const input = side === 0 ? (dir === 'fwd' ? B.R : B.L) : (dir === 'fwd' ? B.L : B.R);
        for (let held = 1; held <= stride; held++) {
          const state = side === 0 ? sim.newMatch(ch, rexCh, 1) : sim.newMatch(rexCh, ch, 1);
          state.phase = 'fight';
          state.f[0].x = 420;
          state.f[1].x = 860;
          const f = state.f[side];
          const actor = anim.makeActor(ch);

          for (let i = 0; i < held; i++) {
            sim.step(state, side === 0 ? input : 0, side === 1 ? input : 0);
            anim.advance(actor, f, state);
          }

          const startInfo = solesForPose(f, actor.pose);
          const plantedSide = startInfo.planted;
          let prev = startInfo;

          for (let s = 0; s < 6; s++) {
            sim.step(state, 0, 0);
            anim.advance(actor, f, state);
            const curr = solesForPose(f, actor.pose);
            const minStepDrift = Math.min(
              ...curr.soles.flatMap(cx => prev.soles.map(px => Math.abs(cx - px)))
            );
            assert.ok(
              minStepDrift <= 4,
              `${archetype}(${id}) side=${side} ${dir} held=${held} s=${s} (${actor.pose.clip}:${actor.pose.number}) stepDrift=${minStepDrift.toFixed(3)} > 4`
            );

            if (s >= 1 && s <= 2) {
              const matchedCurr = plantedSide === 'lead' ? curr.leadX : curr.rearX;
              assert.ok(matchedCurr != null, `${archetype}(${id}) missing matched sole on catchPose`);
              const anchorDrift = Math.abs(matchedCurr - startInfo.walkSoleX);
              assert.ok(
                anchorDrift <= 4,
                `${archetype}(${id}) side=${side} ${dir} held=${held} s=${s} stage1 drift=${anchorDrift.toFixed(3)} > 4`
              );
            } else if (s >= 3) {
              const currTransfer = plantedSide === 'lead' ? curr.rearX : curr.leadX;
              const prevTransfer = plantedSide === 'lead' ? prev.rearX : prev.leadX;
              assert.ok(currTransfer != null && prevTransfer != null);
              const transferDrift = Math.abs(currTransfer - prevTransfer);
              assert.ok(
                transferDrift <= 4,
                `${archetype}(${id}) side=${side} ${dir} held=${held} s=${s} stage2/idle drift=${transferDrift.toFixed(3)} > 4`
              );
            }
            prev = curr;
          }
          assert.equal(f.st, 'idle');
          assert.equal(actor.pose.clip, 'guard');
        }
      }
    }
  }
});

// =========================================================================
// Group 12: Compiled 4-archetype jab/kick hits — 1-frame smear & hitstop contact invariance
// =========================================================================
test('Group 12: compiled 4-archetype jab (gap=85) and kick (gap=95) emit strictly 1 pre-contact smear and freeze cleanly on non-smear contact pose during hitstop', (t) => {
  for (const [id, archetype] of ARCHETYPE_FIXTURES) {
    const compiled = compileTemplateFighterMeta(t, id, archetype);
    const FF = runtime([
      'sim', 'cels', 'emissions', 'stance',
      { code: compiled.framesCode, filename: `${id}-compiled-frames.js` },
      id, 'rex-frames', 'rex', 'anim'
    ]);
    const { sim, anim } = FF;
    const { B, CH } = sim;
    const ch = CH.findIndex(c => c.id === id);
    const rexCh = CH.findIndex(c => c.id === 'rex');

    for (const spec of [
      { mv: 'jab', btn: B.P, gap: 85, smearT: 3, contactT: 4, steps: 20 },
      { mv: 'kick', btn: B.K, gap: 95, smearT: 7, contactT: 8, steps: 36 }
    ]) {
      const state = sim.newMatch(ch, rexCh, 1);
      state.phase = 'fight';
      state.f[0].x = 500;
      state.f[1].x = 500 + spec.gap;
      const actor = anim.makeActor(ch);
      const trace = [];
      let prevStop = 0;

      for (let i = 0; i < spec.steps; i++) {
        sim.step(state, i === 0 ? spec.btn : 0, 0);
        anim.advance(actor, state.f[0], state);
        trace.push({
          i,
          t: state.f[0].t,
          st: state.f[0].st,
          mv: state.f[0].mv,
          stop: state.stop,
          prevStop,
          clip: actor.pose.clip,
          num: actor.pose.number,
          actorSmear: actor.smear,
          poseSmear: actor.pose.smear
        });
        prevStop = state.stop;
      }

      const smears = trace.filter(r => r.actorSmear === true);
      assert.equal(smears.length, 1, `${archetype}(${id}) ${spec.mv} smearCount=${smears.length}, expected 1`);
      assert.equal(smears[0].t, spec.smearT, `${archetype}(${id}) ${spec.mv} smear at t=${smears[0].t}, expected ${spec.smearT}`);

      const hitstopFrames = trace.filter(r => r.stop > 0 || (r.prevStop > 0 && r.stop === 0));
      assert.ok(hitstopFrames.length >= 4, `${archetype}(${id}) ${spec.mv} expected hitstop frames on gap=${spec.gap}`);
      const firstHitstopPose = `${hitstopFrames[0].clip}:${hitstopFrames[0].num}`;
      for (const row of hitstopFrames) {
        assert.equal(row.t, spec.contactT);
        assert.equal(row.actorSmear, false, `${archetype}(${id}) ${spec.mv} smear=true during hitstop stop=${row.stop} prevStop=${row.prevStop}`);
        assert.equal(row.poseSmear, undefined, `${archetype}(${id}) ${spec.mv} pose.smear defined during hitstop`);
        assert.equal(`${row.clip}:${row.num}`, firstHitstopPose, `${archetype}(${id}) ${spec.mv} pose changed mid-hitstop`);
      }
    }
  }
});

// =========================================================================
// Group 13: Defensive hitstop smear guard on mutated FF.wizMeta & FF.rexMeta
// =========================================================================
test('Group 13: hitstop smear guard in stance.js and cels.js skips smear at tick=4 and freezes on non-smear contact pose', () => {
  // 1. stance.js path: mutated FF.wizMeta with smear placed on tick=4 (hit tick)
  const wizMeta = makeWizMetaFixture();
  wizMeta.moves.jab.timeline = [
    { tick: 0, duration: 2, pose: 'jab_ant', cel: 1, dx: 0, phase: 'anticipation' },
    { tick: 2, duration: 2, pose: 'jab_snap', cel: 2, dx: 2, phase: 'transition_snap' },
    { tick: 4, duration: 1, pose: 'jab_smear', cel: 3, dx: 4, phase: 'smear' },
    { tick: 5, duration: 3, pose: 'jab_contact', cel: 4, dx: 6, phase: 'contact' },
    { tick: 8, duration: 3, pose: 'jab_follow', cel: 5, dx: 4, phase: 'follow_through' },
    { tick: 11, duration: 4, pose: 'jab_rec', cel: 1, dx: 0, phase: 'recovery' }
  ];
  const FFw = runtime(['sim', 'cels', 'emissions', 'stance', 'wiz-frames', 'wiz', 'rex-frames', 'rex', 'anim']);
  FFw.wizMeta = wizMeta;
  const wizCh = FFw.sim.CH.findIndex(c => c.id === 'wiz');
  const rexChW = FFw.sim.CH.findIndex(c => c.id === 'rex');

  // Whiff still renders smear at t=4
  const wizWhiff = FFw.sim.newMatch(wizCh, rexChW, 1);
  wizWhiff.phase = 'fight';
  wizWhiff.f[0].x = 300;
  wizWhiff.f[1].x = 1000;
  const wizWhiffActor = FFw.anim.makeActor(wizCh);
  let wizWhiffSmears = 0;
  for (let i = 0; i < 10; i++) {
    FFw.sim.step(wizWhiff, i === 0 ? FFw.sim.B.P : 0, 0);
    FFw.anim.advance(wizWhiffActor, wizWhiff.f[0], wizWhiff);
    if (wizWhiff.f[0].t === 4) {
      assert.equal(wizWhiffActor.smear, true);
      assert.equal(wizWhiffActor.pose.number, 3);
    }
    if (wizWhiffActor.smear) wizWhiffSmears++;
  }
  assert.equal(wizWhiffSmears, 1);

  // Hit at t=4 freezes on contact pose (cel 4) with smear === false across all stop > 0 and stop 1->0 frames
  const wizHit = FFw.sim.newMatch(wizCh, rexChW, 1);
  wizHit.phase = 'fight';
  wizHit.f[0].x = 500;
  wizHit.f[1].x = 585;
  const wizHitActor = FFw.anim.makeActor(wizCh);
  const wizStopTrace = [];
  let wizPrevStop = 0;
  for (let i = 0; i < 15; i++) {
    FFw.sim.step(wizHit, i === 0 ? FFw.sim.B.P : 0, 0);
    FFw.anim.advance(wizHitActor, wizHit.f[0], wizHit);
    if (wizHit.stop > 0 || (wizPrevStop > 0 && wizHit.stop === 0)) {
      wizStopTrace.push({
        stop: wizHit.stop,
        prevStop: wizPrevStop,
        num: wizHitActor.pose.number,
        actorSmear: wizHitActor.smear,
        poseSmear: wizHitActor.pose.smear
      });
      if (wizHit.stop > 0) {
        const tp = FFw.anim.targetPose(wizHit.f[0], wizHit);
        assert.equal(tp.number, 4);
        assert.equal(tp.smear, undefined);
      }
      const rejoined = FFw.anim.makeActor(wizCh);
      FFw.anim.advance(rejoined, wizHit.f[0], wizHit, FFw.anim.footworkHint(wizHitActor));
      assert.equal(rejoined.pose.number, 4);
      assert.equal(rejoined.smear, false);
    }
    wizPrevStop = wizHit.stop;
  }
  assert.equal(wizStopTrace.length, 5);
  for (const row of wizStopTrace) {
    assert.equal(row.num, 4);
    assert.equal(row.actorSmear, false);
    assert.equal(row.poseSmear, undefined);
  }

  // 2. cels.js Orig-5 wrapper path: mutated FF.rexMeta with smear placed on tick=4 (hit tick)
  const FFr = runtime(['sim', 'cels', 'rex-frames', 'rex', 'vip-frames', 'vip', 'anim']);
  FFr.rexFrames.jab.push([0, 0, 100, 180, 50, 180]);
  const rexSmearCel = FFr.rexFrames.jab.length;
  FFr.rexMeta = {
    moves: {
      jab: {
        clip: 'jab',
        poses: [{ id: 'jab_smear', cel: rexSmearCel, smear: true }],
        timeline: [{ tick: 4, duration: 1, pose: 'jab_smear', cel: rexSmearCel, phase: 'smear' }]
      }
    }
  };
  const rexCh = FFr.sim.CH.findIndex(c => c.id === 'rex');
  const vipCh = FFr.sim.CH.findIndex(c => c.id === 'vip');

  // Whiff at t=4 renders injected smear
  const rexWhiff = FFr.sim.newMatch(rexCh, vipCh, 1);
  rexWhiff.phase = 'fight';
  rexWhiff.f[0].x = 300;
  rexWhiff.f[1].x = 1000;
  const rexWhiffActor = FFr.anim.makeActor(rexCh);
  for (let i = 0; i < 8; i++) {
    FFr.sim.step(rexWhiff, i === 0 ? FFr.sim.B.P : 0, 0);
    FFr.anim.advance(rexWhiffActor, rexWhiff.f[0], rexWhiff);
    if (rexWhiff.f[0].t === 4) {
      assert.equal(rexWhiffActor.smear, true);
      assert.equal(rexWhiffActor.pose.number, rexSmearCel);
    }
  }

  // Hit at t=4 falls back to non-smear contact pose across all stop > 0 and stop 1->0 frames
  const rexHit = FFr.sim.newMatch(rexCh, vipCh, 1);
  rexHit.phase = 'fight';
  rexHit.f[0].x = 500;
  rexHit.f[1].x = 585;
  const rexHitActor = FFr.anim.makeActor(rexCh);
  const rexStopTrace = [];
  let rexPrevStop = 0;
  for (let i = 0; i < 15; i++) {
    FFr.sim.step(rexHit, i === 0 ? FFr.sim.B.P : 0, 0);
    FFr.anim.advance(rexHitActor, rexHit.f[0], rexHit);
    if (rexHit.stop > 0 || (rexPrevStop > 0 && rexHit.stop === 0)) {
      rexStopTrace.push({
        stop: rexHit.stop,
        prevStop: rexPrevStop,
        clip: rexHitActor.pose.clip,
        num: rexHitActor.pose.number,
        actorSmear: rexHitActor.smear,
        poseSmear: rexHitActor.pose.smear
      });
      if (rexHit.stop > 0) {
        const tp = FFr.anim.targetPose(rexHit.f[0], rexHit);
        assert.equal(tp.smear, undefined);
        assert.notEqual(tp.number, rexSmearCel);
      }
    }
    rexPrevStop = rexHit.stop;
  }
  assert.equal(rexStopTrace.length, 5);
  const rexBasePose = `${rexStopTrace[0].clip}:${rexStopTrace[0].num}`;
  for (const row of rexStopTrace) {
    assert.equal(row.actorSmear, false);
    assert.equal(row.poseSmear, undefined);
    assert.notEqual(row.num, rexSmearCel);
    assert.equal(`${row.clip}:${row.num}`, rexBasePose);
  }
});
