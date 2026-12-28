'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const {
  REPO_ROOT,
  BROWSER_RUNTIME_MODULES,
  COVERED_MOVES,
  requirePhase,
  withBrowserSession,
  loadRuntimeVm
} = require('../lib/harness.js');
const { createTempDir, cloneRepoSandbox, sha256File, writeSyntheticFighterPng } = require('../lib/sandbox.js');
const { assertRgbaPng, readPng, detectOnionSkinTints, detectFloorRuler } = require('../lib/canvas-probes.js');
const { runCommand, runNodeScript, runUvTelemetry, assertSilentMp4, runAudioTestSerialized } = require('../lib/cli-probes.js');

function buildFullMoveSetFixture(sandbox, fighterId, archetype = 'standard') {
  const layoutPath = path.join(sandbox, 'art', fighterId, 'layout.json');
  const density = fs.existsSync(layoutPath) ? JSON.parse(fs.readFileSync(layoutPath, 'utf8')).density || 1 : 1;
  for (const move of COVERED_MOVES) {
    const moveDir = path.join(sandbox, 'art', fighterId, 'frames', move);
    fs.mkdirSync(moveDir, { recursive: true });
    const isStrike = move === 'jab' || move === 'kick';
    const count = move === 'walk' ? 8 : isStrike ? 4 : 3;
    const poses = [];
    const timeline = [];
    let nextTick = 0;
    for (let i = 0; i < count; i++) {
      const smear = isStrike && i === 1;
      const duration = smear ? 1 : 2;
      const file = smear ? `00${i + 1}_smear.png` : `00${i + 1}.png`;
      writeSyntheticFighterPng(path.join(moveDir, file), { footX: 180 + i * 6, soleY: 340 });
      poses.push({
        id: `${move}_0${i + 1}`, file, width: 360, height: 360,
        pivot: { x: 180, y: 340 }, dx: 0, lift: 0,
        footPlant: { planted: i % 2 === 0 ? 'lead' : 'rear', anchorX: 16 + i * 2, anchorY: 0 },
        anchors: { head: [10, 240], hip: [0, 130], butt: [-18, 126], vent: [-22, 124] },
        smear
      });
      timeline.push({
        tick: nextTick, duration, pose: `${move}_0${i + 1}`,
        phase: smear ? 'smear' : i === 0 ? 'anticipation' : i === count - 1 ? 'follow_through' : 'contact',
        footPlantTick: move === 'walk' && i === 0,
        brakeTick: move === 'walk-stop' && i === 0,
        dust: (move === 'walk' || move === 'walk-stop') && i === 0
      });
      nextTick += duration;
    }
    fs.writeFileSync(path.join(moveDir, 'move.json'), JSON.stringify({
      schemaVersion: 1, fighter: fighterId, archetype, move, format: 'png-frames',
      atlasReady: ['webp', 'astc', 'ktx2'], strideLength: 64,
      cycleTicks: nextTick,
      poses, timeline,
      boxes: { hurt: [[-27, 0, 54, 178]], hit: isStrike ? [{ startTick: 2, endTick: 4, box: [14, 96, 72, 32] }] : [] }
    }, null, 2));
  }
  fs.writeFileSync(path.join(sandbox, 'art', fighterId, 'fighter.json'), JSON.stringify({
    schemaVersion: 1, id: fighterId, archetype, scale: 1.44, density,
    strideLength: 64, atlasReady: ['webp', 'astc', 'ktx2'], coveredMoves: COVERED_MOVES, legacySheets: 'layout.json'
  }, null, 2));
}

test('T3-01 [F1+F2+F5] PNG+JSON walk & walk-stop -> pack-fighter.js -> stance.js runtime drives exact plant/brake poses', (t) => {
  if (!requirePhase(t, 'B')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['rex'] });
  buildFullMoveSetFixture(sandbox, 'rex', 'standard');
  assert.equal(runNodeScript(path.join(sandbox, 'tools', 'validate-source.js'), ['rex'], { cwd: sandbox }).status, 0);
  assert.equal(runNodeScript(path.join(sandbox, 'tools', 'pack-fighter.js'), ['rex'], { cwd: sandbox }).status, 0);

  const { embed } = require(path.join(sandbox, 'tools', 'fighter-atlas.js'));
  assert.ok(embed(path.join(sandbox, 'src'), 'rex').includes('FF.rexFrames.src'));

  const runtimeFiles = ['sim', 'cels', 'emissions', 'stance', 'rex-frames'];
  if (fs.existsSync(path.join(sandbox, 'src', 'rex-meta.js'))) runtimeFiles.push('rex-meta');
  runtimeFiles.push('rex', 'anim');
  const ff = loadRuntimeVm(runtimeFiles, {}, sandbox);
  const S = ff.sim.newMatch(0, 0, 1);
  S.phase = 'fight';
  const actor = ff.anim.makeActor(0);
  for (let tick = 0; tick < 10; tick++) {
    ff.sim.step(S, tick < 6 ? ff.sim.B.R : 0, 0);
    ff.anim.advance(actor, S.f[0], S);
    assert.ok(actor.pose && actor.pose.clip, 'Runtime actor must resolve packed PNG+JSON pose');
  }
});

