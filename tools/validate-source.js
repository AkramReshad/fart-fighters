// Zero-dependency schema-derived validator for Fart Fighters per-frame PNG+JSON animation source files.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { readPng } = require('./png.js');
const { withFighterSourceRead } = require('./fighter-registration.js');

const root = path.resolve(__dirname, '..');
const SCHEMA_PATH = path.join(root, 'art', 'schema', 'animation.schema.json');

function loadSchema(schemaPath = SCHEMA_PATH) {
  return JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
}

const SCHEMA = loadSchema();
const DEFS = SCHEMA.$defs;

const ARCHETYPES = new Set(DEFS.archetype.enum);
const MOVE_NAMES = new Set(DEFS.moveName.enum);
const CORE_MOVES = ['walk', 'walk-stop', 'guard', 'jump', 'jab', 'kick'];
const PHASES = new Set(DEFS.timelineEntry.properties.phase.enum);
const PLANTED_MODES = new Set(DEFS.footPlant.properties.planted.enum);
const ATLAS_TARGETS = DEFS.atlasTarget.enum.slice();
const RESERVED_CLIPS = new Set(DEFS.clipIdentifier.not.enum);

const ID_RE = new RegExp(DEFS.id.pattern);
const CLIP_RE = new RegExp(DEFS.clipIdentifier.pattern);
const POSE_ID_RE = new RegExp(DEFS.pose.properties.id.pattern);
const PNG_FILE_RE = new RegExp(DEFS.pose.properties.file.pattern);
const JSON_FILE_RE = new RegExp(DEFS.fighterManifest.properties.legacySheets.pattern);

const FIGHTER_KEYS = new Set(Object.keys(DEFS.fighterManifest.properties));
const MOVE_KEYS = new Set(Object.keys(DEFS.moveMetadata.properties));
const POSE_KEYS = new Set(Object.keys(DEFS.pose.properties));
const CONTROLLER_CEL_KEYS = new Set(Object.keys(DEFS.controllerCel.properties));
const TIMELINE_KEYS = new Set(Object.keys(DEFS.timelineEntry.properties));
const PIVOT_KEYS = new Set(Object.keys(DEFS.pose.properties.pivot.properties));
const FOOT_PLANT_KEYS = new Set(Object.keys(DEFS.footPlant.properties));
const ANCHORS_KEYS = new Set(Object.keys(DEFS.anchors.properties));
const SQUASH_KEYS = new Set(Object.keys(DEFS.timelineEntry.properties.squashStretch.properties));
const BOXES_KEYS = new Set(Object.keys(DEFS.moveMetadata.properties.boxes.properties));
const TIMED_BOX_KEYS = new Set(Object.keys(DEFS.hitBox.properties));

const simCache = new Map();

function loadSimMoves(rootDir = root) {
  const simPath = path.join(rootDir, 'src', 'sim.js');
  if (simCache.has(simPath)) return simCache.get(simPath);
  if (!fs.existsSync(simPath)) return null;
  const ctx = vm.createContext({ console, Math, Number, Array, Object, Set, Map, JSON });
  ctx.window = ctx;
  ctx.FF = {};
  vm.runInContext(fs.readFileSync(simPath, 'utf8'), ctx, { filename: simPath });
  const moves = ctx.FF.sim?.M || null;
  simCache.set(simPath, moves);
  return moves;
}

class Collector {
  constructor({ collectAll = false, strict = false } = {}) {
    this.collectAll = !!collectAll;
    this.strict = !!strict;
    this.errors = [];
    this.warnings = [];
  }

  error(code, diagPath, message, hint = null) {
    const entry = { severity: 'error', code, path: diagPath, message, ...(hint ? { hint } : {}) };
    this.errors.push(entry);
    if (!this.collectAll) {
      const err = Error(message);
      err.code = code;
      err.diagPath = diagPath;
      if (hint) err.hint = hint;
      throw err;
    }
  }

  warn(code, diagPath, message, hint = null) {
    if (this.strict) {
      this.error(code, diagPath, message, hint);
      return;
    }
    this.warnings.push({ severity: 'warning', code, path: diagPath, message, ...(hint ? { hint } : {}) });
  }
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function assertKeys(obj, allowed, ctx, col) {
  for (const k of Object.keys(obj)) {
    if (!allowed.has(k)) {
      col.error(
        'UNEXPECTED_PROPERTY',
        ctx + '.' + k,
        ctx + ': unexpected property "' + k + '"',
        'Allowed keys: ' + [...allowed].join(', ')
      );
    }
  }
}

function assertAtlasReady(arr, ctx, col) {
  if (!Array.isArray(arr) || arr.length !== ATLAS_TARGETS.length) {
    col.error(
      'INVALID_ATLAS_READY',
      ctx + '.atlasReady',
      ctx + '.atlasReady must be a 3-item array containing "webp", "astc", and "ktx2"',
      'Set atlasReady to ' + JSON.stringify(ATLAS_TARGETS)
    );
    return;
  }
  const seen = new Set(arr);
  if (seen.size !== ATLAS_TARGETS.length || !ATLAS_TARGETS.every(t => seen.has(t))) {
    col.error(
      'INVALID_ATLAS_READY',
      ctx + '.atlasReady',
      ctx + '.atlasReady must contain exact targets ["webp", "astc", "ktx2"]',
      'Set atlasReady to ' + JSON.stringify(ATLAS_TARGETS)
    );
  }
}

function assertBox4(box, ctx, col) {
  if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite)) {
    col.error('INVALID_BOX4', ctx, ctx + ' must be a 4-number tuple [x, y, w, h]', 'Provide [x, y, width, height] with finite numbers');
    return;
  }
  if (box[2] <= 0 || box[3] <= 0) {
    col.error('INVALID_BOX4_SIZE', ctx, ctx + ' width and height must be > 0', 'Ensure box[2] > 0 and box[3] > 0');
  }
}

function assertVec(v, lengths, ctx, col) {
  if (!Array.isArray(v) || !lengths.includes(v.length) || !v.every(Number.isFinite)) {
    col.error(
      'INVALID_VECTOR',
      ctx,
      ctx + ' must be a ' + lengths.join(' or ') + '-element finite number array',
      'Provide ' + lengths.join(' or ') + ' finite numbers'
    );
  }
}

function assertClipId(clip, ctx, col) {
  if (typeof clip !== 'string' || !CLIP_RE.test(clip) || RESERVED_CLIPS.has(clip)) {
    col.error(
      'INVALID_CLIP_ID',
      ctx,
      ctx + ' invalid clip identifier "' + clip + '"',
      'Match ' + DEFS.clipIdentifier.pattern + ' and avoid reserved names: ' + [...RESERVED_CLIPS].join(', ')
    );
    return false;
  }
  return true;
}

function validateControllerCel(pose, boundMove, seen, layout, ctx, col) {
  const binding = pose.controllerCel;
  if (binding === undefined) {
    if (boundMove && pose.smear === false) {
      col.error('MISSING_CONTROLLER_CEL', ctx, ctx + ' is required for every regular pose in a controller-bound move');
    }
    return;
  }
  if (!isPlainObject(binding)) {
    col.error('INVALID_CONTROLLER_CEL', ctx, ctx + ' must be an object with a clip and 1-based number');
    return;
  }
  assertKeys(binding, CONTROLLER_CEL_KEYS, ctx, col);
  if (pose.smear === true) {
    col.error('SMEAR_CONTROLLER_CEL', ctx, ctx + ' cannot bind a smear to a regular controller drawing');
  }
  const validClip = assertClipId(binding.clip, ctx + '.clip', col);
  if (!Number.isInteger(binding.number) || binding.number < 1) {
    col.error('INVALID_CONTROLLER_CEL_NUMBER', ctx + '.number', ctx + '.number must be an integer >= 1');
    return;
  }
  if (!validClip) return;

  const slot = binding.clip + ':' + binding.number;
  const key = slot + (pose.flip === true ? ':flip' : '');
  if (seen.has(key)) {
    col.error('DUPLICATE_CONTROLLER_CEL', ctx, ctx + ' duplicates controller cel ' + key + ' in this move');
  }
  seen.add(key);
  const slots = layout?.sheets?.[binding.clip]?.cels;
  if (layout && !(Array.isArray(slots) && Array.isArray(slots[binding.number - 1]))) {
    col.error('UNKNOWN_CONTROLLER_CEL', ctx, ctx + ' references empty or missing controller cel ' + slot + ' in the legacy layout');
  }
}

