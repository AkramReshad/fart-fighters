// ===== FART FIGHTERS — deterministic fight simulation (no DOM, no trig, no Math.random) =====
(function (G) {
  const FF = (G.FF = G.FF || {});
  const W = 1280, H = 720, GY = 612, XL = 90, XR = 1190, GRAV = 0.9;
  const FALL_GRAVITY = GRAV * 0.85;
  const B = { L: 1, R: 2, U: 4, D: 8, P: 16, K: 32, S: 64, X: 128 };
  const ROUND_FRAMES = 99 * 60;
  const DOWN_FRAMES = 34, GETUP_FRAMES = 18, WAKE_INV = 5;
  const DASH_TAP_FRAMES = 13, DASH_DRAG = 0.86;
  const INTRO_FRAMES = 96, ATTACK_BUFFER_FRAMES = 9;
  const VERSION = 8;
  const CLOUD_FUSE_TICKS = 30;
  const THROW_BUTTONS = B.P | B.K, THROW_ESCAPE_FRAMES = 7;
  const BACKDASH_TRAVEL = 8, BACKDASH_FRAMES = 19, BACKDASH_THROW_IMMUNITY = 5;

  // ---------- roster (gameplay numbers; looks live in render.js) ----------
  const CH = [
    { id: 'rex', name: 'REX STONE', title: 'The Wind Breaker', sc: 1.44, walk: 4.4, jv: 22.5, pow: 1.0, def: 1.0,
      mv: { sn: 'rex_sn', ss: 'rex_ss', sd: 'rex_sd', sb: 'rex_sb', sx: 'rex_sx' },
      quote: ['He who smelt it... lost to it.', 'Train harder. Eat more beans.'] },
    { id: 'gas', name: 'SIR GASTON', title: 'Blade of the Back Wind', sc: 1.5, walk: 4.1, jv: 22.5, pow: 1.05, def: 1.0,
      mv: { sn: 'gas_sn', ss: 'gas_ss', sd: 'gas_sd', sb: 'gas_sb', sx: 'gas_sx' },
      quote: ['A gentleman never apologises for his blade.', 'Honour demands that I open a window.'] },
    { id: 'vip', name: 'VIPER', title: 'Silent But Deadly', sc: 1.36, walk: 5.5, jv: 23.5, pow: 0.9, def: 1.08,
      mv: { sn: 'vip_sn', ss: 'vip_ss', sd: 'vip_sd', sb: 'vip_sb', sx: 'vip_sx' },
      quote: ['You never even heard it coming.', 'Silent. Deadly. Undefeated.'] },
    { id: 'kir', name: 'MAJOR KIRA', title: 'Chemical Warfare Division', sc: 1.39, walk: 4.7, jv: 23, pow: 0.95, def: 1.0,
      mv: { sn: 'kir_sn', ss: 'kir_ss', sd: 'kir_sd', sb: 'kir_sb', sx: 'kir_sx' },
      quote: ['Target neutralised. Area contaminated.', 'That was a tactical release.'] },
    { id: 'tit', name: 'TITAN', title: 'The Rumbling Mountain', sc: 1.7, walk: 3.4, jv: 21, pow: 1.25, def: 0.85,
      mv: { sn: 'tit_sn', ss: 'tit_ss', sd: 'tit_sd', sb: 'tit_sb', sx: 'tit_sx' },
      quote: ['THAT ONE HAD SOME WEIGHT TO IT.', 'The mountain has spoken.'] },
    { id: 'wiz', name: 'GASDINI', title: 'Wizard of the Rear', sc: 1.39, walk: 4, jv: 22, pow: 1, def: 1.05,
      mv: { sn: 'wiz_sn', ss: 'wiz_ss', sd: 'wiz_sd', sb: 'wiz_sb', sx: 'wiz_sx' },
      quote: ['Pull my staff.', 'I cast a smell on you.'] },
    { id: 'hip', name: 'HICCUP', title: 'The Two-Way Hippo', sc: 1.54, walk: 3.7, jv: 21, pow: 1.09, def: 0.93,
      mv: { sn: 'hip_sn', ss: 'hip_ss', sd: 'hip_sd', sb: 'hip_sb', sx: 'hip_sx' },
      quote: ['Excuse me. Twice.', 'Never wash beans down with soda.'] },
    { id: 'bee', name: 'QUEEN B', title: 'Her Royal Highness', sc: 1.34, walk: 5.7, jv: 24, pow: 0.89, def: 1.1,
      mv: { sn: 'bee_sn', ss: 'bee_ss', sd: 'bee_sd', sb: 'bee_sb', sx: 'bee_sx' },
      quote: ['That was just the worker bees.', 'You should smell the honey.'] },
    { id: 'bot', name: 'PU 3000', title: 'Bean Powered Automaton', sc: 1.47, walk: 4.2, jv: 21.5, pow: 1, def: 0.96,
      mv: { sn: 'bot_sn', ss: 'bot_ss', sd: 'bot_sd', sb: 'bot_sb', sx: 'bot_sx' },
      quote: ['ERROR 404. FRESH AIR NOT FOUND.', 'Exhaust test complete.'] },
    { id: 'pep', name: 'EL FUEGO', title: 'The Hot Sauce Champ', sc: 1.49, walk: 4.6, jv: 23, pow: 1.06, def: 1,
      mv: { sn: 'pep_sn', ss: 'pep_ss', sd: 'pep_sd', sb: 'pep_sb', sx: 'pep_sx' },
      quote: ['That was the mild sauce.', 'The belt stays with the pepper.'] },
    { id: 'pin', name: 'PINTO', title: 'The Last Bean Standing', sc: 1.4, walk: 4.9, jv: 23, pow: 0.96, def: 1.03,
      mv: { sn: 'pin_sn', ss: 'pin_ss', sd: 'pin_sd', sb: 'pin_sb', sx: 'pin_sx' },
      quote: ['This town needs a crosswind.', 'One can. No regrets.'] },
    { id: 'bri', name: 'BRIOCHE', title: 'Master of Puff Pastry', sc: 1.46, walk: 4.2, jv: 22, pow: 1.04, def: 0.97,
      mv: { sn: 'bri_sn', ss: 'bri_ss', sd: 'bri_sd', sb: 'bri_sb', sx: 'bri_sx' },
      quote: ['The secret ingredient is air.', 'I let that one rise overnight.'] },
    { id: 'sku', name: 'SMUDGE', title: 'The Vanishing Skunk', sc: 1.35, walk: 5.6, jv: 24, pow: 0.91, def: 1.09,
      mv: { sn: 'sku_sn', ss: 'sku_ss', sd: 'sku_sd', sb: 'sku_sb', sx: 'sku_sx' },
      quote: ['You saw nothing. You smelt everything.', 'That stripe is a warning.'] },
    { id: 'hon', name: 'HONKERS', title: 'The One Clown Circus', sc: 1.43, walk: 4.6, jv: 24, pow: 1, def: 1,
      mv: { sn: 'hon_sn', ss: 'hon_ss', sd: 'hon_sd', sb: 'hon_sb', sx: 'hon_sx' },
      quote: ['That was the quiet part.', 'Wait until you hear the encore.'] },
    { id: 'mag', name: 'MAGMO', title: 'The Walking Volcano', sc: 1.58, walk: 3.5, jv: 20, pow: 1.15, def: 0.89,
      mv: { sn: 'mag_sn', ss: 'mag_ss', sd: 'mag_sd', sb: 'mag_sb', sx: 'mag_sx' },
      quote: ['I was dormant for a reason.', 'That was just a tremor.'] },
  ];

  // ---------- moves ----------
  // hit box: a=[first,last] active frames, b=[forward offset, height above feet, width, height]
  function hb(a0, a1, x, y, w, h, d, st, kb, o) {
    return Object.assign({ a: [a0, a1], b: [x, y, w, h], d: d, st: st, kb: kb, la: 0, lv: 'm', kd: 0, hs: 5, g: 0 }, o || {});
  }
  const M = {};
  // normals — these build the fart gauge (g)
  M.jab = { dur: 15, cancel: 1, hit: [hb(4, 7, 14, 112, 72, 32, 4, 15, 5, { g: 7, hs: 4 })] };
  M.jab2 = { dur: 22, cancel: 1, vel: [[2, 4, null]], hit: [hb(6, 10, 14, 106, 82, 36, 6, 18, 7, { g: 8, hs: 5 })] };
  M.kick = { dur: 28, blockRecovery: 6, whiffRecovery: 8, cancel: 1, vel: [[3, 3, null]],
    hit: [hb(8, 13, 14, 88, 100, 50, 8, 20, 11, { g: 10, hs: 6, ender: 1, blockKb: 3 })] };
  M.cp = { dur: 15, cancel: 1, low: 1, hit: [hb(4, 7, 14, 56, 70, 30, 4, 14, 5, { g: 6, hs: 4 })] };
  M.sweep = { dur: 31, cancel: 1, low: 1, hit: [hb(8, 12, 10, 0, 104, 34, 7, 20, 6, { g: 10, lv: 'l', kd: 1, la: -6.5, hs: 6 })] };
  M.jp = { dur: 60, air: 1, hit: [hb(5, 22, 6, 60, 66, 60, 6, 18, 6, { g: 8, lv: 'h', hs: 5 })] };
  M.jk = { dur: 60, air: 1, hit: [hb(6, 24, 6, 18, 88, 56, 8, 20, 8, { g: 10, lv: 'h', hs: 6 })] };
  M.rex_overhead = { dur: 40, vel: [[14, 4, null]], hit: [hb(20, 23, 17, 79, 71, 58, 9, 19, 8, { g: 9, lv: 'h', hs: 6 })] };
  M.rex_throw = { dur: 30, grabAt: 8, vel: [[2, 4.5, null]], throwHit: { d: 13, kb: 10, la: -6, kd: 1, hs: 7, g: 6, force: 1 } };
  // out of gas
  M.dud = { dur: 22, ev: [{ t: 7, k: 'fart', sz: 0, w: 'pft...' }] };

  // --- REX: all-rounder ---
  M.rex_sn = { dur: 48, cost: 25, sp: 1, nm: 'TOOT CANNON', turn: [3, 40], spawn: [{ t: 20, k: 'ball', x: 48, y: 92, vx: 9.5, recoil: 6 }],
    ev: [{ t: 20, k: 'fart', sz: 2, w: 'PFFFT!' }] };
  M.rex_ss = { dur: 44, cost: 25, sp: 1, nm: 'RIPPER RUSH', vel: [[8, 14, null]], keep: 24,
    hit: [hb(8, 26, 0, 40, 82, 112, 12, 20, 13, { kd: 1, la: -8, hs: 8 })], ev: [{ t: 8, k: 'fart', sz: 2, jet: 1, w: 'BRRRRT!' }] };
  M.rex_sd = { dur: 200, le: 14, cost: 30, sp: 1, nm: 'RISING STINK', inv: [0, 12], vel: [[6, 3, -19.5]],
    hit: [hb(6, 24, -8, 70, 76, 150, 14, 20, 5, { la: -15, hs: 9 })], ev: [{ t: 6, k: 'fart', sz: 3, down: 1, w: 'BRAAAP!' }] };
  M.rex_sx = { dur: 112, cost: 100, sup: 1, nm: 'MEGATON BLAST', turn: [3, 102], spawn: [{ t: 30, k: 'beam', x: 0, y: 0, vx: 0 }],
    ev: [{ t: 30, k: 'fart', sz: 5, w: 'BRRRAAAAAP!!!' }] };

  // --- SIR GASTON: the butt blade ---
  M.gas_sn = { dur: 44, cost: 20, sp: 1, nm: 'CRESCENT CUT', spawn: [{ t: 16, k: 'wave', x: 56, y: 22, vx: 12.5 }],
    ev: [{ t: 14, k: 'fart', sz: 1, w: 'FWEET!' }] };
  M.gas_ss = { dur: 200, le: 12, cost: 30, sp: 1, nm: 'BUTT BLADE', vel: [[6, 8.5, -13.5]],
    hit: [hb(8, 14, -80, 0, 160, 175, 5, 18, 4, { hs: 5 }), hb(16, 22, -80, 0, 160, 175, 5, 18, 4, { hs: 5 }),
      hb(24, 36, -80, 0, 160, 175, 7, 20, 10, { kd: 1, la: -9, hs: 8 })], ev: [{ t: 6, k: 'fart', sz: 2, w: 'SHWIIING!' }] };
  M.gas_sd = { dur: 42, cost: 25, sp: 1, nm: 'WHIRLWIND', cloud: 'disperse', vel: [[6, 5, null], [16, 5, null]],
    hit: [hb(8, 13, -108, 36, 216, 100, 6, 20, 3, { hs: 5 }), hb(18, 24, -108, 36, 216, 100, 8, 20, 10, { kd: 1, la: -10, hs: 8 })],
    ev: [{ t: 7, k: 'fart', sz: 2, w: 'FWOOSH!' }] };
  M.gas_sx = { dur: 200, le: 28, cost: 100, sup: 1, nm: 'EXCALI-BUTT', vel: [[10, 6.5, -21]],
    hit: [hb(34, 62, -40, -40, 290, 310, 36, 30, 10, { kd: 1, la: -14, hs: 16 })], ev: [{ t: 10, k: 'fart', sz: 4, w: 'SHHHWIIIING!!!' }],
    land: function (S, f) { S.ev.push({ k: 'slam', x: f.x + f.f * 120, y: GY, sz: 3 }); } };

  // --- VIPER: speed ---
  M.vip_sn = { dur: 38, cost: 20, sp: 1, nm: 'POOT SHOT', turn: [3, 32],
    spawn: [{ t: 12, k: 'shot', x: 40, y: 96, vx: 14 }, { t: 22, k: 'shot', x: 40, y: 96, vx: 14 }],
    ev: [{ t: 12, k: 'fart', sz: 1, w: 'POOT!' }, { t: 22, k: 'fart', sz: 1, w: 'POOT!' }] };
  M.vip_ss = { dur: 200, le: 10, cost: 25, sp: 1, nm: 'JET KICK', vel: [[6, 16, -5], [10, 16, 0], [24, 6, null]], ng: [6, 20],
    hit: [hb(6, 24, 6, 28, 100, 76, 11, 20, 12, { kd: 1, la: -7, hs: 8 })], ev: [{ t: 6, k: 'fart', sz: 2, jet: 1, w: 'FWEEEEE!' }] };
  M.vip_sd = { dur: 200, le: 12, cost: 30, sp: 1, nm: 'CYCLONE', inv: [0, 8], spin: [6, 188], vel: [[6, 2.5, -12]],
    hit: [hb(6, 10, -72, 10, 144, 165, 3, 18, 1, { hs: 3, la: -7 }), hb(12, 16, -72, 10, 144, 165, 3, 18, 1, { hs: 3, la: -7 }),
      hb(18, 22, -72, 10, 144, 165, 3, 18, 1, { hs: 3, la: -7 }), hb(24, 31, -72, 10, 144, 165, 6, 20, 8, { la: -13, kd: 1, hs: 8 })],
    ev: [{ t: 6, k: 'fart', sz: 2, down: 1, w: 'FWIP-FWIP-FWIP!' }] };
  M.vip_sx = { dur: 86, cost: 100, sup: 1, nm: 'SILENT BUT DEADLY', ghost: [10, 24], vel: [[10, 30, null], [22, 0, null]], keep: 22,
    hit: [hb(10, 22, -20, 20, 130, 150, 5, 84, 0, { hs: 6, hold: 1 })], ev: [{ t: 10, k: 'fart', sz: 1, w: '...' }],
    fn: function (S, f, o, t, i) {
      if (t === 26 && f.hc !== 1) { f.t = 62; return; }
      if (f.hc === 1 && t >= 28 && t <= 64 && (t - 28) % 6 === 0) {
        const fin = t === 64;
        const landed = hitF(S, i, { d: fin ? 12 : 4, st: 60, kb: fin ? 14 : 0, la: fin ? -14 : 0, kd: fin ? 1 : 0, hs: fin ? 14 : 3, lv: 'm', sup: 1, force: 1, hold: fin ? 0 : 1 },
          { dir: o.x >= f.x ? 1 : -1, x: o.x, y: o.y - 90 });
        if (fin && landed) S.ev.push({ k: 'fart', i: i, x: o.x, y: o.y - 80, sz: 4, w: '...pfft.', at: 1 });
      }
    } };

  // --- MAJOR KIRA: zoning + mobility ---
  M.kir_sn = { dur: 42, cost: 25, sp: 1, nm: 'STINK GRENADE', turn: [3, 34], spawn: [{ t: 14, k: 'nade', x: 40, y: 104, vx: 7.5, vy: -10.5 }],
    ev: [{ t: 14, k: 'fart', sz: 1, w: 'THOOMP!' }] };
  M.kir_ss = { dur: 40, cost: 20, sp: 1, nm: 'AFTERBURNER', low: 1, vel: [[6, 14.5, null]], keep: 22,
    hit: [hb(6, 24, 6, 0, 100, 48, 9, 20, 8, { lv: 'l', kd: 1, la: -7, hs: 7 })], ev: [{ t: 6, k: 'fart', sz: 2, jet: 1, w: 'VRRRRRT!' }] };
  M.kir_sd = { dur: 200, le: 6, cost: 20, sp: 1, nm: 'ROCKET JUMP', inv: [2, 14], vel: [[8, -3.5, -22]],
    hit: [hb(8, 12, -88, 0, 176, 100, 8, 20, 9, { la: -11, kd: 1, hs: 7 })], ev: [{ t: 8, k: 'fart', sz: 3, down: 1, w: 'KA-POOT!' }],
    fn: function (S, f, o, t) { if (t === 18) { f.st = 'jump'; f.mv = null; f.t = 0; f.aa = 0; } } };
  M.kir_sx = { dur: 200, le: 14, cost: 100, sup: 1, nm: 'CARPET BOMBER', inv: [8, 40], vel: [[10, 0, -23]], ng: [30, 78],
    ev: [{ t: 10, k: 'fart', sz: 3, down: 1, w: 'VRRRRROOOM!' }],
    fn: function (S, f, o, t, i) {
      if (t === 30) { f.vy = 0; f.vx = 9.5 * f.f; }
      if (t > 30 && t < 78 && (f.x <= XL || f.x >= XR)) f.vx = 0;
      if (t >= 32 && t <= 72 && (t - 32) % 8 === 0) {
        addProj(S, i, 'bomb', f.x, f.y - 40, 0, 15);
        S.ev.push({ k: 'fart', i: i, x: f.x, y: f.y - 60, sz: 1, w: t % 16 === 0 ? 'PLOP!' : '', at: 1 });
      }
      if (t === 78) f.vx = 0;
    } };

  // --- TITAN: heavy ---
  M.tit_sn = { dur: 56, cost: 25, sp: 1, nm: 'FOG BANK', turn: [3, 48], spawn: [{ t: 24, k: 'fog', x: 70, y: 84, vx: 3.6 }],
    ev: [{ t: 24, k: 'fart', sz: 3, w: 'FWOOOOMP!' }] };
  M.tit_ss = { dur: 52, cost: 30, sp: 1, nm: 'BUNKER BUSTER', turn: [2, 46], armor: [4, 32], vel: [[12, 11.5, null]], keep: 30,
    hit: [hb(12, 30, 0, 20, 90, 150, 14, 22, 16, { kd: 1, la: -9, hs: 10 })], ev: [{ t: 12, k: 'fart', sz: 2, w: 'BRRRMMM!' }] };
  M.tit_sd = { dur: 200, le: 24, cost: 30, sp: 1, nm: 'SEISMIC TOOT', gm: 1.3, vel: [[6, 3, -16.5]],
    hit: [hb(18, 70, -58, -10, 116, 96, 12, 22, 8, { kd: 1, la: -9, hs: 9 })],
    land: function (S, f, o, i) {
      addProj(S, i, 'quake', f.x + 50, GY - 23, 8.5, 0); addProj(S, i, 'quake', f.x - 50, GY - 23, -8.5, 0);
      S.ev.push({ k: 'slam', x: f.x, y: GY, sz: 2 }); S.ev.push({ k: 'fart', i: i, x: f.x, y: GY - 30, sz: 3, w: 'KA-THOOOM!', at: 1 });
    } };
  M.tit_sx = { dur: 134, cost: 100, sup: 1, nm: 'THE BIG ONE', armor: [0, 72], spawn: [{ t: 54, k: 'nuke', x: 0, y: 60, vx: 0 }],
    ev: [{ t: 54, k: 'fart', sz: 6, w: 'KA-BOOOOOOM!!!' }] };

  // Gasdini aims the cheeks on his staff. Positions are in local sprite units.
  const tip = { x: 62, y: 137 };
  function spell(nm, cost, t, shots) {
    return { nm, cost, sp: cost < 100, sup: cost === 100, dur: t + 32,
      spawn: shots.map(([k, vx, vy]) => ({ t, k, vx, vy, ...tip })),
      ev: [{ t, k: 'fart', sz: cost === 100 ? 5 : 2, w: cost === 100 ? 'ABRA-KA-POOT!' : 'POOF!' }] };
  }
  M.wiz_sn = spell('MAGIC TOOT', 25, 16, [['ball', 10, 1]]);
  M.wiz_ss = spell('FORKED WIND', 30, 19, [['shot', 15, 0], ['shot', 11, 3], ['shot', 9, -3]]);
  M.wiz_sd = spell('HEX CLOUD', 25, 14, [['nade', 4, -3]]);
  M.wiz_sx = spell('SMELL STORM', 100, 28, [['beam', 0, 0]]);
  M.wiz_sx.dur = 106;
  M.wiz_sx.origin = tip;

  // Reuse the timing and poses of established fighting techniques.
  function technique(base, nm, changes) {
    return { ...M[base], base, nm, ...changes };
  }
  M.hip_sn = { dur: 51, cost: 25, sp: 1, nm: 'BOTH ENDS',
    spawn: [{ t: 17, k: 'ball', x: 43, y: 157, vx: 10, vy: 1.6 }, { t: 17, k: 'cloud', x: -46, y: 70, vx: -0.5 }],
    ev: [{ t: 17, k: 'fart', sz: 2, w: 'PRRRT!' }, { t: 17, k: 'burp', sz: 2, w: 'BUUURP!' }] };
  M.hip_ss = technique('tit_ss', 'RIVER RUSH', { vel: [[12, 13, null]] });
  M.hip_sd = technique('tit_sd', 'MUD SPLASH', { vel: [[6, 5, -15]] });
  M.hip_sx = { dur: 108, cost: 100, sup: 1, nm: 'DOUBLE TROUBLE', armor: [0, 28], origin: { x: 40, y: 157 },
    spawn: [{ t: 28, k: 'beam', x: 40, y: 157, vx: 0 }, { t: 28, k: 'fog', x: -46, y: 70, vx: -5 }],
    ev: [{ t: 28, k: 'fart', sz: 4, w: 'BRAAAP!' }, { t: 28, k: 'burp', sz: 4, w: 'BUUUURP!' }] };

  M.bee_sn = technique('vip_sn', 'STING TRIO', { cost: 30,
    spawn: [12, 17, 22].map(t => ({ t, k: 'shot', x: 40, y: 96, vx: 14, vy: (17 - t) * 0.4 })) });
  M.bee_ss = technique('vip_ss', 'BUZZ BY', { vel: [[6, 17, -5], [10, 17, 0], [24, 6, null]] });
  M.bee_sd = technique('vip_sd', 'HIVE LIFT', { gm: 0.87 });

  M.bot_sn = technique('rex_sn', 'FLOOR BUFFER', { spawn: [{ t: 20, k: 'quake', x: 48, y: 16, vx: 15 }] });
  M.bot_ss = technique('kir_ss', 'SKID MARK', { keep: 27 });
  M.bot_sd = technique('kir_sd', 'COOLANT LEAK', { spawn: [{ t: 8, k: 'cloud', x: 0, y: 52, vx: 0 }] });

  M.pep_sn = technique('kir_sn', 'HOT SALSA', { spawn: [{ t: 14, k: 'nade', x: 40, y: 104, vx: 10, vy: -7 }] });
  M.pep_ss = technique('rex_ss', 'CHILI CHARGE', { cloud: 'ignite', armor: [7, 14], cost: 30 });
  M.pep_sd = technique('tit_sd', 'PEPPER DROP', { gm: 1.6, vel: [[6, 7, -19]] });

  // Away + fart. Each kit has an answer to a different spacing problem.

  function signature(nm, t, w, extra) {
    return { nm, cost: 30, sp: 1, dur: t + 26, ev: [{ t, k: 'fart', sz: 2, w }], ...extra };
  }
  M.rex_sb = signature('KICKBACK', 2, 'PSHT!', {
    neutral: 1, dur: 43, stamp: 13, turn: [2, 9], fn: kickback,
    hit: [hb(19, 22, 25, 96, 80, 45, 11, 20, 4, { hs: 8, blockstun: 12 })]
  });
  M.gas_sb = { nm: 'PARRY AND RIPOSTE', cost: 30, sp: 1, neutral: 1, dur: 36, parry: [0, 20] };
  M.gas_riposte = { dur: 30, sp: 1, turn: [3, 18],
    hit: [hb(8, 11, 17, 69, 101, 43, 12, 24, 4, { hs: 8 })],
    ev: [{ t: 7, k: 'fart', sz: 2, w: 'SHINK!' }] };
  M.vip_sb = signature('SWITCH HEEL', 5, 'FWIP!', {
    neutral: 1, dur: 63, takeoff: 6, plant: 30, offset: 105, ghost: [6, 29], ng: [6, 30], fn: vaultStep,
    hit: [hb(44, 46, 14, 91, 88, 69, 10, 25, 1.2, { lv: 'h', hs: 7, blockstun: 11 })]
  });
  M.kir_sb = signature('FIRE MISSION', 13, 'CHUNK!', {
    neutral: 1, dur: 43, turn: [4, 16], signal: [4, 15], warning: 6, minRange: 180,
    spawn: [{ t: 13, k: 'capsule', x: 40, y: 104, vx: 8.73, vy: -7.7 }]
  });
  M.tit_sb = { nm: 'RING TOSS', cost: 30, sp: 1, neutral: 1, dur: 45, grabAt: 16,
    stride: [3, 7, 11, 14, 17, 15, 11, 7, 3] };
  M.tit_toss = { dur: 47, sp: 1, impact: 26,
    throwHit: { d: 15, kb: 5, kd: 1, hs: 10, force: 1, sp: 1 } };

  // Store the measured skid. A wall can shorten any one of the steps.
  const skid = [17, 15, 13, 10, 7, 4, 2];
  function kickbackState(f) {
    return f.skill ??= { travel: 0 };
  }
  // The simulation and rear sneaker use the same distance on the return.
  function kickbackReturn(f, tick) {
    const { stamp, hit } = M.rex_sb;
    const u = (tick - stamp) / (hit[0].a[0] - stamp);
    return (f.skill?.travel || 0) * 1.25 * u * u * (3 - 2 * u);
  }
  function kickback(S, f, o, t, i) {
    const stamp = M.rex_sb.stamp;
    const action = kickbackState(f);
    if (t >= 2 && t < 2 + skid.length) {
      const room = f.f > 0 ? f.x - XL : XR - f.x;
      const travel = Math.min(room, skid[t - 2]);
      f.x -= f.f * travel;
      action.travel += travel;
    }
    if (t + 1 === stamp) {
      if (action.finish) {
        startMove(S, f, action.finish, i);
        f.skill = { linked: 'rex_sb' };
        f.t = f.mv === 'rex_sn' ? 16 : 2;
        return;
      }
      S.ev.push({ k: 'land', x: f.x - f.f * 78, y: GY });
    }
    // Drive through the starting line by a quarter of the actual skid.
    if (t >= stamp && t < M.rex_sb.hit[0].a[0])
      f.x += f.f * (kickbackReturn(f, t + 1) - kickbackReturn(f, t));
  }

  function vaultPosition(arc, tick) {
    const { takeoff, plant } = M.vip_sb;
    const u = (tick - takeoff) / (plant - takeoff);
    return { x: arc.from + (arc.to - arc.from) * u, y: GY - 4 * 237 * u * (1 - u) };
  }
  function vaultStep(S, f, o, t) {
    const { takeoff, plant } = M.vip_sb;
    if (t < takeoff || t >= plant) return;
    Object.assign(f, vaultPosition(f.skill, t + 1));
    if (t + 1 === (takeoff + plant) / 2 && !f.skill.short) f.f *= -1;
    if (t + 1 === plant) S.ev.push({ k: 'land', x: f.x + f.f * 50, y: GY });
  }

  // Sample both roots after movement, including a rival vault. Don't track
  // a moving opponent in the air or retarget a crossed heel after landing.
  function switchHeel(f, o, prior) {
    const { takeoff, plant, offset, hit } = M.vip_sb;
    if (f.t < takeoff || f.t > hit[0].a[1]) return;
    if (f.t === takeoff) {
      const target = o.x + f.f * offset;
      const short = target < XL || target > XR || (o.x - f.x) * f.f <= 0;
      const approach = Math.max(0, (o.x - f.x) * f.f - offset);
      f.skill = { from: f.x, to: short ? f.x + f.f * approach : target, short, read: 0 };
    }
    const arc = f.skill;
    if (f.t < plant) return;
    const gap = (o.x - f.x) * f.f;
    if (arc.short || gap <= 0 || (f.t > plant && gap < 27 * (CH[f.ch].sc + CH[o.ch].sc))) arc.miss = true;
    // Only count decisions available at the start of the tick. Fold as
    // soon as too little time remains to guard from the new side.
    const first = hit[0].a[0];
    if (f.t > plant && f.t < first) {
      if (freeToAct(prior)) arc.read++;
      if (arc.read + first - 1 - f.t < 12) arc.miss = true;
    }
    if (arc.miss) f.hm = 1;
  }

  M.pin_sb = signature('BEAN BALL', 13, 'BOING!', {
    turn: [1, 30], vel: [[13, -6, null]], spawn: [{ t: 13, k: 'bean', x: 40, y: 88, vx: 12, vy: 6 }]
  });
  M.bri_sb = signature('CROISSANT', 16, 'HONK!', {
    turn: [2, 29], spawn: [{ t: 16, k: 'crescent', x: 40, y: 96, vx: 17, vy: -2 }]
  });
  M.sku_sb = signature('SMOKE SWAP', 7, 'PSSST!', {
    dur: 43, inv: [7, 15], ghost: [7, 15],
    hit: [hb(19, 23, 8, 60, 100, 84, 12, 23, 9, { hs: 8 })],
    fn(S, f, o, t, i) {
      if (t === 7) addProj(S, i, 'mist', f.x, GY - 100, 0, 0);
      if (t !== 14) return;
      const behind = o.x + f.f * 110;
      f.x = behind < XL || behind > XR ? o.x - f.f * 110 : behind;
      f.f = f.x > o.x ? -1 : 1;
      S.ev.push({ k: 'puff', x: f.x, y: GY - 120, sz: 3 });
    }
  });
  M.hon_sb = signature('WHOOPIE TRAP', 10, 'CHK!', {
    low: 1, vel: [[11, -11, null]], keep: 20,
    spawn: [{ t: 10, k: 'pad', x: 0, y: 12, vx: 0 }]
  });
  M.mag_sb = signature('FAULT LINE', 22, 'KRAK!', {
    armor: [8, 21], fn(S, f, o, t, i) {
      if (t === 22) {
        S.ev.push({ k: 'slam', x: f.x, y: GY, sz: 2 });
        addProj(S, i, 'vent', o.x, GY, 0, 0);
      }
    }
  });
  M.wiz_sb = spell('ROYAL FLUSH', 30, 18, [['portal', 0, 0]]);
  M.wiz_sb.fn = function (S, f, o, t, i) {
    if (t === 18) addProj(S, i, 'throne', o.x, 184, 0, 0);
  };
  M.hip_sb = signature('BUBBLE LIFT', 15, 'PLOP!', {
    vel: [[15, 5, null]], spawn: [{ t: 15, k: 'bubble', x: 42, y: 154, vx: 7, vy: 6 }],
    ev: [{ t: 15, k: 'burp', sz: 2, w: 'GLURP!' }, { t: 15, k: 'fart', sz: 1, w: 'PIP!' }]
  });
  M.bee_sb = signature('HONEY HUNT', 14, 'BZZZT!', {
    turn: [1, 34], spawn: [14, 22].map((t, n) => ({ t, k: 'drone', x: 42, y: 88, vx: 5, vy: n ? 6 : -9 }))
  });
  M.bot_sb = signature('RETURN CODE', 6, 'BEEP!', {
    spawn: [{ t: 6, k: 'mirror', x: 46, y: 92, vx: 0 }]
  });
  M.pep_sb = signature('HOT RETREAT', 9, 'AY AY AY!', {
    vel: [[9, -10, -12]], dur: 46,
    spawn: [9, 16, 23].map(t => ({ t, k: 'chili', x: 23, y: 55, vx: 7, vy: 2 }))
  });

  // Three distinct finishers: converging swarm, magnetic crush and a traveling eruption.
  M.bee_sx = { nm: 'HIVE MIND', cost: 100, sup: 1, dur: 94,
    ev: [{ t: 18, k: 'fart', sz: 4, w: 'BUZZ OFF!' }],
    fn(S, f, o, t, i) {
      if (t < 18 || t > 60 || (t - 18) % 7) return;
      const n = (t - 18) / 7, side = n % 2 ? -1 : 1;
      addProj(S, i, 'swarm', o.x + side * 285, 130 + (n % 3) * 95, -side * 10, 8);
    }
  };
  M.bot_sx = { nm: 'TRASH COMPACTOR', cost: 100, sup: 1, dur: 94, armor: [12, 44],
    ev: [{ t: 12, k: 'fart', sz: 2, w: 'WHIRRR!' }, { t: 49, k: 'fart', sz: 5, w: 'EJECT!' }],
    fn(S, f, o, t, i) {
      if (t === 12) addProj(S, i, 'vacuum', f.x + f.f * 70, GY - 128, f.f, 0);
      if (t >= 12 && t < 49 && !o.inv && Math.abs(f.x - o.x) > 105)
        o.x += (f.x > o.x ? 1 : -1) * 13;
      if (t === 40) addProj(S, i, 'scrap', f.x + f.f * 60, GY - 120, f.f * 12, 0);
    }
  };
  M.pep_sx = { nm: 'RING OF FIRE', cost: 100, sup: 1, dur: 91,
    ev: [{ t: 21, k: 'fart', sz: 5, w: 'MUY CALIENTE!' }],
    fn(S, f, o, t, i) {
      if (t < 21 || t > 61 || (t - 21) % 5) return;
      const dx = 62 + (t - 21) * 17;
      for (const dir of [-1, 1]) {
        const x = f.x + dx * dir;
        if (x >= XL - 50 && x <= XR + 50) addProj(S, i, 'inferno', x, GY, dir, 0);
      }
    }
  };

  // The newcomers share some fighting stances, with their own ranges and finishers.
  M.pin_sn = technique('vip_sn', 'QUICK DRAW', {
    spawn: [12, 22].map((t, i) => ({ t, k: 'shot', x: 42, y: i ? 52 : 119, vx: i ? 18 : 13 })) });
  M.pin_ss = technique('rex_ss', 'STAMPEDE', { vel: [[8, 18, null]], keep: 19 });
  M.pin_sd = technique('kir_sd', 'BUCKAROO', { vel: [[8, 5, -19]], spawn: [{ t: 8, k: 'bean', x: 16, y: 36, vx: 7, vy: 2 }] });
  M.bri_sn = technique('rex_sn', 'DOUGH ROLL', { spawn: [{ t: 20, k: 'dough', x: 40, y: 35, vx: 8 }] });
  M.bri_ss = technique('tit_ss', 'OVEN MITT', { turn: null, base: 'rex_ss', vel: [[12, 15, null]], keep: 23 });
  M.bri_sd = technique('rex_sd', 'YEAST RISE', { vel: [[6, 1, -22]], gm: 1.15 });
  M.sku_sn = technique('tit_sn', 'MUSK PUFF', { cost: 20, spawn: [{ t: 24, k: 'cloud', x: 52, y: 76, vx: 3 }] });
  M.sku_ss = technique('kir_ss', 'TAIL SLIDE', { vel: [[6, 17, null]], spawn: [{ t: 9, k: 'mist', x: -15, y: 64, vx: 0 }] });
  M.sku_sd = technique('vip_sd', 'SCENT SPIN', { vel: [[6, -2, -14]] });
  M.hon_sn = technique('rex_sn', 'JUGGLE PUFF', { spawn: [{ t: 20, k: 'circus', x: 38, y: 90, vx: 10, vy: -8 }] });
  M.hon_ss = technique('vip_ss', 'BIG SHOE', { vel: [[6, 12, -8], [13, 17, 0], [24, 4, null]] });
  M.hon_sd = technique('tit_sd', 'SEAT SPRING', { vel: [[6, 3, -19]], gm: 1.1,
    land(S, f, o, i) {
      for (const dir of [-1, 1]) addProj(S, i, 'circus', f.x, GY - 32, dir * 8, -12);
      S.ev.push({ k: 'slam', x: f.x, y: GY, sz: 2 });
    }, ev: [{ t: 6, k: 'fart', sz: 2, down: 1, w: 'HONK!' }] });
  M.mag_sn = technique('kir_sn', 'LAVA LOB', { spawn: [{ t: 14, k: 'rock', x: 38, y: 95, vx: 10, vy: -10 }] });
  M.mag_ss = technique('tit_ss', 'BASALT BASH', { armor: [6, 28], vel: [[12, 10, null]], spawn: [{ t: 25, k: 'flame', x: -30, y: 40, vx: 0 }] });
  M.mag_sd = technique('tit_sd', 'RIFT STOMP', { gm: 1.75, vel: [[6, 1, -16]],
    spawn: [{ t: 21, k: 'rock', x: 36, y: 66, vx: 6, vy: -3 }] });

  function finale(nm, w, fn, turn) {
    return { nm, cost: 100, sup: 1, dur: 94, turn, ev: [{ t: 20, k: 'fart', sz: 5, w }], fn };
  }
  M.pin_sx = finale('BEAN STORM', 'YEE HAW!', (S, f, o, t, i) => {
    if (t >= 20 && t <= 60 && t % 10 === 0)
      addProj(S, i, 'stampede', f.x + f.f * 55, GY - 125, f.f * 14, t / 2 - 20);
  }, [3, 70]);
  M.bri_sx = finale('BAKERS DOZEN', 'BON APPETIT!', (S, f, o, t, i) => {
    if (t >= 20 && t <= 56 && (t - 20) % 3 === 0)
      addProj(S, i, 'pastry', f.x + f.f * 54, GY - 120, f.f * 15, ((t - 20) % 9 - 3) * 0.7);
  }, [3, 70]);
  M.sku_sx = finale('BLACKOUT', 'LIGHTS OUT!', (S, f, o, t, i) => {
    if (t === 20) addProj(S, i, 'stink', o.x, GY - 120, 0, 0);
  });
  M.hon_sx = finale('CLOWN CAR', 'BEEP BEEP!', (S, f, o, t, i) => {
    if (t === 20) addProj(S, i, 'car', f.x + f.f * 88, GY - 65, f.f * 19, 0);
  });
  M.mag_sx = finale('CALDERA', 'KABOOM!', (S, f, o, t, i) => {
    if (t >= 20 && t <= 62 && (t - 20) % 14 === 0)
      addProj(S, i, 'meteor', o.x, 152, 0, 2);
  });

  // ---------- projectiles ----------
  const PK = {
    dough: { w: 94, h: 94, life: 146, d: 11, st: 20, kb: 10, hits: 1, hs: 6, lv: 'l' },
    circus: { w: 56, h: 56, life: 118, d: 9, st: 18, kb: 9, hits: 1, hs: 6, grav: 0.65 },
    rock: { w: 60, h: 60, life: 92, d: 10, st: 17, kb: 8, hits: 1, hs: 6, grav: 0.68 },
    stampede: { w: 66, h: 54, life: 98, d: 8, st: 19, kb: 4, hits: 1, hs: 4, sup: 1, grav: 0.55 },
    pastry: { w: 56, h: 48, life: 86, d: 3, st: 14, kb: 2, hits: 1, hs: 2, sup: 1 },
    stink: { w: 305, h: 250, life: 80, d: 6, st: 11, kb: 1, hits: 7, cdm: 10, hs: 3, sup: 1, nocl: 1 },
    car: { w: 180, h: 126, life: 68, d: 35, st: 28, kb: 24, hits: 1, la: -16, hs: 14, sup: 1, eat: 1 },
    meteor: { w: 92, h: 92, life: 48, d: 9, st: 19, kb: 3, hits: 1, hs: 6, sup: 1, grav: 1.6 },
    bean: { w: 58, h: 45, life: 115, d: 12, st: 20, kb: 10, hits: 1, hs: 7, grav: 0.55 },
    crescent: { w: 75, h: 58, life: 88, d: 7, st: 17, kb: 4, hits: 2, cdm: 24, hs: 5 },
    mist: { w: 120, h: 200, life: 32, d: 0, hits: 0, nocl: 1 },
    pad: { w: 100, h: 35, life: 205, d: 12, st: 18, kb: 5, hits: 1, la: -17, hs: 9, nocl: 1, lv: 'l' },
    vent: { w: 125, h: 0, life: 52, d: 15, st: 22, kb: 6, hits: 1, la: -16, hs: 8, nocl: 1 },
    portal: { w: 52, h: 86, life: 23, d: 0, hits: 0, nocl: 1 },
    throne: { w: 108, h: 108, life: 65, d: 14, st: 22, kb: 9, hits: 1, kd: 1, hs: 9, nocl: 1, lv: 'h' },
    bubble: { w: 94, h: 94, life: 116, d: 10, st: 18, kb: 3, hits: 1, la: -21, hs: 8, grav: -0.16 },
    drone: { w: 49, h: 36, life: 101, d: 6, st: 16, kb: 4, hits: 1, hs: 4 },
    mirror: { w: 36, h: 264, life: 47, d: 8, st: 14, kb: 17, hits: 1, hs: 6, nocl: 1 },
    chili: { w: 43, h: 55, life: 50, d: 5, st: 12, kb: 4, hits: 1, grav: 0.85, hs: 4 },
    flame: { w: 86, h: 120, life: 46, d: 5, st: 14, kb: 6, hits: 1, hs: 4, nocl: 1 },
    swarm: { w: 65, h: 54, life: 80, d: 6, st: 17, kb: 2, hits: 1, hs: 4, sup: 1 },
    vacuum: { w: 0, h: 0, life: 37, d: 0, hits: 0, nocl: 1 },
    scrap: { w: 200, h: 224, life: 42, d: 34, st: 28, kb: 28, hits: 1, la: -14, hs: 14, sup: 1, eat: 1 },
    inferno: { w: 148, h: 0, life: 22, d: 6, st: 18, kb: 15, hits: 1, hs: 5, sup: 1, nocl: 1 },
    ball: { w: 56, h: 56, life: 120, d: 10, st: 22, kb: 9, hits: 1, hs: 7 },
    wave: { w: 46, h: 124, life: 84, d: 8, st: 20, kb: 8, hits: 1, hs: 6 },
    shot: { w: 30, h: 30, life: 70, d: 5, st: 15, kb: 5, hits: 1, hs: 4 },
    nade: { w: 26, h: 26, life: 240, grav: 0.5, d: 8, st: 18, kb: 6, hits: 1, hs: 6 },
    capsule: { w: 28, h: 28, life: 29, grav: 0.5, d: 13, st: 22, kb: 9, hits: 0, hs: 8, radius: 70 },
    cloud: { w: 160, h: 126, life: 170, d: 2, st: 0, kb: 0, hits: 99, cdm: 24, nocl: 1, soft: 1 },
    fog: { w: 116, h: 146, life: 280, d: 12, st: 24, kb: 10, hits: 1, hs: 8, big: 1 },
    quake: { w: 74, h: 46, life: 46, d: 10, st: 20, kb: 7, la: -9, kd: 1, hits: 1, hs: 7, nocl: 1 },
    beam: { w: 1700, h: 112, life: 52, d: 6, st: 22, kb: 6, hits: 6, cdm: 7, hs: 5, nocl: 1, eat: 1, sup: 1 },
    nuke: { w: 10, h: 10, life: 34, d: 38, st: 30, kb: 16, la: -16, kd: 1, hits: 1, hs: 18, nocl: 1, eat: 1, sup: 1 },
    bomb: { w: 30, h: 40, life: 200, d: 0, st: 0, kb: 0, hits: 0, nocl: 1 },
    boom: { w: 176, h: 220, life: 8, d: 9, st: 22, kb: 8, la: -10, kd: 1, hits: 1, hs: 7, nocl: 1, sup: 1 },
  };
  function addProj(S, i, k, x, y, vx, vy) {
    const d = PK[k];
    const p = { o: i, k: k, x: x, y: y, vx: vx, vy: vy || 0, t: 0, life: d.life, hits: d.hits, cd: 0, w: d.w, h: d.h };
    if (k === 'capsule') p.t = -1; // ejection is age zero, before the first step of the arc
    S.pr.push(p);
    return p;
  }

  // ---------- state ----------
  function newFighter(ch, i) {
    return { ch: ch, x: i ? 880 : 400, y: GY, vx: 0, vy: 0, f: i ? -1 : 1, hp: 100, mt: 30, st: 'idle', t: 0, mv: null, hm: 0, hc: 0, walkStart: null,
      skill: null, reaction: null, stun: 0, cmb: 0, inv: 0, in: 0, pin: 0, bp: 0, bt: 0, bufferedSpecial: null, bufferedOverhead: false, backTap: 0, backTapFrame: -DASH_TAP_FRAMES - 1, aa: 0, cr: 0, dealt: 0, de: 0, lt: 99 };
  }
  function newMatch(c0, c1, stage) {
    return { frame: 0, phase: 'intro', pt: 0, round: 1, timer: ROUND_FRAMES, stop: 0, sf: -1, f: [newFighter(c0, 0), newFighter(c1, 1)],
      pr: [], grab: null, wins: [0, 0], win: -1, rw: -1, perfect: 0, stage: stage || 0, ev: [] };
  }
  function resetRound(S) {
    for (let i = 0; i < 2; i++) {
      const f = S.f[i], mt = f.mt;
      S.f[i] = newFighter(f.ch, i);
      S.f[i].mt = Math.max(mt, 30);
    }
    S.pr.length = 0; S.grab = null; S.timer = ROUND_FRAMES; S.phase = 'intro'; S.pt = 0; S.stop = 0; S.rw = -1; S.perfect = 0; S.sf = -1;
  }

  function hurt(f) {
    const s = CH[f.ch].sc;
    let h = 178, w = 54;
    if (f.st === 'crouch' || (f.st === 'atk' && M[f.mv].low) || (f.st === 'block' && f.cr) ||
        (f.mv === 'kir_sb' && f.t >= 18 && f.t < 37)) h = 116;
    else if (f.st === 'airhit') h = 120;
    return [f.x - (w * s) / 2, f.y - h * s, w * s, h * s];
  }
  function overlap(a, b) { return a[0] < b[0] + b[2] && a[0] + a[2] > b[0] && a[1] < b[1] + b[3] && a[1] + a[3] > b[1]; }
  function hitBox(f, h) {
    const s = CH[f.ch].sc, b = h.b;
    const x0 = f.f > 0 ? f.x + b[0] * s : f.x - (b[0] + b[2]) * s;
    return [x0, f.y - (b[1] + b[3]) * s, b[2] * s, b[3] * s];
  }
  function freeToAct(st) { return st === 'idle' || st === 'walk' || st === 'crouch'; }
  function neutral(f) { return freeToAct(f.st); }
  function airborne(f) { return f.y < GY || f.vy < 0; }
  // A spent air attack and a knockout bounce both set aa. Rewind the
  // current arc by t steps of gravity. Only an intervening floor impact
  // gives a launch point below the street, even on a cold snapshot.
  function rebounding(f) {
    if (f.st !== 'ko' || !f.aa || !airborne(f)) return false;
    const launchY = f.y - f.t * f.vy + FALL_GRAVITY * f.t * (f.t - 1) / 2;
    return launchY > GY + .5;
  }
  function protectedTicks(f) {
    if (f.st === 'down') return DOWN_FRAMES - f.t + GETUP_FRAMES + WAKE_INV;
    if (f.st === 'getup') return GETUP_FRAMES - f.t + WAKE_INV;
    return f.inv;
  }
  function dashSpeed(f) { return 9 + CH[f.ch].walk * 1.6; }
  function attackDuration(f, move = M[f.mv]) {
    if (f.hc === 2) return move.dur + (move.blockRecovery ?? 0);
    return move.dur + (f.hc ? 0 : move.whiffRecovery ?? 0);
  }

  function rexPressure(f) {
    if (CH[f.ch].id !== 'rex') return 0;
    return f.mt >= 100 ? 3 : f.mt >= 75 ? 2 : f.mt >= 50 ? 1 : 0;
  }

  function gainMeter(S, i, gain) {
    if (!gain) return;
    const f = S.f[i], before = rexPressure(f);
    f.mt = Math.min(100, f.mt + gain);
    if (before < 2 && rexPressure(f) >= 2) S.ev.push({ k: 'pressure', i });
  }

  // returns 0 = whiff, 1 = hit, 2 = blocked
  function hitF(S, ai, h, o) {
    const a = S.f[ai], d = S.f[1 - ai], AC = CH[a.ch], DC = CH[d.ch];
    if (d.inv > 0 || d.st === 'down' || d.st === 'getup' || d.st === 'ko' || d.st === 'win') return 0;
    if (S.phase !== 'fight') return 0;
    const dir = o.dir, back = dir > 0 ? B.R : B.L;
    const cx = o.x, cy = o.y;
    const special = !!(h.sp || h.sup);
    if (h.soft) { // lingering gas: damage only
      d.hp -= h.d * AC.pow * DC.def; a.dealt += h.d;
      S.ev.push({ k: 'cough', x: d.x, y: d.y - 150 * DC.sc });
      return 1;
    }
    const dn = d.in & B.D;
    const canBlk = (neutral(d) || d.st === 'block') && !airborne(d);
    if (!h.force && canBlk && (d.in & back) && !(h.lv === 'l' && !dn) && !(h.lv === 'h' && dn)) {
      const chip = special ? h.d * 0.25 * AC.pow * DC.def : 0;
      const push = h.blockKb ?? (h.kb || 4) * 0.7;
      d.hp = Math.max(d.hp - chip, chip > 0 && d.hp > 1 ? 1 : d.hp);
      d.st = 'block'; d.t = 0; d.cr = dn ? 1 : 0; d.stun = h.blockstun || Math.floor((h.st || 16) * 0.7) + 2; d.vx = dir * push; d.mv = null;
      gainMeter(S, ai, (h.g || 0) * 0.5); gainMeter(S, 1 - ai, 2);
      S.stop = Math.max(S.stop, Math.floor((h.hs || 5) * 0.6));
      S.ev.push({ k: 'hit', x: cx, y: cy, dir, p: h.d, blk: 1, sp: special });
      if (!o.proj && (d.x <= XL + 2 || d.x >= XR - 2) && !airborne(a)) a.vx = -dir * push;
      return 2;
    }
    const armored = d.st === 'atk' && M[d.mv].armor && d.t >= M[d.mv].armor[0] && d.t <= M[d.mv].armor[1];
    const scale = h.sup ? Math.max(0.7, 1 - 0.06 * d.cmb) : Math.max(0.45, 1 - 0.1 * d.cmb);
    const dmg = h.d * AC.pow * DC.def * scale * (armored ? 0.7 : 1);
    d.hp -= dmg; a.dealt += dmg;
    gainMeter(S, ai, h.g); gainMeter(S, 1 - ai, dmg * 0.5);
    S.stop = Math.max(S.stop, h.hs || 5);
    S.ev.push({ k: 'hit', x: cx, y: cy, dir, p: h.d, blk: 0, sp: special, sup: !!h.sup, v: 1 - ai, n: d.cmb + 1 });
    if (armored && d.hp > 0) { S.ev.push({ k: 'armor', i: 1 - ai, x: d.x, y: d.y - 100 }); return 1; }
    d.cmb++; d.mv = null; d.skill = null; d.t = 0; d.hm = 0; d.cr = 0;
    const air = airborne(d) || d.st === 'airhit';
    const launch = h.la || h.kd || air || (h.ender && d.cmb >= 3);
    if (d.hp <= 0) {
      d.hp = 0; d.st = 'ko'; d.vy = Math.min(h.la || 0, -11); d.vx = dir * Math.max(h.kb || 0, 7);
    } else if (h.hold) {
      d.st = 'hit'; d.stun = h.st; d.vx = 0; if (air) { d.vy = 0; d.st = 'airhit'; d.vy = -3; }
    } else if (launch) {
      d.st = 'airhit'; d.vy = h.la || (air ? -8 : -9); d.vx = dir * (h.kb || 4) * 0.75;
      if (d.cmb >= 9) d.inv = 90;
    } else {
      d.st = 'hit'; d.stun = h.st; d.vx = dir * h.kb;
    }
    // Preserve the floor-relative contact for a grounded strike, including
    // launches that replace the defender's stance before the impact is drawn.
    d.reaction = air ? null : { height: d.y - cy };
    if (!o.proj && (d.x <= XL + 2 || d.x >= XR - 2) && !airborne(a)) a.vx = -dir * (h.kb || 4) * 0.6;
    return 1;
  }

  function clearAttackBuffer(f) {
    f.bt = 0; f.bp = 0; f.bufferedSpecial = null; f.bufferedOverhead = false;
  }

  // Latch the press against the pose the player saw. The normal attack
  // buffer can expire while a Super or an earlier projectile freezes play.
  function queueFollowUp(S, f, i) {
    if (S.phase !== 'fight') return;
    if (f.mv === 'rex_sb' && f.t + 1 < M.rex_sb.stamp && !(f.in & B.U)) {
      const id = f.bufferedSpecial, action = kickbackState(f);
      if (!action.finish && (id === 'rex_sn' || id === 'rex_ss') && f.mt >= M[id].cost) action.finish = id;
      clearAttackBuffer(f);
    } else if (f.mv === 'kir_sb' && S.pr.some(p => p.o === i && canSignal(f, p))) {
      f.skill = { pending: true };
      clearAttackBuffer(f);
    }
  }

  function startMove(S, f, id, i) {
    const m = M[id];
    f.st = 'atk'; f.mv = id; f.skill = null; f.t = 0; f.hm = 0; f.hc = 0;
    clearAttackBuffer(f);
    if (m.cost) f.mt -= m.cost;
    if (m.sup) { S.stop = 36; S.sf = i; S.ev.push({ k: 'super', i: i, nm: m.nm }); }
    else if (m.sp) S.ev.push({ k: 'special', i: i, nm: m.nm });
    else if (id !== 'dud') S.ev.push({ k: 'swing', i: i, heavy: id === 'kick' || id === 'sweep' || id === 'jk' || id === 'rex_overhead' ? 1 : 0 });
  }

  function tryAttack(S, f, i, crouching) {
    if (f.bt <= 0) return false;
    const bp = f.bp, C = CH[f.ch];
    if (bp & B.X) {
      if (f.mt >= 100) { startMove(S, f, C.mv.sx, i); return true; }
      startMove(S, f, 'dud', i); return true;
    }
    if (bp & B.S) {
      const id = f.bufferedSpecial;
      if (M[id]?.neutral && (!neutral(f) || airborne(f))) return false;
      if (M[id] && f.mt >= M[id].cost) startMove(S, f, id, i); else startMove(S, f, 'dud', i);
      return true;
    }
    if ((bp & THROW_BUTTONS) === THROW_BUTTONS && C.id === 'rex') { startMove(S, f, 'rex_throw', i); return true; }
    if (f.bufferedOverhead && !crouching) { startMove(S, f, 'rex_overhead', i); return true; }
    if (bp & B.P) { startMove(S, f, crouching ? 'cp' : 'jab', i); return true; }
    if (bp & B.K) { startMove(S, f, crouching ? 'sweep' : 'kick', i); return true; }
    return false;
  }

  function upd(S, i) {
    const f = S.f[i], o = S.f[1 - i], C = CH[f.ch], inp = f.in;
    if (f.inv > 0) f.inv--;
    if (f.st === 'atk' && f.reaction?.parried) {
      f.st = 'hit'; f.t = 0; f.mv = f.skill = null; f.stun = 13;
      f.vx = 0; f.vy = Math.max(0, f.vy); f.reaction = null;
    }
    const fwd = f.f > 0 ? B.R : B.L, bk = f.f > 0 ? B.L : B.R;
    switch (f.st) {
      case 'idle': case 'walk': case 'crouch': {
        if (o.x > f.x) f.f = 1; else if (o.x < f.x) f.f = -1;
        f.cmb = 0; f.aa = 0;
        const dn = !!(inp & B.D);
        if (tryAttack(S, f, i, dn)) { f.vx = 0; break; }
        const nf = f.f > 0 ? B.R : B.L, nb = f.f > 0 ? B.L : B.R;
        if (f.de & nb && C.id === 'rex' && !dn && !(inp & B.U)) {
          if (f.backTap === nb && S.frame - f.backTapFrame <= DASH_TAP_FRAMES) {
            f.st = 'backdash'; f.t = 0; f.vx = -f.f * 18; f.backTap = 0; f.lt = 99;
            S.ev.push({ k: 'dash', x: f.x, y: GY, d: -f.f });
            break;
          }
          f.backTap = nb;
          f.backTapFrame = S.frame;
        }
        // forward, forward: a short dash
        if (f.de & nf) {
          f.backTap = 0;
          if (f.lt <= DASH_TAP_FRAMES && !dn && !(inp & B.U)) { f.st = 'dash'; f.t = 0; f.lt = 99; f.vx = f.f * dashSpeed(f); S.ev.push({ k: 'dash', x: f.x, y: GY, d: f.f }); break; }
          f.lt = 0;
        }
        if (inp & B.U) {
          f.st = 'jump'; f.t = 0; f.vy = -C.jv; f.vx = (inp & nf ? 1 : inp & nb ? -1 : 0) * f.f * C.walk * 1.4;
          S.ev.push({ k: 'jump', x: f.x, y: GY });
        } else if (dn) { if (f.st !== 'crouch') f.t = 0; f.st = 'crouch'; f.vx = 0; }
        else if (inp & nf) { if (f.st !== 'walk') f.t = 0; f.st = 'walk'; f.vx = C.walk * f.f; }
        else if (inp & nb) { if (f.st !== 'walk') f.t = 0; f.st = 'walk'; f.vx = -C.walk * 0.78 * f.f; }
        else { if (f.st !== 'idle') f.t = 0; f.st = 'idle'; f.vx = 0; }
        // A reversal keeps the walk clock. Store its starting position so
        // a rejoining renderer can measure net travel through direction changes.
        if (f.st === 'walk' && (!f.t || fwd !== nf ||
          (f.x === XL && f.vx > 0) || (f.x === XR && f.vx < 0))) {
          f.walkStart = { x: f.x, t: f.t, back: f.vx * f.f < 0 };
        }
        f.x += f.vx; f.t++;
        break;
      }
      case 'dash': {
        if (f.t >= 5 && tryAttack(S, f, i, false)) { f.vx *= 0.5; break; }
        f.x += f.vx; f.vx *= DASH_DRAG; f.t++;
        if (f.t >= 15) { f.st = 'idle'; f.t = 0; f.vx = 0; }
        break;
      }
      case 'backdash': {
        if (f.t < BACKDASH_TRAVEL) { f.x += f.vx; f.vx *= DASH_DRAG; }
        else f.vx = 0;
        if (++f.t >= BACKDASH_FRAMES) { f.st = 'idle'; f.t = 0; }
        break;
      }
      case 'jump': {
        if (!f.aa && f.bt > 0 && (f.bp & (B.P | B.K))) { const id = f.bp & B.K ? 'jk' : 'jp'; startMove(S, f, id, i); f.aa = 1; }
        f.vy += GRAV; f.y += f.vy; f.x += f.vx; f.t++;
        if (f.y >= GY && f.vy > 0) { f.y = GY; f.vy = 0; f.vx = 0; f.st = 'idle'; f.t = 0; f.mv = null; S.ev.push({ k: 'land', x: f.x, y: GY }); }
        break;
      }
      case 'atk': {
        const m = M[f.mv], t = f.t;
        if (f.mv === 'gas_riposte' && f.hc === 1 && f.bt && (f.bp & B.S) && f.bufferedSpecial === 'gas_ss' && f.mt >= M.gas_ss.cost) {
          startMove(S, f, 'gas_ss', i);
          f.skill = { linked: 'gas_riposte' };
          break;
        }
        if (m.vel) for (let k = 0; k < m.vel.length; k++) { const v = m.vel[k]; if (v[0] === t) { if (v[1] !== null) f.vx = v[1] * f.f; if (v[2] !== null) f.vy = v[2]; } }
        if (f.mv === 'rex_ss' && f.skill?.linked && t === 8) f.vx += 3 * f.f;
        if (m.inv && t >= m.inv[0] && t <= m.inv[1]) f.inv = Math.max(f.inv, 2);
        let release;
        if (m.spawn) for (const s of m.spawn) {
          if (s.t !== t) continue;
          addProj(S, i, s.k, f.x + s.x * f.f * C.sc, f.y - s.y * C.sc, s.vx * f.f, s.vy || 0);
          if (s.recoil) {
            f.vx = -(f.skill?.linked ? 2 : s.recoil) * f.f;
            release = { x: f.x, y: f.y, dir: f.f, mv: f.mv, t: t + 1, grounded: !airborne(f) };
          }
        }
        if (m.ev) for (const e of m.ev) {
          if (e.t !== t) continue;
          const event = { k: e.k, i, sz: e.sz, w: e.w, jet: e.jet, down: e.down, ...release };
          if (f.skill?.linked) event.linked = f.skill.linked;
          S.ev.push(event);
        }
        if (m.fn) { m.fn(S, f, o, t, i); if (M[f.mv] !== m) break; }
        if (airborne(f)) {
          if (!(m.ng && t >= m.ng[0] && t < m.ng[1])) f.vy += GRAV * (m.gm || 1);
          f.y += f.vy; f.x += f.vx;
          if (f.y >= GY && f.vy > 0) {
            f.y = GY; f.vy = 0; f.vx = 0;
            S.ev.push({ k: 'land', x: f.x, y: GY });
            if (m.land) m.land(S, f, o, i);
            if (m.air) { f.st = 'idle'; f.t = 0; f.mv = null; break; }
            if (m.le && f.t < m.dur - m.le) f.t = m.dur - m.le;
          }
        } else {
          f.x += f.vx;
          if (!(m.keep && t < m.keep)) f.vx *= 0.8;
        }
        // chains and cancels
        if (m.cancel && t < m.dur && f.hc && f.bt > 0 && !airborne(f)) {
          const bp = f.bp; let nx = null;
          if (bp & (B.S | B.X)) { if (tryAttack(S, f, i, false)) break; }
          else if ((bp & B.P) && f.mv === 'jab') nx = 'jab2';
          else if ((bp & B.K) && (f.mv === 'jab' || f.mv === 'jab2' || f.mv === 'cp')) nx = (inp & B.D) ? 'sweep' : 'kick';
          if (nx) { startMove(S, f, nx, i); break; }
        }
        f.t++;
        if (f.t >= attackDuration(f, m)) { f.mv = null; f.skill = null; f.t = 0; if (airborne(f)) { f.st = 'jump'; f.aa = 1; } else { f.st = 'idle'; f.vx = 0; } }
        break;
      }
      case 'hit': case 'block': {
        // A parried jump-in keeps falling toward the point of the blade.
        if (airborne(f)) {
          f.vy += GRAV;
          f.y = Math.min(GY, f.y + f.vy);
          if (f.y === GY) f.vy = 0;
        }
        f.x += f.vx; f.vx *= 0.84; f.stun--; f.t++;
        if (f.stun <= 0) { f.st = airborne(f) ? 'jump' : 'idle'; f.t = 0; f.vx = 0; f.cmb = 0; f.reaction = null; }
        break;
      }
      case 'airhit': case 'ko': {
        if (f.y < GY || f.vy < 0) {
          f.vy += FALL_GRAVITY; f.y += f.vy; f.x += f.vx;
          if (f.y >= GY && f.vy > 0) {
            f.y = GY;
            S.ev.push({ k: 'thud', x: f.x, y: GY });
            if (f.st === 'ko' && f.vy > 9 && !f.aa) { f.vy = -f.vy * 0.35; f.vx *= 0.6; f.aa = 1; f.y = GY - 1; }
            else { f.vy = 0; if (f.st === 'airhit') { f.st = 'down'; f.t = 0; f.vx *= 0.4; } }
          }
        } else { f.x += f.vx; f.vx *= 0.85; if (f.st === 'airhit') { f.st = 'down'; f.t = 0; } }
        if (!airborne(f)) f.reaction = null;
        f.t++;
        break;
      }
      case 'down': {
        f.x += f.vx; f.vx *= 0.85; f.t++;
        if (f.t >= DOWN_FRAMES) { f.st = 'getup'; f.t = 0; f.vx = 0; }
        break;
      }
      case 'getup': {
        f.t++; f.inv = Math.max(f.inv, 2);
        if (f.t >= GETUP_FRAMES) { f.st = 'idle'; f.t = 0; f.cmb = 0; f.inv = WAKE_INV; }
        break;
      }
      case 'win': f.t++; break;
    }
    if (f.st !== 'walk') f.walkStart = null;
    if (f.mt > 100) f.mt = 100;
  }

  function parry(S, i, m, h, height) {
    const a = S.f[i], d = S.f[1 - i];
    if (d.mv !== 'gas_sb' || h.lv === 'l' || m.sup || (a.x - d.x) * d.f <= 0) return false;
    const [first, last] = M.gas_sb.parry;
    if (d.t < first || d.t > last || (m.armor && a.t >= m.armor[0] && a.t <= m.armor[1])) return false;
    // Hold the attacking limb against the glove throughout hitstop. Cancel
    // the strike before the first live update, including for a jump-in.
    a.reaction = { parried: true };
    d.mv = 'gas_riposte'; d.t = 0;
    d.skill = { waist: height < 184 };
    clearAttackBuffer(a); clearAttackBuffer(d);
    S.stop = Math.max(S.stop, 7);
    S.ev.push({ k: 'parry', i: 1 - i, x: d.x + d.f * 104, y: GY - (d.skill.waist ? 148 : 233), dir: d.f });
    return true;
  }

  function throwReady(f) {
    return f.st === 'atk' && f.t === M[f.mv].grabAt && !airborne(f);
  }

  function bodyContact(a, b) {
    return 31 * (CH[a.ch].sc + CH[b.ch].sc);
  }

  function plantStep(f, distance) {
    if (!distance) return;
    const action = f.skill ??= { travel: 0 };
    action.travel += distance;
    f.x += f.f * distance;
  }

  // Take a real step into the clinch. Share the available ground if two
  // Titans step at once. Neither player can shove the other into range.
  function approachClinch(a, b) {
    // Walking away at a wall cannot give a throw extra ground.
    clampX(a); clampX(b);
    const { grabAt, stride } = M.tit_sb;
    const dir = Math.sign(b.x - a.x);
    const first = grabAt - stride.length + 1;
    const stepA = a.mv === 'tit_sb' && a.f === dir ? stride[a.t - first] || 0 : 0;
    const stepB = b.mv === 'tit_sb' && b.f === -dir ? stride[b.t - first] || 0 : 0;
    if (!stepA && !stepB) return;
    const room = Math.max(0, Math.abs(b.x - a.x) - bodyContact(a, b));
    const scale = Math.min(1, room / (stepA + stepB));
    plantStep(a, stepA * scale);
    plantStep(b, stepB * scale);
  }

  function canGrab(a, d, prior) {
    if (d.inv > 0 || airborne(d)) return false;
    // A newly activated Super owns this tick's freeze.
    if (d.st === 'atk' && !d.t && M[d.mv].sup) return false;
    if (d.st === 'backdash' && d.t < BACKDASH_THROW_IMMUNITY) return false;
    if (!neutral(d) && !['atk', 'dash', 'backdash'].includes(d.st)) return false;
    const reach = bodyContact(a, d) + 24;
    const dx = (d.x - a.x) * a.f;
    // Do not throw someone on the tick they leave stun.
    if (a.mv === 'tit_sb' && (prior === 'hit' || prior === 'block')) return false;
    return dx > 0 && dx <= reach + 1e-9;
  }

  function throwEscape(S, i) {
    const a = S.f[i], d = S.f[1 - i];
    for (const f of [a, d]) {
      f.st = 'hit'; f.mv = f.skill = null; f.t = 0; f.stun = 11; f.cmb = 0; f.reaction = { escape: true };
      clearAttackBuffer(f);
    }
    a.vx = -a.f * 6;
    d.vx = a.f * 6;
    S.ev.push({ k: 'throwEscape', x: (a.x + d.x) / 2, y: GY - 155 });
  }

  function startThrow(S, throwEdges, prior) {
    for (let i = 0; i < 2; i++) {
      const a = S.f[i], d = S.f[1 - i];
      if (!throwReady(a) || !canGrab(a, d, prior[1 - i])) continue;
      const toss = a.mv === 'tit_sb';
      if ((!toss && (throwEdges & (1 << (1 - i)))) || (throwReady(d) && canGrab(d, a, prior[i]))) {
        throwEscape(S, i);
      } else {
        if (toss) {
          S.grab = { i, dir: a.f, start: a.x, caught: d.x };
          a.mv = 'tit_toss'; a.skill = null; a.t = 0;
        } else S.grab = { i, until: S.frame + THROW_ESCAPE_FRAMES };
        a.vx = d.vx = 0;
        d.st = 'grabbed'; d.mv = d.skill = null; d.t = 0; d.f = -a.f; d.cmb = 0;
        clearAttackBuffer(d);
        S.ev.push({ k: 'grab', x: (a.x + d.x) / 2, y: GY - 155 });
      }
      return;
    }
  }

  function updateThrow(S, throwEdges) {
    const { i, until } = S.grab;
    if (S.f[i].mv === 'tit_toss') return ringToss(S);
    if (throwEdges & (1 << (1 - i))) {
      throwEscape(S, i);
    } else if (S.frame >= until) {
      const a = S.f[i], d = S.f[1 - i];
      a.t++;
      hitF(S, i, M.rex_throw.throwHit, { dir: a.f, x: d.x, y: d.y - 130 });
    } else {
      return;
    }
    S.grab = null;
  }

  // The clinch owns both roots until the pavement hit. Make space for the
  // new order during the lift, while both fighters are still in contact.
  function ringToss(S) {
    const { i, start, caught, dir } = S.grab;
    const a = S.f[i], d = S.f[1 - i], t = ++a.t;
    d.t = t;
    const gap = 148, pivot = Math.max(XL + gap, Math.min(XR - gap, start + dir * 12));
    const turn = Math.min(t / 16, 1);
    a.x = start + (pivot - start) * turn * turn * (3 - 2 * turn);
    if (t === 15) { a.f = -dir; d.f = dir; }
    // Tick, horizontal distance from Titan in the incoming direction, lift.
    const path = [[0, (caught - start) * dir, 0], [5, 94, 8], [10, 92, 118],
      [14, 22, 214], [17, -60, 226], [20, -115, 196], [23, -138, 120], [26, -gap, 0]];
    const n = path.findIndex(key => key[0] >= t);
    const [at, x, y] = path[n - 1], [end, nextX, nextY] = path[n];
    const u = (t - at) / (end - at);
    d.x = a.x + dir * (x + (nextX - x) * u);
    clampX(d);
    d.y = GY - y - (nextY - y) * u;
    if (t === 18) S.ev.push({ k: 'fart', i, sz: 3, down: 1, w: 'BRRROOOM!' });
    if (t !== M.tit_toss.impact) return;
    hitF(S, i, M.tit_toss.throwHit, { dir: a.f, x: d.x, y: GY - 38 });
    if (d.hp > 0) d.st = 'down';
    d.vy = 0; d.vx = a.f * 1.5; d.reaction = null; a.vx = 0;
    S.ev.push({ k: 'slam', x: d.x, y: GY, sz: 3 });
    S.grab = null;
  }

  function ghosted(f) {
    if (f.st === 'down' || f.st === 'ko' || f.st === 'getup') return true;
    if (f.st === 'atk') { const g = M[f.mv].ghost; if (g && f.t >= g[0] && f.t <= g[1]) return true; }
    return false;
  }
  function clampX(f) { if (f.x < XL) f.x = XL; else if (f.x > XR) f.x = XR; }

  function projectileBox(p) { return [p.x - p.w / 2, p.y - p.h / 2, p.w, p.h]; }

  function validCloudFuse(p) {
    return Number.isInteger(p.fuse) && p.fuse > 0 && p.fuse <= CLOUD_FUSE_TICKS &&
      (p.igniter === 0 || p.igniter === 1);
  }

  function resolveClouds(S, dispersals, ignitions) {
    for (const p of S.pr) {
      if (!p.grenade || p.life <= 0) continue;
      const armed = p.fuse !== undefined;
      if (armed && !validCloudFuse(p)) {
        p.life = 0;
        continue;
      }
      const box = projectileBox(p);
      const dispersal = dispersals.find(strike => overlap(strike.box, box));
      if (dispersal) {
        p.life = 0;
        S.ev.push({ k: 'cloudDisperse', x: p.x, y: p.y, dir: dispersal.dir });
      } else if (armed) {
        if (--p.fuse !== 0) continue;
        p.life = 0;
        S.ev.push({ k: 'cloudBurst', x: p.x, y: p.y, w: p.w, h: p.h });
        const target = S.f[1 - p.igniter];
        if (overlap(box, hurt(target))) {
          const dir = target.x >= p.x ? 1 : -1;
          hitF(S, p.igniter, { d: 12, st: 18, kb: 7, hs: 6, sp: 1 }, { dir, x: p.x, y: p.y, proj: 1 });
        }
      } else {
        const ignition = ignitions.find(strike => overlap(strike.box, box));
        if (!ignition) continue;
        p.fuse = CLOUD_FUSE_TICKS;
        p.igniter = ignition.i;
        p.life = Math.max(p.life, CLOUD_FUSE_TICKS + 1);
        S.ev.push({ k: 'cloudIgnite', x: p.x, y: p.y });
      }
    }
  }

  function canSignal(f, p) {
    const move = M.kir_sb, next = p.t + 1;
    return f?.mv === 'kir_sb' && p.k === 'capsule' && p.source === undefined &&
      f.t === p.t + move.spawn[0].t + 1 && p.life > move.warning && !f.skill?.pending &&
      next >= move.signal[0] && next <= move.signal[1];
  }

  function flyCapsule(S, p) {
    // Set the arc once, after both players have moved on the release tick.
    // Keep the original fuse and let the defender dodge after ejection.
    if (!p.t) {
      // A mirror can already have reversed the shot this tick.
      const source = p.source === 0 || p.source === 1 ? p.source : p.o;
      const shooter = S.f[source];
      const launch = M.kir_sb.spawn[0].x * CH[shooter.ch].sc;
      const distance = (S.f[1 - source].x - p.x) * shooter.f;
      const speed = Math.max(M.kir_sb.minRange - launch, distance) / p.life;
      p.vx = Math.sign(p.vx) * Math.min(Math.abs(p.vx), speed);
      return;
    }
    const f = S.f[p.o], d = PK.capsule;
    if (f.mv === 'kir_sb' && f.skill?.pending && p.source === undefined) {
      p.life = M.kir_sb.warning;
      f.skill = { trigger: f.t };
    }
    p.x += p.vx;
    p.vy += d.grav;
    p.y += p.vy;
    if (p.x <= XL || p.x >= XR) { clampX(p); p.vx = 0; }
    if (p.life > 0 && p.y < GY - p.h / 2) return;
    p.life = 0;
    const x = p.x, y = Math.min(p.y, GY - p.h / 2), r = d.radius;
    S.ev.push({ k: 'airburst', x, y, r });
    const [left, top, w, h] = hurt(S.f[1 - p.o]);
    const dx = x - Math.max(left, Math.min(x, left + w));
    const dy = y - Math.max(top, Math.min(y, top + h));
    if (dx * dx + dy * dy > r * r) return;
    const dir = Math.sign(p.vx) || (p.x === XL ? -1 : 1);
    hitF(S, p.o, { ...d, sp: 1 }, { dir, x: x - dx, y: y - dy, proj: 1 });
  }

  function stepProjectiles(S) {
    const pr = S.pr;
    for (let n = 0; n < pr.length; n++) {
      const p = pr[n], d = PK[p.k], own = S.f[p.o], def = S.f[1 - p.o];
      if (p.life <= 0) continue;
      p.t++; p.life--; if (p.cd > 0) p.cd--;
      if (p.k === 'capsule') { flyCapsule(S, p); continue; }
      if (p.k === 'scrap' && p.t <= 9) {
        if (own.mv !== 'bot_sx') p.life = 0;
        continue;
      }
      if (p.k === 'crescent') {
        if (p.t === 33) p.vy = 3;
        if (p.t >= 33) p.vx = (own.x - p.x) / Math.max(1, 70 - p.t);
        if (p.t >= 70) { p.life = 0; continue; }
      } else if (p.k === 'drone' || p.k === 'swarm') {
        const speed = p.k === 'swarm' ? 15 : 10;
        const aim = delta => Math.max(-speed, Math.min(speed, delta * 0.12));
        p.vx += (aim(def.x - p.x) - p.vx) * 0.15;
        p.vy += (aim(def.y - 118 - p.y) - p.vy) * 0.15;
      } else if (p.k === 'mirror') {
        for (const q of pr) {
          if (q.o === p.o || q.life <= 0 || PK[q.k].nocl || PK[q.k].sup || !q.vx) continue;
          if (Math.abs(q.x - p.x) > (p.w + q.w) / 2 || Math.abs(q.y - p.y) > (p.h + q.h) / 2) continue;
          // Reflection changes who scores the hit. Keep the original emitter
          // for the projectile artwork, including after a network restore.
          if (q.source === undefined) q.source = q.o;
          q.vx *= -1; q.o = p.o; q.cd = 0;
          S.ev.push({ k: 'armor', i: p.o, x: q.x, y: q.y });
        }
      } else if (p.k === 'pad' && p.t < 17) {
        continue; // Let the planter slide clear before the cushion arms.
      } else if (p.k === 'throne' && p.t > 19) {
        p.vy += 1.35;
      } else if (p.k === 'vent' || p.k === 'inferno') {
        const age = p.t - (p.k === 'vent' ? 31 : 4);
        if (age <= 0) continue;
        p.h = Math.min(320, age * 42, p.life * 40);
        p.y = GY - p.h / 2;
      } else if (p.k === 'vacuum' && own.mv !== 'bot_sx') {
        p.life = 0; continue;
      }
      if (p.k === 'beam') {
        if (own.st !== 'atk') { p.life = 0; continue; }
        const origin = M[own.mv].origin, sc = CH[own.ch].sc;
        p.x = own.x + own.f * ((origin ? origin.x * sc : 40) + p.w / 2);
        p.y = own.y - (origin ? origin.y : 92) * sc; p.vx = own.f;
      } else if (p.k === 'nuke') {
        const r = Math.min(p.t * 17, 540); p.w = r * 2; p.h = r * 1.5;
      } else {
        if (d.grav) p.vy += d.grav;
        p.x += p.vx; p.y += p.vy;
        if ((p.k === 'bean' || p.k === 'stampede' || p.k === 'circus') && p.y >= GY - 24) { p.y = GY - 24; p.vy = -13; S.ev.push({ k: 'puff', x: p.x, y: p.y, sz: 1 }); }
        if ((p.k === 'rock' || p.k === 'meteor') && p.y >= GY - p.h / 2) {
          p.life = 0;
          S.ev.push({ k: 'slam', x: p.x, y: GY, sz: 1 });
          if (p.k === 'rock') addProj(S, p.o, 'flame', p.x, GY - 60, 0, 0);
          continue;
        }
        if (p.k === 'chili' && p.y >= GY - 26) {
          p.life = 0; addProj(S, p.o, 'flame', p.x, GY - 60, 0, 0); continue;
        }
        if (p.k === 'throne' && p.y >= GY - 54) {
          p.life = 0; S.ev.push({ k: 'slam', x: p.x, y: GY, sz: 2 }); continue;
        }
        if (p.k === 'nade' && p.y >= GY - 14) { explode(S, p); continue; }
        if (p.k === 'bomb' && p.y >= GY - 20) { p.life = 0; addProj(S, p.o, 'boom', p.x, GY - 100, 0, 0); S.ev.push({ k: 'boom', x: p.x, y: GY - 30 }); continue; }
        if (p.x < -380 || p.x > W + 380) { p.life = 0; continue; }
      }
      if (p.hits > 0 && p.cd <= 0 && d.d > 0) {
        const box = projectileBox(p), target = hurt(def);
        if (overlap(box, target)) {
          const dir = p.vx > 0 ? 1 : p.vx < 0 ? -1 : (def.x >= p.x ? 1 : -1);
          const last = p.hits === 1;
          const h = { d: d.d, st: d.st, kb: d.kb, la: (d.hits > 1 && !last) ? 0 : (d.la || 0), kd: (d.hits > 1 && !last) ? 0 : (d.kd || 0),
            hs: d.hs, lv: d.lv || 'm', sp: 1, sup: d.sup, soft: d.soft };
          if (p.k === 'beam' && last) { h.kd = 1; h.la = -10; h.kb = 14; }
          const cx = Math.max(box[0], Math.min(def.x, box[0] + box[2]));
          const cy = (Math.max(box[1], target[1]) + Math.min(box[1] + box[3], target[1] + target[3])) / 2;
          const r = hitF(S, p.o, h, { dir: dir, x: cx, y: cy, proj: 1 });
          if (r) {
            p.hits--; p.cd = d.cdm || 0;
            if (p.k === 'nade') { explode(S, p); continue; }
            if (p.hits <= 0 && p.k !== 'nuke' && p.k !== 'boom') { p.life = 0; S.ev.push({ k: 'puff', x: p.x, y: p.y, sz: d.big ? 3 : 2 }); }
          }
        }
      }
    }
    // projectile clashes
    for (let a = 0; a < pr.length; a++) for (let b = a + 1; b < pr.length; b++) {
      const p = pr[a], q = pr[b];
      if ((p.k === 'scrap' && p.t <= 9) || (q.k === 'scrap' && q.t <= 9)) continue;
      if (p.o === q.o || p.life <= 0 || q.life <= 0) continue;
      const dp = PK[p.k], dq = PK[q.k];
      if ((dp.nocl && !dp.eat) || (dq.nocl && !dq.eat)) continue;
      if (!overlap(projectileBox(p), projectileBox(q))) continue;
      if (dp.eat && dq.eat) continue;
      if (dp.eat) { q.life = 0; S.ev.push({ k: 'puff', x: q.x, y: q.y, sz: 2 }); continue; }
      if (dq.eat) { p.life = 0; S.ev.push({ k: 'puff', x: p.x, y: p.y, sz: 2 }); continue; }
      if (dp.big && !dq.big) { q.life = 0; p.hits = 1; p.w *= 0.8; p.h *= 0.8; if (!p.shr) p.shr = 1; else p.life = 0; }
      else if (dq.big && !dp.big) { p.life = 0; q.hits = 1; q.w *= 0.8; q.h *= 0.8; if (!q.shr) q.shr = 1; else q.life = 0; }
      else { p.life = 0; q.life = 0; }
      S.ev.push({ k: 'puff', x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, sz: 3 });
    }
    for (let n = pr.length - 1; n >= 0; n--) if (pr[n].life <= 0) pr.splice(n, 1);
  }
  function explode(S, p) {
    p.life = 0;
    const cloud = addProj(S, p.o, 'cloud', p.x, Math.min(p.y, GY - 58), 0, 0);
    cloud.grenade = true;
    S.ev.push({ k: 'boom', x: p.x, y: p.y, small: 1 });
  }

  function endRound(S, w, how) {
    S.phase = 'ko'; S.pt = 0; S.rw = w; S.how = how;
    if (w >= 0) { S.wins[w]++; S.perfect = S.f[w].hp >= 100 ? 1 : 0; }
    S.ev.push({ k: 'ko', w: w, how: how });
  }

  function finishKO(S) {
    const k0 = S.f[0].hp <= 0, k1 = S.f[1].hp <= 0;
    if (!k0 && !k1) return;
    for (const f of S.f) {
      if (f.hp <= 0 && f.st !== 'ko') {
        f.hp = 0; f.st = 'ko'; f.mv = null; f.t = 0; f.vy = -9; f.vx = -f.f * 5; f.reaction = null;
      }
    }
    endRound(S, k0 && k1 ? -1 : k0 ? 1 : 0, 'ko');
  }

  function step(S, i0, i1) {
    S.frame++;
    let throwEdges = 0;
    for (let i = 0; i < 2; i++) {
      const f = S.f[i], v = i ? i1 : i0;
      f.in = v;
      const throwPressed = (v & THROW_BUTTONS) === THROW_BUTTONS && (f.pin & THROW_BUTTONS) !== THROW_BUTTONS;
      if (throwPressed) throwEdges |= 1 << i;
      const rex = CH[f.ch].id === 'rex';
      const pressed = (v & ~f.pin & 0xf0) | (rex && throwPressed ? THROW_BUTTONS : 0);
      if (pressed) {
        f.bp = pressed;
        f.bt = ATTACK_BUFFER_FRAMES;
        const facing = Math.sign(S.f[1 - i].x - f.x) || f.f;
        const away = facing > 0 ? B.L : B.R;
        const forward = facing > 0 ? B.R : B.L;
        f.bufferedOverhead = rex && pressed === B.K && !!(v & forward) && !(v & (B.D | B.U));
        if (pressed & B.S) {
          const moves = CH[f.ch].mv;
          if (v & B.D) f.bufferedSpecial = moves.sd;
          else if (moves.sb && (v & away)) f.bufferedSpecial = moves.sb;
          else if (v & (B.L | B.R)) f.bufferedSpecial = moves.ss;
          else f.bufferedSpecial = moves.sn;
          queueFollowUp(S, f, i);
        }
      } else if (f.bt > 0) f.bt--;
      f.de = v & ~f.pin & 3; if (f.lt < 99) f.lt++; // fresh left/right taps, and frames since the last forward tap (for the dash)
      f.pin = v;
    }
    if (S.phase === 'over') { S.pt++; return; }
    if (S.phase === 'intro') {
      S.pt++;
      if (S.pt === 2) S.ev.push({ k: 'round', n: S.round, fin: S.wins[0] === 1 && S.wins[1] === 1 });
      S.f[0].t++; S.f[1].t++;
      if (S.pt >= INTRO_FRAMES) S.phase = 'fight';
      return;
    }
    if (S.phase === 'fight' && S.pt === INTRO_FRAMES) {
      S.pt = 0;
      S.ev.push({ k: 'fight' });
    }
    if (S.grab) {
      updateThrow(S, throwEdges);
      finishKO(S);
      return;
    }
    if (S.stop > 0) { S.stop--; if (S.stop === 0) S.sf = -1; return; }
    if (S.phase === 'ko') {
      S.pt++;
      S.f[0].in = 0; S.f[1].in = 0; S.f[0].bt = 0; S.f[1].bt = 0;
      if (S.pt < 60 && S.pt % 3) return; // slow motion
      if (S.pt > 100 && S.rw >= 0) { const w = S.f[S.rw]; if (neutral(w) && !airborne(w)) { w.st = 'win'; w.t = 0; w.vx = 0; } }
      if (S.pt === 110) S.ev.push({ k: 'result', w: S.rw, perfect: S.perfect });
      if (S.pt >= 250) {
        const need = 2;
        if (S.wins[0] >= need || S.wins[1] >= need || S.round >= 5) {
          S.phase = 'over'; S.pt = 0;
          S.win = S.wins[0] > S.wins[1] ? 0 : S.wins[1] > S.wins[0] ? 1 : -1;
          S.ev.push({ k: 'over', w: S.win });
        } else { S.round++; resetRound(S); }
        return;
      }
    } else {
      S.timer--;
      if (S.timer <= 0) {
        const a = S.f[0].hp, b = S.f[1].hp;
        endRound(S, a > b ? 0 : b > a ? 1 : -1, 'time');
        return;
      }
    }
    const a = S.f[0], b = S.f[1];
    const prior = [a.st, b.st];
    upd(S, 0); upd(S, 1);
    if (a.mv === 'tit_sb' || b.mv === 'tit_sb') approachClinch(a, b);
    if (a.mv === 'vip_sb') switchHeel(a, b, prior[1]);
    if (b.mv === 'vip_sb') switchHeel(b, a, prior[0]);
    // push boxes
    if (!ghosted(a) && !ghosted(b)) {
      const minD = bodyContact(a, b), dy = Math.abs(a.y - b.y);
      if (dy < 110) {
        const dx = b.x - a.x, ad = Math.abs(dx);
        if (ad < minD) {
          const dir = dx > 0 ? 1 : dx < 0 ? -1 : a.f, push = (minD - ad) / 2;
          a.x -= push * dir; b.x += push * dir;
          if (a.x < XL) { b.x += XL - a.x; } else if (a.x > XR) { b.x -= a.x - XR; }
          if (b.x < XL) { a.x += XL - b.x; } else if (b.x > XR) { a.x -= b.x - XR; }
        }
      }
    }
    clampX(a); clampX(b);
    // melee hits (resolved simultaneously so trades are fair)
    const pend = [], dispersals = [], ignitions = [];
    for (let i = 0; i < 2; i++) {
      const f = S.f[i], o = S.f[1 - i];
      if (f.st !== 'atk') continue;
      const m = M[f.mv]; if (!m.hit) continue;
      for (let k = 0; k < m.hit.length; k++) {
        const h = m.hit[k];
        if (f.t < h.a[0] || f.t > h.a[1]) continue;
        const box = hitBox(f, h);
        if (m.cloud === 'disperse') dispersals.push({ box, dir: f.f });
        else if (m.cloud === 'ignite') ignitions.push({ box, i });
        if (f.hm & (1 << k)) continue;
        const hu = hurt(o);
        if (overlap(box, hu)) {
          const hh = (m.sp || m.sup) ? Object.assign({ sp: m.sp, sup: m.sup }, h) : h;
          const cx = Math.max(hu[0], Math.min(f.f > 0 ? box[0] + box[2] : box[0], hu[0] + hu[2]));
          const cy = Math.max(hu[1] + 10, Math.min(box[1] + box[3] / 2, hu[1] + hu[3] - 10));
          if (S.phase === 'fight' && parry(S, i, m, h, o.y - cy)) break;
          pend.push([i, hh, { dir: f.f, x: cx, y: cy }, k]);
        }
      }
    }
    for (let n = 0; n < pend.length; n++) {
      const q = pend[n], f = S.f[q[0]];
      const r = hitF(S, q[0], q[1], q[2]);
      if (r) { f.hm |= 1 << q[3]; f.hc = r; }
    }
    if (S.phase === 'fight') resolveClouds(S, dispersals, ignitions);
    stepProjectiles(S);
    if (S.phase === 'fight') {
      finishKO(S);
      if (S.phase === 'fight') startThrow(S, throwEdges, prior);
    }
  }

  function checksum(S) {
    let c = S.frame * 7 + S.timer;
    for (let i = 0; i < 2; i++) { const f = S.f[i]; c = (c * 31 + Math.floor(f.x * 16) + Math.floor(f.y * 16) * 3 + Math.floor(f.hp * 64) * 5 + Math.floor(f.mt * 8) * 7 + f.t) % 2147483647; }
    function mix(...values) {
      for (const value of values) c = (c * 31 + Math.floor((value || 0) * 16)) % 2147483647;
    }
    for (const f of S.f) {
      const s = f.skill;
      if (f.reaction?.parried) mix(f.ch, f.f);
      if (s?.linked) mix(f.f, f.mv === 'rex_sn' ? 1 : f.mv === 'rex_ss' ? 2 : 3);
      if (s?.pending) mix(f.ch, f.f);
      if (s && f.mv === 'rex_sb') mix(s.travel, s.finish === 'rex_sn' ? 1 : s.finish === 'rex_ss' ? 2 : 0);
      if (s && f.mv === 'tit_sb') mix(s.travel);
      if (s && f.mv === 'vip_sb') mix(s.from, s.to, s.short, s.miss, s.read);
    }
    if (S.grab?.dir) mix(S.grab.i, S.grab.dir, S.grab.start, S.grab.caught);
    for (const p of S.pr) {
      if (p.k === 'capsule') mix(p.o, p.x, p.y, p.vx, p.vy, p.t, p.life);
      if (p.grenade) {
        const armed = validCloudFuse(p);
        mix(p.o, p.x, p.y, p.w, p.h, p.life, p.cd, p.hits, armed ? p.fuse : 0, armed ? p.igniter : -1);
      }
    }
    return c + S.pr.length * 13;
  }
  function snapshot(S) { const ev = S.ev; S.ev = []; const c = JSON.parse(JSON.stringify(S)); S.ev = ev; return c; }

  FF.sim = { W: W, H: H, GY: GY, XL: XL, XR: XR, B: B, CH: CH, M: M, PK: PK, newMatch: newMatch, step: step, hurt: hurt, hitBox: hitBox,
    checksum: checksum, snapshot: snapshot, airborne: airborne, rebounding, protectedTicks, bodyContact, neutral: neutral, clearAttackBuffer: clearAttackBuffer, rexPressure: rexPressure,
    dashSpeed, attackDuration, kickbackReturn, vaultPosition, DASH_TAP_FRAMES, DASH_DRAG, ROUND_FRAMES, VERSION, CLOUD_FUSE_TICKS, validCloudFuse, canSignal };
})(typeof window !== 'undefined' ? window : globalThis);
