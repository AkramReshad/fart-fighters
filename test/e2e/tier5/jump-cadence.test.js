'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { readSheet } = require('../../../tools/webp-sheet.js');
const { loadRuntimeVm, REPO_ROOT, ROSTER_ALL, ROSTER_NEWER10 } = require('../lib/harness.js');

const FF = loadRuntimeVm([
  'sim', 'cels', 'emissions', 'stance',
  ...ROSTER_ALL.flatMap(id => [`${id}-frames`, id]),
  'anim'
]);
const { anim, sim } = FF;
const { B, GY } = sim;

function duel(id, x = 400, opponentX = 1100) {
  const ch = sim.CH.findIndex(fighter => fighter.id === id);
  const state = sim.newMatch(ch, 0, 0);
  state.phase = 'fight';
  const f = state.f[0];
  f.x = x;
  f.f = Math.sign(opponentX - x);
  state.f[1].x = opponentX;
  const actor = anim.makeActor(ch);
  function advance() {
    anim.advance(actor, f, state);
    return { ...f, pose: { ...actor.pose }, drawing: actor.art.drawing(actor.pose) };
  }
  function step(bits = 0) {
    sim.step(state, bits, 0);
    return advance();
  }
  advance();
  return { state, f, actor, advance, step };
}

function jumpMetadata(id) {
  return FF[`${id}Meta`].moves.jump;
}

function jumpSource(id) {
  const file = path.join(REPO_ROOT, 'art', id, 'frames', 'jump', 'move.json');
  return JSON.parse(readFileSync(file, 'utf8'));
}

function authoredLanding(id) {
  const { timeline } = jumpSource(id);
  const contact = timeline.findIndex(entry => entry.footPlantTick);
  assert.ok(contact > 0, `${id}: no authored touchdown`);
  const firstTick = timeline[contact].tick;
  return timeline.slice(contact).flatMap(({ tick, duration, pose, runtimeLift }) =>
    Array.from({ length: duration }, (_, hold) => ({
      tick: tick - firstTick + hold, pose, lift: runtimeLift ?? 0
    })));
}

function rearX(row, pose) {
  return row.x + row.f * (row.pose.dx + Math.sign(row.drawing.number) * pose.footPlant.rearX);
}

function assertRejoin({ state, f, actor }, label) {
  const fresh = anim.makeActor(f.ch);
  const restored = sim.snapshot(state);
  const hint = JSON.parse(JSON.stringify(anim.footworkHint(actor)));
  anim.advance(fresh, restored.f[0], restored, hint);
  assert.deepEqual(fresh.pose, actor.pose, label);
  return fresh;
}

function assertLandingExposure(fight, row, exposure, id) {
  const label = `${id}: recovery tick ${exposure.tick}`;
  assert.deepEqual([row.st, row.y, row.t], ['idle', GY, exposure.tick], label);
  assert.deepEqual([row.drawing.poseMove, row.drawing.poseId], ['jump', exposure.pose], label);
  assert.equal(row.pose.lift, exposure.lift, label);
  const restored = assertRejoin(fight, `${label} after a rejoin`);
  assert.equal(restored.landTick, fight.actor.landTick, `${label} restored the landing effect`);
}

function verticalBounds({ y, pose, drawing }, sy = 1) {
  const [, , , height, , pivotY] = drawing.rect;
  const top = Math.round(y - pose.lift) - pivotY * sy;
  return [top, top + height * sy / drawing.density];
}

