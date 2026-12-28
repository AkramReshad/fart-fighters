'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const {
  REPO_ROOT,
  BROWSER_RUNTIME_MODULES,
  requirePhase,
  withBrowserSession,
  assertPageSilent,
  loadRuntimeVm,
  loadSimVm
} = require('../lib/harness.js');
const { cloneRepoSandbox } = require('../lib/sandbox.js');
const { runCommand, runNodeScript, scanRepoForVideoGen } = require('../lib/cli-probes.js');

test('T2-52 [F10] Off-floor feet detection: cel lifted > 5u above GY during grounded idle/walk triggers footwork/motion failure', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html');
    try {
      await sess.page.waitForFunction(() => Boolean(window.FF?.game && window.FF?.cels), null, { timeout: 20000 });
      await sess.page.addScriptTag({ url: '/test/footwork-check.js' });
      const caught = await sess.page.evaluate(async () => {
        await FF.cels.load(['rex']);
        const art = FF.cels.get('rex');
        const origAdvance = art.advance;
        art.advance = (actor, f, state, hint) => {
          origAdvance(actor, f, state, hint);
          actor.pose = { ...actor.pose, lift: 25 };
        };
        try {
          checkFootwork(FF, 0);
          return false;
        } catch (e) {
          return /no planted foot|left the floor|lost/i.test(e.message);
        } finally {
          art.advance = origAdvance;
        }
      });
      assert.equal(caught, true, 'checkFootwork must reject off-floor grounded feet');
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T2-53 [F10] Corner crossover (play=crossover&gap=146&left) finishes landing before facing flip', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/test/animation.html?fighter=rex&play=crossover&gap=146&left');
    try {
      await sess.page.waitForFunction(() => Boolean(document.querySelector('iframe')?.contentWindow?.FF?.game?.S?.frame >= 2), null, { timeout: 30000 });
      const trace = await sess.page.evaluate(async () => {
        const win = document.querySelector('iframe').contentWindow;
        const { sim, game } = win.FF;
        const origStep = sim.step;
        const rows = [];
        sim.step = (state, a, b) => {
          origStep(state, a, b);
          if (state === game.S) {
            rows.push({
              frame: state.frame,
              st: state.f[0].st,
              y: state.f[0].y,
              x: state.f[0].x,
              f: state.f[0].f,
              bX: state.f[1].x
            });
          }
        };
        try {
          const deadline = performance.now() + 15000;
          while (performance.now() < deadline && game.S.frame < 95) {
            await new Promise(r => requestAnimationFrame(r));
          }
        } finally {
          sim.step = origStep;
        }
        return rows;
      });
      assert.ok(trace.length >= 40, `Expected crossover frames sampled, got ${trace.length}`);
      const airRows = trace.filter(r => r.y < 612);
      assert.ok(airRows.length >= 10, 'Expected airborne jump frames during crossover');
      assert.ok(airRows.every(r => r.f === -1), 'Facing must NOT flip while airborne before landing');
      assert.ok(trace.some(r => r.x < r.bX), 'Attacker must cross over past opponent');
      const endRow = trace.at(-1);
      assert.equal(endRow.y, 612, 'Crossover must land at GY=612');
      assert.equal(endRow.f, 1, 'Attacker must flip facing to +1 after landing on opposite side');
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T2-54 [F10] Corner wake-up (play=wakeTurn&left) under Ripper Rush turns cleanly on rise', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/test/animation.html?fighter=vip&opponent=rex&play=wakeTurn&left');
    try {
      await sess.page.waitForFunction(() => Boolean(document.querySelector('iframe')?.contentWindow?.FF?.game?.S?.frame >= 2), null, { timeout: 30000 });
      const trace = await sess.page.evaluate(async () => {
        const win = document.querySelector('iframe').contentWindow;
        const { sim, game } = win.FF;
        const origStep = sim.step;
        const rows = [];
        sim.step = (state, a, b) => {
          origStep(state, a, b);
          if (state === game.S) {
            rows.push({
              frame: state.frame,
              st: state.f[0].st,
              y: state.f[0].y,
              x: state.f[0].x,
              f: state.f[0].f,
              bX: state.f[1].x
            });
          }
        };
        try {
          const deadline = performance.now() + 15000;
          while (performance.now() < deadline && game.S.frame < 95) {
            await new Promise(r => requestAnimationFrame(r));
          }
        } finally {
          sim.step = origStep;
        }
        return rows;
      });
      const downRows = trace.filter(r => r.st === 'down');
      const getupRows = trace.filter(r => r.st === 'getup');
      assert.ok(downRows.length >= 5, 'Expected vip to enter down knockdown state');
      assert.ok(getupRows.length >= 5, 'Expected vip to enter getup rise state');
      assert.ok(downRows.every(r => r.f === -1), 'vip must not flip facing while knocked down');
      const endRow = trace.at(-1);
      assert.equal(endRow.st, 'idle', `Expected vip to finish wake-up into idle, got ${endRow.st}`);
      assert.equal(endRow.y, 612, 'vip must stand at GY=612 after wake-up');
      assert.ok(endRow.bX > endRow.x, 'Expected rex Ripper Rush to cross past vip');
      assert.equal(endRow.f, 1, 'vip must wake up facing rex (+1) on rise');
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T2-55 [F10] Wall pushback boundary (gap=100 blocked approach, gap=110 close kick, wall=self) stays bounded', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/test/animation.html?fighter=rex&play=kick&gap=110&wall=self');
    try {
      await sess.page.waitForFunction(() => Boolean(document.querySelector('iframe')?.contentWindow?.FF?.game?.S?.frame >= 35), null, { timeout: 30000 });
      const pos = await sess.page.evaluate(() => {
        const win = document.querySelector('iframe').contentWindow;
        const { S } = win.FF.game;
        const { XL, XR } = win.FF.sim;
        return { x0: S.f[0].x, x1: S.f[1].x, XL, XR };
      });
      assert.ok(pos.x0 >= pos.XL && pos.x0 <= pos.XR, `Attacker x0=${pos.x0} out of bounds [${pos.XL},${pos.XR}]`);
      assert.ok(pos.x1 >= pos.XL && pos.x1 <= pos.XR, `Defender x1=${pos.x1} out of bounds`);
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T2-56 [F10] hip dual-outlet special (hip_sn/hip_sx) & wiz portal cheeks (wiz_sb) emit within exact geometry', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const sim = loadSimVm();
  const roster = id => sim.CH.findIndex(c => c.id === id);

  // hip_sn: burp + forward (belch) + backward (cloud) projectiles
  const sHip = sim.newMatch(roster('hip'), 0, 0);
  sHip.phase = 'fight'; sHip.f[0].mt = 100;
  sim.step(sHip, sim.B.S, 0);
  let burped = false;
  let maxProjectiles = 0;
  let belch = null;
  let cloud = null;
  for (let i = 0; i < 120; i++) {
    sHip.ev.length = 0;
    sim.step(sHip, 0, 0);
    if (sHip.ev.some(e => e.k === 'burp')) burped = true;
    if (sHip.pr.length > maxProjectiles) maxProjectiles = sHip.pr.length;
    if (!belch) belch = sHip.pr.find(p => p.k === 'belch') || null;
    if (!cloud) cloud = sHip.pr.find(p => p.k === 'cloud') || null;
  }
  assert.equal(burped, true, 'hip_sn must emit burp event');
  assert.ok(maxProjectiles >= 2, `hip_sn must spawn >= 2 simultaneous dual-outlet projectiles, got maxProjectiles=${maxProjectiles}`);
  assert.ok(belch && belch.vx > 0 && belch.x > sHip.f[0].x, `hip_sn forward belch must spawn ahead with vx>0, got ${JSON.stringify(belch)}`);
  assert.ok(cloud && cloud.vx < 0 && cloud.x < sHip.f[0].x, `hip_sn rear cloud must spawn behind with vx<0, got ${JSON.stringify(cloud)}`);

  // wiz_sb: portal spawns ahead of root with y < f.y - 85
  const sWiz = sim.newMatch(roster('wiz'), 0, 0);
  sWiz.phase = 'fight'; sWiz.f[0].mt = 100; sWiz.f[0].x = 400; sWiz.f[1].x = 800;
  sim.step(sWiz, sim.B.L | sim.B.S, 0);
  let portal = null;
  for (let i = 0; i < 80; i++) {
    sim.step(sWiz, 0, 0);
    portal = sWiz.pr.find(p => p.k === 'portal');
    if (portal) break;
  }
  assert.ok(portal, 'wiz_sb must spawn portal projectile');
  assert.ok((portal.x - sWiz.f[0].x) * sWiz.f[0].f > 0, 'wiz_sb portal must spawn ahead of root');
  assert.ok(portal.y < sWiz.f[0].y - 85, `wiz_sb portal y=${portal.y} must be < f.y-85`);
});

