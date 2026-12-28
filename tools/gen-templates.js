// Pure-Node generator and validator for the 4 archetype motion template sets.
// Generates 512x512 RGBA8 OpenPose/anatomical mannequin PNGs + template.json + archetype.json
// at GY=612 (1280x720 orthographic 3/4 side-on camera) across all 6 covered moves.

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { encodePng, decodePng } = require('./png.js');
const { requireArg, writeFileAtomic } = require('./gen-common.js');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_OUT_DIR = path.join(ROOT, 'art', 'templates');

const CORE_MOVES = ['walk', 'walk-stop', 'guard', 'jump', 'jab', 'kick'];
const CANVAS = {
  width: 512,
  height: 512,
  rootX: 256,
  groundY: 448,
  pixelsPerUnit: 1,
  stageWidth: 1280,
  stageHeight: 720,
  GY: 612
};

const VALID_PHASES = new Set([
  'idle', 'anticipation', 'transition_snap', 'smear', 'contact',
  'apex', 'follow_through', 'recovery', 'guard', 'brake'
]);

const ARCHETYPE_SPECS = {
  agile: {
    archetype: 'agile',
    canonicalScale: 1.36,
    baseScale: 1.36,
    scaleRange: [1.34, 1.40],
    strideLength: 64,
    walkSpeedRange: [4.7, 5.7],
    retreatFactor: 0.78,
    jvRange: [23.0, 24.0],
    targetHeight: 260,
    hipBobRange: [8, 12],
    guardSoles: { G_rear: -64, G_lead: 64, farBootOffsetY: 4 },
    proportions: {
      headHeight: 42, headWidth: 34, neckLen: 10, torsoLen: 78,
      shoulderWidth: 66, pelvisWidth: 46, hipHeight: 132,
      upperArm: 42, forearm: 40, thigh: 68, shin: 66, footLen: 28
    },
    references: ['vip', 'kir'],
    legacyFighters: ['vip'],
    fighters: ['bee', 'pin', 'sku']
  },
  standard: {
    archetype: 'standard',
    canonicalScale: 1.47,
    baseScale: 1.47,
    scaleRange: [1.44, 1.50],
    strideLength: 84,
    walkSpeedRange: [4.1, 4.6],
    retreatFactor: 0.78,
    jvRange: [22.5, 23.0],
    targetHeight: 292,
    hipBobRange: [11, 15],
    guardSoles: { G_rear: -76, G_lead: 76, farBootOffsetY: 2 },
    proportions: {
      headHeight: 44, headWidth: 36, neckLen: 10, torsoLen: 90,
      shoulderWidth: 82, pelvisWidth: 56, hipHeight: 146,
      upperArm: 48, forearm: 46, thigh: 78, shin: 76, footLen: 32
    },
    references: ['rex', 'gas', 'kir'],
    legacyFighters: ['rex', 'gas', 'kir'],
    fighters: ['pep']
  },
  heavy: {
    archetype: 'heavy',
    canonicalScale: 1.58,
    baseScale: 1.58,
    scaleRange: [1.54, 1.70],
    strideLength: 72,
    walkSpeedRange: [3.4, 3.7],
    retreatFactor: 0.78,
    jvRange: [20.0, 21.0],
    targetHeight: 304,
    hipBobRange: [14, 18],
    guardSoles: { G_rear: -90, G_lead: 82, farBootOffsetY: 3 },
    proportions: {
      headHeight: 46, headWidth: 40, neckLen: 10, torsoLen: 98,
      shoulderWidth: 112, pelvisWidth: 76, hipHeight: 148,
      upperArm: 52, forearm: 50, thigh: 78, shin: 76, footLen: 38
    },
    references: ['tit'],
    legacyFighters: ['tit'],
    fighters: ['hip', 'mag']
  },
  quirky: {
    archetype: 'quirky',
    canonicalScale: 1.44,
    baseScale: 1.44,
    scaleRange: [1.39, 1.47],
    strideLength: 64,
    walkSpeedRange: [4.0, 4.6],
    retreatFactor: 0.78,
    jvRange: [21.5, 24.0],
    targetHeight: 280,
    hipBobRange: [12, 17],
    guardSoles: { G_rear: -78, G_lead: 80, farBootOffsetY: 2 },
    proportions: {
      headHeight: 44, headWidth: 36, neckLen: 10, torsoLen: 86,
      shoulderWidth: 72, pelvisWidth: 54, hipHeight: 142,
      upperArm: 46, forearm: 44, thigh: 74, shin: 72, footLen: 34
    },
    references: ['gas', 'vip'],
    legacyFighters: [],
    fighters: ['bot', 'bri', 'hon', 'wiz']
  }
};

function round2(n) {
  return Math.round(n * 100) / 100;
}

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function solve2BoneIK(root, target, l1, l2, prefer = 'forward', clampTarget = false) {
  const dx = target[0] - root[0];
  const dy = target[1] - root[1];
  const rawD = Math.hypot(dx, dy) || 0.001;
  const minD = Math.abs(l1 - l2) + 0.5;
  const maxD = l1 + l2 - 0.5;
  const d = clamp(rawD, minD, maxD);
  const ux = dx / rawD;
  const uy = dy / rawD;
  const end = clampTarget && rawD !== d
    ? [round2(root[0] + ux * d), round2(root[1] + uy * d)]
    : [round2(target[0]), round2(target[1])];
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const px = -uy;
  const py = ux;
  const mPos = [round2(root[0] + ux * a + px * h), round2(root[1] + uy * a + py * h)];
  const mNeg = [round2(root[0] + ux * a - px * h), round2(root[1] + uy * a - py * h)];
  let mid;
  if (prefer === 'forward' || prefer === 1) {
    mid = mPos[0] >= mNeg[0] ? mPos : mNeg;
  } else if (prefer === 'down' || prefer === -1) {
    mid = mPos[1] <= mNeg[1] ? mPos : mNeg;
  } else {
    mid = mPos;
  }
  return { mid, end };
}

function makePoseKinematics(spec, opts) {
  const p = spec.proportions;
  const {
    hip = [0, p.hipHeight - 10],
    torsoLean = 6,
    headOffset = [4, 2],
    rearSoleX = spec.guardSoles.G_rear,
    rearSoleY = spec.guardSoles.farBootOffsetY,
    leadSoleX = spec.guardSoles.G_lead,
    leadSoleY = 0,
    rearFootTilt = 0,
    leadFootTilt = 0,
    leadHandTarget = [58, p.hipHeight + p.torsoLen * 0.65],
    rearHandTarget = [-10, p.hipHeight + p.torsoLen * 0.55],
    leadArmClamp = true,
    rearArmClamp = true,
    leadArmStretch = false,
    lift = 0
  } = opts;

  const hipPos = [round2(hip[0]), round2(hip[1] + lift)];
  const chest = [
    round2(hipPos[0] + torsoLean),
    round2(hipPos[1] + p.torsoLen)
  ];
  const neck = [
    round2(chest[0] + torsoLean * 0.25),
    round2(chest[1] + p.neckLen)
  ];
  const head = [
    round2(neck[0] + headOffset[0]),
    round2(neck[1] + p.headHeight * 0.5 + headOffset[1])
  ];
  const headTop = [round2(head[0]), round2(head[1] + p.headHeight * 0.5)];
  const butt = [round2(hipPos[0] - p.pelvisWidth * 0.36), round2(hipPos[1] - 4)];

  const shoulderHalf = p.shoulderWidth * 0.26;
  const hipHalf = p.pelvisWidth * 0.28;
  const leadShoulder = [round2(chest[0] + shoulderHalf), round2(chest[1] - 2)];
  const rearShoulder = [round2(chest[0] - shoulderHalf), round2(chest[1] + 2)];
  const leadHip = [round2(hipPos[0] + hipHalf), round2(hipPos[1] - 2)];
  const rearHip = [round2(hipPos[0] - hipHalf), round2(hipPos[1] + 2)];

  const ankleH = 18;
  const halfFoot = p.footLen * 0.5;

  const rHeel = [
    round2(rearSoleX - halfFoot * Math.cos(rearFootTilt)),
    round2(rearSoleY + lift + Math.max(0, -halfFoot * Math.sin(rearFootTilt)))
  ];
  const rToe = [
    round2(rearSoleX + halfFoot * Math.cos(rearFootTilt)),
    round2(rearSoleY + lift + Math.max(0, halfFoot * Math.sin(rearFootTilt)))
  ];
  const rearAnkleTarget = [
    round2(rHeel[0] + p.footLen * 0.28),
    round2(Math.max(rHeel[1], rToe[1]) + ankleH)
  ];
  const rLeg = solve2BoneIK(rearHip, rearAnkleTarget, p.thigh, p.shin, +1, false);

  const lHeel = [
    round2(leadSoleX - halfFoot * Math.cos(leadFootTilt)),
    round2(leadSoleY + lift + Math.max(0, -halfFoot * Math.sin(leadFootTilt)))
  ];
  const lToe = [
    round2(leadSoleX + halfFoot * Math.cos(leadFootTilt)),
    round2(leadSoleY + lift + Math.max(0, halfFoot * Math.sin(leadFootTilt)))
  ];
  const leadAnkleTarget = [
    round2(lHeel[0] + p.footLen * 0.28),
    round2(Math.max(lHeel[1], lToe[1]) + ankleH)
  ];
  const lLeg = solve2BoneIK(leadHip, leadAnkleTarget, p.thigh, p.shin, +1, false);

  const lHandGoal = [leadHandTarget[0], leadHandTarget[1] + lift];
  const rHandGoal = [rearHandTarget[0], rearHandTarget[1] + lift];

  let leadElbow;
  let leadWrist;
  let leadHand;
  if (leadArmStretch) {
    leadWrist = [round2(lHandGoal[0] - 10), round2(lHandGoal[1])];
    leadElbow = [
      round2((leadShoulder[0] + leadWrist[0]) * 0.5),
      round2((leadShoulder[1] + leadWrist[1]) * 0.5 - 3)
    ];
    leadHand = [round2(lHandGoal[0]), round2(lHandGoal[1])];
  } else {
    const wristGoal = [lHandGoal[0] - 8, lHandGoal[1]];
    const lArm = solve2BoneIK(leadShoulder, wristGoal, p.upperArm, p.forearm, -1, leadArmClamp);
    leadElbow = lArm.mid;
    leadWrist = lArm.end;
    const wdx = leadWrist[0] - leadElbow[0];
    const wdy = leadWrist[1] - leadElbow[1];
    const wl = Math.hypot(wdx, wdy) || 1;
    leadHand = [round2(leadWrist[0] + (wdx / wl) * 10), round2(leadWrist[1] + (wdy / wl) * 10)];
  }

  const rArm = solve2BoneIK(rearShoulder, [rHandGoal[0] - 6, rHandGoal[1]], p.upperArm, p.forearm, -1, rearArmClamp);
  const rearElbow = rArm.mid;
  const rearWrist = rArm.end;
  const rearHand = [round2(rearWrist[0] + 8), round2(rearWrist[1] + 2)];

  const joints = {
    headTop,
    head,
    neck,
    chest,
    hip: hipPos,
    butt,
    leadShoulder,
    leadElbow,
    leadWrist,
    leadHand,
    rearShoulder,
    rearElbow,
    rearWrist,
    rearHand,
    leadHip,
    leadKnee: lLeg.mid,
    leadAnkle: lLeg.end,
    leadHeel: lHeel,
    leadToe: lToe,
    rearHip,
    rearKnee: rLeg.mid,
    rearAnkle: rLeg.end,
    rearHeel: rHeel,
    rearToe: rToe
  };

  const anchors = {
    head: [round2(head[0]), round2(head[1])],
    hip: [round2(hipPos[0]), round2(hipPos[1])],
    butt: [round2(butt[0]), round2(butt[1])],
    vent: [round2(butt[0] - 4), round2(butt[1]), -1, 0]
  };

  return { joints, anchors };
}

