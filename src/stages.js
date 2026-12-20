// ===== FART FIGHTERS — stage backgrounds =====
// FF.stages[i].draw(ctx, tick) paints the full 1280x720 background (with ~20px bleed).
// Static scenery is prerendered lazily into offscreen canvases; only small animated bits are live.
(function () {
  'use strict';
  const FF = window.FF = window.FF || {};
  const W = 1280, H = 720, B = 20;
  const TAU = Math.PI * 2;

  // ---------------------------------------------------------------- helpers
  function rng(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function mk(w, h) { const c = document.createElement('canvas'); c.width = Math.ceil(w); c.height = Math.ceil(h); return c; }
  function layer(extra = 0) { const c = mk(W + 2 * (B + extra), H + 2 * B); const g = c.getContext('2d'); g.translate(B + extra, B); return { c: c, g: g }; }
  function vgrad(g, y0, y1, stops) { const gr = g.createLinearGradient(0, y0, 0, y1); for (const s of stops) gr.addColorStop(s[0], s[1]); return gr; }
  function hgrad(g, x0, x1, stops) { const gr = g.createLinearGradient(x0, 0, x1, 0); for (const s of stops) gr.addColorStop(s[0], s[1]); return gr; }
  function rgrad(g, x, y, r, stops) { const gr = g.createRadialGradient(x, y, 0, x, y, r); for (const s of stops) gr.addColorStop(s[0], s[1]); return gr; }
  function poly(g, p) { g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.closePath(); }
  function ell(g, x, y, rx, ry) { g.beginPath(); g.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, TAU); }
  function rrect(g, x, y, w, h, r) {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }
  function smooth(a, b, x) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
  function glowSprite(r, rgb, a0) {
    const c = mk(r * 2, r * 2), g = c.getContext('2d');
    g.fillStyle = rgrad(g, r, r, r, [[0, 'rgba(' + rgb + ',' + a0 + ')'], [0.3, 'rgba(' + rgb + ',' + (a0 * 0.45) + ')'], [0.65, 'rgba(' + rgb + ',' + (a0 * 0.12) + ')'], [1, 'rgba(' + rgb + ',0)']]);
    g.fillRect(0, 0, r * 2, r * 2);
    return c;
  }
  // midpoint-displacement 1D noise, n must be a power of two; returns n+1 values roughly in [-1.5,1.5]
  function noise1(r, n, decay) {
    let p = [r() * 2 - 1, r() * 2 - 1], d = 1;
    while (p.length < n + 1) {
      const q = [];
      for (let i = 0; i < p.length - 1; i++) q.push(p[i], (p[i] + p[i + 1]) / 2 + (r() * 2 - 1) * d);
      q.push(p[p.length - 1]); p = q; d *= (decay || 0.55);
    }
    return p;
  }
  function vignette(g, strength, extra = 0) {
    g.fillStyle = rgrad(g, 640, 380, 820, [[0, 'rgba(0,0,0,0)'], [0.55, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,' + strength + ')']]);
    g.fillRect(-B - extra, -B, W + 2 * (B + extra), H + 2 * B);
  }

  // ------------------------------------------------------------------ text
  let fontMode = null; // 'anton' | 'impact' | 'none'
  function detectFont() {
    const g = mk(8, 8).getContext('2d');
    g.font = '40px monospace'; const a = g.measureText('BEANS WMW 24').width;
    g.font = "40px 'Anton', monospace"; const b = g.measureText('BEANS WMW 24').width;
    g.font = "40px 'Impact', monospace"; const c = g.measureText('BEANS WMW 24').width;
    return b !== a ? 'anton' : (c !== a ? 'impact' : 'none');
  }
  function setFont(g, size) {
    g.font = fontMode === 'none' ? 'bold ' + size + "px 'Anton', 'Impact', 'Arial Narrow', sans-serif"
      : size + "px 'Anton', 'Impact', sans-serif";
  }
  // centered text, horizontally squeezed to maxW (and condensed when only a generic font exists)
  function txt(g, s, x, y, size, maxW, paint) {
    setFont(g, size); g.textAlign = 'center'; g.textBaseline = 'middle';
    const w = g.measureText(s).width;
    let sx = fontMode === 'none' ? 0.8 : 1;
    if (maxW && w * sx > maxW) sx = maxW / w;
    g.save(); g.translate(x, y + (fontMode === 'none' ? size * 0.04 : 0)); g.scale(sx, 1);
    if (paint !== 'stroke') g.fillText(s, 0, 0);
    if (paint === 'stroke' || paint === 'both') g.strokeText(s, 0, 0);
    g.restore();
  }

  // ============================================================ STAGE 1: TEMPLE
  // Dusk mountain temple courtyard: sun behind a pagoda, braziers, polished stone floor.
  const temple = (function () {
    let L = null;
    const BRZ = [150, 1130];
    const SUN = { x: 712, y: 292 };

    function mountain(g, r, base, amp, col, haze, rimA, valley) {
      const n = noise1(r, 128, 0.56), pts = [];
      for (let i = 0; i <= 128; i++) {
        const x = -B + i * (W + 2 * B) / 128, d = Math.abs(x - 640);
        const env = valley ? 0.28 + 0.72 * smooth(90, 600, d) : 1;
        pts.push(x, base - amp * env * (0.62 + 0.38 * n[i]));
      }
      g.beginPath(); g.moveTo(-B, base + 80);
      for (let i = 0; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
      g.lineTo(W + B, base + 80); g.closePath();
      g.fillStyle = vgrad(g, base - amp, base + 60, [[0, col], [1, haze]]); g.fill();
      // sunward rim light along the ridge
      g.beginPath(); g.moveTo(pts[0], pts[1]);
      for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
      g.strokeStyle = hgrad(g, 0, W, [[0, 'rgba(255,170,120,' + rimA * 0.25 + ')'], [SUN.x / W, 'rgba(255,190,130,' + rimA + ')'], [1, 'rgba(255,170,120,' + rimA * 0.25 + ')']]);
      g.lineWidth = 1.6; g.stroke();
      // slope streaks (snow/rock facets catching light)
      g.strokeStyle = 'rgba(255,190,150,' + rimA * 0.18 + ')'; g.lineWidth = 1;
      for (let i = 4; i < pts.length - 4; i += 6) {
        if (pts[i + 1] < pts[i - 1] && pts[i + 1] < pts[i + 3]) {
          const x = pts[i], y = pts[i + 1];
          g.beginPath(); g.moveTo(x, y + 2); g.lineTo(x + 8 + r() * 14, y + 26 + r() * 30); g.stroke();
        }
      }
    }

    function roof(g, cx, ey, hw, h, sil, rim) {
      const tipL = cx - hw - 16, tipR = cx + hw + 16, tipY = ey - 18;
      g.beginPath();
      g.moveTo(tipL, tipY);
      g.quadraticCurveTo(cx - hw * 0.75, ey + 6, cx - hw * 0.45, ey + 5);
      g.lineTo(cx + hw * 0.45, ey + 5);
      g.quadraticCurveTo(cx + hw * 0.75, ey + 6, tipR, tipY);
      g.quadraticCurveTo(cx + hw * 0.62, ey - h * 0.22, cx + hw * 0.3, ey - h);
      g.lineTo(cx - hw * 0.3, ey - h);
      g.quadraticCurveTo(cx - hw * 0.62, ey - h * 0.22, tipL, tipY);
      g.closePath();
      g.fillStyle = sil; g.fill();
      // tile ribs
      g.save(); g.clip();
      g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 1;
      for (let x = cx - hw; x <= cx + hw; x += 9) {
        g.beginPath(); g.moveTo(cx + (x - cx) * 0.32, ey - h); g.lineTo(x + (x - cx) * 0.08, ey + 6); g.stroke();
      }
      g.fillStyle = 'rgba(255,150,90,0.08)'; g.fillRect(cx, ey - h, hw + 20, h + 10);
      g.restore();
      // rim light on the upper edges
      g.beginPath();
      g.moveTo(tipR, tipY);
      g.quadraticCurveTo(cx + hw * 0.62, ey - h * 0.22, cx + hw * 0.3, ey - h);
      g.lineTo(cx - hw * 0.3, ey - h);
      g.quadraticCurveTo(cx - hw * 0.62, ey - h * 0.22, tipL, tipY);
      g.strokeStyle = rim; g.lineWidth = 2; g.stroke();
      // eave underside shadow + ridge horns + bells
      g.fillStyle = 'rgba(10,3,10,0.6)'; g.fillRect(cx - hw * 0.5, ey + 4, hw, 4);
      g.fillStyle = sil;
      poly(g, [cx - hw * 0.3, ey - h, cx - hw * 0.3 - 6, ey - h - 12, cx - hw * 0.3 + 8, ey - h]); g.fill();
      poly(g, [cx + hw * 0.3, ey - h, cx + hw * 0.3 + 6, ey - h - 12, cx + hw * 0.3 - 8, ey - h]); g.fill();
      g.fillStyle = '#5a3a2c';
      ell(g, tipL + 3, tipY + 8, 3, 4); g.fill(); ell(g, tipR - 3, tipY + 8, 3, 4); g.fill();
    }

    function body(g, cx, y0, y1, w, lit) {
      const x0 = cx - w / 2;
      g.fillStyle = '#34161f'; g.fillRect(x0, y0, w, y1 - y0);
      const n = Math.max(3, Math.round(w / 34));
      for (let i = 0; i <= n; i++) {
        const x = x0 + i * w / n;
        g.fillStyle = '#4a1c22'; g.fillRect(x - 3, y0, 6, y1 - y0);
        if (i < n) {
          // lattice panels with faint lamplight
          const px = x + 6, pw = w / n - 12, a = lit * (0.5 + 0.5 * Math.sin(i * 2.1 + y0));
          g.fillStyle = 'rgba(255,140,60,' + (0.08 + a * 0.22) + ')'; g.fillRect(px, y0 + 8, pw, y1 - y0 - 14);
          g.strokeStyle = 'rgba(20,6,10,0.7)'; g.lineWidth = 1;
          for (let k = px + 5; k < px + pw; k += 6) { g.beginPath(); g.moveTo(k, y0 + 8); g.lineTo(k, y1 - 6); g.stroke(); }
          g.beginPath(); g.moveTo(px, (y0 + y1) / 2); g.lineTo(px + pw, (y0 + y1) / 2); g.stroke();
        }
      }
      g.fillStyle = 'rgba(255,170,100,0.35)'; g.fillRect(x0 + w - 3, y0, 3, y1 - y0);
      g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(x0, y0, w, 5);
    }

    function pine(g, r, x, y, flip, scale) {
      const s = scale, f = flip ? -1 : 1;
      g.strokeStyle = '#1b1220'; g.lineCap = 'round';
      g.lineWidth = 16 * s;
      g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + f * 30 * s, y - 90 * s, x - f * 20 * s, y - 160 * s, x + f * 70 * s, y - 250 * s); g.stroke();
      const pads = [[60, -250, 90], [130, -205, 80], [-10, -190, 70], [175, -150, 62], [30, -130, 58], [100, -290, 60]];
      g.lineWidth = 7 * s;
      for (const p of pads) {
        g.beginPath(); g.moveTo(x + f * 20 * s, y + p[1] * s * 0.55 - 70 * s);
        g.quadraticCurveTo(x + f * p[0] * 0.6 * s, y + (p[1] + 20) * s, x + f * p[0] * s, y + p[1] * s); g.stroke();
      }
      for (const p of pads) {
        const px = x + f * p[0] * s, py = y + p[1] * s, pw = p[2] * s;
        for (let k = 0; k < 7; k++) {
          const ex = px + (r() - 0.5) * pw * 1.1, ey = py + (r() - 0.6) * 18 * s, rx = (18 + r() * 22) * s, ry = (7 + r() * 6) * s;
          g.fillStyle = '#1c1524'; ell(g, ex, ey, rx, ry); g.fill();
          g.fillStyle = 'rgba(255,160,130,0.16)'; ell(g, ex + 2 * f, ey - ry * 0.5, rx * 0.8, ry * 0.35); g.fill();
        }
      }
      g.lineCap = 'butt';
    }

    function cliff(g, r, x0, x1, top, right) {
      const n = noise1(r, 16, 0.6), pts = [];
      for (let i = 0; i <= 16; i++) {
        const t = i / 16, y = top + (560 - top) * t;
        const edge = right ? x0 + (x1 - x0) * (0.15 + 0.85 * (1 - t) * 0.4 + 0.1 * n[i]) : x1 - (x1 - x0) * (0.15 + 0.85 * (1 - t) * 0.4 + 0.1 * n[i]);
        pts.push(edge, y);
      }
      g.beginPath();
      g.moveTo(right ? W + B : -B, top - 20);
      for (let i = 0; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
      g.lineTo(right ? W + B : -B, 570); g.closePath();
      g.fillStyle = vgrad(g, top, 560, [[0, '#2a1a2e'], [1, '#1a1020']]); g.fill();
      g.strokeStyle = 'rgba(255,160,120,0.22)'; g.lineWidth = 1.5;
      g.beginPath(); for (let i = 0; i < pts.length; i += 2) (i ? g.lineTo : g.moveTo).call(g, pts[i], pts[i + 1]); g.stroke();
    }

    function statue(g, x, base) {
      const stone = '#46394c', dark = '#2c2333', lite = 'rgba(255,175,120,0.30)';
      // pedestal
      g.fillStyle = '#382c3c'; g.fillRect(x - 62, base - 70, 124, 70);
      g.fillStyle = '#4a3a4a'; g.fillRect(x - 70, base - 78, 140, 12);
      g.fillStyle = '#2a1f2c'; g.fillRect(x - 66, base - 6, 132, 6);
      g.fillStyle = 'rgba(255,175,120,0.18)'; g.fillRect(x - 70, base - 78, 140, 2);
      // plaque
      g.fillStyle = '#2b2126'; g.fillRect(x - 46, base - 56, 92, 34);
      g.strokeStyle = 'rgba(200,150,90,0.45)'; g.lineWidth = 1.5; g.strokeRect(x - 46, base - 56, 92, 34);
      g.fillStyle = 'rgba(214,170,110,0.75)';
      txt(g, 'MASTER OF THE', x, base - 46, 11, 80);
      txt(g, 'FOURTH WIND', x, base - 32, 14, 82);
      const by = base - 78; // statue feet
      // robe
      g.fillStyle = stone;
      g.beginPath(); g.moveTo(x - 44, by - 128); g.lineTo(x + 44, by - 128); g.lineTo(x + 56, by); g.lineTo(x - 56, by); g.closePath(); g.fill();
      g.fillStyle = dark;
      g.beginPath(); g.moveTo(x - 44, by - 128); g.lineTo(x - 18, by - 128); g.lineTo(x - 26, by); g.lineTo(x - 56, by); g.closePath(); g.fill();
      g.strokeStyle = 'rgba(20,12,24,0.6)'; g.lineWidth = 2;
      for (let k = -2; k <= 2; k++) { g.beginPath(); g.moveTo(x + k * 12, by - 70); g.lineTo(x + k * 15, by - 2); g.stroke(); }
      // shoulders + crossed arms
      g.fillStyle = stone; rrect(g, x - 58, by - 160, 116, 44, 18); g.fill();
      g.fillStyle = '#3a2f40'; rrect(g, x - 50, by - 128, 100, 26, 10); g.fill();
      g.strokeStyle = 'rgba(15,8,18,0.7)'; g.beginPath(); g.moveTo(x - 46, by - 116); g.lineTo(x + 44, by - 112); g.stroke();
      // sash
      g.fillStyle = '#3d3044'; g.fillRect(x - 46, by - 96, 92, 10);
      // head
      g.fillStyle = stone; ell(g, x, by - 182, 25, 28); g.fill();
      g.fillStyle = dark; ell(g, x - 8, by - 180, 15, 25); g.fill();
      g.fillStyle = stone; ell(g, x, by - 214, 11, 9); g.fill(); // topknot
      // GAS MASK
      g.fillStyle = '#2a2430'; rrect(g, x - 24, by - 196, 48, 34, 12); g.fill();
      g.fillStyle = '#0e0b12'; ell(g, x - 11, by - 186, 9, 9); g.fill(); ell(g, x + 11, by - 186, 9, 9); g.fill();
      g.strokeStyle = '#6a5a62'; g.lineWidth = 2.5; ell(g, x - 11, by - 186, 9, 9); g.stroke(); ell(g, x + 11, by - 186, 9, 9); g.stroke();
      g.fillStyle = 'rgba(255,200,150,0.55)'; g.fillRect(x + 13, by - 191, 3, 3); g.fillRect(x - 9, by - 191, 3, 3);
      g.fillStyle = '#3b3340'; ell(g, x, by - 164, 12, 11); g.fill();
      g.strokeStyle = '#1a141e'; g.lineWidth = 1.5;
      for (let k = -1; k <= 1; k++) { g.beginPath(); g.moveTo(x - 8, by - 164 + k * 4); g.lineTo(x + 8, by - 164 + k * 4); g.stroke(); }
      // hose to a canister on the belt
      g.strokeStyle = '#2e2733'; g.lineWidth = 6; g.lineCap = 'round';
      g.beginPath(); g.moveTo(x + 6, by - 156); g.bezierCurveTo(x + 40, by - 130, x + 10, by - 110, x + 30, by - 92); g.stroke();
      g.strokeStyle = 'rgba(255,175,120,0.25)'; g.lineWidth = 1.5; g.stroke();
      g.lineCap = 'butt';
      g.fillStyle = '#3e3344'; rrect(g, x + 22, by - 98, 20, 30, 6); g.fill();
      // warm rim on the right (brazier side)
      g.fillStyle = lite;
      g.fillRect(x + 42, by - 150, 3, 30); g.fillRect(x + 50, by - 110, 3, 100);
      ell(g, x + 21, by - 188, 3, 14); g.fill();
    }

    function banner(g, x, y, w, h) {
      // pole + crossbar
      g.fillStyle = '#20141c'; g.fillRect(x + w / 2 - 4, y - 30, 8, 560 - y + 30);
      g.fillRect(x - 14, y - 6, w + 28, 7);
      g.fillStyle = 'rgba(255,170,110,0.3)'; g.fillRect(x + w / 2 + 2, y - 30, 2, 560 - y + 30);
      // cloth with swallow-tail
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + w, y); g.lineTo(x + w, y + h); g.lineTo(x + w / 2, y + h - 20); g.lineTo(x, y + h); g.closePath();
      g.fillStyle = vgrad(g, y, y + h, [[0, '#5c1a24'], [1, '#3e1119']]); g.fill();
      g.strokeStyle = 'rgba(205,150,80,0.65)'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(x + 5, y + 4); g.lineTo(x + w - 5, y + 4); g.lineTo(x + w - 5, y + h - 8); g.lineTo(x + w / 2, y + h - 26); g.lineTo(x + 5, y + h - 8); g.closePath(); g.stroke();
      g.fillStyle = 'rgba(224,180,110,0.85)';
      const words = ['NO', 'BEANS', 'BEYOND', 'THIS', 'POINT'];
      for (let i = 0; i < words.length; i++) txt(g, words[i], x + w / 2, y + 26 + i * 33, i === 1 ? 30 : 22, w - 16);
      // a little bean with a "no" slash
      const cy = y + h - 44;
      g.fillStyle = 'rgba(224,180,110,0.85)'; ell(g, x + w / 2, cy, 9, 6); g.fill();
      g.strokeStyle = 'rgba(224,180,110,0.85)'; g.lineWidth = 2; ell(g, x + w / 2, cy, 14, 14); g.stroke();
      g.beginPath(); g.moveTo(x + w / 2 - 10, cy + 10); g.lineTo(x + w / 2 + 10, cy - 10); g.stroke();
      g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(x, y, w * 0.3, h - 10);
    }

    function brazier(g, x) {
      const top = 470;
      g.strokeStyle = '#24150f'; g.lineWidth = 6; g.lineCap = 'round';
      g.beginPath(); g.moveTo(x - 26, top + 30); g.lineTo(x - 42, 578); g.moveTo(x + 26, top + 30); g.lineTo(x + 42, 578); g.moveTo(x, top + 34); g.lineTo(x, 582); g.stroke();
      g.lineCap = 'butt';
      g.fillStyle = 'rgba(0,0,0,0.45)'; ell(g, x, 582, 60, 7); g.fill();
      // bowl
      g.beginPath(); g.moveTo(x - 50, top); g.quadraticCurveTo(x - 46, top + 40, x, top + 42); g.quadraticCurveTo(x + 46, top + 40, x + 50, top); g.closePath();
      g.fillStyle = vgrad(g, top, top + 42, [[0, '#7a4a2a'], [0.35, '#4a2c1c'], [1, '#22140e']]); g.fill();
      g.strokeStyle = 'rgba(255,170,90,0.5)'; g.lineWidth = 1.5; g.stroke();
      g.fillStyle = '#5a3420'; g.fillRect(x - 52, top - 4, 104, 7);
      g.fillStyle = '#ffb060'; g.fillRect(x - 52, top - 4, 104, 2);
      // coals
      g.fillStyle = '#ff6a1e'; ell(g, x, top - 2, 44, 5); g.fill();
      g.fillStyle = '#ffd28a'; ell(g, x, top - 3, 26, 3); g.fill();
      // banding
      g.strokeStyle = 'rgba(20,10,6,0.7)'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(x - 47, top + 14); g.quadraticCurveTo(x, top + 24, x + 47, top + 14); g.stroke();
    }

    function floor(g, r) {
      const yh = 330, y0 = 552;
      const Y = function (Z) { return yh + (y0 - yh) / Z; };
      const X = function (Xw, y) { return 640 + Xw * (y - yh); };
      const rows = [];
      for (let Z = 1; ; Z -= 0.085) { const y = Y(Z); rows.push(y); if (y > H + B) break; }
      g.fillStyle = '#2f2433'; g.fillRect(-B, y0, W + 2 * B, H - y0 + B);
      for (let i = 0; i < rows.length - 1; i++) {
        const ya = rows[i], yb = rows[i + 1], off = (i % 2) * 0.28;
        for (let k = -9; k <= 9; k++) {
          const xa = k * 0.56 + off, xb = xa + 0.56;
          const v = (r() - 0.5) * 14, d = 1 - i * 0.08;
          const R = 64 + v + 10 * d, G2 = 48 + v + 6 * d, Bc = 62 + v + 8 * d;
          g.fillStyle = 'rgb(' + (R | 0) + ',' + (G2 | 0) + ',' + (Bc | 0) + ')';
          poly(g, [X(xa, ya), ya, X(xb, ya), ya, X(xb, yb), yb, X(xa, yb), yb]); g.fill();
          // bevel highlight on far edge
          g.fillStyle = 'rgba(255,190,150,0.07)';
          poly(g, [X(xa, ya), ya, X(xb, ya), ya, X(xb, ya + 3), ya + 3, X(xa, ya + 3), ya + 3]); g.fill();
          if (r() < 0.12) { // crack
            const cx = X(xa + 0.2 + r() * 0.2, (ya + yb) / 2), cy = (ya + yb) / 2;
            g.strokeStyle = 'rgba(20,12,22,0.55)'; g.lineWidth = 1;
            g.beginPath(); g.moveTo(cx - 14, cy - 3); g.lineTo(cx - 2, cy + 2); g.lineTo(cx + 9, cy - 1); g.lineTo(cx + 18, cy + 4); g.stroke();
          }
        }
      }
      // grout
      g.strokeStyle = 'rgba(18,10,20,0.85)';
      for (let i = 0; i < rows.length; i++) {
        g.lineWidth = 1 + i * 0.5;
        g.beginPath(); g.moveTo(-B, rows[i]); g.lineTo(W + B, rows[i]); g.stroke();
      }
      for (let i = 0; i < rows.length - 1; i++) {
        const ya = rows[i], yb = rows[i + 1], off = (i % 2) * 0.28;
        g.lineWidth = 1 + i * 0.4;
        g.beginPath();
        for (let k = -9; k <= 10; k++) { const xa = k * 0.56 + off; g.moveTo(X(xa, ya), ya); g.lineTo(X(xa, yb), yb); }
        g.stroke();
      }
      // inlaid wind rosette
      g.save(); g.translate(640, 648); g.scale(1, 0.2);
      g.strokeStyle = 'rgba(205,150,110,0.22)'; g.lineWidth = 8;
      g.beginPath(); g.arc(0, 0, 300, 0, TAU); g.stroke();
      g.lineWidth = 4; g.beginPath(); g.arc(0, 0, 250, 0, TAU); g.stroke();
      g.fillStyle = 'rgba(205,150,110,0.12)';
      for (let i = 0; i < 4; i++) {
        const a = i * TAU / 4;
        poly(g, [Math.cos(a) * 240, Math.sin(a) * 240, Math.cos(a + 0.35) * 70, Math.sin(a + 0.35) * 70, 0, 0, Math.cos(a - 0.35) * 70, Math.sin(a - 0.35) * 70]); g.fill();
      }
      g.lineWidth = 3; g.strokeStyle = 'rgba(205,150,110,0.18)';
      for (let i = 0; i < 4; i++) { // four swirls = four winds
        const a = i * TAU / 4 + TAU / 8;
        g.beginPath(); g.arc(Math.cos(a) * 160, Math.sin(a) * 160, 34, a, a + 4.2); g.stroke();
      }
      g.restore();
      // sky reflection on polished stone + depth shading
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = rgrad(g, SUN.x, 560, 420, [[0, 'rgba(255,140,80,0.16)'], [1, 'rgba(255,140,80,0)']]);
      g.fillRect(-B, y0, W + 2 * B, H - y0 + B);
      g.globalCompositeOperation = 'source-over';
      g.fillStyle = vgrad(g, y0, H + B, [[0, 'rgba(240,140,110,0.10)'], [0.15, 'rgba(0,0,0,0)'], [0.6, 'rgba(10,4,14,0.25)'], [1, 'rgba(8,3,12,0.62)']]);
      g.fillRect(-B, y0, W + 2 * B, H - y0 + B);
    }

    function build() {
      const l = layer(), g = l.g, r = rng(4441);
      // sky
      g.fillStyle = vgrad(g, -B, 560, [[0, '#110e28'], [0.22, '#221a40'], [0.42, '#4a2650'], [0.58, '#8c3a50'], [0.72, '#d06a4c'], [0.84, '#eea064'], [1, '#f4b87a']]);
      g.fillRect(-B, -B, W + 2 * B, 600);
      // faint stars high up
      for (let i = 0; i < 60; i++) { g.fillStyle = 'rgba(255,230,255,' + (0.15 + r() * 0.35) + ')'; g.fillRect(r() * W, r() * 170, 1.5, 1.5); }
      // god rays
      g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 11; i++) {
        const a = -Math.PI / 2 + (i - 5) * 0.21 + (r() - 0.5) * 0.08, w = 0.025 + r() * 0.035, R = 900;
        g.fillStyle = 'rgba(255,170,110,' + (0.03 + r() * 0.035) + ')';
        poly(g, [SUN.x, SUN.y, SUN.x + Math.cos(a - w) * R, SUN.y + Math.sin(a - w) * R, SUN.x + Math.cos(a + w) * R, SUN.y + Math.sin(a + w) * R]); g.fill();
      }
      g.fillStyle = rgrad(g, SUN.x, SUN.y, 520, [[0, 'rgba(255,200,130,0.55)'], [0.2, 'rgba(255,150,90,0.25)'], [1, 'rgba(255,120,80,0)']]);
      g.fillRect(-B, -B, W + 2 * B, 620);
      g.globalCompositeOperation = 'source-over';
      // sun disc
      g.fillStyle = rgrad(g, SUN.x, SUN.y, 64, [[0, '#fff4d6'], [0.8, '#ffd08a'], [1, '#ffb56e']]);
      ell(g, SUN.x, SUN.y, 62, 62); g.fill();
      // long streaky clouds, lit from below
      for (let i = 0; i < 13; i++) {
        const y = 125 + r() * 220, x = r() * W, w = 140 + r() * 360, h = 4 + r() * 9;
        const near = 1 - Math.min(1, Math.abs(x - SUN.x) / 700);
        g.fillStyle = 'rgba(255,' + (150 + near * 60 | 0) + ',110,' + (0.25 + near * 0.35) + ')';
        ell(g, x, y + h * 0.5, w * 0.5, h * 0.8); g.fill();
        g.fillStyle = 'rgba(' + (52 + near * 40 | 0) + ',26,58,0.75)'; ell(g, x - 6, y - 1, w * 0.5, h * 0.7); g.fill();
      }
      // mountain range, far to near, with haze between
      mountain(g, r, 470, 250, '#83425f', '#d07a62', 0.55, true);
      g.fillStyle = vgrad(g, 380, 480, [[0, 'rgba(240,140,110,0)'], [1, 'rgba(240,140,110,0.35)']]); g.fillRect(-B, 380, W + 2 * B, 100);
      mountain(g, r, 495, 220, '#5c2c52', '#9a4c5a', 0.45, true);
      g.fillStyle = vgrad(g, 420, 500, [[0, 'rgba(220,120,110,0)'], [1, 'rgba(220,120,110,0.3)']]); g.fillRect(-B, 420, W + 2 * B, 80);
      mountain(g, r, 515, 170, '#3c1f44', '#5a2e4c', 0.4, true);
      // rocky plinth for the pagoda
      g.fillStyle = '#2a1830';
      g.beginPath(); g.moveTo(330, 540); g.quadraticCurveTo(380, 470, 470, 462); g.lineTo(810, 462); g.quadraticCurveTo(900, 470, 960, 540); g.closePath(); g.fill();
      // pagoda (backlit)
      const cx = 640, sil = '#2b1529', rim = 'rgba(255,180,110,0.8)';
      g.fillStyle = sil; g.fillRect(cx - 3, 128, 6, 92);
      for (let i = 0; i < 6; i++) { ell(g, cx, 146 + i * 11, 10 - i * 0.7, 3.2); g.fill(); }
      g.fillStyle = 'rgba(255,190,120,0.7)'; g.fillRect(cx + 2, 128, 1.5, 92);
      body(g, cx, 226, 254, 104, 0.3);
      body(g, cx, 290, 314, 150, 0.4);
      body(g, cx, 350, 376, 200, 0.5);
      body(g, cx, 410, 466, 262, 0.9);
      // door glow on the ground tier
      g.fillStyle = 'rgba(255,150,70,0.45)'; g.fillRect(cx - 22, 426, 44, 40);
      g.fillStyle = 'rgba(255,210,140,0.35)'; g.fillRect(cx - 12, 434, 24, 32);
      roof(g, cx, 222, 92, 30, sil, rim);
      roof(g, cx, 286, 132, 34, sil, rim);
      roof(g, cx, 346, 172, 38, sil, rim);
      roof(g, cx, 406, 214, 42, sil, rim);
      // base platform + steps
      g.fillStyle = '#3a2434'; g.fillRect(cx - 190, 466, 380, 14);
      g.fillStyle = '#2e1c2c'; g.fillRect(cx - 210, 480, 420, 30);
      g.fillStyle = 'rgba(255,170,110,0.18)'; g.fillRect(cx - 190, 466, 380, 2); g.fillRect(cx - 210, 480, 420, 2);
      // mist pooling at the pagoda base
      g.fillStyle = vgrad(g, 440, 512, [[0, 'rgba(230,140,130,0)'], [1, 'rgba(230,140,130,0.30)']]); g.fillRect(-B, 440, W + 2 * B, 72);
      // framing cliffs + pines
      cliff(g, r, -B, 170, 250, false);
      cliff(g, r, 1110, W + B, 300, true);
      pine(g, r, 40, 300, false, 1.0);
      pine(g, r, 1240, 340, true, 0.8);
      // prayer-flag line anchors drawn live; banner + statue
      banner(g, 960, 196, 74, 236);
      statue(g, 330, 552);
      // courtyard wall
      g.fillStyle = vgrad(g, 504, 554, [[0, '#3a2a3c'], [1, '#21182a']]); g.fillRect(-B, 506, W + 2 * B, 48);
      g.fillStyle = '#5a4252'; g.fillRect(-B, 498, W + 2 * B, 10);
      g.fillStyle = 'rgba(255,180,130,0.3)'; g.fillRect(-B, 498, W + 2 * B, 2);
      g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(-B, 508, W + 2 * B, 3);
      for (let x = -10; x < W + B; x += 128) {
        g.strokeStyle = 'rgba(15,8,18,0.5)'; g.lineWidth = 2; g.strokeRect(x + 12, 516, 104, 28);
        g.strokeStyle = 'rgba(255,170,130,0.08)'; g.lineWidth = 1; g.strokeRect(x + 14, 518, 100, 24);
        g.fillStyle = '#2c2030'; g.fillRect(x - 6, 494, 12, 60);
        g.fillStyle = '#5c4454'; g.fillRect(x - 9, 488, 18, 8);
      }
      // floor + wall contact shadow
      floor(g, r);
      g.fillStyle = vgrad(g, 552, 566, [[0, 'rgba(8,3,12,0.6)'], [1, 'rgba(8,3,12,0)']]); g.fillRect(-B, 552, W + 2 * B, 14);
      // braziers (static metal; fire is live)
      for (const x of BRZ) brazier(g, x);
      // a bowl of offered beans at the statue's feet
      g.fillStyle = '#3a2620'; ell(g, 418, 560, 22, 7); g.fill();
      g.fillStyle = '#7a3a28'; for (let i = 0; i < 9; i++) { ell(g, 404 + (i % 5) * 7, 556 - (i > 4 ? 4 : 0), 3.5, 2.2); g.fill(); }
      // dim the fighter band slightly for readability
      g.fillStyle = vgrad(g, 340, 620, [[0, 'rgba(20,8,30,0)'], [0.4, 'rgba(20,8,30,0.18)'], [1, 'rgba(20,8,30,0.1)']]);
      g.fillRect(-B, 340, W + 2 * B, 280);
      vignette(g, 0.55);
      return {
        bg: l.c,
        fire: fireSprite(),
      };
    }

    // one unscaled sprite per brazier: halo around the flame + warm pool on the floor
    function fireSprite() {
      const c = mk(460, 350), g = c.getContext('2d');
      g.fillStyle = rgrad(g, 230, 130, 170, [[0, 'rgba(255,140,50,0.42)'], [0.3, 'rgba(255,140,50,0.2)'], [0.65, 'rgba(255,140,50,0.06)'], [1, 'rgba(255,140,50,0)']]);
      g.fillRect(0, 0, 460, 350);
      g.save(); g.translate(230, 300); g.scale(1, 0.17);
      g.fillStyle = rgrad(g, 0, 0, 230, [[0, 'rgba(255,120,50,0.26)'], [0.4, 'rgba(255,120,50,0.12)'], [1, 'rgba(255,120,50,0)']]);
      g.fillRect(-230, -230, 460, 460); g.restore();
      return c;
    }

    function tongue(ctx, x, y, w, h, sway) {
      ctx.beginPath(); ctx.moveTo(x - w, y);
      ctx.quadraticCurveTo(x - w * 1.05, y - h * 0.45, x + sway, y - h);
      ctx.quadraticCurveTo(x + w * 1.05, y - h * 0.45, x + w, y);
      ctx.closePath(); ctx.fill();
    }

    function draw(ctx, tick) {
      if (!L) L = build();
      const t = tick;
      ctx.drawImage(L.bg, -B, -B);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      // brazier glow, floor pools
      for (let b = 0; b < 2; b++) {
        const x = BRZ[b], f = 0.85 + 0.1 * Math.sin(t * 0.21 + b * 2) + 0.05 * Math.sin(t * 0.53 + b);
        ctx.globalAlpha = f; ctx.drawImage(L.fire, x - 230, 300);
      }
      // flames
      ctx.globalAlpha = 1;
      const cols = ['rgba(255,80,20,0.5)', 'rgba(255,150,40,0.55)', 'rgba(255,232,160,0.75)'];
      for (let b = 0; b < 2; b++) {
        const x = BRZ[b], y = 470;
        ctx.globalAlpha = 1;
        for (let c = 0; c < 3; c++) {
          ctx.fillStyle = cols[c];
          const sc = 1 - c * 0.3;
          for (let i = 0; i < 5; i++) {
            const ph = t * 0.16 + i * 1.9 + b * 4.1;
            const off = (i - 2) * 11 * sc, h = (52 + 22 * Math.sin(ph * 1.3) + 10 * Math.sin(ph * 2.9)) * sc * (1 - Math.abs(i - 2) * 0.2);
            tongue(ctx, x + off, y, (15 - Math.abs(i - 2) * 3) * sc + 2, h, Math.sin(ph) * 8 + 3);
          }
        }
        // embers drifting with the wind
        ctx.fillStyle = 'rgba(255,190,110,0.9)';
        for (let i = 0; i < 9; i++) {
          const p = ((t * 0.7 + i * 41 + b * 13) % 170) / 170;
          const ex = x + (i - 4) * 4 + Math.sin(p * 7 + i) * 14 + p * 40, ey = 455 - p * 230;
          ctx.globalAlpha = (1 - p) * 0.9;
          ctx.fillRect(ex, ey, 2.2, 2.2);
        }
      }
      ctx.restore();
      ctx.save();
      // prayer flags strung from the left pine to the pagoda spire to the banner pole
      const lines = [[90, 150, 640, 170, 44], [640, 170, 998, 162, 40]];
      ctx.strokeStyle = 'rgba(30,16,30,0.9)'; ctx.lineWidth = 1.2;
      const fc = ['#7a2a34', '#2c3a66', '#8a6a3a', '#2a5a5e', '#6a3a6a'];
      for (const ln of lines) {
        ctx.beginPath(); ctx.moveTo(ln[0], ln[1]); ctx.quadraticCurveTo((ln[0] + ln[2]) / 2, Math.max(ln[1], ln[3]) + ln[4], ln[2], ln[3]); ctx.stroke();
        for (let i = 1; i < 12; i++) {
          const u = i / 12, it = 1 - u;
          const qx = it * it * ln[0] + 2 * it * u * (ln[0] + ln[2]) / 2 + u * u * ln[2];
          const qy = it * it * ln[1] + 2 * it * u * (Math.max(ln[1], ln[3]) + ln[4]) + u * u * ln[3];
          const sw = Math.sin(t * 0.06 + i * 0.8 + ln[0]) * 5;
          ctx.fillStyle = fc[i % 5];
          ctx.beginPath(); ctx.moveTo(qx - 9, qy); ctx.lineTo(qx + 9, qy); ctx.lineTo(qx + sw * 0.6 + 3, qy + 22 + sw * 0.3); ctx.lineTo(qx + sw - 3, qy + 22); ctx.closePath(); ctx.fill();
        }
      }
      // drifting blossom petals
      ctx.fillStyle = 'rgba(240,170,190,0.75)';
      for (let i = 0; i < 16; i++) {
        const x = ((i * 97 + t * (0.7 + (i % 3) * 0.3)) % 1360) - 40;
        const y = 120 + ((i * 53 + t * (0.32 + (i % 4) * 0.08)) % 500) + Math.sin(t * 0.05 + i) * 10;
        const s = Math.abs(Math.sin(t * 0.08 + i * 1.3));
        ctx.fillRect(x, y, 3.5, 1 + s * 2.2);
      }
      ctx.restore();
    }
    return { id: 'temple', name: 'TEMPLE OF THE FOUR WINDS', draw: draw, _reset: function () { L = null; } };
  })();

  // ============================================================ STAGE 2: STREET
  // Rainy neon back-alley at 2 a.m.: wet slabs, buzzing signs, a cat on a dumpster.
  const street = (function () {
    let L = null;
    const extra = 600, edge = B + extra;

    function neon(text, size, color, maxW, pad) {
      pad = pad || 36;
      const m = mk(8, 8).getContext('2d'); setFont(m, size);
      let w = m.measureText(text).width * (fontMode === 'none' ? 0.8 : 1);
      if (maxW && w > maxW) w = maxW;
      const c = mk(w + pad * 2, size * 1.3 + pad * 2), g = c.getContext('2d');
      g.lineJoin = 'round';
      g.shadowColor = color; g.shadowBlur = 26; g.strokeStyle = color; g.lineWidth = 5;
      txt(g, text, c.width / 2, c.height / 2, size, w, 'stroke');
      g.shadowBlur = 12; txt(g, text, c.width / 2, c.height / 2, size, w, 'stroke');
      g.shadowBlur = 0; g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 1.6;
      txt(g, text, c.width / 2, c.height / 2, size, w, 'stroke');
      return c;
    }
    function neonVert(letters, size, color, gap) {
      const pad = 34, c = mk(size + pad * 2, letters.length * gap + pad * 2), g = c.getContext('2d');
      g.lineJoin = 'round';
      for (let pass = 0; pass < 3; pass++) {
        g.shadowColor = color; g.shadowBlur = pass === 0 ? 24 : pass === 1 ? 10 : 0;
        g.strokeStyle = pass < 2 ? color : 'rgba(255,255,255,0.85)'; g.lineWidth = pass < 2 ? 5 : 1.6;
        for (let i = 0; i < letters.length; i++) txt(g, letters[i], c.width / 2, pad + gap * (i + 0.5), size, size * 1.1, 'stroke');
      }
      return c;
    }
    // squashed, rippled vertical reflection of a sprite for the wet ground
    function reflect(src, squash) {
      const h = src.height * squash, c = mk(src.width, h + 20), g = c.getContext('2d');
      for (let y = 0; y < h; y += 2) {
        const sy = src.height - (y / h) * src.height;
        const a = 0.4 * (1 - y / h);
        g.globalAlpha = a * (0.75 + 0.25 * Math.sin(y * 0.7));
        g.drawImage(src, 0, sy - 4, src.width, 4, Math.sin(y * 0.23) * 5, y, src.width, 4);
      }
      return c;
    }

    function bricks(g, r, x0, y0, x1, y1, base) {
      g.fillStyle = base; g.fillRect(x0, y0, x1 - x0, y1 - y0);
      g.save(); g.beginPath(); g.rect(x0, y0, x1 - x0, y1 - y0); g.clip();
      for (let y = y0, row = 0; y < y1; y += 12, row++) {
        for (let x = x0 - (row % 2) * 14; x < x1; x += 28) {
          const v = (r() - 0.5) * 0.08;
          g.fillStyle = v > 0 ? 'rgba(255,200,220,' + v + ')' : 'rgba(0,0,0,' + (-v * 1.5) + ')';
          g.fillRect(x + 1, y + 1, 26, 10);
        }
        g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(x0, y + 11, x1 - x0, 1);
      }
      g.restore();
    }
    function windows(g, r, x0, x1, y0, rows, cols, ww, wh, litP) {
      const sx = (x1 - x0) / cols;
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        const x = x0 + i * sx + (sx - ww) / 2, y = y0 + j * (wh + 34);
        g.fillStyle = '#0a0912'; g.fillRect(x - 3, y - 3, ww + 6, wh + 8);
        const lit = r() < litP;
        g.fillStyle = lit ? vgrad(g, y, y + wh, [[0, '#6a4a3a'], [1, '#3a2630']]) : vgrad(g, y, y + wh, [[0, '#1c1a30'], [1, '#100e1c']]);
        g.fillRect(x, y, ww, wh);
        if (lit) { // blinds
          g.fillStyle = 'rgba(0,0,0,0.3)'; for (let k = y + 3; k < y + wh; k += 5) g.fillRect(x, k, ww, 2);
        } else {
          g.fillStyle = 'rgba(160,120,220,0.08)'; poly(g, [x, y, x + ww * 0.5, y, x, y + wh * 0.6]); g.fill();
        }
        g.fillStyle = '#2a2232'; g.fillRect(x - 5, y + wh + 3, ww + 10, 4); // sill
        g.fillStyle = 'rgba(255,90,200,0.12)'; g.fillRect(x - 5, y + wh + 3, ww + 10, 1);
      }
    }

    function build() {
      const l = layer(extra), g = l.g, r = rng(9001);
      // sky + city haze
      g.fillStyle = vgrad(g, -B, 420, [[0, '#05050e'], [0.45, '#0e0c24'], [0.8, '#26143c'], [1, '#3a1a4a']]);
      g.fillRect(-edge, -B, W + 2 * edge, 440);
      // far skyline
      for (let x = -B; x < W + B;) {
        const w = 40 + r() * 90, top = 150 + r() * 170;
        g.fillStyle = r() < 0.5 ? '#100d22' : '#130f28'; g.fillRect(x, top, w, 400);
        for (let wy = top + 8; wy < 420; wy += 9) for (let wx = x + 5; wx < x + w - 5; wx += 8) {
          if (r() < 0.07) { g.fillStyle = r() < 0.6 ? 'rgba(255,200,150,0.4)' : 'rgba(150,200,255,0.35)'; g.fillRect(wx, wy, 3, 4); }
        }
        if (r() < 0.25) { g.fillStyle = '#100d22'; g.fillRect(x + w / 2 - 1, top - 30, 2, 30); }
        x += w + r() * 8;
      }
      g.fillStyle = vgrad(g, 220, 420, [[0, 'rgba(90,40,120,0)'], [1, 'rgba(120,50,130,0.45)']]); g.fillRect(-B, 220, W + 2 * B, 200);

      // The camera can see beyond both walls on a wide phone. Continue the
      // streetscape there without duplicating neon lettering or the alley cat.
      const side = rng(217);
      for (const left of [true, false]) {
        const x = left ? -edge : W + B, y = left ? 160 : 120;
        bricks(g, side, x, y, x + extra, 556, left ? '#2a1620' : '#231420');
        g.fillStyle = left ? '#1a0e16' : '#160c14'; g.fillRect(x, y - 10, extra, 14);
        windows(g, side, x, x + extra, y + 30, 2, 6, 48, 54, .25);
        const door = left ? -210 : W + 75;
        g.fillStyle = '#100b16'; g.fillRect(door, 394, 145, 165);
        g.fillStyle = '#221d2b'; g.fillRect(door + 9, 404, 127, 152);
        g.fillStyle = '#080813';
        for (let k = 0; k < 3; k++) g.fillRect(door + 18 + k * 39, 416, 31, 39);
        for (let k = 0; k < 4; k++) g.fillRect(door + 45, 503 + k * 6, 54, 3);
        g.fillStyle = '#9b7a65'; g.fillRect(door + 109, 477, 16, 5);
        g.fillStyle = rgrad(g, door + 72, 391, 105, [[0, 'rgba(255,162,88,.38)'],[1, 'rgba(255,162,88,0)']]);
        g.fillRect(door - 36, 293, 216, 211);
        g.fillStyle = '#ffcc88'; g.fillRect(door + 57, 388, 30, 4);
      }

      // ---- deep alley gap in the center (x 560..720)
      g.fillStyle = vgrad(g, 120, 552, [[0, '#120f22'], [1, '#07060d']]); g.fillRect(560, 120, 160, 440);
      g.fillStyle = '#0b0a14'; poly(g, [560, 120, 600, 250, 600, 520, 560, 552]); g.fill();
      g.fillStyle = '#0e0c18'; poly(g, [720, 120, 680, 250, 680, 520, 720, 552]); g.fill();
      g.fillStyle = vgrad(g, 250, 520, [[0, '#1a1428'], [1, '#100c18']]); g.fillRect(600, 250, 80, 270);
      // far lamp at the end of the alley
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = rgrad(g, 640, 330, 110, [[0, 'rgba(255,170,90,0.4)'], [1, 'rgba(255,140,80,0)']]); g.fillRect(560, 220, 160, 320);
      g.globalCompositeOperation = 'source-over';
      g.fillStyle = '#ffd6a0'; g.fillRect(636, 326, 8, 4);
      g.fillStyle = '#16121e'; g.fillRect(630, 322, 20, 4);
      // chain-link fence at alley end
      g.strokeStyle = 'rgba(120,110,140,0.25)'; g.lineWidth = 1;
      for (let x = 600; x < 680; x += 6) { g.beginPath(); g.moveTo(x, 420); g.lineTo(x + 30, 520); g.moveTo(x + 30, 420); g.lineTo(x, 520); g.stroke(); }
      g.fillStyle = '#08070e'; poly(g, [560, 552, 600, 520, 680, 520, 720, 552]); g.fill();
      g.fillStyle = 'rgba(255,170,90,0.12)'; ell(g, 640, 532, 30, 4); g.fill();

      // ---- building A (left): brick, diner at street level
      bricks(g, r, -B, 160, 560, 556, '#2a1620');
      g.fillStyle = '#1a0e16'; g.fillRect(-B, 150, 580, 14); // cornice
      g.fillStyle = 'rgba(255,120,200,0.12)'; g.fillRect(-B, 162, 580, 2);
      windows(g, r, 20, 540, 186, 1, 6, 46, 54, 0.3);
      // diner window
      g.fillStyle = '#120a10'; g.fillRect(120, 418, 360, 128);
      g.fillStyle = vgrad(g, 424, 540, [[0, '#4a2a26'], [1, '#241418']]); g.fillRect(128, 424, 344, 116);
      g.fillStyle = 'rgba(255,170,110,0.18)'; g.fillRect(128, 424, 344, 30);
      // booths + a lonely customer silhouette
      g.fillStyle = '#160c10';
      for (let i = 0; i < 4; i++) { g.fillRect(140 + i * 86, 488, 60, 52); g.fillRect(150 + i * 86, 478, 40, 12); }
      ell(g, 330, 470, 11, 13); g.fill(); g.fillRect(316, 482, 28, 30);
      g.fillStyle = 'rgba(255,200,150,0.12)'; for (let x = 128; x < 472; x += 86) g.fillRect(x, 424, 2, 116);
      g.strokeStyle = 'rgba(255,220,200,0.08)'; g.lineWidth = 14; g.beginPath(); g.moveTo(160, 540); g.lineTo(230, 424); g.stroke();
      // hand-painted window text
      g.fillStyle = 'rgba(255,210,170,0.55)';
      txt(g, 'TODAY: BEANS', 300, 442, 18, 200);
      txt(g, 'TOMORROW: MORE BEANS', 300, 462, 12, 200);
      // awning
      g.fillStyle = '#3a1022';
      poly(g, [100, 400, 500, 400, 512, 418, 88, 418]); g.fill();
      for (let x = 100; x < 500; x += 40) { g.fillStyle = '#521632'; poly(g, [x, 400, x + 20, 400, x + 22, 418, x - 2, 418]); g.fill(); }
      g.fillStyle = 'rgba(255,80,180,0.25)'; g.fillRect(88, 417, 424, 2);
      // vending machine
      g.fillStyle = '#141824'; g.fillRect(14, 430, 82, 124);
      g.fillStyle = vgrad(g, 440, 520, [[0, '#3a5a74'], [1, '#1c2a3a']]); g.fillRect(22, 444, 50, 74);
      g.fillStyle = '#7a3a28';
      for (let j = 0; j < 4; j++) for (let i = 0; i < 3; i++) { rrect(g, 26 + i * 16, 450 + j * 18, 11, 13, 2); g.fill(); }
      g.fillStyle = 'rgba(200,230,255,0.6)'; txt(g, 'BEANS', 47, 436, 11, 48);
      g.fillStyle = '#0a0c12'; g.fillRect(24, 528, 46, 14); g.fillRect(78, 460, 10, 24);
      // wanted poster next to the alley
      g.save(); g.translate(508, 446); g.rotate(-0.04);
      g.fillStyle = '#8a7c66'; g.fillRect(-28, -40, 56, 76);
      g.fillStyle = '#3a2c22'; txt(g, 'WANTED', 0, -30, 13, 50);
      g.fillStyle = '#4a3e34'; ell(g, 0, -6, 11, 13); g.fill(); g.fillRect(-14, 6, 28, 8);
      g.fillStyle = '#3a2c22'; txt(g, 'THE BEAN', 0, 22, 10, 50); txt(g, 'BANDIT', 0, 31, 9, 50);
      g.fillStyle = 'rgba(0,0,0,0.25)'; poly(g, [28, -40, 28, -20, 14, -40]); g.fill();
      g.restore();

      // ---- building C (right): taller brick, fire escape, shutter shop
      bricks(g, r, 720, 120, W + B, 556, '#231420');
      g.fillStyle = '#160c14'; g.fillRect(712, 110, 600, 14);
      g.fillStyle = 'rgba(120,230,255,0.12)'; g.fillRect(712, 122, 600, 2);
      windows(g, r, 760, 1280, 150, 2, 5, 50, 60, 0.25);
      // fire escape
      g.strokeStyle = '#07060c'; g.lineWidth = 3;
      for (const py of [234, 328]) {
        g.fillStyle = '#0a0910'; g.fillRect(744, py, 260, 6);
        g.beginPath(); for (let x = 746; x <= 1002; x += 12) { g.moveTo(x, py); g.lineTo(x, py - 30); } g.stroke();
        g.fillRect(744, py - 32, 260, 3);
        g.fillStyle = 'rgba(120,230,255,0.25)'; g.fillRect(744, py - 32, 260, 1); g.fillRect(744, py, 260, 1);
      }
      g.lineWidth = 3; g.beginPath(); g.moveTo(780, 328); g.lineTo(860, 234); g.moveTo(800, 328); g.lineTo(880, 234); g.stroke();
      for (let k = 0; k < 8; k++) { g.beginPath(); g.moveTo(780 + k * 10, 328 - k * 11.7); g.lineTo(800 + k * 10, 328 - k * 11.7); g.stroke(); }
      g.beginPath(); g.moveTo(960, 334); g.lineTo(960, 420); g.moveTo(984, 334); g.lineTo(984, 420); g.stroke();
      for (let y = 344; y < 420; y += 12) { g.beginPath(); g.moveTo(960, y); g.lineTo(984, y); g.stroke(); }
      // drain pipe
      g.fillStyle = '#100c16'; g.fillRect(1236, 120, 10, 436);
      g.fillStyle = 'rgba(120,230,255,0.18)'; g.fillRect(1236, 120, 2, 436);
      // rolled-down shutter
      g.fillStyle = '#16141e'; g.fillRect(756, 410, 340, 146);
      g.fillStyle = vgrad(g, 416, 556, [[0, '#2c2a38'], [1, '#1a1824']]); g.fillRect(764, 418, 324, 138);
      for (let y = 420; y < 556; y += 7) { g.fillStyle = 'rgba(0,0,0,0.4)'; g.fillRect(764, y, 324, 2); g.fillStyle = 'rgba(180,200,255,0.05)'; g.fillRect(764, y + 2, 324, 1); }
      g.fillStyle = 'rgba(210,215,235,0.2)';
      txt(g, 'CLOSED.', 836, 446, 22, 130); txt(g, 'GONE FOR', 836, 474, 18, 130); txt(g, 'TACOS.', 836, 500, 22, 130);
      // gas meters + the sign that matters
      g.fillStyle = '#1a1c24'; g.fillRect(1120, 474, 100, 76);
      for (let i = 0; i < 3; i++) {
        g.fillStyle = '#2e323c'; rrect(g, 1126 + i * 32, 486, 26, 34, 4); g.fill();
        g.fillStyle = '#9aa0a8'; ell(g, 1139 + i * 32, 498, 8, 8); g.fill();
        g.strokeStyle = '#20232a'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(1139 + i * 32, 498); g.lineTo(1143 + i * 32, 493); g.stroke();
        g.fillStyle = '#3a3e48'; g.fillRect(1136 + i * 32, 520, 6, 30);
      }
      g.fillStyle = '#2a2e38'; g.fillRect(1112, 540, 116, 6);
      g.fillStyle = '#c8c2b6'; g.fillRect(1118, 428, 104, 38);
      g.fillStyle = '#a8282a'; g.fillRect(1118, 428, 104, 13);
      g.fillStyle = '#efe6d8'; txt(g, 'DANGER', 1170, 435, 11, 90);
      g.fillStyle = '#2a1a1a'; txt(g, 'NO OPEN FLAMES', 1170, 454, 15, 96);
      g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(1118, 462, 104, 4);
      // dumpster
      g.save(); g.translate(96, 0);
      g.fillStyle = '#1a2230'; poly(g, [830, 486, 1010, 486, 1004, 552, 836, 552]); g.fill();
      g.fillStyle = '#222c3c'; poly(g, [824, 478, 1016, 478, 1010, 490, 830, 490]); g.fill();
      g.fillStyle = 'rgba(120,230,255,0.22)'; g.fillRect(824, 478, 192, 1.5);
      g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 2; for (let x = 860; x < 1000; x += 30) { g.beginPath(); g.moveTo(x, 494); g.lineTo(x, 548); g.stroke(); }
      g.fillStyle = 'rgba(200,210,230,0.18)'; txt(g, 'NO DUMPING', 920, 516, 14, 120);
      // cat silhouette (eyes live)
      g.fillStyle = '#07060b';
      ell(g, 962, 464, 18, 14); g.fill(); ell(g, 950, 448, 10, 9); g.fill();
      poly(g, [943, 443, 945, 432, 950, 441]); g.fill(); poly(g, [952, 441, 957, 432, 958, 444]); g.fill();
      g.strokeStyle = '#07060b'; g.lineWidth = 4; g.lineCap = 'round';
      g.beginPath(); g.moveTo(978, 470); g.quadraticCurveTo(998, 472, 994, 490); g.stroke(); g.lineCap = 'butt';
      g.restore();
      // trash bags
      g.fillStyle = '#0c0c14'; ell(g, 1126, 542, 26, 14); g.fill(); ell(g, 898, 542, 22, 14); g.fill(); ell(g, 74, 546, 20, 10); g.fill();
      g.fillStyle = 'rgba(160,200,255,0.12)'; ell(g, 1120, 533, 10, 3); g.fill();

      // ---- power lines over the alley
      g.strokeStyle = 'rgba(5,4,10,0.9)'; g.lineWidth = 1.5;
      for (const w of [[-B, 205, W + B, 175, 60], [-B, 225, W + B, 205, 48], [400, 160, 900, 120, 40]]) {
        g.beginPath(); g.moveTo(w[0], w[1]); g.quadraticCurveTo((w[0] + w[2]) / 2, Math.max(w[1], w[3]) + w[4], w[2], w[3]); g.stroke();
      }
      // a pair of sneakers hanging off a wire
      g.fillStyle = '#0a0812'; g.strokeStyle = 'rgba(5,4,10,0.9)';
      g.beginPath(); g.moveTo(612, 256); g.lineTo(606, 280); g.moveTo(612, 256); g.lineTo(620, 284); g.stroke();
      rrect(g, 598, 280, 14, 8, 3); g.fill(); rrect(g, 614, 284, 14, 8, 3); g.fill();

      // ---- neon sign boxes / unlit tubes (lit state is live)
      const S = {};
      S.beans = neon('BEANS', 74, '#ff3aa0', 280);
      S.hrs = neon('24 HRS', 30, '#3ae6ff', 130, 26);
      S.chili = neonVert(['C', 'H', 'I', 'L', 'I'], 40, '#3ae6ff', 44);
      S.open = neon('OPEN', 22, '#ff4a5a', 70, 20);
      S.pos = {
        beans: [280, 320], hrs: [440, 372], chili: [1034, 260], open: [180, 448],
      };
      // brackets
      g.fillStyle = '#0c0a12'; g.fillRect(130, 280, 300, 6); g.fillRect(150, 268, 4, 18); g.fillRect(410, 268, 4, 18);
      g.fillStyle = '#100c18'; rrect(g, 1010, 150, 48, 236, 6); g.fill();
      g.fillRect(1058, 168, 30, 5); g.fillRect(1058, 360, 30, 5);
      g.strokeStyle = 'rgba(58,230,255,0.25)'; g.lineWidth = 1.5; rrect(g, 1010, 150, 48, 236, 6); g.stroke();
      // dim tubes so the 'off' frames read as unlit glass
      g.globalAlpha = 0.18;
      for (const k of ['beans', 'hrs', 'chili', 'open']) g.drawImage(S[k], S.pos[k][0] - S[k].width / 2, S.pos[k][1] - S[k].height / 2);
      g.globalAlpha = 1;

      // ---- step + wet concrete slabs
      g.fillStyle = '#14121c'; g.fillRect(-edge, 548, W + 2 * edge, 10);
      g.fillStyle = 'rgba(255,100,200,0.2)'; g.fillRect(-B, 548, 560 + B, 1.5);
      g.fillStyle = 'rgba(100,220,255,0.2)'; g.fillRect(720, 548, 600, 1.5);
      const yh = 340, y0 = 558;
      const Y = function (Z) { return yh + (y0 - yh) / Z; }, X = function (xw, y) { return 640 + xw * (y - yh); };
      g.fillStyle = vgrad(g, y0, H + B, [[0, '#15131f'], [1, '#0a0910']]); g.fillRect(-edge, y0, W + 2 * edge, H - y0 + B);
      const rows = []; for (let Z = 1; ; Z -= 0.11) { const y = Y(Z); rows.push(y); if (y > H + B) break; }
      for (let i = 0; i < rows.length - 1; i++) for (let k = -8; k <= 8; k++) {
        const ya = rows[i], yb = rows[i + 1], v = (r() - 0.5) * 0.07;
        g.fillStyle = v > 0 ? 'rgba(160,150,200,' + v + ')' : 'rgba(0,0,0,' + (-v * 2) + ')';
        poly(g, [X(k * 0.7, ya), ya, X(k * 0.7 + 0.7, ya), ya, X(k * 0.7 + 0.7, yb), yb, X(k * 0.7, yb), yb]); g.fill();
      }
      g.strokeStyle = 'rgba(0,0,0,0.6)';
      for (let i = 0; i < rows.length; i++) { g.lineWidth = 1 + i * 0.6; g.beginPath(); g.moveTo(-edge, rows[i]); g.lineTo(W + edge, rows[i]); g.stroke(); }
      g.lineWidth = 2; g.beginPath();
      for (let k = -8; k <= 9; k++) { g.moveTo(X(k * 0.7, y0), y0); g.lineTo(X(k * 0.7, H + B), H + B); }
      g.stroke();
      // painted lane stripes converging toward the alley
      g.fillStyle = 'rgba(200,200,220,0.10)';
      for (const xs of [-0.25, 0.25]) poly(g, [X(xs - 0.03, y0), y0, X(xs + 0.03, y0), y0, X(xs + 0.03, H + B), H + B, X(xs - 0.03, H + B), H + B]), g.fill();
      // manhole + storm drain
      g.save(); g.translate(930, 668); g.scale(1, 0.24);
      g.fillStyle = '#0c0b12'; g.beginPath(); g.arc(0, 0, 84, 0, TAU); g.fill();
      g.strokeStyle = 'rgba(160,160,200,0.22)'; g.lineWidth = 6; g.beginPath(); g.arc(0, 0, 76, 0, TAU); g.stroke();
      g.lineWidth = 4; for (let k = -3; k <= 3; k++) { g.beginPath(); g.moveTo(k * 18, -60); g.lineTo(k * 18, 60); g.stroke(); }
      g.restore();
      g.fillStyle = '#07060c'; poly(g, [250, 586, 380, 586, 384, 596, 246, 596]); g.fill();
      g.fillStyle = 'rgba(160,160,200,0.18)'; for (let x = 256; x < 378; x += 10) g.fillRect(x, 587, 3, 8);
      // puddles: darker glassy pools that catch the neon
      const puddles = [[300, 640, 170, 22], [640, 600, 120, 12], [1060, 620, 150, 18], [140, 700, 140, 20], [780, 700, 200, 24]];
      for (const p of puddles) {
        g.fillStyle = 'rgba(24,16,44,0.4)'; ell(g, p[0], p[1], p[2], p[3]); g.fill();
        g.strokeStyle = 'rgba(160,170,220,0.12)'; g.lineWidth = 1.5; ell(g, p[0], p[1], p[2] - 2, p[3] - 1); g.stroke();
      }
      // static colored sheen on the wet ground under each side
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = rgrad(g, 280, 600, 340, [[0, 'rgba(255,60,160,0.12)'], [1, 'rgba(255,60,160,0)']]); g.fillRect(-B, y0, 700, 200);
      g.fillStyle = rgrad(g, 1034, 600, 300, [[0, 'rgba(60,220,255,0.10)'], [1, 'rgba(60,220,255,0)']]); g.fillRect(700, y0, 620, 200);
      g.fillStyle = rgrad(g, 640, 560, 120, [[0, 'rgba(255,170,90,0.10)'], [1, 'rgba(255,170,90,0)']]); g.fillRect(500, y0, 280, 120);
      g.globalCompositeOperation = 'source-over';
      // pull the fighter band down a touch
      g.fillStyle = vgrad(g, 380, 620, [[0, 'rgba(6,4,14,0)'], [0.35, 'rgba(6,4,14,0.22)'], [1, 'rgba(6,4,14,0.12)']]); g.fillRect(-edge, 380, W + 2 * edge, 240);
      g.fillStyle = vgrad(g, y0 + 60, H + B, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.5)']]); g.fillRect(-edge, y0 + 60, W + 2 * edge, H - y0);
      vignette(g, 0.6, extra);

      // reflections of each sign (blitted live with the sign's flicker)
      const R = {};
      R.beans = reflect(S.beans, 0.9); R.hrs = reflect(S.hrs, 0.9); R.chili = reflect(S.chili, 0.42); R.open = reflect(S.open, 0.8);
      R.pos = { beans: [280, 598], hrs: [440, 586], chili: [1034, 576], open: [180, 566] };
      return { bg: l.c, S: S, R: R, puffs: [glowSprite(35, '150,140,190', 0.16), glowSprite(55, '150,140,190', 0.14), glowSprite(75, '150,140,190', 0.12)], red: glowSprite(14, '255,60,60', 0.9) };
    }

    function signAlpha(name, t) {
      if (name === 'beans') {
        const f = t % 420;
        if ((f > 200 && f < 205) || (f > 211 && f < 214) || (f > 330 && f < 333)) return 0.15;
        return 0.93 + 0.07 * Math.sin(t * 0.9);
      }
      if (name === 'hrs') {
        const f = t % 150;
        return (f > 60 && f < 64) || (f > 70 && f < 90 && (f & 2)) ? 0.1 : 0.9 + 0.1 * Math.sin(t * 1.3);
      }
      if (name === 'open') return (t % 97 < 6) ? 0.2 : 0.85;
      return 0.9 + 0.1 * Math.sin(t * 0.11);
    }

    function draw(ctx, tick) {
      if (!L) L = build();
      const t = tick;
      ctx.drawImage(L.bg, -edge, -B);
      ctx.save();
      // neon signs + their wet-ground reflections
      for (const k of ['beans', 'hrs', 'chili', 'open']) {
        const a = signAlpha(k, t), s = L.S[k], p = L.S.pos[k], rf = L.R[k], rp = L.R.pos[k];
        ctx.globalAlpha = a; ctx.drawImage(s, p[0] - s.width / 2, p[1] - s.height / 2);
        ctx.globalAlpha = a * 0.55; ctx.drawImage(rf, rp[0] - rf.width / 2, rp[1]);
      }
      // blinking red beacon on the far tower
      ctx.globalAlpha = (t % 120) < 50 ? 0.9 : 0.15;
      ctx.drawImage(L.red, 1160 - 14, 140 - 14);
      // cat eyes (blink now and then)
      const bl = t % 260;
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#ffc860';
      const eh = bl < 8 ? 0.4 : 2.2;
      ctx.fillRect(1041, 447 - eh / 2, 3, eh); ctx.fillRect(1048, 447 - eh / 2, 3, eh);
      // steam from the manhole
      for (let i = 0; i < 5; i++) {
        const p = ((t * 0.5 + i * 40) % 200) / 200, sp = L.puffs[p < 0.3 ? 0 : p < 0.65 ? 1 : 2];
        ctx.globalAlpha = Math.sin(p * Math.PI) * 0.9;
        ctx.drawImage(sp, (930 + Math.sin(p * 4 + i) * 20 + p * 30 - sp.width / 2) | 0, (660 - p * 190 - sp.height / 2) | 0);
      }
      // rain: far layer, near layer
      ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(150,160,210,0.22)'; ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < 170; i++) {
        const x = ((i * 137.5 + t * 2.5) % (1340 + 2 * extra)) - 30 - extra, y = ((i * 211 + t * 13) % 800) - 40;
        ctx.moveTo(x, y); ctx.lineTo(x - 3, y + 16);
      }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(190,200,240,0.32)'; ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let i = 0; i < 85; i++) {
        const x = ((i * 173.3 + t * 4) % (1360 + 2 * extra)) - 40 - extra, y = ((i * 307 + t * 22) % 820) - 50;
        ctx.moveTo(x, y); ctx.lineTo(x - 6, y + 30);
      }
      ctx.stroke();
      // splashes on the ground
      ctx.strokeStyle = 'rgba(190,200,240,0.35)'; ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < 18; i++) {
        const per = 26 + (i % 5) * 4, ph = (t + i * 17) % per, p = ph / per;
        const cyc = Math.floor((t + i * 17) / per);
        const x = ((i * 271 + cyc * 397) % 1240) + 20, y = 566 + ((i * 89 + cyc * 53) % 150);
        const sc = 0.5 + (y - 560) / 160;
        ctx.moveTo(x + 10 * p * sc, y); ctx.ellipse(x, y, 10 * p * sc + 0.1, 2.5 * p * sc + 0.1, 0, 0, TAU);
      }
      ctx.stroke();
      ctx.restore();
    }
    return { id: 'street', wide: true, name: 'BEAN STREET, 2 A.M.', draw: draw, _reset: function () { L = null; } };
  })();

  // ============================================================ STAGE 3: SWAMP
  // Moonlit teal marsh: cypress silhouettes, a bait shack on stilts, a plank dock, swamp gas bubbling.
  const swamp = (function () {
    let L = null;
    const MOON = { x: 935, y: 182 };
    const POOLS = [[250, 528], [1150, 530], [700, 512]];

    function cypress(g, r, x, base, h, w, col) {
      g.fillStyle = col;
      g.beginPath(); g.moveTo(x - w * 0.18, base);
      g.lineTo(x - w * 0.12, base - h * 0.55);
      for (let k = 0; k <= 10; k++) {
        const a = Math.PI + k * Math.PI / 10, rr = w * (0.5 + r() * 0.2);
        g.lineTo(x + Math.cos(a) * rr, base - h * 0.62 + Math.sin(a) * h * 0.42);
      }
      g.lineTo(x + w * 0.12, base - h * 0.55); g.lineTo(x + w * 0.18, base); g.closePath(); g.fill();
    }

    function moss(g, r, x, y, len) {
      g.strokeStyle = 'rgba(52,86,88,0.5)'; g.lineWidth = 1.2;
      for (let i = 0; i < 14; i++) {
        const sx = x + (r() - 0.5) * 40, l = len * (0.3 + r() * 0.8), sw = (r() - 0.5) * 12;
        g.beginPath(); g.moveTo(sx, y); g.bezierCurveTo(sx + sw, y + l * 0.3, sx - sw, y + l * 0.7, sx + sw * 0.5, y + l); g.stroke();
      }
    }

    function bigTree(g, r, x, flip) {
      const f = flip ? -1 : 1;
      g.fillStyle = '#050f13';
      // flared trunk + knees
      g.beginPath();
      g.moveTo(x - f * 40, 560); g.quadraticCurveTo(x - f * 10, 480, x + f * 10, 300);
      g.lineTo(x + f * 30, -B); g.lineTo(x + f * 120, -B);
      g.quadraticCurveTo(x + f * 80, 200, x + f * 90, 420); g.quadraticCurveTo(x + f * 110, 520, x + f * 170, 560);
      g.closePath(); g.fill();
      for (let i = 0; i < 3; i++) { const kx = x + f * (190 + i * 34); poly(g, [kx - 8, 556, kx, 520 + r() * 12, kx + 8, 556]); g.fill(); }
      // moonlit rim on the trunk
      g.strokeStyle = 'rgba(150,220,220,0.14)'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(x + f * 112, -B); g.quadraticCurveTo(x + f * 76, 200, x + f * 86, 420); g.stroke();
      // branches
      g.strokeStyle = '#050f13'; g.lineCap = 'round';
      const br = [[60, 120, 380, 60, 14], [80, 220, 300, 170, 10], [70, 60, 520, 30, 9]];
      for (const b of br) {
        g.lineWidth = b[4];
        g.beginPath(); g.moveTo(x + f * b[0], b[1]); g.quadraticCurveTo(x + f * (b[0] + b[2]) * 0.5, b[3] - 30, x + f * b[2], b[3]); g.stroke();
      }
      g.lineCap = 'butt';
      // hanging moss
      for (let i = 0; i < 9; i++) {
        const u = r(), b = br[i % 3];
        const mx = x + f * (b[0] + (b[2] - b[0]) * u), my = b[1] + (b[3] - b[1]) * u - 10;
        moss(g, r, mx, my, 60 + r() * 90);
      }
    }

    function build() {
      const l = layer(), g = l.g, r = rng(777);
      // night sky
      g.fillStyle = vgrad(g, -B, 520, [[0, '#02070d'], [0.4, '#06151f'], [0.75, '#0d2c38'], [1, '#174250']]);
      g.fillRect(-B, -B, W + 2 * B, 540);
      for (let i = 0; i < 110; i++) {
        const x = r() * W, y = r() * 330, d = Math.hypot(x - MOON.x, y - MOON.y);
        if (d < 120) continue;
        g.fillStyle = 'rgba(210,240,240,' + (0.12 + r() * 0.5) + ')'; g.fillRect(x, y, r() < 0.1 ? 2 : 1.2, r() < 0.1 ? 2 : 1.2);
      }
      // moon + halo
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = rgrad(g, MOON.x, MOON.y, 340, [[0, 'rgba(150,220,220,0.35)'], [0.25, 'rgba(110,190,200,0.14)'], [1, 'rgba(80,160,180,0)']]);
      g.fillRect(MOON.x - 340, MOON.y - 340, 680, 680);
      g.globalCompositeOperation = 'source-over';
      g.fillStyle = rgrad(g, MOON.x - 12, MOON.y - 12, 60, [[0, '#f4fbf6'], [0.7, '#d6ebe6'], [1, '#b8d6d2']]);
      ell(g, MOON.x, MOON.y, 50, 50); g.fill();
      g.fillStyle = 'rgba(140,175,175,0.35)';
      for (const c of [[-14, -8, 9], [12, 10, 12], [18, -16, 6], [-6, 22, 7], [-24, 12, 5]]) { ell(g, MOON.x + c[0], MOON.y + c[1], c[2], c[2]); g.fill(); }
      // thin clouds across the moon
      for (let i = 0; i < 4; i++) {
        const cx = MOON.x - 220 + r() * 440, cy = MOON.y - 10 + r() * 80;
        for (let k = 0; k < 12; k++) {
          const x = cx + (r() - 0.5) * 280, y = cy + (r() - 0.5) * 16, w = 40 + r() * 90;
          g.fillStyle = 'rgba(8,26,34,0.2)'; ell(g, x, y + 2, w, 4 + r() * 4); g.fill();
          g.fillStyle = 'rgba(160,215,215,0.045)'; ell(g, x, y - 2, w * 0.9, 3); g.fill();
        }
      }
      // far tree line (hazy)
      for (let x = -B; x < W + B; x += 16 + r() * 20) cypress(g, r, x, 478, 60 + r() * 90, 22 + r() * 18, '#0f2c36');
      g.fillStyle = '#0f2c36'; g.fillRect(-B, 440, W + 2 * B, 40);
      g.fillStyle = vgrad(g, 400, 480, [[0, 'rgba(120,190,195,0)'], [1, 'rgba(120,190,195,0.22)']]); g.fillRect(-B, 400, W + 2 * B, 80);
      // nearer tree line
      for (let x = -B; x < W + B; x += 40 + r() * 70) {
        if (x > 760 && x < 1050) continue; // keep the shack area open to the moon
        cypress(g, r, x, 488, 120 + r() * 140, 34 + r() * 26, '#0a1f27');
      }
      g.fillStyle = '#0a1f27'; g.fillRect(-B, 470, W + 2 * B, 20);
      // water
      g.fillStyle = vgrad(g, 482, 556, [[0, '#0f2f3a'], [1, '#061820']]); g.fillRect(-B, 482, W + 2 * B, 76);
      g.strokeStyle = 'rgba(140,210,210,0.10)'; g.lineWidth = 1;
      for (let i = 0; i < 40; i++) { const y = 486 + r() * 64, x = r() * W, w = 20 + r() * 80; g.beginPath(); g.moveTo(x, y); g.lineTo(x + w, y); g.stroke(); }
      // moon path on the water (static base; shimmer is live)
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = vgrad(g, 484, 556, [[0, 'rgba(170,230,225,0.28)'], [1, 'rgba(170,230,225,0.04)']]);
      poly(g, [MOON.x - 18, 484, MOON.x + 18, 484, MOON.x + 60, 556, MOON.x - 60, 556]); g.fill();
      g.globalCompositeOperation = 'source-over';
      // bait shack on stilts
      const sx = 790, sy = 352;
      g.fillStyle = '#081820';
      for (const px of [sx + 10, sx + 70, sx + 140, sx + 196]) g.fillRect(px, sy + 96, 8, 70);
      g.fillStyle = '#0d222a'; g.fillRect(sx - 10, sy + 92, 230, 8); // porch deck
      g.fillStyle = vgrad(g, sy, sy + 96, [[0, '#13303a'], [1, '#0c222a']]); g.fillRect(sx, sy, 200, 96);
      g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 1.5;
      for (let x = sx + 12; x < sx + 200; x += 12) { g.beginPath(); g.moveTo(x, sy); g.lineTo(x, sy + 94); g.stroke(); }
      g.fillStyle = '#08161c'; poly(g, [sx - 20, sy + 6, sx + 100, sy - 46, sx + 222, sy + 6, sx + 222, sy + 14, sx - 20, sy + 14]); g.fill();
      g.strokeStyle = 'rgba(190,240,235,0.35)'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(sx - 20, sy + 6); g.lineTo(sx + 100, sy - 46); g.lineTo(sx + 222, sy + 6); g.stroke();
      g.fillStyle = '#08161c'; g.fillRect(sx + 150, sy - 50, 14, 30); // stovepipe
      // lit window
      g.fillStyle = '#1a0e08'; g.fillRect(sx + 26, sy + 30, 40, 32);
      g.fillStyle = vgrad(g, sy + 32, sy + 60, [[0, '#ffb066'], [1, '#c8642a']]); g.fillRect(sx + 29, sy + 33, 34, 26);
      g.fillStyle = '#1a0e08'; g.fillRect(sx + 45, sy + 33, 2, 26); g.fillRect(sx + 29, sy + 45, 34, 2);
      // door
      g.fillStyle = '#071318'; g.fillRect(sx + 120, sy + 32, 34, 60);
      // sign board
      g.fillStyle = '#2a2420'; g.fillRect(sx + 4, sy + 66, 108, 22);
      g.fillStyle = 'rgba(210,200,170,0.72)'; txt(g, 'BAIT & BEANS', sx + 58, sy + 77, 15, 100);
      // reflection of the shack and window in the water
      g.fillStyle = 'rgba(4,14,18,0.55)'; g.fillRect(sx - 10, 520, 230, 34);
      g.fillStyle = 'rgba(255,150,80,0.16)'; g.fillRect(sx + 29, 524, 34, 20);
      // reeds / cattails at the water edge
      for (let i = 0; i < 70; i++) {
        let x = r() * W; if (x > 380 && x < 560) x += 300;
        const h = 30 + r() * 60, lean = (r() - 0.5) * 14;
        g.strokeStyle = '#06141a'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(x, 556); g.quadraticCurveTo(x + lean * 0.3, 556 - h * 0.6, x + lean, 556 - h); g.stroke();
        if (r() < 0.3) { g.fillStyle = '#2a1e18'; rrect(g, x + lean - 3, 556 - h - 2, 6, 16, 3); g.fill(); }
      }
      // lily pads
      for (let i = 0; i < 12; i++) { g.fillStyle = '#0c2a30'; const x = r() * W, y = 500 + r() * 46; ell(g, x, y, 12 + r() * 8, 3); g.fill(); }
      // framing trees
      bigTree(g, r, 0, false);
      bigTree(g, r, 1290, true);
      // warning sign stuck in the bog
      g.save(); g.translate(300, 470); g.rotate(-0.06);
      g.fillStyle = '#1a1612'; g.fillRect(-4, -10, 8, 96);
      g.fillStyle = '#3a342c'; g.fillRect(-82, -62, 164, 74);
      g.strokeStyle = 'rgba(0,0,0,0.4)'; g.lineWidth = 1; for (let y = -48; y < 12; y += 15) { g.beginPath(); g.moveTo(-82, y); g.lineTo(82, y); g.stroke(); }
      g.fillStyle = 'rgba(170,190,180,0.18)'; g.fillRect(-82, -62, 164, 2);
      g.fillStyle = '#9a3a32'; txt(g, 'DANGER!', 0, -46, 20, 140);
      g.fillStyle = 'rgba(210,205,185,0.8)'; txt(g, 'SWAMP GAS', 0, -22, 18, 150);
      txt(g, 'NO OPEN FLAMES', 0, 0, 14, 150);
      g.restore();
      // dock pilings at the back edge
      for (const px of [96, 470, 812, 1186]) {
        g.fillStyle = '#141a1e'; g.fillRect(px - 9, 486, 18, 70);
        g.fillStyle = 'rgba(170,220,220,0.22)'; g.fillRect(px + 5, 486, 3, 70);
        g.fillStyle = '#1c2428'; ell(g, px, 486, 9, 3); g.fill();
        g.strokeStyle = '#3a3226'; g.lineWidth = 2.5; g.beginPath(); g.moveTo(px - 10, 506); g.lineTo(px + 10, 510); g.moveTo(px - 10, 512); g.lineTo(px + 10, 516); g.stroke();
      }
      // ---- plank dock
      const yh = 330, y0 = 554;
      const X = function (xw, y) { return 640 + xw * (y - yh); };
      g.fillStyle = '#101418'; g.fillRect(-B, y0 - 4, W + 2 * B, H - y0 + B + 4);
      const pw = 0.17;
      for (let k = -24; k <= 24; k++) {
        const xa = k * pw, xb = xa + pw - 0.012, v = r();
        const R = 44 + v * 14, G2 = 46 + v * 12, Bc = 50 + v * 10;
        g.fillStyle = 'rgb(' + (R | 0) + ',' + (G2 | 0) + ',' + (Bc | 0) + ')';
        poly(g, [X(xa, y0), y0, X(xb, y0), y0, X(xb, H + B), H + B, X(xa, H + B), H + B]); g.fill();
        // grain
        g.strokeStyle = 'rgba(0,0,0,0.18)'; g.lineWidth = 1;
        for (let q = 0; q < 2; q++) { const u = xa + (0.2 + r() * 0.6) * pw; g.beginPath(); g.moveTo(X(u, y0), y0); g.lineTo(X(u, H + B), H + B); g.stroke(); }
        // butt joints + nails
        const jy = y0 + 20 + r() * 140;
        g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(X(xa, jy), jy); g.lineTo(X(xb, jy), jy); g.stroke();
        g.fillStyle = 'rgba(180,200,200,0.25)';
        for (const ny of [y0 + 30, y0 + 105]) { g.fillRect(X(xa + pw * 0.25, ny), ny, 2, 1.5); g.fillRect(X(xa + pw * 0.7, ny), ny, 2, 1.5); }
      }
      // cross beam at the dock's back edge
      g.fillStyle = '#1a2024'; g.fillRect(-B, y0 - 6, W + 2 * B, 8);
      g.fillStyle = 'rgba(190,235,230,0.25)'; g.fillRect(-B, y0 - 6, W + 2 * B, 1.5);
      // moonlight sheen on the planks (from upper right), depth falloff
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = rgrad(g, MOON.x, 590, 500, [[0, 'rgba(120,190,200,0.16)'], [1, 'rgba(120,190,200,0)']]);
      g.fillRect(-B, y0, W + 2 * B, H - y0 + B);
      g.globalCompositeOperation = 'source-over';
      g.fillStyle = vgrad(g, y0, H + B, [[0, 'rgba(120,180,190,0.08)'], [0.2, 'rgba(0,0,0,0)'], [1, 'rgba(0,6,10,0.65)']]);
      g.fillRect(-B, y0, W + 2 * B, H - y0 + B);
      // a crate of beans and a coil of rope on the dock
      g.fillStyle = '#2c2620'; g.fillRect(1060, 548, 70, 50);
      g.fillStyle = '#3a3228'; g.fillRect(1060, 548, 70, 6);
      g.strokeStyle = 'rgba(0,0,0,0.4)'; g.lineWidth = 2; g.strokeRect(1063, 556, 64, 40);
      g.beginPath(); g.moveTo(1063, 556); g.lineTo(1127, 596); g.stroke();
      g.fillStyle = 'rgba(200,190,160,0.55)'; txt(g, 'BEANS', 1095, 576, 15, 50);
      g.fillStyle = 'rgba(0,0,0,0.45)'; ell(g, 1095, 600, 44, 5); g.fill();
      g.strokeStyle = '#3a3024'; g.lineWidth = 3;
      for (let i = 0; i < 4; i++) { ell(g, 186, 588, 26 - i * 5, 7 - i * 1.2); g.stroke(); }
      // mist strip sprite (tileable-ish soft blobs)
      const mist = mk(1600, 170), mg = mist.getContext('2d');
      for (let i = 0; i < 70; i++) {
        const x = r() * 1600, y = 50 + r() * 70, rx = 80 + r() * 160, ry = 18 + r() * 26;
        for (const ox of [x, x - 1600, x + 1600]) {
          mg.fillStyle = rgrad(mg, ox, y, rx, [[0, 'rgba(150,205,205,0.07)'], [1, 'rgba(150,205,205,0)']]);
          mg.save(); mg.translate(ox, y); mg.scale(1, ry / rx); mg.translate(-ox, -y); mg.fillRect(ox - rx, y - rx, rx * 2, rx * 2); mg.restore();
        }
      }
      g.globalAlpha = 0.85; g.drawImage(mist, -200, 392); g.drawImage(mist, 1400, 392); g.globalAlpha = 1;
      // band dimming + vignette
      g.fillStyle = vgrad(g, 360, 620, [[0, 'rgba(0,8,12,0)'], [0.4, 'rgba(0,8,12,0.2)'], [1, 'rgba(0,8,12,0.1)']]); g.fillRect(-B, 360, W + 2 * B, 260);
      vignette(g, 0.65);

      return {
        bg: l.c, mist: mist,
        fly: glowSprite(12, '170,240,240', 0.9),
        lamp: glowSprite(90, '255,150,70', 0.5),
        lampRef: (function () { const c = mk(120, 36), q = c.getContext('2d'); q.translate(60, 18); q.scale(1, 0.3); q.fillStyle = rgrad(q, 0, 0, 60, [[0, 'rgba(255,150,70,0.3)'], [1, 'rgba(255,150,70,0)']]); q.fillRect(-60, -60, 120, 120); return c; })(),
      };
    }

    function draw(ctx, tick) {
      if (!L) L = build();
      const t = tick;
      ctx.drawImage(L.bg, -B, -B);
      ctx.save();
      // moon shimmer on the water
      ctx.fillStyle = 'rgba(200,245,240,0.5)';
      for (let i = 0; i < 12; i++) {
        const y = 488 + i * 5.6, w = (8 + i * 3.5) * (0.6 + 0.4 * Math.sin(t * 0.07 + i * 1.7));
        ctx.fillRect(MOON.x - w / 2 + Math.sin(t * 0.05 + i) * (3 + i), y, w, 1.5);
      }
      // swamp-gas pools: rings + rising bubbles
      ctx.strokeStyle = 'rgba(150,220,215,0.55)'; ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let p = 0; p < POOLS.length; p++) {
        const px = POOLS[p][0], py = POOLS[p][1];
        for (let i = 0; i < 4; i++) {
          const per = 70 + i * 13, ph = ((t + i * 29 + p * 41) % per) / per;
          const bx = px + Math.sin(i * 2.3 + p) * 22;
          if (ph < 0.7) { // bubble swelling on the surface
            const rr = 1 + ph * 7;
            ctx.moveTo(bx + rr, py - rr * 0.6); ctx.arc(bx, py - rr * 0.6, rr, 0, TAU);
          } else { // pop -> ring
            const q = (ph - 0.7) / 0.3, rr = 6 + q * 22;
            ctx.moveTo(bx + rr, py); ctx.ellipse(bx, py, rr, rr * 0.22, 0, 0, TAU);
          }
        }
      }
      ctx.stroke();
      // lantern on the shack porch, swaying
      const ang = Math.sin(t * 0.035) * 0.16, lx = 1004 + Math.sin(ang) * 30, ly = 352 + Math.cos(ang) * 30;
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.8 + 0.08 * Math.sin(t * 0.3) + 0.05 * Math.sin(t * 0.77);
      ctx.drawImage(L.lamp, lx - 90, ly + 8 - 90);
      ctx.drawImage(L.lampRef, (lx - 60) | 0, 518);
      ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
      ctx.strokeStyle = '#08161c'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(1004, 352); ctx.lineTo(lx, ly); ctx.stroke();
      ctx.fillStyle = '#0a1418'; ctx.fillRect(lx - 7, ly, 14, 4); ctx.fillRect(lx - 6, ly + 18, 12, 3);
      ctx.fillStyle = '#ffc070'; ctx.fillRect(lx - 5, ly + 4, 10, 14);
      // drifting mist (two depths)
      const m = L.mist, o2 = (t * 0.4) % 1600;
      ctx.globalAlpha = 0.8;
      ctx.drawImage(m, (o2 - 1600) | 0, 462); ctx.drawImage(m, o2 | 0, 462);
      // fireflies (pale aqua, never fart-green)
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 14; i++) {
        const x = 120 + ((i * 89) % 1040) + Math.sin(t * 0.011 * (1 + i % 3) + i) * 60;
        const y = 220 + ((i * 47) % 280) + Math.sin(t * 0.017 * (1 + i % 2) + i * 2) * 30;
        const a = 0.5 + 0.5 * Math.sin(t * 0.06 + i * 1.9);
        ctx.globalAlpha = a * a;
        ctx.drawImage(L.fly, x - 12, y - 12);
      }
      ctx.restore();
    }
    return { id: 'swamp', name: 'THE MISTY MARSH', draw: draw, _reset: function () { L = null; } };
  })();

  // ------------------------------------------------------------ registry
  const stages = [temple, street, swamp];
  function wrap(st) {
    const inner = st.draw;
    return {
      id: st.id, name: st.name, wide: !!st.wide,
      draw: function (ctx, tick) {
        if (fontMode === null) fontMode = detectFont();
        ctx.save();
        try { inner(ctx, tick | 0); } finally { ctx.restore(); }
      },
    };
  }
  FF.stages = stages.map(wrap);

  // If a webfont (Anton) finishes loading later, redraw the prerendered signs with it.
  if (document.fonts && document.fonts.addEventListener) {
    document.fonts.addEventListener('loadingdone', function () {
      const m = detectFont();
      if (fontMode !== null && m !== fontMode) { fontMode = m; for (const s of stages) s._reset(); }
    });
  }
})();
