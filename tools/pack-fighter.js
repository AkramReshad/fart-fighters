// Build-time only. Needs dwebp and cwebp from libwebp. See docs/fighter-animation.md.
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { publish, verifyLineupCoverage } = require('./fighter-atlas.js');
const { readPng: pngReadPng } = require('./png.js');
const { ALPHA_CUTOFF, readSheet, readLegacySheet, split, footprint, trimPng } = require('./webp-sheet.js');
const {
  limit, DEFAULT_CACHE_DIR, poseToSpec, assembleLayout, createAtlas,
  writeAtlasManifest, tileCacheKey, getCachedTile, createSheetSlotAdder
} = require('./atlas-packer.js');
const { compileFighterMeta } = require('./compile-meta.js');
const { withFighterSourceRead } = require('./fighter-registration.js');
const { validateFighter, validatePng, loadValidatedMoves } = require('./validate-source.js');

const root = path.resolve(__dirname, '..');

function readPng(filePath, options = {}) {
  const opts = typeof options === 'number' ? { alphaCutoff: options } : options;
  return pngReadPng(filePath, {
    alphaCutoff: ALPHA_CUTOFF, requireTransparency: true, requireRgba: true, requireVisibleInk: true, ...opts
  });
}

function loadFighterSource(dir, options = {}) {
  return withFighterSourceRead(dir, () => loadSource(dir, options));
}

function loadSource(dir, options) {
  const fighterPath = path.join(dir, 'fighter.json');
  const framesDir = path.join(dir, 'frames');
  const hasFighter = fs.existsSync(fighterPath);
  const hasFrames = fs.existsSync(framesDir);

  let fighterMeta = null;
  if (hasFighter) {
    fighterMeta = validateFighter(JSON.parse(fs.readFileSync(fighterPath, 'utf8')), {
      dir, filePath: fighterPath, allowPartial: options.allowPartial ?? true, expectedId: options.expectedId
    });
  }

  const layoutFile = fighterMeta?.legacySheets === null ? null : path.join(dir, fighterMeta?.legacySheets || 'layout.json');
  const layout = layoutFile && fs.existsSync(layoutFile) ? JSON.parse(fs.readFileSync(layoutFile, 'utf8')) : null;
  if (!hasFighter && !hasFrames && !layout) throw Error('Missing fighter.json, frames/, and layout.json in ' + dir);

  const { moves, clipToMove } = loadValidatedMoves(dir, {
    fighterMeta, checkPng: options.checkPng ?? false, pngCache: options.pngCache || null,
    computeHash: !!options.computeHash, requireMoveJson: false
  });

  const controllerClips = new Set();
  const occupiedClips = new Set([
    ...clipToMove.keys(), ...Object.keys(layout?.sheets ?? {}), ...Object.values(fighterMeta?.legacyAlias ?? {})
  ]);
  for (const [moveName, entry] of moves) {
    if (!entry.moveMeta.poses.some(pose => pose.controllerCel)) continue;
    const sourceClip = 'source_' + entry.clip;
    if (occupiedClips.has(sourceClip)) throw Error('Controller-bound move "' + moveName + '" conflicts with clip "' + sourceClip + '"');
    controllerClips.add(entry.clip);
    occupiedClips.add(sourceClip);
    clipToMove.delete(entry.clip);
    clipToMove.set(sourceClip, moveName);
    entry.clip = sourceClip;
  }

  return { fighterMeta, layout, moves, clipToMove, controllerClips, hasPngSource: hasFighter || moves.size > 0 };
}

function resolveClipTiles(dir, clip, selectedSlots = null) {
  return withFighterSourceRead(dir, () => loadClipTiles(dir, clip, selectedSlots));
}

