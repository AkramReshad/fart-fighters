// Measure the fighter in isolation at game scale. Cache the opaque silhouette
// of each drawing, then put it back at its rendered position for every tick.
function motionSampler({ sim, anim }, { model = false } = {}) {
  const canvas = document.createElement('canvas');
  const width = canvas.width = 768, height = canvas.height = 512;
  const cx = width / 2, floor = 448;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const cache = new Map();
  const guardDrawings = new WeakMap();
  const standingHeights = new Map();

  function comparableGuard(actor, drawing) {
    const meta = actor.art.meta;
    if (!meta || !drawing.poseId) return false;
    if (!guardDrawings.has(meta)) {
      const phases = new Set();
      for (const [move, track] of Object.entries(meta.moves)) {
        for (const exposure of track.timeline) {
          if (exposure.phase === 'guard') phases.add(move + ':' + exposure.pose);
        }
      }
      guardDrawings.set(meta, phases);
    }
    return guardDrawings.get(meta).has(drawing.poseMove + ':' + drawing.poseId);
  }

  // Only propulsion needs a continuous heading. A spinning blade can
  // reverse as it crosses the body. Ignore detached effects and faint tips.
  function plume(actor, f) {
    if (!actor.art.jet || !(sim.M[f.mv]?.ev?.some(e => e.jet || e.down) ||
        ['rex_sb', 'vip_sb', 'tit_toss'].includes(f.mv))) return;
    let effect;
    const art = {
      effect(c, clip, t, x, y, angle, size, width = size) {
        if (x !== actor.butt.x || y !== actor.butt.y || Math.abs(width) < .25 || c.globalAlpha < .2) return;
        const direction = angle + (width < 0 ? Math.PI : 0);
        effect = { clip, t, x, y, angle, size, width, direction, alpha: c.globalAlpha };
      }
    };
    actor.art.jet(ctx, { ...actor, art }, f);
    if (f.mv === 'vip_sb') actor.art.foreground(ctx, { ...actor, art }, f);
    return effect;
  }

  function silhouette(actor, face, drawing, guard, portrait) {
    const p = actor.pose;
    const key = [actor.ch, face, actor.blue, drawing.clip, drawing.number].join('/');
    const cached = cache.get(key);
    if (cached && (!guard || cached.guard) && (!portrait || cached.smearFace)) return cached;
    ctx.clearRect(0, 0, width, height);
    anim.drawActor(ctx, actor, { x: cx - face * p.dx, y: floor + p.lift, face, pose: p });
    const rgba = ctx.getImageData(0, 0, width, height).data;
    const edge = new Int16Array(height).fill(-cx);
    // Keep ink counts in 8 × 8 cells. Changes in limbs can cancel out in
    // the total area and center even though the outline jumps for a tick.
    const cells = new Uint8Array((width >> 3) * (height >> 3));
    const inkRows = model ? new Uint16Array(height) : null;
    const inkColumns = model ? new Uint16Array(width) : null;
    let area = 0, xSum = 0, ySum = 0, top = height, bottom = 0, clipped = false;
    for (let i = 3; i < rgba.length; i += 4) {
      if (rgba[i] < 160) continue;
      const xy = i >> 2, x = xy % width, y = Math.floor(xy / width);
      cells[(y >> 3) * (width >> 3) + (x >> 3)]++;
      if (inkRows) {
        inkRows[y]++;
        inkColumns[x]++;
      }
      if (!x || x === width - 1) clipped = true;
      area++;
      xSum += x;
      ySum += y;
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      edge[y] = Math.max(edge[y], (x - cx) * face);
    }
    if (!area || clipped || top === 0 || bottom === height - 1) throw Error('Empty or clipped drawing ' + key);
    const strip = rgba.subarray((floor - soleDepth) * width * 4, floor * width * 4);
    const image = { x: xSum / area + .5 - cx, y: ySum / area + .5 - floor, top: top - floor,
      bottom: bottom + 1 - floor, area, soles: soleCenters(strip, width, -cx), edge, cells };
    if (model) {
      image.model = measureModelRegions(inkRows, top, bottom, area, inkColumns, cells, width >> 3);
      image.guard = cached?.guard;
      image.smearFace = cached?.smearFace;
      if (guard) image.guard = { rgba, width, height, rootX: cx, rootY: floor };
      if (portrait) image.smearFace = sampleSmearFace(rgba, width, height, portrait.x, portrait.y, face, portrait.height);
    }
    cache.set(key, image);
    return image;
  }

  return (actor, f) => {
    const p = actor.pose, at = actor.presentation, face = at?.face ?? f.f;
    const drawing = actor.art.drawing(p);
    const guardPhase = model && comparableGuard(actor, drawing);
    const root = at?.x ?? f.x, rootY = at?.y ?? f.y;
    const hit = f.st === 'atk' && sim.M[f.mv].hit?.[0];
    const standingHeight = standingHeights.get(actor.ch);
    const portrait = model && standingHeight && hit && (f.mv === 'jab' || f.mv === 'kick') && f.t >= hit.a[0] - 2 && f.t <= hit.a[0] ? {
      x: cx + actor.head.x - f.x - face * p.dx, y: floor + actor.head.y - f.y + p.lift, height: standingHeight
    } : null;
    const image = silhouette(actor, face, drawing, model && (guardPhase || f.st === 'idle' && !f.mv), portrait);
    if (model && standingHeight === undefined && f.st === 'idle') standingHeights.set(actor.ch, image.model.height);
    const x = Math.round(root + face * p.dx), y = Math.round(rootY - p.lift);
    let edge;
    if (hit) {
      const [, by, , h] = sim.hitBox(f, hit);
      edge = -cx;
      for (let row = Math.ceil(by - y + floor - .5); row < by + h - y + floor - .5; row++) {
        // Use pixel centers like strike-check.js so mirroring preserves reach.
        if (row >= 0 && row < height) edge = Math.max(edge, image.edge[row] + (x + .5 - f.x) * face);
      }
    }
    return { label: p.clip + ' ' + p.number, pose: p, blue: actor.blue, x: image.x + x - root, y: image.y + y - rootY,
      headX: actor.head.x - root, headY: actor.head.y - rootY, top: image.top + y - rootY,
      bottom: image.bottom + y - rootY, soles: image.soles.map(s => x + s), area: image.area,
      cells: image.cells, root, rootY, edge, hidden: !!at?.hidden, face, plume: plume(actor, f),
      ...(model && { drawing, model: image.model, guard: image.guard, guardPhase, smearFace: image.smearFace,
        hipX: actor.hip.x - root, hipY: actor.hip.y - rootY }) };
  };
}