function defaultClipName(moveName) {
  return moveName === 'walk-stop' ? 'walkStop' : moveName;
}

function resolveSafeLegacySheetsPath(dir, legacySheets) {
  if (!dir || legacySheets === null) return null;
  const rel = legacySheets === undefined ? 'layout.json' : legacySheets;
  if (typeof rel !== 'string' || !JSON_FILE_RE.test(rel)) return null;
  const resolvedDir = path.resolve(dir);
  const resolvedFile = path.resolve(resolvedDir, rel);
  const relative = path.relative(resolvedDir, resolvedFile);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null;
  return resolvedFile;
}

function validatePng(filePath, expectedWidth, expectedHeight, options = {}) {
  const col = options.collector || new Collector({ collectAll: false, strict: !!options.strict });
  const diagPath = options.diagPath || filePath;
  const regHint = (actualW, actualH) => {
    const fighterArg = options.fighter || '<fighter>';
    const moveArg = options.move || '<move>';
    const poseArg = options.pose || '<pose>';
    const relToRoot = path.relative(root, filePath);
    const inputArg = (!relToRoot || relToRoot.startsWith('..') || path.isAbsolute(relToRoot))
      ? filePath
      : relToRoot.replace(/\\/g, '/');
    return 'Run: node tools/register-frame.js --fighter ' + fighterArg +
      ' --move ' + moveArg +
      ' --pose ' + poseArg +
      ' --input ' + inputArg +
      (actualW && actualH ? ' (or update pose.width=' + actualW + ', pose.height=' + actualH + ')' : '');
  };

  if (!fs.existsSync(filePath)) {
    col.error('PNG_MISSING', diagPath, 'Missing PNG file: ' + filePath, 'Export or restore ' + path.basename(filePath) + ' in ' + path.dirname(filePath));
    return null;
  }

  let png;
  try {
    png = readPng(filePath, {
      cache: options.cache || options.pngCache || null,
      alphaCutoff: 64,
      requireTransparency: true,
      requireRgba: true,
      requireVisibleInk: true,
      computeHash: !!options.computeHash
    });
  } catch (error) {
    const msg = error.message;
    const code = /no clear background/.test(msg)
      ? 'PNG_OPAQUE'
      : /no visible ink/.test(msg)
        ? 'PNG_NO_INK'
        : 'PNG_INVALID';
    const hint = code === 'PNG_OPAQUE'
      ? 'Export a transparent RGBA8 cutout with background alpha < 64'
      : code === 'PNG_NO_INK'
        ? 'Ensure the frame contains visible pixels with alpha >= 64'
        : 'Re-export a valid uncompressed RGBA8 PNG file';
    col.error(code, diagPath, msg, hint);
    return null;
  }

  if (expectedWidth != null && png.w !== expectedWidth) {
    col.error(
      'PNG_WIDTH_MISMATCH',
      diagPath,
      filePath + ' width mismatch: expected ' + expectedWidth + ', got ' + png.w,
      regHint(png.w, png.h)
    );
  }
  if (expectedHeight != null && png.h !== expectedHeight) {
    col.error(
      'PNG_HEIGHT_MISMATCH',
      diagPath,
      filePath + ' height mismatch: expected ' + expectedHeight + ', got ' + png.h,
      regHint(png.w, png.h)
    );
  }
  return png;
}

