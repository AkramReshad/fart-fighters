const fs = require('node:fs');
const path = require('node:path');
const { auditCombat } = require('./balance.js');
const { requireProfile } = require('./profiles.js');

const BODY = ['hip', 'waist', 'chest', 'neck', 'head'];
const LIMBS = {
  nearArm: ['shoulder', 'elbow', 'wrist'], farArm: ['shoulder', 'elbow', 'wrist'],
  nearLeg: ['hip', 'knee', 'ankle', 'contact'], farLeg: ['hip', 'knee', 'ankle', 'contact']
};
const BONES = Object.entries(LIMBS).flatMap(([limb, joints]) =>
  [[limb, joints[0], joints[1]], [limb, joints[1], joints[2]]]
);
const SIDES = ['near', 'far'];
const SOLES = ['nearLeg', 'farLeg'];
const point = value => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const round = value => Math.round(value * 1000) / 1000;
const bounded = (value, lower, upper) => Number.isFinite(value) && value >= lower && value <= upper;

function polyline(points) {
  return Array.isArray(points) && points.length >= 2 && points.every(point);
}

function pathLength(points) {
  let length = 0;
  for (let index = 1; index < points.length; index++) length += distance(points[index - 1], points[index]);
  return length;
}

function whiskerLength(controls) {
  let length = 0;
  for (let index = 0; index < controls.length - 1; index += 3) {
    const [start, a, b, end] = controls.slice(index, index + 4);
    let previous = start;
    for (let step = 1; step <= 12; step++) {
      const t = step / 12;
      const u = 1 - t;
      const next = start.map((value, axis) => value * u ** 3 + 3 * a[axis] * u ** 2 * t +
        3 * b[axis] * u * t ** 2 + end[axis] * t ** 3);
      length += distance(previous, next);
      previous = next;
    }
  }
  return length;
}

function median(values) {
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
}

function hasPose(frame, requireJet) {
  return frame && Number.isInteger(frame.tick) && frame.tick >= 0 &&
    BODY.every(name => point(frame[name])) &&
    Object.entries(LIMBS).every(([limb, joints]) => joints.every(name => point(frame[limb]?.[name]))) &&
    SOLES.every(limb => typeof frame[limb].planted === 'boolean') &&
    (!requireJet || (point(frame.jetOrigin) && point(frame.jetDirection)));
}

function requiredRigParts(frame, requireFeatures) {
  const missing = [];
  if (requireFeatures.includes('tail') && (!polyline(frame.tail) || !polyline(frame.geometry?.tail?.centerline) ||
      !point(frame.geometry.tail?.root) || !point(frame.geometry.tail?.tip))) missing.push('tail');
  if (requireFeatures.includes('whiskers')) {
    const head = frame.geometry?.head;
    const curves = SIDES.map(side => head?.whiskers?.[side]);
    if (!point(head?.root) || !polyline(head.snout) || head.snout.length !== 3 ||
        !curves.every(curve => polyline(curve) && (curve.length - 1) % 3 === 0)) missing.push('head and whiskers');
  }
  if (requireFeatures.includes('limbs') && !SIDES.every(side => {
    const limbs = frame.geometry?.limbs;
    return point(limbs?.[side + 'Arm']?.wrist) && point(limbs?.[side + 'Leg']?.ankle) &&
      point(limbs?.[side + 'Leg']?.sole);
  })) missing.push('hands and feet');
  return missing;
}

function baseline(frames, canvas, features, requireJet) {
  const guard = frames.filter(frame => hasPose(frame, requireJet));
  if (!guard.length) return null;
  const height = median(guard.map(frame => canvas.groundY - frame.head[1]));
  const neck = median(guard.map(frame => distance(frame.neck, frame.head)));
  const bones = BONES.map(([limb, from, to]) =>
    median(guard.map(frame => distance(frame[limb][from], frame[limb][to])))
  );
  if (height <= 0 || neck < height * .015 || bones.some(length => length < height * .06)) return null;
  const tails = features.includes('tail') ? guard.filter(frame => !requiredRigParts(frame, ['tail']).length) : [];
  const whiskers = features.includes('whiskers') ? guard.filter(frame => !requiredRigParts(frame, ['whiskers']).length) : [];
  const tailLength = tails.length ? median(tails.map(frame => pathLength(frame.geometry.tail.centerline))) : null;
  const whiskerLengths = whiskers.length ? Object.fromEntries(
    SIDES.map(side => [side, median(whiskers.map(frame => whiskerLength(frame.geometry.head.whiskers[side])))])
  ) : null;
  const snoutLength = whiskers.length ? median(whiskers.map(frame => pathLength(frame.geometry.head.snout))) : null;
  return { height, neck, bones, tailLength, whiskerLengths, snoutLength };
}