function loadClipTiles(dir, clip, selectedSlots) {
  const source = loadSource(dir, { allowPartial: true, checkPng: false });
  const slotFilter = selectedSlots instanceof Set ? selectedSlots : null;
  const moveName = source.clipToMove.get(clip);

  if (moveName) {
    const { moveMeta, moveDir } = source.moves.get(moveName);
    const tiles = [];
    moveMeta.poses.forEach((pose, idx) => {
      const cel = pose.celNumber ?? (idx + 1);
      if (slotFilter && !slotFilter.has(cel - 1)) return;
      const pngPath = path.join(moveDir, pose.file);
      const image = readPng(pngPath);
      const cell = trimPng(image, pngPath);
      tiles[cel - 1] = { image, cell, spec: poseToSpec(cell, pose, moveMeta, source.fighterMeta), effect: false, pose };
    });
    const preserveSlots = source.fighterMeta?.preserveLegacySlots?.[clip];
    const legacySheet = source.layout?.sheets?.[clip];
    if (preserveSlots && legacySheet) {
      const neededLegacy = preserveSlots.filter(s => !tiles[s - 1] && (!slotFilter || slotFilter.has(s - 1)));
      if (neededLegacy.length > 0) {
        const legacyImg = readLegacySheet(path.join(dir, clip + '.webp'), legacySheet);
        const legacyCells = split(legacyImg, legacySheet.columns, legacySheet.cels.length / legacySheet.columns, legacySheet.seams);
        for (const s of neededLegacy) {
          if (legacySheet.cels[s - 1] && legacyCells[s - 1]) {
            tiles[s - 1] = { image: legacyImg, cell: legacyCells[s - 1], spec: legacySheet.cels[s - 1], effect: !!legacySheet.effect };
          }
        }
      }
    }
    return { source: 'png', tiles };
  }

  let sheetName = clip;
  let sheetDef = source.layout?.sheets?.[sheetName];
  if (!sheetDef && source.fighterMeta?.legacyAlias) {
    const aliased = Object.entries(source.fighterMeta.legacyAlias).find(([, target]) => target === clip)?.[0];
    if (aliased && source.layout?.sheets?.[aliased]) {
      sheetName = aliased;
      sheetDef = source.layout.sheets[sheetName];
    }
  }
  if (!sheetDef) throw Error('Clip "' + clip + '" not found in ' + dir);
  const original = readLegacySheet(path.join(dir, sheetName + '.webp'), sheetDef);
  const cuts = split(original, sheetDef.columns, sheetDef.cels.length / sheetDef.columns, sheetDef.seams);
  const tiles = sheetDef.cels.map((spec, i) => (
    spec === null || !cuts[i] || (slotFilter && !slotFilter.has(i))
      ? null : { image: original, cell: cuts[i], spec, effect: !!sheetDef.effect }
  ));
  return { source: 'webp', tiles };
}

function pack(id, options = {}) {
  if (!/^[a-z][a-z0-9]*$/.test(id || '')) throw Error('Usage: node tools/pack-fighter.js <fighter-id>');
  const rootDir = options.rootDir || root;
  const dir = options.artDir || path.join(rootDir, 'art', id);
  const publishPacked = withFighterSourceRead(dir, () => preparePack(id, dir, rootDir, options));
  return publishPacked();
}

