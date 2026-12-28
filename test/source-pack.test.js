const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const zlib = require('node:zlib');

const { encodePng, decodePng, readPng: pngReadPng } = require('../tools/png.js');
const {
  loadSchema,
  validateFighter,
  validateMove,
  validateFighterDir,
  loadValidatedMoves
} = require('../tools/validate-source.js');
const {
  readSheet,
  split,
  createAtlas,
  readPng,
  trimPng,
  poseToSpec,
  resolveClipTiles,
  loadFighterSource,
  assembleLayout,
  pack
} = require('../tools/pack-fighter.js');
const {
  DEFAULT_CACHE_DIR,
  TILE_CACHE_VERSION,
  rasterize,
  prepare,
  tileCacheKey,
  getCachedTile,
  putCachedTile
} = require('../tools/atlas-packer.js');
const { scanFloorSpans } = require('../tools/webp-sheet.js');
const { compileFighterMeta } = require('../tools/compile-meta.js');
const { packLineup } = require('../tools/pack-lineup.js');
const { embed } = require('../tools/fighter-atlas.js');
const { exportFighterToPng, sampleAnchors, sampleMoveFrames } = require('../tools/export-webp-to-png.js');

const ROOT = path.resolve(__dirname, '..');

function makeTempDir(t, prefix = 'ff-m1-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function copyLegacyFighter(t, id) {
  const tmp = makeTempDir(t, `ff-legacy-${id}-`);
  const srcDir = path.join(tmp, 'src');
  const artDir = path.join(tmp, 'art', id);
  fs.mkdirSync(srcDir, { recursive: true });
  fs.mkdirSync(artDir, { recursive: true });
  for (const file of ['sim.js', 'cels.js', 'emissions.js', 'stance.js', `${id}-frames.js`, `${id}.js`]) {
    fs.copyFileSync(path.join(ROOT, 'src', file), path.join(srcDir, file));
  }
  const legacyArt = path.join(ROOT, 'art', id);
  for (const entry of fs.readdirSync(legacyArt, { withFileTypes: true })) {
    if (entry.isFile() && (entry.name.endsWith('.webp') || entry.name === 'layout.json')) {
      fs.copyFileSync(path.join(legacyArt, entry.name), path.join(artDir, entry.name));
    }
  }
  return { tmp, srcDir, artDir };
}

function makeSpritePng(width, height, rect, color = [220, 60, 40, 255]) {
  const pixels = Buffer.alloc(width * height * 4);
  const [rx, ry, rw, rh] = rect;
  for (let y = ry; y < ry + rh; y++) {
    for (let x = rx; x < rx + rw; x++) {
      const i = (y * width + x) * 4;
      pixels[i] = color[0];
      pixels[i + 1] = color[1];
      pixels[i + 2] = color[2];
      pixels[i + 3] = color[3];
    }
  }
  return encodePng(width, height, pixels);
}

function encodeWebpFromRgba(width, height, pixels) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-webp-fixture-'));
  const input = path.join(workDir, 'sprite.pam');
  try {
    const header = `P7\nWIDTH ${width}\nHEIGHT ${height}\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n`;
    fs.writeFileSync(input, header, { flag: 'wx', mode: 0o600 });
    fs.appendFileSync(input, pixels);
    return execFileSync('cwebp', ['-quiet', '-lossless', '-o', '-', '--', input], {
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30_000,
      killSignal: 'SIGKILL',
      maxBuffer: 32 * 1024 * 1024
    });
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

function basePose(id, file, overrides = {}) {
  return {
    id,
    file,
    width: 64,
    height: 64,
    pivot: { x: 32, y: 60 },
    dx: 0,
    lift: 0,
    footPlant: { planted: 'rear', anchorX: -10, anchorY: 0 },
    anchors: {
      head: [4, 48],
      hip: [0, 26],
      butt: [-10, 25],
      vent: [-12, 25, -1, 0]
    },
    smear: false,
    ...overrides
  };
}

function createCoreMoveFixtures(artDir, id, archetype = 'quirky', strideLength = 40) {
  const coveredMoves = ['walk', 'walk-stop', 'guard', 'jump', 'jab', 'kick'];
  const fighter = {
    schemaVersion: 1,
    id,
    archetype,
    scale: 1.4,
    density: 1,
    pixelsPerUnit: 1,
    strideLength,
    atlasReady: ['webp', 'astc', 'ktx2'],
    coveredMoves,
    legacySheets: null
  };
  fs.mkdirSync(artDir, { recursive: true });
  fs.writeFileSync(path.join(artDir, 'fighter.json'), JSON.stringify(fighter, null, 2));

  const writeMove = (moveName, moveData, pngSpecs) => {
    const moveDir = path.join(artDir, 'frames', moveName);
    fs.mkdirSync(moveDir, { recursive: true });
    for (const [file, rect] of pngSpecs) {
      fs.writeFileSync(path.join(moveDir, file), makeSpritePng(64, 64, rect));
    }
    fs.writeFileSync(path.join(moveDir, 'move.json'), JSON.stringify(moveData, null, 2));
  };

  writeMove('guard', {
    schemaVersion: 1,
    fighter: id,
    archetype,
    move: 'guard',
    format: 'png-frames',
    atlasReady: ['webp', 'astc', 'ktx2'],
    strideLength: 0,
    cycleTicks: 4,
    poses: [
      basePose('guard_01', '001.png', {
        footPlant: { planted: 'both', anchorX: -10, anchorY: 0, rearX: -10, leadX: 12 }
      }),
      basePose('guard_02', '002.png', {
        footPlant: { planted: 'rear', anchorX: -14, anchorY: 0 }
      })
    ],
    timeline: [
      { tick: 0, duration: 2, pose: 'guard_01', phase: 'guard', footPlantTick: false, brakeTick: false },
      { tick: 2, duration: 2, pose: 'guard_02', phase: 'guard', footPlantTick: false, brakeTick: false }
    ],
    boxes: { hurt: [[-27, 0, 54, 178]], hit: [] }
  }, [['001.png', [16, 10, 32, 50]], ['002.png', [14, 12, 32, 48]]]);

  writeMove('walk', {
    schemaVersion: 1,
    fighter: id,
    archetype,
    move: 'walk',
    format: 'png-frames',
    atlasReady: ['webp', 'astc', 'ktx2'],
    strideLength,
    cycleTicks: 6,
    poses: [
      basePose('walk_01', '001.png', {
        footPlant: { planted: 'rear', anchorX: -12, anchorY: 0 }
      }),
      basePose('walk_02', '002.png', {
        footPlant: { planted: 'lead', anchorX: 8, anchorY: 0 }
      })
    ],
    timeline: [
      { tick: 0, duration: 3, pose: 'walk_01', phase: 'contact', footPlantTick: true, brakeTick: false, dust: true, distance: 0 },
      { tick: 3, duration: 3, pose: 'walk_02', phase: 'contact', footPlantTick: true, brakeTick: false, dust: true, distance: 20 }
    ],
    boxes: { hurt: [[-27, 0, 54, 178]], hit: [] }
  }, [['001.png', [18, 10, 28, 50]], ['002.png', [20, 10, 28, 50]]]);

  writeMove('walk-stop', {
    schemaVersion: 1,
    fighter: id,
    archetype,
    move: 'walk-stop',
    format: 'png-frames',
    atlasReady: ['webp', 'astc', 'ktx2'],
    strideLength,
    cycleTicks: 4,
    poses: [
      basePose('walk_stop_01', '001.png', {
        footPlant: { planted: 'rear', anchorX: -12, anchorY: 0, rearX: -12, leadX: 16 }
      })
    ],
    timeline: [
      { tick: 0, duration: 4, pose: 'walk_stop_01', phase: 'brake', footPlantTick: false, brakeTick: true, dust: true }
    ],
    boxes: { hurt: [[-27, 0, 54, 178]], hit: [] }
  }, [['001.png', [16, 10, 32, 50]]]);

  writeMove('jump', {
    schemaVersion: 1,
    fighter: id,
    archetype,
    move: 'jump',
    format: 'png-frames',
    atlasReady: ['webp', 'astc', 'ktx2'],
    strideLength: 0,
    cycleTicks: 4,
    poses: [
      basePose('jump_01', '001.png', {
        lift: 14,
        footPlant: { planted: 'none', anchorX: null, anchorY: null }
      })
    ],
    timeline: [
      { tick: 0, duration: 4, pose: 'jump_01', phase: 'apex', footPlantTick: false, brakeTick: false }
    ],
    boxes: { hurt: [[-27, 0, 54, 120]], hit: [] }
  }, [['001.png', [18, 8, 28, 42]]]);

  writeMove('jab', {
    schemaVersion: 1,
    fighter: id,
    archetype,
    move: 'jab',
    format: 'png-frames',
    atlasReady: ['webp', 'astc', 'ktx2'],
    strideLength: 0,
    cycleTicks: 6,
    poses: [
      basePose('jab_01', '001.png'),
      basePose('jab_02_smear', '002.png', { smear: true }),
      basePose('jab_03', '003.png')
    ],
    timeline: [
      { tick: 0, duration: 2, pose: 'jab_01', phase: 'anticipation', footPlantTick: false, brakeTick: false },
      { tick: 2, duration: 1, pose: 'jab_02_smear', phase: 'smear', footPlantTick: false, brakeTick: false },
      { tick: 3, duration: 3, pose: 'jab_03', phase: 'contact', footPlantTick: false, brakeTick: false }
    ],
    boxes: {
      hurt: [[-27, 0, 54, 178]],
      hit: [{ startTick: 2, endTick: 4, box: [14, 112, 72, 32] }]
    }
  }, [['001.png', [16, 10, 30, 50]], ['002.png', [16, 10, 42, 50]], ['003.png', [16, 10, 40, 50]]]);

  writeMove('kick', {
    schemaVersion: 1,
    fighter: id,
    archetype,
    move: 'kick',
    format: 'png-frames',
    atlasReady: ['webp', 'astc', 'ktx2'],
    strideLength: 0,
    cycleTicks: 6,
    poses: [
      basePose('kick_01', '001.png'),
      basePose('kick_02_smear', '002.png', { smear: true }),
      basePose('kick_03', '003.png')
    ],
    timeline: [
      { tick: 0, duration: 2, pose: 'kick_01', phase: 'anticipation', footPlantTick: false, brakeTick: false },
      { tick: 2, duration: 1, pose: 'kick_02_smear', phase: 'smear', footPlantTick: false, brakeTick: false },
      { tick: 3, duration: 3, pose: 'kick_03', phase: 'contact', footPlantTick: false, brakeTick: false }
    ],
    boxes: {
      hurt: [[-27, 0, 54, 178]],
      hit: [{ startTick: 2, endTick: 5, box: [14, 88, 100, 50] }]
    }
  }, [['001.png', [16, 10, 30, 50]], ['002.png', [16, 10, 44, 50]], ['003.png', [16, 10, 40, 50]]]);

  return fighter;
}

test('pure-Node PNG encoder/decoder round-trips RGBA8 uncompressed blocks and rejects opaque or corrupt inputs', () => {
  const w = 16, h = 12;
  const rgba = Buffer.alloc(w * h * 4);
  for (let y = 2; y < 10; y++) {
    for (let x = 3; x < 13; x++) {
      const i = (y * w + x) * 4;
      rgba[i] = (x * 17) & 0xff;
      rgba[i + 1] = (y * 23) & 0xff;
      rgba[i + 2] = 180;
      rgba[i + 3] = 250;
    }
  }
  const pngBuf = encodePng(w, h, rgba);
  const decoded = decodePng(pngBuf);
  assert.equal(decoded.w, w);
  assert.equal(decoded.h, h);
  assert.equal(decoded.colorType, 6);
  assert.equal(decoded.bitDepth, 8);
  assert.deepEqual(decoded.pixels, rgba);
  assert.equal(decoded.visible(0, 0), false);
  assert.equal(decoded.visible(5, 5), true);

  // Verify uncompressed DEFLATE stored block (BTYPE=00 -> byte 2 after zlib header 78 01 is 0x00 or 0x01)
  const idatOffset = pngBuf.indexOf('IDAT');
  const idatLen = pngBuf.readUInt32BE(idatOffset - 4);
  const idatPayload = pngBuf.subarray(idatOffset + 4, idatOffset + 4 + idatLen);
  assert.equal(idatPayload[2] & 0x06, 0x00);

  // Opaque PNG must fail transparency check
  const opaque = Buffer.alloc(8 * 8 * 4, 255);
  assert.throws(() => decodePng(encodePng(8, 8, opaque)), /no clear background/);

  // Corrupt CRC must fail
  const corrupt = Buffer.from(pngBuf);
  corrupt[corrupt.length - 1] ^= 0xff;
  assert.throws(() => decodePng(corrupt), /corrupt CRC/);
});

test('PNG decoder unfilters scanline filters 1-4 (Sub, Up, Average, Paeth)', () => {
  // Construct a 4x4 RGBA8 image encoded using Sub (1), Up (2), Average (3), Paeth (4)
  const w = 4, h = 4, bpp = 4, rowBytes = w * bpp;
  const expected = Buffer.alloc(w * h * bpp);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      expected[i] = 10 + x * 20 + y * 5;
      expected[i + 1] = 40 + x * 10 + y * 15;
      expected[i + 2] = 90 + x * 7;
      expected[i + 3] = x === 0 && y === 0 ? 0 : 220;
    }
  }
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  const raw = Buffer.alloc(h * (1 + rowBytes));
  for (let y = 0; y < h; y++) {
    const ftype = y === 0 ? 1 : y === 1 ? 2 : y === 2 ? 3 : 4;
    raw[y * (1 + rowBytes)] = ftype;
    for (let x = 0; x < rowBytes; x++) {
      const cur = expected[y * rowBytes + x];
      const a = x >= bpp ? expected[y * rowBytes + x - bpp] : 0;
      const b = y > 0 ? expected[(y - 1) * rowBytes + x] : 0;
      const c = y > 0 && x >= bpp ? expected[(y - 1) * rowBytes + x - bpp] : 0;
      const pred = ftype === 1 ? a : ftype === 2 ? b : ftype === 3 ? ((a + b) >> 1) : paeth(a, b, c);
      raw[y * (1 + rowBytes) + 1 + x] = (cur - pred) & 0xff;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const chunk = (t, d) => {
    const b = Buffer.alloc(12 + d.length);
    b.writeUInt32BE(d.length, 0);
    b.write(t, 4, 'ascii');
    d.copy(b, 8);
    b.writeUInt32BE(zlib.crc32(b.subarray(4, 8 + d.length)) >>> 0, 8 + d.length);
    return b;
  };
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ]);
  const decoded = decodePng(png);
  assert.deepEqual(decoded.pixels, expected);
});

