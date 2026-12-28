'use strict';

const assert = require('node:assert/strict');
const { before, test } = require('node:test');
const { loadRuntimeVm, ROSTER_NEWER10 } = require('../lib/harness.js');

class AtlasImage {
  set src(url) {
    this.url = url;
    this.onload();
  }
}

const roster = ['rex', ...ROSTER_NEWER10];
const FF = loadRuntimeVm([
  'sim', 'cels', 'emissions', 'stance',
  ...roster.flatMap(id => [`${id}-frames`, id]), 'anim'
], { Image: AtlasImage });
const { anim, sim } = FF;
const { B, CH, M } = sim;
const rex = CH.findIndex(fighter => fighter.id === 'rex');

before(() => FF.cels.load(roster));

function duel(id, slot, gap) {
  const ch = CH.findIndex(fighter => fighter.id === id);
  const state = sim.newMatch(slot ? rex : ch, slot ? ch : rex, 0);
  const fighter = state.f[slot], opponent = state.f[1 - slot];
  const face = fighter.f;
  state.phase = 'fight';
  fighter.x = (sim.W - gap * face) / 2;
  opponent.x = sim.W - fighter.x;
  const actor = anim.makeActor(ch), rival = anim.makeActor(rex);

  function step(input = 0, opposing = 0) {
    state.ev.length = 0;
    sim.step(state, slot ? opposing : input, slot ? input : opposing);
    anim.advance(actor, fighter, state);
    anim.advance(rival, opponent, state);
  }

  return { state, fighter, opponent, actor, rival, face, step };
}

function rendered(actor, fighter) {
  const draws = [];
  let facing;
  const canvas = {
    save() {}, restore() {}, translate() {},
    scale(x) { facing = Math.sign(x); },
    drawImage(image, x, y, w, h) { draws.push([image.url, facing, x, y, w, h]); }
  };
  anim.drawActor(canvas, actor, { pose: actor.pose, face: fighter.f, x: fighter.x, y: fighter.y });
  return draws;
}

function assertDrawing(match, id, move, entry, label) {
  const { actor, fighter, face } = match;
  const meta = FF[`${id}Meta`].moves[move];
  const pose = meta.poses.find(p => p.id === entry.pose);
  const { poseMove, poseId } = actor.art.drawing(actor.pose);
  const context = `${label}, ${entry.phase} drawing at tick ${fighter.t}`;
  assert.deepEqual([poseMove, poseId], [move, entry.pose], context);
  const rect = Array.from(FF[`${id}Frames`][meta.clip][entry.cel - 1]).slice(0, 4);
  assert.deepEqual(rendered(actor, fighter), [[`${id}.webp`, face * (pose.flip ? -1 : 1), ...rect]], context);
  return rect;
}

function hits(state) {
  return Array.from(state.ev).filter(event => event.k === 'hit');
}

const strikes = [
  { move: 'jab', button: B.P, range: 85, impact: 4, hitstop: 4, blockstop: 2 },
  { move: 'kick', button: B.K, range: 95, impact: 8, hitstop: 6, blockstop: 3 }
];