function validateFighter(manifest, options = {}) {
  const ctx = options.filePath || 'fighter.json';
  const col = options.collector || new Collector({ collectAll: !!options.collectAll, strict: !!options.strict });

  if (!isPlainObject(manifest)) {
    col.error('INVALID_TYPE', ctx, ctx + ' must be a JSON object', 'Write a JSON object conforming to art/schema/animation.schema.json');
    return options.collectAll ? { fighterMeta: manifest, valid: false, errors: col.errors, warnings: col.warnings } : manifest;
  }
  assertKeys(manifest, FIGHTER_KEYS, ctx, col);

  if (manifest.schemaVersion !== 1) {
    col.error('INVALID_SCHEMA_VERSION', ctx + '.schemaVersion', ctx + '.schemaVersion must equal 1', 'Set schemaVersion to 1');
  }
  if (typeof manifest.id !== 'string' || !ID_RE.test(manifest.id)) {
    col.error('INVALID_ID', ctx + '.id', ctx + '.id must match ' + DEFS.id.pattern, 'Use a lowercase alphanumeric fighter id');
  }
  if (options.expectedId && manifest.id !== options.expectedId) {
    col.error(
      'ID_MISMATCH',
      ctx + '.id',
      ctx + '.id ("' + manifest.id + '") does not match expected fighter id "' + options.expectedId + '"',
      'Set id to "' + options.expectedId + '"'
    );
  }
  if (!ARCHETYPES.has(manifest.archetype)) {
    col.error(
      'INVALID_ARCHETYPE',
      ctx + '.archetype',
      ctx + '.archetype must be one of ' + [...ARCHETYPES].join('|'),
      'Use one of: ' + [...ARCHETYPES].join(', ')
    );
  }
  if (!Number.isFinite(manifest.scale) || manifest.scale <= 0) {
    col.error('INVALID_SCALE', ctx + '.scale', ctx + '.scale must be a finite number > 0');
  }
  if (!Number.isFinite(manifest.density) || manifest.density <= 0) {
    col.error('INVALID_DENSITY', ctx + '.density', ctx + '.density must be a finite number > 0');
  }
  if (manifest.pixelsPerUnit !== undefined && (!Number.isFinite(manifest.pixelsPerUnit) || manifest.pixelsPerUnit <= 0)) {
    col.error('INVALID_PIXELS_PER_UNIT', ctx + '.pixelsPerUnit', ctx + '.pixelsPerUnit must be > 0');
  }
  if (!Number.isInteger(manifest.strideLength) || manifest.strideLength < 1) {
    col.error('INVALID_STRIDE_LENGTH', ctx + '.strideLength', ctx + '.strideLength must be an integer >= 1');
  }
  assertAtlasReady(manifest.atlasReady, ctx, col);

  if (!Array.isArray(manifest.coveredMoves)) {
    col.error('INVALID_COVERED_MOVES', ctx + '.coveredMoves', ctx + '.coveredMoves must be an array');
  } else {
    const seenMoves = new Set();
    for (const mv of manifest.coveredMoves) {
      if (!MOVE_NAMES.has(mv)) {
        col.error(
          'UNSUPPORTED_MOVE',
          ctx + '.coveredMoves',
          ctx + '.coveredMoves has unsupported move "' + mv + '"',
          'Allowed moves: ' + [...MOVE_NAMES].join(', ')
        );
      } else if (seenMoves.has(mv)) {
        col.error('DUPLICATE_MOVE', ctx + '.coveredMoves', ctx + '.coveredMoves has duplicate move "' + mv + '"', 'Remove duplicate "' + mv + '"');
      } else {
        seenMoves.add(mv);
      }
    }
    if (!options.allowPartial) {
      for (const reqMove of CORE_MOVES) {
        if (!seenMoves.has(reqMove)) {
          col.error(
            'MISSING_CORE_MOVE',
            ctx + '.coveredMoves',
            ctx + '.coveredMoves missing required core move "' + reqMove + '"',
            'Add "' + reqMove + '" (or pass --allow-partial during incremental authoring)'
          );
        }
      }
    }
  }

  if (manifest.legacySheets !== undefined && manifest.legacySheets !== null) {
    if (typeof manifest.legacySheets !== 'string' || !JSON_FILE_RE.test(manifest.legacySheets)) {
      col.error('INVALID_LEGACY_SHEETS', ctx + '.legacySheets', ctx + '.legacySheets must be null or a *.json filename');
    }
  }
  if (manifest.clipMap !== undefined) {
    if (!isPlainObject(manifest.clipMap)) {
      col.error('INVALID_CLIP_MAP', ctx + '.clipMap', ctx + '.clipMap must be an object');
    } else {
      for (const [k, v] of Object.entries(manifest.clipMap)) assertClipId(v, ctx + '.clipMap.' + k, col);
    }
  }
  if (manifest.preserveLegacySlots !== undefined) {
    if (!isPlainObject(manifest.preserveLegacySlots)) {
      col.error('INVALID_PRESERVE_LEGACY_SLOTS', ctx + '.preserveLegacySlots', ctx + '.preserveLegacySlots must be an object');
    } else {
      for (const [clip, slots] of Object.entries(manifest.preserveLegacySlots)) {
        assertClipId(clip, ctx + '.preserveLegacySlots key', col);
        if (!Array.isArray(slots) || !slots.length || new Set(slots).size !== slots.length ||
            !slots.every(s => Number.isInteger(s) && s >= 1)) {
          col.error(
            'INVALID_PRESERVE_LEGACY_SLOTS',
            ctx + '.preserveLegacySlots.' + clip,
            ctx + '.preserveLegacySlots.' + clip + ' must be an array of unique integers >= 1'
          );
        }
      }
    }
  }
  if (manifest.legacyAlias !== undefined) {
    if (!isPlainObject(manifest.legacyAlias)) {
      col.error('INVALID_LEGACY_ALIAS', ctx + '.legacyAlias', ctx + '.legacyAlias must be an object');
    } else {
      const seenTargets = new Map();
      for (const [k, v] of Object.entries(manifest.legacyAlias)) {
        assertClipId(k, ctx + '.legacyAlias key', col);
        assertClipId(v, ctx + '.legacyAlias.' + k, col);
        if (seenTargets.has(v)) {
          col.error(
            'LEGACY_ALIAS_COLLISION',
            ctx + '.legacyAlias.' + k,
            ctx + '.legacyAlias.' + k + ' target "' + v + '" collides with an existing clip (legacyAlias.' + seenTargets.get(v) + ')',
            'Choose a unique target clip name for legacyAlias.' + k
          );
        } else {
          seenTargets.set(v, k);
        }
      }
    }
  }

  const layoutPath = resolveSafeLegacySheetsPath(options.dir, manifest.legacySheets);
  if (layoutPath && fs.existsSync(layoutPath)) {
    let layout = null;
    try {
      layout = JSON.parse(fs.readFileSync(layoutPath, 'utf8'));
    } catch (error) {
      col.error(
        'INVALID_JSON',
        layoutPath,
        layoutPath + ' failed to parse JSON: ' + error.message,
        'Fix JSON syntax in ' + layoutPath
      );
    }
    if (isPlainObject(layout)) {
      if (Number.isFinite(layout.density) && layout.density !== manifest.density) {
        col.error(
          'DENSITY_MISMATCH',
          ctx + '.density',
          ctx + '.density (' + manifest.density + ') must match layout.json density (' + layout.density + ')',
          'Set fighter.json density to ' + layout.density
        );
      }
      if (layout.sheets && isPlainObject(manifest.preserveLegacySlots)) {
        for (const [clip, slots] of Object.entries(manifest.preserveLegacySlots)) {
          if (!Array.isArray(slots)) continue;
          const sheet = layout.sheets[clip];
          if (!sheet) {
            col.error(
              'INVALID_PRESERVE_LEGACY_SLOT',
              ctx + '.preserveLegacySlots.' + clip,
              ctx + '.preserveLegacySlots.' + clip + ' references missing sheet "' + clip + '" in layout.json',
              'Remove "' + clip + '" from preserveLegacySlots or add it to layout.json'
            );
            continue;
          }
          for (const slot of slots) {
            if (!Number.isInteger(slot) || slot < 1 || slot > sheet.cels.length || sheet.cels[slot - 1] === null) {
              col.error(
                'INVALID_PRESERVE_LEGACY_SLOT',
                ctx + '.preserveLegacySlots.' + clip,
                ctx + '.preserveLegacySlots.' + clip + ' slot ' + slot + ' is empty or out of bounds in layout.json',
                'Select non-null 1-based cel slots in [1..' + sheet.cels.length + ']'
              );
            }
          }
        }
      }
    }
  }

  if (options.collectAll) {
    return { fighterMeta: manifest, valid: col.errors.length === 0, errors: col.errors, warnings: col.warnings };
  }
  return manifest;
}