test('animation.schema.json and validate-source.js accept valid fixtures and reject schema/binary violations', t => {
  const schema = loadSchema();
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');

  const tmp = makeTempDir(t);
  const artDir = path.join(tmp, 'art', 'wiz');
  const fighter = createCoreMoveFixtures(artDir, 'wiz');
  const res = validateFighterDir(artDir);
  assert.equal(res.moves.size, 6);

  // Missing ktx2 in atlasReady
  assert.throws(() => validateFighter({ ...fighter, atlasReady: ['webp', 'astc'] }), /atlasReady/);

  // Non-contiguous timeline ticks
  const walkPath = path.join(artDir, 'frames', 'walk', 'move.json');
  const walk = JSON.parse(fs.readFileSync(walkPath, 'utf8'));
  const badTicks = structuredClone(walk);
  badTicks.timeline[1].tick = 4;
  assert.throws(() => validateMove(badTicks), /contiguous/);

  // Smear pose missing or smear duration !== 1
  const jabPath = path.join(artDir, 'frames', 'jab', 'move.json');
  const jab = JSON.parse(fs.readFileSync(jabPath, 'utf8'));
  const badSmearDur = structuredClone(jab);
  badSmearDur.timeline[1].duration = 2;
  badSmearDur.cycleTicks = 7;
  badSmearDur.timeline[2].tick = 4;
  assert.throws(() => validateMove(badSmearDur), /duration === 1/);

  const missingSmear = structuredClone(jab);
  missingSmear.poses[1].smear = false;
  missingSmear.timeline[1].phase = 'contact';
  assert.throws(() => validateMove(missingSmear), /smear/);

  // footPlant null anchor when planted !== none
  const badFoot = structuredClone(walk);
  badFoot.poses[0].footPlant = { planted: 'rear', anchorX: null, anchorY: 0 };
  assert.throws(() => validateMove(badFoot), /anchorX and anchorY must be finite/);

  // Missing anchor key
  const badAnchor = structuredClone(walk);
  delete badAnchor.poses[0].anchors.vent;
  assert.throws(() => validateMove(badAnchor), /anchors/);

  // PNG dimension mismatch
  const badDim = structuredClone(walk);
  badDim.poses[0].width = 128;
  assert.throws(() => validateMove(badDim, { moveDir: path.join(artDir, 'frames', 'walk') }), /width mismatch/);

  // Opaque wash PNG
  fs.writeFileSync(path.join(artDir, 'frames', 'walk', '001.png'), makeSpritePng(64, 64, [0, 0, 64, 64]));
  assert.throws(() => validateFighterDir(artDir), /no clear background/);
});

test('pack-fighter compiles hybrid PNG+JSON and legacy WebP with preserveLegacySlots, legacyAlias, deterministic anchor dx, and SHA-256 embed', t => {
  const tmp = makeTempDir(t);
  const artDir = path.join(tmp, 'art', 'wiz');
  const outDir = path.join(tmp, 'src');
  createCoreMoveFixtures(artDir, 'wiz', 'quirky', 40);

  // Add legacy layout.json with 9-slot guard (slot 9 victory) and fire sheet
  const fighter = JSON.parse(fs.readFileSync(path.join(artDir, 'fighter.json'), 'utf8'));
  fighter.legacySheets = 'layout.json';
  fighter.preserveLegacySlots = { guard: [9] };
  fighter.legacyAlias = { guard: 'legacyGuard' };
  fs.writeFileSync(path.join(artDir, 'fighter.json'), JSON.stringify(fighter, null, 2));

  // Build 3x3 guard.webp (slot 1..6 and 9 populated) + 1x1 fire.webp
  const guardSheet = Buffer.alloc((3 * 64) * (3 * 64) * 4);
  for (let slot = 0; slot < 9; slot++) {
    if (slot === 6 || slot === 7) continue;
    const col = slot % 3, row = Math.floor(slot / 3);
    for (let y = row * 64 + 8; y < row * 64 + 58; y++) {
      for (let x = col * 64 + 14; x < col * 64 + 50; x++) {
        const i = (y * (3 * 64) + x) * 4;
        guardSheet[i] = 40; guardSheet[i + 1] = 180; guardSheet[i + 2] = 220; guardSheet[i + 3] = 255;
      }
    }
  }
  fs.writeFileSync(path.join(artDir, 'guard.webp'), encodeWebpFromRgba(192, 192, guardSheet));

  const fireSheet = Buffer.alloc(64 * 64 * 4);
  for (let y = 10; y < 50; y++) {
    for (let x = 10; x < 54; x++) {
      const i = (y * 64 + x) * 4;
      fireSheet[i] = 255; fireSheet[i + 1] = 120; fireSheet[i + 2] = 20; fireSheet[i + 3] = 255;
    }
  }
  fs.writeFileSync(path.join(artDir, 'fire.webp'), encodeWebpFromRgba(64, 64, fireSheet));

  const layout = {
    density: 1,
    sheets: {
      guard: {
        columns: 3,
        cels: [[50, 18], [50, 18], [50, 18], [50, 18], [50, 18], [50, 18], null, null, [50, 18]]
      },
      fire: {
        columns: 1,
        cels: [[40, 22]]
      }
    }
  };
  fs.writeFileSync(path.join(artDir, 'layout.json'), JSON.stringify(layout, null, 2));

  const cacheDir = path.join(tmp, 'cache');
  const packed = pack('wiz', { rootDir: tmp, artDir, outDir, cacheDir });
  const framesCode1 = fs.readFileSync(path.join(outDir, 'wiz-frames.js'), 'utf8');
  const webp1 = fs.readFileSync(path.join(outDir, 'wiz.webp'));

  // Determinism check: second pack is byte-identical
  pack('wiz', { rootDir: tmp, artDir, outDir, cacheDir });
  const framesCode2 = fs.readFileSync(path.join(outDir, 'wiz-frames.js'), 'utf8');
  assert.equal(framesCode2, framesCode1);
  assert.deepEqual(fs.readFileSync(path.join(outDir, 'wiz.webp')), webp1);

  // Evaluate generated script in vm and verify FF.wizFrames & FF.wizMeta
  const ctx = vm.createContext({ FF: {} });
  vm.runInContext(framesCode1, ctx);
  assert.equal(ctx.FF.wizFrames.density, 1);
  assert.equal(ctx.FF.wizFrames.guard.length, 9);
  assert.ok(Array.isArray(ctx.FF.wizFrames.guard[0]));
  assert.equal(ctx.FF.wizFrames.guard[6], null);
  assert.ok(Array.isArray(ctx.FF.wizFrames.guard[8]), 'preserveLegacySlots keeps slot 9');
  assert.equal(ctx.FF.wizFrames.legacyGuard.length, 9);
  assert.equal(ctx.FF.wizFrames.fire.length, 1);
  assert.ok(Array.isArray(ctx.FF.wizFrames.walkStop));

  // Verify deterministic anchor-to-dx registration
  const meta = ctx.FF.wizMeta;
  assert.equal(meta.guardAnchors.rearX, -10);
  assert.equal(meta.guardAnchors.leadX, 12);
  // guard_02 has anchorX=-14, so dx = G_rear - anchorX = -10 - (-14) = 4
  assert.equal(meta.moves.guard.poses[1].dx, 4);
  // walk Phase 1 (anchorX=-12, planted rear): regDist = -10 - (-12) = 2
  assert.equal(meta.moves.walk.timeline[0].regDist, 2);
  // walk Phase 2 (anchorX=8, planted lead, stride=40): regDist = (12 + 40) - 8 = 44
  assert.equal(meta.moves.walk.timeline[1].regDist, 44);
  // walkStop compiled registration
  assert.equal(meta.moves['walk-stop'].walkStop[0].street, 2);
  assert.equal(meta.moves['walk-stop'].walkStop[0].planted, -4);
  assert.equal(meta.moves.kick.kickPlantBase.cel, 1);

  // Verify 2-file SHA-256 embed contract and mutation detection
  assert.match(embed(outDir, 'wiz'), /FF\.wizFrames\.src/);
  fs.writeFileSync(
    path.join(outDir, 'wiz-frames.js'),
    framesCode1.replace('"strideLength":40', '"strideLength":41')
  );
  assert.throws(() => embed(outDir, 'wiz'), /Mismatched atlas/);

  // Verify resolveClipTiles reads PNG for guard, WebP for fire, and reverse-lookups legacyAlias
  assert.equal(resolveClipTiles(artDir, 'guard').source, 'png');
  assert.equal(resolveClipTiles(artDir, 'fire').source, 'webp');
  const aliasedTiles = resolveClipTiles(artDir, 'legacyGuard');
  assert.equal(aliasedTiles.source, 'webp');
  assert.equal(aliasedTiles.tiles.length, 9);
  assert.ok(aliasedTiles.tiles[8]);

  // Verify PNG-only packing (without layout.json) works cleanly
  fs.unlinkSync(path.join(artDir, 'layout.json'));
  fighter.legacySheets = null;
  delete fighter.preserveLegacySlots;
  delete fighter.legacyAlias;
  fs.writeFileSync(path.join(artDir, 'fighter.json'), JSON.stringify(fighter, null, 2));
  const pngOnly = pack('wiz', { rootDir: tmp, artDir, outDir, cacheDir });
  assert.ok(pngOnly.meta.moves.walk);
});

