const SLOTS = ['sn', 'ss', 'sd', 'sb', 'sx'];
const MOVE_FIELDS = ['dur', 'cost', 'hit', 'spawn', 'vel', 'ev', 'inv', 'armor', 'ng', 'turn', 'keep',
  'le', 'gm', 'origin', 'low', 'cloud'];
const HIT_FIELDS = ['a', 'b', 'd', 'st', 'kb', 'g', 'hs', 'la', 'lv', 'kd', 'ender', 'blockKb', 'blockstun'];
const PROJECTILE_FIELDS = ['w', 'h', 'life', 'd', 'st', 'kb', 'hs', 'hits', 'grav', 'cdm',
  'la', 'kd', 'nocl', 'linger', 'lv', 'sup'];

function requireValue(condition, field, expected) {
  if (!condition) throw Error(`${field} must be ${expected}`);
}

function object(value, field, keys) {
  requireValue(value && typeof value === 'object' && !Array.isArray(value), field, 'an object');
  if (keys) {
    for (const key of Object.keys(value)) requireValue(keys.includes(key), `${field}.${key}`, 'a supported field');
  }
}

function numeric(value, field, min, max, integer = false) {
  requireValue(Number.isFinite(value) && value >= min && value <= max && (!integer || Number.isInteger(value)),
    field, `${integer ? 'an integer' : 'a number'} from ${min} to ${max}`);
}

function optionalNumbers(input, field, limits) {
  for (const [key, [min, max, integer]] of Object.entries(limits)) {
    if (Object.hasOwn(input, key)) numeric(input[key], `${field}.${key}`, min, max, integer);
  }
}

function range(value, field, duration, start = 0) {
  requireValue(Array.isArray(value) && value.length === 2 && value.every(Number.isInteger) &&
    value[0] >= start && value[1] >= value[0] && value[1] < duration, field, 'two ordered ticks within the move');
}

function list(value, field, limit) {
  requireValue(Array.isArray(value) && value.length <= limit, field, `an array of at most ${limit} entries`);
  return value;
}

function level(value, field) {
  requireValue(value === undefined || ['m', 'h', 'l'].includes(value), `${field}.lv`, 'm, h or l');
}

function checkHit(hit, field, duration) {
  object(hit, field, HIT_FIELDS);
  range(hit.a, `${field}.a`, duration, 1);
  requireValue(Array.isArray(hit.b) && hit.b.length === 4 && hit.b.every(Number.isFinite) &&
    Math.abs(hit.b[0]) <= 800 && Math.abs(hit.b[1]) <= 800 &&
    hit.b.slice(2).every(size => size > 0 && size <= 1200), `${field}.b`, 'a hitbox [x, y, width, height]');
  numeric(hit.d, `${field}.d`, 0.1, 100);
  numeric(hit.st, `${field}.st`, 0, 120, true);
  numeric(hit.kb, `${field}.kb`, -100, 100);
  optionalNumbers(hit, field, { g: [0, 100], hs: [0, 60, true], la: [-60, 0], kd: [0, 1, true],
    ender: [0, 1, true], blockKb: [-100, 100], blockstun: [0, 120, true] });
  level(hit.lv, field);
}

function checkSpawn(spawn, field, duration, projectiles) {
  object(spawn, field, ['t', 'k', 'x', 'y', 'vx', 'vy', 'recoil']);
  numeric(spawn.t, `${field}.t`, 0, duration - 1, true);
  requireValue(typeof spawn.k === 'string' && Object.hasOwn(projectiles, spawn.k), `${field}.k`, 'a registered projectile kind');
  for (const axis of ['x', 'y']) numeric(spawn[axis], `${field}.${axis}`, -1200, 1200);
  numeric(spawn.vx, `${field}.vx`, -100, 100);
  optionalNumbers(spawn, field, { vy: [-100, 100], recoil: [0, 100] });
}

