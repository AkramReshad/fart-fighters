// The simulation owns combat. The actor carries only presentation state,
// including the planted foot when a match is restored partway through a step.
(function () {
  const { CH, GY, M, W } = FF.sim;
  const stepping = st => st === 'walk' || st === 'idle' || st === 'crouch';

  function makeActor(ch) {
    const id = CH[ch].id;
    return {
      ch, get art() { return FF.cels.get(id); },
      butt: { x: 0, y: 0 }, buttDir: { x: 0, y: 0 }, head: { x: 0, y: 0 }, hip: { x: 0, y: 0 },
      dustCue: null, takeoffTick: null, landTick: null
    };
  }

  function footworkHint(actor) {
    const m = actor.motion;
    if (!m) return null;
    const hint = stepping(m.state) ? actor.art.footworkHint?.(m) ?? null : actor.art.actionHint?.(m) ?? null;
    if (actor.landTick === null && !actor.hitstopFreeze && !actor.armorHit) return hint;
    return {
      ...hint,
      ...(actor.landTick !== null && { landTick: actor.landTick }),
      ...(actor.hitstopFreeze && { hitstopFreeze: true }),
      ...(actor.armorHit && { armorHit: true })
    };
  }

  function takeoffTick(f) {
    if (f.st !== 'jump' || f.aa || f.vy >= -10) return null;
    // The jump input starts the clock on the floor. The following tick
    // adds the first upward velocity to that exact starting height.
    if (f.t === 1 && f.y === GY) return 0;
    if (f.t === 2 && f.y === GY + f.vy) return 1;
    return null;
  }

  function canRestoreHitstop(actor, f, state) {
    const last = actor.effectFrame;
    if (state.stop !== 0 || !(state.sf < 0) || !last || actor.ch !== f.ch ||
        last.round !== state.round || last.st !== f.st || last.mv !== f.mv || last.tick !== f.t) return false;
    if (last.frame === state.frame) return actor.hitstopFreeze === true;
    return last.frame + 1 === state.frame && last.stop === 1 && last.sf < 0;
  }

  function advance(actor, f, state, hint) {
    const validHint = (hint && Number.isFinite(hint.travel) && Math.abs(hint.travel) <= W * 2 &&
      (stepping(f.st) || actor.art.actionHint)) ? hint : null;
    const freezeHint = state.stop === 0 && state.sf < 0 && hint?.hitstopFreeze === true;
    const poseHint = validHint ?? (freezeHint && f.st === 'atk' ? { hitstopFreeze: true } : null);
    actor.dustCue = null;
    actor.art.advance(actor, f, state, poseHint);

    const last = actor.effectFrame;
    const prev = last && last.round === state.round && last.frame + 1 === state.frame ? last : null;
    const frozen = prev?.stop > 0;
    actor.hitstopFreeze = state.stop === 0 && state.sf < 0 && (freezeHint || frozen && prev.sf < 0);
    actor.hitstop = state.stop > 0 && state.sf < 0 || actor.hitstopFreeze;
    actor.wasFrozen = frozen || actor.hitstopFreeze;
    actor.armorHit = actor.hitstop && (hint?.armorHit === true || frozen && actor.armorHit ||
      !!state.ev?.some(e => e.k === 'armor' && state.f?.[e.i] === f));

    actor.takeoffTick = takeoffTick(f);
    const moveLanding = f.st === 'atk' && !!M[f.mv]?.le;
    const grounded = f.y >= GY && (stepping(f.st) || moveLanding);
    if (!grounded) {
      actor.landTick = null;
    } else if (hint?.landTick === 0 || hint?.landTick === 1) {
      actor.landTick = hint.landTick;
    } else if (!frozen) {
      const fromAir = prev && (prev.st === 'jump' || M[prev.mv]?.air || prev.y < GY && moveLanding);
      actor.landTick = fromAir ? 0 : prev && actor.landTick === 0 ? 1 : null;
    }
    actor.effectFrame = { round: state.round, frame: state.frame, st: f.st, mv: f.mv, tick: f.t, y: f.y, stop: state.stop, sf: state.sf };
  }

  function effects(actor, f, frame, paused) {
    let sx = 1, sy = 1;
    if (actor.takeoffTick === 0) { sx = 0.93; sy = 1.07; }
    if (actor.takeoffTick === 1) { sx = 0.95; sy = 1.05; }
    if (actor.landTick === 0) { sx = 1.07; sy = 0.93; }
    if (actor.landTick === 1) { sx = 1.05; sy = 0.95; }
    const hitstop = !paused && !!actor.hitstop;
    const shudder = hitstop && (f.st === 'hit' || f.st === 'airhit' || f.st === 'block' || f.st === 'ko' || actor.armorHit);
    const shudderX = shudder ? (frame % 2 ? 3 : -3) : 0;
    return { sx, sy, hitstop, shudderX };
  }

  function targetPose(f, state) {
    return FF.cels.get(CH[f.ch].id).pose(f, state);
  }

  function drawActor(c, actor, options) {
    actor.art.draw(c, actor, options);
  }

  function releaseOrigin(actor, event) {
    return actor.art.releaseOrigin(event);
  }

  FF.anim = { makeActor, footworkHint, canRestoreHitstop, advance, effects, targetPose, drawActor, releaseOrigin };
})();
