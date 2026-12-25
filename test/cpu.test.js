const assert = require('node:assert/strict');
const { test } = require('node:test');
const { create } = require('../src/cpu.js');
const { B, CH, newMatch, step } = globalThis.FF.sim;

function exchange(cpuSide, gap, attackTick, ticks, {
  random, attack = B.K, recoveryInput = 0, cpuId = 'rex', playerId = 'rex',
} = {}) {
  const cpuIndex = CH.findIndex(fighter => fighter.id === cpuId);
  const playerIndex = CH.findIndex(fighter => fighter.id === playerId);
  const match = newMatch(cpuSide ? playerIndex : cpuIndex, cpuSide ? cpuIndex : playerIndex, 0);
  match.phase = 'fight';
  match.f[0].x = 640 - gap / 2;
  match.f[1].x = 640 + gap / 2;
  const cpu = match.f[cpuSide], player = match.f[1 - cpuSide];
  let seed = 2;
  const decide = create(1, random || (() => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32));
  const inputs = [], contacts = [];
  for (let tick = 0; tick < ticks; tick++) {
    const playerInput = tick === attackTick ? attack : tick > attackTick ? recoveryInput : 0;
    const cpuInput = decide(match, cpuSide);
    const cpuMove = cpu.mv, playerMove = player.mv;
    inputs.push(cpuInput);
    step(match, cpuSide ? playerInput : cpuInput, cpuSide ? cpuInput : playerInput);
    for (const event of match.ev) {
      if (event.k === 'hit') contacts.push({ tick, blocked: event.blk, damage: event.p, cpuMove, playerMove });
    }
    match.ev.length = 0;
  }
  return { inputs, contacts, cpuHp: cpu.hp, playerHp: player.hp };
}

test('Normal Viper guards instead of walking into Titan’s standing kick', () => {
  const result = exchange(1, 250, 0, 15, { cpuId: 'vip', playerId: 'tit', random: () => 0.5 });
  assert.equal(result.inputs[6], B.L);
  assert.equal(result.inputs[7], B.R);
  assert.deepEqual(result.contacts, [{ tick: 8, blocked: 1, damage: 8, cpuMove: null, playerMove: 'kick' }]);
  assert.equal(result.cpuHp, 100);
});

test('Normal Viper takes his turn after blocking a close kick', () => {
  const result = exchange(1, 180, 0, 37, { cpuId: 'vip', playerId: 'tit', random: () => 0.5, recoveryInput: B.L });
  assert.equal(result.inputs[28], B.K);
  assert.deepEqual(result.contacts, [
    { tick: 8, blocked: 1, damage: 8, cpuMove: null, playerMove: 'kick' },
    { tick: 36, blocked: 0, damage: 8, cpuMove: 'kick', playerMove: 'kick' },
  ]);
});

test('Normal Viper waits out Titan’s kick and walks back in to punish the whiff', () => {
  const result = exchange(1, 271, 0, 36, { cpuId: 'vip', playerId: 'tit', random: () => 0.5, recoveryInput: B.L });
  assert.deepEqual(result.inputs.slice(19, 24), [0, B.L, B.L, B.L, B.K]);
  assert.deepEqual(result.contacts, [{ tick: 35, blocked: 0, damage: 8, cpuMove: 'kick', playerMove: 'kick' }]);
  assert.equal(result.cpuHp, 100);
});