function validateMove(moveMeta, options = {}) {
  const ctx = options.filePath || ('frames/' + (moveMeta?.move || '?') + '/move.json');
  const col = options.collector || new Collector({ collectAll: !!options.collectAll, strict: !!options.strict });

  if (!isPlainObject(moveMeta)) {
    col.error('INVALID_TYPE', ctx, ctx + ' must be a JSON object', 'Write a move metadata JSON object');
    return options.collectAll ? { moveMeta, clip: null, valid: false, errors: col.errors, warnings: col.warnings } : { moveMeta, clip: null };
  }
  assertKeys(moveMeta, MOVE_KEYS, ctx, col);

  if (moveMeta.schemaVersion !== 1) {
    col.error('INVALID_SCHEMA_VERSION', ctx + '.schemaVersion', ctx + '.schemaVersion must equal 1', 'Set schemaVersion to 1');
  }
  if (typeof moveMeta.fighter !== 'string' || !ID_RE.test(moveMeta.fighter)) {
    col.error('INVALID_FIGHTER_ID', ctx + '.fighter', ctx + '.fighter must match ' + DEFS.id.pattern);
  }
  if (!ARCHETYPES.has(moveMeta.archetype)) {
    col.error(
      'INVALID_ARCHETYPE',
      ctx + '.archetype',
      ctx + '.archetype must be ' + [...ARCHETYPES].join('|'),
      'Use one of: ' + [...ARCHETYPES].join(', ')
    );
  }
  if (!MOVE_NAMES.has(moveMeta.move)) {
    col.error(
      'INVALID_MOVE_NAME',
      ctx + '.move',
      ctx + '.move "' + moveMeta.move + '" is not a recognized move name',
      'Allowed moves: ' + [...MOVE_NAMES].join(', ')
    );
  }
  if (options.expectedMove && moveMeta.move !== options.expectedMove) {
    col.error(
      'MOVE_DIR_MISMATCH',
      ctx + '.move',
      ctx + '.move ("' + moveMeta.move + '") does not match directory "' + options.expectedMove + '"',
      'Set move to "' + options.expectedMove + '" or rename the directory'
    );
  }
  if (moveMeta.format !== 'png-frames') {
    col.error('INVALID_FORMAT', ctx + '.format', ctx + '.format must be "png-frames"', 'Set format to "png-frames"');
  }
  assertAtlasReady(moveMeta.atlasReady, ctx, col);

  if (moveMeta.pixelsPerUnit !== undefined && (!Number.isFinite(moveMeta.pixelsPerUnit) || moveMeta.pixelsPerUnit <= 0)) {
    col.error('INVALID_PIXELS_PER_UNIT', ctx + '.pixelsPerUnit', ctx + '.pixelsPerUnit must be > 0');
  }
  if (!Number.isFinite(moveMeta.strideLength) || moveMeta.strideLength < 0) {
    col.error('INVALID_STRIDE_LENGTH', ctx + '.strideLength', ctx + '.strideLength must be a finite number >= 0');
  }
  const hasValidCycleTicks = Number.isInteger(moveMeta.cycleTicks) && moveMeta.cycleTicks >= 1;
  if (!hasValidCycleTicks) {
    col.error('INVALID_CYCLE_TICKS', ctx + '.cycleTicks', ctx + '.cycleTicks must be an integer >= 1');
  }

  const fighterMeta = options.fighterMeta;
  if (fighterMeta) {
    if (moveMeta.fighter !== fighterMeta.id) {
      col.error(
        'FIGHTER_ID_MISMATCH',
        ctx + '.fighter',
        ctx + '.fighter ("' + moveMeta.fighter + '") does not match fighter.json id ("' + fighterMeta.id + '")',
        'Set fighter to "' + fighterMeta.id + '"'
      );
    }
    if (moveMeta.archetype !== fighterMeta.archetype) {
      col.error(
        'ARCHETYPE_MISMATCH',
        ctx + '.archetype',
        ctx + '.archetype ("' + moveMeta.archetype + '") does not match fighter.json archetype ("' + fighterMeta.archetype + '")',
        'Set archetype to "' + fighterMeta.archetype + '"'
      );
    }
  }

  const clip = moveMeta.clip || fighterMeta?.clipMap?.[moveMeta.move] || defaultClipName(moveMeta.move);
  assertClipId(clip, ctx + '.clip', col);

  const poseMap = new Map();
  const seenCels = new Set();
  const explicitCels = new Set();

  if (!Array.isArray(moveMeta.poses) || !moveMeta.poses.length) {
    col.error('EMPTY_POSES', ctx + '.poses', ctx + '.poses must be a non-empty array', 'Add at least one pose entry');
  } else {
    const boundMove = moveMeta.poses.some(pose => pose?.controllerCel !== undefined);
    const seenControllerCels = new Set();
    moveMeta.poses.forEach((pose, idx) => {
      const pctx = ctx + '.poses[' + idx + ']';
      if (!isPlainObject(pose)) {
        col.error('INVALID_POSE', pctx, pctx + ' must be an object');
        return;
      }
      assertKeys(pose, POSE_KEYS, pctx, col);

      if (typeof pose.id !== 'string' || !POSE_ID_RE.test(pose.id)) {
        col.error('INVALID_POSE_ID', pctx + '.id', pctx + '.id invalid', 'Match ' + DEFS.pose.properties.id.pattern);
      } else if (poseMap.has(pose.id)) {
        col.error('DUPLICATE_POSE_ID', pctx + '.id', pctx + ' duplicate pose id "' + pose.id + '"', 'Give each pose a unique id');
      } else {
        poseMap.set(pose.id, pose);
      }

      const validFile = typeof pose.file === 'string' && PNG_FILE_RE.test(pose.file);
      if (!validFile) {
        col.error('INVALID_POSE_FILE', pctx + '.file', pctx + '.file must be a *.png filename');
      }
      if (pose.celNumber !== undefined) {
        if (!Number.isInteger(pose.celNumber) || pose.celNumber < 1) {
          col.error('INVALID_CEL_NUMBER', pctx + '.celNumber', pctx + '.celNumber must be an integer >= 1');
        } else if (explicitCels.has(pose.celNumber)) {
          col.error('DUPLICATE_CEL_NUMBER', pctx + '.celNumber', pctx + '.celNumber ' + pose.celNumber + ' is duplicated');
        } else {
          explicitCels.add(pose.celNumber);
        }
      }
      const cel = pose.celNumber ?? (idx + 1);
      if (seenCels.has(cel)) {
        col.error('CEL_SLOT_COLLISION', pctx + '.celNumber', pctx + ' collides on cel slot ' + cel);
      } else {
        seenCels.add(cel);
      }
      validateControllerCel(pose, boundMove, seenControllerCels, options.legacyLayout, pctx + '.controllerCel', col);

      const validDims = Number.isInteger(pose.width) && pose.width >= 1 && Number.isInteger(pose.height) && pose.height >= 1;
      if (!validDims) {
        col.error('INVALID_POSE_DIMENSIONS', pctx, pctx + ' width and height must be integers >= 1');
      }
      if (!isPlainObject(pose.pivot) || !Number.isFinite(pose.pivot.x) || !Number.isFinite(pose.pivot.y)) {
        col.error('INVALID_PIVOT', pctx + '.pivot', pctx + '.pivot must have finite numeric x and y');
      } else {
        assertKeys(pose.pivot, PIVOT_KEYS, pctx + '.pivot', col);
        if (validDims && (pose.pivot.x < 0 || pose.pivot.x > pose.width || pose.pivot.y < 0 || pose.pivot.y > pose.height)) {
          col.warn(
            'PIVOT_OUT_OF_BOUNDS',
            pctx + '.pivot',
            pctx + '.pivot (' + pose.pivot.x + ', ' + pose.pivot.y + ') is outside frame bounds [0..' + pose.width + ', 0..' + pose.height + ']',
            'Keep pose.pivot within [0..' + pose.width + ', 0..' + pose.height + ']'
          );
        }
      }
      if (pose.visibleHeight !== undefined && (!Number.isFinite(pose.visibleHeight) || pose.visibleHeight <= 0)) {
        col.error('INVALID_VISIBLE_HEIGHT', pctx + '.visibleHeight', pctx + '.visibleHeight must be > 0');
      }
      if (pose.scale !== undefined && (!Number.isFinite(pose.scale) || pose.scale <= 0)) {
        col.error('INVALID_SCALE', pctx + '.scale', pctx + '.scale must be > 0');
      }
      if (!Number.isFinite(pose.dx) || !Number.isFinite(pose.lift)) {
        col.error('INVALID_OFFSET', pctx, pctx + ' dx and lift must be finite numbers');
      }
      if (pose.flip !== undefined && typeof pose.flip !== 'boolean') {
        col.error('INVALID_FLIP', pctx + '.flip', pctx + '.flip must be boolean');
      }
      if (pose.stepDistance !== undefined && (!Number.isFinite(pose.stepDistance) || pose.stepDistance < 0)) {
        col.error('INVALID_STEP_DISTANCE', pctx + '.stepDistance', pctx + '.stepDistance must be >= 0');
      }
      if (typeof pose.smear !== 'boolean') {
        col.error('INVALID_SMEAR', pctx + '.smear', pctx + '.smear must be a boolean');
      }

      const fp = pose.footPlant;
      if (!isPlainObject(fp)) {
        col.error('INVALID_FOOT_PLANT', pctx + '.footPlant', pctx + '.footPlant must be an object');
      } else {
        assertKeys(fp, FOOT_PLANT_KEYS, pctx + '.footPlant', col);
        if (!PLANTED_MODES.has(fp.planted)) {
          col.error(
            'INVALID_PLANTED_MODE',
            pctx + '.footPlant.planted',
            pctx + '.footPlant.planted must be ' + [...PLANTED_MODES].join('|'),
            'Use one of: ' + [...PLANTED_MODES].join(', ')
          );
        } else if (fp.planted === 'none') {
          if (fp.anchorX !== null || fp.anchorY !== null) {
            col.error(
              'INVALID_FOOT_PLANT_ANCHOR',
              pctx + '.footPlant',
              pctx + '.footPlant anchorX and anchorY must be null when planted is "none"'
            );
          }
        } else if (!Number.isFinite(fp.anchorX) || !Number.isFinite(fp.anchorY)) {
          col.error(
            'INVALID_FOOT_PLANT_ANCHOR',
            pctx + '.footPlant',
            pctx + '.footPlant anchorX and anchorY must be finite numbers when planted !== "none"'
          );
        }
        if (fp.rearX !== undefined && fp.rearX !== null && !Number.isFinite(fp.rearX)) {
          col.error('INVALID_FOOT_PLANT_REAR', pctx + '.footPlant.rearX', pctx + '.footPlant.rearX must be finite number or null');
        }
        if (fp.leadX !== undefined && fp.leadX !== null && !Number.isFinite(fp.leadX)) {
          col.error('INVALID_FOOT_PLANT_LEAD', pctx + '.footPlant.leadX', pctx + '.footPlant.leadX must be finite number or null');
        }
      }

      const anc = pose.anchors;
      if (!isPlainObject(anc)) {
        col.error('INVALID_ANCHORS', pctx + '.anchors', pctx + '.anchors must be an object');
      } else {
        assertKeys(anc, ANCHORS_KEYS, pctx + '.anchors', col);
        for (const key of ['head', 'hip', 'butt']) {
          assertVec(anc[key], [2], pctx + '.anchors.' + key, col);
        }
        assertVec(anc.vent, [2, 4], pctx + '.anchors.vent', col);
      }

      if (options.checkPng !== false && options.moveDir && validFile) {
        validatePng(
          path.join(options.moveDir, pose.file),
          validDims ? pose.width : null,
          validDims ? pose.height : null,
          {
            cache: options.pngCache || null,
            computeHash: !!options.computeHash,
            collector: col,
            diagPath: pctx + '.file',
            fighter: moveMeta.fighter,
            move: moveMeta.move,
            pose: typeof pose.id === 'string' && pose.id ? pose.id : null
          }
        );
      }
    });
  }

  let expectedTick = 0;
  let hasSmearPhase = false;
  let hasFootPlantTick = false;
  let hasBrakeTick = false;
  const referencedPoses = new Set();
  const smearTicks = [];
  let firstContactTick = null;

  if (!Array.isArray(moveMeta.timeline) || !moveMeta.timeline.length) {
    col.error('EMPTY_TIMELINE', ctx + '.timeline', ctx + '.timeline must be a non-empty array', 'Add at least one timeline entry');
  } else {
    let prevWalkDist = -Infinity;
    moveMeta.timeline.forEach((entry, idx) => {
      const tctx = ctx + '.timeline[' + idx + ']';
      if (!isPlainObject(entry)) {
        col.error('INVALID_TIMELINE_ENTRY', tctx, tctx + ' must be an object');
        return;
      }
      assertKeys(entry, TIMELINE_KEYS, tctx, col);

      if (!Number.isInteger(entry.tick) || entry.tick < 0) {
        col.error('INVALID_TICK', tctx + '.tick', tctx + '.tick must be integer >= 0');
      } else if (entry.tick !== expectedTick) {
        col.error(
          'TIMELINE_NON_CONTIGUOUS',
          tctx + '.tick',
          tctx + '.tick (' + entry.tick + ') must be contiguous (expected ' + expectedTick + ')',
          'Set tick to ' + expectedTick
        );
      }
      if (!Number.isInteger(entry.duration) || entry.duration < 1) {
        col.error('INVALID_DURATION', tctx + '.duration', tctx + '.duration must be integer >= 1');
      } else {
        expectedTick += entry.duration;
      }

      const pose = typeof entry.pose === 'string' ? poseMap.get(entry.pose) : null;
      if (!pose) {
        col.error(
          'UNKNOWN_POSE',
          tctx + '.pose',
          tctx + '.pose ("' + entry.pose + '") not found in poses',
          poseMap.size ? 'Available poses: ' + [...poseMap.keys()].join(', ') : null
        );
      } else {
        referencedPoses.add(entry.pose);
      }
      if (!PHASES.has(entry.phase)) {
        col.error(
          'INVALID_PHASE',
          tctx + '.phase',
          tctx + '.phase "' + entry.phase + '" invalid',
          'Allowed phases: ' + [...PHASES].join(', ')
        );
      }
      if (typeof entry.footPlantTick !== 'boolean' || typeof entry.brakeTick !== 'boolean') {
        col.error('INVALID_TICK_FLAGS', tctx, tctx + ' footPlantTick and brakeTick must be booleans');
      }
      if (entry.dust !== undefined && typeof entry.dust !== 'boolean') {
        col.error('INVALID_DUST', tctx + '.dust', tctx + '.dust must be boolean');
      }
      if (entry.distance !== undefined && (!Number.isFinite(entry.distance) || entry.distance < 0)) {
        col.error('INVALID_DISTANCE', tctx + '.distance', tctx + '.distance must be finite number >= 0');
      }
      if (entry.atDistance !== undefined && (!Number.isFinite(entry.atDistance) || entry.atDistance < 0)) {
        col.error('INVALID_AT_DISTANCE', tctx + '.atDistance', tctx + '.atDistance must be finite number >= 0');
      }
      if (moveMeta.move === 'walk') {
        const walkDist = entry.distance !== undefined ? entry.distance : entry.atDistance;
        if (Number.isFinite(walkDist) && walkDist >= 0) {
          if (walkDist < prevWalkDist) {
            col.error(
              'WALK_DISTANCE_NON_MONOTONIC',
              tctx + (entry.distance !== undefined ? '.distance' : '.atDistance'),
              tctx + ' walk distance (' + walkDist + ') must be monotonic non-decreasing (previous ' + prevWalkDist + ')',
              'Ensure walk timeline distance/atDistance values are non-decreasing'
            );
          }
          if (Number.isFinite(moveMeta.strideLength) && moveMeta.strideLength > 0 && walkDist >= moveMeta.strideLength) {
            col.error(
              'WALK_DISTANCE_OUT_OF_RANGE',
              tctx + (entry.distance !== undefined ? '.distance' : '.atDistance'),
              tctx + ' walk distance (' + walkDist + ') must be < strideLength (' + moveMeta.strideLength + ')',
              'Keep walk distance strictly less than strideLength (' + moveMeta.strideLength + ')'
            );
          }
          prevWalkDist = walkDist;
        }
      }
      if (entry.runtimeLift !== undefined && !Number.isFinite(entry.runtimeLift)) {
        col.error('INVALID_RUNTIME_LIFT', tctx + '.runtimeLift', tctx + '.runtimeLift must be finite number');
      }
      if (entry.squashStretch !== undefined) {
        if (!isPlainObject(entry.squashStretch)) {
          col.error('INVALID_SQUASH_STRETCH', tctx + '.squashStretch', tctx + '.squashStretch must be an object');
        } else {
          assertKeys(entry.squashStretch, SQUASH_KEYS, tctx + '.squashStretch', col);
          if (!Number.isFinite(entry.squashStretch.sx) || entry.squashStretch.sx <= 0 ||
              !Number.isFinite(entry.squashStretch.sy) || entry.squashStretch.sy <= 0) {
            col.error('INVALID_SQUASH_STRETCH', tctx + '.squashStretch', tctx + '.squashStretch sx and sy must be > 0');
          }
        }
      }

      if (entry.phase === 'smear') {
        hasSmearPhase = true;
        if (Number.isInteger(entry.tick)) smearTicks.push(entry.tick);
        if (pose && !pose.smear) {
          col.error(
            'SMEAR_POSE_FLAG_FALSE',
            tctx,
            tctx + ' phase "smear" references pose "' + pose.id + '" with smear=false',
            'Set smear: true on pose "' + pose.id + '"'
          );
        }
        if (entry.duration !== 1) {
          col.error('SMEAR_DURATION_NOT_ONE', tctx + '.duration', tctx + ' phase "smear" must have duration === 1', 'Set smear duration to 1');
        }
      }
      if (entry.phase === 'contact' && firstContactTick === null && Number.isInteger(entry.tick)) {
        firstContactTick = entry.tick;
      }
      if (entry.footPlantTick) hasFootPlantTick = true;
      if (entry.brakeTick) hasBrakeTick = true;
    });

    if (hasValidCycleTicks && expectedTick !== moveMeta.cycleTicks) {
      const delta = expectedTick - moveMeta.cycleTicks;
      col.error(
        'TIMELINE_DURATION_MISMATCH',
        ctx + '.timeline',
        ctx + ' timeline duration sum (' + expectedTick + ') must equal cycleTicks (' + moveMeta.cycleTicks + ')',
        'Timeline is ' + Math.abs(delta) + ' tick(s) ' + (delta > 0 ? 'longer' : 'shorter') +
          ' than cycleTicks; adjust durations or set cycleTicks to ' + expectedTick
      );
    }

    for (const [poseId] of poseMap.entries()) {
      if (!referencedPoses.has(poseId)) {
        col.warn(
          'ORPHAN_POSE',
          ctx + '.poses',
          ctx + ' pose "' + poseId + '" is never referenced in timeline',
          'Reference "' + poseId + '" in timeline or remove the unused pose entry'
        );
      }
    }
  }

  let hasValidBoxes = false;
  if (!isPlainObject(moveMeta.boxes)) {
    col.error('INVALID_BOXES', ctx + '.boxes', ctx + '.boxes must be an object');
  } else {
    hasValidBoxes = true;
    assertKeys(moveMeta.boxes, BOXES_KEYS, ctx + '.boxes', col);
    if (!Array.isArray(moveMeta.boxes.hurt) || !moveMeta.boxes.hurt.length) {
      col.error('INVALID_HURT_BOXES', ctx + '.boxes.hurt', ctx + '.boxes.hurt must be a non-empty array');
    } else {
      moveMeta.boxes.hurt.forEach((hb, i) => {
        const hctx = ctx + '.boxes.hurt[' + i + ']';
        if (Array.isArray(hb)) {
          assertBox4(hb, hctx, col);
        } else if (isPlainObject(hb)) {
          assertKeys(hb, TIMED_BOX_KEYS, hctx, col);
          if (!Number.isInteger(hb.startTick) || hb.startTick < 0 ||
              !Number.isInteger(hb.endTick) || hb.endTick < hb.startTick) {
            col.error('INVALID_HURT_BOX_TICKS', hctx, hctx + ' invalid startTick/endTick');
          } else if (hasValidCycleTicks && hb.endTick >= moveMeta.cycleTicks) {
            col.error(
              'HURT_BOX_OUT_OF_RANGE',
              hctx + '.endTick',
              hctx + ' must satisfy 0 <= startTick <= endTick < cycleTicks (' + moveMeta.cycleTicks + ')',
              'Set endTick <= ' + (moveMeta.cycleTicks - 1)
            );
          }
          assertBox4(hb.box, hctx + '.box', col);
        } else {
          col.error('INVALID_HURT_BOX', hctx, hctx + ' must be a box4 or {startTick, endTick, box}');
        }
      });
    }

    if (!Array.isArray(moveMeta.boxes.hit)) {
      col.error('INVALID_HIT_BOXES', ctx + '.boxes.hit', ctx + '.boxes.hit must be an array');
    } else {
      moveMeta.boxes.hit.forEach((hb, i) => {
        const hctx = ctx + '.boxes.hit[' + i + ']';
        if (!isPlainObject(hb)) {
          col.error('INVALID_HIT_BOX', hctx, hctx + ' must be an object');
          return;
        }
        assertKeys(hb, TIMED_BOX_KEYS, hctx, col);
        if (!Number.isInteger(hb.startTick) || hb.startTick < 0 ||
            !Number.isInteger(hb.endTick) || hb.endTick < hb.startTick ||
            (hasValidCycleTicks && hb.endTick >= moveMeta.cycleTicks)) {
          col.error(
            'HIT_BOX_OUT_OF_RANGE',
            hctx,
            hctx + ' must satisfy 0 <= startTick <= endTick < cycleTicks (' + moveMeta.cycleTicks + ')',
            hasValidCycleTicks ? 'Keep 0 <= startTick <= endTick <= ' + (moveMeta.cycleTicks - 1) : null
          );
        }
        assertBox4(hb.box, hctx + '.box', col);
      });
    }
  }

  if (moveMeta.move === 'jab' || moveMeta.move === 'kick' || moveMeta.move === 'whip') {
    if (!Array.isArray(moveMeta.poses) || !moveMeta.poses.some(p => p && p.smear === true)) {
      col.error(
        'STRIKE_MISSING_SMEAR_POSE',
        ctx + '.poses',
        ctx + ' strike "' + moveMeta.move + '" must include at least one pose with smear: true'
      );
    }
    if (!hasSmearPhase) {
      col.error(
        'STRIKE_MISSING_SMEAR_PHASE',
        ctx + '.timeline',
        ctx + ' strike "' + moveMeta.move + '" must include at least one timeline entry with phase: "smear"'
      );
    }
    const hitBoxes = hasValidBoxes && Array.isArray(moveMeta.boxes.hit) ? moveMeta.boxes.hit : [];
    if (hitBoxes.length < 1) {
      col.error(
        'STRIKE_MISSING_HIT_BOX',
        ctx + '.boxes.hit',
        ctx + ' strike "' + moveMeta.move + '" must include at least one hit box'
      );
    }
    if (smearTicks.length > 0) {
      const maxHitEnd = hitBoxes.reduce((acc, hb) => (Number.isInteger(hb?.endTick) ? Math.max(acc, hb.endTick) : acc), -1);
      for (const st of smearTicks) {
        if (maxHitEnd >= 0 && st > maxHitEnd) {
          col.error(
            'STRIKE_SMEAR_AFTER_HIT_END',
            ctx + '.timeline',
            ctx + ' strike "' + moveMeta.move + '" smear tick (' + st + ') must be <= active hit end (' + maxHitEnd + ')',
            'Place the smear phase at or before tick ' + maxHitEnd
          );
        }
        if (firstContactTick !== null && st > firstContactTick) {
          col.warn(
            'STRIKE_SMEAR_AFTER_CONTACT',
            ctx + '.timeline',
            ctx + ' strike "' + moveMeta.move + '" smear tick (' + st + ') occurs after first contact tick (' + firstContactTick + ')',
            'Place the smear phase at or before the first contact tick (' + firstContactTick + ')'
          );
        }
      }
    }
  }
  if (moveMeta.move === 'walk') {
    if (!Number.isFinite(moveMeta.strideLength) || moveMeta.strideLength <= 0) {
      col.error('WALK_INVALID_STRIDE', ctx + '.strideLength', ctx + ' walk must have strideLength > 0');
    }
    if (fighterMeta && moveMeta.strideLength !== fighterMeta.strideLength) {
      col.error(
        'WALK_STRIDE_MISMATCH',
        ctx + '.strideLength',
        ctx + '.strideLength (' + moveMeta.strideLength + ') must match fighter.json strideLength (' + fighterMeta.strideLength + ')',
        'Set walk strideLength to ' + fighterMeta.strideLength
      );
    }
    if (!hasFootPlantTick) {
      col.error('WALK_MISSING_FOOT_PLANT_TICK', ctx + '.timeline', ctx + ' walk must have at least one footPlantTick: true');
    }
  }
  if (moveMeta.move === 'walk-stop') {
    if (!Number.isFinite(moveMeta.strideLength) || moveMeta.strideLength <= 0) {
      col.error('WALK_STOP_INVALID_STRIDE', ctx + '.strideLength', ctx + ' walk-stop must have strideLength > 0');
    }
    if (fighterMeta && moveMeta.strideLength !== fighterMeta.strideLength) {
      col.error(
        'WALK_STOP_STRIDE_MISMATCH',
        ctx + '.strideLength',
        ctx + '.strideLength (' + moveMeta.strideLength + ') must match fighter.json strideLength (' + fighterMeta.strideLength + ')',
        'Set walk-stop strideLength to ' + fighterMeta.strideLength
      );
    }
    if (!hasBrakeTick) {
      col.error('WALK_STOP_MISSING_BRAKE_TICK', ctx + '.timeline', ctx + ' walk-stop must have at least one brakeTick: true');
    }
  }

  if (options.checkSim) {
    const simMoves = loadSimMoves(options.rootDir || root);
    const simDef = simMoves?.[moveMeta.move];
    if (simDef) {
      if (hasValidCycleTicks && moveMeta.cycleTicks !== simDef.dur) {
        col.error(
          'SIM_DURATION_MISMATCH',
          ctx + '.cycleTicks',
          ctx + '.cycleTicks (' + moveMeta.cycleTicks + ') does not match src/sim.js M.' + moveMeta.move + '.dur (' + simDef.dur + ')',
          'Set cycleTicks to ' + simDef.dur + ' to match src/sim.js'
        );
      }
      const expectedHits = simDef.hit || [];
      const actualHits = hasValidBoxes && Array.isArray(moveMeta.boxes.hit) ? moveMeta.boxes.hit : [];
      if (actualHits.length !== expectedHits.length) {
        col.error(
          'SIM_HIT_COUNT_MISMATCH',
          ctx + '.boxes.hit',
          ctx + '.boxes.hit length (' + actualHits.length + ') does not match src/sim.js M.' + moveMeta.move + '.hit length (' + expectedHits.length + ')',
          'Sync boxes.hit with src/sim.js M.' + moveMeta.move + '.hit'
        );
      } else {
        for (let i = 0; i < expectedHits.length; i++) {
          const eh = expectedHits[i];
          const ah = actualHits[i];
          const expStart = eh.a[0];
          const expEnd = eh.a[1];
          const expBox = eh.b;
          if (!ah || ah.startTick !== expStart || ah.endTick !== expEnd ||
              !Array.isArray(ah.box) || ah.box.length !== expBox.length ||
              ah.box.some((v, bi) => v !== expBox[bi])) {
            col.error(
              'SIM_HIT_MISMATCH',
              ctx + '.boxes.hit[' + i + ']',
              ctx + '.boxes.hit[' + i + '] does not match src/sim.js M.' + moveMeta.move + '.hit[' + i + ']',
              'Expected { startTick: ' + expStart + ', endTick: ' + expEnd + ', box: ' + JSON.stringify(expBox) + ' }'
            );
          }
        }
      }
    }
  }

  if (options.collectAll) {
    return { moveMeta, clip, valid: col.errors.length === 0, errors: col.errors, warnings: col.warnings };
  }
  return { moveMeta, clip };
}