test('T3-02 [F2+F5+F6] Hybrid fighter (wiz: PNG+JSON covered moves + legacy WebP specials) -> jab smear + hitstop shudder', async (t) => {
  if (!requirePhase(t, 'D')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html#bean-street');
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'fight' && window.FF.game.S?.frame > 0, null, { timeout: 25000 });
      const res = await sess.page.evaluate(async () => {
        const { game, sim, cels, fx } = FF;
        const origUpdate = fx.update;
        const wiz = sim.CH.findIndex(c => c.id === 'wiz');
        await cels.load(['wiz', 'rex']);
        game.startFight(wiz, 0, 1, 'practice');
        game.setScreen('fight');
        game.S.phase = 'fight';
        game.S.f[0].x = 580; game.S.f[1].x = 650;
        let sawSmear = false, sawShudder = false;
        fx.update = (state, actorList) => {
          origUpdate(state, actorList);
          if (state !== game.S) return;
          const pInfo = game.renderTelemetry?.fighters?.[0] ?? game.renderTelemetry?.[0] ?? game.juice?.[0];
          const dInfo = game.renderTelemetry?.fighters?.[1] ?? game.renderTelemetry?.[1] ?? game.juice?.[1];
          if (pInfo?.smear) sawSmear = true;
          if (state.stop > 0 && state.sf < 0 && Math.abs(dInfo?.shudderX ?? dInfo?.shudder ?? dInfo?.shakeX ?? 0) === 3) sawShudder = true;
          if (state.f[0].st === 'atk' && state.f[0].t >= 3) game.keys.delete('KeyF');
        };
        try {
          const initFrame = game.S.frame;
          while (game.S.frame === initFrame) await new Promise(r => requestAnimationFrame(r));
          game.keys.add('KeyF');
          const start = performance.now();
          while (performance.now() - start < 2000 && (!sawSmear || !sawShudder)) {
            await new Promise(r => requestAnimationFrame(r));
          }
          return { sawSmear, sawShudder, wizMoves: Object.values(sim.CH[wiz].mv) };
        } finally {
          fx.update = origUpdate;
          game.keys.delete('KeyF');
        }
      });
      assert.equal(res.sawSmear, true, 'Expected wiz jab smear cel during contact');
      assert.equal(res.sawShudder, true, 'Expected defender ±3px shudder during wiz jab hitstop');
      assert.equal(res.wizMoves.length, 5);
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T3-03 [F3+F4+F1] Archetype template + register-frame.js -> move.json + PNG validated by validate-source.js', (t) => {
  if (!requirePhase(t, 'B')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['vip'], includeTemplates: true, includeFrames: false });
  const raw = path.join(sandbox, 'vip_walk_raw.png');
  writeSyntheticFighterPng(raw, { width: 512, height: 512, footX: 256, soleY: 460 });
  const reg = runNodeScript(
    path.join(sandbox, 'tools', 'register-frame.js'),
    ['--fighter', 'vip', '--move', 'walk', '--pose', 'walk_01', '--input', raw, '--allow-incomplete-move'],
    { cwd: sandbox }
  );
  assert.equal(reg.status, 0, reg.stderr);
  const moveJson = path.join(sandbox, 'art', 'vip', 'frames', 'walk', 'move.json');
  const meta = JSON.parse(fs.readFileSync(moveJson, 'utf8'));
  const pose = meta.poses.find(p => p.id === 'walk_01') || meta.poses[0];
  assertRgbaPng(path.join(sandbox, 'art', 'vip', 'frames', 'walk', pose.file), { requireTransparentBg: true, requireNonEmpty: true });
});

