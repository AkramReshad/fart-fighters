'use strict';

const VIEW = Object.freeze({ width: 680, height: 560, originX: 340, groundY: 500 });
const { originX, groundY } = VIEW;
const DEG = Math.PI / 180;
const HALF_STRIDE = 0.5;
const FOOT_SOLE = 14;
const ARM = [65, 60];
const LEG = [82, 78];
const clamp = (value, lower = 0, upper = 1) => Math.min(upper, Math.max(lower, value));
const mix = (a, b, progress) => a + (b - a) * progress;
const ease = progress => progress * progress * (3 - 2 * progress);
const radians = degrees => degrees * DEG;
const degrees = radians => radians / DEG;
const polar = (angle, length) => [Math.cos(radians(angle)) * length, Math.sin(radians(angle)) * length];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const scale = (p, size) => [p[0] * size, p[1] * size];

// Targets are expressed as wrists and sole contacts in scene space. Positive lean
// rotates the torso toward the opponent. Yaw 1 exposes the back and turns the seat forward.
const GUARD = {
  hip: [340, 347], lean: 1, spine: 93, neckCurve: 0, headPitch: -3, face: 1, yaw: 0,
  rearHand: [341, 326], leadHand: [441, 272], rearAngle: -41, leadAngle: -75,
  rearGrip: 0.21, leadGrip: 0.08, rearElbow: 1, leadElbow: 1,
  rearFoot: [272, 500], leadFoot: [398, 500], rearToe: 0, leadToe: 0,
  rearFacing: 1, leadFacing: 1, rearKnee: 1, leadKnee: -1,
  rearPlant: true, leadPlant: true, tailLift: 0, tailTurn: 0, tailRest: 0,
  mane: 0, whisker: 0, jaw: 0.035, expression: 'guard', jetAngle: 166, seatTension: 0
};

function key(tick, targets = {}) {
  return { tick, targets: { ...GUARD, ...targets } };
}

function between(a, b, fraction) {
  const progress = ease(fraction);
  const result = {};
  for (const property of Object.keys(a)) {
    if (typeof a[property] === 'number' && !property.endsWith('Facing') && !property.endsWith('Knee') && !property.endsWith('Elbow')) {
      result[property] = mix(a[property], b[property], progress);
    } else if (Array.isArray(a[property])) {
      result[property] = a[property].map((value, index) => mix(value, b[property][index], progress));
    } else {
      result[property] = fraction < 0.5 ? a[property] : b[property];
    }
  }
  return result;
}

function readKeys(keys, tick) {
  const next = keys.findIndex(entry => entry.tick > tick);
  if (next < 0) return { ...keys.at(-1).targets };
  if (next === 0) return { ...keys[0].targets };
  const first = keys[next - 1];
  const second = keys[next];
  return between(first.targets, second.targets, (tick - first.tick) / (second.tick - first.tick));
}

function solveJoint(root, target, [upper, lower], pole, stretch = 1) {
  let delta = [target[0] - root[0], target[1] - root[1]];
  const length = Math.max(0.001, Math.hypot(...delta));
  const direction = scale(delta, 1 / length);
  upper *= stretch;
  lower *= stretch;
  const distance = clamp(length, Math.abs(upper - lower) + 1, upper + lower - 0.25);
  delta = scale(direction, distance);
  const projection = (distance ** 2 + upper ** 2 - lower ** 2) / (2 * distance);
  const bend = Math.sqrt(Math.max(0, upper ** 2 - projection ** 2)) * pole;
  const joint = add(root, add(scale(direction, projection), [-direction[1] * bend, direction[0] * bend]));
  return [joint, add(root, delta)];
}

function arm(shoulder, targets, side, depth, stretch) {
  const [elbow, wrist] = solveJoint(shoulder, targets[side + 'Hand'], ARM, targets[side + 'Elbow'], stretch);
  return { shoulder, elbow, wrist, handAngle: targets[side + 'Angle'], grip: targets[side + 'Grip'], depth };
}

function footPivot(angle, facing) {
  const sine = Math.sin(radians(angle));
  const x = (sine * facing > 0 ? 21 : -11) * facing * ease(clamp(Math.abs(angle) / 11));
  return add(polar(angle, x), polar(angle + 90, FOOT_SOLE));
}

function leg(hip, targets, side, depth, stretch) {
  const footAngle = targets[side + 'Toe'];
  const footFacing = targets[side + 'Facing'];
  const pivot = footPivot(footAngle, footFacing);
  const requestedContact = targets[side + 'Foot'];
  const [knee, ankle] = solveJoint(hip, add(requestedContact, scale(pivot, -1)), LEG, targets[side + 'Knee'], stretch);
  return { hip, knee, ankle, footAngle, footFacing, contact: add(ankle, pivot), planted: targets[side + 'Plant'], depth };
}

const TAIL_SEGMENTS = [35, 36, 38, 39, 39, 38, 36, 34, 30];
const TAIL_HEADINGS = [153, 164, 193, 220, 241, 264, 281, 300, 317];
const SIDE_TAIL = [142, 159, 179, 199, 223, 246, 267, 282, 303];
const TURNED_TAIL = [8, -3, -15, -37, -58, -78, -101, -119, -137];
const RAISED_TAIL = [-52, -34, -19, -8, -21, -44, -82, -120, -153];
const RESTING_TAIL = [34, 25, 15, 2, -14, -36, -68, -94, -115];

function tailCurve(root, targets) {
  const { yaw, tailLift, tailTurn, tailRest, seatTension } = targets;
  const turn = ease(clamp(yaw));
  const points = [root];
  for (let i = 0; i < TAIL_SEGMENTS.length; i++) {
    const fraction = (i + 1) / TAIL_SEGMENTS.length;
    const phase = turn < 0.58 ? 0 : 1;
    const curl = phase === 0 ? mix(TAIL_HEADINGS[i], SIDE_TAIL[i], turn / 0.58)
      : mix(SIDE_TAIL[i], 360 + TURNED_TAIL[i], ease((turn - 0.58) / 0.42));
    const drift = (tailTurn * fraction + tailLift * Math.sin(Math.PI * fraction) + Math.min(0, yaw) * 13) * (1 - 0.75 * seatTension);
    const heading = mix(curl, 360 + RAISED_TAIL[i], seatTension);
    const foreshorten = 1 - Math.sin(Math.PI * turn) * 0.49;
    const motion = polar(heading + drift, TAIL_SEGMENTS[i] * foreshorten);
    const rest = polar(RESTING_TAIL[i], TAIL_SEGMENTS[i] * 0.76);
    points.push(add(points.at(-1), [mix(motion[0], rest[0], tailRest), mix(motion[1], rest[1], tailRest)]));
  }
  return points;
}

function plantedHip(targets, across, up, hipWidth) {
  const hip = [...targets.hip];
  for (const [side, width, height] of [['rear', -hipWidth, -2], ['lead', hipWidth, 0]]) {
    if (!targets[side + 'Plant']) continue;
    const offset = add(scale(across, width), scale(up, height));
    const ankle = add(targets[side + 'Foot'], scale(footPivot(targets[side + 'Toe'], targets[side + 'Facing']), -1));
    const reach = LEG[0] + LEG[1] - 0.5;
    const horizontal = clamp(ankle[0] - hip[0] - offset[0], -reach, reach);
    const vertical = Math.sqrt(reach ** 2 - horizontal ** 2);
    hip[1] = Math.max(hip[1], ankle[1] - vertical - offset[1]);
  }
  return hip;
}

function buildPose(targets, smear, variant) {
  const { lean, spine, yaw, face } = targets;
  const heavy = variant === 'concept-2' || variant === 'B';
  const leanBuild = variant === 'concept-3' || variant === 'C';
  const up = polar(lean - 90, 1);
  const across = polar(lean, 1);
  const shoulderWidth = mix(36, 23, Math.sin(clamp(Math.abs(yaw)) * Math.PI * 0.76)) + (heavy ? 13 : leanBuild ? -4 : 0);
  const hipWidth = mix(28, 23, Math.sin(clamp(Math.abs(yaw)) * Math.PI * 0.73)) + (heavy ? 8 : leanBuild ? -3 : 0);
  if (heavy) {
    targets = {
      ...targets,
      rearFoot: add(targets.rearFoot, [-14, 0]), leadFoot: add(targets.leadFoot, [14, 0]),
      rearGrip: Math.max(0.78, targets.rearGrip), leadGrip: Math.max(0.79, targets.leadGrip)
    };
  } else if (leanBuild) {
    targets = {
      ...targets,
      rearFoot: add(targets.rearFoot, [4, 0]), leadFoot: add(targets.leadFoot, [-4, 0]),
      rearGrip: Math.max(0.62, targets.rearGrip), leadGrip: Math.max(0.68, targets.leadGrip)
    };
  }
  const hip = plantedHip(targets, across, up, hipWidth);
  const torsoAt = (x, height) => add(hip, add(scale(across, x), scale(up, height)));
  const waist = torsoAt(-1, spine * 0.47);
  const chest = torsoAt(3, spine);
  const neck = add(chest, polar(lean * 0.45 + targets.neckCurve - 85, 26));
  const head = add(neck, polar(targets.neckCurve * 0.5 + face * 14 - 90, 29));
  const rearDepth = 1 - ease(clamp((yaw - 0.15) / 0.7));
  const leadDepth = 1 - rearDepth;
  const seatTurn = ease(clamp(yaw));
  const jetOrigin = torsoAt(mix(-34, 39, seatTurn), -17);
  const tailRoot = torsoAt(mix(-26, 31, seatTurn), -12 + 28 * targets.seatTension);
  const limbStretch = limb => smear?.limb === limb ? 1 + smear.intensity * 0.17 : 1;
  const nearLeg = leg(torsoAt(-hipWidth, -2), targets, 'rear', rearDepth, limbStretch('nearLeg'));
  const farLeg = leg(torsoAt(hipWidth, 0), targets, 'lead', leadDepth, limbStretch('farLeg'));
  nearLeg.footView = mix(0.86, 0.41, seatTurn);
  farLeg.footView = mix(0.12, 0.34, seatTurn);
  return {
    hip, waist, chest, neck, head,
    nearArm: arm(torsoAt(3 - shoulderWidth, spine - 4), targets, 'rear', rearDepth, limbStretch('nearArm')),
    farArm: arm(torsoAt(3 + shoulderWidth, spine + 1), targets, 'lead', leadDepth, limbStretch('farArm')),
    nearLeg, farLeg, tail: tailCurve(tailRoot, targets), headFacing: face,
    headAngle: targets.headPitch, yaw, mane: targets.mane, whisker: targets.whisker,
    jaw: targets.jaw, expression: targets.expression, jetOrigin, seatTension: targets.seatTension,
    jetDirection: polar(targets.jetAngle, 1), jetActive: false, smear
  };
}