test('pack-fighter --atlas-manifest --atlas-png --block-align emits ASTC/KTX2 metadata and lossless RGBA PNG aligned with src/<id>.webp', t => {
  const tmp = makeTempDir(t);
  const artDir = path.join(tmp, 'art', 'wiz');
  const outDir = path.join(tmp, 'src');
  const cacheDir = path.join(tmp, 'cache');
  const manifestDir = path.join(tmp, 'artifacts', 'atlas', 'wiz');
  createCoreMoveFixtures(artDir, 'wiz');

  pack('wiz', { rootDir: tmp, artDir, outDir, cacheDir });
  const baselineWebp = fs.readFileSync(path.join(outDir, 'wiz.webp'));
  const baselineFrames = fs.readFileSync(path.join(outDir, 'wiz-frames.js'), 'utf8');

  // Default blockAlign=1 leaves src/<id>.webp and src/<id>-frames.js byte-identical.
  pack('wiz', {
    rootDir: tmp,
    artDir,
    outDir,
    cacheDir,
    atlasManifest: manifestDir,
    atlasPng: true
  });
  assert.deepEqual(fs.readFileSync(path.join(outDir, 'wiz.webp')), baselineWebp);
  assert.equal(fs.readFileSync(path.join(outDir, 'wiz-frames.js'), 'utf8'), baselineFrames);

  const res = pack('wiz', {
    rootDir: tmp,
    artDir,
    outDir,
    cacheDir,
    atlasManifest: manifestDir,
    atlasPng: true,
    blockAlign: 8
  });

  const alignedFrames = fs.readFileSync(path.join(outDir, 'wiz-frames.js'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(manifestDir, 'wiz.atlas.json'), 'utf8'));
  assert.equal(manifest.atlas.colorSpace, 'srgb');
  assert.equal(manifest.atlas.alphaMode, 'straight');
  assert.equal(manifest.atlas.uvOrigin, 'top-left');
  assert.equal(manifest.atlas.width % 8, 0);
  assert.equal(manifest.atlas.height % 8, 0);
  assert.ok(manifest.atlas.blockAlign.astcCompatible.includes(8));
  assert.equal(alignedFrames.split('\n')[0], '// Generation ' + manifest.generation);

  const decodedWebp = readSheet(path.join(outDir, 'wiz.webp'));
  assert.equal(decodedWebp.w, manifest.atlas.width);
  assert.equal(decodedWebp.h, manifest.atlas.height);

  const decodedAtlas = decodePng(path.join(manifestDir, 'wiz.atlas.png'));
  assert.equal(decodedAtlas.w, manifest.atlas.width);
  assert.equal(decodedAtlas.h, manifest.atlas.height);

  const walkFrame0 = res.manifest.clips.walk[0];
  const [px, py, pw, ph] = walkFrame0.pixelRect;
  const [u0, v0, u1, v1] = walkFrame0.uvRect;
  assert.ok(u0 >= 0 && u0 < u1 && u1 <= 1);
  assert.ok(v0 >= 0 && v0 < v1 && v1 <= 1);
  assert.ok(Math.abs((u1 - u0) * manifest.atlas.width - pw) < 1e-6);
  assert.ok(Math.abs((v1 - v0) * manifest.atlas.height - ph) < 1e-6);
  assert.deepEqual(walkFrame0.contentRect, [px + 2, py + 2, pw - 4, ph - 4]);
});

test('pack-fighter enforces atlas pixel budget for PNG sources before rasterizing', t => {
  const tmp = makeTempDir(t);
  const pngPath = path.join(tmp, 'cel.png');
  fs.writeFileSync(pngPath, makeSpritePng(16, 16, [2, 2, 10, 10]));
  const image = decodePng(pngPath);
  const cell = { top: 0, end: 16, left: () => 0, right: () => 16, x0: 2, y0: 2, width: 10, height: 10 };
  const atlas = createAtlas(1);
  atlas.add(image, cell, [10, 5]);
  const unreadable = { get pixels() { assert.fail('rasterized an over-budget tile'); } };
  assert.throws(() => atlas.add(unreadable, cell, [4092, 0]), /pixel budget/);
});

test('validateFighterDir supports --allow-partial for incremental move authoring', t => {
  const tmp = makeTempDir(t);
  const artDir = path.join(tmp, 'art', 'wiz');
  const fighter = {
    schemaVersion: 1,
    id: 'wiz',
    archetype: 'quirky',
    scale: 1.39,
    density: 0.88,
    strideLength: 40,
    atlasReady: ['webp', 'astc', 'ktx2'],
    coveredMoves: ['guard'],
    legacySheets: 'layout.json'
  };
  fs.mkdirSync(path.join(artDir, 'frames', 'guard'), { recursive: true });
  fs.writeFileSync(path.join(artDir, 'fighter.json'), JSON.stringify(fighter, null, 2));
  fs.writeFileSync(path.join(artDir, 'frames', 'guard', '001.png'), makeSpritePng(64, 64, [16, 10, 32, 50]));
  fs.writeFileSync(path.join(artDir, 'frames', 'guard', 'move.json'), JSON.stringify({
    schemaVersion: 1,
    fighter: 'wiz',
    archetype: 'quirky',
    move: 'guard',
    format: 'png-frames',
    atlasReady: ['webp', 'astc', 'ktx2'],
    strideLength: 0,
    cycleTicks: 4,
    poses: [basePose('guard_01', '001.png', { footPlant: { planted: 'both', anchorX: -10, anchorY: 0, rearX: -10, leadX: 12 } })],
    timeline: [{ tick: 0, duration: 4, pose: 'guard_01', phase: 'guard', footPlantTick: false, brakeTick: false }],
    boxes: { hurt: [[-27, 0, 54, 178]], hit: [] }
  }, null, 2));

  assert.throws(() => validateFighterDir(artDir, { allowPartial: false }), /missing required core move/);
  const partial = validateFighterDir(artDir, { allowPartial: true });
  assert.equal(partial.moves.size, 1);
});

test('export-webp-to-png exports legacy wiz WebP sheets losslessly and repacks equivalent frames', t => {
  const { tmp, srcDir, artDir } = copyLegacyFighter(t, 'wiz');

  // Pack legacy layout.json baseline in sandbox before exporting PNG+JSON
  const cacheDir = path.join(tmp, 'cache');
  pack('wiz', { rootDir: tmp, artDir, outDir: srcDir, cacheDir });
  const origCtx = vm.createContext({ FF: {} });
  vm.runInContext(fs.readFileSync(path.join(srcDir, 'wiz-frames.js'), 'utf8'), origCtx);

  const exported = exportFighterToPng('wiz', {
    rootDir: tmp,
    moves: ['guard', 'walk', 'walk-stop', 'jump', 'jab', 'kick']
  });
  assert.equal(exported.exportedMoves.length, 6);

  // Every exported move + PNG validates cleanly
  const validated = validateFighterDir(artDir);
  assert.equal(validated.moves.size, 6);

  // The smear seed has its own PNG and cel slot. The original contact drawing
  // remains available on every active tick after the artist inks the seed.
  for (const strike of ['jab', 'kick']) {
    const move = validated.moves.get(strike);
    const byId = new Map(move.poses.map(p => [p.id, p]));
    const smearEntries = move.timeline.filter(e => e.phase === 'smear');
    const contactEntries = move.timeline.filter(e => e.phase === 'contact');
    const [{ startTick, endTick }] = move.boxes.hit;
    assert.deepEqual(smearEntries.map(e => [e.tick, e.duration]), [[startTick - 1, 1]], strike);
    const smear = byId.get(smearEntries[0].pose);
    assert.equal(smear.smear, true);
    assert.match(smear.file, /_smear\.png$/);
    assert.equal(contactEntries[0].tick, startTick, strike);
    assert.equal(contactEntries.at(-1).tick + contactEntries.at(-1).duration - 1, endTick, strike);
    for (const e of contactEntries) {
      const contact = byId.get(e.pose);
      assert.equal(contact.smear, false);
      assert.notEqual(contact.celNumber, smear.celNumber);
      assert.notEqual(contact.file, smear.file);
    }
  }

  // Verify PNG is uncompressed RGBA8
  const guardPng = decodePng(path.join(artDir, 'frames', 'guard', '001.png'));
  assert.equal(guardPng.colorType, 6);
  assert.equal(guardPng.bitDepth, 8);

  // Repack from exported PNG+JSON + remaining legacy WebP sheets and check guard[0] dimensions & pivot match
  pack('wiz', { rootDir: tmp, artDir, outDir: srcDir, cacheDir });
  const repackedCtx = vm.createContext({ FF: {} });
  vm.runInContext(fs.readFileSync(path.join(srcDir, 'wiz-frames.js'), 'utf8'), repackedCtx);

  const origGuard0 = origCtx.FF.wizFrames.guard[0];
  const repackedGuard0 = repackedCtx.FF.wizFrames.guard[0];
  assert.equal(repackedGuard0[2], origGuard0[2]); // w = 188
  assert.equal(repackedGuard0[3], origGuard0[3]); // h = 278
  assert.ok(Math.abs(repackedGuard0[4] - origGuard0[4]) <= 0.1);
  assert.ok(Math.abs(repackedGuard0[5] - origGuard0[5]) <= 0.1);
  assert.ok(Array.isArray(repackedCtx.FF.wizFrames.guard[8]), 'slot 9 victory preserved');
});

