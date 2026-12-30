const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { SLOTS } = require('./integration-combat.js');
const DISTANCES = [95, 125, 185, 240, 360, 520, 860];
const MOVE_TICK_LIMIT = 630;

function loadGame(gameRoot, fighter) {
  if (typeof fighter !== 'string' || !/^[a-z][a-z0-9]{0,31}$/.test(fighter)) throw Error('Invalid candidate fighter ID.');
  const context = vm.createContext({}, { codeGeneration: { strings: false, wasm: false } });
  const source = ['sim.js', 'cpu.js', 'cels.js', 'emissions.js', 'stance.js',
    fighter + '-frames.js', fighter + '-meta.js', fighter + '.js'];
  for (const file of source) {
    const filename = path.join(gameRoot, 'src', file);
    if (file === fighter + '-meta.js' && !fs.existsSync(filename)) continue;
    vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename, timeout: 5000 });
  }
  return context.FF;
}

function specialInput({ B }, slot, direction) {
  const toward = direction > 0 ? B.R : B.L;
  const away = direction > 0 ? B.L : B.R;
  return {
    sn: B.S, ss: B.S | toward, sd: B.S | B.D, sb: B.S | away, sx: B.X
  }[slot];
}

function startBout(sim, candidate, opponent, direction, distance, meter) {
  const side = direction > 0 ? 0 : 1;
  const state = sim.newMatch(...(side === 0 ? [candidate, opponent] : [opponent, candidate]), 0);
  for (let tick = 0; state.phase === 'intro' && tick < 360; tick++) {
    sim.step(state, 0, 0);
    state.ev.length = 0;
  }
  if (state.phase !== 'fight') throw Error('The simulator did not reach the fight phase from its normal intro.');
  const player = state.f[side], rival = state.f[1 - side];
  const center = (sim.XL + sim.XR) / 2;
  player.mt = meter;
  player.x = center - direction * distance / 2;
  rival.x = center + direction * distance / 2;
  return { state, player, rival, side };
}

function stepBout(sim, bout, input, defense) {
  if (bout.side === 0) sim.step(bout.state, input, defense);
  else sim.step(bout.state, defense, input);
}

function createDrawingProbe(artist, bout) {
  const actor = {};
  const seen = new Set();
  let missing = null;
  return {
    sample(selected = true) {
      artist.advance(actor, bout.player, bout.state);
      if (!selected) return;
      const drawing = artist.drawing(actor.pose);
      if (drawing?.rect?.length >= 6 && drawing.rect.slice(0, 6).every(Number.isFinite) &&
          drawing.rect[2] > 0 && drawing.rect[3] > 0 &&
          [actor.pose.dx, actor.pose.lift, actor.butt.x, actor.butt.y].every(Number.isFinite)) {
        seen.add(drawing.clip + ':' + drawing.number);
      } else {
        missing ??= { tick: bout.player.t, state: bout.player.st, pose: actor.pose ?? null };
      }
    },
    result: () => ({ drawings: seen.size, missingDrawing: missing }),
  };
}

function probeMove(sim, candidate, opponent, { slot, direction, distance, guard, contest = false, meter = 100, artist }) {
  const bout = startBout(sim, candidate, opponent, direction, distance, meter);
  const { state, player, rival, side } = bout;
  const input = specialInput(sim, slot, direction);
  const away = direction > 0 ? sim.B.R : sim.B.L;
  const defense = guard === 'crouch' ? away | sim.B.D : guard === 'stand' ? away : 0;
  const move = sim.CH[candidate].mv[slot];
  const expected = meter < sim.M[move].cost ? 'dud' : move;
  const drawing = artist && createDrawingProbe(artist, bout);
  drawing?.sample(false);
  const result = { direction, distance, started: null, paid: null, recovered: null,
    retry: false, firstHit: null, blocked: false, damage: 0, interrupted: null };
  for (let tick = 0; tick <= MOVE_TICK_LIMIT; tick++) {
    const previous = { tick: player.t, move: player.mv };
    stepBout(sim, bout, tick === 0 ? input : 0, tick === 0 && contest ? sim.B.P : defense);
    if (tick === 0) {
      result.started = player.mv;
      result.paid = meter - player.mt;
      if (player.mv !== expected) break;
    }
    drawing?.sample(player.mv === expected);
    for (const event of state.ev) {
      if (event.k === 'hit' && event.blk) result.blocked = true;
      if (event.k === 'hit' && event.v === 1 - side && result.firstHit === null) result.firstHit = tick;
      if (event.k === 'hit' && event.v === side && previous.move === expected && player.mv !== expected) {
        result.interrupted ??= { tick, moveTick: previous.tick };
      }
    }
    state.ev.length = 0;
    if (result.recovered === null && sim.neutral(player) && !sim.airborne(player) && state.stop === 0) {
      result.recovered = tick;
    }
    if (state.phase !== 'fight') break;
    if (result.recovered !== null && !state.pr.some(projectile => projectile.o === side)) break;
  }
  result.damage = Math.max(0, 100 - rival.hp);
  if (result.recovered !== null && state.phase === 'fight') {
    stepBout(sim, bout, sim.B.P, defense);
    result.retry = player.mv === 'jab';
  }
  return { ...result, ...drawing?.result() };
}

