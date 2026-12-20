// Ten rows include the arch of the far boot in a three-quarter stance.
// Ignore narrow patches such as loose laces or the tip of a cape.
const soleDepth = 10;
function soleCenters(rgba, width, left) {
  const soles = [];
  const height = rgba.length / (width * 4);
  let start = -1;
  for (let x = 0; x <= width; x++) {
    let ink = false;
    for (let y = 0; y < height && x < width; y++) {
      if (rgba[(y * width + x) * 4 + 3] >= 160) ink = true;
    }
    if (ink && start < 0) start = x;
    if (!ink && start >= 0) {
      if (x - start >= 8) soles.push(left + (x + start) / 2);
      start = -1;
    }
  }
  return soles;
}

// Draw actual steps with a fixed camera. A perfectly planted boot can still
// hide a jump in the body when the other boot takes the weight.
function checkFootwork({ sim, anim }, ch, capture) {
  const name = sim.CH[ch].name, { L, R } = sim.B;
  const canvas = document.createElement('canvas');
  canvas.width = sim.W; canvas.height = 380;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const results = [], failures = [];

  function measure(actor, f) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    anim.drawActor(ctx, actor, { x: f.x, y: 360, face: f.f, pose: actor.pose, grounded: true, noRibbon: true });
    // Use the center of the opaque silhouette, including clothing. The
    // drawing's pivot can move independently of the figure it contains.
    const left = Math.round(f.x) - 230, width = 460;
    const rgba = ctx.getImageData(left, 0, width, 360).data;
    let sumX = 0, sumY = 0, count = 0;
    for (let i = 3; i < rgba.length; i += 4) {
      if (rgba[i] < 160) continue;
      const pixel = i >> 2;
      sumX += pixel % width;
      sumY += Math.floor(pixel / width);
      count++;
    }
    const soles = soleCenters(rgba.subarray(-soleDepth * width * 4), width, left);
    const key = actor.art ? actor.pose.clip + ' ' + actor.pose.number : f.st + ' ' + f.t;
    if (!soles.length) throw Error(name + ' has no planted foot at ' + key);
    return { center: left + sumX / count, y: sumY / count, soles, key };
  }

  function checkRigStop() {
    const state = sim.newMatch(ch, ch, 1);
    state.phase = 'fight';
    const f = state.f[0], actor = anim.makeActor(ch);
    let last, hipY;
    // Resume midway through settling. Resetting the stride here yanks
    // both ankles out from under the fighter, most visibly on long boots.
    const { D, P } = sim.B;
    const inputs = [[0, 1], [R, 7], [0, 7], [L, 5], [D, 12], [L, 6],
      [D | P, 1], [D, sim.M.cp.dur + 2], [R, 7], [P, 5]];
    for (const [input, duration] of inputs) {
      for (let i = 0; i < duration; i++) {
        sim.step(state, input, 0);
        anim.advance(actor, f, state);
        measure(actor, f);
        const { hip, J } = actor;
        const ankles = [J.fa, J.ba].map(j => hip.x + j.x * sim.CH[ch].sc);
        if (ankles[0] <= ankles[1]) throw Error(name + ' crossed legs at frame ' + state.frame);
        if (last && ankles.every((x, k) => Math.abs(x - last[k]) > 2)) {
          throw Error(name + ' slid on both feet at frame ' + state.frame + ' in ' + f.st);
        }
        if (last && Math.abs(hip.y - hipY) > 16) {
          throw Error(name + ' snapped vertically at frame ' + state.frame + ' in ' + f.st);
        }
        last = ankles;
        hipY = hip.y;
      }
    }
  }
  if (!anim.makeActor(ch).art) checkRigStop();

  // The long walk below stops at only one point in the stride. Release
  // from different steps as well, including just before weight changes.
  function checkStops(side, input, label) {
    const samples = new Map();
    function sample(actor, f) {
      // Reuse a measured cel at the integer position used by cels.draw.
      // These trials keep facing, floor and palette fixed.
      const p = actor.pose, origin = Math.round(f.x + f.f * p.dx);
      const key = [p.clip, p.number, p.lift].join('/');
      if (!samples.has(key)) samples.set(key, { ...measure(actor, f), origin });
      const saved = samples.get(key), offset = origin - saved.origin;
      return { center: saved.center + offset, y: saved.y, soles: saved.soles.map(x => x + offset), key: saved.key };
    }

    let peak = 0, where, slip;
    for (let held = 1; held <= 32; held++) {
      const state = sim.newMatch(ch, ch, 1), actor = anim.makeActor(ch);
      state.phase = 'fight';
      actor.blue = side === 1;
      const f = state.f[side];
      let prev;
      for (let tick = 1; tick <= held + 11; tick++) {
        const bits = tick <= held ? input : 0;
        sim.step(state, side ? 0 : bits, side ? bits : 0);
        anim.advance(actor, f, state);
        if (tick < held) continue;
        const now = sample(actor, f);
        if (prev) {
          const step = shift(prev, now);
          const at = 'after holding ' + held + ' ticks, release +' + (tick - held) +
            ' (' + prev.key + ' to ' + now.key + ')';
          if (step > peak) { peak = step; where = at; }
          if (!slip && !planted(prev, now)) slip = at;
        }
        prev = now;
      }
    }
    const line = label + ' | largest stop shift ' + peak.toFixed(1) + ' ' + where;
    results.push(line);
    if (slip) failures.push(label + ' lost support ' + slip);
    if (peak > 16) failures.push(line);
  }

  function planted(prev, now) {
    return now.soles.some(x => prev.soles.some(p => Math.abs(p - x) <= 4));
  }

  function shift(prev, now) {
    return Math.hypot(now.center - prev.center, now.y - prev.y);
  }

  for (const side of [0, 1]) for (const input of [R, L]) {
    const state = sim.newMatch(ch, ch, 1);
    state.phase = 'fight';
    const f = state.f[side], actor = anim.makeActor(ch), start = f.x;
    actor.blue = side === 1;
    const forward = (input === R) === (side === 0);
    const label = (forward ? 'Advance' : 'Retreat') + ' facing ' + (side ? 'left' : 'right');
    let prev, peak = 0, worst, slip, frozen = 0, longest = 0, lifted = false;
    for (let tick = 0; tick < 78; tick++) {
      const bits = tick < 50 ? input : tick < 67 ? (input === R ? L : R) : 0;
      sim.step(state, side ? 0 : bits, side ? bits : 0);
      anim.advance(actor, f, state);
      const now = measure(actor, f);
      if (capture && tick < 50) capture(canvas, side, forward, f.x, start, tick, now);
      if (tick < 50 && now.soles.length === 1) lifted = true;
      if (prev) {
        const step = shift(prev, now);
        if (step > peak) {
          peak = step;
          worst = 'tick ' + tick + ' (' + prev.key + ' to ' + now.key + ')';
        }
        if (!slip && !planted(prev, now)) {
          slip = 'tick ' + tick + ' (' + prev.soles + ' to ' + now.soles + ')';
        }
        frozen = bits && Math.abs(now.center - prev.center) < .5 ? frozen + 1 : 0;
        longest = Math.max(longest, frozen);
      }
      prev = now;
    }
    const line = label + ' | largest shift ' + peak.toFixed(1) + ' at ' + worst +
      ' | longest pause ' + longest + ' ticks';
    results.push(line);
    if (!lifted) failures.push(label + ' never transferred to a single foot');
    if (slip) failures.push(label + ' lost the support foot at ' + slip);
    if (peak > 16 || longest > 4) failures.push(line);
    if (actor.art) checkStops(side, input, label);
  }
  if (failures.length) throw Error(name + '\n' + failures.join('\n'));
  return name + '\n' + results.join('\n') + '\nPASS — both facings, direction changes and stops';
}

