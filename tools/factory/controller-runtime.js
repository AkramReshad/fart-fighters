  const { id, core, clips, loops, anchors, variant } = data;
  const { sim, cels } = FF;
  const effects = FF.draftEffects[id];
  const frames = FF[id + 'Frames'];
  const moveClip = {
    jab2: 'cross', cp: 'lowPunch', sweep: 'sweep',
    jp: 'jumpPunch', jk: 'jumpKick',
    rex_overhead: 'overhead', rex_throw: 'throw', dud: 'dud',
    [id + '_sn']: 'thread', [id + '_ss']: 'rush', [id + '_sd']: 'geyser',
    [id + '_sb']: 'undertow', [id + '_sx']: 'spillway'
  };
  const loopStart = { crouch: 7, victory: 78 };
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi));
  const mod = (n, cycle) => (n % cycle + cycle) % cycle;
  const lastAt = (list, value, key) => {
    for (let i = list.length - 1; i > 0; i--) {
      if (value >= (key ? list[i][key] : list[i])) return i;
    }
    return 0;
  };

  function extra(clip, t) {
    const loop = loops[clip];
    const start = loopStart[clip] ?? 0;
    const tick = loop && t >= loop ? start + mod(t - start, loop - start) : t;
    return cels.cel(clip, lastAt(clips[clip], tick) + 1);
  }

  function standard(move, t, freeze = false) {
    const { clip, timeline } = core[move];
    const index = lastAt(timeline, t, 'tick');
    let key = timeline[index];
    if (key.smear && freeze) key = timeline[index + 1] ?? timeline[index - 1];
    const pose = cels.cel(clip, key.number, key.dx, key.lift);
    if (key.smear) pose.smear = true;
    return cels.sourcePose(move, pose);
  }

  function anchor(p) {
    return anchors[p.clip]?.[Math.abs(p.number) - 1];
  }

  function footX(p, side) {
    const a = anchor(p);
    return Math.sign(p.number) * (a?.footPlant?.[side + 'X'] ?? a?.feet?.[side]?.[0] ?? 0);
  }

  const walk = core.walk;
  const stride = walk.stride;
  const walkingKeys = walk.timeline.map((key, i) => ({
    ...key,
    distance: key.distance ?? stride * i / walk.timeline.length
  }));
  const plantFor = key => {
    const a = anchor(cels.cel(walk.clip, key.number));
    if (a?.footPlant?.planted === 'lead' || a?.footPlant?.planted === 'rear') return a.footPlant.planted;
    return key.distance < stride / 2 ? 'lead' : 'rear';
  };
  const walkPlants = walkingKeys.filter(key => key.plant);
  function walkDrawing(travel) {
    const phase = mod(travel, stride);
    const key = walkingKeys[lastAt(walkingKeys, phase, 'distance')];
    const plant = walkPlants[lastAt(walkPlants, phase, 'distance')] ?? walkingKeys[0];
    const side = plantFor(plant);
    const p = cels.cel(walk.clip, key.number, 0, key.lift);
    const p0 = cels.cel(walk.clip, plant.number);
    const planted = footX(p0, side) + plant.dx + plant.distance - phase;
    p.dx = planted - footX(p, side);
    return { pose: cels.sourcePose('walk', p), side, planted, plant: plant.distance };
  }

  function brakeDrawing(t, travel) {
    const { pose, side, planted } = walkDrawing(travel);
    if (t === 0) return pose;
    const p = standard('walk-stop', t);
    const blend = clamp((core['walk-stop'].cycle - t) / 4, 0, 1);
    const offset = clamp(planted - footX(p, side) - p.dx, -13, 13);
    return cels.sourcePose('walk-stop', { ...p, dx: p.dx + offset * blend });
  }

  function turn(t) {
    const p = extra('turn', t);
    if (t < 3) p.number *= -1;
    return p;
  }

  function attack(f, s, m) {
    const clip = moveClip[f.mv];
    const t = f.t;
    const freeze = cels.isHitstopFreeze(s, f, null, m);
    if (m.entry && t === 0 && !freeze) return m.entry;
    if (m.low && t < 2 && (f.mv === 'cp' || f.mv === 'sweep')) return extra('crouch', 4);
    if (f.mv === 'jab') return standard('jab', t, freeze);
    if (f.mv === 'kick') {
      const p = standard('kick', cels.kickPoseTick(f), freeze);
      const travel = m.start === undefined ? 0 : clamp((f.x - m.start) * f.f, 0, 15);
      const plant = t < 19 ? 1 : clamp((24 - t) / 5, 0, 1);
      return cels.sourcePose('kick', { ...p, dx: p.dx - travel * plant });
    }
    if (clip === 'geyser' && t >= 45) return extra('geyserLand', t - 45);
    return clip ? extra(clip, t) : standard('guard', 0);
  }

  function pose(f, s = {}, m = {}) {
    const t = f.t || 0;
    switch (f.st) {
      case 'walk':
      case 'idle':
        if (s.phase === 'intro' && s.pt < 70) return extra('intro', s.pt);
        if (m.pivot < 7) return turn(m.pivot);
        if (m.landing < 7) return extra('land', m.landing);
        if (m.brake < core['walk-stop'].cycle) return brakeDrawing(m.brake, m.travel);
        if (f.st === 'walk' && !(m.stalled >= 2)) return walkDrawing(m.travel ?? cels.walkDistance(f)).pose;
        if (m.low && t < 5) return extra('crouch', Math.max(0, 6 - t * 2));
        return standard('guard', mod(t, core.guard.cycle));
      case 'crouch': return extra('crouch', t);
      case 'dash': return extra('dash', t);
      case 'backdash': return extra('backdash', t);
      case 'jump': return standard('jump', t);
      case 'atk': return attack(f, s, m);
      case 'block': return extra(f.cr ? 'lowDefend' : 'defend', t);
      case 'hit': {
        const reaction = cels.hitReaction(f, 155);
        if (reaction === 'escape') return extra('getup', Math.min(17, 11 + t));
        return extra(reaction === 'body' ? 'bodyHurt' : 'hurt', t);
      }
      case 'airhit':
      case 'ko': {
        const p = sim.airborne(f) ? extra('fall', t) : extra('down', t);
        if (m.sign === -1) p.number *= -1;
        return p;
      }
      case 'grabbed': return extra('grabbed', t);
      case 'down':
      case 'getup': {
        const p = extra(f.st, t);
        if (m.sign === -1) p.number *= -1;
        return p;
      }
      case 'win': return extra('victory', t);
      default: return standard('guard', 0);
    }
  }

  function footworkHint(m) {
    return { travel: m.travel, stalled: m.stalled, brake: m.brake, pivot: m.pivot, landing: m.landing, low: m.low };
  }

  function actionHint(m) {
    if (m.move === 'kick') return { travel: m.x - m.start };
    if (m.state === 'airhit' || m.state === 'ko' || m.state === 'down' || m.state === 'getup') {
      return { travel: 0, side: m.sign };
    }
    return null;
  }

  function advance(actor, f, s, hint) {
    const prior = actor.motion?.round === s.round ? actor.motion : {};
    const changed = prior.state !== f.st || prior.move !== f.mv || f.t < prior.tick;
    const freshTick = changed || prior.tick !== f.t;
    const turned = prior.face != null && prior.face !== f.f;
    const sameWalk = prior.state === 'walk' && f.st === 'walk' && !turned;
    const m = { ...prior, round: s.round, frame: s.frame, state: f.st, move: f.mv, tick: f.t, x: f.x, face: f.f };
    m.hitstopFreeze = cels.isHitstopFreeze(s, f, prior, hint);
    if (changed) {
      m.start = f.x;
      m.entry = !turned && prior.face && f.st === 'atk' ? actor.pose : null;
      m.low = prior.state === 'crouch' || (prior.move === 'cp' || prior.move === 'sweep') || !!prior.cr;
      if (f.st === 'airhit' || f.st === 'ko') m.sign = Math.sign(f.vx) === f.f ? -1 : 1;
      else if (f.st !== 'down' && f.st !== 'getup') m.sign = 1;
    }
    m.pivot = turned && ['idle', 'walk'].includes(f.st) ? 0 : Math.min(7, (prior.pivot ?? 7) + Number(freshTick));
    const landed = changed && (prior.state === 'jump' || sim.M[prior.move]?.air) && !sim.airborne(f);
    m.landing = landed ? 0 : Math.min(7, (prior.landing ?? 7) + Number(freshTick));
    m.travel ??= 0;
    m.stalled ??= 0;
    m.brake ??= core['walk-stop'].cycle;
    m.cr = f.st === 'block' && f.cr;
    if (f.st === 'walk' && freshTick) {
      const moved = cels.walkDistance(f, sameWalk ? prior.x : null);
      m.travel = sameWalk ? m.travel + moved : moved;
      m.stalled = sameWalk && Math.abs(moved) < .02 ? m.stalled + 1 : 0;
      m.brake = m.stalled >= 2 ? m.stalled - 2 : core['walk-stop'].cycle;
      if (sameWalk && !m.stalled && !m.hitstopFreeze) {
        const before = walkDrawing(prior.travel);
        const after = walkDrawing(m.travel);
        if (before.plant !== after.plant) actor.dustCue = { kind: 'plant', x: f.x + f.f * after.planted };
      }
    } else if (f.st === 'idle' && prior.state === 'walk' && !turned) {
      m.brake = Math.min(core['walk-stop'].cycle, prior.brake === undefined || prior.brake >= core['walk-stop'].cycle ? 0 : prior.brake);
    } else if (f.st === 'idle' && freshTick) {
      m.brake = Math.min(core['walk-stop'].cycle, m.brake + 1);
    } else if (f.st !== 'walk' && f.st !== 'idle') {
      m.brake = core['walk-stop'].cycle;
    }
    if (m.brake === 0 && freshTick && !m.hitstopFreeze) {
      actor.dustCue = { kind: 'brake', x: f.x + f.f * walkDrawing(m.travel).planted };
    }
    if (Number.isFinite(hint?.travel)) {
      if (f.mv === 'kick') m.start = f.x - hint.travel;
      if (f.st === 'idle' || f.st === 'walk' || f.st === 'crouch') {
        Object.assign(m, { travel: hint.travel, stalled: hint.stalled ?? m.stalled, brake: hint.brake ?? m.brake,
          pivot: hint.pivot ?? m.pivot, landing: hint.landing ?? m.landing, low: hint.low ?? m.low });
      }
    }
    if (hint?.side === -1 || hint?.side === 1) m.sign = hint.side;
    m.travel = mod(m.travel, stride);
    m.prevStop = s.stop || 0;
    actor.motion = m;
    actor.pose = pose(f, s, m);
    locate(actor, actor.pose, f.x, f.y, f.f);
  }

  function point(p, landmark, x, y, face) {
    const orientation = Math.sign(p.number);
    return {
      x: Math.round(x + face * p.dx) + face * orientation * landmark[0],
      y: Math.round(y - p.lift) - landmark[1]
    };
  }

  function locate(actor, p, x, y, face) {
    const a = anchor(p);
    const vent = a?.vent || [-36, 110, -1, 0];
    actor.head = point(p, a?.head || [16, 205], x, y, face);
    actor.hip = point(p, a?.hip || [0, 112], x, y, face);
    actor.butt = point(p, vent, x, y, face);
    actor.buttDir = { x: vent[2] * Math.sign(p.number) * face, y: vent[3] };
  }

  function releaseOrigin(event) {
    const p = pose({ st: 'atk', ...event, f: event.dir });
    return point(p, anchor(p)?.vent || [-36, 110], event.x, event.y, event.dir);
  }

  function palette(pixels) {
    const cobalt = variant === 'concept-2';
    const coral = variant === 'concept-3';
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
      const mask = cobalt ? Math.min((b - r - 14) / 27, (b - g - 19) / 31)
        : coral ? Math.min((r - g - 16) / 42, (r - b - 10) / 38, (30 - g + b) / 19)
          : Math.min((g - r - 7) / 32, (g - b + 11) / 21);
      const weight = clamp(mask, 0, 1);
      if (!weight) continue;
      const dark = Math.min(r, g, b);
      const light = Math.max(r, g, b);
      const range = light - dark;
      const altR = dark + range * (cobalt ? .14 : coral ? .13 : .81);
      const altG = dark + range * (cobalt ? .97 : coral ? .61 : .42);
      const altB = dark + range * (cobalt ? .74 : coral ? 1.03 : 1.12);
      pixels[i] += weight * (altR - r);
      pixels[i + 1] += weight * (altG - g);
      pixels[i + 2] += weight * (altB - b);
    }
  }

  cels.register(id, frames, {
    pose, advance, releaseOrigin, footworkHint, actionHint, palette, handlesMeta: true,
    jet: effects.behind, foreground: effects.foreground, projectiles: effects.projectiles
  });