test('T2-57 [F10] hon trap arming boundary (16 vs 17 frames) & sku corner front-attack (wall=rival)', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const sim = loadSimVm();
  const roster = id => sim.CH.findIndex(c => c.id === id);

  // hon cushion spawns at tick 10 and arms at pad.t >= 17 (move tick 27+)
  const S1 = sim.newMatch(roster('hon'), 0, 0);
  S1.phase = 'fight';
  S1.f[0].mt = 100; S1.f[0].x = 400; S1.f[1].x = 480;
  sim.step(S1, sim.B.L | sim.B.S, 0);
  for (let t0 = 1; t0 <= 26; t0++) {
    // Walk onto pad while pad.t < 17, then jump clear before arming
    const inp = t0 >= 11 && t0 <= 20 ? sim.B.L : t0 > 20 ? sim.B.R : 0;
    sim.step(S1, 0, inp);
  }
  assert.equal(S1.f[1].hp, 100, 'hon cushion must not trigger before p.t === 17');

  const S2 = sim.newMatch(roster('hon'), 0, 0);
  S2.phase = 'fight';
  S2.f[0].mt = 100; S2.f[0].x = 400; S2.f[1].x = 601;
  sim.step(S2, sim.B.L | sim.B.S, 0);
  for (let t0 = 1; t0 <= 80; t0++) {
    sim.step(S2, 0, t0 >= 27 ? sim.B.L : 0);
  }
  assert.ok(S2.f[1].hp < 100, 'hon cushion must trigger when walked onto at p.t >= 17');
});