test('each newer fighter exposes its authored flight and every timed landing exposure', () => {
  const flights = [];
  for (const id of ROSTER_NEWER10) {
    const fight = duel(id), { step } = fight;
    const jump = jumpMetadata(id);
    const contact = jump.timeline.find(entry => entry.footPlantTick);
    const airborne = jump.timeline.filter(entry => entry.tick < contact.tick);
    const rows = [step(B.U)];
    while (rows.at(-1).st === 'jump' && rows.length < 80) rows.push(step());
    const touchdown = rows.pop();
    assert.equal(touchdown.st, 'idle', `${id}: touchdown should return to idle`);
    assert.equal(touchdown.y, GY, `${id}: touchdown must stay on the floor`);
    assert.equal(touchdown.pose.clip, jump.clip, `${id}: missing authored touchdown drawing`);
    assert.equal(touchdown.pose.number, contact.cel, `${id}: wrong touchdown drawing`);
    assert.equal(touchdown.pose.lift, 0, `${id}: recovery lifts a planted foot off the floor`);
    const planted = jump.poses.find(pose => pose.id === contact.pose);
    const guardRear = FF[`${id}Meta`].guardAnchors.rearX;
    assert.ok(Math.abs(rearX(touchdown, planted) - touchdown.x - guardRear) < 0.01, `${id}: rear foot must land on the guard anchor`);

    const celSequence = rows.map(row => row.pose.number).filter((cel, i, cels) => i === 0 || cel !== cels[i - 1]);
    assert.deepEqual(celSequence, [...new Set(airborne.map(entry => entry.cel))], `${id}: missing or reordered flight drawing`);
    assert.ok(rows.every(row => row.pose.clip === jump.clip), `${id}: flight left the authored jump clip`);
    for (const snap of airborne.filter(entry => entry.phase === 'transition_snap')) {
      // Some fighters deliberately hold the descent drawing after its snap.
      if (airborne.some(entry => entry !== snap && entry.cel === snap.cel)) continue;
      assert.equal(rows.filter(row => row.pose.number === snap.cel).length, snap.duration, `${id}: ${snap.pose} snap exposure`);
    }
    const apex = rows.reduce((highest, row) => row.y < highest.y ? row : highest);
    assert.equal(apex.pose.number, airborne.find(entry => entry.phase === 'apex').cel, `${id}: apex drawing misses peak height`);

    const landing = authoredLanding(id);
    let row = touchdown;
    for (const exposure of landing) {
      assertLandingExposure(fight, row, exposure, id);
      row = step();
    }
    assert.deepEqual([row.st, row.t, row.pose.clip], ['idle', landing.length, 'guard'],
      `${id}: guard should begin immediately after the last recovery exposure`);
    flights.push(rows.length);
  }
  assert.ok(Math.max(...flights) - Math.min(...flights) >= 8, 'roster fixture must exercise different actual flight durations');
});

test('every normal jump keeps its painted top inside the stage in both facings', () => {
  for (const id of ROSTER_ALL) {
    const atlas = readSheet(path.join(REPO_ROOT, 'src', `${id}.webp`));
    const topByRect = new Map();
    function paintedTop({ rect, density }) {
      if (topByRect.has(rect)) return topByRect.get(rect);
      const [left, top, width, height, , pivotY] = rect;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (!atlas.visible(left + x, top + y)) continue;
          const result = y / density - pivotY;
          topByRect.set(rect, result);
          return result;
        }
      }
      assert.fail(`${id}: jump drawing has no visible ink`);
    }
    for (const [start, opponentX] of [[400, 880], [880, 400]]) {
      const { state, actor, step } = duel(id, start, opponentX);
      let row = step(B.U);
      let frames = 0;
      while (row.st === 'jump' && frames++ < 80) {
        const { sy } = anim.effects(actor, row, state.frame, false);
        // The default stage and the side-by-side capture share the same y=0.
        const y = Math.round(row.y - row.pose.lift) + sy * paintedTop(row.drawing);
        assert.ok(y >= 0, `${id}: ${row.drawing.clip}:${row.drawing.number} clipped at tick ${row.t}, face ${row.f} (top ${y.toFixed(2)}u)`);
        row = step();
      }
      assert.equal(row.st, 'idle', `${id}: jump did not land`);
      assert.ok(frames > 0, `${id}: fixture never jumped`);
    }
  }
});

