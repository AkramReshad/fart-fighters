const { SLOTS } = require('./integration-combat.js');

const NORMALS = ['jab', 'jab2', 'kick', 'cp', 'sweep', 'jp', 'jk', 'dud'];
const CLIP = /^[a-z][a-zA-Z0-9_]*$/;
const STARTS = [1, 5, 9];

function requireValue(condition, field, expected) {
  if (!condition) throw Error(`${field} must be ${expected}`);
}

function finite(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max;
}

function exactObject(value, allowed, field) {
  requireValue(value && typeof value === 'object' && !Array.isArray(value), field, 'an object');
  for (const key of Object.keys(value)) {
    requireValue(allowed.includes(key), `${field}.${key}`, 'a supported field');
  }
}

function isClip(value) {
  return typeof value === 'string' && CLIP.test(value) && !['density', 'src', 'constructor'].includes(value);
}

function isCel(value) {
  return Number.isInteger(value) && value !== 0 && Math.abs(value) <= 1000;
}

function isDrawing(key, min, max) {
  return Array.isArray(key) && key.length >= min && key.length <= max &&
    isClip(key[1]) && isCel(key[2]) && key.slice(3).every(value => finite(value, -1000, 1000));
}

function checkKeys(keys, field, drawing, { max = 240, integral = true } = {}) {
  requireValue(Array.isArray(keys) && keys.length > 0 && keys.length <= 240 && keys[0]?.[0] === 0 &&
    keys.every((key, i) => drawing(key) && finite(key[0], 0, max) && (!integral || Number.isInteger(key[0])) &&
      (!i || key[0] > keys[i - 1][0])), field, 'drawing keys starting at zero and ascending within the animation');
}

function checkAnchor(value, field, vent = false) {
  requireValue(Array.isArray(value) && (value.length === 2 || (vent && value.length >= 3 && value.length <= 4)) &&
    value.slice(0, 2).every(coordinate => finite(coordinate, -1000, 1000)) &&
    value.slice(2).every(direction => finite(direction, -1, 1)), field, 'a finite drawing anchor');
}

function checkAnchors(anchors, field, vent = false) {
  requireValue(anchors && typeof anchors === 'object' && !Array.isArray(anchors), field, 'a clip-to-anchors map');
  for (const [clip, list] of Object.entries(anchors)) {
    requireValue(isClip(clip) && Array.isArray(list) && list.length > 0, `${field}.${clip}`, 'a nonempty list of anchors');
    for (const [index, anchor] of list.entries()) {
      if (anchor !== null) checkAnchor(anchor, `${field}.${clip}[${index}]`, vent);
    }
  }
}

