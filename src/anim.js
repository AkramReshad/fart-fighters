// ===== FART FIGHTERS — skeletons, poses and fighter drawing =====
(function () {
  const FF = window.FF, sim = FF.sim, CH = sim.CH, M = sim.M, GY = sim.GY;
  const D2R = Math.PI / 180, HP = Math.PI / 2;
  const OUT = '#110011';

  // every sprite colour is snapped to the 16-levels-per-channel arcade palette so flat areas stay flat
  const q4 = (v) => Math.max(0, Math.min(255, Math.round(v / 17) * 17));
  const hx = (v) => (v < 16 ? '0' : '') + v.toString(16);
  const shadeCache = {};
  function shade(hex, k) {
    const key = hex + k; if (shadeCache[key]) return shadeCache[key];
    const n = parseInt(hex.slice(1), 16);
    return (shadeCache[key] = '#' + hx(q4(((n >> 16) & 255) * k)) + hx(q4(((n >> 8) & 255) * k)) + hx(q4((n & 255) * k)));
  }

  // ---------- builds ----------
  const MALE = { T: 68, neck: 6, hr: 15.5, UA: 34, FA: 31, TH: 43, SH: 43, foot: 18, rUA: [14.5, 11.5], rFA: [11, 8.5], rTH: [16.5, 12.5], rSH: [11.5, 8],
    hb: 15, wb: 13, cb: 20, cf: 29, wf: 14, hf: 15, delt: 15, fist: 10, butt: 12.5 };
  const FEM = { T: 58, neck: 8, hr: 14.5, UA: 31, FA: 29, TH: 47, SH: 47, foot: 15, rUA: [8, 7], rFA: [6.8, 5.2], rTH: [13.5, 9.5], rSH: [8.8, 6],
    hb: 12.5, wb: 8.5, cb: 10.5, cf: 16.5, wf: 8.5, hf: 12.5, delt: 8.5, fist: 7, butt: 11 };
  const HUGE = { T: 72, neck: 9, hr: 15.5, UA: 36, FA: 32, TH: 40, SH: 40, foot: 19, rUA: [19, 15], rFA: [15, 11], rTH: [19, 14], rSH: [13, 9.5],
    hb: 18, wb: 19, cb: 25, cf: 36, wf: 22, hf: 18, delt: 18, fist: 12, butt: 15 };

  const LOOK = {
    rex: { bd: MALE, skin: '#e2a877', hair: '#f4d24c', top: 'bare', pants: '#2a2f3d', shin: '#2a2f3d', foot: '#5a2d22', fist: '#c8392b', band: '#c8392b',
      belt: '#e8642c', hairStyle: 'spiky', acc: '#e8642c', ribbons: [{ at: 'neck', n: 6, seg: 9, w0: 9, w1: 4, col: '#e8642c' }] },
    gas: { bd: Object.assign({}, MALE, { rUA: [12, 9.5], rFA: [9.5, 7.5], cf: 24, cb: 17, delt: 12.5, T: 70, TH: 46, SH: 46 }), skin: '#f1cdb0', hair: '#dfe7f0', top: 'coat', coat: '#1c2a5c',
      pants: '#ece7da', shin: '#231a14', foot: '#231a14', fist: '#f6f2e8', band: '#e4b53e', belt: '#e4b53e', hairStyle: 'long', acc: '#e4b53e', ua: '#1c2a5c', fa: '#1c2a5c',
      ribbons: [{ at: 'headBack', n: 7, seg: 9, w0: 10, w1: 3, col: '#dfe7f0' }, { at: 'hipBack', n: 5, seg: 11, w0: 16, w1: 10, col: '#1c2a5c' }] },
    vip: { bd: FEM, skin: '#f3ccaa', hair: '#1c1a2e', top: 'suit', coat: '#5f2c8f', pants: '#5f2c8f', shin: '#17141f', foot: '#17141f', fist: '#17141f', band: '#b8f43c',
      belt: '#b8f43c', hairStyle: 'pony', acc: '#b8f43c', fa: '#17141f', fem: 1, lips: '#c2355a',
      ribbons: [{ at: 'headTop', n: 9, seg: 9, w0: 11, w1: 3, col: '#1c1a2e', tip: '#d83a9a' }] },
    kir: { bd: Object.assign({}, FEM, { rUA: [9.5, 8], rFA: [7.8, 6], cf: 17.5, delt: 10 }), skin: '#b97b50', hair: '#d93a30', top: 'tank', coat: '#56693a', pants: '#b79c68', shin: '#b79c68',
      foot: '#1f1f22', fist: '#3c3125', band: '#3c3125', belt: '#2b2b2b', hairStyle: 'bob', acc: '#40d8e0', fem: 1, lips: '#8e3b32', boot: '#1f1f22',
      ribbons: [{ at: 'headBack', n: 4, seg: 7, w0: 6, w1: 3, col: '#56693a' }] },
    tit: { bd: HUGE, skin: '#8c5b3d', hair: '#1a1410', top: 'bare', pants: '#18181c', shin: '#c9cad6', foot: '#c9cad6', fist: '#8c5b3d', band: '#f0c040', belt: '#f0c040',
      hairStyle: 'bald', acc: '#f0c040', th: '#8c5b3d', bigBelt: 1,
      ribbons: [{ at: 'shoulder', n: 6, seg: 13, w0: 30, w1: 38, col: '#7c1622' }] },
  };

  // ---------- poses: [lean, head, frontArm s,e, backArm s,e, frontLeg h,k, backLeg h,k] ----------
  const P = {
    stance: [10, 0, 35, 100, 5, 115, 24, 32, -10, 22],
    stance2: [13, 0, 38, 96, 8, 110, 27, 40, -12, 30],
    w1: [10, 0, 38, 98, 2, 112, 42, 18, -32, 12], w2: [10, 0, 34, 102, 6, 116, 12, 55, -6, 8],
    w3: [10, 0, 32, 104, 8, 118, -22, 14, 32, 38], w4: [10, 0, 36, 100, 4, 114, 4, 8, 12, 62],
    crouch: [26, -12, 42, 108, 16, 118, 78, 118, 22, 124],
    jumpUp: [6, 0, 70, 70, -20, 70, 55, 95, 12, 75], jumpDn: [10, 0, 110, 30, -70, 30, 32, 42, -12, 34],
    jabW: [12, 0, 30, 115, 10, 116, 30, 36, -25, 25], jab: [20, 0, 90, 3, -12, 124, 36, 36, -29, 22],
    jab2W: [4, 0, 40, 110, -30, 130, 30, 36, -25, 25], jab2: [27, 0, 15, 125, 94, 2, 42, 42, -32, 14],
    kickW: [-4, 0, 30, 100, -20, 100, 72, 95, -8, 10], kick: [-22, 4, 25, 85, -45, 60, 104, 3, -6, 12],
    cp: [32, -12, 86, 4, 16, 122, 78, 118, 22, 124],
    sweepW: [30, -14, 40, 80, -10, 60, 70, 80, 28, 126], sweep: [-28, -10, -30, 30, -70, 20, 84, 0, 30, 128],
    jp: [26, -6, 100, 8, -30, 95, 42, 85, -10, 62], jk: [-14, 4, 28, 92, -42, 52, 68, 6, 4, 108],
    hit: [-20, -16, -22, 42, -52, 30, 22, 30, -30, 20], hit2: [30, 22, 42, 62, 22, 72, 26, 42, -25, 32],
    block: [0, 6, 62, 128, 52, 124, 30, 36, -25, 25], cblock: [22, 0, 62, 128, 52, 124, 78, 118, 22, 124],
    airhit: [-28, -22, -62, 20, -104, 10, 62, 32, 22, 22],
    down: [0, -6, 14, 12, -24, 10, 14, 12, -6, 22], koPose: [0, -10, 60, 20, -70, 30, 30, 30, -16, 50],
    getup: [40, -20, 30, 30, -10, 20, 80, 110, 30, 100],
    win1: [-6, -8, 146, 16, 20, 100, 12, 6, -12, 6], win2: [-8, -10, 154, 22, 24, 104, 12, 6, -12, 6],
    flex: [0, -4, 100, 118, -100, -118, 16, 8, -16, 8],
    toot: [68, -50, 30, 5, 38, 5, 16, 14, 6, 10], tootC: [80, -58, 34, 12, 42, 12, 24, 34, 12, 28], tootF: [70, -46, 26, 2, 34, 2, 12, 6, 2, 4],
    tootUp: [96, -70, 20, 8, 28, 6, 26, 40, 10, 30],
    rush: [72, -55, 96, 2, -44, 22, -14, 10, -44, 34], upper: [-6, -12, 172, 4, -30, 72, 22, 22, -12, 62],
    land: [30, -12, 40, 60, 10, 70, 70, 100, 10, 96],
    ball: [44, 22, 62, 95, 42, 95, 104, 124, 84, 124], spin: [8, 0, 92, 6, -92, -6, 22, 18, -22, 18],
    swing: [48, -30, 104, 18, -62, 22, 42, 32, -30, 12],
    slam: [58, -30, 70, 40, 50, 40, 80, 60, 40, 80],
    flyKick: [-36, 12, -32, 32, -82, 22, 96, 0, 44, 112], cyclone: [2, 0, 102, 0, -102, 0, 86, 2, -8, 34],
    dash: [62, -44, -62, 12, -74, 12, 52, 62, -42, 22],
    slide: [-44, 24, -42, 22, -72, 32, 88, 2, 62, 84], rocket: [0, 0, 166, 8, 152, 8, 6, 4, -6, 10],
    fly: [82, -72, 102, 0, 96, 0, -8, 6, -16, 12],
    backRun1: [36, -34, 62, 92, 42, 92, 34, 44, -32, 30], backRun2: [36, -34, 42, 92, 62, 92, -24, 20, 30, 50],
    sit: [-12, 0, 124, 20, 104, 20, 86, 22, 76, 20], tuck: [20, 10, 60, 90, 40, 90, 90, 110, 70, 110],
    charge: [16, 0, 62, 122, 52, 122, 62, 92, -42, 92], blast: [-12, -22, 152, 22, -152, -22, 52, 72, -42, 72],
    intro: [0, 0, 8, 12, -8, 14, 8, 4, -8, 4],
  };

  // keyframes: [t, poseName, rot?]
  const A = {
    idle: { loop: 56, k: [[0, 'stance'], [28, 'stance2'], [56, 'stance']] },
    walk: { loop: 32, k: [[0, 'w1'], [8, 'w2'], [16, 'w3'], [24, 'w4'], [32, 'w1']] },
    crouch: { k: [[0, 'stance'], [4, 'crouch']] },
    jab: { k: [[0, 'jabW'], [4, 'jab'], [7, 'jab'], [15, 'stance']] },
    jab2: { k: [[0, 'jab2W'], [6, 'jab2'], [10, 'jab2'], [22, 'stance']] },
    kick: { k: [[0, 'stance'], [5, 'kickW'], [8, 'kick'], [13, 'kick'], [20, 'kickW'], [28, 'stance']] },
    cp: { k: [[0, 'crouch'], [4, 'cp'], [7, 'cp'], [15, 'crouch']] },
    sweep: { k: [[0, 'crouch'], [5, 'sweepW'], [8, 'sweep'], [13, 'sweep'], [31, 'crouch']] },
    jp: { k: [[0, 'jumpUp'], [5, 'jp'], [60, 'jp']] },
    jk: { k: [[0, 'jumpUp'], [6, 'jk'], [60, 'jk']] },
    dud: { k: [[0, 'stance'], [6, 'tootC'], [14, 'tootC'], [22, 'stance']], turn: [2, 16] },
    getup: { k: [[0, 'down', -90], [6, 'getup', -30], [12, 'crouch', 0], [18, 'stance']] },
    win: { loop: 60, k: [[0, 'stance'], [10, 'win1'], [35, 'win2'], [60, 'win1']] },
    rex_sn: { k: [[0, 'stance'], [9, 'toot'], [18, 'tootC'], [21, 'tootF'], [36, 'tootF'], [48, 'stance']] },
    rex_ss: { k: [[0, 'stance'], [6, 'crouch'], [9, 'rush'], [27, 'rush'], [36, 'land'], [44, 'stance']] },
    rex_sd: { k: [[0, 'stance'], [5, 'crouch'], [8, 'upper'], [30, 'upper'], [40, 'jumpDn'], [185, 'jumpDn'], [188, 'land'], [200, 'stance']] },
    rex_sx: { k: [[0, 'stance'], [8, 'toot'], [28, 'tootC'], [31, 'tootF'], [86, 'tootF'], [100, 'toot'], [112, 'stance']] },
    gas_sn: { k: [[0, 'stance'], [7, 'swing', -30], [16, 'swing', 40], [26, 'swing', 30], [44, 'stance', 0]] },
    gas_ss: { k: [[0, 'stance'], [5, 'crouch'], [7, 'ball', 0], [37, 'ball', 720], [185, 'ball', 720], [188, 'land', 720], [200, 'stance', 720]] },
    gas_sd: { k: [[0, 'stance'], [6, 'spin'], [28, 'spin'], [42, 'stance']], spin: [6, 28] },
    gas_sx: { k: [[0, 'stance'], [9, 'crouch'], [12, 'upper', 0], [30, 'tuck', 0], [52, 'slam', 360], [170, 'slam', 360], [173, 'land', 360], [200, 'stance', 360]] },
    vip_sn: { k: [[0, 'stance'], [6, 'toot'], [11, 'tootC'], [13, 'tootF'], [20, 'tootC'], [23, 'tootF'], [30, 'toot'], [38, 'stance']] },
    vip_ss: { k: [[0, 'stance'], [5, 'crouch'], [8, 'flyKick'], [185, 'flyKick'], [190, 'land'], [200, 'stance']] },
    vip_sd: { k: [[0, 'stance'], [5, 'crouch'], [8, 'cyclone'], [185, 'cyclone'], [188, 'land'], [200, 'stance']], spin: [6, 187] },
    vip_sx: { k: [[0, 'stance'], [8, 'crouch'], [11, 'dash'], [24, 'dash'], [30, 'stance'], [62, 'stance'], [70, 'flex'], [86, 'stance']] },
    kir_sn: { k: [[0, 'stance'], [7, 'toot'], [12, 'tootUp'], [15, 'tootUp'], [30, 'toot'], [42, 'stance']] },
    kir_ss: { k: [[0, 'stance'], [5, 'crouch'], [8, 'slide'], [26, 'slide'], [40, 'crouch']] },
    kir_sd: { k: [[0, 'stance'], [6, 'crouch'], [9, 'rocket'], [200, 'rocket']] },
    kir_sx: { k: [[0, 'stance'], [8, 'crouch'], [11, 'rocket'], [26, 'rocket'], [32, 'fly'], [76, 'fly'], [84, 'jumpDn'], [185, 'jumpDn'], [188, 'land'], [200, 'stance']] },
    tit_sn: { k: [[0, 'stance'], [10, 'toot'], [22, 'tootC'], [25, 'tootF'], [42, 'tootF'], [56, 'stance']] },
    tit_ss: { k: [[0, 'stance'], [8, 'backRun1'], [14, 'backRun2'], [20, 'backRun1'], [26, 'backRun2'], [32, 'backRun1'], [52, 'stance']] },
    tit_sd: { k: [[0, 'stance'], [5, 'crouch'], [8, 'tuck'], [20, 'sit'], [175, 'sit'], [178, 'sit'], [192, 'crouch'], [200, 'stance']] },
    tit_sx: { k: [[0, 'stance'], [10, 'charge'], [52, 'charge'], [56, 'blast'], [100, 'blast'], [134, 'stance']] },
  };
  const TURN = {};
  for (const id in M) if (M[id].turn) TURN[id] = M[id].turn;
  TURN.dud = [2, 16];

  function sampleKeys(an, t) {
    const k = an.k;
    if (an.loop) t = t % an.loop;
    if (t <= k[0][0]) return { p: P[k[0][1]].slice(), rot: k[0][2] || 0 };
    for (let i = 0; i < k.length - 1; i++) {
      const a = k[i], b = k[i + 1];
      if (t <= b[0]) {
        let u = (t - a[0]) / Math.max(1, b[0] - a[0]);
        u = u * u * (3 - 2 * u);
        const pa = P[a[1]], pb = P[b[1]], out = new Array(10);
        for (let j = 0; j < 10; j++) out[j] = pa[j] + (pb[j] - pa[j]) * u;
        const ra = a[2] || 0, rb = b[2] === undefined ? ra : b[2];
        return { p: out, rot: ra + (rb - ra) * (b[2] === undefined ? 0 : u) + (b[2] === undefined ? 0 : 0) };
      }
    }
    const l = k[k.length - 1];
    return { p: P[l[1]].slice(), rot: l[2] || 0 };
  }

  // what the fighter should look like right now
  function targetPose(f, S) {
    let an = null, t = f.t, r = null, turn = 1, spin = 0, expr = 'n', snap = false;
    switch (f.st) {
      case 'idle': r = S.phase === 'intro' && S.pt < 40 ? { p: P.intro.slice(), rot: 0 } : sampleKeys(A.idle, S.frame + f.ch * 9); break;
      case 'walk': { const back = (f.vx > 0 ? 1 : -1) !== f.f; r = sampleKeys(A.walk, back ? 3200 - t * 0.9 : t * 1.15); break; }
      case 'crouch': r = sampleKeys(A.crouch, t); break;
      case 'jump': r = { p: (f.vy < -3 ? P.jumpUp : P.jumpDn).slice(), rot: 0 }; break;
      case 'atk': {
        an = A[f.mv] || A.jab; r = sampleKeys(an, t); snap = true;
        const tr = TURN[f.mv];
        if (tr) { const u = t < tr[0] ? 0 : t < tr[0] + 5 ? (t - tr[0]) / 5 : t < tr[1] ? 1 : t < tr[1] + 5 ? 1 - (t - tr[1]) / 5 : 0; turn = 1 - 2 * u; }
        if (an.spin && t >= an.spin[0] && t <= an.spin[1]) spin = (t - an.spin[0]) * 0.75;
        if (M[f.mv].sp || M[f.mv].sup || f.mv === 'dud') expr = 's';
        break;
      }
      case 'hit': r = { p: ((f.t >> 1) % 2 ? P.hit : P.hit).slice(), rot: 0 }; expr = 'h'; snap = f.t < 2; break;
      case 'block': r = { p: (f.cr ? P.cblock : P.block).slice(), rot: 0 }; snap = f.t < 2; break;
      case 'airhit': r = { p: P.airhit.slice(), rot: Math.max(-95, -30 - f.t * 4) }; expr = 'h'; break;
      case 'down': r = { p: P.down.slice(), rot: -90 }; expr = 'h'; break;
      case 'ko': r = { p: P.koPose.slice(), rot: sim.airborne(f) ? Math.max(-100, -20 - f.t * 5) : -90 }; expr = 'h'; break;
      case 'getup': r = sampleKeys(A.getup, t); break;
      case 'win': r = sampleKeys(A.win, t); expr = 'w'; break;
      default: r = { p: P.stance.slice(), rot: 0 };
    }
    r.turn = turn; r.spin = spin; r.expr = expr; r.snap = snap;
    return r;
  }

  // ---------- forward kinematics ----------
  function skeleton(p, bd, rot) {
    const lean = p[0] * D2R, ha = (p[0] * 0.45 + p[1]) * D2R;
    const sh = { x: bd.T * Math.sin(lean), y: -bd.T * Math.cos(lean) };
    const hd = { x: sh.x + (bd.neck + bd.hr) * Math.sin(ha), y: sh.y - (bd.neck + bd.hr) * Math.cos(ha) };
    function arm(s, e) {
      const a = s * D2R, b = (s + e) * D2R;
      const el = { x: sh.x + bd.UA * Math.sin(a), y: sh.y + bd.UA * Math.cos(a) };
      return [el, { x: el.x + bd.FA * Math.sin(b), y: el.y + bd.FA * Math.cos(b) }];
    }
    function leg(h, k) {
      const a = h * D2R, b = (h - k) * D2R;
      const kn = { x: bd.TH * Math.sin(a), y: bd.TH * Math.cos(a) };
      const an = { x: kn.x + bd.SH * Math.sin(b), y: kn.y + bd.SH * Math.cos(b) };
      return [kn, an, { x: an.x + bd.foot * Math.cos(b), y: an.y - bd.foot * Math.sin(b) }];
    }
    const fa = arm(p[2], p[3]), ba = arm(p[4], p[5]), fl = leg(p[6], p[7]), bl = leg(p[8], p[9]);
    const bx = -Math.cos(lean) * 9 - Math.sin(lean) * 2, by = -Math.sin(lean) * 9 + Math.cos(lean) * 3;
    const J = { hip: { x: 0, y: 0 }, sh: sh, hd: hd, fe: fa[0], fh: fa[1], be: ba[0], bh: ba[1], fk: fl[0], fa: fl[1], ft: fl[2], bk: bl[0], ba: bl[1], bt: bl[2],
      butt: { x: bx, y: by }, buttN: { x: -Math.cos(lean), y: -Math.sin(lean) } };
    J.headAng = ha;
    if (rot) {
      const c = Math.cos(rot * D2R), s = Math.sin(rot * D2R), py = -bd.T * 0.5;
      for (const key in J) {
        const q = J[key]; if (typeof q !== 'object') continue;
        if (key === 'buttN') { const x = q.x, y = q.y; q.x = x * c - y * s; q.y = x * s + y * c; continue; }
        const x = q.x, y = q.y - py; q.x = x * c - y * s; q.y = x * s + y * c + py;
      }
      J.headAng = ha + rot * D2R;
    }
    return J;
  }
  function lowest(J, bd) {
    return Math.max(J.fa.y + bd.rSH[1], J.ft.y + 5, J.ba.y + bd.rSH[1], J.bt.y + 5, J.hip.y + bd.hb, J.butt.y + bd.butt, J.hd.y + bd.hr, J.sh.y + bd.cb, J.fh.y + bd.fist, J.bh.y + bd.fist);
  }

  // ---------- drawing primitives: outlined, three-tone shaded shapes (light from the upper front) ----------
  const LX = 0.36, LY = -0.42, LW = 3.6;
  function capsule(c, a, b, r1, r2, ox, oy) {
    ox = ox || 0; oy = oy || 0;
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    c.beginPath(); c.arc(a.x + ox, a.y + oy, r1, ang + HP, ang - HP); c.arc(b.x + ox, b.y + oy, r2, ang - HP, ang + HP); c.closePath();
  }
  function tone(c, path, base, k, r, hi) {
    path(0, 0); c.fillStyle = shade(base, k * 0.64); c.fill();
    c.save(); c.clip();
    path(r * LX, r * LY); c.fillStyle = shade(base, k); c.fill();
    if (hi) { path(r * LX * 2.7, r * LY * 2.7); c.fillStyle = shade(base, Math.min(1.5, k * 1.24)); c.fill(); }
    c.restore();
    path(0, 0); c.stroke();
  }
  function cap(c, a, b, r1, r2, base, k, hi) { tone(c, function (ox, oy) { capsule(c, a, b, r1, r2, ox, oy); }, base, k, (r1 + r2) / 2, hi); }
  function disc(c, x, y, r, base, k, hi) { tone(c, function (ox, oy) { c.beginPath(); c.arc(x + ox, y + oy, r, 0, 7); }, base, k, r, hi); }
  function fs(c, fill) { c.fillStyle = fill; c.fill(); c.stroke(); }
  function lerpP(a, b, u) { return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }; }

  function drawArm(c, L, bd, sh, el, ha, dark) {
    const k = dark ? 0.6 : 1, hi = !dark;
    cap(c, sh, el, bd.rUA[0], bd.rUA[1], L.ua || L.skin, k, hi);
    cap(c, el, ha, bd.rFA[0], bd.rFA[1], L.fa || L.skin, k, hi);
    if (!L.fa || L.id === 'gas') cap(c, lerpP(el, ha, 0.6), lerpP(el, ha, 0.92), bd.rFA[1] + 1.8, bd.rFA[1] + 1.2, L.band, k, hi);
    disc(c, ha.x, ha.y, bd.fist, L.fist, k, hi);
    if (!dark) disc(c, sh.x, sh.y + 1, bd.delt, L.ua || L.skin, 1, true);
  }
  function drawLeg(c, L, bd, hip, kn, an, toe, dark) {
    const k = dark ? 0.6 : 1, hi = !dark;
    cap(c, hip, kn, bd.rTH[0], bd.rTH[1], L.th || L.pants, k, hi);
    cap(c, kn, an, bd.rSH[0], bd.rSH[1], L.shin, k, hi);
    if (L.boot) cap(c, lerpP(kn, an, 0.5), an, bd.rSH[1] + 2.6, bd.rSH[1] + 1.4, L.boot, k, hi);
    if (L.id === 'vip') cap(c, lerpP(kn, an, 0.06), lerpP(kn, an, 0.2), bd.rSH[0] + 1, bd.rSH[0] + 0.8, L.band, k, hi);
    if (L.id === 'rex') cap(c, lerpP(kn, an, 0.68), lerpP(kn, an, 0.96), bd.rSH[1] + 2, bd.rSH[1] + 1.4, L.foot, k, hi);
    cap(c, an, toe, bd.rSH[1] + 1.5, 6, L.foot, k, hi);
  }

  function drawTorso(c, L, bd, J) {
    const H = J.hip, S = J.sh;
    const ux = (S.x - H.x) / bd.T, uy = (S.y - H.y) / bd.T; // up the spine
    const nx = -uy, ny = ux; // chest side
    const pt = (u, n) => ({ x: H.x + ux * bd.T * u + nx * n, y: H.y + uy * bd.T * u + ny * n });
    // pelvis + glutes
    disc(c, J.butt.x, J.butt.y, bd.butt, L.pants, 1, true);
    tone(c, function (ox, oy) { c.beginPath(); c.ellipse(H.x + ox, H.y + oy, bd.hb + 1, bd.hb, 0, 0, 7); }, L.pants, 1, bd.hb, true);
    const pts = [pt(-0.02, -bd.hb), pt(0.34, -bd.wb), pt(0.8, -bd.cb), pt(1.04, -bd.cb * 0.62), pt(1.06, bd.cf * 0.45), pt(0.74, bd.cf), pt(0.3, bd.wf), pt(-0.02, bd.hf)];
    const n = pts.length;
    const path = function (ox, oy) {
      c.beginPath(); c.moveTo((pts[n - 1].x + pts[0].x) / 2 + ox, (pts[n - 1].y + pts[0].y) / 2 + oy);
      for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n]; c.quadraticCurveTo(a.x + ox, a.y + oy, (a.x + b.x) / 2 + ox, (a.y + b.y) / 2 + oy); }
      c.closePath();
    };
    const topCol = L.top === 'bare' ? L.skin : L.coat;
    tone(c, path, topCol, 1, bd.cb * 0.8, true);
    path(0, 0); c.save(); c.clip();
    c.lineWidth = 3;
    if (L.top === 'bare') {
      c.strokeStyle = shade(L.skin, 0.52);
      const pc = pt(0.74, bd.cf * 0.42), na = Math.atan2(ny, nx);
      c.beginPath(); c.arc(pc.x, pc.y, bd.cf * 0.56, 0.5 + na, 2.6 + na); c.stroke();
      for (let i = 0; i < 3; i++) { const a = pt(0.46 - i * 0.14, bd.wf * 0.25), b = pt(0.46 - i * 0.14, bd.wf * 1.2); c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke(); }
      const a = pt(0.56, bd.wf * 0.6), b = pt(0.06, bd.wf * 0.6); c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    } else if (L.top === 'coat') {
      c.strokeStyle = L.acc; c.lineWidth = 3.5;
      const a = pt(1.05, bd.cf * 0.35), b = pt(0, bd.wf * 0.55); c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
      c.fillStyle = L.acc; for (let i = 0; i < 3; i++) { const q = pt(0.8 - i * 0.24, bd.cf * 0.62 - i * 1.5); c.fillRect(q.x - 2.5, q.y - 2.5, 5, 5); }
      c.fillStyle = '#ffffee'; const cr = pt(1.0, bd.cf * 0.5); c.beginPath(); c.ellipse(cr.x, cr.y, 9, 7, 0, 0, 7); c.fill();
    } else if (L.top === 'suit') {
      c.strokeStyle = L.acc; c.lineWidth = 4;
      const a = pt(1.05, -bd.cb * 0.2), b = pt(0.02, bd.wf * 0.9), m = pt(0.6, bd.cf); c.beginPath(); c.moveTo(a.x, a.y); c.quadraticCurveTo(m.x, m.y, b.x, b.y); c.stroke();
    } else if (L.top === 'tank') {
      c.fillStyle = L.skin; const q = pt(1.02, 0); c.beginPath(); c.ellipse(q.x, q.y, bd.cf * 1.1, 9, Math.atan2(ny, nx), 0, 7); c.fill();
    }
    c.restore();
    c.lineWidth = LW; c.strokeStyle = OUT;
    path(0, 0); c.stroke();
    // belt
    const b0 = pt(0.08, -bd.hb - 1), b1 = pt(0.08, bd.hf + 1), br = L.bigBelt ? 7.5 : 5;
    cap(c, b0, b1, br, br, L.belt, 1, true);
    if (L.bigBelt) { const m = pt(0.08, bd.hf * 0.5); disc(c, m.x, m.y, 10, '#ffffaa', 1, false); }
  }

  function drawHead(c, L, bd, J, expr, tick) {
    const r = bd.hr;
    c.save(); c.translate(J.hd.x, J.hd.y); c.rotate(J.headAng * 0.75);
    // neck
    c.save(); c.rotate(-J.headAng * 0.75); const nr = L.id === 'tit' ? 11 : L.fem ? 5 : 8; cap(c, { x: J.sh.x - J.hd.x, y: J.sh.y - J.hd.y }, { x: 0, y: 0 }, nr, nr, L.skin, 0.8, false); c.restore();
    const hs = L.hairStyle;
    // hair behind
    if (hs === 'long') tone(c, function (ox, oy) { c.beginPath(); c.ellipse(-r * 0.45 + ox, r * 0.25 + oy, r * 0.85, r * 1.15, 0.25, 0, 7); }, L.hair, 1, r * 0.6, false);
    if (hs === 'bob') tone(c, function (ox, oy) { c.beginPath(); c.ellipse(-r * 0.35 + ox, r * 0.2 + oy, r * 0.95, r * 1.1, 0.2, 0, 7); }, L.hair, 1, r * 0.6, false);
    // head + nose
    tone(c, function (ox, oy) { c.beginPath(); c.ellipse(ox, oy, r * 0.96, r, 0, 0, 7); }, L.skin, 1, r * 0.8, true);
    c.beginPath(); c.moveTo(r * 0.9, -r * 0.08); c.lineTo(r * 1.2, r * 0.22); c.lineTo(r * 0.86, r * 0.32); c.closePath(); fs(c, L.skin);
    // ear
    c.beginPath(); c.ellipse(-r * 0.2, r * 0.08, r * 0.2, r * 0.27, 0, 0, 7); fs(c, shade(L.skin, 0.8));
    // beard / moustache
    if (hs === 'bald') {
      c.beginPath(); c.moveTo(-r * 0.2, r * 0.3); c.quadraticCurveTo(r * 0.2, r * 0.25, r * 0.98, r * 0.32); c.quadraticCurveTo(r * 1.05, r * 1.25, r * 0.3, r * 1.45); c.quadraticCurveTo(-r * 0.3, r * 1.1, -r * 0.2, r * 0.3); c.closePath(); fs(c, L.hair);
    }
    if (hs === 'long') {
      c.lineWidth = 4.5; c.strokeStyle = L.hair; c.lineCap = 'round';
      c.beginPath(); c.moveTo(r * 0.62, r * 0.42); c.quadraticCurveTo(r * 1.15, r * 0.3, r * 1.45, r * 0.66); c.stroke();
      c.strokeStyle = OUT;
    }
    // mouth
    c.strokeStyle = OUT; c.lineWidth = 3;
    if (expr === 'h') { c.beginPath(); c.ellipse(r * 0.6, r * 0.55, r * 0.22, r * 0.3, 0, 0, 7); c.fillStyle = '#661122'; c.fill(); c.stroke(); }
    else if (expr === 's') { c.fillStyle = '#ffffff'; c.beginPath(); c.rect(r * 0.34, r * 0.4, r * 0.58, r * 0.28); c.fill(); c.stroke(); }
    else if (expr === 'w') { c.beginPath(); c.arc(r * 0.55, r * 0.38, r * 0.3, 0.2, 2.6); c.stroke(); }
    else if (hs !== 'bald') { c.beginPath(); c.moveTo(r * 0.5, r * 0.56); c.lineTo(r * 0.88, r * 0.5); if (L.fem) { c.strokeStyle = L.lips; c.lineWidth = 4; } c.stroke(); c.strokeStyle = OUT; }
    // eye
    c.lineWidth = 3;
    if (expr === 'h' || expr === 's') {
      c.beginPath(); c.moveTo(r * 0.16, -r * 0.32); c.lineTo(r * 0.56, -r * 0.1); c.lineTo(r * 0.16, r * 0.1); c.stroke();
    } else if (expr === 'w') {
      c.beginPath(); c.arc(r * 0.42, -r * 0.02, r * 0.22, Math.PI + 0.3, -0.3); c.stroke();
    } else {
      c.fillStyle = '#ffffff'; c.fillRect(r * 0.16, -r * 0.3, r * 0.6, r * 0.38);
      c.fillStyle = OUT; c.fillRect(r * 0.46, -r * 0.3, r * 0.3, r * 0.38);
    }
    // brow
    c.lineWidth = hs === 'bald' ? 5.5 : L.fem ? 3 : 4.5; c.lineCap = 'butt'; c.strokeStyle = hs === 'long' ? '#778899' : hs === 'bald' ? OUT : shade(L.hair, 0.5);
    c.beginPath(); c.moveTo(r * 0.06, -r * 0.56); c.lineTo(r * 0.84, -r * (expr === 'h' ? 0.62 : 0.3)); c.stroke();
    c.strokeStyle = OUT; c.lineWidth = LW; c.lineCap = 'round';
    // hair front
    if (hs === 'spiky') {
      c.beginPath(); c.moveTo(r * 0.75, -r * 0.62);
      const sp = [[1.05, -1.3], [0.5, -0.98], [0.5, -1.7], [0.0, -1.1], [-0.25, -1.8], [-0.5, -1.0], [-1.0, -1.5], [-0.9, -0.7], [-1.55, -0.8], [-1.02, -0.3], [-1.4, 0.1], [-0.9, 0.15]];
      for (const q of sp) c.lineTo(r * q[0], r * q[1]);
      c.quadraticCurveTo(-r * 0.6, -r * 0.5, r * 0.75, -r * 0.62); c.closePath(); fs(c, L.hair);
      c.fillStyle = shade(L.hair, 0.7); c.beginPath(); c.moveTo(-r * 0.9, r * 0.15); c.lineTo(-r * 1.02, -r * 0.3); c.lineTo(-r * 0.5, -r * 0.6); c.lineTo(-r * 0.4, -r * 0.1); c.closePath(); c.fill();
    } else if (hs === 'long') {
      c.beginPath(); c.moveTo(r * 0.82, -r * 0.5); c.quadraticCurveTo(r * 0.5, -r * 1.3, -r * 0.5, -r * 1.05); c.quadraticCurveTo(-r * 1.3, -r * 0.6, -r * 1.05, r * 0.5); c.quadraticCurveTo(-r * 0.4, -r * 0.1, -r * 0.1, -r * 0.55); c.quadraticCurveTo(r * 0.4, -r * 0.75, r * 0.82, -r * 0.5); c.closePath(); fs(c, L.hair);
    } else if (hs === 'pony') {
      c.beginPath(); c.moveTo(r * 0.95, -r * 0.3); c.quadraticCurveTo(r * 0.7, -r * 1.3, -r * 0.4, -r * 1.12); c.quadraticCurveTo(-r * 1.2, -r * 0.7, -r * 1.0, r * 0.3); c.quadraticCurveTo(-r * 0.5, 0, -r * 0.15, -r * 0.5); c.quadraticCurveTo(r * 0.2, -r * 0.3, r * 0.5, -r * 0.7); c.quadraticCurveTo(r * 0.7, -r * 0.3, r * 0.95, -r * 0.3); c.closePath(); fs(c, L.hair);
      c.beginPath(); c.arc(-r * 0.62, -r * 1.02, r * 0.32, 0, 7); fs(c, L.acc);
    } else if (hs === 'bob') {
      c.beginPath(); c.moveTo(r * 0.98, -r * 0.2); c.quadraticCurveTo(r * 0.8, -r * 1.3, -r * 0.3, -r * 1.14); c.quadraticCurveTo(-r * 1.25, -r * 0.7, -r * 1.1, r * 0.2); c.quadraticCurveTo(-r * 0.4, -r * 0.2, r * 0.1, -r * 0.62); c.quadraticCurveTo(r * 0.5, -r * 0.2, r * 0.98, -r * 0.2); c.closePath(); fs(c, L.hair);
      capsule(c, { x: -r * 0.9, y: -r * 0.72 }, { x: r * 0.7, y: -r * 0.78 }, 3.5, 3.5); fs(c, '#222233');
      c.beginPath(); c.ellipse(r * 0.5, -r * 0.8, r * 0.36, r * 0.27, -0.1, 0, 7); fs(c, L.acc);
    }
    c.restore();
  }

  // Sir Gaston's weapon of choice: a solid, hard-edged arcade blade
  function drawBlade(c, J, len, tick, alpha) {
    if (alpha < 0.4) return;
    const b = J.butt, n = J.buttN;
    const ang = Math.atan2(n.y, n.x) - 0.5;
    c.save(); c.translate(b.x + n.x * 6, b.y + n.y * 6); c.rotate(ang);
    const w = len * 0.2, fl = 1 + ((tick >> 1) % 2) * 0.06;
    for (let pass = 0; pass < 3; pass++) {
      const k = [1.45, 1, 0.45][pass];
      c.beginPath(); c.moveTo(0, -w * 0.25 * k);
      c.quadraticCurveTo(len * 0.5, -w * 1.1 * k * fl, len * fl + (pass ? 0 : 8), -w * 0.5);
      c.quadraticCurveTo(len * 0.55, w * 0.1 * k, 0, w * 0.3 * k);
      c.closePath();
      c.fillStyle = ['#335511', '#bbee33', '#ffffdd'][pass];
      c.fill();
    }
    c.restore();
  }

  // ---------- cloth / hair ribbons ----------
  function makeRibbons(L) {
    return (L.ribbons || []).map(function (d) { const pts = []; for (let i = 0; i < d.n; i++) pts.push({ x: 0, y: 0, px: 0, py: 0 }); return { d: d, pts: pts, init: false }; });
  }
  function stepRibbon(rb, ax, ay, dirBack) {
    const pts = rb.pts, d = rb.d;
    if (!rb.init || Math.abs(pts[0].x - ax) > 200) { for (let i = 0; i < pts.length; i++) { pts[i].x = pts[i].px = ax + dirBack * i * 2; pts[i].y = pts[i].py = ay + i * d.seg; } rb.init = true; }
    pts[0].x = ax; pts[0].y = ay;
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i], vx = (p.x - p.px) * 0.86, vy = (p.y - p.py) * 0.86;
      p.px = p.x; p.py = p.y; p.x += vx + dirBack * 0.25; p.y += vy + 0.75;
    }
    for (let it = 0; it < 2; it++) for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], p = pts[i]; let dx = p.x - a.x, dy = p.y - a.y; const l = Math.sqrt(dx * dx + dy * dy) || 1;
      const k = d.seg / l; p.x = a.x + dx * k; p.y = a.y + dy * k; if (p.y > GY - 2) p.y = GY - 2;
    }
  }
  function drawRibbon(c, rb, sc, dark) {
    const pts = rb.pts, d = rb.d, n = pts.length;
    c.lineCap = 'round'; c.lineJoin = 'round';
    for (let pass = 0; pass < 2; pass++) for (let i = 1; i < n; i++) {
      const u = i / (n - 1), w = (d.w0 + (d.w1 - d.w0) * u) * sc;
      c.lineWidth = pass ? w : w + 7;
      c.strokeStyle = pass ? (d.tip && u > 0.72 ? d.tip : dark ? shade(d.col, 0.8) : d.col) : OUT;
      c.beginPath(); c.moveTo(pts[i - 1].x, pts[i - 1].y); c.lineTo(pts[i].x, pts[i].y); c.stroke();
    }
  }

  // ---------- public: per-fighter render state + draw ----------
  for (const id in LOOK) { const L = LOOK[id]; for (const key in L) if (typeof L[key] === 'string' && /^#[0-9a-f]{6}$/i.test(L[key])) L[key] = shade(L[key], 1); (L.ribbons || []).forEach(function (r) { r.col = shade(r.col, 1); if (r.tip) r.tip = shade(r.tip, 1); }); }
  function makeActor(ch) {
    const L = LOOK[CH[ch].id]; L.id = CH[ch].id;
    return { ch: ch, L: L, sm: null, rot: 0, ribbons: makeRibbons(L), butt: { x: 0, y: 0 }, buttDir: 1, head: { x: 0, y: 0 }, J: null };
  }

  // o: {x,y,face,pose:{p,rot,turn,spin,expr,snap}, grounded, alpha, tick, blade, noRibbon, silhouette}
  function drawActor(c, A2, o) {
    const L = A2.L, bd = L.bd, sc = (o.scale || CH[A2.ch].sc), ps = o.pose;
    // smooth joint angles so transitions never pop
    if (!A2.sm || o.hard) { A2.sm = ps.p.slice(); A2.rot = ps.rot; }
    else {
      const k = ps.snap ? 0.62 : 0.4;
      for (let j = 0; j < 10; j++) A2.sm[j] += (ps.p[j] - A2.sm[j]) * k;
      A2.rot = Math.abs(ps.rot - A2.rot) > 100 ? ps.rot : A2.rot + (ps.rot - A2.rot) * 0.6;
      if (Math.abs(ps.rot - A2.rot) > 100 || ps.rot > 100 || ps.rot < -100) A2.rot = ps.rot;
    }
    const J = skeleton(A2.sm, bd, A2.rot);
    let sx = o.face * ps.turn;
    if (ps.spin) sx = o.face * Math.cos(ps.spin);
    if (Math.abs(sx) < 0.12) sx = sx < 0 ? -0.12 : 0.12;
    const offY = o.grounded ? -lowest(J, bd) : -(bd.TH + bd.SH + bd.rSH[1] - 2);
    const wx = (lx) => o.x + sx * sc * lx, wy = (ly) => o.y + (offY + ly) * sc;
    A2.butt.x = wx(J.butt.x + J.buttN.x * bd.butt); A2.butt.y = wy(J.butt.y + J.buttN.y * bd.butt);
    A2.buttDir = { x: J.buttN.x * (sx < 0 ? -1 : 1), y: J.buttN.y };
    A2.head.x = wx(J.hd.x); A2.head.y = wy(J.hd.y); A2.hip = { x: wx(0), y: wy(0) };
    A2.J = J;
    const back = sx > 0 ? -1 : 1;
    // ribbons (world space, behind the body)
    if (!o.noRibbon) {
      const hr = bd.hr, ca = Math.cos(J.headAng * 0.75), sa = Math.sin(J.headAng * 0.75);
      for (const rb of A2.ribbons) {
        let lx, ly;
        const at = rb.d.at;
        if (at === 'headBack') { lx = J.hd.x + (-hr * 0.85) * ca - (hr * 0.1) * sa; ly = J.hd.y + (-hr * 0.85) * sa + (hr * 0.1) * ca; }
        else if (at === 'headTop') { lx = J.hd.x + (-hr * 0.7) * ca - (-hr * 1.0) * sa; ly = J.hd.y + (-hr * 0.7) * sa + (-hr * 1.0) * ca; }
        else if (at === 'neck') { lx = J.sh.x - 8; ly = J.sh.y - 4; }
        else if (at === 'shoulder') { lx = J.sh.x - bd.cb * 0.7; ly = J.sh.y + 4; }
        else { lx = J.butt.x - 2; ly = J.butt.y - 4; }
        stepRibbon(rb, wx(lx), wy(ly), back);
        if (!o.silhouette) drawRibbon(c, rb, sc, at === 'hipBack');
      }
    }
    c.save();
    c.translate(o.x, o.y + offY * sc); c.scale(sx * sc, sc);
    if (o.alpha !== undefined) c.globalAlpha = o.alpha;
    c.lineJoin = 'round'; c.lineCap = 'round'; c.lineWidth = LW; c.strokeStyle = OUT;
    if (o.blade) drawBlade(c, J, o.blade, o.tick || 0, o.bladeAlpha === undefined ? 1 : o.bladeAlpha);
    drawArm(c, L, bd, J.sh, J.be, J.bh, true);
    drawLeg(c, L, bd, J.hip, J.bk, J.ba, J.bt, true);
    drawTorso(c, L, bd, J);
    if (L.id === 'rex') { c.beginPath(); c.ellipse(J.sh.x + 1, J.sh.y - 3, 12, 7, 0.2, 0, 7); fs(c, L.acc); }
    drawHead(c, L, bd, J, ps.expr, o.tick || 0);
    drawLeg(c, L, bd, J.hip, J.fk, J.fa, J.ft, false);
    drawArm(c, L, bd, J.sh, J.fe, J.fh, false);
    c.restore();
  }

  FF.anim = { LOOK: LOOK, P: P, A: A, targetPose: targetPose, makeActor: makeActor, drawActor: drawActor, shade: shade, sampleKeys: sampleKeys, OUT: OUT };
})();