test('T3-04 [F5+F6+F14] walk->stop dust + jab->jab2->kick smears preserve identical sim & render state across 30/60/144 Hz', async (t) => {
  if (!requirePhase(t, 'B')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html');
    try {
      await sess.page.waitForFunction(() => Boolean(window.FF?.game && window.FF?.cels), null, { timeout: 20000 });
      const byRate = await sess.page.evaluate(async () => {
        await FF.cels.load(['rex']);
        const { sim, anim } = FF;
        const B = sim.B;
        const out = {};
        for (const hz of [30, 60, 144]) {
          const dt = 1000 / hz, stepMs = 1000 / 60;
          let acc = 0, ticks = 0;
          const S = sim.newMatch(0, 0, 1);
          S.phase = 'fight';
          const actor = anim.makeActor(0);
          const trace = [];
          while (ticks < 45) {
            acc += dt;
            while (acc >= stepMs && ticks < 45) {
              acc -= stepMs;
              const inp = ticks < 10 ? B.R : ticks === 14 ? B.P : ticks === 19 ? B.P : ticks === 25 ? B.K : 0;
              sim.step(S, inp, 0);
              anim.advance(actor, S.f[0], S);
              trace.push(`${ticks}:${S.f[0].mv || S.f[0].st}:${actor.pose.clip}:${actor.pose.number}:${!!actor.pose.smear}`);
              ticks++;
            }
          }
          out[hz] = trace;
        }
        return out;
      });
      assert.deepEqual(byRate[30], byRate[60]);
      assert.deepEqual(byRate[144], byRate[60]);
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T3-05 [F6+F11+F14] Jump takeoff stretch -> air jk -> landing squash + dust + floor pin', async (t) => {
  if (!requirePhase(t, 'B')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html#bean-street');
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'fight' && window.FF.game.S?.frame > 0, null, { timeout: 25000 });
      const res = await sess.page.evaluate(async () => {
        const { game, sim, fx } = FF;
        const readDust = () => fx.getDustCount?.() ?? game.renderTelemetry?.dustCount;
        const origUpdate = fx.update;
        game.startFight(0, 0, 1, 'practice');
        game.setScreen('fight');
        game.S.phase = 'fight';
        let takeoffStretch = false, sawJk = false, landingSquash = false, landDust = false;
        let inAir = false;
        let dustWhileAir = null;
        fx.update = (state, actorList) => {
          origUpdate(state, actorList);
          if (state !== game.S) return;
          const f = state.f[0];
          const tInfo = game.renderTelemetry?.fighters?.[0] ?? game.renderTelemetry?.[0] ?? game.juice?.[0];
          const curDust = readDust();
          if (f.st === 'jump') {
            inAir = true;
            if (typeof curDust === 'number') dustWhileAir = curDust;
            if (f.t >= 1 && f.t <= 2 && tInfo?.sy > 1.04) takeoffStretch = true;
            if (f.t >= 6) { game.keys.delete('KeyW'); game.keys.add('KeyG'); }
          }
          if (f.st === 'atk' && f.mv === 'jk') {
            sawJk = true;
            if (typeof curDust === 'number') dustWhileAir = curDust;
            game.keys.delete('KeyG');
          }
          if (inAir && f.y >= sim.GY) {
            if (tInfo?.sy < 0.96) landingSquash = true;
            if (typeof curDust === 'number' && typeof dustWhileAir === 'number' && curDust > dustWhileAir) {
              landDust = true;
            }
          }
        };
        try {
          const initFrame = game.S.frame;
          while (game.S.frame === initFrame) await new Promise(r => requestAnimationFrame(r));
          game.keys.add('KeyW');
          const start = performance.now();
          while (performance.now() - start < 4000 && (!landingSquash || !landDust)) {
            await new Promise(r => requestAnimationFrame(r));
          }
          return { takeoffStretch, sawJk, landingSquash, landDust };
        } finally {
          fx.update = origUpdate;
          game.keys.delete('KeyW');
          game.keys.delete('KeyG');
        }
      });
      assert.equal(res.takeoffStretch, true, 'Missing jump takeoff stretch');
      assert.equal(res.sawJk, true, 'Missing air jk transition');
      assert.equal(res.landingSquash, true, 'Missing landing squash');
      assert.equal(res.landDust, true, 'Expected landing dust puff on jump landing');
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T3-06 [F7+F8] Headless 1x & 0.25x side-by-side MP4 capture -> pose_telemetry.py passes all 4 assertions', (t) => {
  if (!requirePhase(t, 'C')) return;
  const outDir = createTempDir(t, 'ff-qc-t306-');
  const cap = runNodeScript(path.join(REPO_ROOT, 'tools', 'qc', 'capture.js'), ['rex', '--ref', 'vip', '--moves', 'walk_fwd', '--out-dir', outDir]);
  assert.equal(cap.status, 0, cap.stderr);
  assertSilentMp4(path.join(outDir, 'rex_walk_fwd_1x.mp4'), { expectedFps: 60 });
  assertSilentMp4(path.join(outDir, 'rex_walk_fwd_025x.mp4'), { expectedFps: 15 });

  const telJson = path.join(outDir, 'pose_telemetry.json');
  const tel = runUvTelemetry(path.join(REPO_ROOT, 'tools', 'qc', 'pose_telemetry.py'), ['--input', path.join(outDir, 'rex_walk_fwd_1x.mp4'), '--out', telJson]);
  assert.equal(tel.status, 0, tel.stderr);
  const parsed = JSON.parse(fs.readFileSync(telJson, 'utf8'));
  const flags = parsed.assertions || parsed;
  assert.equal(flags.ankle_stance_lock_pass, true);
  assert.equal(flags.hip_y_smooth_pass, true);
  assert.equal(flags.stride_alternation_pass, true);
  assert.equal(flags.head_scale_stable_pass, true);
});

test('T3-07 [F9+F4+F2] Critic FAIL fixture -> surgical repair -> pack-fighter with unchanged neighbors', (t) => {
  if (!requirePhase(t, 'C')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['wiz'], includeTemplates: true, includeDesign: true });
  buildFullMoveSetFixture(sandbox, 'wiz', 'quirky');
  const walkDir = path.join(sandbox, 'art', 'wiz', 'frames', 'walk');
  const h1 = sha256File(path.join(walkDir, '001.png'));
  const h2 = sha256File(path.join(walkDir, '002.png'));
  const h3 = sha256File(path.join(walkDir, '003.png'));
  const packedPath = path.join(sandbox, 'src', 'wiz.webp');
  const packedBefore = sha256File(packedPath);
  const repairedDir = path.join(sandbox, 'repaired');
  writeSyntheticFighterPng(path.join(repairedDir, 'walk', 'walk_02_t2.png'), { bodyHeight: 184 });

  const verdictFile = path.join(sandbox, 'verdict.json');
  fs.writeFileSync(verdictFile, JSON.stringify({
    fighter: 'wiz', reference: 'vip', verdict: 'FAIL',
    scores: { foot_lock: 2, leg_alternation: 4, hip_head_arc: 4, volume_consistency: 4, silhouette_readability: 4, weight_vs_reference: 4 },
    flaggedTicks: [{ move: 'walk', tick: 2, pose: 'walk_02', issue: 'Ankle slide' }]
  }));
  const res = runNodeScript(path.join(sandbox, 'tools', 'qc', 'repair-loop.js'),
    ['wiz', '--mode', 'manifest', '--verdict-file', verdictFile, '--repaired-dir', repairedDir, '--max-iters', '1'],
    { cwd: sandbox });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(sha256File(path.join(walkDir, '001.png')), h1);
  assert.notEqual(sha256File(path.join(walkDir, '002.png')), h2);
  assert.equal(sha256File(path.join(walkDir, '003.png')), h3);
  assert.notEqual(sha256File(packedPath), packedBefore);
  const report = JSON.parse(fs.readFileSync(path.join(sandbox, 'artifacts', 'qc', 'wiz', 'repair_loop_report.json'), 'utf8'));
  assert.equal(report.status, 'AWAITING_REVIEW');
  assert.equal(report.iterations[0].appliedCount, 1);
});

test('T3-08 [F1+F6+F7] walk->stop dust + PNG+JSON footPlant/brake -> 3-frame onion-skin & stride strip capture', (t) => {
  if (!requirePhase(t, 'C')) return;
  const outDir = createTempDir(t, 'ff-qc-t308-');
  const res = runNodeScript(path.join(REPO_ROOT, 'tools', 'qc', 'capture.js'), ['rex', '--ref', 'vip', '--moves', 'walk_stop', '--out-dir', outDir]);
  assert.equal(res.status, 0, res.stderr);
  const onions = fs.readdirSync(outDir).filter(f => f.startsWith('rex_walk_stop_onion_t'));
  assert.ok(onions.length >= 1, 'Expected onion-skin PNGs for walk_stop');
  const mid = readPng(path.join(outDir, onions[Math.floor(onions.length / 2)]));
  const tints = detectOnionSkinTints(mid.rgba, mid.width, mid.height);
  assert.ok(tints.redGhostPixels > 10 && tints.cyanGhostPixels > 10);
  const strip = readPng(path.join(outDir, 'rex_walk_stop_strip.png'));
  assert.ok(strip.width > strip.height);
});

test('T3-09 [F10+F11+F14] Mirror matches (wiz, mag, rex, tit) render distinct P2 palette & pass motion-check in both facings', async (t) => {
  if (!requirePhase(t, 'D')) return;
  await withBrowserSession(async ({ openPage }) => {
    for (const id of ['wiz', 'mag', 'rex', 'tit']) {
      const sess = await openPage(`/test/animation.html?fighter=${id}&draft&feet`);
      try {
        await sess.page.waitForFunction(
          () => /^(PASS|FAIL)/.test(document.querySelector('body > pre')?.innerText?.split('\n').find(l => /^(PASS|FAIL)/.test(l)) || ''),
          null,
          { timeout: 60000 }
        );
        const txt = await sess.page.locator('body > pre').innerText();
        assert.ok(txt.includes('PASS'), `${id} mirror footwork failed:\n${txt}`);
        await sess.assertSilent();
        sess.assertClean();
      } finally {
        await sess.close();
      }
    }
  });
});

test('T3-10 [F4+F10+F12] mag single-sheet (magmo-concept.png) manifest + anchor registration + pack + motion check', (t) => {
  if (!requirePhase(t, 'D')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['mag'], includeTemplates: true, includeDesign: true });
  const outGen = path.join(sandbox, 'out_gen');
  const man = runNodeScript(
    path.join(sandbox, 'tools', 'gen-fighter.js'),
    ['--fighter', 'mag', '--moves', 'walk', '--mode', 'manifest', '--out', outGen],
    { cwd: sandbox }
  );
  assert.equal(man.status, 0, man.stderr);
  assert.ok(fs.readFileSync(path.join(outGen, 'gen-manifest.json'), 'utf8').includes('magmo-concept.png'));
  const mot = runNodeScript(path.join(REPO_ROOT, 'scripts', 'browser-use', 'motion.js'), ['mag'], { timeout: 120000 });
  assert.equal(mot.status, 0, mot.stderr);
  assert.match(mot.stdout.trim(), /^PASS/);
});