function loadValidatedMoves(fighterDir, options = {}) {
  return withFighterSourceRead(fighterDir, () => readValidatedMoves(fighterDir, options));
}

function readValidatedMoves(fighterDir, options) {
  const framesDir = path.join(fighterDir, 'frames');
  const col = options.collector || new Collector({ collectAll: !!options.collectAll, strict: !!options.strict });
  const fighterMeta = options.fighterMeta ?? null;
  const moves = new Map();
  const clipToMove = new Map();
  const layoutPath = resolveSafeLegacySheetsPath(fighterDir, fighterMeta?.legacySheets);
  let legacyLayout = null;
  if (layoutPath && fs.existsSync(layoutPath)) {
    try {
      legacyLayout = JSON.parse(fs.readFileSync(layoutPath, 'utf8'));
    } catch (error) {
      col.error('INVALID_JSON', layoutPath, layoutPath + ' failed to parse JSON: ' + error.message);
    }
  }

  const entries = fs.existsSync(framesDir) ? fs.readdirSync(framesDir, { withFileTypes: true }) : [];
  const moveDirs = entries.filter(d => d.isDirectory()).map(d => d.name).sort();

  for (const moveName of moveDirs) {
    const moveDir = path.join(framesDir, moveName);
    const movePath = path.join(moveDir, 'move.json');
    if (!fs.existsSync(movePath)) {
      if (options.requireMoveJson) {
        col.error('MISSING_MOVE_JSON', movePath, 'Missing move metadata: ' + movePath, 'Create ' + movePath + ' or remove empty directory');
      }
      continue;
    }
    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(movePath, 'utf8'));
    } catch (error) {
      col.error('INVALID_JSON', movePath, movePath + ' failed to parse JSON: ' + error.message, 'Fix JSON syntax in ' + movePath);
      continue;
    }
    const { moveMeta, clip } = validateMove(raw, {
      dir: fighterDir,
      moveDir,
      filePath: movePath,
      expectedMove: moveName,
      fighterMeta,
      legacyLayout,
      checkPng: options.checkPng !== false,
      pngCache: options.pngCache || null,
      computeHash: !!options.computeHash,
      checkSim: !!options.checkSim,
      rootDir: options.rootDir || root,
      collector: col
    });
    if (clip && clipToMove.has(clip)) {
      col.error(
        'CLIP_COLLISION',
        movePath + '.clip',
        movePath + ' clip "' + clip + '" collides with move "' + clipToMove.get(clip) + '"',
        'Assign a distinct clip name in move.json or fighter.json clipMap'
      );
    } else if (clip) {
      clipToMove.set(clip, moveName);
    }
    moves.set(moveName, { moveMeta, moveDir, clip });
  }

  if (fighterMeta !== null) {
    const coveredSet = new Set(Array.isArray(fighterMeta.coveredMoves) ? fighterMeta.coveredMoves : []);
    const manifestPath = path.join(fighterDir, 'fighter.json');
    for (const covered of coveredSet) {
      if (!moves.has(covered)) {
        col.error(
          'COVERED_MOVE_MISSING_DIR',
          manifestPath + '.coveredMoves',
          manifestPath + ' coveredMove "' + covered + '" has no frames/' + covered + '/move.json',
          'Create frames/' + covered + '/move.json or remove "' + covered + '" from coveredMoves'
        );
      }
    }
    for (const moveName of moves.keys()) {
      if (!coveredSet.has(moveName)) {
        col.error(
          'UNLISTED_FRAME_MOVE',
          manifestPath + '.coveredMoves',
          manifestPath + ' coveredMoves is missing frames/' + moveName + '/move.json',
          'Add "' + moveName + '" to fighter.json coveredMoves'
        );
      }
    }
  }

  return { moves, clipToMove, legacyLayout };
}