function probeMovement(sim, artist, candidate, opponent, direction, steps) {
  const bout = startBout(sim, candidate, opponent, direction, 780, 0);
  const { player } = bout;
  const startX = player.x;
  const drawing = createDrawingProbe(artist, bout);
  const states = new Set();
  const attacks = new Set();
  const travelByStep = [];
  let airborne = false;
  drawing.sample();
  for (const [frames, input] of steps) {
    const stepX = player.x;
    for (let tick = 0; tick < frames; tick++) {
      stepBout(sim, bout, input, 0);
      states.add(player.st);
      if (player.mv) attacks.add(player.mv);
      airborne ||= sim.airborne(player);
      drawing.sample();
      bout.state.ev.length = 0;
    }
    travelByStep.push(direction * (player.x - stepX));
  }
  return { ...drawing.result(), states: [...states], attacks: [...attacks], airborne,
    grounded: !sim.airborne(player), finalState: player.st, travel: direction * (player.x - startX), travelByStep };
}

function auditMovement(sim, artist, candidate, opponent, direction, report) {
  const { B } = sim;
  const toward = direction > 0 ? B.R : B.L;
  const away = direction > 0 ? B.L : B.R;
  const actions = {
    guard: { steps: [[55, 0]], state: 'idle', drawn: 2, neutral: true },
    advance: { steps: [[32, toward], [12, 0]], state: 'walk', drawn: 3, travel: 1, neutral: true },
    retreat: { steps: [[32, away], [12, 0]], state: 'walk', drawn: 3, travel: -1, neutral: true },
    turnBack: { steps: [[15, toward], [18, away], [12, 0]], state: 'walk', drawn: 3, reverse: true, neutral: true },
    jump: { steps: [[1, B.U], [95, 0]], state: 'jump', drawn: 3, airborne: true, neutral: true },
    crouch: { steps: [[12, B.D], [15, 0]], state: 'crouch', drawn: 2, neutral: true },
    dash: { steps: [[1, toward], [2, 0], [1, toward], [20, 0]], state: 'dash', drawn: 2, travel: 1, neutral: true },
    backdash: { steps: [[1, away], [2, 0], [1, away], [20, 0]], state: 'backdash', drawn: 2, travel: -1, neutral: true },
    jab: { steps: [[1, B.P], [40, 0]], attack: 'jab', drawn: 3, neutral: true },
    kick: { steps: [[1, B.K], [60, 0]], attack: 'kick', drawn: 3, neutral: true },
    sweep: { steps: [[1, B.D], [1, B.D | B.K], [60, 0]], attack: 'sweep', drawn: 3, neutral: true },
    airKick: { steps: [[1, B.U], [4, 0], [1, B.K], [95, 0]], attack: 'jk', drawn: 3, airborne: true, neutral: true },
  };
  const metrics = {};
  for (const [name, action] of Object.entries(actions)) {
    const result = probeMovement(sim, artist, candidate, opponent, direction, action.steps);
    metrics[name] = result;
    if ((action.state && !result.states.includes(action.state)) ||
        (action.attack && !result.attacks.includes(action.attack)) ||
        (action.airborne && !result.airborne) || (action.travel && action.travel * result.travel <= 0) ||
        (action.reverse && (result.travelByStep[0] <= 0 || result.travelByStep[1] >= 0)) ||
        (action.neutral && (!result.grounded || result.finalState !== 'idle'))) {
      report('invalid-movement', `${name} did not play and recover through normal controls.`, { action: name, result });
    }
    if (result.missingDrawing || result.drawings < action.drawn) {
      report('invalid-runtime-animation', `${name} did not select its packed drawings through normal controls.`, { action: name, result });
    }
  }
  return metrics;
}

