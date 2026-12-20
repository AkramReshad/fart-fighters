// Titan's draft covers the planted guard, lead jab and standing thrust kick.
(function () {
  const { titFrames: frames } = FF;
  const { cel, sheet } = FF.cels;

  const breath = sheet('idle', [[0, 1], [9, 2], [15, 3], [22, 4], [37, 5], [43, 6]]);
  const trailingCape = cel('idleDrag', 5);
  function idle(t) {
    // Hold the lifted crest for a beat after the shoulders begin to fall.
    return t >= 32 && t < 37 ? trailingCape : breath(t);
  }
  const jab = sheet('jab', [[1, 2], [3, 3], [4, 4], [8, 5]]);
  const kick = sheet('kick', [[3, 2], [5, 3], [16, 5], [18, 2]]);
  const land = sheet('kickLand', [[21, 1], [23, 2], [25, 3]]);

  // World-unit landmarks measured from the registered root, positive up.
  const heads = {
    idle: [[13, 278], [14, 282], [15, 286], [15, 288], [14, 281], [13, 276]],
    idleDrag: [null, null, null, null, [14, 281]],
    jab: [null, [15, 276], [18, 278], [22, 278], [19, 278]],
    kick: [null, [-9, 294], [-18, 301], null, [-11, 298]],
    kickToe: [[9, 285], [2, 285]],
    kickContact: [[-25, 294]],
    kickPass: [[-24, 291], [-26, 290]],
    kickLand: [[8, 285], [13, 286], [13, 289]]
  };

  function pose(f, _state, motion = {}) {
    if (f.st === 'atk') {
      if (f.mv === 'jab') {
        if (f.t === 0) return motion.entry || idle(0);
        return f.t >= 12 ? idle(0) : jab(f.t);
      }
      if (f.mv === 'kick') {
        if (f.t === 0) return motion.entry || idle(0);
        if (f.t >= 26) return idle(0);
        // The new lead plant takes the weight while the rear heel settles.
        if (f.t >= 21) return land(f.t);
        let drawing = kick(f.t);
        if (f.t < 3) drawing = cel('kickToe', 1);
        else if (f.t === 7) drawing = cel('kickPass', 1);
        else if (f.t >= 8 && f.t < 14) drawing = cel('kickContact', 1);
        else if (f.t >= 14 && f.t < 16) drawing = cel('kickPass', 2);
        else if (f.t === 20) drawing = cel('kickToe', 2);
        // The push in the combat model advances the root. Hold the support
        // sole in street space until the other boot returns to the floor.
        const dx = motion.start === undefined ? 0 : (motion.start - f.x) * f.f;
        return cel(drawing.clip, drawing.number, dx);
      }
    }
    return idle(f.t % 52);
  }

  function advance(actor, f, state) {
    const motion = actor.motion || (actor.motion = {});
    const sameRound = motion.round === state.round;
    if (!sameRound || motion.move !== f.mv || f.t < motion.tick) {
      motion.start = f.x;
      motion.entry = sameRound && motion.state === 'idle' ? actor.pose : null;
      if (sameRound && motion.move === 'jab' && f.mv === 'kick') {
        motion.entry = actor.pose.clip === 'jab' ? cel('jab', 5) : actor.pose;
      }
    }
    motion.round = state.round;
    motion.state = f.st;
    motion.move = f.mv;
    motion.tick = f.t;

    const drawing = actor.pose = pose(f, state, motion);
    const [headX, headY] = heads[drawing.clip][drawing.number - 1];
    const x = f.x + f.f * drawing.dx;
    actor.head.x = x + f.f * headX;
    actor.head.y = f.y - headY;
    actor.hip = { x, y: f.y - 150 };
    actor.butt.x = x - f.f * 43;
    actor.butt.y = f.y - 144;
    actor.buttDir = { x: -f.f, y: 0 };
  }

  function releaseOrigin(event) {
    return { x: event.x - event.dir * 43, y: event.y - 144 };
  }

  FF.cels.register('tit', frames, { pose, advance, releaseOrigin });
})();