function buildFootPlant(planted, joints, includeBothSoles = false) {
  const rearCenter = round2((joints.rearHeel[0] + joints.rearToe[0]) / 2);
  const leadCenter = round2((joints.leadHeel[0] + joints.leadToe[0]) / 2);
  if (planted === 'none') {
    return { planted: 'none', anchorX: null, anchorY: null, rearX: null, leadX: null };
  }
  if (planted === 'both') {
    return { planted: 'both', anchorX: rearCenter, anchorY: 0, rearX: rearCenter, leadX: leadCenter };
  }
  if (planted === 'rear') {
    return {
      planted: 'rear',
      anchorX: rearCenter,
      anchorY: 0,
      rearX: rearCenter,
      leadX: includeBothSoles ? leadCenter : null
    };
  }
  return {
    planted: 'lead',
    anchorX: leadCenter,
    anchorY: 0,
    rearX: includeBothSoles ? rearCenter : null,
    leadX: leadCenter
  };
}

function computeJointBounds(joints, proportions) {
  const xs = [];
  const ys = [];
  for (const [k, v] of Object.entries(joints)) {
    const padX = k.includes('head') ? proportions.headWidth * 0.5 : 8;
    const padY = k === 'headTop' ? 4 : 6;
    xs.push(v[0] - padX, v[0] + padX);
    ys.push(v[1] - padY, v[1] + padY);
  }
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return {
    minX,
    maxX,
    minY,
    maxY,
    width: round2(maxX - minX),
    height: round2(maxY - minY),
    centerX: round2((minX + maxX) / 2)
  };
}