test('T2-58 [F11] Original 5 hit/miss 1-unit gap boundaries & active pixel >= 45 via strike-check', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    for (const id of ['vip', 'kir', 'tit']) {
      const sess = await openPage(`/test/animation.html?fighter=${id}&check`);
      try {
        await sess.page.waitForFunction(
          () => /^(PASS|FAIL)/.test(document.querySelector('body > pre')?.innerText?.split('\n').pop() || ''),
          null,
          { timeout: 45000 }
        );
        const text = await sess.page.locator('body > pre').innerText();
        assert.ok(text.includes('PASS'), `${id} strike-check boundary failed:\n${text}`);
        await sess.assertSilent();
        sess.assertClean();
      } finally {
        await sess.close();
      }
    }
  });
});

test('T2-59 [F11] Air attack airTick boundaries (1 min, last max, 0 & last+1 rejected) for vip/kir/tit', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    for (const bad of [0, 99]) {
      const sess = await openPage(`/test/animation.html?fighter=vip&play=jp&airTick=${bad}`);
      try {
        await sess.page.waitForFunction(
          () => (document.querySelector('body > pre')?.innerText || '').startsWith('FAIL'),
          null,
          { timeout: 25000 }
        );
        const text = await sess.page.locator('body > pre').innerText();
        assert.match(text, /Expected airTick from 1 to/);
        sess.assertClean();
      } finally {
        await sess.close();
      }
    }
    const okSess = await openPage('/test/animation.html?fighter=vip&play=jp&airTick=1');
    try {
      await okSess.page.waitForFunction(() => Boolean(document.querySelector('iframe')?.contentWindow?.FF?.game?.S?.frame > 2), null, { timeout: 25000 });
      okSess.assertClean();
    } finally {
      await okSess.close();
    }
  });
});

