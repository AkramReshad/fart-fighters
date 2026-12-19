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
    hb: 15, wb: 13, cb: 20, cf: 29, wf: 14, hf: 15, delt: 15, fist: 9.5, butt: 12.5 };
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

  LOOK.wiz = { ...LOOK.gas, bd: MALE, coat: '#552299', pants: '#442288', ua: '#7733cc', fa: '#7733cc', hairStyle: 'bald',
    ribbons: [{ at: 'shoulder', n: 7, seg: 12, w0: 20, w1: 44, col: '#6622aa', tip: '#ffcc33' }] };
  LOOK.hip = { ...LOOK.tit, skin: '#cc8855', th: '#00aa99', pants: '#00aa99', fist: '#ff6644', shin: '#225577', foot: '#22ccbb', ribbons: [] };
  LOOK.bee = { ...LOOK.vip, hairStyle: 'bob', skin: '#995533', coat: '#ffbb00', pants: '#221133', acc: '#ffcc22', band: '#ffcc22', belt: '#ffcc22', ribbons: [] };
  LOOK.bot = { ...LOOK.rex, skin: '#4499bb', top: 'suit', coat: '#335577', ua: '#55bbdd', fa: '#227799', fist: '#ffaa00', hairStyle: 'bald',
    shin: '#55bbdd', foot: '#ff9900', acc: '#44ffff', belt: '#44ffff', band: '#44ffff', ribbons: [] };
  LOOK.pep = { ...LOOK.rex, skin: '#bb6633', hairStyle: 'bald', pants: '#ee2222', shin: '#33aa44', foot: '#ffcc22', band: '#33ee55', belt: '#ffcc22', bigBelt: 1,
    ribbons: [{ at: 'neck', n: 7, seg: 11, w0: 20, w1: 34, col: '#ee2222', tip: '#ffcc22' }] };

  LOOK.pin = { ...LOOK.rex, skin: '#bb6633', hairStyle: 'bald', top: 'suit', coat: '#aa4422', ua: '#ffcc77', fa: '#ffcc77',
    pants: '#336699', shin: '#773311', foot: '#994422', band: '#ffcc33', fist: '#663311', belt: '#ffcc33',
    ribbons: [{ at: 'neck', n: 5, seg: 9, w0: 14, w1: 5, col: '#ee3311' }] };
  LOOK.bri = { ...LOOK.gas, bd: MALE, hairStyle: 'bald', coat: '#eeeeff', ua: '#eeeeff', fa: '#ffffff', fist: '#cc2233',
    pants: '#334455', acc: '#cc2233', belt: '#aa1122', band: '#ee3344', ribbons: [] };
  LOOK.sku = { ...LOOK.vip, skin: '#333344', hairStyle: 'bald', coat: '#222233', ua: '#333344', fa: '#eeeeff',
    acc: '#ff66bb', belt: '#ff66bb', band: '#ff66bb', pants: '#333344', ribbons: [] };
  LOOK.hon = { ...LOOK.kir, skin: '#ffeeee', hairStyle: 'bald', bd: { ...FEM, foot: 28, fist: 10 }, top: 'suit',
    coat: '#ff3377', pants: '#33bbcc', shin: '#ffcc22', foot: '#ff2233', fist: '#ffffee', belt: '#ffee22', ribbons: [] };
  LOOK.mag = { ...LOOK.tit, skin: '#554466', hairStyle: 'bald', th: '#443355', pants: '#332244', shin: '#772233',
    foot: '#442233', fist: '#ff6622', band: '#ffcc22', belt: '#ff4422', ribbons: [] };

  // ---------- poses: [lean, head, frontArm s,e, backArm s,e, frontLeg h,k, backLeg h,k] ----------
  const P = {
    rexGuard: [5, -4, 39, 104, -24, 126, 48, 36, -15, 27],
    rexBounce: [9, -2, 43, 110, -18, 132, 52, 44, -12, 33],
    rexFlex: [-5, -8, 58, -83, -58, 83, 25, 4, -17, 5],
    stance: [10, 0, 35, 100, 5, 115, 24, 32, -10, 22],
    stance2: [13, 0, 38, 96, 8, 110, 27, 40, -12, 30],
    w1: [10, 0, 38, 98, 2, 112, 42, 18, -32, 12], w2: [10, 0, 34, 102, 6, 116, 12, 55, -6, 8],
    w3: [10, 0, 32, 104, 8, 118, -22, 14, 32, 38], w4: [10, 0, 36, 100, 4, 114, 4, 8, 12, 62],
    crouch: [26, -12, 42, 108, 16, 118, 78, 118, 22, 124],
    jumpUp: [6, 0, 70, 70, -20, 70, 55, 95, 12, 75], jumpDn: [10, 0, 110, 30, -70, 30, 32, 42, -12, 34],
    jabW: [12, 0, 30, 115, 10, 116, 30, 36, -25, 25], jab: [20, 0, 90, 3, -12, 124, 36, 36, -29, 22],
    jab2W: [4, 0, 40, 110, -30, 130, 30, 36, -25, 25], jab2: [27, 0, 15, 125, 94, 2, 42, 42, -32, 14],
    kickW: [-4, 0, 30, 100, -20, 100, 72, 95, -8, 10], kick: [-22, 4, 25, 85, -45, 60, 104, 3, -6, 12],
    overheadWindup: [-10, -8, 150, 94, 16, 116, 28, 32, -27, 18],
    overheadChop: [30, -10, 78, 64, -16, 107, 34, 38, -24, 20],
    grab: [24, -3, 89, 6, 82, 12, 34, 30, -32, 25],
    throwRelease: [48, 6, 108, 22, 75, 18, 45, 28, -45, 25],
    backdash: [-32, -5, 57, 119, 33, 115, -32, 35, -57, 72],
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
    dash: [62, -44, -62, 12, -74, 12, 52, 62, -42, 22], dashRun: [36, -22, 62, 84, -44, 92, 58, 52, -46, 30],
    slide: [-44, 24, -42, 22, -72, 32, 88, 2, 62, 84], rocket: [0, 0, 166, 8, 152, 8, 6, 4, -6, 10],
    fly: [82, -72, 102, 0, 96, 0, -8, 6, -16, 12],
    backRun1: [36, -34, 62, 92, 42, 92, 34, 44, -32, 30], backRun2: [36, -34, 42, 92, 62, 92, -24, 20, 30, 50],
    sit: [-12, 0, 124, 20, 104, 20, 86, 22, 76, 20], tuck: [20, 10, 60, 90, 40, 90, 90, 110, 70, 110],
    charge: [16, 0, 62, 122, 52, 122, 62, 92, -42, 92], blast: [-12, -22, 152, 22, -152, -22, 52, 72, -42, 72],
    intro: [0, 0, 8, 12, -8, 14, 8, 4, -8, 4],
  };

  // keyframes: [t, poseName, rot?]
  const A = {
    rexIdle: { loop: 42, k: [[0, 'rexGuard'], [13, 'rexBounce'], [24, 'rexGuard'], [31, 'rexBounce'], [42, 'rexGuard']] },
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
    rex_overhead: { k: [[0, 'stance'], [11, 'overheadWindup'], [17, 'overheadWindup'], [20, 'overheadChop'], [23, 'overheadChop'], [40, 'stance']] },
    rex_throw: { k: [[0, 'stance'], [8, 'grab'], [10, 'throwRelease'], [17, 'throwRelease'], [30, 'stance']] },
    backdash: { k: [[0, 'backdash'], [7, 'backdash'], [12, 'land'], [19, 'stance']] },
    dud: { k: [[0, 'stance'], [6, 'tootC'], [14, 'tootC'], [22, 'stance']], turn: [2, 16] },
    getup: { k: [[0, 'down', -90], [6, 'getup', -30], [12, 'crouch', 0], [18, 'stance']] },
    dashgo: { k: [[0, 'stance'], [3, 'dashRun'], [11, 'dashRun'], [15, 'stance']] },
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
  P.cast = [6, -6, 10, 42, -24, 122, 42, 62, -18, 36];
  P.belch = [12, -14, -42, 68, -65, 55, 50, 74, -34, 60];
  for (const id in M) {
    const m = M[id];
    if (m.base) A[id] = A[m.base];
    if (id.startsWith('wiz_') || id === 'hip_sn' || id === 'hip_sx') {
      const t = m.spawn[0].t, pose = id.startsWith('wiz_') ? 'cast' : 'belch';
      A[id] = { k: [[0, 'stance'], [t - 8, 'charge'], [t - 3, pose], [t + (m.sup ? 53 : 13), pose], [m.dur, 'stance']] };
    }
  }
  // Recovery and windup timings track the active frames in sim.js.
  A.pin_sb = { k: [[0,'stance'],[9,'tootC'],[14,'tootUp'],[24,'tootF'],[39,'stance']] };
  A.bri_sb = { k: [[0,'stance'],[11,'tootC'],[16,'tootF'],[27,'tootUp'],[42,'stance']] };
  A.sku_sb = { k: [[0,'stance'],[6,'tuck'],[14,'dash'],[19,'kick'],[24,'kick'],[43,'stance']] };
  A.hon_sb = { k: [[0,'stance'],[8,'sit'],[12,'slide'],[25,'crouch'],[36,'stance']] };
  A.mag_sb = { k: [[0,'stance'],[15,'rocket'],[22,'slam'],[34,'slam'],[48,'stance']] };
  A.hip_sb = { k: [[0,'stance'],[10,'charge'],[15,'belch'],[25,'belch'],[41,'stance']] };
  A.bee_sb = { k: [[0,'stance'],[9,'tootC'],[14,'tootF'],[20,'tootC'],[23,'tootUp'],[40,'stance']] };
  A.bot_sb = { k: [[0,'stance'],[6,'block'],[19,'jab'],[32,'stance']] };
  A.pep_sb = { k: [[0,'stance'],[8,'crouch'],[13,'tuck'],[23,'flyKick'],[35,'land'],[46,'stance']] };
  A.bee_sx = { k: [[0,'stance'],[15,'charge'],[20,'blast'],[39,'win1'],[60,'swing'],[94,'stance']] };
  A.bot_sx = { k: [[0,'stance'],[12,'jab'],[44,'charge'],[49,'blast'],[71,'blast'],[94,'stance']] };
  A.pep_sx = { k: [[0,'stance'],[15,'flex'],[21,'slam'],[32,'slam'],[54,'rocket'],[91,'stance']] };
  A.pin_sx = A.bri_sx = { k: [[0,'stance'],[13,'tootC'],[20,'tootF'],[40,'tootUp'],[60,'tootF'],[75,'toot'],[94,'stance']] };
  A.sku_sx = { k: [[0,'stance'],[13,'tuck'],[20,'blast'],[51,'spin'],[76,'flex'],[94,'stance']], spin: [22,60] };
  A.hon_sx = { k: [[0,'stance'],[13,'charge'],[20,'swing'],[42,'win1'],[58,'win2'],[94,'stance']] };
  A.mag_sx = { k: [[0,'stance'],[13,'charge'],[20,'rocket'],[58,'rocket'],[65,'slam'],[94,'stance']] };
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
      case 'idle':
        if (CH[f.ch].id === 'rex') {
          r = S.phase === 'intro' && S.pt < 54 ? { p: P.rexFlex.slice(), rot: 0, flex: t } : sampleKeys(A.rexIdle, S.frame);
          break;
        }
        r = S.phase === 'intro' && S.pt < 40 ? { p: P.intro.slice(), rot: 0 } : sampleKeys(A.idle, S.frame + f.ch * 9); break;
      case 'walk': { const back = (f.vx > 0 ? 1 : -1) !== f.f; r = sampleKeys(A.walk, back ? 3200 - t * 0.9 : t * 1.15); break; }
      case 'crouch': r = sampleKeys(A.crouch, t); break;
      case 'jump': r = { p: (f.vy < -3 ? P.jumpUp : P.jumpDn).slice(), rot: 0 }; break;
      case 'dash': r = sampleKeys(A.dashgo, t); snap = true; break;
      case 'backdash': r = sampleKeys(A.backdash, t); snap = true; break;
      case 'grabbed': r = { p: P.hit2.slice(), rot: -9 }; expr = 'h'; snap = true; break;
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
      case 'win': r = CH[f.ch].id === 'rex' ? { p: P.rexFlex.slice(), rot: 0, flex: t } : sampleKeys(A.win, t); expr = 'w'; break;
      default: r = { p: P.stance.slice(), rot: 0 };
    }
    if (S.phase === 'fight' && f.st === 'idle') {
      const pressure = sim.rexPressure(f);
      if (pressure) {
        r.p[0] -= pressure * 4;
        r.p[1] += pressure * 3;
        r.p[3] += pressure * 5;
        r.p[5] += pressure * 8;
        if (pressure >= 2) expr = 's';
        if (pressure === 3) r.p[4] += 16;
      }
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
    return Math.max(J.fa.y + bd.rSH[1] * 1.4, J.ft.y + 5, J.ba.y + bd.rSH[1] * 1.4, J.bt.y + 5, J.hip.y + bd.hb, J.butt.y + bd.butt, J.hd.y + bd.hr, J.sh.y + bd.cb, J.fh.y + bd.fist, J.bh.y + bd.fist);
  }

  // ---------- drawing primitives: outlined, three-tone shaded anatomy (light from the upper front) ----------
  const LX = 0.36, LY = -0.42, LW = 3, DL = 2.3;
  function smooth(c, pts, ox, oy) { // closed curve through the midpoints of a control polygon
    const n = pts.length; ox = ox || 0; oy = oy || 0;
    c.beginPath(); c.moveTo((pts[n - 1].x + pts[0].x) / 2 + ox, (pts[n - 1].y + pts[0].y) / 2 + oy);
    for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n]; c.quadraticCurveTo(a.x + ox, a.y + oy, (a.x + b.x) / 2 + ox, (a.y + b.y) / 2 + oy); }
    c.closePath();
  }
  function poly(c, pts, ox, oy) {
    ox = ox || 0; oy = oy || 0; c.beginPath();
    for (let i = 0; i < pts.length; i++) c.lineTo(pts[i].x + ox, pts[i].y + oy);
    c.closePath();
  }
  function tone(c, path, base, k, r, hi) {
    path(0, 0); c.fillStyle = shade(base, k * 0.62); c.fill();
    c.save(); c.clip();
    path(r * LX, r * LY); c.fillStyle = shade(base, k); c.fill();
    if (hi) { path(r * LX * 2.6, r * LY * 2.6); c.fillStyle = shade(base, Math.min(1.5, k * 1.25)); c.fill(); }
    c.restore();
    path(0, 0); c.stroke();
  }
  function line(c, a, b, col, w) { c.strokeStyle = col; c.lineWidth = w || DL; c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke(); c.strokeStyle = OUT; c.lineWidth = LW; }
  function fs(c, fill) { c.fillStyle = fill; c.fill(); c.stroke(); }
  function lerpP(a, b, u) { return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }; }
  // a limb is a bone with a width profile: [t along bone, front half-width, back half-width] in units of r
  function limbPts(a, b, r, prof) {
    const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L, nx = uy, ny = -ux, F = [], K = [];
    for (const p of prof) { const px = a.x + dx * p[0], py = a.y + dy * p[0]; F.push({ x: px + nx * r * p[1], y: py + ny * r * p[1] }); K.push({ x: px - nx * r * p[2], y: py - ny * r * p[2] }); }
    const p0 = prof[0], p1 = prof[prof.length - 1], c0 = (p0[1] + p0[2]) * 0.5 * r, c1 = (p1[1] + p1[2]) * 0.5 * r;
    const out = [{ x: a.x - ux * c0, y: a.y - uy * c0 }];
    for (const q of F) out.push(q);
    out.push({ x: b.x + ux * c1, y: b.y + uy * c1 });
    for (let i = K.length - 1; i >= 0; i--) out.push(K[i]);
    return out;
  }
  function limb(c, a, b, r, prof, base, k, hi) { const pts = limbPts(a, b, r, prof); tone(c, function (ox, oy) { smooth(c, pts, ox, oy); }, base, k, r * 0.8, hi); }
  const FLAT = [[0, 1, 1], [1, 1, 1]];
  function band(c, a, b, t0, t1, r, base, k, hi) { limb(c, lerpP(a, b, t0), lerpP(a, b, t1), r, FLAT, base, k, hi); }
  // a line running along a limb, offset toward its front (s>0) or back (s<0)
  function along(c, a, b, t0, t1, s, col, w) {
    const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1, nx = dy / L * s, ny = -dx / L * s, p = lerpP(a, b, t0), q = lerpP(a, b, t1);
    line(c, { x: p.x + nx, y: p.y + ny }, { x: q.x + nx, y: q.y + ny }, col, w);
  }
  const PROF = {
    m: { ua: [[0, 1.0, 1.0], [0.3, 1.12, 1.24], [0.55, 1.3, 1.1], [0.85, 0.92, 0.94], [1, 0.84, 0.88]], fa: [[0, 0.98, 0.95], [0.28, 1.22, 1.06], [0.7, 0.84, 0.8], [1, 0.72, 0.7]],
      th: [[0, 1.0, 1.08], [0.3, 1.24, 1.12], [0.7, 1.0, 0.92], [1, 0.82, 0.8]], sh: [[0, 0.92, 0.95], [0.3, 0.96, 1.34], [0.7, 0.8, 0.86], [1, 0.7, 0.74]] },
    f: { ua: [[0, 1, 1], [0.4, 1.1, 1.06], [1, 0.86, 0.86]], fa: [[0, 1, 1], [0.3, 1.12, 1.02], [1, 0.74, 0.74]],
      th: [[0, 1.0, 1.1], [0.3, 1.16, 1.16], [0.7, 0.94, 0.9], [1, 0.74, 0.74]], sh: [[0, 0.95, 0.95], [0.3, 0.92, 1.24], [0.7, 0.74, 0.8], [1, 0.64, 0.68]] },
  };

  function drawFist(c, el, ha, r, base, k, hi) {
    const dx = ha.x - el.x, dy = ha.y - el.y, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L, nx = uy, ny = -ux;
    const Q = (f, s) => ({ x: ha.x + ux * r * f + nx * r * s, y: ha.y + uy * r * f + ny * r * s });
    const pts = [Q(-0.75, 1.0), Q(0.5, 1.2), Q(1.4, 1.0), Q(1.55, 0), Q(1.4, -1.0), Q(0.4, -1.15), Q(-0.75, -0.95)];
    tone(c, function (ox, oy) { smooth(c, pts, ox, oy); }, base, k, r * 0.8, hi);
    const dk = shade(base, k * 0.42);
    line(c, Q(0.72, 0.8), Q(0.72, -0.78), dk); // finger crease
    line(c, Q(-0.2, 0.3), Q(0.72, 0.42), dk); // thumb
  }
  function drawBoot(c, an, toe, ra, base, k, hi) {
    const dx = toe.x - an.x, dy = toe.y - an.y, F = Math.hypot(dx, dy) || 1, tx = dx / F, ty = dy / F, mx = -ty, my = tx; // m points at the sole
    const Q = (f, s) => ({ x: an.x + tx * f + mx * s, y: an.y + ty * f + my * s });
    const pts = [Q(-ra * 1.15, -ra * 0.7), Q(-ra * 1.3, ra * 1.3), Q(F * 1.05, ra * 1.3), Q(F * 1.3, ra * 0.8), Q(F * 1.08, -ra * 0.05), Q(ra * 0.95, -ra * 1.0), Q(-ra * 0.2, -ra * 1.2)];
    tone(c, function (ox, oy) { poly(c, pts, ox, oy); }, base, k, ra * 0.8, hi);
    poly(c, [Q(-ra * 1.3, ra * 0.82), Q(-ra * 1.3, ra * 1.3), Q(F * 1.05, ra * 1.3), Q(F * 1.24, ra * 0.86)]); fs(c, shade(base, k * 0.4));
  }

  function drawArm(c, L, bd, sh, el, ha, dark) {
    const k = dark ? 0.58 : 1, hi = !dark, pf = PROF[L.fem ? 'f' : 'm'], uaC = L.ua || L.skin, faC = L.fa || L.skin, id = L.id;
    limb(c, sh, el, bd.rUA[0], pf.ua, uaC, k, hi);
    if (!L.ua && !L.fem) along(c, sh, el, 0.25, 0.8, -bd.rUA[0] * 0.2, shade(L.skin, k * 0.5)); // bicep / tricep split
    if (id === 'vip') along(c, sh, el, 0.1, 0.95, bd.rUA[0] * 0.1, shade(L.acc, k), 2.6);
    limb(c, el, ha, bd.rFA[0], pf.fa, faC, k, hi);
    if (!L.fa && !L.fem) along(c, el, ha, 0.12, 0.55, bd.rFA[0] * 0.25, shade(L.skin, k * 0.5));
    if (id === 'rex') { band(c, el, ha, 0.52, 0.98, bd.rFA[1] + 1.4, '#eeeedd', k, hi); along(c, el, ha, 0.62, 0.62, 0, OUT); for (let i = 0; i < 3; i++) { const p = lerpP(el, ha, 0.6 + i * 0.13), dx = ha.y - el.y, dy = el.x - ha.x, n = Math.hypot(dx, dy) || 1, w = bd.rFA[1] + 1; line(c, { x: p.x + dx / n * w, y: p.y + dy / n * w }, { x: p.x - dx / n * w, y: p.y - dy / n * w }, shade('#eeeedd', k * 0.6)); } }
    else if (id === 'gas') band(c, el, ha, 0.62, 0.98, bd.rFA[1] + 2.4, L.band, k, hi);
    else if (id === 'tit') band(c, el, ha, 0.55, 0.95, bd.rFA[1] + 2.2, L.band, k, hi);
    else if (id === 'kir') band(c, el, ha, 0.72, 0.98, bd.rFA[1] + 1.6, L.band, k, hi);
    else if (id === 'vip') band(c, el, ha, 0.0, 0.14, bd.rFA[0] + 1, L.band, k, hi);
    drawFist(c, el, ha, bd.fist, L.fist, k, hi);
    if (dark) return;
    // deltoid
    const dx = el.x - sh.x, dy = el.y - sh.y, n = Math.hypot(dx, dy) || 1, ux = dx / n, uy = dy / n, rot = Math.atan2(dy, dx), d = bd.delt;
    const cx = sh.x + ux * d * 0.3, cy = sh.y + uy * d * 0.3;
    tone(c, function (ox, oy) { c.beginPath(); c.ellipse(cx + ox, cy + oy, d * 1.22, d * 0.98, rot, 0, 7); }, uaC, 1, d * 0.85, true);
    if (!L.ua) { c.strokeStyle = shade(L.skin, 0.5); c.lineWidth = DL; c.beginPath(); c.ellipse(cx, cy, d * 1.0, d * 0.76, rot, -0.5, 0.9); c.stroke(); c.strokeStyle = OUT; c.lineWidth = LW; }
    if (id === 'bot') {
      disc(c, cx, cy, 11, '#113355', 1, true);
      disc(c, cx, cy, 6, '#55ffff', 1, true);
    } else if (id === 'hon') {
      disc(c, cx, cy, 5, '#ffcc22', 1, true);
    } else if (id === 'pin') {
      const badge = [];
      for (let i=0;i<10;i++) {
        const a = Math.PI*i/5 - Math.PI/2, r = i%2 ? 5 : 11;
        badge.push({x:cx+r*Math.cos(a),y:cy+r*Math.sin(a)});
      }
      poly(c,badge); fs(c,'#ffcc33');
    } else if (id === 'mag') {
      for (const sign of [-1,1]) line(c,{x:cx+sign*11,y:cy-9},{x:cx,y:cy+4},'#ff6622',4);
      line(c,{x:cx,y:cy+4},{x:cx+3,y:cy+13},'#ffbb22',3);
    } else if (id === 'wiz') {
      disc(c, cx, cy, 8, '#ffcc33', 1, true);
      disc(c, cx, cy, 4.5, '#33ffee', 1, true);
    } else if (id === 'gas') { // epaulette
      for (let i = -1; i <= 1; i++) line(c, { x: sh.x - 5 + i * d * 0.5, y: sh.y - d * 0.2 }, { x: sh.x - 5 + i * d * 0.62, y: sh.y + d * 0.5 }, L.acc, 3);
      tone(c, function (ox, oy) { c.beginPath(); c.ellipse(sh.x - 5 + ox, sh.y - d * 0.3 + oy, d * 0.95, d * 0.36, 0.15, 0, 7); }, L.acc, 1, d * 0.4, true);
    } else if (id === 'tit') { // war paint
      c.strokeStyle = L.acc; c.lineWidth = 3; for (let i = 0; i < 2; i++) { c.beginPath(); c.ellipse(cx, cy, d * (0.86 - i * 0.34), d * (0.66 - i * 0.26), rot, 2.2, 4.2); c.stroke(); } c.strokeStyle = OUT; c.lineWidth = LW;
    }
  }
  function drawLeg(c, L, bd, hip, kn, an, toe, dark) {
    const k = dark ? 0.58 : 1, hi = !dark, pf = PROF[L.fem ? 'f' : 'm'], id = L.id, thC = L.th || L.pants, r0 = bd.rTH[0], s0 = bd.rSH[0];
    limb(c, hip, kn, r0, pf.th, thC, k, hi);
    if (L.th) along(c, hip, kn, 0.3, 0.9, r0 * 0.15, shade(thC, k * 0.5)); // quad line on bare legs
    if (id === 'rex') along(c, hip, kn, 0.05, 0.95, r0 * 0.62, shade(L.acc, k), 3);
    if (id === 'vip') along(c, hip, kn, 0.05, 0.98, r0 * 0.1, shade(L.acc, k), 2.8);
    if (id === 'kir' && !dark) { const p = lerpP(hip, kn, 0.34), q = lerpP(hip, kn, 0.72), dx = kn.y - hip.y, dy = hip.x - kn.x, n = Math.hypot(dx, dy) || 1, w = r0 * 0.85, nx = dx / n, ny = dy / n;
      poly(c, [{ x: p.x + nx * w, y: p.y + ny * w }, { x: q.x + nx * w * 0.9, y: q.y + ny * w * 0.9 }, { x: q.x - nx * w * 0.1, y: q.y - ny * w * 0.1 }, { x: p.x - nx * w * 0.1, y: p.y - ny * w * 0.1 }]); c.lineWidth = DL; fs(c, shade(L.pants, 0.82)); c.lineWidth = LW; }
    limb(c, kn, an, s0, pf.sh, L.shin, k, hi);
    if (id === 'rex') { along(c, kn, an, 0.02, 0.6, s0 * 0.5, shade(L.acc, k), 3); band(c, kn, an, 0.62, 0.98, bd.rSH[1] + 2.2, '#eeeedd', k, hi); }
    else if (id === 'gas') band(c, kn, an, 0.02, 0.3, s0 * 0.98, '#664422', k, hi);
    else if (id === 'vip') { band(c, kn, an, 0.04, 0.24, s0 * 0.96, L.band, k, hi); along(c, kn, an, 0.25, 0.95, s0 * 0.35, shade(L.band, k * 0.9), 2.4); }
    else if (id === 'kir') { limb(c, lerpP(kn, an, 0.48), an, bd.rSH[1] + 2.6, FLAT, L.boot, k, hi); disc(c, kn.x, kn.y, s0 * 0.85, '#333333', k, hi); }
    else if (id === 'tit') { band(c, kn, an, 0.05, 0.3, s0 * 1.0, L.acc, k, hi); disc(c, kn.x, kn.y, s0 * 0.72, L.acc, k, hi); }
    else if (id === 'bee') {
      for (const t of [0.25, 0.52]) band(c, hip, kn, t, t + 0.17, r0 * (1.06 - t * 0.32), '#ffbb00', k, hi);
      band(c, kn, an, 0.71, 0.86, bd.rSH[1] + 2, '#ffbb00', k, hi);
    } else if (id === 'bot') {
      band(c, kn, an, 0.08, 0.31, s0, '#225577', k, hi);
      disc(c, kn.x, kn.y, 10, '#113344', k, hi);
      disc(c, kn.x, kn.y, 5, '#44ffff', k, hi);
      along(c, kn, an, 0.42, 0.81, 1, shade('#ccffff', k), 3);
    } else if (id === 'pep') {
      const p = bonePoint(hip, kn, bd.TH);
      poly(c, [p(.94,-9),p(.53,-11),p(.68,-4),p(.31,0),p(.7,3),p(.56,10),p(.94,8)]);
      fs(c, shade('#ffbb11', k));
      band(c, kn, an, 0.06, 0.26, s0, '#ee3322', k, hi);
    } else if (id === 'wiz') {
      band(c, kn, an, 0.06, 0.36, s0, '#552288', k, hi);
      band(c, kn, an, 0.12, 0.23, s0 + 1, '#ffcc33', k, hi);
    }
    if (id === 'pin') {
      band(c, kn, an, .13, .30, s0 + 1, '#bb6633', k, hi);
      disc(c, an.x - 9, an.y, 5, '#ffcc33', k, hi);
    } else if (id === 'bri') {
      for (const u of [.24,.54,.84]) band(c, hip, kn, u, u + .12, r0 * (1.08 - u*.27), '#667799', k, hi);
    } else if (id === 'hon') {
      for (const u of [.15,.46,.77]) band(c, kn, an, u, u + .15, s0 * (1.05 - u*.28), '#ff3377', k, hi);
      if (!dark) for (const u of [.25,.60]) { const spot = lerpP(hip,kn,u); disc(c,spot.x,spot.y,4,'#ffdd33',k,hi); }
    } else if (id === 'sku') {
      along(c,hip,kn,.12,.92,2,shade('#eeeeff',k),4);
      band(c,kn,an,.16,.3,s0,'#ff55bb',k,hi);
    } else if (id === 'mag') {
      const p = bonePoint(hip,kn,bd.TH);
      for (const [a,b] of [[p(.16,6),p(.42,-4)],[p(.42,-4),p(.56,3)],[p(.56,3),p(.82,-6)]])
        line(c,a,b,shade('#ff8822',k),4);
    }
    drawBoot(c, an, toe, bd.rSH[1] * 1.08, L.foot, k, hi);
  }
  function disc(c, x, y, r, base, k, hi) { tone(c, function (ox, oy) { c.beginPath(); c.arc(x + ox, y + oy, r, 0, 7); }, base, k, r, hi); }

  function drawTorso(c, L, bd, J) {
    const H = J.hip, S = J.sh, id = L.id;
    const ux = (S.x - H.x) / bd.T, uy = (S.y - H.y) / bd.T; // up the spine
    const nx = -uy, ny = ux; // chest side
    const pt = (u, n) => ({ x: H.x + ux * bd.T * u + nx * n, y: H.y + uy * bd.T * u + ny * n });
    const B = bd.cb, F = bd.cf, wb = bd.wb, wf = bd.wf, hb = bd.hb, hf = bd.hf;
    // hips and glutes
    const pel = [pt(0.14, -hb * 0.95), pt(-0.06, -hb * 1.5), pt(-0.3, -hb * 1.25), pt(-0.44, -hb * 0.2), pt(-0.38, hf * 0.7), pt(-0.1, hf * 1.1), pt(0.14, hf * 0.98)];
    tone(c, function (ox, oy) { smooth(c, pel, ox, oy); }, L.pants, 1, hb * 0.8, true);
    if (id === 'gas') line(c, pt(-0.3, hf * 0.2), pt(0.1, hf * 0.35), shade(L.pants, 0.6));
    // rib cage, chest and back
    const up = L.fem
      ? [pt(0.02, -hb * 0.92), pt(0.3, -wb), pt(0.66, -B), pt(0.95, -B * 0.95), pt(1.09, -B * 0.4), pt(1.09, F * 0.3), pt(0.93, F * 0.82), pt(0.72, F * 1.08), pt(0.55, F * 0.76), pt(0.3, wf), pt(0.02, hf * 0.95)]
      : [pt(0.02, -hb * 0.92), pt(0.26, -wb * 0.95), pt(0.6, -B * 1.1), pt(0.9, -B * 1.02), pt(1.07, -B * 0.74), pt(1.15, -B * 0.1), pt(1.11, F * 0.3), pt(0.97, F * 0.88), pt(0.77, F * 1.1), pt(0.6, F * 0.94), pt(0.5, wf * 1.14), pt(0.26, wf * 1.0), pt(0.02, hf * 0.95)];
    const path = function (ox, oy) { smooth(c, up, ox, oy); };
    const topCol = L.top === 'bare' ? L.skin : L.coat;
    tone(c, path, topCol, 1, B * 0.8, true);
    path(0, 0); c.save(); c.clip();
    const dk = shade(topCol, 0.5);
    if (L.top === 'bare') {
      // pec, abs, ribs
      c.strokeStyle = dk; c.lineWidth = DL + 0.4;
      const a0 = pt(0.66, F * 0.05), a1 = pt(0.54, F * 0.7), a2 = pt(0.68, F * 1.02);
      c.beginPath(); c.moveTo(a0.x, a0.y); c.quadraticCurveTo(a1.x, a1.y, a2.x, a2.y); c.stroke();
      line(c, pt(1.04, -B * 0.25), pt(1.0, F * 0.55), dk); // collar bone
      for (let i = 0; i < 3; i++) line(c, pt(0.43 - i * 0.125, wf * 0.2), pt(0.43 - i * 0.125, wf * 1.15), dk);
      line(c, pt(0.52, wf * 0.58), pt(0.05, wf * 0.58), dk);
      for (let i = 0; i < 2; i++) line(c, pt(0.52 - i * 0.1, -wb * 0.1), pt(0.44 - i * 0.1, wf * 0.12), dk); // serratus
      if (id === 'rex') { line(c, pt(0.92, F * 0.2), pt(0.7, F * 0.7), '#aa3322', 2.6); line(c, pt(0.9, F * 0.62), pt(0.72, F * 0.25), '#aa3322', 2.6); }
      if (id === 'tit') { c.fillStyle = shade(L.skin, 0.72); for (let i = 0; i < 5; i++) { const q = pt(0.7 + (i % 2) * 0.12, F * (0.25 + i * 0.13)); c.fillRect(q.x - 1.5, q.y - 1.5, 3, 3); } }
    } else if (L.top === 'coat') {
      const cv = [pt(1.13, F * 0.05), pt(0.86, F * 0.8), pt(0.72, F * 0.42), pt(1.02, -B * 0.1)]; poly(c, cv); c.fillStyle = '#ffffee'; c.fill(); // cravat
      line(c, pt(1.08, F * 0.34), pt(0.04, wf * 0.5), L.acc, 3.2); // lapel edge
      c.fillStyle = L.acc; for (let i = 0; i < 4; i++) { const q = pt(0.82 - i * 0.2, F * 0.72 - i * 1.6); c.fillRect(q.x - 2.5, q.y - 2.5, 5, 5); }
      line(c, pt(0.62, -B * 0.9), pt(0.1, -wb * 0.5), dk); // back seam
    } else if (L.top === 'suit') {
      c.strokeStyle = L.acc; c.lineWidth = 3.4;
      const a = pt(1.06, -B * 0.2), b = pt(0.02, wf * 0.9), m = pt(0.6, F * 1.05); c.beginPath(); c.moveTo(a.x, a.y); c.quadraticCurveTo(m.x, m.y, b.x, b.y); c.stroke();
      line(c, pt(1.09, F * 0.28), pt(0.9, F * 0.5), '#ffffee', 3); // collar
      line(c, pt(0.5, F * 0.2), pt(0.56, F * 0.72), dk); // under-bust seam
    } else if (L.top === 'tank') {
      poly(c, [pt(1.2, -B * 0.5), pt(1.2, F * 0.5), pt(0.95, F * 0.62), pt(1.0, -B * 0.1), pt(0.92, -B * 1.2)]); c.fillStyle = L.skin; c.fill();
      line(c, pt(1.04, -B * 0.55), pt(0.16, wf * 0.95), '#332211', 5); // bandolier
      const pq = pt(0.5, wf * 0.35); c.fillStyle = '#554422'; c.fillRect(pq.x - 4, pq.y - 4, 8, 8);
      const tg = pt(0.8, F * 0.78); c.fillStyle = '#ccccdd'; c.fillRect(tg.x - 2, tg.y - 2.5, 4, 6); // dog tag
      line(c, pt(0.52, F * 0.25), pt(0.57, F * 0.74), dk);
    }
    c.restore();
    c.lineWidth = LW; c.strokeStyle = OUT;
    path(0, 0); c.stroke();
    // belt / sash
    const b0 = pt(0.08, -hb - 1), b1 = pt(0.08, hf + 1), br = L.bigBelt ? 8 : 5.2;
    limb(c, b0, b1, br, FLAT, L.belt, 1, true);
    if (L.bigBelt) { const m = pt(0.08, hf * 0.45); disc(c, m.x, m.y, 11, '#ffee88', 1, true); c.fillStyle = L.belt; c.fillRect(m.x - 3, m.y - 3, 6, 6); }
    else if (id === 'rex') { const kn = pt(0.08, hf * 0.9); disc(c, kn.x, kn.y, 5, L.belt, 1, true); limb(c, kn, { x: kn.x + 3, y: kn.y + 15 }, 3.2, FLAT, L.belt, 0.9, false); }
    else { const m = pt(0.08, hf * 0.7); c.fillStyle = id === 'vip' ? '#ffffee' : '#ccccbb'; c.fillRect(m.x - 3.5, m.y - 3.5, 7, 7); }
  }

  const FACE_M = [[-0.98, -0.05], [-0.9, -0.6], [-0.5, -0.98], [0.1, -1.06], [0.62, -0.9], [0.9, -0.55], [0.99, -0.3], [0.93, -0.12], [1.26, 0.2], [0.99, 0.32], [1.03, 0.5], [0.93, 0.62], [1.0, 0.88], [0.72, 1.1], [0.2, 1.12], [-0.3, 0.78], [-0.72, 0.5]];
  const FACE_F = [[-0.98, -0.05], [-0.9, -0.6], [-0.5, -0.98], [0.1, -1.05], [0.6, -0.88], [0.88, -0.5], [0.93, -0.2], [0.9, -0.05], [1.13, 0.2], [0.94, 0.3], [0.99, 0.46], [0.88, 0.58], [0.87, 0.8], [0.6, 0.99], [0.15, 0.99], [-0.3, 0.7], [-0.72, 0.45]];
  // Head details use the same shaded contours as the body.
  function costume(c, id, expr) {
    const gold = '#ffcc33', ice = '#ddffff', pink = '#ff8899';
    function oval(x, y, w, h, color) {
      tone(c, (u, v) => { c.beginPath(); c.ellipse(x + u, y + v, w, h, 0, 0, 7); }, color, 1, h * 0.6, true);
    }
    function shape(color, ...pts) {
      const points = pts.map(([x, y]) => ({ x, y }));
      tone(c, (u, v) => poly(c, points, u, v), color, 1, 5, true);
    }
    if (id === 'pin') {
      oval(0, 0, 18, 19, '#cc5533');
      oval(11, 9, 11, 7, '#ff9966');
      oval(6,-2,5,6,ice); oval(10,-1,2,3,OUT);
      shape('#aa5522', [-20,-11],[-16,-31],[-7,-26],[10,-30],[18,-9]);
      shape('#773311', [-34,-18],[-18,-14],[19,-15],[32,-22],[26,-8],[0,-6],[-25,-8]);
      oval(1,-15,5,5,gold);
      shape('#552211', [-2,5],[10,3],[25,8],[16,11],[10,7],[4,11],[-5,9]);
    } else if (id === 'bri') {
      shape(ice, [-16,-8],[-19,-33],[18,-33],[15,-7]);
      for (const x of [-15, 14, 0]) oval(x, x ? -29 : -35, 12, 12, '#ffffff');
      shape('#dd2233', [-15,-14],[16,-14],[15,-8],[-15,-8]);
      oval(15,3,6,5,'#ff9977');
      for (const x of [5,19]) oval(x,9,9,4,'#442211');
    } else if (id === 'sku') {
      for (const x of [-14,11]) { oval(x,-14,9,10,'#222233'); oval(x,-14,5,6,pink); }
      oval(0,0,19,17,'#222233');
      shape(ice, [-13,-17],[-7,-24],[7,-15],[10,-4],[0,-11]);
      oval(12,7,13,8,ice); oval(23,3,5,4,OUT);
      oval(7,-3,6,5,'#eeff55'); oval(10,-3,2,3,OUT);
      shape('#ff55bb', [-18,11],[-3,16],[13,14],[6,23],[-12,21]);
    } else if (id === 'hon') {
      for (const [x,y] of [[-18,-3],[-18,-15],[-6,-20],[8,-18]]) oval(x,y,10,10,'#ff3388');
      shape(gold, [-15,-23],[-10,-39],[2,-23]); oval(-10,-39,4,4,'#55ffff');
      oval(6,-3,5,7,'#44ddff'); oval(8,-3,2,4,OUT);
      oval(8,11,9,5,'#cc1144'); oval(19,2,8,8,'#ff2222');
      oval(21,-1,2,2,ice);
    } else if (id === 'mag') {
      shape('#443355', [-25,-4],[-16,-25],[12,-26],[26,-6],[20,16],[-7,18]);
      shape('#ff5511', [-16,-23],[-19,-37],[-8,-31],[0,-44],[5,-32],[17,-37],[12,-23]);
      oval(-2,-23,17,5,gold);
      shape('#ff5522', [-18,-23],[0,-21],[-8,-13],[-7,-4],[-14,-11]);
      shape('#ffee44', [-6,-9],[11,-3],[23,-10],[16,1],[6,3]);
      shape('#ff8822', [0,10],[5,6],[10,9],[16,5],[21,10],[17,14],[8,12]);
    } else if (id === 'hip') {
      const open = expr === 's';
      oval(-12, -16, 7, 8, '#8877aa'); oval(10, -17, 6, 7, '#8877aa');
      oval(-11, -16, 3, 4, pink);
      oval(0, -2, 21, 20, '#9988bb');
      for (const x of [17, 4]) {
        oval(x, -10, 5, 6, ice);
        c.fillStyle = OUT; c.fillRect(x + 1, -12, 4, 6);
      }
      oval(16, 14, 20, open ? 16 : 9, '#887799');
      if (open) { oval(20, 14, 17, 12, '#661133'); oval(21, 21, 10, 4, pink); }
      for (const x of [9, 28]) oval(x, open ? 9 : 14, 4, 6, '#ffffdd');
      oval(18, open ? -1 : 5, 22, 11, '#cc99bb');
      for (const x of [16, 31]) oval(x, open ? -4 : 2, 3, 3, '#552244');
    } else if (id === 'wiz') {
      shape(ice, [-13,3], [4,8], [16,6], [16,23], [10,19], [4,39], [-2,28], [-10,32]);
      oval(8, 4, 7, 5, '#ffaa88');
      shape('#7733cc', [-20,-10], [-13,-30], [-31,-32], [-9,-44], [17,-9]);
      shape(gold, [-18,-20], [12,-19], [18,-10], [-21,-10]);
      oval(0,-10,29,6,'#8844dd'); oval(3,-16,5,6,'#33ffee');
      oval(-30,-32,5,5,gold);
    } else if (id === 'bee') {
      for (const x of [-17, 16]) {
        line(c, { x: 0, y: -10 }, { x, y: -29 }, OUT, 4);
        oval(x,-29,4,4,gold);
      }
      shape(gold, [-12,-13], [-14,-26], [-5,-20], [0,-32], [5,-20], [14,-26], [12,-13]);
      oval(0,-18,4,4,'#ff3377');
    } else if (id === 'bot') {
      line(c, { x: -8, y: -8 }, { x: -13, y: -27 }, OUT, 4);
      oval(-13,-27,5,5,'#ff4422');
      shape('#55bbdd', [-18,-12], [-10,-20], [14,-20], [21,-11], [19,12], [10,19], [-14,14]);
      oval(6,-4,17,10,OUT); oval(-15,1,6,9,gold);
      c.fillStyle = expr === 's' ? '#ff4433' : '#44ffff';
      c.fillRect(-5,-6,24,5);
      for (let x = 1; x < 16; x += 5) { c.fillStyle = OUT; c.fillRect(x,8,3,6); }
    } else if (id === 'pep') {
      shape('#ff3322', [-16,7], [-26,-5], [-28,-26], [-39,-33], [-19,-29], [0,-20], [15,-15], [21,5], [14,18], [0,17]);
      shape('#55dd33', [-17,-16], [-4,-21], [-7,-34], [2,-36], [3,-23], [17,-17], [8,-10], [0,-16]);
      shape(gold, [-12,-8], [8,-4], [18,-10], [19,0], [8,6], [-7,1]);
      oval(4,-1,5,3,ice); oval(16,-2,3,3,ice);
      oval(10,10,7,expr === 's' ? 6 : 3,OUT);
    }
  }


  // Costume layers follow the same joints as the underlying sprite.
  function bonePoint(a, b, length) {
    const dx = b.x - a.x, dy = b.y - a.y;
    return (t, n) => ({ x: a.x + dx * t - dy * n / length, y: a.y + dy * t + dx * n / length });
  }
  const torsoPoint = (J, bd) => bonePoint(J.hip, J.sh, bd.T);
  const details = { pin: duelists, bri: duelists, sku: operatives, hon: operatives,
    mag: heavies, hip: heavies, bee: royals, wiz: royals, bot: showmen, pep: showmen };
  function detail(c, L, J, layer, tick) {
    if (!details[L.id]) return;
    c.save();
    details[L.id](c, L, J, layer, tick);
    c.restore();
  }

  function duelists(c, L, J, layer, tick) {
    const shape = (color, pts) => { poly(c, pts.map(p => Array.isArray(p) ? { x: p[0], y: p[1] } : p)); c.fillStyle = color; c.fill(); c.strokeStyle = OUT; c.lineWidth = 2; c.stroke(); };
    if (layer === 'head') return;
    if (layer === 'body') {
      const p = torsoPoint(J, L.bd);
      if (L.id === 'pin') {
        // Leather shoulder harness, with a metal keeper and torn sash ends.
        shape('#773322', [p(.99,-13),p(1.04,-7),p(.30,11),p(.27,5)]);
        line(c, p(.94,-10), p(.35,7), '#cc7755', 2);
        shape('#ffcc66', [p(.61,-2),p(.64,3),p(.56,5),p(.53,0)]);
        shape('#bb3322', [p(.08,12),p(.09,17),p(-.22,20),p(-.18,14)]);
        line(c, p(-.12,16), p(-.17,19), '#ff8855', 2);
      } else {
        // Angular gold braid and layered white cravat on the navy coat.
        shape('#f3e8d1', [p(1.09,1),p(1.02,12),p(.85,15),p(.91,7),p(.77,8),p(.86,1)]);
        line(c, p(.99,4), p(.91,10), '#aabbd0', 2);
        line(c, p(.94,-12), p(.76,-15), '#ffcc55', 3);
        line(c, p(.86,-13), p(.68,-15), '#ffcc55', 3);
        shape('#e8b83c', [p(.54,13),p(.58,16),p(.51,19),p(.47,16)]);
        line(c, p(.32,-9), p(.30,2), '#5577aa', 2);
      }
    } else if (layer === 'front') {
      // Cuff bands follow the animated forearm rather than the torso.
      const p = bonePoint(J.fe, J.fh, L.bd.FA);
      const color = L.id === 'pin' ? '#f0d4a2' : '#e4b53e';
      shape(color, [p(.68,-7),p(.82,-7),p(.82,7),p(.68,7)]);
      line(c, p(.73,-6), p(.73,6), L.id === 'pin' ? '#a77b54' : '#fff0aa', 2);
      if (L.id === 'pin') line(c, p(.79,-6), p(.79,6), '#a77b54', 2);
    }
  }

  function operatives(c, L, J, layer, tick) {
    const skunk = L.id === 'sku', bd = L.bd;
    const shape = (pts, color) => { poly(c, pts); c.fillStyle = color; c.fill(); c.strokeStyle = OUT; c.lineWidth = 2; c.stroke(); };
    if (layer === 'head') return;
    if (layer === 'body') {
      const p = torsoPoint(J, L.bd);
      if (skunk) {
        // Angular neon piping and a snake-shaped chest badge.
        line(c, p(.83,-8), p(.46,3), '#ff77cc', 3);
        line(c, p(.46,3), p(.25,-5), '#ff77cc', 3);
        shape([p(.80,6),p(.74,11),p(.65,7),p(.70,2)], '#20152e');
        line(c, p(.76,7), p(.70,6), '#ffbbbb', 2);
        line(c, p(.10,-10), p(.10,10), '#ffeeff', 2);
      } else {
        // Diagonal harness with a turquoise insignia and field pouches.
        line(c, p(.90,-9), p(.20,9), '#292b22', 7);
        line(c, p(.90,-9), p(.20,9), '#a1a878', 2);
        shape([p(.58,-2),p(.58,4),p(.47,4),p(.47,-2)], '#40d8e0');
        shape([p(.19,-12),p(.19,-5),p(.02,-5),p(.02,-12)], '#403a2a');
        line(c, p(.15,-11), p(.15,-6), '#b9ad79', 2);
        shape([p(.18,5),p(.18,12),p(.01,12),p(.01,5)], '#403a2a');
        line(c, p(.14,6), p(.14,11), '#b9ad79', 2);
      }
      return;
    }
    if (layer === 'front') {
      if (skunk) {
        band(c, J.fe, J.fh, .48, .60, bd.rFA[0]+.4, '#ff77cc', 1, true);
        along(c, J.fe, J.fh, .64, .90, 0, '#ffbbbb', 2);
      } else {
        band(c, J.fe, J.fh, .42, .56, bd.rFA[0]+.5, '#403a2a', 1, true);
        const q = lerpP(J.fe, J.fh, .49);
        disc(c, q.x, q.y, 2.5, '#40d8e0', 1, true);
      }
    }
  }

  function heavies(c, L, J, layer, tick) {
    const volcano = L.id === 'mag', gold = '#ffcc44';
    const shape = (points, color) => { poly(c, points); c.lineWidth = 2; fs(c, color); };
    if (layer === 'head') {
      if (!volcano) {
        // Little ringmaster cap sits above the hippo's eyes and ears.
        shape([{x:-10,y:-19},{x:-8,y:-29},{x:5,y:-30},{x:9,y:-20}], '#225577');
        shape([{x:-14,y:-21},{x:12,y:-22},{x:14,y:-18},{x:-14,y:-17}], '#ff6644');
        c.fillStyle = '#ffdd66'; c.fillRect(-4, -25, 9, 3);
      }
      return;
    }
    if (layer === 'body') {
      const p = torsoPoint(J, L.bd);
      if (volcano) {
        // A diagonal leather harness with gold edging and an inset medallion.
        shape([p(1.04,-14),p(1.03,-5),p(0.23,19),p(0.2,10)], '#772233');
        line(c,p(1.02,-12),p(0.23,12),gold,2.5);
        line(c,p(1.02,-5),p(0.23,19),gold,2.5);
        const m=p(0.65,6); disc(c,m.x,m.y,6,gold,1,true);
        c.fillStyle='#aa3333'; c.fillRect(m.x-2,m.y-2,4,4);
      } else {
        // Circus suspenders frame the belly and meet the trunks at the waist.
        shape([p(1.04,-13),p(1.04,-7),p(0.13,0),p(0.13,-7)], '#ff6644');
        shape([p(1.04,13),p(1.04,19),p(0.13,18),p(0.13,11)], '#ff6644');
        for (const n of [-3,14]) { const q=p(0.16,n); disc(c,q.x,q.y,3,'#ffee77',1,true); }
        const q=p(0.62,8); disc(c,q.x,q.y,7,'#ffdd55',1,true);
        c.fillStyle='#ff6644'; c.fillRect(q.x-2,q.y-4,4,8);
      }
    } else if (layer === 'front') {
      // Joint-relative trim follows the moving forearm and front shin.
      if (volcano) {
        band(c,J.fe,J.fh,0.56,0.88,11,'#773344',1,true);
        along(c,J.fe,J.fh,0.60,0.84,0,gold,3);
        const q=lerpP(J.fk,J.fa,0.32); disc(c,q.x,q.y,6,'#ffee88',1,true);
        c.fillStyle='#aa3333'; c.fillRect(q.x-2,q.y-2,4,4);
      } else {
        band(c,J.fe,J.fh,0.62,0.88,11,'#ffcc44',1,true);
        const q=lerpP(J.fe,J.fh,0.75); disc(c,q.x,q.y,4,'#ff6644',1,true);
        along(c,J.fk,J.fa,0.18,0.82,2,'#66eedd',3);
        const a=lerpP(J.fa,J.ft,0.55); disc(c,a.x,a.y,4,'#ffee77',1,true);
      }
    }
  }

  function royals(c, L, J, layer, tick) {
    const bee = L.id === 'bee', gold = '#ffcc33', dark = '#221133';
    c.save(); c.strokeStyle = OUT; c.lineWidth = 2.5; c.lineJoin = 'round';
    function patch(points, color) { poly(c, points); c.fillStyle = color; c.fill(); c.stroke(); }
    if (layer === 'head') {
      if (bee) {
        // A hanging jewel is anchored to the visible ear, below the crown.
        disc(c, -3, 5, 3, gold, 1, true);
        line(c, {x:-3,y:7}, {x:-3,y:12}, gold, 2);
        disc(c, -3, 13, 2.5, '#ff4477', 1, true);
      } else {
        // Crescent and stars decorate the existing pointed hat.
        c.fillStyle = gold; c.beginPath(); c.arc(-8, -27, 4, 0, Math.PI * 2); c.fill();
        c.fillStyle = '#7733cc'; c.beginPath(); c.arc(-6, -29, 3.5, 0, Math.PI * 2); c.fill();
        for (const q of [[-15,-29],[-3,-23],[2,-19]]) {
          line(c, {x:q[0]-2,y:q[1]}, {x:q[0]+2,y:q[1]}, '#ffffaa', 1.5);
          line(c, {x:q[0],y:q[1]-2}, {x:q[0],y:q[1]+2}, '#ffffaa', 1.5);
        }
      }
    } else if (layer === 'body') {
      const p = torsoPoint(J, L.bd);
      if (bee) {
        // Tapered bands follow the torso axis through every pose.
        patch([p(.28,-9),p(.28,9),p(.39,10),p(.39,-9)], dark);
        patch([p(.55,-10),p(.55,12),p(.66,13),p(.66,-10)], dark);
        patch([p(.77,-10),p(.77,13),p(.84,12),p(.84,-10)], '#553300');
        const gem = p(.10, 5); disc(c, gem.x, gem.y, 5, '#ffdd55', 1, true);
        disc(c, gem.x, gem.y, 2, '#ff4477', 1, true);
      } else {
        // Gold-edged magical tabard, clasp and sparkling glyphs.
        patch([p(.90,-4),p(.86,7),p(.18,8),p(.12,0)], '#442277');
        line(c, p(.86,7), p(.18,8), gold, 2.5);
        const clasp = p(.88,1); disc(c, clasp.x, clasp.y, 4, gold, 1, true);
        disc(c, clasp.x, clasp.y, 2, '#44ffee', 1, true);
        for (const t of [.34,.52,.70]) {
          const q = p(t,3); disc(c, q.x, q.y, 2, '#88ffee', 1, true);
        }
      }
    } else if (layer === 'front') {
      const a = J.fe, b = J.fh;
      if (bee) {
        band(c, a, b, .70, .82, 7, gold, 1, true);
        band(c, a, b, .84, .94, 6, dark, 1, false);
      } else {
        band(c, a, b, .76, .86, 10, gold, 1, true);
        // Rune marks track the forearm as it moves.
        const dx = b.x-a.x, dy = b.y-a.y, n = Math.hypot(dx,dy) || 1;
        const nx = -dy/n, ny = dx/n;
        for (const t of [.30,.48,.65]) {
          const q = lerpP(a,b,t), glow = tick % 24 < 12 ? '#99ffff' : '#44ddff';
          line(c, {x:q.x-nx*3,y:q.y-ny*3}, {x:q.x+nx*3,y:q.y+ny*3}, glow, 2.5);
        }
      }
    }
    c.restore();
  }

  function showmen(c, L, J, layer, tick) {
    const id = L.id;
    const gold = '#ffcc33', dark = '#220d22', cyan = '#55ffff';
    const shape = (color, pts) => { poly(c, pts); c.lineWidth = 2; fs(c, color); };
    if (layer === 'head') {
      if (id === 'bot') {
        // Riveted helmet, luminous visor and a tiny antenna collar.
        line(c, {x:-14,y:-14}, {x:15,y:-14}, '#aaffff', 2);
        c.fillStyle = '#ffee88'; c.fillRect(-16,-5,3,3); c.fillRect(-16,3,3,3);
        c.fillStyle = '#ffffff'; c.fillRect(-3,-6,7,2);
        c.fillStyle = '#227799'; c.fillRect(-11,10,8,3);
        line(c, {x:-15,y:-22}, {x:-10,y:-22}, gold, 3);
      } else {
        // Gold mask edging and a serrated pepper crest.
        line(c, {x:-11,y:-9}, {x:8,y:-5}, '#ffee88', 2);
        line(c, {x:8,y:5}, {x:18,y:0}, '#cc8800', 2);
        shape('#228833', [{x:-17,y:-18},{x:-13,y:-25},{x:-5,y:-20},{x:0,y:-26},{x:5,y:-21},{x:12,y:-20},{x:7,y:-16},{x:0,y:-18},{x:-6,y:-15}]);
        c.fillStyle = '#ffffff'; c.fillRect(2,-2,3,2);
      }
      return;
    }
    if (layer === 'body') {
      const p = torsoPoint(J, L.bd);
      if (id === 'bot') {
        // Segmented chest plate and a bright reactor set into the armor.
        shape('#224466', [p(.92,-12),p(.99,8),p(.78,21),p(.52,16),p(.45,-8)]);
        shape('#77ccee', [p(.88,-9),p(.91,6),p(.76,15),p(.58,12),p(.54,-5)]);
        const a=p(.73,5); disc(c,a.x,a.y,7,dark,1,false); disc(c,a.x,a.y,4,cyan,1,true);
        line(c,p(.48,-8),p(.43,13),'#aaddff',2);
        line(c,p(.33,-8),p(.29,11),'#112233',3);
        for (const n of [-7,8]) { const q=p(.18,n); disc(c,q.x,q.y,2,gold,1,false); }
      } else {
        // Luchador chest straps, flame emblem and jeweled title belt.
        line(c,p(1.02,-12),p(.35,9),dark,8);
        line(c,p(1.02,-12),p(.35,9),'#ee3322',5);
        line(c,p(.98,10),p(.39,-5),dark,8);
        line(c,p(.98,10),p(.39,-5),'#ee3322',5);
        shape(gold,[p(.78,3),p(.69,-2),p(.72,3),p(.57,1),p(.59,10),p(.71,12),p(.83,8)]);
        shape('#ee3322',[p(.71,5),p(.63,5),p(.62,9),p(.69,10),p(.75,8)]);
        const q=p(.08,L.bd.hf*.45); disc(c,q.x,q.y,7,'#cc3322',1,false); disc(c,q.x,q.y,3,gold,1,true);
      }
      return;
    }
    if (layer === 'front') {
      const E=J.fe, H=J.fh, d=Math.hypot(H.x-E.x,H.y-E.y)||1;
      const nx=(H.y-E.y)/d, ny=-(H.x-E.x)/d;
      if (id === 'bot') {
        band(c,E,H,.38,.73,10,'#225577',1,true);
        along(c,E,H,.42,.69,0,cyan,3);
        const q=lerpP(E,H,.56); disc(c,q.x+nx*6,q.y+ny*6,2,gold,1,true);
      } else {
        band(c,E,H,.62,.9,10,'#228833',1,true);
        along(c,E,H,.67,.85,0,gold,3);
        const q=lerpP(E,H,.76); disc(c,q.x+nx*6,q.y+ny*6,2,'#ffee88',1,true);
      }
    }
  }

  function staff(c, hand, tip, tick) {
    const end = { x: hand.x - (tip.x - hand.x) * 1.8, y: hand.y - (tip.y - hand.y) * 1.8 };
    line(c, end, tip, OUT, 10); line(c, end, tip, '#bb6633', 5);
    disc(c, end.x, end.y, 6, '#ffcc33', 1, true);
    const collar = lerpP(hand, tip, 0.68);
    disc(c, collar.x, collar.y, 10, '#ffcc33', 1, true);
    // One soft silhouette with a short, curved cleft. Keep the spell origin
    // fixed at the center even as the cheeks squash and rebound.
    c.save();
    c.translate(tip.x, tip.y);
    const bounce = Math.sin(tick * 0.16) * 0.04;
    c.scale(1 + bounce, 1 - bounce);
    c.rotate(-0.12);
    c.beginPath();
    c.moveTo(-2, -13);
    c.bezierCurveTo(-19, -23, -33, -2, -25, 10);
    c.bezierCurveTo(-20, 18, -9, 18, 0, 14);
    c.bezierCurveTo(14, 21, 29, 14, 27, 0);
    c.bezierCurveTo(26, -14, 11, -23, -2, -13);
    c.closePath();
    c.fillStyle = '#eebb88'; c.fill();
    c.strokeStyle = '#442233'; c.lineWidth = 3.5; c.stroke();
    c.save(); c.clip();
    c.fillStyle = '#cc8866';
    c.beginPath(); c.moveTo(-29, 1);
    c.quadraticCurveTo(-19, 17, -2, 9);
    c.bezierCurveTo(9, 14, 26, 5, 21, -14);
    c.lineTo(32, -10); c.lineTo(32, 22); c.lineTo(-30, 22); c.fill();
    c.restore();
    c.beginPath(); c.moveTo(-6, -7); c.quadraticCurveTo(-1, -14, 5, -16);
    c.moveTo(0, 14); c.bezierCurveTo(-4, 9, 0, 4, -3, -1);
    c.strokeStyle = '#773322'; c.lineWidth = 2.4; c.stroke();
    for (const [x,y,dx] of [[-19,-2,2],[-10,5,-1],[12,-7,2],[19,3,-2],[7,8,1]]) {
      line(c, { x, y }, { x: x + dx, y: y - 3 }, '#885533', 1.5);
    }
    c.restore();
  }

  function drawHead(c, L, bd, J, expr, tick) {
    const r = bd.hr, hs = L.hairStyle, id = L.id;
    const P2 = (a) => a.map(function (q) { return { x: q[0] * r, y: q[1] * r }; });
    // neck
    const nr = id === 'tit' ? 12 : L.fem ? 5.2 : 8.5;
    limb(c, { x: J.sh.x + (L.fem ? 0 : -2), y: J.sh.y + 3 }, { x: J.hd.x - r * 0.15, y: J.hd.y + r * 0.2 }, nr, FLAT, L.skin, 0.82, false);
    c.save(); c.translate(J.hd.x, J.hd.y); c.rotate(J.headAng * 0.75);
    if (id === 'hip' || id === 'bot' || id === 'pep' || id === 'sku' || id === 'mag' || id === 'pin') { costume(c, id, expr); detail(c, L, J, 'head', tick); c.restore(); return; }
    // hair behind the head
    if (hs === 'long') { const h = P2([[-0.3, -1.0], [-1.25, -0.55], [-1.45, 0.4], [-1.2, 1.3], [-0.6, 1.5], [-0.35, 0.6]]); tone(c, function (ox, oy) { smooth(c, h, ox, oy); }, L.hair, 0.9, r * 0.5, false); }
    if (hs === 'bob') { const h = P2([[-0.2, -1.1], [-1.2, -0.7], [-1.35, 0.3], [-1.05, 1.0], [-0.35, 1.05], [-0.2, 0.3]]); tone(c, function (ox, oy) { smooth(c, h, ox, oy); }, L.hair, 0.9, r * 0.5, false); }
    if (hs === 'pony') { const h = P2([[-0.3, -1.05], [-1.15, -0.6], [-1.2, 0.3], [-0.8, 0.75], [-0.35, 0.5]]); tone(c, function (ox, oy) { smooth(c, h, ox, oy); }, L.hair, 0.9, r * 0.5, false); }
    // skull, brow, nose, jaw
    const face = P2(L.fem ? FACE_F : FACE_M);
    tone(c, function (ox, oy) { poly(c, face, ox, oy); }, L.skin, 1, r * 0.75, true);
    const dk = shade(L.skin, 0.55);
    // ear
    c.lineWidth = DL; c.beginPath(); c.ellipse(-r * 0.2, r * 0.08, r * 0.2, r * 0.3, 0.1, 0, 7); fs(c, shade(L.skin, 0.8)); c.lineWidth = LW;
    if (!L.fem) line(c, { x: r * 0.3, y: r * 0.36 }, { x: r * 0.5, y: r * 0.8 }, dk); // cheekbone
    // beard / moustache
    if (hs === 'bald') {
      const bq = P2([[-0.32, 0.25], [0.3, 0.3], [0.7, 0.2], [1.06, 0.36], [1.1, 0.9], [0.95, 1.5], [0.3, 1.7], [-0.25, 1.2]]);
      tone(c, function (ox, oy) { smooth(c, bq, ox, oy); }, L.hair, 1.5, r * 0.5, true);
      c.lineWidth = DL; c.beginPath(); c.arc(-r * 0.22, r * 0.45, r * 0.16, 0, 7); fs(c, L.acc); c.lineWidth = LW; // earring
      c.fillStyle = shade(L.skin, 1.35); c.beginPath(); c.ellipse(r * 0.1, -r * 0.72, r * 0.4, r * 0.16, -0.2, 0, 7); c.fill(); // shine
    }
    if (hs === 'long') {
      const g = P2([[0.6, 0.9], [1.0, 0.92], [0.86, 1.5]]); poly(c, g); c.lineWidth = DL; fs(c, L.hair); c.lineWidth = LW;
      c.lineCap = 'round'; c.strokeStyle = OUT; c.lineWidth = 7; c.beginPath(); c.moveTo(r * 0.66, r * 0.42); c.quadraticCurveTo(r * 1.2, r * 0.3, r * 1.5, r * 0.7); c.stroke();
      c.strokeStyle = L.hair; c.lineWidth = 4; c.beginPath(); c.moveTo(r * 0.66, r * 0.42); c.quadraticCurveTo(r * 1.2, r * 0.3, r * 1.5, r * 0.7); c.stroke();
      c.strokeStyle = OUT; c.lineWidth = LW;
    }
    // mouth
    c.strokeStyle = OUT; c.lineWidth = DL + 0.5;
    if (expr === 'h') { c.beginPath(); c.ellipse(r * 0.66, r * 0.6, r * 0.22, r * 0.3, 0, 0, 7); c.fillStyle = '#661122'; c.fill(); c.stroke(); }
    else if (expr === 's') { c.fillStyle = '#ffffff'; c.beginPath(); c.rect(r * 0.4, r * 0.42, r * 0.56, r * 0.3); c.fill(); c.stroke(); line(c, { x: r * 0.68, y: r * 0.42 }, { x: r * 0.68, y: r * 0.72 }, OUT, 1.6); }
    else if (expr === 'w') { c.beginPath(); c.arc(r * 0.62, r * 0.4, r * 0.3, 0.2, 2.5); c.stroke(); }
    else if (hs !== 'bald') { c.beginPath(); c.moveTo(r * 0.55, r * 0.58); c.lineTo(r * 0.94, r * 0.53); if (L.fem) { c.strokeStyle = L.lips; c.lineWidth = 4.2; } c.stroke(); c.strokeStyle = OUT; }
    // eye
    c.lineWidth = DL + 0.5;
    if (expr === 'h' || expr === 's') { c.beginPath(); c.moveTo(r * 0.26, -r * 0.34); c.lineTo(r * 0.66, -r * 0.14); c.lineTo(r * 0.26, r * 0.06); c.stroke(); }
    else if (expr === 'w') { c.beginPath(); c.arc(r * 0.52, -r * 0.06, r * 0.22, Math.PI + 0.3, -0.3); c.stroke(); }
    else {
      const e = P2([[0.24, -0.32], [0.86, -0.28], [0.84, -0.02], [0.3, -0.04]]); poly(c, e); c.fillStyle = '#ffffff'; c.fill();
      c.fillStyle = id === 'vip' ? '#226633' : id === 'kir' ? '#224466' : '#221111'; c.fillRect(r * 0.56, -r * 0.31, r * 0.26, r * 0.3);
      if (L.fem) line(c, { x: r * 0.24, y: -r * 0.3 }, { x: r * 0.04, y: -r * 0.44 }, OUT, 2.2);
    }
    // brow
    c.lineCap = 'butt'; line(c, { x: r * 0.12, y: -r * (L.fem ? 0.52 : 0.56) }, { x: r * 0.94, y: -r * (expr === 'h' ? 0.66 : L.fem ? 0.44 : 0.34) }, hs === 'long' ? '#778899' : hs === 'bald' ? OUT : shade(L.hair, 0.45), hs === 'bald' ? 5.5 : L.fem ? 3 : 4.6); c.lineCap = 'round';
    if (id === 'gas') { c.lineWidth = 2.2; c.strokeStyle = L.acc; c.beginPath(); c.arc(r * 0.56, -r * 0.16, r * 0.34, 0, 7); c.stroke(); line(c, { x: r * 0.4, y: r * 0.14 }, { x: r * 0.2, y: r * 1.0 }, L.acc, 1.8); }
    // hair in front
    c.strokeStyle = OUT; c.lineWidth = LW;
    const lite = shade(L.hair, 1.3), deep = shade(L.hair, 0.66);
    if (hs === 'spiky') {
      const sp = P2([[0.8, -0.6], [1.12, -1.32], [0.52, -1.0], [0.56, -1.78], [0.02, -1.14], [-0.26, -1.88], [-0.52, -1.04], [-1.06, -1.56], [-0.92, -0.72], [-1.62, -0.84], [-1.04, -0.3], [-1.46, 0.14], [-0.9, 0.2], [-0.72, -0.2], [-0.3, -0.5], [0.3, -0.62]]);
      poly(c, sp); fs(c, L.hair);
      c.fillStyle = lite; for (const t of [[[0.56, -1.7], [0.44, -1.02], [0.2, -1.1]], [[-0.26, -1.8], [-0.36, -1.08], [-0.1, -1.14]], [[1.06, -1.26], [0.7, -0.72], [0.56, -0.98]]]) { poly(c, P2(t)); c.fill(); }
      c.fillStyle = deep; poly(c, P2([[-0.9, 0.2], [-1.04, -0.3], [-0.5, -0.62], [-0.72, -0.2]])); c.fill();
      poly(c, P2([[-0.5, -0.5], [-0.2, -0.52], [-0.28, 0.28], [-0.46, 0.2]])); c.lineWidth = DL; fs(c, L.hair); c.lineWidth = LW; // sideburn
    } else if (hs === 'long') {
      const h = P2([[0.86, -0.5], [0.6, -1.2], [-0.4, -1.16], [-1.2, -0.7], [-1.1, 0.5], [-0.5, -0.05], [-0.14, -0.56], [0.4, -0.78]]);
      tone(c, function (ox, oy) { smooth(c, h, ox, oy); }, L.hair, 1, r * 0.5, true);
      line(c, { x: -r * 0.2, y: -r * 0.95 }, { x: -r * 0.95, y: -r * 0.3 }, deep); line(c, { x: r * 0.3, y: -r * 1.0 }, { x: -r * 0.5, y: -r * 0.55 }, deep);
    } else if (hs === 'pony') {
      const h = P2([[0.98, -0.3], [0.74, -1.22], [-0.4, -1.16], [-1.18, -0.7], [-1.0, 0.3], [-0.5, 0], [-0.15, -0.5], [0.2, -0.3], [0.5, -0.72], [0.72, -0.3]]);
      tone(c, function (ox, oy) { smooth(c, h, ox, oy); }, L.hair, 1, r * 0.5, true);
      line(c, { x: r * 0.3, y: -r * 1.05 }, { x: r * 0.62, y: -r * 0.55 }, lite);
      c.beginPath(); c.arc(-r * 0.62, -r * 1.04, r * 0.34, 0, 7); fs(c, L.acc);
    } else if (hs === 'bob') {
      const h = P2([[1.0, -0.2], [0.84, -1.24], [-0.3, -1.18], [-1.22, -0.72], [-1.1, 0.2], [-0.4, -0.2], [0.1, -0.6], [0.5, -0.2]]);
      tone(c, function (ox, oy) { smooth(c, h, ox, oy); }, L.hair, 1, r * 0.5, true);
      limb(c, { x: -r * 0.95, y: -r * 0.7 }, { x: r * 0.72, y: -r * 0.8 }, 3.6, FLAT, '#222233', 1, false); // goggle strap
      c.beginPath(); c.ellipse(r * 0.5, -r * 0.82, r * 0.4, r * 0.3, -0.1, 0, 7); fs(c, L.acc);
      c.fillStyle = '#ffffff'; c.fillRect(r * 0.42, -r * 0.98, r * 0.22, r * 0.12);
    }
    if (id === 'wiz' || id === 'bee' || id === 'bri' || id === 'hon') costume(c, id, expr);
    detail(c, L, J, 'head', tick);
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

  function projectRig(J, bd, o, sc) {
    const ps = o.pose;
    let sx = o.face * (ps.spin ? Math.cos(ps.spin) : ps.turn);
    if (Math.abs(sx) < 0.12) sx = sx < 0 ? -0.12 : 0.12;
    const offY = o.grounded ? -lowest(J, bd) : -(bd.TH + bd.SH + bd.rSH[1] * 1.4 - 2);
    return { sx, wx: lx => o.x + sx * sc * lx, wy: ly => o.y + (offY + ly) * sc };
  }

  function placeButt(out, J, bd, wx, wy) {
    out.x = wx(J.butt.x + J.buttN.x * bd.butt);
    out.y = wy(J.butt.y + J.buttN.y * bd.butt);
    return out;
  }

  function releaseOrigin(actor, event, S) {
    const { bd } = actor.L;
    const pose = targetPose({ st: 'atk', mv: event.mv, t: event.t }, S);
    const J = skeleton(pose.p, bd, pose.rot);
    const { wx, wy } = projectRig(J, bd, { x: event.x, y: event.y, face: event.dir, grounded: event.grounded, pose }, CH[actor.ch].sc);
    return placeButt({}, J, bd, wx, wy);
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
    const { sx, wx, wy } = projectRig(J, bd, o, sc);
    placeButt(A2.butt, J, bd, wx, wy);
    A2.buttDir = { x: J.buttN.x * (sx < 0 ? -1 : 1), y: J.buttN.y };
    A2.head.x = wx(J.hd.x); A2.head.y = wy(J.hd.y); A2.hip = { x: wx(0), y: wy(0) };
    A2.J = J;
    if (L.id === 'rex' && FF.rex?.ready) {
      c.save();
      c.translate(wx(0), wy(0));
      c.scale(sx * sc, sc);
      if (o.alpha !== undefined) c.globalAlpha = o.alpha;
      c.lineJoin = 'round';
      FF.rex.draw(c, J, o, (o.y - wy(0)) / sc);
      c.restore();
      return;
    }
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
    c.translate(wx(0), wy(0)); c.scale(sx * sc, sc);
    if (o.alpha !== undefined) c.globalAlpha = o.alpha;
    c.lineJoin = 'round'; c.lineCap = 'round'; c.lineWidth = LW; c.strokeStyle = OUT;
    if (L.id === 'sku') {
      // A plumed, striped tail sweeps up behind the hips.
      c.save(); c.translate(J.hip.x, J.hip.y); c.rotate(0.09 * Math.sin((o.tick || 0) * 0.13));
      for (const [width, col] of [[36, OUT], [31, '#333344'], [10, '#eeeeff']]) {
        c.beginPath(); c.moveTo(-5, 0); c.bezierCurveTo(-75, 15, -30, -79, -79, -57);
        c.strokeStyle = col; c.lineWidth = width; c.stroke();
      }
      c.restore();
    }
    if (L.id === 'bee') {
      const flap = Math.sin(o.tick * 0.5) * 0.2;
      for (const angle of [0.3, 1.05]) {
        c.save(); c.translate(J.sh.x - 7, J.sh.y); c.rotate(angle + flap);
        tone(c, (x, y) => { c.beginPath(); c.ellipse(x - 30, y, 35, 12, 0, 0, 7); }, '#aaffff', 1, 9, true);
        line(c, { x: -4, y: 0 }, { x: -51, y: 0 }, '#448899', 2); c.restore();
      }
    }
    if (o.blade) drawBlade(c, J, o.blade, o.tick || 0, o.bladeAlpha === undefined ? 1 : o.bladeAlpha);
    drawArm(c, L, bd, J.sh, J.be, J.bh, true);
    drawLeg(c, L, bd, J.hip, J.bk, J.ba, J.bt, true);
    drawTorso(c, L, bd, J);
    detail(c, L, J, 'body', o.tick || 0);
    if (L.id === 'rex') tone(c, function (ox, oy) { c.beginPath(); c.ellipse(J.sh.x + ox, J.sh.y - 4 + oy, 13, 7.5, 0.2, 0, 7); }, L.acc, 1, 6, true);
    drawHead(c, L, bd, J, ps.expr, o.tick || 0);
    drawLeg(c, L, bd, J.hip, J.fk, J.fa, J.ft, false);
    if (L.id === 'wiz') {
      const tip = { x: J.fh.x + 25, y: J.fh.y - 36 };
      staff(c, J.fh, tip, o.tick || 0);
      A2.butt = { x: wx(tip.x), y: wy(tip.y) };
      A2.buttDir = { x: Math.sign(sx), y: 0 };
    }
    drawArm(c, L, bd, J.sh, J.fe, J.fh, false);
    detail(c, L, J, 'front', o.tick || 0);
    c.restore();
  }

  FF.anim = { LOOK: LOOK, P: P, A: A, targetPose: targetPose, releaseOrigin: releaseOrigin, makeActor: makeActor, drawActor: drawActor, shade: shade, sampleKeys: sampleKeys, OUT: OUT };
})();
