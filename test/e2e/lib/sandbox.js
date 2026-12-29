'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { REPO_ROOT } = require('./harness.js');

function createTempDir(t, prefix = 'ff-e2e-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  if (t && typeof t.after === 'function') {
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  }
  return dir;
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function copyTree(srcPath, destPath) {
  if (!fs.existsSync(srcPath)) return;
  fs.cpSync(srcPath, destPath, { recursive: true });
}

/**
 * Creates an isolated sandbox repo under os.tmpdir() so tools/* and build.js
 * execute against temporary files and NEVER mutate REPO_ROOT.
 */
function cloneRepoSandbox(t, opts = {}) {
  const dir = createTempDir(t, opts.prefix || 'ff-sandbox-');
  const {
    fullSrc = false,
    fighters = [],
    includeTemplates = false,
    includeSchema = true,
    includeDesign = false,
    includeTest = false,
    includeArtifacts = false,
    includeFrames = true
  } = opts;

  copyTree(path.join(REPO_ROOT, 'tools'), path.join(dir, 'tools'));
  copyTree(path.join(REPO_ROOT, 'vendor'), path.join(dir, 'vendor'));
  if (fs.existsSync(path.join(REPO_ROOT, 'build.js'))) {
    fs.copyFileSync(path.join(REPO_ROOT, 'build.js'), path.join(dir, 'build.js'));
  }
  if (fs.existsSync(path.join(REPO_ROOT, 'browser.config.mjs'))) {
    fs.copyFileSync(path.join(REPO_ROOT, 'browser.config.mjs'), path.join(dir, 'browser.config.mjs'));
  }

  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  if (fullSrc) {
    copyTree(path.join(REPO_ROOT, 'src'), path.join(dir, 'src'));
  } else {
    const coreSrc = [
      'page.html', 'sim.js', 'cpu.js', 'cels.js', 'emissions.js', 'stance.js',
      'anim.js', 'font.js', 'fx.js', 'stages.js', 'audio.js', 'net.js',
      'net-room.js', 'touch.js', 'main.js',
      'impact.webp', 'impact-frames.js', 'lineup.webp', 'lineup-frames.js'
    ];
    for (const f of coreSrc) {
      const p = path.join(REPO_ROOT, 'src', f);
      if (fs.existsSync(p)) fs.copyFileSync(p, path.join(dir, 'src', f));
    }
    for (const id of fighters) {
      for (const suffix of ['.js', '-frames.js', '-meta.js', '.webp']) {
        const p = path.join(REPO_ROOT, 'src', `${id}${suffix}`);
        if (fs.existsSync(p)) fs.copyFileSync(p, path.join(dir, 'src', `${id}${suffix}`));
      }
    }
  }

  fs.mkdirSync(path.join(dir, 'art'), { recursive: true });
  if (includeSchema && fs.existsSync(path.join(REPO_ROOT, 'art', 'schema'))) {
    copyTree(path.join(REPO_ROOT, 'art', 'schema'), path.join(dir, 'art', 'schema'));
  }
  if (includeTemplates && fs.existsSync(path.join(REPO_ROOT, 'art', 'templates'))) {
    copyTree(path.join(REPO_ROOT, 'art', 'templates'), path.join(dir, 'art', 'templates'));
  }
  for (const id of fighters) {
    const artDir = path.join(REPO_ROOT, 'art', id);
    if (!fs.existsSync(artDir)) continue;
    if (includeFrames) {
      copyTree(artDir, path.join(dir, 'art', id));
    } else {
      const dstArtDir = path.join(dir, 'art', id);
      fs.mkdirSync(dstArtDir, { recursive: true });
      for (const entry of fs.readdirSync(artDir, { withFileTypes: true })) {
        if (entry.isFile() && (entry.name.endsWith('.webp') || entry.name === 'layout.json')) {
          fs.copyFileSync(path.join(artDir, entry.name), path.join(dstArtDir, entry.name));
        }
      }
    }
  }

  if (includeDesign && fs.existsSync(path.join(REPO_ROOT, 'docs', 'design'))) {
    const srcDesign = path.join(REPO_ROOT, 'docs', 'design');
    const dstDesign = path.join(dir, 'docs', 'design');
    fs.mkdirSync(dstDesign, { recursive: true });
    // docs/design is read-only reference art; per-file symlinks avoid copying 129MB
    // while preventing directory-level writes inside sandbox from mutating REPO_ROOT.
    for (const entry of fs.readdirSync(srcDesign, { withFileTypes: true })) {
      const s = path.join(srcDesign, entry.name);
      const d = path.join(dstDesign, entry.name);
      if (entry.isFile() || entry.isSymbolicLink()) {
        fs.symlinkSync(s, d, 'file');
      } else if (entry.isDirectory()) {
        copyTree(s, d);
      }
    }
  }

  if (includeTest && fs.existsSync(path.join(REPO_ROOT, 'test'))) {
    fs.mkdirSync(path.join(dir, 'test'), { recursive: true });
    for (const f of ['animation.html', 'fighter-render.html', 'motion-check.js', 'footwork-check.js',
      'strike-check.js', 'guard-continuity.js', 'model-continuity.js', 'voices.js']) {
      const p = path.join(REPO_ROOT, 'test', f);
      if (fs.existsSync(p)) fs.copyFileSync(p, path.join(dir, 'test', f));
    }
  }

  if (includeArtifacts && fs.existsSync(path.join(REPO_ROOT, 'artifacts'))) {
    copyTree(path.join(REPO_ROOT, 'artifacts'), path.join(dir, 'artifacts'));
  }

  return dir;
}

// Pure-Node PNG encoder for deterministic synthetic RGBA test fixtures
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width, height, rgbaBuffer) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type 0 (None)
    rgbaBuffer.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const compressed = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function writeRgbaPng(filePath, width, height, pixelFn) {
  const buf = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixelFn(x, y, width, height);
      const idx = (y * width + x) * 4;
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = a;
    }
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, encodeRgbaPng(width, height, buf));
  return filePath;
}

/**
 * Writes a simple transparent-background humanoid figure with a planted foot
 * box at `soleY` centered at `footX`, useful for opaque-box schema/registration tests.
 */
function writeSyntheticFighterPng(filePath, {
  width = 360,
  height = 360,
  footX = 180,
  soleY = 340,
  bodyHeight = 180,
  bgAlpha = 0
} = {}) {
  return writeRgbaPng(filePath, width, height, (x, y) => {
    const headCy = soleY - bodyHeight + 20;
    const dxHead = x - footX;
    const dyHead = y - headCy;
    const inHead = dxHead * dxHead + dyHead * dyHead <= 18 * 18;
    const inTorso = Math.abs(x - footX) <= 18 && y >= headCy + 16 && y <= soleY - 60;
    const inLeg = Math.abs(x - footX) <= 10 && y >= soleY - 60 && y <= soleY;
    const inSole = Math.abs(x - footX) <= 20 && y >= soleY - 8 && y <= soleY;
    if (inHead) return [230, 190, 150, 255];
    if (inTorso) return [40, 110, 220, 255];
    if (inLeg || inSole) return [30, 40, 60, 255];
    return [bgAlpha ? 128 : 0, bgAlpha ? 128 : 0, bgAlpha ? 128 : 0, bgAlpha];
  });
}

module.exports = {
  createTempDir,
  sha256File,
  copyTree,
  cloneRepoSandbox,
  encodeRgbaPng,
  writeRgbaPng,
  writeSyntheticFighterPng
};
