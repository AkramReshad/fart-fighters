// Atlas rasterization, shelf packing, WebP encoding, manifest output, and tile cache.
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { generation } = require('./fighter-atlas.js');
const { encodePng } = require('./png.js');
const { readLegacySheet, split, validateMatteFloor } = require('./webp-sheet.js');

const limit = 4096;
const pad = 2;
const TILE_CACHE_MAGIC = Buffer.from('FFTC', 'ascii');
const TILE_CACHE_VERSION = 3;
const CACHE_UID = typeof process.getuid === 'function' ? process.getuid() : null;
const DEFAULT_CACHE_DIR = path.join(
  os.tmpdir(),
  CACHE_UID !== null ? 'ff-pack-cache-' + CACHE_UID : 'ff-pack-cache'
);

function gcd(a, b) {
  let x = Math.abs(a), y = Math.abs(b);
  while (y) { const t = x % y; x = y; y = t; }
  return x || 1;
}

function lcm(a, b) {
  return Math.abs(a * b) / gcd(a, b);
}

// Downsample uniformly in premultiplied RGBA. Discard faint alpha noise in
// clear space, retain antialiasing at the silhouette and leave a filter margin.
function rasterize(image, cell, scale, w, h) {
  const { pixels } = image;
  const imgW = image.w;
  const cellTop = cell.top;
  const cellEnd = cell.end;
  const cellX0 = cell.x0;
  const cellY0 = cell.y0;
  const spanH = cellEnd - cellTop;
  const invScale = 1 / scale;

  const lefts = new Int32Array(spanH);
  const rights = new Int32Array(spanH);
  for (let y = cellTop; y < cellEnd; y++) {
    lefts[y - cellTop] = cell.left(y);
    rights[y - cellTop] = cell.right(y);
  }

  const ux0 = new Float64Array(w);
  const ux1 = new Float64Array(w);
  const uxFloor = new Int32Array(w);
  for (let u = 0; u < w; u++) {
    const x0 = cellX0 + (u - pad) / scale;
    ux0[u] = x0;
    ux1[u] = x0 + invScale;
    uxFloor[u] = Math.floor(x0);
  }

  const maxYBand = Math.max(4, Math.ceil(invScale) + 2);
  const rowBase = new Int32Array(maxYBand);
  const rowLeft = new Int32Array(maxYBand);
  const rowRight = new Int32Array(maxYBand);
  const rowDy = new Float64Array(maxYBand);

  const data = Buffer.alloc(w * h * 4);
  for (let v = 0; v < h; v++) {
    const y0 = cellY0 + (v - pad) / scale;
    const y1 = y0 + invScale;
    const yStart = Math.max(cellTop, Math.floor(y0));
    const yEnd = Math.min(cellEnd, y1);
    let yCount = 0;
    for (let y = yStart; y < yEnd; y++) {
      rowBase[yCount] = y * imgW;
      rowLeft[yCount] = lefts[y - cellTop];
      rowRight[yCount] = rights[y - cellTop];
      rowDy[yCount] = (y + 1 < y1 ? y + 1 : y1) - (y > y0 ? y : y0);
      yCount++;
    }
    if (yCount === 0) continue;

    const outRow = v * w * 4;
    for (let u = 0; u < w; u++) {
      const x0 = ux0[u];
      const x1 = ux1[u];
      const fx0 = uxFloor[u];
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = 0; k < yCount; k++) {
        const l = rowLeft[k];
        const xStart = l > fx0 ? l : fx0;
        const rLim = rowRight[k];
        const xEnd = rLim < x1 ? rLim : x1;
        if (xStart >= xEnd) continue;
        const dy = rowDy[k];
        let i = (rowBase[k] + xStart) * 4;
        for (let x = xStart; x < xEnd; x++, i += 4) {
          const pa = pixels[i + 3];
          if (pa === 0) continue;
          const weight = ((x + 1 < x1 ? x + 1 : x1) - (x > x0 ? x : x0)) * dy * pa;
          a += weight;
          r += weight * pixels[i];
          g += weight * pixels[i + 1];
          b += weight * pixels[i + 2];
        }
      }
      const alpha = Math.round((a * scale * scale - 17) * 255 / 222);
      if (alpha <= 0) continue;
      const j = outRow + u * 4;
      data[j] = Math.round(r / a);
      data[j + 1] = Math.round(g / a);
      data[j + 2] = Math.round(b / a);
      data[j + 3] = alpha > 255 ? 255 : alpha;
    }
  }
  return data;
}

