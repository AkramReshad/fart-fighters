// Compare the ink that the fight renderer actually draws at one pixel per
// game unit. World travel and the two-tick jump stretch are assessed separately
// by the motion checks.
const modelScales = ['height', 'mass', 'upper', 'middle'];
const faceWidth = 30, faceHeight = 31, faceMargin = 4, faceMotion = 3;

function sampleSmearFace(rgba, width, height, x, y, face, standingHeight) {
  const pixels = new Float32Array(faceWidth * faceHeight * 4);
  const unit = standingHeight / 120;
  for (let row = 0; row < faceHeight; row++) {
    for (let column = 0; column < faceWidth; column++) {
      // Include the hat and the back of the head. The striking limb is farther forward.
      const u = x + face * (column - 16) * unit - .5, v = y + (row - 19) * unit - .5;
      const left = Math.floor(u), top = Math.floor(v);
      if (left < 0 || left + 1 >= width || top < 0 || top + 1 >= height) continue;
      const target = (row * faceWidth + column) * 4;
      for (let dy = 0; dy <= 1; dy++) {
        for (let dx = 0; dx <= 1; dx++) {
          const source = ((top + dy) * width + left + dx) * 4;
          const alpha = (dx ? u - left : 1 - (u - left)) * (dy ? v - top : 1 - (v - top)) * rgba[source + 3] / 255;
          for (let channel = 0; channel < 3; channel++) pixels[target + channel] += (rgba[source + channel] / 255 - .18) * alpha;
          pixels[target + 3] += alpha;
        }
      }
    }
  }
  return pixels;
}

function faceDifference(a, b) {
  let best = Infinity;
  for (let dy = -faceMotion; dy <= faceMotion; dy++) {
    for (let dx = -faceMotion; dx <= faceMotion; dx++) {
      let total = 0, ink = 0;
      for (let y = faceMargin; y < faceHeight - faceMargin; y++) {
        for (let x = faceMargin; x < faceWidth - faceMargin; x++) {
          const i = (y * faceWidth + x) * 4, j = ((y + dy) * faceWidth + x + dx) * 4;
          if (a[i + 3] + b[j + 3] < .25) continue;
          for (let channel = 0; channel < 4; channel++) total += Math.abs(a[i + channel] - b[j + channel]);
          ink++;
        }
      }
      if (ink) best = Math.min(best, total / (ink * 4));
    }
  }
  return best;
}

function smearDiscontinuity(setup, smear, contact, height) {
  const outside = (a, b, c) => Math.max(0, Math.min(a, c) - b, b - Math.max(a, c));
  for (const part of ['head', 'hip']) {
    const x = part + 'X', y = part + 'Y';
    const overshoot = Math.hypot(outside(setup[x], smear[x], contact[x]), outside(setup[y], smear[y], contact[y]));
    if (overshoot > height * .065) return part + ' overshoot of ' + overshoot.toFixed(1) + ' units';
  }
  const a = setup.smearFace, b = smear.smearFace, c = contact.smearFace;
  if (!a || !b || !c) return null;
  const nearest = Math.min(faceDifference(b, a), faceDifference(b, c));
  // The body can advance to either intact pose. A transient redraw differs
  // from both faces more than the setup and contact faces differ from each other.
  if (nearest > .075 && nearest > faceDifference(a, c) + .025) {
    return 'face ink changed by ' + nearest.toFixed(2);
  }
  return null;
}

function modelProfile(ink, start, end, area) {
  const profile = [];
  const step = (end + 1 - start) / 12;
  for (let i = 0; i < 12; i++) {
    let sum = 0;
    const lo = start + i * step, hi = lo + step;
    for (let n = Math.floor(lo); n < Math.min(ink.length, Math.ceil(hi)); n++) {
      sum += ink[n] * Math.max(0, Math.min(n + 1, hi) - Math.max(n, lo));
    }
    profile.push(sum / area);
  }
  return profile;
}

function modelSilhouette(cells, stride, left, top, right, bottom, area) {
  const profile = [];
  const sx = (right + 1 - left) / 64, sy = (bottom + 1 - top) / 64;
  for (let by = 0; by < 8; by++) {
    const y0 = top / 8 + by * sy, y1 = y0 + sy;
    for (let bx = 0; bx < 8; bx++) {
      const x0 = left / 8 + bx * sx, x1 = x0 + sx;
      let ink = 0;
      for (let cy = Math.floor(y0); cy < Math.ceil(y1); cy++) {
        const h = Math.min(cy + 1, y1) - Math.max(cy, y0);
        for (let cx = Math.floor(x0); cx < Math.ceil(x1); cx++) {
          const w = Math.min(cx + 1, x1) - Math.max(cx, x0);
          ink += h * w * (cells[cy * stride + cx] || 0);
        }
      }
      profile.push(ink / area);
    }
  }
  return profile;
}