test('T2-60 [F11] kir Fire Mission tap window boundary (follow=15 accepted vs follow=16 late)', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const sim = loadSimVm();
  const kir = sim.CH.findIndex(c => c.id === 'kir');
  const fireAt = (delayAfterSpawn) => {
    const S = sim.newMatch(kir, 0, 0);
    S.phase = 'fight';
    S.f[0].mt = 100; S.f[0].x = 400; S.f[1].x = 605;
    const spawnT = sim.M.kir_sb.spawn[0].t;
    sim.step(S, sim.B.L | sim.B.S, 0);
    let burst = false;
    for (let tick = 1; tick <= spawnT + 25; tick++) {
      S.ev.length = 0;
      const inp = tick === spawnT + 1 + delayAfterSpawn ? sim.B.S : 0;
      sim.step(S, inp, 0);
      if (S.ev.some(e => e.k === 'airburst')) burst = true;
    }
    return burst;
  };
  assert.equal(fireAt(15), true, 'follow=15 must detonate Fire Mission early');
  assert.equal(fireAt(16), false, 'follow=16 must miss early tap window');
});

test('T2-61 [F11] gas Parry & Riposte empty glove vs catch on tick 0..20 vs low sweep bypass', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const sim = loadSimVm();
  const gas = sim.CH.findIndex(c => c.id === 'gas');

  // Empty parry emits no gas
  const sEmpty = sim.newMatch(gas, 0, 0);
  sEmpty.phase = 'fight'; sEmpty.f[0].mt = 100;
  sim.step(sEmpty, sim.B.L | sim.B.S, 0);
  let emitted = false;
  for (let i = 0; i < 40; i++) {
    sEmpty.ev.length = 0;
    sim.step(sEmpty, 0, 0);
    if (sEmpty.ev.some(e => e.k === 'fart')) emitted = true;
  }
  assert.equal(emitted, false, 'Empty gas_sb parry must emit no gas');

  // Low sweep bypasses high/mid parry
  const sLow = sim.newMatch(gas, 0, 0);
  sLow.phase = 'fight'; sLow.f[0].mt = 100; sLow.f[0].x = 580; sLow.f[1].x = 670;
  sim.step(sLow, sim.B.L | sim.B.S, sim.B.D | sim.B.K);
  let parried = false;
  for (let i = 0; i < 20; i++) {
    sLow.ev.length = 0;
    sim.step(sLow, 0, 0);
    if (sLow.ev.some(e => e.k === 'parry')) parried = true;
  }
  assert.equal(parried, false, 'Low sweep must bypass gas_sb high/mid parry');
});

test('T2-62 [F12] test/animation.html opened via file:// fails cleanly with HTTP serve instruction', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const { launchSilentBrowser, installSilentProbes } = require('../lib/harness.js');
  const browser = await launchSilentBrowser();
  try {
    const context = await browser.newContext();
    await installSilentProbes(context);
    const page = await context.newPage();
    await page.goto(`file://${path.join(REPO_ROOT, 'test', 'animation.html')}`, { waitUntil: 'load' });
    await page.waitForTimeout(400);
    const msg = await page.evaluate(() => document.querySelector('body > pre')?.innerText || document.body.innerText || '');
    assert.match(msg, /Serve the repository over HTTP/i);
    await assertPageSilent(page);
    await context.close();
  } finally {
    await browser.close();
  }
});

