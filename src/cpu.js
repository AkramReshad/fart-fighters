// ===== FART FIGHTERS — CPU input policy =====
(function (G) {
  const headless = typeof module === 'object' && module.exports;
  if (headless) require('./sim.js');
  const FF = G.FF, sim = FF.sim, { B, CH, M } = sim;
  const STRIKE_REACTION_TICKS = 6, REPEATED_KICK_GAP = 42;
  const BAIT_WAIT_TICKS = 10, BAIT_RANGE_MARGIN = 18;
  const usesDelayedCheck = move => move === 'kick' || move === 'sweep';
  const clampX = x => Math.max(sim.XL, Math.min(sim.XR, x));

  // Call once before each simulation step. The returned policy owns one match.
  function create(level, random = Math.random) {
    const ai = { q: [], lv: level, random };
    const observations = Array(STRIKE_REACTION_TICKS).fill(null);
    let inFight = false, cursor = 0, defending = false, reactInPlace, lastInput = 0;
    let lastKickTimer = Infinity, kickStreak = 0;
    let bait = null, lastBaitKick = Infinity;

    return function input(S, me) {
      const f = S.f[me], o = S.f[1 - me];
      if (level !== 1 || CH[f.ch].id !== 'rex') return choose(S, me, ai, false);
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
          bait = null;
          lastBaitKick = Infinity;
        }
        return 0;
      }
      inFight = true;
      if (S.stop > 0) return defending || bait ? lastInput : choose(S, me, ai, true);

      const seen = observations[cursor];
      observations[cursor] = o.st === 'atk' && usesDelayedCheck(o.mv) && !sim.airborne(o)
        ? { mv: o.mv, ch: o.ch, x: o.x, y: o.y, f: o.f, t: o.t, vx: o.vx }
        : null;
      cursor = (cursor + 1) % STRIKE_REACTION_TICKS;

      if (!seen || seen.t === 0) reactInPlace = undefined;
      if (seen?.mv === 'kick' && seen.t === 0) {
        // The round timer pauses during hitstop, just like the delayed observations.
        kickStreak = lastKickTimer - S.timer <= REPEATED_KICK_GAP ? kickStreak + 1 : 1;
        lastKickTimer = S.timer;
      }
      const toward = o.x > f.x ? B.R : B.L;
      const approachTicks = queuedApproach(ai.q, toward);
      const canAct = sim.neutral(f) && !sim.airborne(f) && f.bt <= 1;
      const reach = seen && canAct ? strikeReach(seen, f, toward, approachTicks) : null;

      const otherThreat = (o.st === 'atk' && !usesDelayedCheck(o.mv)) || seen?.mv === 'sweep';
      if (canAct && !defending && !otherThreat && !S.pr.length && !sim.airborne(o)) {
        const kickAge = seen?.mv === 'kick' ? seen.t + STRIKE_REACTION_TICKS : -1;
        const spacing = Math.abs(o.x - f.x);
        if (!bait && kickStreak >= 3 && lastBaitKick !== lastKickTimer && kickAge >= M.kick.dur - 1) {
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
      if (reach) {
        if (!sweep && defending && !reach.active && canPunish(seen, f, M.kick, B.K)) {
          defending = false;
          lastInput = B.K;
          return lastInput;
        }
        if (reach.holding && !defending && !approachTicks && reactInPlace === undefined) {
          const kickGuardChance = kickStreak >= 3 ? 0.85 : 0.65;
          reactInPlace = random() < (sweep ? 0.5 : kickGuardChance);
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
      lastInput = choose(S, me, ai, true);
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

  function whiffPunish(seen, fighter, toward) {
    if (canPunish(seen, fighter, M.kick, B.K)) return B.K;
    const rush = M[CH[fighter.ch].mv.ss];
    return fighter.mt >= rush.cost && canPunish(seen, fighter, rush, B.S) ? toward | B.S : 0;
  }

  function canPunish(seen, fighter, move, button) {
    if (fighter.pin & button) return false;
    const hit = move.hit[0], [startup, last] = hit.a;
    const kickAge = seen.t + STRIKE_REACTION_TICKS + 1;
    const firstContact = kickAge + startup;
    if (firstContact >= M.kick.dur) return false;

    const opponent = { ...seen };
    const counter = { ...fighter, f: seen.x > fighter.x ? 1 : -1, vx: 0 };
    for (let t = seen.t; t < firstContact; t++) advanceStrike(opponent, M.kick, t);
    for (let t = 0; t < startup; t++) advanceStrike(counter, move, t);
    for (let t = startup; t <= last && kickAge + t < M.kick.dur; t++) {
      if (boxesOverlap(sim.hitBox(counter, hit), sim.hurt(opponent))) return true;
      advanceStrike(counter, move, t);
      advanceStrike(opponent, M.kick, kickAge + t);
    }
    return false;
  }

  function choose(S, me, ai, pilot) {
    if (ai.q.length) { const st = ai.q[0]; if (--st[1] <= 0) ai.q.shift(); return st[0]; }
    if (S.phase !== 'fight') return 0;
    const f = S.f[me], o = S.f[1 - me], lv = ai.lv, r = ai.random;
    const toward = o.x > f.x ? B.R : B.L, away = o.x > f.x ? B.L : B.R, dist = Math.abs(o.x - f.x);
    const react = [0.2, 0.5, 0.82][lv], aggro = [0.4, 0.62, 0.85][lv], rest = [14, 6, 1][lv];
    const q = function (list) { list.push([0, rest + ((r() * rest) | 0)]); ai.q = list; const st = ai.q[0]; if (--st[1] <= 0) ai.q.shift(); return st[0]; };
    if (!sim.neutral(f)) {
      if (f.st === 'atk' && f.hc === 1 && r() < aggro * 0.5) {
        if (f.mv === 'jab') { ai.q = [[B.P, 2], [0, 3]]; return 0; }
        if (f.mv === 'jab2') { ai.q = f.mt >= 30 && r() < 0.5 ? [[B.S | (r() < 0.5 ? toward : B.D), 2], [0, 2]] : [[B.K, 2], [0, 2]]; return 0; }
      }
      return 0;
    }
    let threat = false, low = false, proj = false;
    if (o.st === 'atk' && !(pilot && usesDelayedCheck(o.mv))) { const m = M[o.mv]; if (dist < 250 || m.sup) { threat = true; low = !!(m.hit && m.hit[0].lv === 'l'); } }
    for (const p of S.pr) if (p.o !== me && p.k !== 'cloud' && p.k !== 'bomb' && Math.abs(p.x - f.x) < 150 + Math.abs(p.vx) * 9) { threat = true; proj = true; }
    if (proj && CH[f.ch].id === 'bot' && f.mt >= 30 && r() < react) return q([[away | B.S, 2], [0, 10]]);
    if (threat && r() < react) {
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
    const closeSpecial = ['hon', 'pep', 'bot'].includes(CH[f.ch].id);
    if (CH[f.ch].mv.sb && f.mt >= 30 && (closeSpecial ? dist < 210 : dist > 160) && r() < 0.04 * (lv + 1))
      return q([[away | B.S, 2], [0, 8]]);
    if (dist > 430) {
      if (f.mt >= 25 && r() < 0.035 * (lv + 1)) return q([[B.S, 2], [0, 12]]);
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
      if (f.mt >= 25 && x < 0.2 + 0.02 * lv) return q([[B.S, 2], [0, 10]]);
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
