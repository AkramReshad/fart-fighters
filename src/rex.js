// Rex Stone. The simulation owns movement and contact. An exposure sheet chooses
// a whole drawing at each combat tick, including frames held during hit stop.
(function () {
  const { sim, rexFrames: frames } = FF;
  const { cel, sheet } = FF.cels;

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
  const dash = sheet('dashIn', [[0,2],[2,3],[4,4,0,8],[6,4,0,5],[8,5]]);
  const backdash = sheet('dash', [[0,4],[2,5,0,-16],[3,5,0,-6],[4,5],[5,5,0,-3],[6,5,0,-10],[7,5,0,-22],[8,6],[12,4]]);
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
  const toss = sheet('shove', [[9,4],[12,5],[17,1],[22,6]]);
  const fly = sheet('rushAir', [[9,1],[11,2],[14,3],[17,4],[20,3],[22,5],[26,6]]);

  // The first tick of each impact matches the active window in sim.M.
  const attacks = {
    jab: sheet('jab', [[0,1],[1,2],[3,3],[4,4],[8,5],[11,6]]),
    jab2: sheet('cross', [[1,2],[3,3],[6,4],[11,5],[15,3],[18,6]]),
    kick: sheet('thrust', [[0,1],[2,2],[5,3],[8,4],[14,5,-8],[19,2,-5],[22,6],[26,1]]),
    cp: sheet('low', [[0,1],[1,2],[3,3],[4,4],[8,5],[11,6]]),
    sweep: sheet('sweep', [[0,1],[3,2],[6,3],[8,4],[14,3],[17,5],[21,2],[25,6]]),
    jp: sheet('air', [[0,1],[5,2],[11,3],[18,2],[23,1]]),
    jk: sheet('air', [[0,4],[6,6],[11,5],[25,4]]),
    rex_overhead: sheet('chop', [[0,1],[4,2],[9,3],[30,6],[33,1]]),
    rex_throw: sheet('grapple', [[0,1],[5,2],[14,3]]),
    rex_sn: sheet('cannon', [[0,1],[13,2],[17,3],[21,4],[25,5],[32,6],[35,2],[38,1]]),
    rex_ss: sheet('rush', [[0,1],[8,2],[28,5],[34,6]]),
    rex_sd: sheet('upper', [[0,1],[4,2],[6,3],[17,4],[30,5],[187,6]]),
    rex_sx: sheet('blast', [[0,1],[15,2],[23,3],[31,4],[84,6],[94,2],[98,1]]),
    dud: sheet('dud', [[0,1],[3,2],[6,3],[12,4],[17,5],[20,6]])
  };

  function attack(f, S, motion) {
    const t = f.t;
    switch (f.mv) {
      case 'jab2':
        if (t === 0) return cel('jab', 4);
        break;
      case 'kick':
        if (motion.from === 'jab2' && t < 3) return cel('cross', t === 0 ? 5 : 6);
        if (motion.from === 'cp' && t < 2) return cel('duck', t ? 1 : 2);
        break;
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
        if (t < 2) return cel('shove', 6);
        if (S.grab) {
          const remaining = S.grab.until - S.frame;
          return cel('shove', remaining > 4 ? 1 : remaining > 2 ? 2 : 3);
        }
        if (t >= 25) return cel('bob', 7);
        if (motion.thrown) return toss(t);
        if (t >= 20) return cel('shove', 6);
        break;
      case 'rex_sn':
        if (motion.from === 'jab2' && t < 2) return cel('cross', 5);
        if (t < 10) return turnOut(t);
        if (t >= 39) return turnIn(t - 39);
        break;
      case 'rex_ss':
        if (t < 3 || t >= 39) return cel('bob', t === 0 || t >= 42 ? 7 : 5);
        if (t >= 9 && t < 28) return fly(t);
        break;
      case 'rex_sd':
        if (t < 2 || t >= 194) return cel('bob', t === 0 || t >= 197 ? 7 : 4);
        if (t >= 39 && t < 187) return cel('jump', f.vy > 14 ? 6 : 5);
        break;
      case 'rex_sx':
        if (t === 0 && S.sf >= 0) return flex(36 - S.stop);
        if (t < 10) return turnOut(t);
        if (t >= 102) return turnIn(t - 102);
        if (t >= 35 && t < 84) return cel('cannonFire', 1 + Math.floor((t - 35) / 3) % 6);
        break;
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
        if (land < 9 && motion.pivot < 8) return landTurn(motion.pivot);
        if (land < 7) return land < 3 ? cel('jump', 7) : land < 5 ? cel('bob', 5) : cel('jump', 8);
        if (motion.pivot < 6) return pivot(motion.pivot);
        if (motion.low && t < 6) return cel('duck', t < 2 ? 3 : t < 4 ? 2 : 1);
        if (motion.stopping && t < 5) return t < 3 ? motion.stopping : cel('shuffle', 8);
        if (f.st === 'walk' && (motion.blocked || 0) < 5) return walk(f, motion.travel);
        return guard(t + (motion.blue ? 19 : 0), S.phase === 'fight' ? sim.rexPressure(f) : 0);
      }
      case 'crouch':
        if (!motion.low && t < 5) return cel('duck', t < 3 ? 1 : 2);
        return crouched((t + 16) % 56);
      case 'dash': return t >= 13 ? cel('bob', 7) : t >= 11 ? cel('dash', 1) : dash(t);
      case 'backdash': return t >= 16 ? cel('bob', 7) : backdash(t);
      case 'jump': return t >= 10 && t < 37 ? tuck(t) : leap(t);
      case 'atk': return attack(f, S, motion);
      case 'grabbed': return cel('defense', 5, S.grab?.until - S.frame > 4 ? 6 : 14);
      case 'hit':
        if (motion.tech) return breakThrow(t);
        if (f.stun <= 3) return cel('defense', 4);
        return motion.body ? bodyHit(t) : highHit(t);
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
    [0, 'shuffle', 1, -71, -71], [6, 'shuffle', 3, -78, -71], [18, 'shuffle', 4, -87, -71],
    [31, 'shuffleBack', 4, -95, -71], [42, 'shuffleBack', 3, 65, 114], [50, 'shuffleBack', 5, 66, 114],
    [56, 'shuffle', 6, 47, 114], [62, 'shuffleBack', 6, 49, 114],
    [68, 'step', 8, 68, 114], [77, 'shuffle', 2, -73, 15]
  ] };
  const backward = { length: 78, keys: [
    [0, 'shuffleBack', 1, 59, 61], [5, 'shuffleBack', 2, 58, 61], [12, 'shuffleBack', 3, 65, 61],
    [21, 'shuffleBack', 4, 90, 61], [29, 'shuffle', 4, -87, -124], [36, 'retreat', 4, -79, -124],
    [44, 'retreat', 5, -61, -124], [51, 'shuffle', 2, -73, -124], [56, 'retreat', 7, -49, -124],
    [63, 'retreat', 8, 47, -17], [70, 'shuffleBack', 8, 63, -17]
  ] };
  function walk(f, distance = Math.abs(f.vx) * f.t) {
    const back = f.vx * f.f < 0;
    const { keys, length } = back ? backward : forward, d = distance % length;
    let i = 0;
    while (i + 1 < keys.length && d >= keys[i + 1][0]) i++;
    const [, clip, number, shoe, contact] = keys[i];
    return cel(clip, number, contact - shoe + (back ? d : -d));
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
      m.low = (prev === 'idle' && m.low && m.t < 3) || (prev === 'crouch' && m.t >= 4) ||
        m.move === 'cp' || m.move === 'sweep' || (prev === 'block' && m.cr);
      m.stopping = null;
      if (prev === 'walk' && f.st === 'idle' && m.blocked < 5) {
        const back = m.direction !== m.face;
        const d = m.travel % (back ? backward : forward).length;
        if (d >= 15 && d < 48) m.stopping = back ? cel('shuffleBack', 3) : cel('shuffle', 5);
        if (d >= 48) m.stopping = cel('shuffle', 7);
      }
      m.thrown = false;
      m.tech = false;
      m.bounce = false;
    }
    if (f.st === 'idle' && (prev === 'jump' || m.move === 'jp' || m.move === 'jk')) m.sinceLanding = 0;
    else if (m.sinceLanding < 10 && !S.stop) m.sinceLanding++;
    if (f.st === 'ko' && prev === 'ko' && m.vy > 0 && f.vy < 0) m.bounce = true;
    if (f.st === 'hit' && !f.t) {
      for (const event of S.ev) {
        if (event.k === 'throwEscape') m.tech = true;
        if (event.k === 'hit' && S.f[event.v] === f) m.body = event.y > f.y - 155;
      }
    }
    if (S.grab && S.f[S.grab.i] === f) m.thrown = true;
    if (f.st === 'walk' && (prev !== 'walk' || m.t !== f.t)) {
      const continuing = prev === 'walk' && m.direction === Math.sign(f.vx) && m.face === f.f;
      const moved = Math.abs(f.x - m.x);
      m.travel = continuing && m.blocked < 5 ? m.travel + moved : 0;
      m.blocked = continuing && moved < .01 ? m.blocked + 1 : 0;
    }
    if (f.f !== m.face) m.pivot = 0;
    else if (m.pivot < 8 && !S.stop) m.pivot++;
    m.state = f.st; m.t = f.t; m.move = f.mv; m.cr = f.cr; m.x = f.x; m.face = f.f;
    m.vy = f.vy;
    m.direction = Math.sign(f.vx);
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
    blast: [[39,133],[38,129],[44,127],[42,132],[42,132],[40,125]],
    rush: [[-57,109],[-52,144],[-46,155],[-55,140],[-34,120],[-59,105]],
    rushAir: [[-43,130],[-59,140],[-71,137],[-63,136],[-43,135],[-38,127]],
    upper: [[-47,85],[-37,109],[-14,149],[-26,167],[-33,128],[-42,94]],
    dud: [[-32,134],[-30,134],[-59,134],[-39,129],[-34,127],[-33,132]]
  };
  function vent(p) {
    return vents[p.clip]?.[Math.abs(p.number) - 1] || [-36, 127];
  }
  function locate(actor, p, x, y, face) {
    const [vx, vy] = vent(p);
    const back = p.clip === 'cannon' || p.clip === 'blast' || p.clip === 'cannonFire' ? 1 : -1;
    actor.butt.x = x + face * (vx + p.dx);
    actor.butt.y = y - vy - p.lift;
    actor.buttDir = { x: back * face, y: p.clip === 'upper' ? 1 : 0 };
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

  FF.rex = FF.cels.register('rex', frames, { pose, advance, releaseOrigin, jet, palette });
})();
