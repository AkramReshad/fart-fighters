const assert = require('node:assert/strict');
const { join } = require('node:path');
const { test } = require('node:test');
const { readSheet } = require('../tools/webp-sheet.js');
const { loadRuntimeVm, REPO_ROOT } = require('./e2e/lib/harness.js');

function paintedBoots(FF, atlas, actor, fighter, frame, ground = FF.sim.GY) {
  const { pose } = actor;
  const { rect: [left, top, width, height, pivotX, pivotY], density, number } = actor.art.drawing(pose);
  const { sx, sy } = FF.anim.effects(actor, fighter, frame, false);
  const originX = Math.round(fighter.x + fighter.f * pose.dx);
  const originY = Math.round(fighter.y - pose.lift);
  const feet = [{ sole: [], ankle: [] }, { sole: [], ankle: [] }];
  // A boot can change silhouette as it rolls. Use sole ink for contact and
  // track the ankle above it so a change in toe angle cannot look like a slide.
  for (let row = 0; row < height; row++) {
    const y = originY + ((row + .5) / density - pivotY) * sy;
    const depth = ground - y;
    const atSole = depth >= -1 && depth <= 5;
    const atAnkle = depth >= 26 && depth <= 30;
    if (!atSole && !atAnkle) continue;
    for (let col = 0; col < width; col++) {
      if (atlas.pixels[((top + row) * atlas.w + left + col) * 4 + 3] < 160) continue;
      const x = originX + fighter.f * Math.sign(number) * ((col + .5) / density - pivotX) * sx;
      const foot = feet[(x - fighter.x) * fighter.f < 0 ? 0 : 1];
      if (atSole) foot.sole.push(x);
      else foot.ankle.push(x);
    }
  }
  return feet.map(({ sole, ankle }) => ({
    sole: sole.length >= 20 ? [Math.min(...sole), Math.max(...sole)] : null,
    ankle: sole.length >= 20 && ankle.length ? (Math.min(...ankle) + Math.max(...ankle)) / 2 : null
  }));
}

function crownCenterY(FF, atlas, actor, fighter, frame) {
  const { pose } = actor;
  const { rect: [left, top, width, height, , pivotY], density } = actor.art.drawing(pose);
  const { sy } = FF.anim.effects(actor, fighter, frame, false);
  let sum = 0, count = 0;
  // The crown occupies the top of the pose. Exclude the pale wing tips.
  for (let row = 0; row < Math.min(height, Math.ceil(47 * density)); row++) {
    for (let col = 0; col < width; col++) {
      const i = ((top + row) * atlas.w + left + col) * 4;
      const [r, g, b, a] = atlas.pixels.subarray(i, i + 4);
      if (a < 160 || r < 125 || r - b < 49 || g - b < 25) continue;
      sum += row + .5;
      count++;
    }
  }
  assert.ok(count >= 30, 'Hive Lift pose is missing its painted crown');
  return Math.round(fighter.y - pose.lift) + (sum / (count * density) - pivotY) * sy;
}

test('Queen B keeps her planted boots from sliding through forward, retreat and reversal brakes', () => {
  const FF = loadRuntimeVm(['sim', 'cels', 'emissions', 'stance', 'bee-frames', 'bee', 'anim']);
  const atlas = readSheet(join(REPO_ROOT, 'src', 'bee.webp'));
  const { sim, anim } = FF;
  const { B } = sim;
  const ch = sim.CH.findIndex(fighter => fighter.id === 'bee');
  const failures = [];
  for (const face of [1, -1]) {
    const forward = face > 0 ? B.R : B.L;
    const back = face > 0 ? B.L : B.R;
    for (const [label, segments] of [
      ['advance', [[forward, 34]]],
      ['retreat', [[back, 34]]],
      ['reverse then release', [[forward, 14], [back, 12]]]
    ]) {
      const state = sim.newMatch(ch, 0, 1);
      state.phase = 'fight';
      const [fighter, rival] = state.f;
      fighter.f = face;
      rival.f = -face;
      fighter.x = (sim.W - face * 420) / 2;
      rival.x = sim.W - fighter.x;
      const actor = anim.makeActor(ch);
      const step = input => {
        sim.step(state, input, 0);
        anim.advance(actor, fighter, state);
      };
      step(0);
      for (const [input, ticks] of segments) {
        for (let tick = 0; tick < ticks; tick++) step(input);
      }
      const name = `${label} facing ${face > 0 ? 'right' : 'left'}`;
      assert.equal(fighter.st, 'walk', name);
      assert.equal(Math.sign(fighter.vx), segments.at(-1)[0] === B.R ? 1 : -1, name);
      const releaseX = fighter.x;
      let previous = paintedBoots(FF, atlas, actor, fighter, state.frame).map(foot => foot.ankle);
      assert.ok(previous.some(x => x != null), name + ' lost support before release');
      for (let tick = 1; tick <= 6; tick++) {
        step(0);
        assert.equal(fighter.st, 'idle', name);
        assert.equal(fighter.x, releaseX, name + ' moved after release');
        const current = paintedBoots(FF, atlas, actor, fighter, state.frame).map(foot => foot.ankle);
        assert.ok(current.some(x => x != null), name + ' lost both plants on tick ' + tick);
        for (let side = 0; side < current.length; side++) {
          if (current[side] == null || previous[side] == null) continue;
          const shift = Math.abs(current[side] - previous[side]);
          if (shift > 12) failures.push(`${name}, release ${tick}, ${side ? 'lead' : 'rear'} boot moved ${shift.toFixed(1)}u`);
        }
        previous = current;
      }
      assert.equal(actor.pose.clip, 'guard', name + ' did not return to guard');
      assert.ok(previous.every(x => x != null), name + ' guard did not ground both boots');
    }
  }
  assert.deepEqual(failures, [], 'Grounded boots slid at a stationary root');
});