function seededRandom(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

function runRound(sim, cpu, candidate, opponent, side, seed) {
  const state = sim.newMatch(...(side === 0 ? [candidate, opponent] : [opponent, candidate]), 0);
  const left = cpu.create(1, seededRandom(side === 0 ? seed : seed + 1));
  const right = cpu.create(1, seededRandom(side === 1 ? seed : seed + 1));
  const connects = [0, 0];
  const moveStarts = Object.create(null);
  const hardLimit = sim.ROUND_FRAMES + 4000;
  for (let tick = 0; tick < hardLimit; tick++) {
    const previousMove = state.f[side].mv;
    sim.step(state, left(state, 0), right(state, 1));
    const currentMove = state.f[side].mv;
    if (currentMove && currentMove !== previousMove) moveStarts[currentMove] = (moveStarts[currentMove] || 0) + 1;
    for (const event of state.ev) {
      if (event.k === 'hit' && (event.v === 0 || event.v === 1)) connects[1 - event.v]++;
    }
    state.ev.length = 0;
    if (state.phase === 'ko') break;
  }
  return {
    opponent: sim.CH[opponent].id, side, seed, ticks: state.frame,
    outcome: state.phase !== 'ko' ? 'unfinished' : state.rw < 0 ? 'draw' : state.rw === side ? 'win' : 'loss',
    finish: state.how || null,
    health: [state.f[side].hp, state.f[1 - side].hp],
    hits: [connects[side], connects[1 - side]],
    moveStarts
  };
}

function matchupOpponents(roster, candidate, reference) {
  const available = roster.map((fighter, index) => ({ fighter, index }))
    .filter(({ index }) => index !== candidate);
  const fastest = available.reduce((best, entry) => entry.fighter.walk > best.fighter.walk ? entry : best);
  const heaviest = available.reduce((best, entry) => entry.fighter.sc > best.fighter.sc ? entry : best);
  return [...new Set([reference, fastest.index, heaviest.index])];
}

function auditCombat({ gameRoot, fighter, reference }) {
  const diagnostics = [];
  const metrics = { movement: {}, moves: {}, rounds: [], referenceRounds: [] };
  const report = (code, issue, details) => diagnostics.push({ stage: 'balance', code, issue, ...details });
  let game;
  try {
    game = loadGame(gameRoot, fighter);
  } catch (error) {
    report('invalid-runtime-animation', error.message);
    return { diagnostics, metrics };
  }
  const { sim, cpu, cels } = game;
  const artist = cels.get(fighter);
  const candidate = sim.CH.findIndex(entry => entry.id === fighter);
  const opponent = sim.CH.findIndex(entry => entry.id === reference);
  if (candidate < 0) report('fighter-not-registered', `${fighter} could not enter a match through the built roster.`);
  if (opponent < 0 || opponent === candidate) report('reference-not-registered', `${reference} is not a distinct opponent in the built roster.`);
  if (!artist?.handlesMeta || !artist.advance || !artist.drawing || !artist.meta) {
    report('render-adapter-not-registered', `${fighter} is missing its packed full-body stance renderer or cue metadata.`);
  }
  if (diagnostics.length) return { diagnostics, metrics };

  const rosterMoves = sim.CH[candidate].mv;
  for (const direction of [1, -1]) {
    const facing = direction > 0 ? 'right' : 'left';
    metrics.movement[facing] = auditMovement(sim, artist, candidate, opponent, direction,
      (code, issue, details) => report(code, issue, { facing, ...details }));
  }

  for (const slot of SLOTS) {
    const move = rosterMoves[slot];
    const definition = sim.M[move];
    const details = { slot, move };
    if (!definition) {
      report('missing-move', `${slot} does not resolve to a move in the built simulator.`, details);
      continue;
    }
    if (!Number.isInteger(definition.dur) || definition.dur <= 0 ||
        !Number.isInteger(definition.cost) || definition.cost <= 0 ||
        (slot === 'sx' ? definition.cost !== 100 : definition.cost >= 100)) {
      report('invalid-move-definition', `${move} has an invalid duration or meter cost.`, details);
      continue;
    }
    if (definition.spawn?.some(shot => typeof artist.projectiles?.[shot.k] !== 'function')) {
      report('missing-projectile-visual', `${move} spawns a projectile without a packed visual.`, details);
    }

    const facings = [1, -1].map(direction => {
      const options = { slot, direction };
      const trials = DISTANCES.map(distance => probeMove(sim, candidate, opponent, { ...options, distance, artist }));
      const hit = trials.find(trial => trial.firstHit !== null && trial.damage > 0);
      const clean = [...trials].reverse().find(trial => trial.firstHit === null && trial.retry);
      const recovered = clean || [...trials].reverse().find(trial => trial.retry);
      const dry = probeMove(sim, candidate, opponent, { ...options, distance: DISTANCES.at(-1), meter: definition.cost - 1, artist });
      const guardDistances = [...new Set([hit?.distance, ...DISTANCES.slice(0, -1)].filter(Number.isFinite))];
      const defended = hit && guardDistances.some(distance => ['crouch', 'stand'].some(guard =>
        probeMove(sim, candidate, opponent, { ...options, distance, guard }).blocked
      ));
      const contested = probeMove(sim, candidate, opponent, { ...options, distance: DISTANCES[0], contest: true });
      return { direction, trials, hit, recovered, dry, defended, contested };
    });

    for (const { direction, trials, hit, recovered, dry, defended, contested } of facings) {
      const facing = direction > 0 ? 'right' : 'left';
      const context = { ...details, facing };
      const sample = trials.find(trial => trial.started !== move || trial.paid !== definition.cost);
      if (sample) {
        report('control-or-meter', `${move} failed to start or spend its specified meter facing ${facing}.`,
          { ...context, expected: definition.cost, observed: sample.paid, started: sample.started });
        continue;
      }
      if (dry.started !== 'dud' || dry.paid !== 0) {
        report('meter-gate', `${move} did not enter dry-fire recovery with insufficient meter.`,
          { ...context, started: dry.started, paid: dry.paid });
      }
      if (dry.missingDrawing || !dry.retry) {
        report('invalid-dry-fire-recovery', 'Dry fire could not display its packed drawings and recover into a jab.',
          { ...context, dry });
      }
      if (!recovered) report('no-recovery', `${move} never recovered into a grounded jab.`, context);
      if (contested.interrupted && !contested.retry) {
        report('unsafe-interrupt-recovery', `${move} did not clear the interrupted attack and accept a jab after hitstun.`,
          { ...context, attempt: contested });
      }
      if (!hit) {
        report('no-hit-opportunity', `${move} did not damage a stationary ${reference} facing ${facing}.`,
          { ...context, distances: DISTANCES });
      } else if (!defended) {
        report('no-guard-opportunity', `${move} could not be blocked by a standing or crouching guard facing ${facing}.`,
          { ...context, distances: DISTANCES });
      }
      const invalidDrawing = trials.find(trial => trial.missingDrawing);
      if (invalidDrawing || (recovered && recovered.drawings < 3)) {
        report('invalid-runtime-animation', `${move} did not select multiple packed drawings through its complete animation.`,
          { ...context, drawings: recovered?.drawings, missing: invalidDrawing?.missingDrawing });
      }
    }
    const [right, left] = facings;
    if (right.hit && left.hit && (right.hit.distance !== left.hit.distance || Math.abs(right.hit.damage - left.hit.damage) > .01)) {
      report('asymmetric-contact', `${move} has different clean contact results from mirrored starting positions.`,
        { ...details, right: right.hit, left: left.hit });
    }
    metrics.moves[slot] = {
      move, expectedCost: definition.cost,
      facings: facings.map(({ direction, trials, defended, dry, contested }) => ({
        direction, defended: !!defended, insufficientMeter: dry.started, contested, trials,
      }))
    };
  }

  if (diagnostics.some(({ code }) => ['missing-move', 'control-or-meter', 'invalid-move-definition'].includes(code))) {
    return { diagnostics, metrics };
  }
  for (const rival of matchupOpponents(sim.CH, candidate, opponent)) {
    for (const side of [0, 1]) {
      const seed = 1009 * (rival + 1) + side * 17;
      metrics.rounds.push(runRound(sim, cpu, candidate, rival, side, seed));
      metrics.referenceRounds.push(runRound(sim, cpu, opponent, rival, side, seed));
    }
  }
  const stalled = metrics.rounds.filter(round => round.outcome === 'unfinished');
  if (stalled.length) report('stalled-round', 'The built simulator did not resolve every seeded CPU round.', { rounds: stalled });
  if (metrics.rounds.every(round => round.health[1] >= 100)) {
    report('no-match-damage', `${fighter} dealt no damage in any of the seeded real CPU matchups.`);
  }
  return { diagnostics, metrics };
}

module.exports = { auditCombat };