test('build.js embeds optional -meta.js between -frames.js and <id>.js without warning when missing', t => {
  const buildCode = fs.readFileSync(path.join(ROOT, 'build.js'), 'utf8');
  assert.match(buildCode, /id \+ '-frames\.js', id \+ '-meta\.js', id \+ '\.js'/);
  assert.match(buildCode, /!file\.endsWith\('-meta\.js'\)/);

  // Verify ordering on a sandboxed build.js run with a standalone src/rex-meta.js
  const tmp = makeTempDir(t);
  fs.cpSync(path.join(ROOT, 'src'), path.join(tmp, 'src'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'tools'), path.join(tmp, 'tools'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'vendor'), path.join(tmp, 'vendor'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'build.js'), path.join(tmp, 'build.js'));
  const metadataScript = 'FF.rexMeta = { ...(FF.rexMeta || { schemaVersion: 1 }), marker: "sandbox" };';
  fs.writeFileSync(path.join(tmp, 'src', 'rex-meta.js'), metadataScript + '\n');

  const stdout = execFileSync(process.execPath, [path.join(tmp, 'build.js')], { cwd: tmp, encoding: 'utf8' });
  assert.ok(stdout.includes('artifact.html'));
  const html = fs.readFileSync(path.join(tmp, 'index.html'), 'utf8');
  const metaPos = html.indexOf(metadataScript);
  const framesPos = html.indexOf('FF.rexFrames = {');
  const controllerPos = html.indexOf('// Rex Stone.');
  assert.ok(framesPos > 0 && metaPos > framesPos && controllerPos > metaPos);
  assert.deepEqual(fs.readFileSync(path.join(tmp, 'index.html')), fs.readFileSync(path.join(tmp, 'dist', 'fart-fighters.html')));
});

test('pack-fighter --block-align 6 aligns atlas width to lcm(8, 6)=24 and height to 6 with ASTC 6x6 compatibility', t => {
  const tmp = makeTempDir(t);
  const artDir = path.join(tmp, 'art', 'wiz');
  const outDir = path.join(tmp, 'src');
  const cacheDir = path.join(tmp, 'cache');
  const manifestDir = path.join(tmp, 'artifacts', 'atlas', 'wiz');
  createCoreMoveFixtures(artDir, 'wiz');

  const res = pack('wiz', {
    rootDir: tmp,
    artDir,
    outDir,
    cacheDir,
    atlasManifest: manifestDir,
    atlasPng: true,
    blockAlign: 6
  });

  const manifest = res.manifest;
  assert.equal(manifest.atlas.width % 6, 0);
  assert.equal(manifest.atlas.height % 6, 0);
  assert.equal(manifest.atlas.blockAlign.x, 24);
  assert.equal(manifest.atlas.blockAlign.y, 6);
  assert.equal(manifest.atlas.blockAlign.requested, 6);
  assert.ok(manifest.atlas.blockAlign.astcCompatible.includes(6));

  const decodedWebp = readSheet(path.join(outDir, 'wiz.webp'));
  assert.equal(decodedWebp.w, manifest.atlas.width);
  assert.equal(decodedWebp.h, manifest.atlas.height);
  assert.equal(fs.readFileSync(path.join(outDir, 'wiz-frames.js'), 'utf8').split('\n')[0], '// Generation ' + manifest.generation);

  const decodedAtlas = decodePng(path.join(manifestDir, 'wiz.atlas.png'));
  assert.equal(decodedAtlas.w, manifest.atlas.width);
  assert.equal(decodedAtlas.h, manifest.atlas.height);
});

test('atlas encoding cleans its private PAM when cwebp fails', t => {
  const tmp = makeTempDir(t, 'ff-atlas-failure-');
  fs.writeFileSync(path.join(tmp, 'cwebp'), `#!/bin/sh
for input do :; done
test -f "$input" || exit 17
IFS= read -r magic < "$input"
test "$magic" = P7 || exit 18
exit 23
`, { mode: 0o700 });

  const script = `
    const assert = require('node:assert/strict');
    const { assembleLayout } = require('./tools/atlas-packer.js');
    const frame = { w: 8, h: 8, rect: [0, 0, 8, 8, 4, 4], data: Buffer.alloc(8 * 8 * 4) };
    assert.throws(() => assembleLayout([frame]), { status: 23 });
  `;
  const result = spawnSync(process.execPath, ['-e', script], {
    cwd: ROOT,
    env: { ...process.env, TMPDIR: tmp, PATH: tmp + path.delimiter + process.env.PATH },
    encoding: 'utf8',
    timeout: 5000
  });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.deepEqual(fs.readdirSync(tmp), ['cwebp']);
});

test('atlas layout fits 6x6 alignment by choosing a wider shelf when the narrowest layout exceeds the padded height limit', () => {
  const tiles = () => [127, 255].map(value => ({
    w: 8,
    h: 2045,
    rect: [0, 0, 8, 2045, 4, 2043],
    data: Buffer.alloc(8 * 2045 * 4, value)
  }));

  const ordinary = assembleLayout(tiles(), { encodeWebp: false });
  assert.deepEqual([ordinary.width, ordinary.height], [8, 4094]);

  const aligned = assembleLayout(tiles(), { blockAlign: 6, encodeWebp: false });
  assert.deepEqual([aligned.width, aligned.height], [24, 2052]);
  assert.deepEqual(aligned.frames.map(frame => frame.rect.slice(0, 2)), [[0, 0], [10, 0]]);
  assert.equal(aligned.rgba[3], 127);
  assert.equal(aligned.rgba[8 * 4 + 3], 0);
  assert.equal(aligned.rgba[10 * 4 + 3], 255);
});

test('validate-source rejects negative atDistance when distance is valid and ignores layout.json when legacySheets is null', t => {
  const tmp = makeTempDir(t);
  const artDir = path.join(tmp, 'art', 'wiz');
  const fighter = createCoreMoveFixtures(artDir, 'wiz');

  // Write a mismatched layout.json alongside legacySheets: null; validator must ignore it.
  fs.writeFileSync(path.join(artDir, 'layout.json'), JSON.stringify({ density: 99, sheets: {} }));
  const validated = validateFighter(fighter, { dir: artDir, allowPartial: false });
  assert.equal(validated.density, 1);

  // When both distance (valid) and atDistance (negative) are present, atDistance must be rejected.
  const walk = JSON.parse(fs.readFileSync(path.join(artDir, 'frames', 'walk', 'move.json'), 'utf8'));
  walk.timeline[0].atDistance = -1;
  assert.throws(() => validateMove(walk), /atDistance/);
});

test('pack-fighter propagates flip into compiled poses and walkStop, handles initial planted=none in walk, and rejects legacyAlias collisions', t => {
  const tmp = makeTempDir(t);
  const artDir = path.join(tmp, 'art', 'wiz');
  const outDir = path.join(tmp, 'src');
  createCoreMoveFixtures(artDir, 'wiz', 'quirky', 40);

  // Update walk so entry 0 has planted='none' and entry 1 has planted='lead' (should resolve plantWorldX=gLead=12, regDist=12-8=4)
  const walkPath = path.join(artDir, 'frames', 'walk', 'move.json');
  const walk = JSON.parse(fs.readFileSync(walkPath, 'utf8'));
  walk.poses[0].footPlant = { planted: 'none', anchorX: null, anchorY: null };
  fs.writeFileSync(walkPath, JSON.stringify(walk, null, 2));

  // Update walk-stop pose with flip: true
  const stopPath = path.join(artDir, 'frames', 'walk-stop', 'move.json');
  const walkStop = JSON.parse(fs.readFileSync(stopPath, 'utf8'));
  walkStop.poses[0].flip = true;
  fs.writeFileSync(stopPath, JSON.stringify(walkStop, null, 2));

  const cacheDir = path.join(tmp, 'cache');
  const packed = pack('wiz', { rootDir: tmp, artDir, outDir, cacheDir });
  assert.equal(packed.meta.moves.walk.timeline[1].regDist, 4);
  assert.equal(packed.meta.moves['walk-stop'].poses[0].flip, true);
  assert.equal(packed.meta.moves['walk-stop'].poses[0].dx, -22); // gRear(-10) - (-1 * -12) = -22
  assert.equal(packed.meta.moves['walk-stop'].walkStop[0].flip, true);
  assert.equal(packed.meta.moves['walk-stop'].walkStop[0].rearX, 12);
  assert.equal(packed.meta.moves['walk-stop'].walkStop[0].leadX, -16);
  assert.equal(packed.meta.moves['walk-stop'].walkStop[0].street, -22);
  assert.equal(packed.meta.moves['walk-stop'].walkStop[0].planted, 28);

  // Configure legacyAlias collision targeting an existing clip ('walk')
  const guardSheet = Buffer.alloc(64 * 64 * 4);
  for (let y = 10; y < 50; y++) {
    for (let x = 16; x < 48; x++) {
      const i = (y * 64 + x) * 4;
      guardSheet[i] = 40; guardSheet[i + 1] = 180; guardSheet[i + 2] = 220; guardSheet[i + 3] = 255;
    }
  }
  fs.writeFileSync(path.join(artDir, 'guard.webp'), encodeWebpFromRgba(64, 64, guardSheet));
  fs.writeFileSync(path.join(artDir, 'layout.json'), JSON.stringify({
    density: 1,
    sheets: { guard: { columns: 1, cels: [[40, 16]] } }
  }));
  const fighter = JSON.parse(fs.readFileSync(path.join(artDir, 'fighter.json'), 'utf8'));
  fighter.legacySheets = 'layout.json';
  fighter.legacyAlias = { guard: 'walk' };
  fs.writeFileSync(path.join(artDir, 'fighter.json'), JSON.stringify(fighter, null, 2));

  assert.throws(() => pack('wiz', { rootDir: tmp, artDir, outDir, cacheDir }), /collides with an existing clip/);
});