function checkMove(input, field, slot, projectiles) {
  object(input, field, MOVE_FIELDS);
  const { dur, cost, hit = [], spawn = [], vel = [], ev = [] } = input;
  numeric(dur, `${field}.dur`, 1, 240, true);
  numeric(cost, `${field}.cost`, slot === 'sx' ? 100 : 1, slot === 'sx' ? 100 : 99, true);
  for (const [index, box] of list(hit, `${field}.hit`, 31).entries()) checkHit(box, `${field}.hit[${index}]`, dur);
  for (const [index, shot] of list(spawn, `${field}.spawn`, 24).entries()) {
    checkSpawn(shot, `${field}.spawn[${index}]`, dur, projectiles);
  }
  requireValue(hit.length || spawn.length, field, 'an attack with a hitbox or projectile');
  for (const [index, vector] of list(vel, `${field}.vel`, 24).entries()) {
    const label = `${field}.vel[${index}]`;
    requireValue(Array.isArray(vector) && vector.length === 3 &&
      vector.slice(1).every(v => v === null || (Number.isFinite(v) && Math.abs(v) <= 100)), label,
    'a velocity key [tick, vx|null, vy|null]');
    numeric(vector[0], `${label}[0]`, 0, dur - 1, true);
  }
  for (const [index, event] of list(ev, `${field}.ev`, 24).entries()) {
    const label = `${field}.ev[${index}]`;
    object(event, label, ['t', 'k', 'sz', 'w', 'jet', 'down']);
    numeric(event.t, `${label}.t`, 0, dur - 1, true);
    requireValue(event.k === 'fart', `${label}.k`, 'an existing fart event');
    numeric(event.sz, `${label}.sz`, 0, 6, true);
    requireValue(event.w === undefined || (typeof event.w === 'string' && event.w.length <= 32),
      `${label}.w`, 'text of at most 32 characters');
    optionalNumbers(event, label, { jet: [0, 1, true], down: [0, 1, true] });
  }
  for (const window of ['inv', 'armor', 'ng', 'turn']) {
    if (Object.hasOwn(input, window)) range(input[window], `${field}.${window}`, dur);
  }
  optionalNumbers(input, field, { keep: [0, dur, true], le: [0, dur, true], gm: [.05, 10], low: [0, 1, true] });
  if (Object.hasOwn(input, 'origin')) {
    object(input.origin, `${field}.origin`, ['x', 'y']);
    for (const axis of ['x', 'y']) numeric(input.origin[axis], `${field}.origin.${axis}`, -1200, 1200);
  }
  requireValue(input.cloud === undefined || ['disperse', 'ignite'].includes(input.cloud), `${field}.cloud`, 'disperse or ignite');
}

function createCombat(brief, authored, existingProjectiles) {
  const { id, name, title, quote, gameplay } = brief;
  const { scale: sc, walk, jv, pow, def, specials } = gameplay;
  const label = 'combat.json';
  object(authored, label, ['moves', 'projectiles', 'presentation']);
  const { moves: slots, projectiles = {}, presentation = {} } = authored;
  object(projectiles, `${label}.projectiles`);
  for (const [kind, definition] of Object.entries(projectiles)) {
    const field = `${label}.projectiles.${kind}`;
    requireValue(new RegExp(`^${id}-[a-z][a-z0-9-]{0,23}$`).test(kind) && !Object.hasOwn(existingProjectiles, kind),
      field, `a unique projectile prefixed with ${id}-`);
    object(definition, field, PROJECTILE_FIELDS);
    for (const axis of ['w', 'h']) numeric(definition[axis], `${field}.${axis}`, 1, 1400);
    numeric(definition.life, `${field}.life`, 1, 300, true);
    numeric(definition.hits, `${field}.hits`, 1, 30, true);
    numeric(definition.d, `${field}.d`, 0.1, 100);
    numeric(definition.st, `${field}.st`, 0, 120, true);
    numeric(definition.kb, `${field}.kb`, -100, 100);
    numeric(definition.hs, `${field}.hs`, 0, 60, true);
    optionalNumbers(definition, field, { grav: [-3, 3], cdm: [0, 120, true], la: [-60, 0], kd: [0, 1, true],
      nocl: [0, 1, true], linger: [0, 1, true], sup: [0, 1, true] });
    level(definition.lv, field);
  }
  const available = { ...existingProjectiles, ...projectiles };
  object(slots, `${label}.moves`, SLOTS);
  const mv = Object.fromEntries(SLOTS.map(slot => [slot, `${id}_${slot}`]));
  const moves = Object.fromEntries(SLOTS.map(slot => {
    checkMove(slots[slot], `${label}.moves.${slot}`, slot, available);
    return [mv[slot], { ...slots[slot], nm: specials[slot].name.toUpperCase(), ...(slot === 'sx' ? { sup: 1 } : { sp: 1 }) }];
  }));
  object(presentation, `${label}.presentation`, ['portraitOffset', 'signatureTip', 'signatureHelp']);
  for (const prefix of ['signatureTip', 'signatureHelp']) {
    if (!Object.hasOwn(presentation, prefix)) continue;
    const value = presentation[prefix];
    requireValue(typeof value === 'string' && value.length > 0 && value.length <= 100,
      `${label}.presentation.${prefix}`, 'text of at most 100 characters');
  }
  const offset = presentation.portraitOffset;
  requireValue(offset === undefined || (Array.isArray(offset) && offset.length === 2 &&
    offset.every(value => Number.isFinite(value) && Math.abs(value) <= 600)),
  `${label}.presentation.portraitOffset`, 'two finite coordinates');
  return { fighter: { id, name, title, sc, walk, jv, pow, def, mv, quote }, moves, projectiles, presentation };
}

module.exports = { SLOTS, createCombat };