// Hold the street still across all six drawings. Each ruler has the same
// origin, even as the root advances. Markers come from the measured pixels.
function footworkSheet(left) {
  const canvas = document.createElement('canvas');
  const w = 512, h = 408, columns = [0, 0];
  canvas.width = w * 6; canvas.height = h * 2;
  const ctx = canvas.getContext('2d');
  ctx.font = 'bold 21px monospace';
  function capture(frame, side, forward, x, start, tick, sample) {
    const row = forward ? 0 : 1, col = columns[row];
    if (side !== Number(left) || col >= 6 || Math.abs(x - start) < 20 * col) return;
    columns[row]++;
    const origin = w / 2 - Math.sign(x - start) * 50;
    const offset = origin - start;
    ctx.save();
    ctx.translate(w * col, h * row);
    ctx.beginPath(); ctx.rect(0, 0, w - 3, h - 3); ctx.clip();
    ctx.fillStyle = '#1a142a'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#302844';
    for (let i = origin % 20; i < w; i += 20) ctx.fillRect(i, 42, 1, 331);
    ctx.fillStyle = '#5c526f'; ctx.fillRect(0, 360, w, 2);
    ctx.fillRect(origin, 42, 1, 331);
    ctx.drawImage(frame, offset, 0);
    ctx.fillStyle = '#ded8ea';
    ctx.fillText((forward ? 'ADVANCE' : 'RETREAT') + '   TICK ' + tick, 16, 26);
    ctx.fillStyle = '#bbff33';
    for (const shoe of sample.soles) ctx.fillRect(Math.round(offset + shoe) - 6, 358, 13, 7);
    ctx.fillStyle = '#58d9ff';
    ctx.fillRect(Math.round(offset + sample.center) - 2, 370, 5, 22);
    ctx.restore();
  }
  return { canvas, capture };
}