test('export-webp-to-png preserves slot equivalence, jump duration, and stride length across wiz, hip, and Orig-5 rex without 4096x4096 overflow', t => {
  for (const id of ['wiz', 'hip', 'rex']) {
    const { tmp, srcDir, artDir } = copyLegacyFighter(t, id);
    const cacheDir = path.join(tmp, 'cache');

    // Pack legacy layout.json baseline before exporting PNG+JSON
    pack(id, { rootDir: tmp, artDir, outDir: srcDir, cacheDir });
    const origCtx = vm.createContext({ FF: {} });
    vm.runInContext(fs.readFileSync(path.join(srcDir, `${id}-frames.js`), 'utf8'), origCtx);

    const exported = exportFighterToPng(id, { rootDir: tmp });
    assert.equal(exported.exportedMoves.length, 6, `${id} should export 6 moves`);
    if (id === 'rex') {
      assert.equal(exported.fighterMeta.strideLength, 87);
    }

    const validated = validateFighterDir(artDir);
    const jumpMove = validated.moves.get('jump');
    assert.ok(jumpMove.cycleTicks < 80, `${id} jump.cycleTicks (${jumpMove.cycleTicks}) must be < 80`);
    assert.ok(jumpMove.poses.length >= 3, `${id} jump must capture >= 3 poses`);

    const packed = pack(id, { rootDir: tmp, artDir, outDir: srcDir, cacheDir });
    const repackedCtx = vm.createContext({ FF: {} });
    vm.runInContext(fs.readFileSync(path.join(srcDir, `${id}-frames.js`), 'utf8'), repackedCtx);

    const origFrames = origCtx.FF[`${id}Frames`];
    const repackedFrames = repackedCtx.FF[`${id}Frames`];
    const layout = JSON.parse(fs.readFileSync(path.join(ROOT, 'art', id, 'layout.json'), 'utf8'));
    const clipsToCheck = id === 'rex' ? Object.keys(layout.sheets) : ['guard', 'kick'];

    if (id === 'rex') {
      const { guard, jab, jump } = packed.meta.moves;
      const sharedCel = { clip: 'idle', number: 1 };
      assert.deepEqual(guard.poses.find(pose => pose.id === 'guard_01').controllerCel, sharedCel);
      assert.deepEqual(jab.poses.find(pose => pose.id === 'jab_01').controllerCel, sharedCel);
      const tuck = jump.poses.find(pose => pose.id === 'jump_05');
      assert.deepEqual(tuck.controllerCel, { clip: 'tuck', number: 2 });
      assert.equal(tuck.cel, 10);
      assert.equal(jab.poses.find(pose => pose.smear).controllerCel, undefined);
      assert.equal(jump.clip, 'source_jump');
      assert.equal(repackedFrames.jump[9], undefined);
      assert.ok(Array.isArray(repackedFrames[jump.clip][tuck.cel - 1]));
      const sourceTuck = resolveClipTiles(artDir, jump.clip, new Set([tuck.cel - 1]));
      assert.equal(sourceTuck.tiles[tuck.cel - 1].pose.id, tuck.id);
      assert.equal(resolveClipTiles(artDir, 'jump', new Set([0])).source, 'webp');
    }

    for (const clip of clipsToCheck) {
      const origArr = origFrames[clip];
      const repArr = repackedFrames[clip];
      assert.ok(Array.isArray(repArr), `${id}.${clip} missing after repack`);
      assert.ok(repArr.length >= origArr.length, `${id}.${clip} length shrank`);
      for (let i = 0; i < origArr.length; i++) {
        if (origArr[i] === null) {
          assert.equal(repArr[i], null, `${id}.${clip}[${i}] expected null`);
        } else {
          assert.ok(Array.isArray(repArr[i]), `${id}.${clip}[${i}] expected rect array`);
          assert.equal(repArr[i][2], origArr[i][2], `${id}.${clip}[${i}] width mismatch`);
          assert.equal(repArr[i][3], origArr[i][3], `${id}.${clip}[${i}] height mismatch`);
          assert.ok(Math.abs(repArr[i][4] - origArr[i][4]) <= 0.1, `${id}.${clip}[${i}] px mismatch`);
          assert.ok(Math.abs(repArr[i][5] - origArr[i][5]) <= 0.1, `${id}.${clip}[${i}] py mismatch`);
        }
      }
    }
  }
});

test('PNG fast-path decode is bit-exact across all 5 filter types (0-4) for RGBA8 and RGB8 and reuses cache in readPng', t => {
  const buildFilteredPng = (w, h, colorType, filters, srcBytes) => {
    const bpp = colorType === 6 ? 4 : 3;
    const rowBytes = w * bpp;
    const paeth = (a, b, c) => {
      const p = a + b - c;
      const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    };
    const raw = Buffer.alloc(h * (1 + rowBytes));
    for (let y = 0; y < h; y++) {
      const ftype = filters[y];
      raw[y * (1 + rowBytes)] = ftype;
      for (let x = 0; x < rowBytes; x++) {
        const cur = srcBytes[y * rowBytes + x];
        const a = x >= bpp ? srcBytes[y * rowBytes + x - bpp] : 0;
        const b = y > 0 ? srcBytes[(y - 1) * rowBytes + x] : 0;
        const c = y > 0 && x >= bpp ? srcBytes[(y - 1) * rowBytes + x - bpp] : 0;
        const pred = ftype === 0 ? 0 : ftype === 1 ? a : ftype === 2 ? b : ftype === 3 ? ((a + b) >> 1) : paeth(a, b, c);
        raw[y * (1 + rowBytes) + 1 + x] = (cur - pred) & 0xff;
      }
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8; ihdr[9] = colorType;
    const chunk = (type, data) => {
      const out = Buffer.alloc(12 + data.length);
      out.writeUInt32BE(data.length, 0);
      out.write(type, 4, 'ascii');
      data.copy(out, 8);
      out.writeUInt32BE(zlib.crc32(out.subarray(4, 8 + data.length)) >>> 0, 8 + data.length);
      return out;
    };
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', zlib.deflateSync(raw)),
      chunk('IEND', Buffer.alloc(0))
    ]);
  };

  // Exercise every filter type on both y=0 and y>0 scanlines for RGBA8
  const w = 6, h = 5;
  const rgba = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      rgba[i] = (x * 41 + y * 29 + 7) & 0xff;
      rgba[i + 1] = (x * 13 + y * 53 + 19) & 0xff;
      rgba[i + 2] = (x * 73 + y * 11 + 3) & 0xff;
      rgba[i + 3] = (x === 0 && y === 0) ? 0 : (x === 5 && y === 4) ? 255 : 180;
    }
  }
  for (const firstFilter of [0, 1, 2, 3, 4]) {
    const filters = [firstFilter, (firstFilter + 1) % 5, (firstFilter + 2) % 5, (firstFilter + 3) % 5, (firstFilter + 4) % 5];
    const decoded = decodePng(buildFilteredPng(w, h, 6, filters, rgba));
    assert.deepEqual(decoded.pixels, rgba, `RGBA8 mismatch for filters ${filters.join(',')}`);
    assert.equal(decoded.minAlpha, 0);
    assert.equal(decoded.maxAlpha, 255);
  }

  // Exercise RGB8 (colorType=2) across all 5 filter types
  const rgb = Buffer.alloc(w * h * 3);
  const expectedRgbaFromRgb = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const si = (y * w + x) * 3;
      const di = (y * w + x) * 4;
      rgb[si] = expectedRgbaFromRgb[di] = (x * 37 + y * 17) & 0xff;
      rgb[si + 1] = expectedRgbaFromRgb[di + 1] = (x * 19 + y * 43) & 0xff;
      rgb[si + 2] = expectedRgbaFromRgb[di + 2] = (x * 61 + y * 7) & 0xff;
      expectedRgbaFromRgb[di + 3] = 255;
    }
  }
  const rgbDecoded = decodePng(buildFilteredPng(w, h, 2, [0, 1, 2, 3, 4], rgb), { requireTransparency: false });
  assert.deepEqual(rgbDecoded.pixels, expectedRgbaFromRgb);

  // readPng caches decoded pixels and still enforces expectedWidth/expectedHeight on cache hit
  const tmp = makeTempDir(t, 'ff-png-cache-');
  const pngPath = path.join(tmp, 'frame.png');
  fs.writeFileSync(pngPath, makeSpritePng(16, 12, [2, 2, 8, 8]));
  const cache = new Map();
  const first = pngReadPng(pngPath, { cache, expectedWidth: 16, expectedHeight: 12 });
  assert.equal(cache.size, 1);
  // Overwrite file on disk with garbage; cache hit must return cached buffer without re-reading disk
  fs.writeFileSync(pngPath, 'CORRUPT');
  const second = pngReadPng(pngPath, { cache, expectedWidth: 16, expectedHeight: 12 });
  assert.equal(second.pixels, first.pixels);
  assert.throws(() => pngReadPng(pngPath, { cache, expectedWidth: 32 }), /width mismatch/);
});

test('hoisted rasterize() is bit-exact against reference premultiplied box filter with stepped seam bounds', () => {
  const w = 24, h = 20;
  const pixels = Buffer.alloc(w * h * 4);
  for (let y = 2; y < 18; y++) {
    for (let x = 3; x < 21; x++) {
      const i = (y * w + x) * 4;
      // Include transparent gaps, faint alpha noise, and antialiased edges
      const isGap = (x === 10 && y > 6) || (y === 9 && x < 8);
      pixels[i] = (x * 11 + y * 7) & 0xff;
      pixels[i + 1] = (x * 5 + y * 13) & 0xff;
      pixels[i + 2] = (x * 3 + y * 19) & 0xff;
      pixels[i + 3] = isGap ? 0 : (x === 3 || x === 20) ? 40 : 235;
    }
  }
  const image = { w, h, pixels, alphaCutoff: 64, visible: (x, y) => pixels[(y * w + x) * 4 + 3] >= 64 };
  const cell = {
    top: 1,
    end: 19,
    left: y => (y < 10 ? 3 : 5),
    right: y => (y < 10 ? 21 : 19),
    x0: 3,
    y0: 2,
    width: 18,
    height: 16
  };
  const tile = prepare(cell, [11.3, 4.7], 0.91, false);
  const actual = rasterize(image, cell, tile.scale, tile.w, tile.h);

  // Independent unhoisted reference implementation
  const ref = Buffer.alloc(tile.w * tile.h * 4);
  const pad = 2;
  for (let v = 0; v < tile.h; v++) {
    for (let u = 0; u < tile.w; u++) {
      const x0 = cell.x0 + (u - pad) / tile.scale, x1 = x0 + 1 / tile.scale;
      const y0 = cell.y0 + (v - pad) / tile.scale, y1 = y0 + 1 / tile.scale;
      let r = 0, g = 0, b = 0, a = 0;
      for (let y = Math.max(cell.top, Math.floor(y0)); y < Math.min(cell.end, y1); y++) {
        const dy = Math.min(y + 1, y1) - Math.max(y, y0);
        for (let x = Math.max(cell.left(y), Math.floor(x0)); x < Math.min(cell.right(y), x1); x++) {
          const i = (y * image.w + x) * 4;
          const weight = (Math.min(x + 1, x1) - Math.max(x, x0)) * dy * pixels[i + 3];
          a += weight;
          r += weight * pixels[i]; g += weight * pixels[i + 1]; b += weight * pixels[i + 2];
        }
      }
      const alpha = Math.round((a * tile.scale * tile.scale - 17) * 255 / 222);
      if (alpha <= 0) continue;
      const j = (v * tile.w + u) * 4;
      ref[j] = Math.round(r / a);
      ref[j + 1] = Math.round(g / a);
      ref[j + 2] = Math.round(b / a);
      ref[j + 3] = Math.min(alpha, 255);
    }
  }
  assert.deepEqual(actual, ref);
});

test('pack() tile cache hits on unchanged sources, bypasses on noCache, and invalidates when source pixels change', t => {
  const tmp = makeTempDir(t, 'ff-tile-cache-');
  const artDir = path.join(tmp, 'art', 'wiz');
  const outDir = path.join(tmp, 'src');
  const cacheDir = path.join(tmp, 'cache');
  createCoreMoveFixtures(artDir, 'wiz');

  // Cold pack populates cache (identical frames across moves share a content-addressed key)
  const cold = pack('wiz', { rootDir: tmp, artDir, outDir, cacheDir, quiet: true });
  const totalSlots = cold.stats.cacheHits + cold.stats.cacheMisses;
  assert.ok(cold.stats.cacheMisses > 0);
  const coldWebp = fs.readFileSync(path.join(outDir, 'wiz.webp'));
  const coldFrames = fs.readFileSync(path.join(outDir, 'wiz-frames.js'), 'utf8');

  // Warm pack reuses every cached tile with byte-identical output
  const warm = pack('wiz', { rootDir: tmp, artDir, outDir, cacheDir, quiet: true });
  assert.equal(warm.stats.cacheMisses, 0);
  assert.equal(warm.stats.cacheHits, totalSlots);
  assert.deepEqual(fs.readFileSync(path.join(outDir, 'wiz.webp')), coldWebp);
  assert.equal(fs.readFileSync(path.join(outDir, 'wiz-frames.js'), 'utf8'), coldFrames);

  // noCache bypasses tile cache while remaining byte-identical
  const bypassed = pack('wiz', { rootDir: tmp, artDir, outDir, cacheDir, noCache: true, quiet: true });
  assert.equal(bypassed.stats.cacheHits, 0);
  assert.equal(bypassed.stats.cacheMisses, totalSlots);
  assert.deepEqual(fs.readFileSync(path.join(outDir, 'wiz.webp')), coldWebp);

  // Modifying one PNG invalidates only that tile
  fs.writeFileSync(path.join(artDir, 'frames', 'guard', '001.png'), makeSpritePng(64, 64, [16, 10, 32, 50], [20, 200, 90, 255]));
  const updated = pack('wiz', { rootDir: tmp, artDir, outDir, cacheDir, quiet: true });
  assert.equal(updated.stats.cacheMisses, 1);
  assert.equal(updated.stats.cacheHits, totalSlots - 1);
  assert.notEqual(fs.readFileSync(path.join(outDir, 'wiz-frames.js'), 'utf8'), coldFrames);
});

