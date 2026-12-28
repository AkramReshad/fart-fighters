'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const { REPO_ROOT, requirePhase, withBrowserSession } = require('../lib/harness.js');
const { cloneRepoSandbox, writeSyntheticFighterPng } = require('../lib/sandbox.js');
const { runNodeScript } = require('../lib/cli-probes.js');

test('T2-25 [F5] Smear cel lasting > 2 ticks or placed on idle/non-strike tick is flagged by validate-source.js', (t) => {
  if (!requirePhase(t, 'B')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['rex'] });
  const moveDir = path.join(sandbox, 'art', 'rex', 'frames', 'jab');
  fs.mkdirSync(moveDir, { recursive: true });
  writeSyntheticFighterPng(path.join(moveDir, '001.png'));
  fs.writeFileSync(path.join(sandbox, 'art', 'rex', 'fighter.json'), JSON.stringify({
    schemaVersion: 1, id: 'rex', archetype: 'standard', scale: 1.44, density: 0.968,
    strideLength: 64, atlasReady: ['webp', 'astc', 'ktx2'], coveredMoves: ['jab'], legacySheets: 'layout.json'
  }));
  fs.writeFileSync(path.join(moveDir, 'move.json'), JSON.stringify({
    schemaVersion: 1, fighter: 'rex', archetype: 'standard', move: 'jab', format: 'png-frames',
    atlasReady: ['webp', 'astc', 'ktx2'], strideLength: 64, cycleTicks: 5,
    poses: [{
      id: 'jab_smear', file: '001.png', width: 360, height: 360, pivot: { x: 180, y: 340 }, dx: 0, lift: 0,
      footPlant: { planted: 'lead', anchorX: 16, anchorY: 0 },
      anchors: { head: [10, 240], hip: [0, 130], butt: [-18, 126], vent: [-22, 124] },
      smear: true
    }],
    timeline: [{ tick: 0, duration: 5, pose: 'jab_smear', phase: 'smear', footPlantTick: false, brakeTick: false, dust: false }],
    boxes: { hurt: [[-27, 0, 54, 178]], hit: [{ startTick: 0, endTick: 3, box: [14, 96, 72, 32] }] }
  }));

  const res = runNodeScript(path.join(sandbox, 'tools', 'validate-source.js'), ['rex'], { cwd: sandbox });
  assert.notEqual(res.status, 0, 'Smear cel with duration > 2 ticks must be rejected');
});