function buildMoveTemplates(spec) {
  const p = spec.proportions;
  const sc = spec.canonicalScale;
  const L = spec.strideLength;
  const { G_rear, G_lead, farBootOffsetY } = spec.guardSoles;
  const bobMid = (spec.hipBobRange[0] + spec.hipBobRange[1]) * 0.5;
  const standHipY = p.hipHeight - 14;
  const chestY = standHipY + p.torsoLen;

  const guardSpecs = [
    { id: 'guard_01', phase: 'guard', bob: 0, lean: 6, handDx: 0, handDy: 0 },
    { id: 'guard_02', phase: 'guard', bob: -bobMid * 0.35, lean: 7, handDx: 2, handDy: -3 },
    { id: 'guard_03', phase: 'transition_snap', bob: -bobMid * 0.55, lean: 8, handDx: 4, handDy: -5 },
    { id: 'guard_04', phase: 'guard', bob: bobMid * 0.35, lean: 5, handDx: -2, handDy: 4 },
    { id: 'guard_05', phase: 'guard', bob: bobMid * 0.2, lean: 6, handDx: 3, handDy: 2 },
    { id: 'guard_06', phase: 'transition_snap', bob: -bobMid * 0.2, lean: 7, handDx: 1, handDy: -2 }
  ];

  const guardPoses = guardSpecs.map((g, idx) => {
    const k = makePoseKinematics(spec, {
      hip: [0, standHipY + g.bob],
      torsoLean: g.lean,
      headOffset: [5, g.bob * 0.2],
      leadHandTarget: [56 + g.handDx, chestY - 12 + g.handDy],
      rearHandTarget: [-8 + g.handDx * 0.5, chestY - 24 + g.handDy]
    });
    return {
      id: g.id,
      file: g.id + '.png',
      celNumber: idx + 1,
      phase: g.phase,
      smear: false,
      lift: 0,
      pivot: { x: CANVAS.rootX, y: CANVAS.groundY },
      footPlant: buildFootPlant('both', k.joints),
      anchors: k.anchors,
      smearArc: null,
      joints: k.joints
    };
  });

  const guardTimelines = {
    agile: [
      [0, 8, 'guard_01', 'guard'], [8, 5, 'guard_02', 'guard'], [13, 3, 'guard_03', 'transition_snap'],
      [16, 7, 'guard_04', 'guard'], [23, 4, 'guard_05', 'guard'], [27, 2, 'guard_06', 'transition_snap'],
      [29, 6, 'guard_04', 'guard'], [35, 5, 'guard_02', 'guard'], [40, 4, 'guard_01', 'guard']
    ],
    standard: [
      [0, 8, 'guard_01', 'guard'], [8, 5, 'guard_02', 'guard'], [13, 3, 'guard_03', 'transition_snap'],
      [16, 2, 'guard_06', 'transition_snap'], [18, 6, 'guard_04', 'guard'], [24, 4, 'guard_05', 'guard'],
      [28, 7, 'guard_04', 'guard'], [35, 4, 'guard_02', 'guard'], [39, 2, 'guard_03', 'transition_snap'],
      [41, 3, 'guard_05', 'guard'], [44, 4, 'guard_01', 'guard']
    ],
    heavy: [
      [0, 9, 'guard_01', 'guard'], [9, 6, 'guard_02', 'guard'], [15, 7, 'guard_03', 'guard'],
      [22, 10, 'guard_04', 'guard'], [32, 5, 'guard_05', 'follow_through'], [37, 6, 'guard_06', 'guard'],
      [43, 9, 'guard_01', 'guard']
    ],
    quirky: [
      [0, 7, 'guard_01', 'guard'], [7, 5, 'guard_02', 'guard'], [12, 2, 'guard_03', 'transition_snap'],
      [14, 8, 'guard_04', 'guard'], [22, 4, 'guard_05', 'guard'], [26, 2, 'guard_06', 'transition_snap'],
      [28, 8, 'guard_04', 'guard'], [36, 6, 'guard_02', 'guard'], [42, 6, 'guard_01', 'guard']
    ]
  };
  const guardTl = guardTimelines[spec.archetype].map(([tick, duration, pose, phase]) => ({
    tick, duration, pose, phase, footPlantTick: false, brakeTick: false, dust: false
  }));
  const guardCycle = guardTl.reduce((s, e) => s + e.duration, 0);

  // --- WALK (8 poses) ---
  // World-space foot lock: walk_01..04 planted=rear at G_rear; walk_05..08 planted=lead at G_lead+L.
  const walkDurations = {
    agile: [2, 1, 1, 2, 2, 1, 1, 2],
    standard: [3, 2, 1, 3, 3, 2, 1, 3],
    heavy: [3, 3, 1, 3, 3, 3, 1, 3],
    quirky: [2, 2, 1, 2, 2, 2, 1, 2]
  }[spec.archetype];
  const walkTc = walkDurations.reduce((a, b) => a + b, 0);
  const walkStartTicks = [];
  let accTick = 0;
  for (const dur of walkDurations) {
    walkStartTicks.push(accTick);
    accTick += dur;
  }

  // Pelvis X offset smoothly tracks stride transfer so planted ankle stays well inside leg reach.
  const walkCfg = [
    { id: 'walk_01', phase: 'contact', planted: 'both', hipX: 0, hipDy: -2, rX: G_rear, rY: farBootOffsetY, lX: G_lead, lY: 0, lTilt: 0, rTilt: 0, armSwing: 8, fpt: true },
    { id: 'walk_02', phase: 'anticipation', planted: 'rear', hipX: -4, hipDy: -5, rX: G_rear - L * (walkStartTicks[1] / walkTc), rY: farBootOffsetY, lX: G_lead + L * 0.08, lY: 10, lTilt: 0.25, rTilt: 0, armSwing: 14, fpt: false },
    { id: 'walk_03', phase: 'transition_snap', planted: 'rear', hipX: -6, hipDy: -4, rX: G_rear - L * (walkStartTicks[2] / walkTc), rY: farBootOffsetY, lX: G_lead + L * 0.26, lY: 26, lTilt: 0.12, rTilt: 0, armSwing: -6, fpt: false },
    { id: 'walk_04', phase: 'apex', planted: 'rear', hipX: -4, hipDy: bobMid * 0.45, rX: G_rear - L * (walkStartTicks[3] / walkTc), rY: farBootOffsetY, lX: G_lead + L * 0.40, lY: 18, lTilt: -0.18, rTilt: 0, armSwing: -16, fpt: false },
    { id: 'walk_05', phase: 'contact', planted: 'lead', hipX: 18, hipDy: -8, rX: G_rear - L * 0.22, rY: 14, lX: G_lead + L * (1 - walkStartTicks[4] / walkTc), lY: 0, lTilt: 0, rTilt: -0.30, armSwing: -18, fpt: true },
    { id: 'walk_06', phase: 'anticipation', planted: 'lead', hipX: 12, hipDy: -7, rX: G_rear - L * 0.02, rY: 22, lX: G_lead + L * (1 - walkStartTicks[5] / walkTc), lY: 0, lTilt: 0, rTilt: -0.20, armSwing: -8, fpt: false },
    { id: 'walk_07', phase: 'transition_snap', planted: 'lead', hipX: 6, hipDy: bobMid * 0.35, rX: G_rear + L * 0.16, rY: 28, lX: G_lead + L * (1 - walkStartTicks[6] / walkTc), lY: 0, lTilt: 0, rTilt: 0.10, armSwing: 8, fpt: false },
    { id: 'walk_08', phase: 'recovery', planted: 'lead', hipX: 2, hipDy: -1, rX: G_rear + L * 0.06, rY: 12, lX: G_lead + L * (1 - walkStartTicks[7] / walkTc), lY: 0, lTilt: 0, rTilt: 0.05, armSwing: 12, fpt: false }
  ];

  const walkPoses = walkCfg.map((w, idx) => {
    const k = makePoseKinematics(spec, {
      hip: [w.hipX, standHipY + w.hipDy],
      torsoLean: 9,
      headOffset: [6, w.hipDy * 0.2],
      rearSoleX: w.rX,
      rearSoleY: w.rY,
      leadSoleX: w.lX,
      leadSoleY: w.lY,
      rearFootTilt: w.rTilt,
      leadFootTilt: w.lTilt,
      leadHandTarget: [50 + w.armSwing, chestY - 18],
      rearHandTarget: [-8 - w.armSwing * 0.8, chestY - 24]
    });
    return {
      id: w.id,
      file: w.id + '.png',
      celNumber: idx + 1,
      phase: w.phase,
      smear: false,
      lift: 0,
      pivot: { x: CANVAS.rootX, y: CANVAS.groundY },
      footPlant: buildFootPlant(w.planted, k.joints),
      anchors: k.anchors,
      smearArc: null,
      joints: k.joints
    };
  });

  const walkTl = walkCfg.map((w, idx) => ({
    tick: walkStartTicks[idx],
    duration: walkDurations[idx],
    pose: w.id,
    phase: w.phase,
    footPlantTick: w.fpt,
    brakeTick: false,
    dust: w.fpt,
    distance: round3(L * walkStartTicks[idx] / walkTc)
  }));

  // --- WALK-STOP (5 poses) ---
  const stopD1 = Math.round(L * 0.19);
  const stopD2 = Math.round(L * 0.40);
  const stopCfg = [
    { id: 'walk_stop_01', phase: 'brake', planted: 'rear', rX: G_rear, rY: farBootOffsetY, lX: G_lead + stopD1, lY: 0, hipX: Math.round(stopD1 * 0.4), lean: 4, hipDy: -4 },
    { id: 'walk_stop_02', phase: 'brake', planted: 'rear', rX: G_rear, rY: farBootOffsetY, lX: G_lead + stopD2, lY: 0, hipX: Math.round(stopD2 * 0.45), lean: 2, hipDy: -8 },
    { id: 'walk_stop_03', phase: 'transition_snap', planted: 'lead', rX: G_rear - stopD2, rY: farBootOffsetY, lX: G_lead, lY: 0, hipX: -Math.round(stopD2 * 0.45), lean: 4, hipDy: -6 },
    { id: 'walk_stop_04', phase: 'follow_through', planted: 'lead', rX: G_rear - stopD1, rY: farBootOffsetY, lX: G_lead, lY: 0, hipX: -Math.round(stopD1 * 0.4), lean: 5, hipDy: -2 },
    { id: 'walk_stop_05', phase: 'recovery', planted: 'both', rX: G_rear, rY: farBootOffsetY, lX: G_lead, lY: 0, hipX: 0, lean: 6, hipDy: 0 }
  ];
  const walkStopPoses = stopCfg.map((s, idx) => {
    const k = makePoseKinematics(spec, {
      hip: [s.hipX, standHipY + s.hipDy],
      torsoLean: s.lean,
      headOffset: [4, s.hipDy * 0.2],
      rearSoleX: s.rX,
      rearSoleY: s.rY,
      leadSoleX: s.lX,
      leadSoleY: s.lY,
      leadHandTarget: [52, chestY - 16],
      rearHandTarget: [-12, chestY - 22]
    });
    return {
      id: s.id,
      file: s.id + '.png',
      celNumber: idx + 1,
      phase: s.phase,
      smear: false,
      lift: 0,
      pivot: { x: CANVAS.rootX, y: CANVAS.groundY },
      footPlant: buildFootPlant(s.planted, k.joints, true),
      anchors: k.anchors,
      smearArc: null,
      joints: k.joints
    };
  });
  const walkStopTl = [
    { tick: 0, duration: 1, pose: 'walk_stop_01', phase: 'brake', footPlantTick: false, brakeTick: true, dust: true },
    { tick: 1, duration: 1, pose: 'walk_stop_02', phase: 'brake', footPlantTick: false, brakeTick: false, dust: false },
    { tick: 2, duration: 1, pose: 'walk_stop_03', phase: 'transition_snap', footPlantTick: false, brakeTick: false, dust: false },
    { tick: 3, duration: 1, pose: 'walk_stop_04', phase: 'follow_through', footPlantTick: false, brakeTick: false, dust: false },
    { tick: 4, duration: 2, pose: 'walk_stop_05', phase: 'recovery', footPlantTick: true, brakeTick: false, dust: false }
  ];

  // --- JUMP (7 poses) ---
  const jumpCfg = [
    { id: 'jump_01', phase: 'anticipation', planted: 'both', lift: 0, hipY: standHipY - 28, rX: G_rear * 0.85, rY: farBootOffsetY, lX: G_lead * 0.85, lY: 0, lean: 14, hX: 46, hY: chestY - 36 },
    { id: 'jump_02', phase: 'transition_snap', planted: 'none', lift: 8, hipY: standHipY + 2, rX: -36, rY: 0, lX: 34, lY: 6, lean: 4, hX: 42, hY: chestY + 18 },
    { id: 'jump_03', phase: 'follow_through', planted: 'none', lift: 18, hipY: standHipY - 8, rX: -40, rY: 4, lX: 44, lY: 26, lean: 8, hX: 48, hY: chestY + 12 },
    { id: 'jump_04', phase: 'apex', planted: 'none', lift: 32, hipY: standHipY - 16, rX: -38, rY: 16, lX: 46, lY: 28, lean: 10, hX: 50, hY: chestY - 4 },
    { id: 'jump_05', phase: 'follow_through', planted: 'none', lift: 16, hipY: standHipY - 10, rX: -48, rY: 4, lX: 48, lY: 10, lean: 6, hX: 52, hY: chestY - 10 },
    { id: 'jump_06', phase: 'transition_snap', planted: 'none', lift: 4, hipY: standHipY - 4, rX: G_rear * 0.9, rY: 2, lX: G_lead * 0.9, lY: 0, lean: 8, hX: 50, hY: chestY - 18 },
    { id: 'jump_07', phase: 'recovery', planted: 'both', lift: 0, hipY: standHipY - 24, rX: G_rear * 0.92, rY: farBootOffsetY, lX: G_lead * 0.92, lY: 0, lean: 12, hX: 48, hY: chestY - 30 }
  ];
  const jumpPoses = jumpCfg.map((j, idx) => {
    const k = makePoseKinematics(spec, {
      hip: [0, j.hipY],
      torsoLean: j.lean,
      headOffset: [5, 0],
      rearSoleX: j.rX,
      rearSoleY: j.rY,
      leadSoleX: j.lX,
      leadSoleY: j.lY,
      leadHandTarget: [j.hX, j.hY],
      rearHandTarget: [-14, j.hY - 10],
      lift: j.lift
    });
    return {
      id: j.id,
      file: j.id + '.png',
      celNumber: idx + 1,
      phase: j.phase,
      smear: false,
      lift: j.lift,
      pivot: { x: CANVAS.rootX, y: CANVAS.groundY },
      footPlant: buildFootPlant(j.planted, k.joints),
      anchors: k.anchors,
      smearArc: null,
      joints: k.joints
    };
  });
  const jumpDurs = {
    agile: [1, 1, 10, 20, 16, 2, 2],
    standard: [1, 1, 10, 19, 15, 2, 2],
    heavy: [1, 1, 8, 17, 15, 2, 2],
    quirky: [1, 1, 10, 20, 15, 2, 2]
  }[spec.archetype];
  let jt = 0;
  const jumpTl = jumpCfg.map((j, idx) => {
    const dur = jumpDurs[idx];
    const entry = {
      tick: jt,
      duration: dur,
      pose: j.id,
      phase: j.phase,
      footPlantTick: idx === 6,
      brakeTick: false,
      dust: idx === 1 || idx === 6,
      ...(idx <= 1 ? { squashStretch: { sx: 0.93, sy: 1.07 } } : {}),
      ...(idx === 6 ? { squashStretch: { sx: 1.07, sy: 0.93 } } : {})
    };
    jt += dur;
    return entry;
  });

  // --- JAB (8 unique poses, hit ticks 4..7, reach = 86 * sc) ---
  const jabReach = 86 * sc;
  const jabY = 128 * sc;
  const jabCfg = [
    { id: 'jab_01', phase: 'guard', smear: false, hipX: 0, hipDy: 0, lean: 6, handX: 56, handY: chestY - 12, stretch: false },
    { id: 'jab_02', phase: 'anticipation', smear: false, hipX: -4, hipDy: -4, lean: 2, handX: 34, handY: jabY - 8, stretch: false },
    { id: 'jab_03', phase: 'transition_snap', smear: false, hipX: 8, hipDy: -6, lean: 14, handX: round2(jabReach * 0.72), handY: jabY, stretch: false },
    { id: 'jab_04_smear', phase: 'smear', smear: true, hipX: 14, hipDy: -6, lean: 20, handX: round2(jabReach * 1.01), handY: jabY, stretch: true },
    { id: 'jab_05', phase: 'contact', smear: false, hipX: 14, hipDy: -6, lean: 20, handX: round2(jabReach * 0.97), handY: jabY, stretch: false },
    { id: 'jab_06', phase: 'follow_through', smear: false, hipX: 8, hipDy: -4, lean: 12, handX: round2(jabReach * 0.62), handY: jabY - 6, stretch: false },
    { id: 'jab_07', phase: 'recovery', smear: false, hipX: 4, hipDy: -2, lean: 8, handX: round2(jabReach * 0.45), handY: jabY - 12, stretch: false },
    { id: 'jab_08', phase: 'transition_snap', smear: false, hipX: 2, hipDy: -1, lean: 7, handX: round2(jabReach * 0.36), handY: chestY - 14, stretch: false }
  ];
  const jabPoses = jabCfg.map((jb, idx) => {
    const k = makePoseKinematics(spec, {
      hip: [jb.hipX, standHipY + jb.hipDy],
      torsoLean: jb.lean,
      headOffset: [5, jb.hipDy * 0.2],
      leadHandTarget: [jb.handX, jb.handY],
      rearHandTarget: [-14, chestY - 22],
      leadArmClamp: !jb.stretch,
      leadArmStretch: jb.stretch
    });
    const smearArc = jb.smear ? {
      from: [round2(jabReach * 0.72), round2(jabY)],
      ctrl: [round2(jabReach * 0.88), round2(jabY + 12)],
      to: [round2(jabReach * 1.01), round2(jabY)],
      width: 22
    } : null;
    return {
      id: jb.id,
      file: jb.id + '.png',
      celNumber: idx + 1,
      phase: jb.phase,
      smear: jb.smear,
      lift: 0,
      pivot: { x: CANVAS.rootX, y: CANVAS.groundY },
      footPlant: buildFootPlant('both', k.joints),
      anchors: k.anchors,
      smearArc,
      joints: k.joints
    };
  });
  const jabTl = (spec.archetype === 'agile' || spec.archetype === 'quirky')
    ? [
        { tick: 0, duration: 1, pose: 'jab_01', phase: 'guard', footPlantTick: false, brakeTick: false, dust: false },
        { tick: 1, duration: 1, pose: 'jab_02', phase: 'anticipation', footPlantTick: false, brakeTick: false, dust: false },
        { tick: 2, duration: 1, pose: 'jab_03', phase: 'transition_snap', footPlantTick: false, brakeTick: false, dust: false },
        { tick: 3, duration: 1, pose: 'jab_04_smear', phase: 'smear', footPlantTick: false, brakeTick: false, dust: false },
        { tick: 4, duration: 4, pose: 'jab_05', phase: 'contact', footPlantTick: false, brakeTick: false, dust: false },
        { tick: 8, duration: 2, pose: 'jab_06', phase: 'follow_through', footPlantTick: false, brakeTick: false, dust: false },
        { tick: 10, duration: 2, pose: 'jab_07', phase: 'recovery', footPlantTick: false, brakeTick: false, dust: false },
        { tick: 12, duration: 1, pose: 'jab_08', phase: 'transition_snap', footPlantTick: false, brakeTick: false, dust: false },
        { tick: 13, duration: 2, pose: 'jab_01', phase: 'guard', footPlantTick: false, brakeTick: false, dust: false }
      ]
    : [
        { tick: 0, duration: 1, pose: 'jab_01', phase: 'guard', footPlantTick: false, brakeTick: false, dust: false },
        { tick: 1, duration: 1, pose: 'jab_02', phase: 'anticipation', footPlantTick: false, brakeTick: false, dust: false },
        { tick: 2, duration: 1, pose: 'jab_03', phase: 'transition_snap', footPlantTick: false, brakeTick: false, dust: false },
        { tick: 3, duration: 1, pose: 'jab_04_smear', phase: 'smear', footPlantTick: false, brakeTick: false, dust: false },
        { tick: 4, duration: 4, pose: 'jab_05', phase: 'contact', footPlantTick: false, brakeTick: false, dust: false },
        { tick: 8, duration: 3, pose: 'jab_06', phase: 'follow_through', footPlantTick: false, brakeTick: false, dust: false },
        { tick: 11, duration: 2, pose: 'jab_07', phase: 'recovery', footPlantTick: false, brakeTick: false, dust: false },
        { tick: 13, duration: 1, pose: 'jab_08', phase: 'transition_snap', footPlantTick: false, brakeTick: false, dust: false },
        { tick: 14, duration: 1, pose: 'jab_01', phase: 'guard', footPlantTick: false, brakeTick: false, dust: false }
      ];

  // --- KICK (10 unique poses, hit ticks 8..13, reach = 114 * sc + 12u vel compensation) ---
  const kickReach = 114 * sc;
  const kickToeMax = round2(112 * sc + 12);
  const kickY = round2(113 * sc);
  const kickCfg = [
    { id: 'kick_01', phase: 'anticipation', smear: false, planted: 'rear', hipX: -8, hipDy: -4, lean: 2, lX: G_lead - 14, lY: 6, lTilt: 0.2, fpt: false },
    { id: 'kick_02', phase: 'anticipation', smear: false, planted: 'rear', hipX: -12, hipDy: -6, lean: -2, lX: G_lead - 26, lY: 28, lTilt: 0.35, fpt: false },
    { id: 'kick_03', phase: 'anticipation', smear: false, planted: 'rear', hipX: -10, hipDy: -8, lean: -6, lX: 28, lY: 78, lTilt: 0.2, fpt: false },
    { id: 'kick_04', phase: 'transition_snap', smear: false, planted: 'rear', hipX: 16, hipDy: -8, lean: -10, lX: round2(kickReach * 0.70), lY: kickY - 12, lTilt: -0.1, fpt: false },
    { id: 'kick_05_smear', phase: 'smear', smear: true, planted: 'rear', hipX: 28, hipDy: -8, lean: -14, lX: kickToeMax - p.footLen * 0.4, lY: kickY, lTilt: -0.15, fpt: false },
    { id: 'kick_06', phase: 'contact', smear: false, planted: 'rear', hipX: 30, hipDy: -8, lean: -14, lX: kickToeMax - p.footLen * 0.45 - 2, lY: kickY, lTilt: -0.15, fpt: false },
    { id: 'kick_07', phase: 'follow_through', smear: false, planted: 'rear', hipX: 14, hipDy: -6, lean: -6, lX: round2(kickReach * 0.68), lY: kickY - 16, lTilt: 0.1, fpt: false },
    { id: 'kick_08', phase: 'follow_through', smear: false, planted: 'rear', hipX: 4, hipDy: -4, lean: 2, lX: G_lead - 10, lY: 34, lTilt: 0.2, fpt: false },
    { id: 'kick_09', phase: 'recovery', smear: false, planted: 'both', hipX: 2, hipDy: -2, lean: 5, lX: G_lead, lY: 0, lTilt: 0, fpt: true },
    { id: 'kick_10', phase: 'transition_snap', smear: false, planted: 'both', hipX: 0, hipDy: 0, lean: 6, lX: G_lead, lY: 0, lTilt: 0, fpt: false }
  ];
  const kickPoses = kickCfg.map((kc, idx) => {
    const k = makePoseKinematics(spec, {
      hip: [kc.hipX, standHipY + kc.hipDy],
      torsoLean: kc.lean,
      headOffset: [4, 0],
      rearSoleX: G_rear,
      rearSoleY: farBootOffsetY,
      leadSoleX: kc.lX,
      leadSoleY: kc.lY,
      leadFootTilt: kc.lTilt,
      leadHandTarget: [36, chestY - 16],
      rearHandTarget: [-18, chestY - 18]
    });
    const smearArc = kc.smear ? {
      from: [round2(kickReach * 0.68), round2(kickY - 14)],
      ctrl: [round2(kickReach * 0.88), round2(kickY + 18)],
      to: [round2(k.joints.leadToe[0]), round2(k.joints.leadToe[1])],
      width: 28
    } : null;
    return {
      id: kc.id,
      file: kc.id + '.png',
      celNumber: idx + 1,
      phase: kc.phase,
      smear: kc.smear,
      lift: 0,
      pivot: { x: CANVAS.rootX, y: CANVAS.groundY },
      footPlant: buildFootPlant(kc.planted, k.joints),
      anchors: k.anchors,
      smearArc,
      joints: k.joints
    };
  });
  const kickTl = [
    { tick: 0, duration: 2, pose: 'kick_01', phase: 'anticipation', footPlantTick: false, brakeTick: false, dust: false },
    { tick: 2, duration: 2, pose: 'kick_02', phase: 'anticipation', footPlantTick: false, brakeTick: false, dust: false },
    { tick: 4, duration: 2, pose: 'kick_03', phase: 'anticipation', footPlantTick: false, brakeTick: false, dust: false },
    { tick: 6, duration: 1, pose: 'kick_04', phase: 'transition_snap', footPlantTick: false, brakeTick: false, dust: false },
    { tick: 7, duration: 1, pose: 'kick_05_smear', phase: 'smear', footPlantTick: false, brakeTick: false, dust: false },
    { tick: 8, duration: 6, pose: 'kick_06', phase: 'contact', footPlantTick: false, brakeTick: false, dust: false },
    { tick: 14, duration: 2, pose: 'kick_07', phase: 'follow_through', footPlantTick: false, brakeTick: false, dust: false },
    { tick: 16, duration: 3, pose: 'kick_08', phase: 'follow_through', footPlantTick: false, brakeTick: false, dust: false },
    { tick: 19, duration: 3, pose: 'kick_09', phase: 'recovery', footPlantTick: true, brakeTick: false, dust: true },
    { tick: 22, duration: 2, pose: 'kick_10', phase: 'transition_snap', footPlantTick: false, brakeTick: false, dust: false },
    { tick: 24, duration: 4, pose: 'kick_01', phase: 'guard', footPlantTick: false, brakeTick: false, dust: false }
  ];

  const moves = {
    guard: { strideLength: 0, cycleTicks: guardCycle, poses: guardPoses, timeline: guardTl, boxes: { hurt: [[-27, 0, 54, 178]], hit: [] } },
    walk: { strideLength: L, cycleTicks: walkTc, poses: walkPoses, timeline: walkTl, boxes: { hurt: [[-27, 0, 54, 178]], hit: [] } },
    'walk-stop': { strideLength: L, cycleTicks: 6, poses: walkStopPoses, timeline: walkStopTl, boxes: { hurt: [[-27, 0, 54, 178]], hit: [] } },
    jump: { strideLength: 0, cycleTicks: jt, poses: jumpPoses, timeline: jumpTl, boxes: { hurt: [[-27, 0, 54, 128]], hit: [] } },
    jab: { strideLength: 0, cycleTicks: 15, poses: jabPoses, timeline: jabTl, boxes: { hurt: [[-27, 0, 54, 178]], hit: [{ startTick: 4, endTick: 7, box: [14, 112, 72, 32] }] } },
    kick: { strideLength: 0, cycleTicks: 28, poses: kickPoses, timeline: kickTl, boxes: { hurt: [[-27, 0, 54, 178]], hit: [{ startTick: 8, endTick: 13, box: [14, 88, 100, 50] }] } }
  };

  // Compute expectedHeightRatio and centerOffsetX relative to guard_01.
  const guardBounds = computeJointBounds(guardPoses[0].joints, p);
  for (const mv of Object.values(moves)) {
    for (const pose of mv.poses) {
      const b = computeJointBounds(pose.joints, p);
      pose.expectedHeightRatio = round3(b.height / guardBounds.height);
      pose.centerOffsetX = b.centerX;
    }
  }

  return moves;
}

