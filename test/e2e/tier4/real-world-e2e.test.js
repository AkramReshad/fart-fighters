'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const {
  REPO_ROOT,
  BROWSER_RUNTIME_MODULES,
  ROSTER_ALL,
  requirePhase,
  withBrowserSession,
  assertPageSilent
} = require('../lib/harness.js');
const { cloneRepoSandbox, sha256File, writeSyntheticFighterPng } = require('../lib/sandbox.js');
const { runCommand, runNodeScript, assertSilentMp4, runAudioTestSerialized } = require('../lib/cli-probes.js');
const { readPng, encodePng } = require('../../../tools/png.js');

test('T4-01 Full 15-Fighter Build & Smoke Boot in silent headless Chromium', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const sandbox = cloneRepoSandbox(t, { fullSrc: true, fighters: ROSTER_ALL });
  assert.equal(runNodeScript(path.join(sandbox, 'tools', 'pack-lineup.js'), [], { cwd: sandbox }).status, 0);
  assert.equal(runNodeScript(path.join(sandbox, 'build.js'), [], { cwd: sandbox }).status, 0);

  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/index.html#bean-street');
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'fight' && window.FF.game.S?.frame > 2, null, { timeout: 25000 });
      const nonBlank = await sess.page.evaluate(() => {
        const cv = document.getElementById('game');
        const c = cv.getContext('2d');
        const d = c.getImageData(0, 0, Math.min(200, cv.width), Math.min(200, cv.height)).data;
        return d.some(v => v !== 0);
      });
      assert.equal(nonBlank, true, 'Game canvas must render non-blank pixels');
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  }, { rootDir: sandbox });
});