test('the rear foot stays planted at directional takeoff and rejoining reproduces the jump and touchdown', () => {
  for (const [start, opponent, direction] of [[sim.XL + 2, 900, B.L], [sim.XR - 2, 350, B.R]]) {
    const fight = duel('wiz', start, opponent);
    const jump = jumpMetadata('wiz');
    const launch = fight.step(B.U | direction);
    const planted = jump.poses.find(pose => pose.id === jump.timeline[0].pose);
    const guardRear = FF.wizMeta.guardAnchors.rearX;
    assert.equal(launch.y, GY);
    assert.ok(Math.abs(rearX(launch, planted) - (start + launch.f * guardRear)) < 0.01, 'rear foot slid before liftoff');
    assertRejoin(fight, 'takeoff plant after a rejoin');

    let row = fight.step();
    for (let i = 0; row.st === 'jump' && i < 80; i++) {
      assertRejoin(fight, `air pose at tick ${row.t} after a rejoin`);
      row = fight.step();
    }
    assert.equal(row.st, 'idle');
    assertRejoin(fight, 'touchdown pose after a rejoin');
    fight.step();
    assertRejoin(fight, 'second landing exposure after a rejoin');
  }
});

test('Buckaroo withdraws into the existing jump without a vertical silhouette snap', () => {
  const fight = duel('pin');
  const jump = jumpMetadata('pin');
  let row = fight.step(B.D | B.S);
  assert.equal(row.mv, 'pin_sd');
  for (let i = 0; row.st === 'atk' && i < 40; i++) {
    const previous = row;
    row = fight.step();
    if (previous.t < 15) continue;
    const [top, bottom] = verticalBounds(row);
    const [prevTop, prevBottom] = verticalBounds(previous);
    assert.ok(Math.abs(top - prevTop) <= 32, `Buckaroo tick ${previous.t}: top moved ${top - prevTop}u`);
    assert.ok(Math.abs(bottom - prevBottom) <= 24, `Buckaroo tick ${previous.t}: lowest sole moved ${bottom - prevBottom}u`);
  }
  assert.equal(row.st, 'jump');
  assert.equal(row.t, 0);
  assert.ok(row.vy < 0 && row.y < GY);
  assert.equal(row.pose.number, jump.timeline.find(entry => entry.phase === 'apex').cel, 'rising switch replayed the start of the jump');
  assertRejoin(fight, 'returning to jump after Buckaroo on the same snapshot');
});

test('Big Shoe lands and straightens with continuous cels and both soles supported', () => {
  const atlas = readSheet(path.join(REPO_ROOT, 'src/hon.webp'));
  function floorSpans({ x, y, f: face, pose, drawing }, { sx, sy }) {
    const [left, top, width, height, pivotX, pivotY] = drawing.rect;
    const scale = drawing.density;
    const originX = Math.round(x + face * pose.dx);
    const originY = Math.round(y - pose.lift);
    const feet = [[Infinity, -Infinity], [Infinity, -Infinity]];
    for (let row = 0; row < height; row++) {
      const floorY = originY + (row / scale - pivotY) * sy;
      if (floorY < GY - 5 || floorY > GY + 2) continue;
      for (let col = 0; col < width; col++) {
        if (!atlas.visible(left + col, top + row)) continue;
        const offset = Math.sign(drawing.number) * (col / scale - pivotX) * sx;
        const worldX = originX + face * offset;
        const foot = feet[(worldX - x) * face < 0 ? 0 : 1];
        foot[0] = Math.min(worldX, foot[0]);
        foot[1] = Math.max(worldX, foot[1]);
      }
    }
    return feet;
  }

  for (const [x, opponentX, input, hitTick] of [[300, 720, B.R, 21], [980, 180, B.L, null]]) {
    const fight = duel('hon', x, opponentX);
    const { state, actor, f, step } = fight;
    const label = input === B.R ? 'right, hit' : 'left, whiff';
    let row = step(input | B.S);
    assert.equal(row.mv, 'hon_ss');
    let firstHit = null, landing = null;
    let previousBounds, previousFeet;
    for (let i = 0; row.st === 'atk' && row.t <= 52 && i < 80; i++) {
      if (row.hc && firstHit === null) firstHit = row.t;
      if (row.t >= 23) {
        const effect = anim.effects(actor, f, state.frame, false);
        const bounds = verticalBounds(row, effect.sy);
        if (previousBounds) {
          const shift = bounds[0] - previousBounds[0];
          assert.ok(Math.abs(shift) <= 40, `${label} tick ${row.t}: top moved ${shift.toFixed(1)}u`);
        }
        if (row.y === GY) {
          landing ??= row.t;
          const feet = floorSpans(row, effect);
          assert.ok(feet.every(([min, max]) => max - min >= 8), `${label} tick ${row.t}: a shoe missed the floor`);
          if (previousFeet) {
            const minFootOverlap = Math.min(...feet.map(([min, max], foot) => {
              const [prevMin, prevMax] = previousFeet[foot];
              return Math.min(max, prevMax) - Math.max(min, prevMin);
            }));
            assert.ok(minFootOverlap >= 8, `${label} tick ${row.t}: a planted shoe moved to a new floor patch`);
          }
          previousFeet = feet;
        }
        const restored = assertRejoin(fight, `${label} tick ${row.t}: rejoined with a different drawing`);
        assert.equal(restored.landTick, actor.landTick, `${label} tick ${row.t}: rejoined with a different landing effect`);
        previousBounds = bounds;
      }
      row = step();
    }
    assert.equal(firstHit, hitTick, `${label}: timing of Big Shoe's hit changed`);
    assert.equal(landing, 41, `${label}: landing recovery started on the wrong tick`);
    assert.equal(row.t, 53, `${label}: missed part of the recovery window`);
  }
});

