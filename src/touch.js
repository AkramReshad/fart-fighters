// ===== FART FIGHTERS — on-screen touch controls for phones and tablets =====
//
// DESIGN DECISIONS (short version)
// * Who sees them: shown at start on devices whose primary pointer is a finger ((hover:none) and (pointer:coarse)),
//   and on any device the moment the screen is touched. A real (trusted) key press hides them again, so a
//   touch-screen laptop played on the keyboard gets its full-size game back. ?touch=1 / ?touch=0 forces it.
// * Layout: one function, two layouts:
//     OVER  (held sideways): the game fills the screen. The D-pad and the four buttons float, see-through, over its
//           lower corners (spilling into any side margin first) and stop just above the fart-o-meters; PAUSE and
//           FULL SCREEN sit in the side margins when they fit, otherwise just under the health bars. They brighten
//           while pressed. The floating pad and buttons only exist while a fight is running: on menus, the pause
//           screen and results they disappear so everything underneath can be tapped directly.
//     BELOW (held upright): the game sits at the top at full width and the controls get the band underneath it.
//           Portrait is fully playable (no "rotate your phone" wall), with a small hint that sideways is bigger.
// * Controls are DOM elements over/beside the canvas, not canvas drawing: the 427x240 canvas is dithered every frame
//   and has no room to spare. All positions come from that one layout pass on resize, so there is no per-frame
//   layout work; the per-frame poll only reads game state and touches the DOM when something changed.
// * Input: one document-level touch handler tracks every finger by identifier (true multi-touch). A finger that
//   lands in the D-pad zone keeps steering the D-pad until it lifts (8 directions by angle, a small dead centre,
//   so down+back and up+forward work); a finger in the button zone presses the nearest button and can slide
//   between buttons. bits() is a cheap synchronous OR of the fingers plus a one-sample latch so even a tap
//   shorter than one 60 Hz tick still registers once.
// * Menus: the canvas was already tappable (hotspots). On top of that the pad steers menus like a gamepad
//   (D-pad = arrows, PUNCH/KICK = OK, FART = back) and PAUSE/BACK covers the screens that had no tap target for
//   going back (character select, online lobby). These are sent to the game as synthetic key events, the same
//   path the keyboard uses, so main.js needs no new plumbing.
// * Room codes: an on-screen pixel keypad with only the 31 characters room codes can contain, plus DEL and JOIN.
//   A real <input> would bring up the phone keyboard, which covers most of a sideways phone, re-zooms/scrolls iOS
//   Safari, autocorrects, can't be opened without a tap (invite links open this screen on their own) and offers
//   letters the codes never use (I, L, O, 0, 1).
// * Full screen: a button where the Fullscreen API exists (Android, iPad); it also tries to lock landscape.
//   iPhone Safari has no Fullscreen API: there the button explains "Share > Add to Home Screen" instead (the page
//   declares itself a home-screen web app, which opens without browser bars). Hidden inside the claude.ai iframe.
// * Look: chunky pixel art in the game's palette: ink outlines, notched corners, flat bevel bands, the game's own
//   bitmap font for every label, no gradients or rounded modern buttons. SUPER shows the player's fart-o-meter
//   fill in quarters and flashes when it is full.
(function () {
  const FF = window.FF, B = FF.sim.B;
  const LW = 427, LH = 240;
  const INK = '#110011', BONE = '#ffffee', GAS = '#bbff33', GOLD = '#ffcc22';
  const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const root = document.getElementById('tc');
  if (!root) { FF.touch = { bits: function () { return 0; }, peek: function () { return 0; }, on: false }; return; }
  const body = document.body, stageEl = document.getElementById('stage');
  const $ = function (id) { return document.getElementById(id); };
  const dpadEl = $('tc-dpad'), btnsEl = $('tc-btns'), pauseEl = $('tc-pause'), fullEl = $('tc-full'), keysEl = $('tc-keys'), tipEl = $('tc-tip'), hintEl = $('tc-hint');
  const btnEls = Array.prototype.slice.call(btnsEl.querySelectorAll('.tc-btn'));
  const BTN_BIT = { P: B.P, K: B.K, S: B.S, X: B.X };
  const BTN_TEXT = { P: 'PUNCH', K: 'KICK', S: 'FART', X: 'SUPER' };
  const clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  const qs = new URLSearchParams(location.search), force = qs.get('touch');
  const coarse = window.matchMedia ? window.matchMedia('(hover: none) and (pointer: coarse)') : { matches: false };
  let on = false;

  // ---------- pixel helpers: everything is drawn at 1 art pixel per canvas pixel, then CSS-scaled with --u ----------
  function label(s, fill, font, stroke) {
    font = font || 'big';
    const fw = font === 'mini' ? 3 : 6, fh = font === 'mini' ? 5 : 7, cv = document.createElement('canvas');
    s = String(s).toUpperCase();
    cv.width = s.length * (fw + 1) + 1; cv.height = fh + 2;
    const c = cv.getContext('2d'); c.imageSmoothingEnabled = false; c.scale(1 / 3, 1 / 3);
    FF.font.draw(c, s, 3, (fh + 1) * 3, 1, fill, stroke || '', 'left', font);
    cv.className = 'tc-lab';
    return cv;
  }
  function sizeLab(cv, k) { cv.style.width = cv.width * k + 'px'; cv.style.height = cv.height * k + 'px'; }
  function bitmap(rows, col) {
    const cv = document.createElement('canvas'); cv.width = rows[0].length; cv.height = rows.length;
    const c = cv.getContext('2d'); c.fillStyle = col;
    rows.forEach(function (r, y) { for (let x = 0; x < r.length; x++) if (r[x] === '1') c.fillRect(x, y, 1, 1); });
    cv.className = 'tc-lab';
    return cv;
  }

  // ---------- build the static DOM pieces once ----------
  const dpadCv = document.createElement('canvas'), dctx = dpadCv.getContext('2d');
  dpadEl.appendChild(dpadCv);
  const labs = {};
  btnEls.forEach(function (el) {
    const k = el.dataset.b;
    const fill = document.createElement('div'); fill.className = 'tc-fill'; el.appendChild(fill);
    labs[k] = [label(BTN_TEXT[k], INK, 'mini')];
    if (k === 'X') { labs[k].push(label(BTN_TEXT[k], '#ccaa66', 'mini')); labs[k][1].style.display = 'none'; }
    labs[k].forEach(function (cv) { el.appendChild(cv); });
  });
  const pauseLabs = { pause: label('PAUSE', GAS, 'mini'), back: label('BACK', GAS, 'mini') };
  pauseEl.appendChild(pauseLabs.pause); pauseEl.appendChild(pauseLabs.back);
  const FS_IN = ['1110000111', '1000000001', '1000000001', '0000000000', '0000000000', '0000000000', '1000000001', '1000000001', '1110000111'];
  const FS_OUT = ['0010000100', '0010000100', '1110000111', '0000000000', '0000000000', '0000000000', '1110000111', '0010000100', '0010000100'];
  const fullLabs = { in: bitmap(FS_IN, GAS), out: bitmap(FS_OUT, GAS) };
  fullEl.appendChild(fullLabs.in); fullEl.appendChild(fullLabs.out);
  const keyEls = [];
  for (const ch of CODE_CHARS.split('').concat(['DEL', 'JOIN'])) {
    const el = document.createElement('div'); el.className = 'tc-key' + (ch.length > 1 ? ' tc-key-' + ch.toLowerCase() : '');
    el.dataset.k = ch;
    el.appendChild(label(ch, ch === 'JOIN' ? INK : BONE, ch.length > 1 ? 'mini' : 'big', ch === 'JOIN' ? '' : INK));
    keysEl.appendChild(el); keyEls.push(el);
  }
  const joinKey = keyEls[keyEls.length - 1];
  const hintLab = label('TURN SIDEWAYS FOR A BIGGER FIGHT', '#8d879a', 'mini'); hintEl.appendChild(hintLab);
  const tipLines = ['NO FULL SCREEN BUTTON HERE.', 'FOR FULL SCREEN ON IPHONE:', 'TAP SHARE, THEN', 'ADD TO HOME SCREEN,', 'AND START IT FROM THERE.'];
  const tipLabs = tipLines.map(function (s, i) { const l = label(s, i === 0 ? GOLD : BONE, 'mini'); tipEl.appendChild(l); return l; });

  // ---------- D-pad art (redrawn only when the held direction changes) ----------
  let dpadN = 45, dpadDrawn = -1;
  function drawDpad(dir) {
    if (dir === dpadDrawn) return; dpadDrawn = dir;
    const N = dpadN, c = dctx;
    c.clearRect(0, 0, N, N);
    const oct = function (x0, y0, s, k, col) { c.fillStyle = col; for (let y = 0; y < s; y++) { const i = Math.max(0, k - y, k - (s - 1 - y)); c.fillRect(x0 + i, y0 + y, s - 2 * i, 1); } };
    const k = Math.round(N * 0.29);
    oct(0, 0, N, k, INK); oct(1, 1, N - 2, k - 1, '#2a1f40'); oct(3, 3, N - 6, k - 2, '#1a1128');
    const p = 4, a = Math.round(N * 0.34) | 1, c0 = (N - a) >> 1, L = N - 2 * p;
    const rect = function (x, y, w, h, col) { c.fillStyle = col; c.fillRect(x, y, w, h); };
    // ink outline, then the cross face
    rect(c0 - 1, p - 1, a + 2, L + 2, INK); rect(p - 1, c0 - 1, L + 2, a + 2, INK);
    const IDLE = ['#3d3260', '#6a5a99', '#241a3d'], LIT = [GAS, '#eeffaa', '#77aa11'];
    const arm = function (x, y, w, h, lit, hiTop, shBot) {
      const P = lit ? LIT : IDLE;
      rect(x, y, w, h, P[0]);
      if (hiTop) rect(x, y, w, 1, P[1]);
      if (shBot) rect(x, y + h - 2, w, 2, P[2]);
    };
    arm(c0, p, a, c0 - p, dir & B.U, true, false);
    arm(c0, c0 + a, a, N - p - c0 - a, dir & B.D, false, true);
    arm(p, c0, c0 - p, a, dir & B.L, true, true);
    arm(c0 + a, c0, N - p - c0 - a, a, dir & B.R, true, true);
    rect(c0, c0, a, a, IDLE[0]); rect(c0 + 2, c0 + 2, a - 4, a - 4, '#2d2450');
    // arrows
    const t = Math.max(2, Math.round(a * 0.22)), mid = c0 + (a >> 1);
    const tri = function (d, lit) {
      c.fillStyle = lit ? INK : '#b0a6d6';
      for (let i = 0; i < t; i++) {
        const w = 2 * i + 1;
        if (d === 'U') c.fillRect(mid - i, p + 3 + i, w, 1);
        else if (d === 'D') c.fillRect(mid - i, N - p - 4 - i, w, 1);
        else if (d === 'L') c.fillRect(p + 3 + i, mid - i, 1, w);
        else c.fillRect(N - p - 4 - i, mid - i, 1, w);
      }
    };
    tri('U', dir & B.U); tri('D', dir & B.D); tri('L', dir & B.L); tri('R', dir & B.R);
  }

  // ---------- layout: the only place anything is measured or positioned (runs on resize / mode change) ----------
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
    'padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
  body.appendChild(probe);
  function insets() { const s = getComputedStyle(probe); return { t: parseFloat(s.paddingTop) || 0, r: parseFloat(s.paddingRight) || 0, b: parseFloat(s.paddingBottom) || 0, l: parseFloat(s.paddingLeft) || 0 }; }
  function gameScale(w, h) { let s = Math.max(0.5, Math.min(w / LW, h / LH)); const si = Math.floor(s); if (si >= 2 && si / s > 0.84) s = si; return s; } // same rule as resize() in main.js
  const place = function (el, x, y, w, h) { el.style.left = Math.round(x) + 'px'; el.style.top = Math.round(y) + 'px'; if (w !== undefined) { el.style.width = Math.round(w) + 'px'; el.style.height = Math.round(h) + 'px'; } };
  let L = null; // current layout: rects in CSS px
  function layout() {
    if (!on) { L = null; stageEl.style.margin = ''; return; }
    const vw = window.innerWidth, vh = window.innerHeight, si = insets(), M = 8;
    const aw = vw - si.l - si.r, ah = vh - si.t - si.b;
    let D = clamp(Math.round(Math.min(aw, ah) * 0.4), 112, 200);
    const u = Math.max(2, Math.round(D / 44));
    D = Math.round(D / u) * u;
    const Sm = Math.round(clamp(D * 0.3, 36, 54) / u) * u, W2 = Math.round(D * 0.7 / u) * u;
    // sideways: OVER — the game fills the screen and the controls float see-through over its lower corners.
    // upright:  BELOW — the game sits at the top and the controls get the band underneath.
    const over = vw > vh, m = 2;
    const band = D + Sm + 4 * M, s = over ? gameScale(vw - 2 * m, ah - 2 * m) : gameScale(aw - 2 * M, ah - band - M);
    // sideways the game also widens to fill the screen (same rule as resize() in main.js); the fight and HUD stay in
    // the middle 16:9 "core", so that is what the controls are placed against
    let vpx = over ? clamp(Math.floor((vw - 2 * m) / s), LW, 561) : LW; if ((vpx - LW) % 2) vpx--;
    const gw = Math.floor(vpx * s), gh = Math.floor(LH * s), side = over, coreW = LW * s, coreL = (vw - coreW) / 2;
    root.style.setProperty('--u', u + 'px');
    root.classList.toggle('tc-over', over); root.classList.toggle('tc-below', !over);
    L = { side: side, over: over, D: D, u: u, vw: vw, vh: vh };
    let dx, by, bx, gameTop, keys, SW = W2;
    if (over) {
      // game at the top when there is spare height (tablets), otherwise it simply fills the height (phones).
      // Left and right it runs edge to edge, under the notch: only scenery lives out there.
      stageEl.style.margin = (si.t + m) + 'px ' + m + 'px ' + Math.max(si.b + m, vh - si.t - m - gh) + 'px ' + m + 'px';
      gameTop = si.t + m;
      const gameBottom = gameTop + gh, byBottom = vh - si.b - M - D;
      dx = si.l + M; bx = vw - si.r - M - D;
      // mostly below the game: sit at the bottom edge. Over the game: stop just above the fart-o-meters.
      by = gameBottom <= byBottom + D * 0.5 ? byBottom : Math.min(byBottom, gameTop + gh * 0.895 - D);
      // PAUSE/BACK and FULL SCREEN live in the top corners, in the space beside the health bars (shrunk to fit it).
      // Only when there is no such space (a 16:9 screen) do they drop to just under the bars.
      const room = Math.floor(Math.min((vw - si.r - M) - (coreL + coreW * 1196 / 1281), (coreL + coreW * 84 / 1281) - (si.l + M)) - M / 2);
      let sy = si.t + M;
      if (room >= 48) SW = Math.min(W2, room); else sy = gameTop + gh * 0.165;
      place(fullEl, dx, sy, SW, Sm); place(pauseEl, vw - si.r - M - SW, sy, SW, Sm);
      const zt = by - 2.5 * M, zw = dx + D + 2.5 * M;
      L.dz = { x: 0, y: zt, w: zw, h: vh - zt }; L.bz = { x: bx - 2.5 * M, y: zt, w: vw - (bx - 2.5 * M), h: vh - zt };
      keys = { x: si.l + M, y: gameTop + gh * 0.64, w: aw - 2 * M }; keys.h = vh - si.b - M - keys.y;
      hintEl.style.display = 'none';
    } else {
      stageEl.style.margin = (si.t + M) + 'px ' + (si.r + M) + 'px ' + Math.max(0, vh - si.t - M - gh) + 'px ' + (si.l + M) + 'px';
      gameTop = si.t + M;
      const bt = gameTop + gh + M, Mb = clamp(Math.round(ah * 0.05), M, 40);
      dx = si.l + 2 * M; bx = vw - si.r - 2 * M - D; by = Math.max(bt + Sm + 2 * M, vh - si.b - Mb - D);
      place(fullEl, si.l + 2 * M, bt, W2, Sm); place(pauseEl, vw - si.r - 2 * M - W2, bt, W2, Sm);
      const zt = bt + Sm + M / 2;
      L.dz = { x: 0, y: zt, w: vw / 2, h: vh - zt }; L.bz = { x: vw / 2, y: zt, w: vw / 2, h: vh - zt };
      keys = { x: si.l + M, y: bt + Sm + M, w: aw - 2 * M }; keys.h = vh - si.b - M - keys.y;
      // portrait: a quiet hint in the free space between the system buttons and the pad
      const hk = clamp(Math.floor((aw - 4 * M) / hintLab.width), 1, u), hw = hintLab.width * hk, hh = hintLab.height * hk, free = by - (bt + Sm);
      const showHint = vh > vw && free > hh + 2 * M && hw < aw - 2 * M;
      hintEl.style.display = showHint ? 'block' : 'none';
      if (showHint) { sizeLab(hintLab, hk); place(hintEl, (vw - hw) / 2, bt + Sm + (free - hh) / 2); }
    }
    place(dpadEl, dx, by, D, D); place(btnsEl, bx, by, D, D);
    L.dc = { x: dx + D / 2, y: by + D / 2, r: D / 2 };
    // D-pad canvas: one art pixel per u CSS px
    dpadN = D / u; dpadCv.width = dpadN; dpadCv.height = dpadN; dpadCv.style.width = D + 'px'; dpadCv.style.height = D + 'px'; dpadDrawn = -1; drawDpad(dirBits);
    // 2x2 buttons
    const g = 2 * u, bs = (D - g) / 2, lk = Math.max(1, Math.floor((bs - 4 * u) / 20));
    L.btn = [];
    btnEls.forEach(function (el, i) {
      const x = (i % 2) * (bs + g), y = Math.floor(i / 2) * (bs + g);
      place(el, x, y, bs, bs); labs[el.dataset.b].forEach(function (cv) { sizeLab(cv, lk); });
      L.btn.push({ k: el.dataset.b, x: bx + x + bs / 2, y: by + y + bs / 2 });
    });
    const sk = Math.max(1, Math.floor((SW - 4 * u) / 22));
    sizeLab(pauseLabs.pause, sk); sizeLab(pauseLabs.back, sk);
    const fk = Math.max(1, Math.floor((Sm - 4 * u) / 9)); sizeLab(fullLabs.in, fk); sizeLab(fullLabs.out, fk);
    // keypad: pick the column count that gives the biggest keys
    const n = keyEls.length, gap = u * 2;
    let best = null;
    for (let cols = 5; cols <= 12; cols++) {
      const rows = Math.ceil(n / cols), kw = (keys.w - (cols - 1) * gap) / cols, kh = Math.min((keys.h - (rows - 1) * gap) / rows, kw * 0.95);
      const score = Math.min(kw, kh * 1.25);
      if (kh > 0 && (!best || score > best.score)) best = { cols: cols, rows: rows, kw: kw, kh: kh, score: score };
    }
    const KW = Math.floor(best.kw), KH = Math.floor(best.kh), gridW = best.cols * KW + (best.cols - 1) * gap, gridH = best.rows * KH + (best.rows - 1) * gap;
    place(keysEl, keys.x + (keys.w - gridW) / 2, keys.y + (keys.h - gridH) / 2, gridW, gridH);
    const kk = Math.max(1, Math.min(Math.floor((KH - 4 * u) / 9), Math.floor((KW - 4 * u) / 8)));
    keyEls.forEach(function (el, i) {
      const c = i % best.cols, r = Math.floor(i / best.cols);
      let w = KW; if (el === joinKey) w = (best.cols * best.rows - n + 1) * (KW + gap) - gap;
      place(el, c * (KW + gap), r * (KH + gap), w, KH);
      const lab = el.firstChild; sizeLab(lab, el.dataset.k.length > 1 ? Math.max(1, Math.min(kk, Math.floor((KW - 4 * u) / 16))) : kk);
    });
    // tip box (iPhone full screen help)
    const tk = Math.max(1, Math.floor(Math.min((aw - 6 * M) / 100, (ah - 6 * M) / 50)));
    tipLabs.forEach(function (l) { sizeLab(l, tk); });
    tipEl.style.padding = (3 * tk) + 'px ' + (5 * tk) + 'px'; tipEl.style.gap = (2 * tk) + 'px';
  }
  let fixTimer = 0;
  function relayout() { layout(); clearTimeout(fixTimer); fixTimer = setTimeout(function () { layout(); window.dispatchEvent(new Event('resize')); }, 350); }
  window.addEventListener('resize', function (e) { if (e.isTrusted) layout(); }); // registered before main.js, so main's resize() sees the new margins
  window.addEventListener('orientationchange', relayout);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', function () { if (on) { clearTimeout(fixTimer); fixTimer = setTimeout(function () { layout(); window.dispatchEvent(new Event('resize')); }, 120); } });

  function setOn(v) {
    v = !!v;
    if (v === on) return;
    on = v;
    body.classList.toggle('ff-touch', on);
    if (!on) releaseAll();
    layout();
    window.dispatchEvent(new Event('resize')); // let main.js refit the canvas into the new space
  }

  // ---------- talking to the game: keyboard-shaped events through main.js's own keydown/keyup listeners ----------
  function key(code, k) {
    const o = { code: code, key: k || code, bubbles: true };
    window.dispatchEvent(new KeyboardEvent('keydown', o)); window.dispatchEvent(new KeyboardEvent('keyup', o));
  }
  function game() { return FF.game || {}; }
  function inFight() { const G = game(); return G.screen === 'fight' && !G.paused; }
  function unlockAudio() { try { if (FF.audio) FF.audio.unlock(); } catch (e) {} }

  // ---------- fingers ----------
  const fingers = new Map(); // identifier -> { z: 'dpad'|'btn'|'key'|'sys', b: bits, el }
  let dirBits = 0, cur = 0, prevAll = 0, latch = 0, latchT = 0, uiMode = 'play', idle = false;
  const inside = function (r, x, y) { return r && x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h; };
  function dpadBits(x, y) {
    const dx = x - L.dc.x, dy = y - L.dc.y, d = Math.hypot(dx, dy);
    if (d < L.dc.r * 0.2) return 0;
    const t = d * 0.38; // ~sin(22.5deg): eight equal 45-degree sectors
    return (dx < -t ? B.L : 0) | (dx > t ? B.R : 0) | (dy < -t ? B.U : 0) | (dy > t ? B.D : 0);
  }
  function btnBits(x, y) {
    let bk = null, bd = 1e9;
    for (const b of L.btn) { const d = (b.x - x) * (b.x - x) + (b.y - y) * (b.y - y); if (d < bd) { bd = d; bk = b.k; } }
    return bk ? BTN_BIT[bk] : 0;
  }
  function zoneFor(t) {
    const el = t.target && t.target.closest ? t.target.closest('.tc-key,.tc-sys') : null;
    if (el && el.classList.contains('tc-key') && uiMode === 'join') return { z: 'key', el: el, b: 0 };
    if (el && el.classList.contains('tc-sys') && el.style.display !== 'none') return { z: 'sys', el: el, b: 0 };
    if (!L || uiMode !== 'play' || (L.over && idle)) return null;
    if (inside(L.dz, t.clientX, t.clientY)) return { z: 'dpad', b: dpadBits(t.clientX, t.clientY) };
    if (inside(L.bz, t.clientX, t.clientY)) return { z: 'btn', b: btnBits(t.clientX, t.clientY) };
    return null;
  }
  function onStart(e) {
    unlockAudio();
    if (!on && force !== '0') setOn(true);
    let mine = false;
    for (const t of e.changedTouches) {
      const f = zoneFor(t); if (!f) continue;
      mine = true; fingers.set(t.identifier, f);
      if (f.z === 'key') { f.el.classList.add('on'); pressKey(f.el.dataset.k); }
      else if (f.z === 'sys') { f.el.classList.add('on'); if (f.el === pauseEl) pressPause(); }
    }
    if (mine && e.cancelable) e.preventDefault();
    update();
  }
  function onMove(e) {
    if (e.cancelable) e.preventDefault(); // no scrolling, no pull-to-refresh
    let ch = false;
    for (const t of e.changedTouches) {
      const f = fingers.get(t.identifier); if (!f) continue;
      if (f.z === 'dpad') { f.b = dpadBits(t.clientX, t.clientY); ch = true; }
      else if (f.z === 'btn') { f.b = btnBits(t.clientX, t.clientY); ch = true; }
    }
    if (ch) update();
  }
  function onEnd(e) {
    unlockAudio(); // iOS only counts touchend as a gesture for audio
    for (const t of e.changedTouches) {
      const f = fingers.get(t.identifier); if (!f) continue;
      fingers.delete(t.identifier);
      if (f.el) f.el.classList.remove('on');
      if (f.z === 'sys' && f.el === fullEl && e.type === 'touchend') pressFull(); // fullscreen needs touchend's user activation
    }
    if (e.cancelable && e.target && e.target.closest && e.target.closest('#tc')) e.preventDefault();
    update();
  }
  function releaseAll() { fingers.forEach(function (f) { if (f.el) f.el.classList.remove('on'); }); fingers.clear(); latch = 0; update(); }
  document.addEventListener('touchstart', onStart, { passive: false });
  document.addEventListener('touchmove', onMove, { passive: false });
  document.addEventListener('touchend', onEnd, { passive: false });
  document.addEventListener('touchcancel', onEnd, { passive: false });
  document.addEventListener('gesturestart', function (e) { e.preventDefault(); }); // iOS pinch-zoom
  document.addEventListener('contextmenu', function (e) { if (on) e.preventDefault(); });
  window.addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', function () { if (document.hidden) releaseAll(); });
  // a real keyboard means someone is playing on keys: get the controls out of the way (they come back on the next touch)
  window.addEventListener('keydown', function (e) { if (e.isTrusted && on && force !== '1' && !/^(Shift|Control|Alt|Meta|OS)/.test(e.key || '')) setOn(false); });

  function update() {
    let all = 0, d = 0;
    fingers.forEach(function (f) { all |= f.b; if (f.z === 'dpad') d |= f.b; });
    const edge = all & ~prevAll;
    prevAll = all; cur = all;
    if (edge) { latch |= edge; latchT = performance.now(); }
    if (d !== dirBits) { dirBits = d; drawDpad(d); dpadEl.classList.toggle('on', !!d); }
    for (const el of btnEls) el.classList.toggle('on', !!(all & BTN_BIT[el.dataset.b]));
    // menus (and the pause menu): the pad works like a gamepad
    if (edge && !inFight() && uiMode === 'play') {
      latch = 0;
      if (edge & B.U) key('ArrowUp'); if (edge & B.D) key('ArrowDown');
      if (edge & B.L) key('ArrowLeft'); if (edge & B.R) key('ArrowRight');
      if (edge & (B.P | B.K)) key('Space', ' '); if (edge & B.S) key('KeyG', 'g');
    }
  }
  // sampled once per 60 Hz tick by soloBits() in main.js (and so by the online lockstep): must stay cheap
  function bits() {
    if (!on) return 0;
    let b = cur;
    if (latch) { if (performance.now() - latchT < 120) b |= latch; latch = 0; }
    return b;
  }

  function pressPause() { const G = game(); if (G.screen === 'fight') key('KeyP', 'p'); else key('Escape'); latch = 0; }
  function pressKey(k) {
    if (k === 'DEL') key('Backspace');
    else if (k === 'JOIN') key('Enter');
    else key(/[0-9]/.test(k) ? 'Digit' + k : 'Key' + k, k.toLowerCase());
  }
  const fsEl = function () { return document.fullscreenElement || document.webkitFullscreenElement; };
  const fsOK = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
  const standalone = !!(navigator.standalone || (window.matchMedia && window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches));
  const framed = (function () { try { return window.top !== window; } catch (e) { return true; } })();
  const fullMode = fsOK ? 'api' : (!framed && !standalone ? 'tip' : 'none');
  let tipTimer = 0;
  function pressFull() {
    if (fullMode === 'api') {
      if (fsEl()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
      const de = document.documentElement, req = de.requestFullscreen || de.webkitRequestFullscreen;
      try {
        const p = req.call(de, { navigationUI: 'hide' });
        const lock = function () { try { const o = screen.orientation; if (o && o.lock) o.lock('landscape').catch(function () {}); } catch (e) {} };
        if (p && p.then) p.then(lock, function () {}); else lock();
      } catch (e) {}
    } else if (fullMode === 'tip') {
      tipEl.style.display = 'flex'; clearTimeout(tipTimer); tipTimer = setTimeout(function () { tipEl.style.display = 'none'; }, 6000);
    }
  }
  tipEl.addEventListener('touchstart', function () { tipEl.style.display = 'none'; });

  // ---------- per-frame poll: read a few game values, write the DOM only when something changed ----------
  let shown = {};
  function setOnce(k, v, fn) { if (shown[k] !== v) { shown[k] = v; fn(v); } }
  function poll() {
    requestAnimationFrame(poll);
    if (!on) return;
    const G = game(), n = G.net || {};
    const mode = G.screen === 'online' && n.state === 'join' ? 'join' : 'play';
    if (mode !== uiMode) { uiMode = mode; releaseAll(); }
    setOnce('ui', mode, function (m) { root.classList.toggle('tc-join', m === 'join'); });
    // floating (OVER) pad and buttons only exist while the fight is running, so menus underneath can be tapped directly
    const nowIdle = !(G.screen === 'fight' && !G.paused);
    if (nowIdle !== idle) { idle = nowIdle; if (L && L.over) releaseAll(); }
    setOnce('idle', idle, function (v) { root.classList.toggle('tc-idle', v); });
    const sys = G.screen === 'fight' ? 'pause' : (G.screen === 'title' || G.screen === 'vs' || G.screen === 'result' || !G.screen) ? 'none' : 'back';
    setOnce('sys', sys, function (v) {
      pauseEl.style.display = v === 'none' ? 'none' : '';
      pauseLabs.pause.style.display = v === 'pause' ? '' : 'none'; pauseLabs.back.style.display = v === 'back' ? '' : 'none';
    });
    const fs = fullMode === 'none' ? 'none' : fsEl() ? 'out' : 'in';
    setOnce('fs', fs, function (v) { fullEl.style.display = v === 'none' ? 'none' : ''; fullLabs.in.style.display = v === 'in' ? '' : 'none'; fullLabs.out.style.display = v === 'out' ? '' : 'none'; });
    // SUPER: this player's fart-o-meter, in quarters, flashing when full
    let q = 0;
    const S = G.S;
    if (S && (G.screen === 'fight' || G.screen === 'vs')) { const me = n.conn ? n.local | 0 : 0, f = S.f[me]; q = f ? (f.mt >= 100 ? 4 : Math.floor(f.mt / 25)) : 0; }
    setOnce('sup', q, function (v) {
      const el = btnEls[3];
      el.classList.toggle('ready', v === 4); el.classList.toggle('dim', v < 4);
      el.style.setProperty('--fill', (v * 25) + '%');
      labs.X[0].style.display = v === 4 ? '' : 'none'; labs.X[1].style.display = v === 4 ? 'none' : '';
    });
    if (mode === 'join') setOnce('go', (n.typed || '').length === 4, function (v) { joinKey.classList.toggle('dim', !v); });
  }

  // ---------- start ----------
  drawDpad(0);
  setOn(force === '1' || (force !== '0' && coarse.matches));
  requestAnimationFrame(poll);
  FF.touch = {
    bits: bits,
    peek: function () { return on ? cur : 0; },
    get on() { return on; },
    setOn: setOn,
    layout: function () { layout(); window.dispatchEvent(new Event('resize')); },
    get rects() { return L; },
  };
})();
