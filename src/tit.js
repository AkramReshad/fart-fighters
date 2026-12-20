// Titan's hand-drawn performance samples the combat clock and street position.
(function () {
  const { sim, titFrames: frames } = FF;
  const { cel, sheet, sequence } = FF.cels;

  const breath = sheet('idle', [[0, 1], [9, 2], [15, 3], [22, 4], [37, 5], [43, 6]]);
  const trailingCape = cel('idleDrag', 5);
  function idle(t) {
    // Hold the lifted crest for a beat after the shoulders begin to fall.
    return t >= 32 && t < 37 ? trailingCape : breath(t);
  }
  const jab = sheet('jab', [[1, 2], [3, 3], [4, 4], [8, 5]]);
  const cross = sheet('cross', [[0, 1], [2, 2], [6, 3], [9, 4], [11, 5], [16, 6]]);
  const lowPunch = sheet('lowPunch', [[0, 1], [2, 2], [3, 3], [4, 4], [8, 5], [11, 6]]);
  const sweep = sequence([
    [0, 'sweep', 1], [3, 'sweep', 2], [6, 'sweep', 3], [8, 'sweepContact', 1],
    [13, 'sweep', 3], [14, 'sweep', 5], [21, 'sweep', 6]
  ]);
  const airKick = sheet('airKick', [[0, 1], [2, 2], [6, 3], [10, 4], [25, 5], [30, 6]]);
  const airPunch = sheet('airPunch', [[0, 1], [2, 2], [5, 3], [12, 4], [23, 5], [26, 6]]);
  const kick = sequence([
    [1, 'kickToe', 1], [3, 'kick', 2], [5, 'kick', 3], [7, 'kickPass', 1],
    [8, 'kickContact', 1], [14, 'kickPass', 2], [16, 'kick', 5], [18, 'kick', 2],
    [20, 'kickToe', 2], [21, 'kickLand', 1], [23, 'kickLand', 2], [25, 'kickLand', 3]
  ]);

  const crouch = sheet('crouch', [[0, 1], [2, 2], [5, 3], [11, 4], [23, 5], [35, 6]]);
  const leap = sheet('jump', [[0, 1], [1, 2], [5, 3], [15, 4], [30, 5]]);
  const dash = sheet('dash', [[0, 1], [2, 2], [4, 3], [7, 4], [10, 5], [13, 6]]);
  const highCover = sheet('block', [[0, 2], [3, 1], [7, 3]]);
  const lowCover = sheet('block', [[0, 5], [3, 4], [7, 6]]);
  const highHit = sheet('hurt', [[0, 2], [4, 1], [9, 3]]);
  const bodyHit = sheet('hurt', [[0, 5], [4, 4], [9, 6]]);
  const wake = sheet('rise', [[0, 1], [3, 2], [6, 3], [9, 4], [12, 5], [15, 6]]);
  const celebrate = sheet('win', [[0, 1], [9, 2], [19, 3], [26, 4], [50, 5], [70, 6]]);
  const dud = sheet('grabDud', [[0, 4], [5, 5], [12, 6]]);
  const entrance = sheet('intro', [[0, 1], [9, 2], [18, 3], [30, 4], [44, 5], [58, 6]]);
  const pivot = sheet('turn', [[0, -2], [1, -3], [3, -4], [4, -5]]);
  const fog = sheet('fogBank', [[0, 1], [12, 2], [19, 3], [25, 4], [30, 5], [36, 6]]);
  const bunker = sheet('bunker', [[0, 1], [6, 2], [13, 3], [19, 4], [27, 5], [34, 6]]);
  const bigOne = sheet('bigOne', [[0, 1], [7, 2], [29, 3], [55, 4], [66, 5], [97, 6]]);
  const seismicLanding = sim.M.tit_sd.dur - sim.M.tit_sd.le + 1;
  const initialPlant = { rear: -114, lead: 83 };

  // Distance along the street, drawing, support point in the cel and its
  // target in street space. The weight crosses on the double-contact key.
  const forwardSteps = [
    [0, 'walk', 1, -114, -114], [5, 'walk', 2, -114, -114],
    [13, 'walk', 3, -114, -114], [23, 'walk', 4, -114, -114],
    [32, 'walk', 5, 83, 125.4], [39, 'walk', 6, 84.2, 125.4]
  ];
  const backSteps = [
    [0, 'retreat', 1, 83, 83], [4, 'retreat', 2, 83, 83],
    [9, 'retreat', 3, 83, 83], [15, 'retreat', 4, 83, 83],
    [22, 'retreat', 5, -114, -145], [28, 'idle', 1, -114, -145]
  ];

  function stride(back, travelled) {
    const d = travelled % (back ? 31 : 44);
    const keys = back ? backSteps : forwardSteps;
    let i = 0;
    while (i + 1 < keys.length && keys[i + 1][0] <= d) i++;
    const [, clip, number, shoe, anchor] = keys[i];
    return { clip, number, shoe, plant: anchor - (back ? -d : d) };
  }

  function shuffle(f, motion) {
    const tracked = motion.travel ?? Math.abs(f.vx || 0) * f.t;
    const { clip, number, shoe, plant } = stride(f.vx * f.f < 0, tracked);
    return cel(clip, number, plant - shoe);
  }

  function settleWalk(t, stop) {
    const lead = stop.shoe >= 0;
    const n = (lead ? 1 : 4) + Math.min(2, Math.floor(t / 2));
    const sole = lead ? initialPlant.lead : initialPlant.rear;
    return cel('stop', n, (stop.plant - sole) * Math.min(1, (6 - t) / 3));
  }

  // World-unit landmarks measured from the registered root, positive up.
  const heads = {
    idle: [[13, 278], [14, 282], [15, 286], [15, 288], [14, 281], [13, 276]],
    idleDrag: [null, null, null, null, [14, 281]],
    walk: [[16, 294], [18, 292], [21, 293], [29, 290], [25, 288], [26, 290]],
    retreat: [[19, 287], [20, 285], [24, 285], [16, 287], [12, 287]],
    turn: [null, [33, 291], [34, 294], [0, 305], [-11, 301]],
    dash: [[21, 281], [78, 269], [61, 227], [72, 219], [71, 241], [18, 278]],
    jump: [[27, 216], [18, 284], [14, 275], [1, 206], [24, 276], [21, 230]],
    crouch: [[15, 286], [20, 259], [27, 212], [26, 225], [22, 213], [22, 215]],
    stop: [[27, 290], [18, 281], [17, 290], [22, 290], [19, 281], [18, 291]],
    cross: [[21, 296], [35, 296], [42, 301], [43, 304], [27, 290], [20, 292]],
    lowPunch: [[16, 207], [16, 207], [16, 207], [16, 207], [16, 207], [16, 207]],
    airKick: [[6, 290], [6, 296], [25, 303], [18, 299], [10, 294], [17, 316]],
    airPunch: [[16, 292], [20, 285], [36, 302], [14, 305], [29, 302], [18, 300]],
    sweep: [[13, 244], [32, 239], [23, 240], null, [25, 249], [16, 247]],
    sweepContact: [[-7, 252]],
    block: [[9, 300], [9, 305], [9, 300], [26, 251], [13, 264], [22, 251]],
    hurt: [[-19, 295], [-34, 297], [-18, 297], [17, 293], [35, 277], [16, 290]],
    intro: [[27, 321], [23, 320], [23, 319], [17, 297], [13, 298], [13, 296]],
    fall: [[-97, 263], [-128, 266], [-139, 245], [-121, 159], [-146, 129], [-150, 107]],
    grabDud: [[17, 294], [18, 294], [32, 300], [17, 291], [9, 288], [13, 290]],
    rise: [[-133, 149], [-120, 191], [-93, 191], [-22, 247], [17, 271], [15, 279]],
    win: [[11, 294], [15, 289], [17, 291], [18, 290], [18, 290], [24, 288]],
    fogBank: [[-48, 291], [-57, 285], [-59, 279], [-77, 274], [-62, 287], [-53, 288]],
    bunker: [[28, 270], [45, 265], [117, 263], [89, 269], [87, 270], [89, 276]],
    seismic: [[22, 244], [12, 283], [5, 285], [28, 238], [27, 209], [32, 234]],
    bigOne: [[13, 292], [14, 278], [11, 305], [-7, 302], [12, 304], [9, 303]],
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
    if (f.aa && f.st === 'ko') return cel('fall', side * (f.vy < 1 ? 5 : 4));
    const n = f.t < 4 ? 1 : f.vy < 2 ? 2 : f.vy < 7 ? 3 : 4;
    return cel('fall', side * n);
  }

  function fogPose(t, entry) {
    if (t < 2) return entry || idle(0);
    if (t < 8) return cel('turn', 2 + Math.floor((t - 2) / 2));
    if (t < 45) return fog(t);
    if (t < 53) return cel('turn', 5 - Math.floor((t - 45) / 2));
    return idle(0);
  }

  function bunkerPose(f, motion) {
    const t = f.t;
    if (t === 0) return motion.entry || idle(0);
    if (t >= 46) return t < 49 ? cel('turn', 2) : idle(0);
    const p = bunker(t);
    if (motion.start == null) return p;
    const travel = (f.x - motion.start) * f.f;
    if (t >= 13 && t < 30 && motion.stalled >= 2) return cel('bunker', 5);
    // Floor contact transfers from the push-off boot to the landing boot.
    let dx = 0;
    if (t >= 13 && t < 19) dx = -travel * Math.min(1, (21 - t) / 5);
    else if (t >= 19 && t < 27) {
      const plant = motion.bunkerPlant ?? travel;
      dx = (plant - travel - 22) * Math.min(1, (27 - t) / 4);
    }
    return cel(p.clip, p.number, dx, p.lift);
  }

  function seismicPose(f, entry) {
    if (f.t === 0) return entry || idle(0);
    if (f.t < 7) return f.t < 3 ? cel('crouch', 2) : cel('seismic', 1);
    if (f.t < seismicLanding) {
      if (f.vy < -5) return cel('seismic', 2, 0, 6);
      if (f.vy < 7) return cel('seismic', 3, 0, 24);
      return cel('seismic', 4, 0, 9);
    }
    const recovery = f.t - seismicLanding;
    if (recovery < 7) return cel('seismic', 5);
    if (recovery < 14) return cel('seismic', 6);
    if (recovery < 19) return cel('crouch', 2);
    return idle(0);
  }

  function pose(f, state, motion = {}) {
    if (f.st === 'atk') {
      if (f.mv === 'tit_sn') return fogPose(f.t, motion.entry);
      if (f.mv === 'tit_ss') return bunkerPose(f, motion);
      if (f.mv === 'tit_sd') return seismicPose(f, motion.entry);
      if (f.mv === 'tit_sx') return f.t >= 130 ? idle(0) : bigOne(f.t);
      if (f.mv === 'dud') return f.t >= 19 ? idle(0) : dud(f.t);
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
        return f.mv === 'cp' ? lowPunch(f.t) : sweep(f.t);
      }
      if (f.mv === 'jp' || f.mv === 'jk') {
        if (f.t <= 1 && motion.entry) return motion.entry;
        if (f.t >= 36) return f.vy > 9 ? cel('jump', 5) : cel('jump', 4);
        return (f.mv === 'jp' ? airPunch : airKick)(f.t);
      }
      if (f.mv === 'kick') {
        if (f.t === 0) return motion.entry || idle(0);
        if (f.t >= 26) return idle(0);
        const drawing = kick(f.t);
        // Hold the support sole until the lead foot takes the weight.
        if (f.t >= 21 || motion.start === undefined) return drawing;
        return cel(drawing.clip, drawing.number, (motion.start - f.x) * f.f);
      }
    }
    switch (f.st) {
      case 'idle':
        if (state.phase === 'intro' && state.pt < 70) return entrance(state.pt);
        if (motion.pivot < 6) return pivot(motion.pivot);
        if (motion.landing && f.t < 6) return f.t < 3 ? cel('jump', 6) : cel('crouch', 2);
        if (motion.stop && f.t < 6) return settleWalk(f.t, motion.stop);
        if (motion.fromLow && (f.in & sim.B.D)) return crouch(11);
        if (motion.fromLow && f.t < 4) return cel('crouch', f.t < 2 ? 2 : 1);
        break;
      case 'walk':
        if (motion.pivot < 6) return pivot(motion.pivot);
        if (!(motion.stalled >= 3)) return shuffle(f, motion);
        break;
      case 'crouch':
        return crouch(f.t < 5 && !motion.fromLow ? f.t : 5 + (f.t % 44));
      case 'jump':
        return f.t === 0 && motion.fromLow ? cel('jump', 1) : leap(f.t);
      case 'grabbed': return cel('grabDud', state.grab?.until - state.frame > 4 ? 1 : 2);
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
      case 'dash': {
        const p = dash(f.t);
        if (motion.start == null) return p;
        const dx = f.t < 4 ? ((motion.start ?? f.x) - f.x) * f.f :
          f.t >= 7 ? ((motion.dashPlant ?? f.x) - f.x) * f.f : 0;
        return cel(p.clip, p.number, dx, p.lift);
      }
    }
    return idle(f.t % 52);
  }

  function advance(actor, f, state) {
    const motion = actor.motion || (actor.motion = {});
    const sameRound = motion.round === state.round;
    const changed = !sameRound || motion.state !== f.st || motion.move !== f.mv || f.t < motion.tick;
    if (changed) {
      motion.from = sameRound ? motion.move : null;
      motion.landing = sameRound && (motion.state === 'jump' || sim.M[motion.move]?.air);
      motion.fromLow = sameRound && (motion.state === 'crouch' || sim.M[motion.move]?.low ||
        motion.lowBlock || (motion.fromLow && motion.state === 'idle' && !!(f.in & sim.B.D)));
      motion.stop = sameRound && motion.state === 'walk' && f.st === 'idle' && motion.stalled < 3
        ? stride(motion.direction === -motion.face, motion.travel) : null;
      motion.dashPlant = null;
      motion.bunkerPlant = null;
      motion.stalled = 0;
      if (f.st === 'airhit' || f.st === 'ko') motion.fallSide = Math.sign(f.vx) === f.f ? -1 : 1;
      motion.start = f.x;
      const enteringAttack = sameRound && f.st === 'atk';
      motion.entry = enteringAttack ? actor.pose : null;
      if (enteringAttack && motion.move === 'jab' && actor.pose?.clip === 'jab') {
        motion.entry = cel('jab', 5);
      } else if (enteringAttack && motion.move === 'kick' && actor.pose?.clip === 'kickContact') {
        motion.entry = cel('kickPass', 2, actor.pose.dx);
      }
    }
    if (!sameRound) motion.pivot = 6;
    else if (f.f !== motion.face) motion.pivot = 0;
    else if (!state.stop && motion.pivot < 6) motion.pivot++;

    if (f.st === 'walk' && (!sameRound || f.t !== motion.tick || motion.state !== 'walk')) {
      const continuing = sameRound && motion.state === 'walk' &&
        motion.face === f.f && motion.direction === Math.sign(f.vx);
      const moved = sameRound ? Math.abs(f.x - motion.x) : Math.abs(f.vx || 0);
      motion.travel = continuing ? motion.travel + moved : moved;
      motion.stalled = continuing && moved < 0.05 ? motion.stalled + 1 : 0;
      if (motion.stalled === 3) motion.travel = 0;
    }
    if (f.st === 'atk' && f.mv === 'tit_ss' && f.t !== motion.tick && f.t >= 13) {
      motion.stalled = Math.abs(f.x - motion.x) < 0.05 ? motion.stalled + 1 : 0;
      if (f.t === 19) motion.bunkerPlant = (f.x - motion.start) * f.f;
    }
    if (f.st === 'dash' && f.t >= 7 && motion.dashPlant === null) {
      const remaining = f.vx * (1 - 0.86 ** (15 - f.t)) / (1 - 0.86);
      motion.dashPlant = Math.max(sim.XL, Math.min(sim.XR, f.x + remaining));
    }
    motion.round = state.round;
    motion.face = f.f;
    motion.direction = Math.sign(f.vx);
    motion.x = f.x;
    motion.lowBlock = f.st === 'block' && f.cr;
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
    actor.buttDir = { x: drawing.clip === 'fogBank' ? f.f : -f.f, y: 0 };
  }

  const vents = {
    fogBank: [[84, 146], [86, 144], [87, 144], [93, 144], [87, 144], [83, 145]],
    bunker: [[-82, 140], [-86, 137], [-58, 148], [-68, 143], [-57, 145], [-61, 142]],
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

  function jet(c, actor, f) {
    if (f.st !== 'atk') return;
    const { t, mv } = f, { x, y } = actor.butt;
    c.save();
    if (mv === 'tit_sn' && t >= 25 && t < 31) {
      const length = .35 + (t - 25) * .035;
      c.globalAlpha *= (31 - t) / 6;
      actor.art.effect(c, 'bunkerFx', 0, x, y, -.05 * f.f, .6, length * f.f);
    } else if (mv === 'tit_ss' && t >= 13 && t < 37) {
      const n = t === 13 ? 0 : t < 17 ? 1 : t < 30 ? (Math.floor((t - 17) / 3) % 2 ? 2 : 1) : 3;
      const force = Math.min(1, (37 - t) / 7);
      c.globalAlpha *= force;
      actor.art.effect(c, 'bunkerFx', n * 2, x, y, -.12 * f.f, force, -force * f.f);
    } else if (mv === 'tit_sx' && t >= 41 && t < 55) {
      const squeeze = (t - 40) / 14;
      c.globalAlpha *= .36 * squeeze;
      actor.art.effect(c, 'nukeFx', 0, f.x, f.y + 4, 0, .15 * squeeze);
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
      const key = Math.floor(p.t / 6) % 4;
      const grow = .7 + .3 * Math.min(1, p.t / 8);
      c.globalAlpha *= Math.min(1, p.life / 18);
      art.effect(c, 'fogFx', key * 2, p.x, p.y, 0, 1.42 * grow * p.h / 146, dir * grow * p.w / 116);
    },
    quake(c, p, art) {
      const n = p.t < 3 ? 0 : 1 + Math.floor((p.t - 3) / 4) % 2;
      c.globalAlpha *= Math.min(1, p.life / 12);
      // Match each painted crest to the top of the hitbox while the wave
      // stays rooted at street level. The packed border is two pixels.
      const crest = frames.seismicFx[n][5] - 2 / frames.density;
      art.effect(c, 'seismicFx', n * 2, p.x, p.y + p.h / 2, 0, p.h / crest, Math.sign(p.vx) || 1);
    },
    nuke(c, p, art) {
      const n = p.t < 5 ? 0 : p.t < 14 ? 1 : p.t < 25 ? 2 : 3;
      c.globalAlpha *= Math.min(1, p.life / 9);
      const spread = p.w / 690;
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

  FF.cels.register('tit', frames, { pose, advance, releaseOrigin, palette, jet, projectiles });
})();
