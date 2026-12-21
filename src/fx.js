// ===== FART FIGHTERS — particles, projectiles, HUD, announcer =====
(function () {
  const FF = window.FF, sim = FF.sim, CH = sim.CH, M = sim.M, GY = sim.GY, W = sim.W, H = sim.H;
  const DISPLAY = 'big', COMIC = 'big', INK = '#110011';
  const rnd = (a, b) => a + Math.random() * (b - a);
  const AU = () => FF.audio || { sfx() {}, fart() {}, say() {}, music() {} };
  const impacts = FF.impactFrames && FF.cels.register('impact', FF.impactFrames, { optional: true });

  // ---------- sprites: chunky hand-pixelled-looking puffs ----------
  const SPR = {};
  function puffSprite(pal, seed) { // pal = [outline, body, light, shade]
    const N = 24, cv = document.createElement('canvas'); cv.width = cv.height = N;
    const g = cv.getContext('2d'); let s = seed;
    const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    const cs = []; for (let i = 0; i < 6; i++) cs.push([12 + (r() - 0.5) * 9, 12 + (r() - 0.5) * 9, 4 + r() * 3.2]);
    const inside = (x, y) => { for (const c of cs) { const dx = x + 0.5 - c[0], dy = y + 0.5 - c[1]; if (dx * dx + dy * dy < c[2] * c[2]) return true; } return false; };
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      if (!inside(x, y)) continue;
      const edge = !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1);
      g.fillStyle = edge ? pal[0] : !inside(x - 3, y - 3) ? pal[2] : !inside(x + 2, y + 3) ? pal[3] : pal[1];
      g.fillRect(x, y, 1, 1);
    }
    return cv;
  }
  function glowSprite(cols) { // hard concentric discs, innermost last
    const N = 32, cv = document.createElement('canvas'); cv.width = cv.height = N; const g = cv.getContext('2d');
    for (let k = 0; k < cols.length; k++) { const rad = 15.5 * (1 - k / cols.length); g.fillStyle = cols[k];
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const dx = x - 15.5, dy = y - 15.5; if (dx * dx + dy * dy < rad * rad) { g.clearRect(x, y, 1, 1); g.fillRect(x, y, 1, 1); } } }
    return cv;
  }
  function initSprites() {
    if (SPR.ok) return; SPR.ok = 1;
    SPR.gas = [puffSprite(['#335511', '#88bb22', '#ccee44', '#668811'], 7), puffSprite(['#335511', '#99cc22', '#ddff66', '#669911'], 91),
      puffSprite(['#335511', '#aacc33', '#eeff88', '#779922'], 333), puffSprite(['#334400', '#778822', '#bbbb44', '#556611'], 1234)];
    SPR.dust = puffSprite(['#665544', '#bbaa99', '#eeddcc', '#998877'], 55);
    SPR.dark = puffSprite(['#112200', '#446611', '#779922', '#334400'], 77);
    SPR.glow = glowSprite(['rgba(119,187,34,0.4)', 'rgba(187,238,68,0.75)', '#ffffdd']);
    SPR.hot = glowSprite(['rgba(255,170,34,0.45)', 'rgba(255,221,85,0.8)', '#ffffff']);
  }
  const snap = (v) => Math.round(v / 3) * 3;
  const view = () => FF.view || { x0: 0, w: W + 3 }; // the visible strip in game units; wider than 1280 on wide screens

  // ---------- particle system ----------
  let parts = [];
  const fx = { shake: 0, flash: 0, banner: null, callout: [null, null], combo: [{ n: 0, t: 0 }, { n: 0, t: 0 }], ghp: [100, 100], tick: 0, superT: 0, superName: '', superI: 0 };

  function gas(x, y, dx, dy, n, o) {
    o = o || {};
    const sp = o.sp === undefined ? 4 : o.sp, sz = o.r || 22;
    for (let i = 0; i < n; i++) {
      const a = rnd(-0.6, 0.6), v = sp * rnd(0.3, 1.2), ca = Math.cos(a), sa = Math.sin(a);
      parts.push({ t: 'gas', s: o.dark ? SPR.dark : SPR.gas[(Math.random() * SPR.gas.length) | 0], x: x + rnd(-6, 6), y: y + rnd(-6, 6),
        vx: (dx * ca - dy * sa) * v + rnd(-0.5, 0.5), vy: (dx * sa + dy * ca) * v + rnd(-0.6, 0.3), r: sz * rnd(0.6, 1.2), gr: rnd(0.3, 0.8) * (o.grow || 1),
        life: 0, max: (o.life || 42) * rnd(0.7, 1.3), rot: rnd(0, 6), vr: rnd(-0.06, 0.06), a: o.a || 0.85 });
    }
  }
  function dust(x, y, n, sp) {
    for (let i = 0; i < n; i++) parts.push({ t: 'gas', s: SPR.dust, x: x + rnd(-10, 10), y: y - rnd(0, 6), vx: rnd(-1, 1) * (sp || 2.5), vy: rnd(-1.2, -0.1), r: rnd(10, 18), gr: 0.7,
      life: 0, max: rnd(18, 30), rot: rnd(0, 6), vr: 0.03, a: 0.5 });
  }
  function sparks(x, y, n, col, sp) {
    for (let i = 0; i < n; i++) { const a = rnd(0, 6.28), v = rnd(0.4, 1) * (sp || 12); parts.push({ t: 'spark', x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1, life: 0, max: rnd(8, 16), col: col }); }
  }
  function ring(x, y, r, gr, col, max, lw) { parts.push({ t: 'ring', x: x, y: y, r: r, gr: gr, col: col, life: 0, max: max || 14, lw: lw || 5 }); }
  function star(x, y, r, col) { parts.push({ t: 'star', x: x, y: y, r: r, life: 0, max: 7, rot: rnd(0, 6), col: col }); }
  const counterSpace = 282;
  function word(txt, x, y, size, col, behind = false, speaker, origin = x, replaces) {
    if (!txt) return;
    const k = size < 40 ? 1 : (size < 62 || txt.length > 10) ? 2 : 3;
    const label = { t: 'word', txt, x: Math.max(90, Math.min(W - 90, x)), y: Math.max(140, y), vy: -1.1,
      life: 0, max: 46 + size * .3, rot: rnd(-.22, .22), k, col: col || '#d8f24a', behind, speaker, origin };
    if (speaker != null) {
      // A linked finish replaces the first burst's caption. Keep each
      // fighter's speech separate from foreground reactions such as armor.
      let paired = false;
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        if (p.t !== 'word' || p.speaker !== speaker || p.behind !== behind) continue;
        if (p.txt === txt || p.txt === replaces || paired) parts.splice(i, 1);
        else if (behind) {
          // Keep the two newest words per fighter. A fresh double burst
          // from Hiccup retires the previous pair in the same tick.
          paired = true;
          p.k = label.k = 1;
          p.rot *= .5;
          p.y = 184;
          label.y = 240;
        }
      }
      const other = parts.find(p => p.speaker === 1 - speaker && p.behind === behind);
      if (other) {
        // Reserve space at peak scale. Split only intersecting words, in
        // stage order, and keep the placement after the first word fades.
        const reserve = behind ? counterSpace : 0;
        const width = Math.max(FF.font.width(txt, label.k), FF.font.width(other.txt, other.k)) * 1.2 + 36;
        const inset = Math.min(W / 2, reserve + width / 2);
        const center = p => Math.max(inset, Math.min(W - inset, p.x));
        if (other.side || Math.abs(center(label) - center(other)) < width) {
          other.side ||= other.origin < origin ? -1 : 1;
          label.side = -other.side;
          if (width > W / 2 - reserve) other.k = label.k = 1;
        }
      }
    }
    parts.push(label);
  }

  function updateParts() {
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i]; p.life++;
      if (p.life >= p.max) { parts.splice(i, 1); continue; }
      if (p.t === 'gas') { p.x += p.vx; p.y += p.vy; p.vx *= 0.93; p.vy = p.vy * 0.93 - 0.035; p.r += p.gr; p.rot += p.vr; }
      else if (p.t === 'spark') { p.x += p.vx; p.y += p.vy; p.vx *= 0.9; p.vy = p.vy * 0.9 + 0.5; }
      else if (p.t === 'ring') p.r += p.gr;
      else if (p.t === 'word') { p.y += p.vy; p.vy *= 0.95; }
    }
    if (parts.length > 900) parts.splice(0, parts.length - 900);
  }
  function drawParts(c, layer) {
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i], u = p.life / p.max;
      if (layer && (layer === 'back') !== (p.t === 'gas' || !!p.flat)) continue;
      if (p.t === 'gas') {
        // pixel smoke doesn't fade: it puffs up, then shrinks away
        const k = u < 0.12 ? 0.4 + u / 0.12 * 0.6 : u > 0.62 ? Math.max(0, 1 - (u - 0.62) / 0.38) : 1, r = p.r * k;
        if (r < 3) continue;
        c.globalAlpha = p.a < 0.5 ? p.a * 1.6 : 1;
        c.drawImage(p.s, snap(p.x - r), snap(p.y - r), snap(r * 2), snap(r * 2));
      } else if (p.t === 'contact') {
        // A one-tick flash opens into a hollow burst while the body holds.
        const key = p.life < 2 ? 0 : p.life < 5 ? 1 : p.life < 8 ? 2 : 3;
        c.globalAlpha = key === 3 ? .8 : 1;
        impacts.effect(c, 'contact', (p.row + key) * 2, p.x, p.y, p.rot, p.size, p.size * p.dir);
      } else if (p.t === 'spark') {
        c.globalAlpha = 1; c.fillStyle = u > 0.6 ? '#ff8811' : p.col;
        c.fillRect(snap(p.x) - 3, snap(p.y) - 3, 6, 6); c.fillRect(snap(p.x - p.vx * 1.2), snap(p.y - p.vy * 1.2), 3, 3);
      } else if (p.t === 'ring') {
        c.globalAlpha = u > 0.7 ? 0.6 : 1; c.strokeStyle = p.col; c.lineWidth = Math.max(3, p.lw * (1 - u) + 2); c.beginPath(); c.ellipse(p.x, p.y, p.r, p.r * (p.flat || 1), 0, 0, 7); c.stroke();
      } else if (p.t === 'star') {
        c.globalAlpha = 1; c.save(); c.translate(snap(p.x), snap(p.y)); c.rotate(p.rot);
        const r = p.r * (0.6 + u * 0.7);
        for (let pass = 0; pass < 2; pass++) { const rr0 = pass ? r * 0.62 : r; c.fillStyle = pass ? '#ffffff' : p.col; c.beginPath();
          for (let k2 = 0; k2 < 16; k2++) { const a = k2 * Math.PI / 8, rr = k2 % 2 ? rr0 * 0.36 : rr0; c.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); } c.closePath(); c.fill(); }
        c.restore();
      }
    }
    c.globalAlpha = 1;
  }
  function drawWords(c, pan = 0, behind = false) {
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]; if (p.t !== 'word' || p.behind !== behind) continue;
      const u = p.life / p.max, pop = p.life < 5 ? 0.6 + p.life / 5 * 0.6 : p.life < 9 ? 1.2 - (p.life - 5) / 4 * 0.2 : 1;
      if (u > 0.85 && (p.life & 1)) continue; // blink out
      const k = p.k, reserve = behind ? counterSpace : 0;
      const edge = FF.font.width(p.txt, k) * pop / 2 + 18;
      const inset = Math.min(W / 2, edge + reserve);
      const x = p.side ? W / 2 - pan + p.side * (W / 2 - reserve) / 2
        : Math.max(inset - pan, Math.min(W - inset - pan, p.x));
      c.save(); c.translate(snap(x), snap(p.y)); c.rotate(p.rot); c.scale(pop, pop);
      FF.font.draw(c, p.txt, 3 * k, 3 * k + 10 * k, k, INK, INK, 'center');
      FF.font.draw(c, p.txt, 0, 10 * k, k, p.col === '#d8f24a' ? ['#ffffcc', '#eeff66', '#ccee33', '#aacc22'] : p.col, '#113300', 'center');
      c.restore();
    }
  }

  // ---------- sim events → sights and sounds ----------
  const FART_N = [3, 7, 13, 20, 30, 40, 70];
  function onEvent(e, S, actors) {
    const au = AU();
    switch (e.k) {
      case 'burp':
      case 'fart': {
        const A = actors[e.i], sz = e.sz;
        let x, y, dx, dy;
        if (e.k === 'burp') {
          const f = S.f[e.i];
          dx = f.f; dy = 0.15; x = A.head.x + dx * 31 * CH[f.ch].sc; y = A.head.y + 14;
        } else if (e.dir) {
          const origin = FF.anim.releaseOrigin(A, e, S);
          x = origin.x; y = origin.y; dx = e.dir; dy = 0;
        } else if (e.at) { x = e.x; y = e.y; dx = 0; dy = -0.4; }
        else { x = A.butt.x; y = A.butt.y; if (e.down) { dx = 0; dy = 1; } else { dx = A.buttDir.x; dy = A.buttDir.y * 0.4; } }
        // A painted ground burst already marks the landing point. Keep the
        // center clear so the seated impact reads through both waves.
        if (A.art && sz) {
          if (!e.at) sparks(x, y, 5 + sz, '#efff8e', 7);
        } else {
          gas(x, y, dx, dy, FART_N[sz], { sp: 3 + sz * 1.6, r: 14 + sz * 5, life: 30 + sz * 6 });
          if (sz >= 3) ring(x, y, 10, 5 + sz, 'rgba(210,240,90,0.9)', 16, 6);
        }
        if (sz >= 3) fx.shake = Math.max(fx.shake, sz * 2.2);
        if (e.down) dust(x, GY, 8, 5);
        if (actors.some(actor => actor.art)) {
          const rising = S.f[e.i].vy < 0;
          const offset = e.down || rising ? (x < W / 2 ? 360 : -360) : dx * (sz > 3 ? 225 : 102);
          const compact = sz === 0 || (rising && e.w?.length > 9);
          const labelX = rising && compact ? (x < W / 2 ? W - 210 : 210) : x + offset;
          const labelY = sz === 0 ? 270 : rising ? 186 : 222;
          const setup = M[e.linked]?.ev?.[0]?.w;
          word(e.w, labelX, labelY, compact ? 26 : 48, sz === 0 ? '#c9c9a8' : '#d8f24a', true, e.i, S.f[e.i].x, setup);
        } else word(e.w, x + dx * 40 + rnd(-20, 20), y - 50 - sz * 6, 26 + sz * 9, sz === 0 ? '#c9c9a8' : '#d8f24a');
        au.fart(sz, { fighter: CH[S.f[e.i].ch].id, jet: e.jet, down: e.down, burp: e.k === 'burp' });
        break;
      }
      case 'pressure': au.sfx('pressure', { pan: 0.6 * (2 * S.f[e.i].x / W - 1) }); break;
      case 'parry':
        star(e.x, e.y, 49, '#fffce1');
        sparks(e.x, e.y, 11, '#ffdc5e', 10);
        ring(e.x, e.y, 12, 6, '#ffeeb6', 10, 4);
        au.sfx('armor'); break;
      case 'airburst':
        ring(e.x, e.y, e.r * .5, 5, '#fff57c', 12, 7);
        star(e.x, e.y, e.r, '#fbffd0');
        gas(e.x, e.y, 0, 0, 16, { sp: 7, r: 20, life: 16 });
        sparks(e.x, e.y, 14, '#deff45', 11);
        fx.shake = Math.max(fx.shake, 7); au.sfx('boom'); break;
      case 'hit': {
        const p = e.p;
        // An ambush alternates visible sides while its simulated attacker
        // stays put. Only the super's own impact follows the painted limb.
        const impact = e.sup && e.v != null ? actors?.[1 - e.v]?.presentation?.impact : null;
        const { x, y, dir } = impact || e;
        const size = e.blk ? .8 : .7 + Math.min(22, p) * .022;
        if (impacts?.ready) {
          parts.push({ t: 'contact', x, y, dir, row: e.blk ? 4 : 0, size,
            rot: rnd(-.16, .16), life: 0, max: 11 });
        } else star(x, y, size * 42, e.blk ? '#88cfff' : '#ffca44');
        if (e.blk) { sparks(x, y, 4, '#cfe9ff', 8); au.sfx('block'); fx.shake = Math.max(fx.shake, 2); break; }
        sparks(x, y, 4 + Math.min(8, p), '#ffd75a', 9 + p * 0.5);
        if (e.sp) gas(x, y, 0, -0.5, 6, { sp: 6, r: 14, life: 20 });
        fx.shake = Math.max(fx.shake, 3 + p * 0.45);
        if (e.sup && p >= 12) fx.flash = 0.5;
        au.sfx('hit', { p: p });
        if (e.n >= 2) { const a = 1 - e.v; fx.combo[a].n = e.n; fx.combo[a].t = 80; }
        break;
      }
      case 'armor': star(e.x, e.y, 40, '#ffb24a'); au.sfx('armor'); word('NO SELL!', e.x, e.y - 90, 34, '#ffb24a', false, e.i); break;
      case 'cough': gas(e.x, e.y, 0, -1, 3, { sp: 1.5, r: 12, life: 24 }); au.sfx('cough'); if (Math.random() < 0.5) word(['*cough*', 'EWW!', 'UGH!', '*gag*'][(Math.random() * 4) | 0], e.x, e.y - 40, 26, '#e9f2c0'); break;
      case 'cloudIgnite':
        sparks(e.x, e.y, 9, '#ffcf78', 5); au.sfx('fuse'); break;
      case 'cloudDisperse':
        gas(e.x, e.y, e.dir, -0.1, 20, { sp: 8, r: 16, life: 20 });
        ring(e.x, e.y, 18, 7, 'rgba(215,235,255,0.9)', 13, 4);
        au.sfx('swing', { heavy: 1 }); break;
      case 'cloudBurst':
        star(e.x, e.y, e.h / 2, '#fff2aa'); sparks(e.x, e.y, 22, '#ff9e48', 10);
        ring(e.x, e.y, e.w / 2, 3, 'rgba(255,170,60,0.9)', 14, 7);
        fx.shake = Math.max(fx.shake, 8); au.sfx('boom'); break;
      case 'puff': gas(e.x, e.y, 0, -0.3, 3 * e.sz, { sp: 5, r: 10 + e.sz * 3, life: 21 }); ring(e.x, e.y, 6, 5, 'rgba(210,240,90,0.8)', 12, 4); au.sfx('puff'); break;
      case 'boom': gas(e.x, e.y, 0, -1, e.small ? 14 : 22, { sp: e.small ? 6 : 9, r: e.small ? 22 : 30 }); ring(e.x, e.y, 10, e.small ? 7 : 11, 'rgba(230,250,120,0.9)', 16, 7);
        star(e.x, e.y, e.small ? 40 : 70, '#f4ffc0'); dust(e.x, GY, 6, 5); fx.shake = Math.max(fx.shake, e.small ? 5 : 9); au.sfx('boom', { small: e.small }); if (!e.small) au.fart(2); break;
      case 'slam':
        dust(e.x, GY, 18, 9);
        parts.push({ t: 'ring', x: e.x, y: GY, r: 20, gr: 16, col: 'rgba(255,255,255,0.8)',
          life: 0, max: 16, lw: 7, flat: .15 });
        fx.shake = Math.max(fx.shake, 8 + e.sz * 4); au.sfx('slam');
        break;
      case 'grab': ring(e.x, e.y, 18, 3, 'rgba(255,224,140,0.9)', 10, 4); au.sfx('block'); break;
      case 'throwEscape':
        star(e.x, e.y, 40, '#bfe3ff'); sparks(e.x, e.y, 8, '#cfe9ff', 9);
        word('ESCAPE!', e.x, e.y - 201, 34, '#bfe3ff'); au.sfx('armor'); break;
      case 'dash': dust(e.x - e.d * 20, GY, 6, 4); au.sfx('swing', { heavy: 1 }); break;
      case 'thud': dust(e.x, GY, 9, 4); fx.shake = Math.max(fx.shake, 4); au.sfx('thud'); break;
      case 'land': dust(e.x, GY, 4, 2.5); au.sfx('land'); break;
      case 'jump': dust(e.x, GY, 3, 2); au.sfx('jump'); break;
      case 'swing': au.sfx('swing', { heavy: e.heavy }); break;
      case 'special': fx.callout[e.i] = { txt: e.nm, t: 70 }; au.sfx('special'); break;
      case 'super': fx.superT = 36; fx.superName = e.nm; fx.superI = e.i; fx.callout[e.i] = { txt: e.nm, t: 110 }; fx.flash = 0.6; au.sfx('super'); au.say(e.nm.toLowerCase(), { interrupt: false }); break;
      case 'round': banner(e.fin ? 'FINAL ROUND' : 'ROUND ' + e.n, '', 66, 'gold'); au.sfx('round'); au.say(e.fin ? 'Final round' : 'Round ' + e.n); break;
      case 'fight': banner('FIGHT!', '', 44, 'fire'); au.sfx('fight'); au.say('Fight!'); break;
      case 'ko': banner(e.how === 'time' ? 'TIME UP' : e.w < 0 ? 'DOUBLE K.O.' : 'K.O.', e.how === 'time' ? '' : 'TOTAL STINK-OUT', 100, 'ko'); fx.flash = 0.9; fx.shake = 16; au.sfx('ko'); au.say(e.how === 'time' ? 'Time up' : 'K. O.'); break;
      case 'result': {
        if (e.w < 0) { banner('DRAW', 'NOBODY SMELLS LIKE A WINNER', 120, 'gold'); break; }
        const nm = CH[S.f[e.w].ch].name;
        banner(nm + ' WINS', e.perfect ? 'FLAWLESS VICTORY — NOT A WHIFF TAKEN' : '', 130, 'gold'); au.sfx('win'); au.say(nm.toLowerCase() + ' wins' + (e.perfect ? '. Flawless victory.' : ''));
        break;
      }
    }
  }
  function banner(txt, sub, max, style) { fx.banner = { txt: txt, sub: sub, t: 0, max: max, style: style }; }

  // continuous emissions (jets, charge-ups, trails)
  const TRAIL = { rex_ss: [8, 26, 2], rex_sd: [6, 24, 2], vip_ss: [6, 24, 2], vip_sd: [6, 34, 1], kir_ss: [6, 24, 2], kir_sd: [8, 17, 3], kir_sx: [10, 78, 2], tit_ss: [12, 30, 1], rex_sx: [8, 30, 1],
    rex_sn: [10, 20, 1], tit_sn: [12, 24, 1] };
  // A reflection changes who can deal damage but keeps the original artwork.
  function projectileArt(S, p) {
    const source = p.source === 0 || p.source === 1 ? p.source : p.o;
    const art = FF.cels.get(CH[S.f[source].ch].id);
    return art?.ready && typeof art.projectiles?.[p.k] === 'function' ? art : null;
  }
  function update(S, actors) {
    fx.tick++;
    initSprites();
    updateParts();
    if (fx.shake > 0.3) fx.shake *= 0.86; else fx.shake = 0;
    if (fx.flash > 0.02) fx.flash *= 0.84; else fx.flash = 0;
    if (fx.superT > 0) fx.superT--;
    if (fx.banner && ++fx.banner.t > fx.banner.max) fx.banner = null;
    if (!S) return;
    for (let i = 0; i < 2; i++) {
      const f = S.f[i], A = actors[i];
      if (fx.callout[i] && --fx.callout[i].t <= 0) fx.callout[i] = null;
      if (fx.combo[i].t > 0) fx.combo[i].t--;
      fx.ghp[i] += (f.hp - fx.ghp[i]) * (f.hp < fx.ghp[i] ? 0.045 : 1);
      if (S.stop > 0 && S.sf < 0) continue;
      if (f.st === 'atk') {
        const move = M[f.mv].base || f.mv, tr = TRAIL[move];
        if (CH[f.ch].id === 'rex' && tr && f.t >= tr[0] && f.t <= tr[1]) {
          if (f.mv === 'rex_sx' || f.mv === 'rex_sn') {
            if (fx.tick % 3 === 0) gas(A.butt.x, A.butt.y, f.f, 0, 1, { sp: 1.6, r: 8, life: 13, grow: .1 });
          } else if (fx.tick % 2 === 0) {
            const down = f.mv === 'rex_sd';
            gas(A.butt.x - f.f * (down ? 32 : 110), down ? GY - 12 : A.butt.y, down ? 0 : -f.f, 0, 1, { sp: 3, r: 15, life: 22 });
          }
        } else if (!A.art && tr && f.t >= tr[0] && f.t <= tr[1] && A.butt) {
          gas(A.butt.x, A.butt.y, A.buttDir.x, A.buttDir.y + 0.2, tr[2], { sp: 5, r: 16, life: 26 });
          if (move === 'kir_sd' || move === 'rex_sd' || move === 'kir_sx') gas(A.butt.x, A.butt.y, 0, 1, 2, { sp: 7, r: 18, life: 24 });
        }
      }
      if (f.mt >= 100 && fx.tick % 9 === 0 && A.butt && (!A.art || f.st === 'idle')) gas(A.butt.x, A.butt.y, rnd(-0.3, 0.3), -1, 1, { sp: 1.8, r: 9, life: 22, grow: 0.3 });
    }
    // projectile trails
    for (let n = 0; n < S.pr.length; n++) {
      const p = S.pr[n];
      if (projectileArt(S, p)) {
        if (p.k === 'beam') fx.shake = Math.max(fx.shake, 4);
        if (p.k === 'nuke') {
          fx.shake = Math.max(fx.shake, 14);
          if (p.t === 2) fx.flash = 1;
        }
        continue;
      }
      if ((p.k === 'ball' || p.k === 'fog') && fx.tick % 2 === 0) gas(p.x - p.vx * 2, p.y + rnd(-10, 10), -Math.sign(p.vx), 0, 1, { sp: 2, r: p.k === 'fog' ? 30 : 18, life: 26, dark: p.k === 'fog' && Math.random() < 0.5 });
      else if (p.k === 'shot') { if (fx.tick % 2 === 0) gas(p.x - p.vx, p.y + rnd(-p.h * 0.3, p.h * 0.3), -Math.sign(p.vx), 0, 1, { sp: 1.5, r: 10, life: 16 }); }
      else if (p.k === 'nade' || p.k === 'bomb') { if (fx.tick % 2 === 0) gas(p.x, p.y - 8, 0, -1, 1, { sp: 1, r: 8, life: 18 }); }
      else if (p.k === 'beam') { for (let k = 0; k < 4; k++) gas(p.x + rnd(-p.w / 2, p.w / 2), p.y + rnd(-40, 40), p.vx, 0, 1, { sp: 9, r: 24, life: 18 }); fx.shake = Math.max(fx.shake, 4); }
      else if (p.k === 'quake') { dust(p.x, GY, 1, 3); gas(p.x, GY - 16, 0, -1, 1, { sp: 3, r: 16, life: 18 }); }
    }
  }

  // ---------- projectiles ----------
  // Signature move sprites. Telegraph delayed hits before their hitboxes open.
  function signatureSprite(c, p, dir) {
    const ink = '#220f33', cream = '#fff6cc', gold = '#ffbb22', mint = '#88ffdd', hot = '#ff4422';
    c.translate(p.x, p.y);
    c.strokeStyle = ink; c.lineWidth = 5; c.lineJoin = 'round'; c.lineCap = 'round';
    function fill(color) { c.fillStyle = color; c.fill(); c.stroke(); }
    function oval(x, y, w, h, color, angle = 0) {
      c.beginPath(); c.ellipse(x, y, w, h, angle, 0, 7); fill(color);
    }
    function box(x, y, w, h, color) {
      c.fillStyle = color; c.fillRect(x, y, w, h); c.strokeRect(x, y, w, h);
    }
    function path(color, width, ...pts) {
      c.beginPath();
      for (let j = 0; j < pts.length; j += 2) c.lineTo(pts[j], pts[j + 1]);
      c.save(); c.strokeStyle = color; c.lineWidth = width; c.stroke(); c.restore();
    }
    function warning(y) {
      c.save(); c.translate(0, y);
      const col = p.t % 8 < 4 ? '#ff4444' : '#ffee44';
      oval(0, -6, 62, 10, '#551133');
      path(col, 6, -55,-6, 55,-6);
      path(col, 9, 0,-76, 0,-46); oval(0, -29, 6, 6, col);
      c.restore();
    }
    const t = p.t;
    switch (p.k) {
      case 'dough':
        c.rotate(t * 0.15 * dir);
        oval(0,0,48,48,'#cc7733'); oval(0,0,40,40,'#ffeeaa');
        for (const x of [-20,0,20]) path('#bb6633',6,x-6,-12,x+6,12);
        break;
      case 'circus':
        c.rotate(t * 0.24 * dir);
        oval(0,0,28,28,'#ff3377');
        for (let j = 0; j < 3; j++) {
          c.rotate(Math.PI*2/3); c.beginPath(); c.moveTo(0,0); c.arc(0,0,26,0,1); fill(j ? gold : mint);
        }
        oval(0,0,7,7,cream); break;
      case 'rock': case 'meteor':
        if (p.k === 'meteor') c.scale(1.5, 1.5);
        c.rotate(Math.atan2(p.vy, p.vx));
        c.beginPath(); c.moveTo(0,-26); c.lineTo(-72,-19); c.lineTo(-43,-8);
        c.lineTo(-90,3); c.lineTo(-47,12); c.lineTo(-64,23); c.lineTo(0,26); fill(hot);
        oval(0,0,30,30,'#553344'); path(gold,6,-16,-20,-4,-6,-14,9,9,22);
        path(hot,5,-4,-6,14,0,19,-14); break;
      case 'car':
        c.scale(dir,1); c.translate(0, 3*Math.sin(t*0.8));
        oval(-7,-16,56,49,mint); box(-13,-61,10,54,'#ff2255');
        box(-88,-19,174,64,'#ff2255'); box(-97,22,194,13,gold);
        oval(79,-3,16,16,hot); oval(-42,-12,10,10,cream); oval(31,-6,11,11,cream);
        for (const x of [-52,52]) {
          oval(x,39,24,24,'#222244'); oval(x,39,12,12,mint);
          path(cream,4,x,39,x+10*Math.cos(t),39+10*Math.sin(t));
        }
        break;
      case 'stink':
        c.globalAlpha = Math.min(.76, p.life / 15);
        for (let j = 0; j < 14; j++) {
          const a = j * 2.4 + t * .06;
          oval(101*Math.cos(a), 82*Math.sin(a), 53, 48, j%2 ? '#882266' : '#332244');
        }
        oval(0,0,91,69,'#332244');
        path('#eeff99',12,-54,-25,-12,-7); path('#eeff99',12,54,-25,12,-7);
        path('#ff99cc',8,-42,20,-22,32,0,19,22,32,42,20); break;
      case 'stampede': case 'bean':
        c.rotate(t * 0.24 * dir);
        c.beginPath(); c.moveTo(-22, 20);
        c.bezierCurveTo(-55,-22, 32,-45, 33,-3);
        c.bezierCurveTo(34,18, 12,3, 4,17);
        c.quadraticCurveTo(-9,34,-22,20); fill('#cc4422');
        path('#ffbb77',6,-20,-4,-12,-12,1,-16); oval(10,-6,5,6,cream); break;
      case 'pastry': case 'crescent':
        c.rotate(t * 0.26);
        c.beginPath(); c.moveTo(-43,19);
        c.bezierCurveTo(-36,-52,36,-52,43,19);
        c.quadraticCurveTo(0,-10,-43,19); fill('#ee8822');
        for (const x of [-16,0,16]) oval(x, Math.abs(x)*0.4-16, 11, 17, gold, x*0.031);
        path(cream,4,-6,-24,1,-27,6,-23); break;
      case 'mist':
        c.globalAlpha = p.life / 32;
        for (let j = 0; j < 8; j++) oval(47*Math.sin(j*2+t*.1), 84-j*23, 35+t, 29+t, j%2 ? '#9933cc' : '#442266');
        path('#ccff33',7,-28,-56,-10,-50); path('#ccff33',7,28,-56,10,-50); break;
      case 'pad':
        oval(0,1,50,14,'#ee3377'); box(35,-10,18,10,'#ff99bb');
        path('#ffbbdd',4,-34,-3,-18,-8,-6,-8);
        oval(12,-8,7,7,t < 17 ? '#772244' : t%12 < 6 ? '#ffffaa' : hot); break;
      case 'vent': case 'inferno': case 'flame': {
        if (!p.h) { warning(0); break; }
        const stone = p.k === 'vent';
        c.translate(0, p.h/2); c.scale(p.w/120, p.h/200);
        for (let j = -1; j <= 1; j++) {
          const x = j*36, y = -190 + Math.abs(j)*55 + 12*Math.sin(t+j);
          c.beginPath(); c.moveTo(x-29,0); c.lineTo(x-20,y*.57); c.lineTo(x-30,y*.51);
          c.lineTo(x+12,y); c.lineTo(x+26,y*.48); c.lineTo(x+37,y*.61); c.lineTo(x+25,0);
          fill(stone ? '#779933' : hot);
          path(stone ? '#eeff88' : '#ffee33', 14, x,-10,x-6,y*.36,x+6,y*.69);
          if (stone) box(x-10,y+5,24,20,'#995533');
        }
        break;
      }
      case 'portal':
        c.globalAlpha = Math.min(1,p.life/8);
        for (let j = 0; j < 3; j++) { c.strokeStyle = j%2 ? mint : '#cc66ff'; c.beginPath(); c.ellipse(0,0,12+j*6,25+j*14,t*.13,0,7); c.stroke(); }
        break;
      case 'throne':
        if (p.y < GY - 200) warning(GY-p.y);
        c.scale(dir,1); c.rotate(0.09*Math.sin(t*.5));
        box(-46,-54,36,55,'#bbbbff'); box(-52,-57,48,12,cream);
        box(-41,-38,15,9,gold); box(-24,21,48,31,'#bbaadd');
        c.beginPath(); c.moveTo(-42,-6); c.quadraticCurveTo(1,75,55,-6); fill('#eeeeff');
        oval(5,-7,53,13,cream); oval(6,-8,38,7,'#44dddd');
        path('#ffffff',6,-25,4,-16,13); break;
      case 'bubble':
        c.strokeStyle = '#66eeff'; oval(0,0,48,48,'rgba(51,187,255,.34)');
        c.strokeStyle = '#ff99ee'; c.beginPath(); c.arc(0,0,42,.4,2.2); c.stroke();
        path('#ffffff',7,-34,-14,-28,-23,-16,-30);
        oval(12,6,12,9,'#99ff66'); oval(-6,-7,8,7,'#99ff66'); break;
      case 'swarm': case 'drone': {
        c.scale(dir,1); if (p.k === 'swarm') c.scale(1.36,1.36);
        const flap = 0.6*Math.sin(t*1.3);
        oval(-10,-17,9,17,mint,-.6+flap); oval(2,-15,8,14,cream,.3+flap);
        path(ink,6,-32,4,-16,0); oval(0,0,23,15,gold);
        path(ink,7,-9,-12,-9,12); path(ink,5,2,-14,2,14);
        oval(14,-4,7,8,cream); path(ink,5,17,-7,17,-3); path(ink,4,7,-14,22,-9); break;
      }
      case 'mirror':
        c.globalAlpha = Math.min(1,p.life/9);
        oval(0,0,19,132,'#225588');
        path(mint,6,0,-123,-8,-65,8,-27,-8,18,8,58,0,123);
        for (const y of [-82,0,82]) oval(0,y,12,12,t%8<4 ? cream : '#44ccff'); break;
      case 'chili':
        c.rotate(t*.22); path('#66dd22',8,-3,-16,0,-29,10,-29);
        c.beginPath(); c.moveTo(-13,-17); c.quadraticCurveTo(29,-29, -9,28); c.quadraticCurveTo(-1,13,-13,-17); fill(hot);
        path(cream,4,0,-12,2,-3); break;
      case 'vacuum':
        c.scale(dir,1);
        for (let j = 0; j < 7; j++) {
          const x = (j*88+620-t*16)%620;
          c.globalAlpha = 1-x/700; c.strokeStyle = j%2 ? mint : '#7799ff';
          c.beginPath(); c.ellipse(x,0,20+x*.07,45+x*.25,0,0,7); c.stroke();
        }
        break;
      case 'scrap':
        c.scale(Math.min(1,t/9),Math.min(1,t/9)); c.rotate(dir*t*.19);
        for (let j=0;j<8;j++) { c.rotate(Math.PI/4); box(-20,-113,40,62,'#6699bb'); }
        oval(0,0,86,86,'#224477'); oval(0,0,62,62,mint);
        path(ink,12, -19,-28,19,-28,-19,28,19,28); break;
    }
  }

  function drawProjectiles(c, S, layer) {
    initSprites();
    const T = fx.tick;
    for (let n = 0; n < S.pr.length; n++) {
      const p = S.pr[n], back = p.k === 'cloud' || p.k === 'stink' || p.k === 'nuke';
      if ((layer === 0) !== back) continue;
      const dir = p.vx >= 0 ? 1 : -1;
      c.save();
      const art = projectileArt(S, p);
      if (art) {
        art.projectiles[p.k](c, p, art, S.f[p.o]);
        c.restore();
        continue;
      }
      switch (p.k) {
        default: signatureSprite(c, p, dir); break;
        case 'ball': case 'fog': {
          const R = p.w * (p.k === 'fog' ? 0.62 : 0.6), big = p.k === 'fog';
          for (let k = 0; k < (big ? 8 : 6); k++) {
            const a = T * (big ? 0.07 : 0.22) * dir + k * (big ? 0.8 : 1.05), rr = R * (big ? 0.5 : 0.36);
            const s = big && k % 2 ? SPR.dark : SPR.gas[k % 4];
            c.globalAlpha = 1; c.drawImage(s, snap(p.x + Math.cos(a) * rr - R), snap(p.y + Math.sin(a) * rr * (big ? 0.8 : 1) - R), snap(R * 2), snap(R * 2));
          }
          c.globalCompositeOperation = 'lighter'; c.globalAlpha = big ? 0.35 : 0.85;
          c.drawImage(SPR.glow, p.x - R * 0.9, p.y - R * 0.9, R * 1.8, R * 1.8);
          if (big) { // it looks angry because it is
            c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1; c.fillStyle = '#ffffaa'; c.strokeStyle = '#112200'; c.lineWidth = 4;
            for (let e = 0; e < 2; e++) {
              const ex = p.x + dir * (14 + e * 30), ey = p.y - 12;
              c.beginPath(); c.moveTo(ex - dir * 13, ey - 9 + e * 5); c.lineTo(ex + dir * 11, ey - 1 - e * 5 + 6); c.lineTo(ex + dir * 9, ey + 9); c.lineTo(ex - dir * 11, ey + 7); c.closePath(); c.fill(); c.stroke();
              c.fillStyle = '#1c2606'; c.beginPath(); c.arc(ex + dir * 3, ey + 3, 3.2, 0, 7); c.fill(); c.fillStyle = '#f6ffb0';
            }
            c.beginPath(); c.moveTo(p.x + dir * 6, p.y + 22); c.quadraticCurveTo(p.x + dir * 28, p.y + 10, p.x + dir * 50, p.y + 24); c.lineWidth = 4; c.stroke();
          }
          break;
        }
        case 'shot': {
          c.globalCompositeOperation = 'lighter';
          c.drawImage(SPR.glow, p.x - 30, p.y - 30, 60, 60);
          c.strokeStyle = 'rgba(200,245,90,0.7)'; c.lineWidth = 8; c.lineCap = 'round'; c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x - dir * 34, p.y); c.stroke();
          break;
        }
        case 'nade': case 'bomb': {
          c.translate(p.x, p.y); c.rotate(p.k === 'nade' ? p.t * 0.25 * dir : 0);
          c.globalCompositeOperation = 'lighter'; c.drawImage(SPR.glow, -26, -26, 52, 52); c.globalCompositeOperation = 'source-over';
          c.lineWidth = 2.5; c.strokeStyle = '#120e18';
          c.fillStyle = '#3f5a22'; c.beginPath(); c.ellipse(0, 0, 11, p.k === 'bomb' ? 15 : 11, 0, 0, 7); c.fill(); c.stroke();
          c.fillStyle = '#c9c9c9'; c.fillRect(-4, -17, 8, 6); c.strokeRect(-4, -17, 8, 6);
          c.fillStyle = '#d8f24a'; c.beginPath(); c.arc(0, 1, 4.5, 0, 7); c.fill();
          break;
        }
        case 'cloud': {
          const fade = Math.min(1, p.t / 12, p.life / 30);
          for (let k = 0; k < 10; k++) {
            const a = k * 2.4 + T * 0.012 * (k % 2 ? 1 : -1), R = 46 + (k % 4) * 9;
            c.globalAlpha = 0.5 * fade;
            c.drawImage(k % 3 ? SPR.gas[k % 4] : SPR.dark, p.x + Math.cos(a) * p.w * 0.3 - R, p.y + Math.sin(a * 1.3) * p.h * 0.22 - R + 6, R * 2, R * 2);
          }
          c.globalAlpha = 0.8 * fade; c.strokeStyle = '#e8f7a0'; c.lineWidth = 3; c.lineCap = 'round';
          for (let k = 0; k < 3; k++) {
            const x0 = p.x - 46 + k * 46, ph = (T * 1.2 + k * 23) % 50, y0 = p.y - 46 - ph;
            c.globalAlpha = 0.8 * fade * (1 - ph / 50);
            c.beginPath(); c.moveTo(x0, y0 + 24); c.quadraticCurveTo(x0 + 9, y0 + 16, x0, y0 + 10); c.quadraticCurveTo(x0 - 9, y0 + 4, x0, y0 - 4); c.stroke();
          }
          if (S.phase === 'fight' && sim.validCloudFuse(p)) {
            const x = p.x - p.w / 2, y = p.y - p.h / 2;
            c.globalAlpha = 1;
            c.lineWidth = 3;
            c.strokeStyle = p.fuse <= 8 ? '#fff2aa' : '#ff9e48';
            c.strokeRect(x, y, p.w, p.h);
            c.fillStyle = c.strokeStyle;
            c.fillRect(x, y - 7, p.w * p.fuse / sim.CLOUD_FUSE_TICKS, 4);
          }
          break;
        }
        case 'quake': {
          for (let k = 0; k < 4; k++) { const R = 26 + k * 6; c.globalAlpha = 0.85; c.drawImage(k % 2 ? SPR.dust : SPR.gas[k], p.x - dir * k * 14 - R, GY - 18 - k * 5 - R + Math.sin(T * 0.6 + k) * 4, R * 2, R * 2); }
          c.globalAlpha = 1; c.fillStyle = '#4a3b2c'; c.strokeStyle = '#120e18'; c.lineWidth = 2;
          for (let k = 0; k < 3; k++) { const x = p.x + dir * (10 - k * 22), y = GY - 8 - ((T * 5 + k * 13) % 26); c.beginPath(); c.rect(x - 5, y - 5, 10, 9); c.fill(); c.stroke(); }
          break;
        }
        case 'beam': {
          const x0 = p.x - dir * p.w / 2, pulse = 1 + Math.sin(T * 1.3) * 0.12, grow = Math.min(1, p.t / 5), end = Math.min(1, p.life / 8);
          const hh = 58 * pulse * grow * end;
          c.globalCompositeOperation = 'lighter';
          c.fillStyle = 'rgba(110,180,30,0.45)'; c.fillRect(Math.min(x0, x0 + dir * p.w), p.y - hh, p.w, hh * 2);
          c.fillStyle = 'rgba(190,240,70,0.7)'; c.fillRect(Math.min(x0, x0 + dir * p.w), p.y - hh * 0.62, p.w, hh * 1.24);
          c.fillStyle = 'rgba(252,255,230,0.9)'; c.fillRect(Math.min(x0, x0 + dir * p.w), p.y - hh * 0.26, p.w, hh * 0.52);
          c.drawImage(SPR.glow, x0 - 110, p.y - 110, 220, 220);
          c.globalCompositeOperation = 'source-over';
          for (let k = 0; k < 14; k++) { const xx = x0 + dir * ((k * 83 + T * 31) % p.w), R = 44; c.globalAlpha = 0.5; c.drawImage(SPR.gas[k % 4], xx - R, p.y + Math.sin(k * 1.7 + T * 0.5) * hh * 0.9 - R, R * 2, R * 2); }
          break;
        }
      }
      c.restore();
    }
    c.globalAlpha = 1;
  }

  // ---------- HUD ----------
  function para(c, x, y, w, h) { c.beginPath(); c.rect(x, y, w, h); }
  // size is a rough "font px": <=21 fine print, <=33 x1, <=57 x2, <=89 x3, <=139 x4, bigger x6
  function txt(c, s, x, y, size, fill, align, stroke) {
    const p = FF.font.pick(size);
    FF.font.draw(c, s, x, y, p[1], fill, stroke === null ? '' : (stroke || INK), align || 'left', p[0]);
  }
  function box(c, x, y, w, h, fill, border) {
    c.fillStyle = INK; c.fillRect(x - 6, y - 6, w + 12, h + 12);
    c.fillStyle = border || '#ffffee'; c.fillRect(x - 3, y - 3, w + 6, h + 6);
    c.fillStyle = fill; c.fillRect(x, y, w, h);
  }
  function nameplates(c, S) {
    txt(c, CH[S.f[0].ch].name, 96, 99, 26, '#ffffee', 'left');
    txt(c, CH[S.f[1].ch].name, W - 96, 99, 26, '#ffffee', 'right');
  }
  function hud(c, S, o) {
    const T = fx.tick;
    for (let i = 0; i < 2; i++) {
      const f = S.f[i], mir = i === 1;
      const bw = 468, bx = mir ? 716 : 96, by = 39, bh = 24;
      const hp = Math.max(0, f.hp) / 100, gh = Math.max(hp, Math.min(1, fx.ghp[i] / 100));
      const hw = snap(bw * hp), gw = snap(bw * gh);
      box(c, bx, by, bw, bh, '#551111');
      c.fillStyle = '#ff5533'; c.fillRect(mir ? bx : bx + bw - gw, by, gw, bh);
      const low = hp < 0.25 && (T >> 3) % 2, hx = mir ? bx : bx + bw - hw;
      c.fillStyle = low ? '#ffaa44' : '#ffdd22'; c.fillRect(hx, by, hw, bh);
      c.fillStyle = low ? '#ffdd88' : '#ffff99'; c.fillRect(hx, by, hw, 6);
      c.fillStyle = low ? '#dd5511' : '#ee9911'; c.fillRect(hx, by + bh - 6, hw, 6);
      if (!o?.practice) for (let w = 0; w < 2; w++) {
        const wx = mir ? bx + w * 27 : bx + bw - 15 - w * 27, wy = by + bh + 15;
        c.fillStyle = INK; c.fillRect(wx - 3, wy - 3, 21, 21);
        c.fillStyle = S.wins[i] > w ? '#bbff33' : '#333344'; c.fillRect(wx, wy, 15, 15);
        if (S.wins[i] > w) { c.fillStyle = '#ffffcc'; c.fillRect(wx + 3, wy + 3, 6, 3); }
      }
      if (o && o.tags && o.tags[i]) txt(c, o.tags[i], mir ? bx + bw : bx, by - 12, 18, '#bbff33', mir ? 'right' : 'left');
      // fart-o-meter
      const mw = 300, mx = mir ? W - 96 - mw : 96, my = 678, mh = 15, mt = Math.min(1, f.mt / 100), full = f.mt >= 100, fw = snap(mw * mt), fx0 = mir ? mx + mw - fw : mx;
      box(c, mx, my, mw, mh, '#112200', full ? '#ffffcc' : '#99aa88');
      const flash = full && (T >> 2) % 2;
      c.fillStyle = flash ? '#ffffff' : '#99cc22'; c.fillRect(fx0, my, fw, mh);
      c.fillStyle = flash ? '#ffffff' : '#ddff66'; c.fillRect(fx0, my, fw, 3);
      c.fillStyle = flash ? '#ddff66' : '#557711'; c.fillRect(fx0, my + mh - 3, fw, 3);
      c.fillStyle = '#eeffaa';
      for (let b = 0; b < 5; b++) { const px = (b * 61 + T * 0.8) % Math.max(3, fw); c.fillRect(snap(mir ? mx + mw - px : mx + px), snap(my + mh - 3 - ((T * 0.4 + b * 5) % (mh - 3))), 3, 3); }
      c.fillStyle = INK; for (let s2 = 1; s2 < 4; s2++) c.fillRect(mx + mw * s2 / 4 - 1.5, my, 3, mh);
      txt(c, full ? 'MAX! HIT SUPER!' : 'FART-O-METER', mir ? mx + mw : mx, my - 12, 18, full ? ((T >> 3) % 2 ? '#ffffff' : '#ddff44') : '#ccee88', mir ? 'right' : 'left');
      if (!full) txt(c, Math.floor(f.mt) + ' GAS', mir ? mx : mx + mw, my - 12, 18,
        f.mt >= M[CH[f.ch].mv.sb].cost ? '#bbff33' : '#bbbbcc', mir ? 'left' : 'right');
      const co = fx.callout[i];
      if (co && !fx.superT && !(co.t < 14 && (co.t & 1))) {
        const size = fx.callout[1 - i] ? 18 : 26;
        txt(c, co.txt + '!', mir ? mx - 21 : mx + mw + 21, my + 18, size, ['#ffffcc', '#eeff66', '#ccee33', '#aacc22'], mir ? 'right' : 'left');
      }
      // combo
      const cb = fx.combo[i];
      if (cb.t > 0 && cb.n >= 2 && !(cb.t < 14 && (cb.t & 1))) {
        const x = mir ? W - 102 : 102, k = cb.t > 74 ? 4 : 3;
        FF.font.draw(c, cb.n + '', x, 192, k, ['#ffffaa', '#ffee44', '#ffcc22', '#ff9911'], INK, mir ? 'right' : 'left');
        txt(c, 'HIT COMBO', x, 222, 26, '#ffffee', mir ? 'right' : 'left');
      }
    }
    // timer
    if (o && o.practice) {
      box(c, 598, 33, 84, 54, INK);
      c.strokeStyle = '#ffdd22'; c.lineWidth = 6;
      c.beginPath(); c.moveTo(640,60);
      c.bezierCurveTo(605,17,605,103,640,60);
      c.bezierCurveTo(675,17,675,103,640,60);
      c.stroke();
      return;
    }
    const sec = Math.max(0, Math.ceil(S.timer / 60));
    box(c, 598, 33, 84, 54, INK);
    FF.font.draw(c, (sec < 10 ? '0' : '') + sec, 643, 84, 2, sec <= 10 && (T >> 4) % 2 ? '#ff5533' : ['#ffffaa', '#ffee44', '#ffcc22'], '', 'center');
  }

  const GRAD = { gold: ['#ffffff', '#ffff99', '#ffee44', '#ffcc22', '#ffaa11', '#ee8811', '#cc6600'], ko: ['#ffffaa', '#ffdd44', '#ffaa22', '#ff7711', '#ee4411', '#cc2211', '#991100'],
    fire: ['#ffffff', '#ffffaa', '#ffee55', '#ffcc22', '#ffaa11', '#ff8811', '#ee5500'], gas: ['#ffffdd', '#eeff88', '#ddff44', '#bbee22', '#99cc22', '#77aa11', '#558811'] };
  function bigText(c, s, x, y, k, style, align) {
    FF.font.draw(c, s, x + 3 * k, y + 3 * k, k, INK, INK, align || 'center');
    FF.font.draw(c, s, x, y, k, GRAD[style] || style, INK, align || 'center');
  }
  function drawBanner(c) {
    const b = fx.banner; if (!b) return;
    const t = b.t, u = t / b.max;
    if (u > 0.9 && (t & 1)) return;
    // Leave the space below the nameplates for the call and keep the
    // full opening and victory poses visible, even during the first beat.
    const k = b.sub || b.txt.length > 12 ? 3 : 4;
    const impact = Math.max(0, 1 - t / 8) ** 2;
    const sw = snap((1 - impact) * (view().w + 6));
    c.fillStyle = 'rgba(17,0,17,0.76)'; c.fillRect(640 - sw / 2, 120, sw, 138);
    c.fillStyle = b.style === 'ko' ? '#ff4422' : '#bbff33';
    c.fillRect(640 - sw / 2, 120, sw, 3); c.fillRect(640 - sw / 2, 255, sw, 3);
    c.save(); c.translate(640, b.sub ? 171 : 189);
    c.scale(1 + impact * .16, 1 + impact * .08);
    bigText(c, b.txt, 0, 9 * k, k, b.style);
    c.restore();
    if (b.sub && t > 7) txt(c, b.sub, 640, 246, 26, GRAD.gas, 'center');
  }

  // super-move freeze: lights down, speed lines, move name
  function drawSuperBack(c, S, actors) {
    if (fx.superT <= 0) return;
    const A = actors[fx.superI], cx = A.hip ? A.hip.x : 640, cy = A.hip ? A.hip.y - 30 : 400;
    c.save();
    c.resetTransform();
    c.fillStyle = 'rgba(0,17,0,0.8)'; c.fillRect(0, 0, c.canvas.width, c.canvas.height);
    c.restore();
    c.save(); c.translate(snap(cx), snap(cy));
    for (let k = 0; k < 24; k++) {
      const a = k * 0.2618 + ((fx.tick >> 1) % 2) * 0.13, r0 = 110 + ((k * 37 + fx.tick * 18) % 140), r1 = 1500;
      c.fillStyle = k % 2 ? '#557711' : '#88bb22';
      c.beginPath(); c.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); c.lineTo(Math.cos(a - 0.035) * r1, Math.sin(a - 0.035) * r1); c.lineTo(Math.cos(a + 0.035) * r1, Math.sin(a + 0.035) * r1); c.fill();
    }
    c.restore();
  }
  function drawSuperFront(c, S) {
    if (fx.superT <= 0) return;
    const t = 36 - fx.superT, sl = Math.min(1, t / 6), w = snap((view().w + 6) * sl), x0 = view().x0;
    c.fillStyle = 'rgba(17,0,17,0.85)'; c.fillRect(x0, 483, w, 129);
    c.fillStyle = '#bbff33'; c.fillRect(x0, 483, w, 6); c.fillRect(x0, 606, w, 6);
    if (t < 3) return;
    txt(c, CH[S.f[fx.superI].ch].name + ' - SUPER FART', 640, 513, 18, '#ffffee', 'center');
    bigText(c, fx.superName, 640, 582, fx.superName.length > 14 ? 2 : 3, 'gas');
  }
  function drawFlash(c) { if (fx.flash > 0.2) { c.fillStyle = fx.flash > 0.7 ? 'rgba(255,255,221,0.85)' : 'rgba(238,255,170,0.4)'; c.fillRect(view().x0 - 30, -30, view().w + 60, H + 60); } }

  function reset() { parts = []; fx.shake = 0; fx.flash = 0; fx.banner = null; fx.callout = [null, null]; fx.combo = [{ n: 0, t: 0 }, { n: 0, t: 0 }]; fx.ghp = [100, 100]; fx.superT = 0; }

  Object.assign(fx, { onEvent: onEvent, update: update, drawParts: drawParts, drawWords: drawWords, drawProjectiles: drawProjectiles, nameplates, hud: hud, drawBanner: drawBanner,
    drawSuperBack: drawSuperBack, drawSuperFront: drawSuperFront, drawFlash: drawFlash, reset: reset, gas: gas, dust: dust, word: word, txt: txt, para: para, box: box, bigText: bigText, GRAD: GRAD, snap: snap, INK: INK, initSprites: initSprites,
    DISPLAY: DISPLAY, COMIC: COMIC, SPR: SPR, banner: banner });
  FF.fx = fx;
})();