// --- Pure-Node 512x512 RGBA8 SDF Rasterizer ---
function toPx(pt) {
  return [CANVAS.rootX + pt[0], CANVAS.groundY - pt[1]];
}

const INV_255 = 1 / 255;

function blendPixel(buf, w, h, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= w || y >= h || a <= 0) return;
  const i = (y * w + x) * 4;
  if (a >= 255) {
    buf[i] = r;
    buf[i + 1] = g;
    buf[i + 2] = b;
    buf[i + 3] = 255;
    return;
  }
  const da255 = buf[i + 3];
  if (da255 === 0) {
    buf[i] = r;
    buf[i + 1] = g;
    buf[i + 2] = b;
    buf[i + 3] = a;
    return;
  }
  const sa = a * INV_255;
  const invSa = 1 - sa;
  const da = da255 * INV_255;
  const daTerm = da * invSa;
  const outA = sa + daTerm;
  const invOutA = 1 / outA;
  buf[i] = Math.round((r * sa + buf[i] * daTerm) * invOutA);
  buf[i + 1] = Math.round((g * sa + buf[i + 1] * daTerm) * invOutA);
  buf[i + 2] = Math.round((b * sa + buf[i + 2] * daTerm) * invOutA);
  buf[i + 3] = Math.round(outA * 255);
}