for (const [side, name, toward, away] of [[0, 'left', B.R, B.L], [1, 'right', B.L, B.R]]) {
  test(`Rex on the ${name} guards a kick that reaches after six observed ticks`, () => {
    const early = exchange(side, 230, 0, 9);
    assert.deepEqual(early.inputs, [...Array(7).fill(toward), away, away]);
    assert.equal(early.cpuHp, 100);
    assert.deepEqual(early.contacts, [{ tick: 8, blocked: 1, damage: 8, cpuMove: null, playerMove: 'kick' }]);
  });

  test(`Rex on the ${name} crouch-guards an approaching sweep after six observed ticks`, () => {
    const result = exchange(side, 230, 0, 9, { attack: B.D | B.K });
    assert.deepEqual(result.inputs, [...Array(7).fill(toward), away | B.D, away | B.D]);
    assert.equal(result.cpuHp, 100);
    assert.deepEqual(result.contacts, [{ tick: 8, blocked: 1, damage: 7, cpuMove: null, playerMove: 'sweep' }]);
  });

  test(`Rex on the ${name} stops short, punishes the whiff, and can be hit after committing`, () => {
    const early = exchange(side, 249, 0, 41);
    const late = exchange(side, 249, 32, 41);
    assert.deepEqual(early.inputs.slice(0, 7), Array(7).fill(toward));
    assert.equal(early.inputs[7], 0);
    assert.equal(late.inputs[7], toward);
    assert.deepEqual(early.contacts, [{ tick: 22, blocked: 0, damage: 8, cpuMove: 'kick', playerMove: 'kick' }]);
    assert.deepEqual([early.cpuHp, early.playerHp], [100, 92]);
    assert.deepEqual(late.contacts, [{ tick: 40, blocked: 0, damage: 8, cpuMove: 'rex_sn', playerMove: 'kick' }]);
    assert.deepEqual([late.cpuHp, late.playerHp], [92, 100]);
  });
}

test('Rex waits before starting a new approach on the first active kick tick', () => {
  const rolls = [0.10, 0];
  const result = exchange(1, 217, 10, 19, { random: () => rolls.shift() ?? 0.50 });
  assert.equal(result.inputs[18], 0);
  assert.deepEqual(result.contacts, []);
  assert.equal(result.cpuHp, 100);
});

test('Rex finishes a queued step that stays clear of a kick', () => {
  const result = exchange(1, 253, 0, 14);
  assert.equal(result.inputs[7], B.L);
  assert.deepEqual(result.contacts, []);
  assert.equal(result.cpuHp, 100);
});

test('Rex interrupts a queued step that would enter sweep range', () => {
  const result = exchange(1, 235, 0, 13, { attack: B.D | B.K });
  assert.equal(result.inputs[6], B.L);
  assert.equal(result.inputs[7], B.R | B.D);
  assert.deepEqual(result.contacts, []);
  assert.equal(result.cpuHp, 100);
});

test('Rex continues a queued approach that stays outside sweep range', () => {
  const result = exchange(1, 260, 0, 13, { attack: B.D | B.K });
  assert.equal(result.inputs[7], B.L);
  assert.deepEqual(result.contacts, []);
  assert.equal(result.cpuHp, 100);
});

test('Normal Rex uses the delayed sweep check even with an empty approach queue', () => {
  const match = newMatch(0, 0, 0);
  match.phase = 'fight';
  match.f[0].x = 532;
  match.f[1].x = 748;
  step(match, B.D | B.K, 0);
  const decide = create(1, () => 0.4);
  assert.equal(decide(match, 1), B.L);
});

test('Idle Rex can crouch-guard a sweep once the delayed observation arrives', () => {
  const rolls = [0.9, 0.9, 0, 0.4, 0.50, 0];
  const result = exchange(1, 140, 6, 15, { attack: B.D | B.K, random: () => rolls.shift() ?? 0 });
  assert.equal(result.inputs[12], 0);
  assert.equal(result.inputs[14], B.R | B.D);
  assert.equal(result.cpuHp, 100);
  assert.deepEqual(result.contacts, [{ tick: 14, blocked: 1, damage: 7, cpuMove: null, playerMove: 'sweep' }]);
});

test('Rex replaces a newly chosen approach with crouch guard on the first active sweep tick', () => {
  const rolls = [0.4, 0, 0, 0.9, 0.4, 0, 0];
  const result = exchange(1, 217, 3, 12, { attack: B.D | B.K, random: () => rolls.shift() ?? 0 });
  assert.equal(result.inputs[11], B.R | B.D);
  assert.equal(result.cpuHp, 100);
  assert.deepEqual(result.contacts, [{ tick: 11, blocked: 1, damage: 7, cpuMove: null, playerMove: 'sweep' }]);
});

test('Rex remains vulnerable to a sweep during a committed kick', () => {
  const result = exchange(1, 170, 29, 38, { attack: B.D | B.K });
  assert.deepEqual([result.cpuHp, result.playerHp], [93, 92]);
  assert.deepEqual(result.contacts.filter(contact => contact.tick === 37), [
    { tick: 37, blocked: 0, damage: 7, cpuMove: 'kick', playerMove: 'sweep' },
    { tick: 37, blocked: 0, damage: 8, cpuMove: 'kick', playerMove: 'sweep' },
  ]);
});