function prepare(cell, spec, density, effect) {
  if (!Array.isArray(spec) || ![2, 3].includes(spec.length) || !spec.every(Number.isFinite) || spec[0] <= 0) {
    throw Error('Expected [size, x, optional y] with a positive size');
  }
  const [size, x, y = 0] = spec;
  const scale = size / (effect ? cell.width : cell.height);
  const w = Math.round(cell.width * scale * density) + pad * 2;
  const h = Math.round(cell.height * scale * density) + pad * 2;
  if (w > limit || h > limit) throw Error('Cel exceeds ' + limit + ' pixels');
  const pivot = n => Math.round((n + pad / density) * 10) / 10;
  const px = pivot(effect ? x * scale : x), py = pivot(effect ? y * scale : size + y);
  return { w, h, rect: [0, 0, w, h, px, py], scale: scale * density };
}

// Largest first, then fill the shortest shelf that still has room.
function place(frames, width) {
  let height = 0;
  const shelves = [];
  for (const { w, h, rect, aliases } of frames) {
    let shelf;
    for (const row of shelves) if (row.x + w <= width && (!shelf || row.h < shelf.h)) shelf = row;
    if (!shelf) {
      shelf = { x: 0, y: height, h };
      shelves.push(shelf);
      height += h + 2;
    }
    rect[0] = shelf.x; rect[1] = shelf.y;
    if (aliases) {
      for (const alias of aliases) {
        alias[0] = shelf.x; alias[1] = shelf.y;
      }
    }
    shelf.x += w + 2;
  }
  return height + height % 2;
}

function padRgba(src, srcW, srcH, dstW, dstH) {
  if (srcW === dstW && srcH === dstH) return src;
  const out = Buffer.alloc(dstW * dstH * 4);
  const rowBytes = srcW * 4;
  for (let y = 0; y < srcH; y++) {
    src.copy(out, y * dstW * 4, y * rowBytes, (y + 1) * rowBytes);
  }
  return out;
}