function drawCapsule(buf, w, h, p0, p1, r0, r1, color) {
  const [x0, y0] = p0;
  const [x1, y1] = p1;
  const maxR = Math.max(r0, r1) + 2;
  const minX = Math.max(0, Math.floor(Math.min(x0, x1) - maxR));
  const maxX = Math.min(w - 1, Math.ceil(Math.max(x0, x1) + maxR));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1) - maxR));
  const maxY = Math.min(h - 1, Math.ceil(Math.max(y0, y1) + maxR));
  const vx = x1 - x0;
  const vy = y1 - y0;
  const invLen2 = 1 / (vx * vx + vy * vy || 1);
  const dr = r1 - r0;
  const [cr, cg, cb, ca] = color;

  for (let y = minY; y <= maxY; y++) {
    const dy0 = y - y0;
    const dy0vy = dy0 * vy;
    for (let x = minX; x <= maxX; x++) {
      const rawT = ((x - x0) * vx + dy0vy) * invLen2;
      const t = rawT <= 0 ? 0 : (rawT >= 1 ? 1 : rawT);
      const dx = x - (x0 + t * vx);
      const dy = dy0 - t * vy;
      const rad = r0 + dr * t;
      const outer = rad + 0.75;
      const dist2 = dx * dx + dy * dy;
      if (dist2 >= outer * outer) continue;
      const inner = rad - 0.5;
      if (inner > 0 && dist2 <= inner * inner) {
        blendPixel(buf, w, h, x, y, cr, cg, cb, ca);
      } else {
        const d = Math.sqrt(dist2) - rad;
        const cov = d <= -0.5 ? 1 : clamp(0.75 - d, 0, 1);
        blendPixel(buf, w, h, x, y, cr, cg, cb, Math.round(ca * cov));
      }
    }
  }
}

function drawDisc(buf, w, h, center, radius, fillColor, rimColor = null) {
  const [cx, cy] = center;
  const maxR = radius + 3;
  const minX = Math.max(0, Math.floor(cx - maxR));
  const maxX = Math.min(w - 1, Math.ceil(cx + maxR));
  const minY = Math.max(0, Math.floor(cy - maxR));
  const maxY = Math.min(h - 1, Math.ceil(cy + maxR));
  const outer = rimColor ? radius + 1.2 : radius;
  const outer2 = outer * outer;
  const rimInner = radius - 1.5;
  const rimInner2 = rimInner > 0 ? rimInner * rimInner : 0;
  const solidInner = radius - 0.8;
  const solidInner2 = solidInner > 0 ? solidInner * solidInner : 0;
  const [fr, fg, fb, fa] = fillColor;
  for (let y = minY; y <= maxY; y++) {
    const dy = y - cy;
    const dy2 = dy * dy;
    for (let x = minX; x <= maxX; x++) {
      const dx = x - cx;
      const dist2 = dx * dx + dy2;
      if (dist2 > outer2) continue;
      if (rimColor && dist2 >= rimInner2) {
        blendPixel(buf, w, h, x, y, rimColor[0], rimColor[1], rimColor[2], rimColor[3]);
      } else if (dist2 <= solidInner2) {
        blendPixel(buf, w, h, x, y, fr, fg, fb, fa);
      } else if (dist2 <= radius * radius) {
        const dist = Math.sqrt(dist2);
        const cov = clamp(radius + 0.2 - dist, 0, 1);
        blendPixel(buf, w, h, x, y, fr, fg, fb, Math.round(fa * cov));
      }
    }
  }
}

function drawEllipse(buf, w, h, center, rx, ry, fillColor, rimColor) {
  const [cx, cy] = center;
  const minX = Math.max(0, Math.floor(cx - rx - 3));
  const maxX = Math.min(w - 1, Math.ceil(cx + rx + 3));
  const minY = Math.max(0, Math.floor(cy - ry - 3));
  const maxY = Math.min(h - 1, Math.ceil(cy + ry + 3));
  const invRx = 1 / rx;
  const invRy = 1 / ry;
  const outer2 = 1.08 * 1.08;
  const rim2 = 0.86 * 0.86;
  const [fr, fg, fb, fa] = fillColor;
  for (let y = minY; y <= maxY; y++) {
    const ny = (y - cy) * invRy;
    const ny2 = ny * ny;
    if (ny2 > outer2) continue;
    for (let x = minX; x <= maxX; x++) {
      const nx = (x - cx) * invRx;
      const q2 = nx * nx + ny2;
      if (q2 <= outer2) {
        if (rimColor && q2 >= rim2) {
          blendPixel(buf, w, h, x, y, rimColor[0], rimColor[1], rimColor[2], rimColor[3]);
        } else if (q2 < 1.0) {
          blendPixel(buf, w, h, x, y, fr, fg, fb, fa);
        }
      }
    }
  }
}

function drawDiamond(buf, w, h, center, r, color) {
  const cx = Math.round(center[0]);
  const cy = Math.round(center[1]);
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (Math.abs(dx) + Math.abs(dy) <= r) {
        blendPixel(buf, w, h, cx + dx, cy + dy, color[0], color[1], color[2], color[3]);
      }
    }
  }
}

function drawRect(buf, w, h, x, y, rw, rh, color) {
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(w, Math.round(x + rw));
  const y1 = Math.min(h, Math.round(y + rh));
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      blendPixel(buf, w, h, px, py, color[0], color[1], color[2], color[3]);
    }
  }
}

function drawSmearRibbon(buf, w, h, arc) {
  const p0 = toPx(arc.from);
  const p1 = toPx(arc.ctrl);
  const p2 = toPx(arc.to);
  const steps = 18;
  let prev = p0;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const omt = 1 - t;
    const pt = [
      omt * omt * p0[0] + 2 * omt * t * p1[0] + t * t * p2[0],
      omt * omt * p0[1] + 2 * omt * t * p1[1] + t * t * p2[1]
    ];
    const rad = 4 + (arc.width * 0.45) * Math.sin(t * Math.PI);
    drawCapsule(buf, w, h, prev, pt, rad, rad, [255, 110, 25, 155]);
    drawCapsule(buf, w, h, prev, pt, rad * 0.5, rad * 0.5, [255, 238, 68, 225]);
    prev = pt;
  }
}