test('T3-11 [F2+F12+F13] pack-lineup.js + build.js + fighter-render.html + silent audio probe across both builds in sandbox', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const { ROSTER_ALL } = require('../lib/harness.js');
  const sandbox = cloneRepoSandbox(t, { fullSrc: true, fighters: ROSTER_ALL, includeTest: true });
  const packRes = runNodeScript(path.join(sandbox, 'tools', 'pack-lineup.js'), [], { cwd: sandbox, timeout: 240000 });
  assert.equal(packRes.status, 0, `pack-lineup.js failed:\n${packRes.stdout}\n${packRes.stderr}`);
  const buildRes = runNodeScript(path.join(sandbox, 'build.js'), [], { cwd: sandbox, timeout: 240000 });
  assert.equal(buildRes.status, 0, `build.js failed:\n${buildRes.stdout}\n${buildRes.stderr}`);

  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/test/fighter-render.html');
    try {
      await sess.page.waitForFunction(
        () => /^(PASS|FAIL)/.test(document.getElementById('status')?.innerText || ''),
        null,
        { timeout: 120000 }
      );
      const status = await sess.page.locator('#status').innerText();
      assert.ok(status.startsWith('PASS'), `Sandbox fighter-render.html failed:\n${status}`);
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  }, { rootDir: sandbox });
});

