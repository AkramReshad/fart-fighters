// Register raw generated/edited fighter PNG/WebP/JPG frames into art/<id>/frames/<move>/
// with 4-connected border-seeded flood-fill matting, CH[id].sc / guard_01 scaling,
// standing volume guard, bottom-band sole detection aligned to the pose's registration,
// uncompressed RGBA8 PNG encoding, and move.json + fighter.json updates passing validate-source.js.

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const { encodePng, decodePng } = require('./png.js');
const { poseToSpec } = require('./atlas-packer.js');
const { ALPHA_CUTOFF, trimPng } = require('./webp-sheet.js');
const { ARCHETYPES, MOVE_NAMES, validateFighter, validateMove, validateFighterDir, defaultClipName } = require('./validate-source.js');
const { ARCHETYPE_SPECS } = require('./gen-templates.js');
const { withFighterRegistration, withFighterSourceRead } = require('./fighter-registration.js');
const {
  UV_PKG_PILLOW,
  requireArg,
  resolveTemplateMoveJson
} = require('./gen-common.js');

const ROOT = path.resolve(__dirname, '..');
const ATLAS_READY = ['webp', 'astc', 'ktx2'];
const VALID_BG_MODES = new Set(['auto', 'green', 'chroma', 'cyan', 'white', 'solid', 'checkerboard', 'transparent']);
const POSE_ID_RE = /^[a-zA-Z0-9_-]+$/;

const ARCHETYPE_BY_ID = Object.fromEntries(
  Object.values(ARCHETYPE_SPECS).flatMap(spec => [
    ...spec.fighters.map(id => [id, spec.archetype]),
    ...(spec.legacyFighters || []).map(id => [id, spec.archetype])
  ])
);

const simDataCache = new Map();
const guardMetricsCache = new Map();

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

function loadSimData(rootDir = ROOT) {
  const simPath = path.join(rootDir, 'src', 'sim.js');
  const mtimeMs = fs.statSync(simPath).mtimeMs;
  const key = `${simPath}:${mtimeMs}`;
  const cached = simDataCache.get(key);
  if (cached) return cached;

  const ctx = vm.createContext({ console, Math, Number, Array, Object, Set, Map, JSON });
  ctx.window = ctx;
  ctx.FF = {};
  vm.runInContext(fs.readFileSync(simPath, 'utf8'), ctx, { filename: simPath });
  const chById = Object.create(null);
  for (const ch of ctx.FF.sim.CH) {
    chById[ch.id] = ch;
  }
  const data = { CH: chById, M: ctx.FF.sim.M, GY: ctx.FF.sim.GY };
  simDataCache.set(key, data);
  return data;
}

function parsePam(buf, label) {
  const idx = buf.indexOf('ENDHDR\n');
  if (idx < 0) throw Error(`${label}: invalid PAM output`);
  const start = idx + 7;
  const header = buf.toString('ascii', 0, start);
  const w = Number(header.match(/WIDTH (\d+)/)?.[1]);
  const h = Number(header.match(/HEIGHT (\d+)/)?.[1]);
  const depth = Number(header.match(/DEPTH (\d+)/)?.[1]);
  if (!w || !h || (depth !== 3 && depth !== 4)) {
    throw Error(`${label}: unsupported PAM dimensions/depth (${w}x${h}, depth=${depth})`);
  }
  const raw = buf.subarray(start);
  if (raw.length !== w * h * depth) {
    throw Error(`${label}: PAM byte length mismatch`);
  }
  if (depth === 4) {
    return { w, h, pixels: Buffer.from(raw) };
  }
  const pixels = Buffer.allocUnsafe(w * h * 4);
  for (let i = 0, j = 0; i < raw.length; i += 3, j += 4) {
    pixels[j] = raw[i];
    pixels[j + 1] = raw[i + 1];
    pixels[j + 2] = raw[i + 2];
    pixels[j + 3] = 255;
  }
  return { w, h, pixels };
}

function decodeViaFfmpeg(filePath) {
  const pam = execFileSync('ffmpeg', [
    '-v', 'error', '-i', filePath, '-frames:v', '1',
    '-pix_fmt', 'rgba', '-f', 'image2pipe', '-vcodec', 'pam', 'pipe:1'
  ], { maxBuffer: 128 * 1024 * 1024 });
  return parsePam(pam, filePath);
}

function decodeViaUvPillow(filePath) {
  const py = [
    'import sys',
    'from PIL import Image',
    'im = Image.open(sys.argv[1]).convert("RGBA")',
    'sys.stdout.buffer.write(f"{im.width} {im.height}\\n".encode())',
    'sys.stdout.buffer.write(im.tobytes())'
  ].join('; ');
  const out = execFileSync('uv', [
    'run', '--no-project', '--python', '3.12', '--with', UV_PKG_PILLOW,
    'python3', '-c', py, filePath
  ], { maxBuffer: 128 * 1024 * 1024 });
  const nl = out.indexOf(0x0a);
  if (nl < 0) throw Error(`${filePath}: Pillow decoder produced invalid header`);
  const [w, h] = out.subarray(0, nl).toString('ascii').trim().split(' ').map(Number);
  const pixels = out.subarray(nl + 1);
  if (!w || !h || pixels.length !== w * h * 4) {
    throw Error(`${filePath}: Pillow pixel buffer size mismatch`);
  }
  return { w, h, pixels: Buffer.from(pixels) };
}

function decodeRawImage(input) {
  if (input && typeof input === 'object' && !Buffer.isBuffer(input)) {
    const { w, h, pixels } = input;
    if (!Number.isInteger(w) || !Number.isInteger(h) || !pixels || pixels.length !== w * h * 4) {
      throw Error('decodeRawImage expected { w, h, pixels } with RGBA length w*h*4');
    }
    return { w, h, pixels: Buffer.from(pixels), label: input.label || '<memory>' };
  }
  if (typeof input !== 'string' || !input) {
    throw Error('decodeRawImage requires a file path or { w, h, pixels }');
  }
  const filePath = path.resolve(input);
  if (!fs.existsSync(filePath)) {
    throw Error(`Input image not found: ${filePath}`);
  }
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') {
    try {
      const png = decodePng(filePath, { requireTransparency: false, requireRgba: false });
      return { w: png.w, h: png.h, pixels: Buffer.from(png.pixels), label: filePath };
    } catch {
      try {
        return { ...decodeViaFfmpeg(filePath), label: filePath };
      } catch {
        return { ...decodeViaUvPillow(filePath), label: filePath };
      }
    }
  }
  if (ext === '.webp') {
    const pam = execFileSync('dwebp', ['-quiet', filePath, '-pam', '-o', '-'], { maxBuffer: 128 * 1024 * 1024 });
    return { ...parsePam(pam, filePath), label: filePath };
  }
  try {
    return { ...decodeViaFfmpeg(filePath), label: filePath };
  } catch {
    return { ...decodeViaUvPillow(filePath), label: filePath };
  }
}

function rgbDist(r1, g1, b1, r2, g2, b2) {
  return Math.hypot(r1 - r2, g1 - g2, b1 - b2);
}

function distToSegment(r, g, b, c1, c2) {
  const vx = c2.r - c1.r;
  const vy = c2.g - c1.g;
  const vz = c2.b - c1.b;
  const len2 = vx * vx + vy * vy + vz * vz;
  if (len2 < 1e-6) return rgbDist(r, g, b, c1.r, c1.g, c1.b);
  const t = Math.max(0, Math.min(1, ((r - c1.r) * vx + (g - c1.g) * vy + (b - c1.b) * vz) / len2));
  return rgbDist(r, g, b, c1.r + t * vx, c1.g + t * vy, c1.b + t * vz);
}

function isNeutral(c) {
  return Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b) <= 28;
}

function chromaCosSim(r, g, b, c1) {
  const cMin = Math.min(c1.r, c1.g, c1.b);
  const pMin = Math.min(r, g, b);
  const cr = c1.r - cMin, cg = c1.g - cMin, cb = c1.b - cMin;
  const pr = r - pMin, pg = g - pMin, pb = b - pMin;
  const cNorm = Math.hypot(cr, cg, cb);
  const pNorm = Math.hypot(pr, pg, pb);
  if (cNorm < 1e-6 || pNorm < 1e-6) return 0;
  return (cr * pr + cg * pg + cb * pb) / (cNorm * pNorm);
}

function detectCheckerboardLattice(w, h, out, bgMask, c1, c2) {
  const classify = (p) => {
    const d1 = rgbDist(out[p], out[p + 1], out[p + 2], c1.r, c1.g, c1.b);
    const d2 = rgbDist(out[p], out[p + 1], out[p + 2], c2.r, c2.g, c2.b);
    if (d1 <= 28 && d1 < d2 - 12) return 1;
    if (d2 <= 28 && d2 < d1 - 12) return 2;
    return 0;
  };
  const findPeriod = (outerLen, innerLen, getCls) => {
    const lenCounts = new Map();
    const edges = [];
    for (let a = 0; a < outerLen; a++) {
      let curCls = 0, runLen = 0, prevCls = 0;
      for (let b = 0; b < innerLen; b++) {
        const cls = getCls(a, b);
        if (cls === 0) {
          curCls = 0; runLen = 0; prevCls = 0;
          continue;
        }
        if (cls === curCls) {
          runLen++;
        } else {
          if (curCls !== 0 && prevCls !== 0 && runLen >= 2 && runLen <= 64) {
            lenCounts.set(runLen, (lenCounts.get(runLen) || 0) + 1);
          }
          if (curCls !== 0) edges.push(b);
          prevCls = curCls;
          curCls = cls;
          runLen = 1;
        }
      }
    }
    if (!lenCounts.size) return null;
    let bestLen = 0, bestCount = -1;
    for (const [len, cnt] of lenCounts.entries()) {
      if (cnt > bestCount) { bestCount = cnt; bestLen = len; }
    }
    if (bestCount < 2) return null;
    const offCounts = new Map();
    for (const e of edges) {
      const m = ((e % bestLen) + bestLen) % bestLen;
      offCounts.set(m, (offCounts.get(m) || 0) + 1);
    }
    let bestOff = 0, bestOffCnt = -1;
    for (const [off, cnt] of offCounts.entries()) {
      if (cnt > bestOffCnt) { bestOffCnt = cnt; bestOff = off; }
    }
    return { size: bestLen, off: bestOff };
  };

  const horiz = findPeriod(h, w, (y, x) => (bgMask[y * w + x] ? classify((y * w + x) * 4) : 0));
  const vert = findPeriod(w, h, (x, y) => (bgMask[y * w + x] ? classify((y * w + x) * 4) : 0));
  if (!horiz || !vert) return null;

  let voteEvenC1 = 0, voteEvenC2 = 0, total = 0;
  for (let y = 0; y < h; y++) {
    const ty = Math.floor((y - vert.off) / vert.size);
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (!bgMask[idx]) continue;
      const cls = classify(idx * 4);
      if (!cls) continue;
      total++;
      const parity = (Math.floor((x - horiz.off) / horiz.size) + ty) & 1;
      if ((parity === 0 && cls === 1) || (parity === 1 && cls === 2)) voteEvenC1++;
      else voteEvenC2++;
    }
  }
  if (total < 64) return null;
  const evenIsC1 = voteEvenC1 >= voteEvenC2;
  const accuracy = Math.max(voteEvenC1, voteEvenC2) / total;
  if (accuracy < 0.85) return null;
  return { tileW: horiz.size, offX: horiz.off, tileH: vert.size, offY: vert.off, evenIsC1 };
}