test('T4-02 Real Match Exchange — Newer vs Orig-5 (wiz vs rex) with smears, dust, squash/stretch, shudder', async (t) => {
  if (!requirePhase(t, 'D')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html');
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'title' && window.FF.cels.get('lineup')?.ready, null, { timeout: 25000 });
      const outcome = await sess.page.evaluate(async () => {
        const { game, sim, cels, fx } = FF;
        const readDust = () => fx.getDustCount?.() ?? game.renderTelemetry?.dustCount;
        const origUpdate = fx.update;
        const wiz = sim.CH.findIndex(c => c.id === 'wiz');
        await cels.load(['wiz', 'rex']);
        game.startFight(wiz, 0, 1, 'practice');
        game.setScreen('fight');
        game.S.phase = 'fight';
        game.S.f[0].mt = 100;
        // Start close enough so 14 ticks of walking enters strike range for jab->jab2->kick hitstop
        game.S.f[0].x = 530;
        game.S.f[1].x = 650;
        const dustStart = readDust();
        const holdFrames = async (key, frames, deadlineMs = 3000) => {
          const deadline = performance.now() + deadlineMs;
          game.keys.add(key);
          const target = game.S.frame + frames;
          while (game.S.frame < target && performance.now() < deadline) {
            await new Promise(r => requestAnimationFrame(r));
          }
          game.keys.delete(key);
        };
        const waitUntil = async (pred, deadlineMs = 3000) => {
          const deadline = performance.now() + deadlineMs;
          while (performance.now() < deadline && !pred()) {
            await new Promise(r => requestAnimationFrame(r));
          }
          return pred();
        };
        let sawSmear = false, sawTakeoff = false, sawLandingSquash = false, sawShudder = false;
        let airSeen = false;
        fx.update = (state, actorList) => {
          origUpdate(state, actorList);
          if (state !== game.S) return;
          const p0 = game.renderTelemetry?.fighters?.[0] ?? game.renderTelemetry?.[0] ?? game.juice?.[0];
          const p1 = game.renderTelemetry?.fighters?.[1] ?? game.renderTelemetry?.[1] ?? game.juice?.[1];
          if (state.f[0].st === 'jump') airSeen = true;
          if (p0?.smear) sawSmear = true;
          if (p0?.sy > 1.04) sawTakeoff = true;
          if (airSeen && state.f[0].y >= sim.GY && p0?.sy < 0.96) sawLandingSquash = true;
          if (state.stop > 0 && state.sf < 0 && Math.abs(p1?.shudderX ?? p1?.shudder ?? p1?.shakeX ?? 0) === 3) {
            sawShudder = true;
          }
        };
        try {
          // 1. Walk forward into strike range
          await holdFrames('KeyD', 14);

          // 2. Execute jab -> jab2 -> kick with clean key releases between presses
          game.keys.add('KeyF');
          await waitUntil(() => game.S.f[0].mv === 'jab' || game.S.f[0].st !== 'walk');
          game.keys.delete('KeyF');
          const jabReleaseFrame = game.S.frame;
          await waitUntil(() => game.S.frame > jabReleaseFrame && ((game.S.f[0].mv === 'jab' && game.S.f[0].hc === 1 && game.S.stop === 0) || game.S.f[0].st === 'idle'));

          game.keys.add('KeyF');
          await waitUntil(() => game.S.f[0].mv === 'jab2' || game.S.f[0].st !== 'atk');
          game.keys.delete('KeyF');
          const jab2ReleaseFrame = game.S.frame;
          await waitUntil(() => game.S.frame > jab2ReleaseFrame && ((game.S.f[0].mv === 'jab2' && game.S.f[0].hc === 1 && game.S.stop === 0) || game.S.f[0].st === 'idle'));

          game.keys.add('KeyG');
          await waitUntil(() => game.S.f[0].mv === 'kick' || game.S.f[0].st === 'idle');
          game.keys.delete('KeyG');

          // 3. Wait for kick recovery to complete (st === 'idle') before pressing KeyW
          await waitUntil(() => game.S.f[0].st === 'idle', 4000);

          // 4. Hold KeyW until jump takeoff registers, then release and wait through landing squash
          game.keys.add('KeyW');
          await waitUntil(() => game.S.f[0].st === 'jump' || airSeen, 1500);
          game.keys.delete('KeyW');
          await waitUntil(() => sawLandingSquash, 3000);

          // 5. Walk back briefly and release to exercise walk-stop settle/brake dust
          await waitUntil(() => game.S.f[0].st === 'idle', 1000);
          await holdFrames('KeyA', 6);
          const settleTarget = game.S.frame + 5;
          await waitUntil(() => game.S.frame >= settleTarget, 1000);
          const dustEnd = readDust();
          return {
            airSeen,
            sawSmear,
            sawTakeoff,
            sawLandingSquash,
            sawShudder,
            hasObservableDust: typeof dustStart === 'number' && typeof dustEnd === 'number',
            dustDelta: typeof dustStart === 'number' && typeof dustEnd === 'number' ? dustEnd - dustStart : -1
          };
        } finally {
          fx.update = origUpdate;
          for (const k of ['KeyD', 'KeyF', 'KeyG', 'KeyW', 'KeyA']) game.keys.delete(k);
        }
      });
      assert.equal(outcome.sawSmear, true, 'Expected smear cel in wiz vs rex exchange');
      assert.equal(outcome.sawTakeoff, true, 'Expected jump takeoff stretch in exchange');
      assert.equal(outcome.sawLandingSquash, true, 'Expected jump landing squash in exchange');
      assert.equal(outcome.sawShudder, true, 'Expected ±3px defender hitstop shudder in wiz vs rex exchange');
      assert.equal(outcome.hasObservableDust, true, 'Expected FF.fx.getDustCount() / FF.game.renderTelemetry.dustCount');
      assert.ok(outcome.dustDelta >= 1, `Expected dust puffs during walk/brake/jump, got delta=${outcome.dustDelta}`);
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T4-03 Real Match Exchange — Heavy vs Agile (mag vs bee) through KO and the victory screen', async (t) => {
  if (!requirePhase(t, 'D')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html');
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'title' && FF.cels.get('lineup').ready,
        null, { timeout: 25000 });
      const match = await sess.page.evaluate(async () => {
        const { cels, cpu, font, fx, game, sim } = FF;
        const mag = sim.CH.findIndex(fighter => fighter.id === 'mag');
        const bee = sim.CH.findIndex(fighter => fighter.id === 'bee');
        const keys = ['KeyA', 'KeyD', 'KeyW', 'KeyS', 'KeyF', 'KeyG', 'KeyH', 'KeyT'];
        function seeded(seed) {
          return () => {
            seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
            return seed / 2 ** 32;
          };
        }

        await cels.load(['mag', 'bee']);
        const player = cpu.create(2, seeded(11));
        const createCpu = cpu.create;
        cpu.create = () => createCpu(1, seeded(22));
        try {
          game.startFight(mag, bee, 1, 'cpu');
        } finally {
          cpu.create = createCpu;
        }

        const knockouts = [];
        const resultText = new Set();
        const drawText = font.draw;
        const onEvent = fx.onEvent;
        const raf = window.requestAnimationFrame;
        const pending = [];
        font.draw = (canvas, text, ...args) => {
          drawText(canvas, text, ...args);
          if (game.screen === 'result') resultText.add(text);
        };
        fx.onEvent = (event, state, actors) => {
          onEvent(event, state, actors);
          if (event.k === 'ko') knockouts.push({ round: state.round, type: event.how, winner: event.w, beeHp: state.f[1].hp });
        };
        window.requestAnimationFrame = callback => pending.push(callback);

        try {
          await new Promise(resolve => raf.call(window, resolve));
          let now = performance.now() + 500;
          function frame() {
            for (const callback of pending.splice(0)) callback(now);
            now += 1000 / 60;
          }
          frame(); // Clear the fractional time left by the browser clock.
          for (let refresh = 0; refresh < 4000 && game.screen !== 'result'; refresh++) {
            if (game.screen === 'fight') {
              const input = player(game.S, 0);
              keys.forEach((key, bit) => input & (1 << bit) ? game.keys.add(key) : game.keys.delete(key));
            }
            frame();
          }
          const { phase, frame: tick, win, wins } = game.S;
          return { screen: game.screen, phase, tick, win, wins, knockouts, resultText: [...resultText] };
        } finally {
          font.draw = drawText;
          fx.onEvent = onEvent;
          keys.forEach(key => game.keys.delete(key));
          window.requestAnimationFrame = raf;
          for (const callback of pending) raf.call(window, callback);
        }
      });
      assert.equal(match.screen, 'result', `Expected the built game to show its result, saw ${match.screen}/${match.phase} on tick ${match.tick}`);
      assert.equal(match.phase, 'over');
      assert.deepEqual(match.knockouts, [
        { round: 1, type: 'ko', winner: 0, beeHp: 0 },
        { round: 2, type: 'ko', winner: 0, beeHp: 0 }
      ]);
      assert.equal(match.win, 0, 'Magmo must win the match');
      assert.deepEqual(match.wins, [2, 0]);
      assert.ok(match.resultText.includes('YOU WIN!') && match.resultText.includes('MAGMO'),
        `Expected Magmo’s victory on the result screen, saw ${match.resultText.join(', ')}`);
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T4-04 Training Mode Player Workflow (index.html#bean-street)', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/index.html#bean-street');
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'fight' && window.FF.game.S?.frame > 0, null, { timeout: 25000 });
      await sess.page.keyboard.press('KeyF');
      await sess.page.waitForTimeout(100);
      await sess.page.keyboard.press('KeyG');
      await sess.page.waitForTimeout(100);
      await sess.page.keyboard.press('KeyQ');
      await sess.page.waitForFunction(() => FF.game.S.f[0].mt === 100, null, { timeout: 5000 });
      await sess.page.keyboard.press('KeyT');
      await sess.page.waitForTimeout(100);
      await sess.page.keyboard.press('KeyR');
      await sess.page.waitForFunction(() => FF.game.S.f[0].mt === 30, null, { timeout: 5000 });
      await sess.page.keyboard.press('KeyP');
      await sess.page.waitForFunction(() => FF.game.paused === true, null, { timeout: 5000 });
      await sess.page.keyboard.press('KeyS');
      await sess.page.keyboard.press('Enter');
      await sess.page.waitForFunction(() => FF.game.screen === 'title' && FF.cels.get('lineup')?.ready, null, { timeout: 15000 });
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T4-05 Full Authoring Pipeline Roundtrip in Sandbox (gen-templates -> gen-fighter -> register -> validate -> pack -> build)', async (t) => {
  if (!requirePhase(t, 'B')) return;
  const sandbox = cloneRepoSandbox(t, { fullSrc: true, fighters: ['wiz'], includeDesign: true, includeTest: true, includeFrames: false });
  assert.equal(runNodeScript(path.join(sandbox, 'tools', 'gen-templates.js'), [], { cwd: sandbox }).status, 0);
  const outGen = path.join(sandbox, 'out_gen');
  const man = runNodeScript(
    path.join(sandbox, 'tools', 'gen-fighter.js'),
    ['--fighter', 'wiz', '--moves', 'walk', '--mode', 'manifest', '--out', outGen],
    { cwd: sandbox }
  );
  assert.equal(man.status, 0, man.stderr);
  const raw = path.join(sandbox, 'wiz_raw.png');
  writeSyntheticFighterPng(raw, { width: 512, height: 512, footX: 256, soleY: 460 });
  assert.equal(runNodeScript(
    path.join(sandbox, 'tools', 'register-frame.js'),
    ['--fighter', 'wiz', '--move', 'walk', '--pose', 'walk_01', '--input', raw, '--allow-incomplete-move'],
    { cwd: sandbox }
  ).status, 0);
  assert.equal(runNodeScript(path.join(sandbox, 'tools', 'pack-fighter.js'), ['wiz'], { cwd: sandbox }).status, 0);
  assert.equal(runNodeScript(path.join(sandbox, 'build.js'), [], { cwd: sandbox }).status, 0);

  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/test/animation.html?fighter=wiz&draft&motion=jab');
    try {
      await sess.page.waitForFunction(
        () => /^(PASS|FAIL)/.test(document.querySelector('body > pre')?.innerText || ''),
        null,
        { timeout: 45000 }
      );
      const txt = await sess.page.locator('body > pre').innerText();
      assert.ok(txt.startsWith('PASS'), txt);
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  }, { rootDir: sandbox });
});

