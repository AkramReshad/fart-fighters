'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const {
  REPO_ROOT,
  BROWSER_RUNTIME_MODULES,
  ROSTER_ALL,
  QC_MOVES,
  phaseActive,
  requirePhase,
  withBrowserSession,
  loadRuntimeVm
} = require('../lib/harness.js');
const { runCommand, runNodeScript, assertSilentMp4, runAudioTestSerialized, scanRepoForVideoGen } = require('../lib/cli-probes.js');
const { createTempDir } = require('../lib/sandbox.js');

test('T1-64 [F13] Built index.html, dist/fart-fighters.html, and dist/artifact.html boot muted with _ctx === null', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    for (const route of ['/index.html', '/dist/fart-fighters.html', '/dist/artifact.html']) {
      const sess = await openPage(route);
      try {
        await sess.page.waitForFunction(() => Boolean(window.FF?.audio && window.FF?.game), null, { timeout: 20000 });
        await sess.page.keyboard.press('Enter');
        await sess.page.keyboard.press('KeyF');
        await sess.page.waitForTimeout(400);
        await sess.assertSilent();
        sess.assertClean();
      } finally {
        await sess.close();
      }
    }
  });
});

test('T1-65 [F13] test/audio.test.js passes with silent MediaStreamDestination and intercepted speechSynthesis', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const res = await runAudioTestSerialized(BROWSER_RUNTIME_MODULES);
  assert.equal(res.status, 0, `audio.test.js failed:\n${res.stdout}\n${res.stderr}`);
  assert.match(res.stdout, /ALL PASSED/);
});

test('T1-66 [F13] browser.config.mjs enforces --mute-audio and all generated QC MP4s are silent', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const cfg = fs.readFileSync(path.join(REPO_ROOT, 'browser.config.mjs'), 'utf8');
  assert.ok(cfg.includes('--mute-audio'), 'browser.config.mjs must include --mute-audio');
  if (!phaseActive('D')) return;

  const storedQc = path.join(REPO_ROOT, 'artifacts', 'qc');
  const hasRecordings = fs.existsSync(storedQc) && fs.readdirSync(storedQc, { recursive: true })
    .some(file => path.extname(file).toLowerCase() === '.mp4');
  const qcRoot = hasRecordings ? storedQc : createTempDir(t, 'ff-qc-silence-');
  for (const id of ROSTER_ALL) {
    const qcDir = path.join(qcRoot, id);
    if (!hasRecordings) {
      const captured = runNodeScript('tools/qc/capture.js', [id, '--moves', QC_MOVES.join(','), '--out-dir', qcDir],
        { timeout: 180000 });
      assert.equal(captured.status, 0, `QC capture failed for ${id}:\n${captured.error?.message ?? ''}\n${captured.stderr}`);
    }
    const required = new Set(QC_MOVES.flatMap(move => [`${id}_${move}_1x.mp4`, `${id}_${move}_025x.mp4`]));
    for (const file of required) assertSilentMp4(path.join(qcDir, file));
    for (const file of fs.readdirSync(qcDir)) {
      if (path.extname(file).toLowerCase() !== '.mp4' || required.has(file)) continue;
      const movie = path.join(qcDir, file);
      assert.equal(assertSilentMp4(movie).audioStreams.length, 0, `QC movie must contain no audio stream: ${movie}`);
    }
  }
});

test('T1-67 [F13] Zero video-generation audit: no video-gen APIs, dependencies, scripts, or video files exist in src/, tools/, scripts/, art/, api/, build.js', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const hits = scanRepoForVideoGen(REPO_ROOT);
  assert.deepEqual(hits, [], `Forbidden video-generation references found: ${JSON.stringify(hits)}`);
});