function outlineChange(a, b) {
  if (a.cells === b.cells) return 0;
  let pixels = 0;
  for (let i = 0; i < a.cells.length; i++) pixels += Math.abs(a.cells[i] - b.cells[i]);
  return pixels / (a.area + b.area);
}

// Real inputs drive the same simulation and animation controllers as a fight.
function motionTake({ sim, anim }, ch, sample, { face, gap, meter = 30, steps, input, hp = 100, rivalHp = 100, opponent = 'rex' }) {
  const state = sim.newMatch(ch, sim.CH.findIndex(c => c.id === opponent), 1), [f, rival] = state.f;
  state.phase = 'fight';
  f.x = (sim.W - face * gap) / 2;
  f.f = face;
  f.mt = meter;
  f.hp = hp;
  rival.hp = rivalHp;
  rival.x = sim.W - f.x;
  rival.f = -face;
  const actor = anim.makeActor(ch), frames = [];
  actor.blue = face < 0;
  function record(frozen) {
    anim.advance(actor, f, state);
    const row = sample(actor, f);
    row.outline = frames.length ? outlineChange(frames.at(-1), row) : 0;
    frames.push({ ...row, state: f.st, move: f.mv, tick: f.t, frame: state.frame, frozen });
  }
  record(false);
  for (let t = 0; t < steps; t++) {
    state.ev.length = 0;
    const frozen = state.stop > 0 && state.sf < 0;
    const [a, b = 0] = input(t, f);
    sim.step(state, a, b);
    record(frozen);
  }
  return frames;
}