test('T2-26 [F5] 1-tick pop boundary: > 7.5% height or > 8% outline jump for 1 tick triggers motion-check failure', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html');
    try {
      await sess.page.waitForFunction(() => Boolean(window.FF?.game && window.FF?.cels), null, { timeout: 20000 });
      await sess.page.addScriptTag({ url: '/test/strike-check.js' });
      await sess.page.addScriptTag({ url: '/test/footwork-check.js' });
      await sess.page.addScriptTag({ url: '/test/motion-check.js' });
      const popDetected = await sess.page.evaluate(async () => {
        await FF.cels.load(['rex']);
        const art = FF.cels.get('rex');
        const origAdvance = art.advance;
        // Inject a synthetic 1-tick pop on jab tick 2
        art.advance = (actor, f, s, hint) => {
          origAdvance(actor, f, s, hint);
          if (f.st === 'atk' && f.mv === 'jab' && f.t === 2) {
            actor.pose = { ...actor.pose, lift: 35 };
          }
        };
        try {
          checkMotion(FF, 0, 'jab');
          return false;
        } catch (err) {
          return /pop|step|jump|outline|height|left the floor|body jumped|head moved/i.test(err.message);
        } finally {
          art.advance = origAdvance;
        }
      });
      assert.equal(popDetected, true, 'motion-check.js must detect 1-tick pose pop');
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T2-27 [F5] Attack interrupted on tick 0 or tick 1 before smear tick transitions cleanly without orphan smear flag', async (t) => {
  if (!requirePhase(t, 'B')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html');
    try {
      await sess.page.waitForFunction(() => Boolean(window.FF?.game && window.FF?.cels), null, { timeout: 20000 });
      const res = await sess.page.evaluate(async () => {
        await FF.cels.load(['rex']);
        const { sim, anim } = FF;
        const B = sim.B;
        const S = sim.newMatch(0, 0, 1);
        S.phase = 'fight';
        S.f[0].x = 600; S.f[1].x = 670;
        const actor = anim.makeActor(0);
        // P2 starts jab earlier so P2 hits P1 on P1's jab tick 1
        sim.step(S, 0, B.P);
        for (let t = 0; t < 3; t++) sim.step(S, 0, 0);
        sim.step(S, B.P, 0); // P1 starts jab (t=0)
        sim.step(S, 0, 0);   // P2 active hit interrupts P1 at t=1
        anim.advance(actor, S.f[0], S);
        return { st: S.f[0].st, smear: !!actor.pose.smear, clip: actor.pose.clip };
      });
      assert.equal(res.st, 'hit', 'Interrupted attacker must enter hit state');
      assert.equal(res.smear, false, 'Interrupted attacker must not carry orphan smear flag into hit state');
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T2-28 [F5] Meter pressure cadence boundaries: mt=49,50,74,75,99,100 transition pressure tiers strictly at 50, 75, and 100', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html');
    try {
      await sess.page.waitForFunction(() => Boolean(window.FF?.game && window.FF?.cels), null, { timeout: 20000 });
      const cycles = await sess.page.evaluate(async () => {
        await FF.cels.load(['rex']);
        const { sim } = FF;
        const S = sim.newMatch(0, 0, 1);
        S.phase = 'fight';
        const art = FF.cels.get('rex');
        const seqFor = (mt) => {
          S.f[0].st = 'idle'; S.f[0].mt = mt;
          const out = [];
          for (let tick = 0; tick < 80; tick++) {
            S.f[0].t = tick;
            const p = art.pose(S.f[0], S);
            out.push(`${p.clip}:${p.number}`);
          }
          return out.join(',');
        };
        return {
          m49: seqFor(49), m50: seqFor(50),
          m74: seqFor(74), m75: seqFor(75),
          m99: seqFor(99), m100: seqFor(100)
        };
      });
      assert.notEqual(cycles.m49, cycles.m50, 'mt=50 must trigger pressure tier 1');
      assert.equal(cycles.m50, cycles.m74, 'mt=50..74 must share pressure tier 1');
      assert.notEqual(cycles.m74, cycles.m75, 'mt=75 must trigger pressure tier 2');
      assert.equal(cycles.m75, cycles.m99, 'mt=75..99 must share pressure tier 2');
      assert.notEqual(cycles.m99, cycles.m100, 'mt=100 must trigger pressure tier 3');
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T2-29 [F5] kick extended duration on block (blockRecovery=6) and whiff (whiffRecovery=8) keeps contact on time', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html');
    try {
      await sess.page.waitForFunction(() => Boolean(window.FF?.game && window.FF?.cels), null, { timeout: 20000 });
      const res = await sess.page.evaluate(async () => {
        await FF.cels.load(['rex']);
        const { sim, cels } = FF;
        const S = sim.newMatch(0, 0, 1);
        S.phase = 'fight';
        const f = S.f[0];
        f.st = 'atk'; f.mv = 'kick';
        const out = [];
        for (const hc of [1, 2, 0]) {
          f.hc = hc;
          const dur = sim.attackDuration(f, sim.M.kick);
          f.t = 10;
          const contactTick = cels.kickPoseTick(f);
          f.t = dur - 1;
          const endTick = cels.kickPoseTick(f);
          out.push({ hc, dur, contactTick, endTick });
        }
        return out;
      });
      assert.equal(res[0].dur, 28, 'Hit (hc=1) duration must be 28');
      assert.equal(res[1].dur, 34, 'Block (hc=2) duration must be 28+6=34');
      assert.equal(res[2].dur, 36, 'Whiff (hc=0) duration must be 28+8=36');
      assert.equal(res[0].contactTick, 10);
      assert.equal(res[1].contactTick, 10, 'Contact pose tick must stay invariant on block');
      assert.equal(res[2].contactTick, 10, 'Contact pose tick must stay invariant on whiff');
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T2-30 [F6] cels.draw with sx=0, sy=-1, sx=NaN, or omitted sx/sy clamps/defaults safely without NaN canvas corruption', async (t) => {
  if (!requirePhase(t, 'B')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html');
    try {
      await sess.page.waitForFunction(() => Boolean(window.FF?.game && window.FF?.cels), null, { timeout: 20000 });
      const pixelCounts = await sess.page.evaluate(async () => {
        await FF.cels.load(['rex']);
        const { sim, anim } = FF;
        const S = sim.newMatch(0, 0, 1);
        S.phase = 'fight';
        const actor = anim.makeActor(0);
        anim.advance(actor, S.f[0], S);
        const cv = document.createElement('canvas');
        cv.width = 400; cv.height = 400;
        const c = cv.getContext('2d', { willReadFrequently: true });
        const drawCase = (extra) => {
          c.clearRect(0, 0, 400, 400);
          anim.drawActor(c, actor, { x: 200, y: 360, face: 1, pose: actor.pose, ...extra });
          const d = c.getImageData(0, 0, 400, 400).data;
          let count = 0;
          for (let i = 3; i < d.length; i += 4) if (d[i] >= 160) count++;
          return count;
        };
        return {
          omitted: drawCase({}),
          zero: drawCase({ sx: 0, sy: 0 }),
          neg: drawCase({ sx: -1, sy: -1 }),
          nan: drawCase({ sx: Number.NaN, sy: Number.NaN })
        };
      });
      assert.ok(pixelCounts.omitted > 100);
      assert.equal(pixelCounts.zero, pixelCounts.omitted, 'sx=0,sy=0 must clamp/default safely to 1');
      assert.equal(pixelCounts.neg, pixelCounts.omitted, 'sx=-1,sy=-1 must clamp/default safely to 1');
      assert.equal(pixelCounts.nan, pixelCounts.omitted, 'sx=NaN,sy=NaN must clamp/default safely to 1');
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T2-31 [F6] Jump takeoff boundary (f.t=1,2,3,4): stretch active on f.t=1..2 (takeoffT=0..1), exact reset at f.t=3', async (t) => {
  if (!requirePhase(t, 'B')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html#bean-street');
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'fight' && window.FF.game.S?.frame > 0, null, { timeout: 25000 });
      const trace = await sess.page.evaluate(async () => {
        const { game, fx } = FF;
        const map = {};
        const origUpdate = fx.update;
        game.startFight(0, 0, 1, 'practice');
        game.setScreen('fight');
        game.S.phase = 'fight';
        fx.update = (state, actorList) => {
          origUpdate(state, actorList);
          if (state === game.S && state.f[0].st === 'jump') {
            const stepTick = state.f[0].t;
            if (stepTick >= 1 && stepTick <= 4 && !(stepTick in map)) {
              const tInfo = game.renderTelemetry?.fighters?.[0] ?? game.renderTelemetry?.[0] ?? game.juice?.[0];
              if (tInfo) {
                map[stepTick] = {
                  frame: state.frame,
                  telemetryFrame: tInfo.frame,
                  sx: tInfo.sx,
                  sy: tInfo.sy,
                  takeoffT: tInfo.takeoffT,
                  y: state.f[0].y
                };
              }
            }
          }
        };
        try {
          const initFrame = game.S.frame;
          while (game.S.frame === initFrame) {
            await new Promise(r => requestAnimationFrame(r));
          }
          game.keys.add('KeyW');
          const start = performance.now();
          while (performance.now() - start < 2500 && ![1, 2, 3, 4].every(k => k in map)) {
            await new Promise(r => requestAnimationFrame(r));
            if (game.S.f[0].st === 'jump' && game.S.f[0].t >= 4) game.keys.delete('KeyW');
          }
          return map;
        } finally {
          fx.update = origUpdate;
          game.keys.delete('KeyW');
        }
      });
      for (const tick of [1, 2]) {
        assert.ok(trace[tick] && trace[tick].sy >= 1.05 && trace[tick].sy <= 1.08, `f.t=${tick} expected stretch sy, got ${JSON.stringify(trace[tick])}`);
        assert.ok(trace[tick].sx >= 0.92 && trace[tick].sx <= 0.95, `f.t=${tick} expected stretch sx, got ${JSON.stringify(trace[tick])}`);
        assert.equal(trace[tick].takeoffT, tick - 1, `f.t=${tick} expected takeoffT=${tick - 1}, got ${JSON.stringify(trace[tick])}`);
      }
      for (const tick of [3, 4]) {
        assert.ok(trace[tick] && Math.abs(trace[tick].sy - 1) < 1e-6, `f.t=${tick} expected reset sy=1, got ${JSON.stringify(trace[tick])}`);
        assert.ok(Math.abs(trace[tick].sx - 1) < 1e-6, `f.t=${tick} expected reset sx=1, got ${JSON.stringify(trace[tick])}`);
        assert.equal(trace[tick].takeoffT, null, `f.t=${tick} expected takeoffT=null, got ${JSON.stringify(trace[tick])}`);
      }
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T2-32 [F6] Jump landing boundary (landT=0,1,2): squash active on landT=0..1, reset at landT=2', async (t) => {
  if (!requirePhase(t, 'B')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html#bean-street');
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'fight' && window.FF.game.S?.frame > 0, null, { timeout: 25000 });
      const landing = await sess.page.evaluate(async () => {
        const { game, sim, fx } = FF;
        const origUpdate = fx.update;
        game.startFight(0, 0, 1, 'practice');
        game.setScreen('fight');
        game.S.phase = 'fight';
        let jumped = false;
        const rows = [];
        fx.update = (state, actorList) => {
          origUpdate(state, actorList);
          if (state !== game.S) return;
          const f = state.f[0];
          if (f.st === 'jump') {
            jumped = true;
            game.keys.delete('KeyW');
          } else if (jumped && f.y >= sim.GY && rows.length < 4) {
            const tInfo = game.renderTelemetry?.fighters?.[0] ?? game.renderTelemetry?.[0] ?? game.juice?.[0];
            rows.push({ frame: state.frame, landT: tInfo?.landT, sx: tInfo?.sx, sy: tInfo?.sy });
          }
        };
        try {
          const initFrame = game.S.frame;
          while (game.S.frame === initFrame) await new Promise(r => requestAnimationFrame(r));
          game.keys.add('KeyW');
          const start = performance.now();
          while (performance.now() - start < 4000 && rows.length < 4) {
            await new Promise(r => requestAnimationFrame(r));
          }
          return rows;
        } finally {
          fx.update = origUpdate;
          game.keys.delete('KeyW');
        }
      });
      assert.ok(landing.length >= 3, `Expected >= 3 landing frames, got ${JSON.stringify(landing)}`);
      assert.ok(landing[0].sy >= 0.92 && landing[0].sy <= 0.95, `landT=0 sy must squash, got ${landing[0].sy}`);
      assert.ok(Math.abs(landing[2].sy - 1) < 1e-6, `landT=2 sy must reset to 1, got ${landing[2].sy}`);
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T2-33 [F6] Jump interrupted at apex by jk/airhit clears takeoff stretch without premature landing squash', async (t) => {
  if (!requirePhase(t, 'B')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html#bean-street');
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'fight' && window.FF.game.S?.frame > 0, null, { timeout: 25000 });
      const airSample = await sess.page.evaluate(async () => {
        const { game } = FF;
        game.startFight(0, 0, 1, 'practice');
        game.setScreen('fight');
        game.S.phase = 'fight';
        game.keys.add('KeyW');
        let sample = null;
        const start = performance.now();
        while (performance.now() - start < 3000) {
          await new Promise(r => requestAnimationFrame(r));
          const f = game.S.f[0];
          if (f.st === 'jump' && f.t >= 6) {
            game.keys.delete('KeyW');
            game.keys.add('KeyG');
          }
          if (f.st === 'atk' && f.mv === 'jk') {
            const tInfo = game.renderTelemetry?.fighters?.[0] ?? game.renderTelemetry?.[0] ?? game.juice?.[0];
            sample = { mv: f.mv, y: f.y, sx: tInfo?.sx ?? 1, sy: tInfo?.sy ?? 1 };
            game.keys.delete('KeyG');
            break;
          }
        }
        return sample;
      });
      assert.ok(airSample && airSample.mv === 'jk', 'Expected mid-air jump kick transition');
      assert.ok(airSample.y < 612, 'Air kick must occur above ground');
      assert.equal(airSample.sx, 1, 'No landing squash while airborne in jk');
      assert.equal(airSample.sy, 1, 'No takeoff stretch or landing squash while airborne in jk');
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T2-34 [F6] Walk -> stop brake at left/right wall does not continuously spam dust when vx=0 against wall', async (t) => {
  if (!requirePhase(t, 'B')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html#bean-street');
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'fight' && window.FF.game.S?.frame > 0, null, { timeout: 25000 });
      const wallDust = await sess.page.evaluate(async () => {
        const { game, sim, fx } = FF;
        const readDust = () => game.renderTelemetry?.dustCount ?? fx.getDustCount?.();
        game.startFight(0, 0, 1, 'practice');
        game.setScreen('fight');
        game.S.phase = 'fight';
        game.S.f[0].x = sim.XL;
        game.S.f[1].x = sim.XR;
        await new Promise(r => requestAnimationFrame(r));
        const dustStart = readDust();
        let prevDust = dustStart;
        let increaseFrames = 0;
        game.keys.add('KeyA'); // push continuously into left wall
        const t0 = game.S.frame;
        while (game.S.frame < t0 + 30) {
          await new Promise(r => requestAnimationFrame(r));
          const cur = readDust();
          if (typeof cur === 'number' && typeof prevDust === 'number' && cur > prevDust) {
            increaseFrames++;
            prevDust = cur;
          }
        }
        const dustPushEnd = readDust();
        game.keys.delete('KeyA');
        const t1 = game.S.frame;
        while (game.S.frame < t1 + 10) await new Promise(r => requestAnimationFrame(r));
        return {
          hasObservableDust: typeof dustStart === 'number' && typeof dustPushEnd === 'number',
          whilePushing: typeof dustStart === 'number' && typeof dustPushEnd === 'number' ? dustPushEnd - dustStart : -1,
          increaseFrames
        };
      });
      assert.equal(wallDust.hasObservableDust, true, 'Expected FF.game.renderTelemetry.dustCount / FF.fx.getDustCount()');
      assert.ok(wallDust.whilePushing <= 1, `Pushing into wall (vx=0) must not spam dust, got delta=${wallDust.whilePushing}`);
      assert.ok(wallDust.increaseFrames <= 1, `Pushing into wall (vx=0) must not spam across frames, got ${wallDust.increaseFrames}`);
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T2-35 [F6] Walk direction reversal every 1..32 ticks preserves footwork stability and emits dust only on plant/brake', async (t) => {
  if (!requirePhase(t, 'baseline')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/test/animation.html?fighter=rex&feet');
    try {
      await sess.page.waitForFunction(
        () => /^(PASS|FAIL)/.test(document.querySelector('body > pre')?.innerText?.split('\n').find(l => /^(PASS|FAIL)/.test(l)) || ''),
        null,
        { timeout: 60000 }
      );
      const report = await sess.page.locator('body > pre').innerText();
      assert.ok(report.includes('PASS'), `Footwork reversal check failed:\n${report}`);
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T2-36 [F6] Defender shudder persists on the last hitstop tick and stays off throughout super freeze', async (t) => {
  if (!requirePhase(t, 'B')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html#bean-street');
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'fight' && window.FF.game.S?.frame > 0, null, { timeout: 25000 });
      const res = await sess.page.evaluate(async () => {
        const { game, fx } = FF;
        const sampleFreeze = async (key, arrange) => {
          game.startFight(0, 0, 1);
          game.setScreen('fight');
          const match = game.S;
          match.phase = 'fight';
          arrange(match.f);
          const samples = [];
          const done = () => samples.at(-2)?.stop === 0;
          const origUpdate = fx.update;
          // A display refresh can run several steps. Sample each step after animation advances.
          fx.update = (state, actorList) => {
            origUpdate(state, actorList);
            if (state !== match) return;
            game.keys.delete(key);
            if (done() || (!samples.length && state.stop === 0)) return;
            const { frame, stop, sf } = state;
            const { st, t } = state.f[1];
            const { frame: renderFrame, hitstop, shudderX } = game.renderTelemetry[1];
            samples.push({ frame, stop, sf, st, t, renderFrame, hitstop, shudderX });
          };
          game.keys.add(key);
          try {
            const deadline = performance.now() + 3000;
            while (!done() && performance.now() < deadline) {
              await new Promise(r => requestAnimationFrame(r));
            }
            return samples;
          } finally {
            fx.update = origUpdate;
            game.keys.delete(key);
          }
        };
        return {
          hit: await sampleFreeze('KeyF', ([attacker, defender]) => {
            attacker.x = 500;
            defender.x = 575;
          }),
          super: await sampleFreeze('KeyT', ([attacker, defender]) => {
            attacker.mt = 100;
            defender.st = 'hit';
            defender.stun = 10;
          })
        };
      });
      for (const [scenario, samples] of Object.entries(res)) {
        assert.ok(samples[0]?.stop > 1, `${scenario} must start a multi-tick freeze`);
        assert.deepEqual(samples.slice(-3).map(s => s.stop), [1, 0, 0], `${scenario} must freeze and then resume`);
        const [active, frozen, resumed] = samples.slice(-3);
        assert.deepEqual(samples.map(s => s.renderFrame), samples.map(s => s.frame), `${scenario} must sample current telemetry`);
        assert.ok(samples.every(s => s.st === 'hit'), `${scenario} must keep the defender in hitstun`);
        assert.equal(frozen.t, active.t, `${scenario} must keep the reaction clock frozen as stop reaches zero`);
        assert.equal(resumed.t, frozen.t + 1, `${scenario} must resume the reaction clock on the next tick`);
      }
      const [active, frozen, resumed] = res.hit.slice(-3);
      assert.deepEqual([active.hitstop, frozen.hitstop, resumed.hitstop], [true, true, false],
        'Hitstop presentation must include the last frozen tick and clear on recovery');
      assert.equal(Math.abs(active.shudderX), 3, 'Defender must shudder at stop=1');
      assert.equal(frozen.shudderX, -active.shudderX, 'Defender must shudder on the last frozen tick');
      assert.equal(resumed.shudderX, 0, 'Defender must stop shuddering when hitstun resumes');
      assert.equal(res.super.at(-3).sf, 0, 'P1 super freeze must remain active at stop=1');
      for (const sample of res.super) {
        assert.equal(sample.hitstop, false, `Super freeze must suppress hitstop presentation at stop=${sample.stop}`);
        assert.equal(sample.shudderX, 0, `Super freeze must suppress shudder at stop=${sample.stop}`);
      }
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T2-37 [F6] Blocked attack hitstop (f.st === block) triggers defender shudder while sim.js f.x stays invariant', async (t) => {
  if (!requirePhase(t, 'B')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html#bean-street');
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'fight' && window.FF.game.S?.frame > 0, null, { timeout: 25000 });
      const res = await sess.page.evaluate(async () => {
        const { game, fx } = FF;
        const origUpdate = fx.update;
        game.startFight(0, 0, 1, 'practice');
        game.setScreen('fight');
        game.S.phase = 'fight';
        game.S.stop = 3;
        game.S.sf = -1;
        game.S.f[1].st = 'block';
        game.S.f[1].bt = 6;
        const beforeX = game.S.f[1].x;
        const startFrame = game.S.frame;
        let captured = null;
        fx.update = (state, actorList) => {
          origUpdate(state, actorList);
          if (captured === null && state === game.S && state.frame > startFrame) {
            const def = game.renderTelemetry?.fighters?.[1] ?? game.renderTelemetry?.[1] ?? game.juice?.[1];
            captured = {
              shudder: def?.shudderX ?? def?.shudder ?? def?.shakeX ?? 0,
              beforeX,
              afterX: state.f[1].x
            };
          }
        };
        try {
          const start = performance.now();
          while (captured === null && performance.now() - start < 2000) {
            await new Promise(r => requestAnimationFrame(r));
          }
          return captured ?? { shudder: 0, beforeX, afterX: game.S.f[1].x };
        } finally {
          fx.update = origUpdate;
        }
      });
      assert.equal(Math.abs(res.shudder), 3, `Block hitstop must shudder ±3px, got ${res.shudder}`);
      assert.equal(res.afterX, res.beforeX, 'sim.js f.x must not be mutated by render shudder');
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});