function walkingFoot(phase, distance, center, follows) {
  const progress = (phase + 1) % 1;
  const stance = 0.57;
  const begin = stance * distance * 0.5;
  const support = progress <= stance;
  const flight = clamp((progress - stance) / (1 - stance));
  const x = support ? begin - distance * progress : mix(-begin, begin, ease(flight));
  const lift = support ? 0 : (follows ? 49 : 44) * Math.sin(Math.PI * flight) ** 1.45;
  // A nearly flat landing followed by a toe-loaded push. The contact pitch is
  // independent of travel, which lets the same feet articulate in retreat.
  const toe = support
    ? 19 * ease(clamp((progress - 0.39) / 0.18)) - 8 * (1 - ease(clamp(progress / 0.15)))
    : mix(19, -8, ease(flight)) + 17 * Math.sin(Math.PI * flight);
  return { foot: [center + x, groundY - lift], toe, support };
}

function stridePose(phase, detail) {
  const worldScale = detail.scale || 0.7;
  const distance = (detail.strideLength || 72) / worldScale;
  const cycle = 2 * Math.PI * phase;
  const sway = Math.sin(cycle);
  const bob = 1 - Math.cos(cycle * 2);
  const rear = walkingFoot(phase + HALF_STRIDE, distance, 334, true);
  const lead = walkingFoot(phase, distance, 346, false);
  return {
    ...GUARD,
    hip: [340 + 11 * sway, 344 - bob * 3], lean: 5 + 4 * sway,
    neckCurve: -5 - 5 * sway, headPitch: -3 + 3 * sway, yaw: 0.12 * sway,
    rearHand: [341 + 22 * sway, 325 - 10 * sway], leadHand: [428 - 15 * sway, 280 + 11 * sway],
    leadAngle: -69 + 15 * sway, rearAngle: -52 - 14 * sway,
    rearFoot: rear.foot, leadFoot: lead.foot, rearPlant: rear.support, leadPlant: lead.support,
    rearToe: rear.toe, leadToe: lead.toe, tailLift: 8 * Math.sin(cycle - 0.9),
    tailTurn: 9 * Math.sin(cycle - 1.35), mane: 5 * Math.sin(cycle - 0.65),
    whisker: 5 * Math.sin(cycle - 0.95)
  };
}

const CORE = {
  guard: [
    key(0),
    key(8, { hip: [341, 344], lean: 0, rearHand: [340, 322], leadHand: [442, 270], headPitch: -4, tailLift: -5, mane: -3, whisker: 1 }),
    key(13, { hip: [341, 343], lean: -1, rearHand: [339, 322], leadHand: [443, 267], headPitch: -5, rearGrip: 0.26, tailLift: -7, tailTurn: 2, mane: -4, whisker: -2 }),
    key(16, { hip: [339, 344], lean: 0, rearHand: [339, 324], leadHand: [444, 269], headPitch: -4, tailLift: -5, tailTurn: 3, mane: 1, whisker: -4 }),
    key(23, { hip: [338, 349], lean: 3, rearHand: [341, 328], leadHand: [440, 275], headPitch: -2, tailLift: 4, tailTurn: 2, mane: 3, whisker: -1 }),
    key(27, { hip: [339, 348], lean: 2, rearHand: [342, 328], leadHand: [440, 274], headPitch: -2, tailLift: 2, mane: 3, whisker: 2 }),
    key(34)
  ],
  'walk-stop': [
    key(0, { hip: [341, 357], lean: 9, neckCurve: -8, rearFoot: [282, 490], rearPlant: false, rearToe: 10, leadFoot: [398, 500], rearHand: [346, 323], leadHand: [431, 304], tailTurn: -15, mane: -9, whisker: -10 }),
    key(1, { hip: [346, 362], lean: -2, rearFoot: [276, 496], rearPlant: false, rearToe: 5, rearHand: [342, 314], leadHand: [419, 293], tailTurn: -7, mane: 12, whisker: 8 }),
    key(2, { hip: [344, 355], lean: -4, rearHand: [335, 309], leadHand: [412, 286], tailTurn: 8, mane: 7, whisker: 12 }),
    key(3, { hip: [341, 348], lean: 0, rearHand: [330, 314], leadHand: [415, 283], tailTurn: 5, mane: -3, whisker: 4 }),
    key(4)
  ],
  jump: [
    key(0, { hip: [337, 381], lean: 14, neckCurve: -12, headPitch: -9, rearHand: [300, 364], leadHand: [401, 329], rearGrip: 0.64, leadGrip: 0.55, tailLift: -13, tailTurn: -10, expression: 'brace' }),
    key(1, { hip: [342, 336], lean: 9, rearFoot: [283, 497], leadFoot: [385, 495], rearToe: 28, leadToe: 22, rearHand: [310, 298], leadHand: [411, 248], tailLift: -22, tailTurn: -16, mane: -10, expression: 'effort' }),
    key(2, { hip: [344, 331], lean: 5, rearFoot: [296, 470], leadFoot: [399, 456], rearToe: 33, leadToe: 10, rearPlant: false, leadPlant: false, rearHand: [329, 284], leadHand: [437, 247], neckCurve: -4, headPitch: -8, tailLift: -28, tailTurn: -25, mane: 12, whisker: 13, expression: 'effort' }),
    key(12, { hip: [346, 348], lean: 15, rearFoot: [299, 449], leadFoot: [427, 424], rearToe: 19, leadToe: -4, rearPlant: false, leadPlant: false, rearHand: [344, 302], leadHand: [435, 286], neckCurve: -11, headPitch: -6, tailLift: -10, tailTurn: -15, mane: 6, whisker: 7 }),
    key(32, { hip: [338, 352], lean: 6, rearFoot: [285, 463], leadFoot: [417, 445], rearToe: 11, leadToe: -8, rearPlant: false, leadPlant: false, rearHand: [322, 311], leadHand: [423, 275], headPitch: 4, tailLift: 21, tailTurn: 22, mane: -10, whisker: -12 }),
    key(46, { hip: [340, 346], lean: 10, rearFoot: [276, 491], leadFoot: [399, 487], rearToe: 9, leadToe: -8, rearPlant: false, leadPlant: false, rearHand: [337, 320], leadHand: [428, 295], headPitch: 5, tailLift: 22, tailTurn: 25, mane: -15, whisker: -14, expression: 'brace' }),
    key(50, { hip: [342, 343], lean: 11, neckCurve: -9, headPitch: 5, rearHand: [339, 324], leadHand: [431, 301], tailLift: 14, tailTurn: 24, mane: -7, whisker: -7, jaw: 0.15, expression: 'brace' }),
    key(52, { hip: [344, 365], lean: 11, neckCurve: -7, rearHand: [340, 349], leadHand: [426, 313], tailLift: -9, tailTurn: -14, mane: 4, whisker: 8 }),
    key(54)
  ],
  jab: [
    key(0),
    key(1, { hip: [336, 351], lean: -2, yaw: 0.19, rearHand: [324, 321], leadHand: [395, 301], leadAngle: -35, leadGrip: 0.74, tailLift: 4, tailTurn: 5, expression: 'brace' }),
    key(2, { hip: [338, 353], lean: 6, yaw: 0.1, rearHand: [327, 322], leadHand: [405, 285], leadAngle: -17, leadGrip: 0.94, tailLift: 2, tailTurn: 8, mane: -4, expression: 'brace' }),
    key(3, { hip: [364, 359], lean: 25, yaw: -0.33, rearHand: [351, 314], leadHand: [548, 269], leadAngle: -5, leadGrip: 1, neckCurve: -8, headPitch: 1, jaw: 0.24, tailTurn: -7, mane: -13, whisker: -12, expression: 'effort' }),
    key(4, { hip: [365, 358], lean: 23, yaw: -0.34, rearHand: [351, 316], leadHand: [532, 267], leadAngle: -3, leadGrip: 1, neckCurve: -7, headPitch: 0, jaw: 0.19, tailTurn: -10, mane: -11, whisker: -14, expression: 'effort' }),
    key(8, { hip: [361, 359], lean: 18, yaw: -0.28, rearHand: [348, 314], leadHand: [517, 277], leadAngle: 7, leadGrip: 0.96, neckCurve: -8, tailTurn: -17, mane: 7, whisker: -3, expression: 'effort' }),
    key(10, { hip: [342, 352], lean: 4, rearHand: [336, 317], leadHand: [437, 301], leadAngle: -32, leadGrip: 0.54, tailTurn: -7, mane: 10, whisker: 9 }),
    key(12, { hip: [340, 346], leadHand: [417, 281], tailTurn: 4, mane: -4, whisker: 2 }),
    key(13)
  ],
  kick: [
    key(0),
    key(2, { hip: [327, 354], lean: -13, yaw: 0.2, rearHand: [314, 315], leadHand: [401, 283], leadFoot: [384, 483], leadToe: 17, leadPlant: false, tailLift: -10, tailTurn: -13, expression: 'brace' }),
    key(4, { hip: [319, 348], lean: -18, yaw: 0.21, rearHand: [293, 301], leadHand: [423, 304], leadFoot: [386, 410], leadToe: 33, leadPlant: false, tailLift: 5, tailTurn: -12, mane: 9, expression: 'brace' }),
    key(6, { hip: [322, 335], lean: -17, yaw: 0.31, rearHand: [281, 294], leadHand: [434, 315], leadFoot: [423, 363], leadToe: 6, leadPlant: false, tailLift: 13, tailTurn: -2, mane: 5, jaw: 0.2, expression: 'effort' }),
    key(7, { hip: [336, 340], lean: -22, yaw: 0.52, rearHand: [279, 306], leadHand: [413, 321], leadFoot: [538, 316], leadToe: -48, leadPlant: false, tailLift: 19, tailTurn: 8, headPitch: 0, mane: -12, whisker: -10, jaw: 0.43, expression: 'effort' }),
    key(8, { hip: [340, 340], lean: -23, yaw: 0.46, rearHand: [288, 305], leadHand: [408, 319], leadFoot: [526, 320], leadToe: -46, leadPlant: false, tailLift: 23, tailTurn: 13, headPitch: 0, mane: -15, whisker: -13, jaw: 0.36, expression: 'effort' }),
    key(14, { hip: [334, 343], lean: -20, yaw: 0.36, rearHand: [287, 307], leadHand: [429, 316], leadFoot: [491, 358], leadToe: -12, leadPlant: false, tailLift: 24, tailTurn: 20, mane: 7, whisker: 2, jaw: 0.19, expression: 'effort' }),
    key(16, { hip: [323, 351], lean: -13, yaw: 0.21, rearHand: [307, 307], leadHand: [413, 280], leadFoot: [415, 385], leadToe: 20, leadPlant: false, tailLift: 13, tailTurn: 15, mane: 10, whisker: 11 }),
    key(19, { hip: [328, 361], lean: 0, rearHand: [309, 329], leadHand: [407, 305], leadFoot: [398, 471], leadToe: 5, leadPlant: false, tailLift: 4, tailTurn: 7, mane: -4 }),
    key(21, { hip: [340, 357], lean: 7, rearHand: [337, 329], leadHand: [421, 303], tailLift: -8, tailTurn: -7, mane: -7, whisker: -7 }),
    key(24)
  ]
};