function compileController(input, combat) {
  const field = 'controller.json';
  exactObject(input, ['steps', 'brakes', 'tempo', 'guard', 'chin', 'seat', 'heads', 'vents', 'normal', 'charge',
    'victory', 'specials', 'palette', 'projectileArt', 'streams', 'foreground'], field);
  const { steps, brakes, tempo, guard, chin, seat, heads = {}, vents = {}, charge, victory,
    normal = {}, specials, palette, projectileArt = {}, streams = {}, foreground = [] } = input;
  const drawing = key => isDrawing(key, 3, 5);
  checkKeys(steps, `${field}.steps`, drawing, { integral: false });
  requireValue(steps.length > 1, `${field}.steps`, 'at least two drawing keys');
  checkKeys(brakes, `${field}.brakes`, key => isDrawing(key, 5, 5), { integral: false });
  requireValue(Array.isArray(tempo) && tempo.length === 7 && tempo[0] === 0 &&
    tempo.every((tick, i) => Number.isInteger(tick) && finite(tick, 0, 240) && (!i || tick > tempo[i - 1])),
  `${field}.tempo`, 'seven ascending guard timings starting at zero');
  if (guard !== undefined) {
    requireValue(Array.isArray(guard) && guard.length === 6 && guard.every(isCel), `${field}.guard`, 'six guard drawing numbers');
  }
  checkAnchor(chin, `${field}.chin`);
  checkAnchor(seat, `${field}.seat`, true);
  checkAnchors(heads, `${field}.heads`);
  checkAnchors(vents, `${field}.vents`, true);
  checkKeys(charge, `${field}.charge`, drawing, { max: 36 });
  if (victory !== undefined) checkKeys(victory, `${field}.victory`, drawing);
  exactObject(normal, NORMALS, `${field}.normal`);
  for (const [name, keys] of Object.entries(normal)) checkKeys(keys, `${field}.normal.${name}`, drawing);
  exactObject(specials, SLOTS, `${field}.specials`);
  for (const slot of SLOTS) {
    checkKeys(specials[slot], `${field}.specials.${slot}`, drawing, { max: combat.moves[combat.fighter.mv[slot]].dur - 1 });
  }

  if (palette !== undefined) {
    const label = `${field}.palette`;
    exactObject(palette, ['channel', 'offsets', 'ranges', 'tint'], label);
    const { channel, offsets, ranges, tint } = palette;
    requireValue(['r', 'g', 'b'].includes(channel), `${label}.channel`, 'r, g or b');
    requireValue(Array.isArray(offsets) && offsets.length === 2 && offsets.every(value => finite(value, -255, 255)),
      `${label}.offsets`, 'two channel offsets');
    requireValue(Array.isArray(ranges) && ranges.length === 2 && ranges.every(value => finite(value, .01, 255)),
      `${label}.ranges`, 'two positive channel ranges');
    requireValue(Array.isArray(tint) && tint.length === 3 && tint.every(value => finite(value, 0, 10)),
      `${label}.tint`, 'three nonnegative color multipliers');
  }

  const projectileKinds = new Set(Object.values(combat.moves).flatMap(move => (move.spawn ?? []).map(({ k }) => k)));
  exactObject(projectileArt, [...projectileKinds], `${field}.projectileArt`);
  for (const kind of projectileKinds) {
    const label = `${field}.projectileArt.${kind}`;
    const effect = projectileArt[kind];
    exactObject(effect, ['first', 'width', 'rate'], label);
    requireValue(STARTS.includes(effect.first) && finite(effect.width, 1, 2000) &&
      (effect.rate === undefined || (Number.isInteger(effect.rate) && finite(effect.rate, 1, 60))), label,
    'an effects row start (1, 5, or 9), positive width, and optional frame rate');
  }
  exactObject(streams, SLOTS, `${field}.streams`);
  for (const [slot, keys] of Object.entries(streams)) {
    const duration = combat.moves[combat.fighter.mv[slot]].dur;
    requireValue(Array.isArray(keys) && keys.length > 0 && keys.length <= 16 && keys.every(key =>
      Array.isArray(key) && key.length === 4 && key.slice(0, 2).every(tick => Number.isInteger(tick) && finite(tick, 0, duration)) &&
      key[0] < key[1] && finite(key[2], 1, 2000) && finite(key[3], -360, 360)),
    `${field}.streams.${slot}`, 'timed stream keys [start, end, width, degrees]');
  }
  requireValue(Array.isArray(foreground) && new Set(foreground).size === foreground.length &&
    foreground.every(slot => typeof slot === 'string' && Object.hasOwn(streams, slot)), `${field}.foreground`,
  'unique special slots with authored streams');

  let mask = '() => 1';
  let tint = [0.3, 0.6, 1];
  if (palette) {
    const { channel, offsets, ranges } = palette;
    const low = ['r', 'g', 'b'].filter(value => value !== channel);
    const tests = low.map((value, i) => `(${channel} - ${value} - (${offsets[i]})) / ${ranges[i]}`);
    mask = `(r, g, b) => Math.min(${tests.join(', ')})`;
    tint = palette.tint;
  }
  const id = combat.fighter.id;
  return `(function () {
  const id = ${JSON.stringify(id)};
  const { charge, victory, normal, specials, projectileArt, streams: jetKeys, foreground, ...stance } =
    ${JSON.stringify({ steps, brakes, tempo, guard, chin, seat, heads, vents, charge, victory,
    normal, specials, projectileArt, streams, foreground }, null, 2)};
  const { sequence } = FF.cels;
  const { flying, projectiles, streams, rearView } = FF.emissions;
  projectiles[id] = {};
  for (const [kind, { first, width, rate }] of Object.entries(projectileArt)) {
    projectiles[id][kind] = flying(first, width, rate);
  }
  for (const [slot, keys] of Object.entries(jetKeys)) streams[id + '_' + slot] = keys;
  for (const slot of foreground) rearView.add(id + '_' + slot);
  FF.stance.register(id, {
    ...stance,
    normal: Object.fromEntries(Object.entries(normal).map(([move, keys]) => [move, sequence(keys)])),
    specials: Object.fromEntries(Object.entries(specials).map(([slot, keys]) => [id + '_' + slot, sequence(keys)])),
    charge: sequence(charge),
    victory: victory && sequence(victory),
    mask: ${mask},
    tint: ${JSON.stringify(tint)},
  });
  const art = FF.cels.get(id);
  function requireDrawing(clip, number, move) {
    const pose = FF.cels.cel(clip, number);
    if (!art.drawing(move ? FF.cels.sourcePose(move, pose) : pose).rect) {
      throw Error(id + ': missing packed drawing ' + clip + ':' + number);
    }
  }
  for (const timeline of [stance.steps, stance.brakes, charge, victory ?? [], ...Object.values(specials)]) {
    for (const [, clip, number] of timeline) requireDrawing(clip, number);
  }
  for (const [move, keys] of Object.entries(normal)) {
    for (const [, clip, number] of keys) requireDrawing(clip, number, move);
  }
  const effectRows = new Set(Object.values(projectileArt).map(effect => effect.first));
  if (Object.keys(jetKeys).length) effectRows.add(1);
  for (const row of effectRows) {
    for (let number = row; number < row + 4; number++) requireDrawing('effects', number);
  }
})();
`;
}

module.exports = { compileController };