function dominantChannel(r, g, b) {
  if (b >= g && b >= r) return 2;
  if (g >= r && g >= b) return 1;
  return 0;
}

function despillChromaPixel(out, p, c1, strength) {
  const r = out[p];
  const g = out[p + 1];
  const b = out[p + 2];
  const pMin = Math.min(r, g, b);
  const pSat = Math.max(r, g, b) - pMin;
  if (pSat < 18) return false;
  if (dominantChannel(r, g, b) !== dominantChannel(c1.r, c1.g, c1.b)) return false;

  const cMin = Math.min(c1.r, c1.g, c1.b);
  const cr = c1.r - cMin;
  const cg = c1.g - cMin;
  const cb = c1.b - cMin;
  const cNorm = Math.hypot(cr, cg, cb);
  const pr = r - pMin;
  const pg = g - pMin;
  const pb = b - pMin;
  const pNorm = Math.hypot(pr, pg, pb);
  if (cNorm < 1e-6 || pNorm < 1e-6) return false;

  const ur = cr / cNorm;
  const ug = cg / cNorm;
  const ub = cb / cNorm;
  const proj = pr * ur + pg * ug + pb * ub;
  const cosSim = proj / pNorm;
  if (cosSim < 0.93) return false;

  const pull = proj * strength;
  out[p] = Math.max(pMin, Math.round(r - pull * ur));
  out[p + 1] = Math.max(pMin, Math.round(g - pull * ug));
  out[p + 2] = Math.max(pMin, Math.round(b - pull * ub));
  return true;
}