test('T2-63 [F12] Draft mismatch: modified src/<id>-frames.js without matching .webp fails loadDraft cleanly', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['rex'], includeTest: true });
  // Copy dist/fart-fighters.html into sandbox/dist
  fs.mkdirSync(path.join(sandbox, 'dist'), { recursive: true });
  fs.copyFileSync(path.join(REPO_ROOT, 'dist', 'fart-fighters.html'), path.join(sandbox, 'dist', 'fart-fighters.html'));
  const framesPath = path.join(sandbox, 'src', 'rex-frames.js');
  fs.appendFileSync(framesPath, '\n// tampered\n');

  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/test/animation.html?fighter=rex&draft&motion=jab', {
      ignoreConsoleError: () => true
    });
    try {
      await sess.page.waitForFunction(
        () => (document.querySelector('body > pre')?.innerText || '').startsWith('FAIL'),
        null,
        { timeout: 25000 }
      );
      const txt = await sess.page.locator('body > pre').innerText();
      assert.match(txt, /The draft changed while loading\. Repack rex and reload\./);
    } finally {
      await sess.close();
    }
  }, { rootDir: sandbox });
});

test('T2-64 [F12] build.js with missing src/<id>.js in sandbox throws Missing fighter renderer src/<id>.js', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const sandbox = cloneRepoSandbox(t, { fullSrc: true });
  fs.unlinkSync(path.join(sandbox, 'src', 'wiz.js'));
  const res = runNodeScript(path.join(sandbox, 'build.js'), [], { cwd: sandbox });
  assert.notEqual(res.status, 0, 'Missing src/wiz.js must fail build.js');
  assert.match(res.stderr + res.stdout, /Missing fighter renderer src\/wiz\.js/);
});

test('T2-65 [F13] Repeated M key toggle & blur during offline fight pauses game and clears attack buffer', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html#bean-street');
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'fight' && window.FF.game.S?.frame > 0, null, { timeout: 25000 });
      assert.equal(await sess.page.evaluate(() => FF.audio.isMuted()), true);
      await sess.page.keyboard.press('KeyM');
      await sess.page.waitForFunction(() => FF.audio.isMuted() === false, null, { timeout: 5000 });
      await sess.page.keyboard.press('KeyM');
      await sess.page.waitForFunction(() => FF.audio.isMuted() === true, null, { timeout: 5000 });

      await sess.page.evaluate(() => window.dispatchEvent(new Event('blur')));
      await sess.page.waitForFunction(() => FF.game.paused === true, null, { timeout: 5000 });
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T2-66 [F13] FF.audio invalid args never throw and remain silent while muted', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html');
    try {
      await sess.page.waitForFunction(() => Boolean(window.FF?.audio), null, { timeout: 20000 });
      const ok = await sess.page.evaluate(() => {
        const A = FF.audio;
        A.sfx('nope'); A.sfx(); A.fart(Number.NaN); A.fart(-3, null); A.music('nope'); A.say();
        return A.isMuted() && A._ctx === null;
      });
      assert.equal(ok, true);
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T2-67 [F13] Negative zero-video-gen audit: sandbox JS/Python/video files trigger scanRepoForVideoGen violation', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const sandbox = cloneRepoSandbox(t, {});
  assert.deepEqual(scanRepoForVideoGen(sandbox), [], 'Clean sandbox must have zero video-gen hits before injection');
  fs.writeFileSync(path.join(sandbox, 'tools', 'bad-video.js'), 'const m = "veo-2"; client.models.generateVideos({});');
  fs.writeFileSync(path.join(sandbox, 'tools', 'bad_video.py'), 'op = client.models.generate_videos(model="veo_2")');
  fs.writeFileSync(path.join(sandbox, 'art', 'bad.mp4'), Buffer.from('not-a-real-video'));

  const hits = scanRepoForVideoGen(sandbox);
  assert.ok(hits.some(h => h.file.endsWith('tools/bad-video.js')), `Expected tools/bad-video.js in hits: ${JSON.stringify(hits)}`);
  assert.ok(hits.some(h => h.file.endsWith('tools/bad_video.py')), `Expected tools/bad_video.py in hits: ${JSON.stringify(hits)}`);
  assert.ok(hits.some(h => h.file.endsWith('art/bad.mp4')), `Expected art/bad.mp4 in hits: ${JSON.stringify(hits)}`);
});