const LOW = { hip: [339, 406], lean: 20, neckCurve: -15, headPitch: -5, rearHand: [333, 379], leadHand: [432, 345], rearAngle: -49, leadAngle: -64, tailLift: -8, tailTurn: 5 };
const LAUNCH = { hip: [350, 364], lean: 26, neckCurve: -16, rearHand: [363, 353], leadHand: [435, 317], tailLift: -5, tailTurn: -11, expression: 'brace' };
const AIR = { hip: [346, 347], lean: 13, neckCurve: -10, rearFoot: [301, 446], leadFoot: [421, 428], rearToe: 12, leadToe: -7, rearPlant: false, leadPlant: false, rearHand: [344, 302], leadHand: [428, 280], tailLift: 11, tailTurn: 14 };
const LAND = { hip: [344, 359], lean: 15, neckCurve: -10, headPitch: 6, rearHand: [343, 346], leadHand: [435, 316], tailLift: -5, tailTurn: 20, mane: 13, whisker: 10, jaw: 0.19, expression: 'brace' };
const PRONE = { hip: [354, 435], lean: -84, spine: 89, neckCurve: 25, headPitch: 21, rearHand: [262, 482], leadHand: [277, 440], rearAngle: 20, leadAngle: -42, rearFoot: [416, 493], leadFoot: [475, 498], rearToe: 58, leadToe: 53, rearPlant: false, leadPlant: false, rearKnee: -1, face: 0.6, yaw: 0.71, tailLift: 24, tailTurn: 16, tailRest: 0.92, mane: 25, whisker: 22, jaw: 0.18, expression: 'daze' };
const RISE = { ...LOW, hip: [325, 414], lean: 28, rearHand: [298, 424], leadHand: [416, 381], rearAngle: 55, leadAngle: -34, headPitch: 5, expression: 'brace' };
const BOW = { hip: [340, 360], lean: 30, neckCurve: 9, headPitch: 22, rearHand: [383, 327], leadHand: [403, 315], rearGrip: 0.76, leadGrip: 0.25, rearAngle: -44, leadAngle: -96, tailLift: 16, tailTurn: 10, mane: 15, whisker: 10, expression: 'smirk' };
const DEFEND = { hip: [323, 361], lean: -3, neckCurve: -9, rearHand: [366, 263], leadHand: [390, 249], rearAngle: -74, leadAngle: -102, rearGrip: 0.54, leadGrip: 0.39, yaw: -0.24, tailLift: -18, tailTurn: -11, expression: 'brace' };
const LOW_DEFEND = { ...LOW, hip: [326, 411], lean: 4, rearHand: [363, 313], leadHand: [409, 351], rearAngle: -77, leadAngle: -76, rearGrip: 0.59, leadGrip: 0.52, jaw: 0.14, expression: 'brace' };