function preparePack(id, dir, rootDir, options) {
  const outDir = options.outDir || path.join(rootDir, 'src');
  const useCache = !options.noCache;
  const cacheDir = options.cacheDir || DEFAULT_CACHE_DIR;
  const blockAlign = options.blockAlign ?? 1;
  const ownsPngCache = !options.pngCache;
  const pngCache = options.pngCache || new Map();

  const source = loadSource(dir, {
    allowPartial: options.allowPartial ?? true, expectedId: id, checkPng: !useCache, pngCache, computeHash: false
  });
  const { fighterMeta, layout, moves, controllerClips, hasPngSource } = source;
  const density = fighterMeta?.density ?? layout?.density;
  if (!Number.isFinite(density) || density <= 0) throw Error('Missing valid density in fighter.json or layout.json for ' + id);

  const atlas = createAtlas(density, { dedupe: hasPngSource });
  const clips = [], clipSources = new Map(), overriddenClips = new Set(), pngClipMap = new Map();
  const counters = { cacheHits: 0, cacheMisses: 0 };

  // Step A: Pack PNG+JSON covered moves, consulting disk tile cache before decoding PNGs.
  const rawHashCache = new Map();
  for (const [moveName, { moveMeta, moveDir, clip }] of moves.entries()) {
    const rects = [], tileEntries = [];
    const pixelsPerUnit = moveMeta.pixelsPerUnit ?? fighterMeta?.pixelsPerUnit ?? 1;
    moveMeta.poses.forEach((pose, idx) => {
      const pngPath = path.join(moveDir, pose.file);
      const cel = pose.celNumber ?? (idx + 1);
      let rect, sourceRect, originalSize;
      if (useCache) {
        if (!fs.existsSync(pngPath)) {
          validatePng(pngPath, pose.width, pose.height, {
            fighter: fighterMeta?.id || id, move: moveName, pose: pose.id
          });
        }
        let rawHash = rawHashCache.get(pngPath);
        if (!rawHash) {
          rawHash = createHash('sha256').update(fs.readFileSync(pngPath)).digest('hex');
          rawHashCache.set(pngPath, rawHash);
        }
        const key = tileCacheKey({
          sourceFileHash: rawHash,
          pose: {
            width: pose.width,
            height: pose.height,
            pivotX: pose.pivot.x,
            pivotY: pose.pivot.y,
            scale: Number.isFinite(pose.scale) ? pose.scale : null,
            visibleHeight: Number.isFinite(pose.visibleHeight) ? pose.visibleHeight : null,
            lift: pose.lift ?? 0,
            pixelsPerUnit
          },
          density,
          effect: false,
          seams: null,
          alphaCutoff: ALPHA_CUTOFF,
          dedupe: hasPngSource
        });
        const cached = getCachedTile(key, cacheDir, { dedupe: hasPngSource, requireOriginalSize: true });
        if (cached && cached.originalSize[0] === pose.width && cached.originalSize[1] === pose.height) {
          rect = atlas.addCached(cached);
          sourceRect = [cached.cell.x0, cached.cell.y0, cached.cell.width, cached.cell.height];
          originalSize = cached.originalSize;
          counters.cacheHits++;
        } else {
          const image = validatePng(pngPath, pose.width, pose.height, {
            cache: pngCache, fighter: fighterMeta?.id || id, move: moveName, pose: pose.id
          });
          const cell = trimPng(image, pngPath);
          const spec = poseToSpec(cell, pose, moveMeta, fighterMeta);
          rect = atlas.add(image, cell, spec, false, { key, cacheDir, originalSize: [image.w, image.h] });
          sourceRect = [cell.x0, cell.y0, cell.width, cell.height];
          originalSize = [image.w, image.h];
          counters.cacheMisses++;
        }
      } else {
        const image = readPng(pngPath, { cache: pngCache });
        const cell = trimPng(image, pngPath);
        const spec = poseToSpec(cell, pose, moveMeta, fighterMeta);
        rect = atlas.add(image, cell, spec, false);
        sourceRect = [cell.x0, cell.y0, cell.width, cell.height];
        originalSize = [image.w, image.h];
        counters.cacheMisses++;
      }
      rects[cel - 1] = rect;
      tileEntries[cel - 1] = {
        rect, poseId: pose.id,
        source: {
          type: 'png-frame', file: path.relative(rootDir, pngPath).replace(/\\/g, '/'),
          sourceRect, originalSize
        }
      };
    });
    for (let i = 0; i < rects.length; i++) {
      if (rects[i] === undefined) rects[i] = null;
      if (tileEntries[i] === undefined) tileEntries[i] = null;
    }
    if (!rects.some(Boolean)) throw Error(moveName + ': No drawings selected');
    clips.push([clip, rects]);
    clipSources.set(clip, tileEntries);
    pngClipMap.set(clip, { rects, tileEntries });
    overriddenClips.add(clip);
  }
  rawHashCache.clear();
  if (ownsPngCache) pngCache.clear();

  // Step B: Pack legacy layout.json sheets (skipping dwebp/split/rasterize on full tile-cache hits).
  if (layout && layout.sheets) {
    for (const [name, sheetDef] of Object.entries(layout.sheets)) {
      const { columns, cels, seams, effect, matteFloor } = sheetDef;
      if (!/^[a-z]\w*$/.test(name) || ['density', 'src'].includes(name) ||
          !Number.isInteger(columns) || columns < 1 || !Array.isArray(cels) || !cels.length || cels.length % columns) {
        throw Error('Invalid sheet ' + name);
      }
      const isOverridden = overriddenClips.has(name);
      const preserveSlots = isOverridden ? fighterMeta?.preserveLegacySlots?.[name] : null;
      const aliasClip = isOverridden || controllerClips.has(name) ? fighterMeta?.legacyAlias?.[name] : null;
      if (isOverridden && !preserveSlots && !aliasClip) continue;

      const webpPath = path.join(dir, name + '.webp');
      const relWebp = path.relative(rootDir, webpPath).replace(/\\/g, '/');
      try {
        if ((!isOverridden || aliasClip) && effect && cels.some(s => s === null)) {
          throw Error('Effect loops need a drawing in every slot');
        }
        const needed = new Set();
        if (isOverridden && preserveSlots) {
          const existing = pngClipMap.get(name);
          for (const slot of preserveSlots) {
            if (existing.rects[slot - 1] != null) continue;
            if (cels[slot - 1] === null || cels[slot - 1] === undefined) throw Error('Preserved slot ' + slot + ' is null in layout.json');
            needed.add(slot - 1);
          }
        }
        if (!isOverridden || aliasClip) cels.forEach((spec, i) => { if (spec !== null) needed.add(i); });

        const addSlot = createSheetSlotAdder({
          webpPath, columns, cels, seams, effect, matteFloor, density, needed, atlas, useCache, cacheDir, counters, dedupe: hasPngSource
        });

        if (isOverridden && preserveSlots) {
          const existing = pngClipMap.get(name);
          for (const slot of preserveSlots) {
            const idx = slot - 1;
            if (existing.rects[idx] != null) continue;
            const rect = addSlot(idx);
            existing.rects[idx] = rect;
            existing.tileEntries[idx] = { rect, poseId: null, source: { type: 'webp-sheet', file: relWebp, sheet: name, celIndex: idx } };
          }
          for (let i = 0; i < existing.rects.length; i++) {
            if (existing.rects[i] === undefined) existing.rects[i] = null;
            if (existing.tileEntries[i] === undefined) existing.tileEntries[i] = null;
          }
        }
        if (!isOverridden || aliasClip) {
          const targetClips = isOverridden ? [aliasClip] : aliasClip ? [name, aliasClip] : [name];
          const rects = [], tileEntries = [];
          cels.forEach((spec, i) => {
            if (spec === null) { rects.push(null); tileEntries.push(null); return; }
            const rect = addSlot(i);
            rects.push(rect);
            tileEntries.push({ rect, poseId: null, source: { type: 'webp-sheet', file: relWebp, sheet: name, celIndex: i } });
          });
          if (!rects.some(Boolean)) throw Error('No drawings selected');
          for (const targetClip of targetClips) {
            if (!/^[a-z]\w*$/.test(targetClip) || ['density', 'src'].includes(targetClip)) throw Error('Invalid clip name ' + targetClip);
            if (clipSources.has(targetClip)) throw Error('Clip "' + targetClip + '" collides with an existing clip');
            clips.push([targetClip, rects]);
            clipSources.set(targetClip, tileEntries);
          }
        }
      } catch (error) {
        throw Error(name + ': ' + error.message);
      }
    }
  }

  // Step C: Encode WebP atlas, embed FF.<id>Meta when PNG source exists, and publish atomically.
  const packedLayout = atlas.encodeWithLayout({ blockAlign, encodeWebp: true });
  const compiledMeta = hasPngSource ? compileFighterMeta(id, fighterMeta, moves, density) : null;
  const codeLines = [
    '// Generated by tools/pack-fighter.js from art/' + id + (hasPngSource ? '.' : '/layout.json.'),
    '// [source x, y, width, height, pivot x, y]. Pivots are in logical game units.',
    'FF.' + id + 'Frames = {',
    '  density: ' + density + ',',
    clips.map(([name, rects]) => '  ' + name + ': ' + JSON.stringify(rects)).join(',\n'),
    '};'
  ];
  if (compiledMeta) codeLines.push('FF.' + id + 'Meta = ' + JSON.stringify(compiledMeta) + ';');
  codeLines.push('');
  const code = codeLines.join('\n');

  return () => {
    fs.mkdirSync(outDir, { recursive: true });
    publish(outDir, id, packedLayout.webp, code);

    if (!options.quiet) {
      console.log(
        packedLayout.frames.length + ' cels, ' + packedLayout.width + ' × ' + packedLayout.height + ', ' +
        packedLayout.webp.length + ' bytes (utilization ' + (packedLayout.utilization * 100).toFixed(1) +
        '%, headroom ' + packedLayout.headroomX + '×' + packedLayout.headroomY + 'px)'
      );
    }
    if (Math.min(packedLayout.headroomX, packedLayout.headroomY) < 128) {
      console.warn('WARNING: ' + id + ' atlas is within 128px of the ' + limit + 'px limit (headroom ' + packedLayout.headroomX + '×' + packedLayout.headroomY + 'px)');
    }

    const manifest = (options.atlasManifest || options.atlasPng)
      ? writeAtlasManifest({
          id, rootDir, outDir, packedLayout, code, density, clipSources,
          atlasManifest: options.atlasManifest, atlasPng: options.atlasPng, blockAlign
        })
      : null;

    return {
      id, density, clips, meta: compiledMeta, manifest,
      stats: {
        cels: packedLayout.frames.length, width: packedLayout.width, height: packedLayout.height,
        bytes: packedLayout.webp.length, utilization: packedLayout.utilization,
        headroomX: packedLayout.headroomX, headroomY: packedLayout.headroomY, ...counters
      }
    };
  };
}