function encodeAtlasWebp(rgba, width, height) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-atlas-encode-'));
  const input = path.join(workDir, 'atlas.pam');
  try {
    const header = 'P7\nWIDTH ' + width + '\nHEIGHT ' + height + '\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n';
    fs.writeFileSync(input, header, { flag: 'wx', mode: 0o600 });
    fs.appendFileSync(input, rgba);
    return execFileSync('cwebp', ['-quiet', '-sharp_yuv', '-q', '88', '-m', '5', '-alpha_q', '72', '-sns', '100', '-o', '-', '--', input], {
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 120_000,
      killSignal: 'SIGKILL',
      maxBuffer: 128 * 1024 * 1024
    });
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

function assembleLayout(frames, { blockAlign = 1, encodeWebp = true } = {}) {
  if (!frames.length) throw Error('No drawings to pack. Add a sheet to layout.json.');
  if (!Number.isInteger(blockAlign) || blockAlign < 1) {
    throw Error('Invalid --block-align ' + blockAlign + '; expected positive integer');
  }
  const ordered = frames.slice().sort((a, b) => b.h - a.h || b.w - a.w);
  const alignX = lcm(8, blockAlign);
  const maxWidth = limit - limit % alignX;
  const maxHeight = limit - limit % blockAlign;
  const widest = Math.max(...ordered.map(f => f.w));
  let width = maxWidth, height = Infinity;
  for (let w = maxWidth; w >= widest; w -= 8) {
    const h = place(ordered, w);
    if (h <= maxHeight && w * h < width * height) { width = w; height = h; }
  }
  if (height === Infinity) {
    if (blockAlign > 1) {
      throw Error('Block-aligned atlas cannot fit within 4096 × 4096 with --block-align ' + blockAlign + '.');
    }
    throw Error('Atlas exceeds 4096 × 4096. Trim unused drawings or reduce density.');
  }
  place(ordered, width);

  let rgba = Buffer.alloc(width * height * 4);
  let tileArea = 0;
  for (const { rect: [x, y, w, h], data } of ordered) {
    tileArea += w * h;
    for (let row = 0; row < h; row++) {
      data.copy(rgba, ((row + y) * width + x) * 4, row * w * 4, (row + 1) * w * 4);
    }
  }

  const outWidth = Math.ceil(width / alignX) * alignX;
  const outHeight = Math.ceil(height / blockAlign) * blockAlign;
  rgba = padRgba(rgba, width, height, outWidth, outHeight);

  const webp = encodeWebp ? encodeAtlasWebp(rgba, outWidth, outHeight) : null;
  const utilization = (outWidth * outHeight) > 0 ? tileArea / (outWidth * outHeight) : 0;
  return {
    width: outWidth,
    height: outHeight,
    rgba,
    webp,
    frames: ordered,
    utilization,
    headroomX: limit - outWidth,
    headroomY: limit - outHeight
  };
}

function assemble(frames) {
  const layout = assembleLayout(frames, { blockAlign: 1, encodeWebp: true });
  console.log(frames.length + ' cels, ' + layout.width + ' × ' + layout.height + ', ' + layout.webp.length + ' bytes');
  return layout.webp;
}

function sourceHash(image, cell, spec, effect) {
  const h = createHash('sha256');
  h.update(`${cell.width}x${cell.height}:${spec[0]}:${effect ? 1 : 0}:`);
  const rowBuf = Buffer.alloc(cell.width * 4);
  for (let dy = 0; dy < cell.height; dy++) {
    const sy = cell.y0 + dy;
    const minX = Math.max(cell.x0, cell.left(sy));
    const maxX = Math.min(cell.x0 + cell.width, cell.right(sy));
    rowBuf.fill(0);
    if (maxX > minX) {
      const srcStart = (sy * image.w + minX) * 4;
      const srcEnd = (sy * image.w + maxX) * 4;
      image.pixels.copy(rowBuf, (minX - cell.x0) * 4, srcStart, srcEnd);
    }
    h.update(rowBuf);
  }
  return h.digest('hex');
}

function isValidCacheKey(key) {
  return typeof key === 'string' && key.length >= 2 && /^[a-zA-Z0-9_-]+$/.test(key);
}

function isSafeCacheDir(dirPath, { create = false } = {}) {
  try {
    let st;
    try {
      st = fs.lstatSync(dirPath);
    } catch (err) {
      if (!create || err.code !== 'ENOENT') return false;
      fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
      st = fs.lstatSync(dirPath);
    }
    if (st.isSymbolicLink() || !st.isDirectory()) return false;
    if (CACHE_UID !== null && st.uid !== CACHE_UID) return false;
    return true;
  } catch {
    return false;
  }
}

function tileCacheKey({
  sourceFileHash,
  spec = null,
  pose = null,
  density,
  effect = false,
  seams = null,
  slot = null,
  grid = null,
  alphaCutoff = null,
  matteFloor,
  dedupe = false
}) {
  const hash = createHash('sha256')
    .update('v' + TILE_CACHE_VERSION + '|')
    .update(String(sourceFileHash) + '|')
    .update(JSON.stringify(spec ?? null) + '|')
    .update(JSON.stringify(pose ?? null) + '|')
    .update(String(density) + '|')
    .update(effect ? '1|' : '0|')
    .update(dedupe ? '1|' : '0|')
    .update(alphaCutoff === null || alphaCutoff === undefined ? '-|' : String(alphaCutoff) + '|')
    .update(JSON.stringify(seams || null) + '|')
    .update(slot === null || slot === undefined ? '-' : String(slot))
    .update('|' + (grid || '-'));
  if (matteFloor !== undefined) {
    validateMatteFloor(matteFloor);
    hash.update('|matte-floor=' + matteFloor);
  }
  return hash.digest('hex');
}

function getCacheFilePath(key, cacheDir = DEFAULT_CACHE_DIR) {
  return path.join(cacheDir, key.slice(0, 2), key + '.tile');
}

function isValidCellMeta(cell) {
  return cell && typeof cell === 'object' && !Array.isArray(cell) &&
    Number.isInteger(cell.x0) && cell.x0 >= 0 &&
    Number.isInteger(cell.y0) && cell.y0 >= 0 &&
    Number.isInteger(cell.width) && cell.width >= 1 &&
    Number.isInteger(cell.height) && cell.height >= 1;
}

function isValidOriginalSize(size) {
  return Array.isArray(size) && size.length === 2 &&
    Number.isInteger(size[0]) && size[0] >= 1 &&
    Number.isInteger(size[1]) && size[1] >= 1;
}

function getCachedTile(key, cacheDir = DEFAULT_CACHE_DIR, options = {}) {
  if (!isValidCacheKey(key)) return null;
  if (!isSafeCacheDir(cacheDir)) return null;
  const filePath = getCacheFilePath(key, cacheDir);
  if (!isSafeCacheDir(path.dirname(filePath))) return null;
  try {
    const st = fs.lstatSync(filePath);
    if (st.isSymbolicLink() || !st.isFile()) return null;
    if (CACHE_UID !== null && st.uid !== CACHE_UID) return null;

    const buf = fs.readFileSync(filePath);
    if (buf.length < 12) return null;
    if (!buf.subarray(0, 4).equals(TILE_CACHE_MAGIC)) return null;
    if (buf.readUInt32BE(4) !== TILE_CACHE_VERSION) return null;
    const metaLen = buf.readUInt32BE(8);
    const dataStart = 12 + metaLen;
    if (dataStart > buf.length) return null;
    const meta = JSON.parse(buf.toString('utf8', 12, dataStart));
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
    if (!Number.isInteger(meta.w) || meta.w < 1 || meta.w > limit ||
        !Number.isInteger(meta.h) || meta.h < 1 || meta.h > limit) {
      return null;
    }
    if (!Number.isFinite(meta.px) || !Number.isFinite(meta.py)) return null;
    if (!Number.isFinite(meta.scale) || meta.scale <= 0) return null;
    const expectedLen = meta.w * meta.h * 4;
    if (buf.length - dataStart !== expectedLen) return null;
    if (meta.dedupeKey !== undefined && meta.dedupeKey !== null &&
        (typeof meta.dedupeKey !== 'string' || !meta.dedupeKey)) {
      return null;
    }
    if (options.dedupe && !meta.dedupeKey) return null;
    if (meta.cell !== undefined && meta.cell !== null && !isValidCellMeta(meta.cell)) return null;
    if (meta.originalSize !== undefined && meta.originalSize !== null && !isValidOriginalSize(meta.originalSize)) {
      return null;
    }
    if (options.requireOriginalSize) {
      if (!isValidOriginalSize(meta.originalSize) || !isValidCellMeta(meta.cell)) return null;
      if (meta.cell.x0 + meta.cell.width > meta.originalSize[0] ||
          meta.cell.y0 + meta.cell.height > meta.originalSize[1]) {
        return null;
      }
    }
    const data = Buffer.from(buf.subarray(dataStart));
    return { ...meta, data };
  } catch {
    return null;
  }
}

function putCachedTile(key, entry, cacheDir = DEFAULT_CACHE_DIR) {
  if (!isValidCacheKey(key)) return false;
  if (!isSafeCacheDir(cacheDir, { create: true })) return false;
  const filePath = getCacheFilePath(key, cacheDir);
  if (!isSafeCacheDir(path.dirname(filePath), { create: true })) return false;

  let tmpPath = null;
  try {
    const meta = Buffer.from(JSON.stringify({
      cell: entry.cell || null,
      originalSize: entry.originalSize || null,
      w: entry.w,
      h: entry.h,
      px: entry.px,
      py: entry.py,
      scale: entry.scale,
      dedupeKey: entry.dedupeKey || null
    }), 'utf8');
    const header = Buffer.allocUnsafe(12);
    TILE_CACHE_MAGIC.copy(header, 0);
    header.writeUInt32BE(TILE_CACHE_VERSION, 4);
    header.writeUInt32BE(meta.length, 8);
    const payload = Buffer.concat([header, meta, entry.data]);
    tmpPath = filePath + '.' + process.pid + '.' + Math.random().toString(36).slice(2) + '.tmp';
    fs.writeFileSync(tmpPath, payload, { mode: 0o600 });
    fs.renameSync(tmpPath, filePath);
    tmpPath = null;
    return true;
  } catch {
    if (tmpPath) {
      try { fs.unlinkSync(tmpPath); } catch { /* ignore cleanup errors */ }
    }
    // Tile cache is an optimization; ignore write errors in restricted temp directories.
    return false;
  }
}

// Both combat and menu atlases share one decoded pixel budget. Reject an
// overflowing tile before allocating or scaling its pixels.
function createAtlas(density, { dedupe = false } = {}) {
  if (!Number.isFinite(density) || density <= 0) throw Error('Invalid atlas density');
  const frames = [];
  const bySource = dedupe ? new Map() : null;
  let remaining = limit * limit;

  function add(image, cell, spec, effect = false, cacheOpts = null) {
    const tile = prepare(cell, spec, density, effect);
    const cellMetrics = cacheOpts ? { x0: cell.x0, y0: cell.y0, width: cell.width, height: cell.height } : null;
    const originalSize = cacheOpts
      ? (cacheOpts.originalSize || (Number.isInteger(image?.w) && Number.isInteger(image?.h) ? [image.w, image.h] : null))
      : null;
    if (bySource) {
      const key = sourceHash(image, cell, spec, effect);
      const existing = bySource.get(key);
      if (existing) {
        existing.aliases.push(tile.rect);
        if (cacheOpts) {
          putCachedTile(cacheOpts.key, {
            cell: cellMetrics,
            originalSize,
            w: tile.w,
            h: tile.h,
            px: tile.rect[4],
            py: tile.rect[5],
            scale: tile.scale,
            dedupeKey: key,
            // This source may occupy its own tile in a later pack.
            data: rasterize(image, cell, tile.scale, tile.w, tile.h)
          }, cacheOpts.cacheDir);
        }
        return tile.rect;
      }
      remaining -= tile.w * tile.h;
      if (remaining < 0) throw Error('Drawings exceed the atlas pixel budget');
      tile.data = rasterize(image, cell, tile.scale, tile.w, tile.h);
      tile.aliases = [];
      bySource.set(key, tile);
      frames.push(tile);
      if (cacheOpts) {
        putCachedTile(cacheOpts.key, {
          cell: cellMetrics,
          originalSize,
          w: tile.w,
          h: tile.h,
          px: tile.rect[4],
          py: tile.rect[5],
          scale: tile.scale,
          dedupeKey: key,
          data: tile.data
        }, cacheOpts.cacheDir);
      }
      return tile.rect;
    }
    remaining -= tile.w * tile.h;
    if (remaining < 0) throw Error('Drawings exceed the atlas pixel budget');
    tile.data = rasterize(image, cell, tile.scale, tile.w, tile.h);
    frames.push(tile);
    if (cacheOpts) {
      putCachedTile(cacheOpts.key, {
        cell: cellMetrics,
        originalSize,
        w: tile.w,
        h: tile.h,
        px: tile.rect[4],
        py: tile.rect[5],
        scale: tile.scale,
        dedupeKey: null,
        data: tile.data
      }, cacheOpts.cacheDir);
    }
    return tile.rect;
  }

  function addCached(cached) {
    const rect = [0, 0, cached.w, cached.h, cached.px, cached.py];
    if (bySource && cached.dedupeKey) {
      const existing = bySource.get(cached.dedupeKey);
      if (existing) {
        existing.aliases.push(rect);
        return rect;
      }
      remaining -= cached.w * cached.h;
      if (remaining < 0) throw Error('Drawings exceed the atlas pixel budget');
      const tile = { w: cached.w, h: cached.h, rect, scale: cached.scale, data: cached.data, aliases: [] };
      bySource.set(cached.dedupeKey, tile);
      frames.push(tile);
      return rect;
    }
    remaining -= cached.w * cached.h;
    if (remaining < 0) throw Error('Drawings exceed the atlas pixel budget');
    frames.push({ w: cached.w, h: cached.h, rect, scale: cached.scale, data: cached.data });
    return rect;
  }

  return {
    dedupe: !!dedupe,
    add,
    addCached,
    encode: () => assemble(frames),
    encodeWithLayout: (opts) => assembleLayout(frames, opts),
    getTiles: () => frames
  };
}

function writeAtlasManifest({
  id,
  rootDir,
  outDir,
  packedLayout,
  code,
  density,
  clipSources,
  atlasManifest,
  atlasPng = false,
  blockAlign = 1
}) {
  if (!Number.isInteger(blockAlign) || blockAlign < 1) {
    throw Error('Invalid --block-align ' + blockAlign);
  }
  const alignX = blockAlign > 1 ? lcm(8, blockAlign) : 1;
  const alignedW = blockAlign > 1 ? Math.ceil(packedLayout.width / alignX) * alignX : packedLayout.width;
  const alignedH = blockAlign > 1 ? Math.ceil(packedLayout.height / blockAlign) * blockAlign : packedLayout.height;
  if (alignedW > limit || alignedH > limit) {
    throw Error('Block-aligned atlas (' + alignedW + ' × ' + alignedH + ') exceeds ' + limit);
  }

  const manifestDir = typeof atlasManifest === 'string'
    ? path.resolve(rootDir, atlasManifest)
    : path.join(rootDir, 'artifacts', 'atlas', id);
  fs.mkdirSync(manifestDir, { recursive: true });

  const genHash = generation(packedLayout.webp, code);

  let pngName = null;
  if (atlasPng) {
    pngName = id + '.atlas.png';
    const manifestRgba = padRgba(packedLayout.rgba, packedLayout.width, packedLayout.height, alignedW, alignedH);
    fs.writeFileSync(path.join(manifestDir, pngName), encodePng(alignedW, alignedH, manifestRgba));
  }

  const manifestClips = {};
  for (const [clipName, entries] of clipSources.entries()) {
    manifestClips[clipName] = entries.map((entry, index) => {
      if (!entry) return null;
      const [x, y, w, h, px, py] = entry.rect;
      return {
        index,
        poseId: entry.poseId,
        pixelRect: [x, y, w, h],
        contentRect: [x + pad, y + pad, w - pad * 2, h - pad * 2],
        trimOffset: [pad, pad],
        uvRect: [x / alignedW, y / alignedH, (x + w) / alignedW, (y + h) / alignedH],
        uvInsetRect: [(x + 0.5) / alignedW, (y + 0.5) / alignedH, (x + w - 0.5) / alignedW, (y + h - 0.5) / alignedH],
        pivot: [px, py],
        logicalSize: [w / density, h / density],
        source: entry.source
      };
    });
  }

  const manifest = {
    schemaVersion: 1,
    fighter: id,
    generation: genHash,
    density,
    pad,
    limit,
    atlas: {
      width: alignedW,
      height: alignedH,
      imageWebp: path.relative(rootDir, path.join(outDir, id + '.webp')).replace(/\\/g, '/'),
      imagePng: pngName,
      format: 'rgba8',
      colorSpace: 'srgb',
      alphaMode: 'straight',
      uvOrigin: 'top-left',
      yAxis: 'down',
      blockAlign: {
        x: alignX === 1 ? 8 : alignX,
        y: blockAlign > 1 ? blockAlign : 2,
        requested: blockAlign,
        astcCompatible: [4, 6, 8, 16].filter(b => alignedW % b === 0 && alignedH % b === 0)
      },
      nativeTargets: {
        ios: 'ASTC_4x4_SRGB / KTX2',
        android: 'ASTC_4x4_SRGB / KTX2'
      }
    },
    clips: manifestClips
  };
  fs.writeFileSync(path.join(manifestDir, id + '.atlas.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

function poseToSpec(cell, pose, moveMeta, fighterMeta) {
  const scaleToUnits = Number.isFinite(pose.scale)
    ? pose.scale
    : Number.isFinite(pose.visibleHeight)
      ? pose.visibleHeight / cell.height
      : 1 / (moveMeta.pixelsPerUnit ?? fighterMeta?.pixelsPerUnit ?? 1);
  const visibleHeight = !Number.isFinite(pose.scale) && Number.isFinite(pose.visibleHeight)
    ? pose.visibleHeight
    : cell.height * scaleToUnits;
  const rootFromLeft = (pose.pivot.x - cell.x0) * scaleToUnits;
  const yOffset = (pose.pivot.y - (cell.y0 + cell.height)) * scaleToUnits + (pose.lift ?? 0);
  return [visibleHeight, rootFromLeft, yOffset];
}

function createSheetSlotAdder({ webpPath, columns, cels, seams, effect, matteFloor, density, needed, atlas, useCache, cacheDir, counters, dedupe = !!atlas?.dedupe }) {
  const rows = cels.length / columns;
  const grid = columns + 'x' + rows;
  const cachedByIdx = new Map();
  const keyByIdx = new Map();

  if (useCache && needed.size > 0 && fs.existsSync(webpPath)) {
    const sheetHash = createHash('sha256').update(fs.readFileSync(webpPath)).digest('hex');
    for (const idx of needed) {
      const key = tileCacheKey({ sourceFileHash: sheetHash, spec: cels[idx], density, effect: !!effect, seams: seams || null, slot: idx, grid, dedupe: !!dedupe, matteFloor });
      keyByIdx.set(idx, key);
      const hit = getCachedTile(key, cacheDir, { dedupe: !!dedupe });
      if (hit) cachedByIdx.set(idx, hit);
    }
  }

  let image = null;
  let cells = null;
  if ([...needed].some(idx => !cachedByIdx.has(idx))) {
    image = readLegacySheet(webpPath, { matteFloor });
    cells = split(image, columns, rows, seams);
  }

  return function addSlot(idx) {
    const cached = cachedByIdx.get(idx);
    if (cached) {
      counters.cacheHits++;
      return atlas.addCached(cached);
    }
    if (!cells[idx]) throw Error('Empty cel ' + (idx + 1));
    counters.cacheMisses++;
    const key = keyByIdx.get(idx);
    return atlas.add(image, cells[idx], cels[idx], effect, key ? { key, cacheDir } : null);
  };
}

module.exports = {
  limit,
  pad,
  DEFAULT_CACHE_DIR,
  TILE_CACHE_VERSION,
  gcd,
  lcm,
  rasterize,
  prepare,
  poseToSpec,
  place,
  padRgba,
  assembleLayout,
  assemble,
  sourceHash,
  tileCacheKey,
  getCachedTile,
  putCachedTile,
  createSheetSlotAdder,
  createAtlas,
  writeAtlasManifest
};