function validateFighterCrossReferences(manifestPath, fighterMeta, movesMap, clipToMove, layout, col) {
  if (!isPlainObject(fighterMeta)) return;

  if (isPlainObject(fighterMeta.preserveLegacySlots)) {
    for (const [clip, slots] of Object.entries(fighterMeta.preserveLegacySlots)) {
      if (!Array.isArray(slots)) continue;
      const moveName = clipToMove.get(clip);
      if (moveName && movesMap.has(moveName)) {
        const { moveMeta } = movesMap.get(moveName);
        if (Array.isArray(moveMeta?.poses)) {
          const pngCels = new Set(moveMeta.poses.map((p, i) => p?.celNumber ?? (i + 1)));
          for (const slot of slots) {
            if (pngCels.has(slot)) {
              col.error(
                'PRESERVE_LEGACY_SLOT_COLLISION',
                manifestPath + '.preserveLegacySlots.' + clip,
                manifestPath + ' preserveLegacySlots.' + clip + ' slot ' + slot + ' collides with PNG celNumber ' + slot + ' in move "' + moveName + '"',
                'Remove slot ' + slot + ' from preserveLegacySlots.' + clip + ' or change pose.celNumber'
              );
            }
          }
        }
      }
    }
  }

  if (isPlainObject(fighterMeta.legacyAlias)) {
    const layoutSheets = layout?.sheets && isPlainObject(layout.sheets) ? layout.sheets : null;
    for (const [srcSheet, targetClip] of Object.entries(fighterMeta.legacyAlias)) {
      if (clipToMove.has(targetClip)) {
        col.error(
          'LEGACY_ALIAS_COLLISION',
          manifestPath + '.legacyAlias.' + srcSheet,
          manifestPath + ' legacyAlias.' + srcSheet + ' target "' + targetClip + '" collides with an existing clip',
          'Pick a target clip name not already claimed by a PNG move'
        );
      } else if (layoutSheets && Object.prototype.hasOwnProperty.call(layoutSheets, targetClip) && !clipToMove.has(targetClip)) {
        col.error(
          'LEGACY_ALIAS_COLLISION',
          manifestPath + '.legacyAlias.' + srcSheet,
          manifestPath + ' legacyAlias.' + srcSheet + ' target "' + targetClip + '" collides with an existing clip',
          'Pick a target clip name not already used by layout.json sheet "' + targetClip + '"'
        );
      }
    }
  }
}