function overlaps(a, b, width) {
  return a && b && Math.min(a[1], b[1]) - Math.max(a[0], b[0]) >= width;
}

test('Queen B plants through takeoff and touchdown and keeps her crown on one arc in Hive Lift', () => {
  const FF = loadRuntimeVm(['sim', 'cels', 'emissions', 'stance', 'bee-frames', 'bee', 'anim']);
  const atlas = readSheet(join(REPO_ROOT, 'src', 'bee.webp'));
  const { sim, anim } = FF;
  const { B, GY } = sim;
  const ch = sim.CH.findIndex(fighter => fighter.id === 'bee');
  const failures = [];
  for (const face of [1, -1]) {
    const state = sim.newMatch(ch, 0, 1);
    state.phase = 'fight';
    const [fighter, rival] = state.f;
    fighter.f = face;
    rival.f = -face;
    fighter.x = (sim.W - face * 218) / 2;
    rival.x = sim.W - fighter.x;
    fighter.mt = 30;
    const actor = anim.makeActor(ch);
    const name = face > 0 ? 'facing right' : 'facing left';
    let previousCrown, previousFeet, lastAirLead, touchdown, airTicks = 0;
    for (let frame = 0; frame < 90; frame++) {
      sim.step(state, frame === 0 ? B.D | B.S : 0, 0);
      anim.advance(actor, fighter, state);
      if (fighter.mv !== 'bee_sd') continue;
      const crown = crownCenterY(FF, atlas, actor, fighter, state.frame);
      const step = previousCrown == null ? 0 : crown - previousCrown;
      if (Math.abs(step) > 42) failures.push(`${name}, action ${fighter.t}, crown moved ${step.toFixed(1)}u`);
      previousCrown = crown;
      if (fighter.y < GY) {
        airTicks++;
        lastAirLead = paintedBoots(FF, atlas, actor, fighter, state.frame, fighter.y)[1].sole;
        continue;
      }
      if (fighter.t < 3) continue;
      const feet = paintedBoots(FF, atlas, actor, fighter, state.frame).map(foot => foot.sole);
      assert.ok(feet.some(Boolean), `${name}, action ${fighter.t}: neither boot is grounded`);
      if (airTicks) {
        if (!touchdown) {
          touchdown = feet[1];
          assert.ok(touchdown, name + ' lead boot missed touchdown');
          if (!overlaps(lastAirLead, touchdown, 20)) failures.push(name + ' did not reach into the touchdown plant');
        }
        if (!overlaps(touchdown, feet[1], 20)) failures.push(`${name}, action ${fighter.t}, lead boot left the touchdown plant`);
        continue;
      }
      // The ankle can travel as the heel rises over a toe that stays planted.
      const staysPlanted = (span, i) => overlaps(span, previousFeet[i], 8);
      if (previousFeet && !feet.some(staysPlanted)) {
        failures.push(`${name}, action ${fighter.t}, push-off moved both support points`);
      }
      previousFeet = feet;
    }
    assert.ok(airTicks >= 30, name + ' missed Hive Lift flight');
    assert.ok(touchdown, name + ' missed Hive Lift touchdown');
    assert.equal(fighter.y, GY, name + ' did not land');
    assert.equal(fighter.st, 'idle', name + ' did not recover');
  }
  assert.deepEqual(failures, []);
});