function matteBackground(image, opts = {}) {
  const { w, h, pixels, label = '<image>' } = image;
  const alphaCutoff = opts.alphaCutoff ?? 64;
  if (!Number.isFinite(alphaCutoff) || alphaCutoff < 0 || alphaCutoff > 255) {
    throw Error(`Invalid --alpha-cutoff "${alphaCutoff}". Expected a finite number in [0, 255].`);
  }
  const rawBgMode = opts.bgMode ?? 'auto';
  if (typeof rawBgMode !== 'string' || !VALID_BG_MODES.has(rawBgMode)) {
    throw Error(`Invalid --bg-mode "${rawBgMode}". Expected one of: ${[...VALID_BG_MODES].join(', ')}.`);
  }
  const bgMode = rawBgMode === 'cyan' ? 'chroma' : rawBgMode;
  const out = Buffer.from(pixels);
  const totalPx = w * h;

  const borderIdx = [];
  for (let x = 0; x < w; x++) {
    borderIdx.push(x);
    if (h > 1) borderIdx.push((h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y++) {
    borderIdx.push(y * w);
    if (w > 1) borderIdx.push(y * w + (w - 1));
  }

  let transparentBorder = 0;
  const clusters = new Map();
  let opaqueBorder = 0;
  for (const idx of borderIdx) {
    const p = idx * 4;
    const a = out[p + 3];
    if (a < alphaCutoff) {
      transparentBorder++;
      continue;
    }
    opaqueBorder++;
    const r = out[p];
    const g = out[p + 1];
    const b = out[p + 2];
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let bucket = clusters.get(key);
    if (!bucket) {
      bucket = { count: 0, sr: 0, sg: 0, sb: 0 };
      clusters.set(key, bucket);
    }
    bucket.count++;
    bucket.sr += r;
    bucket.sg += g;
    bucket.sb += b;
  }

  const isTransparentBorder = transparentBorder / borderIdx.length >= 0.95;
  if (
    bgMode === 'transparent' ||
    (bgMode === 'auto' && isTransparentBorder) ||
    ((bgMode === 'green' || bgMode === 'chroma') && opaqueBorder === 0 && isTransparentBorder)
  ) {
    let visibleCount = 0;
    for (let i = 0; i < totalPx; i++) {
      const p = i * 4;
      if (out[p + 3] < alphaCutoff) {
        out[p] = 0; out[p + 1] = 0; out[p + 2] = 0; out[p + 3] = 0;
      } else {
        out[p + 3] = 255;
        visibleCount++;
      }
    }
    if (visibleCount === 0) {
      throw Error(`${label} has no visible ink`);
    }
    return { w, h, pixels: out, mode: 'transparent', visibleCount, bgColor: null };
  }

  const sorted = [...clusters.values()]
    .map(b => ({
      count: b.count,
      frac: opaqueBorder ? b.count / opaqueBorder : 0,
      r: b.sr / b.count,
      g: b.sg / b.count,
      b: b.sb / b.count
    }))
    .sort((a, b) => b.count - a.count);

  const c1 = sorted[0];
  let c2 = null;
  for (let i = 1; i < sorted.length; i++) {
    if (rgbDist(c1.r, c1.g, c1.b, sorted[i].r, sorted[i].g, sorted[i].b) >= 18) {
      c2 = sorted[i];
      break;
    }
  }

  let mode = bgMode;
  if (mode === 'auto') {
    if (c1 && c1.frac >= 0.55 && c1.g - Math.max(c1.r, c1.b) >= 35 && c1.g >= 90) {
      mode = 'green';
    } else if (c1 && c1.frac >= 0.55 && Math.max(c1.r, c1.g, c1.b) - Math.min(c1.r, c1.g, c1.b) >= 60) {
      mode = 'chroma';
    } else if (c1 && c2 && c1.frac + c2.frac >= 0.70 && c2.frac >= 0.15 && isNeutral(c1) && isNeutral(c2)) {
      mode = 'checkerboard';
    } else if (c1 && (c1.frac >= 0.65 || (c2 && c1.frac + c2.frac >= 0.70 && rgbDist(c1.r, c1.g, c1.b, c2.r, c2.g, c2.b) <= 32))) {
      mode = (c1.r >= 230 && c1.g >= 230 && c1.b >= 230) ? 'white' : 'solid';
    } else {
      throw Error(`${label} has no clear background (opaque non-uniform border)`);
    }
  }

  if (!c1) throw Error(`${label} has no clear background`);

  const isBgPixel = (p) => {
    const a = out[p + 3];
    if (a < alphaCutoff) return true;
    const r = out[p];
    const g = out[p + 1];
    const b = out[p + 2];
    if (mode === 'green') {
      return (g - Math.max(r, b) >= 24 && rgbDist(r, g, b, c1.r, c1.g, c1.b) <= 105);
    }
    if (mode === 'chroma') {
      const pSat = Math.max(r, g, b) - Math.min(r, g, b);
      return pSat >= 30 && rgbDist(r, g, b, c1.r, c1.g, c1.b) <= 65 && chromaCosSim(r, g, b, c1) >= 0.80;
    }
    if (mode === 'checkerboard' && c2) {
      return distToSegment(r, g, b, c1, c2) <= 38;
    }
    return rgbDist(r, g, b, c1.r, c1.g, c1.b) <= 44;
  };

  // Precompute background-candidate mask once for outer BFS + pocket BFS
  const isBgCache = new Uint8Array(totalPx);
  for (let i = 0; i < totalPx; i++) {
    if (isBgPixel(i * 4)) isBgCache[i] = 1;
  }

  // 4-connected BFS seeded strictly from outer perimeter border pixels
  const bgMask = new Uint8Array(totalPx);
  const queue = new Int32Array(totalPx);
  let head = 0;
  let tail = 0;
  for (const idx of borderIdx) {
    if (!bgMask[idx] && isBgCache[idx]) {
      bgMask[idx] = 1;
      queue[tail++] = idx;
    }
  }

  if (tail === 0) {
    throw Error(`${label} has no clear background`);
  }

  while (head < tail) {
    const cur = queue[head++];
    const x = cur % w;
    const y = (cur / w) | 0;
    if (x > 0) {
      const n = cur - 1;
      if (!bgMask[n] && isBgCache[n]) { bgMask[n] = 1; queue[tail++] = n; }
    }
    if (x + 1 < w) {
      const n = cur + 1;
      if (!bgMask[n] && isBgCache[n]) { bgMask[n] = 1; queue[tail++] = n; }
    }
    if (y > 0) {
      const n = cur - w;
      if (!bgMask[n] && isBgCache[n]) { bgMask[n] = 1; queue[tail++] = n; }
    }
    if (y + 1 < h) {
      const n = cur + w;
      if (!bgMask[n] && isBgCache[n]) { bgMask[n] = 1; queue[tail++] = n; }
    }
  }

  const lattice = (mode === 'checkerboard' && c2)
    ? detectCheckerboardLattice(w, h, out, bgMask, c1, c2)
    : null;

  // Enclosed pocket pass for chroma-green, high-saturation chroma, or lattice-verified dual-tone checkerboard
  if (mode === 'green' || mode === 'chroma' || (mode === 'checkerboard' && c2 && lattice)) {
    const seen = new Uint8Array(totalPx);
    const compQueue = new Int32Array(totalPx);
    for (let start = 0; start < totalPx; start++) {
      if (bgMask[start] || seen[start] || !isBgCache[start]) continue;
      let ch = 0;
      let ct = 0;
      seen[start] = 1;
      compQueue[ct++] = start;
      let pureCount = 0;
      let interiorCount = 0;
      let interiorPureCount = 0;
      let strongChromaCount = 0;
      let coreCount = 0;
      let nearC1 = 0;
      let nearC2 = 0;
      let latticeMatchCount = 0;
      const cellCounts = (mode === 'checkerboard' && lattice) ? new Map() : null;
      while (ch < ct) {
        const cur = compQueue[ch++];
        const p = cur * 4;
        const r = out[p], g = out[p + 1], b = out[p + 2];
        const x = cur % w;
        const y = (cur / w) | 0;
        if (mode === 'green' || mode === 'chroma') {
          const distC1 = rgbDist(r, g, b, c1.r, c1.g, c1.b);
          const isPure = distC1 <= 28;
          if (isPure) pureCount++;
          if (distC1 <= 42) coreCount++;
          if (mode === 'green') {
            if (g - Math.max(r, b) >= 45) strongChromaCount++;
          } else {
            const pSat = Math.max(r, g, b) - Math.min(r, g, b);
            if (pSat >= 45 && chromaCosSim(r, g, b, c1) >= 0.90) strongChromaCount++;
          }
          if (x > 0 && x + 1 < w && y > 0 && y + 1 < h &&
              isBgCache[cur - 1] && isBgCache[cur + 1] &&
              isBgCache[cur - w] && isBgCache[cur + w]) {
            interiorCount++;
            if (isPure) interiorPureCount++;
          }
        }
        if (mode === 'checkerboard' && lattice && c2) {
          if (rgbDist(r, g, b, c1.r, c1.g, c1.b) <= 24) nearC1++;
          if (rgbDist(r, g, b, c2.r, c2.g, c2.b) <= 24) nearC2++;
          const dx = x - lattice.offX;
          const dy = y - lattice.offY;
          const tx = Math.floor(dx / lattice.tileW);
          const ty = Math.floor(dy / lattice.tileH);
          const expectIsC1 = (((tx + ty) & 1) === 0) ? lattice.evenIsC1 : !lattice.evenIsC1;
          const expect = expectIsC1 ? c1 : c2;
          const rx = ((dx % lattice.tileW) + lattice.tileW) % lattice.tileW;
          const ry = ((dy % lattice.tileH) + lattice.tileH) % lattice.tileH;
          const nearSeam = rx === 0 || rx === lattice.tileW - 1 || ry === 0 || ry === lattice.tileH - 1;
          const matchesCell = rgbDist(r, g, b, expect.r, expect.g, expect.b) <= 32 ||
            (nearSeam && distToSegment(r, g, b, c1, c2) <= 38);
          if (matchesCell) {
            latticeMatchCount++;
            const cellKey = `${tx},${ty}`;
            cellCounts.set(cellKey, (cellCounts.get(cellKey) || 0) + 1);
          }
        }
        if (x > 0) {
          const n = cur - 1;
          if (!bgMask[n] && !seen[n] && isBgCache[n]) { seen[n] = 1; compQueue[ct++] = n; }
        }
        if (x + 1 < w) {
          const n = cur + 1;
          if (!bgMask[n] && !seen[n] && isBgCache[n]) { seen[n] = 1; compQueue[ct++] = n; }
        }
        if (y > 0) {
          const n = cur - w;
          if (!bgMask[n] && !seen[n] && isBgCache[n]) { seen[n] = 1; compQueue[ct++] = n; }
        }
        if (y + 1 < h) {
          const n = cur + w;
          if (!bgMask[n] && !seen[n] && isBgCache[n]) { seen[n] = 1; compQueue[ct++] = n; }
        }
      }
      let isPocketBg = false;
      if (mode === 'green' || mode === 'chroma') {
        isPocketBg = ct >= 4 && (interiorCount > 0
          ? (interiorPureCount / interiorCount >= 0.90)
          : (pureCount / ct >= 0.90 || (strongChromaCount / ct >= 0.90 && coreCount >= 1)));
      } else if (mode === 'checkerboard' && lattice) {
        let distinctCells = 0;
        for (const cnt of cellCounts.values()) {
          if (cnt >= 2) distinctCells++;
        }
        isPocketBg = ct >= 12 && nearC1 >= 4 && nearC2 >= 4 &&
          (latticeMatchCount / ct) >= 0.85 && distinctCells >= 3;
      }
      if (isPocketBg) {
        for (let k = 0; k < ct; k++) bgMask[compQueue[k]] = 1;
      }
    }
  }

  // Clear background mask pixels
  let clearedCount = 0;
  for (let i = 0; i < totalPx; i++) {
    if (bgMask[i]) {
      const p = i * 4;
      out[p] = 0; out[p + 1] = 0; out[p + 2] = 0; out[p + 3] = 0;
      clearedCount++;
    }
  }

  // 1-pixel de-fringe on foreground pixels 8-adjacent to cleared background
  const bgMean = mode === 'checkerboard' && c2
    ? { r: (c1.r + c2.r) / 2, g: (c1.g + c2.g) / 2, b: (c1.b + c2.b) / 2 }
    : c1;

  const ring1Cleared = (mode === 'green' || mode === 'chroma') ? new Uint8Array(totalPx) : null;
  let ring1ClearedCount = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (bgMask[idx]) continue;
      let adjBg = false;
      for (let dy = -1; dy <= 1 && !adjBg; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx >= 0 && nx < w && bgMask[ny * w + nx]) {
            adjBg = true;
            break;
          }
        }
      }
      if (!adjBg) continue;
      const p = idx * 4;
      const r = out[p], g = out[p + 1], b = out[p + 2];
      if (mode === 'green') {
        if (g > Math.max(r, b)) {
          if (rgbDist(r, g, b, c1.r, c1.g, c1.b) <= 135 && (g - Math.max(r, b) >= 20)) {
            out[p] = 0; out[p + 1] = 0; out[p + 2] = 0; out[p + 3] = 0;
            ring1Cleared[idx] = 1;
            ring1ClearedCount++;
            clearedCount++;
          } else {
            out[p + 1] = Math.max(r, b);
          }
        }
      } else if (mode === 'chroma') {
        const pSat = Math.max(r, g, b) - Math.min(r, g, b);
        if (pSat >= 20 && chromaCosSim(r, g, b, c1) >= 0.85 && rgbDist(r, g, b, c1.r, c1.g, c1.b) <= 145) {
          out[p] = 0; out[p + 1] = 0; out[p + 2] = 0; out[p + 3] = 0;
          ring1Cleared[idx] = 1;
          ring1ClearedCount++;
          clearedCount++;
        } else {
          despillChromaPixel(out, p, c1, 1.0);
        }
      } else {
        const d = mode === 'checkerboard' && c2
          ? distToSegment(r, g, b, c1, c2)
          : rgbDist(r, g, b, bgMean.r, bgMean.g, bgMean.b);
        const lum = (r + g + b) / 3;
        if (d <= 52 && lum >= 170) {
          out[p] = 0; out[p + 1] = 0; out[p + 2] = 0; out[p + 3] = 0;
          clearedCount++;
        }
      }
    }
  }

  // Ring-2 gentle despill-only pass on foreground pixels 8-adjacent to cleared ring-1 pixels
  if (ring1Cleared && ring1ClearedCount > 0) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (bgMask[idx] || ring1Cleared[idx]) continue;
        const p = idx * 4;
        if (out[p + 3] < alphaCutoff) continue;
        let adjR1 = false;
        for (let dy = -1; dy <= 1 && !adjR1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx >= 0 && nx < w && ring1Cleared[ny * w + nx]) {
              adjR1 = true;
              break;
            }
          }
        }
        if (!adjR1) continue;
        if (mode === 'green') {
          const r = out[p], g = out[p + 1], b = out[p + 2];
          const maxRB = Math.max(r, b);
          if (g > maxRB && (g - maxRB) >= 12 && rgbDist(r, g, b, c1.r, c1.g, c1.b) <= 185) {
            out[p + 1] = Math.round(maxRB + (g - maxRB) * 0.4);
          }
        } else if (mode === 'chroma') {
          despillChromaPixel(out, p, c1, 0.5);
        }
      }
    }
  }

  // Feather-free crisp arcade alpha snap at alphaCutoff
  let visibleCount = 0;
  for (let i = 0; i < totalPx; i++) {
    const p = i * 4;
    if (out[p + 3] < alphaCutoff) {
      out[p] = 0; out[p + 1] = 0; out[p + 2] = 0; out[p + 3] = 0;
    } else {
      out[p + 3] = 255;
      visibleCount++;
    }
  }

  if (visibleCount === 0) throw Error(`${label} has no visible ink`);
  if (clearedCount === 0) throw Error(`${label} has no clear background`);

  return { w, h, pixels: out, mode, visibleCount, clearedCount, bgColor: c1 };
}

function trimImage(image, alphaCutoff = 64) {
  const { w, h, pixels, label = '<image>' } = image;
  let x0 = w, y0 = h, x1 = 0, y1 = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (pixels[(y * w + x) * 4 + 3] >= alphaCutoff) {
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x + 1 > x1) x1 = x + 1;
        if (y + 1 > y1) y1 = y + 1;
      }
    }
  }
  if (x1 <= x0 || y1 <= y0) {
    throw Error(`${label} has no visible ink`);
  }
  const cw = x1 - x0;
  const ch = y1 - y0;
  const cropped = Buffer.allocUnsafe(cw * ch * 4);
  for (let row = 0; row < ch; row++) {
    const srcStart = ((y0 + row) * w + x0) * 4;
    pixels.copy(cropped, row * cw * 4, srcStart, srcStart + cw * 4);
  }
  return { x0, y0, w: cw, h: ch, pixels: cropped };
}