test('Rex withholds the second forward tap if its dash would enter the kick', () => {
  const rolls = [0.50, 0, 0, 0.50, 0, 0];
  const result = exchange(1, 260, 0, 14, { random: () => rolls.shift() ?? 0 });
  assert.deepEqual(result.inputs.slice(0, 5), Array(5).fill(B.L));
  assert.equal(result.inputs[11], 0);
  assert.deepEqual(result.contacts, []);
  assert.equal(result.cpuHp, 100);
});

function repeatKicks(kickTicks, {
  roundAt, guardRoll = 0.75, player = 0, cpu = 0, gap = 200, defaultRoll = 0.10,
} = {}) {
  let match = newMatch(player, cpu, 0);
  let tick = 0, rolls = 0;
  const decide = create(1, () => {
    const firstRoll = rolls++ === 0;
    return firstRoll && kickTicks.includes(tick - 7) ? guardRoll : defaultRoll;
  });
  const contacts = [];
  for (; tick <= kickTicks.at(-1) + 8; tick++) {
    if (tick === roundAt) {
      match.phase = 'ko';
      decide(match, 1);
      match = newMatch(player, cpu, 0);
      match.round = 2;
    }
    match.phase = 'fight';
    const kick = kickTicks.includes(tick);
    if (kick) {
      match.f[0].x = 640 - gap / 2;
      match.f[1].x = 640 + gap / 2;
    }
    rolls = 0;
    step(match, kick ? B.K : 0, decide(match, 1));
    for (const event of match.ev) {
      if (event.k === 'hit') contacts.push([tick, event.blk]);
    }
    match.ev.length = 0;
  }
  return contacts;
}

// The first two unblocked kicks each add six frozen ticks to the input timeline.
test('Rex raises the stationary guard chance on the third kick 42 active ticks apart', () => {
  assert.deepEqual(repeatKicks([0, 48, 96]), [[8, 0], [56, 0], [104, 1]]);
});

test('Rex restarts the kick streak after a 43-active-tick gap', () => {
  assert.deepEqual(repeatKicks([0, 48, 97]), [[8, 0], [56, 0], [105, 0]]);
});

test('Rex can still decline an in-place guard against a repeated kick', () => {
  assert.deepEqual(repeatKicks([0, 48, 96], { guardRoll: 0.85 }), [[8, 0], [56, 0], [104, 0]]);
});

test('Rex forgets the previous round’s repeated kicks', () => {
  assert.deepEqual(repeatKicks([0, 48, 96], { roundAt: 96 }), [[8, 0], [56, 0], [104, 0]]);
});

test('Normal Viper learns Titan’s 40-tick kick rhythm and forgets it after a longer gap', () => {
  const config = {
    player: CH.findIndex(fighter => fighter.id === 'tit'),
    cpu: CH.findIndex(fighter => fighter.id === 'vip'),
    gap: 150,
    defaultRoll: 0.6,
  };
  assert.deepEqual(repeatKicks([0, 40, 80], config), [[8, 0], [48, 0], [88, 1]]);
  assert.deepEqual(repeatKicks([0, 40, 89], config), [[8, 0], [48, 0], [97, 0]]);
});

const trainingKicks = [0, 40, 80];
const earlyBaitResponse = 117;
const lateBaitResponse = 129;