function measureModelRegions(rows, top, bottom, area, columns, cells, stride) {
  const height = bottom + 1 - top;
  function region(start, end) {
    let ink = 0;
    for (let y = top; y <= bottom; y++) {
      const overlap = Math.max(0, Math.min(top + end * height, y + 1) - Math.max(top + start * height, y));
      ink += overlap * rows[y];
    }
    return Math.sqrt(ink);
  }
  const profile = modelProfile(rows, top, bottom, area);
  const left = columns?.findIndex(Boolean), right = columns?.findLastIndex(Boolean);
  const horizontal = columns && modelProfile(columns, left, right, area);
  return {
    height,
    mass: Math.sqrt(area),
    upper: region(0, .20),
    middle: region(.20, .58),
    profile,
    horizontal,
    silhouette: cells && modelSilhouette(cells, stride, left, top, right, bottom, area)
  };
}

function modelReference(exposures) {
  const median = values => {
    const sorted = values.sort((a, b) => a - b);
    const middle = sorted.length >> 1;
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  };
  return Object.fromEntries(modelScales.map(metric =>
    [metric, median(exposures.map(row => row.model[metric]))]));
}

function oneCompleteCycle(exposures) {
  for (let period = 2; period * 2 <= exposures.length; period++) {
    if (exposures.every((row, i) => row.key === exposures[i % period].key)) {
      // Preserve the actual frame that restarts the cycle for diagnostics.
      return exposures.slice(0, period + 1);
    }
  }
  return exposures;
}

function modelChange(previous, next, scope, reference) {
  const { height, mass, upper, middle } = Object.fromEntries(modelScales.map(key =>
    [key, Math.log(next[key] / previous[key])]));
  const m = Math.abs(mass);
  const u = upper * Math.sign(mass);
  const c = middle * Math.sign(mass);
  const h = height * Math.sign(mass);
  let issue = null;
  if (scope === 'guard') {
    if (m > (reference ? .067 : .051) || (u > .075 && c > .075)) issue = 'guard volume changed';
  } else if (scope === 'walk') {
    if ((m > (reference ? .103 : .076) && Math.max(u, c) > .065) || (u > .13 && c > .095))
      issue = 'gait volume changed';
  } else {
    // The head and torso must move in the same direction as overall mass.
    // A fold, kick extension or separate limb smear changes silhouette
    // height and coverage even when the core of the drawing is on model.
    const distance = (a, b) => !a || !b ? 0 : a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0) / 2;
    const similar = distance(previous.profile, next.profile) <= .065 &&
      distance(previous.horizontal, next.horizontal) <= .10;
    const shape = distance(previous.silhouette, next.silhouette);
    const uniform = similar && shape <= .15 && h > .074 && m > .078 && u > .055 && c > .060 &&
      Math.max(m, u, c, h) - Math.min(m, u, c, h) < .054;
    // Holding the same pose height while folding a limb can expose more
    // chest ink. Require a much closer silhouette match in this case.
    const sameHeight = similar && shape <= .075 && Math.abs(height) < .052 && m > .105 &&
      u > .093 && c > .085 && Math.max(m, u, c) - Math.min(m, u, c) < .046;
    if (uniform || sameHeight) issue = 'head and torso scale changed';
  }
  const pct = log => Math.round(Math.expm1(log) * 100);
  return {
    mass: pct(m),
    upper: pct(Math.abs(upper)),
    middle: pct(Math.abs(middle)),
    issue: issue && issue + ' (ink scale ' + pct(mass) + '%, upper ' + pct(upper) +
      '%, middle ' + pct(middle) + '%, height ' + pct(height) + '%)'
  };
}

