// Body mechanics for the cast drawn on the common twelve-pose sheets.
// All distances and landmarks are measured on the street, in game units.
(function () {
  const { cel, sheet, sequence, walkCycle, walkDistance, kickPoseTick, hitReaction, validTick } = FF.cels;
  const { GY, M, B } = FF.sim;

  const basics = {
    jab: sheet('basics', [[0,1],[2,2],[4,3],[8,2],[10,4],[12,1]]),
    jab2: sequence([[0,'basics',4],[2,'basics',5],[4,'basics',6],[6,'contact',2],[11,'basics',6],[14,'basics',8],[18,'basics',1]]),
    kick: sheet('kick', [[0,1],[4,2],[6,3],[8,4],[14,3],[17,6],[20,1]]),
    cp: sequence([[0,'low',3],[1,'low',5],[3,'low',6],[4,'contact',3],[8,'low',8],[11,'low',4],[13,'low',3]]),
    sweep: sequence([[0,'low',3],[2,'low',9],[5,'low',10],[8,'contact',4],[13,'low',10],[17,'low',12],[21,'low',3],[27,'low',4]]),
    jp: sequence([[0,'air',5],[3,'air',6],[5,'air',7],[14,'contact',6],[23,'air',6],[25,'air',8],[29,'air',4]]),
    jk: sequence([[0,'air',9],[3,'air',10],[6,'contact',7],[16,'air',11],[25,'air',10],[27,'air',12],[30,'air',4]]),
    dud: sequence([[0,'guard',2],[3,'hurt',11],[7,'low',1],[10,'hurt',11],[16,'guard',2]])
  };
  const dash = sheet('stride', [[0,9],[3,10,0,4],[7,11],[11,12]]);
  const backdash = sequence([[0,'guard',3],[2,'air',3,0,18],[6,'air',4],[8,'low',1],[12,'guard',2]]);
  const carried = sequence([[0,'hurt',11],[3,'contact',9],[7,'contact',10],[12,'contact',11],[17,'contact',12],[22,'fall',2]]);
  const getup = sheet('fall', [[0,8],[3,9],[7,10],[11,11],[15,12]]);
  const high = sheet('hurt', [[0,9],[3,10],[8,9],[12,4]]);
  const body = sheet('hurt', [[0,11],[3,12],[8,11],[13,5]]);
  const cover = sheet('hurt', [[0,1],[2,2],[5,3],[9,4]]);
  const lowCover = sheet('hurt', [[0,6],[3,7],[8,6]]);
  const rise = sheet('low', [[0,4],[2,2],[4,1]]);
  const victory = sheet('guard', [[0,2],[4,3],[10,4],[14,5],[19,9]]);

  function fall(f, sign) {
    const down = f.y >= GY && !f.vy;
    const n = down ? 7 : FF.sim.rebounding(f) ? 6 : f.t < 4 ? 1 : f.t < 9 ? 2 : f.vy < 4 ? 3 : 5;
    return cel('fall', n * sign);
  }

  function register(id, design) {
    const frames = FF[id + 'Frames'];
    const { steps, brakes, tempo, specials, vents, heads } = design;
    const stride = steps[steps.length - 1][0], cycle = tempo[tempo.length - 1];
    const { walk, phase } = walkCycle(stride, steps.map(([at, ...key], i) =>
      [i ? (steps[i - 1][0] + at) / 2 : 0, ...key]));
    function brake(distance) {
      for (let i = brakes.length - 1; i > 0; i--) if (brakes[i][0] <= distance) return brakes[i];
      return brakes[0];
    }
    const breathe = sheet('guard', (design.guard || [1,2,3,4,5,6]).map((n, i) => [tempo[i], n]));
    const normal = { ...basics, ...design.normal };
    function idle(t, meter) {
      // Shorter breaths as the meter fills. Keep the stance and cadence on hit stop.
      const period = meter >= 100 ? cycle - 10 : meter >= 75 ? cycle - 5 : cycle;
      return breathe(t % period * cycle / period);
    }

    function settle(m) {
      const d = phase(m.travel);
      if (m.stalled < 2) return walk(d);
      // Each brake records the outgoing street pivot and the incoming idle pivot.
      const [, clip, n, street, planted] = brake(d);
      const t = (m.stalled - 1) / 4;
      return cel(clip, n, (street - d) * (1 - t) + planted * t);
    }

    function attack(f, state, m) {
      const { t, mv } = f;
      const special = specials[mv];
      if (special) {
        if (M[mv].sup && !t && state.sf >= 0) return design.charge(36 - state.stop);
        return special(t, f, state);
      }
      if (t === 0 && m.entry) return m.entry;
      if (mv === 'kick') {
        const tick = kickPoseTick(f);
        if (tick >= 26) return idle(0);
        if (tick < 2 || tick >= 23) return cel('guard', 6);
        const p = normal.kick(tick);
        if (m.start == null) return p;
        const plant = Math.min(1, (23 - tick) / 9);
        return cel(p.clip, p.number, p.dx + (m.start - f.x) * f.f * plant, p.lift);
      }
      if (mv === 'cp' || mv === 'sweep') {
        if (!m.low && t < 2) return cel('low', t + 1);
      }
      if (mv === 'jab' && t >= 13) return idle(0);
      return normal[mv](t);
    }

    function pose(f, state, m = {}) {
      const t = f.t, sign = m.sign ?? 1;
      switch (f.st) {
        case 'atk': return attack(f, state, m);
        case 'walk': case 'idle':
          if (m.landed && t < 4) return cel('low', t < 2 ? 2 : 1);
          if (m.low && t < 6) return (f.in & B.D) ? cel('low', 3) : rise(t);
          if (m.stalled) return m.stalled < 6 ? settle(m) : idle(m.stalled - 6, f.mt);
          if (f.st === 'walk') return walk(m.travel ?? walkDistance(f));
          return idle(t, f.mt);
        case 'crouch':
          if (!m.low && t < 4) return cel('low', t < 2 ? 1 : 2);
          return cel('low', t % 38 < 19 ? 3 : 4);
        case 'jump':
          if (t < 2 && f.vy < -15) return cel('air', 1);
          return cel('air', f.vy < -7 ? 2 : f.vy < 9 ? 3 : 4);
        case 'dash': return dash(t);
        case 'backdash': return backdash(t);
        case 'grabbed': return state.grab?.dir ? carried(t) : cel('hurt', 11);
        case 'hit': {
          const reaction = hitReaction(f, 158);
          if (reaction === 'escape') return cel('hurt', t < 5 ? 4 : 1);
          return (reaction === 'body' ? body : high)(t);
        }
        case 'block': return (f.cr ? lowCover : cover)(t);
        case 'airhit': case 'ko': return fall(f, sign);
        case 'down': return cel('fall', sign * (t < 4 ? 6 : 7));
        case 'getup': {
          const p = getup(t);
          return cel(p.clip, t < 10 ? p.number * sign : p.number);
        }
        case 'win': return victory(t);
        default: return idle(t);
      }
    }

    function footworkHint(m) {
      return { travel: m.travel, stalled: m.stalled, low: m.low, landing: m.landed };
    }

    // Step corrections arrive during attacks and falls too. Keep the plant
    // in street coordinates through hit stop, even when a corner shortened it.
    function actionHint(m) {
      if (m.move === 'kick') return { travel: m.x - m.start };
      if (m.state === 'airhit' || m.state === 'ko' || m.state === 'down' || m.state === 'getup')
        return { travel: 0, side: m.sign };
      return null;
    }

    function point(p, anchor, x, y, face) {
      return { x: x + face * (p.dx + Math.sign(p.number) * anchor[0]), y: y - p.lift - anchor[1] };
    }

    function seat(p) {
      return vents[p.clip]?.[Math.abs(p.number) - 1] || design.seat;
    }

    function releaseOrigin(event) {
      const p = pose({ st: 'atk', ...event, f: event.dir }, {});
      return point(p, seat(p), event.x, event.y, event.dir);
    }

    function advance(actor, f, state, hint) {
      const m = actor.motion || (actor.motion = {});
      const same = m.round === state.round;
      const change = !same || m.state !== f.st || m.move !== f.mv || m.tick > f.t;
      if (change) {
        m.start = f.x;
        m.entry = same && f.st === 'atk' ? actor.pose : null;
        m.low = same && (m.state === 'crouch' || !!M[m.move]?.low || !!m.blockedLow ||
          (m.state === 'idle' && m.low && m.tick < 5));
        m.landed = same && (m.state === 'jump' || !!M[m.move]?.air);
        if (f.st === 'airhit' || f.st === 'ko') m.sign = Math.sign(f.vx) === f.f ? -1 : 1;
      }
      const brake = f.st === 'idle' && same && (m.state === 'walk' || m.stalled);
      if (!same || f.f !== m.face || (f.st !== 'walk' && !brake)) m.stalled = m.travel = 0;
      if ((change || m.tick !== f.t) && (f.st === 'walk' || brake)) {
        const dx = brake ? 0 : walkDistance(f, same ? m.x : null);
        if (Math.abs(dx) < .05) m.stalled++;
        else {
          m.travel = phase(f.walkStart ? walkDistance(f) : m.travel + dx);
          m.stalled = 0;
        }
      }
      if (hint && f.mv === 'kick' && Math.abs(hint.travel) <= 24) {
        m.start = f.x - hint.travel;
      } else if (hint && (hint.side === 1 || hint.side === -1)) {
        m.sign = hint.side;
      } else if (hint && validTick(hint.stalled, state.frame)) {
        m.travel = phase(hint.travel);
        m.stalled = hint.stalled;
        m.low = hint.low === true;
        m.landed = hint.landing === true;
      }
      m.round = state.round;
      m.state = f.st;
      m.move = f.mv;
      m.tick = f.t;
      m.face = f.f;
      m.x = f.x;
      m.blockedLow = f.st === 'block' && f.cr;

      const p = actor.pose = pose(f, state, m);
      const n = Math.abs(p.number) - 1;
      const top = frames[p.clip][n][5];
      const head = heads[p.clip]?.[n] || [design.chin[0], top - design.chin[1]];
      actor.head = point(p, head, f.x, f.y, f.f);
      actor.hip = point(p, [0, top * .48], f.x, f.y, f.f);
      const vent = seat(p);
      actor.butt = point(p, vent, f.x, f.y, f.f);
      actor.buttDir = { x: f.f * (vent[2] ?? -1), y: vent[3] || 0 };
    }

    function palette(pixels) {
      const { mask, tint } = design;
      for (let i = 0; i < pixels.length; i += 4) {
        const r = pixels[i], g = pixels[i+1], b = pixels[i+2];
        const strength = Math.min(1, mask(r, g, b));
        if (strength <= 0) continue;
        const pale = Math.min(r, g, b), sat = Math.max(r, g, b) - pale;
        for (let j = 0; j < 3; j++) pixels[i+j] += (pale + tint[j] * sat - pixels[i+j]) * strength;
      }
    }

    FF.cels.register(id, frames, { pose, advance, releaseOrigin, footworkHint, actionHint, palette,
      jet: FF.emissions.behind, foreground: FF.emissions.foreground, projectiles: FF.emissions.projectiles[id] });
  }

  FF.stance = { register };
})();