function scaleRgba(src, dstW, dstH, alphaCutoff = 64) {
  const { w: srcW, h: srcH, pixels: sp } = src;
  if (srcW === dstW && srcH === dstH) {
    const copy = Buffer.from(sp);
    for (let i = 3; i < copy.length; i += 4) {
      copy[i] = copy[i] >= alphaCutoff ? 255 : 0;
    }
    return { w: dstW, h: dstH, pixels: copy };
  }
  const out = Buffer.alloc(dstW * dstH * 4);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;
  for (let dy = 0; dy < dstH; dy++) {
    const sy0 = dy * scaleY;
    const sy1 = (dy + 1) * scaleY;
    const iy0 = Math.max(0, Math.floor(sy0));
    const iy1 = Math.min(srcH - 1, Math.floor(sy1 - 1e-6));
    for (let dx = 0; dx < dstW; dx++) {
      const sx0 = dx * scaleX;
      const sx1 = (dx + 1) * scaleX;
      const ix0 = Math.max(0, Math.floor(sx0));
      const ix1 = Math.min(srcW - 1, Math.floor(sx1 - 1e-6));
      let r = 0, g = 0, b = 0, a = 0, totalW = 0;
      for (let sy = iy0; sy <= iy1; sy++) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
        for (let sx = ix0; sx <= ix1; sx++) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
          const areaW = wx * wy;
          const si = (sy * srcW + sx) * 4;
          const sa = sp[si + 3];
          totalW += areaW;
          a += areaW * sa;
          r += areaW * sa * sp[si];
          g += areaW * sa * sp[si + 1];
          b += areaW * sa * sp[si + 2];
        }
      }
      const avgA = totalW > 0 ? a / totalW : 0;
      const di = (dy * dstW + dx) * 4;
      if (avgA >= alphaCutoff && a > 0) {
        out[di] = Math.min(255, Math.round(r / a));
        out[di + 1] = Math.min(255, Math.round(g / a));
        out[di + 2] = Math.min(255, Math.round(b / a));
        out[di + 3] = 255;
      }
    }
  }
  return { w: dstW, h: dstH, pixels: out };
}

function countOpaque(image, alphaCutoff = 64) {
  const { pixels } = image;
  let count = 0;
  for (let i = 3; i < pixels.length; i += 4) {
    if (pixels[i] >= alphaCutoff) count++;
  }
  return count;
}

function detectSoles(image, alphaCutoff = 64) {
  const { w, h, pixels } = image;
  const soleBand = Math.min(h, Math.max(6, Math.min(12, Math.round(h * 0.04))));
  const topY = h - soleBand;
  const colBottom = new Int32Array(w).fill(-1);

  for (let x = 0; x < w; x++) {
    for (let y = h - 1; y >= topY; y--) {
      if (pixels[(y * w + x) * 4 + 3] >= alphaCutoff) {
        colBottom[x] = y + 1;
        break;
      }
    }
  }

  const rawSpans = [];
  for (let x = 0; x < w; x++) {
    if (colBottom[x] < 0) continue;
    const last = rawSpans.at(-1);
    if (last && x <= last.rightX + 2) {
      last.rightX = x;
      if (colBottom[x] > last.bottomY) last.bottomY = colBottom[x];
    } else {
      rawSpans.push({ leftX: x, rightX: x, bottomY: colBottom[x] });
    }
  }

  const wide = rawSpans.filter(s => (s.rightX - s.leftX + 1) >= 6);
  const chosen = wide.length ? wide : rawSpans;
  return chosen.map(s => ({
    leftX: s.leftX,
    rightX: s.rightX,
    centerX: (s.leftX + s.rightX) / 2,
    bottomY: s.bottomY
  }));
}

function estimateAnchors(scaled, pivot, margin, templatePose, guardScaleRatio = 1, lift = 0, poseScale = 1) {
  const { w, h, pixels } = scaled;
  const headTop = Math.floor(h * 0.05);
  const headBot = Math.max(headTop + 1, Math.floor(h * 0.30));
  let hSumX = 0, hSumY = 0, hCount = 0;
  for (let y = headTop; y < headBot; y++) {
    for (let x = 0; x < w; x++) {
      if (pixels[(y * w + x) * 4 + 3] >= 64) {
        hSumX += x;
        hSumY += y;
        hCount++;
      }
    }
  }
  const headLocal = hCount > 0
    ? [
        round3((margin + hSumX / hCount - pivot.x) * poseScale),
        round3((pivot.y - (margin + hSumY / hCount)) * poseScale + lift)
      ]
    : templatePose?.anchors?.head
      ? [round3(templatePose.anchors.head[0] * guardScaleRatio), round3(templatePose.anchors.head[1] * guardScaleRatio)]
      : [0, round3(h * poseScale * 0.85)];

  const hipFromTpl = templatePose?.anchors?.hip;
  const hipLocal = hipFromTpl
    ? [round3(hipFromTpl[0] * guardScaleRatio), round3(hipFromTpl[1] * guardScaleRatio)]
    : [0, round3(h * poseScale * 0.48)];

  const buttFromTpl = templatePose?.anchors?.butt;
  const buttLocal = buttFromTpl
    ? [round3(buttFromTpl[0] * guardScaleRatio), round3(buttFromTpl[1] * guardScaleRatio)]
    : [round3(hipLocal[0] - 18), round3(hipLocal[1] - 4)];

  const ventFromTpl = templatePose?.anchors?.vent;
  const ventLocal = ventFromTpl
    ? [round3(ventFromTpl[0] * guardScaleRatio), round3(ventFromTpl[1] * guardScaleRatio), ...(ventFromTpl.length === 4 ? [ventFromTpl[2], ventFromTpl[3]] : [-1, 0])]
    : [round3(buttLocal[0] - 4), buttLocal[1], -1, 0];

  return { head: headLocal, hip: hipLocal, butt: buttLocal, vent: ventLocal };
}

function computePreserveLegacySlots(layout, guardMoveMeta) {
  const sheet = layout?.sheets?.guard;
  if (!sheet || !Array.isArray(sheet.cels)) return undefined;
  const occupied = new Set();
  if (guardMoveMeta?.poses) {
    guardMoveMeta.poses.forEach((p, idx) => occupied.add(p.celNumber ?? (idx + 1)));
  }
  const preserved = [];
  for (let i = 0; i < sheet.cels.length; i++) {
    const slot = i + 1;
    if (sheet.cels[i] !== null && !occupied.has(slot)) {
      preserved.push(slot);
    }
  }
  return preserved.length ? { guard: preserved } : undefined;
}

function resolveArchetype(fighter, explicitArchetype, artDir, templatesDir) {
  if (explicitArchetype) return explicitArchetype;
  const fPath = path.join(artDir, 'fighter.json');
  if (fs.existsSync(fPath)) {
    const fMeta = JSON.parse(fs.readFileSync(fPath, 'utf8'));
    if (fMeta.archetype) return fMeta.archetype;
  }
  if (fs.existsSync(templatesDir)) {
    for (const d of fs.readdirSync(templatesDir, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const aPath = path.join(templatesDir, d.name, 'archetype.json');
      if (!fs.existsSync(aPath)) continue;
      const aJson = JSON.parse(fs.readFileSync(aPath, 'utf8'));
      if (Array.isArray(aJson.fighters) && aJson.fighters.includes(fighter)) {
        return aJson.archetype || d.name;
      }
    }
  }
  if (ARCHETYPE_BY_ID[fighter]) return ARCHETYPE_BY_ID[fighter];
  throw Error(`Unable to resolve archetype for fighter "${fighter}"`);
}

function buildActiveTimeline(templateJson, poses) {
  const presentIds = new Set(poses.map(p => p.id));
  const fullMatches = templateJson.timeline.every(e => presentIds.has(e.pose));
  if (fullMatches) {
    return {
      timeline: templateJson.timeline.map(e => ({ ...e })),
      cycleTicks: templateJson.cycleTicks,
      isComplete: true,
      isFallback: false
    };
  }
  const filtered = templateJson.timeline.filter(e => presentIds.has(e.pose));
  if (!filtered.length) {
    return {
      timeline: poses.map((p, idx) => ({
        tick: idx * 2,
        duration: p.smear ? 1 : 2,
        pose: p.id,
        phase: p.smear ? 'smear' : 'guard',
        footPlantTick: false,
        brakeTick: false
      })),
      cycleTicks: poses.reduce((s, p) => s + (p.smear ? 1 : 2), 0),
      isComplete: false,
      isFallback: true
    };
  }
  let t = 0;
  const reindexed = filtered.map(e => {
    const out = { ...e, tick: t };
    t += out.duration;
    return out;
  });
  return { timeline: reindexed, cycleTicks: t, isComplete: false, isFallback: false };
}

function computeColorStats(image, alphaCutoff = 64) {
  const { pixels } = image;
  let opaqueCount = 0;
  let sumLuma = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] >= alphaCutoff) {
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      opaqueCount++;
      sumR += r;
      sumG += g;
      sumB += b;
      sumLuma += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
  }
  if (opaqueCount === 0) {
    return { opaqueCount: 0, meanLuma: 0, meanR: 0, meanG: 0, meanB: 0 };
  }
  return {
    opaqueCount,
    meanLuma: sumLuma / opaqueCount,
    meanR: sumR / opaqueCount,
    meanG: sumG / opaqueCount,
    meanB: sumB / opaqueCount
  };
}

function readGuardSource(artDir) {
  const framesDir = path.join(artDir, 'frames');
  const guardDir = path.join(framesDir, 'guard');
  for (const dir of [framesDir, guardDir]) {
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (!stat) return {};
    if (!stat.isDirectory()) throw Error(`Expected a fighter registration directory: ${dir}`);
  }
  return readGuardDirectory(guardDir);
}