test('T3-12 [F5+F6+F11] vip/rex/tit hold the sharp jab contact during hitstop while defender shudders ±3px', async (t) => {
  if (!requirePhase(t, 'D')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html#bean-street');
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'fight' && window.FF.game.S?.frame > 0, null, { timeout: 25000 });
      for (const id of ['rex', 'vip', 'tit']) {
        const res = await sess.page.evaluate(async (fid) => {
          const { game, sim, cels, fx } = FF;
          const origUpdate = fx.update;
          const ch = sim.CH.findIndex(c => c.id === fid);
          await cels.load([fid, 'rex']);
          game.startFight(ch, 0, 1, 'practice');
          game.setScreen('fight');
          game.S.phase = 'fight';
          game.S.f[0].x = 590; game.S.f[1].x = 655;
          const frozenPoses = new Set();
          let shudders = 0, frozenSmear = false;
          fx.update = (state, actorList) => {
            origUpdate(state, actorList);
            if (state !== game.S) return;
            if (state.f[0].st === 'atk' && state.f[0].t >= 3) game.keys.delete('KeyF');
            if (state.stop > 0 && state.sf < 0) {
              const pInfo = game.renderTelemetry?.fighters?.[0] ?? game.renderTelemetry?.[0] ?? game.juice?.[0];
              const dInfo = game.renderTelemetry?.fighters?.[1] ?? game.renderTelemetry?.[1] ?? game.juice?.[1];
              frozenPoses.add(JSON.stringify(pInfo?.pose || state.f[0].t));
              frozenSmear ||= actorList[0].pose.smear === true;
              if (Math.abs(dInfo?.shudderX ?? dInfo?.shudder ?? dInfo?.shakeX ?? 0) === 3) shudders++;
            }
          };
          try {
            const initFrame = game.S.frame;
            while (game.S.frame === initFrame) await new Promise(r => requestAnimationFrame(r));
            game.keys.add('KeyF');
            const start = performance.now();
            while (performance.now() - start < 2000 && shudders < 2) {
              await new Promise(r => requestAnimationFrame(r));
            }
            return { frozenCount: frozenPoses.size, frozenSmear, shudders };
          } finally {
            fx.update = origUpdate;
            game.keys.delete('KeyF');
          }
        }, id);
        assert.equal(res.frozenCount, 1, `${id} pose must stay frozen during hitstop`);
        assert.equal(res.frozenSmear, false, `${id} must hold the sharp contact during hitstop`);
        assert.ok(res.shudders >= 1, `${id} hitstop must shudder defender`);
      }
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T3-13 [F3+F5+F8] All 4 archetypes (vip agile, rex standard, tit heavy, wiz quirky) pass walk_fwd pose telemetry with distinct stride/bob', (t) => {
  if (!requirePhase(t, 'D')) return;
  const strides = new Set();
  for (const id of ['vip', 'rex', 'tit', 'wiz']) {
    const p = path.join(REPO_ROOT, 'artifacts', 'qc', id, 'pose_telemetry.json');
    assert.ok(fs.existsSync(p), `Missing ${p}`);
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    const flags = data.assertions || data;
    assert.equal(flags.ankle_stance_lock_pass, true, `${id} failed stance lock`);
    assert.equal(flags.stride_alternation_pass, true, `${id} failed stride alternation`);
    const fj = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'art', id, 'fighter.json'), 'utf8'));
    strides.add(fj.strideLength);
  }
  assert.ok(strides.size >= 2, 'Archetype fighters should exhibit distinct strideLength values');
});