function poseDisplacement(a, b) {
  return Math.max(distance(a.hip, b.hip), distance(a.head, b.head),
    ...Object.keys(LIMBS).map(limb => {
      const endpoint = limb.endsWith('Arm') ? 'wrist' : 'contact';
      return distance(a[limb][endpoint], b[limb][endpoint]);
    }));
}

function auditAttachments(frame, rest, requireFeatures, report) {
  const { height } = rest;
  if (requireFeatures.includes('limbs')) {
    for (const side of SIDES) {
      const arm = side + 'Arm';
      const leg = side + 'Leg';
      const limbs = frame.geometry.limbs;
      if (distance(limbs[arm].wrist, frame[arm].wrist) > height * .025) {
        report('hand-attachment', `The rendered ${side} hand pulls away from its wrist.`, { landmark: arm });
      }
      if (distance(limbs[leg].ankle, frame[leg].ankle) > height * .025 ||
          distance(limbs[leg].sole, frame[leg].contact) > height * .025) {
        report('foot-attachment', `The rendered ${side} foot pulls away from its ankle or sole contact.`, { landmark: leg });
      }
    }
  }
  if (requireFeatures.includes('tail')) {
    const { root, centerline, tip } = frame.geometry.tail;
    const length = pathLength(centerline);
    const attached = distance(root, frame.tail[0]) <= height * .035 &&
      distance(root, centerline[0]) <= height * .035 &&
      distance(tip, centerline.at(-1)) <= height * .035 &&
      frame.tail.every(joint => centerline.some(sample => distance(joint, sample) <= height * .035));
    if (!attached) report('tail-attachment', 'The rendered tail separates from its hip root or articulated centerline.');
    if ((rest.tailLength !== null && !bounded(length, rest.tailLength * .48, rest.tailLength * 1.3)) ||
        !bounded(length, height * .35, height * 1.85)) {
      report('tail-length', 'The rendered tail changes length beyond normal turning and foreshortening.',
        { measured: round(length), guard: round(rest.tailLength) });
    }
  }
  if (requireFeatures.includes('whiskers')) {
    const { root, snout, whiskers } = frame.geometry.head;
    const frontal = Math.abs(frame.headFacing ?? 1) < .4;
    if (distance(root, frame.head) > height * .035) report('head-attachment', 'The rendered head has drifted away from the neck rig.');
    const snoutTravel = pathLength(snout);
    const snoutLimit = frontal ? [height * .035, height * .22]
      : [rest.snoutLength * .6, rest.snoutLength * 1.27];
    if ((frontal || rest.snoutLength !== null) && !bounded(snoutTravel, ...snoutLimit)) {
      report('snout-proportions', 'The snout changes size beyond the head turn envelope.',
        { measured: round(snoutTravel), guard: rest.snoutLength === null ? null : round(rest.snoutLength) });
    }
    for (const side of SIDES) {
      const line = whiskers[side];
      const length = whiskerLength(line);
      if (distance(snout.at(-1), line[0]) > height * .16) {
        report('whisker-attachment', `The ${side} whisker is disconnected from the snout.`, { landmark: side });
      }
      const expected = rest.whiskerLengths?.[frontal ? 'far' : side];
      if ((expected && !bounded(length, expected * .58, expected * 1.3)) ||
          !bounded(length, height * .12, height * .75)) {
        report('whisker-length', `The ${side} whisker changes length beyond its guard and turn envelope.`,
          { landmark: side, measured: round(length), guard: expected ? round(expected) : null });
      }
    }
  }
}

function auditRegistration(frame, anchors, canvas, requireJet, report) {
  const project = ([x, y]) => [(x - canvas.originX) * canvas.worldScale, (canvas.groundY - y) * canvas.worldScale];
  const names = [['head', frame.head], ['hip', frame.hip]];
  if (requireJet) names.push(['vent', frame.jetOrigin]);
  for (const [name, source] of names) {
    const anchor = Array.isArray(anchors?.[name]) ? anchors[name].slice(0, 2) : null;
    if (!point(anchor) || distance(anchor, project(source)) > .15) {
      report('anchor-registration', `The runtime ${name} anchor disagrees with the rendered rig position.`, { landmark: name });
    }
  }
  if (requireJet && (!Array.isArray(anchors?.vent) || anchors.vent.length !== 4 ||
      !anchors.vent.every(Number.isFinite) || distance(anchors.vent.slice(2), frame.jetDirection) > .015)) {
    report('vent-direction', 'The runtime outlet direction disagrees with the rendered rig.');
  }
  const { nearLeg: rear, farLeg: lead } = frame;
  for (const [side, leg] of [['rear', rear], ['lead', lead]]) {
    const anchor = anchors?.feet?.[side];
    if (!point(anchor) || distance(anchor, project(leg.contact)) > .15) {
      report('foot-registration', `The runtime ${side} foot anchor disagrees with the rendered contact.`, { landmark: side });
    }
  }
}