function readGuardDirectory(guardDir) {
  const regularFile = file => {
    const target = path.join(guardDir, file);
    const stat = fs.lstatSync(target, { throwIfNoEntry: false });
    if (stat && !stat.isFile()) throw Error(`Expected a regular guard source file: ${target}`);
    return stat ? target : null;
  };
  const movePath = regularFile('move.json');
  const move = movePath ? JSON.parse(fs.readFileSync(movePath, 'utf8')) : null;
  const pose = move?.poses?.find(p => p.id === 'guard_01') ?? move?.poses?.[0];
  const file = pose ? pose.file : '001.png';
  if (typeof file !== 'string' || !/^[a-zA-Z0-9_.-]+\.png$/.test(file)) {
    throw Error(`Expected a guard PNG filename in ${movePath}`);
  }
  return { move, pose, pngPath: regularFile(file) };
}

function getGuardMetrics(guardPngPath, alphaCutoff, authored) {
  const mtimeMs = fs.statSync(guardPngPath).mtimeMs;
  const key = `${guardPngPath}:${mtimeMs}:${alphaCutoff}:${authored}`;
  const cached = guardMetricsCache.get(key);
  if (cached) return cached;

  const guardImg = decodePng(guardPngPath, { alphaCutoff, requireTransparency: true, requireRgba: true });
  const trim = trimPng(guardImg, guardPngPath);
  const atlasCell = authored && alphaCutoff !== ALPHA_CUTOFF
    ? trimPng({ ...guardImg, alphaCutoff: ALPHA_CUTOFF }, guardPngPath)
    : trim;
  const stats = computeColorStats(guardImg, alphaCutoff);
  const metrics = {
    opaqueCount: stats.opaqueCount,
    trimH: trim.height,
    atlasCell,
    meanLuma: stats.meanLuma,
    meanR: stats.meanR,
    meanG: stats.meanG,
    meanB: stats.meanB
  };
  guardMetricsCache.set(key, metrics);
  return metrics;
}

function countChromaLeakPixels(scaled, mattedMode, bgColor, alphaCutoff = 64) {
  if (!bgColor || (mattedMode !== 'green' && mattedMode !== 'chroma')) return 0;
  const { pixels } = scaled;
  let leaks = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < alphaCutoff) continue;
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];
    if (mattedMode === 'green') {
      if (g - Math.max(r, b) >= 60 && rgbDist(r, g, b, bgColor.r, bgColor.g, bgColor.b) <= 45) {
        leaks++;
      }
    } else {
      const pSat = Math.max(r, g, b) - Math.min(r, g, b);
      if (pSat >= 60 && chromaCosSim(r, g, b, bgColor) >= 0.93 && rgbDist(r, g, b, bgColor.r, bgColor.g, bgColor.b) <= 45) {
        leaks++;
      }
    }
  }
  return leaks;
}

function computeDiagnostics({
  scaled,
  matted,
  alphaCutoff,
  footTarget,
  spans,
  pivot,
  margin,
  guardMetrics,
  scaledStats,
  activeHitBoxes,
  scale,
  poseScale,
  options
}) {
  const chromaLeakPixels = countChromaLeakPixels(scaled, matted.mode, matted.bgColor, alphaCutoff);

  let footSpanDeltaPx = null;
  if (footTarget.planted === 'both' && spans.length >= 2 && Number.isFinite(footTarget.rearX) && Number.isFinite(footTarget.leadX)) {
    const targetSpan = Math.abs(footTarget.leadX - footTarget.rearX);
    const obsSpan = (spans[spans.length - 1].centerX - spans[0].centerX) * poseScale;
    footSpanDeltaPx = round3(Math.abs(obsSpan - targetSpan));
  }

  let lumaDriftPct = null;
  let rgbShift = null;
  if (guardMetrics && scaledStats && scaledStats.opaqueCount > 0) {
    lumaDriftPct = guardMetrics.meanLuma > 1e-3
      ? round3(((scaledStats.meanLuma - guardMetrics.meanLuma) / guardMetrics.meanLuma) * 100)
      : 0;
    const dr = round3(scaledStats.meanR - guardMetrics.meanR);
    const dg = round3(scaledStats.meanG - guardMetrics.meanG);
    const db = round3(scaledStats.meanB - guardMetrics.meanB);
    rgbShift = {
      dr,
      dg,
      db,
      maxChannel: round3(Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db)))
    };
  }

  const strikeChecks = activeHitBoxes.map(({ box }) => {
    const [bx, by, bw, bh] = box;
    const expectedReachX = round3((bx + bw) * scale);
    const bandY0 = by * scale - 20;
    const bandY1 = (by + bh) * scale + 20;
    const { w, h, pixels } = scaled;
    let maxInkX = -Infinity;
    for (let y = 0; y < h; y++) {
      const localY = (pivot.y - (margin + y)) * poseScale;
      if (localY < bandY0 || localY > bandY1) continue;
      for (let x = w - 1; x >= 0; x--) {
        if (pixels[(y * w + x) * 4 + 3] >= alphaCutoff) {
          const localX = (margin + x - pivot.x) * poseScale;
          if (localX > maxInkX) maxInkX = localX;
          break;
        }
      }
    }
    const resolvedMaxInkX = Number.isFinite(maxInkX) ? round3(maxInkX) : null;
    const deficitPx = resolvedMaxInkX !== null ? round3(Math.max(0, expectedReachX - resolvedMaxInkX)) : expectedReachX;
    const meetsReach = resolvedMaxInkX !== null && resolvedMaxInkX >= expectedReachX * 0.85;
    return {
      expectedReachX,
      maxInkX: resolvedMaxInkX,
      deficitPx,
      meetsReach
    };
  });
  const strikeReachInk = strikeChecks.find(check => !check.meetsReach) ?? strikeChecks[0] ?? null;

  const maxChromaLeak = options.maxChromaLeak ?? 0;
  const maxLumaDrift = options.maxLumaDrift ?? 25;
  const maxSpanDrift = options.maxSpanDrift ?? 24;
  const checkReach = Boolean(options.checkReach);

  const warnings = [];
  if (chromaLeakPixels > maxChromaLeak) {
    warnings.push(`chroma leak ${chromaLeakPixels}px exceeds max ${maxChromaLeak}px`);
  }
  if (footSpanDeltaPx !== null && footSpanDeltaPx > maxSpanDrift) {
    warnings.push(`foot span drift ${footSpanDeltaPx}px exceeds max ${maxSpanDrift}px`);
  }
  if (lumaDriftPct !== null && Math.abs(lumaDriftPct) > maxLumaDrift) {
    warnings.push(`luma drift ${lumaDriftPct}% exceeds +/-${maxLumaDrift}%`);
  }
  if (checkReach && strikeReachInk && !strikeReachInk.meetsReach) {
    warnings.push(`strike reach ink ${strikeReachInk.maxInkX ?? 'none'}px falls short of expected ${strikeReachInk.expectedReachX}px`);
  }

  return {
    chromaLeakPixels,
    footSpanDeltaPx,
    lumaDriftPct,
    rgbShift,
    strikeReachInk,
    warnings
  };
}

function resolveRegistrationOutput({ moveDir, existingPose, templatePose, templatePoseIndex, out }) {
  const celNumber = existingPose?.celNumber ?? templatePose.celNumber ?? (templatePoseIndex + 1);
  const defaultFile = String(celNumber).padStart(3, '0') + (templatePose.smear ? '_smear' : '') + '.png';
  const pngOutPath = out ? path.resolve(out) : path.join(moveDir, existingPose?.file || defaultFile);
  return { celNumber, pngOutPath };
}

function assertUnsharedPoseOutput({ moveDir, poses, poseId, pngOutPath }) {
  const sharedPose = poses?.find(pose => {
    if (pose.id === poseId) return false;
    const posePath = path.join(moveDir, pose.file);
    if (posePath === pngOutPath) return true;
    if (posePath.toLowerCase() !== pngOutPath.toLowerCase()) return false;
    return fs.existsSync(posePath) && fs.existsSync(pngOutPath) &&
      fs.realpathSync.native(posePath) === fs.realpathSync.native(pngOutPath);
  });
  if (sharedPose) {
    throw Error(`Cannot write ${pngOutPath}: it is shared with pose "${sharedPose.id}".`);
  }
}

