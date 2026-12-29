(function () {
  const { sim, cels, kirFrames: frames } = FF;
  const { cel, sourcePose, sheet, sequence, walkCycle, walkDistance, hitReaction } = cels;
  const guard = cel('jab', 1);
  const carried = sequence([
    [0, 'release', 1], [4, 'release', 2], [7, 'fall', -1, 0, 12], [10, 'fall', -3, 0, 25],
    [13, 'fall', -2, 0, 39], [15, 'fall', 2, 0, 32], [18, 'fall', 4, 0, 27], [22, 'fall', 5]
  ]);
  const mission = sequence([
    [0, 'jab', 1], [2, 'signal', 1], [6, 'grenade', 2], [8, 'grenade', 3],
    [11, 'grenade', 4], [15, 'relay', 1], [16, 'relay', 2], [18, 'relay', 3],
    [19, 'relay', 4], [21, 'signal', 4], [26, 'signal', 6], [29, 'signal', 4],
    [32, 'signal', 6], [35, 'signal', 3], [37, 'signal', 2], [40, 'jab', 1]
  ]);
  const breathe = sequence([
    [0, 'jab', 1], [9, 'idle', 1], [16, 'idle', 2], [21, 'idle', 3],
    [30, 'idle', 2], [37, 'jab', 1], [44, 'idle', 1], [49, 'jab', 1]
  ]);
  const checkCuff = sheet('idle', [
    [0, 6], [8, 4], [12, 5], [19, 4], [22, 6], [28, 4], [32, 5], [42, 4], [46, 6]
  ]);
  const jab = sheet('jab', [[0, 1], [1, 2], [2, 3], [4, 4], [8, 5], [11, 6], [14, 1]]);
  const cross = sequence([
    [0, 'jab', 5], [1, 'cross', 1], [2, 'cross', 2], [4, 'crossReach', 1],
    [6, 'crossReach', 2], [8, 'crossReach', 3], [11, 'crossReach', 4],
    [14, 'cross', 5], [17, 'cross', 6], [20, 'jab', 1]
  ]);
  const kick = sequence([
    [0, 'jab', 1], [1, 'kick', 1], [3, 'kick', 2], [5, 'kick', 3],
    [8, 'kickContact', 1], [14, 'kick', 5], [17, 'kick', 2], [19, 'kick', 6],
    [22, 'crouch', 1], [25, 'jab', 1]
  ]);
  const crouch = sheet('crouch', [[0, 1], [2, 2], [5, 3], [10, 4]]);
  const rise = sequence([[0, 'crouch', 3], [1, 'crouch', 6], [3, 'crouch', 1], [5, 'jab', 1]]);
  const dash = sheet('dash', [[0, 1], [2, 2], [4, 3], [6, 4], [8, 5], [12, 6]]);
  const backdash = sequence([
    [0, 'crouch', 1], [2, 'jump', 2, 0, 14], [5, 'jump', 3, 0, 18],
    [8, 'jump', 6], [11, 'crouch', 6], [14, 'crouch', 1], [17, 'jab', 1]
  ]);
  const land = sequence([[0, 'jump', 6], [2, 'crouch', 6], [4, 'crouch', 1], [6, 'jab', 1]]);
  const turn = sheet('turn', [[0, -2], [1, -3], [3, -4], [4, -5], [6, -6]]);
  const lowPunch = sequence([
    [0, 'lowPunch', 1], [1, 'lowPunch', 2], [3, 'lowPunch', 3], [4, 'lowPunch', 4],
    [8, 'lowPunch', 5], [11, 'lowPunch', 6], [13, 'crouch', 3]
  ]);
  const sweep = sequence([
    [0, 'sweep', 1], [2, 'sweep', 2], [5, 'sweep', 3], [8, 'sweep', 4],
    [13, 'sweep', 3], [15, 'sweep', 5], [19, 'sweep', 2], [22, 'sweep', 6],
    [26, 'crouch', 4], [29, 'crouch', 3]
  ]);
  const airPunch = sequence([
    [0, 'airPunch', 1], [2, 'airPunch', 2], [4, 'airPunch', 3], [5, 'airPunch', 4],
    [11, 'airActive', 1], [17, 'airActive', 2], [23, 'airPunch', 5], [28, 'airPunch', 6]
  ]);
  const airKick = sequence([
    [0, 'airKick', 1], [2, 'airKick', 2], [5, 'airKick', 3], [6, 'airKick', 4],
    [12, 'airActive', 3], [19, 'airActive', 4], [25, 'airKick', 5], [30, 'airKick', 6]
  ]);
  const block = sequence([[0, 'defense', 2], [3, 'defense', 1], [7, 'defense', 3], [11, 'jab', 1]]);
  const lowBlock = sequence([[0, 'defense', 5], [3, 'defense', 4], [7, 'defense', 6], [11, 'crouch', 4]]);
  const headHit = sequence([[0, 'hurt', 1], [3, 'hurt', 2], [7, 'hurt', 1], [11, 'hurt', 3], [15, 'jab', 1]]);
  const bodyHit = sequence([[0, 'hurt', 4], [3, 'hurt', 5], [8, 'hurt', 4], [12, 'hurt', 6], [15, 'jab', 1]]);
  const escape = sequence([[0, 'release', 3], [4, 'hurt', 3], [8, 'jab', 1]]);
  const getup = sequence([[0, 'wake', 1], [2, 'wake', 2], [5, 'wake', 3], [8, 'wake', 4], [11, 'wake', 5], [14, 'wake', 6]]);
  const intro = sequence([
    [0, 'ceremony', 1], [18, 'ceremony', 2], [39, 'ceremony', 3],
    [54, 'idle', 6], [63, 'jab', 1], [77, 'idle', 1], [88, 'jab', 1]
  ]);
  const victory = sequence([
    [0, 'jab', 1], [9, 'ceremony', 4], [26, 'ceremony', 5],
    [67, 'ceremony', 6], [104, 'ceremony', 5], [139, 'ceremony', 6]
  ]);
  const dud = sequence([
    [0, 'jab', 1], [2, 'idle', 4], [4, 'release', 5], [7, 'release', 6],
    [11, 'idle', 4], [15, 'idle', 6], [19, 'jab', 1]
  ]);
  const grenade = sequence([
    [0, 'jab', 1], [2, 'grenade', 1], [4, 'grenade', 2], [7, 'grenade', 3],
    [12, 'grenade', 4], [17, 'grenade', 5], [23, 'grenade', 3], [27, 'grenade', 2],
    [31, 'grenade', 6], [36, 'idle', 6], [39, 'jab', 1]
  ]);
  const slide = sequence([
    [0, 'jab', 1], [1, 'crouch', 2], [3, 'afterburner', 1], [5, 'afterburner', 2],
    [6, 'afterburner', 3], [10, 'afterburner', 4], [15, 'afterburner', 3],
    [20, 'afterburner', 4], [25, 'afterburner', 5], [29, 'afterburner', 6],
    [33, 'crouch', 4], [35, 'crouch', 6], [38, 'crouch', 1]
  ]);
  const launch = sequence([
    [0, 'crouch', 1], [2, 'rocket', 1], [4, 'rocket', 2], [7, 'rocket', 3],
    [9, 'rocket', 4], [12, 'rocket', 5], [15, 'rocket', 6]
  ]);
  const charge = sequence([
    [0, 'jab', 1], [4, 'idle', 4], [10, 'carpet', 1], [19, 'rocket', 1],
    [27, 'carpet', 2], [33, 'rocket', 2]
  ]);
  const bombRelease = cel('carpet', 5);
  const bomber = sequence([
    [0, 'carpet', 2], [4, 'rocket', 2], [8, 'rocket', 3], [11, 'carpet', 3],
    [17, 'rocket', 4], [22, 'carpetBridge', 1], [26, 'carpetBridge', 2], [29, 'carpet', 4],
    [77, 'carpetBridge', 2], [81, 'carpetBridge', 1], [85, 'carpetBridge', 3],
    [88, 'carpetBridge', 4], [92, 'carpet', 6], [96, 'jump', 5], [187, 'jump', 6], [190, 'crouch', 4], [193, 'crouch', 6],
    [195, 'crouch', 1], [198, 'jab', 1]
  ]);

  // The rear boot holds the first half of the 53-unit shuffle. The lead
  // boot takes over at the wide plant and holds until the rear boot gathers.
  const stride = 53;
  const steps = [
    [0, 'jab', 1, 0], [4, 'walk', 1, 0], [10, 'walk', 2, 0],
    [16, 'walk', 3, 0], [22, 'walk', 3, 3.5], [28, 'walk', 4, 0],
    [34, 'walkTransfer', 1, 0], [40, 'walk', 5, 0], [45, 'walk', 6, 0],
    [50, 'jab', 1, stride]
  ];
  const walking = walkCycle(stride, steps);

  // All landmark coordinates are relative to the packed pivot, with heights above it.
  const anchors = {
    jab: [
      [27, 230, 19, 139, -11, 140], [27, 229, 18, 139, -10, 140],
      [29, 228, 17, 138, -12, 139], [32, 228, 10, 138, -19, 137],
      [28, 228, 12, 138, -15, 138], [28, 228, 19, 139, -11, 140]
    ],
    idle: [
      [24, 215, 18, 127, -15, 122], [19, 217, 13, 129, -20, 123],
      [15, 221, 8, 131, -26, 125], [26, 217, 20, 129, -14, 124],
      [21, 218, 15, 129, -19, 124], [19, 218, 13, 129, -20, 124]
    ],
    crouch: [
      [22, 215, 16, 127, -19, 122], [31, 195, 25, 116, -10, 111],
      [40, 169, 34, 100, -1, 96], [42, 168, 36, 99, 2, 95],
      null, [34, 193, 28, 115, -7, 110]
    ],
    walk: [
      [24, 219, 18, 130, -18, 124], [30, 219, 24, 130, -12, 124],
      [31, 219, 24, 130, -19, 124], [52, 210, 43, 126, 2, 120],
      [73, 219, 67, 132, 28, 126], [78, 219, 72, 132, 36, 126]
    ],
    walkTransfer: [[65, 219, 58, 130, 19, 125]],
    dash: [
      [41, 215, 35, 127, -1, 122], [107, 216, 99, 127, 57, 122],
      [30, 231, 22, 145, -25, 140], [-8, 219, -17, 130, -61, 124],
      [40, 219, 34, 129, -1, 124], [35, 219, 29, 130, -7, 124]
    ],
    jump: [
      [29, 187, 23, 111, -7, 107], [21, 214, 16, 126, -11, 121],
      [1, 231, -4, 140, -34, 134], [10, 211, 5, 139, -24, 135],
      [-4, 225, -10, 137, -47, 132], [37, 189, 31, 112, -1, 107]
    ],
    turn: [
      null, [6, 214, 0, 127, -33, 122],
      [2, 213, -4, 127, -37, 122], [-13, 217, -19, 129, -54, 123],
      [-9, 217, -16, 129, -51, 123], [-15, 217, -22, 129, -59, 123]
    ],
    cross: [
      [27, 218, 20, 128, -17, 123], [31, 217, 25, 128, -10, 123],
      null, null,
      [28, 218, 22, 129, -14, 123], [28, 218, 21, 129, -15, 123]
    ],
    crossReach: [
      [49, 217, 25, 131, -7, 124], [70, 210, 9, 122, -17, 119],
      [64, 209, 9, 122, -19, 119], [58, 218, 3, 128, -25, 122]
    ],
    kick: [
      [14, 213, 9, 126, -20, 121], [2, 214, -3, 126, -34, 121],
      [-7, 213, -16, 127, -62, 121], null,
      [2, 215, -5, 128, -44, 123], [23, 216, 17, 128, -19, 123]
    ],
    kickContact: [[0, 198, 7, 119, -20, 116]],
    lowPunch: [
      [45, 172, 39, 102, 4, 98], [45, 170, 39, 101, 4, 96],
      [49, 165, 43, 97, 8, 93], [46, 162, 39, 95, -3, 91],
      [51, 164, 45, 96, 9, 93], [45, 166, 39, 98, 3, 94]
    ],
    sweep: [
      [29, 144, 23, 85, -13, 82], [30, 162, 20, 96, -30, 92],
      [8, 161, -2, 95, -57, 91], [0, 136, -11, 80, -71, 77],
      [34, 155, 25, 92, -22, 88], [27, 143, 21, 85, -15, 81]
    ],
    airPunch: [
      [-1, 208, -7, 131, -38, 126], [5, 213, -1, 129, -33, 124],
      [12, 210, 5, 127, -32, 122], [20, 211, 13, 124, -25, 119],
      [12, 204, 6, 124, -23, 120], [3, 209, -2, 131, -33, 126]
    ],
    airKick: [
      [-9, 206, -14, 129, -42, 124], [-2, 210, -8, 130, -37, 125],
      [-18, 205, -26, 127, -69, 123], [-27, 189, -37, 119, -90, 115],
      [4, 212, -1, 129, -32, 124], [-6, 211, -11, 128, -42, 123]
    ],
    airActive: [
      [16, 196, -39, 119, -66, 115], [9, 186, -43, 114, -68, 110],
      [-13, 210, -51, 138, -84, 136], [-20, 206, -57, 135, -87, 134]
    ],
    carpetBridge: [
      [72, 221, 5, 130, -30, 119], [77, 137, 0, 89, -19, 75],
      [38, 233, 2, 156, -25, 140], [28, 222, -25, 145, -53, 131]
    ],
    defense: [
      [28, 219, 22, 130, -11, 125], [25, 214, 19, 127, -14, 122],
      [15, 220, 9, 130, -25, 125], [34, 170, 28, 101, -6, 97],
      [36, 175, 30, 103, -4, 99], [31, 174, 25, 103, -9, 99]
    ],
    hurt: [
      [7, 217, 1, 129, -34, 124], [0, 215, -7, 128, -44, 123],
      [15, 217, 9, 129, -25, 124], [38, 214, 32, 127, -2, 122],
      [39, 200, 33, 119, 0, 114], [16, 217, 10, 129, -25, 124]
    ],
    fall: [
      [-52, 235, -8, 162, -30, 157], [-16, 150, 10, 67, -7, 55],
      [-14, 175, 13, 93, -1, 77], [-32, 115, 12, 48, -3, 28],
      [-53, 71, 8, 32, -7, 23], [-82, 47, 26, 31, 20, 21]
    ],
    wake: [
      [-68, 72, 16, 24, 0, 16], [-27, 112, 11, 44, -1, 36],
      [10, 136, 11, 38, 2, 35], [56, 174, 13, 79, -1, 74],
      [72, 171, 21, 86, 8, 84], [66, 180, 30, 94, 16, 91]
    ],
    release: [
      [18, 211, 11, 126, -28, 121], [15, 207, 7, 124, -34, 119],
      [22, 206, 14, 124, -31, 119], null,
      [23, 217, 16, 128, -21, 123], [28, 215, 21, 128, -17, 123]
    ],
    ceremony: [
      [15, 215, 9, 128, -22, 122], [19, 215, 14, 127, -18, 122],
      [19, 216, 13, 128, -19, 122], [18, 217, 12, 129, -21, 124],
      [19, 218, 13, 129, -20, 123], [19, 218, 13, 129, -21, 123]
    ],
    relay: [
      [-6,212,11,128,54,116], [8,187,11,102,21,91],
      [47,161,11,68,-10,64], [39,151,11,65,-9,63]
    ],
    signal: [
      [23,222,8,135,-24,128], [57,205,11,120,-11,118],
      [34,168,8,78,-15,78], [37,143,13,65,-9,62],
      [35,141,11,64,-10,61], [34,150,12,64,-8,62]
    ],
    grenade: [
      [43, 235, 24, 144, -2, 148], [44, 235, 21, 147, -9, 150],
      [-4, 233, 13, 141, 48, 139], [-74, 222, 7, 153, 56, 145],
      [-16, 232, 17, 150, 51, 144], [34, 230, 21, 140, -10, 133]
    ],
    afterburner: [
      [56, 167, -7, 87, -29, 87], [22, 160, -40, 83, -72, 87],
      [-4, 126, -58, 59, -108, 58], [-8, 123, -83, 53, -137, 57],
      [4, 140, -53, 64, -102, 65], [48, 151, 0, 75, -38, 73]
    ],
    rocket: [
      [26, 222, 20, 135, -9, 130], [25, 185, 6, 104, -28, 95],
      [24, 231, 6, 144, -15, 132], [5, 237, -5, 151, -23, 139],
      [10, 224, -5, 129, -20, 117], [11, 224, -14, 138, -31, 126]
    ],
    carpet: [
      [47, 188, 6, 112, -22, 107], [36, 171, -15, 85, -46, 84],
      [58, 232, 5, 144, -21, 134], [76, 88.6, 11, 47.6, -23, 48.6],
      [68, 86.2, 9, 48.2, -24, 46.2], [52, 245, 0, 156, -32, 149]
    ]
  };

  function idle(f) {
    const beat = f.t % 54;
    if (f.mt >= 100) return checkCuff(beat);
    if (f.mt >= 75 && beat >= 14 && beat < 31) return cel('idle', beat < 21 ? 4 : 5);
    if (f.mt >= 50 && beat >= 21 && beat < 33) return cel('idle', 4);
    return breathe(beat);
  }

  const fallPoseSpeed = 7;

  function leap(f, rocket) {
    if (rocket && f.vy < -4) return cel('rocket', f.t < 4 ? 6 : 5);
    if (!sim.airborne(f) || f.t < 3 && !rocket) return cel('jump', f.t ? 2 : 1);
    if (f.vy < -8) return cel('jump', 3);
    if (f.vy < fallPoseSpeed) return cel('jump', 4);
    return cel('jump', 5);
  }

  function fall(f, motion) {
    const face = motion.fallFace ?? 1;
    if (!sim.airborne(f)) return cel('fall', face * (f.st === 'down' && f.t < 5 ? 5 : 6));
    if (sim.rebounding(f)) return cel('fall', face * (f.vy <= 0 ? 4 : 5));
    return cel('fall', face * (f.t < 2 ? 1 : f.t < 6 ? 2 : f.vy < 2 ? 3 : 4));
  }

  function plant(p, t, motion, startReturn, endReturn) {
    const weight = Math.max(0, Math.min(1, (endReturn - t) / (endReturn - startReturn)));
    return cel(p.clip, p.number, p.dx - (motion.drive || 0) * weight, p.lift);
  }

  function attack(f, S, motion) {
    const t = f.mv === 'kick' ? cels.kickPoseTick(f) : f.t;
    if (f.mv === 'kir_sx' && t === 0) return S.sf >= 0 ? charge(36 - S.stop) : bomber(0);
    if (motion.entry && (t === 0 || t === 1 && sim.M[f.mv]?.air)) return motion.entry;
    switch (f.mv) {
      case 'jab': return jab(t);
      case 'jab2': return plant(cross(t), t, motion, 11, 19);
      case 'kick': return plant(kick(t), t, motion, 18, 25);
      case 'cp': return t < 2 && !motion.fromLow ? crouch(t) : lowPunch(t);
      case 'sweep': return t < 3 && !motion.fromLow ? crouch(t + 1) : sweep(t);
      case 'jp': {
        const reachTick = 31;
        if (t >= reachTick) return leap(f, motion.rocket);
        const p = airPunch(t);
        if (t <= 28 || !(f.vy > fallPoseSpeed)) return p;
        const ticksToReach = reachTick - t;
        const reachY = f.y + ticksToReach * (f.vy + sim.GRAV * (ticksToReach + 1) / 2);
        if (reachY >= sim.GY) return p;
        // Let the tucked torso meet the landing reach without an upward snap.
        const lift = (t - 28) * Math.min(6, (f.vy - fallPoseSpeed) / 2);
        return cel(p.clip, p.number, p.dx, p.lift + lift);
      }
      case 'jk': return t > 32 ? leap(f, motion.rocket) : airKick(t);
      case 'kir_sn': return grenade(t);
      case 'kir_sb':
        if (f.skill?.trigger && t < 35) return cel('signal', t - f.skill.trigger < 4 ? 5 : 6);
        return mission(t);
      case 'kir_ss': return slide(t);
      case 'kir_sd': return launch(t);
      case 'kir_sx': {
        if (t >= 29 && t < 77 && (t - 29) % 8 >= 4) return bombRelease;
        return bomber(t);
      }
      case 'dud': return dud(t);
    }
    return guard;
  }

  function settle(motion) {
    const phase = walking.phase(motion.travel);
    let start = steps.length - 1;
    while (start > 0 && steps[start][0] > phase) start--;
    const end = start <= 5 ? 0 : steps.length - 1;
    const direction = Math.sign(end - start);
    const elapsed = Math.max(0, motion.stalled - 1);
    const index = start + direction * Math.min(elapsed, Math.abs(end - start));
    const [, clip, number, at] = steps[index];
    const rest = Math.max(0, elapsed - Math.abs(end - start));
    const dx = at - phase;
    return sourcePose('walk-stop', cel(clip, number, dx - Math.sign(dx) * Math.min(Math.abs(dx), 3 * rest)));
  }

  function pose(f, S = {}, motion = {}) {
    if (f.st === 'atk') return attack(f, S, motion);
    switch (f.st) {
      case 'idle':
        if (S.phase === 'intro') return intro(S.pt);
        if (S.phase === 'ko' && S.rw === -1 && S.how === 'time' && S.pt >= 110) return checkCuff(S.pt - 110);
        if (motion.landing && f.t < 6) return land(f.t);
        if (motion.turn < 7) return turn(motion.turn);
        if (motion.fromLow && (f.in & sim.B.D)) return crouch(10);
        if (motion.fromLow && f.t < 5) return rise(f.t);
        if (motion.stalled > 0 && motion.stalled < 15) return settle(motion);
        return sourcePose('guard', idle(f));
      case 'walk':
        if (motion.turn < 7) return turn(motion.turn);
        if (motion.fromLow && f.t < 4) return rise(f.t + 1);
        return motion.stalled ? settle(motion) : sourcePose('walk', walking.walk(motion.travel ?? walkDistance(f)));
      case 'crouch': return crouch(motion.fromLow ? f.t + 5 : f.t);
      case 'dash': return dash(f.t);
      case 'backdash': return backdash(f.t);
      case 'jump': return sourcePose('jump', leap(f, motion.rocket));
      case 'block': return (f.cr ? lowBlock : block)(f.t);
      case 'hit': {
        const where = hitReaction(f, 161);
        return (where === 'escape' ? escape : where === 'body' ? bodyHit : headHit)(f.t);
      }
      case 'grabbed': return S.grab?.dir ? carried(f.t) : cel('release', S.grab?.until - S.frame > 3 ? 1 : 2);
      case 'airhit': case 'down': case 'ko': return fall(f, motion);
      case 'getup': {
        const p = getup(f.t);
        return f.t < 11 && motion.fallFace === -1 ? cel(p.clip, -p.number) : p;
      }
      case 'win': return victory(f.t);
    }
    return guard;
  }

  // A rejoin carries the state that selected the incoming pose. The peer
  // samples the same local drawings and never chooses an atlas key.
  const entries = ['idle', 'walk', 'crouch', 'dash', 'jump', 'jab', 'jab2', 'kick', 'cp', 'sweep',
    'jp', 'jk', 'kir_sn', 'kir_ss', 'kir_sd', 'kir_sx', 'dud'];
  const neutralEntries = 5;

  function entryState(m) {
    const key = entries.indexOf(m.state === 'atk' ? m.move : m.state);
    if (key < 0 || key >= neutralEntries && !m.tick) return null;
    const flags = Number(Boolean(m.fromLow)) | (Number(Boolean(m.landing)) << 1) |
      (Number(Boolean(m.rocket)) << 2) | (Number(Boolean(m.airborne)) << 3) | (Number(Boolean(m.down)) << 4) |
      (Number(m.blockedKick) << 5);
    return [key, m.tick, flags, m.travel, m.stalled, m.turn, m.drive ?? 0, m.meter, m.vy];
  }

  function entryPose(entry) {
    if (!Array.isArray(entry) || entry.length !== 9) return null;
    const [key, t, flags, travel, stalled, turnTick, drive, mt, vy] = entry;
    if (!cels.validTick(key, entries.length - 1) || !cels.validTick(t, sim.ROUND_FRAMES + 250) ||
        !cels.validTick(flags, 63) || !finiteWithin(travel, sim.W * 2) ||
        !cels.validTick(stalled, 15) || !cels.validTick(turnTick, 7) ||
        !validDrive(drive) || !finiteWithin(mt, 100) || mt < 0 || !finiteWithin(vy, 100)) return null;
    const action = entries[key];
    const isAttack = key >= neutralEntries;
    if (isAttack && (!t || t >= sim.M[action].dur)) return null;
    const from = { st: isAttack ? 'atk' : action, mv: isAttack ? action : null, t, mt, vy, hc: flags & 32 ? 2 : undefined,
      y: flags & 8 ? sim.GY - 1 : sim.GY, in: flags & 16 ? sim.B.D : 0 };
    const motion = { fromLow: !!(flags & 1), landing: !!(flags & 2), rocket: !!(flags & 4),
      travel, stalled, turn: turnTick, drive };
    return pose(from, {}, motion);
  }

  function finiteWithin(value, limit) {
    return Number.isFinite(value) && Math.abs(value) <= limit;
  }

  function validDrive(drive) {
    return finiteWithin(drive, 24) && drive >= 0;
  }

  function advance(actor, f, S, hint) {
    const m = actor.motion || (actor.motion = {});
    const sameRound = m.round === S.round;
    const changed = !sameRound || m.state !== f.st || m.move !== f.mv || f.t < m.tick;
    const fresh = changed || f.t !== m.tick;
    if (changed) {
      m.enteredFrom = f.st === 'atk' && sameRound && m.face === f.f ? entryState(m) : null;
      m.landing = sameRound && (m.state === 'jump' || sim.M[m.move]?.air) && !sim.airborne(f);
      m.fromLow = sameRound && (m.state === 'crouch' || m.lowBlock || sim.M[m.move]?.low ||
        m.fromLow && m.state === 'idle' && m.down);
      m.rocket = sameRound && (m.move === 'kir_sd' || m.rocket && sim.airborne(f));
      m.entry = entryPose(m.enteredFrom);
      m.drive = 0;
      if (f.st === 'airhit' || f.st === 'ko') m.fallFace = f.vx * f.f > 0 ? -1 : 1;
      else if (!sameRound) m.fallFace = 1;
    } else if (fresh && f.st === 'atk' && (f.mv === 'kick' || f.mv === 'jab2')) {
      const step = Math.max(0, walkDistance(f, m.x));
      m.drive += Math.min(step, Math.abs(m.vx) || (f.mv === 'kick' ? 3 : 4));
    }

    if (!sameRound) m.turn = 7;
    else if (m.face !== f.f) m.turn = m.landing ? 4 : 0;
    else if (fresh && m.turn < 7) m.turn++;

    if (!sameRound) {
      m.travel = f.st === 'walk' ? walkDistance(f) : 0;
      m.stalled = 0;
    } else if (fresh) {
      if (f.st === 'walk' && m.face === f.f) {
        const step = walkDistance(f, m.x);
        if (!changed && Math.abs(step) < .05) beginStop(m);
        else {
          m.travel = changed || m.stalled ? step : m.travel + step;
          m.stalled = 0;
        }
      } else if (f.st === 'idle' && (m.state === 'walk' || m.stalled)) beginStop(m);
      else m.travel = m.stalled = 0;
    }
    if (hint) applyHint(m, f, hint);
    m.round = S.round;
    m.frame = S.frame;
    m.walkStart = f.walkStart;
    m.state = f.st;
    m.move = f.mv;
    m.blockedKick = f.mv === 'kick' && f.hc === 2;
    m.lowBlock = f.st === 'block' && f.cr;
    m.tick = f.t;
    m.face = f.f;
    m.x = f.x;
    m.vx = f.vx;
    m.vy = f.vy;
    m.meter = f.mt;
    m.airborne = sim.airborne(f);
    m.down = !!(f.in & sim.B.D);

    const drawing = actor.pose = pose(f, S, m);
    m.remote = f.mv === 'kir_sb' && S.pr.some(p => S.f[p.o] === f && sim.canSignal(f, p));
    const [headX, headY, hipX, hipY] = marks(drawing);
    const pivotX = f.x + f.f * drawing.dx;
    const pivotY = f.y - drawing.lift;
    const side = f.f * Math.sign(drawing.number);
    actor.head.x = pivotX + side * headX;
    actor.head.y = pivotY - headY;
    actor.hip = { x: pivotX + side * hipX, y: pivotY - hipY };
    const seat = seatPoint(drawing, f.x, f.y, f.f);
    actor.butt.x = seat.x;
    actor.butt.y = seat.y;
    actor.buttDir = { x: drawing.clip === 'grenade' && drawing.number >= 3 && drawing.number <= 5 ? f.f : -side, y: 0 };
  }

  function beginStop(m) {
    m.stalled = Math.min(15, m.stalled + 1);
  }

  function footworkHint(m) {
    return { travel: m.travel, stalled: m.stalled, turn: m.turn, landing: !!m.landing, fromLow: !!m.fromLow };
  }

  function validFootwork(hint) {
    return finiteWithin(hint?.travel, sim.W * 2) && cels.validTick(hint.stalled, 15) && cels.validTick(hint.turn, 7);
  }

  // A skeletal host cannot send the drawing that carried a stop. Keep
  // local history only when the correction describes the same step.
  function restoreStep(actor, f, S, hint) {
    const m = actor.motion, start = f.walkStart;
    if (validFootwork(hint) || !sim.neutral(f) || !m || actor.ch !== f.ch ||
        m.round !== S.round || m.frame !== S.frame || m.state !== f.st || m.tick !== f.t ||
        m.face !== f.f || m.x !== f.x || m.vx !== f.vx || m.down !== !!(f.in & sim.B.D) ||
        m.walkStart?.x !== start?.x || m.walkStart?.t !== start?.t || m.walkStart?.back !== start?.back) return hint;
    return footworkHint(m);
  }

  function actionHint(m) {
    if (m.state === 'atk') {
      return { travel: 0, drive: m.drive, rocket: !!m.rocket, fromLow: !!m.fromLow,
        entry: m.tick === 0 || m.tick === 1 && sim.M[m.move]?.air ? m.enteredFrom : undefined };
    }
    if (m.state === 'jump') return { travel: 0, rocket: !!m.rocket, fromLow: !!m.fromLow, turn: m.turn };
    if (m.state === 'dash') return { travel: 0, turn: m.turn };
    if (['airhit', 'down', 'getup', 'ko'].includes(m.state)) {
      return { travel: 0, fallFace: m.fallFace };
    }
    return null;
  }

  function applyHint(m, f, hint) {
    if (sim.neutral(f) && validFootwork(hint)) {
      m.travel = hint.travel;
      m.turn = hint.turn;
      m.stalled = hint.stalled;
      m.landing = hint.landing === true;
      m.fromLow = hint.fromLow === true;
    } else if (f.st === 'atk' && validDrive(hint.drive)) {
      m.drive = hint.drive;
      m.rocket = hint.rocket === true;
      m.fromLow = hint.fromLow === true;
      if (f.t === 0 || f.t === 1 && sim.M[f.mv]?.air) {
        m.entry = entryPose(hint.entry);
        m.enteredFrom = m.entry ? hint.entry : null;
      }
    } else if (f.st === 'jump') {
      m.rocket = hint.rocket === true;
      m.fromLow = hint.fromLow === true;
    } else if (['airhit', 'down', 'getup', 'ko'].includes(f.st)) {
      if (hint.fallFace === -1 || hint.fallFace === 1) m.fallFace = hint.fallFace;
    }
    if ((f.st === 'jump' || f.st === 'dash') && cels.validTick(hint.turn, 7)) m.turn = hint.turn;
  }

  function marks(p) {
    return anchors[p.clip][Math.abs(p.number) - 1];
  }

  function seatPoint(p, x, y, face) {
    const [, , , , seatX, seatY] = marks(p);
    return { x: x + face * (p.dx + Math.sign(p.number) * seatX), y: y - p.lift - seatY };
  }

  function releaseOrigin(event) {
    const f = { st: 'atk', mv: event.mv, t: event.t };
    return seatPoint(pose(f), event.x, event.y, event.dir);
  }

  function palette(data) {
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (!data[i + 3] || g <= b + 12 || r <= g + 8) continue;
      const amber = r - g;
      const olive = (g - b) - .72 * amber;
      const amount = Math.max(0, Math.min(1, olive / 17, (57 - amber) / 15, (185 - r) / 28, (g - 29) / 24));
      data[i] -= 41 * amount;
      data[i + 1] += 4 * amount;
      data[i + 2] += 72 * amount;
    }
  }

  function thrustKey(t, start, end) {
    if (t - start < 2) return 0;
    if (t - start < 4) return 2;
    if (end - t < 4) return 8;
    return 4 + 2 * (Math.floor(t / 3) % 2);
  }

  function jet(ctx, actor, f) {
    if (f.st !== 'atk') return;
    const t = f.t, { x, y } = actor.butt, { art } = actor;
    if (f.mv === 'kir_sb' && t >= 14 && t < 16) {
      art.effect(ctx, 'jetFx', 10, x, y, -.54 * f.f, .58, -.65 * f.f);
    } else if (f.mv === 'kir_sn' && t >= 15 && t < 22) {
      const size = (22 - t) / 11;
      art.effect(ctx, 'jetFx', 10, x, y, -.44 * f.f, size, -size * f.f);
    } else if (f.mv === 'kir_ss' && t >= 7 && t < 28) {
      const size = Math.min(1, (t - 5) / 4, (28 - t) / 6);
      art.effect(ctx, 'jetFx', thrustKey(t, 7, 28), x, y, -.08 * f.f, size, size * f.f);
    } else if (f.mv === 'kir_sd' && t >= 9 && t < 18) {
      const size = Math.min(1, (t - 6) / 6, (19 - t) / 5);
      art.effect(ctx, 'jetFx', thrustKey(t, 9, 19), x, y, -Math.PI / 2, size);
    } else if (f.mv === 'kir_sx' && t >= 11 && t < 84) {
      const pitch = Math.max(0, Math.min(1, (t - 21) / 10, (84 - t) / 8));
      const angle = -Math.PI / 2 + pitch * (Math.PI / 2 + .13);
      const size = Math.min(1, (t - 8) / 7, (84 - t) / 9) * (1 - .3 * pitch);
      art.effect(ctx, 'jetFx', thrustKey(t, 11, 84), x, y, angle * f.f, size, size * f.f);
    }
  }

  // Distance behind and above the simulated drop, then pitch in radians.
  // A simultaneous hit skips the attached pose and starts on the free arc.
  const ejection = [
    [45, 26, 1.44],
    [46, 34, 1.32], [51, 40, .87], [50, 39, .40], [46, 34, .07],
    [40, 28, -.13], [33, 22, -.24], [26, 16, -.28], [19, 11, -.28],
    [13, 7, -.24], [8, 4, -.19], [4, 2, -.13], [2, 1, -.07], [1, 0, 0]
  ];
  // Match the lit bracer and the ring on the one controllable capsule.
  function reticle(ctx, x, y, radius, color, angle) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      ctx.moveTo(radius + 5, 0);
      ctx.lineTo(radius - 5, 0);
      ctx.moveTo(radius * Math.cos(.17), radius * Math.sin(.17));
      ctx.arc(0, 0, radius, .17, Math.PI / 2 - .17);
      ctx.rotate(Math.PI / 2);
    }
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#121039';
    ctx.stroke();
    ctx.lineWidth = 3;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.restore();
  }

  const bracer = {
    relay: { 2: [19, 129], 3: [32, 109], 4: [28, 96] },
    signal: { 4: [52, 99], 5: [49, 97], 6: [38, 99] }
  };
  function foreground(ctx, actor, f) {
    if (f.mv !== 'kir_sb') return;
    const { clip, number } = actor.pose;
    const pressed = clip === 'signal' && number === 5;
    if (!actor.motion.remote && !pressed) return;
    const [dx, height] = bracer[clip][number];
    const x = f.x + f.f * dx, y = f.y - height;
    const color = pressed ? '#fff14a' : '#56fcff';
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.fillStyle = '#fff';
    ctx.fillRect(x - 8, y - 2, 16, 4);
    reticle(ctx, x, y, 15 + 2 * Math.sin(f.t), color, f.t * .14);
    ctx.restore();
  }

  const projectiles = {
    capsule(ctx, p, art, owner) {
      const t = cels.projectileAge(p), warning = p.life <= sim.M.kir_sb.warning;
      const color = warning ? '#ffdf35' : sim.canSignal(owner, p) ? '#61ffff' : '#f6fff6';
      if (warning) {
        const r = sim.PK.capsule.radius;
        ctx.save();
        ctx.globalAlpha *= .18;
        ctx.fillStyle = '#ffb515';
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        reticle(ctx, p.x, p.y, r, color, t * .08);
      }
      drawGrenade(ctx, p, art, 1.08);
      reticle(ctx, p.x, p.y, warning ? 19 + p.life * 4 : 22, color, -t * .19);
    },
    nade(ctx, p, art) {
      drawGrenade(ctx, p, art, 1);
    },
    bomb(ctx, p, art, owner) {
      const age = cels.projectileAge(p);
      const key = 2 + Math.floor(age / 3) % 2;
      const face = owner?.f, arc = ejection[age - 1];
      if (!arc || (face !== 1 && face !== -1)) {
        art.effect(ctx, 'projectiles', key * 2, p.x, p.y, .09 * Math.sin(age * .7), 1);
        return;
      }
      if (age === 1 && owner.mv === 'kir_sx' && Number.isFinite(owner.x) && Number.isFinite(owner.y)) {
        const seat = seatPoint(bombRelease, owner.x, owner.y, face);
        art.effect(ctx, 'projectiles', key * 2, seat.x - 18 * face, seat.y, Math.PI / 2 * face, .78);
        return;
      }
      const [back, lift, angle] = arc;
      art.effect(ctx, 'projectiles', key * 2, p.x - back * face, p.y - lift, angle * face, 1);
    },
    boom(ctx, p, art) {
      const age = cels.projectileAge(p);
      const key = age < 7 ? 4 : 5;
      const size = Math.min(1, .63 + age * .055);
      ctx.save();
      ctx.globalAlpha *= Math.min(1, p.life / 11);
      art.effect(ctx, 'projectiles', key * 2, p.x, p.y + p.h / 2, 0, size);
      ctx.restore();
    }
  };

  function drawGrenade(ctx, p, art, size) {
    const key = Math.floor(cels.projectileAge(p) / 4) % 2;
    art.effect(ctx, 'projectiles', key * 2, p.x, p.y, Math.atan2(p.vy, p.vx), size);
  }

  cels.register('kir', frames, { pose, advance, releaseOrigin, footworkHint, actionHint, restoreStep, palette, jet, foreground, projectiles });
})();