function validateFighterDir(fighterDir, options = {}) {
  return withFighterSourceRead(fighterDir, () => readValidatedFighter(fighterDir, options));
}

function readValidatedFighter(fighterDir, options) {
  const col = options.collector || new Collector({ collectAll: !!options.collectAll, strict: !!options.strict });
  const manifestPath = path.join(fighterDir, 'fighter.json');
  if (!fs.existsSync(manifestPath)) {
    col.error('MISSING_FIGHTER_MANIFEST', manifestPath, 'Missing fighter manifest: ' + manifestPath, 'Create fighter.json in ' + fighterDir);
    return { fighterMeta: null, moves: new Map(), valid: false, errors: col.errors, warnings: col.warnings };
  }

  let rawManifest;
  try {
    rawManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    col.error('INVALID_JSON', manifestPath, manifestPath + ' failed to parse JSON: ' + error.message, 'Fix JSON syntax in ' + manifestPath);
    return { fighterMeta: null, moves: new Map(), valid: false, errors: col.errors, warnings: col.warnings };
  }

  const fighterMeta = validateFighter(rawManifest, {
    ...options,
    dir: fighterDir,
    filePath: manifestPath,
    collector: col,
    collectAll: false
  });

  const framesDir = path.join(fighterDir, 'frames');
  if (!fs.existsSync(framesDir)) {
    col.error('MISSING_FRAMES_DIR', framesDir, 'Missing frames directory: ' + framesDir, 'Create ' + framesDir + ' with per-move subdirectories');
    return { fighterMeta, moves: new Map(), valid: false, errors: col.errors, warnings: col.warnings };
  }

  const { moves: loadedMoves, clipToMove, legacyLayout } = readValidatedMoves(fighterDir, {
    fighterMeta,
    checkPng: options.checkPng !== false,
    pngCache: options.pngCache || null,
    computeHash: !!options.computeHash,
    checkSim: !!options.checkSim,
    rootDir: options.rootDir || root,
    requireMoveJson: true,
    collector: col
  });

  const moves = new Map();
  for (const [moveName, entry] of loadedMoves.entries()) {
    moves.set(moveName, entry.moveMeta);
  }

  if (!options.allowPartial) {
    for (const reqMove of CORE_MOVES) {
      if (!moves.has(reqMove)) {
        col.error(
          'MISSING_CORE_MOVE',
          fighterDir,
          fighterDir + ' missing required core move frames/' + reqMove + '/move.json',
          'Add frames/' + reqMove + '/move.json or pass --allow-partial'
        );
      }
    }
  }

  validateFighterCrossReferences(manifestPath, fighterMeta, loadedMoves, clipToMove, legacyLayout, col);

  if (options.collectAll) {
    return { fighterMeta, moves, valid: col.errors.length === 0, errors: col.errors, warnings: col.warnings };
  }
  return { fighterMeta, moves };
}

