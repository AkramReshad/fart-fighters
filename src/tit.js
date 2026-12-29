// Titan's hand-drawn performance samples the combat clock and street position.
(function () {
  const { sim, titFrames: frames } = FF;
  const { cel, sourcePose, sheet, sequence, validTick } = FF.cels;

  const breath = sheet('idle', [[0, 1], [9, 2], [15, 3], [22, 4], [37, 5], [43, 6]]);
  const trailingCape = cel('idleDrag', 5);
  function idle(t) {
    // Hold the lifted crest for a beat after the shoulders begin to fall.
    return t >= 32 && t < 37 ? trailingCape : breath(t);
  }
  const jab = sheet('jab', [[1, 2], [2, 3], [4, 4], [8, 5], [10, 2]]);
  const cross = sheet('cross', [[0, 1], [3, 2], [6, 3], [9, 4], [11, 5], [15, 6]]);
  const lowPunch = sheet('lowPunch', [[0, 1], [2, 2], [3, 3], [4, 4], [8, 5], [11, 6]]);
  const sweep = sequence([
    [0, 'sweep', 1], [3, 'sweep', 2], [6, 'sweep', 3], [8, 'sweepContact', 1],
    [13, 'sweep', 3], [16, 'sweep', 2], [18, 'sweep', 5], [22, 'sweep', 6], [26, 'crouch', 4]
  ]);
  const airKick = sheet('airKick', [[0, 1], [6, 2], [15, 3], [25, 4]]);
  const airPunch = sheet('airPunch', [[0, 1], [5, 2], [14, 3], [23, 4]]);
  const kick = sequence([
    [1, 'kickToe', 1], [3, 'kick', 2], [5, 'kick', 3], [6, 'kickPass', 1],
    [8, 'kickContact', 1], [14, 'kickPass', 2], [16, 'kick', 5], [18, 'kick', 2],
    [20, 'kickToe', 2], [21, 'kickLand', 1], [23, 'kickLand', 2], [25, 'kickLand', 3]
  ]);

  const crouch = sheet('crouch', [[0, 1], [2, 2], [4, 4], [6, 3], [15, 6], [25, 4], [37, 5]]);
  const leap = sequence([
    [0, 'crouch', 2], [2, 'crouch', 1], [3, 'jump', 2, 0, -8], [4, 'jump', 2, 0, -4],
    [5, 'jump', 2], [8, 'jump', 3],
    [15, 'jump', 4, 0, 18], [35, 'jump', 5]
  ]);
  const land = sequence([[0, 'jump', 6], [2, 'jump', 1], [4, 'crouch', 4], [6, 'crouch', 2]]);
  const dash = sheet('dash', [[0, 1], [2, 2], [4, 3], [7, 4], [10, 5], [13, 6]]);
  const backdash = sequence([
    [0, 'crouch', 2], [2, 'jump', 2, 0, 10], [5, 'jump', 3, 0, 12],
    [8, 'jump', 6], [11, 'crouch', 4], [14, 'crouch', 2], [17, 'idle', 1]
  ]);
  const highCover = sheet('block', [[0, 2], [4, 1], [8, 3]]);
  const lowCover = sheet('block', [[0, 5], [4, 4], [8, 6]]);
  const highHit = sheet('hurt', [[0, 2], [3, 1], [8, 3]]);
  const bodyHit = sheet('hurt', [[0, 5], [5, 4], [8, 6]]);
  const wake = sheet('rise', [[0, 1], [3, 2], [6, 3], [9, 4], [12, 5], [15, 6]]);
  const celebrate = sheet('win', [[0, 1], [8, 2], [16, 3], [22, 4], [44, 5], [61, 6], [75, 5], [82, 4]]);
  const dud = sheet('grabDud', [[0, 4], [7, 5], [11, 6]]);
  const reach = sequence([
    [0, 'idle', 1], [2, 'clinch', 1], [5, 'clinch', 2],
    [16, 'clinch', 4], [20, 'clinch', 5],
    [26, 'clinch', 6], [32, 'clinch', 5], [36, 'clinch', 2], [40, 'clinch', 1], [43, 'idle', 1]
  ]);
  const ringToss = sequence([
    [0, 'clinch', 4], [2, 'toss', 1], [7, 'toss', 2], [12, 'toss', 3],
    [15, 'toss', -4], [20, 'toss', -5], [25, 'toss', -6], [31, 'clinch', 5],
    [35, 'clinch', 2], [39, 'clinch', 1], [43, 'idle', 1]
  ]);
  const carried = sequence([
    [0, 'grabDud', 1], [4, 'grabDud', 2], [7, 'hurt', -1], [10, 'fall', -1],
    [13, 'fall', -2], [15, 'fall', 2], [19, 'fall', 3], [23, 'fall', 4]
  ]);
  const entrance = sheet('intro', [[0, 1], [13, 2], [24, 3], [33, 4], [38, 5], [49, 6]]);
  const pivot = sheet('turn', [[0, -2], [1, -3], [3, -4], [4, -5]]);
  const fog = sheet('fogBank', [[0, 1], [12, 2], [19, 3], [25, 4], [30, 5], [36, 6]]);
  const bunker = sequence([
    [1, 'turn', 2], [2, 'turn', 3], [3, 'turn', 4], [5, 'turn', 5], [6, 'bunker', 1],
    [8, 'bunker', 2], [11, 'bunker', 3], [12, 'bunkerFly', 1], [16, 'bunker', 4],
    [19, 'bunkerFly', 2], [24, 'bunker', 4], [28, 'bunkerFly', 3], [31, 'bunkerFly', 4],
    [34, 'bunker', 5], [37, 'bunker', 6], [41, 'bunker', 1], [43, 'turn', 5], [45, 'turn', 4],
    [46, 'turn', 3], [48, 'turn', 2], [50, 'idle', 1]
  ]);
  const flex = sequence([[0, 'bigOne', 1], [4, 'charge', 1], [9, 'charge', 2], [23, 'charge', 3], [26, 'charge', 4]]);
  const bigOne = sequence([
    [0, 'charge', 4], [6, 'charge', 5], [15, 'charge', 6], [30, 'bigOne', 2],
    [40, 'bigOne', 3], [55, 'bigOne', 4], [70, 'bigOne', 5], [87, 'bigOne', 3], [99, 'bigOne', 6]
  ]);
  const seismicLanding = sim.M.tit_sd.dur - sim.M.tit_sd.le + 1;
  const slamLeap = sequence([
    [1, 'crouch', 2], [3, 'seismic', 1], [7, 'seismic', 2], [10, 'dropTuck', 1],
    [14, 'dropTuck', 2], [17, 'dropTuck', 3], [20, 'drop', 2], [23, 'dropTuck', 4], [27, 'drop', 3]
  ]);
  const slamRecovery = sequence([
    [0, 'drop', 4], [2, 'drop', 5], [6, 'drop', 6],
    [9, 'rockUp', 1], [12, 'rockUp', 2], [14, 'rockUp', 3], [16, 'rockUp', 4],
    [18, 'crouch', 4], [20, 'crouch', 2], [22, 'crouch', 1]
  ]);

  // Each layout pivot is registered at its distance along one full stride.
  // The rear boot stays at -114 until gather 1 plants the lead at +157.
  const steps = [
    [0, 'settle', 2], [11, 'walk', 2], [17, 'walk', 3], [23, 'walk', 4],
    [31, 'reach', 1], [44, 'walk', 5], [57, 'gather', 1], [63, 'gather', 2],
    [68, 'gather', 3], [74, 'settle', 2]
  ];
  // Give each planted drawing the nearest stretch of pavement.
  const period = steps[steps.length - 1][0];
  const { walk, phase } = FF.cels.walkCycle(period, steps.map(([at, clip, number], i) =>
    [i ? (steps[i - 1][0] + at) / 2 : 0, clip, number, at]));

  function settleWalk(t, distance) {
    if (t < 2) return walk(distance);
    const d = phase(distance);
    // Stop on the nearest heel plant, then bring the rear boot in.
    // The rear has already advanced 33 units on gather 2. By gather 3
    // the lead boot is the only contact and the stride is almost over.
    const spread = d < 60 ? d : d < 65.5 ? d - 33 : d - period;
    const plant = spread < 5 ? 0 : spread < 16 ? 10 : spread < 27 ? 22 : spread < 37.5 ? 38 : 50;
    const dx = (plant - spread) * (6 - t) / 6;
    if (t >= 4) return plant >= 38 ? cel('brake', 4, dx) : cel('settle', 4, dx);
    if (plant === 50) return cel('walk', 5, dx - 5.5);
    if (plant === 38) return cel('brake', 1, dx);
    if (plant === 22) return cel('brake', 4, dx);
    if (plant === 10) return cel('walk', 2, dx + 1);
    return cel('settle', 2, dx);
  }

  function rest(motion) {
    return motion.stalled < 6 ? sourcePose('walk-stop', settleWalk(motion.stalled, motion.travel))
      : sourcePose('guard', idle((motion.stalled - 6) % 52));
  }

  // World-unit landmarks measured from the registered root, positive up.
  const heads = {
    idle: [[13, 278], [14, 282], [15, 286], [15, 288], [14, 281], [13, 276]],
    idleDrag: [null, null, null, null, [14, 281]],
    walk: [null, [24, 273], [38, 277], [45, 273], [53, 258]],
    gather: [[54, 249], [42, 260], [43, 275]],
    reach: [[52, 270]],
    brake: [[37, 259], null, null, [38, 266]],
    turn: [null, [33, 291], [34, 294], [0, 305], [-11, 301]],
    dash: [[21, 281], [78, 269], [77, 239], [68, 219], [67, 239], [18, 278]],
    jump: [[22, 231], [23, 312], [17, 299], [26, 264], [6, 309], [27, 248]],
    crouch: [[15, 286], [20, 259], [27, 212], [26, 225], [22, 213], [22, 215]],
    settle: [null, [35, 273], null, [27, 260]],
    cross: [[21, 296], [35, 296], [42, 301], [43, 304], [27, 290], [20, 292]],
    lowPunch: [[16, 207], [16, 207], [16, 207], [16, 207], [16, 207], [16, 207]],
    airKick: [[42, 266], [-4, 250], [5, 246], [24, 243]],
    airPunch: [[28, 276], [20, 264], [36, 261], [30, 281]],
    sweep: [[13, 244], [32, 239], [23, 240], null, [25, 249], [16, 247]],
    sweepContact: [[-7, 252]],
    block: [[9, 288], [9, 294], [9, 288], [26, 237], [13, 245], [22, 240]],
    hurt: [[-19, 295], [-34, 297], [-18, 297], [17, 293], [35, 277], [16, 290]],
    intro: [[27, 321], [23, 320], [23, 319], [17, 297], [13, 298], [13, 296]],
    fall: [[-101, 263], [-118, 266], [-134, 245], [-139, 159], [-156, 137], [-178, 111]],
    grabDud: [[17, 294], [18, 294], [32, 300], [17, 291], [9, 288], [13, 290]],
    clinch: [[20, 272], [52, 237], [56, 265], [48, 264], [85, 203], [42, 258]],
    toss: [[65, 202], [22, 285], [31, 278], [6, 285], [-38, 217], [-91, 150]],
    rise: [[-157, 158], [-120, 196], [-86, 197], [-22, 247], [12, 271], [20, 279]],
    win: [[11, 294], [15, 289], [17, 291], [18, 290], [18, 290], [24, 288]],
    fogBank: [[-48, 291], [-57, 285], [-59, 279], [-77, 274], [-62, 287], [-53, 288]],
    bunker: [[-68, 295], [-107, 253], [-93, 260], [-48, 264], [-72, 272], [-90, 253]],
    bunkerFly: [[-37, 255], [-22, 256], [-6, 256], [-34, 274]],
    seismic: [[22, 233], [12, 283]],
    dropTuck: [[9, 290], [16, 271], [15, 253], [9, 201]],
    drop: [null, [-2, 236], [13, 201], [20, 167], [48, 151], [10, 196]],
    rockUp: [[10, 195], [50, 176], [47, 177], [49, 185]],
    charge: [[12, 286], [-9, 284], [9, 289], [8, 288], [24, 232], [20, 226]],
    bigOne: [[17, 295], [14, 278], [11, 305], [-13, 286], [12, 304], [9, 303]],
    jab: [null, [15, 276], [18, 278], [22, 278], [19, 278]],
    kick: [null, [-9, 294], [-18, 301], null, [-11, 298]],
    kickToe: [[9, 285], [2, 285]],
    kickContact: [[-25, 294]],
    kickPass: [[-24, 291], [-26, 290]],
    kickLand: [[8, 285], [13, 286], [13, 289]]
  };

  function falling(f, motion) {
    const side = motion.fallSide ?? 1;
    if (!sim.airborne(f)) return cel('fall', side * (f.st === 'ko' && f.t < 8 ? 4 : 6));
    if (sim.rebounding(f)) return cel('fall', side * (f.vy < 1 ? 5 : 4));
    const n = f.t < 4 ? 1 : f.vy < 2 ? 2 : f.vy < 7 ? 3 : 4;
    return cel('fall', side * n);
  }

  function fogPose(t, entry) {
    if (t < 2) return entry || idle(0);
    if (t < 10) return cel('turn', 2 + Math.floor((t - 2) / 2));
    if (t < 45) return fog(t);
    if (t < 53) return cel('turn', 5 - Math.floor((t - 45) / 2));
    return idle(0);
  }

  function bunkerPose(f, motion) {
    const t = f.t;
    if (t === 0) return motion.entry || idle(0);
    return bunker(t);
  }

  function seismicPose(f, entry) {
    if (f.t === 0) return entry || idle(0);
    return f.t < seismicLanding ? slamLeap(f.t) : slamRecovery(f.t - seismicLanding);
  }

  function standIntoWalk(previous) {
    if (previous.clip === 'jump') return cel('jump', 1);
    if (previous.clip === 'crouch' && previous.number >= 3) return cel('crouch', 4);
    return null;
  }

  function pose(f, state, motion = {}) {
    if (f.st === 'atk') {
      if (f.mv === 'tit_sn') return fogPose(f.t, motion.entry);
      if (f.mv === 'tit_sb') {
        if (!f.t && motion.entry) return motion.entry;
        // Use the registered stepping boots for the length of ground won.
        // In a close clinch the rear boot stays down and only the toe rises.
        if (f.t >= 8 && f.t < sim.M.tit_sb.grabAt) {
          const d = f.skill?.travel || 0;
          if (d < 13) return cel('clinch', 3, -d);
          if (d < 65.5) return walk(d);
          return cel('gather', 3, 68 - d);
        }
        return reach(f.t);
      }
      if (f.mv === 'tit_toss') return ringToss(f.t);
      if (f.mv === 'tit_ss') return bunkerPose(f, motion);
      if (f.mv === 'tit_sd') return seismicPose(f, motion.entry);
      if (f.mv === 'tit_sx') {
        if (f.t === 0 && state.sf >= 0) return flex(36 - state.stop);
        return f.t >= 113 ? idle(f.t - 113) : bigOne(f.t);
      }
      if (f.mv === 'dud') return f.t >= 19 ? idle(0) : dud(f.t);
      if (f.t === 1 && motion.plant && (f.mv === 'jab' || f.mv === 'kick')) return motion.plant;
      if (f.mv === 'jab') {
        if (f.t === 0) return motion.entry || idle(0);
        return f.t >= 12 ? idle(0) : jab(f.t);
      }
      if (f.mv === 'jab2') {
        if (f.t === 0 && motion.entry) return motion.entry;
        if (f.t >= 20) return idle(0);
        const p = cross(f.t);
        if (motion.start == null) return p;
        const load = Math.min(1, (20 - f.t) / 8);
        return cel(p.clip, p.number, (motion.start - f.x) * f.f * load);
      }
      if (f.mv === 'cp' || f.mv === 'sweep') {
        if (f.t === 0 && motion.fromLow && motion.entry) return motion.entry;
        if (f.t < 2 && !motion.fromLow) return cel('crouch', f.t + 1);
        if (f.mv === 'cp' && f.t === 2 && !motion.fromLow) return cel('crouch', 4);
        if (f.mv === 'cp' && f.t >= 13) return cel('crouch', 3);
        return f.mv === 'cp' ? lowPunch(f.t) : sweep(f.t);
      }
      if (f.mv === 'jp' || f.mv === 'jk') {
        if (f.t <= 1 && motion.entry) return motion.entry;
        if (f.t >= (f.mv === 'jp' ? 27 : 30)) return cel('jump', f.vy < 9 ? 4 : 5);
        return (f.mv === 'jp' ? airPunch : airKick)(f.t);
      }
      if (f.mv === 'kick') {
        const t = FF.cels.kickPoseTick(f);
        if (t === 0) return motion.entry || idle(0);
        if (t >= 26) return idle(0);
        const drawing = kick(t);
        // Hold the support sole until the lead foot takes the weight.
        if (t >= 21 || motion.start === undefined) return drawing;
        return cel(drawing.clip, drawing.number, (motion.start - f.x) * f.f);
      }
    }
    switch (f.st) {
      case 'idle':
        if (state.phase === 'intro') return state.pt < 61 ? entrance(state.pt) : sourcePose('guard', idle((state.pt - 61) % 52));
        if (motion.pivot < 6) return pivot(motion.pivot);
        if (motion.landing && f.t < 8) return land(f.t);
        if (motion.stalled) return rest(motion);
        if (motion.fromLow && (f.in & sim.B.D)) return crouch(11);
        if (motion.fromLow && f.t < 5) return cel('crouch', f.t < 2 ? 4 : f.t < 4 ? 2 : 1);
        break;
      case 'walk':
        if (motion.pivot < 6) return pivot(motion.pivot);
        if (motion.rise) return f.t === 1 ? motion.rise : cel('crouch', 2);
        if (!motion.stalled) return sourcePose('walk', walk(motion.travel ?? FF.cels.walkDistance(f)));
        return rest(motion);
      case 'crouch':
        return crouch(f.t < 6 && !motion.fromLow ? f.t : 6 + (f.t % 44));
      case 'jump':
        return f.t === 0 && motion.fromLow ? cel('crouch', 4) : sourcePose('jump', leap(f.t));
      case 'grabbed': return state.grab?.dir ? carried(f.t) : cel('grabDud', state.grab?.until - state.frame > 4 ? 1 : 2);
      case 'hit': {
        const reaction = FF.cels.hitReaction(f, 179);
        if (reaction === 'escape' && f.t < 6) return cel('grabDud', 3);
        return reaction === 'body' ? bodyHit(f.t) : highHit(f.t);
      }
      case 'airhit': case 'ko': return falling(f, motion);
      case 'down': return cel('fall', (motion.fallSide ?? 1) * (f.t < 4 ? 4 : f.t < 8 ? 5 : 6));
      case 'getup': {
        const p = wake(f.t);
        return cel(p.clip, p.number * (f.t < 12 ? motion.fallSide ?? 1 : 1));
      }
      case 'win': return celebrate(f.t);
      case 'block': return (f.cr ? lowCover : highCover)(f.t);
      case 'backdash': return backdash(f.t);
      case 'dash': {
        const p = dash(f.t);
        if (motion.start == null) return p;
        const dx = f.t < 4 ? ((motion.start ?? f.x) - f.x) * f.f :
          f.t >= 7 ? ((motion.dashPlant ?? f.x) - f.x) * f.f : 0;
        return cel(p.clip, p.number, dx, p.lift);
      }
    }
    return sourcePose('guard', idle(f.t % 52));
  }

  function footworkHint(m) {
    return { travel: m.travel, pivot: m.pivot, stalled: m.stalled, low: !!m.fromLow, landing: !!m.landing,
      rise: m.rise?.clip === 'jump' ? 1 : m.rise ? 2 : 0 };
  }

  function advance(actor, f, state, hint) {
    const motion = actor.motion || (actor.motion = {});
    const sameRound = motion.round === state.round;
    const changed = !sameRound || motion.state !== f.st || motion.move !== f.mv || f.t < motion.tick;
    if (changed) {
      motion.landing = sameRound && (motion.state === 'jump' || sim.M[motion.move]?.air);
      motion.fromLow = sameRound && (motion.state === 'crouch' || sim.M[motion.move]?.low ||
        motion.lowBlock || (motion.fromLow && motion.state === 'idle' && motion.down));
      motion.rise = sameRound && f.st === 'walk' ? standIntoWalk(actor.pose) : null;
      motion.dashPlant = null;
      if (f.st === 'airhit' || f.st === 'ko') motion.fallSide = Math.sign(f.vx) === f.f ? -1 : 1;
      motion.start = f.x;
      const enteringAttack = sameRound && f.st === 'atk';
      motion.entry = enteringAttack ? actor.pose : null;
      const fromStride = motion.state === 'walk' || (motion.state === 'idle' && motion.stalled > 0);
      motion.plant = null;
      if (enteringAttack && fromStride && motion.stalled < 6) {
        // A walking strike has two ticks to transfer the weight.
        motion.entry = sourcePose('walk-stop', settleWalk(Math.max(2, motion.stalled), motion.travel));
        motion.plant = sourcePose('walk-stop', cel('settle', 4, settleWalk(4, motion.travel).dx));
      } else if (enteringAttack && motion.move === 'jab' && actor.pose?.clip === 'jab') {
        motion.entry = cel('jab', 5);
      } else if (enteringAttack && motion.move === 'kick' && actor.pose?.clip === 'kickContact') {
        motion.entry = cel('kickPass', 2, actor.pose.dx);
      }
    }
    if (!sameRound) {
      motion.pivot = 6;
      motion.travel = motion.stalled = 0;
    } else if (f.f !== motion.face) motion.pivot = 0;
    else if (!state.stop && motion.pivot < 6) motion.pivot++;

    if (motion.rise && f.t >= 4) motion.rise = null;
    // Against a wall and on release the same boots carry the stop.
    // Turns and knee bends have their own plants. Measure the walk
    // from its first visible step, even with a held direction.
    const braking = f.st === 'idle' && (motion.state === 'walk' || motion.stalled > 0);
    if (motion.pivot < 6 || motion.rise || (f.st !== 'walk' && !braking)) {
      motion.travel = motion.stalled = 0;
    } else if (changed || f.t !== motion.tick) {
      const moved = braking ? 0 : FF.cels.walkDistance(f, sameRound ? motion.x : null);
      if (Math.abs(moved) < .05) {
        motion.stalled++;
      } else {
        if (motion.stalled >= 2) {
          // Resume a held heel at its registered distance. From a
          // closing stance stay within the first double-support pose.
          const p = actor.pose;
          motion.travel = p.clip === 'walk' ? (p.number === 2 ? 11 : 44) - p.dx : Math.min(2, -p.dx);
        }
        motion.travel += moved;
        motion.stalled = 0;
      }
    }
    if (hint && validTick(hint.pivot, 6) && validTick(hint.rise, 2) && validTick(hint.stalled, state.frame)) {
      motion.travel = hint.travel;
      motion.pivot = hint.pivot;
      motion.stalled = hint.stalled;
      motion.fromLow = hint.low === true;
      motion.landing = hint.landing === true;
      motion.rise = hint.rise === 1 ? cel('jump', 1) : hint.rise === 2 ? cel('crouch', 4) : null;
    }
    if (f.st === 'dash' && f.t >= 7 && motion.dashPlant === null) {
      const remaining = f.vx * (1 - 0.86 ** (15 - f.t)) / (1 - 0.86);
      motion.dashPlant = Math.max(sim.XL, Math.min(sim.XR, f.x + remaining));
    }
    motion.round = state.round;
    motion.face = f.f;
    motion.x = f.x;
    motion.lowBlock = f.st === 'block' && f.cr;
    motion.down = !!(f.in & sim.B.D);
    motion.state = f.st;
    motion.move = f.mv;
    motion.tick = f.t;

    const drawing = actor.pose = pose(f, state, motion);
    const [headX, headY] = heads[drawing.clip][Math.abs(drawing.number) - 1];
    const x = f.x + f.f * drawing.dx;
    actor.head.x = x + f.f * Math.sign(drawing.number) * headX;
    actor.head.y = f.y - drawing.lift - headY;
    actor.hip = { x, y: f.y - 150 };
    const vent = ventPoint(drawing, f.x, f.y, f.f);
    actor.butt.x = vent.x;
    actor.butt.y = vent.y;
    const backward = drawing.clip === 'fogBank' || drawing.clip === 'bunker' || drawing.clip === 'bunkerFly';
    actor.buttDir = { x: backward ? f.f : -f.f, y: 0 };
  }

  const vents = {
    toss: [[-22, 94], [-17, 136], [0, 126], [24, 130], [13, 114], [-15, 88]],
    dropTuck: [[-30, 135], [-25, 101], [-24, 76], [-8, 20]],
    drop: [null, [-8, 35], [-5, 12], [0, 3], [0, 3], [0, 3]],
    rockUp: [[0, 12], [-16, 27], [-19, 68], [-18, 56]],
    fogBank: [[84, 146], [86, 144], [87, 144], [93, 144], [87, 144], [83, 145]],
    bunker: [[54, 142], [79, 123], [87, 145], [124, 144], [77, 129], [73, 119]],
    bunkerFly: [[121, 121], [111, 119], [113, 120], [94, 107]],
    bigOne: [[0, 112], [0, 98], [0, 101], [0, 102], [0, 107], [0, 110]]
  };

  function ventPoint(drawing, x, y, dir) {
    const [seatX, seatY] = vents[drawing.clip]?.[Math.abs(drawing.number) - 1] || [-43, 144];
    return { x: x + dir * (seatX + drawing.dx), y: y - seatY - drawing.lift };
  }

  function releaseOrigin(event) {
    const f = { st: 'atk', mv: event.mv, t: event.t, x: event.x, y: event.y, f: event.dir };
    return ventPoint(pose(f, { phase: 'fight' }), event.x, event.y, event.dir);
  }

  // The opening ring is never larger than 136 units. Keep full detail for
  // the late crests. The packed rectangle includes two pixels on each edge.
  function ringScale(key, width) {
    return width * frames.density / (frames.nukeFx[key][2] - 4);
  }

  function jet(c, actor, f) {
    if (f.st !== 'atk') return;
    const { t, mv } = f, { x, y } = actor.butt;
    c.save();
    if (mv === 'tit_toss' && t >= 18 && t < 27) {
      const size = Math.min(1, (t - 16) / 4, (27 - t) / 4);
      actor.art.effect(c, 'bunkerFx', t - 18, x, y, Math.PI / 2 + .36 * f.f, size, .68 * size);
    } else if (mv === 'tit_sn' && t >= 25 && t < 31) {
      const length = .35 + (t - 25) * .035;
      c.globalAlpha *= (31 - t) / 6;
      actor.art.effect(c, 'bunkerFx', 0, x, y, -.05 * f.f, .6, length * f.f);
    } else if (mv === 'tit_ss' && t >= 13 && t < 37) {
      const n = t === 13 ? 0 : t < 17 ? 1 : t < 30 ? (Math.floor((t - 17) / 3) % 2 ? 2 : 1) : 3;
      const force = Math.min(1, (37 - t) / 7);
      c.globalAlpha *= force;
      actor.art.effect(c, 'bunkerFx', n * 2, x, y, -.46 * f.f, force, -force * f.f);
    } else if (mv === 'tit_sx' && t >= 41 && t < 55) {
      const squeeze = (t - 40) / 14;
      c.globalAlpha *= .36 * squeeze;
      actor.art.effect(c, 'nukeFx', 0, f.x, f.y + 4, 0, ringScale(0, 104 * squeeze));
    } else if (mv === 'tit_sd' && t >= seismicLanding && t < seismicLanding + 14) {
      const age = t - seismicLanding;
      const n = age < 2 ? 3 : age < 6 ? 4 : 5;
      c.globalAlpha *= Math.min(1, (14 - age) / 7);
      actor.art.effect(c, 'seismicFx', n * 2, f.x, f.y + 4, 0, 1);
    }
    c.restore();
  }

  const projectiles = {
    fog(c, p, art) {
      const dir = Math.sign(p.vx) || 1;
      const age = FF.cels.projectileAge(p);
      const key = Math.floor(age / 6) % 4;
      const grow = .7 + .3 * Math.min(1, age / 8);
      c.globalAlpha *= Math.min(1, p.life / 18);
      art.effect(c, 'fogFx', key * 2, p.x, p.y, 0, 1.42 * grow * p.h / 146, dir * grow * p.w / 116);
    },
    quake(c, p, art) {
      const age = FF.cels.projectileAge(p);
      const n = age < 3 ? 0 : 1 + Math.floor((age - 3) / 4) % 2;
      c.globalAlpha *= Math.min(1, p.life / 12);
      // Match each painted crest to the top of the hitbox while the wave
      // stays rooted at street level. The packed border is two pixels.
      const crest = frames.seismicFx[n][5] - 2 / frames.density;
      art.effect(c, 'seismicFx', n * 2, p.x, p.y + p.h / 2, 0, p.h / crest, Math.sign(p.vx) || 1);
    },
    nuke(c, p, art) {
      const age = FF.cels.projectileAge(p);
      const n = age < 5 ? 0 : age < 14 ? 1 : age < 25 ? 2 : 3;
      c.globalAlpha *= Math.min(1, p.life / 9);
      const spread = ringScale(n, p.w);
      art.effect(c, 'nukeFx', n * 2, p.x, p.y + 106, 0, spread, spread);
    }
  };

  // Rotate only the cape's crimson range into the blue corner. Copper
  // lighting and the bronze/gold fittings retain their original contrast.
  function palette(pixels) {
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
      if (!pixels[i + 3] || r <= g + 12 || r <= b + 16) continue;
      const saturation = (.56 * r - g) / Math.max(8, .1 * r);
      const crimson = (b - .77 * g) / Math.max(6, .1 * g);
      const scarlet = (.43 * r - g) / Math.max(7, .075 * r);
      const weight = Math.min(1, (r - g - 12) / 20, saturation, Math.max(crimson, scarlet));
      if (weight <= 0) continue;
      pixels[i] += (.71 * g - r) * weight;
      pixels[i + 1] += (.42 * (r - g) + .53 * b - g) * weight;
      pixels[i + 2] += (.91 * r - b) * weight;
    }
  }

  FF.cels.register('tit', frames, { pose, advance, footworkHint, releaseOrigin, palette, jet, projectiles });
})();