test('legacy sheet matte floor clears the washed margin while retaining the ink, fringe, and unrelated cache entries', t => {
  const rootDir = makeTempDir(t);
  const artDir = path.join(rootDir, 'art', 'wiz');
  const outDir = path.join(rootDir, 'src');
  const cacheDir = path.join(rootDir, 'cache');
  fs.mkdirSync(artDir, { recursive: true });
  const pixels = Buffer.alloc(24 * 24 * 4);
  const put = (x, y, rgba) => pixels.set(rgba, (y * 24 + x) * 4);
  for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) put(x, y, [180, 160, 150, 26]);
  for (const start of [6, 13]) {
    for (let y = start; y < start + 5; y++) for (let x = start; x < start + 5; x++) put(x, y, [90, 130, 50, 255]);
  }
  put(13, 8, [160, 100, 90, 48]);
  fs.writeFileSync(path.join(artDir, 'hook.webp'), encodeWebpFromRgba(24, 24, pixels));
  put(6, 6, [95, 120, 55, 255]);
  fs.writeFileSync(path.join(artDir, 'control.webp'), encodeWebpFromRgba(24, 24, pixels));
  const layout = { density: 1, sheets: { hook: { columns: 1, cels: [[12, 6]] }, control: { columns: 1, cels: [[12, 6]] } } };
  const opts = { rootDir, outDir, cacheDir, atlasManifest: outDir, atlasPng: true, quiet: true };
  function packLayout() {
    fs.writeFileSync(path.join(artDir, 'layout.json'), JSON.stringify(layout));
    const result = pack('wiz', opts);
    const atlas = decodePng(path.join(outDir, 'wiz.atlas.png'));
    const sample = (clip, x, y) => {
      const [left, top] = result.manifest.clips[clip][0].pixelRect;
      const i = ((top + y) * atlas.w + left + x) * 4;
      return [...atlas.pixels.subarray(i, i + 4)];
    };
    return { result, sample };
  }
  const original = packLayout();
  assert.deepEqual(original.sample('hook', 10, 4), [180, 160, 150, 10]);

  layout.sheets.hook.matteFloor = 63;
  const cleaned = packLayout();
  assert.equal(cleaned.result.stats.cacheHits, 1);
  assert.equal(cleaned.result.stats.cacheMisses, 1);
  assert.deepEqual(cleaned.result.clips, original.result.clips);
  assert.deepEqual(cleaned.sample('hook', 10, 4), [0, 0, 0, 0]);
  assert.deepEqual(cleaned.sample('hook', 9, 4), [160, 100, 90, 36]);
  assert.deepEqual(cleaned.sample('hook', 4, 4), [90, 130, 50, 255]);
  assert.deepEqual(cleaned.sample('control', 10, 4), original.sample('control', 10, 4));
  const source = resolveClipTiles(artDir, 'hook').tiles[0].image;
  assert.equal(source.pixels[(8 * source.w + 14) * 4 + 3], 0);
  assert.equal(source.pixels[(8 * source.w + 13) * 4 + 3], 48);

  const warm = pack('wiz', opts);
  assert.equal(warm.stats.cacheHits, 2);
  assert.equal(warm.manifest.generation, cleaned.result.manifest.generation);
  assert.equal(pack('wiz', { ...opts, noCache: true }).manifest.generation, warm.manifest.generation);

  layout.sheets.hook.matteFloor = 64;
  assert.throws(packLayout, /hook: Invalid matteFloor/);
});

test('validate-source collectAll gathers multiple errors with actionable hints and enforces schema-derived semantic rules', t => {
  const tmp = makeTempDir(t, 'ff-val-sem-');
  const artDir = path.join(tmp, 'art', 'wiz');
  createCoreMoveFixtures(artDir, 'wiz');

  // 1. Multiple errors collected in one pass with actionable hints (unexpected key, tick delta, register-frame hint)
  const walkDir = path.join(artDir, 'frames', 'walk');
  const walk = JSON.parse(fs.readFileSync(path.join(walkDir, 'move.json'), 'utf8'));
  const multiErr = structuredClone(walk);
  multiErr.extraBogusKey = true;
  multiErr.cycleTicks = 10; // sum is 6 -> delta -4
  multiErr.poses[0].width = 128; // PNG is 64
  multiErr.poses[0].pivot = { x: 200, y: 60 }; // out of bounds -> warning
  multiErr.boxes.hurt = [{ startTick: 0, endTick: 10, box: [-27, 0, 54, 178] }]; // endTick >= cycleTicks
  multiErr.timeline[0].distance = 25;
  multiErr.timeline[1].distance = 20; // non-monotonic

  const report = validateMove(multiErr, { moveDir: walkDir, collectAll: true });
  assert.equal(report.valid, false);
  const codes = new Set(report.errors.map(e => e.code));
  assert.ok(codes.has('UNEXPECTED_PROPERTY'));
  assert.ok(codes.has('TIMELINE_DURATION_MISMATCH'));
  assert.ok(codes.has('PNG_WIDTH_MISMATCH'));
  assert.ok(codes.has('HURT_BOX_OUT_OF_RANGE'));
  assert.ok(codes.has('WALK_DISTANCE_NON_MONOTONIC'));
  assert.ok(report.errors.find(e => e.code === 'UNEXPECTED_PROPERTY').hint.includes('Allowed keys:'));
  assert.ok(report.errors.find(e => e.code === 'TIMELINE_DURATION_MISMATCH').hint.includes('4 tick(s)'));
  const widthHint = report.errors.find(e => e.code === 'PNG_WIDTH_MISMATCH').hint;
  assert.match(widthHint, /register-frame\.js --fighter wiz --move walk --pose walk_01 --input /);
  assert.ok(report.warnings.some(w => w.code === 'PIVOT_OUT_OF_BOUNDS'));

  // 2. Walk distance >= strideLength rejected
  const walkOutOfRange = structuredClone(walk);
  walkOutOfRange.timeline[1].distance = 40; // strideLength is 40
  assert.throws(() => validateMove(walkOutOfRange, { moveDir: walkDir }), /strideLength/);

  // 3. Strike smear ordering: smear > hit end is fatal; smear > first contact is warning by default and error in strict mode
  const jabDir = path.join(artDir, 'frames', 'jab');
  const jab = JSON.parse(fs.readFileSync(path.join(jabDir, 'move.json'), 'utf8'));
  const smearAfterHit = structuredClone(jab);
  smearAfterHit.boxes.hit = [{ startTick: 0, endTick: 1, box: [14, 112, 72, 32] }];
  assert.throws(() => validateMove(smearAfterHit, { moveDir: jabDir }), /active hit end/);

  const smearAfterContact = structuredClone(jab);
  smearAfterContact.timeline[0].phase = 'contact';
  const warnRes = validateMove(smearAfterContact, { moveDir: jabDir, collectAll: true });
  assert.equal(warnRes.valid, true);
  assert.ok(warnRes.warnings.some(w => w.code === 'STRIKE_SMEAR_AFTER_CONTACT'));
  assert.throws(() => validateMove(smearAfterContact, { moveDir: jabDir, strict: true }), /first contact tick/);

  // 4. Orphan pose warning by default, error under strict
  const orphanMove = structuredClone(jab);
  orphanMove.poses.push(basePose('jab_orphan', '003.png'));
  const orphanRes = validateMove(orphanMove, { moveDir: jabDir, collectAll: true });
  assert.equal(orphanRes.valid, true);
  assert.ok(orphanRes.warnings.some(w => w.code === 'ORPHAN_POSE'));
  assert.throws(() => validateMove(orphanMove, { moveDir: jabDir, strict: true }), /never referenced/);

  // 5. Bidirectional coveredMoves <-> frames/* check and --check-sim mismatch
  const simRes = validateFighterDir(artDir, { collectAll: true, checkSim: true, rootDir: ROOT });
  assert.equal(simRes.valid, false);
  assert.ok(simRes.errors.some(e => e.code === 'SIM_DURATION_MISMATCH'));

  const fighterPath = path.join(artDir, 'fighter.json');
  const fighter = JSON.parse(fs.readFileSync(fighterPath, 'utf8'));
  fighter.coveredMoves = fighter.coveredMoves.filter(m => m !== 'kick');
  fs.writeFileSync(fighterPath, JSON.stringify(fighter, null, 2));
  const unlistedRes = validateFighterDir(artDir, { allowPartial: true, collectAll: true });
  assert.equal(unlistedRes.valid, false);
  assert.ok(unlistedRes.errors.some(e => e.code === 'UNLISTED_FRAME_MOVE'));

  // 6. CLI --json outputs structured JSON on real repo fighter
  const cliJson = JSON.parse(execFileSync(process.execPath, [path.join(ROOT, 'tools', 'validate-source.js'), 'mag', '--json'], { encoding: 'utf8' }));
  assert.equal(cliJson.ok, true);
  assert.equal(cliJson.fighters[0].id, 'mag');
  assert.ok(Array.isArray(cliJson.fighters[0].warnings));
});

