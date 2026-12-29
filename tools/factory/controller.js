const fs = require('node:fs');
const path = require('node:path');
const { clips, loops } = require('./controller-clips.js');

const CORE = ['guard', 'walk', 'walk-stop', 'jump', 'jab', 'kick'];
const RELEASE = {
  sn: ['thread', 15, 1, 0],
  ss: ['rush', 9, -1, 0],
  sd: ['geyser', 8, 0, 1],
  sb: ['undertow', 17, 1, 0],
  sx: ['spillway', 26, 1, 0]
};

function readCore(artDir) {
  return Object.fromEntries(CORE.map(move => {
    const raw = JSON.parse(fs.readFileSync(path.join(artDir, 'frames', move, 'move.json'), 'utf8'));
    const poses = new Map(raw.poses.map(pose => [pose.id, pose]));
    const timeline = raw.timeline.map(entry => {
      const pose = poses.get(entry.pose);
      if (!pose || !Number.isInteger(pose.celNumber)) {
        throw Error(`Missing animation drawing ${move}/${entry.pose}`);
      }
      return {
        tick: entry.tick,
        number: pose.flip ? -pose.celNumber : pose.celNumber,
        dx: entry.runtimeDx ?? pose.dx ?? 0,
        lift: entry.runtimeLift ?? pose.lift ?? 0,
        smear: pose.smear === true || entry.phase === 'smear',
        distance: entry.distance,
        plant: entry.footPlantTick === true
      };
    });
    return [move, { clip: raw.clip, cycle: raw.cycleTicks, stride: raw.strideLength, timeline }];
  }));
}

function releaseOutlets(anchors) {
  return Object.fromEntries(Object.entries(RELEASE).map(([move, [clip, tick, dx, dy]]) => {
    const number = clips[clip].lastIndexOf(tick);
    const vent = anchors[clip]?.[number]?.vent;
    if (!Array.isArray(vent) || vent.length !== 4 || !vent.every(Number.isFinite) ||
        dx * vent[2] + dy * vent[3] < .65) {
      throw Error(`Missing directional water outlet for ${clip} at tick ${tick}`);
    }
    return [move, vent.slice(0, 2)];
  }));
}

function wrap(file, input) {
  return '(function (data) {\n' + fs.readFileSync(path.join(__dirname, file), 'utf8') +
    '\n})(' + JSON.stringify(input) + ');\n';
}

function generateController({ brief, plan, artDir, artResult, outputDir }) {
  const { id } = brief;
  if (!/^[a-z][a-z0-9]*$/.test(id)) throw Error('Invalid fighter id for controller');
  const core = readCore(artDir);
  const anchors = artResult?.anchors ??
    JSON.parse(fs.readFileSync(artResult?.anchorsPath ?? path.join(artDir, 'anchors.json'), 'utf8'));
  const outlets = releaseOutlets(anchors);
  const controller = path.join(outputDir, id + '.js');
  const water = path.join(outputDir, id + '-water.js');
  const outletFile = path.join(outputDir, id + '-outlets.json');
  const sprite = wrap('controller-runtime.js', { id, core, clips, loops, anchors, variant: plan?.approvedConcept?.variantId });
  const colors = brief.gameplay?.emission?.medium === 'water' ? brief.gameplay.emission.colors : undefined;
  const effect = wrap('controller-water.js', { id, colors });
  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(controller, sprite);
  fs.writeFileSync(water, effect);
  fs.writeFileSync(outletFile, JSON.stringify(outlets) + '\n');
  return { files: [controller, water, outletFile], controller, water, outletFile, outlets, clips };
}

module.exports = { generateController };
