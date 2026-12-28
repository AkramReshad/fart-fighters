// Keep the exposure sheet and its pixel check on the same move and clock.
const standingStrikes = [
  { name: 'jab', button: 'P', ticks: [0, 1, 3, 4, 8, 12] },
  { name: 'kick', button: 'K', ticks: [1, 5, 7, 8, 14, 21] }
];

// Measure a grounded fighter against a stationary Rex. Uses the built game's
// simulation and the same loaded controller and pixels as the draft preview.
function checkStrikes({ sim, anim }, ch, strikes = standingStrikes) {
  if (!strikes.length) throw Error('Use check, check=jab, check=kick or check=normals.');
  const rex = sim.CH.findIndex(f => f.id === 'rex');
  const canvas = document.createElement('canvas');
  canvas.width = sim.W; canvas.height = sim.H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const report = [sim.CH[ch].name + ' vs standing Rex — distances in stage units'];

  function start(gap, face) {
    const state = sim.newMatch(ch, rex, 1);
    state.phase = 'fight';
    const [f, other] = state.f;
    f.f = face; other.f = -face;
    f.x = (sim.W - gap * face) / 2;
    other.x = sim.W - f.x;
    return state;
  }

  // Measure the forward silhouette only at strike height. A cape or elbow
  // can also enter the box, so leave identification of the limb to the artist.
  function measure(actor, f, hit, trace) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    anim.drawActor(ctx, actor, { x: f.x, y: f.y, face: f.f, pose: actor.pose, grounded: true });
    const [bx, by, bw, bh] = sim.hitBox(f, hit);
    // Count a pixel only if its center is inside the exact strike rectangle.
    const top = Math.ceil(by - .5), bottom = Math.ceil(by + bh - .5);
    const strip = f.f > 0 ? bx + bw - 18 : bx;
    const left = trace ? 0 : Math.ceil(strip - .5);
    const right = trace ? canvas.width : Math.ceil(strip + 18 - .5);
    const width = right - left;
    const band = ctx.getImageData(left, top, width, bottom - top).data;
    let ink = 0, edge = 0;
    for (let pixel = 0; pixel < band.length / 4; pixel++) {
      if (band[4 * pixel + 3] < 160) continue;
      const x = left + pixel % width + .5;
      if (x >= strip && x < strip + 18) ink++;
      if (trace) edge = Math.max(edge, (x - f.x) * f.f);
    }
    return { ink, edge: Math.round(edge) };
  }

  // Measure travel from a real whiff. Strict rectangle overlap makes the last
  // integer starting distance one less than the ceiling of the contact edge.
  for (const { name, button, ticks } of strikes) {
    const input = sim.B[button];
    const move = sim.M[name], hit = move.hit[0], [first, last] = hit.a;
    const state = start(600, 1), [f, other] = state.f, origin = f.x;
    const [x, y, w, h] = sim.hitBox(f, hit);
    const reach = x + w - origin, half = sim.hurt(other)[2] / 2;
    let early, far = 0, travel;
    for (let t = 0; t <= last; t++) {
      sim.step(state, t ? 0 : input, 0);
      if (t < first) continue;
      far = Math.max(far, Math.ceil(f.x - origin + reach + half) - 1);
      if (t === first) { early = far; travel = f.x - origin; }
    }
    report.push(name + ' ticks ' + first + '–' + last + ' | reach ' + reach.toFixed(1) +
      ' | height ' + (f.y - y - h).toFixed(1) + '–' + (f.y - y).toFixed(1) +
      ' | travel ' + travel.toFixed(2) + ' to ' + (f.x - origin).toFixed(2) +
      '\n  First active hit at gap ' + early + ' | last hit ' + far + ' | first miss ' + (far + 1));
    for (const face of [1, -1]) {
      for (const gap of new Set([early, far, far + 1])) {
        const match = start(gap, face), [attacker, target] = match.f;
        const actor = anim.makeActor(ch), whiff = gap > far;
        const label = name + ' facing ' + face + ' gap ' + gap;
        let stopped, count = 0, contact;
        // Use the miss to see the body without hit stop or pushback.
        const trace = face === 1 && whiff, startX = attacker.x;
        function sample(label, edge) {
          const x = Math.round(actor.head.x - attacker.x);
          const y = Math.round(attacker.y - actor.head.y);
          const floor = ctx.getImageData(0, sim.GY - soleDepth, canvas.width, soleDepth);
          const soles = soleCenters(floor.data, floor.width, -startX).map(Math.round);
          report.push('  ' + label.padEnd(8) + 'edge ' + String(edge).padStart(3) +
            ' | head (' + x + ', ' + y + ') | soles from start ' + (soles.join(', ') || 'clear'));
        }
        if (actor.art) {
          actor.art.advance(actor, attacker, match);
          if (trace) sample('guard', measure(actor, attacker, hit, true).edge);
        }
        for (let tick = 0; tick <= move.dur + hit.hs; tick++) {
          match.ev.length = 0;
          sim.step(match, tick ? 0 : input, 0);
          if (attacker.st === 'idle') break;
          if (match.stop && contact === undefined) contact = attacker.t;
          if (!actor.art) continue;
          actor.art.advance(actor, attacker, match);
          const t = attacker.t;
          const active = t >= first && t <= last;
          const marked = trace && t > 0 && ticks.includes(t);
          if (!active && !marked) continue;
          const { ink, edge } = measure(actor, attacker, hit, marked);
          if (marked) sample('tick ' + t, edge);
          if (!active) continue;
          if (stopped && stopped !== JSON.stringify(actor.pose)) throw Error(label + ' changed pose during hit stop');
          stopped = match.stop ? JSON.stringify(actor.pose) : null;
          if (ink < 45) throw Error(label + ' misses the outer strike window on tick ' + t + ' (' + ink + ' pixels)');
          count++;
        }
        if ((target.hp < 100) === whiff) throw Error(label + ' unexpected combat outcome');
        if (!whiff && (contact === undefined || (gap === early && contact !== first))) {
          throw Error(label + ' missing or delayed hit stop');
        }
        if (actor.art && whiff && count !== last - first + 1) throw Error(label + ' missed active ticks');
      }
    }
  }
  report.push(anim.makeActor(ch).art
    ? 'PASS — ' + strikes.map(s => s.name).join(' and ') + ' in both facings, boundary hits and misses, active pixels and hit stop'
    : 'Simulation only. Add &draft after packing the selected moves to check the drawings.');
  return report.join('\n');
}