function inspectModelTakes(takes, guardContinuity) {
  let checks = 0;
  const failures = [], reported = new Set();
  const guardComparisons = new Set();
  const metrics = { exposures: 0, wrapEdges: 0, guardEdges: 0, smearChecks: 0,
    peakMass: 0, peakUpper: 0, peakMiddle: 0, peakGuardInk: 0 };
  const pose = row => row.drawing?.clip ? row.drawing.clip + ':' + row.drawing.number : row.label;
  const clip = row => row.drawing?.clip ?? row.pose?.clip;
  const identity = row => pose(row) + '/' + row.face + '/' + row.blue;
  const direction = row => row.face < 0 ? 'left' : 'right';
  const neutralGuards = new Set(takes.filter(take => take.scope === 'guard')
    .flatMap(take => take.rows.filter(row => row.state === 'idle' && row.guard).map(identity)));
  const isGuard = row => row.guardPhase || neutralGuards.has(identity(row));

  function report(take, a, b, issue) {
    const prefix = direction(b) + ' ' + pose(a) + ' → ' + pose(b);
    const key = take.move + '/' + prefix + '/' + issue;
    if (reported.has(key)) return;
    reported.add(key);
    failures.push({ move: take.move, pose: pose(b), tick: b.frame, issue: prefix + ': ' + issue });
  }

  function compare(take, a, b, scope, reference) {
    checks++;
    const value = modelChange(reference || a.model, b.model, scope, !!reference);
    metrics.peakMass = Math.max(metrics.peakMass, value.mass);
    metrics.peakUpper = Math.max(metrics.peakUpper, value.upper);
    metrics.peakMiddle = Math.max(metrics.peakMiddle, value.middle);
    // An articulated rise can change the area in every horizontal band at
    // once. Compare stable get-up silhouettes within the same drawing family;
    // the existing motion gate owns the change from a fall to a new stance.
    const rise = (a.state === 'getup' || b.state === 'getup') && clip(a) !== clip(b);
    if (value.issue && !rise) {
      report(take, a, b, value.issue + (reference ? ' relative to standing or cycle reference' : ''));
    }
  }

  function compareGuardInk(take, rows, referenceHeight) {
    const key = rows.map(identity).join(' ') + '/' + (referenceHeight ?? 'cycle');
    if (guardComparisons.has(key)) return;
    guardComparisons.add(key);
    const byTick = new Map(rows.map(row => [row.frame, row]));
    const samples = rows.map(row => ({ ...row.guard, face: row.face, tick: row.frame }));
    const result = guardContinuity.analyzeGuardContinuity(samples, { loop: false, referenceHeight });
    checks += result.transitions;
    metrics.guardEdges += result.transitions;
    metrics.peakGuardInk = Math.max(metrics.peakGuardInk, result.peak);
    for (const { fromTick, toTick, score, x, y } of result.failures) {
      report(take, byTick.get(fromTick), byTick.get(toTick),
        'local guard ink difference ' + score.toFixed(2) + ' at x ' + Math.round(x) + ', y ' + Math.round(y));
    }
  }

  for (const take of takes) {
    const { rows, scope } = take;
    const usable = row => row.model && !row.hidden && !row.pose?.smear;
    const held = row => scope === 'guard' ? row.state === 'idle' : scope === 'walk' && row.state === 'walk';
    const unique = new Map();
    for (const row of rows) if (usable(row) && held(row)) unique.set(identity(row), row);
    metrics.exposures += new Set(rows.filter(usable).map(identity)).size;
    const all = [...unique.values()];
    const reference = all.length ? modelReference(all) : null;
    const observedEdges = new Set();
    const observedAction = new Set();
    const start = rows.find(row => usable(row) && row.state === 'idle');
    if (start && (take.move === 'jab' || take.move === 'kick')) {
      for (let i = 1; i < rows.length - 1; i++) {
        const a = rows[i - 1], b = rows[i], c = rows[i + 1];
        if (!b.pose?.smear || !usable(a) || !usable(c) ||
            [a, b, c].some(row => row.frozen || row.hidden || row.move !== take.move || row.face !== b.face)) continue;
        checks++;
        metrics.smearChecks++;
        const issue = smearDiscontinuity(a, b, c, start.model.height);
        if (issue) report(take, a, b, 'pre-contact smear t' + b.tick + ' has ' + issue + ' before ' + pose(c));
      }
    }
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1], b = rows[i];
      if (!usable(a) || !usable(b) || b.frozen || identity(a) === identity(b)) continue;
      if (scope === 'stop' && b.state === 'walk') continue;
      const key = identity(a) + ' → ' + identity(b);
      if (observedEdges.has(key)) continue;
      observedEdges.add(key);
      const level = scope === 'guard' && held(a) && held(b) ? 'guard' :
        (scope === 'walk' && held(a) && held(b)) ? 'walk' : 'action';
      if (all.length > 1 && held(a) && identity(all[0]) === identity(b)) metrics.wrapEdges++;
      compare(take, a, b, level);
      if (guardContinuity && a.guard && b.guard && a.face === b.face && a.state !== b.state &&
        isGuard(a) && isGuard(b) && (a.state === 'idle' || b.state === 'idle')) {
        compareGuardInk(take, [a, b], a.state === 'idle' ? a.model.height : b.model.height);
      }
    }
    if (reference) {
      for (const row of all) compare(take, all[0], row, scope, reference);
    }
    if (scope === 'action' && start) {
      // Compare solid action poses with the same standing reference as the
      // entry, even if several individually small changes accumulated.
      for (const row of rows) {
        if (!usable(row) || row.state === 'idle' || observedAction.has(identity(row))) continue;
        observedAction.add(identity(row));
        compare(take, start, row, scope, start.model);
      }
    }
    if (scope !== 'guard' || !guardContinuity) continue;
    const samples = [];
    for (const row of rows) {
      if (!row.guard || !held(row) || !usable(row) || identity(row) === samples.at(-1)?.key) continue;
      samples.push({ ...row, key: identity(row) });
    }
    if (samples.length < 2) continue;
    compareGuardInk(take, oneCompleteCycle(samples));
  }
  return { checks, metrics, failures };
}