function playStrike(id, slot, strike, defense) {
  const { move, button, range, impact, hitstop, blockstop } = strike;
  const match = duel(id, slot, defense === 'out of range' ? 450 : range);
  const { state, fighter, opponent, actor, rival, face, step } = match;
  const label = `${id} ${move}, facing ${face}, ${defense}`;
  const low = defense === 'low guard';
  const guard = low || defense === 'high guard';
  // Rex ducks under the two tallest newer jabs. The rest reach his low guard.
  const ducks = low && move === 'jab' && (id === 'hip' || id === 'mag');
  const blocked = guard && !ducks;
  const missed = defense === 'out of range' || ducks;
  const opposing = guard ? (face > 0 ? B.R : B.L) | (low ? B.D : 0) : 0;
  const { timeline } = FF[`${id}Meta`].moves[move];
  const anticipation = timeline.find(entry => entry.phase === 'anticipation');
  const smear = timeline.find(entry => entry.phase === 'smear');
  const contact = timeline.find(entry => entry.phase === 'contact');
  const recovery = timeline.find(entry => entry.phase === 'recovery');
  const freeze = missed ? 0 : blocked ? blockstop : hitstop;
  const smears = [];
  let anticipationRect, smearRect;

  for (let tick = 0; tick <= impact; tick++) {
    step(tick === 0 ? button : 0, opposing);
    assert.deepEqual([fighter.mv, fighter.t], [move, tick], label);
    if (actor.pose.smear) smears.push(tick);
    if (tick === anticipation.tick) anticipationRect = assertDrawing(match, id, move, anticipation, label);
    if (tick === impact - 1) smearRect = assertDrawing(match, id, move, smear, label);
    if (tick < impact) assert.deepEqual([hits(state).length, state.stop], [0, 0], label);
  }

  assert.deepEqual(smears, [impact - 1], label);
  const contactRect = assertDrawing(match, id, move, contact, label);
  assert.notDeepEqual(smearRect, anticipationRect, label);
  assert.notDeepEqual(smearRect, contactRect, label);
  assert.deepEqual(hits(state).map(event => [event.dir, event.blk, event.v]),
    missed ? [] : [[face, blocked ? 1 : 0, blocked ? undefined : 1 - slot]], label);
  const damage = blocked || missed ? 0 : M[move].hit[0].d * CH[fighter.ch].pow;
  assert.equal(opponent.hp, 100 - damage, label);
  if (blocked) {
    assert.deepEqual([opponent.st, opponent.cr, rival.pose.clip], ['block', low ? 1 : 0, low ? 'duck' : 'defense'], label);
  } else if (!missed) {
    assert.deepEqual([opponent.st, rival.pose.clip], ['hit', 'hurt'], label);
  } else {
    assert.equal(opponent.st, ducks ? 'crouch' : 'idle', label);
  }

  const contactPose = { ...actor.pose };
  assert.deepEqual([state.stop, actor.hitstop], [freeze, freeze > 0], label);
  for (let remaining = freeze; remaining > 0; remaining--) {
    step(0, opposing);
    assert.deepEqual([state.stop, fighter.t, actor.hitstop, hits(state).length],
      [remaining - 1, impact, true, 0], label);
    assert.deepEqual({ ...actor.pose }, contactPose, label);
    assertDrawing(match, id, move, contact, label);
  }

  const { dur, blockRecovery = 0, whiffRecovery = 0 } = M[move];
  const end = dur + (blocked ? blockRecovery : missed ? whiffRecovery : 0);
  let recovered = false;
  for (let tick = impact + 1; tick < end; tick++) {
    step(0, opposing);
    assert.deepEqual([fighter.mv, fighter.t, state.stop, actor.hitstop, actor.smear, hits(state).length],
      [move, tick, 0, false, false, 0], label);
    if (!recovered && actor.art.drawing(actor.pose).poseId === recovery.pose) {
      assertDrawing(match, id, move, recovery, label);
      recovered = true;
    }
  }
  assert.equal(recovered, true, `${label}: skipped the authored recovery drawing`);
  step();
  assert.deepEqual([fighter.st, fighter.mv, actor.pose.clip], ['idle', null, 'guard'], label);
}

function assertRejoined(match, slot, label) {
  const { state, actor, fighter } = match;
  const restored = sim.snapshot(state);
  const hint = JSON.parse(JSON.stringify(anim.footworkHint(actor)));
  const rejoined = anim.makeActor(fighter.ch);
  anim.advance(rejoined, restored.f[slot], restored, hint);
  assert.deepEqual(rejoined.pose, actor.pose, label);
  assert.equal(rejoined.hitstop, actor.hitstop, label);
  assert.deepEqual(rendered(rejoined, restored.f[slot]), rendered(actor, fighter), label);
}