const MOVES = {
  crouch: [
    key(0),
    key(2, { ...LOW, hip: [340, 370], lean: 8, rearHand: [333, 348], leadHand: [421, 316] }),
    key(4, { ...LOW, hip: [340, 397], lean: 17, rearHand: [336, 369], leadHand: [427, 333], tailLift: -13 }),
    key(7, LOW),
    key(14, { ...LOW, hip: [338, 404], rearHand: [330, 374], leadHand: [427, 340], mane: 4, whisker: 5 }),
    key(23, { ...LOW, hip: [339, 402], neckCurve: -12, tailLift: -3, tailTurn: 8, mane: -2 }),
    key(32, { ...LOW, hip: [340, 407], leadHand: [433, 347], tailLift: -11, tailTurn: 3, whisker: -5 }),
    key(40, { ...LOW, hip: [339, 408], headPitch: -6, tailLift: -9, tailTurn: 1 }),
    key(48, LOW)
  ],
  dash: [
    key(0, { ...LAUNCH, hip: [335, 360], lean: 13, rearHand: [311, 327], leadHand: [411, 314] }),
    key(1, { ...LAUNCH, hip: [343, 374], lean: 31, rearFoot: [272, 500], leadFoot: [388, 485], leadPlant: false, leadToe: 17, mane: -8 }),
    key(2, { ...LAUNCH, hip: [365, 356], lean: 39, rearFoot: [245, 500], rearToe: 26, leadFoot: [461, 429], leadPlant: false, leadToe: -7, rearHand: [325, 337], leadHand: [464, 294], tailLift: -20, tailTurn: -23, mane: -21, whisker: -15 }),
    key(4, { ...AIR, hip: [350, 326], spine: 91, lean: 42, rearFoot: [259, 477], leadFoot: [438, 457], rearToe: 47, leadToe: 4, rearHand: [315, 304], leadHand: [462, 286], mane: -23, whisker: -17, tailTurn: -31 }),
    key(6, { ...LAUNCH, hip: [349, 349], lean: 34, rearFoot: [278, 464], rearPlant: false, rearToe: 26, leadFoot: [431, 500], leadToe: -7, tailLift: -19, tailTurn: -27, mane: -13 }),
    key(8, { ...LAUNCH, hip: [352, 367], lean: 24, rearFoot: [281, 480], rearPlant: false, rearToe: 17, leadFoot: [400, 500], tailLift: -10, tailTurn: -19, mane: 10, whisker: 6 }),
    key(10, { ...LAUNCH, hip: [346, 360], lean: 14, rearFoot: [272, 500], leadFoot: [398, 500], rearHand: [338, 323], leadHand: [431, 307], tailTurn: 9, mane: 11 }),
    key(14)
  ],
  backdash: [
    key(0),
    key(2, { hip: [343, 364], lean: 15, rearFoot: [277, 488], rearPlant: false, rearToe: 9, rearHand: [348, 338], leadHand: [429, 299], rearGrip: 0.5, leadGrip: 0.47, expression: 'brace' }),
    key(4, { ...AIR, hip: [317, 342], lean: 27, rearFoot: [218, 478], leadFoot: [380, 493], rearToe: 7, leadToe: 34, rearHand: [320, 325], leadHand: [418, 304], tailLift: 21, tailTurn: 25, mane: 15, whisker: 16, expression: 'brace' }),
    key(6, { ...AIR, hip: [328, 326], lean: 18, rearFoot: [260, 466], leadFoot: [414, 428], rearToe: -9, leadToe: 5, rearHand: [334, 323], leadHand: [420, 294], mane: 18, whisker: 14, expression: 'brace' }),
    key(8, { ...AIR, hip: [332, 341], lean: 11, rearFoot: [251, 494], leadFoot: [407, 452], rearToe: -11, leadToe: 8, rearHand: [335, 327], leadHand: [411, 295], tailLift: 24, tailTurn: 22, mane: 12, whisker: 7 }),
    key(10, { hip: [322, 370], lean: 1, rearFoot: [270, 500], leadFoot: [407, 474], leadToe: 11, leadPlant: false, rearHand: [322, 333], leadHand: [412, 310], tailLift: 5, tailTurn: 7, mane: -11 }),
    key(12, { hip: [330, 366], lean: 9, rearHand: [335, 336], leadHand: [417, 310], tailLift: -13, tailTurn: -18, mane: -12, whisker: -7 }),
    key(15, { hip: [338, 351], lean: 6, rearHand: [332, 320], leadHand: [416, 287], tailLift: -5, tailTurn: -5, mane: 3, whisker: -3 }),
    key(18)
  ],
  defend: [
    key(0, { ...DEFEND, hip: [335, 354], rearGrip: 0.61, leadGrip: 0.53, whisker: -7 }),
    key(2, { ...DEFEND, hip: [314, 366], lean: -11, headPitch: -12, rearHand: [347, 265], leadHand: [382, 241], tailLift: -24, tailTurn: -15, mane: 16, whisker: 15, jaw: 0.31 }),
    key(5, DEFEND),
    key(9, { ...DEFEND, hip: [332, 354], lean: 0, rearHand: [340, 290], leadHand: [411, 266], tailTurn: 10, mane: -10, whisker: -13 }),
    key(14)
  ],
  lowDefend: [
    key(0, LOW_DEFEND),
    key(2, { ...LOW_DEFEND, hip: [307, 425], lean: -4, rearHand: [348, 319], leadHand: [382, 368], headPitch: -12, jaw: 0.33, mane: 14, whisker: 13, tailLift: 11 }),
    key(5, { ...LOW_DEFEND, hip: [317, 420], rearHand: [358, 315], leadHand: [398, 359], tailTurn: 16 }),
    key(9, { ...LOW_DEFEND, hip: [331, 414], rearHand: [342, 350], leadHand: [419, 358], mane: -11, whisker: -6 }),
    key(14, LOW)
  ],
  getup: [
    key(0, PRONE),
    key(2, { ...PRONE, hip: [346, 437], lean: -71, headPitch: 18, rearFoot: [405, 493], rearHand: [250, 452], leadHand: [287, 456], rearAngle: 105, leadAngle: 51, jaw: 0.29, expression: 'effort' }),
    key(4, { ...RISE, hip: [346, 440], lean: -42, rearHand: [261, 468], leadHand: [364, 453], rearAngle: 153, leadAngle: 43, rearFoot: [269, 500], leadFoot: [437, 494], leadPlant: false, tailLift: 47, tailTurn: 24 }),
    key(6, { ...RISE, hip: [330, 424], lean: -8, rearHand: [267, 452], leadHand: [386, 429], rearAngle: 86, leadAngle: 19, rearFoot: [272, 500], leadFoot: [415, 500], tailLift: 14, tailTurn: 19, face: 0.84 }),
    key(8, RISE),
    key(11, { ...RISE, hip: [335, 384], lean: 20, rearHand: [321, 367], leadHand: [420, 326], rearAngle: -38, leadAngle: -43, mane: 15, whisker: 10 }),
    key(14, { hip: [339, 360], lean: 9, rearHand: [329, 326], leadHand: [421, 298], tailTurn: -9, mane: -6, whisker: -5 }),
    key(17)
  ],
  hurt: [
    key(0, { hip: [333, 353], lean: -7, rearHand: [320, 321], leadHand: [399, 295], jaw: 0.44, headPitch: -19, expression: 'hit' }),
    key(2, { hip: [317, 354], lean: -28, neckCurve: -12, rearHand: [258, 321], leadHand: [391, 313], rearGrip: 0.04, leadGrip: 0.11, rearAngle: 175, leadAngle: -42, headPitch: -31, jaw: 0.78, mane: 26, whisker: 25, tailTurn: -15, expression: 'hit' }),
    key(5, { hip: [322, 365], lean: -21, neckCurve: -18, rearHand: [284, 337], leadHand: [397, 332], rearAngle: 131, leadAngle: -35, headPitch: -14, jaw: 0.49, mane: 16, whisker: 20, tailLift: -11, expression: 'hit' }),
    key(8, { hip: [330, 366], lean: 10, neckCurve: 4, rearHand: [322, 344], leadHand: [414, 335], headPitch: 13, jaw: 0.22, mane: -19, whisker: -15, tailLift: 12, tailTurn: 15, expression: 'daze' }),
    key(12, { hip: [338, 354], lean: 4, rearHand: [327, 321], leadHand: [415, 295], headPitch: 2, tailLift: 4, mane: 6, whisker: 3, expression: 'brace' }),
    key(16)
  ],
  bodyHurt: [
    key(0, { hip: [338, 359], lean: 13, rearHand: [346, 350], leadHand: [417, 319], headPitch: 6, jaw: 0.35, expression: 'hit' }),
    key(2, { hip: [322, 374], lean: 39, neckCurve: 6, rearHand: [353, 345], leadHand: [395, 351], rearAngle: 20, leadAngle: 165, rearGrip: 0.45, leadGrip: 0.47, headPitch: 25, jaw: 0.6, tailLift: 26, tailTurn: -11, mane: 19, whisker: 18, expression: 'hit' }),
    key(5, { hip: [323, 382], lean: 34, neckCurve: 4, rearHand: [355, 357], leadHand: [398, 363], rearAngle: 18, leadAngle: 165, headPitch: 18, jaw: 0.42, tailLift: 19, tailTurn: -3, mane: 6, whisker: 7, expression: 'daze' }),
    key(8, { hip: [329, 373], lean: 22, rearHand: [352, 350], leadHand: [406, 343], rearAngle: -19, leadAngle: -117, headPitch: 13, tailLift: -2, tailTurn: 13, mane: -10, whisker: -13, expression: 'brace' }),
    key(12, { hip: [337, 361], lean: 11, rearHand: [338, 337], leadHand: [412, 312], headPitch: 3, tailLift: -10, tailTurn: 7, expression: 'brace' }),
    key(16)
  ],
  fall: [
    key(0, { ...AIR, hip: [346, 353], lean: -38, rearHand: [269, 323], leadHand: [399, 322], rearAngle: 172, leadAngle: -45, headPitch: -37, jaw: 0.69, mane: 24, whisker: 23, expression: 'hit' }),
    key(2, { ...AIR, hip: [357, 353], lean: -63, neckCurve: -9, rearHand: [212, 339], leadHand: [334, 304], rearAngle: 170, leadAngle: -75, rearFoot: [365, 448], leadFoot: [457, 393], headPitch: -28, jaw: 0.76, tailLift: 29, tailTurn: 24, mane: 32, expression: 'hit' }),
    key(4, { ...AIR, hip: [365, 354], lean: -109, neckCurve: 22, rearHand: [207, 397], leadHand: [263, 321], rearAngle: 150, leadAngle: -95, rearFoot: [425, 402], leadFoot: [494, 331], rearToe: 26, leadToe: -27, headPitch: -2, jaw: 0.65, tailLift: 34, tailTurn: 29, expression: 'hit' }),
    key(7, { ...AIR, hip: [368, 374], lean: -102, neckCurve: 32, rearHand: [220, 437], leadHand: [274, 356], rearAngle: 135, leadAngle: -72, rearFoot: [446, 399], leadFoot: [485, 354], rearToe: 28, leadToe: 25, headPitch: 17, jaw: 0.46, tailLift: 39, tailTurn: 38, mane: 31, expression: 'daze' }),
    key(10, { ...AIR, hip: [361, 395], lean: -98, neckCurve: 36, rearHand: [226, 461], leadHand: [306, 381], rearAngle: 136, leadAngle: -82, rearFoot: [456, 418], leadFoot: [499, 408], rearToe: 30, leadToe: 24, headPitch: 21, jaw: 0.38, tailLift: 33, tailTurn: 33, mane: 28, expression: 'daze' }),
    key(13, { ...PRONE, hip: [361, 409], lean: -91, rearFoot: [438, 468], leadFoot: [494, 440], rearHand: [246, 463], leadHand: [306, 417], headPitch: 26, jaw: 0.33 }),
    key(16, { ...PRONE, hip: [359, 426], lean: -89, rearFoot: [420, 483], leadFoot: [485, 466], rearHand: [255, 474], leadHand: [293, 432] }),
    key(19, PRONE)
  ],
  down: [
    key(0, { ...PRONE, hip: [354, 430], lean: -87, rearFoot: [419, 495], leadFoot: [471, 484], headPitch: 24, mane: 28 }),
    key(2, { ...PRONE, hip: [352, 438], rearFoot: [411, 494], leadFoot: [479, 499], headPitch: 24, mane: 28 }),
    key(5, { ...PRONE, hip: [354, 437], headPitch: 21, jaw: 0.23, tailTurn: 34 }),
    key(9, PRONE)
  ],
  grabbed: [
    key(0, { hip: [340, 350], lean: -17, rearHand: [299, 268], leadHand: [425, 276], rearAngle: -126, leadAngle: -48, rearGrip: 0.03, leadGrip: 0.03, headPitch: -14, jaw: 0.59, expression: 'hit' }),
    key(3, { ...AIR, hip: [341, 332], lean: -24, rearHand: [268, 261], leadHand: [408, 247], rearAngle: -144, leadAngle: -38, rearGrip: 0.1, leadGrip: 0.05, rearFoot: [303, 470], leadFoot: [406, 451], rearToe: 28, leadToe: 27, jaw: 0.64, mane: 18, expression: 'hit' }),
    key(7, { ...AIR, hip: [342, 338], lean: -31, rearHand: [246, 279], leadHand: [418, 279], rearAngle: -154, leadAngle: 4, rearGrip: 0.09, leadGrip: 0.08, rearFoot: [275, 452], leadFoot: [415, 461], rearToe: 18, leadToe: 31, headPitch: -17, jaw: 0.72, tailLift: 24, tailTurn: -15, expression: 'hit' }),
    key(12, { ...AIR, hip: [350, 339], lean: -33, rearHand: [256, 304], leadHand: [405, 266], rearAngle: 141, leadAngle: -36, rearFoot: [300, 457], leadFoot: [433, 426], leadToe: 29, headPitch: -13, jaw: 0.5, tailLift: 17, tailTurn: 12, expression: 'hit' }),
    key(17, { ...AIR, hip: [343, 349], lean: -25, rearHand: [262, 298], leadHand: [405, 290], rearAngle: 151, leadAngle: -21, rearFoot: [289, 463], leadFoot: [423, 462], leadToe: 31, tailLift: 21, tailTurn: 24, jaw: 0.41, expression: 'daze' }),
    key(23, { ...AIR, hip: [344, 351], lean: -20, rearHand: [273, 323], leadHand: [401, 312], rearAngle: 111, leadAngle: 23, rearFoot: [299, 474], leadFoot: [405, 480], leadToe: 29, headPitch: 1, tailLift: 18, tailTurn: 19, jaw: 0.23, expression: 'daze' })
  ],
  intro: [
    key(0, { ...BOW, hip: [328, 354], lean: -7, face: 0.51, headPitch: -4, rearHand: [295, 359], leadHand: [381, 350], rearAngle: 75, leadAngle: 69, tailTurn: -15 }),
    key(6, { ...BOW, hip: [333, 357], lean: 3, face: 0.7, headPitch: 9, rearHand: [321, 334], leadHand: [400, 333], rearAngle: -35, leadAngle: -125, mane: -4 }),
    key(12, { ...BOW, hip: [338, 357], lean: 11, rearHand: [352, 325], leadHand: [404, 316], rearAngle: -26, leadAngle: -110 }),
    key(18, { ...BOW, hip: [340, 361], lean: 22, headPitch: 19, tailLift: 9, mane: 10 }),
    key(23, BOW),
    key(28, { ...BOW, hip: [341, 361], lean: 34, headPitch: 24, face: 0.67, tailLift: 24, tailTurn: 24 }),
    key(34, { ...BOW, hip: [338, 354], lean: 19, headPitch: 10, face: 0.84, rearHand: [366, 317], leadHand: [404, 304], tailLift: 22, tailTurn: 26, whisker: 19 }),
    key(41, { hip: [338, 346], lean: 1, rearHand: [339, 299], leadHand: [411, 281], rearAngle: -86, leadAngle: -99, jaw: 0.07, tailLift: 12, tailTurn: 19, mane: -11, whisker: -6, expression: 'smirk' }),
    key(47, { hip: [341, 352], lean: 5, rearHand: [341, 327], leadHand: [426, 301], rearGrip: 0.16, leadGrip: 0.06, tailLift: -6, tailTurn: -9, mane: -8, whisker: -11 }),
    key(53, { hip: [340, 346], rearHand: [332, 316], leadHand: [416, 282], tailTurn: -7, mane: 5, whisker: 5 }),
    key(65)
  ],
  victory: [
    key(0),
    key(5, { ...BOW, hip: [338, 342], lean: 0, rearHand: [310, 345], leadHand: [430, 317], rearAngle: 56, leadAngle: -73, headPitch: -8, face: 0.7 }),
    key(10, { ...BOW, hip: [342, 334], lean: -7, rearHand: [279, 305], leadHand: [435, 269], rearAngle: 162, leadAngle: -71, headPitch: -11, tailLift: 25, tailTurn: -9, jaw: 0.34, expression: 'smirk' }),
    key(15, { hip: [340, 331], lean: -14, rearHand: [235, 275], leadHand: [437, 213], rearAngle: -135, leadAngle: -57, rearGrip: 0.14, leadGrip: 0.07, headPitch: -22, jaw: 0.73, tailLift: 18, tailTurn: -23, mane: 16, whisker: 13, expression: 'laugh' }),
    key(20, { hip: [340, 336], lean: -19, rearHand: [226, 248], leadHand: [418, 192], rearAngle: -135, leadAngle: -68, rearGrip: 0.09, leadGrip: 0.11, headPitch: -26, jaw: 0.94, tailLift: 27, tailTurn: -32, mane: 19, whisker: 16, expression: 'laugh' }),
    key(26, { hip: [341, 343], lean: -11, rearHand: [239, 266], leadHand: [422, 208], rearAngle: -113, leadAngle: -62, rearGrip: 0.11, leadGrip: 0.14, headPitch: -22, jaw: 0.77, tailLift: 37, tailTurn: -21, mane: 14, whisker: 11, expression: 'laugh' }),
    key(33, { hip: [341, 335], lean: -17, rearHand: [251, 281], leadHand: [424, 220], rearAngle: -96, leadAngle: -63, rearGrip: 0.11, leadGrip: 0.19, headPitch: -23, jaw: 0.91, tailLift: 26, tailTurn: -7, mane: 16, whisker: 18, expression: 'laugh' }),
    key(41, { ...BOW, hip: [341, 340], lean: -4, rearHand: [267, 309], leadHand: [415, 267], rearAngle: -18, leadAngle: -66, headPitch: -6, tailLift: 24, tailTurn: 12, mane: -7, whisker: 6, jaw: 0.38 }),
    key(49, { ...BOW, hip: [339, 347], lean: 8, rearHand: [315, 329], leadHand: [414, 305], rearAngle: 34, leadAngle: -63, headPitch: 0, tailLift: 17, tailTurn: 19, jaw: 0.16 }),
    key(57, { ...BOW, hip: [341, 356], lean: 21, headPitch: 14, tailLift: 23, tailTurn: 28, jaw: 0.09 }),
    key(67, { ...BOW, hip: [340, 355], lean: 15, headPitch: 11, tailLift: 20, tailTurn: 24, mane: 7 }),
    key(78, { ...BOW, hip: [339, 348], lean: 4, rearHand: [353, 322], leadHand: [409, 290], headPitch: -5, face: 0.91, tailLift: 10, tailTurn: 5, mane: 1, whisker: -3 }),
    key(91, { ...BOW, hip: [339, 346], lean: 1, rearHand: [350, 321], leadHand: [411, 288], headPitch: -4, face: 0.81, tailLift: 3, tailTurn: 1, mane: -2, whisker: 1 }),
    key(106, { ...BOW, hip: [340, 347], lean: 2, rearHand: [350, 322], leadHand: [411, 290], headPitch: -3, face: 0.86, tailLift: 5, tailTurn: 5, jaw: 0.055 }),
    key(118, { ...BOW, hip: [339, 346], lean: 3, rearHand: [349, 321], leadHand: [412, 288], headPitch: -4, face: 0.84, tailLift: 5, tailTurn: 4, jaw: 0.055 })
  ],
  land: [
    key(0, LAND),
    key(1, { ...LAND, hip: [348, 377], lean: 21, headPitch: 9, rearHand: [349, 358], leadHand: [441, 333], tailLift: -9, mane: 20, whisker: 19 }),
    key(2, { ...LAND, hip: [346, 373], lean: 17, rearHand: [347, 351], leadHand: [437, 325], tailLift: -17, mane: 3 }),
    key(4, { hip: [342, 359], lean: 9, rearHand: [337, 329], leadHand: [426, 296], tailTurn: -11, mane: -4, whisker: -4 }),
    key(6)
  ],
  turn: [
    key(0),
    key(1, { hip: [341, 350], lean: 5, yaw: -0.22, face: 0.65, rearHand: [337, 324], leadHand: [414, 297], tailLift: -8, mane: 9 }),
    key(2, { hip: [342, 355], lean: 4, yaw: -0.49, face: 0.28, rearHand: [344, 335], leadHand: [409, 305], tailLift: -12, tailTurn: 16, mane: 15, whisker: 15 }),
    key(3, { hip: [342, 355], lean: -4, yaw: -0.62, face: 0.08, rearHand: [339, 334], leadHand: [404, 303], tailLift: -6, tailTurn: 20, mane: 15, whisker: 18 }),
    key(4, { hip: [340, 351], lean: 0, yaw: -0.39, face: 0.48, rearHand: [331, 325], leadHand: [414, 296], tailLift: 8, tailTurn: 12, mane: 4, whisker: 11 }),
    key(5, { hip: [340, 349], lean: 1, yaw: -0.15, face: 0.89, rearHand: [330, 319], leadHand: [417, 286], tailLift: 6, tailTurn: 6, mane: -6 }),
    key(6)
  ]
};

