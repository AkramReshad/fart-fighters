// Rex Stone. The simulation owns movement and contact. An exposure sheet chooses
// a whole drawing at each combat tick, including frames held during hit stop.
(function () {
  const { sim, rexFrames: frames } = FF;
  const { cel, sheet, sequence } = FF.cels;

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
  const tuck = sheet('tuck', [[10,1],[14,2],[18,3],[25,4],[30,5],[34,6]]);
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

  const cross = sequence([
    [1, 'jab', 5], [2, 'crossTurn', 1], [3, 'crossTurn', 2], [4, 'cross', 3],
    [5, 'crossTurn', 3], [6, 'cross', 4], [11, 'cross', 5], [14, 'crossTurn', 4],
    [16, 'cross', 6], [18, 'shuffleBack', 2, 5], [20, 'shuffleBack', 8]
  ]);
  const kick = sequence([
    [1, 'kickRoll', 2], [2, 'kickRoll', 3], [3, 'thrust', 2], [5, 'thrust', 3],
    [7, 'kickPass', 1], [8, 'thrust', 4], [14, 'kickPass', 2], [16, 'thrust', 5],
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
    const drawing = kick(f.t);
    if (f.t >= 22 || motion.start === undefined) return drawing;
    // Hold the rear sneaker until the front toe lands. Absorb only the kick's
    // own travel so a dash cancel or a shove at the wall can still move Rex.
    const travel = Math.max(0, Math.min(15, (f.x - motion.start) * f.f));
    return cel(drawing.clip, drawing.number, -travel);
  }

  // The first tick of each impact matches the active window in sim.M.
  const attacks = {
    jab: sheet('jab', [[1,2],[3,3],[4,4],[8,5],[11,6]]),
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
        if (land < 7) return land < 3 ? cel('jump', 7) : land < 5 ? cel('bob', 5) : cel('jump', 8);
        if (motion.pivot < 6) return pivot(motion.pivot);
        if (motion.low && t < 6) return cel('duck', t < 2 ? 3 : t < 4 ? 2 : 1);
        const stopTick = f.st === 'walk' ? motion.blocked - 4 : t;
        if (motion.stopping && stopTick < 5) return motion.stopping[stopTick < 3 ? 0 : 1];
        if (f.st === 'walk' && (motion.blocked || 0) < 5) return walk(motion.travel ?? f.vx * f.f * t);
        return guard(t + (motion.blue ? 19 : 0), S.phase === 'fight' ? sim.rexPressure(f) : 0);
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
      case 'jump': return t >= 10 && t < 37 ? tuck(t) : leap(t);
      case 'atk': return attack(f, S, motion);
      case 'grabbed': {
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
        if (motion.bounce) return cel('tumble', f.vy < 2 ? 5 : 6);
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

  // Distance, drawing, support shoe in the drawing and its position on the
  // street relative to the start of this stride. Transfer at double contact.
  const forward = { length: 86, keys: [
    [0, 'shuffle', 1, -70, -71], [6, 'shuffle', 3, -77, -71], [18, 'shuffle', 4, -86, -71],
    [31, 'shuffleBack', 4, -93, -71], [42, 'shuffleBack', 3, 66, 114], [50, 'shuffleBack', 5, 65, 114],
    [56, 'shuffle', 6, 49, 114], [62, 'shuffleBack', 6, 51, 114],
    [68, 'step', 8, 69, 114], [77, 'shuffle', 2, -72, 15]
  ] };
  const backward = { length: 78, keys: [
    [0, 'shuffleBack', 1, 60, 61], [5, 'shuffleBack', 2, 59, 61], [12, 'shuffleBack', 3, 66, 61],
    [21, 'shuffleBack', 4, 91, 61], [29, 'shuffle', 4, -86, -124], [36, 'retreat', 4, -78, -124],
    [44, 'retreat', 5, -60, -124], [51, 'shuffle', 2, -72, -124], [56, 'retreat', 7, -48, -124],
    [63, 'retreat', 8, 49, -17], [70, 'shuffleBack', 8, 65, -17]
  ] };
  function stride(distance) {
    const { keys } = distance < 0 ? backward : forward;
    let i = 0;
    while (i + 1 < keys.length && Math.abs(distance) >= keys[i + 1][0]) i++;
    return keys[i];
  }
  function walk(distance) {
    const d = distance % (distance < 0 ? backward : forward).length;
    const [, clip, number, shoe, contact] = stride(d);
    return cel(clip, number, contact - shoe - d);
  }

  // Pick a double-contact drawing that spans the last planted shoe and the
  // opposite shoe's position in guard. Then let the old support lift.
  const plants = [
    ['shuffle', 7, -56, 57], ['shuffleBack', 1, -69, 60], ['shuffle', 8, -65, 68],
    ['shuffle', 3, -77, 61], ['shuffleBack', 5, -82, 65], ['shuffleBack', 3, -91, 66],
    ['shuffle', 4, -86, 73], ['cross', 6, -92, 81], ['shuffleBack', 4, -93, 91]
  ];
  function stop(distance) {
    const [, , , shoe, contact] = stride(distance);
    const rear = shoe < 0 ? contact - distance : -71;
    const front = shoe > 0 ? contact - distance : 64;
    if (Math.abs(front - rear - 135) <= 2) return null;
    const error = ([, , left, right]) => Math.abs(right - left - (front - rear));
    const [clip, number, left, right] = plants.reduce((best, p) => error(p) < error(best) ? p : best);
    const plant = cel(clip, number, (rear - left + front - right) / 2);
    return [plant, shoe < 0 ? cel('shuffleBack', 2, 5) : cel('shuffle', 2, 1)];
  }

  // History belongs to the actor, never to a lockstep snapshot. It is sampled
  // once per simulation step, even when the browser draws fewer frames.
  function advance(actor, f, S) {
    if (actor.motion?.round !== S.round) {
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
      if (prev === 'walk' && f.st === 'idle' && m.blocked < 5) m.stopping = stop(m.travel);
      m.thrown = false;
      m.beamEnd = null;
      m.bounce = false;
    }
    if (f.st === 'idle' && (prev === 'jump' || m.move === 'jp' || m.move === 'jk')) m.sinceLanding = 0;
    else if (m.sinceLanding < 10 && !S.stop) m.sinceLanding++;
    if (f.st === 'ko' && prev === 'ko' && m.vy > 0 && f.vy < 0) m.bounce = true;
    if (S.grab && S.f[S.grab.i] === f) m.thrown = true;
    if (f.st === 'dash' && (f.t === 0 || f.t === 2 || f.t === 8)) m.plant = f.x;
    // Six connections can spend the beam early. Keep the last hit frozen,
    // then give the extra recovery time to Rex's embarrassed glance.
    if (f.mv === 'rex_sx' && f.t >= 35 && !m.beamEnd && !S.pr.some(p => p.k === 'beam' && S.f[p.o] === f)) {
      m.beamEnd = f.t + 1;
    }
    if (f.st === 'walk' && (prev !== 'walk' || m.t !== f.t)) {
      // Reversing mid-step retraces the same plant before the other stride.
      const continuing = prev === 'walk' && m.face === f.f;
      const moved = (f.x - (m.x ?? f.x)) * f.f;
      const distance = (continuing && m.blocked < 5 ? m.travel : 0) + moved;
      m.travel = distance % (distance < 0 ? backward : forward).length;
      m.blocked = continuing && Math.abs(moved) < .01 ? m.blocked + 1 : 0;
      if (!m.blocked) m.stopping = null;
      if (m.blocked === 5) m.stopping = stop(m.travel);
    }
    if (f.f !== m.face) m.pivot = 0;
    else if (m.pivot < 8 && !S.stop) m.pivot++;
    m.state = f.st; m.t = f.t; m.move = f.mv; m.cr = f.cr; m.x = f.x; m.face = f.f;
    m.vy = f.vy;
    m.blue = actor.blue;
    actor.pose = pose(f, S, m);
    locate(actor, actor.pose, f.x, f.y, f.f);
  }

  // Seat landmarks, measured on each special drawing relative to the root.
  // Numbers are in stage units, positive up. The gas leaves the trailing side
  // on a rush and the leading side after the Cannon and Blast pivots.
  const vents = {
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
    const back = p.clip.startsWith('cannon') || p.clip.startsWith('blast') ? 1 : -1;
    actor.butt.x = x + face * (vx + p.dx);
    actor.butt.y = y - vy - p.lift;
    actor.buttDir = { x: back * face, y: p.clip.startsWith('upper') ? 1 : 0 };
    actor.hip = { x: actor.butt.x - face * back * 36, y: actor.butt.y - 14 };
    actor.head.x = x + face * (p.dx + 24);
    actor.head.y = y - frames[p.clip][Math.abs(p.number) - 1][5] + 42 - p.lift;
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
      const k = Math.min(1, .45 + p.t / 8);
      art.effect(c, 'orb', p.t, p.x, p.y, 0, k, k * dir);
    },
    beam(c, p, art) {
      const dir = p.vx >= 0 ? 1 : -1;
      const k = Math.min(1, .32 + p.t / 4, p.life / 6);
      const start = p.x - dir * p.w / 2;
      art.effect(c, 'beam', p.t, start, p.y, 0, k * 1.22, dir * 2.7);
    }
  };

  FF.cels.register('rex', frames, { pose, advance, releaseOrigin, jet, palette, projectiles });
})();