test('Magmo keeps its apex and reaches every descent drawing in normal and shortened flights', () => {
  const { timeline } = jumpSource('mag');
  const contact = timeline.findIndex(entry => entry.footPlantTick);
  const descent = timeline.slice(contact - 2, contact).map(entry => entry.pose);
  const apexPose = timeline.find(entry => entry.phase === 'apex').pose;
  const [firstLanding] = authoredLanding('mag');
  for (const velocity of [null, -6.5, -4.5, -4]) {
    const label = velocity === null ? 'mag normal jump' : `mag short hop at ${velocity}`;
    const fight = duel('mag');
    let row = fight.step(B.U);
    if (velocity !== null) {
      fight.f.vy = velocity;
      row = fight.advance();
    }
    const rows = [];
    while (row.st === 'jump' && rows.length < 80) {
      rows.push(row);
      row = fight.step();
    }
    const displayed = rows.map(frame => frame.drawing.poseId);
    assert.equal(displayed.filter(pose => pose === timeline[0].pose).length, 1, `${label}: ground takeoff pose leaked into the air`);
    const apex = rows.reduce((highest, frame) => frame.y < highest.y ? frame : highest);
    assert.equal(apex.drawing.poseId, apexPose, `${label}: apex drawing misses peak height`);
    assert.deepEqual([...new Set(displayed.filter(pose => descent.includes(pose)))], descent, `${label}: missing or reordered descent drawing`);
    assert.equal(displayed.at(-1), descent.at(-1), `${label}: missing final reach before touchdown`);
    if (velocity === null) {
      const authored = timeline.slice(0, contact).flatMap(entry => Array(entry.duration).fill(entry.pose));
      assert.deepEqual(displayed, authored, `${label}: changed full-duration flight exposures`);
    } else {
      assert.ok(rows.length < 20, `${label}: short-hop fixture must return early`);
    }
    assertLandingExposure(fight, row, firstLanding, label);
  }
});

test('an air kick interrupts the jump exposure and landing can immediately lead into a different action', () => {
  const [touchdown] = authoredLanding('bee');
  for (const [bits, state, move, clip] of [
    [B.P, 'atk', 'jab', 'jab'],
    [B.R, 'walk', null, 'walk'],
    [B.D, 'crouch', null, 'low'],
    [B.U, 'jump', null, 'jump']
  ]) {
    const fight = duel('bee'), { step } = fight;
    step(B.U);
    for (let i = 0; i < 8; i++) step();
    let row = step(B.K);
    assert.equal(row.st, 'atk');
    assert.equal(row.mv, 'jk');
    assert.equal(row.pose.clip, 'air');
    for (let i = 0; row.st === 'atk' && i < 80; i++) row = step();
    assertLandingExposure(fight, row, touchdown, 'bee air kick');

    const next = step(bits);
    assert.equal(next.st, state);
    assert.equal(next.mv, move);
    assert.equal(next.pose.clip, clip);
    if (state === 'jump') assert.equal(next.pose.number, jumpMetadata('bee').timeline[0].cel);
  }
});