test('T4-06 Automated Visual QC + Pose Telemetry + Surgical Repair Loop End-to-End', (t) => {
  if (!requirePhase(t, 'C')) return;
  const sandbox = cloneRepoSandbox(t, {
    fighters: ['wiz'], fullSrc: true, includeTest: true, includeTemplates: true, includeDesign: true
  });
  const moveDir = path.join(sandbox, 'art', 'wiz', 'frames', 'walk');
  const h1 = sha256File(path.join(moveDir, '001.png'));
  const h2 = sha256File(path.join(moveDir, '002.png'));
  const h3 = sha256File(path.join(moveDir, '003.png'));

  const qcOut = path.join(sandbox, 'artifacts', 'qc', 'wiz');
  const repairedDir = path.join(sandbox, 'repaired');
  const { w, h, pixels } = readPng(path.join(moveDir, '002.png'));
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3]) pixels[i] = Math.min(255, pixels[i] + 2);
  }
  const replacement = path.join(repairedDir, 'walk', 'walk_02_t2.png');
  fs.mkdirSync(path.dirname(replacement), { recursive: true });
  fs.writeFileSync(replacement, encodePng(w, h, pixels));

  const verdictFile = path.join(sandbox, 'verdict.json');
  fs.writeFileSync(verdictFile, JSON.stringify({
    fighter: 'wiz', reference: 'vip', verdict: 'FAIL',
    scores: { foot_lock: 2, leg_alternation: 4, hip_head_arc: 4, volume_consistency: 4, silhouette_readability: 4, weight_vs_reference: 4 },
    flaggedTicks: [{ move: 'walk', tick: 2, pose: 'walk_02', issue: 'Ankle slip' }]
  }));
  const rep = runNodeScript(path.join(sandbox, 'tools', 'qc', 'repair-loop.js'),
    ['wiz', '--mode', 'manifest', '--verdict-file', verdictFile, '--repaired-dir', repairedDir, '--max-iters', '1'],
    { cwd: sandbox, timeout: 420000 });
  assert.equal(rep.status, 0, rep.stderr);
  assert.equal(sha256File(path.join(moveDir, '001.png')), h1);
  assert.notEqual(sha256File(path.join(moveDir, '002.png')), h2);
  assert.equal(sha256File(path.join(moveDir, '003.png')), h3);
  assertSilentMp4(path.join(qcOut, 'wiz_walk_fwd_1x.mp4'), { expectedFps: 60 });
  assertSilentMp4(path.join(qcOut, 'wiz_walk_fwd_025x.mp4'), { expectedFps: 15 });
  const telemetry = JSON.parse(fs.readFileSync(path.join(qcOut, 'pose_telemetry.json'), 'utf8'));
  assert.equal(telemetry.moves.walk_fwd.assertions.all_pass, true);
  const packet = JSON.parse(fs.readFileSync(path.join(qcOut, 'critic-manifest.json'), 'utf8'));
  assert.equal(packet.status, 'AWAITING_REVIEW');
  const reviewedClip = fs.realpathSync(path.join(qcOut, 'wiz_walk_fwd_1x.mp4'));
  assert.ok(packet.media.some(item => item.kind === 'video_1x' && fs.realpathSync(item.path) === reviewedClip),
    'The independent review must receive the recaptured walk from the repaired sandbox');
  const report = JSON.parse(fs.readFileSync(path.join(qcOut, 'repair_loop_report.json'), 'utf8'));
  assert.equal(report.status, 'AWAITING_REVIEW');
  assert.equal(report.iterations[0].appliedCount, 1);
  assert.equal(report.finalVerdict.verdict, 'FAIL');
});