function listPackableFighters(rootDir = root) {
  const artDir = path.join(rootDir, 'art');
  return fs.readdirSync(artDir, { withFileTypes: true })
    .filter(d => d.isDirectory() && /^[a-z][a-z0-9]*$/.test(d.name))
    .map(d => d.name)
    .filter(name => fs.existsSync(path.join(artDir, name, 'fighter.json')) || fs.existsSync(path.join(artDir, name, 'layout.json')))
    .sort();
}

function maxMtimeMs(dir) {
  let latest = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) latest = Math.max(latest, maxMtimeMs(p));
    else if (entry.isFile()) latest = Math.max(latest, fs.statSync(p).mtimeMs);
  }
  return latest;
}

function listChangedFighters(rootDir = root) {
  const all = listPackableFighters(rootDir);
  const changed = new Set();
  try {
    const status = execFileSync('git', ['status', '--porcelain', 'art/'], { cwd: rootDir, encoding: 'utf8' });
    for (const line of status.split('\n')) {
      const m = /^..\s+(?:.*->\s+)?art\/([a-z][a-z0-9]*)\//.exec(line);
      if (m && all.includes(m[1])) changed.add(m[1]);
    }
  } catch { /* non-git workspace */ }
  for (const id of all) {
    if (changed.has(id)) continue;
    const outWebp = path.join(rootDir, 'src', id + '.webp');
    if (!fs.existsSync(outWebp) || maxMtimeMs(path.join(rootDir, 'art', id)) > fs.statSync(outWebp).mtimeMs) changed.add(id);
  }
  return all.filter(id => changed.has(id));
}

