const SLOTS = ['sn', 'ss', 'sd', 'sb', 'sx'];

const TIMING = {
  sn: { duration: 44, release: 14, cost: 20 },
  ss: { duration: 45, release: 8, cost: 25 },
  sd: { duration: 62, release: 7, cost: 25 },
  sb: { duration: 60, release: 16, cost: 30 },
  sx: { duration: 105, release: 25, cost: 100 },
};

function velocity(degrees, speed) {
  const radians = degrees * Math.PI / 180;
  const stable = n => Math.round(n * 10000) / 10000;
  return { vx: stable(speed * Math.cos(radians)), vy: stable(speed * Math.sin(radians)) };
}

function createCombat(brief, outlets) {
  const { id, name, title, quote, gameplay } = brief;
  const { scale, walk, jv, pow, def, specials } = gameplay;
  const mv = Object.fromEntries(SLOTS.map(slot => [slot, `${id}_${slot}`]));
  const kinds = Object.fromEntries(['thread', 'undertow', 'splash', 'spillway'].map(kind => [kind, `${id}-${kind}`]));
  function origin(slot) {
    const point = outlets?.[slot];
    if (!Array.isArray(point) || point.length !== 2 || point.some(value => !Number.isFinite(value)) ||
        Math.abs(point[0]) > 220 || point[1] < 30 || point[1] > 250) {
      throw new Error(`Invalid release outlet for ${id}_${slot}`);
    }
    const [x, y] = point;
    return { x: x / scale, y: y / scale };
  }
  const anchors = Object.fromEntries(SLOTS.map(slot => [slot, origin(slot)]));
  function shot(slot, kind, speed, recoil = 0) {
    return {
      t: TIMING[slot].release, k: kinds[kind], ...anchors[slot],
      ...velocity(specials[slot].direction, speed), ...(recoil ? { recoil } : {}),
    };
  }
  const fighter = { id, name, title, sc: scale, walk, jv, pow, def, mv, quote };
  const moves = {
    [mv.sn]: { spawn: [shot('sn', 'thread', 19.5, 4)] },
    [mv.ss]: {
      vel: [[8, 16, null], [24, 3, null]], keep: 24,
      hit: [{ a: [11, 21], b: [43, 78, 113, 61], d: 12, st: 21, kb: 12, hs: 7 }],
    },
    [mv.sd]: {
      le: 18, vel: [[7, 3, -14], [21, 2, 11]],
      hit: [{ a: [9, 20], b: [24, 89, 104, 102], d: 10, st: 19, kb: 8, la: -12, hs: 7 }],
      landingBurst: { k: kinds.splash, x: 50, vx: 8 },
    },
    [mv.sb]: { vel: [[8, -11, null]], keep: 16, spawn: [shot('sb', 'undertow', 16)] },
    [mv.sx]: {
      origin: anchors.sx,
      spawn: [{ t: TIMING.sx.release, k: kinds.spillway, ...anchors.sx, vx: 0 }],
    },
  };
  for (const [index, slot] of SLOTS.entries()) {
    const { duration, release, cost } = TIMING[slot];
    Object.assign(moves[mv[slot]], {
      nm: specials[slot].name.toUpperCase(), dur: duration, cost,
      ...(slot === 'sx' ? { sup: 1 } : { sp: 1 }),
      jetOutlet: anchors[slot], ev: [{ t: release, k: 'draftJet', sz: [2, 3, 3, 2, 5][index] }],
    });
  }

  const projectiles = {
    [kinds.thread]: { w: 66, h: 34, life: 48, d: 9, st: 18, kb: 8, hs: 5, hits: 1 },
    [kinds.undertow]: { w: 80, h: 56, life: 45, d: 8, st: 17, kb: 4, hs: 5, hits: 2, cdm: 14, reverseAt: 22 },
    [kinds.splash]: { w: 108, h: 39, life: 14, d: 8, st: 16, kb: 6, hs: 5, hits: 1, lv: 'l', nocl: 1 },
    [kinds.spillway]: {
      w: 740, h: 122, life: 51, d: 6, st: 17, kb: 6, hits: 5, cdm: 8, hs: 5,
      nocl: 1, eat: 1, sup: 1, kd: 1, la: -10, ownerMove: mv.sx,
    },
  };
  for (const shape of Object.values(projectiles)) shape.draftJet = 1;
  return { fighter, moves, projectiles };
}