test('T4-07 Full 15-Fighter motion.js & fighter-render.html Acceptance Sweep', async (t) => {
  if (!requirePhase(t, 'D')) return;
  const res = runNodeScript(path.join(REPO_ROOT, 'scripts', 'browser-use', 'motion.js'), [], { timeout: 180000 });
  assert.equal(res.status, 0, `motion.js failed:\n${res.stdout}\n${res.stderr}`);
  assert.match(res.stdout.trim(), /^PASS/);

  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/test/fighter-render.html');
    try {
      await sess.page.waitForFunction(
        () => /^(PASS|FAIL)/.test(document.getElementById('status')?.innerText || ''),
        null,
        { timeout: 120000 }
      );
      const status = await sess.page.locator('#status').innerText();
      assert.ok(status.startsWith('PASS'), `fighter-render.html failed:\n${status}`);
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T4-08 Online Lockstep 2-Peer BroadcastChannel Match with Newer Fighters (bri vs sku)', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const { launchSilentBrowser, installSilentProbes, startStaticServer } = require('../lib/harness.js');
  const srv = await startStaticServer(REPO_ROOT);
  const browser = await launchSilentBrowser();
  let context = null;
  try {
    context = await browser.newContext({ viewport: { width: 1280, height: 760 } });
    await installSilentProbes(context);
    const pA = await context.newPage();
    const pB = await context.newPage();
    const errs = [];
    for (const [tag, p] of [['A', pA], ['B', pB]]) {
      p.on('pageerror', e => errs.push(`${tag}: ${e.message}`));
      p.on('console', m => { if (m.type() === 'error') errs.push(`${tag} console: ${m.text()}`); });
    }
    const url = `${srv.url}/dist/fart-fighters.html?net=bc`;
    await Promise.all([pA.goto(url), pB.goto(url)]);
    await pA.waitForFunction(() => Boolean(window.FF?.game?.screen === 'title' && window.FF.cels.get('lineup')?.ready), null, { timeout: 20000 });
    await pB.waitForFunction(() => Boolean(window.FF?.game?.screen === 'title' && window.FF.cels.get('lineup')?.ready), null, { timeout: 20000 });
    await pA.waitForTimeout(300);

    const press = async (p, key) => { await p.keyboard.press(key); await p.waitForTimeout(120); };
    await press(pA, 'KeyS'); await press(pA, 'Enter'); await press(pA, 'Enter');
    await pA.waitForFunction(() => FF.game.net.state === 'hosting', null, { timeout: 10000 });
    const code = await pA.evaluate(() => FF.game.net.code);

    await press(pB, 'KeyS'); await press(pB, 'Enter'); await press(pB, 'KeyS'); await press(pB, 'Enter');
    for (const ch of code) await press(pB, /^[0-9]$/.test(ch) ? `Digit${ch}` : `Key${ch}`);
    await press(pB, 'Enter');

    await pA.waitForFunction(() => FF.game.screen === 'select', null, { timeout: 10000 });
    await pB.waitForFunction(() => FF.game.screen === 'select', null, { timeout: 10000 });
    await pA.waitForTimeout(400);
    await press(pA, 'KeyF');
    await press(pB, 'KeyD'); await press(pB, 'KeyF');

    await pA.waitForFunction(() => FF.game.screen === 'fight' && FF.game.S?.frame > 10, null, { timeout: 15000 });
    await pB.waitForFunction(() => FF.game.screen === 'fight' && FF.game.S?.frame > 10, null, { timeout: 15000 });

    await pA.evaluate(() => FF.game.keys.add('KeyD'));
    await pB.evaluate(() => FF.game.keys.add('KeyF'));
    await pA.waitForTimeout(1800);
    await pA.evaluate(() => FF.game.keys.delete('KeyD'));
    await pB.evaluate(() => FF.game.keys.delete('KeyF'));

    const stateA = await pA.evaluate(() => ({ desyncs: FF.game.net.ls?.desyncs || 0, frame: FF.game.S?.frame || 0 }));
    const stateB = await pB.evaluate(() => ({ desyncs: FF.game.net.ls?.desyncs || 0, frame: FF.game.S?.frame || 0 }));

    assert.equal(stateA.desyncs, 0, 'Peer A reported desync');
    assert.equal(stateB.desyncs, 0, 'Peer B reported desync');
    assert.ok(stateA.frame > 30 && stateB.frame > 30, 'Online match did not advance');
    await assertPageSilent(pA);
    await assertPageSilent(pB);
    assert.deepEqual(errs, [], `Online match console/page errors: ${errs.join('; ')}`);
  } finally {
    await context?.close().catch(() => {});
    await browser.close().catch(() => {});
    await srv.close().catch(() => {});
  }
});

test('T4-09 Mobile Touch Landscape Cabinet Match (640x360) with hon vs pin', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html?touch=1#bean-street', {
      viewport: { width: 640, height: 360 },
      hasTouch: true,
      isMobile: true
    });
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'fight' && window.FF.game.S?.frame > 0, null, { timeout: 25000 });
      const res = await sess.page.evaluate(async () => {
        const { game, sim, cels, touch } = FF;
        const hon = sim.CH.findIndex(c => c.id === 'hon');
        const pin = sim.CH.findIndex(c => c.id === 'pin');
        await cels.load(['hon', 'pin']);
        game.startFight(hon, pin, 1, 'practice');
        game.setScreen('fight');
        game.S.phase = 'fight';
        touch.setOn(true);
        touch.layout?.();
        await new Promise(r => requestAnimationFrame(r));
        const punch = touch.rects.btn.find(b => b.k === 'P');
        const eStart = new Event('touchstart', { cancelable: true });
        eStart.changedTouches = [{ identifier: 1, clientX: punch.x, clientY: punch.y }];
        document.dispatchEvent(eStart);
        const eEnd = new Event('touchend', { cancelable: true });
        eEnd.changedTouches = [{ identifier: 1, clientX: punch.x, clientY: punch.y }];
        document.dispatchEvent(eEnd);
        const target = game.S.frame + 2;
        while (game.S.frame < target) await new Promise(r => requestAnimationFrame(r));
        const mv = game.S.f[0].mv;
        const hasRects = touch.rects.btn.length > 0;
        touch.setOn(false);
        return { mv, hasRects };
      });
      assert.equal(res.hasRects, true);
      assert.equal(res.mv, 'jab', 'Touch punch must trigger jab on mobile layout');
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T4-10 Complete Governance & Release Integrity Audit', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const nodeSuites = [
    'test/cast.test.js',
    'test/cels.test.js',
    'test/fighter-atlas.test.js',
    'test/cpu.test.js',
    'test/cloud.test.js',
    'test/opening.test.js',
    'test/signatures.test.js',
    'test/rex.test.js',
    'test/rex-combat.test.js',
    'test/rex-animation.test.js',
    'test/gaston-animation.test.js',
    'test/viper-animation.test.js',
    'test/kira-animation.test.js',
    'test/titan-animation.test.js'
  ].map(f => path.join(REPO_ROOT, f));

  const res = runCommand(process.execPath, ['--test', ...nodeSuites], {
    env: { NODE_PATH: BROWSER_RUNTIME_MODULES },
    timeout: 180000
  });
  assert.equal(res.status, 0, `Full node --test suite failed:\n${res.stdout}\n${res.stderr}`);
  assert.equal(runNodeScript(path.join(REPO_ROOT, 'test', 'roster.test.js')).status, 0);
  const cfg = fs.readFileSync(path.join(REPO_ROOT, 'browser.config.mjs'), 'utf8');
  assert.ok(cfg.includes('--mute-audio'), 'browser.config.mjs must enforce --mute-audio');
});