test('controller bindings require unique signed selections and complete regular poses within each move', t => {
  const artDir = path.join(makeTempDir(t), 'wiz');
  const fighter = createCoreMoveFixtures(artDir, 'wiz');
  const movePath = path.join(artDir, 'frames', 'jab', 'move.json');
  const move = JSON.parse(fs.readFileSync(movePath, 'utf8'));
  const binding = { clip: 'strike', number: 1 };
  move.poses[0].controllerCel = binding;
  move.poses[2].controllerCel = binding;
  move.poses[2].flip = true;
  const legacyLayout = { sheets: { strike: { columns: 3, cels: [[40, 16], null, [42, 20]] } } };

  const cases = [
    ['DUPLICATE_CONTROLLER_CEL', poses => { delete poses[2].flip; }],
    ['MISSING_CONTROLLER_CEL', poses => { delete poses[2].controllerCel; }],
    ['SMEAR_CONTROLLER_CEL', poses => { poses[1].controllerCel = { clip: 'strike', number: 3 }; }],
    ['INVALID_CONTROLLER_CEL_NUMBER', poses => { poses[2].controllerCel = { clip: 'strike', number: '1' }; }]
  ];
  assert.doesNotThrow(() => validateMove(move, { legacyLayout }));
  for (const [code, mutate] of cases) {
    const invalid = structuredClone(move);
    mutate(invalid.poses);
    const result = validateMove(invalid, { collectAll: true, legacyLayout });
    assert.deepEqual(result.errors.map(error => error.code), [code], code);
  }

  move.poses[2].controllerCel = { clip: 'strike', number: 2 };
  fs.writeFileSync(movePath, JSON.stringify(move));
  const layoutPath = path.join(artDir, 'layout.json');
  fs.writeFileSync(layoutPath, JSON.stringify(legacyLayout));
  fs.writeFileSync(path.join(artDir, 'fighter.json'), JSON.stringify({ ...fighter, legacySheets: 'layout.json' }));
  const outDir = path.join(artDir, 'packed');
  assert.throws(() => pack('wiz', { artDir, outDir }), { code: 'UNKNOWN_CONTROLLER_CEL' });

  move.poses[2].controllerCel = binding;
  fs.writeFileSync(movePath, JSON.stringify(move));
  legacyLayout.sheets.source_jab = { columns: 1, cels: [[40, 16]] };
  fs.writeFileSync(layoutPath, JSON.stringify(legacyLayout));
  assert.throws(() => pack('wiz', { artDir, outDir }), /controller-bound move "jab" conflicts with clip "source_jab"/i);
  assert.equal(fs.existsSync(outDir), false);
});

test('resolveClipTiles selectedSlots decodes only requested PNGs and skips legacy WebP sheets when preserved slots are unrequested', t => {
  const tmp = makeTempDir(t, 'ff-slots-');
  const artDir = path.join(tmp, 'art', 'wiz');
  createCoreMoveFixtures(artDir, 'wiz');

  // Configure preserveLegacySlots on guard[9] WITHOUT writing guard.webp on disk.
  // If resolveClipTiles tries to open guard.webp when only slot 0 is requested, it will fail.
  const fighterPath = path.join(artDir, 'fighter.json');
  const fighter = JSON.parse(fs.readFileSync(fighterPath, 'utf8'));
  fighter.legacySheets = 'layout.json';
  fighter.preserveLegacySlots = { guard: [9] };
  fs.writeFileSync(fighterPath, JSON.stringify(fighter, null, 2));
  fs.writeFileSync(path.join(artDir, 'layout.json'), JSON.stringify({
    density: 1,
    sheets: {
      guard: { columns: 3, cels: [[50, 18], [50, 18], null, null, null, null, null, null, [50, 18]] }
    }
  }));

  // Corrupt unselected PNG (002.png, slot 1) to prove it is never decoded when only slot 0 is selected
  fs.writeFileSync(path.join(artDir, 'frames', 'guard', '002.png'), Buffer.from('UNTOUCHED_CORRUPT'));

  const res = resolveClipTiles(artDir, 'guard', new Set([0]));
  assert.equal(res.source, 'png');
  assert.ok(res.tiles[0]);
  assert.equal(res.tiles[1], undefined);
  assert.equal(res.tiles[8], undefined);
});

test('decomposed packing modules expose expected public APIs', () => {
  for (const fn of [readSheet, split, createAtlas, readPng, trimPng, poseToSpec, resolveClipTiles, loadFighterSource, assembleLayout, pack]) {
    assert.equal(typeof fn, 'function');
  }
  assert.equal(typeof scanFloorSpans, 'function');
  assert.equal(typeof compileFighterMeta, 'function');
  assert.equal(typeof loadValidatedMoves, 'function');
  assert.equal(typeof packLineup, 'function');
  assert.equal(typeof tileCacheKey, 'function');
  assert.equal(typeof getCachedTile, 'function');
});

test('PNG decoder rejects oversized IHDR dimensions/byte budgets and oversized zlib inflate payloads', () => {
  const makeRawPng = (w, h, idatPayload) => {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    const chunk = (type, data) => {
      const out = Buffer.alloc(12 + data.length);
      out.writeUInt32BE(data.length, 0);
      out.write(type, 4, 'ascii');
      data.copy(out, 8);
      out.writeUInt32BE(zlib.crc32(out.subarray(4, 8 + data.length)) >>> 0, 8 + data.length);
      return out;
    };
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', idatPayload),
      chunk('IEND', Buffer.alloc(0))
    ]);
  };

  const tinyIdat = zlib.deflateSync(Buffer.alloc(5));
  assert.throws(() => decodePng(makeRawPng(20000, 1, tinyIdat)), /maximum PNG dimensions or byte budget/);
  assert.throws(() => decodePng(makeRawPng(8192, 8192, tinyIdat)), /maximum PNG dimensions or byte budget/);

  const bombIdat = zlib.deflateSync(Buffer.alloc(4096));
  assert.throws(() => decodePng(makeRawPng(1, 1, bombIdat)), (err) => err.code === 'ERR_BUFFER_TOO_LARGE' || /maxOutputLength|length/i.test(err.message));
});

test('export-webp-to-png handles flipped anchors, splits flip transitions, and merges metadata on partial --moves --force', t => {
  // 1. Flipped anchor sampling inverts stance.js point() and buttDir without double-flipping.
  for (const face of [1, -1]) {
    const f = { x: 400, y: 500, f: face };
    const p = { number: -3, dx: 12, lift: 6 };
    const sign = -1;
    const expectedHead = [8, 140];
    const expectedHip = [-4, 80];
    const expectedButt = [-16, 75];
    const actor = {
      head: { x: f.x + face * (p.dx + sign * expectedHead[0]), y: f.y - p.lift - expectedHead[1] },
      hip: { x: f.x + face * (p.dx + sign * expectedHip[0]), y: f.y - p.lift - expectedHip[1] },
      butt: { x: f.x + face * (p.dx + sign * expectedButt[0]), y: f.y - p.lift - expectedButt[1] },
      buttDir: { x: face * -1, y: 0.25 }
    };
    const anchors = sampleAnchors(actor, f, p);
    assert.deepEqual(anchors.head, expectedHead);
    assert.deepEqual(anchors.hip, expectedHip);
    assert.deepEqual(anchors.butt, expectedButt);
    assert.deepEqual(anchors.vent, [-16, 75, 1, 0.25]);
  }

  // 2. Consecutive ticks with identical clip & celNum but opposite flip sign produce separate runs.
  const ctrl = {
    FF: { sim: { GY: 500, GRAV: 0.9, M: { jab2: { dur: 2, hit: [] } } } },
    ch: 0,
    fighterSim: { walk: 4, jv: 18 },
    design: { steps: [[40]] },
    artist: {
      advance(actor, f) {
        actor.pose = { clip: 'basics', number: f.t === 0 ? 2 : -2, dx: 0, lift: 0 };
        actor.head = { x: f.x, y: f.y - 100 };
        actor.hip = { x: f.x, y: f.y - 60 };
        actor.butt = { x: f.x, y: f.y - 50 };
        actor.buttDir = { x: -1, y: 0 };
      }
    }
  };
  const sampled = sampleMoveFrames('jab2', ctrl);
  assert.equal(sampled.runs.length, 2);
  assert.equal(sampled.runs[0].flip, false);
  assert.equal(sampled.runs[0].duration, 1);
  assert.equal(sampled.runs[1].flip, true);
  assert.equal(sampled.runs[1].duration, 1);

  // 3. Partial --moves --force preserves previously exported coveredMoves and preserveLegacySlots.
  const { tmp, artDir } = copyLegacyFighter(t, 'wiz');
  const fighterPath = path.join(artDir, 'fighter.json');

  const first = exportFighterToPng('wiz', { rootDir: tmp, moves: ['guard', 'jab'] });
  assert.deepEqual(first.fighterMeta.coveredMoves, ['guard', 'jab']);
  assert.ok(Array.isArray(first.fighterMeta.preserveLegacySlots?.guard));
  const preservedGuard = first.fighterMeta.preserveLegacySlots.guard.slice();
  fs.writeFileSync(fighterPath, JSON.stringify({ ...first.fighterMeta, strideLength: 39 }));

  const second = exportFighterToPng('wiz', { rootDir: tmp, moves: ['kick'], force: true });
  assert.deepEqual(second.fighterMeta.coveredMoves, ['guard', 'jab', 'kick']);
  assert.deepEqual(second.fighterMeta.preserveLegacySlots?.guard, preservedGuard);
  assert.equal(second.fighterMeta.strideLength, 39);

  exportFighterToPng('wiz', { rootDir: tmp, moves: ['walk-stop'], force: true });
  const { fighterMeta: diskManifest, moves } = validateFighterDir(artDir, { allowPartial: true });
  assert.deepEqual(diskManifest.coveredMoves, ['guard', 'jab', 'kick', 'walk-stop']);
  assert.deepEqual(diskManifest.preserveLegacySlots?.guard, preservedGuard);
  assert.equal(diskManifest.strideLength, 40);
  assert.equal(moves.get('walk-stop').strideLength, 40);
});

test('export-webp-to-png rejects missing flag values and an empty move list on the CLI', t => {
  const { tmp, artDir } = copyLegacyFighter(t, 'wiz');
  fs.cpSync(path.join(ROOT, 'tools'), path.join(tmp, 'tools'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'art', 'schema'), path.join(tmp, 'art', 'schema'), { recursive: true });
  const script = path.join(tmp, 'tools', 'export-webp-to-png.js');
  for (const [args, message] of [
    [['--archetype', '--force'], /--archetype requires/],
    [['--moves', '--force'], /--moves requires/],
    [['--moves', ','], /--moves requires/]
  ]) {
    const result = spawnSync(process.execPath, [script, 'wiz', ...args], { encoding: 'utf8' });
    assert.equal(result.status, 1, args.join(' '));
    assert.match(result.stderr, message);
    assert.equal(fs.existsSync(path.join(artDir, 'frames')), false);
  }
});

test('export-webp-to-png validates the requested archetype and every move before creating frames', t => {
  const { tmp, artDir } = copyLegacyFighter(t, 'wiz');
  for (const [options, message] of [
    [{ archetype: 'unknown', moves: ['guard'] }, /Invalid.*archetype/],
    [{ moves: ['guard', '../unknown'] }, /Invalid.*move/]
  ]) {
    assert.throws(() => exportFighterToPng('wiz', { rootDir: tmp, ...options }), message);
    assert.equal(fs.existsSync(path.join(artDir, 'frames')), false);
  }
});

test('export-webp-to-png checks existing fighter and later move files before creating frames', async t => {
  for (const existing of ['fighter.json', 'frames/jab/move.json']) {
    await t.test(existing, t => {
      const { tmp, artDir } = copyLegacyFighter(t, 'wiz');
      const existingPath = path.join(artDir, existing);
      fs.mkdirSync(path.dirname(existingPath), { recursive: true });
      fs.writeFileSync(existingPath, '{}');
      assert.throws(() => exportFighterToPng('wiz', { rootDir: tmp, moves: ['guard', 'jab'] }), /already exists.*--force/);
      assert.equal(fs.existsSync(path.join(artDir, 'frames', 'guard')), false);
      assert.equal(fs.readFileSync(existingPath, 'utf8'), '{}');
    });
  }
});