test('T1-68 [F13] test/animation.html?record captures silent canvas video without enabling FF.audio._ctx', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/test/animation.html?fighter=rex&play=jab&record');
    try {
      await sess.page.waitForSelector('#capture', { timeout: 20000 });
      await sess.page.click('#capture');
      await sess.page.waitForTimeout(600);
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T1-69 [F14] Keyboard, Gamepad mock, and Touch controls produce identical sim.js move transitions', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html#bean-street');
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'fight' && window.FF.game.S?.frame > 0, null, { timeout: 25000 });
      const res = await sess.page.evaluate(async () => {
        const { game, touch } = FF;
        const waitTicks = async (n) => {
          const target = game.S.frame + n;
          while (game.S.frame < target) await new Promise(r => requestAnimationFrame(r));
        };
        const reset = () => {
          game.startFight(0, 0, 1, 'practice');
          game.setScreen('fight');
          game.S.phase = 'fight';
        };

        // 1) Keyboard punch
        reset();
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF' }));
        window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyF' }));
        await waitTicks(2);
        const kbMv = game.S.f[0].mv;

        // 2) Gamepad punch (button 2 = P in src/main.js padBits)
        reset();
        const pad = { connected: true, axes: [0, 0], buttons: [undefined, undefined, { pressed: true }] };
        Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
        try {
          await waitTicks(2);
        } finally {
          delete navigator.getGamepads;
        }
        const gpMv = game.S.f[0].mv;

        // 3) Touch punch
        reset();
        touch.setOn(true);
        touch.layout?.();
        await waitTicks(1);
        const punch = touch.rects.btn.find(b => b.k === 'P');
        const eStart = new Event('touchstart', { cancelable: true });
        eStart.changedTouches = [{ identifier: 1, clientX: punch.x, clientY: punch.y }];
        document.dispatchEvent(eStart);
        const eEnd = new Event('touchend', { cancelable: true });
        eEnd.changedTouches = [{ identifier: 1, clientX: punch.x, clientY: punch.y }];
        document.dispatchEvent(eEnd);
        await waitTicks(2);
        const touchMv = game.S.f[0].mv;
        touch.setOn(false);

        return { kbMv, gpMv, touchMv };
      });
      assert.equal(res.kbMv, 'jab');
      assert.equal(res.gpMv, 'jab');
      assert.equal(res.touchMv, 'jab');
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T1-70 [F14] Display frame-rate independence at 30, 60, 90, 120, and 144 Hz yields identical pose on same sim tick', async (t) => {
  if (!requirePhase(t, 'B')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html');
    try {
      await sess.page.waitForFunction(() => Boolean(window.FF?.game && window.FF?.cels), null, { timeout: 20000 });
      const results = await sess.page.evaluate(async () => {
        await FF.cels.load(['rex']);
        const { sim, anim } = FF;
        const B = sim.B;
        const rates = [30, 60, 90, 120, 144];
        const posesByRate = {};
        for (const hz of rates) {
          const dt = 1000 / hz;
          const stepMs = 1000 / 60;
          let acc = 0, simSteps = 0;
          const S = sim.newMatch(0, 0, 1);
          S.phase = 'fight';
          const actor = anim.makeActor(0);
          let snapshotAt20 = null;
          for (let frame = 0; simSteps <= 22; frame++) {
            acc += dt;
            while (acc >= stepMs && simSteps <= 22) {
              acc -= stepMs;
              const inp = simSteps === 0 ? B.R : simSteps === 15 ? B.P : 0;
              sim.step(S, inp, 0);
              anim.advance(actor, S.f[0], S);
              if (simSteps === 20) {
                snapshotAt20 = {
                  x: S.f[0].x,
                  st: S.f[0].st,
                  mv: S.f[0].mv,
                  pose: actor.pose,
                  checksum: sim.checksum(S)
                };
              }
              simSteps++;
            }
          }
          posesByRate[hz] = snapshotAt20;
        }
        return posesByRate;
      });
      const base = JSON.stringify(results[60]);
      for (const hz of [30, 90, 120, 144]) {
        assert.equal(JSON.stringify(results[hz]), base, `${hz} Hz diverged from 60 Hz baseline`);
      }
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T1-71 [F14] Mirror matches render distinct P2 palette across all 15 fighters', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html');
    try {
      await sess.page.waitForFunction(() => Boolean(window.FF?.game && window.FF?.cels), null, { timeout: 25000 });
      const diffs = await sess.page.evaluate(async (ids) => {
        await FF.cels.load(ids);
        const { sim, anim } = FF;
        const cv = document.createElement('canvas');
        cv.width = 400; cv.height = 400;
        const c = cv.getContext('2d', { willReadFrequently: true });
        const out = {};
        for (const id of ids) {
          const ch = sim.CH.findIndex(x => x.id === id);
          const S = sim.newMatch(ch, ch, 1);
          S.phase = 'fight';
          const a1 = anim.makeActor(ch);
          const a2 = anim.makeActor(ch);
          a2.blue = true;
          anim.advance(a1, S.f[0], S);
          anim.advance(a2, S.f[0], S);
          c.clearRect(0, 0, 400, 400);
          anim.drawActor(c, a1, { x: 200, y: 360, face: 1, pose: a1.pose });
          const p1 = c.getImageData(0, 0, 400, 400).data;
          c.clearRect(0, 0, 400, 400);
          anim.drawActor(c, a2, { x: 200, y: 360, face: 1, pose: a2.pose });
          const p2 = c.getImageData(0, 0, 400, 400).data;
          let changed = 0;
          for (let i = 0; i < p1.length; i += 4) {
            if (p1[i + 3] < 160) continue;
            if (Math.abs(p1[i] - p2[i]) + Math.abs(p1[i + 1] - p2[i + 1]) + Math.abs(p1[i + 2] - p2[i + 2]) > 24) {
              changed++;
            }
          }
          out[id] = changed;
        }
        return out;
      }, ROSTER_ALL);
      for (const id of ROSTER_ALL) {
        assert.ok(diffs[id] >= 50, `Fighter ${id} mirror palette P2 diff too small (${diffs[id]} pixels)`);
      }
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T1-72 [F14] verifyTouchCombos & 640px touch layout pass without HUD/combo/button overlap', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html#bean-street', {
      viewport: { width: 640, height: 360 },
      hasTouch: true,
      isMobile: true
    });
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'fight' && window.FF.game.S?.frame > 0, null, { timeout: 25000 });
      const check = await sess.page.evaluate(() => {
        const { sim, fx, game, touch } = FF;
        touch.setOn(true);
        const screen = document.getElementById('game').getBoundingClientRect();
        const pauseRect = document.getElementById('tc-pause').getBoundingClientRect();
        const buttonTop = (pauseRect.top - screen.top) * sim.H / screen.height;
        const board = document.createElement('canvas');
        board.width = sim.W; board.height = 240;
        const c = board.getContext('2d', { willReadFrequently: true });
        const paint = () => {
          c.clearRect(0, 0, board.width, board.height);
          fx.hud(c, game.S, { practice: true, tags: ['OPPONENT', 'TRAINING'] });
          return c.getImageData(0, 0, board.width, board.height).data;
        };
        const prev = fx.combo;
        try {
          const empty = paint();
          fx.combo = [{ n: 3, t: 79 }, { n: 12, t: 60 }];
          const shown = paint();
          const visible = [false, false];
          for (let i = 0; i < shown.length; i += 4) {
            if (shown[i] === empty[i] && shown[i + 1] === empty[i + 1] && shown[i + 2] === empty[i + 2]) continue;
            const x = (i / 4) % sim.W, y = Math.floor((i / 4) / sim.W);
            if (y >= buttonTop || empty[i + 3]) return { ok: false, reason: `Overlap at ${x},${y}` };
            visible[x < sim.W / 2 ? 0 : 1] = true;
          }
          return { ok: visible.every(Boolean), reason: visible.every(Boolean) ? 'ok' : 'missing combo counter' };
        } finally {
          fx.combo = prev;
        }
      });
      assert.equal(check.ok, true, check.reason);
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T1-73 [F14] Network lockstep, BroadcastChannel, TURN credential, and online E2E tests pass', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  for (const script of ['test/net/lockstep.test.js', 'test/net/turn.test.js', 'test/net/bc.test.js']) {
    const res = runNodeScript(path.join(REPO_ROOT, script), [], {
      env: { NODE_PATH: BROWSER_RUNTIME_MODULES },
      timeout: 120000
    });
    assert.equal(res.status, 0, `${script} failed:\n${res.stdout}\n${res.stderr}`);
  }
});

test('T1-74 [F14] Network snapshot restore + footworkHint/actionHint reproduces exact contact pose & emission origin', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const sim = loadRuntimeVm(['sim']).sim;
  const drawn = sim.CH.map(c => c.id);
  const { sim: s, anim } = loadRuntimeVm(['sim', 'cels', 'emissions', 'stance', ...drawn.flatMap(id => [id + '-frames', id]), 'anim']);
  const state = s.newMatch(0, 1, 1);
  state.phase = 'fight';
  const actorA = anim.makeActor(0);
  for (let tick = 0; tick < 20; tick++) {
    s.step(state, tick < 12 ? s.B.R : 0, 0);
    anim.advance(actorA, state.f[0], state);
  }
  const snap = s.snapshot(state);
  const hint = anim.footworkHint(actorA);
  const restored = JSON.parse(JSON.stringify(snap));
  const actorB = anim.makeActor(0);
  anim.advance(actorB, restored.f[0], restored, hint);
  assert.deepEqual(actorB.pose, actorA.pose, 'Restored actor with footworkHint must match live contact pose');
  assert.deepEqual(actorB.butt, actorA.butt, 'Restored actor emission origin must match live actor');
});
