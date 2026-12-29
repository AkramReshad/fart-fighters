const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SLOTS = ['sn', 'ss', 'sd', 'sb', 'sx'];
const DISTANCES = [95, 125, 185, 240, 360, 520, 860];
const MOVE_TICK_LIMIT = 420;

function loadGame(gameRoot, renderedFighter) {
  const context = vm.createContext({});
  const source = ['sim.js', 'cpu.js'];
  if (renderedFighter) source.push('cels.js', renderedFighter + '-frames.js', renderedFighter + '.js');
  for (const file of source) {
    const filename = path.join(gameRoot, 'src', file);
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

function probeMove(sim, candidate, opponent, { slot, direction, distance, guard, contest = false, meter = 100, artist }) {
  const { state, player, rival, side } = startBout(sim, candidate, opponent, direction, distance, meter);
  const input = specialInput(sim, slot, direction);
  const away = direction > 0 ? sim.B.R : sim.B.L;
  const defense = guard === 'crouch' ? away | sim.B.D : guard === 'stand' ? away : 0;
  const expected = sim.CH[candidate].mv[slot];
  const actor = {};
  const drawings = new Set();
  artist?.advance(actor, player, state);
  const result = { direction, distance, started: null, paid: null, recovered: null,
    retry: false, firstHit: null, blocked: false, damage: 0, release: [],
    waterContacts: 0, missingDrawing: null, drawings: 0, interrupted: null };
  for (let tick = 0; tick <= MOVE_TICK_LIMIT; tick++) {
    const candidateInput = tick === 0 ? input : 0;
    const previous = { tick: player.t, move: player.mv };
    const rivalInput = tick === 0 && contest ? sim.B.P : defense;
    if (side === 0) sim.step(state, candidateInput, rivalInput);
    else sim.step(state, rivalInput, candidateInput);
    if (tick === 0) {
      result.started = player.mv;
      result.paid = meter - player.mt;
      if (player.mv !== expected) break;
    }
    if (artist) {
      artist.advance(actor, player, state);
      if (player.mv === expected) {
        const drawing = artist.drawing(actor.pose);
        if (drawing?.rect) drawings.add(drawing.clip + ':' + drawing.number);
        else result.missingDrawing ??= { tick: player.t, pose: actor.pose ?? null };
      }
    }
    for (const event of state.ev) {
      if (event.k === 'draftJet' && event.i === side) {
        const rendered = event.ground ? null : artist?.releaseOrigin?.(event);
        result.release.push({ event, root: previous, rendered, renderedDirection: actor.buttDir });
      }
      if (event.k === 'draftWaterHit' && event.i === side) result.waterContacts++;
      if (event.k === 'hit' && event.blk) result.blocked = true;
      if (event.k === 'hit' && event.v === 1 - side && result.firstHit === null) result.firstHit = tick;
      if (event.k === 'hit' && event.v === side && previous.move === expected && player.mv !== expected) {
        result.interrupted ??= { tick, moveTick: previous.tick, released: result.release.length > 0 };
      }
    }
    state.ev.length = 0;
    if (result.recovered === null && sim.neutral(player) && !sim.airborne(player) && state.stop === 0) {
      result.recovered = tick;
    }
    if (state.phase !== 'fight') break;
    if (result.recovered !== null && !state.pr.some(projectile => projectile.o === side)) break;
  }
  result.drawings = drawings.size;
  result.damage = Math.max(0, 100 - rival.hp);
  if (result.recovered !== null && state.phase === 'fight') {
    if (side === 0) sim.step(state, sim.B.P, defense);
    else sim.step(state, defense, sim.B.P);
    result.retry = player.mv === 'jab';
  }
  return result;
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

function compactProbe({ release, ...probe }) {
  return { ...probe, release: release.map(({ event, root, rendered, renderedDirection }) => ({
    tick: root.tick, move: event.move, ground: !!event.ground,
    x: event.originX ?? rendered?.x ?? event.x, y: event.originY ?? rendered?.y ?? event.y,
    direction: renderedDirection
  })) };
}

function checkRelease({ show, definition, move, direction, sim, candidate, orientation, artist, heading, expectedTick, report }) {
  const [primary, ...rest] = show.release.filter(({ event }) => !event.ground);
  if (!primary) {
    report('missing-jet-release', `${move} never emitted a rear-jet event facing ${orientation}.`);
    return;
  }
  const { event, root, rendered, renderedDirection } = primary;
  if (rest.length || root.tick !== expectedTick || event.t !== expectedTick + 1 || event.move !== move ||
      event.mv !== move || event.dir !== direction || ![event.x, event.y].every(Number.isFinite)) {
    report('invalid-jet-release', `${move} emitted a rear jet with an invalid tick, identifier, facing or root.`,
      { expectedTick, observedTick: root.tick, eventTick: event.t, releases: rest.length + 1 });
    return;
  }
  if (definition.landingBurst) {
    const landings = show.release.filter(({ event }) => event.ground);
    const landing = landings[0]?.event;
    const expected = definition.landingBurst.k;
    if (landings.length !== 1 || landing.kind !== expected || !Number.isFinite(landing.x) || landing.y >= sim.GY ||
        landing.y < sim.GY - sim.PK[expected].h) {
      report('missing-landing-release', `${move} did not emit one footprint-level landing burst after takeoff.`);
    }
  }
  if (!artist) return;
  if (![rendered?.x, rendered?.y, renderedDirection?.x, renderedDirection?.y].every(Number.isFinite)) {
    report('missing-rendered-outlet', `${move} has no finite release socket on its packed drawing.`);
    return;
  }
  if (Number.isFinite(heading)) {
    const angle = heading * Math.PI / 180;
    const projection = Math.cos(angle) * direction * renderedDirection.x + Math.sin(angle) * renderedDirection.y;
    if (projection < .83) {
      report('misdirected-jet', `${move} fires away from its authored direction on the release drawing.`,
        { heading, renderedDirection });
    }
  }
  const spawn = definition.spawn?.find(projectile => projectile.t === expectedTick);
  const scale = sim.CH[candidate].sc;
  const gameplay = spawn ? { x: event.x + spawn.x * direction * scale, y: event.y - spawn.y * scale } : null;
  const origin = { x: event.originX, y: event.originY };
  const originError = Math.hypot(origin.x - rendered.x, origin.y - rendered.y);
  const error = gameplay ? Math.max(originError, Math.hypot(gameplay.x - rendered.x, gameplay.y - rendered.y)) : originError;
  if (!Number.isFinite(error) || error > 2) {
    report('displaced-jet-origin', `${move} emits away from the outlet on its packed facing-${orientation} drawing.`,
      { event: origin, projectile: gameplay, rendered, error });
  }
}

function auditCombat({
  gameRoot, fighter, reference, slots, requireJet = false, requireContact = requireJet,
  requireWaterContact = false, verifyRender = false, specials, releaseTicks
}) {
  const diagnostics = [];
  const metrics = { moves: {}, rounds: [], referenceRounds: [] };
  const report = (code, issue, details) => diagnostics.push({ stage: 'balance', code, issue, ...details });
  const { sim, cpu, cels } = loadGame(gameRoot, verifyRender ? fighter : null);
  const artist = cels?.get(fighter);
  const candidate = sim.CH.findIndex(entry => entry.id === fighter);
  const opponent = sim.CH.findIndex(entry => entry.id === reference);
  if (candidate < 0) report('fighter-not-registered', `${fighter} could not enter a match through the built roster.`);
  if (opponent < 0 || opponent === candidate) report('reference-not-registered', `${reference} is not a distinct opponent in the built roster.`);
  if (verifyRender && (!artist?.advance || !artist.drawing || (requireJet && !artist.releaseOrigin))) {
    report('render-adapter-not-registered', `${fighter} is missing its required animation or emission hooks in the built cel renderer.`);
  }
  if (diagnostics.length) return { diagnostics, metrics };

  const rosterMoves = sim.CH[candidate].mv;
  for (const slot of slots ?? SLOTS) {
    const move = rosterMoves[slot];
    const definition = sim.M[move];
    const details = { slot, move };
    if (!definition) {
      if (slots || requireJet || slot !== 'sb' || move) report('missing-move', `${slot} does not resolve to a move in the built simulator.`, details);
      continue;
    }
    if (!Number.isFinite(definition.dur) || definition.dur <= 0 ||
        !Number.isFinite(definition.cost) || definition.cost < 0 || definition.cost > 100) {
      report('invalid-move-definition', `${move} has an invalid duration or meter cost.`, details);
      continue;
    }

    const facings = [1, -1].map(direction => {
      const options = { slot, direction };
      const trials = DISTANCES.map(distance => probeMove(sim, candidate, opponent, { ...options, distance, artist }));
      const hit = trials.find(trial => trial.firstHit !== null && trial.damage > 0);
      const safe = [...trials].reverse().find(trial => trial.firstHit === null && trial.retry);
      const ready = safe || [...trials].reverse().find(trial => trial.retry);
      const dry = definition.cost > 0
        ? probeMove(sim, candidate, opponent, { ...options, distance: DISTANCES.at(-1), meter: definition.cost - 1 })
        : null;
      const guardDistances = [...new Set([hit?.distance, ...DISTANCES.slice(0, -1)].filter(Number.isFinite))];
      const defended = hit && guardDistances.some(distance => ['crouch', 'stand'].some(guard =>
        probeMove(sim, candidate, opponent, { ...options, distance, guard }).blocked
      ));
      const contested = probeMove(sim, candidate, opponent, { ...options, distance: DISTANCES[0], contest: true });
      return { direction, trials, hit, ready, dry, defended, contested };
    });

    for (const facing of facings) {
      const { direction, trials, hit, ready, dry, defended, contested } = facing;
      const orientation = direction > 0 ? 'right' : 'left';
      const context = { ...details, facing: orientation };
      const sample = trials.find(trial => trial.started !== move || trial.paid !== definition.cost);
      if (sample) {
        report('control-or-meter', `${move} failed to start or spend its documented meter facing ${orientation}.`,
          { ...context, expected: definition.cost, observed: sample.paid, started: sample.started });
        continue;
      }
      if (dry && (dry.started !== 'dud' || dry.paid !== 0)) {
        report('meter-gate', `${move} did not enter the dry-fire recovery when one point below its meter cost facing ${orientation}.`,
          { ...context, started: dry.started, paid: dry.paid });
      }
      if (!ready) report('no-recovery', `${move} never returned to a grounded state that accepted a jab facing ${orientation}.`, context);
      if (contested.interrupted && (!contested.retry || (!contested.interrupted.released && contested.release.length))) {
        report('unsafe-interrupt-recovery', `${move} did not clear the interrupted attack and accept a jab after hitstun.`,
          { ...context, attempt: compactProbe(contested) });
      }
      if (!hit && requireContact) {
        report('no-hit-opportunity', `${move} did not damage a stationary ${reference} facing ${orientation}.`,
          { ...context, distances: DISTANCES });
      }
      if (hit && !defended && requireContact) {
        report('no-guard-opportunity', `${move} could not be blocked by a standing or crouching guard facing ${orientation}.`,
          { ...context, distances: DISTANCES.slice(0, -1) });
      }
      if (requireJet) {
        const show = ready || hit || trials[0];
        checkRelease({ show, definition, move, direction, sim, candidate, orientation, artist,
          expectedTick: releaseTicks?.[slot] ?? definition.ev?.find(event => event.k === 'draftJet')?.t,
          heading: specials?.[slot]?.direction,
          report: (code, issue, extra) => report(code, issue, { ...context, ...extra }) });
      }
      if (requireWaterContact && hit && definition.spawn?.length && !hit.waterContacts) {
        report('missing-water-contact', `${move} damaged its opponent without a water collision event.`, context);
      }
      if (artist && (ready?.missingDrawing || (ready && ready.drawings < 3))) {
        report('invalid-runtime-animation', `${move} did not select multiple packed drawings through its complete animation.`,
          { ...context, drawings: ready.drawings, missing: ready.missingDrawing });
      }
    }
    const [right, left] = facings;
    if (right.hit && left.hit && (right.hit.distance !== left.hit.distance || Math.abs(right.hit.damage - left.hit.damage) > .01)) {
      report('asymmetric-contact', `${move} has different clean contact results from mirrored starting positions.`,
        { ...details, right: compactProbe(right.hit), left: compactProbe(left.hit) });
    }
    metrics.moves[slot] = {
      move, expectedCost: definition.cost,
      facings: facings.map(({ direction, trials, defended, dry, contested }) => ({
        direction, defended: !!defended, insufficientMeter: dry?.started || null,
        contested: compactProbe(contested), trials: trials.map(compactProbe)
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