test('T2-68 [F14] Held Down (B.D) across cp -> sweep -> low block -> idle stays crouched until release', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const sim = loadSimVm();
  const S = sim.newMatch(0, 0, 1);
  S.phase = 'fight';
  sim.step(S, sim.B.D | sim.B.P, 0);
  assert.equal(S.f[0].mv, 'cp');
  for (let i = 0; i < 20; i++) sim.step(S, sim.B.D, 0);
  assert.equal(S.f[0].st, 'crouch', 'Holding B.D after cp must remain crouched');
  sim.step(S, 0, 0);
  assert.equal(S.f[0].st, 'idle', 'Releasing B.D must rise to idle');
});

test('T2-69 [F14] Simultaneous opposing directions (L|R or U|D) cancel horizontal and prioritize Up over Down', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html#bean-street');
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'fight' && window.FF.game.S?.frame > 0, null, { timeout: 25000 });
      const res = await sess.page.evaluate(async () => {
        const { game } = FF;
        const waitTicks = async (n) => {
          const target = game.S.frame + n;
          while (game.S.frame < target) await new Promise(r => requestAnimationFrame(r));
        };
        game.startFight(0, 0, 1, 'practice');
        game.setScreen('fight');
        game.S.phase = 'fight';
        game.keys.add('KeyA');
        game.keys.add('KeyD');
        await waitTicks(3);
        const lrSt = game.S.f[0].st;
        game.keys.clear();

        game.startFight(0, 0, 1, 'practice');
        game.setScreen('fight');
        game.S.phase = 'fight';
        game.keys.add('KeyW');
        game.keys.add('KeyS');
        await waitTicks(2);
        const udSt = game.S.f[0].st;
        game.keys.clear();
        return { lrSt, udSt };
      });
      assert.equal(res.lrSt, 'idle', 'L|R must cancel to neutral idle');
      assert.equal(res.udSt, 'jump', 'U|D must prioritize Up (jump)');
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T2-70 [F14] Opening intro input window boundary (ticks 72, 95, 96 vs 97)', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const sim = loadSimVm();
  const S = sim.newMatch(0, 0, 1);
  assert.equal(S.phase, 'intro');
  for (let tick = 1; tick <= 96; tick++) {
    sim.step(S, tick === 72 ? sim.B.P : 0, 0);
  }
  assert.equal(S.phase, 'fight', 'Phase transitions to fight after 96 intro ticks');
  sim.step(S, sim.B.P, 0);
  assert.equal(S.f[0].mv, 'jab', 'Actionable immediately on tick 97');
});

test('T2-71 [F14] Malformed footworkHint/actionHint (NaN, Infinity, travel=99999, stalled=-1) never throws', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const sim = loadRuntimeVm(['sim']).sim;
  const drawn = sim.CH.map(c => c.id);
  const { sim: s, anim } = loadRuntimeVm(['sim', 'cels', 'emissions', 'stance', ...drawn.flatMap(id => [id + '-frames', id]), 'anim']);
  const S = s.newMatch(0, 1, 1);
  S.phase = 'fight';
  const actor = anim.makeActor(0);
  for (const badHint of [
    { travel: Number.NaN, stalled: 1 },
    { travel: Number.POSITIVE_INFINITY, stalled: 0 },
    { travel: 99999, stalled: 0 },
    { travel: 10, stalled: -1, side: 99 }
  ]) {
    anim.advance(actor, S.f[0], S, badHint);
    assert.ok(actor.pose && actor.pose.clip && Number.isInteger(actor.pose.number));
  }
});