const normalMoves = ['jab', 'jab2', 'kick', 'cp', 'sweep', 'jp', 'jk'];

// Check the authored strike poses in isolation. Range and live travel are
// measured separately so an incomplete draft can still check one move.
function checkContactDrawings({ sim, anim }, ch, moves = normalMoves, shoes = []) {
  const canvas = document.createElement('canvas');
  canvas.width = 480; canvas.height = 400;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const state = sim.newMatch(ch, ch, 1);
  state.phase = 'fight';
  const f = state.f[0], actor = anim.makeActor(ch);
  const name = sim.CH[ch].name;
  if (!actor.art) throw Error('Load drawings for ' + name + ' before checking contact.');
  const misses = [];
  f.x = 240; f.y = 360;
  function render(pose) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    anim.drawActor(ctx, actor, { x: f.x, y: f.y, face: f.f, pose });
  }
  function ink(x, y, width, height) {
    const rgba = ctx.getImageData(x, y, width, height).data;
    let count = 0;
    for (let i = 3; i < rgba.length; i += 4) if (rgba[i] >= 160) count++;
    return count;
  }
  for (const face of [1, -1]) {
    f.f = face;
    actor.blue = face < 0;
    f.st = 'idle'; f.mv = null;
    for (const meter of [30, 50, 75, 100]) {
      f.mt = meter;
      // The root, facing, palette, meter and shoe windows are fixed here.
      // Reuse contact pixels only when the resolved drawing and transform match.
      const footprints = new Map();
      for (f.t = 0; shoes.length && f.t < 90; f.t++) {
        const pose = anim.targetPose(f, state);
        const drawing = actor.art.drawing?.(pose);
        const key = drawing?.rect && [drawing.clip, drawing.number, pose.dx, pose.lift].join('/');
        let counts = footprints.get(key);
        if (!counts) {
          render(pose);
          counts = shoes.map(([shoe, height = 0]) => ink(f.x + face * shoe - 8, f.y - height - 5, 16, 5));
          if (key) footprints.set(key, counts);
        }
        for (const [i, [shoe, height = 0]] of shoes.entries()) {
          if (counts[i] < 30) {
            throw Error(`${name} lost floor contact on tick ${f.t} (${pose.clip}/${pose.number}), gas ${meter}, ` +
              `facing ${face}, shoe at (${shoe}, ${height}): ${counts[i]}/30 opaque pixels`);
          }
        }
      }
    }
    f.mt = 30;
    f.st = 'atk';
    for (const move of moves) {
      f.mv = move;
      const hit = sim.M[move].hit[0];
      const [start, end] = hit.a;
      for (f.t = start; f.t <= end; f.t++) {
        render(anim.targetPose(f, state));
        // The actual fist or shoe must be in the outer end of the active box.
        const [x, y, w, h] = sim.hitBox(f, hit);
        const pixels = ink(face > 0 ? x + w - 18 : x, y, 18, h);
        if (pixels < 45) {
          misses.push(move + ' on tick ' + f.t + ', facing ' + face + ', ink ' + pixels);
          break;
        }
      }
    }
  }
  if (misses.length) throw Error(name + ' misses the outer strike window\n' + misses.join('\n'));
  return 'PASS — ' + name + ' contact drawings in both facings, every active tick\n' + moves.join('  ·  ');
}