const CROSS_LOAD = { hip: [327, 355], lean: -8, face: 0.9, yaw: 0.47, rearHand: [285, 298], leadHand: [405, 267], rearGrip: 0.91, leadGrip: 0.37, rearAngle: -149, leadAngle: -92, neckCurve: 3, tailLift: -9, tailTurn: -12, expression: 'brace' };
const CROSS_HIT = { hip: [365, 359], lean: 36, spine: 95, yaw: -0.51, rearHand: [528, 252], leadHand: [403, 280], rearGrip: 1, leadGrip: 0.54, rearAngle: -4, leadAngle: -75, rearToe: 22, neckCurve: -22, headPitch: 2, jaw: 0.35, tailLift: 14, tailTurn: 4, mane: -19, whisker: -17, expression: 'effort' };
const SWEEP_LOAD = { ...LOW, hip: [320, 424], lean: 23, neckCurve: -18, rearHand: [288, 430], leadHand: [405, 359], rearAngle: 86, leadAngle: -60, leadFoot: [372, 454], leadToe: 20, leadPlant: false, yaw: 0.32, tailLift: 14, tailTurn: 19, expression: 'brace' };
const SWEEP_HIT = { ...LOW, hip: [322, 434], lean: -19, neckCurve: -4, rearHand: [266, 462], leadHand: [388, 353], rearAngle: 96, leadAngle: -77, rearToe: 7, leadFoot: [511, 496], leadToe: -1, leadPlant: false, yaw: 0.58, tailLift: 31, tailTurn: 26, mane: 19, whisker: 14, jaw: 0.36, expression: 'effort' };
const DROP_LOAD = { hip: [329, 352], lean: -12, neckCurve: -4, rearHand: [295, 251], leadHand: [394, 185], leadGrip: 0.39, leadAngle: -84, rearAngle: -112, tailLift: -18, tailTurn: -14, headPitch: -14, jaw: 0.34, expression: 'shout' };
const DROP_HIT = { ...LAND, hip: [363, 393], lean: 46, neckCurve: -14, rearHand: [372, 358], leadHand: [515, 394], leadAngle: 43, leadGrip: 0.93, rearToe: 18, headPitch: 14, mane: -21, whisker: -20, tailLift: 9, tailTurn: 18, jaw: 0.49, expression: 'effort' };
const CLASP = { hip: [355, 361], lean: 24, neckCurve: -14, rearHand: [465, 294], leadHand: [479, 258], rearAngle: -11, leadAngle: -20, rearGrip: 0.22, leadGrip: 0.22, tailLift: -5, tailTurn: -13, jaw: 0.22, expression: 'effort' };
const CAST = { hip: [362, 361], lean: 27, yaw: -0.45, neckCurve: -19, rearHand: [501, 242], leadHand: [489, 278], rearAngle: -8, leadAngle: 20, rearGrip: 0.11, leadGrip: 0.06, tailLift: 13, tailTurn: 20, mane: -19, whisker: -16, jaw: 0.55, expression: 'shout' };