function auditRig({ rig, anchors, anatomy = 'biped', requireJet = false, requireFeatures = [], requiredClips = ['guard'] }) {
  const diagnostics = [];
  const metrics = { clips: {} };
  const reported = new Set();
  const report = (code, issue, details = {}) => {
    const key = [code, details.move, details.landmark].join('/');
    if (reported.has(key)) return;
    reported.add(key);
    diagnostics.push({ stage: 'anatomy', code, issue, ...details });
  };
  const { clips, canvas } = rig || {};
  if (anatomy !== 'biped' || rig?.schemaVersion !== 1 || !clips || typeof clips !== 'object' ||
      Array.isArray(clips) || !canvas ||
      !bounded(canvas.width, 1, 8192) || !bounded(canvas.height, 1, 8192) ||
      !bounded(canvas.originX, 0, canvas.width) || !bounded(canvas.groundY, 0, canvas.height) ||
      !bounded(canvas.worldScale, .01, 4)) {
    report('invalid-rig', 'The exported rig is missing a supported biped schema or a usable source canvas.');
    return { diagnostics, metrics };
  }
  if (anchors !== undefined && (!anchors || typeof anchors !== 'object' || Array.isArray(anchors))) {
    report('invalid-anchor-map', 'The runtime attachment evidence is missing its clip-to-drawing map.');
    return { diagnostics, metrics };
  }
  for (const move of requiredClips) {
    if (!Array.isArray(clips[move]) || clips[move].length < 2) {
      report('missing-motion-clip', `The rendered ${move} clip needs multiple authored drawings.`, { move });
    }
  }
  const rest = baseline(Array.isArray(clips.guard) ? clips.guard : [], canvas, requireFeatures, requireJet);
  if (!rest) {
    report('invalid-guard-reference', 'The standing guard has no complete pose with usable head, limb and attachment geometry.', { move: 'guard' });
    return { diagnostics, metrics };
  }
  metrics.guardHeight = round(rest.height);

  for (const [move, frames] of Object.entries(clips)) {
    if (!Array.isArray(frames) || !frames.length) {
      report('invalid-clip', `The rendered ${move} clip has no poses.`, { move });
      continue;
    }
    if (anchors && anchors[move]?.length !== frames.length) {
      report('anchor-coverage', `The runtime anchor list for ${move} does not cover all rendered drawings.`, { move });
    }
    let previous = null;
    let first = null;
    let maxTravel = 0;
    let maxPlantError = 0;
    let supportedFrames = 0;
    for (const [index, frame] of frames.entries()) {
      const tick = frame?.tick;
      const problem = (code, issue, details) => report(code, issue, { move, tick, drawing: index + 1, ...details });
      if (!hasPose(frame, requireJet) || (previous && tick <= previous.tick)) {
        problem('invalid-pose', 'The drawing is missing finite body joints or its exposure tick is out of order.');
        continue;
      }
      const missing = requiredRigParts(frame, requireFeatures);
      if (missing.length) {
        problem('missing-attachment-geometry', `The rendered drawing does not export geometry for ${missing.join(' and ')}.`);
      } else {
        auditAttachments(frame, rest, requireFeatures, problem);
      }
      if (anchors) auditRegistration(frame, anchors[move]?.[index], canvas, requireJet, problem);

      const smear = Boolean(frame.smear) || frame.phase === 'smear';
      BONES.forEach(([limb, from, to], index) => {
        const length = distance(frame[limb][from], frame[limb][to]);
        const reference = rest.bones[index];
        const upper = smear ? 1.32 : 1.11;
        if (!bounded(length, reference * .89, reference * upper)) {
          problem('bone-length', `The ${limb} changes length between its ${from} and ${to} joints.`,
            { landmark: limb + '.' + to, measured: round(length), guard: round(reference) });
        }
      });
      const neck = distance(frame.neck, frame.head);
      if (!bounded(neck, rest.neck * .75, rest.neck * 1.25)) {
        problem('neck-length', 'The head changes its distance from the neck through the motion.',
          { measured: round(neck), guard: round(rest.neck) });
      }
      if (requireJet) {
        const outlet = distance(frame.hip, frame.jetOrigin);
        if (!bounded(outlet, rest.height * .025, rest.height * .24)) {
          problem('vent-anatomy', 'The release outlet leaves the rear pelvis attachment area.',
            { measured: round(outlet), landmark: 'vent' });
        }
      }

      const supports = SOLES.filter(limb => frame[limb].planted);
      supportedFrames += Number(supports.length > 0);
      for (const limb of supports) {
        const foot = frame[limb].contact;
        const error = Math.abs(foot[1] - canvas.groundY);
        maxPlantError = Math.max(maxPlantError, error);
        const tolerance = rest.height * .038;
        if (error > tolerance) {
          problem('foot-plant-height', `The ${limb} marks a planted foot away from the floor.`,
            { landmark: limb, error: round(error), allowed: round(tolerance) });
        }
        if (move === 'guard' && previous?.[limb].planted && distance(foot, previous[limb].contact) > tolerance) {
          problem('guard-foot-slip', `The ${limb} slides during a fully grounded guard.`, { landmark: limb });
        }
      }
      first ||= frame;
      maxTravel = Math.max(maxTravel, poseDisplacement(first, frame));
      if (previous && !smear && !previous.smear && previous.phase !== 'smear') {
        const gap = tick - previous.tick;
        const bounds = [
          ['head', frame.head, previous.head, .29], ['hip', frame.hip, previous.hip, .24],
          ...Object.keys(LIMBS).map(limb => {
            const endpoint = limb.endsWith('Arm') ? 'wrist' : 'contact';
            return [limb, frame[limb][endpoint], previous[limb][endpoint], .42];
          })
        ];
        for (const [landmark, current, before, ratio] of bounds) {
          const change = distance(current, before);
          const maximum = rest.height * (ratio + .028 * Math.min(gap, 8));
          if (change > maximum) {
            problem('joint-discontinuity', `The ${landmark} jumps between consecutive drawings.`,
              { landmark, previousTick: previous.tick, measured: round(change), allowed: round(maximum) });
          }
        }
      }
      previous = frame;
    }
    if (requiredClips.includes(move) && maxTravel < rest.height * (move === 'guard' ? .012 : .06)) {
      report('frozen-motion', `The ${move} clip changes too little in the head, torso, hands and feet to read as an action.`,
        { move, measured: round(maxTravel) });
    }
    if (['guard', 'walk', 'walkStop', 'jab', 'kick'].includes(move) && !supportedFrames) {
      report('no-ground-support', `The grounded ${move} clip never establishes a supporting foot.`, { move });
    }
    metrics.clips[move] = { drawings: frames.length, maxTravel: round(maxTravel), supportedFrames, maxPlantError: round(maxPlantError) };
  }
  return { diagnostics, metrics };
}