function interruptSpecial(id, slot) {
  const match = duel(id, slot, 85);
  const { state, fighter, opponent, actor, face, step } = match;
  const move = CH[fighter.ch].mv.sn;
  const label = `${move}, facing ${face}`;
  const { dur, spawn: [release] } = M[move];
  const [crouchPunch] = M.cp.hit;
  const [jabTick] = crouchPunch.a;
  const interruptTick = release.t - 1;

  const control = duel(id, slot, 450);
  control.step(B.S);
  for (let tick = 1; tick <= release.t + 1; tick++) control.step();
  assert.ok(control.state.pr.some(p => p.o === slot && p.k === release.k), `${label}: uninterrupted special must release`);

  step(B.S);
  assert.deepEqual([fighter.st, fighter.mv, fighter.t], ['atk', move, 0], label);
  assert.deepEqual(Array.from(state.ev).map(event => event.k), ['special'], label);
  for (let tick = 1; tick < interruptTick; tick++) step(0, tick === interruptTick - jabTick ? B.D | B.P : 0);
  assert.deepEqual([fighter.st, fighter.mv, fighter.t], ['atk', move, interruptTick - 1], label);
  const windup = rendered(actor, fighter);

  step();
  assert.deepEqual(hits(state).map(event => [event.dir, event.blk, event.v]), [[-face, 0, slot]], label);
  assert.deepEqual([fighter.st, fighter.mv, actor.pose.clip, actor.smear], ['hit', null, 'hurt', false], label);
  assert.notDeepEqual(rendered(actor, fighter), windup, label);

  // Continue through both the expected release and the old move's end.
  function assertNoRelease() {
    assert.equal(state.pr.length, 0, `${label}: cancelled special spawned a projectile`);
    assert.deepEqual(Array.from(state.ev).filter(event => event.i === slot && (event.k === 'burp' || event.k === 'fart')),
      [], `${label}: cancelled special emitted an effect`);
    assert.equal(opponent.hp, 100, label);
  }

  assertNoRelease();
  for (let remaining = crouchPunch.hs; remaining > 0; remaining--) {
    assert.equal(state.stop, remaining, label);
    step();
    assert.deepEqual([actor.pose.clip, actor.hitstop], ['hurt', true], label);
    assertNoRelease();
  }
  assertRejoined(match, slot, `${label}: last frozen hit reaction`);
  for (let tick = 0; fighter.st === 'hit' && tick < crouchPunch.st; tick++) {
    step();
    assert.deepEqual([actor.pose.clip, actor.hitstop], [fighter.st === 'hit' ? 'hurt' : 'guard', false], label);
    assertNoRelease();
  }
  assert.deepEqual([fighter.st, actor.pose.clip, actor.hitstop], ['idle', 'guard', false], label);

  step(B.U);
  assert.deepEqual([fighter.st, fighter.mv, actor.takeoffTick], ['jump', null, 0], label);
  assertDrawing(match, id, 'jump', FF[`${id}Meta`].moves.jump.timeline[0], label);
  assertNoRelease();
  assertRejoined(match, slot, `${label}: first jump after interruption`);
  for (let tick = interruptTick; tick < dur; tick++) {
    step();
    assertNoRelease();
  }
}

for (const id of ROSTER_NEWER10) {
  for (const strike of strikes) {
    test(`${id} ${strike.move} renders its packed cadence on hit, miss and guard in both directions`, () => {
      for (const slot of [0, 1]) {
        for (const defense of ['unguarded', 'out of range', 'high guard', 'low guard']) {
          playStrike(id, slot, strike, defense);
        }
      }
    });
  }

  test(`${id} neutral special loses its pose and release when interrupted in both directions`, () => {
    for (const slot of [0, 1]) interruptSpecial(id, slot);
  });
}
