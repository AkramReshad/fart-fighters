// Measure a grounded fighter against a stationary Rex. Uses the built game's
// simulation and the same loaded controller and pixels as the draft preview.
function checkStrikes({ sim, anim }, ch) {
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
  function measure(actor, f, hit) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    anim.drawActor(ctx, actor, { x: f.x, y: f.y, face: f.f, pose: actor.pose, grounded: true });
    const [bx, by, bw, bh] = sim.hitBox(f, hit);
    // Count a pixel only if its center is inside the exact strike rectangle.
    const top = Math.ceil(by - .5), bottom = Math.ceil(by + bh - .5);
    const band = ctx.getImageData(0, top, canvas.width, bottom - top).data;
    const strip = f.f > 0 ? bx + bw - 18 : bx;
    let ink = 0, edge = 0;
    for (let pixel = 0; pixel < band.length / 4; pixel++) {
      if (band[4 * pixel + 3] < 160) continue;
      const x = pixel % canvas.width + .5;
      if (x >= strip && x < strip + 18) ink++;
      edge = Math.max(edge, (x - f.x) * f.f);
    }
    return { ink, edge: Math.round(edge) };
  }

  // Measure travel from a real whiff. Strict rectangle overlap makes the last
  // integer starting distance one less than the ceiling of the contact edge.
  for (const [name, input] of [['jab', sim.B.P], ['kick', sim.B.K]]) {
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
        let stopped, guard, count = 0, contact;
        if (actor.art) {
          actor.art.advance(actor, attacker, match);
          if (face === 1 && whiff) guard = measure(actor, attacker, hit).edge;
        }
        for (let tick = 0; tick <= move.dur + hit.hs; tick++) {
          match.ev.length = 0;
          sim.step(match, tick ? 0 : input, 0);
          if (attacker.st === 'idle') break;
          if (match.stop && contact === undefined) contact = attacker.t;
          if (!actor.art) continue;
          actor.art.advance(actor, attacker, match);
          const t = attacker.t;
          if (t < first || t > last) continue;
          if (stopped && stopped !== JSON.stringify(actor.pose)) throw Error(label + ' changed pose during hit stop');
          stopped = match.stop ? JSON.stringify(actor.pose) : null;
          const { ink, edge } = measure(actor, attacker, hit);
          if (ink < 45) throw Error(label + ' misses the outer strike window on tick ' + t + ' (' + ink + ' pixels)');
          if (face === 1 && whiff && t === first) {
            report.push('  Forward edge at strike height, guard ' + guard + ' → first active ' + edge);
          }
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
    ? 'PASS — both facings, boundary hits and misses, active pixels and hit stop'
    : 'Simulation only. Add &draft after packing a guard, jab and kick to check the drawings.');
  return report.join('\n');
}
