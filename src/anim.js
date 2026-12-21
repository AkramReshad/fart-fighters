// The simulation owns combat. The actor carries only presentation state,
// including the planted foot when a match is restored partway through a step.
(function () {
  const { CH, W } = FF.sim;
  const stepping = st => st === 'walk' || st === 'idle' || st === 'crouch';

  function makeActor(ch) {
    const id = CH[ch].id;
    return {
      ch, get art() { return FF.cels.get(id); },
      butt: { x: 0, y: 0 }, buttDir: { x: 0, y: 0 }, head: { x: 0, y: 0 }
    };
  }

  function footworkHint(actor) {
    const m = actor.motion;
    if (!m) return null;
    return stepping(m.state) ? actor.art.footworkHint?.(m) ?? null : actor.art.actionHint?.(m) ?? null;
  }

  function advance(actor, f, state, hint) {
    if (!Number.isFinite(hint?.travel) || Math.abs(hint.travel) > W * 2 ||
        (!stepping(f.st) && !actor.art.actionHint)) hint = null;
    actor.art.advance(actor, f, state, hint);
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

  FF.anim = { makeActor, footworkHint, advance, targetPose, drawActor, releaseOrigin };
})();