function baitExchange(cpuSide, responseTick, {
  gap = 240, gas = 30, cpuId = 'rex', opponent = 'rex', response = B.K, random = () => 0.10,
} = {}) {
  const cpuIndex = CH.findIndex(fighter => fighter.id === cpuId);
  const fighterId = CH.findIndex(fighter => fighter.id === opponent);
  const match = newMatch(cpuSide ? fighterId : cpuIndex, cpuSide ? cpuIndex : fighterId, 0);
  match.phase = 'fight';
  const cpu = match.f[cpuSide], player = match.f[1 - cpuSide];
  cpu.mt = gas;
  let tick = 0;
  const decide = create(1, () => random(tick));
  const contacts = [], inputs = [];
  let dashTick, punishTick;
  for (; tick <= responseTick + 30; tick++) {
    const training = trainingKicks.includes(tick);
    if (training) {
      // Re-establish spacing for the three kicks that teach Rex the pattern.
      match.f[0].x = 640 - gap / 2;
      match.f[1].x = 640 + gap / 2;
    }
    const cpuInput = decide(match, cpuSide);
    inputs.push(cpuInput);
    const playerInput = training ? B.K : tick === responseTick ? response : 0;
    const cpuState = cpu.st, playerFrame = player.t;
    step(match, cpuSide ? playerInput : cpuInput, cpuSide ? cpuInput : playerInput);
    if (tick > trainingKicks.at(-1) && cpu.st === 'dash' && cpuState !== 'dash') dashTick ??= tick;
    if (tick > trainingKicks.at(-1) && cpu.st === 'atk' && cpuState !== 'atk') punishTick ??= tick;
    for (const event of match.ev) {
      if (event.k === 'hit') contacts.push({ tick, victim: event.v, blocked: event.blk, damage: event.p, cpuState, playerFrame });
    }
    match.ev.length = 0;
  }
  return { contacts, inputs, dashTick, punishTick, cpuHp: cpu.hp, playerHp: player.hp, gas: cpu.mt };
}

for (const [side, name] of [[0, 'left'], [1, 'right']]) {
  test(`Rex on the ${name} baits an early kick and loses the exchange to a delayed kick`, () => {
    const early = baitExchange(side, earlyBaitResponse);
    assert.equal(early.punishTick, 131);
    assert.deepEqual(early.contacts, [{ tick: 139, victim: 1 - side, blocked: 0, damage: 8, cpuState: 'atk', playerFrame: 21 }]);
    assert.deepEqual([early.cpuHp, early.playerHp], [100, 92]);

    const late = baitExchange(side, lateBaitResponse);
    assert.equal(late.dashTick, 128);
    assert.deepEqual(late.contacts, [{ tick: 137, victim: side, blocked: 0, damage: 8, cpuState: 'dash', playerFrame: 7 }]);
    assert.deepEqual([late.cpuHp, late.playerHp], [92, 100]);
  });
}

test('Rex uses Ripper Rush when a baited whiff is beyond kick range and he has the gas', () => {
  const fueled = baitExchange(1, earlyBaitResponse, { gap: 246.5 });
  assert.equal(fueled.punishTick, 131);
  assert.deepEqual(fueled.contacts, [{ tick: 144, victim: 0, blocked: 0, damage: 12, cpuState: 'atk', playerFrame: 26 }]);
  assert.equal(fueled.gas, 5);

  const empty = baitExchange(1, earlyBaitResponse, { gap: 246.5, gas: 0 });
  assert.deepEqual(empty.contacts, []);
  assert.equal(empty.punishTick, undefined);
});

test('Rex drops the bait and crouch-blocks when Kira switches to Afterburner', () => {
  const result = baitExchange(1, earlyBaitResponse, { gap: 228, opponent: 'kir', response: B.R | B.S });
  assert.deepEqual(result.contacts, [{ tick: 125, victim: undefined, blocked: 1, damage: 9, cpuState: 'crouch', playerFrame: 7 }]);
});

test('A sweep only interrupts the bait once its delayed observation arrives', () => {
  const random = tick => tick <= earlyBaitResponse ? 0.10 : 0.50;
  const idle = baitExchange(1, earlyBaitResponse, { response: 0, random });
  const sweep = baitExchange(1, earlyBaitResponse, { response: B.D | B.K, random });
  const observation = earlyBaitResponse + 7;
  assert.deepEqual(sweep.inputs.slice(earlyBaitResponse, observation), idle.inputs.slice(earlyBaitResponse, observation));
  assert.equal(idle.inputs[observation], 0);
  assert.equal(sweep.inputs[observation], B.R | B.D);
});

function signatureMatch(id, gap, wall = false) {
  const match = newMatch(CH.findIndex(c => c.id === id), 0, 0);
  match.phase = 'fight';
  const cpu = match.f[0];
  cpu.x = wall ? FF.sim.XR - gap : 400;
  match.f[1].x = cpu.x + gap;
  const decide = create(2, () => 0);
  function play(ticks, input = 0) {
    for (let i = 0; i < ticks; i++) step(match, decide(match, 0), input);
  }
  return { match, cpu, play };
}