function checkMotion(FF, ch, mode = 'all', onFailure) {
  const { anim, sim } = FF, { B } = sim;
  const name = sim.CH[ch].name;
  if (!anim.makeActor(ch).art?.ready) throw Error(name + ' needs packed drawings. Load the draft first.');
  const sample = motionSampler(FF, { model: mode === 'all' }), failures = new Map(), report = [];
  const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  const stageDistance = (a, b) => Math.hypot((b.x + b.root) - (a.x + a.root), (b.y + b.rootY) - (a.y + a.rootY));
  const ratio = (a, b) => Math.max(a, b) / Math.min(a, b);
  const height = -motionTake(FF, ch, sample, { face: 1, gap: 600, steps: 0 })[0].top;
  let modelFailures = [];
  let checks = 0, samples = 0, label, current;
  function check(ok, a, b, reason) {
    if (ok) return;
    const key = label + ' ' + b.label + ' ' + reason;
    if (failures.has(key)) return;
    if (!failures.size && onFailure) {
      const i = current.indexOf(b);
      onFailure(current.slice(Math.max(i - 1, 0), i + 2), b);
    }
    const from = a.label + ' t' + a.tick, to = b.label + ' t' + b.tick;
    failures.set(key, label + ' frame ' + b.frame + ' (' + from + ' → ' + to + '): ' + reason);
  }
  function run(action, face, options) {
    label = action + (face > 0 ? ' right' : ' left');
    const rows = motionTake(FF, ch, sample, { face, gap: 600, ...options });
    current = rows;
    checks++;
    samples += rows.length;
    for (const [i, b] of rows.entries()) {
      const a = rows[i - 1] || b;
      check([b.x, b.y, b.headX, b.headY, b.root].every(Number.isFinite), a, b, 'missing body or head position');
      // An airborne or cancelled move need not use its isolated preview pose.
      // Keep the hand or boot out for every active tick the player actually sees.
      if (!b.frozen && (normalMoves.includes(b.move) || b.move === 'rex_sb' || b.move === 'vip_sb')) {
        const hit = sim.M[b.move].hit[0];
        if (b.tick >= hit.a[0] && b.tick <= hit.a[1]) {
          const reach = (hit.b[0] + hit.b[2]) * sim.CH[ch].sc;
          check(b.edge >= reach - 12, a, b, b.move + ' ends ' + (reach - b.edge).toFixed(1) + ' units short of active reach');
        }
      }
      if (b.frozen) {
        check(!b.outline && stageDistance(a, b) === 0 && b.label === a.label && b.hidden === a.hidden &&
          b.face === a.face && a.headY === b.headY && a.headX === b.headX, a, b, 'moved during hit stop');
      }
    }
    return rows;
  }

  function strike(move, face) {
    const button = move === 'jab' ? B.P : B.K, jab = move === 'jab';
    const attack = sim.M[move], hit = attack.hit[0], [first, last] = hit.a;
    const reach = (hit.b[0] + hit.b[2]) * sim.CH[ch].sc;
    // The 600-unit gap guarantees a whiff. Include the extended return.
    const duration = attack.dur + (attack.whiffRecovery ?? 0);
    const rows = run(move, face, { steps: duration + 8, input: t => [t === 5 ? button : 0] });
    const keys = rows.filter(r => r.move === move);
    if (keys.length !== duration || rows.at(-1).state !== 'idle')
      throw Error(label + ' expected ' + duration + ' ticks then guard, saw ' + keys.length + ' then ' + rows.at(-1).state);
    const guard = rows[5], hitPose = keys[first], fold = keys[last + 1];
    const swing = keys[first - 1];
    const smear = swing.pose.smear ? swing : null;
    const setup = keys.slice(0, first).filter(row => row !== smear);
    const drive = setup.at(-1);
    for (const row of keys) {
      check(!row.pose.smear || row === smear, swing, row, 'smear outside the single pre-contact tick');
    }
    // The smear can overshoot the sharp contact. Check early extension on every
    // solid setup drawing, and judge recoil against the last bent-limb pose.
    for (const row of setup) {
      const extension = hitPose.edge - row.edge;
      check(extension >= reach * .1, row, hitPose, 'only ' + extension.toFixed(1) + ' units of extension on contact');
    }
    const delta = hitPose.edge - drive.edge;
    check(fold.edge < hitPose.edge - 5, keys[last], fold, 'stuck in extension after the active window');
    if (jab) {
      check(fold.edge >= drive.edge - reach * .16 && outlineChange(fold, guard) > .02,
        keys[last], fold, 'skipped the bent elbow on recoil');
      for (let t = last + 2; t < keys.length; t++) {
        check(keys[t].edge < hitPose.edge - 5, keys[t - 1], keys[t], 're-extended after recoil');
      }
    }
    const support = Math.min(...guard.soles.map(x => x * face));
    const planted = r => Math.min(...r.soles.map(x => Math.abs(x * face - support)));
    const peak = continuity(rows, jab ? .075 : .15, jab ? .13 : .19, 1.3, jab ? .32 : .55);
    performance(rows, move, jab ? 5 : 7, jab ? 4 : 7);
    for (let i = 6; i < rows.length; i++) {
      const a = rows[i - 1], b = rows[i];
      if (b.move !== move) continue;
      if (jab || b.tick <= last) check(Math.abs(b.bottom) <= 5, a, b, 'support foot left the floor');
      if (jab || b.tick <= last) check(planted(b) <= 5, a, b, 'rear boot slid ' + planted(b).toFixed(1) + ' units from guard');
      if (jab) {
        const front = r => Math.max(...r.soles.map(x => x * face));
        check(Math.abs(front(b) - front(guard)) <= 8, a, b, 'lead boot left its plant');
      }
    }
    if (face > 0) report.push(move + ' | contact +' + delta.toFixed(1) + ' | largest body shift ' + peak.toFixed(1));
  }

  // The active drawing can be held for impact. Count only consecutive
  // *different* visible silhouettes when measuring the approach and return.
  function performance(rows, action, minChanges, maxHold = Infinity) {
    const active = rows.filter(r => (r.move || r.state) === action && !r.frozen && !r.hidden);
    if (!active.length) throw Error(label + ' never entered ' + action);
    let changes = 0, held = 1;
    for (let i = 1; i < active.length; i++) {
      const b = active[i];
      if (b.outline > .005) { changes++; held = 1; }
      else if (++held === maxHold + 1) check(false, active[i - maxHold], b, 'unchanged drawing for ' + held + ' live ticks');
    }
    check(changes >= minChanges, active[0], active.at(-1), 'only ' + changes + ' visible changes in ' + action);
  }

  // Normalize by the standing silhouette. A crouch or spinning strike
  // moves much farther per drawing than a breath or a planted jab.
  function continuity(rows, body, head, size, outline = 1) {
    let peak = 0;
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1], b = rows[i];
      if (a.hidden || b.hidden || b.frozen) continue;
      const shift = distance(a, b), headShift = Math.hypot(b.headX - a.headX, b.headY - a.headY);
      peak = Math.max(peak, shift);
      check(shift <= height * body, a, b, 'body jumped ' + shift.toFixed(1) + ' units, limit ' + (height * body).toFixed(1));
      check(headShift <= height * head, a, b, 'head moved ' + headShift.toFixed(1) + ' units, limit ' + (height * head).toFixed(1));
      check(ratio(a.area, b.area) <= size, a, b, 'silhouette size ratio ' + ratio(a.area, b.area).toFixed(2));
      check(b.outline <= outline, a, b, 'outline changed ' + Math.round(b.outline * 100) + '% in one tick');
      if (a.plume && a.plume.clip === b.plume?.clip && a.move === b.move) {
        const turn = Math.acos(Math.cos(b.plume.direction - a.plume.direction));
        check(turn <= Math.PI / 3, a, b, 'plume turned ' + Math.round(turn * 180 / Math.PI) + '° in one tick');
      }
      const c = rows[i + 1];
      // A jump compresses and unfolds in two ticks. Count a flash only
      // when the fighter also returns to the same place on the stage.
      if (c && !c.hidden && !c.frozen) {
        const jumpedBack = shift > height * .075 && stageDistance(a, c) < shift * .15;
        const flashed = b.outline > .08 && outlineChange(a, c) < .01 && stageDistance(a, c) < 2;
        check(!jumpedBack && !flashed, a, b, 'one-tick pop before ' + c.label + ' t' + c.tick);
      }
    }
    return peak;
  }

  function idle(face) {
    for (const meter of [30, 50, 75, 100]) {
      const rows = run('guard at ' + meter, face, { meter, steps: 180, input: () => [0] });
      const peak = continuity(rows, .04, .07, 1.15, .18);
      // At full pressure some fighters hold their breath. Their hair,
      // scarf or hands should still move during three seconds of guard.
      performance(rows, 'idle', meter === 30 ? 8 : 2, meter === 30 ? 18 : 90);
      for (const row of rows) {
        check(Math.abs(row.bottom) <= 5 && row.soles.length >= 2 && rows[0].soles.every(x => row.soles.some(y => Math.abs(x - y) <= 6)),
          rows[0], row, 'boot left its plant in guard');
      }
      if (face > 0) report.push('guard ' + meter + ' | largest shift ' + peak.toFixed(1));
    }
  }

  function movement(face) {
    const forward = face > 0 ? B.R : B.L;
    const duck = run('crouch and rise twice', face, { steps: 75,
      input: t => [t % 35 >= 5 && t % 35 < 24 ? B.D : 0] });
    continuity(duck, .12, .23, 1.28);
    performance(duck, 'crouch', 2);
    check(duck[23].y - duck[0].y > height * .1, duck[0], duck[23], 'crouch stayed upright');
    check(outlineChange(duck[6], duck[41]) < .05, duck[40], duck[41], 'second crouch skipped the descent');
    check(distance(duck.at(-1), duck[0]) < height * .04, duck[23], duck.at(-1), 'did not settle in guard');
    const dash = run('dash and brake', face, { steps: 35, input: t => [t === 2 || t === 6 ? forward : 0] });
    performance(dash, 'dash', 3, 6);
    continuity(dash, .25, .30, 1.4);
    for (const cross of [false, true]) {
      const jump = run(cross ? 'crossover' : 'jump', face, {
        steps: 85, gap: cross ? 140 : 600, input: t => [(t === 4 ? B.U : 0) | (cross && t >= 4 && t < 59 ? forward : 0)]
      });
      performance(jump, 'jump', 3);
      continuity(jump, .21, .33, 1.4);
      const last = jump.at(-1);
      check(last.state === 'idle' && last.soles.length >= 2 && last.face === (cross ? -face : face),
        jump[0], last, 'failed to land, turn and settle');
    }
  }

  function normals(face) {
    const combo = run('jab → cross → kick', face, { steps: 82, gap: 121,
      input: t => [t === 10 || t === 16 ? B.P : t === 28 ? B.K : 0] });
    continuity(combo, .18, .24, 1.38);
    performance(combo, 'jab2', 2, 7);
    performance(combo, 'kick', 6, 7);
    for (const [move, button] of [['cp', B.P], ['sweep', B.K]]) {
      const low = run(move + ' holding Down', face, { steps: 74, input: t => [(t < 56 ? B.D : 0) | (t === 10 ? button : 0)] });
      continuity(low, .2, .32, 1.43);
      performance(low, move, 4, 7);
      const held = low[10];
      for (const b of low.slice(11 + sim.M[move].dur, 57)) {
        check(distance(held, b) < height * .095, held, b, 'stood up while Down was held');
      }
    }
    for (const [move, button] of [['jp', B.P], ['jk', B.K]]) {
      const air = run(move + ' and land', face, { steps: 78, input: t => [t === 2 ? B.U : t === 19 ? button : 0] });
      performance(air, move, 3, 12);
      continuity(air, .22, .32, 1.45);
    }
  }

  function reactions(face) {
    const back = face > 0 ? B.L : B.R;
    for (const [reaction, input, opponent] of [['hit', 0, B.P], ['block', back, B.P],
      ['sweep', 0, B.D | B.K], ['throw', 0, B.P | B.K]]) {
      const down = reaction === 'sweep' || reaction === 'throw';
      const rows = run(reaction + ' from Rex', face, { gap: 106, steps: down ? 138 : 55,
        input: t => [t < 20 ? input : 0, t === 0 ? opponent : 0] });
      if (down) {
        if (reaction === 'throw' && !rows.some(r => r.state === 'grabbed')) throw Error(label + ' did not connect');
        performance(rows, 'airhit', 1);
        performance(rows, 'getup', 3);
        continuity(rows, .26, .45, 1.85);
      } else {
        performance(rows, reaction, 2);
        continuity(rows, .16, .24, 1.35);
      }
      const last = rows.at(-1);
      check(last.state === 'idle' && distance(rows[0], last) < height * .075, rows[0], last, 'lost recovery to guard');
    }
  }

  function transitions(face) {
    const forward = face > 0 ? B.R : B.L, back = face > 0 ? B.L : B.R;
    const jab = run('walk into jab', face, { steps: 48, gap: 350,
      input: t => [t < 13 ? forward : t === 13 ? B.P : 0] });
    continuity(jab, .13, .19, 1.32);
    const low = run('low string', face, { steps: 75, gap: 119,
      input: t => [(t < 58 ? B.D : 0) | (t === 6 ? B.P : t === 12 ? B.K : 0)] });
    continuity(low, .21, .33, 1.52);
    performance(low, 'sweep', 4);
    const block = run('low block and rise', face, { steps: 80, gap: 105,
      input: t => [t < 52 ? back | B.D : 0, t === 4 ? B.D | B.K : 0] });
    continuity(block, .16, .26, 1.4);
    performance(block, 'block', 1);
    for (const row of block.slice(32, 53)) {
      check(row.y - block[0].y > height * .08, block[0], row, 'rose out of a low guard while holding Down');
    }
    const escape = run('throw escape', face, { steps: 42, gap: 106,
      input: t => [t === 9 ? B.K | B.P : 0, t === 0 ? B.K | B.P : 0] });
    // Pushing out of a clinch spreads both arms and separates the legs.
    continuity(escape, .2, .32, 1.6);
    performance(escape, 'hit', 1);
    const cut = run('interrupted special', face, { steps: 62, gap: 123,
      input: t => t === 5 ? [B.S, B.P] : [0] });
    continuity(cut, .2, .35, 1.52);
    performance(cut, 'hit', 2);
    const empty = run('empty tank', face, { steps: 55, meter: 0, input: t => [t === 5 ? B.S : 0] });
    continuity(empty, .18, .28, 1.4);
    performance(empty, 'dud', 3);
  }

  function finish(face) {
    for (const jump of [false, true]) {
      const ko = run(jump ? 'airborne knockout' : 'knockout', face, {
        gap: 151, steps: 200, hp: 1, input: t => [jump && t === 3 ? B.U : jump && t === 4 ? B.K : 0, t === 0 ? B.K : 0]
      });
      performance(ko, 'ko', 2);
      continuity(ko, .3, .52, 1.9);
      const last = ko.at(-1);
      // A raised knee or trailing hair can stand higher than the fallen head.
      check(last.state === 'ko' && last.y > -height * .32 && last.headY > -height * .45 &&
        Math.abs(last.bottom) < 10, ko[0], last, 'did not settle on the floor');
    }
    const win = run('finish into victory', face, { steps: 220, gap: 128, rivalHp: 1,
      input: t => [t === 3 ? B.K : 0] });
    performance(win, 'win', 2);
    continuity(win, .22, .35, 1.5);
  }

  function special(slot, face) {
    const move = sim.CH[ch].mv[slot], m = sim.M[move];
    const away = face > 0 ? B.L : B.R, toward = face > 0 ? B.R : B.L;
    const button = { sn: B.S, ss: B.S | toward, sb: B.S | away, sd: B.S | B.D, sx: B.X }[slot];
    for (const gap of [116, 820]) {
      const rows = run(m.nm + ' gap ' + gap, face, { gap, meter: Math.max(30, m.cost), steps: m.dur + 147,
        input: t => [t === 12 ? button : 0] });
      performance(rows, move, 4, slot === 'sx' ? 28 : 15);
      if (move === 'tit_sb' && gap === 116) performance(rows, 'tit_toss', 8, 8);
      if (move === 'tit_sb' || move === 'rex_sb') {
        // Check the propelling foot in stage space, before weight transfers.
        // Include both a point-blank clinch and a full step into empty space.
        const [start, end] = move === 'tit_sb' ? [7, 11] : [13, 16];
        const load = rows.filter(r => r.move === move && r.tick >= start && r.tick <= end);
        const rear = row => Math.min(...row.soles.map(x => x * face));
        check(load.length === end - start + 1, rows[0], rows.at(-1), 'missing push-off');
        for (const row of load) check(row.soles.length > 0, load[0], row, 'no planted shoe during push-off');
        for (const row of load.slice(1)) {
          const slip = Math.abs(rear(row) - rear(load[0]));
          check(slip <= 5, load[0], row, 'rear shoe slid ' + slip.toFixed(1) + ' units before takeoff');
        }
      }
      continuity(rows, .27, .43, 1.54);
      if (slot === 'sx') {
        // On release the super clock still reads zero. A generic attack
        // entry can accidentally restore the incoming pose for one frame.
        const i = rows.findIndex(r => r.move === move && r.tick === 1);
        if (i < 2) throw Error(label + ' did not leave the super freeze');
        const release = rows[i - 1];
        check(release.outline <= .02 || rows[i].outline <= .02 || outlineChange(rows[12], release) > .02,
          rows[i - 2], release, 'flashed back to guard at the end of the super freeze');
      }
      const last = rows.at(-1);
      check(last.state === 'idle' && !last.hidden && last.soles.length >= 2, rows[0], last, 'missing grounded recovery');
    }
    if (slot !== 'sb') return;
    function follow(label, gap, response, next, tick, action) {
      const rows = run(label, face, { gap, meter: 60, steps: 130,
        input: t => [t === 0 ? button : t === tick ? next : 0, t === 0 ? response : 0] });
      performance(rows, action, 5, 15);
      continuity(rows, .27, .43, 1.54);
    }
    if (move === 'rex_sb') {
      follow('Kickback to Cannon', 310, 0, B.S, 8, 'rex_sn');
      follow('Kickback to Rush', 310, 0, B.S | toward, 8, 'rex_ss');
    }
    if (move === 'gas_sb') follow('Riposte', 155, B.K, 0, 0, 'gas_riposte');
    if (move === 'kir_sb') follow('Early burst', 170, 0, B.S, 21, move);
    // The other player's animation must survive the lift and the side swap.
    const carried = run('Caught in Ring Toss', face, { gap: 106, steps: 147, opponent: 'tit',
      input: t => [0, t === 12 ? toward | B.S : 0] });
    performance(carried, 'grabbed', 5, 7);
    const apex = carried.reduce((top, row) => row.rootY < top.rootY ? row : top);
    check(apex.rootY + apex.headY < sim.GY - 342, carried[0], apex, 'head disappeared below the raised hands');
    const last = carried.at(-1);
    check(last.face === -face && last.state === 'idle' && last.soles.length >= 2,
      apex, last, 'did not wake facing Titan on the new side');
  }

  for (const face of [1, -1]) {
    if (['jab', 'basics', 'all'].includes(mode)) strike('jab', face);
    if (['kick', 'basics', 'all'].includes(mode)) strike('kick', face);
    if (['guard', 'all'].includes(mode)) idle(face);
    if (['movement', 'all'].includes(mode)) movement(face);
    if (['normals', 'all'].includes(mode)) normals(face);
    if (['reactions', 'all'].includes(mode)) reactions(face);
    if (['transitions', 'all'].includes(mode)) transitions(face);
    if (['finish', 'all'].includes(mode)) finish(face);
    for (const slot of ['sn', 'ss', 'sd', 'sb', 'sx']) if (['specials', slot, 'all'].includes(mode)) special(slot, face);
  }
  if (mode === 'all') {
    const model = measureModelContinuity(FF, ch, sample);
    report.push('model continuity | ' + model.checks + ' exposure comparisons');
    modelFailures = model.failures.map(({ move, pose, tick, issue }) => move + ' ' + pose + ' t' + tick + ' ' + issue);
  }
  if (!checks) throw Error('Unknown motion check ' + mode);
  if (modelFailures.length || failures.size) {
    throw Error(name + ' — ' + [...modelFailures, ...failures.values()].slice(0, 12).join('\n'));
  }
  if (mode === 'all' || mode === 'movement') report.push(checkFootwork(FF, ch));
  return 'PASS — ' + name + ' • ' + checks + ' sequences, ' + samples + ' samples\n' + report.join('\n');
}