function measureModelContinuity(FF, ch, sample = motionSampler(FF, { model: true })) {
  const { sim } = FF, { B } = sim;
  const { id, walk, mv } = sim.CH[ch];
  const takes = [];
  if (!globalThis.FFGuardContinuity) throw Error('Missing guard continuity analyzer');
  for (const face of [1, -1]) {
    const forward = face > 0 ? B.R : B.L, back = face > 0 ? B.L : B.R;
    const run = (move, scope, steps, input, options) => takes.push({
      move, scope, rows: motionTake(FF, ch, sample, { face, gap: 600, steps, input, ...options })
    });
    for (const meter of [30, 75, 100]) run('guard', 'guard', 180, () => [0], { meter });
    run('walk_fwd', 'walk', 72, t => [t < 56 ? forward : 0], { gap: 780 });
    run('walk_back', 'walk', 72, t => [t < 56 ? back : 0], { gap: 400 });
    const stride = FF[id + 'Meta']?.strideLength || 52;
    const releasePhases = Math.ceil(stride / (walk * .6));
    for (const direction of [forward, back]) {
      for (let held = 1; held <= releasePhases; held++) {
        run('walk_stop', 'stop', held + 8, t => [t < held ? direction : 0]);
      }
    }
    run('crouch', 'action', 65, t => [t >= 12 && t < 48 ? B.D : 0]);
    run('dash', 'action', 42, t => [t === 5 || t === 10 ? forward : 0]);
    run('jump', 'action', 85, t => [t === 12 ? B.U : 0]);
    run('jab', 'action', 55, t => [t === 12 ? B.P : 0]);
    run('jab2', 'action', 82, t => [t === 10 || t === 16 ? B.P : t === 28 ? B.K : 0], { gap: 121 });
    run('kick', 'action', 63, t => [t === 12 ? B.K : 0]);
    for (const [move, button] of [['cp', B.P], ['sweep', B.K]]) {
      run(move, 'action', 74, t => [(t >= 5 && t < 56 ? B.D : 0) | (t === 12 ? button : 0)]);
    }
    for (const [move, button] of [['jp', B.P], ['jk', B.K]]) {
      run(move, 'action', 84, t => [t === 6 ? B.U : t === 23 ? button : 0]);
    }
    for (const [move, opponent, player] of [['hit', B.P, 0], ['hit', B.K, 0], ['block', B.K, back],
      ['block', B.D | B.K, back | B.D], ['knockdown', B.D | B.K, 0], ['throw', B.P | B.K, 0]]) {
      run(move, 'action', 138, t => [t < 20 ? player : 0, t === 10 ? opponent : 0], { gap: 106 });
    }
    for (const [slot, button] of Object.entries({ sn: B.S, ss: B.S | forward, sd: B.S | B.D, sb: B.S | back, sx: B.X })) {
      const move = sim.M[mv[slot]];
      run(slot, 'action', move.dur + 110, t => [t === 12 ? button : 0], { meter: move.cost });
    }
  }
  return { schemaVersion: 1, fighter: id, ...inspectModelTakes(takes, globalThis.FFGuardContinuity) };
}

if (typeof module !== 'undefined') module.exports = { measureModelRegions, inspectModelTakes, sampleSmearFace };
