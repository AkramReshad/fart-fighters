'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const {
  REPO_ROOT,
  ROSTER_ALL,
  COVERED_MOVES,
  requirePhase,
  withBrowserSession,
  loadSimVm
} = require('../lib/harness.js');

test('T1-22 [F5] stance.js consumes compiled FF.<id>Meta timelines for covered moves', async (t) => {
  if (!requirePhase(t, 'D')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html');
    try {
      await sess.page.waitForFunction(() => Boolean(window.FF?.game && window.FF?.cels), null, { timeout: 20000 });
      const result = await sess.page.evaluate(async () => {
        await FF.cels.load(['rex']);
        const meta = FF.rexMeta;
        if (!meta) return { hasMeta: false };
        const state = FF.sim.newMatch(0, 0, 1);
        state.phase = 'fight';
        const actor = FF.anim.makeActor(0);
        state.f[0].st = 'atk';
        state.f[0].mv = 'jab';
        const poses = [];
        for (let tick = 0; tick < 8; tick++) {
          state.f[0].t = tick;
          FF.anim.advance(actor, state.f[0], state);
          poses.push({ tick, clip: actor.pose.clip, number: actor.pose.number, smear: !!actor.pose.smear });
        }
        return { hasMeta: true, metaMoves: Object.keys(meta.moves || meta), poses };
      });
      assert.equal(result.hasMeta, true, 'Expected compiled FF.rexMeta to be loaded in game bundle');
      assert.ok(result.metaMoves.length > 0, 'Expected covered move metadata entries');
      assert.ok(result.poses.some(p => p.smear), 'Expected runtime pose to surface smear flag on active jab tick');
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T1-23 [F5] Covered jab and kick across all 15 fighters include dedicated 1-frame smear cel on active swing/impact tick', (t) => {
  if (!requirePhase(t, 'D')) return;
  for (const id of ROSTER_ALL) {
    for (const move of ['jab', 'kick']) {
      const moveJson = path.join(REPO_ROOT, 'art', id, 'frames', move, 'move.json');
      assert.ok(fs.existsSync(moveJson), `Missing ${moveJson}`);
      const meta = JSON.parse(fs.readFileSync(moveJson, 'utf8'));
      const smearPoses = new Set(meta.poses.filter(p => p.smear === true).map(p => p.id));
      assert.ok(smearPoses.size >= 1, `${id}/${move} must define at least one smear: true pose`);
      const smearEntries = meta.timeline.filter(row => smearPoses.has(row.pose) || row.phase === 'smear');
      assert.ok(smearEntries.length >= 1, `${id}/${move} timeline must reference smear pose`);
      for (const entry of smearEntries) {
        assert.equal(entry.duration, 1, `Smear cel in ${id}/${move} must have duration 1 tick, got ${entry.duration}`);
      }
    }
  }
});

test('T1-24 [F5] Covered moves across all 15 fighters exhibit multi-tick holds and 1-2 tick transition snaps', (t) => {
  if (!requirePhase(t, 'D')) return;
  for (const id of ROSTER_ALL) {
    for (const move of COVERED_MOVES) {
      const moveJson = path.join(REPO_ROOT, 'art', id, 'frames', move, 'move.json');
      assert.ok(fs.existsSync(moveJson), `Missing ${moveJson}`);
      const meta = JSON.parse(fs.readFileSync(moveJson, 'utf8'));
      const durations = meta.timeline.map(r => r.duration);
      assert.ok(durations.some(d => d >= 2), `${id}/${move} must hold key poses >= 2 ticks`);
      const snaps = meta.timeline.filter(r => r.phase === 'transition_snap' || r.phase === 'smear');
      if (move !== 'guard') {
        assert.ok(snaps.length >= 1, `${id}/${move} must include at least one transition_snap or smear entry`);
        for (const s of snaps) {
          assert.ok(s.duration >= 1 && s.duration <= 2, `${id}/${move} snap duration must be 1-2 ticks, got ${s.duration}`);
        }
      }
    }
  }
});

test('T1-25 [F5] jab -> jab2 -> kick chain preserves arcade cadence without linear interpolation', async (t) => {
  if (!requirePhase(t, 'D')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html');
    try {
      await sess.page.waitForFunction(() => Boolean(window.FF?.game && window.FF?.cels), null, { timeout: 20000 });
      const chain = await sess.page.evaluate(async () => {
        await FF.cels.load(['rex']);
        const { sim, anim } = FF;
        const B = sim.B;
        const S = sim.newMatch(0, 0, 1);
        S.phase = 'fight';
        S.f[0].x = 590;
        S.f[1].x = 650;
        const actor = anim.makeActor(0);
        const trace = [];
        for (let tick = 0; tick < 55; tick++) {
          let input = 0;
          if (tick === 0) input = B.P;
          else if (tick === 6) input = B.P;
          else if (tick === 13) input = B.K;
          sim.step(S, input, 0);
          anim.advance(actor, S.f[0], S);
          trace.push({ tick, mv: S.f[0].mv, t: S.f[0].t, clip: actor.pose.clip, num: actor.pose.number, smear: !!actor.pose.smear });
        }
        return trace;
      });
      const movesSeen = new Set(chain.map(x => x.mv).filter(Boolean));
      assert.ok(movesSeen.has('jab') && movesSeen.has('jab2') && movesSeen.has('kick'),
        `Expected jab -> jab2 -> kick chain, saw: ${[...movesSeen].join(', ')}`);
      const smearCount = chain.filter(x => x.smear).length;
      assert.ok(smearCount >= 2, `Expected smear cels in jab/jab2/kick chain, saw ${smearCount}`);
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T1-26 [F5] sim.js combat hitboxes, damage, and dur remain deterministic across stance presentation', (t) => {
  if (!requirePhase(t, 'B')) return;
  const sim = loadSimVm();
  const runOnce = () => {
    const S = sim.newMatch(0, 2, 1);
    S.phase = 'fight';
    S.f[0].x = 580; S.f[1].x = 690;
    const checks = [];
    for (let tick = 0; tick < 90; tick++) {
      const a = tick === 0 ? sim.B.P : tick === 5 ? sim.B.P : tick === 12 ? sim.B.K : 0;
      const b = tick >= 30 && tick < 50 ? sim.B.L : 0;
      sim.step(S, a, b);
      checks.push(sim.checksum(S));
    }
    return { hp1: S.f[1].hp, checks };
  };
  const r1 = runOnce();
  const r2 = runOnce();
  assert.deepEqual(r1, r2, 'sim.js checksums must be 100% deterministic');
  assert.ok(r1.hp1 < 100, 'Expected jab->jab2->kick chain to deal damage to opponent');
});

test('T1-27 [F6] cels.js draw(ctx, actor, { sx, sy }) anchors scaling at (o.x, o.y) floor contact', async (t) => {
  if (!requirePhase(t, 'B')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html');
    try {
      await sess.page.waitForFunction(() => Boolean(window.FF?.game && window.FF?.cels), null, { timeout: 20000 });
      const res = await sess.page.evaluate(async () => {
        await FF.cels.load(['rex']);
        const { sim, anim } = FF;
        const S = sim.newMatch(0, 0, 1);
        S.phase = 'fight';
        const actor = anim.makeActor(0);
        anim.advance(actor, S.f[0], S);
        const cv = document.createElement('canvas');
        cv.width = 480; cv.height = 480;
        const c = cv.getContext('2d', { willReadFrequently: true });
        const floor = 400;

        const bounds = (sx, sy) => {
          c.clearRect(0, 0, 480, 480);
          anim.drawActor(c, actor, { x: 240, y: floor, face: 1, pose: actor.pose, sx, sy });
          const d = c.getImageData(0, 0, 480, 480).data;
          let minY = 480, maxY = -1;
          for (let y = 0; y < 480; y++) {
            for (let x = 0; x < 480; x++) {
              if (d[(y * 480 + x) * 4 + 3] >= 160) {
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
              }
            }
          }
          return { minY, maxY, height: maxY - minY + 1 };
        };

        return { base: bounds(1, 1), stretched: bounds(0.93, 1.07), squashed: bounds(1.07, 0.93), floor };
      });
      assert.ok(Math.abs(res.stretched.maxY - res.base.maxY) <= 2,
        `Stretch must remain floor-pinned: base maxY=${res.base.maxY}, stretched maxY=${res.stretched.maxY}`);
      assert.ok(Math.abs(res.squashed.maxY - res.base.maxY) <= 2,
        `Squash must remain floor-pinned: base maxY=${res.base.maxY}, squashed maxY=${res.squashed.maxY}`);
      assert.ok(res.stretched.height > res.base.height + 4, 'sy=1.07 must visibly increase drawn height');
      assert.ok(res.squashed.height < res.base.height - 4, 'sy=0.93 must visibly decrease drawn height');
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T1-28 [F6] Jump takeoff (f.t=1..2, takeoffT=0..1) applies 2-tick 5-8% vertical stretch via render telemetry', async (t) => {
  if (!requirePhase(t, 'B')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html#bean-street');
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'fight' && window.FF.game.S?.frame > 0, null, { timeout: 25000 });
      const samples = await sess.page.evaluate(async () => {
        const { game, fx } = FF;
        const out = [];
        const seenTicks = new Set();
        const origUpdate = fx.update;
        game.startFight(0, 0, 1, 'practice');
        game.setScreen('fight');
        game.S.phase = 'fight';
        fx.update = (state, actorList) => {
          origUpdate(state, actorList);
          if (state === game.S && state.f[0].st === 'jump') {
            const stepTick = state.f[0].t;
            if (!seenTicks.has(stepTick) && out.length < 4) {
              seenTicks.add(stepTick);
              const tInfo = game.renderTelemetry?.fighters?.[0] ?? game.renderTelemetry?.[0] ?? game.juice?.[0];
              out.push({ t: stepTick, takeoffT: tInfo?.takeoffT, sx: tInfo?.sx, sy: tInfo?.sy });
            }
          }
        };
        try {
          const initFrame = game.S.frame;
          while (game.S.frame === initFrame) await new Promise(r => requestAnimationFrame(r));
          game.keys.add('KeyW');
          const start = performance.now();
          while (performance.now() - start < 2500 && !([1, 2, 3].every(k => seenTicks.has(k)) && out.length >= 3)) {
            await new Promise(r => requestAnimationFrame(r));
            if (game.S.f[0].st === 'jump' && game.S.f[0].t >= 3) game.keys.delete('KeyW');
          }
          return out;
        } finally {
          fx.update = origUpdate;
          game.keys.delete('KeyW');
        }
      });
      assert.ok(samples.length >= 3, `Expected >= 3 jump ticks sampled, got ${JSON.stringify(samples)}`);
      assert.ok(samples.some(x => x.t >= 1 && x.t <= 2), `Expected jump takeoff ticks t=1..2 sampled, got ${JSON.stringify(samples)}`);
      for (const s of samples.filter(x => x.t >= 1 && x.t <= 2)) {
        assert.ok(s.sx >= 0.92 && s.sx <= 0.95, `Takeoff f.t=${s.t} sx must be in [0.92,0.95], got ${s.sx}`);
        assert.ok(s.sy >= 1.05 && s.sy <= 1.08, `Takeoff f.t=${s.t} sy must be in [1.05,1.08], got ${s.sy}`);
      }
      const post = samples.find(x => x.t >= 3);
      assert.ok(post && Math.abs(post.sx - 1) < 1e-6 && Math.abs(post.sy - 1) < 1e-6,
        `Stretch must reset to (1,1) by f.t>=3, got ${JSON.stringify(post)}`);
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T1-29 [F6] Jump landing (landT=0..1) applies 2-tick 5-8% squash with soles pinned on GY=612', async (t) => {
  if (!requirePhase(t, 'B')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html#bean-street');
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'fight' && window.FF.game.S?.frame > 0, null, { timeout: 25000 });
      const res = await sess.page.evaluate(async () => {
        const { game, sim, anim, fx } = FF;
        const origUpdate = fx.update;
        game.startFight(0, 0, 1, 'practice');
        game.setScreen('fight');
        game.S.phase = 'fight';
        let airSeen = false;
        const landing = [];
        fx.update = (state, actorList) => {
          origUpdate(state, actorList);
          if (state !== game.S) return;
          const f = state.f[0];
          if (f.st === 'jump') {
            airSeen = true;
            game.keys.delete('KeyW');
          } else if (airSeen && f.y >= sim.GY && landing.length < 3) {
            const tInfo = game.renderTelemetry?.fighters?.[0] ?? game.renderTelemetry?.[0] ?? game.juice?.[0];
            landing.push({ frame: state.frame, t: f.t, landT: tInfo?.landT, sx: tInfo?.sx, sy: tInfo?.sy, pose: tInfo?.pose });
          }
        };
        try {
          const initFrame = game.S.frame;
          while (game.S.frame === initFrame) await new Promise(r => requestAnimationFrame(r));
          game.keys.add('KeyW');
          const start = performance.now();
          while (performance.now() - start < 4000 && landing.length < 3) {
            await new Promise(r => requestAnimationFrame(r));
          }
        } finally {
          fx.update = origUpdate;
          game.keys.delete('KeyW');
        }
        let pinCheck = null;
        if (landing.length > 0) {
          const actor = anim.makeActor(0);
          anim.advance(actor, game.S.f[0], game.S);
          const pose = landing[0].pose || actor.pose;
          const cv = document.createElement('canvas');
          cv.width = 480; cv.height = sim.H;
          const c = cv.getContext('2d', { willReadFrequently: true });
          const measureMaxY = (sx, sy) => {
            c.clearRect(0, 0, 480, sim.H);
            anim.drawActor(c, actor, { x: 240, y: sim.GY, face: 1, pose, sx, sy });
            const d = c.getImageData(0, 0, 480, sim.H).data;
            let maxY = -1;
            for (let y = 0; y < sim.H; y++) {
              for (let x = 0; x < 480; x++) {
                if (d[(y * 480 + x) * 4 + 3] >= 160 && y > maxY) maxY = y;
              }
            }
            return maxY;
          };
          pinCheck = {
            baseMaxY: measureMaxY(1, 1),
            squashMaxY: measureMaxY(landing[0].sx ?? 1.07, landing[0].sy ?? 0.93),
            gy: sim.GY
          };
        }
        return { landing, pinCheck };
      });
      assert.ok(res.landing.length >= 2, `Expected landing ticks sampled, got ${JSON.stringify(res.landing)}`);
      assert.ok(res.landing[0].sx >= 1.05 && res.landing[0].sx <= 1.08, `Landing sx must be in [1.05,1.08], got ${res.landing[0].sx}`);
      assert.ok(res.landing[0].sy >= 0.92 && res.landing[0].sy <= 0.95, `Landing sy must be in [0.92,0.95], got ${res.landing[0].sy}`);
      assert.ok(res.pinCheck && res.pinCheck.squashMaxY > 0, 'Expected visible squashed fighter pixels');
      assert.ok(Math.abs(res.pinCheck.squashMaxY - res.pinCheck.baseMaxY) <= 2,
        `Landing squash soles must stay pinned to GY=${res.pinCheck.gy}: base=${res.pinCheck.baseMaxY}, squash=${res.pinCheck.squashMaxY}`);
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T1-30 [F6] fx.js emits dust puffs deterministically on exact footPlantTick during walk', async (t) => {
  if (!requirePhase(t, 'B')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html#bean-street');
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'fight' && window.FF.game.S?.frame > 0, null, { timeout: 25000 });
      const dustInfo = await sess.page.evaluate(async () => {
        const { game, fx } = FF;
        const readDust = () => game.renderTelemetry?.dustCount ?? fx.getDustCount?.();
        game.startFight(0, 0, 1, 'practice');
        game.setScreen('fight');
        game.S.phase = 'fight';
        const initialDust = readDust();
        let prevDust = initialDust;
        let increaseFrames = 0;
        const fySamples = [];
        game.keys.add('KeyD');
        const startFrame = game.S.frame;
        while (game.S.frame < startFrame + 40) {
          await new Promise(r => requestAnimationFrame(r));
          const cur = readDust();
          if (typeof cur === 'number' && typeof prevDust === 'number' && cur > prevDust) {
            increaseFrames++;
            fySamples.push(game.S.f[0].y);
            prevDust = cur;
          }
        }
        game.keys.delete('KeyD');
        const finalDust = readDust();
        return {
          hasObservableDust: typeof initialDust === 'number' && typeof finalDust === 'number',
          delta: typeof initialDust === 'number' && typeof finalDust === 'number' ? finalDust - initialDust : -1,
          increaseFrames,
          fySamples
        };
      });
      assert.equal(dustInfo.hasObservableDust, true, 'Expected FF.game.renderTelemetry.dustCount / FF.fx.getDustCount()');
      assert.ok(dustInfo.delta >= 1, `Expected >= 1 dust emission during 40-tick walk, got ${dustInfo.delta}`);
      assert.ok(dustInfo.increaseFrames >= 1 && dustInfo.increaseFrames <= 10,
        `Expected deterministic footPlantTick dust bursts (not every tick), got ${dustInfo.increaseFrames} burst frames`);
      for (const y of dustInfo.fySamples) {
        assert.equal(Math.round(y), 612, `Walk dust must occur while grounded at GY=612, got ${y}`);
      }
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T1-31 [F6] fx.js emits dust puffs deterministically on exact brakeTick during walk -> idle stop', async (t) => {
  if (!requirePhase(t, 'B')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html#bean-street');
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'fight' && window.FF.game.S?.frame > 0, null, { timeout: 25000 });
      const brakeDust = await sess.page.evaluate(async () => {
        const { game, fx } = FF;
        const readDust = () => game.renderTelemetry?.dustCount ?? fx.getDustCount?.();
        game.startFight(0, 0, 1, 'practice');
        game.setScreen('fight');
        game.S.phase = 'fight';
        game.keys.add('KeyD');
        const t0 = game.S.frame;
        while (game.S.frame < t0 + 14) await new Promise(r => requestAnimationFrame(r));
        const dustBeforeStop = readDust();
        game.keys.delete('KeyD');
        const tStop = game.S.frame;
        while (game.S.frame < tStop + 10) await new Promise(r => requestAnimationFrame(r));
        const dustAfterStop = readDust();
        return {
          hasObservableDust: typeof dustBeforeStop === 'number' && typeof dustAfterStop === 'number',
          delta: typeof dustBeforeStop === 'number' && typeof dustAfterStop === 'number' ? dustAfterStop - dustBeforeStop : -1
        };
      });
      assert.equal(brakeDust.hasObservableDust, true, 'Expected FF.game.renderTelemetry.dustCount / FF.fx.getDustCount()');
      assert.ok(brakeDust.delta >= 1, `Expected dust emission on walk -> idle brakeTick, got delta=${brakeDust.delta}`);
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});

test('T1-32 [F6] Hitstop (S.stop > 0 && S.sf < 0) applies ±3px horizontal shudder to defender in hit/block', async (t) => {
  if (!requirePhase(t, 'B')) return;
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html#bean-street');
    try {
      await sess.page.waitForFunction(() => window.FF?.game?.screen === 'fight' && window.FF.game.S?.frame > 0, null, { timeout: 25000 });
      const shudderFrames = await sess.page.evaluate(async () => {
        const { game, fx } = FF;
        const origUpdate = fx.update;
        game.startFight(0, 0, 1, 'practice');
        game.setScreen('fight');
        game.S.phase = 'fight';
        game.S.f[0].x = 580; game.S.f[1].x = 650;
        const sampled = [];
        fx.update = (state, actorList) => {
          origUpdate(state, actorList);
          if (state !== game.S) return;
          if (state.f[0].st === 'atk' && state.f[0].t >= 2) game.keys.delete('KeyF');
          if (state.stop > 0 && state.sf < 0 && sampled.length < 6) {
            const def = game.renderTelemetry?.fighters?.[1] ?? game.renderTelemetry?.[1] ?? game.juice?.[1];
            sampled.push({ stop: state.stop, shudder: def?.shudderX ?? def?.shudder ?? def?.shakeX ?? 0, defX: state.f[1].x });
          }
        };
        try {
          const initFrame = game.S.frame;
          while (game.S.frame === initFrame) await new Promise(r => requestAnimationFrame(r));
          game.keys.add('KeyF');
          const start = performance.now();
          while (performance.now() - start < 2000 && sampled.length < 6) {
            await new Promise(r => requestAnimationFrame(r));
          }
          return sampled;
        } finally {
          fx.update = origUpdate;
          game.keys.delete('KeyF');
        }
      });
      assert.ok(shudderFrames.length >= 2, `Expected hitstop frames sampled, got ${JSON.stringify(shudderFrames)}`);
      assert.ok(shudderFrames.some(s => Math.abs(s.shudder) === 3), `Expected ±3px defender shudder, got ${JSON.stringify(shudderFrames)}`);
      const uniqueDefX = new Set(shudderFrames.map(s => s.defX));
      assert.equal(uniqueDefX.size, 1, 'sim.js defender f.x must remain unmutated during hitstop shudder');
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});