function simEdits(appendBefore) {
  return [
    appendBefore('          if (f.skill?.linked) event.linked = f.skill.linked;', `          if (e.k === 'draftJet') {
            Object.assign(event, {
              move: f.mv, mv: f.mv, t: t + 1, x: f.x, y: f.y, dir: f.f, grounded: !airborne(f),
            });
            if (m.jetOutlet) {
              event.originX = f.x + f.f * m.jetOutlet.x * C.sc;
              event.originY = f.y - m.jetOutlet.y * C.sc;
            }
          }
`),
    appendBefore('            if (m.land) m.land(S, f, o, i);', `            if (m.landingBurst) {
              const { k, x, vx } = m.landingBurst;
              const splash = addProj(S, i, k, f.x + f.f * x, GY - PK[k].h / 2, f.f * vx, 0);
              S.ev.push({ k: 'draftJet', i, move: f.mv, kind: k, ground: true, x: splash.x, y: splash.y, dir: f.f });
            }
`),
    appendBefore("      if (p.k === 'capsule') { flyCapsule(S, p); continue; }", '      if (p.t === d.reverseAt) p.vx *= -1.18;\n'),
    ["      if (p.k === 'beam' || p.k === 'squall' || p.k === 'torrent') {", `      if (d.ownerMove) {
        if (own.mv !== d.ownerMove) { p.life = 0; continue; }
        const origin = M[d.ownerMove].origin, scale = CH[own.ch].sc;
        p.w = Math.min(d.w, p.t * 74, p.life * 125);
        p.x = own.x + own.f * (origin.x * scale + p.w / 2);
        p.y = own.y - origin.y * scale;
        p.vx = own.f;
      } else if (p.k === 'beam' || p.k === 'squall' || p.k === 'torrent') {`],
    appendBefore('            p.hits--; p.cd = d.cdm || 0;', `            if (d.draftJet) S.ev.push({
              k: 'draftWaterHit', i: p.source ?? p.o, x: cx, y: cy,
              vx: p.vx, vy: p.vy, kind: p.k, blocked: r === 2,
            });
`),
    ["              S.ev.push({ k: 'puff', x: p.x, y: p.y, sz: d.big ? 3 : 2 });", "              if (!d.draftJet) S.ev.push({ k: 'puff', x: p.x, y: p.y, sz: d.big ? 3 : 2 });"],
  ];
}
function cpuEdits(id, appendBefore) {
  const candidate = JSON.stringify(id);
  return [
    appendBefore("      case 'rex':\n        return dist >= 123", `      case ${candidate}: return dist > 155 && dist < 420 && !sim.airborne(o);\n`),
    [
      '    if (f.mt >= 100 && dist < 430 && r() < 0.05 * (lv + 1)) return q([[B.X, 2], [0, 4]]);',
      `    const draftFighter = CH[f.ch].id === ${candidate};
    if (f.mt >= 100 && dist < (draftFighter ? 680 : 430) && r() < 0.05 * (lv + 1)) return q([[B.X, 2], [0, 4]]);
    if (draftFighter && o.y < sim.GY - 42 && dist > 90 && dist < 220 && f.mt >= M[CH[f.ch].mv.sd].cost && r() < react) {
      return q([[B.D | B.S, 2], [0, 8]]);
    }`,
    ],
  ];
}

function fxEdits(appendBefore) {
  return [
    appendBefore("      case 'burp':", `      case 'draftJet':
      case 'draftWaterHit':
        FF.draftEffects?.[CH[S.f[e.i].ch].id]?.event?.(e, S, actors);
        break;
`),
    appendBefore('        const A = actors[e.i], sz = e.sz;', `        const f = S.f[e.i];
        const draft = FF.draftEffects?.[CH[f.ch].id];
        if (draft && f.mv === 'dud') {
          draft.event({ k: 'draftJet', i: e.i, move: f.mv, mv: f.mv, t: f.t, x: f.x, y: f.y, dir: f.f }, S, actors);
          break;
        }
`),
    ["      if (f.mt >= 100 && fx.tick % 9 === 0 && f.st === 'idle')", "      if (f.mt >= 100 && fx.tick % 9 === 0 && f.st === 'idle' && !FF.draftEffects?.[CH[f.ch].id])"],
  ];
}

function runtimeEdits(id, appendBefore) {
  return {
    'src/sim.js': simEdits(appendBefore),
    'src/cpu.js': cpuEdits(id, appendBefore),
    'src/fx.js': fxEdits(appendBefore),
  };
}

module.exports = { SLOTS, TIMING, createCombat, runtimeEdits };