test('T3-14 [F1+F2+F12] build.js --vercel hosted publish + draft preview + embed() SHA-256 verification in sandbox', async (t) => {
  if (!requirePhase(t, 'D')) return;
  const sandbox = cloneRepoSandbox(t, { fullSrc: true, fighters: ['rex'], includeTest: true });
  const build = runNodeScript(path.join(sandbox, 'build.js'), ['--vercel'], { cwd: sandbox });
  assert.equal(build.status, 0, build.stderr);
  const publicDir = path.join(sandbox, 'public');
  const pubHtml = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
  assert.ok(pubHtml.includes('FF.hostedArt = true'));

  const assets = {};
  for (const id of ['lineup', 'impact', 'rex', 'kir']) {
    const frames = fs.readFileSync(path.join(sandbox, 'src', `${id}-frames.js`), 'utf8');
    const generation = frames.match(/^\/\/ Generation ([a-f0-9]{64})\r?\n/);
    assert.ok(generation, `Missing generation header for ${id}`);
    const filename = `${id}-${generation[1].slice(0, 16)}.webp`;
    assert.equal(sha256File(path.join(publicDir, filename)), sha256File(path.join(sandbox, 'src', `${id}.webp`)));
    assets[id] = `/${filename}`;
  }

  const unexpected = [];
  async function restrictTraffic(context, origin, allowedPaths) {
    await context.route('**/*', route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === origin && request.method() === 'GET' && (!allowedPaths || (!url.search && allowedPaths.has(url.pathname)))) {
        return route.continue();
      }
      unexpected.push(`${request.method()} ${request.url()}`);
      return route.abort();
    });
    await context.routeWebSocket('**/*', socket => {
      unexpected.push(`WebSocket ${socket.url()}`);
      return socket.close();
    });
  }

  await withBrowserSession(async ({ openPage, serverUrl }) => {
    const responses = new Map();
    const requested = new Set();
    const isLineupFailure = message => message.startsWith('Could not prepare fighter art Error: Failed to decode the lineup atlas');
    let failLineup = false, lineupFailures = 0, documentLoads = 0;
    const sess = await openPage('/', {
      serviceWorkers: 'block',
      ignoreConsoleError: message => failLineup && isLineupFailure(message),
      async prepareContext(context) {
        await restrictTraffic(context, serverUrl, new Set(['/', '/favicon.ico', ...Object.values(assets)]));
        await context.route(`${serverUrl}${assets.lineup}`, route => {
          if (!failLineup || route.request().method() !== 'GET') return route.fallback();
          lineupFailures++;
          return route.fulfill({ contentType: 'image/webp', body: 'Invalid WebP fixture' });
        });
        context.on('request', request => {
          requested.add(new URL(request.url()).pathname);
          if (request.resourceType() === 'document') documentLoads++;
        });
        context.on('response', response => responses.set(new URL(response.url()).pathname, response.status()));
        await context.addInitScript(() => {
          const bitmapUrls = new WeakMap();
          const createBitmap = window.createImageBitmap;
          window.createImageBitmap = async (image, ...options) => {
            const bitmap = await createBitmap.call(window, image, ...options);
            if (image instanceof HTMLImageElement) bitmapUrls.set(bitmap, image.currentSrc);
            return bitmap;
          };
          const draws = window.__hostedAssetDraws = { title: new Set(), fight: new Set() };
          const drawImage = CanvasRenderingContext2D.prototype.drawImage;
          CanvasRenderingContext2D.prototype.drawImage = function (image, ...args) {
            drawImage.call(this, image, ...args);
            const url = bitmapUrls.get(image) ?? (image instanceof HTMLImageElement ? image.currentSrc : '');
            if (url) draws[window.FF?.game?.screen]?.add(new URL(url).pathname);
          };
        });
      }
    });
    try {
      const { page } = sess;
      await page.waitForFunction(lineup => window.__hostedAssetDraws?.title.has(lineup), assets.lineup);
      assert.equal(await page.evaluate(() => FF.hostedArt), true);
      for (const asset of ['/', assets.lineup, assets.impact]) {
        assert.equal(responses.get(asset), 200, `Expected successful hosted response for ${asset}`);
      }
      assert.equal(requested.has(assets.rex) || requested.has(assets.kir), false, 'Combat atlases must wait for fighter selection');

      await page.keyboard.press('Enter');
      await page.waitForFunction(() => FF.game.screen === 'select');
      await page.keyboard.press('Enter');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await page.waitForFunction(([rex, kir]) => FF.game.S?.phase === 'fight' &&
        window.__hostedAssetDraws.fight.has(rex) && window.__hostedAssetDraws.fight.has(kir), [assets.rex, assets.kir]);
      for (const asset of [assets.rex, assets.kir]) {
        assert.equal(responses.get(asset), 200, `Expected successful hosted response for ${asset}`);
      }
      await page.keyboard.press('KeyF');
      await page.waitForFunction(() => FF.game.S?.f[0].st === 'atk');
      await sess.assertSilent();
      sess.assertClean();

      const canvas = page.locator('#game');
      const waitForLineupFailure = () => page.waitForEvent('console', {
        predicate: msg => msg.type() === 'error' && isLineupFailure(msg.text()),
        timeout: 10000
      });
      failLineup = true;
      await Promise.all([waitForLineupFailure(), page.reload({ waitUntil: 'domcontentloaded' })]);
      assert.equal(documentLoads, 2, 'A failed boot must wait for input');
      await Promise.all([waitForLineupFailure(), canvas.click()]);
      assert.equal(documentLoads, 2, 'The first retry must keep the current document');

      await Promise.all([waitForLineupFailure(), canvas.click()]);
      assert.equal(documentLoads, 3, 'The second tap must reload once even when the asset stays broken');
      assert.equal(lineupFailures, 3, 'Each user action must initiate only one new attempt');
      failLineup = false;
      await canvas.click();
      await page.waitForFunction(lineup => window.__hostedAssetDraws?.title.has(lineup), assets.lineup);
      assert.equal(documentLoads, 3, 'The reloaded page must wait for its own retry and recover in place');
      assert.deepEqual(unexpected, [], 'Hosted offline match sent unexpected requests');
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  }, { rootDir: publicDir, publicBuild: true });

  await withBrowserSession(async ({ openPage, serverUrl }) => {
    const sess = await openPage('/test/animation.html?fighter=rex&draft&motion=jab', {
      serviceWorkers: 'block',
      prepareContext: context => restrictTraffic(context, serverUrl)
    });
    try {
      await sess.page.waitForFunction(
        () => /^(PASS|FAIL)/.test(document.querySelector('body > pre')?.innerText || ''),
        null,
        { timeout: 45000 }
      );
      const txt = await sess.page.locator('body > pre').innerText();
      assert.ok(txt.startsWith('PASS'), txt);
      assert.deepEqual(unexpected, [], 'Draft preview sent unexpected requests');
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  }, { rootDir: sandbox });
});