function json(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function evaluateFighterQuality({ sandboxDir, fighter, reference, anatomy, brief, artDir }) {
  if (typeof fighter !== 'string' || !/^[a-z][a-z0-9]*$/.test(fighter)) {
    return { status: 'blocked', diagnostics: [{ stage: 'anatomy', code: 'invalid-fighter', issue: 'Quality requires a valid fighter id.' }] };
  }
  let profile;
  try {
    profile = requireProfile(brief);
  } catch (error) {
    if (error.code !== 'FACTORY_UNSUPPORTED_RENDER_PROFILE') throw error;
    return { status: 'blocked', diagnostics: [
      { stage: 'anatomy', code: 'unsupported-render-profile', issue: error.message }
    ] };
  }
  const candidateArt = artDir || path.join(sandboxDir, 'art', fighter);
  const files = { rig: path.join(candidateArt, 'rig-poses.json'), anchors: path.join(candidateArt, 'anchors.json') };
  let rig, anchors;
  try {
    rig = json(files.rig);
    anchors = json(files.anchors);
  } catch (error) {
    return { status: 'blocked', diagnostics: [{ stage: 'anatomy', code: 'unavailable-rig-evidence', issue: error.message, files }] };
  }
  const { requireJet, verifyRender, requiredClips, requiredFeatures, releaseTicks,
    requireContact, requireWaterContact } = profile.review;
  const visual = auditRig({ rig, anchors, anatomy: anatomy || brief.art.anatomy,
    requireJet, requireFeatures: requiredFeatures, requiredClips });
  let balance;
  try {
    balance = auditCombat({
      gameRoot: sandboxDir, fighter, reference, requireJet, verifyRender, requireContact, requireWaterContact,
      releaseTicks, slots: profile.combat.slots, specials: brief.gameplay.specials
    });
  } catch (error) {
    return { status: 'blocked', diagnostics: [
      ...visual.diagnostics, { stage: 'balance', code: 'unavailable-simulation', issue: error.message }
    ], metrics: { anatomy: visual.metrics } };
  }
  const diagnostics = [...visual.diagnostics, ...balance.diagnostics];
  return { status: diagnostics.length ? 'failed' : 'passed', diagnostics,
    metrics: { anatomy: visual.metrics, balance: balance.metrics } };
}

module.exports = { auditRig, evaluateFighterQuality };
