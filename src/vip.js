(function () {
  const { sim } = FF;
  const { cel, sourcePose, sheet, sequence, walkCycle, walkDistance, validTick, hitReaction } = FF.cels;
  const guard = cel('idle', 1);
  const breathe = sequence([
    [0, 'idle', 1], [8, 'breathPass', 2], [13, 'breath', 1], [20, 'breathPass', 1],
    [26, 'breath', 2], [33, 'breath', 3], [39, 'breathPass', 2], [45, 'breath', 4],
    [50, 'idle', 1]
  ]);
  const measuredBreath = sequence([
    [0, 'pressure', 1], [20, 'breathPass', 2], [25, 'pressure', 1], [49, 'breathPass', 1]
  ]);
  const containedPressure = sheet('pressure', [[0, 2], [8, 3], [14, 2], [22, 1], [29, 2]]);
  const jab = sequence([
    [0, 'idle', 1], [1, 'jab', 1], [2, 'jab', 2], [4, 'jab', 3],
    [8, 'jab', 4], [9, 'jab', 5], [11, 'jab', 6], [13, 'idle', 1]
  ]);
  const cross = sequence([
    [0, 'cross', 1], [2, 'cross', 2], [4, 'crossPass', 1], [6, 'cross', 3],
    [11, 'crossPass', 1], [13, 'crossPass', 2], [16, 'cross', 2], [19, 'idle', 1]
  ]);
  const crouch = sheet('crouch', [[0, 1], [3, 2], [6, 3]]);
  const rise = sequence([[0, 'crouch', 4, -4], [2, 'crouch', 1], [4, 'idle', 1]]);
  const lowPunch = sequence([
    [0, 'crouch', 2], [1, 'lowPunch', 1], [3, 'lowPunch', 2], [4, 'lowContact', 1],
    [8, 'lowPunch', 4], [11, 'lowPunch', 1], [13, 'crouch', 3]
  ]);
  const sweep = sequence([
    [0, 'crouch', 2], [2, 'sweep', 1], [5, 'sweepReach', 1], [8, 'sweepReach', 2],
    [13, 'sweepReach', 1], [17, 'sweep', 4], [22, 'crouch', 2], [26, 'crouch', 3]
  ]);
  const kick = sequence([
    [0, 'idle', 1], [1, 'kickLaunch', 1], [3, 'kick', 1], [4, 'kick', 2], [6, 'kick', 3],
    [8, 'kickContact', 1], [14, 'kick', 4], [16, 'kick', 2],
    [17, 'kickFold', 1], [19, 'kickDescent', 1], [20, 'kickLand', 1],
    [22, 'kickTransfer', 1], [25, 'idle', 1]
  ]);
  const groundDrag = .8;
  const stride = 64;
  const { walk, phase } = walkCycle(stride, [
    [0, 'idle', 1, 0], [6, 'walk', 1, 8], [12, 'walkSwing', 1, 15], [23, 'walk', 3, 26],
    [31, 'walkTransfer', 1, 34], [37, 'walkCatch', 1, 42], [46, 'walkSwing', 2, 53], [55, 'walk', 6, 64]
  ]);
  const pivot = sheet('turn', [[0, -1], [1, -2], [3, -3], [5, -4]]);
  const dash = sequence([
    [0, 'dash', 1], [2, 'dash', 2], [4, 'dash', 3], [7, 'dash', 4],
    [10, 'dash', 5], [12, 'dash', 6], [15, 'idle', 1]
  ]);
  const backdash = sequence([
    [0, 'crouch', 1], [2, 'jump', 2, 0, 14], [5, 'jump', 3, 0, 18],
    [8, 'jump', 5], [11, 'stop', 3], [14, 'stop', 2], [17, 'idle', 1]
  ]);
  const land = sequence([[0, 'jump', 5], [2, 'jump', 6], [5, 'idle', 1]]);
  const brakes = [[0, 'idle', 1], [16, 'stop', 3], [23, 'stop', 4], [37, 'stop', 2]];
  const highBlock = sequence([[0, 'block', 2], [4, 'block', 1], [8, 'block', 3], [13, 'idle', 1]]);
  const lowBlock = sequence([[0, 'block', 5], [4, 'block', 4], [8, 'block', 6], [12, 'crouch', 3]]);
  const highHit = sequence([[0, 'hurt', 1], [4, 'hurt', 2], [9, 'hurt', 6], [14, 'idle', 1]]);
  const bodyHit = sequence([[0, 'hurt', 3], [6, 'hurt', 6], [13, 'idle', 1]]);
  const lowHit = sequence([[0, 'hurt', 4], [7, 'crouch', 2], [13, 'crouch', 3]]);
  const escape = sequence([[0, 'grabbed', 3], [5, 'grabbed', 4], [9, 'idle', 1]]);
  const carried = sequence([
    [0, 'grabbed', 1], [3, 'grabbed', 2], [6, 'hurt', 5, 0, 22], [9, 'fall', -1, 0, 44],
    [12, 'tumble', -1, 0, 67], [15, 'tumble', 1, 0, 58], [18, 'tumble', 2, 0, 49],
    [21, 'tumble', 3, 0, 28], [24, 'tumble', 4]
  ]);
  const switchHeel = sequence([
    [0, 'idle', 1], [1, 'crouch', 2], [2, 'vault', 1], [4, 'vault', 2],
    [5, 'spring', 1], [7, 'spring', 2], [9, 'spring', 3], [10, 'spring', 4],
    [11, 'vault', 4], [12, 'vault', 5], [14, 'twist', 1], [15, 'twist', 2],
    [17, 'vault', 6], [18, 'twist', -3], [20, 'twist', -4], [22, 'twist', -5],
    [24, 'twist', -6], [27, 'heel', 1], [30, 'heel', 2], [34, 'heel', 6],
    [38, 'whip', 4], [41, 'whip', 1], [43, 'whip', 2], [44, 'heel', 4],
    [46, 'whip', 3], [49, 'whip', 4], [52, 'heel', 6], [55, 'crouch', 3],
    [58, 'crouch', 4], [61, 'idle', 1]
  ]);
  const fold = sequence([
    [34, 'heel', 6], [39, 'heel', 2], [44, 'heel', 6], [48, 'crouch', 3],
    [52, 'crouch', 4], [57, 'breath', 4], [60, 'idle', 1]
  ]);
  const getup = sequence([[0, 'fall', 4], [5, 'fall', 5], [10, 'fall', 6], [15, 'crouch', 4]]);
  const reverseGetup = sequence([
    [0, 'fall', -4], [3, 'riseTurn', -1], [6, 'risePivot', 1],
    [9, 'riseTurn', 2], [12, 'riseTurn', 3], [15, 'crouch', 4]
  ]);
  const poot = sequence([
    [0, 'idle', 1], [2, 'poot', 1], [5, 'poot', 2], [9, 'pootSide', 1],
    [15, 'poot', 4], [19, 'pootSide', 2], [25, 'poot', 2], [30, 'poot', 6], [35, 'idle', 1]
  ]);
  const jetFlight = sequence([
    [0, 'idle', 1], [2, 'jetKick', 1], [6, 'jetKick', 2], [8, 'jetKick', 3],
    [15, 'jetKick', 4], [25, 'jetKick', 5], [191, 'jetKick', 6], [194, 'jump', 6],
    [197, 'idle', 1]
  ]);
  const spin = sheet('cyclone', [[0, 2], [2, 3], [4, 4], [6, 5], [8, -3]]);
  const spinLanding = sequence([[189, 'cyclone', 6], [193, 'crouch', 4], [197, 'idle', 1]]);
  const entrance = sequence([[0, 'entrance', 1], [29, 'entrance', 2], [52, 'entrance', 3], [72, 'idle', 1]]);
  const victory = sheet('entrance', [[0, 4], [22, 5], [45, 6]]);
  const dud = sequence([
    [0, 'idle', 1], [3, 'temper', 3], [7, 'temper', 4], [12, 'temper', 5], [19, 'idle', 1]
  ]);

  // The first hit is the simulated catch. The authored reprises begin two
  // ticks after each reveal, with the last hit releasing from her rear.
  const ambushHits = [
    [27, 'ambushCombo', 2, 100, 0, [94, 125]],
    [33, 'ambushCombo', 4, 117, 0, [111, 160]],
    [39, 'ambushCombo', 3, 92, 0, [82, 82]],
    [45, 'ambushCombo', 5, 113, 10, [109, 125]],
    [51, 'ambushCombo', 2, 100, 0, [94, 125]],
    [57, 'ambushCombo', 4, 117, 0, [111, 160]],
    [63, 'ambushEnd', 2, 86, 0, [77, 103]]
  ];

  // Head, hip and seat coordinates relative to the registered root.
  const marks = {
    spring: [
      [72,84,20,76,0,68], [71,89,22,94,3,94],
      [18,82,21,148,3,147], [9,89,18,138,-3,153]
    ],
    vault: [
      [76,105,3,84,-15,82], [65,90,-3,91,-22,88], null,
      [30,88,40,146,35,151], [8,94,20,142,12,147], [6,23,9,81,2,93]
    ],
    twist: [
      [-23,78,12,141,26,148], [-34,55,7,94,4,107], [-4,46,51,22,58,14],
      [-31,22,15,59,24,61], [-62,54,17,89,24,101], [-72,87,17,126,37,130]
    ],
    heel: [
      [42,95,-7,108,-25,117], [55,92,-4,74,-20,73], null,
      [45,131,16,80,-9,80], null, [50,102,1,64,-18,64]
    ],
    whip: [
      [45,118,-2,68,-17,68], [28,127,4,69,-15,68],
      [40,121,6,66,-17,73], [43,123,-1,70,-17,68]
    ],
    idle: [[13, 187, -4, 98, -34, 97]],
    breath: [
      [15, 191, -5, 99, -38, 98], [13, 184, -6, 96, -38, 96],
      [15, 185, -5, 97, -39, 96], [14, 188, -5, 98, -38, 97]
    ],
    breathPass: [[13, 188, -5, 99, -37, 96], [13, 188, -5, 99, -37, 96]],
    jab: [
      [0, 181, -9, 96, -37, 95], [23, 179, -1, 96, -42, 94],
      [38, 170, -6, 99, -41, 97], [38, 175, -6, 99, -42, 96],
      [33, 175, -2, 95, -43, 92],
      [11, 183, -5, 96, -35, 93]
    ],
    cross: [
      [14, 191, -2, 100, -39, 97], [18, 193, 1, 101, -33, 98],
      [48, 188, -4, 100, -40, 98]
    ],
    crossPass: [[54, 191, 13, 101, -29, 98], [48, 191, 13, 101, -29, 98]],
    crouch: [
      [29, 184, -4, 91, -34, 88], [30, 142, -5, 62, -40, 63],
      [26, 117, -5, 57, -38, 57], [27, 161, -4, 74, -40, 68]
    ],
    lowPunch: [
      [34, 121, 0, 57, -42, 56], [37, 124, 3, 57, -39, 56],
      null, [38, 122, 1, 55, -43, 54]
    ],
    lowContact: [[38, 112, 2, 52, -40, 51]],
    sweep: [
      [37, 114, 3, 54, -34, 53], null, null, [42, 107, 2, 52, -38, 51]
    ],
    sweepReach: [[37, 123, 2, 53, -36, 51], [40, 122, 7, 53, -34, 51]],
    kick: [
      [-23, 192, -23, 103, -48, 101], [-39, 213, -6, 127, -32, 121], [-44, 216, -4, 133, -36, 129],
      [-44, 218, -13, 132, -35, 128]
    ],
    kickLaunch: [[12, 188, -8, 98, -39, 97]],
    kickContact: [[-43, 223, -11, 146, -44, 142]],
    kickFold: [[-7, 202, -11, 116, -49, 108]],
    kickDescent: [[7, 197, -5, 109, -43, 103]],
    kickLand: [[11, 167, -5, 93, -37, 86]],
    kickTransfer: [[-3, 180, -18, 95, -47, 88]],
    walk: [
      [20, 188, -7, 100, -41, 97], null,
      [17, 188, -10, 101, -44, 97], null,
      null, [18, 188, -9, 100, -45, 96]
    ],
    walkSwing: [[14, 189, -11, 102, -43, 99], [12, 190, -10, 102, -43, 99]],
    walkTransfer: [[15, 178, -10, 93, -48, 89]],
    walkCatch: [[15, 186, -12, 94, -46, 91]],
    stop: [
      null, [31, 170, 3, 96, -29, 92], [16, 181, -4, 91, -35, 90], [26, 188, 2, 95, -32, 93]
    ],
    turn: [
      [12, 184, -11, 102, -39, 96], [1, 170, 0, 83, 0, 92],
      [-22, 191, 3, 102, 28, 96], [-26, 186, 5, 100, 32, 95]
    ],
    jump: [
      [41, 157, 1, 83, -33, 80], [41, 158, -3, 88, -39, 83],
      [42, 143, -4, 74, -47, 75], [43, 166, -12, 109, -58, 103],
      [45, 171, -13, 110, -47, 104], [30, 166, -10, 90, -44, 86]
    ],
    airAttack: [
      [15, 203, -42, 132, -66, 127], [39, 220, 20, 139, -6, 146],
      null, [43, 176, 1, 105, -43, 102]
    ],
    airFold: [[37, 151, -8, 91, -40, 87]],
    airFollow: [
      [14, 145, -42, 87, -64, 83], [20, 145, -39, 86, -63, 83],
      [30, 150, -28, 89, -53, 85], [34, 148, -22, 87, -45, 86]
    ],
    dash: [
      [71, 179, 36, 101, -4, 92], [59, 165, 22, 94, -25, 89],
      [65, 130, 10, 87, -34, 82], [59, 173, 15, 101, -24, 97],
      [45, 175, -1, 100, -33, 93], [35, 180, -4, 102, -37, 96]
    ],
    block: [
      [9, 180, -4, 101, -35, 97], [4, 182, -8, 99, -38, 93], [10, 185, -4, 100, -35, 96],
      [14, 130, -4, 59, -41, 56], [10, 129, -6, 60, -41, 57], [15, 133, -6, 60, -41, 57]
    ],
    hurt: [
      [-27, 200, -13, 102, -40, 97], [9, 202, -9, 102, -39, 98],
      [52, 133, -5, 95, -40, 91], [39, 111, -9, 59, -42, 56],
      [-22, 171, 13, 87, -32, 81], [44, 162, -7, 100, -43, 95]
    ],
    fall: [
      [-51, 133, 2, 65, -33, 57], [-69, 72, 0, 28, -25, 22],
      [-75, 47, 4, 31, -31, 24], [5, 67, 6, 28, -31, 20],
      [16, 112, -3, 58, -38, 48], [12, 138, -2, 75, -40, 68]
    ],
    tumble: [
      [-53, 130, -3, 70, -11, 55], [-58, 110, 0, 60, -11, 47],
      [-64, 84, 1, 43, -7, 31], [-71, 63, -5, 32, -7, 17]
    ],
    riseTurn: [[9, 103, -25, 49, -45, 45], [17, 127, -16, 56, -45, 50], [32, 142, -7, 69, -40, 60]],
    risePivot: [[-1, 113, -3, 47, -25, 40]],
    grabbed: [
      [24, 184, -6, 99, -37, 95], [16, 178, -15, 91, -44, 89],
      [25, 182, -5, 95, -41, 91], [17, 182, -6, 96, -38, 93]
    ],
    poot: [
      [14, 187, -4, 98, -36, 96], [16, 183, -9, 102, -33, 106], null,
      [21, 185, -5, 109, -17, 116], null, [16, 187, -5, 98, -36, 96]
    ],
    pootSide: [[-17, 190, 18, 117, 52, 129], [-13, 185, 23, 116, 54, 129]],
    jetKick: [
      [28, 182, -7, 107, -39, 102], [18, 159, -22, 97, -50, 96],
      [13, 143, -26, 87, -53, 85], [15, 140, -23, 85, -53, 83],
      [26, 153, -6, 99, -41, 94], [19, 142, 0, 73, -40, 71]
    ],
    cyclone: [
      [15, 184, -6, 98, -34, 96], [18, 203, 14, 141, -8, 131],
      [8, 203, 16, 138, 10, 143], [-1, 204, 0, 134, 0, 136],
      [-19, 203, 2, 134, 26, 136], [15, 169, -8, 89, -42, 84]
    ],
    ambushEntry: [
      [14, 177, -10, 96, -42, 92], [31, 155, 3, 87, -31, 83],
      [47, 134, 5, 76, -28, 73], [60, 132, 14, 81, -25, 75],
      [48, 161, -2, 95, -33, 87], [23, 172, -4, 92, -36, 90]
    ],
    ambushEnd: [
      [47, 172, 5, 89, -34, 88], [-16, 181, 12, 108, 41, 103],
      [-12, 185, 16, 107, 40, 102], [17, 184, -5, 95, -34, 93]
    ],
    ambushCombo: [
      [31, 164, -6, 87, -42, 85], [28, 155, -4, 90, -42, 88],
      [32, 162, -3, 92, -38, 90], [-30, 186, -8, 110, -37, 105],
      [40, 146, -2, 81, -43, 79], [22, 167, -7, 91, -42, 87]
    ],
    entrance: [
      [10, 227, -5, 120, -34, 117], [13, 226, -6, 121, -33, 118],
      [14, 187, -4, 101, -37, 97], [1, 227, -6, 119, -35, 116],
      [8, 232, -6, 120, -36, 117], [8, 228, -6, 120, -36, 116]
    ],
    temper: [
      [15, 189, -5, 99, -36, 94], [15, 189, -5, 99, -36, 94],
      [16, 185, -4, 98, -36, 95], [13, 184, -4, 96, -36, 93],
      [14, 187, -4, 98, -36, 94], [11, 186, -2, 97, -34, 93]
    ],
    pressure: [[17, 186, -5, 98, -36, 94], [20, 184, -4, 98, -36, 93], [23, 177, -3, 96, -35, 91]]
  };

  function authoredAdvance(f, motion) {
    const [pushAt, speed] = sim.M[f.mv].vel[0];
    const steps = Math.max(0, f.t - pushAt);
    const room = f.f > 0 ? f.x - sim.XL : sim.XR - f.x;
    if (motion?.attackTravel === undefined) {
      const elapsed = speed * (1 - groundDrag ** steps) / (1 - groundDrag);
      return Math.min(room, elapsed);
    }
    if (!steps || f.t <= motion.tick) return Math.min(room, motion.attackTravel);
    // The move drives at most one decaying step on this tick. Whole-body
    // displacement from push boxes or a blocked strike still moves the plant.
    const moved = Math.max(0, (f.x - motion.x) * f.f);
    const driven = motion.tick === pushAt ? speed : Math.max(0, motion.vx * f.f);
    const step = Math.min(moved, driven, speed * groundDrag ** (steps - 1));
    return Math.min(room, motion.attackTravel + step);
  }

  function jumpPose(f) {
    if (f.t === 0 || f.t === 1 && f.y === sim.GY) return cel('jump', 1);
    if (f.vy > 10) return cel('jump', 5, 0, 4);
    if (f.vy > 2) return cel('jump', 4);
    return cel('jump', f.vy < -8 ? 2 : 3);
  }

  function paintedHipHeight(pose) {
    const { rect, density } = FF.cels.get('vip').drawing(pose);
    const [, , , height, , pivotY] = rect;
    return marks[pose.clip][pose.number - 1][3] + pivotY - height / density + pose.lift;
  }

  function alignAirFold(folded, from, to, progress) {
    const start = paintedHipHeight(from), finish = paintedHipHeight(to);
    const height = start + (finish - start) * progress;
    return cel(folded.clip, folded.number, folded.dx, folded.lift + height - paintedHipHeight(folded));
  }

  function airStartupFold(f, folded, firstActive) {
    const remaining = firstActive - 1 - f.t;
    if (f.t < 1 || remaining <= 0 || !Number.isFinite(f.y) || !Number.isFinite(f.vy)) return folded;
    // Air normals keep jump gravity. Rewind to the displayed jump key without
    // needing the previous actor, then settle the fold before the active cel.
    const vy = f.vy - f.t * sim.GRAV;
    const startY = f.y - f.t * (f.vy - (f.t - 1) * sim.GRAV / 2);
    const y = Math.abs(startY - sim.GY) < .001 ? sim.GY : startY;
    const incoming = sourcePose('jump', jumpPose({ t: 1, y, vy }));
    return alignAirFold(folded, incoming, folded, (f.t - 1) / (firstActive - 2));
  }

  function airRecoveryFold(f, folded, follow, lastActive, firstDescent) {
    if (!Number.isFinite(f.y) || !Number.isFinite(f.vy)) return folded;
    let { t, y, vy } = f;
    // Preview the normal exit, which may be cut short by touchdown.
    while (t < firstDescent && (y < sim.GY || vy <= 0)) {
      vy += sim.GRAV;
      y += vy;
      t++;
    }
    const outgoing = y >= sim.GY && vy > 0 ? land(0) : jumpPose({ t, y, vy });
    return alignAirFold(folded, follow, outgoing, (f.t - lastActive) / (t - lastActive));
  }

  function wakeDirection(f, state) {
    const other = state.f?.find(o => o !== f);
    return other ? Math.sign(other.x - f.x) * f.f || 1 : 1;
  }

  function ambushBeatIndex(tick) {
    return Math.max(0, Math.min(ambushHits.length - 1, Math.floor((tick - 27) / 6)));
  }

  function ambushBeat(f, other, tick, impact = false, launch = 0) {
    const beat = ambushBeatIndex(tick);
    const [start, clip, n, reach, leap, contact] = ambushHits[beat];
    const offset = tick - start;
    const final = beat === ambushHits.length - 1;
    let side = launch ? -launch : Math.sign(f.x - other.x) || -f.f;
    if (!final && beat % 2) side = -side;
    if (!final && (other.x + side * reach < sim.XL || other.x + side * reach > sim.XR)) side = -side;
    const x = Math.max(sim.XL, Math.min(sim.XR, other.x + side * reach));
    const y = Math.min(sim.GY, other.y - leap);
    const drawing = final
      ? cel('ambushEnd', offset < 2 ? 1 : offset < 3 ? 2 : 3)
      : offset < 2 ? cel('ambushCombo', 1) : offset < 4 ? cel(clip, n) : cel('ambushCombo', 6);
    const face = -side;
    const view = { x, y, face, hidden: !final && offset === 5 };
    if (impact) {
      const [across, high] = contact;
      view.impact = { x: x + across * face, y: y - high, dir: face };
    }
    return { drawing, view };
  }

  function ambushReactionTick(f, state, other) {
    const hurt = other?.st === 'hit' || other?.st === 'airhit' || other?.st === 'ko';
    // A follow-up strikes after slot one updates and before slot two updates.
    return hurt && Number.isSafeInteger(other.t) && other.t >= 0
      ? f.t - other.t + (state.f[0] === f ? 1 : 0) : -1;
  }

  function ambush(f, state, confirmed) {
    const other = state.f?.find(o => o !== f);
    const actual = { x: f.x, y: f.y, face: f.f, hidden: false };
    if (!validTick(f.t, sim.M.vip_sx.dur)) return { drawing: guard, view: actual };
    const brake = tick => ({ drawing: f.t >= tick ? guard : cel('ambushEntry', 6), view: actual });
    const hurt = other?.st === 'hit' || other?.st === 'airhit' || other?.st === 'ko';
    const armor = confirmed === undefined ? legacyArmorContact(f, state, other) : -1;
    const catchHeld = confirmed?.tick === f.t || armor === f.t ||
      other?.t === 0 && (f.hc === 1 && hurt || f.hc === 2 && other.st === 'block');
    const inferred = ambushReactionTick(f, state, other);
    const hitAt = confirmed === undefined ? Math.max(inferred, armor) : confirmed?.tick ?? -1;
    const finished = hitAt === 65;
    const launch = finished ? confirmed?.dir ?? Math.sign(other.vx) : 0;
    if (f.t < 25) {
      if (!catchHeld && (state.phase !== 'fight' || other?.st === 'ko' && f.hc === 1)) return brake(43);
      const drawing = cel('ambushEntry',
        catchHeld ? 5 : f.t > 10 ? 4 : f.t >= 7 ? 3 : f.t >= 4 || state.sf >= 0 && state.stop < 15 ? 2 : 1);
      return { drawing, view: { ...actual, hidden: f.t >= 11 && !catchHeld } };
    }
    if (other?.st === 'ko' && f.hc === 1 && !catchHeld && hitAt !== f.t && !(finished && f.t === 66)) {
      if (hitAt < 29 || hitAt > 65 || (hitAt - 29) % 6) return brake(43);
      const from = ambushBeat(f, other, hitAt, false, launch).view;
      const age = f.t - hitAt;
      const blend = Math.min(1, age / 8);
      return {
        drawing: age >= 18 ? guard : cel('ambushEnd', 4),
        view: {
          x: from.x + (f.x - from.x) * blend,
          y: from.y + (f.y - from.y) * blend,
          face: blend < 1 ? from.face : f.f,
          hidden: blend < 1 && Math.abs(from.x - f.x) > 115
        }
      };
    }
    if (f.hc !== 1 || !other) return brake(78);
    const killing = other.st === 'ko' && hitAt === f.t;
    if (!finished && !killing && (state.phase !== 'fight' || sim.protectedTicks(other) > 0 || other.st === 'win')) {
      return brake(43);
    }
    if (f.t < 67) {
      const contact = ambushHits[ambushBeatIndex(f.t)][0] + 2;
      if (f.t >= contact && hitAt !== contact) return brake(43);
      return ambushBeat(f, other, f.t, f.t === contact && hitAt === contact, launch);
    }
    if (!finished) return brake(43);
    const last = ambushBeat(f, other, 65, false, launch).view;
    const drawing = f.t >= 80 ? guard : cel('ambushEnd', 4);
    if (f.t < 72) {
      const blend = (f.t - 66) / 6;
      return {
        drawing,
        view: {
          x: last.x + (f.x - last.x) * blend,
          y: last.y + (f.y - last.y) * blend,
          face: last.face,
          hidden: Math.abs(last.x - f.x) > 80
        }
      };
    }
    return { drawing, view: actual };
  }

  function ambushContactTick(t) {
    return validTick(t, 22) && t >= 10 || validTick(t, 65) && t >= 29 && (t - 29) % 6 === 0;
  }

  function legacyArmorContact(f, state, other) {
    const armor = other?.st === 'atk' && sim.M[other.mv]?.armor;
    if (!armor || f.hc !== 1 || state.phase !== 'fight' || state.sf >= 0 ||
        sim.protectedTicks(other) !== 0 || !validTick(f.t, sim.M.vip_sx.dur) ||
        !Number.isSafeInteger(other.t)) return -1;
    const opening = f.t <= 22;
    const tick = opening ? f.t : ambushHits[ambushBeatIndex(f.t)][0] + 2;
    const age = f.t - tick;
    const hold = opening ? 6 : tick === 65 ? 14 : 3;
    if (!ambushContactTick(tick) || age < 0 || !validTick(state.stop, hold)) return -1;
    // The final frozen frame has stop == 0. An older host omits the hit
    // tick, but we can still see when the dash first reached a stationary
    // defender. Once the previous position also reached, stay concealed.
    if (opening && !state.stop && tick > sim.M.vip_sx.hit[0].a[0]) {
      if (other.vx || sim.airborne(other)) return -1;
      const [left, , width] = sim.hitBox(f, sim.M.vip_sx.hit[0]);
      const edge = f.f > 0 ? left + width : left;
      const overlap = sim.hurt(other)[2] / 2 - (other.x - edge) * f.f;
      if (!(overlap > 0 && overlap <= f.vx * f.f)) return -1;
    }
    const armorTick = other.t - age - (!opening && state.f[0] === f ? 1 : 0);
    return Number.isInteger(armorTick) && armorTick >= armor[0] && armorTick <= armor[1] ? tick : -1;
  }

  function ambushContact(f, state, hint, prior) {
    if (f.hc !== 1) return null;
    const slot = state.f?.indexOf(f);
    if (ambushContactTick(f.t) && (slot === 0 || slot === 1)) {
      const hit = state.ev?.find(e => e.k === 'hit' && e.sup && e.v === 1 - slot);
      if (hit) return { tick: f.t, dir: hit.dir };
    }
    const saved = hint?.ambushContact;
    if (saved && ambushContactTick(saved.tick) && saved.tick <= f.t && (saved.dir === 1 || saved.dir === -1)) {
      const other = state.f?.[1 - slot];
      const reaction = ambushReactionTick(f, state, other) === saved.tick;
      const denied = !other || other.st === 'win' || !reaction &&
        (sim.protectedTicks(other) > 0 || state.phase !== 'fight' && state.how === 'time');
      const launch = reaction && saved.tick === 65 ? Math.sign(other.vx) : 0;
      if (!denied && (!launch || saved.dir === launch) && saved.tick >= legacyArmorContact(f, state, other)) {
        return { tick: saved.tick, dir: saved.dir };
      }
    }
    return prior;
  }

  function stopStep(travel, stopped) {
    const d = phase(travel);
    if (stopped < 2) return sourcePose('walk-stop', walk(travel));
    const onRear = d < 37;
    const span = onRear ? d : stride - d;
    if (d >= 37 && d < 46) {
      const transferShift = span - brakes[1][0] - 2;
      if (stopped < 4) return sourcePose('walk-stop', cel('stop', 3, transferShift));
      return sourcePose('walk-stop', cel('idle', 1, transferShift * Math.min(1, (10 - stopped) / 4)));
    }
    const start = brakes.reduce((best, p) =>
      Math.abs(p[0] - span) < Math.abs(best[0] - span) ? p : best);
    const [width] = start;
    const error = (width - span) / 2;
    const narrower = Math.max(0, brakes.indexOf(start) - Math.floor((stopped - 2) / 2));
    const [remaining, clip, key] = brakes[narrower];
    const rearContact = onRear && d < 31 && clip === 'stop' && key === 4 ? 2 : 0;
    const shift = onRear ? error - remaining - rearContact : -error;
    return sourcePose('walk-stop', cel(clip, key, stopped < 8 ? shift : shift * (10 - stopped) / 2));
  }

  function walkFromSnapshot(f) {
    const start = f.walkStart;
    const pushing = f.x === sim.XL && f.vx < 0 || f.x === sim.XR && f.vx > 0;
    if (!validTick(start?.t, f.t) || !Number.isFinite(start.x) || start.x < sim.XL || start.x > sim.XR) {
      return { travel: walkDistance(f), stopped: 0 };
    }
    const travel = walkDistance(f, start.x);
    if (!pushing) return { travel, stopped: 0 };
    // The sim may keep the approach origin while the input pushes at the wall.
    const approach = Math.ceil(Math.abs(travel / f.vx) - 1e-6);
    const stopped = Math.max(0, Math.min(10, f.t - start.t - approach));
    return { travel: stopped === 10 ? 0 : travel, stopped };
  }

  function pose(f, state, motion) {
    if (f.st === 'atk') {
      if (f.t === 0 && motion?.entry) return motion.entry;
      if (f.mv === 'jab') return f.t === 1 && motion?.jabPlant ? motion.jabPlant : jab(f.t);
      if (f.mv === 'kick' || f.mv === 'jab2') {
        const standingKick = f.mv === 'kick', plant = standingKick ? 22 : 16;
        const t = standingKick ? FF.cels.kickPoseTick(f) : f.t;
        const p = (standingKick ? kick : cross)(t);
        if (t >= plant || !Number.isFinite(f.x) || !f.f) return p;
        const hold = standingKick || t < 14 ? 1 : (16 - t) / 3;
        return cel(p.clip, p.number, -hold * (motion?.attackTravel ?? authoredAdvance(f)));
      }
      if (f.mv === 'cp') return lowPunch(f.t);
      if (f.mv === 'sweep') return sweep(f.t);
      if (f.mv === 'vip_sn') return poot(f.t);
      if (f.mv === 'vip_sb') return f.skill?.miss && f.t >= 34 ? fold(f.t) : switchHeel(f.t);
      if (f.mv === 'vip_ss') return jetFlight(f.t);
      if (f.mv === 'vip_sd') {
        if (f.t >= 189) return spinLanding(f.t);
        return f.t < 6 ? cel('cyclone', 1) : spin((f.t - 6) % 10);
      }
      if (f.mv === 'vip_sx') return ambush(f, state).drawing;
      if (f.mv === 'dud') return dud(f.t);
      if (f.mv === 'jp' || f.mv === 'jk') {
        const kicking = f.mv === 'jk';
        const folded = cel(kicking ? 'airAttack' : 'airFold', kicking ? 4 : 1);
        const firstActive = kicking ? 6 : 5, lastActive = kicking ? 24 : 22;
        const firstDescent = kicking ? 31 : 29;
        if (f.t < firstActive) return airStartupFold(f, folded, firstActive);
        if (f.t <= lastActive) {
          if (f.t < (kicking ? 11 : 10)) return cel('airAttack', kicking ? 2 : 1);
          const follow = f.t < (kicking ? 18 : 17) ? 1 : 2;
          return cel('airFollow', follow + (kicking ? 2 : 0));
        }
        if (f.t < firstDescent) return airRecoveryFold(f, folded, cel('airFollow', kicking ? 4 : 2), lastActive, firstDescent);
        return jumpPose(f);
      }
    }
    if (f.st === 'dash') return dash(f.t);
    if (f.st === 'backdash') return backdash(f.t);
    if (f.st === 'jump') return sourcePose('jump', jumpPose(f));
    if (f.st === 'crouch') return motion?.heldLow ? cel('crouch', 3) : crouch(f.t);
    if (f.st === 'block') return (f.cr ? lowBlock : highBlock)(f.t);
    if (f.st === 'grabbed') return state.grab?.dir ? carried(f.t) : cel('grabbed', state.grab && state.grab.until - state.frame < 4 ? 2 : 1);
    if (f.st === 'hit') {
      if (hitReaction(f, 175) === 'escape') return escape(f.t);
      if (motion?.lowHit || hitReaction(f, 118) === 'body') return lowHit(f.t);
      return (hitReaction(f, 175) === 'high' ? highHit : bodyHit)(f.t);
    }
    if (f.st === 'airhit' || f.st === 'ko') {
      const fallSide = motion?.fallSide ?? 1;
      if (!sim.airborne(f)) return cel('fall', fallSide * 3);
      // Start a throw already tipped back. A strike catches the shoulders
      // first. Time the last two drawings to the floor even on a high launch.
      if (sim.rebounding(f)) return cel('tumble', fallSide * 4);
      const age = f.t - (f.st === 'airhit' && !motion?.thrown ? 5 : 0);
      if (age < 0) return cel('hurt', fallSide * 5);
      if (age < 3 || f.vy < -6) return cel('fall', fallSide);
      if (age < 5 || f.vy < -2) return cel('tumble', fallSide);
      if (age < 7 || f.vy < 2 || sim.GY - f.y > 60) return cel('tumble', fallSide * 2);
      return cel('tumble', fallSide * (sim.GY - f.y > 10 ? 3 : 4));
    }
    if (f.st === 'down') return cel('fall', (motion?.fallSide ?? 1) * 2);
    if (f.st === 'getup') {
      const face = motion?.wakeFace ?? wakeDirection(f, state);
      const p = ((motion?.fallSide ?? 1) === face ? getup : reverseGetup)(f.t);
      return face > 0 ? p : cel(p.clip, -p.number);
    }
    if (f.st === 'win') return victory(f.t);
    if (f.st === 'draw' || state.phase === 'ko' && state.rw === -1 && state.pt > 110 && sim.neutral(f)) {
      return cel('temper', 6);
    }
    if (f.st === 'walk' || f.st === 'idle') {
      if (state.phase === 'intro') return entrance(state.pt ?? f.t);
      if (motion?.landing < 2) {
        const p = land(motion.landing);
        return cel(p.clip, p.number * (motion.pivot < 7 ? -1 : 1));
      }
      if (motion?.pivot < 7) return pivot(motion.pivot);
      if (motion?.landing < 5) return land(motion.landing);
      if (motion?.heldLow) return cel('crouch', 3);
      if (motion?.rise < 4) return rise(motion.rise);
      if (motion?.stopped && motion.stopped < 10) return stopStep(motion.travel, motion.stopped);
      if (f.st === 'walk') return sourcePose('walk', walk(motion?.travel ?? walkDistance(f)));
      const p = f.mt >= 100 ? cel('temper', f.t % 74 < 61 ? 1 : 2)
        : f.mt >= 75 ? containedPressure(f.t % 66)
          : f.mt >= 50 ? measuredBreath(f.t % 56) : breathe((f.t || 0) % 54);
      return sourcePose('guard', motion?.wakeFace === -1 && f.t === 0 ? cel(p.clip, -p.number) : p);
    }
    return guard;
  }

  function footworkHint(motion) {
    const hint = { travel: motion.travel % stride, stopped: motion.stopped, landing: motion.landing, pivot: motion.pivot, rise: motion.rise };
    if (motion.wakeFace === -1) hint.wakeFace = -1;
    if (motion.heldLow === true) hint.heldLow = true;
    return hint;
  }

  function validFootwork(hint) {
    return Number.isFinite(hint?.travel) && Math.abs(hint.travel) < stride && validTick(hint.pivot, 7) &&
      validTick(hint.landing, 5) && validTick(hint.stopped, 10) && validTick(hint.rise, 4);
  }

  // Older hosts have no record of how much of a walk was spent rising
  // from crouch. Reuse the local phase only for the very same step.
  function restoreStep(actor, f, state, hint) {
    const m = actor.motion, start = f.walkStart;
    if (validFootwork(hint) || f.st !== 'walk' || m?.state !== 'walk' || !start || !m.walkStart ||
        actor.ch !== f.ch || m.round !== state.round || m.frame !== state.frame || m.tick !== f.t || m.face !== f.f ||
        m.x !== f.x || m.vx !== f.vx || m.walkStart.x !== start.x || m.walkStart.t !== start.t ||
        m.walkStart.back !== start.back) return hint;
    return footworkHint(m);
  }

  function carryable(st, mv) {
    return st === 'idle' || st === 'walk' || st === 'crouch' || st === 'dash' ||
      st === 'atk' && ['jab', 'jab2', 'kick', 'cp', 'sweep'].includes(mv);
  }

  function sampledEntry(motion) {
    const { state: st, move: mv, tick: t, meter: mt } = motion;
    if (!carryable(st, mv)) return null;
    return { st, mv, t, mt, ...footworkHint(motion), attackTravel: motion.attackTravel ?? 0 };
  }

  function restoredEntry(entry) {
    if (!validFootwork(entry)) return null;
    const { st, mv, t, mt, attackTravel } = entry;
    if (!carryable(st, mv)) return null;
    const strike = st === 'atk' ? sim.M[mv] : null;
    if (!Number.isSafeInteger(t) || t < 0 || strike && (t < strike.hit[0].a[0] || t > strike.dur)) return null;
    if (!Number.isFinite(mt) || mt < 0 || mt > 100 ||
        !Number.isFinite(attackTravel) || attackTravel < 0 || attackTravel > 21) return null;
    const steps = footworkHint(entry);
    if (st !== 'idle' || t !== 0) delete steps.wakeFace;
    if (st !== 'idle' && st !== 'crouch') delete steps.heldLow;
    return { st, mv: strike ? mv : null, t, mt, ...steps, attackTravel };
  }

  function attackEntry(move, prior, waking) {
    if (waking && prior) return cel(prior.clip, -prior.number, -prior.dx, prior.lift);
    if ((move === 'kick' || move === 'jab2') && prior?.clip === 'jab' && prior.number === 3) return cel('jab', 4);
    return prior;
  }

  function actionHint(motion) {
    if (motion.state === 'atk') {
      if (motion.move === 'vip_sx' && motion.ambushContact !== undefined) {
        return { travel: 0, ambushContact: motion.ambushContact };
      }
      const entry = motion.tick === 0 || motion.move === 'jab' && motion.tick === 1 ? motion.entryState : null;
      const moving = motion.move === 'kick' || motion.move === 'jab2';
      if (entry || moving) return { travel: moving ? motion.face * motion.attackTravel : 0, entry };
    }
    if (motion.state === 'hit') return { travel: 0, low: motion.lowHit === true };
    if (motion.state === 'getup') return { travel: 0, side: motion.fallSide ?? 1, wakeFace: motion.wakeFace };
    if (motion.state === 'airhit' || motion.state === 'down' || motion.state === 'ko') {
      return { travel: 0, side: motion.fallSide ?? 1, thrown: motion.thrown === true };
    }
    return null;
  }

  function advance(actor, f, state, hint) {
    if (actor.motion?.round !== state.round) {
      actor.motion = { round: state.round, face: f.f, pivot: 7, landing: 5, rise: 4, stopped: 0, travel: 0 };
    }
    const motion = actor.motion;
    const wakeIdle = f.st === 'idle' && f.t === 0;
    const justWoke = !wakeIdle && motion.state === 'idle' && motion.tick === 0 && motion.wakeFace === -1;
    const changed = motion.state !== f.st || motion.move !== f.mv || f.t < motion.tick;
    const fromLow = motion.state === 'crouch' || motion.move === 'cp' || motion.move === 'sweep' ||
      motion.lowGuard || motion.state === 'hit' && motion.lowHit;
    if (changed) {
      motion.entryState = f.st === 'atk' ? sampledEntry(motion) : null;
      motion.entry = f.st === 'atk' ? attackEntry(f.mv, actor.pose, justWoke) : null;
      motion.ambushContact = undefined;
      motion.jabPlant = f.mv === 'jab' && motion.state === 'walk' ? stopStep(motion.travel, 5) : null;
      if (f.st === 'hit') motion.lowHit = fromLow || hitReaction(f, 118) === 'body';
      if (f.st === 'airhit' || f.st === 'ko' || f.st === 'down' && motion.fallSide === undefined) {
        motion.fallSide = f.f * f.vx > 0 ? -1 : 1;
        motion.thrown = motion.state === 'grabbed';
      }
      if (f.mv === 'kick' || f.mv === 'jab2') {
        motion.attackTravel = authoredAdvance(f);
      }
    } else if (f.st === 'atk' && (f.mv === 'kick' || f.mv === 'jab2')) {
      motion.attackTravel = authoredAdvance(f, motion);
    }
    if (f.st === 'getup') {
      if (changed || f.t < 6) motion.wakeFace = wakeDirection(f, state);
    } else if (!wakeIdle) motion.wakeFace = 1;
    if (f.st === 'atk' && (f.mv === 'kick' || f.mv === 'jab2') && Number.isFinite(hint?.travel)) {
      const start = f.x - hint.travel;
      const travel = hint.travel * f.f, maximum = authoredAdvance(f);
      if (travel >= 0 && travel <= maximum + .001 && start >= sim.XL && start <= sim.XR) motion.attackTravel = travel;
    }
    if (f.st === 'atk' && (f.t === 0 || f.mv === 'jab' && f.t === 1)) {
      const prior = restoredEntry(hint?.entry);
      if (prior) {
        motion.entryState = prior;
        const from = { ...f, st: prior.st, mv: prior.mv, t: prior.t, mt: prior.mt };
        motion.entry = attackEntry(f.mv, pose(from, state, prior), prior.wakeFace === -1);
        motion.jabPlant = f.mv === 'jab' && prior.st === 'walk' ? stopStep(prior.travel, 5) : null;
      }
    }
    if (f.st === 'hit' && typeof hint?.low === 'boolean') motion.lowHit = hint.low;
    if (f.st === 'airhit' || f.st === 'down' || f.st === 'getup' || f.st === 'ko') {
      if (hint?.side === 1 || hint?.side === -1) motion.fallSide = hint.side;
      if (typeof hint?.thrown === 'boolean') motion.thrown = hint.thrown;
    }
    if (f.st === 'getup' && (hint?.wakeFace === 1 || hint?.wakeFace === -1)) motion.wakeFace = hint.wakeFace;
    const arriving = motion.pivot < 7 || motion.landing < 5 || motion.rise < 4;
    if (f.f !== motion.face || justWoke) motion.pivot = f.f !== motion.face && justWoke ? 7 : 0;
    else if (!state.stop && motion.pivot < 7) motion.pivot++;
    if (f.st === 'idle' && (motion.state === 'jump' || motion.move === 'jp' || motion.move === 'jk')) motion.landing = 0;
    else if (!state.stop && motion.landing < 5) motion.landing++;
    if (!sim.neutral(f)) {
      motion.heldLow = false;
      if (!state.stop && motion.rise < 4) motion.rise++;
    } else if (changed && fromLow && motion.state !== f.st) {
      motion.heldLow = !!(f.in & sim.B.D);
      motion.rise = motion.heldLow ? 4 : 0;
    } else if (!state.stop && motion.heldLow && !(f.in & sim.B.D)) {
      motion.heldLow = false;
      motion.rise = 0;
    } else if (!state.stop && motion.rise < 4) motion.rise++;
    if (!state.stop || f.st === 'walk' && f.t !== motion.tick) {
      if (f.st === 'walk') {
        if (arriving || motion.pivot < 7 || motion.landing < 5 || motion.rise < 4) {
          motion.travel = motion.stopped = 0;
        } else if (motion.x === undefined) {
          const sample = walkFromSnapshot(f);
          motion.travel = sample.travel;
          motion.stopped = sample.stopped;
        } else {
          const moved = walkDistance(f, motion.x);
          if (changed || motion.stopped && Math.abs(moved) >= .01) motion.travel = moved;
          else motion.travel += moved;
          motion.stopped = Math.abs(moved) < .01 ? Math.min(10, motion.stopped + 1) : 0;
          if (motion.stopped === 10) motion.travel = 0;
        }
      } else if (f.st === 'idle' && (motion.state === 'walk' || motion.stopped)) {
        motion.stopped = Math.min(10, motion.stopped + 1);
      } else {
        motion.travel = motion.stopped = 0;
      }
    }
    if (sim.neutral(f) && validFootwork(hint)) {
      motion.travel = hint.travel;
      motion.stopped = hint.stopped;
      motion.landing = hint.landing;
      motion.pivot = hint.pivot;
      motion.rise = hint.rise;
      if (f.st === 'idle' && f.t === 0) motion.wakeFace = hint.wakeFace === -1 ? -1 : 1;
      motion.heldLow = hint.heldLow === true && (f.st === 'idle' || f.st === 'crouch');
    }
    motion.state = f.st;
    motion.lowGuard = f.st === 'block' && f.cr;
    motion.move = f.mv;
    motion.tick = f.t;
    motion.frame = state.frame;
    motion.meter = f.mt;
    motion.face = f.f;
    motion.x = f.x;
    motion.vx = f.vx;
    motion.walkStart = f.walkStart;
    let special;
    if (f.st === 'atk' && f.mv === 'vip_sx') {
      motion.ambushContact = ambushContact(f, state, hint, motion.ambushContact);
      special = ambush(f, state, motion.ambushContact);
    }
    actor.presentation = special?.view ?? null;
    const drawing = actor.pose = special?.drawing ?? pose(f, state, motion);
    const [headX, headY, hipX, hipY, seatX, seatY] = marks[drawing.clip][Math.abs(drawing.number) - 1];
    const facing = special?.view.face ?? f.f;
    const x = (special?.view.x ?? f.x) + facing * drawing.dx;
    const y = (special?.view.y ?? f.y) - drawing.lift;
    const face = facing * Math.sign(drawing.number);
    actor.head.x = x + face * headX;
    actor.head.y = y - headY;
    actor.hip = { x: x + face * hipX, y: y - hipY };
    actor.butt.x = x + face * seatX;
    actor.butt.y = y - seatY;
    const outward = drawing.clip === 'pootSide' || drawing.clip === 'ambushEnd' && drawing.number >= 2 && drawing.number <= 3;
    actor.buttDir = { x: outward ? facing : -face, y: 0 };
  }

  function releaseOrigin(event) {
    if (event.mv === 'vip_sn') {
      const sc = sim.CH.find(ch => ch.id === 'vip').sc;
      return { x: event.x + event.dir * 40 * sc, y: event.y - 96 * sc };
    }
    const [, , , , seatX, seatY] = marks.idle[0];
    return { x: event.x + event.dir * seatX, y: event.y - seatY };
  }

  const projectiles = {
    shot(c, p, art) {
      const dir = Math.sign(p.vx) || 1;
      const age = FF.cels.projectileAge(p);
      const key = Math.floor(age / 3) % 4;
      const scale = p.w / 30;
      c.globalAlpha *= Math.min(1, p.life / 9);
      art.effect(c, 'shotFx', key * 2, p.x, p.y, 0, scale, dir * scale);
    }
  };

  function cycloneGas(c, actor, f, front) {
    if (f.t < 7 || f.t > 35) return;
    const key = f.t < 11 ? 0 : f.t < 29 ? 1 : 2;
    const x = f.x, y = actor.butt.y + (key === 0 ? 45 : 69);
    const band = actor.butt.y - 9;
    c.save();
    c.beginPath();
    c.rect(x - 220, front ? band : band - 320, 440, front ? 160 : 320);
    c.clip();
    c.globalAlpha *= f.t > 28 ? (36 - f.t) / 8 : .85;
    actor.art.effect(c, 'cycloneFx', key * 2, x, y, 0, 1, f.f);
    c.restore();
  }

  function jet(c, actor, f) {
    if (f.st !== 'atk') return;
    if (f.mv === 'vip_sd') {
      cycloneGas(c, actor, f, false);
    } else if (f.mv === 'vip_ss' && f.t >= 7 && f.t <= 26) {
      const key = f.t <= 9 ? 0 : f.t <= 13 ? 1 : 2;
      c.save();
      c.globalAlpha *= Math.min(1, (27 - f.t) / 5);
      actor.art.effect(c, 'jetFx', key * 2, actor.butt.x, actor.butt.y, -.1 * f.f, 1, f.f);
      c.restore();
    } else if (f.mv === 'vip_sx' && actor.presentation?.hidden && f.t >= 11 && f.t <= 15) {
      c.save();
      c.globalAlpha *= (16 - f.t) * .12;
      actor.art.effect(c, 'shotFx', 0, f.x - f.vx * (f.t - 10), f.y - 77, 0, .7, f.f * .7);
      c.restore();
    }
  }

  function foreground(c, actor, f) {
    if (f.st !== 'atk') return;
    const age = f.t - sim.M.vip_sb.takeoff;
    if (f.mv === 'vip_sb' && age >= 0 && age < 6) {
      const key = Math.min(age, 2);
      const size = Math.min(1.25, (age + 3) / 4, (6 - age) / 3);
      actor.art.effect(c, 'jetFx', key * 2, actor.butt.x, actor.butt.y, -.55 * f.f, size * .8, size * f.f);
    }
    if (f.mv === 'vip_sd') cycloneGas(c, actor, f, true);
    if (f.mv === 'vip_sx' && f.t >= 65 && f.t <= 66 && actor.pose.clip === 'ambushEnd' &&
      (actor.pose.number === 2 || actor.pose.number === 3) && !actor.presentation?.hidden) {
      const face = actor.presentation?.face ?? f.f;
      actor.art.effect(c, 'jetFx', 4, actor.butt.x, actor.butt.y, 0, .85, -.85 * face);
    }
  }

  function palette(pixels) {
    for (let i = 0; i < pixels.length; i += 4) {
      const red = pixels[i], green = pixels[i + 1], blue = pixels[i + 2];
      const purple = Math.min(red, blue) - green;
      if (purple <= 3) continue;
      const strength = Math.min(1, (purple - 3) / 14);
      pixels[i] = red + (green * .82 - red) * strength;
      pixels[i + 1] = green + (red - green) * strength * .72;
      pixels[i + 2] = blue + (green + (red - green) * .94 - blue) * strength;
    }
  }

  FF.cels.register('vip', FF.vipFrames, {
    pose, advance, releaseOrigin, palette, footworkHint, actionHint, restoreStep, jet, foreground, projectiles
  });
})();
