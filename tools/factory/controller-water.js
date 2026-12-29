  const { id } = data;
  const { GY } = FF.sim;
  const INK = '#112648';
  const [DEEP, CYAN, FOAM] = data.colors ?? ['#1461ac', '#31cff5', '#f1fcff'];
  const BLUE = colorMix(DEEP, CYAN, .44);
  const ICE = colorMix(CYAN, FOAM, .57);
  const thread = id + '_sn';
  const streams = {
    [thread]: { from: 15, to: 24 },
    [id + '_ss']: { from: 9, to: 25, length: 161, width: 20 },
    [id + '_sd']: { from: 8, to: 21, length: 151, width: 21 },
    [id + '_sb']: { from: 17, to: 25, length: 97, width: 14 },
    [id + '_sx']: { from: 26, to: 77, length: 89, width: 23 },
    dud: { from: 8, to: 13, length: 23, width: 5 }
  };
  const charge = { [id + '_sn']: [10, 15], [id + '_sb']: [12, 17], [id + '_sx']: [14, 26] };
  const sprays = new WeakMap();
  const clip = n => Math.max(0, Math.min(1, n));
  const fract = n => n - Math.floor(n);
  const seed = n => fract(Math.sin(n * 71.31 + 14.7) * 43758.5453);

  function colorMix(a, b, weight) {
    const low = parseInt(a.slice(1), 16), high = parseInt(b.slice(1), 16);
    const rgb = [16, 8, 0].map(channel => {
      const from = (low >> channel) & 255, to = (high >> channel) & 255;
      return Math.round(from + (to - from) * weight);
    });
    return 'rgb(' + rgb.join(',') + ')';
  }

  function local(c, x, y, dx, dy) {
    c.save();
    c.translate(x, y);
    c.rotate(Math.atan2(dy, dx));
  }

  function bead(c, x, y, angle, r, aspect = 1.65) {
    if (r < .75) return;
    local(c, x, y, Math.cos(angle), Math.sin(angle));
    c.beginPath();
    c.moveTo(-r * aspect, 0);
    c.bezierCurveTo(-r * .25, -r * .34, -.16 * r, -r * .94, r * .51, -r * .82);
    c.bezierCurveTo(r * 1.56, -r * .64, r * 1.58, r * .62, r * .5, r * .78);
    c.bezierCurveTo(-r * .14, r * .91, -r * .51, r * .31, -r * aspect, 0);
    c.closePath();
    c.fillStyle = CYAN;
    c.fill();
    c.lineWidth = r > 3 ? 1.7 : 1.1;
    c.strokeStyle = INK;
    c.stroke();
    if (r > 2) {
      c.beginPath();
      c.moveTo(r * .18, -r * .38);
      c.quadraticCurveTo(r * .44, -r * .62, r * .72, -r * .33);
      c.strokeStyle = FOAM;
      c.lineWidth = Math.max(1.3, r * .22);
      c.lineCap = 'round';
      c.stroke();
    }
    c.restore();
  }

  function glint(c, x, y, size, spin = 0) {
    local(c, x, y, Math.cos(spin), Math.sin(spin));
    c.fillStyle = FOAM;
    c.beginPath();
    c.moveTo(-size, 0);
    c.lineTo(-size * .19, -size * .16);
    c.lineTo(0, -size * .70);
    c.lineTo(size * .19, -size * .16);
    c.lineTo(size, 0);
    c.lineTo(size * .19, size * .16);
    c.lineTo(0, size * .70);
    c.lineTo(-size * .19, size * .16);
    c.closePath();
    c.fill();
    c.restore();
  }

  function shape(c, samples, length, offset, roundTip) {
    const edge = (row, factor) => row.bend + row.r * factor;
    c.beginPath();
    c.moveTo(0, edge(samples[0], offset[0]));
    for (let i = 0; i < samples.length - 1; i++) {
      const a = samples[i], b = samples[i + 1];
      const y = edge(a, offset[0]);
      c.quadraticCurveTo(a.x, y, (a.x + b.x) / 2, (y + edge(b, offset[0])) / 2);
    }
    const tip = samples[samples.length - 1];
    if (roundTip) {
      const upper = edge(tip, offset[0]), lower = edge(tip, offset[1]);
      const cap = Math.min(15, (lower - upper) * .7);
      c.lineTo(length, upper);
      c.quadraticCurveTo(length + cap, upper, length + cap, (upper + lower) / 2);
      c.quadraticCurveTo(length + cap, lower, length, lower);
    } else {
      c.quadraticCurveTo(length, edge(tip, offset[0]), length + 2, tip.bend);
    }
    for (let i = samples.length - 1; i >= 1; i--) {
      const a = samples[i], b = samples[i - 1];
      const y = edge(a, offset[1]);
      c.quadraticCurveTo(a.x, y, (a.x + b.x) / 2, (y + edge(b, offset[1])) / 2);
    }
    c.quadraticCurveTo(0, edge(samples[0], offset[1]), 0, edge(samples[0], offset[1]));
    c.closePath();
  }

  // A sheet of turbulent water with a solid pressure core and thin traveling foam.
  function ribbon(c, length, radius, t, form) {
    if (length <= 2 || radius <= .65) return;
    const rows = Math.min(29, Math.max(8, Math.ceil(length / 19)));
    const samples = [];
    const strong = form === 'beam';
    const threaded = form === 'threadBurst' || form === 'threadShot';
    for (let i = 0; i <= rows; i++) {
      const u = i / rows;
      let growth = Math.min(.26 + u * 4.6, strong ? .86 + u * .29 : 1 - u * .32, .17 + (1 - u) * 8);
      if (form === 'shot') growth = Math.pow(Math.sin(u * Math.PI) ** .75, .9) * (.55 + u * .6);
      if (form === 'threadBurst') growth = Math.min(.32 + u * 3.7, 1.04 - u * .33);
      if (form === 'threadShot') growth = Math.min(.11 + u * 1.58, 1.14 - (u - .68) ** 2 * 1.24);
      let bend = radius * (Math.sin(u * 9 - t * .54) * .18 + Math.sin(u * 18 - t * .32) * .09) * u;
      if (threaded) bend += radius * (.41 * u * u - .43 * Math.sin(u * Math.PI));
      const ripple = 1 + .12 * Math.sin(u * 31 - t * 1.09) + .07 * Math.sin(u * 53 - t * .74);
      samples.push({ x: u * length, bend, r: Math.max(1, radius * growth * ripple) });
    }
    c.lineJoin = 'round';
    c.lineCap = 'round';
    shape(c, samples, length, [-1, .91], threaded);
    c.fillStyle = DEEP;
    c.fill();
    c.strokeStyle = INK;
    c.lineWidth = strong ? 4.8 : 3.1;
    c.stroke();
    shape(c, samples, length, [-.90, .34], threaded);
    c.fillStyle = BLUE;
    c.fill();
    shape(c, samples, length, [-.77, -.07], threaded);
    c.fillStyle = CYAN;
    c.fill();
    shape(c, samples, length, [-.53, -.29], threaded);
    c.fillStyle = ICE;
    c.fill();

    const at = (x, lane) => {
      const tile = Math.min(rows, x / length * rows);
      const a = samples[Math.floor(tile)], b = samples[Math.ceil(tile)];
      const fade = fract(tile);
      return (a.bend + a.r * lane) * (1 - fade) + (b.bend + b.r * lane) * fade;
    };
    const count = strong ? 11 : length > 65 ? 5 : 2;
    for (let i = 0; i < count; i++) {
      const start = fract(t * (strong ? .058 : .098) + i / count + seed(i) * .18);
      const x = 2 + start * (length - 6);
      const span = Math.min(length - x, (strong ? 53 : 21) * (.54 + seed(i + 9)));
      if (span < 3) continue;
      const lane = -.35 - seed(i + 2) * .27;
      const x1 = x + span * .58, x2 = x + span;
      c.beginPath();
      c.moveTo(x, at(x, lane));
      c.quadraticCurveTo(x1, at(x1, lane - .13), x2, at(x2, lane + .10));
      c.strokeStyle = i % 3 ? FOAM : ICE;
      c.lineWidth = Math.max(1.35, Math.min(3.8, radius * (strong ? .11 : .19)));
      c.stroke();
      if (strong && i % 2 === 0) {
        c.beginPath();
        c.moveTo(x, at(x, .59));
        c.quadraticCurveTo(x1, at(x1, .50), x2, at(x2, .45));
        c.strokeStyle = CYAN;
        c.lineWidth = 2.8;
        c.stroke();
      }
    }
    if (threaded) {
      for (let i = 0; i < 3; i++) {
        const x = length * (.17 + .61 * fract(t * .16 + i / 3));
        const curl = Math.min(length - x, 21 + radius * .58);
        const turn = x + curl * .57, tip = x + curl;
        c.beginPath();
        c.moveTo(x, at(x, -.67));
        c.bezierCurveTo(x + curl * .25, at(x, -.93), turn, at(turn, .81), tip, at(tip, .24));
        c.strokeStyle = i === 1 ? ICE : FOAM;
        c.lineWidth = Math.min(3.7, 1.4 + radius * .1);
        c.stroke();
      }
    } else if (length > 60 && radius > 8) {
      const u = .24 + fract(t * .048) * .48;
      glint(c, u * length, -radius * .48, Math.min(8, radius * .41), -.12);
    }
  }

  function breakUp(c, length, radius, t, form) {
    const count = form === 'beam' ? 19 : 7;
    for (let i = 0; i < count; i++) {
      const p = fract(t / (form === 'beam' ? 18 : 13) + i / count);
      const side = i % 2 ? 1 : -1;
      const root = length * (form === 'beam' ? .1 + .89 * seed(i + 44) : .48 + .40 * seed(i + 44));
      const x = root + p * (form === 'beam' ? 68 : 41) * (.58 + seed(i + 2) * .78);
      const y = side * (radius * (.54 + p) + p * (3 + 14 * seed(i))) + p * p * 9;
      const r = (1 - p * .8) * (2 + 3.7 * seed(i + 6)) * Math.min(1, radius / 9);
      bead(c, x, y, .22 * side + p * .17, r);
    }
    if (length < 48 || radius < 5) return;
    for (let i = 0; i < (form === 'beam' ? 6 : 4); i++) {
      const p = fract(t * .091 + i * .28);
      const side = i % 2 ? 1 : -1;
      const x = length * (.61 + seed(i + 73) * .35) + p * 31;
      const y = side * radius * (.63 + p * .86);
      const span = (1 - p * .77) * (13 + seed(i + 34) * 23);
      c.beginPath();
      c.moveTo(x, y);
      c.quadraticCurveTo(x + span * .53, y + side * radius * .26, x + span, y + side * radius * .41);
      c.strokeStyle = INK;
      c.lineWidth = 5.0 * (1 - p * .55);
      c.stroke();
      c.strokeStyle = i % 3 ? CYAN : ICE;
      c.lineWidth *= .55;
      c.stroke();
      bead(c, x + span + 8, y + side * radius * .56, side * .42, 2.7 * (1 - p * .7));
    }
  }

  function stream(c, actor, f, form) {
    const t = f.t;
    const power = Math.min(1, (t - form.from + 1) / 2, (form.to - t) / 4);
    if (power <= 0) return;
    const p = actor.butt, d = actor.buttDir;
    const growth = Math.min(1, .48 + (t - form.from) * .23);
    const max = Math.min(form.length * growth, d.y > .30 ? (GY - p.y + 3) / d.y : Infinity);
    if (max < 6) return;
    const tLocal = t - form.from;
    local(c, p.x - d.x * 2, p.y - d.y * 2, d.x, d.y);
    ribbon(c, max * (.74 + power * .26), form.width * power, tLocal, 'stream');
    breakUp(c, max * .87, form.width * power * .70, tLocal, 'stream');
    c.restore();
  }

  function behind(c, actor, f) {
    if (f.st !== 'atk' || f.mv === thread) return;
    const form = streams[f.mv];
    if (form) stream(c, actor, f, form);
  }

  function threadBurst(c, actor, tick) {
    const t = tick - streams[thread].from;
    const length = [56, 78, 100, 120, 128, 118, 93, 64, 35][t];
    const width = [15, 19, 22, 23, 22, 20, 17, 13, 8][t];
    const p = actor.butt, d = actor.buttDir;
    local(c, p.x - d.x * 3, p.y - d.y * 3, d.x, d.y);
    if (d.x < 0) c.scale(1, -1);
    ribbon(c, length, width, t, 'threadBurst');
    breakUp(c, length, width * .87, t, 'stream');

    // Water shears off the pressure core as the stream clears the seat.
    for (const side of [-1, 1]) {
      const reach = Math.min(length * .65, 25 + t * 2.5);
      const flare = width * (side > 0 ? 1.07 : .85);
      c.beginPath();
      c.moveTo(2, side * width * .15);
      c.quadraticCurveTo(reach * .47, side * flare, reach, side * flare * .82);
      c.strokeStyle = ICE;
      c.lineWidth = 2 + width * .09;
      c.stroke();
      bead(c, reach + 8 + t, side * flare * 1.15, side * .23, width * .22, 2);
    }
    c.restore();
  }

  function pressure(c, actor, f, start, end) {
    const { x, y } = actor.butt;
    const { x: dx, y: dy } = actor.buttDir;
    const strength = clip((f.t - start + 1) / Math.max(3, (end - start) * .72));
    local(c, x, y, dx, dy);
    for (let i = 0; i < 5; i++) {
      const p = fract((f.t - start) / 8 + i / 5);
      const side = i % 2 ? 1 : -1;
      bead(c, 3 + p * 15, side * p * 7, -side * .45, strength * (2.1 + (1 - p) * 2), 1.1);
    }
    if (f.t + 2 >= end) glint(c, 9, -2, 7 + strength * 3);
    c.restore();
  }

  function splashFan(c, x, y, dx, dy, t, power, floor) {
    if (t < 0 || t >= 22) return;
    const count = power > 1 ? 15 : 10;
    c.save();
    c.globalAlpha *= Math.min(1, (22 - t) / 7);
    for (let i = 0; i < count; i++) {
      const side = i % 2 ? -1 : 1;
      const age = t - i % 3;
      if (age < 0) continue;
      const along = 1.3 + seed(i + 91) * 5.6;
      const spread = side * (1.7 + seed(i + 131) * 5.2);
      const vx = floor ? side * (2 + along) * power : dx * along - dy * spread;
      const vy = floor ? -(3.4 + seed(i) * 5.4) * power : dy * along + dx * spread;
      const px = x + age * vx;
      const py = y + age * vy + age * age * .24;
      if (py > GY + 2) continue;
      const r = power * (2.1 + seed(i + 113) * 4.8) * (1 - age / 28);
      bead(c, px, py, Math.atan2(vy + age * .48, vx), r);
    }
    c.restore();
  }

  function event(e, s, actors) {
    const actor = actors[e.i];
    if (!actor || FF.sim.CH[actor.ch]?.id !== id) return;
    const form = streams[e.move];
    if (e.k === 'draftJet' && !form) return;
    const current = sprays.get(actor) ?? [];
    const live = current.filter(p => p.round === s.round && s.frame - p.frame < 22);
    const release = e.k === 'draftJet' && !e.ground && e.dir && e.mv ? actor.art.releaseOrigin(e) : null;
    const x = e.originX ?? release?.x ?? e.x ?? actor.butt.x;
    const y = e.originY ?? release?.y ?? e.y ?? actor.butt.y;
    const floor = e.ground || (e.kind === id + '-splash' || e.kind === 'splash') && y > GY - 78;
    const vx = e.vx ?? actor.buttDir.x, vy = e.vy ?? actor.buttDir.y;
    const mag = Math.hypot(vx, vy) || 1;
    live.push({ x, y: floor ? GY - 4 : y, dx: vx / mag, dy: vy / mag, round: s.round,
      frame: s.frame, power: e.k === 'draftJet' ? (e.move === thread ? 1.1 : .73) : e.blocked ? .85 : 1.27, floor });
    sprays.set(actor, live.slice(-10));
  }

  function foreground(c, actor, f) {
    for (const p of sprays.get(actor) ?? []) {
      if (p.round === actor.motion.round) splashFan(c, p.x, p.y, p.dx, p.dy, actor.motion.frame - p.frame, p.power, p.floor);
    }
    const jet = streams[thread];
    if (f.st === 'atk' && f.mv === thread && f.t >= jet.from && f.t < jet.to) {
      threadBurst(c, actor, f.t);
    }
    const window = charge[f.mv];
    if (f.st === 'atk' && window && f.t >= window[0] && f.t < window[1]) {
      pressure(c, actor, f, window[0], window[1]);
    }
  }

  function flying(c, p, turning) {
    const age = FF.cels.projectileAge(p);
    const speed = Math.hypot(p.vx, p.vy);
    const dx = speed ? p.vx / speed : 1, dy = speed ? p.vy / speed : 0;
    const stretch = Math.min(1, .68 + age * .09, .52 + p.life * .09);
    const tail = Math.min(turning ? 91 * stretch * .61 : 66, speed * age);
    const length = turning ? 91 * stretch : tail + (p.w ?? 66) * .52 * stretch;
    const radius = (turning ? 19 : 17) * Math.min(1, .74 + age / 9);
    local(c, p.x - dx * tail, p.y - dy * tail, dx, dy);
    if (!turning && dx < 0) c.scale(1, -1);
    ribbon(c, length, radius, age, turning ? 'shot' : 'threadShot');
    for (let i = 0; i < 5; i++) {
      const q = fract(age * .125 + i / 5);
      const side = i % 2 ? -1 : 1;
      const wake = turning ? 36 : 48;
      bead(c, -q * wake + (i % 3) * 8, side * q * (7 + radius * .36), side * .17,
        (3.8 - q * 2.5) * (turning ? 1.14 : 1.36));
    }
    c.restore();
    if (turning && age >= 19 && age <= 25) splashFan(c, p.x, p.y, -dx, -dy, age - 19, .86, false);
  }

  function pool(c, p) {
    const t = FF.cels.projectileAge(p);
    const x = p.x, y = GY + 1;
    const radius = p.w * .57;
    const height = Math.min(25, 3 + t * 3);
    c.save();
    c.globalAlpha *= Math.min(1, p.life / 5);
    c.fillStyle = DEEP;
    c.strokeStyle = INK;
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(x - radius, y);
    c.bezierCurveTo(x - radius * .80, y - height * .87, x - radius * .42, y - height * .36, x - radius * .26, y - height * .87);
    c.quadraticCurveTo(x - radius * .04, y - height * 1.42, x + radius * .18, y - height * .70);
    c.bezierCurveTo(x + radius * .54, y - height * .19, x + radius * .70, y - height * .70, x + radius, y);
    c.quadraticCurveTo(x, y + height * .63, x - radius, y);
    c.fill();
    c.stroke();
    c.beginPath();
    c.moveTo(x - radius * .92, y);
    c.quadraticCurveTo(x - radius * .31, y - height * .36, x - radius * .14, y - height * .69);
    c.quadraticCurveTo(x + radius * .16, y - height * .88, x + radius * .54, y - height * .16);
    c.quadraticCurveTo(x + radius * .44, y + height * .05, x + radius * .19, y - height * .10);
    c.quadraticCurveTo(x - radius * .26, y - height * .19, x - radius * .92, y);
    c.fillStyle = CYAN;
    c.fill();
    c.beginPath();
    c.moveTo(x - radius * .48, y - height * .43);
    c.quadraticCurveTo(x - radius * .24, y - height * .40, x - radius * .13, y - height * .58);
    c.strokeStyle = FOAM;
    c.lineWidth = 2.5;
    c.lineCap = 'round';
    c.stroke();
    c.restore();
    splashFan(c, x, GY - 4, 1, 0, t, 1.42, true);
  }

  function spillway(c, p, art, owner) {
    const t = FF.cels.projectileAge(p);
    const dir = Math.sign(p.vx) || 1;
    const from = owner?.mv === id + '_sx' && art?.releaseOrigin
      ? art.releaseOrigin({ x: owner.x, y: owner.y, dir, mv: owner.mv, t: owner.t })
      : { x: p.x - dir * p.w / 2, y: p.y };
    const dx = p.x + dir * p.w / 2 - from.x;
    const dy = p.y - from.y;
    const length = Math.max(5, Math.hypot(dx, dy));
    const width = p.h * .49 * Math.min(1, .38 + t * .15, .24 + p.life * .14);
    local(c, from.x, from.y, dx, dy);
    ribbon(c, length, width, t, 'beam');
    breakUp(c, length, width * .69, t, 'beam');
    c.restore();
  }

  FF.draftEffects ??= {};
  FF.draftEffects[id] = {
    behind, foreground, event,
    projectiles: {
      [id + '-thread']: (c, p) => flying(c, p, false),
      [id + '-undertow']: (c, p) => flying(c, p, true),
      [id + '-splash']: pool,
      [id + '-spillway']: spillway
    }
  };
