// ===== FART FIGHTERS — CPU input policy =====
(function (G) {
  const headless = typeof module === 'object' && module.exports;
  if (headless) require('./sim.js');
  const FF = G.FF, sim = FF.sim, { B, CH, M } = sim;
  const STRIKE_REACTION_TICKS = 6, REPEATED_KICK_GAP = 42;
  const PUNISH_WALK_TICKS = 5;
  const BAIT_WAIT_TICKS = 10, BAIT_RANGE_MARGIN = 18;
  const usesDelayedCheck = move => move === 'kick' || move === 'sweep';
  const clampX = x => Math.max(sim.XL, Math.min(sim.XR, x));

  // Call once before each simulation step. The returned policy owns one match.
  function create(level, random = Math.random) {
    const ai = { q: [], lv: level, random };
    const observations = Array(STRIKE_REACTION_TICKS).fill(null);
    let inFight = false, cursor = 0, defending = false, reactInPlace, lastInput = 0;
    let lastKickTimer = Infinity, kickStreak = 0;
    let lastSweepTimer = Infinity, sweepStreak = 0;
    let bait = null, lastBaitKick = Infinity;

    return function input(S, me) {
      const f = S.f[me], o = S.f[1 - me];
      if (level === 0) return choose(S, me, ai, false);
      const tactical = level === 1;
      if (S.phase !== 'fight') {
        if (inFight) {
          inFight = false;
          ai.q = [];
          observations.fill(null);
          cursor = 0;
          defending = false;
          reactInPlace = undefined;
          lastInput = 0;
          lastKickTimer = Infinity;
          kickStreak = 0;
          lastSweepTimer = Infinity;
          sweepStreak = 0;
          bait = null;
          lastBaitKick = Infinity;
        }
        return 0;
      }
      inFight = true;
      if (S.stop > 0) return defending || bait ? lastInput : choose(S, me, ai, tactical);

      const seen = observations[cursor];
      observations[cursor] = o.st === 'atk' && usesDelayedCheck(o.mv) && !sim.airborne(o)
        ? { st: o.st, mv: o.mv, ch: o.ch, x: o.x, y: o.y, f: o.f, t: o.t, vx: o.vx, hc: o.hc }
        : null;
      cursor = (cursor + 1) % STRIKE_REACTION_TICKS;

      if (!seen || seen.t === 0) reactInPlace = undefined;
      if (seen?.mv === 'kick' && seen.t === 0) {
        // The round timer pauses during hitstop, just like the delayed observations.
        kickStreak = lastKickTimer - S.timer <= REPEATED_KICK_GAP ? kickStreak + 1 : 1;
        lastKickTimer = S.timer;
      }
      if (seen?.mv === 'sweep' && seen.t === 0) {
        sweepStreak = lastSweepTimer - S.timer <= REPEATED_KICK_GAP ? sweepStreak + 1 : 1;
        lastSweepTimer = S.timer;
      }
      const toward = o.x > f.x ? B.R : B.L;
      const approachTicks = queuedApproach(ai.q, toward);
      const canAct = sim.neutral(f) && !sim.airborne(f) && f.bt <= 1;
      const reach = seen && canAct ? strikeReach(seen, f, toward, approachTicks) : null;

      const otherThreat = (o.st === 'atk' && !usesDelayedCheck(o.mv)) || seen?.mv === 'sweep';
      if (tactical && canAct && !defending && !otherThreat && !S.pr.length && !sim.airborne(o)) {
        const kickAge = seen?.mv === 'kick' ? seen.t + STRIKE_REACTION_TICKS : -1;
        const spacing = Math.abs(o.x - f.x);
        if (!bait && kickStreak >= 3 && lastBaitKick !== lastKickTimer && seen?.mv === 'kick' &&
            kickAge >= observedStrikeEnd(seen) - 1) {
          const edge = standingKickReach(o, f);
          if (spacing > edge && spacing <= edge + BAIT_RANGE_MARGIN) {
            ai.q = [];
            lastBaitKick = lastKickTimer;
            bait = { until: S.timer - BAIT_WAIT_TICKS, edge };
          }
        }
        if (bait && spacing >= bait.edge - BAIT_RANGE_MARGIN && spacing <= bait.edge + BAIT_RANGE_MARGIN) {
          if (lastKickTimer === lastBaitKick) {
            if (S.timer > bait.until) {
              lastInput = 0;
              return lastInput;
            }
            // A player who waits out the bait can catch the resulting dash.
            ai.q = [[toward, 1], [0, 1], [toward, 1]];
          } else if (reach && !reach.holding) {
            if (reach.active) {
              lastInput = 0;
              return lastInput;
            }
            const punish = whiffPunish(seen, f, toward);
            if (punish) {
              bait = null;
              lastInput = punish;
              return lastInput;
            }
          }
        }
      }
      bait = null;
      const sweep = seen?.mv === 'sweep';
      const guard = seen ? (seen.f > 0 ? B.R : B.L) | (sweep ? B.D : 0) : 0;
      if (seen && usesDelayedCheck(seen.mv) && seen.hc === 2 && f.st === 'block') {
        if (ai.q.length) ai.q = [];
        defending = true;
        lastInput = guard;
        return lastInput;
      }
      if (reach) {
        if (defending && !reach.active) {
          const counter = strikeCounter(seen, f, toward);
          if (counter || seen.t < M[seen.mv].hit[0].a[1]) {
            defending = !(counter & (B.K | B.P));
            lastInput = counter;
            return lastInput;
          }
        }
        if (reach.holding && !defending && !approachTicks && reactInPlace === undefined) {
          const guardChance = sweep
            ? (sweepStreak >= 3 ? 0.85 : 0.5)
            : (kickStreak >= 3 ? 0.85 : 0.65);
          reactInPlace = random() < guardChance;
        }
        if ((approachTicks && (reach.holding || reach.approaching)) ||
            (defending && reach.active) || (reach.holding && reactInPlace)) {
          ai.q = [];
          defending = true;
          lastInput = sweep || reach.holding ? guard : 0;
          return lastInput;
        }
      }
      defending = false;
      lastInput = choose(S, me, ai, tactical);
      if (lastInput === toward && reach && reach.active) {
        const nextReach = strikeReach(seen, f, toward, 1 + queuedApproach(ai.q, toward));
        if (nextReach.holding || nextReach.approaching) {
          ai.q = [];
          defending = true;
          lastInput = sweep || nextReach.holding ? guard : 0;
        }
      }
      return lastInput;
    };
  }

  function queuedApproach(queue, toward) {
    return queue[0]?.[0] === toward ? queue[0][1] : 0;
  }

  function advanceStrike(striker, move, t) {
    if (move.vel) for (const [frame, vx] of move.vel) if (t === frame && vx !== null) striker.vx = vx * striker.f;
    striker.x = clampX(striker.x + striker.vx);
    if (!(move.keep && t < move.keep)) striker.vx *= 0.8;
  }

  function standingKickReach(attacker, defender) {
    // Measure from the attacker's starting center, including the kick's lunge.
    const kick = { ch: attacker.ch, x: sim.XL, y: attacker.y, f: 1, vx: 0 };
    const hit = M.kick.hit[0];
    for (let t = 0; t < hit.a[1]; t++) advanceStrike(kick, M.kick, t);
    const [x, , width] = sim.hitBox(kick, hit);
    return x + width - sim.XL + sim.hurt(defender)[2] / 2;
  }

  function boxesOverlap([x, y, w, h], [ox, oy, ow, oh]) {
    return x < ox + ow && x + w > ox && y < oy + oh && y + h > oy;
  }

  function strikeReach(seen, defender, toward, approachTicks) {
    const move = M[seen.mv], hit = move.hit[0], [first, last] = hit.a;
    const current = seen.t + STRIKE_REACTION_TICKS;
    const reach = { holding: false, approaching: false, active: current < last };
    if (!reach.active) return reach;

    // Project the observed strike and the remaining approach using simulation boxes.
    const striker = { ...seen };
    const hurt = sim.hurt(defender);
    const direction = toward === B.R ? 1 : -1;
    const dash = approachTicks > 0 && !(defender.pin & toward) && defender.lt < sim.DASH_TAP_FRAMES;
    let approachX = defender.x;
    let dashVelocity = dash ? sim.dashSpeed(defender) * direction : 0;
    for (let t = seen.t; t < last; t++) {
      advanceStrike(striker, move, t);
      if (t < current) continue;
      if (dash) {
        // The tap commits the dash immediately. Its first movement is next tick.
        if (t > current) {
          approachX = clampX(approachX + dashVelocity);
          dashVelocity *= sim.DASH_DRAG;
        }
      } else if (t - current < approachTicks) {
        approachX = clampX(approachX + CH[defender.ch].walk * direction);
      }
      if (t + 1 < first) continue;
      const box = sim.hitBox(striker, hit);
      reach.holding ||= boxesOverlap(box, hurt);
      reach.approaching ||= boxesOverlap(box, [hurt[0] + approachX - defender.x, hurt[1], hurt[2], hurt[3]]);
    }
    return reach;
  }

  // Compare the fixed arc with the full active window of a jab started
  // next tick. An attack already in the input queue stays committed.
  function vaultResponse(f, o, me, read, aggro, random, q) {
    const { takeoff, plant, hit } = M.vip_sb, jab = M.jab.hit[0];
    const first = o.t + 1 + jab.a[0], last = Math.min(plant - 1, o.t + 1 + jab.a[1]);
    if (first > last) return;
    // Slot 1 turns after slot 0 has moved. At equal roots keep facing.
    const x = me === 1 ? sim.vaultPosition(o.skill, o.t + 1).x : o.x;
    const box = sim.hitBox({ ...f, f: Math.sign(x - f.x) || f.f }, jab);
    let overhead = o.y <= box[1];
    for (let tick = first; tick <= last; tick++) {
      const target = { ch: o.ch, ...sim.vaultPosition(o.skill, tick) };
      overhead ||= target.y <= box[1];
      if (!boxesOverlap(box, sim.hurt(target))) continue;
      if (o.t < (takeoff + plant) / 2) return; // still rising, allow normal attacks
      // Picking a side before the landing is harder than reacting to a
      // planted heel. Leave Hard's anti-air read intact.
      const correct = random() < read;
      if (correct && random() < aggro) return B.P;
      // Commit to one side and hold it from the plant through contact.
      const landing = o.skill.to > f.x ? B.R : B.L;
      const guard = correct ? (landing === B.R ? B.L : B.R) : landing;
      return q([[0, plant - o.t], [guard, hit[0].a[1] + 1 - plant]]);
    }
    if (overhead) return 0;
  }

  function strikeCounter(seen, fighter, toward) {
    if (canPunish(seen, fighter, M.kick, B.K)) return B.K;
    if (canPunish(seen, fighter, M.jab, B.P)) return B.P;
    if (canPunish(seen, fighter, M.cp, B.P)) return B.D | B.P;
    if (seen.hc || seen.t < M[seen.mv].hit[0].a[1]) return 0;
    if (!(fighter.pin & toward) && fighter.lt < sim.DASH_TAP_FRAMES) return 0;
    const move = CH[fighter.ch].walk * (toward === B.R ? 1 : -1);
    for (let n = 1; n <= PUNISH_WALK_TICKS; n++) {
      const walker = { ...fighter, x: clampX(fighter.x + move * n), pin: 0 };
      if (canPunish(seen, walker, M.kick, B.K, n)) return toward;
    }
    return 0;
  }

  function whiffPunish(seen, fighter, toward) {
    if (canPunish(seen, fighter, M.kick, B.K)) return B.K;
    const rush = M[CH[fighter.ch].mv.ss];
    return fighter.mt >= rush.cost && rush.hit?.length && canPunish(seen, fighter, rush, B.S) ? toward | B.S : 0;
  }

  function observedStrikeEnd(seen) {
    const move = M[seen.mv];
    // A block confirms the longer recovery immediately. A whiff needs the
    // whole contact window to pass before the CPU can count on it.
    return !seen.hc && seen.t < move.hit[0].a[1] ? move.dur : sim.attackDuration(seen);
  }

  function canPunish(seen, fighter, move, button, delay = 0) {
    if (fighter.pin & button) return false;
    const hit = move.hit[0], [startup, last] = hit.a;
    const strikeMove = M[seen.mv];
    const strikeAge = seen.t + STRIKE_REACTION_TICKS + 1 + delay;
    const firstContact = strikeAge + startup;
    const recoveryEnd = observedStrikeEnd(seen);
    if (firstContact >= recoveryEnd) return false;

    const opponent = { ...seen, st: 'atk' };
    const counter = { ...fighter, f: seen.x > fighter.x ? 1 : -1, vx: 0 };
    for (let t = seen.t; t < firstContact; t++) advanceStrike(opponent, strikeMove, t);
    for (let t = 0; t < startup; t++) advanceStrike(counter, move, t);
    for (let t = startup; t <= last && strikeAge + t < recoveryEnd; t++) {
      if (boxesOverlap(sim.hitBox(counter, hit), sim.hurt(opponent))) return true;
      advanceStrike(counter, move, t);
      advanceStrike(opponent, strikeMove, strikeAge + t);
    }
    return false;
  }

  function wantsSignature(S, me, dist) {
    const f = S.f[me], o = S.f[1 - me], dir = o.x > f.x ? 1 : -1;
    switch (CH[f.ch].id) {
      case 'rex':
        return dist >= 123 && dist <= 151 && clampX(f.x - dir * 54) === f.x - dir * 54;
      case 'gas':
        return false; // timed against a visible strike below
      case 'tit': {
        if (dist > sim.bodyContact(f, o) + 66 || sim.airborne(o)) return false;
        if (o.st === 'getup') return sim.protectedTicks(o) <= M.tit_sb.grabAt - 5;
        return sim.neutral(o) && !sim.protectedTicks(o);
      }
      case 'vip': {
        const landing = o.x + dir * M.vip_sb.offset;
        return dist > 155 && dist < 360 && clampX(landing) === landing && !sim.airborne(o);
      }
      case 'kir': return dist > 172 && dist < 374;
      case 'wiz': return dist > 140 && dist < 520 && !sim.airborne(o);
      case 'mag': return dist > 235 && !sim.airborne(o) && o.st !== 'dash';
      case 'hip': return dist > 155 && dist < 545;
      case 'bee': return dist > 205 && dist < 620;
      case 'bot': return false; // react to an incoming projectile
      case 'pep': return dist < 249 && clampX(f.x - dir * 98) === f.x - dir * 98;
      case 'pin': return dist > 184 && dist < 660;
      case 'bri': return dist > 159 && dist < 456;
      case 'sku': return dist > 175 && !sim.airborne(o) && clampX(o.x + dir * 110) === o.x + dir * 110;
      case 'hon': return dist < 186 && o.st === 'walk';
      default: return false;
    }
  }

  function followUp(S, me, toward, dist, ai) {
    const f = S.f[me], o = S.f[1 - me];
    if (S.stop || f.pin & B.S) return 0;
    if (f.mv === 'rex_sb' && f.t === 8 && f.mt >= 25 && dist > 181 && ai.random() < .2 * (ai.lv + 1))
      return sim.airborne(o) || ai.random() < .5 ? B.S : B.S | toward;
    if (f.mv === 'gas_riposte' && f.hc === 1 && f.t === M.gas_riposte.hit[0].a[0] &&
        f.mt >= M.gas_ss.cost && ai.random() < .3 * (ai.lv + 1))
      return B.S | toward;
    if (f.mv === 'kir_sb') {
      const p = S.pr.find(p => p.o === me && sim.canSignal(f, p));
      if (p) {
        const burst = p.x + (1 + M.kir_sb.warning) * p.vx;
        if (Math.abs(burst - o.x) <= 25 && dist < 265 && ai.random() < .25 * (ai.lv + 1)) return B.S;
      }
    }
    return 0;
  }

  function choose(S, me, ai, pilot) {
    if (ai.q.length) { const st = ai.q[0]; if (--st[1] <= 0) ai.q.shift(); return st[0]; }
    if (S.phase !== 'fight') return 0;
    const f = S.f[me], o = S.f[1 - me], lv = ai.lv, r = ai.random;
    const toward = o.x > f.x ? B.R : B.L, away = o.x > f.x ? B.L : B.R, dist = Math.abs(o.x - f.x);
    const react = [0.2, 0.5, 0.82][lv], aggro = [0.4, 0.62, 0.85][lv], rest = [14, 6, 1][lv];
    const q = function (list) { list.push([0, rest + ((r() * rest) | 0)]); ai.q = list; const st = ai.q[0]; if (--st[1] <= 0) ai.q.shift(); return st[0]; };
    if (!sim.neutral(f)) {
      if (f.mv === 'rex_sb' || f.mv === 'gas_riposte' || f.mv === 'kir_sb') return followUp(S, me, toward, dist, ai);
      if (f.mv === 'vip_sb' && f.hc === 1 && f.t === M.vip_sb.dur - 3 && dist < 150 && r() < aggro)
        return B.P;
      if (f.st === 'atk' && f.hc === 1 && r() < aggro * 0.5) {
        if (f.mv === 'jab') { ai.q = [[B.P, 2], [0, 3]]; return 0; }
        if (f.mv === 'jab2') { ai.q = f.mt >= 30 && r() < 0.5 ? [[B.S | (r() < 0.5 ? toward : B.D), 2], [0, 2]] : [[B.K, 2], [0, 2]]; return 0; }
      }
      return 0;
    }
    let threat = false, low = false, proj = false;
    const showingGrab = o.mv === 'tit_sb' && o.t >= 7 && o.t < M.tit_sb.grabAt;
    // The glove can't strike until it catches something.
    if (o.st === 'atk' && o.mv !== 'tit_sb' && o.mv !== 'gas_sb' && !(pilot && usesDelayedCheck(o.mv))) {
      const m = M[o.mv];
      if (dist < 250 || m.sup) { threat = true; low = m.hit?.[0].lv === 'l'; }
    }
    let reflect = false, incomingShots = 0, cover = 0;
    for (const p of S.pr) {
      // A Fire Mission capsule has no contact hit. Its fuse still deals damage.
      if (p.o === me || (p.hits === 0 && p.k !== 'capsule') || p.k === 'cloud') continue;
      const remaining = (f.x - p.x) * Math.sign(p.vx);
      const incoming = remaining > 0 && remaining < 150 + Math.abs(p.vx) * 9;
      if (!incoming && Math.abs(p.x - f.x) > p.w / 2 + 91) continue;
      const kind = sim.PK[p.k];
      if (p.k === 'pad' && p.t < 12) continue;
      if ((p.k === 'vent' || p.k === 'roar') && !p.h && lv && r() < react)
        return q([[B.U | toward, 3], [0, 15]]);
      if (incoming) {
        if (!kind.nocl && !kind.sup) reflect = true;
        incomingShots++;
        cover = Math.max(cover, Math.ceil(remaining / Math.abs(p.vx)));
      }
      threat = proj = true;
      if (kind.lv === 'l') low = true;
    }
    if (reflect && (CH[f.ch].id === 'bot' || CH[f.ch].id === 'wiz') && f.mt >= 30 && r() < react) return q([[away | B.S, 2], [0, 10]]);
    if (o.st === 'atk' && o.mv !== 'tit_sb' && o.mv !== 'gas_sb' && !proj && f.mt >= 30 && CH[f.ch].id === 'gas') {
      const m = M[o.mv], wait = m.hit?.[0].a[0] - o.t - 1;
      if (m.hit?.[0].lv !== 'l' && !m.sup && !m.armor && wait >= 4 && wait <= 8 && dist < 201 && r() < react) return away | B.S;
    }
    // Respond once to the open hands. A mistaken low guard loses to the grab.
    if (showingGrab && dist < sim.bodyContact(o, f) + 90 && !proj) {
      if (r() < react) return q([[B.U, 2], [0, 14], [B.K, 2]]);
      return q([[away | B.D, M.tit_sb.grabAt - o.t]]);
    }
    if (o.mv === 'vip_sb' && o.skill && !o.skill.short && !proj && dist < 250 && o.t < M.vip_sb.plant) {
      const response = vaultResponse(f, o, me, lv === 1 ? .4 : react, aggro, r, q);
      if (response !== undefined) return response;
    }
    if (o.mv === 'vip_sb' && o.t >= M.vip_sb.plant && o.t < M.vip_sb.hit[0].a[0] && !o.skill?.miss && dist < 220 && !proj) {
      const guard = r() < react ? away : toward;
      return q([[guard, M.vip_sb.hit[0].a[1] + 1 - o.t]]);
    }
    if (threat && r() < react) {
      // A visible volley takes longer to clear than a single projectile.
      if (incomingShots > 1) return q([[away | (low ? B.D : 0), Math.min(30, cover + 6)]]);
      if (proj && lv > 0 && r() < 0.3) return q([[B.U | toward, 3], [0, 14]]);
      return q([[away | (low ? B.D : 0), 9 + ((r() * 8) | 0)]]);
    }
    for (const p of S.pr) {
      if (p.k !== 'cloud') continue;
      const distance = Math.abs(p.x - f.x);
      const burst = sim.validCloudFuse(p) && p.igniter !== me && distance < p.w / 2 + 65;
      const cough = p.o !== me && distance < 90;
      if ((burst || cough) && r() < (burst ? react : 0.5)) {
        return q([[(p.x > f.x ? B.L : B.R), 12]]);
      }
    }
    if (f.mt >= 100 && dist < 430 && r() < 0.05 * (lv + 1)) return q([[B.X, 2], [0, 4]]);
    if (f.mt >= 30 && wantsSignature(S, me, dist) && (CH[f.ch].id !== 'rex' || lv !== 1 || o.st === 'walk') && r() < 0.04 * (lv + 1))
      return away | B.S;
    if (dist > 430) {
      if (f.mt >= M[CH[f.ch].mv.sn].cost && r() < 0.035 * (lv + 1)) return q([[B.S, 2], [0, 12]]);
      if (r() < 0.02) return q([[B.U | toward, 3], [0, 20]]);
      if (lv > 0 && r() < 0.2) return q([[toward, 2], [0, 2], [toward, 10]]); // dash in
      return q([[toward, 6 + ((r() * 10) | 0)]]);
    }
    if (dist > 150) {
      const x = r();
      if (f.mt >= 30 && x < 0.035 * (lv + 1)) return q([[B.S | toward, 2], [0, 8]]);
      if (x < 0.06 + 0.02 * lv) return q([[B.U | toward, 3], [0, 15], [B.K, 2], [0, 10]]);
      if (x < 0.13 && lv < 2) return q([[0, 12]]);
      if (x < 0.17) return q([[away, 10]]);
      if (f.mt >= M[CH[f.ch].mv.sn].cost && x < 0.2 + 0.02 * lv) return q([[B.S, 2], [0, 10]]);
      return q([[toward, 5 + ((r() * 8) | 0)]]);
    }
    if (r() > aggro) return r() < 0.5 ? q([[away, 12]]) : q([[0, 8]]);
    const y = r();
    if (y < 0.4) return q([[B.P, 2], [0, 2]]);
    if (y < 0.6) return q([[B.K, 2], [0, 6]]);
    if (y < 0.74) return q([[B.D, 2], [B.D | B.K, 2], [B.D, 4]]);
    if (y < 0.86 && f.mt >= 30) return q([[B.S | B.D, 2], [0, 6]]);
    if (y < 0.93) return q([[B.D, 2], [B.D | B.P, 2], [0, 3]]);
    return q([[B.U, 3], [0, 10], [B.P, 2], [0, 10]]);
  }

  FF.cpu = { create };
  if (headless) module.exports = FF.cpu;
})(typeof window !== 'undefined' ? window : globalThis);