test('export-webp-to-png rejects partial exports that would invalidate untouched move metadata', t => {
  const { tmp, artDir } = copyLegacyFighter(t, 'wiz');
  exportFighterToPng('wiz', { rootDir: tmp, moves: ['walk-stop'] });
  for (const file of ['fighter.json', 'frames/walk-stop/move.json']) {
    const dest = path.join(artDir, file);
    const meta = JSON.parse(fs.readFileSync(dest, 'utf8'));
    fs.writeFileSync(dest, JSON.stringify({ ...meta, strideLength: 39 }));
  }

  assert.throws(() => exportFighterToPng('wiz', { rootDir: tmp, moves: ['walk'], force: true }), /include.*walk-stop/i);
  assert.equal(fs.existsSync(path.join(artDir, 'frames', 'walk')), false);
  assert.throws(
    () => exportFighterToPng('wiz', { rootDir: tmp, moves: ['guard'], archetype: 'agile', force: true }),
    /include.*walk-stop.*archetype/i
  );
  assert.equal(fs.existsSync(path.join(artDir, 'frames', 'guard')), false);
  const { fighterMeta, moves } = validateFighterDir(artDir, { allowPartial: true });
  assert.equal(fighterMeta.strideLength, 39);
  assert.equal(moves.get('walk-stop').strideLength, 39);
});

test('cached aliases preserve their own edge pixels when the first drawing changes or moves later', t => {
  const cacheDir = path.join(makeTempDir(t), 'cache');
  const drawing = (key, red, edgeAlpha) => {
    const pixels = Buffer.alloc(3 * 3 * 4);
    pixels.set([red, 60, 90, edgeAlpha], 3 * 4);
    pixels.set([red, 60, 90, 255], 4 * 4);
    const image = decodePng(encodePng(3, 3, pixels));
    return { key, image, cell: trimPng(image, key) };
  };
  const original = drawing('original', 120, 0);
  const alias = drawing('alias', 120, 48);
  const edited = drawing('edited', 180, 0);

  const render = (drawings, useCache) => {
    const atlas = createAtlas(1, { dedupe: true });
    for (const { key, image, cell } of drawings) {
      const cached = useCache && getCachedTile(key, cacheDir, { dedupe: true });
      if (cached) atlas.addCached(cached);
      else atlas.add(image, cell, [1, 0], false, useCache ? { key, cacheDir } : null);
    }
    return atlas.encodeWithLayout({ encodeWebp: false });
  };

  const shared = [original, alias];
  const uncachedShared = render(shared, false);
  assert.equal(uncachedShared.frames.length, 1);
  assert.deepEqual(render(shared, true).rgba, uncachedShared.rgba, 'cold original order');
  assert.deepEqual(render(shared, true).rgba, uncachedShared.rgba, 'warm original order');

  const split = [edited, alias];
  const uncachedSplit = render(split, false);
  assert.equal(uncachedSplit.frames.length, 2);
  assert.deepEqual(render(split, true).rgba, uncachedSplit.rgba, 'warm original alias after edit');

  const reversed = [alias, original];
  const uncachedReversed = render(reversed, false);
  assert.notDeepEqual(uncachedReversed.rgba, uncachedShared.rgba, 'the two sources have different edge pixels');
  assert.deepEqual(render(reversed, true).rgba, uncachedReversed.rgba, 'warm changed order');
});

test('atlas-packer disk tile cache enforces UID-scoped dir, symlink checks, dedupe key, metadata bounds, and .tmp cleanup', t => {
  if (typeof process.getuid === 'function') {
    assert.ok(DEFAULT_CACHE_DIR.endsWith('ff-pack-cache-' + process.getuid()));
  }

  const tmp = makeTempDir(t, 'ff-cache-sec-');
  const cacheDir = path.join(tmp, 'cache');

  // dedupe flag produces distinct cache keys; dedupe=true rejects entries missing dedupeKey.
  const keyNoDedupe = tileCacheKey({ sourceFileHash: 'abc', spec: [10, 5], density: 1, dedupe: false });
  const keyDedupe = tileCacheKey({ sourceFileHash: 'abc', spec: [10, 5], density: 1, dedupe: true });
  assert.notEqual(keyNoDedupe, keyDedupe);

  const validData = Buffer.alloc(4 * 4 * 4, 200);
  const wrote = putCachedTile(keyNoDedupe, {
    cell: { x0: 0, y0: 0, width: 2, height: 2 },
    originalSize: [4, 4],
    w: 4,
    h: 4,
    px: 2,
    py: 4,
    scale: 1,
    dedupeKey: null,
    data: validData
  }, cacheDir);
  assert.equal(wrote, true);
  assert.equal(fs.statSync(cacheDir).mode & 0o777, 0o700);
  assert.ok(getCachedTile(keyNoDedupe, cacheDir, { dedupe: false }));
  assert.equal(getCachedTile(keyNoDedupe, cacheDir, { dedupe: true }), null);

  // Symlinked cacheDir is skipped on both read and write.
  const realTarget = path.join(tmp, 'real-target');
  fs.mkdirSync(realTarget);
  const symCache = path.join(tmp, 'sym-cache');
  fs.symlinkSync(realTarget, symCache);
  assert.equal(putCachedTile(keyDedupe, {
    cell: { x0: 0, y0: 0, width: 2, height: 2 },
    originalSize: [4, 4],
    w: 4,
    h: 4,
    px: 2,
    py: 4,
    scale: 1,
    dedupeKey: 'dk1',
    data: validData
  }, symCache), false);
  assert.deepEqual(fs.readdirSync(realTarget), []);
  assert.equal(getCachedTile(keyNoDedupe, symCache), null);

  // Tampered metadata bounds (w/h out of range, non-finite px/py, non-positive scale) are rejected.
  const writeRawTile = (key, metaObj, dataBuf) => {
    const shard = path.join(cacheDir, key.slice(0, 2));
    fs.mkdirSync(shard, { recursive: true, mode: 0o700 });
    const meta = Buffer.from(JSON.stringify(metaObj), 'utf8');
    const header = Buffer.alloc(12);
    Buffer.from('FFTC', 'ascii').copy(header, 0);
    header.writeUInt32BE(TILE_CACHE_VERSION, 4);
    header.writeUInt32BE(meta.length, 8);
    fs.writeFileSync(path.join(shard, key + '.tile'), Buffer.concat([header, meta, dataBuf]));
  };
  const badCases = [
    [{ w: 0, h: 4, px: 1, py: 1, scale: 1 }, Buffer.alloc(0)],
    [{ w: 4097, h: 1, px: 1, py: 1, scale: 1 }, Buffer.alloc(4097 * 4)],
    [{ w: 2, h: 2, px: null, py: 1, scale: 1 }, Buffer.alloc(16)],
    [{ w: 2, h: 2, px: 1, py: 1, scale: 0 }, Buffer.alloc(16)],
    [{ w: 2, h: 2, px: 1, py: 1, scale: -2 }, Buffer.alloc(16)]
  ];
  badCases.forEach(([metaObj, dataBuf], idx) => {
    const badKey = 'bb' + String(idx).padStart(14, '0');
    writeRawTile(badKey, metaObj, dataBuf);
    assert.equal(getCachedTile(badKey, cacheDir), null, `bad tile case ${idx} must be rejected`);
  });

  // Failed renameSync cleans up its .tmp file without leaving orphans.
  const orphanKey = 'cc00000000000001';
  const orphanShard = path.join(cacheDir, orphanKey.slice(0, 2));
  const blockingDir = path.join(orphanShard, orphanKey + '.tile');
  fs.mkdirSync(blockingDir, { recursive: true, mode: 0o700 });
  const failed = putCachedTile(orphanKey, {
    cell: { x0: 0, y0: 0, width: 2, height: 2 },
    originalSize: [4, 4],
    w: 4,
    h: 4,
    px: 2,
    py: 4,
    scale: 1,
    dedupeKey: 'dk',
    data: validData
  }, cacheDir);
  assert.equal(failed, false);
  const leftovers = fs.readdirSync(orphanShard).filter(f => f.endsWith('.tmp'));
  assert.deepEqual(leftovers, []);
});

test('pack() warm PNG tile cache skips PNG decode/trim, preserves originalSize, and detects pose dimension mismatches', t => {
  const tmp = makeTempDir(t, 'ff-warm-png-cache-');
  const artDir = path.join(tmp, 'art', 'wiz');
  const outDir = path.join(tmp, 'src');
  const cacheDir = path.join(tmp, 'cache');
  const manifestCold = path.join(tmp, 'manifest-cold');
  const manifestWarm = path.join(tmp, 'manifest-warm');
  createCoreMoveFixtures(artDir, 'wiz');

  const coldPngCache = new Map();
  const cold = pack('wiz', {
    rootDir: tmp,
    artDir,
    outDir,
    cacheDir,
    pngCache: coldPngCache,
    atlasManifest: manifestCold,
    quiet: true
  });
  const totalSlots = cold.stats.cacheHits + cold.stats.cacheMisses;
  assert.ok(coldPngCache.size > 0);

  // Warm pack with a fresh injected pngCache must hit every tile without decoding any PNGs.
  const warmPngCache = new Map();
  const warm = pack('wiz', {
    rootDir: tmp,
    artDir,
    outDir,
    cacheDir,
    pngCache: warmPngCache,
    atlasManifest: manifestWarm,
    quiet: true
  });
  assert.equal(warm.stats.cacheMisses, 0);
  assert.equal(warm.stats.cacheHits, totalSlots);
  assert.equal(warmPngCache.size, 0, 'warm PNG cache hit must skip PNG decode and trim');
  assert.deepEqual(warm.manifest.clips, cold.manifest.clips);

  // Changing pose.width in move.json without changing PNG bytes must miss cache and fail validation.
  const walkPath = path.join(artDir, 'frames', 'walk', 'move.json');
  const walk = JSON.parse(fs.readFileSync(walkPath, 'utf8'));
  walk.poses[0].width = 128;
  fs.writeFileSync(walkPath, JSON.stringify(walk, null, 2));
  assert.throws(() => pack('wiz', { rootDir: tmp, artDir, outDir, cacheDir, quiet: true }), /width mismatch/);
});

test('validateFighter collectAll rejects out-of-directory legacySheets and malformed layout.json without throwing', t => {
  const tmp = makeTempDir(t, 'ff-val-legacy-');
  const artDir = path.join(tmp, 'art', 'wiz');
  const fighter = createCoreMoveFixtures(artDir, 'wiz');

  // Outside-directory legacySheets with collectAll must not read parent files or throw.
  fs.writeFileSync(path.join(tmp, 'outside.json'), '{not valid json');
  const traversalRes = validateFighter(
    { ...fighter, legacySheets: '../../outside.json' },
    { dir: artDir, collectAll: true }
  );
  assert.equal(traversalRes.valid, false);
  assert.ok(traversalRes.errors.some(e => e.code === 'INVALID_LEGACY_SHEETS'));
  assert.ok(!traversalRes.errors.some(e => e.code === 'INVALID_JSON'));

  // Malformed layout.json inside fighter directory must be collected as INVALID_JSON.
  fs.writeFileSync(path.join(artDir, 'layout.json'), '{broken json');
  const malformedRes = validateFighter(
    { ...fighter, legacySheets: 'layout.json' },
    { dir: artDir, collectAll: true }
  );
  assert.equal(malformedRes.valid, false);
  assert.ok(malformedRes.errors.some(e => e.code === 'INVALID_JSON'));
});