const FONT_3X5 = {
  '0': [7, 5, 5, 5, 7], '1': [2, 6, 2, 2, 7], '2': [7, 1, 7, 4, 7], '3': [7, 1, 7, 1, 7],
  '4': [5, 5, 7, 1, 1], '5': [7, 4, 7, 1, 7], '6': [7, 4, 7, 5, 7], '7': [7, 1, 2, 2, 2],
  '8': [7, 5, 7, 5, 7], '9': [7, 5, 7, 1, 7], 'A': [2, 5, 7, 5, 5], 'B': [6, 5, 6, 5, 6],
  'C': [7, 4, 4, 4, 7], 'D': [6, 5, 5, 5, 6], 'E': [7, 4, 6, 4, 7], 'F': [7, 4, 6, 4, 4],
  'G': [7, 4, 5, 5, 7], 'H': [5, 5, 7, 5, 5], 'I': [7, 2, 2, 2, 7], 'J': [1, 1, 1, 5, 7],
  'K': [5, 5, 6, 5, 5], 'L': [4, 4, 4, 4, 7], 'M': [5, 7, 5, 5, 5], 'N': [5, 7, 7, 5, 5],
  'O': [7, 5, 5, 5, 7], 'P': [7, 5, 7, 4, 4], 'Q': [7, 5, 5, 7, 1], 'R': [7, 5, 6, 5, 5],
  'S': [7, 4, 7, 1, 7], 'T': [7, 2, 2, 2, 2], 'U': [5, 5, 5, 5, 7], 'V': [5, 5, 5, 5, 2],
  'W': [5, 5, 5, 7, 5], 'X': [5, 5, 2, 5, 5], 'Y': [5, 5, 2, 2, 2], 'Z': [7, 1, 2, 4, 7],
  '-': [0, 0, 7, 0, 0], '_': [0, 0, 0, 0, 7], '=': [0, 7, 0, 7, 0], ' ': [0, 0, 0, 0, 0]
};

function drawMiniText(buf, w, h, x, y, text, color) {
  let cursor = x;
  for (const ch of text.toUpperCase()) {
    const glyph = FONT_3X5[ch] || FONT_3X5[' '];
    for (let row = 0; row < 5; row++) {
      const bits = glyph[row];
      for (let col = 0; col < 3; col++) {
        if ((bits >> (2 - col)) & 1) {
          blendPixel(buf, w, h, cursor + col, y + row, color[0], color[1], color[2], color[3]);
        }
      }
    }
    cursor += 4;
  }
}