Object.assign(MOVES, {
  cross: [
    key(0), key(1, { ...CROSS_LOAD, hip: [335, 350], lean: -3, rearHand: [307, 305], yaw: 0.23 }),
    key(3, CROSS_LOAD),
    key(5, { ...CROSS_HIT, hip: [359, 355], lean: 32, rearHand: [540, 239], rearAngle: -14, mane: -22 }),
    key(6, CROSS_HIT),
    key(10, { ...CROSS_HIT, hip: [361, 361], lean: 32, yaw: -0.39, rearHand: [503, 274], rearAngle: 17, tailLift: 19, tailTurn: 17, mane: 11, whisker: 4 }),
    key(12, { ...CROSS_HIT, hip: [349, 359], lean: 21, yaw: -0.22, rearHand: [424, 312], rearAngle: 21, tailLift: 22, tailTurn: 24, mane: 16, whisker: 11 }),
    key(15, { hip: [339, 354], lean: 9, rearHand: [347, 316], leadHand: [419, 290], tailTurn: 13, mane: -5, whisker: 5 }),
    key(18, { hip: [337, 347], rearHand: [327, 314], leadHand: [414, 279], tailTurn: -7, mane: -4 }),
    key(21)
  ],
  lowPunch: [
    key(0),
    key(1, { ...LOW, hip: [336, 372], lean: 9, yaw: 0.24, rearHand: [320, 347], leadHand: [405, 329], leadGrip: 0.8, leadAngle: -31, expression: 'brace' }),
    key(2, { ...LOW, hip: [339, 394], lean: 14, yaw: 0.18, rearHand: [326, 371], leadHand: [407, 351], leadGrip: 0.97, leadAngle: -15, tailTurn: -12, expression: 'brace' }),
    key(3, { ...LOW, hip: [351, 416], lean: 29, yaw: -0.35, rearHand: [343, 391], leadHand: [552, 360], leadGrip: 1, leadAngle: 7, tailLift: 17, tailTurn: -7, mane: -15, whisker: -13, jaw: 0.34, expression: 'effort' }),
    key(4, { ...LOW, hip: [354, 413], lean: 26, yaw: -0.37, rearHand: [346, 386], leadHand: [528, 358], leadGrip: 1, leadAngle: -2, tailLift: 15, tailTurn: 6, mane: -14, whisker: -16, jaw: 0.28, expression: 'effort' }),
    key(7, { ...LOW, hip: [351, 416], lean: 22, yaw: -0.26, rearHand: [345, 386], leadHand: [508, 368], leadGrip: 0.85, leadAngle: 12, tailLift: 17, tailTurn: 17, mane: 9, whisker: 4 }),
    key(9, { ...LOW, hip: [343, 413], rearHand: [334, 382], leadHand: [444, 367], leadAngle: -36, leadGrip: 0.45, tailTurn: 13, mane: 8, whisker: 9 }),
    key(12, { ...LOW, hip: [340, 407], leadHand: [434, 346], tailTurn: 5, mane: -5 }),
    key(14, LOW)
  ],
  sweep: [
    key(0, { ...LOW, hip: [337, 371], lean: 11, rearHand: [328, 350], leadHand: [420, 313], tailLift: 1, expression: 'brace' }),
    key(2, { ...SWEEP_LOAD, hip: [330, 398], lean: 18, leadFoot: [392, 487], rearHand: [312, 389], leadHand: [412, 345] }),
    key(4, SWEEP_LOAD),
    key(6, { ...SWEEP_LOAD, hip: [317, 430], lean: 4, leadFoot: [408, 455], rearHand: [265, 453], yaw: 0.5, tailLift: 27, tailTurn: 24, jaw: 0.24 }),
    key(7, { ...SWEEP_HIT, hip: [329, 438], leadFoot: [544, 499], leadToe: 3, mane: 23 }),
    key(8, SWEEP_HIT),
    key(12, { ...SWEEP_HIT, hip: [324, 436], lean: -11, leadFoot: [489, 493], leadToe: 13, tailLift: 29, tailTurn: 29, mane: 8, whisker: 9 }),
    key(15, { ...SWEEP_LOAD, hip: [319, 430], lean: 6, leadFoot: [414, 465], rearHand: [286, 453], tailLift: 16, tailTurn: 21, mane: -9 }),
    key(18, { ...LOW, hip: [324, 425], lean: 8, leadFoot: [399, 485], leadPlant: false, rearHand: [312, 424], leadHand: [422, 370], tailLift: -8, tailTurn: 5 }),
    key(21, { ...LOW, hip: [334, 418], lean: 17, rearHand: [324, 400], leadHand: [432, 359], tailLift: -14, tailTurn: -8 }),
    key(25, LOW), key(30, LOW)
  ],
  jumpPunch: [
    key(0, AIR),
    key(2, { ...AIR, hip: [338, 350], lean: 1, yaw: 0.28, rearHand: [295, 303], leadHand: [405, 263], rearGrip: 0.91, rearAngle: -138, rearFoot: [292, 433], leadFoot: [420, 408], tailLift: 24, tailTurn: 14, expression: 'brace' }),
    key(4, { ...AIR, hip: [356, 342], lean: 34, yaw: -0.5, rearHand: [524, 259], leadHand: [430, 280], rearGrip: 1, rearAngle: 9, rearFoot: [287, 460], leadFoot: [454, 415], tailLift: 33, tailTurn: 21, mane: -15, jaw: 0.4, expression: 'effort' }),
    key(5, { ...AIR, hip: [357, 347], lean: 31, yaw: -0.47, rearHand: [521, 265], leadHand: [423, 280], rearGrip: 1, rearAngle: 7, rearFoot: [293, 467], leadFoot: [452, 422], tailLift: 30, tailTurn: 24, mane: -19, whisker: -17, jaw: 0.47, expression: 'effort' }),
    key(9, { ...AIR, hip: [349, 352], lean: 27, yaw: -0.32, rearHand: [489, 292], leadHand: [420, 282], rearGrip: 0.96, rearAngle: 22, rearFoot: [304, 471], leadFoot: [449, 439], tailLift: 27, tailTurn: 29, mane: 9, whisker: 6, jaw: 0.29, expression: 'effort' }),
    key(15, { ...AIR, hip: [343, 353], lean: 19, rearHand: [414, 313], rearGrip: 0.67, rearAngle: 4, rearFoot: [290, 464], leadFoot: [425, 447], tailLift: 17, tailTurn: 25, mane: 14 }),
    key(19, AIR),
    key(23, { ...AIR, hip: [341, 348], lean: 8, rearFoot: [283, 468], leadFoot: [413, 457], tailLift: 22, tailTurn: 20, headPitch: 5, mane: -10 }),
    key(28, { ...AIR, hip: [340, 348], lean: 9, rearFoot: [277, 486], leadFoot: [402, 483], rearToe: 5, leadToe: -4, headPitch: 5, tailLift: 24, tailTurn: 22, mane: -13, expression: 'brace' }),
    key(34, { ...AIR, hip: [341, 350], lean: 11, rearFoot: [274, 491], leadFoot: [400, 491], rearToe: 3, leadToe: -5, headPitch: 3, tailLift: 19, tailTurn: 22, mane: -10, expression: 'brace' })
  ],
  jumpKick: [
    key(0, AIR),
    key(3, { ...AIR, hip: [328, 346], lean: -12, yaw: 0.31, rearHand: [287, 303], leadHand: [428, 306], rearFoot: [318, 458], leadFoot: [398, 381], leadToe: 39, neckCurve: 4, tailLift: 13, tailTurn: 7, expression: 'brace' }),
    key(5, { ...AIR, hip: [345, 342], lean: -26, yaw: 0.51, rearHand: [266, 315], leadHand: [403, 303], rearFoot: [271, 419], leadFoot: [538, 351], leadToe: -44, neckCurve: 4, jaw: 0.49, tailLift: 20, tailTurn: 17, mane: 21, whisker: 17, expression: 'effort' }),
    key(6, { ...AIR, hip: [344, 340], lean: -24, yaw: 0.47, rearHand: [267, 315], leadHand: [399, 302], rearFoot: [278, 419], leadFoot: [526, 352], leadToe: -44, neckCurve: 5, headPitch: -3, jaw: 0.38, tailLift: 24, tailTurn: 25, mane: 14, whisker: 16, expression: 'effort' }),
    key(10, { ...AIR, hip: [338, 343], lean: -22, yaw: 0.41, rearHand: [270, 319], leadHand: [399, 311], rearFoot: [282, 425], leadFoot: [520, 366], leadToe: 4, tailLift: 29, tailTurn: 28, mane: 6, whisker: 6, expression: 'effort' }),
    key(15, { ...AIR, hip: [338, 351], lean: -12, yaw: 0.23, rearHand: [302, 315], leadHand: [411, 306], rearFoot: [291, 450], leadFoot: [448, 383], leadToe: 18, tailLift: 30, tailTurn: 24, mane: -9, whisker: -6 }),
    key(20, { ...AIR, hip: [339, 355], lean: 2, rearFoot: [290, 467], leadFoot: [425, 434], leadToe: 12, tailLift: 21, tailTurn: 20, headPitch: 10, mane: -15 }),
    key(24, { ...AIR, hip: [339, 352], lean: 9, rearFoot: [282, 480], leadFoot: [411, 462], leadToe: 9, tailLift: 18, tailTurn: 18, mane: -12 }),
    key(28, { ...AIR, hip: [340, 347], lean: 11, rearFoot: [277, 488], leadFoot: [401, 485], rearToe: 6, leadToe: -6, tailLift: 19, tailTurn: 18, expression: 'brace' }),
    key(34, { ...AIR, hip: [342, 353], lean: 13, rearFoot: [274, 494], leadFoot: [401, 491], rearToe: 6, leadToe: -3, tailLift: 21, tailTurn: 17, expression: 'brace' })
  ],
  overhead: [
    key(0),
    key(3, { ...DROP_LOAD, hip: [332, 353], lean: -6, rearHand: [299, 289], leadHand: [406, 250], headPitch: -8, jaw: 0.18, expression: 'brace' }),
    key(7, DROP_LOAD),
    key(11, { ...DROP_LOAD, hip: [337, 332], lean: 1, rearHand: [315, 248], leadHand: [403, 155], leadAngle: -73, rearToe: 14, leadToe: 9, tailTurn: -23, mane: 18, whisker: 15, jaw: 0.57 }),
    key(14, { ...DROP_LOAD, hip: [343, 334], lean: 10, rearHand: [352, 248], leadHand: [469, 164], leadAngle: -39, leadGrip: 0.57, rearToe: 19, tailLift: -22, mane: 20, whisker: 19 }),
    key(17, { ...DROP_LOAD, hip: [354, 353], lean: 23, rearHand: [370, 301], leadHand: [517, 219], leadAngle: -5, leadGrip: 0.83, rearToe: 27, tailTurn: 4, mane: -11, whisker: -10, expression: 'effort' }),
    key(19, { ...DROP_HIT, hip: [363, 384], lean: 48, leadHand: [543, 374], leadAngle: 48 }),
    key(20, DROP_HIT),
    key(24, { ...DROP_HIT, hip: [358, 403], lean: 39, leadHand: [508, 408], leadAngle: 54, jaw: 0.23, mane: 12, whisker: 15 }),
    key(28, { ...LOW, hip: [350, 395], lean: 26, rearHand: [364, 378], leadHand: [464, 373], leadAngle: 15, tailLift: 21, tailTurn: 22, mane: 13 }),
    key(34, { hip: [342, 364], lean: 12, rearHand: [340, 330], leadHand: [430, 307], tailTurn: 8, mane: -9 }),
    key(39)
  ],
  throw: [
    key(0),
    key(2, { ...CLASP, hip: [350, 353], lean: 16, rearHand: [425, 303], leadHand: [452, 265], rearGrip: 0.02, leadGrip: 0.02 }),
    key(4, CLASP),
    key(6, { ...CLASP, hip: [336, 371], lean: 17, rearHand: [435, 310], leadHand: [455, 279], rearGrip: 0.83, leadGrip: 0.81, yaw: 0.19, headPitch: 6, tailTurn: -19 }),
    key(8, { ...CLASP, hip: [326, 380], lean: -1, yaw: 0.34, rearHand: [397, 297], leadHand: [434, 267], rearGrip: 0.96, leadGrip: 0.97, rearAngle: 18, leadAngle: -4, tailLift: 16, tailTurn: -7, jaw: 0.38 }),
    key(10, { ...CLASP, hip: [339, 367], lean: 1, yaw: 0.22, rearHand: [408, 243], leadHand: [448, 222], rearGrip: 0.91, leadGrip: 0.87, rearAngle: -62, leadAngle: -27, headPitch: -13, tailTurn: 15, jaw: 0.41 }),
    key(13, CAST),
    key(16, { ...CAST, hip: [365, 373], lean: 32, yaw: -0.38, rearHand: [487, 282], leadHand: [476, 300], rearAngle: 25, leadAngle: 37, tailLift: 21, tailTurn: 25, mane: 13, whisker: 9, jaw: 0.31, expression: 'effort' }),
    key(20, { ...CAST, hip: [353, 374], lean: 20, yaw: -0.14, rearHand: [412, 325], leadHand: [444, 321], rearAngle: 34, leadAngle: -8, tailLift: 14, tailTurn: 18, mane: 14, whisker: 17, jaw: 0.13, expression: 'guard' }),
    key(25, { hip: [342, 354], lean: 7, rearHand: [338, 328], leadHand: [420, 296], tailTurn: -4, mane: -8, whisker: -4 }),
    key(29)
  ]
});