test('CPU spends on the signature at its own range and saves Switch Heel at a blocked landing', () => {
  for (const [id, gap] of [['rex', 141], ['tit', 152], ['vip', 233], ['kir', 301], ['wiz', 260]]) {
    const { cpu, play } = signatureMatch(id, gap);
    play(1);
    assert.equal(cpu.mv, id + '_sb');
    assert.equal(cpu.mt, 0);
  }
  for (const [id, gap, wall] of [['tit', 185], ['vip', 198, true], ['kir', 550], ['gas', 140], ['wiz', 600]]) {
    const { cpu, play } = signatureMatch(id, gap, wall);
    play(1);
    assert.notEqual(cpu.mv, id + '_sb');
  }
});

test('PU 3000 and Gasdini can reflect a live Fire Mission capsule before it bursts', () => {
  for (const id of ['bot', 'wiz']) {
    const { match, cpu, play } = signatureMatch(id, 270);
    match.f[1].ch = CH.findIndex(c => c.id === 'kir');
    step(match, 0, B.R | B.S);
    while (!match.pr.length && match.frame < 25) step(match, 0, 0);
    assert.equal(match.pr[0]?.k, 'capsule', id);
    play(1);
    assert.equal(cpu.mv, id + '_sb', id);
    for (let t = 0; t < 24 && match.pr[0]?.o === 1; t++) step(match, 0, 0);
    assert.equal(match.pr[0]?.k, 'capsule', id);
    assert.equal(match.pr[0].o, 0, id);
  }
});

test('Gaston times a parry against a visible kick and guards low against a sweep', () => {
  for (const low of [false, true]) {
    const { match, cpu, play } = signatureMatch('gas', 150);
    step(match, 0, low ? B.D | B.K : B.K);
    play(25);
    assert.equal(cpu.hp, 100);
    assert.equal(match.ev.filter(e => e.k === 'parry').length, low ? 0 : 1);
    assert.equal(match.ev.find(e => e.k === 'hit')?.blk, low ? 1 : 0);
  }
});

test('Normal can commit a jab into the open glove', () => {
  const { match } = signatureMatch('gas', 125);
  step(match, B.L | B.S, 0);
  const rex = create(1, () => .31);
  for (let i = 0; i < 12; i++) step(match, 0, rex(match, 1));
  assert.equal(match.ev.filter(e => e.k === 'parry').length, 1);
  assert.equal(match.f[0].mv, 'gas_riposte');
});

test('Normal waits under a high vault but still jumps an incoming projectile', () => {
  const { match } = signatureMatch('vip', 210);
  step(match, B.L | B.S, 0);
  for (let t = 0; t < 14; t++) step(match, 0, 0);
  const rex = create(1, () => .1);
  assert.equal(rex(match, 1), 0);
  match.pr.push({ k: 'bean', o: 0, x: match.f[1].x - 80, vx: 10 });
  assert.equal(rex(match, 1), B.U | B.L);
});

test('Normal can catch Switch Heel on the first or a later active tick of a jab', () => {
  for (const [side, rival, gap, start, contact] of [[0, 'rex', 205, 23, 4], [1, 'vip', 245, 18, 5]]) {
    const { match } = signatureMatch('vip', gap);
    match.f[1].ch = CH.findIndex(c => c.id === rival);
    if (side) for (const f of match.f.reverse()) {
      f.x = FF.sim.W - f.x;
      f.f *= -1;
    }
    const decide = create(1, () => .1);
    step(match, side ? 0 : B.L | B.S, side ? B.R | B.S : 0);
    for (let t = 0; t < start; t++) step(match, 0, 0);
    const jab = decide(match, 1 - side);
    assert.equal(jab, B.P);
    step(match, side ? jab : 0, side ? 0 : jab);
    for (let t = 0; t < contact; t++) step(match, 0, 0);
    assert.equal(match.f[1 - side].t, contact);
    assert.equal(match.f[side].st, 'airhit');
    assert.deepEqual(match.ev.filter(e => e.k === 'hit').map(e => e.v), [side]);
  }
});