function renderPosePng(spec, moveName, pose, bgMode = 'transparent') {
  const { width: w, height: h, rootX, groundY } = CANVAS;
  const buf = Buffer.alloc(w * h * 4);
  if (bgMode === 'dark') {
    for (let i = 0; i < buf.length; i += 4) {
      buf[i] = 24; buf[i + 1] = 20; buf[i + 2] = 36; buf[i + 3] = 255;
    }
  }

  // 1. Floor baseline at groundY (representing GY=612) & 20u ruler ticks
  drawRect(buf, w, h, 16, groundY, w - 32, 2, [110, 100, 136, 255]);
  drawRect(buf, w, h, rootX, groundY - 24, 1, 34, [90, 82, 118, 255]);
  for (let lx = -220; lx <= 220; lx += 20) {
    const gx = rootX + lx;
    const major = lx % 40 === 0;
    drawRect(buf, w, h, gx, groundY, 1, major ? 8 : 4, [130, 120, 165, 255]);
    if (major && lx !== 0) {
      drawMiniText(buf, w, h, gx - 4, groundY + 11, String(Math.abs(lx)), [150, 142, 185, 230]);
    }
  }
  drawRect(buf, w, h, 16, groundY - spec.guardSoles.farBootOffsetY, 14, 1, [245, 175, 50, 220]);

  const j = pose.joints;
  const p = spec.proportions;

  // 2. Rear/far limbs behind torso
  drawCapsule(buf, w, h, toPx(j.rearHip), toPx(j.rearKnee), 10, 8, [36, 120, 204, 235]);
  drawCapsule(buf, w, h, toPx(j.rearKnee), toPx(j.rearAnkle), 8, 6, [46, 184, 204, 235]);
  drawCapsule(buf, w, h, toPx(j.rearHeel), toPx(j.rearToe), 7, 6, [31, 153, 170, 240]);
  drawCapsule(buf, w, h, toPx(j.rearShoulder), toPx(j.rearElbow), 8, 6, [36, 120, 204, 235]);
  drawCapsule(buf, w, h, toPx(j.rearElbow), toPx(j.rearWrist), 6, 5, [46, 184, 204, 235]);
  drawDisc(buf, w, h, toPx(j.rearHand), 6, [31, 153, 170, 240]);

  // 3. Torso volume, pelvis, neck, head
  drawCapsule(buf, w, h, toPx(j.chest), toPx(j.hip), p.shoulderWidth * 0.28, p.pelvisWidth * 0.28, [147, 164, 200, 220]);
  drawCapsule(buf, w, h, toPx(j.chest), toPx(j.hip), p.shoulderWidth * 0.25, p.pelvisWidth * 0.25, [59, 67, 86, 225]);
  drawDisc(buf, w, h, toPx(j.butt), 4, [166, 255, 77, 255]);
  drawCapsule(buf, w, h, toPx(j.chest), toPx(j.head), 7, 6, [224, 154, 54, 230]);
  drawEllipse(buf, w, h, toPx(j.head), p.headWidth * 0.48, p.headHeight * 0.5, [255, 187, 68, 220], [255, 216, 117, 255]);
  drawRect(buf, w, h, toPx(j.head)[0] + p.headWidth * 0.35, toPx(j.head)[1] - 2, 6, 3, [255, 238, 170, 255]);

  // 4. 1-frame smear arc
  if (pose.smear && pose.smearArc) {
    drawSmearRibbon(buf, w, h, pose.smearArc);
  }

  // 5. Lead/near limbs on top
  drawCapsule(buf, w, h, toPx(j.leadHip), toPx(j.leadKnee), 11, 8, [230, 46, 153, 255]);
  drawCapsule(buf, w, h, toPx(j.leadKnee), toPx(j.leadAnkle), 8, 6, [204, 51, 255, 255]);
  drawCapsule(buf, w, h, toPx(j.leadHeel), toPx(j.leadToe), 7, 6, [255, 85, 204, 255]);
  drawCapsule(buf, w, h, toPx(j.leadShoulder), toPx(j.leadElbow), 8, 7, [255, 68, 51, 255]);
  drawCapsule(buf, w, h, toPx(j.leadElbow), toPx(j.leadWrist), 7, 5, [255, 136, 34, 255]);
  drawDisc(buf, w, h, toPx(j.leadHand), 7, [255, 187, 51, 255]);

  // 6. Articulated joint markers
  const jointKeys = [
    'head', 'neck', 'chest', 'hip',
    'leadShoulder', 'leadElbow', 'leadWrist', 'leadHand',
    'rearShoulder', 'rearElbow', 'rearWrist', 'rearHand',
    'leadHip', 'leadKnee', 'leadAnkle',
    'rearHip', 'rearKnee', 'rearAnkle'
  ];
  for (const jk of jointKeys) {
    drawDisc(buf, w, h, toPx(j[jk]), 3, [255, 255, 255, 255], [25, 20, 40, 220]);
  }

  // 7. Foot-plant markers on floor baseline
  if (pose.footPlant.planted !== 'none') {
    const axPx = [rootX + pose.footPlant.anchorX, groundY - pose.footPlant.anchorY];
    drawDiamond(buf, w, h, axPx, 5, [68, 255, 85, 255]);
    if (pose.footPlant.leadX != null && pose.footPlant.leadX !== pose.footPlant.anchorX) {
      drawDiamond(buf, w, h, [rootX + pose.footPlant.leadX, groundY], 5, [51, 230, 255, 255]);
    }
  } else {
    drawMiniText(buf, w, h, rootX - 24, groundY + 12, 'LIFT ' + pose.lift, [110, 235, 255, 255]);
  }

  // 8. Corner badge
  drawMiniText(buf, w, h, 14, 14, `${spec.archetype} ${moveName} ${pose.id}`, [225, 220, 245, 240]);

  return encodePng(w, h, buf);
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const simMovesCache = new Map();

function loadSimMovesOptional(outDir, explicitRootDir) {
  const candidates = [];
  if (explicitRootDir) {
    candidates.push(path.join(path.resolve(explicitRootDir), 'src', 'sim.js'));
  }
  candidates.push(path.join(path.resolve(outDir, '..', '..'), 'src', 'sim.js'));
  candidates.push(path.join(ROOT, 'src', 'sim.js'));

  const simPath = candidates.find(p => fs.existsSync(p));
  if (!simPath) return null;

  const mtimeMs = fs.statSync(simPath).mtimeMs;
  const key = `${simPath}:${mtimeMs}`;
  const cached = simMovesCache.get(key);
  if (cached) return cached;

  const ctx = vm.createContext({ console, Math, Number, Array, Object, Set, Map, JSON });
  ctx.window = ctx;
  ctx.FF = {};
  vm.runInContext(fs.readFileSync(simPath, 'utf8'), ctx, { filename: simPath });
  const simM = ctx.FF?.sim?.M || null;
  if (simM) simMovesCache.set(key, simM);
  return simM;
}

function checkPngHeader512(pngPath) {
  const fd = fs.openSync(pngPath, 'r');
  try {
    const hdr = Buffer.alloc(24);
    const bytesRead = fs.readSync(fd, hdr, 0, 24, 0);
    if (bytesRead < 24 || !hdr.subarray(0, 8).equals(PNG_SIG) || hdr.toString('ascii', 12, 16) !== 'IHDR') {
      throw Error(`${pngPath}: invalid PNG header`);
    }
    const w = hdr.readUInt32BE(16);
    const h = hdr.readUInt32BE(20);
    if (w !== 512 || h !== 512) {
      throw Error(`${pngPath}: expected 512x512 RGBA PNG, got ${w}x${h}`);
    }
  } finally {
    fs.closeSync(fd);
  }
}

function generateTemplates(options = {}) {
  const outDir = path.resolve(options.outDir || DEFAULT_OUT_DIR);
  if (options.archetype !== undefined && !Object.prototype.hasOwnProperty.call(ARCHETYPE_SPECS, options.archetype)) {
    throw Error(`Unknown archetype "${options.archetype}". Expected one of: ${Object.keys(ARCHETYPE_SPECS).join(', ')}`);
  }
  if (options.move !== undefined && !CORE_MOVES.includes(options.move)) {
    throw Error(`Unknown move "${options.move}". Expected one of: ${CORE_MOVES.join(', ')}`);
  }
  const filterArch = options.archetype ? new Set([options.archetype]) : null;
  const filterMove = options.move ? new Set([options.move]) : null;
  const bgMode = options.bg || 'transparent';
  const ifChanged = Boolean(options.ifChanged);
  const generated = [];
  let skippedCount = 0;

  for (const [archName, spec] of Object.entries(ARCHETYPE_SPECS)) {
    if (filterArch && !filterArch.has(archName)) continue;
    const archDir = path.join(outDir, archName);
    fs.mkdirSync(archDir, { recursive: true });

    const archetypeJson = {
      schemaVersion: 1,
      archetype: spec.archetype,
      GY: CANVAS.GY,
      camera: {
        stageWidth: CANVAS.stageWidth,
        stageHeight: CANVAS.stageHeight,
        groundY: CANVAS.GY,
        GY: CANVAS.GY,
        projection: 'orthographic-3quarter-side-on',
        farBootElevationRange: [0, 5],
        templateCanvas: {
          width: CANVAS.width,
          height: CANVAS.height,
          rootX: CANVAS.rootX,
          groundY: CANVAS.groundY,
          pixelsPerUnit: CANVAS.pixelsPerUnit
        }
      },
      canonicalScale: spec.canonicalScale,
      baseScale: spec.baseScale,
      scaleRange: spec.scaleRange,
      strideLength: spec.strideLength,
      walkSpeedRange: spec.walkSpeedRange,
      retreatFactor: spec.retreatFactor,
      jvRange: spec.jvRange,
      targetHeight: spec.targetHeight,
      hipBobRange: spec.hipBobRange,
      guardSoles: spec.guardSoles,
      proportions: spec.proportions,
      references: spec.references,
      fighters: spec.fighters,
      moves: CORE_MOVES.slice()
    };
    const archJsonPath = path.join(archDir, 'archetype.json');
    const archJsonStr = JSON.stringify(archetypeJson, null, 2) + '\n';
    if (!ifChanged || !fs.existsSync(archJsonPath) || fs.readFileSync(archJsonPath, 'utf8') !== archJsonStr) {
      writeFileAtomic(archJsonPath, archJsonStr);
    }

    const moveTemplates = buildMoveTemplates(spec);
    for (const moveName of CORE_MOVES) {
      if (filterMove && !filterMove.has(moveName)) continue;
      const moveSpec = moveTemplates[moveName];
      const moveDir = path.join(archDir, moveName);
      fs.mkdirSync(moveDir, { recursive: true });

      const templateJson = {
        schemaVersion: 1,
        archetype: archName,
        move: moveName,
        canvas: { ...CANVAS },
        ...(bgMode !== 'transparent' ? { bgMode } : {}),
        strideLength: moveSpec.strideLength,
        cycleTicks: moveSpec.cycleTicks,
        boxes: moveSpec.boxes,
        poses: moveSpec.poses,
        timeline: moveSpec.timeline
      };
      const tplJsonPath = path.join(moveDir, 'template.json');
      let existingPoseMap = null;
      if (ifChanged && fs.existsSync(tplJsonPath)) {
        try {
          const prevTpl = JSON.parse(fs.readFileSync(tplJsonPath, 'utf8'));
          const prevBg = prevTpl.bgMode || 'transparent';
          if (prevBg === bgMode && JSON.stringify(prevTpl.canvas) === JSON.stringify(templateJson.canvas) && Array.isArray(prevTpl.poses)) {
            existingPoseMap = new Map(prevTpl.poses.map(p => [p.id, JSON.stringify(p)]));
          }
        } catch {
          existingPoseMap = null;
        }
      }

      // Write all changed pose PNGs atomically FIRST, then write template.json LAST
      for (const pose of moveSpec.poses) {
        const pngPath = path.join(moveDir, pose.file);
        if (
          ifChanged &&
          existingPoseMap &&
          existingPoseMap.get(pose.id) === JSON.stringify(pose) &&
          fs.existsSync(pngPath) &&
          fs.statSync(pngPath).size > 0
        ) {
          skippedCount++;
          continue;
        }
        const pngBuf = renderPosePng(spec, moveName, pose, bgMode);
        writeFileAtomic(pngPath, pngBuf);
        generated.push(pngPath);
      }

      const tplJsonStr = JSON.stringify(templateJson, null, 2) + '\n';
      if (!ifChanged || !fs.existsSync(tplJsonPath) || fs.readFileSync(tplJsonPath, 'utf8') !== tplJsonStr) {
        writeFileAtomic(tplJsonPath, tplJsonStr);
      }
    }
  }

  return {
    outDir,
    generatedCount: generated.length,
    skippedCount,
    archetypes: Object.keys(ARCHETYPE_SPECS),
    moves: CORE_MOVES.slice()
  };
}

function validateTemplates(outDirInput = DEFAULT_OUT_DIR, options = {}) {
  const outDir = path.resolve(outDirInput);
  const quick = Boolean(options.quick);
  const simM = loadSimMovesOptional(outDir, options.rootDir);
  const archNames = Object.keys(ARCHETYPE_SPECS);
  const seenFighters = new Set();
  const seenStrides = new Map();
  let validatedPoses = 0;

  for (const archName of archNames) {
    const archDir = path.join(outDir, archName);
    const archPath = path.join(archDir, 'archetype.json');
    if (!fs.existsSync(archPath)) {
      throw Error(`Missing archetype.json for "${archName}" at ${archPath}`);
    }
    const arch = JSON.parse(fs.readFileSync(archPath, 'utf8'));
    if (arch.archetype !== archName) {
      throw Error(`${archPath}: archetype mismatch "${arch.archetype}" !== "${archName}"`);
    }
    if (arch.camera?.stageWidth !== 1280 || arch.camera?.stageHeight !== 720 || (arch.GY ?? arch.camera?.groundY) !== 612) {
      throw Error(`${archPath}: invalid camera invariant (expected 1280x720, GY=612)`);
    }
    if (!Number.isInteger(arch.strideLength) || arch.strideLength <= 0) {
      throw Error(`${archPath}: strideLength must be positive integer`);
    }
    seenStrides.set(archName, arch.strideLength);
    if (!Array.isArray(arch.fighters) || !arch.fighters.length) {
      throw Error(`${archPath}: fighters[] must be non-empty`);
    }
    for (const fid of arch.fighters) {
      if (seenFighters.has(fid)) throw Error(`Duplicate fighter "${fid}" across archetype partition`);
      seenFighters.add(fid);
    }

    for (const moveName of CORE_MOVES) {
      const moveDir = path.join(archDir, moveName);
      const tplPath = path.join(moveDir, 'template.json');
      if (!fs.existsSync(tplPath)) {
        throw Error(`Missing template.json for ${archName}/${moveName} at ${tplPath}`);
      }
      const tpl = JSON.parse(fs.readFileSync(tplPath, 'utf8'));
      if (tpl.archetype !== archName || tpl.move !== moveName) {
        throw Error(`${tplPath}: archetype/move mismatch`);
      }
      if (!Array.isArray(tpl.poses) || !tpl.poses.length) {
        throw Error(`${tplPath}: poses[] must be non-empty`);
      }
      if (!Array.isArray(tpl.timeline) || !tpl.timeline.length) {
        throw Error(`${tplPath}: timeline[] must be non-empty`);
      }

      const poseMap = new Map();
      for (const pose of tpl.poses) {
        if (poseMap.has(pose.id)) throw Error(`${tplPath}: duplicate pose "${pose.id}"`);
        poseMap.set(pose.id, pose);

        const fp = pose.footPlant;
        if (!fp || !['lead', 'rear', 'both', 'none'].includes(fp.planted)) {
          throw Error(`${tplPath} pose "${pose.id}": invalid footPlant.planted`);
        }
        if (fp.planted === 'none') {
          if (fp.anchorX !== null || fp.anchorY !== null) {
            throw Error(`${tplPath} pose "${pose.id}": anchorX/anchorY must be null when planted === "none"`);
          }
        } else {
          if (!Number.isFinite(fp.anchorX) || !Number.isFinite(fp.anchorY)) {
            throw Error(`${tplPath} pose "${pose.id}": anchorX/anchorY must be finite numbers when planted !== "none"`);
          }
          const soleCenter = fp.planted === 'lead'
            ? (pose.joints.leadHeel[0] + pose.joints.leadToe[0]) / 2
            : (pose.joints.rearHeel[0] + pose.joints.rearToe[0]) / 2;
          if (Math.abs(soleCenter - fp.anchorX) > 1.0) {
            throw Error(`${tplPath} pose "${pose.id}": anchorX (${fp.anchorX}) drifts > 1px from sole center (${soleCenter})`);
          }
        }

        // Bone-length +/-10% invariance on non-smear poses
        if (!pose.smear && arch.proportions && pose.joints) {
          const pr = arch.proportions;
          const j = pose.joints;
          const checks = [
            ['leadThigh', j.leadHip, j.leadKnee, pr.thigh],
            ['leadShin', j.leadKnee, j.leadAnkle, pr.shin],
            ['rearThigh', j.rearHip, j.rearKnee, pr.thigh],
            ['rearShin', j.rearKnee, j.rearAnkle, pr.shin],
            ['leadUpperArm', j.leadShoulder, j.leadElbow, pr.upperArm],
            ['leadForearm', j.leadElbow, j.leadWrist, pr.forearm],
            ['rearUpperArm', j.rearShoulder, j.rearElbow, pr.upperArm],
            ['rearForearm', j.rearElbow, j.rearWrist, pr.forearm]
          ];
          for (const [bName, a, b, expected] of checks) {
            const actual = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (Math.abs(actual - expected) > expected * 0.1 + 0.5) {
              throw Error(`${tplPath} pose "${pose.id}" ${bName} length ${actual.toFixed(2)} drifts >10% from ${expected}`);
            }
          }
        }

        const pngPath = path.join(moveDir, pose.file);
        if (!fs.existsSync(pngPath)) throw Error(`Missing template PNG: ${pngPath}`);
        if (quick) {
          checkPngHeader512(pngPath);
        } else {
          const png = decodePng(pngPath, { alphaCutoff: 64, requireTransparency: true, requireRgba: true });
          if (png.w !== 512 || png.h !== 512) {
            throw Error(`${pngPath}: expected 512x512 RGBA PNG, got ${png.w}x${png.h}`);
          }
          if (png.minAlpha !== 0) {
            throw Error(`${pngPath}: expected transparent background minAlpha === 0, got ${png.minAlpha}`);
          }
          // Check floor baseline ink at groundY = 448
          let floorInk = 0;
          for (let x = 32; x < 480; x++) {
            if (png.pixels[(CANVAS.groundY * 512 + x) * 4 + 3] >= 64) floorInk++;
          }
          if (floorInk < 100) {
            throw Error(`${pngPath}: missing floor baseline guide at y=${CANVAS.groundY}`);
          }
        }
        validatedPoses++;
      }

      let expectedTick = 0;
      let hasSmearEntry = false;
      let hasFootPlantTick = false;
      let hasBrakeTick = false;
      let hasMultiTickHold = false;
      let snapCount = 0;
      const usedPoseIds = new Set();
      for (const entry of tpl.timeline) {
        if (!VALID_PHASES.has(entry.phase)) {
          throw Error(`${tplPath}: invalid timeline phase "${entry.phase}"`);
        }
        if (entry.tick !== expectedTick) {
          throw Error(`${tplPath}: non-contiguous timeline tick ${entry.tick} (expected ${expectedTick})`);
        }
        if (entry.duration >= 2) hasMultiTickHold = true;
        expectedTick += entry.duration;
        const p = poseMap.get(entry.pose);
        if (!p) throw Error(`${tplPath}: timeline references missing pose "${entry.pose}"`);
        usedPoseIds.add(entry.pose);
        if (entry.phase === 'smear') {
          hasSmearEntry = true;
          if (!p.smear) throw Error(`${tplPath}: smear timeline entry references pose "${p.id}" with smear=false`);
          if (entry.duration !== 1) throw Error(`${tplPath}: smear timeline entry must have duration === 1`);
        }
        if (moveName !== 'guard' && (entry.phase === 'transition_snap' || entry.phase === 'smear')) {
          snapCount++;
          if (!Number.isInteger(entry.duration) || entry.duration < 1 || entry.duration > 2) {
            throw Error(`${tplPath}: T1-24 cadence violation — ${entry.phase} "${entry.pose}" duration must be 1..2 ticks, got ${entry.duration}`);
          }
        }
        if (entry.footPlantTick) hasFootPlantTick = true;
        if (entry.brakeTick) hasBrakeTick = true;
      }
      if (expectedTick !== tpl.cycleTicks) {
        throw Error(`${tplPath}: timeline sum ${expectedTick} !== cycleTicks ${tpl.cycleTicks}`);
      }
      if (!hasMultiTickHold) {
        throw Error(`${tplPath}: T1-24 cadence violation — move must hold at least one key pose for >= 2 ticks`);
      }
      if (moveName !== 'guard' && snapCount < 1) {
        throw Error(`${tplPath}: T1-24 cadence violation — non-guard move must include at least one transition_snap or smear entry`);
      }
      for (const p of tpl.poses) {
        if (!usedPoseIds.has(p.id)) {
          throw Error(`${tplPath}: orphan pose "${p.id}" is never referenced in timeline`);
        }
      }
      if (moveName === 'jab' || moveName === 'kick') {
        if (!tpl.poses.some(p => p.smear === true)) {
          throw Error(`${tplPath}: "${moveName}" missing pose with smear: true`);
        }
        if (!hasSmearEntry) {
          throw Error(`${tplPath}: "${moveName}" missing 1-tick smear timeline entry`);
        }
        const firstHitStart = tpl.boxes?.hit?.[0]?.startTick;
        if (!Number.isInteger(firstHitStart)) {
          throw Error(`${tplPath}: "${moveName}" missing boxes.hit[0].startTick`);
        }
        for (const entry of tpl.timeline) {
          if (entry.phase === 'smear' && entry.tick + entry.duration > firstHitStart) {
            throw Error(`${tplPath}: smear timeline entry at tick ${entry.tick} overlaps active hit window (startTick=${firstHitStart})`);
          }
        }
        const simMove = simM?.[moveName];
        if (simMove) {
          if (tpl.cycleTicks !== simMove.dur) {
            throw Error(`${tplPath}: cycleTicks (${tpl.cycleTicks}) does not match src/sim.js M.${moveName}.dur (${simMove.dur})`);
          }
          const simHits = Array.isArray(simMove.hit) ? simMove.hit : [];
          const tplHits = Array.isArray(tpl.boxes?.hit) ? tpl.boxes.hit : [];
          if (tplHits.length !== simHits.length) {
            throw Error(`${tplPath}: boxes.hit length (${tplHits.length}) does not match src/sim.js M.${moveName}.hit (${simHits.length})`);
          }
          for (let i = 0; i < simHits.length; i++) {
            const sh = simHits[i];
            const th = tplHits[i];
            if (th.startTick !== sh.a[0] || th.endTick !== sh.a[1]) {
              throw Error(
                `${tplPath}: boxes.hit[${i}] active window [${th.startTick},${th.endTick}] does not match src/sim.js [${sh.a[0]},${sh.a[1]}]`
              );
            }
            if (!Array.isArray(th.box) || th.box.length !== 4 || th.box.some((v, idx) => v !== sh.b[idx])) {
              throw Error(
                `${tplPath}: boxes.hit[${i}].box ${JSON.stringify(th.box)} does not match src/sim.js ${JSON.stringify(sh.b)}`
              );
            }
          }
        }
      }
      if (moveName === 'walk' && (!hasFootPlantTick || tpl.strideLength <= 0)) {
        throw Error(`${tplPath}: walk must have strideLength > 0 and footPlantTick: true`);
      }
      if (moveName === 'walk-stop' && (!hasBrakeTick || tpl.strideLength <= 0)) {
        throw Error(`${tplPath}: walk-stop must have strideLength > 0 and brakeTick: true`);
      }
    }
  }

  const expected10 = ['bee', 'bot', 'bri', 'hip', 'hon', 'mag', 'pep', 'pin', 'sku', 'wiz'];
  for (const id of expected10) {
    if (!seenFighters.has(id)) {
      throw Error(`Fighter "${id}" missing from archetype partition`);
    }
  }
  return {
    archetypes: archNames.length,
    movesPerArchetype: CORE_MOVES.length,
    validatedPoses,
    quick,
    fighters: [...seenFighters].sort()
  };
}

function printHelp() {
  console.log([
    'Usage: node tools/gen-templates.js [options]',
    '',
    'Options:',
    '  --validate          Validate templates instead of (or after) generating',
    '  --quick             With --validate, check metadata, kinematics, cadence, sim.js & PNG headers without full PNG decode',
    '  --if-changed        Skip re-rasterizing PNGs whose kinematics, canvas, and bgMode are unchanged',
    '  --archetype <name>  Filter generation to one archetype (agile|standard|heavy|quirky)',
    '  --move <name>       Filter generation to one move (walk|walk-stop|guard|jump|jab|kick)',
    '  --bg <mode>         Background mode (transparent|dark)',
    '  --out-dir, --out    Output templates directory (default: art/templates)',
    '  -h, --help          Show this help message'
  ].join('\n'));
}

function parseCli(argv) {
  const args = argv.slice(2);
  const opts = { validate: false, quick: false, ifChanged: false, help: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--validate') opts.validate = true;
    else if (a === '--quick') opts.quick = true;
    else if (a === '--if-changed') opts.ifChanged = true;
    else if (a === '--archetype') { opts.archetype = requireArg(args, i, a); i++; }
    else if (a === '--move') { opts.move = requireArg(args, i, a); i++; }
    else if (a === '--bg') { opts.bg = requireArg(args, i, a); i++; }
    else if (a === '--out-dir' || a === '--out') { opts.outDir = requireArg(args, i, a); i++; }
    else throw Error(`Unknown option: ${a}`);
  }
  return opts;
}

if (require.main === module) {
  try {
    const opts = parseCli(process.argv);
    if (opts.help) {
      printHelp();
      process.exit(0);
    }
    if (opts.validate && !opts.archetype && !opts.move && !opts.bg && !opts.ifChanged) {
      const res = validateTemplates(opts.outDir, { quick: opts.quick });
      console.log(`TEMPLATES VALID${res.quick ? ' (quick)' : ''}: ${res.archetypes} archetypes × ${res.movesPerArchetype} moves (${res.validatedPoses} PNGs)`);
    } else {
      const genRes = generateTemplates(opts);
      const skipMsg = genRes.skippedCount ? `, skipped ${genRes.skippedCount} unchanged` : '';
      console.log(`Generated ${genRes.generatedCount} template PNGs${skipMsg} in ${genRes.outDir}`);
      if (opts.validate) {
        const res = validateTemplates(genRes.outDir, { quick: opts.quick });
        console.log(`TEMPLATES VALID${res.quick ? ' (quick)' : ''}: ${res.archetypes} archetypes × ${res.movesPerArchetype} moves (${res.validatedPoses} PNGs)`);
      }
    }
  } catch (err) {
    console.error('TEMPLATE ERROR: ' + err.message);
    process.exit(1);
  }
}

module.exports = {
  ARCHETYPE_SPECS,
  CORE_MOVES,
  CANVAS,
  solve2BoneIK,
  generateTemplates,
  validateTemplates
};