const COIL = { hip: [340, 360], lean: 8, yaw: 0.23, face: 0.84, neckCurve: -8, rearHand: [349, 333], leadHand: [402, 296], rearAngle: -56, leadAngle: -87, rearGrip: 0.46, leadGrip: 0.44, tailLift: 12, tailTurn: 11, headPitch: 5, expression: 'brace' };
const PIVOT = { ...COIL, hip: [343, 354], lean: -9, yaw: 0.62, face: 0.17, neckCurve: -13, rearHand: [309, 318], leadHand: [377, 299], rearAngle: -130, leadAngle: -92, leadToe: -4, rearToe: 9, tailLift: 14, tailTurn: 5, mane: 16, whisker: 12 };
const THREAD = { ...PIVOT, hip: [347, 363], lean: -19, yaw: 1, face: -0.87, neckCurve: -5, rearHand: [251, 318], leadHand: [360, 279], rearAngle: -151, leadAngle: -123, rearGrip: 0.25, leadGrip: 0.37, rearFacing: -1, leadFacing: -1, rearToe: -3, leadToe: 4, tailLift: 12, tailTurn: -2, mane: 6, whisker: 8, headPitch: -5, jaw: 0.19, jetAngle: 2 };
const DRIVE = { ...LAUNCH, hip: [349, 353], lean: 37, yaw: 0.16, face: 1, neckCurve: -14, rearHand: [316, 339], leadHand: [459, 294], rearAngle: 118, leadAngle: -42, rearGrip: 0.61, leadGrip: 0.47, rearToe: 24, leadFoot: [425, 446], leadToe: -6, leadPlant: false, tailLift: 18, tailTurn: -24, mane: -19, whisker: -15, jaw: 0.38, expression: 'effort', jetAngle: 176 };
const DRIVE_HIT = { ...DRIVE, hip: [361, 350], lean: 16, yaw: 0.18, rearHand: [306, 314], leadHand: [431, 287], rearAngle: 137, leadAngle: -63, rearFoot: [258, 473], rearToe: 34, rearPlant: false, leadFoot: [538, 382], leadToe: -48, tailLift: 15, tailTurn: -18, mane: -22, whisker: -24, jaw: 0.58, expression: 'shout' };
const GEYSER = { ...LOW, hip: [335, 392], lean: 32, yaw: 0.08, neckCurve: -14, rearHand: [331, 379], leadHand: [444, 342], rearGrip: 0.6, leadGrip: 0.48, rearAngle: 24, leadAngle: -39, tailLift: 27, tailTurn: 18, mane: 9, whisker: 7, jaw: 0.2, expression: 'brace', jetAngle: 90 };
const SPRING = { ...GEYSER, hip: [342, 378], lean: 24, rearHand: [325, 337], leadHand: [432, 294], rearAngle: -88, leadAngle: -73, rearFoot: [276, 481], leadFoot: [399, 473], rearToe: 34, leadToe: 31, rearPlant: false, leadPlant: false, tailLift: -6, tailTurn: 31, mane: 22, whisker: 17, headPitch: -11, jaw: 0.62, expression: 'shout' };
const RETREAT_SHOT = { ...THREAD, hip: [333, 374], lean: -27, rearHand: [224, 320], leadHand: [348, 301], rearAngle: -151, leadAngle: -104, rearFoot: [250, 500], leadFoot: [406, 500], rearToe: -5, leadToe: 7, tailLift: 19, tailTurn: 10, mane: 14, whisker: 10, headPitch: -1, jaw: 0.36, jetAngle: 5 };
const TORRENT = { ...THREAD, hip: [346, 374], lean: -31, rearFoot: [244, 500], leadFoot: [419, 500], rearHand: [242, 311], leadHand: [343, 286], rearAngle: -165, leadAngle: -98, rearGrip: 0.72, leadGrip: 0.64, face: -0.92, rearToe: -4, leadToe: 5, tailLift: 23, tailTurn: 12, mane: -13, whisker: -10, headPitch: -9, jaw: 0.69, expression: 'shout', jetAngle: 0 };
const SPOUT_RECOVERY = { ...PIVOT, hip: [333, 375], lean: -14, face: 0.25, neckCurve: -5, rearHand: [312, 347], leadHand: [391, 320], rearAngle: -91, leadAngle: -56, tailLift: -9, tailTurn: -8, mane: 17, whisker: 16, jaw: 0.11 };