// Replay the first bad transition around a fixed stage origin. Keep the
// real facing, pivot and displacement, including any loss of floor contact.
function motionStrip({ anim, sim }, ch, frames, fault) {
  const canvas = document.createElement('canvas'), actor = anim.makeActor(ch);
  const w = 512, h = 448;
  canvas.width = w * frames.length;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  for (const [i, row] of frames.entries()) {
    const x = w / 2 + row.root - fault.root, y = 385 + row.rootY - fault.rootY;
    ctx.save();
    ctx.translate(i * w, 0);
    ctx.beginPath(); ctx.rect(0, 0, w - 2, h); ctx.clip();
    ctx.fillStyle = '#191529'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#332843';
    for (let k = -12; k <= 12; k++) ctx.fillRect(w / 2 + k * 20, 42, 1, h);
    ctx.fillStyle = '#736483'; ctx.fillRect(0, 385 + sim.GY - fault.rootY, w, 2);
    ctx.fillStyle = row === fault ? '#ff906d' : '#ede6f9';
    ctx.font = 'bold 20px monospace';
    ctx.fillText('Frame ' + row.frame + '    ' + row.label + '    t' + row.tick, 14, 27);
    actor.blue = row.blue;
    if (row.hidden) {
      ctx.restore();
      continue;
    }
    const plume = row.plume;
    if (plume) {
      ctx.save();
      ctx.globalAlpha = plume.alpha;
      actor.art.effect(ctx, plume.clip, plume.t, x + plume.x - row.root, y + plume.y - row.rootY,
        plume.angle, plume.size, plume.width);
      ctx.restore();
    }
    anim.drawActor(ctx, actor, { x, y, face: row.face, pose: row.pose });
    ctx.fillStyle = '#84ddff';
    ctx.fillRect(Math.round(x + row.headX) - 3, Math.round(y + row.headY) - 3, 6, 6);
    ctx.fillRect(Math.round(x + row.x) - 2, Math.round(y + row.y) - 2, 4, 4);
    ctx.restore();
  }
  return canvas;
}
