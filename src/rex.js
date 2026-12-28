// Rex Stone. The simulation owns movement and contact. An exposure sheet chooses
// a whole drawing at each combat tick, including frames held during hit stop.
(function () {
  const { sim, rexFrames: frames } = FF;
  const { cel, sourcePose, sheet, sequence, validTick } = FF.cels;

  const idle = sheet('idle', [[0,1],[8,2],[18,3],[21,4],[25,5],[32,6],[41,7],[45,8]]);
  const deep = sheet('bob', [[0,1],[7,2],[13,3],[18,4],[22,5],[26,6],[30,7],[36,8]]);
  const full = sheet('full', [[0,1],[6,2],[10,3],[13,4],[16,5],[21,6],[25,7],[29,8]]);
  const flex = sheet('flex', [[0,1],[4,2],[8,3],[12,4],[15,5],[19,6],[23,4],[29,5],[32,6],[36,7],[42,3],[47,2],[51,8]]);
  const victory = sheet('victory', [[0,1],[9,2],[15,3],[20,4],[50,3],[55,2],
    [61,5],[68,6],[94,5],[100,6],[121,5],[127,2]]);
  function guard(t, pressure) {
    if (pressure === 3) {
      const beat = t % 64;
      if (beat >= 32 && beat < 37) return cel('pressure', 7);
      if (beat >= 48 && beat < 53) return cel('pressure', 8);
      return full(beat % 32);
    }
    if (pressure === 2) {
      const beat = t % 40;
      if (beat < 6) return cel('pressure', 5);
      if (beat >= 21 && beat < 27) return cel('pressure', 6);
      return full(Math.floor(beat * 0.8));
    }
    if (pressure === 1) {
      const beat = t % 40;
      if (beat < 6) return cel('pressure', t % 80 < 40 ? 1 : 3);
      if (beat >= 19 && beat < 26) return cel('pressure', t % 80 < 40 ? 2 : 4);
      return deep(beat);
    }
    const beat = t % 48;
    if (beat >= 13 && beat < 18) return cel(beat < 16 ? 'settle' : 'shift', 1);
    if (beat >= 36 && beat < 41) return cel(beat < 38 ? 'shift' : 'settle', 1);
    return idle(beat);
  }

  const crouched = sheet('crouchIdle', [[0,1],[12,2],[18,3],[23,4],[32,5],[35,6],[40,7],[47,8]]);
  const dash = sequence([
    [0, 'dashIn', 2], [2, 'dashIn', 3], [4, 'dashIn', 4, 0, 8], [6, 'dashIn', 4, 0, 5],
    [8, 'dashIn', 5], [11, 'dash', 1], [12, 'rushDrive', 6], [14, 'bob', 7]
  ]);
  const backdash = sequence([
    [0, 'backStep', 1], [1, 'dash', 4, 9], [2, 'backStep', 2], [3, 'dash', 5, 0, -8],
    [4, 'dash', 5], [6, 'dash', 5, 0, -11], [7, 'backStep', 3], [8, 'dash', 6],
    [11, 'dash', 4, 5], [13, 'backStep', 1], [15, 'backStep', 4], [17, 'bob', 7]
  ]);
  const leap = sheet('jump', [[0,1],[2,2],[6,3],[37,5],[44,6]]);
  const tuck = sequence([
    [10, 'tuck', 1], [14, 'tuck', 2], [17, 'jump', 4], [18, 'tuck', 3],
    [25, 'tuck', 4], [30, 'tuck', 5], [34, 'tuck', 6]
  ]);
  const rise = sheet('rise', [[0,1],[3,2],[7,3],[10,4],[13,5],[16,6]]);
  const highHit = sheet('hurt', [[0,2],[2,3],[6,2],[10,1]]);
  const bodyHit = sheet('hurt', [[0,4],[2,5],[7,6],[12,4]]);
  const breakThrow = sheet('defense', [[0,6],[6,3],[9,4]]);
  const cover = sheet('defense', [[0,2],[2,3],[5,2],[8,1],[11,4]]);
  const pivot = sheet('turn', [[0,-2],[1,-3],[2,4],[3,3],[4,2],[5,1]]);
  const turnOut = sheet('turn', [[0,1],[2,2],[4,3],[5,4],[7,-5],[8,-6]]);
  const turnIn = sheet('turn', [[0,-6],[2,-5],[3,4],[5,3],[6,2],[8,1]]);
  const landTurn = sheet('turn', [[0,-8],[2,-7],[3,-5],[4,4],[5,3],[6,2],[7,1]]);
  const overhead = sheet('hammer', [[14,1],[16,2],[18,3],[20,4],[24,5],[27,6]]);
  const toss = sheet('shove', [[9,4],[12,5],[17,1],[22,6,-16]]);
  const carried = sequence([
    [0, 'caught', 1], [3, 'caught', 2], [6, 'fall', 1], [8, 'tumble', -1],
    [11, 'fall', -2], [13, 'tumble', -2], [15, 'tumble', 2], [17, 'fall', 3],
    [19, 'tumble', 3], [22, 'tumble', 4], [24, 'tumble', 5]
  ]);
  const kickback = sequence([
    [0, 'turn', 1], [1, 'turn', 3], [2, 'turn', 4], [3, 'slide', 1], [5, 'slide', 2],
    [7, 'slide', 3], [9, 'skid', 4], [11, 'skid', 5], [13, 'skid', 6],
    [17, 'hook', 2], [19, 'hook', 3], [21, 'hook', 4],
    [23, 'hook', 5], [27, 'crossTurn', 4], [30, 'hook', 6], [34, 'bob', 5],
    [37, 'bob', 3], [40, 'bob', 1]
  ]);

  const cross = sequence([
    [1, 'jab', 5], [2, 'crossTurn', 1], [3, 'crossTurn', 2], [4, 'cross', 3],
    [5, 'crossTurn', 3], [6, 'cross', 4], [11, 'cross', 5], [14, 'crossTurn', 4],
    [16, 'cross', 6], [18, 'shuffleBack', 2, 5], [20, 'shuffleBack', 8]
  ]);
  const kick = sequence([
    [1, 'kickRoll', 2], [2, 'kickRoll', 3], [3, 'thrust', 2], [5, 'thrust', 3],
    [6, 'kickPass', 1], [8, 'thrust', 4], [14, 'kickPass', 2], [16, 'thrust', 5],
    [18, 'thrust', 2], [20, 'kickPlant', 1], [22, 'shuffleBack', 5],
    [24, 'shuffleBack', 2, 5], [26, 'shuffleBack', 8]
  ]);
  const brace = sequence([
    [8, 'blastBrace', 1], [10, 'blastStep', 1], [12, 'blastBrace', 2], [14, 'blastBrace', 3],
    [17, 'blastStep', 2], [21, 'blastStep', 3], [26, 'blastBrace', 6]
  ]);
  const exhale = sequence([
    [0, 'blastReturn', 1], [4, 'blastReturn', 2], [9, 'blastReturn', 3], [13, 'blastStep', 4],
    [15, 'blastReturn', 4], [17, 'blastStep', 1], [18.5, 'blastBrace', 1]
  ]);

  function thrust(f, motion) {
    if (!f.t) return motion.entry || idle(0);
    if (motion.from === 'jab2' && f.t === 1 && motion.entry?.clip === 'cross' && motion.entry.number === 5) {
      return cel('crossTurn', 4);
    }
    const t = FF.cels.kickPoseTick(f);
    const drawing = kick(t);
    if (t >= 22 || motion.start === undefined) return drawing;
    // Hold the rear sneaker until the front toe lands. Absorb only the kick's
    // own travel so a dash cancel or a shove at the wall can still move Rex.
    const travel = Math.max(0, Math.min(15, (f.x - motion.start) * f.f));
    return cel(drawing.clip, drawing.number, -travel);
  }

  // The first tick of each impact matches the active window in sim.M.
  const attacks = {
    jab: sheet('jab', [[1,2],[2,3],[4,4],[8,5],[11,6]]),
    cp: sheet('low', [[0,1],[1,2],[3,3],[4,4],[8,5],[11,6]]),
    sweep: sheet('sweep', [[0,1],[3,2],[6,3],[8,4],[14,3],[17,5],[21,2],[25,6]]),
    jp: sequence([
      [0, 'air', 1], [3, 'airBreak', 1], [5, 'air', 2], [10, 'air', 3],
      [16, 'airBreak', 2], [23, 'airBreak', 3], [26, 'air', 1]
    ]),
    jk: sequence([
      [0, 'air', 4], [4, 'airBreak', 4], [6, 'air', 6], [10, 'airBreak', 5],
      [14, 'air', 5], [19, 'airBreak', 6], [25, 'airBreak', 4], [27, 'air', 4]
    ]),
    rex_overhead: sheet('chop', [[0,1],[4,2],[9,3],[30,6],[33,1]]),
    rex_throw: sequence([
      [0, 'shove', 6], [2, 'grapple', 1], [4, 'clinch', 1], [6, 'clinch', 2],
      [8, 'clinch', 3], [16, 'clinch', 4], [21, 'shove', 6, -18]
    ]),
    rex_sn: sheet('cannon', [[0,1],[13,2],[17,3],[21,4],[25,5],[32,6],[35,2],[38,1]]),
    rex_ss: sequence([
      [0, 'bob', 7], [1, 'bob', 5], [2, 'rushDrive', 1], [3, 'rush', 1], [5, 'rushDrive', 2],
      [7, 'rushDrive', 3], [8, 'rushAir', 1], [11, 'rushAir', 2], [14, 'rushAir', 3],
      [17, 'rushAir', 4], [20, 'rushAir', 3], [22, 'rushAir', 5], [25, 'rushAir', 6],
      [27, 'rushDrive', 4], [29, 'rush', 5], [32, 'rushDrive', 5], [34, 'rush', 6],
      [37, 'rushDrive', 6], [40, 'bob', 5], [42, 'bob', 7]
    ]),
    rex_sd: sequence([
      [0, 'bob', 7], [1, 'bob', 4], [2, 'upper', 1], [4, 'upper', 2], [5, 'upperFlight', 1],
      [6, 'upper', 3], [9, 'upperFlight', 2], [12, 'upperFlight', 3], [15, 'upperTuck', 1],
      [18, 'upper', 4], [22, 'upperFlight', 4], [26, 'upperTuck', 2], [30, 'upper', 5],
      [33, 'upperFlight', 5], [37, 'upperTuck', 3], [44, 'upperTuck', 4],
      [187, 'upper', 6], [191, 'upperFlight', 6], [194, 'bob', 4], [197, 'bob', 7]
    ]),
    dud: sequence([
      [0, 'dud', 1], [2, 'dudHop', 1], [3, 'dudHop', 2], [5, 'dud', 2], [6, 'dudHop', 3],
      [7, 'dud', 3], [11, 'dud', 4], [16, 'dud', 5], [18, 'dudHop', 4], [20, 'dud', 6]
    ])
  };

  function attack(f, S, motion) {
    const t = f.t;
    switch (f.mv) {
      case 'jab':
        if (motion.low && t < 2) return cel('duck', t ? 1 : 2);
        if (!t) return motion.entry || idle(0);
        break;
      case 'jab2':
        if (!t) return motion.entry || cel('jab', 4);
        if (t === 1 && motion.entry?.number === 6) return motion.entry;
        return cross(t);
      case 'kick':
        if (motion.low && t < 2) return cel('duck', t ? 1 : 2);
        return thrust(f, motion);
      case 'cp': case 'sweep':
        if (t < 2 && !motion.low) return cel('duck', t === 0 ? 1 : 2);
        break;
      case 'jp': case 'jk':
        if (t >= 28) return f.vy < 10 ? tuck(f.vy < 4 ? 25 : 31) : cel('jump', f.vy > 14 ? 6 : 5);
        break;
      case 'rex_overhead':
        if (t >= 14 && t < 30) return overhead(t);
        if (t >= 36) return cel('bob', 7);
        break;
      case 'rex_throw':
        if (S.grab) {
          const remaining = S.grab.until - S.frame;
          return cel('shove', remaining > 4 ? 1 : remaining > 2 ? 2 : 3);
        }
        if (t >= 25) return cel('bob', 7);
        if (motion.thrown) return toss(t);
        break;
      case 'rex_sn':
        if (motion.from === 'jab2' && t < 2 && motion.entry) return motion.entry;
        if (t < 10) return turnOut(t);
        if (t >= 39) return turnIn(t - 39);
        break;
      case 'rex_sb':
        if (f.skill?.finish === 'rex_sn' && t >= 7) return cel('slide', t < 10 ? 2 : 1);
        if (t >= 14 && t <= 16) {
          // The step drawings place the rear shoe 18 and 43 units farther
          // back. Match the measured return so a wall shortens the stride.
          const d = sim.kickbackReturn(f, t);
          if (d < 10) return cel('hook', 1, 1.5 - d);
          return d < 31 ? cel('dashIn', 3, 18 - d) : cel('dashIn', 4, 43 - d);
        }
        if (t === 17 && f.skill?.travel > 45) return cel('dashIn', 4, 0, 7);
        return kickback(t);
      case 'rex_sx': {
        if (t === 0 && S.sf >= 0) return flex((36 - S.stop) * 1.5);
        if (t < 8) return turnOut(t);
        if (t < 31) return brace(t);
        if (t < 35) return cel('blast', 4);
        if (t >= 102) return turnIn(t - 102);
        const end = motion.beamEnd || 83;
        if (t < end) return cel('cannonFire', 1 + Math.floor((t - 35) / 3) % 6);
        return exhale(20 * (t - end) / (102 - end));
      }
    }
    return attacks[f.mv](t);
  }

  function pose(f, S, motion = {}) {
    const t = f.t;
    switch (f.st) {
      case 'idle':
        if (S.phase === 'intro' && S.pt < 54) return flex(S.pt);
        // fall through
      case 'walk': {
        const land = motion.sinceLanding;
        if (land === 0) {
          const other = S.f[S.f[0] === f ? 1 : 0];
          if ((other.x - f.x) * f.f < 0) return cel('turn', 8);
        }
        if (land < 9 && motion.pivot < 8) return landTurn(motion.pivot);
        const walking = f.st === 'walk' && (motion.blocked || 0) < stopAt;
        if (motion.pivot < 6) return pivot(motion.pivot);
        const lift = t + (motion.lift ?? 4);
        if (lift < 4 && (walking || motion.stopping)) return liftIntoStep(motion.travel, land === 1 ? 0 : lift);
        if (!walking && !motion.stopping && land < 7) return land < 3 ? cel('jump', 7) : land < 5 ? cel('bob', 5) : cel('jump', 8);
        if (!walking && motion.low && t < 6) return cel('duck', t < 2 ? 3 : t < 4 ? 2 : 1);
        const stopTick = f.st === 'walk' ? motion.blocked - stopAt + 1 : Math.min(t, lift - 3);
        if (motion.stopping && stopTick < 5) return stopTick < 3 ? motion.stopping : sourcePose('walk-stop', cel('settle', 1));
        if (walking) return sourcePose('walk', walk(motion.travel ?? stepFrom(null, FF.cels.walkDistance(f)), t === 1 && f.vx * f.f > 0));
        return sourcePose('guard', guard(t + (motion.blue ? 19 : 0), S.phase === 'fight' ? sim.rexPressure(f) : 0));
      }
      case 'crouch':
        if (!motion.low && t < 5) return cel('duck', t < 3 ? 1 : 2);
        return crouched((t + 16) % 56);
      case 'dash': {
        const drawing = dash(t);
        if (motion.plant != null && (t < 4 || (t >= 8 && t < 11))) {
          return cel(drawing.clip, drawing.number, (motion.plant - f.x) * f.f);
        }
        return drawing;
      }
      case 'backdash': return backdash(t);
      case 'jump': return sourcePose('jump', t >= 10 && t < 37 ? tuck(t) : leap(t));
      case 'atk': return attack(f, S, motion);
      case 'grabbed': {
        if (S.grab?.dir) return carried(t);
        if (!S.grab) return cel('caught', 1);
        // The two roots can stop anywhere inside throw range. Keep the
        // gloves touching as Rex pulls the defender into the clinch.
        const gap = (S.f[S.grab.i].x - f.x) * f.f;
        return cel('caught', S.grab.until - S.frame > 4 ? 1 : 2, gap - 112);
      }
      case 'hit': {
        const reaction = FF.cels.hitReaction(f, 155);
        if (reaction === 'escape') return breakThrow(t);
        if (f.stun <= 3) return cel('defense', 4);
        return reaction === 'body' ? bodyHit(t) : highHit(t);
      }
      case 'block': return f.cr ? cel('duck', t >= 2 && t < 6 ? 6 : 5) : cover(t);
      case 'airhit': case 'ko':
        if (!sim.airborne(f)) return cel('fall', 6);
        if (sim.rebounding(f)) return cel('tumble', f.vy < 2 ? 5 : 6);
        if (t < 2) return cel('fall', 1);
        if (t < 4) return cel('tumble', 1);
        if (t < 7) return cel('fall', 2);
        if (f.vy < -3) return cel('tumble', 2);
        if (f.vy < 1) return cel('fall', 3);
        if (f.vy < 5) return cel('tumble', 3);
        return t < 18 ? cel('fall', 4) : cel('tumble', 4);
      case 'down': return t < 4 ? cel('tumble', 5) : t < 8 ? cel('tumble', 6) : cel('fall', 6);
      case 'getup': return rise(t);
      case 'win': return victory(t % 134);
    }
  }

  // Both directions use one continuous shuffle. A backward start enters on
  // the other support foot. Reversing retraces the current step in place.
  const stride = 87, stopAt = 3;
  const rear = -42.5, front = 129, transfer = 54;
  // First distance, support shoe in the drawing. Both shoes touch in 1 and 7.
  const steps = [
    [0,-47], [7,-52], [14,-59.5], [22,-68.5], [30,-77], [39,-86], [47,-93.5],
    [transfer,72], [59,67], [64,57.5], [73,50], [82,43.5]
  ];
  // Measure the shoe that was actually touching the street when Rex moved.
  // His landing stance and crouch are both narrower than his boxing guard.
  const riseKeys = [
    ['jump', 7, -65.5, 48.5], ['duck', 3, -70, 51.5],
    ['duck', 2, -71, 56.5], ['duck', 1, -71, 61]
  ];
  function liftIntoStep(d, index) {
    const [clip, n, left, right] = riseKeys[index];
    return cel(clip, n, (d < transfer ? rear - left : front - right) - d);
  }
  function stepFrom(previous, moved, entry, back = moved < 0) {
    let d = previous;
    if (d == null) {
      const start = takeoff.find(([clip, n]) => clip === entry?.clip && n === entry.number);
      const left = start?.[2] ?? -71;
      const right = start?.[3] ?? (entry?.clip === 'crouchIdle' ? 51 : 63);
      d = (back ? front - right : rear - left) - (start ? entry.dx : 0);
    }
    return phase(d + moved);
  }
  const { walk: shuffle, phase } = FF.cels.walkCycle(stride, steps.map(([at, shoe], i) =>
    [at, 'walk', i + 1, (shoe < 0 ? rear : front) - shoe]));
  function walk(d, firstAdvance) {
    // After a wide stop, land the lead shoe before lifting the rear one.
    if (firstAdvance && d >= transfer) return cel('walk', 7, rear - steps[6][1] - d);
    return shuffle(d);
  }

  // Match the next planted foot to guard or to the first strike drawing.
  // Choose the closest stance width and share the error between the soles.
  const neutral = [
    ['pressure', 1, -69, 61], ['shift', 1, -71, 63.5], ['jab', 6, -72.5, 68],
    ['kickPlant', 1, -71, 81.5]
  ];
  const closing = [['walkPlant', 3, -67, 50], ...neutral];
  const wide = ['walkPlant', 4, -87, 72.5];
  const opening = [
    ['walkPlant', 1, -49.5, 56.5], ['walkPlant', 2, -58.5, 59.5],
    ...neutral, wide
  ];
  const takeoff = [
    ...riseKeys, ...opening, closing[0], ['jump', 8, -68.5, 54],
    ['turn', 1, -68, 52.5], ['settle', 1, -69.5, 65]
  ];
  function stop(d, move) {
    const rearPlanted = d < transfer;
    let left = -70.5, right = 65;
    if (move === 'jab') { left = -72.5; right = 67.5; }
    if (move === 'kick') { left = -71; right = 64; }
    if (rearPlanted) left = rear - d;
    else right = front - d;
    const span = right - left;
    const error = ([, , a, b]) => Math.abs(b - a - span);
    const choices = rearPlanted ? opening : closing;
    let [clip, number, a, b] = rearPlanted && d >= 47 ? wide :
      choices.reduce((best, p) => error(p) < error(best) ? p : best);
    const clipFrames = frames[clip];
    if (clipFrames?.length && !clipFrames[Math.abs(number) - 1]) {
      const idx = Math.max(0, Math.min(Math.abs(number) - 1, clipFrames.length - 1));
      const fallback = clipFrames[idx] ? idx : clipFrames.findIndex(Boolean);
      if (fallback >= 0) number = (number < 0 ? -1 : 1) * (fallback + 1);
    }
    return sourcePose('walk-stop', cel(clip, number, (left - a + right - b) / 2));
  }

  function footworkHint(m) {
    return { travel: m.travel ?? 0, pivot: m.pivot, sinceLanding: m.sinceLanding, lift: m.lift,
      blocked: Math.min(stopAt + 4, m.blocked || 0), low: !!m.low, stopping: !!m.stopping };
  }

  // Sample once per simulation step, even when the browser draws fewer frames.
  function advance(actor, f, S, hint) {
    if (actor.motion?.round !== S.round) {
      actor.pose = null;
      actor.motion = { round: S.round, face: f.f, pivot: 8, sinceLanding: 10 };
    }
    const m = actor.motion, prev = m.state;
    if (prev !== f.st || m.move !== f.mv) {
      m.from = m.move;
      m.start = f.x;
      m.entry = m.face === f.f && (prev === 'idle' || prev === 'walk' || m.from === 'jab') ? actor.pose : null;
      if (f.mv === 'kick' && m.from === 'jab' && m.t < 8) m.entry = cel('jab', 5);
      if (m.from === 'jab2') m.entry = m.t < 14 ? cel('cross', 5) : actor.pose;
      m.low = (prev === 'idle' && m.low && m.t < 3) || (prev === 'crouch' && m.t >= 4) ||
        m.move === 'cp' || m.move === 'sweep' || (prev === 'block' && m.cr);
      m.stopping = null;
      // Start a rise at the visible knee bend. A release or re-press during
      // the rise continues from the last drawing instead of crouching again.
      m.lift = m.low ? 0 : 4;
      if (actor.pose?.clip === 'duck' && actor.pose.number <= 3) m.lift = 4 - actor.pose.number;
      if (actor.pose?.clip === 'jump' && actor.pose.number === 7) m.lift = m.sinceLanding ? 1 : 0;
      if (prev === 'walk' && m.face === f.f && (actor.pose.clip === 'walk' || actor.pose.clip === 'duck')) {
        if (f.st === 'idle') m.stopping = stop(m.travel);
        if (f.mv === 'jab' || f.mv === 'kick') m.entry = stop(m.travel, f.mv);
      }
      m.thrown = false;
      m.beamEnd = null;
    }
    if (f.st === 'idle' && (prev === 'jump' || m.move === 'jp' || m.move === 'jk')) m.sinceLanding = 0;
    else if (m.sinceLanding < 10 && !S.stop) m.sinceLanding++;
    if (S.grab && S.f[S.grab.i] === f) m.thrown = true;
    if (f.st === 'dash' && (f.t === 0 || f.t === 2 || f.t === 8)) m.plant = f.x;
    // Six connections can spend the beam early. Keep the last hit frozen,
    // then give the extra recovery time to Rex's embarrassed glance.
    if (f.mv === 'rex_sx' && f.t >= 35 && !m.beamEnd && !S.pr.some(p => p.k === 'beam' && S.f[p.o] === f)) {
      m.beamEnd = f.t + 1;
    }
    if (f.st === 'walk' && (prev !== 'walk' || m.t !== f.t)) {
      const continuing = prev === 'walk' && m.face === f.f && actor.pose.clip !== 'turn';
      const moved = FF.cels.walkDistance(f, m.x);
      const back = m.x == null && typeof f.walkStart?.back === 'boolean' ? f.walkStart.back : moved < 0;
      // A restored step can pass through its starting X on a reversal.
      const stopped = m.x == null ? f.x === sim.XL || f.x === sim.XR : Math.abs(moved) < .01;
      if (!stopped || !continuing) {
        m.travel = stepFrom(continuing && m.blocked < stopAt ? m.travel : null, moved, actor.pose, back);
      }
      m.blocked = stopped ? (continuing ? m.blocked + 1 : stopAt) : 0;
      if (!m.blocked) m.stopping = null;
      if (m.blocked === stopAt && actor.pose?.clip === 'walk') m.stopping = stop(m.travel);
    }
    if (f.f !== m.face) m.pivot = 0;
    else if (m.pivot < 8 && !S.stop) m.pivot++;
    if (hint && validTick(hint.pivot, 8) && validTick(hint.sinceLanding, 10) &&
        validTick(hint.lift, 4) && validTick(hint.blocked, stopAt + 4)) {
      m.travel = phase(hint.travel);
      m.pivot = hint.pivot;
      m.sinceLanding = hint.sinceLanding;
      m.lift = hint.lift;
      m.blocked = hint.blocked;
      m.low = hint.low === true;
      m.stopping = hint.stopping === true ? stop(m.travel) : null;
    }
    m.state = f.st; m.t = f.t; m.move = f.mv; m.cr = f.cr; m.x = f.x; m.face = f.f;
    m.blue = actor.blue;
    actor.pose = pose(f, S, m);
    locate(actor, actor.pose, f.x, f.y, f.f);
  }

  // Seat landmarks, measured on each special drawing relative to the root.
  // Numbers are in stage units, positive up. The gas leaves the trailing side
  // on a rush and the leading side after the Cannon and Blast pivots.
  const vents = {
    slide: [[67,117],[71,106],[38,103]],
    skid: [null,null,null,[-56,104],[-65,92],[-49,94]],
    hook: [[-53,95],[-41,109],[-37,127],[-43,124],[-47,110],[-44,124]],
    cannonFire: [[54,130],[54,130],[54,129],[54,128],[54,129],[54,130]],
    cannon: [[49,148],[46,143],[48,133],[59,136],[56,132],[56,142]],
    blastBrace: [[60,133],[0,128],[17,128],null,null,[15,132]],
    blastStep: [[32,128],[0,130],[19,133],[0,130]],
    blast: [null,null,null,[42,132]],
    blastReturn: [[38,130],[38,130],[30,130],[8,130]],
    rush: [[-57,109],null,null,null,[-53,120],[-47,105]],
    rushDrive: [[-60,97],[-41,109],[-40,123],[-46,104],[-62,108],[-58,100]],
    rushAir: [[-38,130],[-59,140],[-71,137],[-63,136],[-43,135],[-38,127]],
    upper: [[-47,85],[-31,109],[-14,149],[-26,167],[-33,128],[-37,94]],
    upperFlight: [[-17,124],[-14,149],[-17,158],[-25,163],[-33,128],[-37,103]],
    upperTuck: [[-21,160],[-27,157],[-30,128],[-33,121]],
    dud: [[-38,134],[-48,134],[-45,134],[-43,129],[-49,127],[-45,132]]
  };
  function vent(p) {
    return vents[p.clip]?.[Math.abs(p.number) - 1] || [-36, 127];
  }
  function locate(actor, p, x, y, face) {
    const [vx, vy] = vent(p);
    const back = p.clip.startsWith('cannon') || p.clip.startsWith('blast') || p.clip === 'slide' ? 1 : -1;
    actor.butt.x = x + face * (vx + p.dx);
    actor.butt.y = y - vy - p.lift;
    actor.buttDir = { x: back * face, y: p.clip.startsWith('upper') ? 1 : 0 };
    actor.hip = { x: actor.butt.x - face * back * 36, y: actor.butt.y - 14 };
    const head = p.clip === 'slide' ? [-51,-43,-2][p.number - 1] :
      p.clip === 'skid' ? [0,0,0,-39,-36,24][p.number - 1] :
      p.clip === 'hook' ? [38,45,52,52,64,41][p.number - 1] : 24;
    actor.head.x = x + face * (p.dx + head);
    const clipFrames = frames[p.clip];
    const frameIdx = clipFrames?.length ? Math.max(0, Math.min(Math.abs(p.number) - 1, clipFrames.length - 1)) : 0;
    const frameRect = clipFrames?.[frameIdx] || clipFrames?.find(Boolean);
    actor.head.y = y - (frameRect ? frameRect[5] : 180) + 42 - p.lift;
  }
  function releaseOrigin(event) {
    const p = attacks[event.mv](event.t);
    const [x, y] = vent(p);
    return { x: event.x + event.dir * (x + p.dx), y: event.y - y - p.lift };
  }

  // Shift red leather into the blue corner, preserving skin and the orange scarf.
  function palette(d) {
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i+1], b = d[i+2];
      if (!d[i+3] || r < b + 18 || r < g + 14) continue;
      const amount = Math.max(0, Math.min(1, (b - g + (r - g) * .23) / 16, (r - b - 18) / 36));
      d[i] += (g - r) * amount;
      d[i+1] += (r - g) * .49 * amount;
      d[i+2] += (r - b) * amount;
    }
  }

  function jet(c, actor, f) {
    if (f.st !== 'atk') return;
    const t = f.t, seat = actor.butt;
    if (f.mv === 'rex_sb' && t >= 3 && t < 8 && actor.pose.clip === 'slide') {
      const strength = [.43,.7,.79,.64,.28][t - 3];
      actor.art.effect(c, 'jet', t - 3, seat.x, seat.y, .23 * f.f, .85 * strength, strength * f.f);
    }
    if (f.mv === 'rex_ss' && t >= 9 && t <= 27) {
      const strength = Math.min(1, (t - 7) / 5, (28 - t) / 4);
      actor.art.effect(c, 'jet', t - 9, seat.x, seat.y, Math.PI - .06, strength, strength * f.f);
    }
    if (f.mv === 'rex_sd' && t >= 7 && t <= 27) {
      const strength = Math.min(1.24, (sim.GY - seat.y) / 236, (28 - t) / 5);
      actor.art.effect(c, 'jet', t - 7, seat.x, seat.y, Math.PI / 2 + f.f * .16, strength);
    }
  }

  const projectiles = {
    ball(c, p, art) {
      const dir = p.vx >= 0 ? 1 : -1;
      const age = FF.cels.projectileAge(p);
      const k = Math.min(1, .45 + age / 8);
      art.effect(c, 'orb', age, p.x, p.y, 0, k, k * dir);
    },
    beam(c, p, art) {
      const dir = p.vx >= 0 ? 1 : -1;
      const age = FF.cels.projectileAge(p);
      const k = Math.min(1, .32 + age / 4, p.life / 6);
      const start = p.x - dir * p.w / 2;
      art.effect(c, 'beam', age, start, p.y, 0, k * 1.22, dir * 2.7);
    }
  };

  FF.cels.register('rex', frames, { pose, advance, footworkHint, releaseOrigin, jet, palette, projectiles });
})();