Object.assign(MOVES, {
  dud: [
    key(0), key(2, COIL), key(4, PIVOT),
    key(7, { ...THREAD, hip: [345, 368], lean: -12, rearHand: [252, 339], jaw: 0.43, expression: 'effort' }),
    key(8, { ...THREAD, hip: [344, 374], lean: -16, rearHand: [261, 344], headPitch: 12, jaw: 0.05, mane: -7, whisker: -5, expression: 'daze' }),
    key(10, { ...THREAD, hip: [343, 367], lean: 1, yaw: 0.87, face: 0.2, rearHand: [269, 329], leadHand: [388, 318], headPitch: 20, tailLift: -17, jaw: 0.13, expression: 'daze' }),
    key(13, { ...SPOUT_RECOVERY, hip: [333, 367], lean: 9, face: 0.6, headPitch: 11, jaw: 0.07, expression: 'smirk' }),
    key(16, { ...COIL, hip: [338, 358], rearHand: [331, 329], leadHand: [420, 298], headPitch: 3, jaw: 0.06, expression: 'smirk' }), key(21)
  ],
  thread: [
    key(0), key(2, { ...COIL, hip: [338, 352], yaw: 0.14, face: 0.97 }), key(4, COIL),
    key(6, { ...PIVOT, yaw: 0.47, face: 0.56, neckCurve: -5, rearHand: [322, 324], leadHand: [398, 290], tailLift: 20 }), key(8, { ...PIVOT, seatTension: 0.18 }),
    key(11, { ...THREAD, hip: [344, 357], lean: -12, yaw: 0.84, face: -0.56, rearHand: [276, 328], leadHand: [369, 294], tailTurn: 8, tailLift: 16, seatTension: 0.77 }),
    key(13, { ...THREAD, hip: [347, 362], lean: -17, yaw: 0.96, face: -0.73, leadHand: [354, 286], headPitch: -1, seatTension: 0.95 }),
    key(14, { ...THREAD, seatTension: 1 }), key(15, { ...THREAD, seatTension: 1 }),
    key(17, { ...THREAD, hip: [344, 365], lean: -22, headPitch: -7, rearHand: [241, 313], leadHand: [356, 273], tailLift: 19, tailTurn: 5, mane: 13, whisker: 13, jaw: 0.32, expression: 'effort', seatTension: 1 }),
    key(20, { ...THREAD, hip: [343, 367], lean: -20, tailLift: 21, tailTurn: 17, mane: 18, whisker: 16, jaw: 0.2, expression: 'effort', seatTension: 1 }),
    key(22, { ...THREAD, hip: [344, 366], lean: -17, tailLift: 18, tailTurn: 22, mane: 11, whisker: 14, seatTension: 0.91 }),
    key(25, { ...THREAD, hip: [341, 369], lean: -14, yaw: 0.81, face: -0.51, rearHand: [272, 337], leadHand: [380, 302], tailLift: 10, tailTurn: 16, mane: -11, whisker: -8, seatTension: 0.45 }),
    key(28, SPOUT_RECOVERY),
    key(32, { ...COIL, hip: [336, 368], yaw: 0.33, face: 0.71, tailLift: -14, tailTurn: -13, mane: -10, whisker: -8 }),
    key(35, { ...COIL, hip: [339, 356], yaw: 0.13, face: 0.97, tailLift: -5, tailTurn: -9, mane: -4, whisker: -5 }), key(43)
  ],
  rush: [
    key(0), key(2, { ...COIL, hip: [334, 355], lean: 6, yaw: 0.11, rearHand: [310, 334], leadHand: [418, 299] }),
    key(4, { ...LAUNCH, hip: [333, 368], lean: 22, rearHand: [303, 362], leadHand: [427, 328], tailTurn: -17 }),
    key(6, { ...DRIVE, hip: [340, 374], lean: 28, rearToe: 11, leadFoot: [405, 478], leadToe: 18, rearHand: [305, 366], leadHand: [445, 322], mane: -13, jaw: 0.2 }),
    key(8, DRIVE), key(9, DRIVE),
    key(11, { ...DRIVE_HIT, hip: [357, 348], leadFoot: [548, 385], leadToe: -49 }), key(13, DRIVE_HIT),
    key(16, { ...DRIVE_HIT, hip: [359, 353], lean: 19, rearFoot: [267, 464], leadFoot: [532, 394], tailLift: 23, tailTurn: -10, mane: -15, whisker: -16 }),
    key(19, { ...DRIVE_HIT, hip: [356, 354], lean: 23, rearFoot: [276, 472], leadFoot: [503, 415], leadToe: -13, tailLift: 27, tailTurn: 2, mane: 4, whisker: 2, jaw: 0.34 }),
    key(22, { ...DRIVE, hip: [353, 357], lean: 25, rearFoot: [276, 479], leadFoot: [455, 459], rearPlant: false, leadToe: 7, tailLift: 21, tailTurn: 8, mane: 12, whisker: 12 }),
    key(24, { ...LAND, hip: [354, 377], lean: 29, rearFoot: [270, 487], rearToe: 12, rearPlant: false, leadFoot: [418, 500], leadToe: -5, tailLift: -11, tailTurn: 14, mane: 18 }),
    key(26, { ...LAND, hip: [350, 382], lean: 26, tailLift: -17, tailTurn: 9, mane: 14 }),
    key(29, { ...LAUNCH, hip: [345, 373], lean: 16, rearHand: [347, 347], leadHand: [438, 312], tailLift: -11, tailTurn: -6, mane: -11, whisker: -10 }),
    key(32, { hip: [342, 360], lean: 10, rearHand: [340, 332], leadHand: [427, 308], tailLift: -6, tailTurn: -12, mane: -8 }), key(44)
  ],
  geyser: [
    key(0), key(2, { ...GEYSER, hip: [337, 369], lean: 15, rearHand: [327, 347], leadHand: [426, 315], tailLift: 15 }),
    key(4, { ...GEYSER, hip: [335, 384], lean: 23, rearHand: [327, 367], leadHand: [436, 329], tailLift: 22 }),
    key(6, GEYSER), key(7, { ...GEYSER, hip: [339, 385], lean: 28, jaw: 0.42, expression: 'effort' }), key(8, SPRING),
    key(10, { ...SPRING, hip: [345, 365], lean: 19, rearHand: [322, 307], leadHand: [436, 264], rearFoot: [295, 472], leadFoot: [408, 452], leadToe: 16, tailLift: -22, tailTurn: 21, mane: 31, whisker: 21 }),
    key(13, { ...SPRING, hip: [348, 349], lean: 15, rearHand: [325, 282], leadHand: [441, 250], rearFoot: [297, 444], leadFoot: [435, 415], leadToe: -4, headPitch: -5, tailLift: -30, tailTurn: 13, mane: 22, whisker: 16, jaw: 0.37 }),
    key(17, { ...AIR, hip: [349, 346], lean: 21, rearHand: [304, 310], leadHand: [455, 280], rearFoot: [298, 447], leadFoot: [439, 420], headPitch: 9, tailLift: -15, tailTurn: 20, mane: -8, whisker: -6, jaw: 0.21, expression: 'effort', jetAngle: 90 }),
    key(21, { ...AIR, hip: [345, 344], lean: 17, rearHand: [321, 321], leadHand: [439, 291], rearFoot: [289, 475], leadFoot: [416, 457], tailLift: 16, tailTurn: 26, mane: -15, whisker: -16, headPitch: 8, expression: 'brace', jetAngle: 90 }),
    key(26, { ...AIR, hip: [343, 350], lean: 16, rearHand: [346, 331], leadHand: [437, 304], rearFoot: [276, 493], leadFoot: [402, 489], rearToe: 6, leadToe: -6, tailLift: 22, tailTurn: 28, mane: -16, whisker: -17, headPitch: 11, expression: 'brace', jetAngle: 90 }),
    key(43, { ...AIR, hip: [346, 351], lean: 17, rearHand: [346, 335], leadHand: [436, 311], rearFoot: [274, 493], leadFoot: [400, 491], rearToe: 5, leadToe: -6, tailLift: 23, tailTurn: 25, mane: -15, whisker: -15, headPitch: 10, expression: 'brace', jetAngle: 90 })
  ],
  geyserLand: [
    key(0, { ...LAND, hip: [346, 343], lean: 18, rearHand: [346, 335], leadHand: [436, 312], tailLift: 13, tailTurn: 23, mane: 4, whisker: 4, jaw: 0.28 }),
    key(1, { ...LAND, hip: [349, 369], lean: 23, rearHand: [350, 354], leadHand: [442, 332], headPitch: 10, tailLift: 2, tailTurn: 14, mane: 25, whisker: 23 }),
    key(3, { ...LAND, hip: [349, 390], lean: 27, rearHand: [348, 371], leadHand: [446, 347], tailLift: -14, tailTurn: -4, mane: 17, whisker: 15 }),
    key(5, { ...LAND, hip: [345, 386], lean: 19, rearHand: [343, 360], leadHand: [439, 335], tailLift: -21, tailTurn: -14, mane: 6, whisker: 10 }),
    key(7, { hip: [343, 372], lean: 13, rearHand: [339, 345], leadHand: [431, 321], tailLift: -17, tailTurn: -13, mane: -12, whisker: -9 }),
    key(10, { hip: [341, 358], lean: 6, rearHand: [335, 333], leadHand: [420, 304], tailLift: -4, tailTurn: 5, mane: -7, whisker: -7 }),
    key(13, { hip: [341, 350], lean: 3, rearHand: [334, 321], leadHand: [418, 294], tailLift: 3, tailTurn: 4, mane: 4 }), key(17)
  ],
  undertow: [
    key(0), key(2, { ...COIL, hip: [341, 353], lean: 10, yaw: 0.12 }), key(4, COIL),
    key(6, { ...PIVOT, hip: [342, 361], lean: 3, yaw: 0.42, face: 0.6, rearFoot: [276, 495], rearPlant: false, rearToe: 4 }),
    key(8, { ...PIVOT, hip: [330, 355], lean: -1, yaw: 0.57, rearFoot: [231, 481], rearToe: -8, rearPlant: false, tailLift: 25, mane: 19 }),
    key(10, { ...PIVOT, hip: [321, 359], lean: -7, yaw: 0.66, face: -0.26, rearFoot: [239, 495], rearToe: -9, rearPlant: false, leadFoot: [405, 500], leadToe: 21, tailLift: 29, tailTurn: 15, mane: 21 }),
    key(13, { ...RETREAT_SHOT, hip: [325, 373], lean: -18, yaw: 0.84, face: -0.61, rearHand: [246, 333], leadHand: [366, 302], tailTurn: 18, tailLift: 26, jaw: 0.14 }),
    key(15, { ...RETREAT_SHOT, hip: [333, 374], lean: -24, yaw: 0.97, rearHand: [228, 322], jaw: 0.21 }),
    key(16, RETREAT_SHOT), key(17, RETREAT_SHOT),
    key(19, { ...RETREAT_SHOT, hip: [326, 377], lean: -29, rearHand: [218, 324], leadHand: [342, 302], tailLift: 23, tailTurn: 18, jaw: 0.44, expression: 'effort' }),
    key(22, { ...RETREAT_SHOT, hip: [324, 376], lean: -31, rearHand: [213, 327], leadHand: [340, 304], tailLift: 26, tailTurn: 19, jaw: 0.35, expression: 'effort' }),
    key(24, { ...RETREAT_SHOT, hip: [327, 375], lean: -28, rearHand: [228, 329], leadHand: [346, 311], tailLift: 21, tailTurn: 21, jaw: 0.24 }),
    key(26, { ...RETREAT_SHOT, hip: [330, 375], lean: -23, yaw: 0.91, face: -0.71, rearHand: [253, 339], leadHand: [371, 320], tailLift: 13, tailTurn: 16 }),
    key(29, { ...SPOUT_RECOVERY, hip: [331, 374], yaw: 0.72, face: -0.36, rearFoot: [250, 500], leadFoot: [406, 500], rearHand: [275, 346], leadHand: [383, 324] }),
    key(33, { ...SPOUT_RECOVERY, hip: [332, 369], yaw: 0.53, face: 0.22, rearFoot: [255, 492], rearPlant: false, rearToe: 9, leadFoot: [401, 500], tailTurn: -19, mane: -12 }),
    key(38, { ...COIL, hip: [337, 361], yaw: 0.27, face: 0.77, rearHand: [330, 333], leadHand: [411, 307], tailLift: -9, tailTurn: -15, mane: 9 }),
    key(43, { ...COIL, hip: [338, 355], yaw: 0.14, face: 0.91, rearHand: [333, 328], leadHand: [415, 300], tailLift: -5, tailTurn: -7 }), key(59)
  ],
  spillway: [
    key(0), key(2, { ...COIL, hip: [337, 350], lean: 4, yaw: 0.13, rearHand: [318, 310], leadHand: [422, 279] }),
    key(4, { ...COIL, hip: [332, 351], lean: 5, yaw: 0.24, rearHand: [309, 298], leadHand: [416, 267], jaw: 0.24, tailLift: 14 }),
    key(6, { ...COIL, hip: [329, 363], lean: 1, yaw: 0.35, rearHand: [294, 298], leadHand: [406, 268], rearFoot: [254, 485], rearPlant: false, rearToe: -8, jaw: 0.36, tailLift: 22, mane: 12 }),
    key(8, { ...PIVOT, hip: [328, 373], lean: -6, yaw: 0.51, rearFoot: [244, 500], leadFoot: [398, 500], rearHand: [282, 322], leadHand: [394, 286], tailLift: 19, tailTurn: 15 }),
    key(11, { ...PIVOT, hip: [332, 370], lean: -8, yaw: 0.68, face: -0.18, rearFoot: [244, 500], leadFoot: [408, 485], leadPlant: false, leadToe: 6, rearHand: [259, 333], leadHand: [393, 277], tailLift: 12, tailTurn: -5, mane: 19 }),
    key(14, { ...TORRENT, hip: [335, 373], lean: -15, yaw: 0.79, face: -0.44, rearHand: [234, 326], leadHand: [373, 281], tailLift: 10, tailTurn: -9, jaw: 0.35, expression: 'brace' }),
    key(17, { ...TORRENT, hip: [340, 377], lean: -20, yaw: 0.88, face: -0.65, rearHand: [219, 325], leadHand: [359, 275], tailLift: 6, tailTurn: -12, jaw: 0.41, expression: 'brace' }),
    key(20, { ...TORRENT, hip: [344, 381], lean: -23, yaw: 0.96, face: -0.77, rearHand: [229, 319], leadHand: [348, 277], tailLift: 2, tailTurn: -17, jaw: 0.49, expression: 'brace' }),
    key(23, { ...TORRENT, hip: [348, 380], lean: -24, yaw: 1, rearHand: [242, 317], leadHand: [340, 285], tailLift: 6, tailTurn: -10, jaw: 0.57, expression: 'effort' }),
    key(25, TORRENT), key(26, TORRENT),
    key(28, { ...TORRENT, hip: [339, 377], lean: -35, rearHand: [228, 306], leadHand: [335, 281], tailLift: 32, tailTurn: 20, mane: 18, whisker: 15, jaw: 0.84 }),
    key(35, { ...TORRENT, hip: [339, 379], lean: -33, rearHand: [233, 308], leadHand: [338, 282], tailLift: 29, tailTurn: 23, mane: 10, whisker: 10, jaw: 0.66 }),
    key(43, { ...TORRENT, hip: [341, 375], lean: -31, rearHand: [238, 313], leadHand: [343, 283], tailLift: 20, tailTurn: 24, mane: 4, whisker: 3, jaw: 0.58 }),
    key(51, { ...TORRENT, hip: [337, 378], lean: -34, rearHand: [234, 306], leadHand: [334, 279], tailLift: 30, tailTurn: 18, mane: 16, whisker: 14, jaw: 0.81 }),
    key(59, { ...TORRENT, hip: [340, 375], lean: -31, rearHand: [239, 310], leadHand: [341, 285], tailLift: 22, tailTurn: 15, mane: 7, whisker: 9, jaw: 0.63 }),
    key(67, { ...TORRENT, hip: [339, 378], lean: -34, rearHand: [233, 307], leadHand: [338, 284], tailLift: 29, tailTurn: 22, mane: 11, whisker: 12, jaw: 0.74 }),
    key(75, { ...TORRENT, hip: [341, 376], lean: -29, rearHand: [239, 313], leadHand: [343, 282], tailLift: 18, tailTurn: 19, mane: 4, whisker: 4, jaw: 0.53 }),
    key(78, { ...TORRENT, hip: [345, 382], lean: -22, yaw: 0.91, face: -0.75, rearHand: [255, 326], leadHand: [363, 310], tailLift: 11, tailTurn: 14, mane: -12, whisker: -10, jaw: 0.35, expression: 'effort' }),
    key(84, { ...SPOUT_RECOVERY, hip: [342, 383], lean: -11, yaw: 0.72, face: -0.3, rearFoot: [244, 500], leadFoot: [419, 500], rearHand: [284, 350], leadHand: [385, 326], tailLift: -13, tailTurn: -8, mane: -9, whisker: -8, expression: 'brace' }),
    key(88, { ...SPOUT_RECOVERY, hip: [342, 371], lean: -1, yaw: 0.55, face: 0.24, rearFoot: [250, 489], rearPlant: false, leadFoot: [413, 500], rearHand: [302, 348], leadHand: [396, 323], tailLift: -14, tailTurn: -15, mane: 12, whisker: 13 }),
    key(92, { ...COIL, hip: [341, 364], lean: 8, yaw: 0.32, face: 0.65, rearFoot: [272, 500], leadFoot: [406, 491], leadPlant: false, tailLift: -8, tailTurn: -13, mane: 9 }),
    key(96, { ...COIL, hip: [341, 355], lean: 5, yaw: 0.13, face: 0.9, rearHand: [345, 333], leadHand: [414, 298], tailLift: 2, tailTurn: 8, mane: -7, whisker: -3 }), key(104)
  ]
});

const SMEARS = {
  jab: [3, 'farArm'], kick: [7, 'farLeg'], cross: [5, 'nearArm'], lowPunch: [3, 'farArm'],
  sweep: [7, 'farLeg'], jumpPunch: [4, 'nearArm'], jumpKick: [5, 'farLeg'], overhead: [19, 'farArm']
};
const ACTIVE_JETS = {
  thread: [14, 21], rush: [8, 23], geyser: [7, 17], undertow: [16, 24], spillway: [25, 75]
};

function poseFor(move, progress = 0, detail = {}) {
  const positive = clamp(progress);
  if (move === 'walk') return buildPose(stridePose(positive, detail), null, detail.variant);
  const keys = Object.hasOwn(CORE, move) ? CORE[move] : Object.hasOwn(MOVES, move) ? MOVES[move] : null;
  if (!keys) throw new RangeError(`Unknown fighter pose '${move}'`);
  const tick = Number.isFinite(detail.tick) ? detail.tick : positive * keys.at(-1).tick;
  const smearKey = SMEARS[move];
  const smear = smearKey && tick >= smearKey[0] && tick < smearKey[0] + 1 ? { limb: smearKey[1], intensity: 0.93 } : null;
  const pose = buildPose(readKeys(keys, tick), smear, detail.variant);
  const release = ACTIVE_JETS[move];
  pose.jetActive = !!release && tick >= release[0] && tick <= release[1];
  return pose;
}

module.exports = { VIEW, poseFor };