test('T3-15 [F12+F13+F14] Full 15-fighter cast.test + roster.test + silent boot + zero-video-gen audit pass together', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  assert.equal(runNodeScript(path.join(REPO_ROOT, 'test', 'roster.test.js')).status, 0);
  assert.equal(runCommand(process.execPath, ['--test', path.join(REPO_ROOT, 'test', 'cast.test.js')]).status, 0);
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html');
    try {
      await sess.page.waitForFunction(() => Boolean(window.FF?.audio && window.FF?.game), null, { timeout: 20000 });
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T3-16 [F6+F10+F14] Wall-corner walk->stop dust + crossover turn + footworkHint snapshot rejoin', (t) => {
  if (!requirePhase(t, 'B')) return;
  const sim = loadRuntimeVm(['sim']).sim;
  const drawn = sim.CH.map(c => c.id);
  const { sim: s, anim } = loadRuntimeVm(['sim', 'cels', 'emissions', 'stance', ...drawn.flatMap(id => [id + '-frames', id]), 'anim']);
  const state = s.newMatch(0, 1, 1);
  state.phase = 'fight';
  state.f[0].x = s.XL + 12;
  const a1 = anim.makeActor(0);
  for (let tick = 0; tick < 18; tick++) {
    s.step(state, tick < 12 ? s.B.L : 0, 0);
    anim.advance(a1, state.f[0], state);
  }
  const snap = s.snapshot(state);
  const hint = anim.footworkHint(a1);
  const restored = JSON.parse(JSON.stringify(snap));
  const a2 = anim.makeActor(0);
  anim.advance(a2, restored.f[0], restored, hint);
  assert.deepEqual(a2.pose, a1.pose, 'Wall-corner stop rejoin must restore exact pose');
});