function parseCli(argv) {
  const args = argv.slice(2);
  let id = null, all = false, changed = false, withLineup = false, verifyLineup = false;
  let noCache = false, json = false, atlasManifest = false, atlasPng = false, blockAlign = 1;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--all') all = true;
    else if (arg === '--changed') changed = true;
    else if (arg === '--with-lineup') withLineup = true;
    else if (arg === '--verify-lineup') verifyLineup = true;
    else if (arg === '--no-cache') noCache = true;
    else if (arg === '--json') json = true;
    else if (arg === '--atlas-png') { atlasPng = true; if (!atlasManifest) atlasManifest = true; }
    else if (arg === '--block-align') {
      const val = Number(args[++i]);
      if (!Number.isInteger(val) || val < 1) throw Error('Expected positive integer after --block-align');
      blockAlign = val;
    } else if (arg === '--atlas-manifest') {
      const next = args[i + 1];
      if (next && !next.startsWith('--') && (id !== null || all || changed || /[\\/]/.test(next) || next.startsWith('.') || (args[i + 2] && !args[i + 2].startsWith('--')))) {
        atlasManifest = next; i++;
      } else atlasManifest = true;
    } else if (arg.startsWith('--')) throw Error('Unknown option ' + arg);
    else if (id === null) id = arg;
    else throw Error('Unexpected positional argument: ' + arg);
  }
  return { id, all, changed, withLineup, verifyLineup, noCache, json, atlasManifest, atlasPng, blockAlign };
}

module.exports = { readSheet, split, createAtlas, readPng, trimPng, poseToSpec, resolveClipTiles, loadFighterSource, assembleLayout, pack };

if (require.main === module) {
  if (process.argv[2] === '--measure') {
    const [, , , file, cols, rows] = process.argv;
    if (![cols, rows].every(n => Number.isInteger(+n) && +n > 0)) throw Error('Expected <sheet.webp> <columns> <rows>');
    const layout = path.join(path.dirname(file), 'layout.json');
    const sheetDef = fs.existsSync(layout) ? JSON.parse(fs.readFileSync(layout, 'utf8')).sheets?.[path.basename(file, '.webp')] : undefined;
    const image = readLegacySheet(file, sheetDef);
    const cells = split(image, +cols, +rows, sheetDef?.seams);
    console.table(cells.map((cell, i) => (!cell ? { cel: i + 1, base: 'empty' } : { cel: i + 1, x0: cell.x0, y0: cell.y0, width: cell.width, height: cell.height, base: footprint(image, cell) })));
  } else {
    const opts = parseCli(process.argv);
    const targets = opts.all ? listPackableFighters(root) : opts.changed ? listChangedFighters(root) : opts.id !== null ? [opts.id] : (opts.withLineup || opts.verifyLineup) ? [] : [null];
    const packed = targets.map(target => { const res = pack(target, { ...opts, quiet: opts.json }); return { id: res.id, density: res.density, ...res.stats }; });
    const lineup = opts.withLineup ? require('./pack-lineup.js').packLineup({ rootDir: root, quiet: opts.json }) : null;
    const lineupVerification = opts.verifyLineup ? verifyLineupCoverage(path.join(root, 'src')) : null;
    if (opts.json) console.log(JSON.stringify({ packed, lineup, lineupVerification }, null, 2));
  }
}