test('a late anti-air faces the side Viper occupies when the defender starts the jab', () => {
  // At gap 340 she crosses just before slot 1 can turn. At 399 (slot 1)
  // or 315 (slot 0) the roots coincide and the last facing is retained.
  for (const [slot, gap, reaches] of [[1, 340, true], [0, 340, false], [1, 399, false], [0, 315, false]]) {
    const { match } = signatureMatch('vip', gap);
    if (!slot) match.f.reverse();
    const move = B.L | B.S;
    step(match, slot ? move : 0, slot ? 0 : move);
    for (let t = 0; t < 24; t++) step(match, 0, 0);
    const input = create(1, () => .1)(match, slot);
    assert.equal(input === B.P, reaches, 'defender ' + slot + ', gap ' + gap);
    // Force the jab even when declined, verifying whether it could have hit.
    step(match, slot ? 0 : B.P, slot ? B.P : 0);
    for (let t = 0; t < 4; t++) step(match, 0, 0);
    assert.deepEqual(match.ev.filter(e => e.k === 'hit').map(e => e.v), reaches ? [1 - slot] : []);
  }
});

test('Kira advances the fuse when the rival runs in after launch, spending no more gas', () => {
  const { match, cpu, play } = signatureMatch('kir', 202);
  play(15);
  play(10, B.L);
  play(10);
  const blast = match.ev.find(e => e.k === 'airburst');
  assert.ok(Math.abs(blast.x - match.f[1].x) <= 25);
  assert.ok(match.f[1].hp < 100);
  assert.equal(cpu.mt, 0);
});

test('Viper follows a clean side switch with a close jab', () => {
  const { match, play } = signatureMatch('vip', 205);
  play(79);
  const contacts = match.ev.filter(e => e.k === 'hit').map(e => [e.n, e.p]);
  assert.deepEqual(contacts, [[1, 10], [2, 4]]);
});

test('a CPU defender commits to one read of Titan’s hands or Viper’s landing side', () => {
  for (const [id, gap, cue] of [['tit', 167, 7], ['vip', 225, 30]]) {
    for (const correct of [true, false]) {
      const match = newMatch(CH.findIndex(c => c.id === id), 0, 0);
      match.phase = 'fight';
      match.f[1].x = match.f[0].x + gap;
      step(match, B.L | B.S, 0);
      for (let t = 0; t < cue; t++) step(match, 0, 0);
      // A late second guess would always be right.
      let first = true;
      const decide = create(1, () => {
        if (!first) return 0;
        first = false;
        return correct ? .1 : .9;
      });
      for (let t = 0; t < 16; t++) step(match, 0, decide(match, 1));
      if (id === 'tit') assert.equal(match.f[1].st, correct ? 'jump' : 'grabbed');
      else assert.equal(match.f[1].st, correct ? 'block' : 'hit');
    }
  }
});

test('Normal Gasdini baits repeated kicks beyond kick reach without crashing on a projectile side special', () => {
  const run = baitExchange(1, earlyBaitResponse, { cpuId: 'wiz', gap: 246.5, gas: 60 });
  assert.equal(run.inputs[130], 0);
  assert.equal(run.punishTick, undefined);
  assert.deepEqual(run.contacts, []);
});

test('Normal Viper and Titan crouch-guard repeated sweeps and punish blocked sweep recovery', () => {
  for (const [oppId, cpuId, gap] of [['rex', 'vip', 150], ['vip', 'tit', 135]]) {
    const match = newMatch(CH.findIndex(c => c.id === oppId), CH.findIndex(c => c.id === cpuId), 0);
    match.phase = 'fight';
    match.f[0].x = 400;
    match.f[1].x = 400 + gap;
    // 0.7 is above the single-sweep 0.5 guard chance, below the repeated-sweep 0.85 chance
    const decide = create(1, () => 0.7);
    let blocked = false;
    for (let t = 0; t < 140; t++) {
      const p1 = t % 35 < 2 ? B.D | B.K : B.D;
      const p2 = decide(match, 1);
      step(match, p1, p2);
      if (match.ev.some(e => e.k === 'hit' && e.blk)) blocked = true;
      if (blocked && match.f[0].hp < 100) break;
    }
    assert.ok(blocked, `${cpuId} should crouch-guard repeated sweeps from ${oppId}`);
    assert.ok(match.f[0].hp < 100, `${cpuId} should punish blocked ${oppId} sweep recovery`);
  }
});