function formatDiagnostic(d) {
  return '  [' + d.severity.toUpperCase() + ' ' + d.code + '] ' + d.message + (d.hint ? '\n    hint: ' + d.hint : '');
}

function main(argv) {
  const args = argv.slice(2);
  const allowPartial = args.includes('--allow-partial');
  const all = args.includes('--all');
  const strict = args.includes('--strict');
  const json = args.includes('--json');
  const checkSim = args.includes('--check-sim');
  const knownFlags = new Set(['--allow-partial', '--all', '--strict', '--json', '--check-sim']);
  for (const a of args) {
    if (a.startsWith('--') && !knownFlags.has(a)) {
      throw Error('Unknown flag: ' + a);
    }
  }
  const ids = args.filter(a => !a.startsWith('--'));

  if (!all && ids.length !== 1) {
    throw Error('Usage: node tools/validate-source.js <fighter-id> [--allow-partial] [--strict] [--json] [--check-sim] | --all [...]');
  }

  const artDir = path.join(root, 'art');
  const targets = all
    ? fs.readdirSync(artDir, { withFileTypes: true })
        .filter(d => d.isDirectory())
        .map(d => d.name)
        .filter(name => {
          const d = path.join(artDir, name);
          return fs.existsSync(path.join(d, 'fighter.json')) || fs.existsSync(path.join(d, 'frames'));
        })
        .sort()
    : ids;

  if (all && targets.length === 0) {
    if (json) {
      console.log(JSON.stringify({ ok: true, strict, checkSim, fighters: [] }, null, 2));
    } else {
      console.log('validate-source: no PNG+JSON fighters found under art/');
    }
    return true;
  }

  const results = [];
  let allValid = true;

  for (const id of targets) {
    if (!ID_RE.test(id)) throw Error('Invalid fighter id: ' + id);
    const dir = path.join(artDir, id);
    const res = validateFighterDir(dir, {
      allowPartial,
      expectedId: id,
      collectAll: true,
      strict,
      checkSim,
      rootDir: root
    });
    if (!res.valid) allValid = false;
    results.push({
      id,
      valid: res.valid,
      moveCount: res.moves.size,
      errors: res.errors,
      warnings: res.warnings
    });
  }

  if (json) {
    console.log(JSON.stringify({ ok: allValid, strict, checkSim, fighters: results }, null, 2));
    return allValid;
  }

  for (const r of results) {
    if (r.valid) {
      const warnSuffix = r.warnings.length ? ' (' + r.warnings.length + ' warning(s))' : '';
      console.log('OK ' + r.id + ': ' + r.moveCount + ' move(s) validated' + warnSuffix);
      for (const w of r.warnings) console.log(formatDiagnostic(w));
    } else {
      console.error('FAIL ' + r.id + ': ' + r.errors.length + ' error(s)' + (r.warnings.length ? ', ' + r.warnings.length + ' warning(s)' : ''));
      for (const e of r.errors) console.error(formatDiagnostic(e));
      for (const w of r.warnings) console.error(formatDiagnostic(w));
    }
  }

  return allValid;
}

if (require.main === module) {
  try {
    const ok = main(process.argv);
    if (!ok) process.exit(1);
  } catch (error) {
    console.error('VALIDATION FAILED: ' + error.message);
    process.exit(1);
  }
}

module.exports = {
  loadSchema,
  defaultClipName,
  validatePng,
  validateFighter,
  validateMove,
  validateFighterDir,
  loadValidatedMoves,
  ARCHETYPES,
  MOVE_NAMES,
  CORE_MOVES,
  PHASES
};