function registerFrame(options = {}, registration) {
  const rootDir = path.resolve(options.rootDir || ROOT);
  const fighter = options.fighter;
  const move = options.move;
  const poseId = options.pose;
  if (!fighter || !move || !poseId) {
    throw Error('registerFrame requires --fighter, --move, and --pose');
  }
  if (!MOVE_NAMES.has(move)) {
    throw Error(`Invalid --move "${move}". Expected one of: ${[...MOVE_NAMES].join(', ')}.`);
  }
  if (typeof poseId !== 'string' || !POSE_ID_RE.test(poseId)) {
    throw Error(`Invalid --pose "${poseId}". Pose ID must match ${POSE_ID_RE}.`);
  }
  if (options.input === undefined) {
    throw Error('registerFrame requires --input <raw.(png|webp|jpg)>');
  }
  if (options.targetHeight !== undefined && (!Number.isFinite(options.targetHeight) || options.targetHeight <= 0)) {
    throw Error(`Invalid --target-height "${options.targetHeight}". Expected a positive finite number.`);
  }
  if (options.strideLength !== undefined && (!Number.isInteger(options.strideLength) || options.strideLength <= 0)) {
    throw Error(`Invalid --stride-length "${options.strideLength}". Expected positive integer.`);
  }
  if (options.volumeTolerance !== undefined && (!Number.isFinite(options.volumeTolerance) || options.volumeTolerance < 0)) {
    throw Error(`Invalid --volume-tolerance "${options.volumeTolerance}". Expected a non-negative finite number.`);
  }
  if (options.alphaCutoff !== undefined && (!Number.isFinite(options.alphaCutoff) || options.alphaCutoff < 0 || options.alphaCutoff > 255)) {
    throw Error(`Invalid --alpha-cutoff "${options.alphaCutoff}". Expected a finite number in [0, 255].`);
  }
  if (options.maxChromaLeak !== undefined && (!Number.isFinite(options.maxChromaLeak) || options.maxChromaLeak < 0)) {
    throw Error(`Invalid --max-chroma-leak "${options.maxChromaLeak}". Expected a non-negative finite number.`);
  }
  if (options.maxLumaDrift !== undefined && (!Number.isFinite(options.maxLumaDrift) || options.maxLumaDrift < 0)) {
    throw Error(`Invalid --max-luma-drift "${options.maxLumaDrift}". Expected a non-negative finite number.`);
  }
  if (options.maxSpanDrift !== undefined && (!Number.isFinite(options.maxSpanDrift) || options.maxSpanDrift < 0)) {
    throw Error(`Invalid --max-span-drift "${options.maxSpanDrift}". Expected a non-negative finite number.`);
  }
  if (options.bgMode !== undefined && (typeof options.bgMode !== 'string' || !VALID_BG_MODES.has(options.bgMode))) {
    throw Error(`Invalid --bg-mode "${options.bgMode}". Expected one of: ${[...VALID_BG_MODES].join(', ')}.`);
  }

  if (typeof fighter !== 'string' || !/^[a-z][a-z0-9]*$/.test(fighter)) throw Error('Invalid fighter id');
  const { CH } = loadSimData(rootDir);
  const rosterScale = CH[fighter]?.sc;
  const unknownFighter = () => Error(`Unknown fighter "${fighter}" in src/sim.js. To register a new fighter, supply --art-dir with its fighter.json.`);
  if (rosterScale === undefined && !options.artDir) throw unknownFighter();

  const artDir = path.resolve(options.artDir || path.join(rootDir, 'art', fighter));
  const templatesDir = path.resolve(options.templatesDir || path.join(rootDir, 'art', 'templates'));
  const register = owner => {
    const filePath = path.join(artDir, 'fighter.json');
    const existing = fs.lstatSync(filePath, { throwIfNoEntry: false });
    if (existing && !existing.isFile()) throw Error(`Expected a regular fighter manifest at ${filePath}`);
    const existingFighter = existing ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : null;
    if (rosterScale === undefined && !existingFighter) throw unknownFighter();
    const scale = rosterScale ?? validateFighter(existingFighter, { filePath, expectedId: fighter, allowPartial: true }).scale;
    return processFrameRegistration(options, { fighter, move, poseId, artDir, templatesDir, scale, existingFighter }, owner);
  };
  if (options.dryRun) return withFighterSourceRead(artDir, () => register());
  if (registration) {
    if (registration.artDir !== artDir) throw Error(`Registration does not own ${artDir}`);
    return register(registration);
  }
  return withFighterRegistration(artDir, register);
}