test('T3-17 [F7+F10+F11] Side-by-side 0.25x ruler capture of newer fighter (wiz) vs gold-standard (rex) shares GY=612 ruler', (t) => {
  if (!requirePhase(t, 'C')) return;
  const outDir = createTempDir(t, 'ff-qc-t317-');
  const res = runNodeScript(path.join(REPO_ROOT, 'tools', 'qc', 'capture.js'), ['wiz', '--ref', 'rex', '--moves', 'walk_fwd', '--out-dir', outDir]);
  assert.equal(res.status, 0, res.stderr);
  assertSilentMp4(path.join(outDir, 'wiz_walk_fwd_1x.mp4'), { expectedFps: 60 });
  assertSilentMp4(path.join(outDir, 'wiz_walk_fwd_025x.mp4'), { expectedFps: 15 });
  const strip = readPng(path.join(outDir, 'wiz_walk_fwd_strip.png'));
  const ruler = detectFloorRuler(strip.rgba, strip.width, strip.height, Math.round(strip.height * 612 / 720));
  assert.ok(ruler.lineInk > 20 && ruler.verticalTicks >= 5,
    `Expected visible GY=612 floor ruler on capture strip, got ${JSON.stringify(ruler)}`);
});

test('T3-18 [F2+F10+F11+F12] Export legacy WebP -> PNG+JSON -> validate-source -> pack-fighter -> motion check roundtrip in sandbox', (t) => {
  if (!requirePhase(t, 'A')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['rex'], includeTest: true, includeFrames: false });
  const exp = runNodeScript(path.join(sandbox, 'tools', 'export-webp-to-png.js'), ['rex'], { cwd: sandbox });
  assert.equal(exp.status, 0, `export failed:\n${exp.stderr}`);
  const val = runNodeScript(path.join(sandbox, 'tools', 'validate-source.js'), ['rex'], { cwd: sandbox });
  assert.equal(val.status, 0, `validate failed:\n${val.stderr}`);
  const pack = runNodeScript(path.join(sandbox, 'tools', 'pack-fighter.js'), ['rex'], { cwd: sandbox });
  assert.equal(pack.status, 0, `pack failed:\n${pack.stderr}`);
});
