// Body mechanics for the cast drawn on the common twelve-pose sheets.
// All distances and landmarks are measured on the street, in game units.
(function () {
  const { cel, sheet, sequence, walkCycle, walkDistance, kickPoseTick, hitReaction, validTick, isHitstopFreeze } = FF.cels;
  const { GY, GRAV, XL, XR, M, B } = FF.sim;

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
  const defaultVictory = sheet('guard', [[0,2],[4,3],[10,4],[14,5],[19,9]]);
  const crouchingNormal = move => move === 'cp' || move === 'sweep';

  function fall(f, sign) {
    const down = f.y >= GY && !f.vy;
    const n = down ? 7 : FF.sim.rebounding(f) ? 6 : f.t < 4 ? 1 : f.t < 9 ? 2 : f.vy < 4 ? 3 : 5;
    return cel('fall', n * sign);
  }

  function isJumpLaunch(f) {
    return f.st === 'jump' && f.t <= 1 && f.y === GY && f.vy < 0 && !f.aa;
  }

  function nominalTakeoffTravel(f) {
    if (f.t !== 1 || !Number.isFinite(f.x) || !Number.isFinite(f.vx)) return 0;
    return f.x - Math.max(XL, Math.min(XR, f.x - f.vx));
  }

  function jumpPlayback(info) {
    const { meta, poseMap } = info;
    const tl = meta.timeline;
    const recovery = tl.findIndex((entry, i) => {
      const planted = poseMap.get(entry.pose)?.footPlant?.planted;
      return i > 0 && entry.phase === 'recovery' && planted && planted !== 'none';
    });
    const airborne = recovery < 0 ? tl : tl.slice(0, recovery);
    const landingStart = tl[recovery]?.tick ?? meta.cycleTicks;
    let minTicks = 0, stretchTicks = 0;
    const exposures = airborne.map((entry, i) => {
      // The launch drawing gets the simulation's one grounded tick. Snaps keep
      // their authored exposures. The remaining time belongs to the key holds.
      const fixed = i === 0 || entry.phase === 'transition_snap';
      const duration = fixed && i > 0 ? entry.duration : 1;
      minTicks += duration;
      if (!fixed) stretchTicks += entry.duration - 1;
      return { entry, minTicks, stretchTicks };
    });
    return { exposures, minTicks, stretchTicks, landingStart, landingTicks: meta.cycleTicks - landingStart };
  }

  function sampleJump(jump, f) {
    if (!Number.isFinite(f.y) || !Number.isFinite(f.vy) || f.y >= GY) return null;
    // Semi-implicit gravity gives v*t + g*t*(t+1)/2 for displacement. The
    // two floor crossings recover arc age even when an air move reset f.t.
    const v = f.vy + GRAV / 2;
    const speed = Math.sqrt(v * v + 2 * GRAV * (GY - f.y));
    const elapsed = Math.floor((speed + v) / GRAV + 1e-6);
    const remaining = Math.ceil((speed - v) / GRAV - 1e-6);
    const ticks = elapsed + remaining;
    const tick = Math.max(1, elapsed);
    if (ticks < jump.minTicks) {
      const sourceTick = Math.min(1, tick / Math.max(1, ticks - 1)) * (jump.landingStart - 1);
      for (let i = jump.exposures.length - 1; i >= 0; i--) {
        const { entry } = jump.exposures[i];
        if (entry.tick <= sourceTick) return entry;
      }
    } else {
      const scale = jump.stretchTicks ? (ticks - jump.minTicks) / jump.stretchTicks : 0;
      for (const exposure of jump.exposures) {
        if (tick < exposure.minTicks + Math.round(exposure.stretchTicks * scale)) return exposure.entry;
      }
    }
    return jump.exposures[jump.exposures.length - 1].entry;
  }

  function register(id, design) {
    const frames = FF[id + 'Frames'];
    const { steps, brakes, tempo, specials, vents, heads } = design;
    const legacyStride = steps[steps.length - 1][0], cycle = tempo[tempo.length - 1];
    const legacySteps = steps.map(([at, ...key], i) => [i ? (steps[i - 1][0] + at) / 2 : 0, ...key]);
    const legacyWalk = walkCycle(legacyStride, legacySteps);
    function brake(distance) {
      for (let i = brakes.length - 1; i > 0; i--) if (brakes[i][0] <= distance) return brakes[i];
      return brakes[0];
    }
    const breathe = sheet('guard', (design.guard || [1,2,3,4,5,6]).map((n, i) => [tempo[i], n]));
    const normal = { ...basics, ...design.normal };
    const victory = design.victory || defaultVictory;

    let cachedMeta = null, movesMeta = null, jump = null, jumpRoles = null;
    const moveIndex = new Map();
    const metaPoseByClipCel = new Map();

    function syncMeta() {
      const next = FF[id + 'Meta'] || null;
      if (next === cachedMeta) return next;
      cachedMeta = next;
      movesMeta = next?.moves || null;
      moveIndex.clear();
      metaPoseByClipCel.clear();
      jump = null;
      jumpRoles = null;
      if (movesMeta) {
        const gRear = next.guardAnchors?.rearX ?? 0;
        const gLead = next.guardAnchors?.leadX ?? gRear;
        const gSpan = gLead - gRear;
        for (const [mvName, mvMeta] of Object.entries(movesMeta)) {
          const poseMap = new Map();
          for (const cp of mvMeta.poses || []) {
            poseMap.set(cp.id, cp);
            metaPoseByClipCel.set(mvMeta.clip + ':' + cp.cel, cp);
          }
          const tl = mvMeta.timeline || [];
          let recEntry = null;
          let brakeEntry = null;
          const isSmear = new Array(tl.length);
          for (let i = 0; i < tl.length; i++) {
            const e = tl[i];
            if (!recEntry && e.phase === 'recovery') recEntry = e;
            if (!brakeEntry && e.brakeTick) brakeEntry = e;
            isSmear[i] = !!(e && (e.phase === 'smear' || poseMap.get(e.pose)?.smear === true));
          }
          const recoveryStart = recEntry ? recEntry.tick : Math.min(22, (mvMeta.cycleTicks ?? 0) - 1);
          const settleEntry = recEntry || tl[tl.length - 1] || null;
          if (!brakeEntry) brakeEntry = tl[0] || null;
          let settleTarget = null;
          let stopPool = null;
          if (mvMeta.walkStop?.length) {
            const choices = mvMeta.walkStop;
            const dual = choices.filter(c => c.rearX != null && c.leadX != null);
            const dualStopChoices = dual.some(c => c.pose !== settleEntry?.pose) ? dual : choices;
            settleTarget = choices.find(c => c.pose === settleEntry?.pose) || choices[choices.length - 1];
            stopPool = dualStopChoices.map(c => {
              const cRear = c.rearX ?? (c.leadX != null ? c.leadX - gSpan : gRear);
              const cLead = c.leadX ?? (c.rearX != null ? c.rearX + gSpan : gLead);
              return { choice: c, cRear, cLead, span: cLead - cRear, hasBoth: c.rearX != null && c.leadX != null };
            });
          }
          moveIndex.set(mvName, {
            meta: mvMeta,
            poseMap,
            recoveryStart,
            brakeEntry,
            settleTarget,
            stopPool,
            isSmear,
            gRear,
            gLead
          });
        }
        const jumpTl = movesMeta.jump?.timeline;
        if (jumpTl?.length) {
          const jumpInfo = moveIndex.get('jump');
          const jumpPoseMap = jumpInfo.poseMap;
          jump = jumpPlayback(jumpInfo);
          // Isolated pose probes can omit a position and supply only velocity.
          const byName = re => jumpTl.find(e => re.test(e.pose));
          const takeoff = byName(/takeoff/i) || jumpTl.find(e => e.phase === 'anticipation') || jumpTl[0];
          const apex = byName(/apex/i) || jumpTl.find(e => e.phase === 'apex') || jumpTl[Math.floor(jumpTl.length / 2)];
          const rise = byName(/rise/i) || jumpTl.find(e => e.tick > takeoff.tick && e.tick < apex.tick) || takeoff;
          const isAirbornePostApex = e => e.tick > apex.tick &&
            jumpPoseMap?.get(e.pose)?.footPlant?.planted === 'none' &&
            e.phase !== 'recovery';
          let fall = byName(/fall/i) ||
            jumpTl.find(e => isAirbornePostApex(e) && e.phase === 'follow_through') ||
            jumpTl.find(isAirbornePostApex);
          if (!fall) {
            for (let i = jumpTl.length - 1; i >= 0; i--) {
              const e = jumpTl[i];
              if (e.tick > apex.tick || e.phase === 'follow_through' || e.phase === 'recovery') { fall = e; break; }
            }
          }
          jumpRoles = { takeoff, rise, apex, fall: fall || jumpTl[jumpTl.length - 1] };
        }
      }
      return next;
    }

    function metaCel(mvMeta, poseMap, entry, dxOverride, extraLift = 0) {
      const cp = poseMap?.get(entry.pose);
      const sign = cp?.flip ? -1 : 1;
      const dx = dxOverride !== undefined ? dxOverride : (entry.dx ?? cp?.dx ?? 0);
      const lift = (entry.runtimeLift ?? 0) + extraLift;
      const p = cel(mvMeta.clip, entry.cel * sign, dx, lift);
      if (cp?.smear || entry.phase === 'smear') p.smear = true;
      return p;
    }

    function sampleTimelineIndex(timeline, t) {
      for (let i = timeline.length - 1; i > 0; i--) {
        if (t >= timeline[i].tick) return i;
      }
      return 0;
    }

    function sampleTimeline(timeline, t) {
      return timeline[sampleTimelineIndex(timeline, t)];
    }

    function activeStride() {
      syncMeta();
      return movesMeta?.walk?.strideLength || legacyStride;
    }

    function phase(distance) {
      const s = activeStride();
      return ((distance % s) + s) % s;
    }

    function walkSample(distance) {
      syncMeta();
      const walkInfo = moveIndex.get('walk');
      const walkMeta = walkInfo.meta;
      const d = phase(distance);
      const tl = walkMeta.timeline;
      let idx = 0;
      for (let i = tl.length - 1; i > 0; i--) {
        if (d >= (tl[i].atDistance ?? 0)) { idx = i; break; }
      }
      const entry = tl[idx];
      return { idx, entry, d, pose: metaCel(walkMeta, walkInfo.poseMap, entry, entry.regDist - d) };
    }

    function walk(distance) {
      syncMeta();
      if (movesMeta?.walk) return walkSample(distance).pose;
      return legacyWalk.walk(distance);
    }

    function legacyWalkIdx(distance) {
      const d = legacyWalk.phase(distance);
      for (let i = legacySteps.length - 1; i > 0; i--) {
        if (d >= legacySteps[i][0]) return i;
      }
      return 0;
    }

    function idle(t, meter = 0) {
      syncMeta();
      const tick = Math.max(0, t || 0);
      const pressureInfo = moveIndex.get('pressure');
      const guardInfo = moveIndex.get('guard');
      if (pressureInfo && meter >= 75) {
        const pressureMeta = pressureInfo.meta;
        const pc = pressureMeta.cycleTicks;
        const period = meter >= 100 ? Math.max(1, pc > 10 ? Math.round(pc * 0.78) : pc) : pc;
        const entry = sampleTimeline(pressureMeta.timeline, (tick % period) * pc / period);
        return metaCel(pressureMeta, pressureInfo.poseMap, entry, 0);
      }
      if (guardInfo) {
        const guardMeta = guardInfo.meta;
        const gc = guardMeta.cycleTicks;
        const period = meter >= 100 ? Math.max(1, gc > 14 ? gc - 10 : Math.round(gc * 0.8))
          : meter >= 75 ? Math.max(1, gc > 10 ? gc - 5 : Math.round(gc * 0.9))
          : meter >= 50 && pressureInfo ? Math.max(1, gc > 8 ? gc - 2 : gc)
          : gc;
        const entry = sampleTimeline(guardMeta.timeline, (tick % period) * gc / period);
        return metaCel(guardMeta, guardInfo.poseMap, entry, 0);
      }
      // Shorter breaths as the meter fills. Keep the stance and cadence on hit stop.
      const period = meter >= 100 ? cycle - 10 : meter >= 75 ? cycle - 5 : cycle;
      return breathe(t % period * cycle / period);
    }

    function stopAt(d, stalled) {
      syncMeta();
      const walkInfo = moveIndex.get('walk');
      const stopInfo = moveIndex.get('walk-stop');
      const stopMeta = stopInfo.meta;
      const s = activeStride();
      const { gRear, gLead } = stopInfo;

      let onLead = d >= s / 2;
      let plantedX = (onLead ? gLead + s : gRear) - d;
      if (walkInfo) {
        const ws = walkSample(d);
        const wp = walkInfo.poseMap.get(ws.entry.pose);
        const planted = wp?.footPlant?.planted;
        if (planted && planted !== 'none') {
          onLead = planted === 'lead';
          const sign = wp.flip ? -1 : 1;
          const ax = wp.footPlant.anchorX != null ? sign * wp.footPlant.anchorX : 0;
          plantedX = ws.entry.regDist + ax - d;
        }
      }
      const left = onLead ? gRear : plantedX;
      const right = onLead ? plantedX : gLead;
      const span = right - left;
      const pool = stopInfo.stopPool;
      const wantFoot = onLead ? 'lead' : 'rear';
      let best = pool[0];
      let bestDiff = Math.abs(best.span - span);
      let bestRank = best.choice.foot === wantFoot ? 0 : best.choice.foot === 'both' ? 1 : 2;
      for (let i = 1; i < pool.length; i++) {
        const item = pool[i];
        const diff = Math.abs(item.span - span);
        const rank = item.choice.foot === wantFoot ? 0 : item.choice.foot === 'both' ? 1 : 2;
        if (Math.abs(diff - bestDiff) < 1e-6 ? rank < bestRank : diff < bestDiff) {
          best = item;
          bestDiff = diff;
          bestRank = rank;
        }
      }
      const catchPose = best.choice;
      const { cRear, cLead, hasBoth } = best;
      const err = span - best.span;
      const stForDx1 = stalled < 4 ? stalled : 3;
      let dx1;
      if (hasBoth && Math.abs(err) <= 6) {
        dx1 = (left - cRear + right - cLead) / 2;
      } else {
        const maxAbsorb = stForDx1 <= 2 ? 1.5 : 3;
        const absorb = hasBoth ? Math.sign(err) * Math.min(maxAbsorb, Math.abs(err) / 2) : 0;
        dx1 = (onLead ? right - cLead : left - cRear) + (onLead ? -1 : 1) * absorb;
      }
      if (stalled < 4) {
        return cel(stopMeta.clip, catchPose.cel * (catchPose.flip ? -1 : 1), dx1, 0);
      }
      const gOther = onLead ? gRear : gLead;
      const transferX = dx1 + (onLead ? cRear : cLead);
      const settleTarget = stopInfo.settleTarget;
      const settleFoot = onLead ? (settleTarget.rearX ?? gRear) : (settleTarget.leadX ?? gLead);
      const rem = transferX - gOther;
      const dx2 = (Math.abs(rem) <= 3 && settleFoot === gOther)
        ? 0
        : gOther + rem * (6 - stalled) / 3 - settleFoot;
      return cel(stopMeta.clip, settleTarget.cel * (settleTarget.flip ? -1 : 1), dx2, 0);
    }

    function settle(m) {
      syncMeta();
      const d = phase(m.travel);
      if (m.stalled < 2) return walk(d);
      if (moveIndex.get('walk-stop')?.stopPool?.length) return stopAt(d, m.stalled);
      // Each brake records the outgoing street pivot and the incoming idle pivot.
      const [, clip, n, street, planted] = brake(d);
      const t = (m.stalled - 1) / 4;
      return cel(clip, n, (street - d) * (1 - t) + planted * t);
    }

    function attack(f, state, m) {
      syncMeta();
      const { t, mv } = f;
      const special = specials[mv];
      if (special) {
        if (M[mv].sup && !t && state.sf >= 0) return design.charge(36 - state.stop);
        return special(t, f, state);
      }
      const mvInfo = moveIndex.get(mv);
      if (mvInfo) {
        const mvMeta = mvInfo.meta;
        const tl = mvMeta.timeline;
        const pMap = mvInfo.poseMap;
        const simMove = M[mv];
        const recoveryStart = mvInfo.recoveryStart;
        const simDur = f.hc !== undefined && simMove
          ? FF.sim.attackDuration(f, simMove)
          : mvMeta.cycleTicks + (f.hc === 2 ? (mvMeta.blockRecovery ?? 0) : f.hc ? 0 : (mvMeta.whiffRecovery ?? 0));
        let mappedT = t;
        if (simDur > mvMeta.cycleTicks && t > recoveryStart) {
          const remCycle = mvMeta.cycleTicks - recoveryStart;
          const remSim = simDur - recoveryStart;
          mappedT = remSim > 0 ? recoveryStart + (t - recoveryStart) * remCycle / remSim : t;
        }
        if (t >= simDur) return idle(0, f.mt);
        let idx = sampleTimelineIndex(tl, mappedT);
        let entry = tl[idx];
        const smearFlags = mvInfo.isSmear;
        if ((m?.hitstopFreeze || isHitstopFreeze(state, f)) && smearFlags[idx]) {
          let nextIdx = -1;
          for (let i = idx + 1; i < tl.length; i++) {
            if (!smearFlags[i]) { nextIdx = i; break; }
          }
          if (nextIdx < 0) {
            for (let i = idx - 1; i >= 0; i--) {
              if (!smearFlags[i]) { nextIdx = i; break; }
            }
          }
          if (nextIdx >= 0) {
            idx = nextIdx;
            entry = tl[idx];
          }
        }
        let dxOverride;
        if (mv === 'kick' && m.start != null && Number.isFinite(f.x) && f.f) {
          const plantEnd = Math.max(recoveryStart, mvMeta.cycleTicks - 5);
          const plant = Math.min(1, Math.max(0, (plantEnd - mappedT) / 9));
          dxOverride = (entry.dx ?? pMap.get(entry.pose)?.dx ?? 0) + (m.start - f.x) * f.f * plant;
        }
        return metaCel(mvMeta, pMap, entry, dxOverride);
      }
      if (crouchingNormal(mv) && !m.low && t < 2) return cel('low', t + 1);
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
      if (mv === 'jab' && t >= 13) return idle(0);
      return normal[mv](t, f);
    }

    function pose(f, state, m = {}) {
      syncMeta();
      const t = f.t, sign = m.sign ?? 1;
      switch (f.st) {
        case 'atk': return attack(f, state, m);
        case 'walk': case 'idle':
          if (m.landed) {
            if (!jump?.landingTicks && t < 4) return cel('low', t < 2 ? 2 : 1);
            if (f.st === 'idle' && t < jump?.landingTicks) {
              const { meta, poseMap } = moveIndex.get('jump');
              return metaCel(meta, poseMap, sampleTimeline(meta.timeline, jump.landingStart + t));
            }
          }
          if (m.low && t < 6) return (f.in & B.D) ? cel('low', 3) : rise(t);
          if (m.stalled) return m.stalled < 6 ? settle(m) : idle(m.stalled - 6, f.mt);
          if (f.st === 'walk') return walk(m.travel ?? walkDistance(f));
          return idle(t, f.mt);
        case 'crouch':
          if (!m.low && t < 4) return cel('low', t < 2 ? 1 : 2);
          return cel('low', t % 38 < 19 ? 3 : 4);
        case 'jump':
          if (jump) {
            const { meta, poseMap } = moveIndex.get('jump');
            if (isJumpLaunch(f)) {
              const [launch] = meta.timeline;
              const dx = launch.dx ?? poseMap.get(launch.pose)?.dx ?? 0;
              return metaCel(meta, poseMap, launch, dx - (m.jumpTravel ?? nominalTakeoffTravel(f)) * (f.f || 1));
            }
            const entry = sampleJump(jump, f) ?? ((t < 2 && f.vy < -15) ? jumpRoles.takeoff
              : f.vy < -7 ? jumpRoles.rise
              : f.vy < 9 ? jumpRoles.apex
              : jumpRoles.fall);
            return metaCel(meta, poseMap, entry);
          }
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
      if (m.jumpTravel != null) return { travel: m.jumpTravel };
      if (m.move === 'kick') return { travel: m.x - m.start, ...(m.hitstopFreeze ? { hitstopFreeze: true } : {}) };
      if (m.state === 'airhit' || m.state === 'ko' || m.state === 'down' || m.state === 'getup')
        return { travel: 0, side: m.sign };
      if (m.hitstopFreeze) return { travel: 0, hitstopFreeze: true };
      return null;
    }

    function point(p, anchor, x, y, face) {
      return { x: x + face * (p.dx + Math.sign(p.number) * anchor[0]), y: y - p.lift - anchor[1] };
    }

    function seat(p) {
      syncMeta();
      const mv = metaPoseByClipCel.get(p.clip + ':' + Math.abs(p.number))?.anchors?.vent;
      return mv || vents[p.clip]?.[Math.abs(p.number) - 1] || design.seat;
    }

    function releaseOrigin(event) {
      const p = pose({ st: 'atk', ...event, f: event.dir }, {});
      return point(p, seat(p), event.x, event.y, event.dir);
    }

    function advance(actor, f, state, hint) {
      syncMeta();
      actor.dustCue = null;
      actor.smear = false;
      const m = actor.motion || (actor.motion = {});
      const same = m.round === state.round;
      const prevTick = same ? m.tick : -1;
      const prevStalled = same ? (m.stalled || 0) : 0;
      const prevWalkIdx = same ? (m.walkIdx ?? -1) : -1;
      const wasStepping = same && m.state === 'walk';
      const change = !same || m.state !== f.st || m.move !== f.mv || m.tick > f.t;
      if (change) {
        m.start = f.x;
        m.entry = same && f.st === 'atk' ? actor.pose : null;
        // A low-profile special's hurtbox can outlast its crouched drawing.
        m.low = same && (m.state === 'crouch' || crouchingNormal(m.move) || !!m.blockedLow ||
          (m.state === 'idle' && m.low && m.tick < 5));
        m.landed = same && !FF.sim.airborne(f) && (m.state === 'jump' || !!M[m.move]?.air);
        if (f.st === 'airhit' || f.st === 'ko') m.sign = Math.sign(f.vx) === f.f ? -1 : 1;
      }
      const brake = f.st === 'idle' && same && (m.state === 'walk' || m.stalled);
      if (!same || f.f !== m.face || (f.st !== 'walk' && !brake)) {
        m.stalled = m.travel = 0;
        m.stepped = false;
        m.walkIdx = -1;
      }
      if ((change || m.tick !== f.t) && (f.st === 'walk' || brake)) {
        const atWall = (f.x === FF.sim.XL && f.vx < 0) || (f.x === FF.sim.XR && f.vx > 0);
        const stepDist = brake ? 0 : same ? walkDistance(f, m.x) : (atWall ? 0 : Math.abs(f.vx || 0));
        if (Math.abs(stepDist) < .05) m.stalled++;
        else {
          m.travel = phase(f.walkStart ? walkDistance(f) : m.travel + (same ? stepDist : walkDistance(f, null)));
          m.stalled = 0;
          m.stepped = true;
        }
      }
      let hintApplied = false;
      const launching = jump && isJumpLaunch(f);
      if (!launching) m.jumpTravel = null;
      else if (change || m.jumpTravel == null) {
        const travel = same ? f.x - m.x : 0;
        m.jumpTravel = same && Math.abs(travel) <= 24 ? travel : nominalTakeoffTravel(f);
      }
      const shortTravel = Number.isFinite(hint?.travel) && Math.abs(hint.travel) <= 24;
      if (launching && shortTravel) {
        m.jumpTravel = hint.travel;
        hintApplied = true;
      } else if (f.mv === 'kick' && shortTravel) {
        m.start = f.x - hint.travel;
        hintApplied = true;
      } else if (hint && (hint.side === 1 || hint.side === -1)) {
        m.sign = hint.side;
        hintApplied = true;
      } else if (hint && Number.isFinite(hint.travel) && validTick(hint.stalled, state.frame)) {
        m.travel = phase(hint.travel);
        m.stalled = hint.stalled;
        m.low = hint.low === true;
        m.landed = hint.landing === true;
        hintApplied = true;
      }
      if (!same || hintApplied) {
        m.walkIdx = movesMeta?.walk ? walkSample(m.travel).idx : legacyWalkIdx(m.travel);
      }
      if (!same) m.prevStop = 0;
      m.hitstopFreeze = state?.stop === 0 && isHitstopFreeze(state, f, m, hint);
      m.round = state.round;
      m.state = f.st;
      m.move = f.mv;
      m.tick = f.t;
      m.face = f.f;
      m.x = f.x;
      m.blockedLow = f.st === 'block' && f.cr;

      const p = actor.pose = pose(f, state, m);
      actor.smear = !!p.smear;

      if (same && !hintApplied && !(state.stop > 0) && (change || f.t !== prevTick)) {
        const walkInfo = moveIndex.get('walk');
        const stopInfo = moveIndex.get('walk-stop');
        if (f.st === 'walk' && !m.stalled) {
          if (walkInfo) {
            const ws = walkSample(m.travel);
            if (prevWalkIdx !== ws.idx) {
              m.walkIdx = ws.idx;
              if ((wasStepping || ws.idx > 0) && ws.entry.footPlantTick && ws.entry.dust !== false) {
                const wp = walkInfo.poseMap.get(ws.entry.pose);
                const ax = wp?.footPlant?.anchorX != null ? (wp.flip ? -1 : 1) * wp.footPlant.anchorX : 0;
                actor.dustCue = { kind: 'plant', x: f.x + f.f * (p.dx + ax) };
              }
            }
          } else {
            const idx = legacyWalkIdx(m.travel);
            if (prevWalkIdx !== idx) {
              m.walkIdx = idx;
              if (wasStepping && (idx === 0 || idx === Math.floor(legacySteps.length / 2))) {
                actor.dustCue = { kind: 'plant', x: f.x + f.f * (p.dx || 0) };
              }
            }
          }
        } else if ((f.st === 'idle' || f.st === 'walk') && m.stepped) {
          if (stopInfo) {
            const stopBrakeEntry = stopInfo.brakeEntry;
            const brakeOffset = Math.min(3, stopBrakeEntry?.tick ?? 0);
            if (m.stalled === 2 + brakeOffset && prevStalled < 2 + brakeOffset && stopBrakeEntry?.dust !== false) {
              actor.dustCue = { kind: 'brake', x: f.x + f.f * (p.dx || 0) };
              m.stepped = false;
            }
          } else if (m.stalled === 2 && prevStalled < 2) {
            actor.dustCue = { kind: 'brake', x: f.x + f.f * (p.dx || 0) };
            m.stepped = false;
          }
        }
      }
      m.prevStop = state?.stop || 0;

      const n = Math.abs(p.number) - 1;
      const top = frames[p.clip]?.[n]?.[5] ?? 180;
      const mp = metaPoseByClipCel.get(p.clip + ':' + (n + 1));
      const head = mp?.anchors?.head || heads[p.clip]?.[n] || [design.chin[0], top - design.chin[1]];
      actor.head = point(p, head, f.x, f.y, f.f);
      actor.hip = point(p, mp?.anchors?.hip || [0, top * .48], f.x, f.y, f.f);
      const vent = mp?.anchors?.vent || seat(p);
      actor.butt = point(p, vent, f.x, f.y, f.f);
      actor.buttDir = { x: f.f * (mp?.anchors?.vent ? Math.sign(p.number) : 1) * (vent[2] ?? -1), y: vent[3] || 0 };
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

    FF.cels.register(id, frames, { pose, advance, releaseOrigin, footworkHint, actionHint, palette, handlesMeta: true,
      jet: FF.emissions.behind, foreground: FF.emissions.foreground, projectiles: FF.emissions.projectiles[id] });
  }

  FF.stance = { register };
})();