function processFrameRegistration(options, { fighter, move, poseId, artDir, templatesDir, scale, existingFighter }, registration) {
  const alphaCutoff = options.alphaCutoff ?? 64;
  const margin = 4;

  const archetype = options.archetype ?? existingFighter?.archetype ?? resolveArchetype(fighter, undefined, artDir, templatesDir);
  if (!ARCHETYPES.has(archetype)) {
    throw Error(`Invalid --archetype "${archetype}". Expected one of: ${[...ARCHETYPES].join(', ')}.`);
  }
  const archPath = path.join(templatesDir, archetype, 'archetype.json');
  const archJson = fs.existsSync(archPath) ? JSON.parse(fs.readFileSync(archPath, 'utf8')) : null;
  const tplPath = options.template ? path.resolve(options.template) : resolveTemplateMoveJson(templatesDir, archetype, move);
  const tplJson = JSON.parse(fs.readFileSync(tplPath, 'utf8'));

  const lookupPoseId = options.templatePose || poseId;
  let tplPoseIndex = tplJson.poses.findIndex(p => p.id === lookupPoseId);
  if (tplPoseIndex < 0 && !options.templatePose) {
    const baseId = poseId.replace(/(?:_t\d+|_fall)+$/, '');
    tplPoseIndex = tplJson.poses.findIndex(p => p.id === baseId || p.id === `${baseId}_smear`);
  }
  const tplPose = tplPoseIndex >= 0 ? tplJson.poses[tplPoseIndex] : null;
  if (!tplPose) {
    throw Error(`Pose "${lookupPoseId}" not found in template ${tplPath}`);
  }

  // Decode + Matte + Trim
  const raw = decodeRawImage(options.input);
  const matted = matteBackground(raw, { bgMode: options.bgMode || 'auto', alphaCutoff });
  const trimmed = trimImage(matted, alphaCutoff);

  const layoutPath = path.join(artDir, 'layout.json');
  const layout = fs.existsSync(layoutPath) ? JSON.parse(fs.readFileSync(layoutPath, 'utf8')) : null;
  const moveDir = path.join(artDir, 'frames', move);
  const moveJsonPath = path.join(moveDir, 'move.json');
  const localGuard = readGuardSource(artDir);
  let guard = localGuard;
  if (options.guardSource) {
    if (move === 'guard' || fs.existsSync(path.join(artDir, 'frames', 'guard')) || options.targetHeight !== undefined) {
      throw Error('A reviewed guard source requires an absent production guard, a different move, and no height override.');
    }
    const source = path.resolve(options.guardSource);
    if (fs.realpathSync(source) !== source || !fs.lstatSync(source).isDirectory()) {
      throw Error(`Expected a local reviewed guard directory: ${source}`);
    }
    guard = readGuardDirectory(source);
    if (guard.move?.fighter !== fighter || guard.move?.archetype !== archetype || guard.move?.move !== 'guard' ||
        guard.pose?.id !== 'guard_01' || !guard.pngPath) {
      throw Error(`Expected a registered guard_01 for ${fighter} (${archetype}) in ${source}`);
    }
  }
  const { move: existingGuardMove, pose: existingGuardPose, pngPath: guardPngPath } = guard;
  const existingMove = move === 'guard' ? existingGuardMove
    : fs.existsSync(moveJsonPath) ? JSON.parse(fs.readFileSync(moveJsonPath, 'utf8')) : null;
  const existingPose = existingMove?.poses?.find(p => p.id === poseId);
  const fighterJsonPath = path.join(artDir, 'fighter.json');
  const { celNumber, pngOutPath } = resolveRegistrationOutput({
    moveDir, existingPose, templatePose: tplPose, templatePoseIndex: tplPoseIndex, out: options.out
  });
  if (path.dirname(pngOutPath) !== moveDir) {
    throw Error(`Registration PNG output must be in ${moveDir}: ${pngOutPath}`);
  }
  assertUnsharedPoseOutput({ moveDir, poses: existingMove?.poses, poseId, pngOutPath });

  const existingPngPath = existingPose ? path.resolve(moveDir, existingPose.file) : null;
  if (existingPngPath && path.dirname(existingPngPath) !== moveDir) {
    throw Error(`Existing registration PNG must be in ${moveDir}: ${existingPngPath}`);
  }
  const existingImage = existingPngPath && fs.existsSync(existingPngPath)
    ? decodePng(existingPngPath, { alphaCutoff: ALPHA_CUTOFF })
    : null;
  const existingCell = existingImage ? trimPng(existingImage, existingPngPath) : null;
  const existingSpec = existingCell ? poseToSpec(existingCell, existingPose, existingMove, existingFighter) : null;
  const poseScale = existingPose?.scale ?? (existingSpec ? existingSpec[0] / existingCell.height : 1);
  const smear = existingPose?.smear ?? !!tplPose.smear;

  const isGuard01 = move === 'guard' && (poseId === 'guard_01' || tplPoseIndex === 0);
  const replacingGuard = isGuard01 && existingPose === existingGuardPose;
  const guardMetrics = guardPngPath && (!isGuard01 || (existingGuardPose && !replacingGuard))
    ? getGuardMetrics(guardPngPath, alphaCutoff, !!existingGuardPose)
    : null;
  const guardSpec = guardMetrics && existingGuardPose
    ? poseToSpec(guardMetrics.atlasCell, existingGuardPose, existingGuardMove, options.guardSource ? undefined : existingFighter)
    : replacingGuard ? existingSpec : null;
  let hGuard;
  if (Number.isFinite(options.targetHeight) && options.targetHeight > 0) {
    hGuard = options.targetHeight;
  } else if (guardSpec) {
    hGuard = guardSpec[0];
  } else if (existingGuardPose?.visibleHeight) {
    hGuard = existingGuardPose.visibleHeight;
  } else if (layout?.sheets?.guard?.cels?.[0]?.[0]) {
    hGuard = layout.sheets.guard.cels[0][0];
  } else if (archJson?.targetHeight) {
    const baseSc = archJson.canonicalScale || archJson.baseScale || scale;
    hGuard = archJson.targetHeight * (scale / baseSc);
  } else {
    hGuard = 290 * (scale / 1.47);
  }

  const expectedHeightRatio = Number.isFinite(tplPose.expectedHeightRatio) ? tplPose.expectedHeightRatio : 1;
  const hTarget = (options.targetHeight === undefined
    ? (existingSpec?.[0] ?? existingPose?.visibleHeight)
    : undefined) ?? hGuard * expectedHeightRatio;
  const rasterHeight = hTarget / poseScale;
  const scaledH = Math.max(1, Math.round(rasterHeight));
  const scaledW = Math.max(1, Math.round(trimmed.w * (rasterHeight / trimmed.h)));
  const scaled = scaleRgba(trimmed, scaledW, scaledH, alphaCutoff);
  const scaledStats = computeColorStats(scaled, alphaCutoff);

  // Compare ink areas in stage units. A compact authored pose can leave room
  // under the standing guard's ceiling even after a replacement has bloated.
  const defaultTol = smear ? 0.40 : (move === 'jump' || move === 'jab' || move === 'kick') ? 0.25 : 0.15;
  const tol = options.volumeTolerance ?? defaultTol;
  const newArea = scaledStats.opaqueCount * poseScale * poseScale;
  const checkVolume = (referenceArea, reference) => {
    if (referenceArea <= 0) return;
    const ratio = newArea / referenceArea;
    if (ratio < 1 - tol || (!(smear && options.allowSmearStretch) && ratio > 1 + tol)) {
      const driftPct = ((ratio - 1) * 100).toFixed(1);
      throw Error(
        `standing volume drift ${driftPct >= 0 ? '+' : ''}${driftPct}% outside [${(1 - tol).toFixed(2)}, ${(1 + tol).toFixed(2)}] vs ${reference} for ${fighter}/${move}/${poseId}`
      );
    }
  };
  if (existingSpec && !isGuard01) {
    const scaleAtTarget = hTarget / existingCell.height;
    checkVolume(countOpaque(existingImage, alphaCutoff) * scaleAtTarget ** 2, 'authored pose');
  }
  if (!isGuard01 && guardMetrics) {
    const guardScale = guardSpec ? guardSpec[0] / guardMetrics.atlasCell.height : hGuard / guardMetrics.trimH;
    checkVolume(guardMetrics.opaqueCount * guardScale ** 2, 'standing guard');
  }

  // Pad with 4px transparent margin
  const outW = scaledW + margin * 2;
  const outH = scaledH + margin * 2;
  const padded = Buffer.alloc(outW * outH * 4);
  for (let row = 0; row < scaledH; row++) {
    scaled.pixels.copy(padded, ((row + margin) * outW + margin) * 4, row * scaledW * 4, (row + 1) * scaledW * 4);
  }

  // Sole detection & GY=612 anchor alignment
  const footTarget = existingPose?.footPlant ?? tplPose.footPlant;
  const lift = existingPose?.lift ?? (footTarget.planted === 'none' ? tplPose.lift ?? 0 : 0);
  const spans = detectSoles(scaled, alphaCutoff);
  let pivot;
  let footPlant;

  if (footTarget.planted !== 'none') {
    if (!spans.length) {
      throw Error(`No planted sole detected in bottom band for ${fighter}/${move}/${poseId}`);
    }
    const [rearSpan, leadSpan] = existingPose?.flip ? [spans.at(-1), spans[0]] : [spans[0], spans.at(-1)];
    const plantedSpan = footTarget.planted === 'lead' ? leadSpan : rearSpan;
    const anchorX = footTarget.anchorX;
    const anchorY = footTarget.anchorY ?? 0;
    const groundBottomY = footTarget.planted === 'both'
      ? Math.max(...spans.map(s => s.bottomY))
      : plantedSpan.bottomY;
    pivot = {
      x: round3(margin + plantedSpan.centerX - anchorX / poseScale),
      y: round3(margin + groundBottomY + anchorY / poseScale)
    };
    const rearX = spans.length >= 2
      ? round3((margin + rearSpan.centerX - pivot.x) * poseScale)
      : (footTarget.planted === 'lead' ? null : anchorX);
    const leadX = spans.length >= 2
      ? round3((margin + leadSpan.centerX - pivot.x) * poseScale)
      : (footTarget.planted === 'lead' ? anchorX : null);

    footPlant = {
      planted: footTarget.planted,
      anchorX,
      anchorY,
      ...(rearX !== null ? { rearX } : {}),
      ...(leadX !== null ? { leadX } : {})
    };
  } else {
    const centerOffsetX = existingCell
      ? (existingCell.x0 + existingCell.width / 2 - existingPose.pivot.x) * poseScale
      : tplPose.centerOffsetX ?? 0;
    const bottomOffsetY = existingSpec ? existingSpec[2] - existingPose.lift : 0;
    pivot = {
      x: round3(margin + scaledW / 2 - centerOffsetX / poseScale),
      y: round3(margin + scaledH + bottomOffsetY / poseScale)
    };
    footPlant = { planted: 'none', anchorX: null, anchorY: null };
  }

  const guardArchTplPath = resolveTemplateMoveJson(templatesDir, archetype, 'guard');
  const guardArchTpl = JSON.parse(fs.readFileSync(guardArchTplPath, 'utf8'));
  const tplGuardHeight = guardArchTpl.poses?.[0]?.joints?.headTop?.[1] ?? 290;
  const guardScaleRatio = hGuard / tplGuardHeight;

  const anchors = (options.preserveAnchors && existingPose?.anchors)
    ? existingPose.anchors
    : estimateAnchors(scaled, pivot, margin, tplPose, guardScaleRatio, lift, poseScale);

  const newPose = {
    id: poseId,
    file: path.basename(pngOutPath),
    ...(!existingPose || existingPose.celNumber !== undefined ? { celNumber } : {}),
    ...(existingPose?.controllerCel !== undefined ? { controllerCel: existingPose.controllerCel } : {}),
    width: outW,
    height: outH,
    pivot,
    visibleHeight: scaledH * poseScale,
    scale: poseScale,
    dx: existingPose?.dx ?? 0,
    lift,
    ...(existingPose?.flip !== undefined ? { flip: existingPose.flip } : {}),
    ...(existingPose?.stepDistance !== undefined ? { stepDistance: existingPose.stepDistance } : {}),
    footPlant,
    anchors,
    smear
  };

  const existingMoveStride = (Number.isInteger(existingMove?.strideLength) && existingMove.strideLength > 0)
    ? existingMove.strideLength
    : undefined;
  const existingFighterStride = (Number.isInteger(existingFighter?.strideLength) && existingFighter.strideLength > 0)
    ? existingFighter.strideLength
    : undefined;
  const strideLength = (move === 'walk' || move === 'walk-stop')
    ? (options.strideLength ?? existingMoveStride ?? existingFighterStride ?? archJson?.strideLength ?? tplJson.strideLength ?? 64)
    : 0;

  const poses = existingMove ? existingMove.poses.map(p => ({ ...p })) : [];
  const pIdx = poses.findIndex(p => p.id === poseId);
  if (pIdx >= 0) poses[pIdx] = newPose;
  else poses.push(newPose);
  // Poses without an explicit cel number take their slot from this order.
  if (poses.every(p => p.celNumber !== undefined)) {
    poses.sort((a, b) => a.celNumber - b.celNumber);
  }

  const tlInfo = buildActiveTimeline(tplJson, poses);
  const tplPoseIds = new Set(tplJson.timeline.map(e => e.pose));
  const existingTplMatches = existingMove
    ? existingMove.timeline.filter(e => tplPoseIds.has(e.pose)).length
    : 0;
  const newTplMatches = tlInfo.isFallback ? 0 : tlInfo.timeline.length;
  const keepExistingTimeline = existingMove &&
    existingMove.timeline.every(e => poses.some(p => p.id === e.pose)) &&
    !(existingTplMatches === 0 && newTplMatches > 0) &&
    (existingMove.timeline.some(e => e.pose === poseId) || (!tlInfo.isComplete && newTplMatches <= existingTplMatches));
  let timeline = keepExistingTimeline ? existingMove.timeline : tlInfo.timeline;
  const cycleTicks = keepExistingTimeline ? existingMove.cycleTicks : tlInfo.cycleTicks;
  const sourceStride = keepExistingTimeline ? existingMoveStride : tplJson.strideLength;
  if (move === 'walk' && sourceStride !== strideLength) {
    const strideScale = Number.isFinite(sourceStride) && sourceStride > 0 ? strideLength / sourceStride : undefined;
    timeline = timeline.map(entry => {
      const scaleDistance = value => {
        if (strideScale === undefined || value === undefined) return strideLength * entry.tick / cycleTicks;
        return Number.isFinite(value) ? value * strideScale : value;
      };
      return {
        ...entry,
        distance: scaleDistance(entry.distance === undefined ? entry.atDistance : entry.distance),
        ...(entry.atDistance === undefined ? {} : { atDistance: scaleDistance(entry.atDistance) })
      };
    });
  }

  const tplBoxes = tplJson.boxes || { hurt: [[-27, 0, 54, 178]], hit: [] };
  const baseHurt = Array.isArray(existingMove?.boxes?.hurt) && existingMove.boxes.hurt.length
    ? existingMove.boxes.hurt
    : (tplBoxes.hurt || [[-27, 0, 54, 178]]);
  const existingHit = Array.isArray(existingMove?.boxes?.hit) ? existingMove.boxes.hit : [];
  const tplHit = Array.isArray(tplBoxes.hit) ? tplBoxes.hit : [];
  const sourceHit = existingHit.length >= tplHit.length ? existingHit : tplHit;
  const boxes = {
    hurt: baseHurt,
    hit: sourceHit
      .filter(hb => hb.endTick < cycleTicks)
      .map(hb => ({ ...hb, box: hb.box.slice() }))
  };

  // Partial template registration may omit hit windows until more poses are available.
  const useMoveTiming = boxes.hit.length > 0 || tlInfo.isComplete;
  const reachTimeline = useMoveTiming ? timeline : tplJson.timeline;
  const reachPoseId = useMoveTiming ? poseId : tplPose.id;
  const reachExposures = reachTimeline.filter(entry => entry.pose === reachPoseId);
  const activeHitBoxes = (useMoveTiming ? boxes.hit : tplHit).filter(hit => reachExposures.some(entry =>
    entry.tick <= hit.endTick && hit.startTick < entry.tick + entry.duration
  ));
  const diagnostics = computeDiagnostics({
    scaled,
    matted,
    alphaCutoff,
    footTarget,
    spans,
    pivot,
    margin,
    guardMetrics: isGuard01 ? null : guardMetrics,
    scaledStats,
    activeHitBoxes,
    scale,
    poseScale,
    options
  });
  if (options.strict && diagnostics.warnings.length > 0) {
    throw Error(
      `Strict registration quality gate failed for ${fighter}/${move}/${poseId}: ${diagnostics.warnings.join('; ')}`
    );
  }

  const resolvedClip = existingMove?.clip || existingFighter?.clipMap?.[move] || defaultClipName(move);
  const moveMeta = {
    schemaVersion: 1,
    fighter,
    archetype,
    move,
    format: 'png-frames',
    atlasReady: ATLAS_READY,
    clip: resolvedClip,
    pixelsPerUnit: existingMove?.pixelsPerUnit ?? existingFighter?.pixelsPerUnit ?? 1,
    strideLength,
    cycleTicks,
    poses,
    timeline,
    boxes
  };

  // Update fighter.json
  const coveredSet = new Set(existingFighter?.coveredMoves || []);
  coveredSet.add(move);

  const density = Number.isFinite(layout?.density)
    ? layout.density
    : (existingFighter?.density ?? 0.88);
  const fighterStride = options.strideLength ?? existingFighterStride ?? archJson?.strideLength ?? 64;
  const guardMetaForSlots = move === 'guard' ? moveMeta : existingGuardMove;
  const preserveLegacySlots = {};
  if (existingFighter?.preserveLegacySlots && typeof existingFighter.preserveLegacySlots === 'object') {
    for (const [clipKey, slots] of Object.entries(existingFighter.preserveLegacySlots)) {
      if (Array.isArray(slots) && slots.length) {
        preserveLegacySlots[clipKey] = slots.slice();
      }
    }
  }
  if (guardMetaForSlots && layout?.sheets?.guard) {
    const computedGuard = computePreserveLegacySlots(layout, guardMetaForSlots);
    if (computedGuard?.guard?.length) {
      preserveLegacySlots.guard = computedGuard.guard.slice();
    } else {
      delete preserveLegacySlots.guard;
    }
  }
  if (Array.isArray(preserveLegacySlots[resolvedClip])) {
    const occupiedCels = new Set(poses.map((p, idx) => p.celNumber ?? (idx + 1)));
    const remaining = preserveLegacySlots[resolvedClip].filter(slot => !occupiedCels.has(slot));
    if (remaining.length) {
      preserveLegacySlots[resolvedClip] = remaining;
    } else {
      delete preserveLegacySlots[resolvedClip];
    }
  }

  const fighterMeta = {
    schemaVersion: 1,
    id: fighter,
    archetype,
    scale,
    density,
    pixelsPerUnit: existingFighter?.pixelsPerUnit ?? 1,
    strideLength: fighterStride,
    atlasReady: ATLAS_READY,
    coveredMoves: [...coveredSet],
    legacySheets: layout ? 'layout.json' : (existingFighter?.legacySheets ?? null),
    ...(Object.keys(preserveLegacySlots).length ? { preserveLegacySlots } : {}),
    ...(existingFighter?.clipMap ? { clipMap: existingFighter.clipMap } : {}),
    ...(existingFighter?.legacyAlias ? { legacyAlias: existingFighter.legacyAlias } : {})
  };

  const pngBuf = encodePng(outW, outH, padded);
  if (options.dryRun) {
    return {
      pngOutPath,
      moveJsonPath,
      fighterJsonPath,
      pose: newPose,
      moveMeta,
      fighterMeta,
      isComplete: tlInfo.isComplete,
      spans,
      diagnostics,
      pngBuffer: pngBuf
    };
  }

  const skipFullMoveValidation = Boolean(options.batchMode || options.skipFullMoveValidation);
  registration.snapshot([pngOutPath, moveJsonPath, fighterJsonPath]);
  registration.writeFile(pngOutPath, pngBuf);

  // Validate move & fighter before finalizing metadata if complete (or partial if allowed)
  if (!options.allowIncompleteMove || tlInfo.isComplete) {
    validateFighter(fighterMeta, { dir: artDir, filePath: fighterJsonPath, allowPartial: true, expectedId: fighter });
    validateMove(moveMeta, {
      dir: artDir,
      moveDir,
      filePath: moveJsonPath,
      expectedMove: move,
      fighterMeta,
      legacyLayout: layout,
      checkPng: !skipFullMoveValidation
    });
    if (skipFullMoveValidation) {
      const selfPng = decodePng(pngOutPath, { alphaCutoff, requireTransparency: true, requireRgba: true });
      if (selfPng.maxAlpha < alphaCutoff) {
        throw Error(`${pngOutPath} has no visible ink`);
      }
      if (selfPng.w !== outW || selfPng.h !== outH) {
        throw Error(`${pngOutPath} dimensions mismatch: expected ${outW}x${outH}, got ${selfPng.w}x${selfPng.h}`);
      }
    }
  }

  registration.writeFile(moveJsonPath, JSON.stringify(moveMeta, null, 2) + '\n');
  registration.writeFile(fighterJsonPath, JSON.stringify(fighterMeta, null, 2) + '\n');

  if (!options.allowIncompleteMove && !skipFullMoveValidation) {
    validateFighterDir(artDir, { allowPartial: true, expectedId: fighter });
  }

  return {
    pngOutPath,
    moveJsonPath,
    fighterJsonPath,
    pose: newPose,
    moveMeta,
    fighterMeta,
    isComplete: tlInfo.isComplete,
    spans,
    mattedMode: matted.mode,
    diagnostics
  };
}