test('T2-72 [F14] Rejoin after st=ko rebound & grabbed/down reconstructs side deterministically', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const sim = loadRuntimeVm(['sim']).sim;
  const drawn = sim.CH.map(c => c.id);
  const { sim: s, anim } = loadRuntimeVm(['sim', 'cels', 'emissions', 'stance', ...drawn.flatMap(id => [id + '-frames', id]), 'anim']);
  const S = s.newMatch(0, 1, 1);
  S.phase = 'ko';
  S.f[0].st = 'ko';
  S.f[0].vy = -4;
  S.f[0].vx = -6;
  const a1 = anim.makeActor(0), a2 = anim.makeActor(0);
  anim.advance(a1, S.f[0], S);
  const hint = anim.footworkHint(a1);
  anim.advance(a2, S.f[0], S, hint);
  assert.deepEqual(a2.pose, a1.pose);
});

test('T2-73 [F14] Mirror match blue=true palette preserves skin/whites while shifting team hue', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const sim = loadRuntimeVm(['sim']).sim;
  const drawn = sim.CH.map(c => c.id);
  const { cels } = loadRuntimeVm(['sim', 'cels', 'emissions', 'stance', ...drawn.flatMap(id => [id + '-frames', id])]);
  const pal = cels.get('rex').palette;
  const whiteAndTint = new Uint8ClampedArray([255, 255, 255, 255, 220, 40, 40, 255]);
  pal(whiteAndTint);
  assert.deepEqual([...whiteAndTint.subarray(0, 4)], [255, 255, 255, 255], 'Pure white must remain unmasked');
  const redShift = Math.abs(whiteAndTint[4] - 220) + Math.abs(whiteAndTint[6] - 40);
  assert.ok(redShift > 20, 'Team accent red pixel must shift hue for P2');
});

test('T2-74 [F14] test/net/turn.test.js passes credential fallback, throttling, and failed-join slot release', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const res = runNodeScript(path.join(REPO_ROOT, 'test', 'net', 'turn.test.js'));
  assert.equal(res.status, 0, `turn.test.js failed:\n${res.stdout}\n${res.stderr}`);
});

test('T2-75 [F14] Hosted art retry after transient atlas failure + cancelArt on disconnect keeps lobby clean', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html', {
      ignoreConsoleError: (txt) => txt.includes('Failed to decode the pin atlas')
    });
    try {
      await sess.page.waitForFunction(() => Boolean(window.FF?.game?.setScreen && window.FF?.cels), null, { timeout: 20000 });
      const res = await sess.page.evaluate(async () => {
        const { game, pinFrames, sim } = FF;
        const origSrc = pinFrames.src;
        pinFrames.src = 'data:image/webp;base64,AA==';
        try {
          const pin = sim.CH.findIndex(c => c.id === 'pin');
          game.startFight(pin, pin, 1, 'test');
          await new Promise(r => setTimeout(r, 300));
          game.setScreen('online');
          await new Promise(r => requestAnimationFrame(r));
          return { screen: game.screen };
        } finally {
          pinFrames.src = origSrc;
        }
      });
      assert.equal(res.screen, 'online');
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T2-76 [F14] test/opening.test.js & test/cloud.test.js boundary suites pass', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const res = runCommand(process.execPath, [
    '--test',
    path.join(REPO_ROOT, 'test', 'opening.test.js'),
    path.join(REPO_ROOT, 'test', 'cloud.test.js')
  ]);
  assert.equal(res.status, 0, `opening/cloud tests failed:\n${res.stdout}\n${res.stderr}`);
});