function printHelp() {
  console.log([
    'Usage: node tools/register-frame.js --fighter <id> --move <move> --pose <pose> --input <file> [options]',
    '',
    'Options:',
    '  --fighter <id>               Fighter ID (e.g. wiz, pep, mag)',
    '  --move <move>                Move name (guard|walk|walk-stop|jump|jab|kick)',
    '  --pose <poseId>              Pose ID within template/move',
    '  --input <path>               Input raw image (PNG/WebP/JPG)',
    '  --template <path>            Explicit template.json path',
    '  --template-pose <poseId>     Explicit pose ID to look up in template.json',
    '  --archetype <name>           Explicit archetype (agile|standard|heavy|quirky)',
    '  --art-dir <dir>              Fighter art directory (default: art/<fighter>)',
    '                               Authoring a new fighter requires this directory and a fighter.json seed',
    '  --guard-source <dir>         Reviewed guard move directory used when production inherits guard',
    '  --templates-dir <dir>        Templates directory (default: art/templates)',
    '  --out <path>                 Explicit PNG path in the move directory',
    '  --target-height <px>         Override guard_01 target height',
    '  --stride-length <n>          Override strideLength for move.json & fighter.json',
    '  --volume-tolerance <frac>    Override standing volume tolerance',
    '  --bg-mode <mode>             Background mode (auto|green|chroma|cyan|white|solid|checkerboard|transparent)',
    '  --alpha-cutoff <0..255>      Alpha cutoff threshold (default: 64)',
    '  --preserve-anchors           Keep existing pose anchors when updating',
    '  --allow-incomplete-move      Allow partial move timelines without full-move validation',
    '  --allow-smear-stretch        Allow upward volume stretch on smear poses',
    '  --batch-mode                 Validate only the registered PNG (skip O(N^2) move PNG re-decode)',
    '  --skip-full-move-validation  Alias for --batch-mode',
    '  --strict                     Fail fast if registration diagnostics exceed quality thresholds',
    '  --max-chroma-leak <n>        Max tolerated chroma leak pixels for diagnostics/--strict (default: 0)',
    '  --max-luma-drift <pct>       Max tolerated luma drift % vs guard_01 (default: 25)',
    '  --max-span-drift <px>        Max tolerated two-foot span delta px (default: 24)',
    '  --check-reach                Include strike-reach ink check in diagnostics/--strict',
    '  --dry-run                    Run matte/scale/alignment without writing files',
    '  -h, --help                   Show this help message'
  ].join('\n'));
}

function parseCli(argv) {
  const args = argv.slice(2);
  const opts = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--fighter') { opts.fighter = requireArg(args, i, a); i++; }
    else if (a === '--move') { opts.move = requireArg(args, i, a); i++; }
    else if (a === '--pose') { opts.pose = requireArg(args, i, a); i++; }
    else if (a === '--input') { opts.input = requireArg(args, i, a); i++; }
    else if (a === '--template') { opts.template = requireArg(args, i, a); i++; }
    else if (a === '--template-pose') { opts.templatePose = requireArg(args, i, a); i++; }
    else if (a === '--archetype') { opts.archetype = requireArg(args, i, a); i++; }
    else if (a === '--art-dir') { opts.artDir = requireArg(args, i, a); i++; }
    else if (a === '--guard-source') { opts.guardSource = requireArg(args, i, a); i++; }
    else if (a === '--templates-dir') { opts.templatesDir = requireArg(args, i, a); i++; }
    else if (a === '--out') { opts.out = requireArg(args, i, a); i++; }
    else if (a === '--target-height') { opts.targetHeight = Number(requireArg(args, i, a)); i++; }
    else if (a === '--stride-length') { opts.strideLength = Number(requireArg(args, i, a)); i++; }
    else if (a === '--volume-tolerance') { opts.volumeTolerance = Number(requireArg(args, i, a)); i++; }
    else if (a === '--bg-mode') { opts.bgMode = requireArg(args, i, a); i++; }
    else if (a === '--alpha-cutoff') { opts.alphaCutoff = Number(requireArg(args, i, a)); i++; }
    else if (a === '--preserve-anchors') opts.preserveAnchors = true;
    else if (a === '--allow-incomplete-move') opts.allowIncompleteMove = true;
    else if (a === '--allow-smear-stretch') opts.allowSmearStretch = true;
    else if (a === '--batch-mode' || a === '--skip-full-move-validation') opts.batchMode = true;
    else if (a === '--strict') opts.strict = true;
    else if (a === '--max-chroma-leak') { opts.maxChromaLeak = Number(requireArg(args, i, a)); i++; }
    else if (a === '--max-luma-drift') { opts.maxLumaDrift = Number(requireArg(args, i, a)); i++; }
    else if (a === '--max-span-drift') { opts.maxSpanDrift = Number(requireArg(args, i, a)); i++; }
    else if (a === '--check-reach') opts.checkReach = true;
    else if (a === '--dry-run') opts.dryRun = true;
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
    const res = registerFrame(opts);
    console.log(`REGISTERED ${opts.fighter}/${opts.move}/${opts.pose} -> ${res.pngOutPath} (${res.pose.width}x${res.pose.height}, pivot=${res.pose.pivot.x},${res.pose.pivot.y})`);
    for (const warning of res.diagnostics?.warnings ?? []) {
      console.warn(`REGISTER WARNING: ${warning}`);
    }
  } catch (err) {
    console.error('REGISTER ERROR: ' + err.message);
    process.exit(1);
  }
}

module.exports = {
  ARCHETYPE_BY_ID,
  loadSimData,
  resolveArchetype,
  decodeRawImage,
  matteBackground,
  trimImage,
  scaleRgba,
  detectSoles,
  estimateAnchors,
  computePreserveLegacySlots,
  resolveRegistrationOutput,
  assertUnsharedPoseOutput,
  registerFrame,
  parseCli
};
