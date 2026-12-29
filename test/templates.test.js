const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const zlib = require('node:zlib');

const { encodePng, decodePng } = require('../tools/png.js');
const { validateFighterDir } = require('../tools/validate-source.js');
const { createAtlas, pack, poseToSpec, trimPng } = require('../tools/pack-fighter.js');
const { exportFighterToPng } = require('../tools/export-webp-to-png.js');
const {
  ARCHETYPE_SPECS,
  CORE_MOVES,
  generateTemplates,
  validateTemplates
} = require('../tools/gen-templates.js');
const { genFighter, parseCli: parseGenCli } = require('../tools/gen-fighter.js');
const {
  ARCHETYPE_BY_ID,
  decodeRawImage,
  detectSoles,
  matteBackground,
  registerFrame,
  parseCli: parseRegisterCli
} = require('../tools/register-frame.js');
const {
  normalizeMoveName,
  resolveRepairTarget,
  resolveTemplatePose,
  applyRepairedImage,
  repairFrame,
  parseCli: parseRepairCli
} = require('../tools/repair-frame.js');
const {
  UV_PKG_GOOGLE_GENAI,
  UV_PKG_OPENAI,
  UV_PKG_PILLOW,
  API_ENV_KEYS,
  resolveEffectiveApiBackend,
  buildRunnerArgs,
  resolveRunnerTimeoutMs,
  resolveTemplateMoveJson,
  requireArg
} = require('../tools/gen-common.js');
const { loadEnvFile, maybeLoadEnv } = require('../tools/load-env.js');

const ROOT = path.resolve(__dirname, '..');
const NEWER_TEN = ['bee', 'bot', 'bri', 'hip', 'hon', 'mag', 'pep', 'pin', 'sku', 'wiz'];

function makeHermeticEnv(overrides = {}, removeKeys = []) {
  const env = { ...process.env };
  delete env.FF_LOAD_ENV;
  delete env.FF_IMAGE_MODEL;
  delete env.FF_OPENAI_IMAGE_MODEL;
  for (const k of removeKeys) delete env[k];
  Object.assign(env, overrides);
  return env;
}

function makeTempDir(t, prefix = 'ff-m2-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeOfflineImageRunner(tmp) {
  const binDir = path.join(tmp, 'bin');
  const capturePath = path.join(tmp, 'runner-env.json');
  fs.mkdirSync(binDir);
  fs.writeFileSync(path.join(binDir, 'uv'), `#!${process.execPath}
const fs = require('node:fs');
const keys = ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'OPENAI_API_KEY', 'UNRELATED_TEST_SECRET'];
const captured = Object.fromEntries(keys.map(key => [key, process.env[key]]));
fs.writeFileSync(process.env.FF_TEST_RUNNER_CAPTURE, JSON.stringify(captured));
fs.writeFileSync(process.env.FF_TEST_RUNNER_CAPTURE + '.args', JSON.stringify(process.argv.slice(2)));
`, { mode: 0o755 });
  const env = makeHermeticEnv({
    PATH: `${binDir}${path.delimiter}${process.env.PATH}`,
    FF_TEST_RUNNER_CAPTURE: capturePath
  }, [...API_ENV_KEYS, 'UNRELATED_TEST_SECRET']);
  return { env, capturePath };
}

function sha256File(filePath) {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function copyDirRecursive(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDirRecursive(s, d);
    else fs.copyFileSync(s, d);
  }
}

function extractFirstIdatBtype(pngBuf) {
  let off = 8;
  while (off + 12 <= pngBuf.length) {
    const len = pngBuf.readUInt32BE(off);
    const type = pngBuf.toString('ascii', off + 4, off + 8);
    if (type === 'IDAT') {
      const idat = pngBuf.subarray(off + 8, off + 8 + len);
      return (idat[2] >> 1) & 0x03;
    }
    off += 12 + len;
  }
  return -1;
}

// Draw a closed two-boot humanoid sprite on top of a chosen studio background.
// Includes enclosed pure-white eyes, neutral highlight, and bright green trim inside the outline.
function makeSyntheticFighterRaw({
  w = 128,
  h = 128,
  bg = 'white',
  bodyScale = 1.0,
  leftSoleCenterFrac = 0.34,
  rightSoleCenterFrac = 0.66,
  soleHalfWidth = 8,
  bodyWidthScale = 1.0,
  enclosedPocket = false,
  fringeColor = null,
  emeraldPatch = false,
  touchingEyeAndHighlight = false,
  rearBootElevate = 0
} = {}) {
  const buf = Buffer.alloc(w * h * 4);
  const bgPixelAt = (x, y) => {
    if (bg === 'transparent') return [0, 0, 0, 0];
    if (bg === 'green') return [0, 255, 0, 255];
    if (bg === 'cyan') return [0, 191, 255, 255];
    if (bg === 'checkerboard') {
      const even = (((x >> 3) + (y >> 3)) & 1) === 0;
      const v = even ? 255 : 204;
      return [v, v, v, 255];
    }
    return [255, 255, 255, 255];
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const px = bgPixelAt(x, y);
      buf[i] = px[0]; buf[i + 1] = px[1]; buf[i + 2] = px[2]; buf[i + 3] = px[3];
    }
  }

  const fillRect = (rx, ry, rw, rh, rgbaOrFn) => {
    const x0 = Math.max(0, Math.round(rx));
    const y0 = Math.max(0, Math.round(ry));
    const x1 = Math.min(w, Math.round(rx + rw));
    const y1 = Math.min(h, Math.round(ry + rh));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * w + x) * 4;
        const rgba = typeof rgbaOrFn === 'function' ? rgbaOrFn(x, y) : rgbaOrFn;
        buf[i] = rgba[0]; buf[i + 1] = rgba[1]; buf[i + 2] = rgba[2]; buf[i + 3] = rgba[3];
      }
    }
  };

  const cx = w * 0.5;
  const topY = Math.round(h * (1 - 0.80 * bodyScale) * 0.5);
  const botY = Math.round(topY + h * 0.80 * bodyScale);
  const charH = botY - topY;
  const headH = Math.max(10, Math.round(charH * 0.22));
  const headW = Math.max(10, Math.round(charH * 0.20 * bodyWidthScale));
  const torsoW = Math.max(14, Math.round(charH * 0.28 * bodyWidthScale));
  const legTopY = topY + Math.round(charH * 0.55);
  const soleTopY = botY - Math.max(6, Math.round(charH * 0.08));

  // Dark ink outer silhouette (closed outline)
  fillRect(cx - headW / 2, topY, headW, headH, [20, 18, 28, 255]);
  fillRect(cx - torsoW / 2, topY + headH - 2, torsoW, legTopY - (topY + headH - 2), [20, 18, 28, 255]);

  const lCenter = Math.round(w * leftSoleCenterFrac);
  const rCenter = Math.round(w * rightSoleCenterFrac);
  const legW = Math.max(8, soleHalfWidth * 2);
  fillRect(lCenter - soleHalfWidth, legTopY - 4, legW, Math.max(4, botY - rearBootElevate - (legTopY - 4)), [20, 18, 28, 255]);
  fillRect(rCenter - soleHalfWidth, legTopY - 4, legW, botY - (legTopY - 4), [20, 18, 28, 255]);

  // Interior fills (plum coat, white eyes/teeth, gray highlight, bright green trim)
  if (headW >= 12 && headH >= 10) {
    fillRect(cx - headW / 2 + 3, topY + 3, headW - 6, headH - 6, [150, 95, 165, 255]);
    // Pure white eyes / teeth (#FFFFFF) completely enclosed inside dark outline
    fillRect(cx - 2, topY + Math.round(headH * 0.3), 4, 3, [255, 255, 255, 255]);
  }
  if (torsoW >= 14) {
    fillRect(cx - torsoW / 2 + 3, topY + headH + 2, torsoW - 6, Math.max(4, legTopY - (topY + headH + 5)), [110, 50, 125, 255]);
    // #CCCCCC highlight
    fillRect(cx - torsoW / 2 + 4, topY + headH + 4, 4, 4, [204, 204, 204, 255]);
    // #18D830 interior green costume trim
    fillRect(cx + 1, topY + headH + 4, 4, 4, [24, 216, 48, 255]);
  }

  let emeraldCoord = null;
  if (emeraldPatch && torsoW >= 24) {
    const ex = Math.round(cx + torsoW / 2 - 9);
    const ey = topY + headH + 4;
    fillRect(ex, ey, 4, 4, [0, 160, 80, 255]);
    emeraldCoord = [ex + 1, ey + 1];
  }

  let touchingCoords = null;
  if (touchingEyeAndHighlight && torsoW >= 24) {
    const tx = Math.round(cx - torsoW / 2 + 4);
    const ty = topY + headH + 10;
    fillRect(tx, ty, 4, 4, [255, 255, 255, 255]);
    fillRect(tx + 4, ty, 4, 4, [204, 204, 204, 255]);
    touchingCoords = { eye: [tx + 1, ty + 1], highlight: [tx + 5, ty + 1] };
  }

  let pocketCoords = null;
  if (enclosedPocket && torsoW >= 24) {
    const pw = 16;
    const ph = bg === 'checkerboard' ? 16 : 24;
    const px = Math.floor((cx - pw / 2) / 8) * 8;
    const py = Math.floor((topY + headH + 16) / 8) * 8;
    fillRect(px - 2, py - 2, pw + 4, ph + 4, [20, 18, 28, 255]);
    fillRect(px, py, pw, ph, bgPixelAt);
    pocketCoords = [px + 4, py + 4];
  }

  let fringeCoord = null;
  if (fringeColor) {
    const fx = Math.round(cx + headW / 2);
    const fy = topY + 2;
    fillRect(fx, fy, 1, Math.max(4, headH - 4), fringeColor);
    fringeCoord = [fx, fy + 1];
  }

  // Boots fill above bottom sole
  fillRect(lCenter - soleHalfWidth + 2, soleTopY - rearBootElevate - 2, Math.max(4, legW - 4), 4, [90, 45, 110, 255]);
  fillRect(rCenter - soleHalfWidth + 2, soleTopY - 2, Math.max(4, legW - 4), 4, [90, 45, 110, 255]);

  return {
    w,
    h,
    png: encodePng(w, h, buf),
    coords: {
      eye: [Math.round(cx - 1), topY + Math.round(headH * 0.3) + 1],
      highlight: [Math.round(cx - torsoW / 2 + 5), topY + headH + 5],
      greenTrim: [Math.round(cx + 2), topY + headH + 5],
      emerald: emeraldCoord,
      touching: touchingCoords,
      pocket: pocketCoords,
      fringe: fringeCoord,
      leftSoleCenter: lCenter,
      rightSoleCenter: rCenter
    }
  };
}

function seedWizBase(artDir, { includeWalk = false } = {}) {
  fs.mkdirSync(artDir, { recursive: true });
  const repoLayout = path.join(ROOT, 'art', 'wiz', 'layout.json');
  const fullLayout = JSON.parse(fs.readFileSync(repoLayout, 'utf8'));
  const minimalLayout = {
    density: fullLayout.density,
    sheets: {
      guard: fullLayout.sheets.guard
    }
  };
  fs.writeFileSync(path.join(artDir, 'layout.json'), JSON.stringify(minimalLayout, null, 2));
  fs.copyFileSync(path.join(ROOT, 'art', 'wiz', 'guard.webp'), path.join(artDir, 'guard.webp'));

  // Register guard_01 cleanly from a synthetic sprite
  const guardRaw = makeSyntheticFighterRaw({ w: 256, h: 256, bg: 'white', leftSoleCenterFrac: 0.32, rightSoleCenterFrac: 0.68, soleHalfWidth: 14 });
  const rawGuardPath = path.join(artDir, '_seed_guard.png');
  fs.writeFileSync(rawGuardPath, guardRaw.png);
  registerFrame({
    rootDir: ROOT,
    artDir,
    fighter: 'wiz',
    move: 'guard',
    pose: 'guard_01',
    input: rawGuardPath,
    allowIncompleteMove: true
  });
  fs.unlinkSync(rawGuardPath);

  if (includeWalk) {
    const poses = ['walk_01', 'walk_02', 'walk_03', 'walk_04'];
    for (let i = 0; i < poses.length; i++) {
      const rawWalk = makeSyntheticFighterRaw({ w: 256, h: 256, bg: 'white', leftSoleCenterFrac: 0.30 + i * 0.01, rightSoleCenterFrac: 0.68, soleHalfWidth: 14 });
      const rawPath = path.join(artDir, `_seed_walk_${i}.png`);
      fs.writeFileSync(rawPath, rawWalk.png);
      registerFrame({
        rootDir: ROOT,
        artDir,
        fighter: 'wiz',
        move: 'walk',
        pose: poses[i],
        input: rawPath,
        allowIncompleteMove: true
      });
      fs.unlinkSync(rawPath);
    }
  }
}

test('1. gen-templates emits 4 archetypes x 6 moves as 512x512 RGBA PNGs with GY=612 baseline, smear guides, and non-overlapping newer-fighter partition', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-tpl-');
  const res = generateTemplates({ outDir: tmp });
  assert.equal(res.archetypes.length, 4);
  assert.equal(res.moves.length, 6);

  const expectedStrides = { agile: 64, standard: 84, heavy: 72, quirky: 64 };
  const partitionedFighters = [];

  for (const archName of ['agile', 'standard', 'heavy', 'quirky']) {
    const archJson = JSON.parse(fs.readFileSync(path.join(tmp, archName, 'archetype.json'), 'utf8'));
    assert.equal(archJson.GY ?? archJson.camera?.groundY, 612);
    assert.equal(archJson.camera.stageWidth, 1280);
    assert.equal(archJson.camera.stageHeight, 720);
    assert.equal(archJson.strideLength, expectedStrides[archName]);
    partitionedFighters.push(...archJson.fighters);

    for (const moveName of CORE_MOVES) {
      const moveDir = path.join(tmp, archName, moveName);
      const tpl = JSON.parse(fs.readFileSync(path.join(moveDir, 'template.json'), 'utf8'));
      assert.ok(tpl.poses.length >= 1, `${archName}/${moveName} has poses`);

      const tlPoseSet = new Set(tpl.timeline.map(e => e.pose));
      for (const pose of tpl.poses) {
        assert.ok(tlPoseSet.has(pose.id), `${archName}/${moveName}: orphan pose "${pose.id}" missing from timeline`);
      }
      if (moveName === 'walk-stop') {
        assert.equal(tpl.timeline[0].pose, 'walk_stop_01', `${archName}/walk-stop starts with walk_stop_01`);
        assert.equal(tpl.timeline[0].brakeTick, true, `${archName}/walk-stop tick 0 has brakeTick=true`);
        assert.equal(tpl.poses.length, 5, `${archName}/walk-stop has 5 poses`);
        for (const p of tpl.poses) {
          assert.ok(Number.isFinite(p.footPlant.rearX), `${archName}/walk-stop/${p.id} has finite rearX`);
          assert.ok(Number.isFinite(p.footPlant.leadX), `${archName}/walk-stop/${p.id} has finite leadX`);
        }
      }

      if (moveName === 'jump') {
        assert.ok(tpl.poses.some(p => p.lift > 0), `${archName}/jump poses retain lift > 0`);
        assert.ok(tpl.timeline.every(e => e.runtimeLift === undefined), `${archName}/jump timeline must not duplicate runtimeLift`);
      }

      if (moveName === 'jab' || moveName === 'kick') {
        assert.ok(tpl.poses.some(p => p.smear === true), `${archName}/${moveName} has smear pose`);
        const smearEntries = tpl.timeline.filter(e => e.phase === 'smear');
        assert.equal(smearEntries.length, 1, `${archName}/${moveName} has 1 smear entry`);
        assert.equal(smearEntries[0].duration, 1, `${archName}/${moveName} has 1-tick smear entry`);
        const expectedSmearTick = moveName === 'jab' ? 3 : 7;
        assert.equal(smearEntries[0].tick, expectedSmearTick, `${archName}/${moveName} smear is at tick ${expectedSmearTick}`);
        assert.ok(
          smearEntries[0].tick + smearEntries[0].duration <= tpl.boxes.hit[0].startTick,
          `${archName}/${moveName} smear precedes hit startTick`
        );
      }

      for (const pose of tpl.poses) {
        const png = decodePng(path.join(moveDir, pose.file), { alphaCutoff: 64, requireTransparency: true, requireRgba: true });
        assert.equal(png.w, 512);
        assert.equal(png.h, 512);
        assert.equal(png.minAlpha, 0);
        assert.ok(png.maxAlpha >= 64);

        const floorY = tpl.canvas.groundY;
        let floorInk = 0;
        for (let x = 32; x < 480; x++) {
          if (png.pixels[(floorY * 512 + x) * 4 + 3] >= 64) floorInk++;
        }
        assert.ok(floorInk >= 100, `${archName}/${moveName}/${pose.file} missing floor baseline ink at y=${floorY}`);
      }
    }
  }

  assert.equal(new Set(partitionedFighters).size, 10);
  assert.deepEqual(partitionedFighters.slice().sort(), NEWER_TEN);
});

test('2. gen-templates --validate accepts valid output and rejects missing smear, null grounded anchor, dimension mismatch, opaque PNGs, and orphan poses', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-val-');
  const validDir = path.join(tmp, 'valid');
  generateTemplates({ outDir: validDir });

  const okRes = validateTemplates(validDir);
  assert.equal(okRes.archetypes, 4);
  assert.equal(okRes.movesPerArchetype, 6);

  const cliOk = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'gen-templates.js'), '--validate', '--out-dir', validDir], {
    env: makeHermeticEnv(),
    encoding: 'utf8'
  });
  assert.equal(cliOk.status, 0, cliOk.stderr);

  // (a) Missing smear on jab
  const dirNoSmear = path.join(tmp, 'no-smear');
  copyDirRecursive(validDir, dirNoSmear);
  const jabPath = path.join(dirNoSmear, 'standard', 'jab', 'template.json');
  const jabTpl = JSON.parse(fs.readFileSync(jabPath, 'utf8'));
  jabTpl.poses.forEach(p => { p.smear = false; });
  fs.writeFileSync(jabPath, JSON.stringify(jabTpl, null, 2));
  assert.throws(() => validateTemplates(dirNoSmear), /smear/i);

  // (b) Null anchorX when planted === 'rear'
  const dirNullAnchor = path.join(tmp, 'null-anchor');
  copyDirRecursive(validDir, dirNullAnchor);
  const walkPath = path.join(dirNullAnchor, 'agile', 'walk', 'template.json');
  const walkTpl = JSON.parse(fs.readFileSync(walkPath, 'utf8'));
  const rearPose = walkTpl.poses.find(p => p.footPlant.planted === 'rear');
  rearPose.footPlant.anchorX = null;
  fs.writeFileSync(walkPath, JSON.stringify(walkTpl, null, 2));
  assert.throws(() => validateTemplates(dirNullAnchor), /anchorX/i);

  // (c) Dimension mismatch (256x256)
  const dirBadDim = path.join(tmp, 'bad-dim');
  copyDirRecursive(validDir, dirBadDim);
  const smallBuf = Buffer.alloc(256 * 256 * 4);
  smallBuf[3] = 255;
  fs.writeFileSync(path.join(dirBadDim, 'heavy', 'guard', 'guard_01.png'), encodePng(256, 256, smallBuf));
  assert.throws(() => validateTemplates(dirBadDim), /512/);

  // (d) Opaque wash PNG (alpha=255 everywhere)
  const dirOpaque = path.join(tmp, 'opaque');
  copyDirRecursive(validDir, dirOpaque);
  const opaqueBuf = Buffer.alloc(512 * 512 * 4, 255);
  fs.writeFileSync(path.join(dirOpaque, 'quirky', 'guard', 'guard_01.png'), encodePng(512, 512, opaqueBuf));
  assert.throws(() => validateTemplates(dirOpaque), /no clear background/i);

  // (e) Orphan pose never referenced in timeline
  const dirOrphan = path.join(tmp, 'orphan');
  copyDirRecursive(validDir, dirOrphan);
  const stopPath = path.join(dirOrphan, 'quirky', 'walk-stop', 'template.json');
  const stopTpl = JSON.parse(fs.readFileSync(stopPath, 'utf8'));
  stopTpl.timeline = stopTpl.timeline.filter(e => e.pose !== 'walk_stop_01');
  stopTpl.timeline[0].tick = 0;
  stopTpl.timeline[0].duration = 2;
  fs.writeFileSync(stopPath, JSON.stringify(stopTpl, null, 2));
  assert.throws(() => validateTemplates(dirOrphan), /orphan pose/i);

  // (f) Unknown --archetype filter must fail non-zero instead of silently skipping
  const badArchCli = spawnSync(
    process.execPath,
    [path.join(ROOT, 'tools', 'gen-templates.js'), '--archetype', 'unknown', '--out-dir', path.join(tmp, 'bad-arch')],
    { env: makeHermeticEnv(), encoding: 'utf8' }
  );
  assert.notEqual(badArchCli.status, 0);
  assert.match(badArchCli.stderr, /unknown archetype/i);

  // (g) Smear timeline entry overlapping active hit window must fail validation
  const dirOverlapSmear = path.join(tmp, 'overlap-smear');
  copyDirRecursive(validDir, dirOverlapSmear);
  const overlapJabPath = path.join(dirOverlapSmear, 'standard', 'jab', 'template.json');
  const overlapJabTpl = JSON.parse(fs.readFileSync(overlapJabPath, 'utf8'));
  overlapJabTpl.timeline[2].duration = 2; // jab_03 covers ticks 2..3
  overlapJabTpl.timeline[3].tick = 4;     // jab_04_smear collides with boxes.hit[0].startTick = 4
  overlapJabTpl.timeline[4].tick = 5;     // jab_05 covers ticks 5..7
  overlapJabTpl.timeline[4].duration = 3;
  fs.writeFileSync(overlapJabPath, JSON.stringify(overlapJabTpl, null, 2));
  assert.throws(() => validateTemplates(dirOverlapSmear), /overlaps active hit window/i);
});

test('3. gen-fighter --mode manifest resolves model sheets (including magmo-concept.png) and archetype templates for all 10 newer fighters without API keys or video workflows', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-gen-manifest-');
  const savedGemini = process.env.GEMINI_API_KEY;
  const savedGoogle = process.env.GOOGLE_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  t.after(() => {
    if (savedGemini !== undefined) process.env.GEMINI_API_KEY = savedGemini;
    if (savedGoogle !== undefined) process.env.GOOGLE_API_KEY = savedGoogle;
  });

  for (const id of NEWER_TEN) {
    const res = genFighter({ fighter: id, mode: 'manifest', outDir: tmp, rootDir: ROOT });
    const manifest = res.manifest;
    assert.equal(manifest.noVideoGeneration, true);
    assert.equal(manifest.camera.groundY, 612);
    assert.ok(manifest.jobs.length > 0);

    for (const sheet of manifest.modelSheets) {
      assert.ok(fs.existsSync(sheet), `Design sheet exists: ${sheet}`);
    }
    if (id === 'mag') {
      assert.ok(manifest.modelSheets.some(s => s.endsWith('magmo-concept.png')));
      assert.ok(manifest.guardAnchor && fs.existsSync(manifest.guardAnchor));
      assert.match(manifest.jobs[0].prompt, /RIGHT half/i);
    } else {
      assert.ok(manifest.modelSheets.some(s => s.endsWith('-turnaround.png')));
      assert.ok(manifest.modelSheets.some(s => s.endsWith('-poses.png')));
    }
    if (id === 'pep') {
      assert.equal(manifest.chromaKey, '#00BFFF');
    }

    for (const job of manifest.jobs) {
      for (const ref of job.referenceImages) {
        assert.ok(fs.existsSync(ref), `Reference exists for ${job.jobId}: ${ref}`);
      }
      assert.ok(job.referenceImages.some(r => r.includes(path.join('art', 'templates', manifest.archetype, job.move))));
      assert.match(job.prompt, /612/);
      assert.match(job.registerCommand, /--allow-incomplete-move/);
      assert.doesNotMatch(job.prompt, /generate_videos|veo|sora/i);
      if (job.smear) {
        assert.match(job.prompt, /smear/i);
      }
    }
  }

  // --moves jab filter + explicit --art-dir/--templates-dir forwarding
  const jabOnlyDir = path.join(tmp, 'jab-only');
  const customArtDir = path.join(tmp, 'custom-art-wiz');
  const jabRes = genFighter({
    fighter: 'wiz',
    mode: 'manifest',
    moves: 'jab',
    outDir: jabOnlyDir,
    artDir: customArtDir,
    templatesDir: path.join(ROOT, 'art', 'templates'),
    rootDir: ROOT
  });
  assert.ok(jabRes.jobsCount > 0);
  assert.ok(jabRes.manifest.jobs.every(j => j.move === 'jab'));
  assert.ok(jabRes.manifest.jobs.every(j =>
    j.registerCommand.includes('--allow-incomplete-move') &&
    j.registerCommand.includes(`--art-dir ${customArtDir}`) &&
    j.registerCommand.includes('--templates-dir ')
  ));
});

test('4. gen-fighter --mode api fails fast when GEMINI_API_KEY is missing without writing partial files', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-api-fail-');
  const cleanEnv = makeHermeticEnv({}, ['GEMINI_API_KEY', 'GOOGLE_API_KEY']);

  const outDir = path.join(tmp, 'out');
  const proc = spawnSync(
    process.execPath,
    [path.join(ROOT, 'tools', 'gen-fighter.js'), '--mode', 'api', 'wiz', '--out-dir', outDir],
    { env: cleanEnv, encoding: 'utf8' }
  );

  assert.notEqual(proc.status, 0);
  assert.match(proc.stderr, /GEMINI_API_KEY/);
  assert.equal(fs.existsSync(outDir), false);
});

test('5. register-frame mats solid white, gray checkerboard (preserving touching white+gray details), chroma-green, and #00BFFF cyan backgrounds cleanly', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-matte-');
  const artDir = path.join(tmp, 'art', 'wiz');
  seedWizBase(artDir);

  for (const bg of ['white', 'checkerboard', 'green']) {
    const raw = makeSyntheticFighterRaw({ w: 128, h: 128, bg });
    const rawPath = path.join(tmp, `raw_${bg}.png`);
    fs.writeFileSync(rawPath, raw.png);

    const outPath = path.join(artDir, 'frames', 'guard', `test_${bg}.png`);
    const reg = registerFrame({
      rootDir: ROOT,
      artDir,
      fighter: 'wiz',
      move: 'guard',
      pose: 'guard_02',
      input: rawPath,
      out: outPath,
      targetHeight: 102,
      volumeTolerance: 2.0,
      allowIncompleteMove: true
    });

    const png = decodePng(reg.pngOutPath, { alphaCutoff: 64, requireTransparency: true, requireRgba: true });
    assert.equal(png.minAlpha, 0, `${bg}: minAlpha === 0`);

    // Every pixel must be strictly alpha 0 or 255 (feather-free arcade edge)
    for (let i = 3; i < png.pixels.length; i += 4) {
      const a = png.pixels[i];
      assert.ok(a === 0 || a === 255, `${bg}: non-binary alpha ${a}`);
    }

    // Verify interior pure white (#FFFFFF), gray highlight (#CCCCCC), and green trim (#18D830) survived at alpha 255
    let sawWhiteEye = false;
    let sawGrayHighlight = false;
    let sawGreenTrim = false;
    for (let i = 0; i < png.pixels.length; i += 4) {
      if (png.pixels[i + 3] !== 255) continue;
      const r = png.pixels[i], g = png.pixels[i + 1], b = png.pixels[i + 2];
      if (r >= 245 && g >= 245 && b >= 245) sawWhiteEye = true;
      if (Math.abs(r - 204) <= 15 && Math.abs(g - 204) <= 15 && Math.abs(b - 204) <= 15) sawGrayHighlight = true;
      if (g >= 180 && r <= 60 && b <= 80) sawGreenTrim = true;
    }
    assert.ok(sawWhiteEye, `${bg}: preserved interior white eye/teeth`);
    assert.ok(sawGrayHighlight, `${bg}: preserved interior neutral highlight`);
    assert.ok(sawGreenTrim, `${bg}: preserved interior green trim`);
  }

  // #00BFFF (pep sky cyan-blue): mode === 'chroma', clears enclosed #00BFFF pocket and [10,150,200] 1px fringe,
  // while preserving #FFFFFF, #CCCCCC, #18D830, and emerald [0,160,80] mask pixels.
  const pepArtDir = path.join(tmp, 'art', 'pep');
  const cyanRaw = makeSyntheticFighterRaw({
    w: 192,
    h: 192,
    bg: 'cyan',
    enclosedPocket: true,
    fringeColor: [10, 150, 200, 255],
    emeraldPatch: true
  });
  const cyanRawPath = path.join(tmp, 'raw_pep_cyan.png');
  fs.writeFileSync(cyanRawPath, cyanRaw.png);
  const cyanDecoded = decodePng(cyanRawPath, { requireTransparency: false, requireRgba: true });
  const cyanMatted = matteBackground(cyanDecoded, { bgMode: 'auto' });
  assert.equal(cyanMatted.mode, 'chroma');
  const alphaAt = (m, [x, y]) => m.pixels[(y * m.w + x) * 4 + 3];
  assert.equal(alphaAt(cyanMatted, cyanRaw.coords.pocket), 0, 'cyan: enclosed #00BFFF pocket cleared');
  assert.equal(alphaAt(cyanMatted, cyanRaw.coords.fringe), 0, 'cyan: 1px [10,150,200] fringe cleared');
  assert.equal(alphaAt(cyanMatted, cyanRaw.coords.emerald), 255, 'cyan: emerald [0,160,80] preserved');
  assert.equal(alphaAt(cyanMatted, cyanRaw.coords.eye), 255, 'cyan: white eye preserved');
  assert.equal(alphaAt(cyanMatted, cyanRaw.coords.highlight), 255, 'cyan: gray highlight preserved');
  assert.equal(alphaAt(cyanMatted, cyanRaw.coords.greenTrim), 255, 'cyan: #18D830 trim preserved');

  const pepReg = registerFrame({
    rootDir: ROOT,
    artDir: pepArtDir,
    fighter: 'pep',
    move: 'guard',
    pose: 'guard_01',
    input: cyanRawPath,
    bgMode: 'auto',
    allowIncompleteMove: true
  });
  assert.equal(pepReg.mattedMode, 'chroma');
  const pepPng = decodePng(pepReg.pngOutPath, { alphaCutoff: 64, requireTransparency: true, requireRgba: true });
  let pepSawEmerald = false;
  let pepSawWhite = false;
  let pepSawCyanLeak = false;
  for (let i = 0; i < pepPng.pixels.length; i += 4) {
    if (pepPng.pixels[i + 3] !== 255) continue;
    const r = pepPng.pixels[i], g = pepPng.pixels[i + 1], b = pepPng.pixels[i + 2];
    if (r <= 15 && Math.abs(g - 160) <= 20 && Math.abs(b - 80) <= 20) pepSawEmerald = true;
    if (r >= 245 && g >= 245 && b >= 245) pepSawWhite = true;
    if (r <= 25 && g >= 140 && b >= 190) pepSawCyanLeak = true;
  }
  assert.ok(pepSawEmerald, 'pep cyan: emerald [0,160,80] survived registerFrame');
  assert.ok(pepSawWhite, 'pep cyan: white eye survived registerFrame');
  assert.equal(pepSawCyanLeak, false, 'pep cyan: zero #00BFFF / fringe pixels leaked');

  // Checkerboard with BOTH an aligned 16x16 enclosed pocket AND touching #FFFFFF eye + #CCCCCC highlight
  const cbRaw = makeSyntheticFighterRaw({
    w: 192,
    h: 192,
    bg: 'checkerboard',
    enclosedPocket: true,
    touchingEyeAndHighlight: true
  });
  const cbRawPath = path.join(tmp, 'raw_cb_lattice.png');
  fs.writeFileSync(cbRawPath, cbRaw.png);
  const cbDecoded = decodePng(cbRawPath, { requireTransparency: false, requireRgba: true });
  const cbMatted = matteBackground(cbDecoded, { bgMode: 'auto' });
  assert.equal(cbMatted.mode, 'checkerboard');
  assert.equal(alphaAt(cbMatted, cbRaw.coords.pocket), 0, 'checkerboard: lattice-aligned 16x16 pocket cleared');
  assert.equal(alphaAt(cbMatted, cbRaw.coords.touching.eye), 255, 'checkerboard: #FFFFFF eye touching #CCCCCC preserved');
  assert.equal(alphaAt(cbMatted, cbRaw.coords.touching.highlight), 255, 'checkerboard: #CCCCCC highlight touching #FFFFFF preserved');
});

test('6. register-frame scales raw frames to CH[id].sc / guard_01 target height and rejects >=15% standing volume drift', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-vol-');
  const artDir = path.join(tmp, 'art', 'wiz');
  fs.mkdirSync(artDir, { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'art', 'wiz', 'layout.json'), path.join(artDir, 'layout.json'));

  // 1024x1024 input drawn at ~600px height -> scales to layout.json guard[0] height (311u)
  const bigRaw = makeSyntheticFighterRaw({ w: 1024, h: 1024, bg: 'white', bodyScale: 0.73, leftSoleCenterFrac: 0.34, rightSoleCenterFrac: 0.66, soleHalfWidth: 44 });
  const bigPath = path.join(tmp, 'wiz_guard_big.png');
  fs.writeFileSync(bigPath, bigRaw.png);

  const gRes = registerFrame({
    rootDir: ROOT,
    artDir,
    fighter: 'wiz',
    move: 'guard',
    pose: 'guard_01',
    input: bigPath,
    allowIncompleteMove: true
  });
  assert.ok(Math.abs(gRes.pose.visibleHeight - 311) <= 1, `expected 311u height, got ${gRes.pose.visibleHeight}`);

  // Normal walk_01 passes
  const walkNormal = makeSyntheticFighterRaw({ w: 512, h: 512, bg: 'white', bodyScale: 0.73, leftSoleCenterFrac: 0.34, rightSoleCenterFrac: 0.66, soleHalfWidth: 22 });
  const walkNormPath = path.join(tmp, 'wiz_walk_norm.png');
  fs.writeFileSync(walkNormPath, walkNormal.png);
  registerFrame({
    rootDir: ROOT,
    artDir,
    fighter: 'wiz',
    move: 'walk',
    pose: 'walk_01',
    input: walkNormPath,
    allowIncompleteMove: true
  });

  const walkMovePath = path.join(artDir, 'frames', 'walk', 'move.json');
  const walkJsonBefore = fs.readFileSync(walkMovePath, 'utf8');

  // Bloated +35% width walk_01 is rejected without overwriting walk/move.json
  const walkBloat = makeSyntheticFighterRaw({ w: 512, h: 512, bg: 'white', bodyScale: 0.73, bodyWidthScale: 1.45, leftSoleCenterFrac: 0.34, rightSoleCenterFrac: 0.66, soleHalfWidth: 26 });
  const walkBloatPath = path.join(tmp, 'wiz_walk_bloat.png');
  fs.writeFileSync(walkBloatPath, walkBloat.png);
  assert.throws(() => registerFrame({
    rootDir: ROOT,
    artDir,
    fighter: 'wiz',
    move: 'walk',
    pose: 'walk_01',
    input: walkBloatPath,
    allowIncompleteMove: true
  }), /standing volume drift/);

  assert.equal(fs.readFileSync(walkMovePath, 'utf8'), walkJsonBefore);
});

test('7. register-frame aligns detected bottom-band sole center to template (anchorX, anchorY) on GY=612 within <= 1px, preserves legacy guard slot 9, and passes validate-source + pack-fighter', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-align-');
  const artDir = path.join(tmp, 'art', 'wiz');
  seedWizBase(artDir);

  const walk05Tpl = JSON.parse(fs.readFileSync(path.join(ROOT, 'art', 'templates', 'quirky', 'walk', 'template.json'), 'utf8'))
    .poses.find(p => p.id === 'walk_05');

  const rawWalk05 = makeSyntheticFighterRaw({ w: 256, h: 256, bg: 'white', leftSoleCenterFrac: 0.30, rightSoleCenterFrac: 0.72, soleHalfWidth: 14 });
  const rawPath = path.join(tmp, 'walk_05.png');
  fs.writeFileSync(rawPath, rawWalk05.png);

  const reg = registerFrame({
    rootDir: ROOT,
    artDir,
    fighter: 'wiz',
    move: 'walk',
    pose: 'walk_05',
    input: rawPath,
    allowIncompleteMove: true
  });

  const outBuf = fs.readFileSync(reg.pngOutPath);
  assert.equal(extractFirstIdatBtype(outBuf), 0, 'Output PNG must use uncompressed stored DEFLATE blocks (BTYPE=00)');

  const png = decodePng(outBuf, { alphaCutoff: 64, requireTransparency: true, requireRgba: true });
  const margin = 4;
  const trimmedView = {
    w: png.w - margin * 2,
    h: png.h - margin * 2,
    pixels: (() => {
      const inner = Buffer.alloc((png.w - margin * 2) * (png.h - margin * 2) * 4);
      for (let r = 0; r < png.h - margin * 2; r++) {
        png.pixels.copy(inner, r * (png.w - margin * 2) * 4, ((r + margin) * png.w + margin) * 4, ((r + margin) * png.w + png.w - margin) * 4);
      }
      return inner;
    })()
  };
  const spans = detectSoles(trimmedView, 64);
  const leadSpan = spans[spans.length - 1];
  const mappedAnchorX = margin + leadSpan.centerX - reg.pose.pivot.x;
  const mappedGroundY = margin + leadSpan.bottomY - reg.pose.pivot.y;

  assert.ok(Math.abs(mappedAnchorX - walk05Tpl.footPlant.anchorX) <= 1.0, `sole anchorX error > 1px: ${mappedAnchorX} vs ${walk05Tpl.footPlant.anchorX}`);
  assert.ok(Math.abs(mappedGroundY) <= 1.0, `pivot.y floor error > 1px: ${mappedGroundY}`);

  assert.equal(reg.fighterMeta.density, 0.88);
  assert.ok(reg.fighterMeta.preserveLegacySlots?.guard?.includes(9), 'preserveLegacySlots.guard retains slot 9');

  validateFighterDir(artDir, { allowPartial: true, expectedId: 'wiz' });

  const outSrcDir = path.join(tmp, 'src');
  const packed = pack('wiz', { rootDir: ROOT, artDir, outDir: outSrcDir, allowPartial: true });
  const framesCode = fs.readFileSync(path.join(outSrcDir, 'wiz-frames.js'), 'utf8');
  const ctx = vm.createContext({ FF: {} });
  vm.runInContext(framesCode, ctx);
  assert.ok(Array.isArray(ctx.FF.wizFrames.guard[8]), 'Legacy guard slot 9 (index 8) retained in wizFrames');
  assert.ok(ctx.FF.wizMeta.moves.walk, 'FF.wizMeta.moves.walk compiled');
  assert.equal(packed.meta.guardAnchors.rearX, reg.fighterMeta ? ctx.FF.wizMeta.guardAnchors.rearX : null);

  // farBootOffsetY > 0 on planted === 'both': pin (agile, farBootOffsetY = 4) guard_01 must align pivot.y
  // to the lowest grounded sole (leadSpan.bottomY), NOT sink the lead sole 4px below GY=612.
  const pinArtDir = path.join(tmp, 'art', 'pin');
  const pinRaw = makeSyntheticFighterRaw({
    w: 256,
    h: 256,
    bg: 'white',
    leftSoleCenterFrac: 0.30,
    rightSoleCenterFrac: 0.70,
    soleHalfWidth: 14,
    rearBootElevate: 3
  });
  const pinRawPath = path.join(tmp, 'pin_guard_01.png');
  fs.writeFileSync(pinRawPath, pinRaw.png);
  const pinReg = registerFrame({
    rootDir: ROOT,
    artDir: pinArtDir,
    fighter: 'pin',
    move: 'guard',
    pose: 'guard_01',
    input: pinRawPath,
    allowIncompleteMove: true
  });
  const pinPng = decodePng(pinReg.pngOutPath, { alphaCutoff: 64, requireTransparency: true, requireRgba: true });
  const pinInnerW = pinPng.w - margin * 2;
  const pinInnerH = pinPng.h - margin * 2;
  const pinInner = Buffer.alloc(pinInnerW * pinInnerH * 4);
  for (let r = 0; r < pinInnerH; r++) {
    pinPng.pixels.copy(pinInner, r * pinInnerW * 4, ((r + margin) * pinPng.w + margin) * 4, ((r + margin) * pinPng.w + pinPng.w - margin) * 4);
  }
  const pinSpans = detectSoles({ w: pinInnerW, h: pinInnerH, pixels: pinInner }, 64);
  assert.equal(pinSpans.length, 2);
  const pinRearSpan = pinSpans[0];
  const pinLeadSpan = pinSpans[pinSpans.length - 1];
  assert.ok(pinRearSpan.bottomY < pinLeadSpan.bottomY, `expected elevated rear sole (${pinRearSpan.bottomY} < ${pinLeadSpan.bottomY})`);
  assert.ok(Math.abs((margin + pinLeadSpan.bottomY) - pinReg.pose.pivot.y) <= 1.0, `pin guard_01 lead sole floor error > 1px: ${margin + pinLeadSpan.bottomY} vs pivot.y=${pinReg.pose.pivot.y}`);
});

test('8. register-frame rejects empty transparent frames and unmatable opaque full-bleed frames', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-reject-');
  const artDir = path.join(tmp, 'art', 'wiz');
  seedWizBase(artDir);

  // (a) Fully transparent 64x64 RGBA PNG
  const emptyPath = path.join(tmp, 'empty.png');
  fs.writeFileSync(emptyPath, encodePng(64, 64, Buffer.alloc(64 * 64 * 4)));
  assert.throws(() => registerFrame({
    rootDir: ROOT,
    artDir,
    fighter: 'wiz',
    move: 'guard',
    pose: 'guard_02',
    input: emptyPath,
    allowIncompleteMove: true
  }), /no visible ink/);

  // (b) Opaque gradient/noise touching all 4 borders
  const gradBuf = Buffer.alloc(64 * 64 * 4);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const i = (y * 64 + x) * 4;
      gradBuf[i] = (x * 4) & 255;
      gradBuf[i + 1] = (y * 4) & 255;
      gradBuf[i + 2] = ((x + y) * 3) & 255;
      gradBuf[i + 3] = 255;
    }
  }
  const opaquePath = path.join(tmp, 'opaque_full.png');
  fs.writeFileSync(opaquePath, encodePng(64, 64, gradBuf));
  assert.throws(() => registerFrame({
    rootDir: ROOT,
    artDir,
    fighter: 'wiz',
    move: 'guard',
    pose: 'guard_02',
    input: opaquePath,
    allowIncompleteMove: true
  }), /no clear background/);
});

test('9. repair-frame binds previous/next approved neighbor frames and template pose in manifest mode and fails fast without API key in api mode', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-repair-manifest-');
  const artDir = path.join(tmp, 'art', 'wiz');
  seedWizBase(artDir, { includeWalk: true });

  const outMid = path.join(tmp, 'out-mid');
  const resMid = repairFrame({
    rootDir: ROOT,
    artDir,
    fighter: 'wiz',
    move: 'walk_fwd',
    pose: 'walk_02',
    issue: 'rear heel slides 6px during stance',
    mode: 'manifest',
    outDir: outMid
  });
  assert.equal(resMid.jobsCount, 1);
  const jobMid = resMid.manifest.jobs[0];
  assert.equal(jobMid.move, 'walk');
  assert.ok(jobMid.repairMeta.prevNeighborPng.endsWith('001.png'));
  assert.ok(jobMid.repairMeta.nextNeighborPng.endsWith('003.png'));
  assert.ok(jobMid.referenceImages.some(p => p.endsWith('001.png')));
  assert.ok(jobMid.referenceImages.some(p => p.endsWith('003.png')));
  assert.ok(jobMid.referenceImages.some(p => p.endsWith('walk_02.png')));
  assert.ok(jobMid.referenceImages.some(p => p.endsWith('gasdini-turnaround.png')));
  assert.match(jobMid.prompt, /rear heel slides 6px during stance/);

  // Boundary pose walk_01
  const outEdge = path.join(tmp, 'out-edge');
  const resEdge = repairFrame({
    rootDir: ROOT,
    artDir,
    fighter: 'wiz',
    move: 'walk',
    pose: 'walk_01',
    issue: 'boundary check',
    mode: 'manifest',
    outDir: outEdge
  });
  const jobEdge = resEdge.manifest.jobs[0];
  assert.ok(jobEdge.repairMeta.prevNeighborPng && fs.existsSync(jobEdge.repairMeta.prevNeighborPng));
  assert.ok(jobEdge.repairMeta.nextNeighborPng && fs.existsSync(jobEdge.repairMeta.nextNeighborPng));

  // API mode fail-fast when GEMINI_API_KEY is unset
  const cleanEnv = makeHermeticEnv({}, ['GEMINI_API_KEY', 'GOOGLE_API_KEY']);
  const apiOut = path.join(tmp, 'api-fail');
  const proc = spawnSync(
    process.execPath,
    [
      path.join(ROOT, 'tools', 'repair-frame.js'),
      '--fighter', 'wiz', '--art-dir', artDir,
      '--move', 'walk', '--pose', 'walk_02',
      '--mode', 'api', '--out-dir', apiOut
    ],
    { env: cleanEnv, encoding: 'utf8' }
  );
  assert.notEqual(proc.status, 0);
  assert.match(proc.stderr, /GEMINI_API_KEY/);
  assert.equal(fs.existsSync(apiOut), false);

  // Repeated-pose --tick disambiguation on jab (jab_01 appears at tick 0 and tick 13)
  const jabTpl = JSON.parse(fs.readFileSync(path.join(ROOT, 'art', 'templates', 'quirky', 'jab', 'template.json'), 'utf8'));
  const jabRaw = makeSyntheticFighterRaw({ w: 256, h: 256, bg: 'white', leftSoleCenterFrac: 0.32, rightSoleCenterFrac: 0.68, soleHalfWidth: 14 });
  const jabRawPath = path.join(tmp, 'jab_seed.png');
  fs.writeFileSync(jabRawPath, jabRaw.png);
  for (const p of jabTpl.poses) {
    registerFrame({
      rootDir: ROOT,
      artDir,
      fighter: 'wiz',
      move: 'jab',
      pose: p.id,
      input: jabRawPath,
      allowIncompleteMove: true
    });
  }
  const resJabEnd = repairFrame({
    rootDir: ROOT,
    artDir,
    fighter: 'wiz',
    move: 'jab',
    tick: 13,
    pose: 'jab_01',
    issue: 'end guard return pop',
    mode: 'manifest',
    outDir: path.join(tmp, 'out-jab-13')
  });
  const jobJabEnd = resJabEnd.manifest.jobs[0];
  assert.equal(jobJabEnd.tick, 13);
  assert.ok(jobJabEnd.repairMeta.prevNeighborPng.endsWith('008.png'), `expected 008.png, got ${jobJabEnd.repairMeta.prevNeighborPng}`);
  assert.match(jobJabEnd.applyCommand, /--tick 13/);

  const resJabStart = repairFrame({
    rootDir: ROOT,
    artDir,
    fighter: 'wiz',
    move: 'jab',
    tick: 0,
    pose: 'jab_01',
    issue: 'start guard check',
    mode: 'manifest',
    outDir: path.join(tmp, 'out-jab-0')
  });
  assert.equal(resJabStart.manifest.jobs[0].tick, 0);
  assert.ok(resJabStart.manifest.jobs[0].repairMeta.nextNeighborPng.endsWith('002.png'));

  // Direct resolveRepairTarget on quirky/guard (guard_01 at ticks 0 and 42)
  const guardTpl = JSON.parse(fs.readFileSync(path.join(ROOT, 'art', 'templates', 'quirky', 'guard', 'template.json'), 'utf8'));
  const guardTarget = resolveRepairTarget(guardTpl, { tick: 42, pose: 'guard_01' });
  assert.equal(guardTarget.tlIdx, 8);
  assert.equal(guardTarget.tick, 42);
  assert.throws(() => resolveRepairTarget(guardTpl, { tick: 42, pose: 'guard_02' }), /belongs to pose "guard_01"/);
});

test('10. repair-frame preserves byte-identical SHA-256 hashes on unflagged PNGs, supports M1/_t<N> pose IDs, and rejects --verdict + --raw', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-repair-apply-');
  const artDir = path.join(tmp, 'art', 'wiz');
  seedWizBase(artDir, { includeWalk: true });

  const walkDir = path.join(artDir, 'frames', 'walk');
  const guardPng = path.join(artDir, 'frames', 'guard', '001.png');
  const unflaggedPaths = [
    path.join(walkDir, '001.png'),
    path.join(walkDir, '003.png'),
    path.join(walkDir, '004.png'),
    guardPng
  ];
  const beforeHashes = new Map(unflaggedPaths.map(p => [p, sha256File(p)]));
  const beforeTargetHash = sha256File(path.join(walkDir, '002.png'));

  const moveJsonPath = path.join(walkDir, 'move.json');
  const beforeMove = JSON.parse(fs.readFileSync(moveJsonPath, 'utf8'));
  delete beforeMove.poses[1].celNumber;
  fs.writeFileSync(moveJsonPath, JSON.stringify(beforeMove));

  // Produce a modified raw replacement frame for walk_02 (different sole position / body height slightly varied within +/-15%)
  const replacementRaw = makeSyntheticFighterRaw({ w: 256, h: 256, bg: 'green', leftSoleCenterFrac: 0.36, rightSoleCenterFrac: 0.70, soleHalfWidth: 14 });
  const rawPath = path.join(tmp, 'replacement_walk_02.png');
  fs.writeFileSync(rawPath, replacementRaw.png);

  // Reject combining --verdict with --raw/--input
  const verdictPath = path.join(tmp, 'verdict.json');
  fs.writeFileSync(verdictPath, JSON.stringify({
    fighter: 'wiz',
    verdict: 'FAIL',
    flaggedTicks: [{ move: 'walk', tick: 2, pose: 'walk_02', issue: 'test' }]
  }));
  assert.throws(() => repairFrame({
    rootDir: ROOT,
    artDir,
    fighter: 'wiz',
    verdict: verdictPath,
    raw: rawPath
  }), /verdict/i);

  repairFrame({
    rootDir: ROOT,
    artDir,
    fighter: 'wiz',
    move: 'walk',
    pose: 'walk_02',
    raw: rawPath
  });

  // All unflagged PNGs must have byte-identical SHA-256 hashes
  for (const p of unflaggedPaths) {
    assert.equal(sha256File(p), beforeHashes.get(p), `Unflagged PNG mutated: ${p}`);
  }
  assert.notEqual(sha256File(path.join(walkDir, '002.png')), beforeTargetHash, 'Flagged 002.png should update');

  const afterMove = JSON.parse(fs.readFileSync(moveJsonPath, 'utf8'));
  assert.deepEqual(afterMove.timeline, beforeMove.timeline);
  assert.deepEqual(afterMove.boxes, beforeMove.boxes);
  assert.deepEqual(afterMove.poses[0], beforeMove.poses[0]);
  assert.deepEqual(afterMove.poses[2], beforeMove.poses[2]);
  assert.deepEqual(afterMove.poses[3], beforeMove.poses[3]);
  assert.notDeepEqual(afterMove.poses[1], beforeMove.poses[1]);
  assert.equal(Object.hasOwn(afterMove.poses[1], 'celNumber'), false);

  validateFighterDir(artDir, { allowPartial: true, expectedId: 'wiz' });

  // M1-exported pose IDs (jab_04 with smear:true without _smear, 12-pose walk_09 with planted:'lead') and _t2 suffix
  const m1Raw = makeSyntheticFighterRaw({ w: 256, h: 256, bg: 'white', leftSoleCenterFrac: 0.32, rightSoleCenterFrac: 0.68, soleHalfWidth: 14 });
  const m1RawPath = path.join(tmp, 'm1_seed.png');
  fs.writeFileSync(m1RawPath, m1Raw.png);

  const jabTpl = JSON.parse(fs.readFileSync(path.join(ROOT, 'art', 'templates', 'quirky', 'jab', 'template.json'), 'utf8'));
  for (const p of jabTpl.poses) {
    registerFrame({ rootDir: ROOT, artDir, fighter: 'wiz', move: 'jab', pose: p.id, input: m1RawPath, allowIncompleteMove: true });
  }
  const jabDir = path.join(artDir, 'frames', 'jab');
  const jabJsonPath = path.join(jabDir, 'move.json');
  const jabMove = JSON.parse(fs.readFileSync(jabJsonPath, 'utf8'));
  fs.renameSync(path.join(jabDir, '004_smear.png'), path.join(jabDir, '004.png'));
  jabMove.poses[3].id = 'jab_04';
  jabMove.poses[3].file = '004.png';
  jabMove.timeline = jabMove.timeline.map(e => (e.pose === 'jab_04_smear' ? { ...e, pose: 'jab_04' } : e));
  fs.writeFileSync(jabJsonPath, JSON.stringify(jabMove, null, 2));

  const walkTpl = JSON.parse(fs.readFileSync(path.join(ROOT, 'art', 'templates', 'quirky', 'walk', 'template.json'), 'utf8'));
  for (const p of walkTpl.poses) {
    registerFrame({ rootDir: ROOT, artDir, fighter: 'wiz', move: 'walk', pose: p.id, input: m1RawPath, allowIncompleteMove: true });
  }
  const walkMoveM1 = JSON.parse(fs.readFileSync(moveJsonPath, 'utf8'));
  fs.copyFileSync(path.join(walkDir, '005.png'), path.join(walkDir, '009.png'));
  fs.copyFileSync(path.join(walkDir, '002.png'), path.join(walkDir, '010.png'));
  walkMoveM1.poses.push({ ...walkMoveM1.poses[4], id: 'walk_09', file: '009.png', celNumber: 9 });
  walkMoveM1.poses.push({ ...walkMoveM1.poses[1], id: 'walk_02_t2', file: '010.png', celNumber: 10 });
  walkMoveM1.timeline.push(
    { tick: walkMoveM1.cycleTicks, duration: 2, pose: 'walk_09', phase: 'contact', footPlantTick: true, brakeTick: false, dust: true },
    { tick: walkMoveM1.cycleTicks + 2, duration: 2, pose: 'walk_02_t2', phase: 'anticipation', footPlantTick: false, brakeTick: false, dust: false }
  );
  walkMoveM1.cycleTicks += 4;
  fs.writeFileSync(moveJsonPath, JSON.stringify(walkMoveM1, null, 2));

  const jabUnflagged = ['001.png', '002.png', '003.png', '005.png', '006.png', '007.png', '008.png']
    .map(f => [path.join(jabDir, f), sha256File(path.join(jabDir, f))]);
  const walkUnflagged = ['001.png', '002.png', '003.png', '004.png', '005.png', '006.png', '007.png', '008.png']
    .map(f => [path.join(walkDir, f), sha256File(path.join(walkDir, f))]);

  repairFrame({ rootDir: ROOT, artDir, fighter: 'wiz', move: 'jab', tick: 3, pose: 'jab_04', raw: rawPath });
  repairFrame({ rootDir: ROOT, artDir, fighter: 'wiz', move: 'walk', tick: walkMoveM1.cycleTicks - 4, pose: 'walk_09', raw: rawPath });
  repairFrame({ rootDir: ROOT, artDir, fighter: 'wiz', move: 'walk', tick: walkMoveM1.cycleTicks - 2, pose: 'walk_02_t2', raw: rawPath });

  for (const [p, h] of [...jabUnflagged, ...walkUnflagged]) {
    assert.equal(sha256File(p), h, `Unflagged PNG mutated: ${p}`);
  }
  const afterJabM1 = JSON.parse(fs.readFileSync(jabJsonPath, 'utf8'));
  assert.equal(afterJabM1.poses[3].id, 'jab_04');
  assert.equal(afterJabM1.poses[3].file, '004.png');
  assert.equal(afterJabM1.poses[3].smear, true);
  assert.deepEqual(afterJabM1.timeline, jabMove.timeline);
  assert.deepEqual(afterJabM1.boxes, jabMove.boxes);

  const afterWalkM1 = JSON.parse(fs.readFileSync(moveJsonPath, 'utf8'));
  assert.equal(afterWalkM1.poses[8].id, 'walk_09');
  assert.equal(afterWalkM1.poses[8].footPlant.planted, 'lead');
  assert.equal(afterWalkM1.poses[9].id, 'walk_02_t2');
  assert.deepEqual(afterWalkM1.timeline, walkMoveM1.timeline);
  assert.deepEqual(afterWalkM1.boxes, walkMoveM1.boxes);

  validateFighterDir(artDir, { allowPartial: true, expectedId: 'wiz' });
});

test('11. full 6-move incremental registration preserves jab/kick hitboxes in reverse order, exits fallback timeline cleanly, and passes validateFighterDir + pack', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-full-6moves-');
  const raw = makeSyntheticFighterRaw({ w: 256, h: 256, bg: 'white', leftSoleCenterFrac: 0.32, rightSoleCenterFrac: 0.68, soleHalfWidth: 14 });
  const rawPath = path.join(tmp, 'raw.png');
  fs.writeFileSync(rawPath, raw.png);

  // Verify synthetic fallback timeline transitions cleanly to real template timeline on walk-stop
  const fallbackArtDir = path.join(tmp, 'art-fallback', 'wiz');
  registerFrame({ rootDir: ROOT, artDir: fallbackArtDir, fighter: 'wiz', move: 'guard', pose: 'guard_01', input: rawPath, allowIncompleteMove: true });
  const fbStep1 = registerFrame({ rootDir: ROOT, artDir: fallbackArtDir, fighter: 'wiz', move: 'walk-stop', pose: 'walk_stop_01_t0', input: rawPath, allowIncompleteMove: true });
  assert.equal(fbStep1.moveMeta.timeline[0].pose, 'walk_stop_01_t0');
  const fbStep2 = registerFrame({ rootDir: ROOT, artDir: fallbackArtDir, fighter: 'wiz', move: 'walk-stop', pose: 'walk_stop_02', input: rawPath, allowIncompleteMove: true });
  assert.equal(fbStep2.moveMeta.timeline.length, 1);
  assert.equal(fbStep2.moveMeta.timeline[0].pose, 'walk_stop_02');
  assert.equal(fbStep2.moveMeta.timeline[0].phase, 'brake');

  // Incrementally register all 44 poses across all 6 covered moves on wiz (pure PNG+JSON)
  const artDir = path.join(tmp, 'art', 'wiz');
  fs.mkdirSync(artDir, { recursive: true });

  const reverseMoves = new Set(['jab', 'kick', 'walk-stop']);
  let totalPoses = 0;
  for (const moveName of ['guard', 'walk', 'walk-stop', 'jump', 'jab', 'kick']) {
    const tpl = JSON.parse(fs.readFileSync(path.join(ROOT, 'art', 'templates', 'quirky', moveName, 'template.json'), 'utf8'));
    const orderedPoses = reverseMoves.has(moveName) ? tpl.poses.slice().reverse() : tpl.poses;
    for (const p of orderedPoses) {
      registerFrame({
        rootDir: ROOT,
        artDir,
        fighter: 'wiz',
        move: moveName,
        pose: p.id,
        input: rawPath,
        allowIncompleteMove: true
      });
      totalPoses++;
    }
  }
  assert.equal(totalPoses, 44);

  const jabMeta = JSON.parse(fs.readFileSync(path.join(artDir, 'frames', 'jab', 'move.json'), 'utf8'));
  const kickMeta = JSON.parse(fs.readFileSync(path.join(artDir, 'frames', 'kick', 'move.json'), 'utf8'));
  assert.ok(jabMeta.boxes.hit.length >= 1, 'jab retains hitboxes after reverse incremental registration');
  assert.equal(jabMeta.boxes.hit[0].startTick, 4);
  assert.equal(jabMeta.boxes.hit[0].endTick, 7);
  assert.ok(kickMeta.boxes.hit.length >= 1, 'kick retains hitboxes after reverse incremental registration');
  assert.equal(kickMeta.boxes.hit[0].startTick, 8);
  assert.equal(kickMeta.boxes.hit[0].endTick, 13);

  validateFighterDir(artDir, { allowPartial: false, expectedId: 'wiz' });

  const outSrcDir = path.join(tmp, 'src');
  pack('wiz', { rootDir: ROOT, artDir, outDir: outSrcDir, allowPartial: false });
  const framesCode = fs.readFileSync(path.join(outSrcDir, 'wiz-frames.js'), 'utf8');
  const ctx = vm.createContext({ FF: {} });
  vm.runInContext(framesCode, ctx);
  for (const moveName of ['guard', 'walk', 'walk-stop', 'jump', 'jab', 'kick']) {
    assert.ok(ctx.FF.wizMeta.moves[moveName], `FF.wizMeta.moves.${moveName} compiled`);
  }
});

test('12. repair and registration preserve stage calibration and smear polarity on M1-exported rex and wiz', (t) => {
  const quirkyJabTpl = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'art', 'templates', 'quirky', 'jab', 'template.json'), 'utf8')
  );
  assert.equal(
    resolveTemplatePose(quirkyJabTpl, { id: 'jab_03', smear: true }, 2, 7).id,
    'jab_04_smear',
    'M1 smear pose jab_03 must resolve to template smear pose rather than non-smear jab_03'
  );
  assert.equal(
    resolveTemplatePose(quirkyJabTpl, { id: 'jab_04', smear: false }, 3, 7).smear,
    false,
    'Non-smear pose jab_04 must not resolve to jab_04_smear'
  );
  const nonSmearWithCel = resolveTemplatePose(quirkyJabTpl, { id: 'jab_04', smear: false, celNumber: 4 }, 3, 7);
  assert.equal(nonSmearWithCel.smear, false, 'Non-smear pose jab_04 with celNumber=4 must preserve smear=false');
  assert.notEqual(nonSmearWithCel.id, 'jab_04_smear', 'Non-smear pose jab_04 with celNumber=4 must not resolve to jab_04_smear');
  const nonSmearWithUnmatchedPlant = resolveTemplatePose(
    quirkyJabTpl,
    { id: 'jab_04', smear: false, celNumber: 4, footPlant: { planted: 'rear' } },
    3,
    7
  );
  assert.equal(nonSmearWithUnmatchedPlant.smear, false, 'Non-smear pose jab_04 with celNumber=4 and unmatched footPlant must preserve smear=false');
  assert.notEqual(nonSmearWithUnmatchedPlant.id, 'jab_04_smear', 'Non-smear pose jab_04 with celNumber=4 and unmatched footPlant must not resolve to jab_04_smear');

  const wrapOnGreen = (pngBuf, scaleX = 1) => {
    const src = decodePng(pngBuf, { alphaCutoff: 64, requireTransparency: true, requireRgba: true });
    const innerW = Math.max(1, Math.round(src.w * scaleX));
    const innerH = src.h;
    const pad = 16;
    const outW = innerW + pad * 2;
    const outH = innerH + pad * 2;
    const out = Buffer.alloc(outW * outH * 4);
    for (let i = 0; i < out.length; i += 4) {
      out[i] = 0; out[i + 1] = 255; out[i + 2] = 0; out[i + 3] = 255;
    }
    for (let y = 0; y < innerH; y++) {
      for (let x = 0; x < innerW; x++) {
        const sx = Math.min(src.w - 1, Math.floor(x / scaleX));
        const si = (y * src.w + sx) * 4;
        if (src.pixels[si + 3] >= 64) {
          const di = ((y + pad) * outW + (x + pad)) * 4;
          out[di] = src.pixels[si];
          out[di + 1] = src.pixels[si + 1];
          out[di + 2] = src.pixels[si + 2];
          out[di + 3] = 255;
        }
      }
    }
    return encodePng(outW, outH, out);
  };

  for (const id of ['rex', 'wiz']) {
    const tmp = makeTempDir(t, `ff-m2-m1-${id}-`);
    const srcDir = path.join(tmp, 'src');
    const artDir = path.join(tmp, 'art', id);
    fs.mkdirSync(srcDir, { recursive: true });
    fs.mkdirSync(artDir, { recursive: true });
    for (const f of ['sim.js', 'cels.js', 'emissions.js', 'stance.js', `${id}-frames.js`, `${id}.js`]) {
      fs.copyFileSync(path.join(ROOT, 'src', f), path.join(srcDir, f));
    }
    for (const entry of fs.readdirSync(path.join(ROOT, 'art', id), { withFileTypes: true })) {
      if (entry.isFile() && (entry.name.endsWith('.webp') || entry.name === 'layout.json')) {
        fs.copyFileSync(path.join(ROOT, 'art', id, entry.name), path.join(artDir, entry.name));
      }
    }

    exportFighterToPng(id, { rootDir: tmp, force: true });

    const jabDir = path.join(artDir, 'frames', 'jab');
    const moveJsonPath = path.join(jabDir, 'move.json');
    const beforeMove = JSON.parse(fs.readFileSync(moveJsonPath, 'utf8'));
    const smearEntry = beforeMove.timeline.find(entry => entry.phase === 'smear');
    assert.ok(smearEntry, `${id}: exported jab must have a smear entry`);
    const targetPoseId = smearEntry.pose;
    const beforePose = beforeMove.poses.find(pose => pose.id === targetPoseId);
    const pngFile = beforePose.file;
    const unflaggedHashes = new Map(
      beforeMove.poses
        .filter(p => p.id !== targetPoseId)
        .map(p => [p.file, sha256File(path.join(jabDir, p.file))])
    );

    const celPath = path.join(jabDir, pngFile);
    const celBuf = fs.readFileSync(celPath);
    const fighterMeta = JSON.parse(fs.readFileSync(path.join(artDir, 'fighter.json'), 'utf8'));
    const atlas = createAtlas(fighterMeta.density);
    const beforeImage = decodePng(celBuf, { alphaCutoff: 64 });
    const beforeCell = trimPng(beforeImage);
    const beforeSpec = poseToSpec(beforeCell, beforePose, beforeMove, fighterMeta);
    const beforeRect = atlas.add(beforeImage, beforeCell, beforeSpec);
    const wrappedPath = path.join(tmp, `${id}_${targetPoseId}_green.png`);
    fs.writeFileSync(wrappedPath, wrapOnGreen(celBuf, 1));

    const rep = repairFrame({
      rootDir: ROOT,
      artDir,
      fighter: id,
      move: 'jab',
      pose: targetPoseId,
      raw: wrappedPath
    });
    assert.equal(rep.updatedPose.id, targetPoseId);
    assert.equal(rep.updatedPose.file, pngFile);
    assert.equal(rep.updatedPose.smear, true);
    assert.equal(rep.updatedPose.scale, beforeSpec[0] / beforeCell.height);
    assert.equal(rep.updatedPose.visibleHeight, beforeSpec[0]);
    assert.equal(rep.updatedPose.footPlant.planted, beforePose.footPlant.planted);
    assert.equal(rep.updatedPose.footPlant.anchorX, beforePose.footPlant.anchorX);
    assert.equal(rep.updatedPose.footPlant.anchorY, beforePose.footPlant.anchorY);

    const afterMove = JSON.parse(fs.readFileSync(moveJsonPath, 'utf8'));
    const afterImage = decodePng(fs.readFileSync(celPath), { alphaCutoff: 64 });
    const afterCell = trimPng(afterImage);
    const afterSpec = poseToSpec(afterCell, rep.updatedPose, afterMove, fighterMeta);
    const afterRect = atlas.add(afterImage, afterCell, afterSpec);
    assert.deepEqual(afterRect.slice(2, 4), beforeRect.slice(2, 4), `${id}: packed drawing dimensions`);
    assert.ok(Math.abs(afterRect[4] - beforeRect[4]) <= 1, `${id}: packed pivot x ${afterRect[4]} vs ${beforeRect[4]}`);
    assert.ok(Math.abs(afterRect[5] - beforeRect[5]) <= 1, `${id}: packed pivot y ${afterRect[5]} vs ${beforeRect[5]}`);
    assert.deepEqual(afterMove.timeline, beforeMove.timeline);
    assert.deepEqual(afterMove.boxes, beforeMove.boxes);
    for (const [file, hash] of unflaggedHashes.entries()) {
      assert.equal(sha256File(path.join(jabDir, file)), hash, `${id}: unflagged ${file} mutated`);
    }
    validateFighterDir(artDir, { allowPartial: true, expectedId: id });

    if (id === 'rex') {
      const bloatPath = path.join(tmp, `rex_${targetPoseId}_bloat.png`);
      fs.writeFileSync(bloatPath, wrapOnGreen(celBuf, 1.6));
      assert.throws(() => registerFrame({
        rootDir: ROOT,
        artDir,
        fighter: 'rex',
        move: 'jab',
        pose: targetPoseId,
        templatePose: 'jab_04_smear',
        input: bloatPath,
        allowIncompleteMove: true,
        dryRun: true
      }), /standing volume drift/);
    }
  }
});

test('13. matteBackground and registerFrame clear cwebp -q 80 and 1px-AA enclosed #00BFFF and #00FF00 pockets while preserving emerald and trim', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-pocket-');

  const buildPocketSprite = (bgRgb, aaRingRgb = null) => {
    const w = 256, h = 256;
    const buf = Buffer.alloc(w * h * 4);
    const fillRect = (rx, ry, rw, rh, rgba) => {
      for (let y = ry; y < ry + rh; y++) {
        for (let x = rx; x < rx + rw; x++) {
          const i = (y * w + x) * 4;
          buf[i] = rgba[0]; buf[i + 1] = rgba[1]; buf[i + 2] = rgba[2]; buf[i + 3] = rgba[3];
        }
      }
    };
    fillRect(0, 0, w, h, bgRgb);
    // Closed dark ink silhouette with two grounded soles
    fillRect(88, 28, 80, 44, [20, 18, 28, 255]);
    fillRect(68, 70, 120, 110, [20, 18, 28, 255]);
    fillRect(72, 176, 32, 56, [20, 18, 28, 255]);
    fillRect(152, 176, 32, 56, [20, 18, 28, 255]);
    // Interior details: #FFFFFF eye, #CCCCCC highlight, emerald [0,160,80], #18D830 trim
    fillRect(123, 42, 10, 10, [255, 255, 255, 255]);
    fillRect(80, 126, 10, 10, [204, 204, 204, 255]);
    fillRect(80, 96, 10, 10, [0, 160, 80, 255]);
    fillRect(156, 96, 10, 10, [24, 216, 48, 255]);
    // Enclosed 20x20 background pocket (with optional 1px AA ring surrounding it)
    if (aaRingRgb) fillRect(117, 95, 22, 22, aaRingRgb);
    fillRect(118, 96, 20, 20, bgRgb);
    return { w, h, png: encodePng(w, h, buf) };
  };

  const alphaAt = (img, x, y) => img.pixels[(y * img.w + x) * 4 + 3];

  // (a) cwebp -q 80 for both #00BFFF (pep / chroma) and #00FF00 (wiz / green)
  for (const { label, fighter, bgRgb, expectedMode } of [
    { label: 'cyan_00BFFF', fighter: 'pep', bgRgb: [0, 191, 255, 255], expectedMode: 'chroma' },
    { label: 'green_00FF00', fighter: 'wiz', bgRgb: [0, 255, 0, 255], expectedMode: 'green' }
  ]) {
    const sprite = buildPocketSprite(bgRgb);
    const pngPath = path.join(tmp, `${label}.png`);
    const webpPath = path.join(tmp, `${label}_q80.webp`);
    fs.writeFileSync(pngPath, sprite.png);
    execFileSync('cwebp', ['-quiet', '-q', '80', pngPath, '-o', webpPath]);

    const decoded = decodeRawImage(webpPath);
    const matted = matteBackground(decoded, { bgMode: 'auto' });
    assert.equal(matted.mode, expectedMode, `${label}: expected mode ${expectedMode}`);

    for (let y = 96; y < 116; y++) {
      for (let x = 118; x < 138; x++) {
        assert.equal(alphaAt(matted, x, y), 0, `${label} q80: enclosed pocket pixel (${x},${y}) remained opaque`);
      }
    }
    for (const [patchName, x0, y0] of [
      ['emerald', 82, 98],
      ['trim_18D830', 158, 98],
      ['white_eye', 125, 44],
      ['gray_CCCCCC', 82, 128]
    ]) {
      for (let dy = 0; dy < 6; dy++) {
        for (let dx = 0; dx < 6; dx++) {
          assert.equal(alphaAt(matted, x0 + dx, y0 + dy), 255, `${label} q80: ${patchName} erased at (${x0 + dx},${y0 + dy})`);
        }
      }
    }

    const reg = registerFrame({
      rootDir: ROOT,
      artDir: path.join(tmp, 'art', fighter),
      fighter,
      move: 'guard',
      pose: 'guard_01',
      input: webpPath,
      bgMode: 'auto',
      allowIncompleteMove: true
    });
    assert.equal(reg.mattedMode, expectedMode);
    const regPng = decodePng(reg.pngOutPath, { alphaCutoff: 64, requireTransparency: true, requireRgba: true });
    let sawEmerald = false;
    let sawTrim = false;
    let sawWhite = false;
    let sawGray = false;
    let sawBgLeak = false;
    for (let i = 0; i < regPng.pixels.length; i += 4) {
      if (regPng.pixels[i + 3] !== 255) continue;
      const r = regPng.pixels[i], g = regPng.pixels[i + 1], b = regPng.pixels[i + 2];
      if (r <= 18 && Math.abs(g - 160) <= 22 && Math.abs(b - 80) <= 22) sawEmerald = true;
      if (Math.abs(r - 24) <= 24 && Math.abs(g - 216) <= 24 && Math.abs(b - 48) <= 24) sawTrim = true;
      if (r >= 240 && g >= 240 && b >= 240) sawWhite = true;
      if (Math.abs(r - 204) <= 18 && Math.abs(g - 204) <= 18 && Math.abs(b - 204) <= 18) sawGray = true;
      if (Math.hypot(r - bgRgb[0], g - bgRgb[1], b - bgRgb[2]) <= 32) sawBgLeak = true;
    }
    assert.ok(sawEmerald, `${label} registerFrame: emerald [0,160,80] survived`);
    assert.ok(sawTrim, `${label} registerFrame: #18D830 trim survived`);
    assert.ok(sawWhite, `${label} registerFrame: #FFFFFF survived`);
    assert.ok(sawGray, `${label} registerFrame: #CCCCCC survived`);
    assert.equal(sawBgLeak, false, `${label} registerFrame: background pocket leaked`);
  }

  // (b) Lossless PNG 20x20 enclosed pockets with 1px AA rings
  for (const { label, bgRgb, aaRingRgb, expectedMode } of [
    { label: 'green_aa', bgRgb: [0, 255, 0, 255], aaRingRgb: [10, 180, 14, 255], expectedMode: 'green' },
    { label: 'cyan_aa', bgRgb: [0, 191, 255, 255], aaRingRgb: [10, 150, 200, 255], expectedMode: 'chroma' }
  ]) {
    const sprite = buildPocketSprite(bgRgb, aaRingRgb);
    const pngPath = path.join(tmp, `${label}.png`);
    fs.writeFileSync(pngPath, sprite.png);
    const decoded = decodeRawImage(pngPath);
    const matted = matteBackground(decoded, { bgMode: 'auto' });
    assert.equal(matted.mode, expectedMode);
    for (let y = 95; y < 117; y++) {
      for (let x = 117; x < 139; x++) {
        assert.equal(alphaAt(matted, x, y), 0, `${label}: pocket/AA pixel (${x},${y}) remained opaque`);
      }
    }
    assert.equal(alphaAt(matted, 85, 100), 255, `${label}: emerald [0,160,80] preserved`);
    assert.equal(alphaAt(matted, 160, 100), 255, `${label}: #18D830 trim preserved`);
    assert.equal(alphaAt(matted, 128, 46), 255, `${label}: #FFFFFF eye preserved`);
    assert.equal(alphaAt(matted, 85, 130), 255, `${label}: #CCCCCC highlight preserved`);
  }
});

test('14. load-env is strictly opt-in, preserves explicit empty/existing env values, and critic.js does not auto-load .env', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-env-');
  const envFile = path.join(tmp, '.env');
  fs.writeFileSync(envFile, [
    '# comment line',
    'DUMMY_UNSET=from_dotenv',
    'export DUMMY_QUOTED="quoted value"',
    'DUMMY_SINGLE=\'single value\'',
    'DUMMY_EMPTY_KEEP=should_not_override_empty',
    'DUMMY_EXISTING=should_not_override_existing'
  ].join('\n'));

  // Without opt-in flags, maybeLoadEnv is a strict no-op
  const noOptEnv = {};
  const noOptRes = maybeLoadEnv({}, tmp, noOptEnv);
  assert.equal(noOptRes.loaded, false);
  assert.equal(noOptEnv.DUMMY_UNSET, undefined);

  // With loadEnv: true, only undefined keys are populated
  const optEnv = { DUMMY_EMPTY_KEEP: '', DUMMY_EXISTING: 'keep_me' };
  const optRes = maybeLoadEnv({ loadEnv: true }, tmp, optEnv);
  assert.equal(optRes.loaded, true);
  assert.equal(optEnv.DUMMY_UNSET, 'from_dotenv');
  assert.equal(optEnv.DUMMY_QUOTED, 'quoted value');
  assert.equal(optEnv.DUMMY_SINGLE, 'single value');
  assert.equal(optEnv.DUMMY_EMPTY_KEEP, '');
  assert.equal(optEnv.DUMMY_EXISTING, 'keep_me');

  // Direct loadEnvFile on custom path + FF_LOAD_ENV=1 opt-in
  const customPath = path.join(tmp, 'custom.env');
  fs.writeFileSync(customPath, 'CUSTOM_A=abc # trailing comment\n');
  const flagEnv = { FF_LOAD_ENV: '1' };
  const customRes = maybeLoadEnv({ envFile: customPath }, tmp, flagEnv);
  assert.equal(customRes.loaded, true);
  assert.equal(flagEnv.CUSTOM_A, 'abc');
  const directRes = loadEnvFile(path.join(tmp, 'missing.env'), {});
  assert.equal(directRes.loaded, false);
  const explicitTarget = { allowedKeys: [], targetEnv: {} };
  loadEnvFile(customPath, explicitTarget);
  assert.equal(explicitTarget.CUSTOM_A, 'abc');
  assert.deepEqual(explicitTarget.targetEnv, {});

  // critic.js --mode api must still fail fast in ROOT without opt-in --load-env
  const criticOut = path.join(tmp, 'critic_no_dir', 'critic_verdict.json');
  const criticProc = spawnSync(
    process.execPath,
    [path.join(ROOT, 'tools', 'qc', 'critic.js'), 'rex', '--mode', 'api', '--out', criticOut],
    {
      cwd: ROOT,
      env: makeHermeticEnv({ GEMINI_API_KEY: '', GOOGLE_API_KEY: '' }),
      encoding: 'utf8'
    }
  );
  assert.notEqual(criticProc.status, 0);
  assert.match(criticProc.stderr, /GEMINI_API_KEY/);
  assert.equal(fs.existsSync(path.dirname(criticOut)), false);
});

test('15. gen-fighter and repair-frame enforce --api-backend openai vs auto credential guards and validate backends before creating dirs', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-openai-guard-');
  const artDir = path.join(tmp, 'art', 'wiz');
  seedWizBase(artDir, { includeWalk: true });

  // (a) gen-fighter --api-backend openai requires OPENAI_API_KEY (not GEMINI_API_KEY)
  const outOpenAiFail = path.join(tmp, 'gen-openai-fail');
  const envNoOpenAi = makeHermeticEnv({ GEMINI_API_KEY: 'dummy-gemini-value' }, ['OPENAI_API_KEY']);
  const procOpenAiFail = spawnSync(
    process.execPath,
    [path.join(ROOT, 'tools', 'gen-fighter.js'), '--mode', 'api', '--api-backend', 'openai', 'wiz', '--out-dir', outOpenAiFail],
    { env: envNoOpenAi, encoding: 'utf8' }
  );
  assert.notEqual(procOpenAiFail.status, 0);
  assert.match(procOpenAiFail.stderr, /OPENAI_API_KEY/);
  assert.doesNotMatch(procOpenAiFail.stderr, /GEMINI_API_KEY/);
  assert.equal(fs.existsSync(outOpenAiFail), false);

  // (b) gen-fighter --mode api (default auto) still requires GEMINI_API_KEY even when OPENAI_API_KEY is present
  const outAutoFail = path.join(tmp, 'gen-auto-fail');
  const envOnlyOpenAi = makeHermeticEnv({ OPENAI_API_KEY: 'dummy-openai-value' }, ['GEMINI_API_KEY', 'GOOGLE_API_KEY']);
  const procAutoFail = spawnSync(
    process.execPath,
    [path.join(ROOT, 'tools', 'gen-fighter.js'), '--mode', 'api', 'wiz', '--out-dir', outAutoFail],
    { env: envOnlyOpenAi, encoding: 'utf8' }
  );
  assert.notEqual(procAutoFail.status, 0);
  assert.match(procAutoFail.stderr, /GEMINI_API_KEY/);
  assert.equal(fs.existsSync(outAutoFail), false);

  // (c) repair-frame --api-backend openai requires OPENAI_API_KEY
  const repOpenAiFail = path.join(tmp, 'rep-openai-fail');
  const procRepFail = spawnSync(
    process.execPath,
    [
      path.join(ROOT, 'tools', 'repair-frame.js'),
      '--fighter', 'wiz', '--art-dir', artDir,
      '--move', 'walk', '--pose', 'walk_02',
      '--mode', 'api', '--api-backend', 'openai',
      '--out-dir', repOpenAiFail
    ],
    { env: envNoOpenAi, encoding: 'utf8' }
  );
  assert.notEqual(procRepFail.status, 0);
  assert.match(procRepFail.stderr, /OPENAI_API_KEY/);
  assert.equal(fs.existsSync(repOpenAiFail), false);

  // (d) Invalid --api-backend is rejected before directory creation
  const outBadBackend = path.join(tmp, 'bad-backend-dir');
  assert.throws(() => genFighter({
    fighter: 'wiz',
    mode: 'manifest',
    apiBackend: 'bogus',
    outDir: outBadBackend,
    rootDir: ROOT
  }), /Invalid --api-backend/);
  assert.equal(fs.existsSync(outBadBackend), false);

  assert.throws(() => repairFrame({
    fighter: 'wiz',
    artDir,
    move: 'walk',
    pose: 'walk_02',
    mode: 'manifest',
    apiBackend: 'bogus',
    outDir: outBadBackend,
    rootDir: ROOT
  }), /Invalid --api-backend/);
  assert.equal(fs.existsSync(outBadBackend), false);
});

test('16. gen-fighter --mode manifest emits corrected MODEL_SHEETS landmarks for pep/pin/sku and register-frame routes transparent PNGs under bgMode green/chroma', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-landmarks-');

  const pepPrompt = genFighter({ fighter: 'pep', mode: 'manifest', moves: 'guard', poses: 'guard_01', outDir: path.join(tmp, 'pep'), rootDir: ROOT })
    .manifest.jobs[0].prompt;
  assert.match(pepPrompt, /sleeveless singlet/i);
  assert.match(pepPrompt, /gold V-chevron/i);
  assert.doesNotMatch(pepPrompt, /muscular bare torso/i);

  const pinPrompt = genFighter({ fighter: 'pin', mode: 'manifest', moves: 'guard', poses: 'guard_01', outDir: path.join(tmp, 'pin'), rootDir: ROOT })
    .manifest.jobs[0].prompt;
  assert.match(pinPrompt, /NO poncho/);
  assert.match(pinPrompt, /crimson\/rust-red vest/i);
  assert.doesNotMatch(pinPrompt, /poncho trim/i);

  const skuPrompt = genFighter({ fighter: 'sku', mode: 'manifest', moves: 'guard', poses: 'guard_01', outDir: path.join(tmp, 'sku'), rootDir: ROOT })
    .manifest.jobs[0].prompt;
  assert.match(skuPrompt, /muscular bare tan chest\/torso/i);
  assert.match(skuPrompt, /skunk ears/i);
  assert.doesNotMatch(skuPrompt, /dark agile suit/i);

  // Transparent RGBA PNG passed with --bg-mode green or --bg-mode chroma routes to transparent alpha-snap
  const transparentRaw = makeSyntheticFighterRaw({ w: 256, h: 256, bg: 'transparent' });
  const transparentPath = path.join(tmp, 'already_transparent.png');
  fs.writeFileSync(transparentPath, transparentRaw.png);

  for (const bgMode of ['green', 'chroma']) {
    const decoded = decodeRawImage(transparentPath);
    const matted = matteBackground(decoded, { bgMode });
    assert.equal(matted.mode, 'transparent');

    const reg = registerFrame({
      rootDir: ROOT,
      artDir: path.join(tmp, `art_${bgMode}`, 'sku'),
      fighter: 'sku',
      move: 'guard',
      pose: 'guard_01',
      input: transparentPath,
      bgMode,
      allowIncompleteMove: true
    });
    assert.equal(reg.mattedMode, 'transparent');
  }
});

test('17. genai_image_runner.py resolves backends, extracts 3.12.0 interaction bytes, detects 402 exhaustion, omits input_fidelity on gpt-image-2.6-sunburst, and falls back Gemini 402 -> OpenAI offline', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-py-runner-');
  const pyScriptPath = path.join(tmp, 'check_runner.py');
  fs.writeFileSync(pyScriptPath, `
import base64
import io
import json
import sys
import types as pytypes
from pathlib import Path
from PIL import Image

sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'tools'))})
import genai_image_runner as runner

# 1. Defaults & resolve_backend
assert runner.DEFAULT_GEMINI_IMAGE_MODEL == "gemini-nano-banana-3"
assert runner.DEFAULT_OPENAI_IMAGE_MODEL == "gpt-image-2.6-sunburst"
assert runner.resolve_backend("gemini-nano-banana-3", "auto") == "generate_content"
assert runner.resolve_backend("gpt-image-2.6-sunburst", "auto") == "openai"
assert runner.resolve_backend("gemini-nano-banana-3", "interactions") == "interactions"
assert runner.resolve_backend("gemini-nano-banana-3", "openai") == "openai"

# 2. extract_image_bytes_from_interaction for google-genai==3.12.0 output_image, steps, and legacy outputs
png_buf = io.BytesIO()
Image.new("RGBA", (8, 8), (10, 20, 30, 255)).save(png_buf, format="PNG")
raw_png = png_buf.getvalue()
b64_png = base64.b64encode(raw_png).decode("ascii")

obj_out_img = pytypes.SimpleNamespace(output_image=pytypes.SimpleNamespace(type="image", data=b64_png), steps=None, outputs=None)
assert runner.extract_image_bytes_from_interaction(obj_out_img) == raw_png

obj_steps = pytypes.SimpleNamespace(
    output_image=None,
    steps=[pytypes.SimpleNamespace(content=[pytypes.SimpleNamespace(type="image", data=raw_png)])],
    outputs=None,
)
assert runner.extract_image_bytes_from_interaction(obj_steps) == raw_png

obj_legacy = pytypes.SimpleNamespace(
    output_image=None,
    steps=None,
    outputs=[pytypes.SimpleNamespace(type="image", data=b64_png)],
)
assert runner.extract_image_bytes_from_interaction(obj_legacy) == raw_png

# 3. is_gemini_402_exhausted distinguishes 402 credit exhaustion from transient 429
from google.genai import errors as genai_errors
err_402 = genai_errors.APIError(402, {"error": {"code": 402, "status": "RESOURCE_EXHAUSTED", "message": "Credits depleted"}})
assert runner.is_gemini_402_exhausted(err_402) is True

err_gaos_402 = type("FakeGaosErr", (Exception,), {"status_code": 402, "message": "exhausted", "body": "{}"})()
assert runner.is_gemini_402_exhausted(err_gaos_402) is True

err_429 = genai_errors.APIError(429, {"error": {"code": 429, "status": "RESOURCE_EXHAUSTED", "message": "Rate limit"}})
assert runner.is_gemini_402_exhausted(err_429) is False

err_msg = RuntimeError("Your prepayment credits are depleted")
assert runner.is_gemini_402_exhausted(err_msg) is True

# 4. run_openai_edit passes gpt-image-2.6-sunburst without input_fidelity/response_format and appends transparent override
ref_path = Path(${JSON.stringify(tmp)}) / "ref.png"
ref_path.write_bytes(raw_png)

calls = []
class FakeImages:
    def edit(self, **kwargs):
        calls.append(kwargs)
        return pytypes.SimpleNamespace(data=[pytypes.SimpleNamespace(b64_json=b64_png)])

fake_openai = pytypes.SimpleNamespace(images=FakeImages())
out1 = Path(${JSON.stringify(tmp)}) / "openai_out.png"
runner.run_openai_edit(
    fake_openai,
    {
        "jobId": "sku__guard__guard_01",
        "prompt": "Draw Smudge",
        "aspectRatio": "1:1",
        "referenceImages": [str(ref_path)],
        "rawOutputPath": str(out1),
    },
    openai_model="gpt-image-2.6-sunburst",
    openai_background="transparent",
    openai_quality="high",
    overwrite=True,
)
assert len(calls) == 1
kw = calls[0]
assert kw["model"] == "gpt-image-2.6-sunburst"
assert "input_fidelity" not in kw
assert "response_format" not in kw
assert kw["background"] == "transparent"
assert kw["output_format"] == "png"
assert kw["quality"] == "high"
assert kw["size"] == "1024x1024"
assert "[BACKGROUND OVERRIDE" in kw["prompt"]
assert out1.exists()
assert Image.open(out1).mode == "RGBA"

# 5. main() 402 fallback switches batch-sticky to OpenAI without leaking keys
import os
os.environ["GEMINI_API_KEY"] = "dummy-gemini-test-only"
os.environ["OPENAI_API_KEY"] = "dummy-openai-test-only"

manifest_path = Path(${JSON.stringify(tmp)}) / "manifest.json"
job1_out = Path(${JSON.stringify(tmp)}) / "job1.png"
job2_out = Path(${JSON.stringify(tmp)}) / "job2.png"
manifest_path.write_text(json.dumps({
    "noVideoGeneration": True,
    "jobs": [
        {"jobId": "sku__guard__guard_01", "prompt": "p1", "aspectRatio": "1:1", "referenceImages": [str(ref_path)], "rawOutputPath": str(job1_out)},
        {"jobId": "sku__guard__guard_02", "prompt": "p2", "aspectRatio": "1:1", "referenceImages": [str(ref_path)], "rawOutputPath": str(job2_out)},
    ],
}), encoding="utf-8")

counts = {"gemini": 0, "openai": 0}
class FakeGeminiModels:
    def generate_content(self, **kwargs):
        counts["gemini"] += 1
        raise err_402

class FakeGeminiClient:
    def __init__(self, **kwargs):
        self.models = FakeGeminiModels()

class FakeOpenAIClient:
    def __init__(self, **kwargs):
        self.images = self
    def edit(self, **kwargs):
        counts["openai"] += 1
        return pytypes.SimpleNamespace(data=[pytypes.SimpleNamespace(b64_json=b64_png)])

import google.genai as ggenai
import openai as oai
orig_gclient = ggenai.Client
orig_oclient = oai.OpenAI
ggenai.Client = FakeGeminiClient
oai.OpenAI = FakeOpenAIClient
try:
    rc = runner.main(["--manifest", str(manifest_path), "--reference-root", str(ref_path.parent), "--output-root", str(job1_out.parent)])
    assert rc == 0
finally:
    ggenai.Client = orig_gclient
    oai.OpenAI = orig_oclient

assert counts["gemini"] == 1, f"expected 1 gemini attempt before sticky fallback, got {counts['gemini']}"
assert counts["openai"] == 2, f"expected 2 openai calls after sticky fallback, got {counts['openai']}"
assert job1_out.exists() and job2_out.exists()
print("PY_RUNNER_OK")
`);

  const proc = spawnSync(
    'uv',
    ['run', '--no-project', '--python', '3.12', '--with', UV_PKG_GOOGLE_GENAI, '--with', UV_PKG_OPENAI, '--with', UV_PKG_PILLOW, 'python3', '-B', pyScriptPath],
    { cwd: ROOT, env: makeHermeticEnv(), encoding: 'utf8' }
  );
  assert.equal(proc.status, 0, `Python runner test failed:\n${proc.stdout}\n${proc.stderr}`);
  assert.match(proc.stdout, /FALLBACK gemini -> openai \(402 RESOURCE_EXHAUSTED\) starting at sku__guard__guard_01/);
  assert.match(proc.stdout, /PY_RUNNER_OK/);
  assert.doesNotMatch(proc.stdout + proc.stderr, /dummy-gemini-test-only|dummy-openai-test-only/);
});

test('image runner preflights all manifest paths and backend ratios before calling providers', (t) => {
  const tmp = makeTempDir(t, 'ff-image-scope-');
  const script = `
import base64
import contextlib
import io
import json
import os
import sys
from pathlib import Path
from types import SimpleNamespace
from PIL import Image

sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'tools'))})
import genai_image_runner as runner

tmp = Path(${JSON.stringify(tmp)})
refs = tmp / "refs"
raw = tmp / "raw"
refs.mkdir()
raw.mkdir()
anchor = tmp / "explicit-anchor.png"
source = refs / "sheet.png"
target = raw / "pose.png"
next_target = raw / "next-pose.png"
other_target = raw / "other-pose.png"
for path in (source, anchor, target, other_target):
    Image.new("RGBA", (3, 3), (1, 2, 3, 255)).save(path)
original = target.read_bytes()
fake_png = refs / "invalid.png"
fake_png.write_text("synthetic non-image fixture")
linked_ref = refs / "linked.png"
linked_ref.symlink_to(anchor)
linked_out = raw / "linked.png"
linked_out.symlink_to(anchor)
generated = io.BytesIO()
Image.new("RGBA", (4, 4), (4, 5, 6, 255)).save(generated, format="PNG")
encoded = base64.b64encode(generated.getvalue()).decode("ascii")

calls = []
parent_claim = raw.resolve() / f".image-output-{os.getpid()}-parent"
contend_on_edit = False
class FakeOpenAI:
    def __init__(self, **kwargs):
        self.images = self
    def edit(self, **kwargs):
        global contend_on_edit
        calls.append(kwargs)
        if contend_on_edit:
            contend_on_edit = False
            # The provider process can outlive the CLI that launched it.
            parent_claim.rmdir()
            require_rejection([*openai_args, "--overwrite"], "Image output directory is busy")
        return SimpleNamespace(data=[SimpleNamespace(b64_json=encoded)])

class FakeGemini:
    def __init__(self, **kwargs):
        self.interactions = self
    def create(self, **kwargs):
        calls.append(kwargs)
        return SimpleNamespace(output_image=SimpleNamespace(data=encoded))

sys.modules["openai"] = SimpleNamespace(OpenAI=FakeOpenAI)
sys.modules["google"] = SimpleNamespace(genai=SimpleNamespace(Client=FakeGemini))
os.environ["OPENAI_API_KEY"] = "offline-openai-fixture"
os.environ["GEMINI_API_KEY"] = "offline-gemini-fixture"
os.environ["FF_IMAGE_OWNER_PID"] = str(os.getpid())

manifest = tmp / "manifest.json"
base_args = ["--manifest", str(manifest), "--reference-root", str(refs), "--output-root", str(raw),
             "--output-file", str(target), "--output-file", str(next_target)]
first = {"jobId": "pose", "prompt": "pose", "referenceImages": [str(source)], "rawOutputPath": str(target)}
second = {"jobId": "next", "prompt": "next", "referenceImages": [str(source)], "rawOutputPath": str(next_target)}

def write_manifest(jobs):
    manifest.write_text(json.dumps({"noVideoGeneration": True, "jobs": jobs}))

def require_rejection(args, diagnostic):
    stderr = io.StringIO()
    with contextlib.redirect_stderr(stderr):
        try:
            runner.main(args)
        except SystemExit as exc:
            assert exc.code == 2, stderr.getvalue()
        else:
            raise AssertionError("expected runner rejection")
    assert diagnostic in stderr.getvalue(), stderr.getvalue()

def rejected(changed_job, diagnostic, *args):
    write_manifest([first, {**second, **changed_job}])
    require_rejection([*base_args, "--overwrite", *args], diagnostic)
    assert calls == [], "invalid batch made a provider request"
    assert target.read_bytes() == original and anchor.read_bytes() == original
    assert not next_target.exists()

rejected({"referenceImages": [str(anchor)]}, "outside the approved paths", "--backend", "openai")
rejected({"referenceImages": [str(linked_ref)]}, "outside the approved paths", "--backend", "openai")
rejected({"referenceImages": [str(fake_png)]}, "Invalid PNG reference image", "--backend", "openai")
rejected({"dynamicReferenceImages": [str(other_target)], "dependsOn": ["pose"]}, "dependency's raw output")
rejected({"rawOutputPath": str(raw / ".." / anchor.name)}, "path traversal")
rejected({"rawOutputPath": str(linked_out)}, "outside the approved paths")
rejected({"rawOutputPath": str(other_target)}, "not an approved job target")
rejected({"aspectRatio": "5:4"}, "for openai", "--backend", "openai")
rejected({"aspectRatio": "1:8"}, "for OpenAI fallback")

empty_root = tmp / "uncreated-output"
write_manifest([{**first, "rawOutputPath": str(empty_root / "inside" / "pose.png")},
                {**second, "rawOutputPath": str(other_target)}])
require_rejection(["--manifest", str(manifest), "--reference-root", str(refs),
                   "--output-root", str(empty_root)], "outside the approved paths")
assert not empty_root.exists()

for invalid_ref, diagnostic in [(refs / "missing.png", "missing.png"), (fake_png, "Invalid PNG reference image")]:
    write_manifest([{**first, "referenceImages": [str(invalid_ref)],
                     "rawOutputPath": str(empty_root / "nested" / "inside" / "pose.png")}])
    require_rejection(["--manifest", str(manifest), "--reference-root", str(refs),
                       "--output-root", str(empty_root)], diagnostic)
    assert not empty_root.exists(), f"{invalid_ref.name} left an output directory"
    assert calls == [], f"{invalid_ref.name} reached a provider"

write_manifest([{**first, "aspectRatio": "16:9", "referenceImages": [str(anchor)]}])
target.write_bytes(b"")
openai_args = [*base_args, "--reference-file", str(anchor), "--backend", "openai"]
require_rejection(openai_args, "Use --overwrite to regenerate")
parent_args = [*openai_args, "--overwrite", "--owner-claim", str(parent_claim)]
require_rejection(parent_args, "Parent image output claim expired")
assert target.read_bytes() == b"" and calls == []
parent_claim.mkdir()
unrelated_claim = parent_claim.with_name(f".image-output-{os.getpid()}-unrelated")
unrelated_claim.mkdir()
require_rejection(parent_args, "Image output directory is busy")
unrelated_claim.rmdir()
assert target.read_bytes() == b"" and calls == []
contend_on_edit = True
assert runner.main(parent_args) == 0
assert calls[0]["size"] == "1536x864"
assert calls[0]["image"] == [("explicit-anchor.png", original, "image/png")]
assert target.read_bytes() == generated.getvalue() and anchor.read_bytes() == original

write_manifest([{**second, "aspectRatio": "1:8"}])
assert runner.main([*base_args, "--no-openai-fallback", "--backend", "interactions"]) == 0
assert calls[1]["response_format"]["aspect_ratio"] == "1:8"
assert len(calls) == 2
assert next_target.read_bytes() == generated.getvalue()
`;
  const proc = spawnSync(
    'uv', ['run', '--offline', '--no-project', '--python', '3.12', '--with', UV_PKG_PILLOW, 'python3', '-B', '-c', script],
    { cwd: ROOT, env: makeHermeticEnv({}, API_ENV_KEYS), encoding: 'utf8', timeout: 30000 }
  );
  assert.equal(proc.status, 0, `${proc.stdout}\n${proc.stderr}`);
});

test('generation validates the selected ratio before writing jobs and scopes explicit CLI paths', (t) => {
  const tmp = makeTempDir(t, 'ff-image-cli-scope-');
  const { env, capturePath } = makeOfflineImageRunner(tmp);
  const out = path.join(tmp, 'custom-output');
  const anchor = path.join(tmp, 'anchor.png');
  fs.writeFileSync(anchor, encodePng(1, 1, new Uint8Array([100, 100, 100, 255])));
  const args = [path.join(ROOT, 'tools', 'gen-fighter.js'), 'wiz', '--moves', 'guard', '--poses', 'guard_02',
    '--out-dir', out, '--anchor', anchor, '--mode', 'api', '--aspect-ratio', '1:8'];
  const fakeEnv = { ...env, GEMINI_API_KEY: 'offline-gemini', OPENAI_API_KEY: 'offline-openai' };
  const rejected = spawnSync(process.execPath, args, { env: fakeEnv, encoding: 'utf8' });
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /Unsupported --aspect-ratio.*OpenAI fallback/);
  assert.equal(fs.existsSync(out), false);
  assert.equal(fs.existsSync(capturePath), false);

  const accepted = spawnSync(process.execPath, [...args, '--no-openai-fallback'], { env: fakeEnv, encoding: 'utf8' });
  assert.equal(accepted.status, 0, accepted.stderr);
  const manifest = JSON.parse(fs.readFileSync(path.join(out, 'wiz', 'gen-manifest.json')));
  assert.equal(manifest.jobs[0].aspectRatio, '1:8');
  const runnerArgs = JSON.parse(fs.readFileSync(`${capturePath}.args`));
  const value = flag => runnerArgs[runnerArgs.indexOf(flag) + 1];
  assert.equal(value('--reference-file'), anchor);
  assert.equal(value('--output-root'), out);
  assert.equal(value('--output-file'), path.join(out, 'wiz', 'raw', 'guard', 'guard_02.png'));
  const claims = runnerArgs.flatMap((arg, i) => arg === '--owner-claim' ? [runnerArgs[i + 1]] : []);
  assert.deepEqual(claims.map(claim => path.dirname(claim)),
    [out, path.join(out, 'wiz'), path.join(out, 'wiz', 'raw', 'guard')].map(dir => fs.realpathSync.native(dir)));
  assert.ok(claims.every(claim => !fs.existsSync(claim)));

  const outside = path.join(tmp, 'unrelated');
  const unsafeOut = path.join(tmp, 'unsafe-output');
  const rawParent = path.join(unsafeOut, 'wiz', 'raw');
  fs.mkdirSync(outside);
  fs.mkdirSync(rawParent, { recursive: true });
  fs.symlinkSync(outside, path.join(rawParent, 'guard'));
  const escaped = spawnSync(process.execPath, [...args, '--out-dir', unsafeOut, '--no-openai-fallback'],
    { env: fakeEnv, encoding: 'utf8' });
  assert.equal(escaped.status, 1, escaped.stderr);
  assert.match(escaped.stderr, /escapes the approved output directory or traverses a symlink/);
  assert.deepEqual(fs.readdirSync(outside), []);
  assert.equal(fs.existsSync(path.join(unsafeOut, 'wiz', 'gen-manifest.json')), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(`${capturePath}.args`)), runnerArgs);
});

test('generation retains artifact ownership through apply across API and manifest contenders', (t) => {
  const tmp = makeTempDir(t, 'ff-image-ownership-');
  const artDir = path.join(tmp, 'art', 'wiz');
  seedWizBase(artDir);
  const { env, capturePath } = makeOfflineImageRunner(tmp);
  env.GEMINI_API_KEY = 'offline-generation-fixture';
  const outBase = path.join(tmp, 'out');
  const fighterOutDir = path.join(outBase, 'wiz');
  const rawPath = path.join(fighterOutDir, 'raw', 'guard', 'guard_01.png');
  fs.mkdirSync(path.dirname(rawPath), { recursive: true });
  const raw = makeSyntheticFighterRaw({ w: 256, h: 256, bg: 'white' }).png;
  fs.writeFileSync(rawPath, raw);
  const artPose = path.join(artDir, 'frames', 'guard', '001.png');
  const originalPose = fs.readFileSync(artPose);
  const gen = [path.join(ROOT, 'tools', 'gen-fighter.js'), 'wiz', '--moves', 'guard', '--poses', 'guard_01'];
  const repair = [path.join(ROOT, 'tools', 'repair-frame.js'), '--fighter', 'wiz', '--move', 'guard', '--pose', 'guard_01'];
  const owner = [...gen, '--art-dir', artDir, '--out-dir', outBase, '--mode', 'api', '--apply'];
  const contenders = [
    [...gen, '--art-dir', artDir, '--out-dir', fighterOutDir, '--aspect-ratio', '3:2'],
    [...repair, '--art-dir', artDir, '--out-dir', outBase, '--mode', 'api', '--overwrite']
  ];
  const alias = path.join(tmp, 'root-alias');
  fs.symlinkSync(tmp, alias);
  const standaloneManifest = path.join(tmp, 'standalone.json');
  fs.writeFileSync(standaloneManifest, JSON.stringify({
    noVideoGeneration: true,
    jobs: [{ jobId: 'overlap', prompt: 'fixture', rawOutputPath: path.join(alias, path.relative(tmp, rawPath)) }]
  }));
  const standalone = path.join(tmp, 'standalone.py');
  const providerCalled = path.join(tmp, 'provider-called');
  fs.writeFileSync(standalone, `
import base64
import os
import sys
from pathlib import Path
from types import SimpleNamespace
sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'tools'))})
import genai_image_runner

class FakeClient:
    def __init__(self, **kwargs):
        self.images = self
    def edit(self, **kwargs):
        Path(${JSON.stringify(providerCalled)}).touch()
        data = base64.b64encode(Path(${JSON.stringify(rawPath)}).read_bytes()).decode("ascii")
        return SimpleNamespace(data=[SimpleNamespace(b64_json=data)])

sys.modules["openai"] = SimpleNamespace(OpenAI=FakeClient)
os.environ["OPENAI_API_KEY"] = "standalone-offline-fixture"
sys.exit(genai_image_runner.main(sys.argv[1:]))
`);
  const standaloneArgs = ['run', '--offline', '--no-project', '--python', '3.12', '--with', UV_PKG_PILLOW,
    'python3', '-B', standalone, '--manifest', standaloneManifest, '--output-root', alias, '--backend', 'openai', '--overwrite'];
  const resultsPath = path.join(tmp, 'contenders.json');
  const preload = path.join(tmp, 'contend-during-apply.cjs');
  fs.writeFileSync(preload, `
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const registration = require(${JSON.stringify(path.join(ROOT, 'tools', 'register-frame.js'))});
const register = registration.registerFrame;
registration.registerFrame = (...args) => {
  const results = ${JSON.stringify(contenders)}.map(args => {
    const result = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 10000 });
    return { status: result.status, stderr: result.stderr };
  });
  const standalone = spawnSync('uv', ${JSON.stringify(standaloneArgs)}, {
    encoding: 'utf8', timeout: 10000, env: { ...process.env, PATH: ${JSON.stringify(process.env.PATH)} }
  });
  results.push({ status: standalone.status, stderr: standalone.stderr });
  fs.writeFileSync(${JSON.stringify(resultsPath)}, JSON.stringify(results));
  return register(...args);
};
`);
  const applied = spawnSync(process.execPath, ['--require', preload, ...owner], { env, encoding: 'utf8', timeout: 30000 });
  assert.equal(applied.status, 0, applied.stderr);
  const results = JSON.parse(fs.readFileSync(resultsPath));
  for (const [index, result] of results.entries()) {
    assert.equal(result.status, index === 2 ? 2 : 1, result.stderr);
    assert.match(result.stderr, /Image output directory is busy/);
  }
  const manifestPath = path.join(fighterOutDir, 'gen-manifest.json');
  const published = JSON.parse(fs.readFileSync(manifestPath));
  assert.equal(published.jobs[0].aspectRatio, '1:1');
  assert.equal(fs.existsSync(path.join(fighterOutDir, 'repair-manifest.json')), false);
  assert.equal(fs.existsSync(providerCalled), false);
  const runnerArgs = JSON.parse(fs.readFileSync(`${capturePath}.args`));
  assert.equal(runnerArgs[runnerArgs.indexOf('--manifest') + 1], manifestPath);
  assert.deepEqual(fs.readFileSync(rawPath), raw);
  assert.notDeepEqual(fs.readFileSync(artPose), originalPose);

  const retry = spawnSync(process.execPath, contenders[0], { env, encoding: 'utf8', timeout: 10000 });
  assert.equal(retry.status, 0, retry.stderr);
  assert.equal(JSON.parse(fs.readFileSync(manifestPath)).jobs[0].aspectRatio, '3:2');
});

test('18. register-frame preserves existing strideLength across re-registration, honors --stride-length, inherits archetype stride for fresh fighters, and derives ARCHETYPE_BY_ID from ARCHETYPE_SPECS', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-stride-');
  const wizArtDir = path.join(tmp, 'art', 'wiz');
  seedWizBase(wizArtDir, { includeWalk: true });

  // Simulate wiz's calibrated strideLength=33 (distinct from quirky archetype's 64)
  const fighterJsonPath = path.join(wizArtDir, 'fighter.json');
  const walkMovePath = path.join(wizArtDir, 'frames', 'walk', 'move.json');
  const fJson = JSON.parse(fs.readFileSync(fighterJsonPath, 'utf8'));
  fJson.strideLength = 33;
  fs.writeFileSync(fighterJsonPath, JSON.stringify(fJson, null, 2) + '\n');
  const wJson = JSON.parse(fs.readFileSync(walkMovePath, 'utf8'));
  wJson.strideLength = 33;
  fs.writeFileSync(walkMovePath, JSON.stringify(wJson, null, 2) + '\n');

  const raw = makeSyntheticFighterRaw({ w: 256, h: 256, bg: 'white', leftSoleCenterFrac: 0.32, rightSoleCenterFrac: 0.68, soleHalfWidth: 14 });
  const rawPath = path.join(tmp, 'raw.png');
  fs.writeFileSync(rawPath, raw.png);

  // Re-registering walk_02 preserves strideLength=33 in both move.json and fighter.json
  const walkRes = registerFrame({
    rootDir: ROOT,
    artDir: wizArtDir,
    fighter: 'wiz',
    move: 'walk',
    pose: 'walk_02',
    input: rawPath,
    allowIncompleteMove: true
  });
  assert.equal(walkRes.moveMeta.strideLength, 33);
  assert.equal(walkRes.fighterMeta.strideLength, 33);

  // Re-registering non-walk move (guard_01) keeps fighter.json strideLength=33
  const guardRes = registerFrame({
    rootDir: ROOT,
    artDir: wizArtDir,
    fighter: 'wiz',
    move: 'guard',
    pose: 'guard_01',
    input: rawPath,
    allowIncompleteMove: true
  });
  assert.equal(guardRes.moveMeta.strideLength, 0);
  assert.equal(guardRes.fighterMeta.strideLength, 33);

  // Explicit --stride-length overrides existing value
  const parsedStride = parseRegisterCli(['node', 'register-frame.js', '--fighter', 'wiz', '--move', 'walk', '--pose', 'walk_02', '--input', rawPath, '--stride-length', '48']);
  assert.equal(parsedStride.strideLength, 48);
  const overrideRes = registerFrame({
    rootDir: ROOT,
    artDir: wizArtDir,
    fighter: 'wiz',
    move: 'walk',
    pose: 'walk_02',
    input: rawPath,
    strideLength: 48,
    allowIncompleteMove: true
  });
  assert.equal(overrideRes.moveMeta.strideLength, 48);
  assert.equal(overrideRes.fighterMeta.strideLength, 48);

  // Fresh fighter without existing fighter.json/move.json still inherits archetype strideLength (standard -> 84)
  const freshPepDir = path.join(tmp, 'art', 'pep');
  const freshRes = registerFrame({
    rootDir: ROOT,
    artDir: freshPepDir,
    fighter: 'pep',
    move: 'walk',
    pose: 'walk_01',
    input: rawPath,
    allowIncompleteMove: true
  });
  assert.equal(freshRes.moveMeta.strideLength, 84);
  assert.equal(freshRes.fighterMeta.strideLength, 84);

  // ARCHETYPE_BY_ID matches ARCHETYPE_SPECS across all 15 fighters
  assert.equal(Object.keys(ARCHETYPE_BY_ID).length, 15);
  for (const spec of Object.values(ARCHETYPE_SPECS)) {
    for (const id of [...spec.fighters, ...(spec.legacyFighters || [])]) {
      assert.equal(ARCHETYPE_BY_ID[id], spec.archetype);
    }
  }
});

test('19. register-frame returns diagnostics without throwing by default and fails fast under --strict gates before mutating files', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-diag-');
  const artDir = path.join(tmp, 'art', 'wiz');
  seedWizBase(artDir);

  // (a) Isolated 2px pure #00FF00 leak inside torso (smaller than ct>=4 pocket threshold)
  const leakRaw = makeSyntheticFighterRaw({ w: 256, h: 256, bg: 'green', leftSoleCenterFrac: 0.32, rightSoleCenterFrac: 0.68, soleHalfWidth: 14 });
  const leakDecoded = decodePng(leakRaw.png, { requireTransparency: false, requireRgba: true });
  const leakBuf = Buffer.from(leakDecoded.pixels);
  // Inject a 2x1 pure #00FF00 pixel pair inside torso interior
  for (const [lx, ly] of [[124, 118], [125, 118]]) {
    const idx = (ly * leakDecoded.w + lx) * 4;
    leakBuf[idx] = 0; leakBuf[idx + 1] = 255; leakBuf[idx + 2] = 0; leakBuf[idx + 3] = 255;
  }
  const leakPath = path.join(tmp, 'leak.png');
  fs.writeFileSync(leakPath, encodePng(leakDecoded.w, leakDecoded.h, leakBuf));

  // Default (non-strict): succeeds and reports chromaLeakPixels > 0
  const nonStrictRes = registerFrame({
    rootDir: ROOT,
    artDir,
    fighter: 'wiz',
    move: 'guard',
    pose: 'guard_02',
    input: leakPath,
    allowIncompleteMove: true,
    batchMode: true
  });
  assert.ok(nonStrictRes.diagnostics.chromaLeakPixels > 0, `expected chromaLeakPixels > 0, got ${nonStrictRes.diagnostics.chromaLeakPixels}`);
  assert.ok(nonStrictRes.diagnostics.warnings.some(w => /chroma leak/i.test(w)));

  const guardMovePath = path.join(artDir, 'frames', 'guard', 'move.json');
  const beforeStrictJson = fs.readFileSync(guardMovePath, 'utf8');

  // --strict: rejects chroma leak before mutating move.json
  assert.throws(() => registerFrame({
    rootDir: ROOT,
    artDir,
    fighter: 'wiz',
    move: 'guard',
    pose: 'guard_03',
    input: leakPath,
    strict: true,
    maxChromaLeak: 0,
    allowIncompleteMove: true
  }), /Strict registration quality gate failed.*chroma leak/i);
  assert.equal(fs.readFileSync(guardMovePath, 'utf8'), beforeStrictJson);

  // (b) Severe luminance drift vs guard_01 (bright whitewashed fill inside silhouette)
  const brightRaw = makeSyntheticFighterRaw({ w: 256, h: 256, bg: 'white', leftSoleCenterFrac: 0.32, rightSoleCenterFrac: 0.68, soleHalfWidth: 14 });
  const brightDecoded = decodePng(brightRaw.png, { requireTransparency: false, requireRgba: true });
  const brightBuf = Buffer.from(brightDecoded.pixels);
  for (let i = 0; i < brightBuf.length; i += 4) {
    // Brighten interior plum/purple fills heavily while keeping dark border ink intact
    if (brightBuf[i] > 40 && brightBuf[i] < 240) {
      brightBuf[i] = 235; brightBuf[i + 1] = 235; brightBuf[i + 2] = 235;
    }
  }
  const brightPath = path.join(tmp, 'bright.png');
  fs.writeFileSync(brightPath, encodePng(brightDecoded.w, brightDecoded.h, brightBuf));

  const lumaDiagRes = registerFrame({
    rootDir: ROOT,
    artDir,
    fighter: 'wiz',
    move: 'guard',
    pose: 'guard_02',
    input: brightPath,
    allowIncompleteMove: true,
    dryRun: true
  });
  assert.ok(Math.abs(lumaDiagRes.diagnostics.lumaDriftPct) > 25, `expected |lumaDriftPct| > 25, got ${lumaDiagRes.diagnostics.lumaDriftPct}`);
  assert.ok(lumaDiagRes.diagnostics.rgbShift && lumaDiagRes.diagnostics.rgbShift.maxChannel > 20);
  assert.throws(() => registerFrame({
    rootDir: ROOT,
    artDir,
    fighter: 'wiz',
    move: 'guard',
    pose: 'guard_02',
    input: brightPath,
    strict: true,
    maxLumaDrift: 25,
    allowIncompleteMove: true
  }), /luma drift/i);

  // (c) Strike reach check on jab_05 contact pose (narrow synthetic body falls short of jab hitbox reach)
  const shortJabPath = path.join(tmp, 'short_jab.png');
  fs.writeFileSync(shortJabPath, brightRaw.png);
  const jabNoStrict = registerFrame({
    rootDir: ROOT,
    artDir,
    fighter: 'wiz',
    move: 'jab',
    pose: 'jab_05',
    input: shortJabPath,
    allowIncompleteMove: true,
    dryRun: true
  });
  assert.ok(jabNoStrict.diagnostics.strikeReachInk, 'strike contact pose emits strikeReachInk');
  assert.equal(jabNoStrict.diagnostics.strikeReachInk.meetsReach, false);
  assert.throws(() => registerFrame({
    rootDir: ROOT,
    artDir,
    fighter: 'wiz',
    move: 'jab',
    pose: 'jab_05',
    input: shortJabPath,
    strict: true,
    checkReach: true,
    maxLumaDrift: 100,
    maxSpanDrift: 200,
    allowIncompleteMove: true
  }), /strike reach/i);
});

test('20. matteBackground clears narrow 2px chroma slits, applies ring-2 despill-only pass, and orthogonally despills cyan while preserving emerald, dark indigo, and #18D830 trim', () => {
  const makeSlitImage = (bgRgba, slitCore, slitEdge, r1Fringe, r2Spill) => {
    const w = 96, h = 96;
    const buf = Buffer.alloc(w * h * 4);
    const fillRect = (rx, ry, rw, rh, rgba) => {
      for (let y = ry; y < ry + rh; y++) {
        for (let x = rx; x < rx + rw; x++) {
          const i = (y * w + x) * 4;
          buf[i] = rgba[0]; buf[i + 1] = rgba[1]; buf[i + 2] = rgba[2]; buf[i + 3] = rgba[3];
        }
      }
    };
    fillRect(0, 0, w, h, bgRgba);
    // Solid dark body outline
    fillRect(20, 20, 56, 56, [20, 18, 28, 255]);
    // Narrow 2px-wide vertical chroma slit (2x10 -> interiorCount === 0, ct === 20)
    fillRect(46, 30, 2, 10, slitEdge);
    fillRect(46, 34, 1, 2, slitCore); // core pixels within rgbDist <= 42
    // Narrow 2px-wide #18D830 costume trim (dist 66.3 from #00FF00 -> must survive!)
    fillRect(30, 30, 2, 8, [24, 216, 48, 255]);
    // Emerald [0, 160, 80] patch (must survive!)
    fillRect(58, 30, 6, 6, [0, 160, 80, 255]);
    // Dark indigo [30, 40, 80] patch touching outer border (must stay untouched in cyan mode!)
    fillRect(20, 50, 4, 8, [30, 40, 80, 255]);
    // Ring-1 fringe on right edge (x=75) backed by Ring-2 spill pixel (x=74)
    fillRect(75, 28, 1, 10, r1Fringe);
    fillRect(74, 28, 1, 10, r2Spill);
    return { w, h, pixels: buf, label: 'slit_fixture' };
  };

  const pxAt = (img, x, y) => {
    const i = (y * img.w + x) * 4;
    return [img.pixels[i], img.pixels[i + 1], img.pixels[i + 2], img.pixels[i + 3]];
  };

  // (a) Green mode: 2px chroma slit cleared, ring-2 green spill reduced without clearing alpha, #18D830 & emerald preserved
  const greenImg = makeSlitImage(
    [0, 255, 0, 255],
    [10, 240, 10, 255],
    [22, 205, 22, 255],
    [20, 185, 20, 255],
    [30, 95, 30, 255]
  );
  const gm = matteBackground(greenImg, { bgMode: 'auto' });
  assert.equal(gm.mode, 'green');
  assert.equal(pxAt(gm, 46, 34)[3], 0, 'green: 2px chroma slit core cleared');
  assert.equal(pxAt(gm, 47, 31)[3], 0, 'green: 2px chroma slit AA edge cleared');
  assert.equal(pxAt(gm, 75, 32)[3], 0, 'green: ring-1 fringe cleared');
  const greenR2 = pxAt(gm, 74, 32);
  assert.equal(greenR2[3], 255, 'green: ring-2 pixel remains opaque (despill-only)');
  assert.ok(greenR2[1] < 95 && greenR2[1] >= 30, `green: ring-2 green channel despilled (got ${greenR2[1]})`);
  assert.equal(pxAt(gm, 30, 34)[3], 255, 'green: narrow 2px #18D830 trim preserved');
  assert.equal(pxAt(gm, 60, 32)[3], 255, 'green: emerald [0,160,80] preserved');

  // (b) Cyan/chroma mode: 2px cyan slit cleared, ring-2 orthogonal cyan despill applied, emerald & dark indigo preserved
  const cyanImg = makeSlitImage(
    [0, 191, 255, 255],
    [8, 185, 245, 255],
    [18, 165, 215, 255],
    [10, 150, 200, 255],
    [15, 75, 100, 255]
  );
  // Also place a ring-1 cyan spill pixel (not cleared because dist > 145) at x=75, y=50..56
  for (let y = 50; y < 56; y++) {
    const i = (y * cyanImg.w + 75) * 4;
    cyanImg.pixels[i] = 15; cyanImg.pixels[i + 1] = 75; cyanImg.pixels[i + 2] = 100; cyanImg.pixels[i + 3] = 255;
  }
  const cm = matteBackground(cyanImg, { bgMode: 'auto' });
  assert.equal(cm.mode, 'chroma');
  assert.equal(pxAt(cm, 46, 34)[3], 0, 'cyan: 2px cyan slit core cleared');
  assert.equal(pxAt(cm, 47, 31)[3], 0, 'cyan: 2px cyan slit AA edge cleared');
  assert.equal(pxAt(cm, 75, 32)[3], 0, 'cyan: ring-1 cyan fringe cleared');
  const cyanR2 = pxAt(cm, 74, 32);
  assert.equal(cyanR2[3], 255, 'cyan: ring-2 pixel remains opaque');
  assert.ok(cyanR2[2] < 100 && cyanR2[1] < 75, `cyan: ring-2 orthogonal despill reduced B/G (got ${cyanR2})`);
  const cyanR1Despill = pxAt(cm, 75, 52);
  assert.equal(cyanR1Despill[3], 255, 'cyan: ring-1 dark spill stays opaque');
  assert.ok(cyanR1Despill[2] <= 30 && cyanR1Despill[1] <= 30, `cyan: ring-1 orthogonal despill neutralized cyan cast (got ${cyanR1Despill})`);
  assert.deepEqual(pxAt(cm, 60, 32), [0, 160, 80, 255], 'cyan: emerald [0,160,80] preserved untouched');
  assert.deepEqual(pxAt(cm, 20, 54), [30, 40, 80, 255], 'cyan: dark indigo [30,40,80] border preserved untouched');
});

test('21. gen-common resolves effective backend for gpt-image-* with auto, trims uv --with packages, enforces strict CLI/env errors, and wires dynamic smear anchoring', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-common-');

  // (a) resolveEffectiveApiBackend & buildRunnerArgs
  assert.equal(resolveEffectiveApiBackend('gpt-image-2.6-sunburst', 'auto'), 'openai');
  assert.equal(resolveEffectiveApiBackend('gemini-nano-banana-3', 'auto'), 'generate_content');
  assert.equal(resolveEffectiveApiBackend('gemini-nano-banana-3', 'interactions'), 'interactions');

  const oaiArgs = buildRunnerArgs({
    rootDir: ROOT,
    manifestPath: '/tmp/m.json',
    model: 'gpt-image-2.6-sunburst',
    apiBackend: 'auto',
    concurrency: 4
  });
  assert.equal(oaiArgs.some(a => a.startsWith('google-genai')), false, 'openai effective backend omits google-genai');
  assert.equal(oaiArgs.includes(UV_PKG_OPENAI), true);
  assert.equal(oaiArgs.includes(UV_PKG_PILLOW), true);
  assert.equal(oaiArgs[oaiArgs.indexOf('--concurrency') + 1], '4');

  const noFbArgs = buildRunnerArgs({
    rootDir: ROOT,
    manifestPath: '/tmp/m.json',
    model: 'gemini-nano-banana-3',
    apiBackend: 'auto',
    noOpenaiFallback: true
  });
  assert.equal(noFbArgs.includes(UV_PKG_GOOGLE_GENAI), true);
  assert.equal(noFbArgs.some(a => a.startsWith('openai')), false, '--no-openai-fallback omits openai package');

  // (b) gen-fighter --mode api --model gpt-image-2.6-sunburst (with auto backend) checks OPENAI_API_KEY
  const outOaiAuto = path.join(tmp, 'oai-auto-fail');
  const envGeminiOnly = makeHermeticEnv({ GEMINI_API_KEY: 'dummy-gemini' }, ['OPENAI_API_KEY']);
  const procOaiAuto = spawnSync(
    process.execPath,
    [path.join(ROOT, 'tools', 'gen-fighter.js'), '--mode', 'api', '--model', 'gpt-image-2.6-sunburst', 'wiz', '--out-dir', outOaiAuto],
    { env: envGeminiOnly, encoding: 'utf8' }
  );
  assert.notEqual(procOaiAuto.status, 0);
  assert.match(procOaiAuto.stderr, /OPENAI_API_KEY/);
  assert.equal(fs.existsSync(outOaiAuto), false);

  // (c) maybeLoadEnv throws on missing explicit --env-file (while loadEnvFile still returns loaded: false)
  const missingEnv = path.join(tmp, 'missing.env');
  assert.equal(loadEnvFile(missingEnv, {}).loaded, false);
  assert.throws(() => maybeLoadEnv({ envFile: missingEnv }, tmp, {}), /Env file not found/);

  // (d) Strict missing-value checks + new CLI flags across gen-fighter, repair-frame, register-frame
  assert.throws(() => parseGenCli(['node', 'gen-fighter.js', '--fighter']), /requires a value/);
  assert.throws(() => parseRepairCli(['node', 'repair-frame.js', '--move', '--pose', 'walk_01']), /requires a value/);
  assert.throws(() => parseRegisterCli(['node', 'register-frame.js', '--stride-length']), /requires a value/);

  const repOpts = parseRepairCli(['node', 'repair-frame.js', '--fighter', 'wiz', '--archetype', 'quirky', '--anchor', '/tmp/a.png', '--concurrency', '3']);
  assert.equal(repOpts.archetype, 'quirky');
  assert.equal(repOpts.anchor, '/tmp/a.png');
  assert.equal(repOpts.concurrency, 3);

  const genOpts = parseGenCli(['node', 'gen-fighter.js', 'wiz', '--bg-mode', 'chroma', '--volume-tolerance', '0.25', '--preserve-anchors', '--concurrency', '2']);
  assert.equal(genOpts.bgMode, 'chroma');
  assert.equal(genOpts.volumeTolerance, 0.25);
  assert.equal(genOpts.preserveAnchors, true);
  assert.equal(genOpts.concurrency, 2);

  // (e) repair-frame forwards --art-dir and --templates-dir in emitted applyCommand
  const wizArtDir = path.join(tmp, 'art', 'wiz');
  seedWizBase(wizArtDir, { includeWalk: true });
  const repRes = repairFrame({
    rootDir: ROOT,
    artDir: wizArtDir,
    templatesDir: path.join(ROOT, 'art', 'templates'),
    fighter: 'wiz',
    move: 'walk',
    pose: 'walk_02',
    mode: 'manifest',
    outDir: path.join(tmp, 'rep-out')
  });
  assert.ok(repRes.manifest.jobs[0].applyCommand.includes(`--art-dir ${wizArtDir}`));
  assert.ok(repRes.manifest.jobs[0].applyCommand.includes('--templates-dir '));

  // (f) First-pass gen-fighter emits dependsOn + dynamicReferenceImages for smear while keeping referenceImages strictly existing
  const freshArtDir = path.join(tmp, 'fresh-art', 'wiz');
  const firstPass = genFighter({
    rootDir: ROOT,
    artDir: freshArtDir,
    fighter: 'wiz',
    moves: 'jab',
    mode: 'manifest',
    outDir: path.join(tmp, 'first-pass-gen')
  });
  const smearJob = firstPass.manifest.jobs.find(j => j.poseId === 'jab_04_smear');
  assert.ok(smearJob, 'jab_04_smear job emitted');
  assert.deepEqual(smearJob.dependsOn, ['wiz__jab__jab_03']);
  assert.equal(smearJob.dynamicReferenceImages.length, 1);
  assert.ok(smearJob.dynamicReferenceImages[0].endsWith(path.join('raw', 'jab', 'jab_03.png')));
  for (const ref of smearJob.referenceImages) {
    assert.ok(fs.existsSync(ref), `referenceImages entry must already exist: ${ref}`);
  }
});

test('22. gen-templates supports --if-changed, --quick validation, T1-24 cadence invariants, and src/sim.js hitbox cross-checks', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-tpl-q-');
  const outDir = path.join(tmp, 'templates');

  const firstGen = generateTemplates({ outDir });
  assert.equal(firstGen.generatedCount, 176);
  assert.equal(firstGen.skippedCount, 0);

  // --if-changed skips all 176 unchanged PNGs
  const secondGen = generateTemplates({ outDir, ifChanged: true });
  assert.equal(secondGen.generatedCount, 0);
  assert.equal(secondGen.skippedCount, 176);

  // --quick validates cleanly without full PNG decode
  const quickRes = validateTemplates(outDir, { quick: true });
  assert.equal(quickRes.quick, true);
  assert.equal(quickRes.validatedPoses, 176);

  // T1-24: transition_snap duration > 2 rejected
  const badSnapDir = path.join(tmp, 'bad-snap');
  copyDirRecursive(outDir, badSnapDir);
  const kickTplPath = path.join(badSnapDir, 'agile', 'kick', 'template.json');
  const kickTpl = JSON.parse(fs.readFileSync(kickTplPath, 'utf8'));
  const k9 = kickTpl.timeline.find(e => e.pose === 'kick_09');
  const k10 = kickTpl.timeline.find(e => e.pose === 'kick_10');
  k9.duration = 2;
  k10.tick = 21;
  k10.duration = 3;
  fs.writeFileSync(kickTplPath, JSON.stringify(kickTpl, null, 2));
  assert.throws(() => validateTemplates(badSnapDir, { quick: true }), /T1-24/);

  // T1-24: move with no duration >= 2 hold rejected
  const noHoldDir = path.join(tmp, 'no-hold');
  copyDirRecursive(outDir, noHoldDir);
  const stopTplPath = path.join(noHoldDir, 'agile', 'walk-stop', 'template.json');
  const stopTpl = JSON.parse(fs.readFileSync(stopTplPath, 'utf8'));
  stopTpl.timeline.forEach((e, idx) => { e.tick = idx; e.duration = 1; });
  stopTpl.cycleTicks = stopTpl.timeline.length;
  fs.writeFileSync(stopTplPath, JSON.stringify(stopTpl, null, 2));
  assert.throws(() => validateTemplates(noHoldDir, { quick: true }), /T1-24/);

  // src/sim.js cross-check: jab hitbox window mismatch rejected
  const badSimDir = path.join(tmp, 'bad-sim');
  copyDirRecursive(outDir, badSimDir);
  const jabTplPath = path.join(badSimDir, 'standard', 'jab', 'template.json');
  const jabTpl = JSON.parse(fs.readFileSync(jabTplPath, 'utf8'));
  jabTpl.boxes.hit[0].endTick = 6; // src/sim.js M.jab has [4, 7]
  fs.writeFileSync(jabTplPath, JSON.stringify(jabTpl, null, 2));
  assert.throws(() => validateTemplates(badSimDir, { quick: true }), /sim\.js/i);
});

test('23. genai_image_runner.py performs clean prompt replacement, atomic writes without re-encoding RGBA PNGs, transient retries without retrying 402, CACHED logging, and concurrent dependency-ordered execution', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-py-par-');
  const pyScriptPath = path.join(tmp, 'check_runner_v2.py');
  fs.writeFileSync(pyScriptPath, `
import base64
import io
import json
import os
import sys
import threading
import time
import types as pytypes
from pathlib import Path
from PIL import Image

sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'tools'))})
import genai_image_runner as runner

tmp = Path(${JSON.stringify(tmp)})

# 1. Clean prompt replacement for [BACKGROUND & ISOLATION — STRICT]
orig_prompt = (
    "Create a sprite.\\n\\n"
    "[BACKGROUND & ISOLATION — STRICT]\\n"
    "Place the character alone on a completely flat, solid, uniform chroma green (#00FF00) background with ZERO floor shadow.\\n\\n"
    "[IDENTITY & GUARD_01 VOLUME LOCK]\\n"
    "Keep proportions locked."
)
replaced = runner.apply_transparent_background_prompt(orig_prompt)
assert "[BACKGROUND OVERRIDE — TRANSPARENT PNG]" in replaced
assert "[BACKGROUND & ISOLATION — STRICT]" not in replaced
assert "#00FF00" not in replaced
assert "chroma green" not in replaced
assert "[IDENTITY & GUARD_01 VOLUME LOCK]" in replaced

# 2. Atomic write skips redundant Pillow re-encode for valid RGBA PNG & leaves no .tmp files
rgba_buf = io.BytesIO()
Image.new("RGBA", (12, 12), (40, 80, 120, 255)).save(rgba_buf, format="PNG")
rgba_bytes = rgba_buf.getvalue()
atomic_out = tmp / "atomic_rgba.png"
runner.write_png_atomic(atomic_out, rgba_bytes, ensure_rgba=True)
assert atomic_out.read_bytes() == rgba_bytes, "valid RGBA PNG must be written verbatim without re-encode"
assert not list(tmp.glob("*.tmp.*")), "no leftover temp files after atomic write"

rgb_buf = io.BytesIO()
Image.new("RGB", (12, 12), (40, 80, 120)).save(rgb_buf, format="PNG")
atomic_rgb_out = tmp / "atomic_converted.png"
runner.write_png_atomic(atomic_rgb_out, rgb_buf.getvalue(), ensure_rgba=True)
with Image.open(atomic_rgb_out) as im:
    assert im.mode == "RGBA"

# 3. Transient retry retries 429/503 with backoff and NEVER retries 402
sleeps = []
runner.SLEEP_FN = sleeps.append
attempts = {"transient": 0, "err402": 0}

def flaky_call():
    attempts["transient"] += 1
    if attempts["transient"] == 1:
        e = RuntimeError("429 Too Many Requests")
        e.status_code = 429
        raise e
    if attempts["transient"] == 2:
        e = RuntimeError("503 Service Unavailable")
        e.status_code = 503
        raise e
    return "OK"

assert runner.call_with_retry(flaky_call) == "OK"
assert attempts["transient"] == 3
assert len(sleeps) == 2

sleeps.clear()
def depleted_call():
    attempts["err402"] += 1
    e = RuntimeError("RESOURCE_EXHAUSTED 402 Credits depleted")
    e.status_code = 402
    raise e

try:
    runner.call_with_retry(depleted_call)
    assert False, "402 must raise immediately"
except RuntimeError:
    pass
assert attempts["err402"] == 1
assert len(sleeps) == 0

# 4. Concurrent execution with dependsOn + dynamicReferenceImages + CACHED vs GENERATED logging
os.environ["OPENAI_API_KEY"] = "dummy-openai-test-only"
ref_path = tmp / "ref.png"
ref_path.write_bytes(rgba_bytes)
cached_out = tmp / "cached.png"
cached_out.write_bytes(rgba_bytes)
windup_out = tmp / "windup.png"
indep_out = tmp / "indep.png"
smear_out = tmp / "smear.png"

manifest_path = tmp / "parallel_manifest.json"
manifest_path.write_text(json.dumps({
    "noVideoGeneration": True,
    "jobs": [
        {"jobId": "cached_job", "prompt": "cached", "aspectRatio": "1:1", "referenceImages": [str(ref_path)], "rawOutputPath": str(cached_out)},
        {"jobId": "windup", "prompt": "windup", "aspectRatio": "1:1", "referenceImages": [str(ref_path)], "rawOutputPath": str(windup_out)},
        {"jobId": "indep", "prompt": "indep", "aspectRatio": "1:1", "referenceImages": [str(ref_path)], "rawOutputPath": str(indep_out)},
        {
            "jobId": "smear",
            "prompt": "smear",
            "aspectRatio": "1:1",
            "referenceImages": [str(ref_path)],
            "dependsOn": ["windup"],
            "dynamicReferenceImages": [str(windup_out)],
            "rawOutputPath": str(smear_out),
        },
    ],
}), encoding="utf-8")

b64_rgba = base64.b64encode(rgba_bytes).decode("ascii")
tracker_lock = threading.Lock()
active = 0
max_active = 0
order = []
smear_ref_names = []
barrier = threading.Barrier(2, timeout=5)

class FakeParallelOpenAI:
    def __init__(self, **kwargs):
        self.images = self
    def edit(self, **kwargs):
        global active, max_active
        prompt = kwargs["prompt"]
        with tracker_lock:
            active += 1
            if active > max_active:
                max_active = active
        try:
            if prompt.startswith("windup") or prompt.startswith("indep"):
                barrier.wait()
            if prompt.startswith("smear"):
                assert windup_out.exists(), "smear must start only after windup output exists"
                smear_ref_names.extend([name for name, _, _ in kwargs["image"]])
            with tracker_lock:
                order.append(prompt.splitlines()[0])
            return pytypes.SimpleNamespace(data=[pytypes.SimpleNamespace(b64_json=b64_rgba)])
        finally:
            with tracker_lock:
                active -= 1

import openai as oai
orig_oai = oai.OpenAI
oai.OpenAI = FakeParallelOpenAI
try:
    rc = runner.main(["--manifest", str(manifest_path), "--reference-root", str(tmp), "--output-root", str(tmp),
                      "--model", "gpt-image-2.6-sunburst", "--backend", "auto", "--concurrency", "3"])
    assert rc == 0
finally:
    oai.OpenAI = orig_oai

assert max_active >= 2, f"expected parallel execution (max_active>=2), got {max_active}"
assert order.index("windup") < order.index("smear"), f"windup must precede smear: {order}"
assert "windup.png" in smear_ref_names, f"smear did not attach dynamic windup.png: {smear_ref_names}"
assert windup_out.exists() and indep_out.exists() and smear_out.exists()
print("PY_RUNNER_V2_OK")
`);

  const proc = spawnSync(
    'uv',
    ['run', '--no-project', '--python', '3.12', '--with', UV_PKG_GOOGLE_GENAI, '--with', UV_PKG_OPENAI, '--with', UV_PKG_PILLOW, 'python3', '-B', pyScriptPath],
    { cwd: ROOT, env: makeHermeticEnv(), encoding: 'utf8' }
  );
  assert.equal(proc.status, 0, `Python runner v2 test failed:\n${proc.stdout}\n${proc.stderr}`);
  assert.match(proc.stdout, /CACHED cached_job ->/);
  assert.match(proc.stdout, /GENERATED windup ->/);
  assert.match(proc.stdout, /GENERATED smear ->/);
  assert.match(proc.stdout, /PY_RUNNER_V2_OK/);
});

test('24. register-frame accepts _fall pose IDs, honors clipMap/existingMove.clip, prunes/deletes preserveLegacySlots, rejects NaN/invalid bgMode/empty args, and rolls back on validation failure', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-reg-regress-');
  const raw = makeSyntheticFighterRaw({ w: 256, h: 256, bg: 'white', leftSoleCenterFrac: 0.32, rightSoleCenterFrac: 0.68, soleHalfWidth: 14 });
  const rawPath = path.join(tmp, 'raw.png');
  fs.writeFileSync(rawPath, raw.png);

  // #2b: jump_06_fall strips _fall and matches jump_06 template without --template-pose
  const fallArtDir = path.join(tmp, 'art-fall', 'wiz');
  seedWizBase(fallArtDir);
  const fallRes = registerFrame({
    rootDir: ROOT,
    artDir: fallArtDir,
    fighter: 'wiz',
    move: 'jump',
    pose: 'jump_06_fall',
    input: rawPath,
    allowIncompleteMove: true
  });
  assert.equal(fallRes.pose.id, 'jump_06_fall');
  assert.equal(fallRes.pose.footPlant.planted, 'none');
  assert.equal(fallRes.pose.lift, 4);

  // #9: clip resolution from clipMap + preserveLegacySlots cloning, pruning, and deletion when empty
  const clipArtDir = path.join(tmp, 'art-clip', 'wiz');
  seedWizBase(clipArtDir);
  const fighterJsonPath = path.join(clipArtDir, 'fighter.json');
  const fMeta = JSON.parse(fs.readFileSync(fighterJsonPath, 'utf8'));
  fMeta.clipMap = { walk: 'walkCustom' };
  fMeta.preserveLegacySlots = { guard: [2], walkCustom: [1, 3] };
  fs.writeFileSync(fighterJsonPath, JSON.stringify(fMeta, null, 2) + '\n');
  fs.unlinkSync(path.join(clipArtDir, 'layout.json'));

  const walkClipRes = registerFrame({
    rootDir: ROOT,
    artDir: clipArtDir,
    fighter: 'wiz',
    move: 'walk',
    pose: 'walk_01',
    input: rawPath,
    allowIncompleteMove: true
  });
  assert.equal(walkClipRes.moveMeta.clip, 'walkCustom', 'walk move.json inherits clip from fighter.json clipMap');
  assert.deepEqual(
    walkClipRes.fighterMeta.preserveLegacySlots.walkCustom,
    [3],
    'newly occupied celNumber 1 pruned from preserveLegacySlots.walkCustom'
  );

  // Registering guard_02 (celNumber 2) empties preserveLegacySlots.guard and deletes the key
  const guardPruneRes = registerFrame({
    rootDir: ROOT,
    artDir: clipArtDir,
    fighter: 'wiz',
    move: 'guard',
    pose: 'guard_02',
    input: rawPath,
    allowIncompleteMove: true
  });
  assert.equal(
    guardPruneRes.fighterMeta.preserveLegacySlots.guard,
    undefined,
    'empty preserveLegacySlots.guard key must be deleted'
  );
  assert.deepEqual(guardPruneRes.fighterMeta.preserveLegacySlots.walkCustom, [3]);

  // #9: Transactional rollback in registerFrame restores original PNG, move.json, and fighter.json on validation failure
  const rbArtDir = path.join(tmp, 'art-rb', 'wiz');
  seedWizBase(rbArtDir, { includeWalk: true });
  const rbWalkPng = path.join(rbArtDir, 'frames', 'walk', '001.png');
  const rbWalkJson = path.join(rbArtDir, 'frames', 'walk', 'move.json');
  const rbFighterJson = path.join(rbArtDir, 'fighter.json');
  const badFighter = JSON.parse(fs.readFileSync(rbFighterJson, 'utf8'));
  badFighter.clipMap = { walk: 'density' };
  fs.writeFileSync(rbFighterJson, JSON.stringify(badFighter, null, 2) + '\n');
  const snapPngHash = sha256File(rbWalkPng);
  const snapMoveStr = fs.readFileSync(rbWalkJson, 'utf8');
  const snapFighterStr = fs.readFileSync(rbFighterJson, 'utf8');

  assert.throws(() => registerFrame({
    rootDir: ROOT,
    artDir: rbArtDir,
    fighter: 'wiz',
    move: 'walk',
    pose: 'walk_01',
    input: rawPath,
    allowIncompleteMove: false
  }), /reserved|clip/i);
  assert.equal(sha256File(rbWalkPng), snapPngHash, 'registerFrame rollback restores original PNG');
  assert.equal(fs.readFileSync(rbWalkJson, 'utf8'), snapMoveStr, 'registerFrame rollback restores move.json');
  assert.equal(fs.readFileSync(rbFighterJson, 'utf8'), snapFighterStr, 'registerFrame rollback restores fighter.json');

  // #25: requireArg rejects empty/whitespace values; registerFrame rejects NaN/out-of-bounds numerics & invalid bgMode
  assert.throws(() => requireArg(['--fighter', ''], 0, '--fighter'), /non-empty/);
  assert.throws(() => requireArg(['--tick', '   '], 0, '--tick'), /non-empty/);
  for (const badOpts of [
    { targetHeight: NaN },
    { targetHeight: 0 },
    { alphaCutoff: NaN },
    { alphaCutoff: 300 },
    { volumeTolerance: NaN },
    { volumeTolerance: -0.1 },
    { maxChromaLeak: -1 },
    { maxLumaDrift: NaN },
    { maxSpanDrift: NaN },
    { bgMode: 'bogus' }
  ]) {
    assert.throws(() => registerFrame({
      rootDir: ROOT,
      artDir: fallArtDir,
      fighter: 'wiz',
      move: 'guard',
      pose: 'guard_02',
      input: rawPath,
      allowIncompleteMove: true,
      dryRun: true,
      ...badOpts
    }), /Invalid --/, `Expected invalid option rejection for ${JSON.stringify(badOpts)}`);
  }
});

test('25. repair-frame normalizes idle/retreat, resolves verdict pose on out-of-range/phase tick, guards traversal, deduplicates (move,pose), skips empty api runs, and rolls back on failure', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-rep-regress-');
  const artDir = path.join(tmp, 'art', 'wiz');
  seedWizBase(artDir, { includeWalk: true });

  // #4b: normalizeMoveName maps idle -> guard and retreat -> walk
  assert.equal(normalizeMoveName('idle'), 'guard');
  assert.equal(normalizeMoveName('retreat'), 'walk');

  // #4b: --verdict resolves by pose when capture tick is out of range or mismatched phase,
  // while strict CLI resolveRepairTarget still throws on tick/pose conflict
  const walkMove = JSON.parse(fs.readFileSync(path.join(artDir, 'frames', 'walk', 'move.json'), 'utf8'));
  assert.throws(() => resolveRepairTarget(walkMove, { tick: 0, pose: 'walk_03' }), /belongs to pose "walk_01"/);
  assert.throws(() => resolveRepairTarget(walkMove, { tick: 99, pose: 'walk_03' }), /out of range/);

  const verdictPath = path.join(tmp, 'verdict_closed_loop.json');
  fs.writeFileSync(verdictPath, JSON.stringify({
    fighter: 'wiz',
    verdict: 'FAIL',
    flaggedTicks: [
      { move: 'retreat', tick: 99, pose: 'walk_03', issue: 'out-of-range capture tick' },
      { move: 'walk', tick: 0, pose: 'walk_03', issue: 'phase-shifted capture tick' },
      { move: 'idle', tick: 50, pose: 'guard_01', issue: 'idle mapped to guard' },
      { move: 'specials', poseMove: 'guard', tick: null, pose: 'guard_01', issue: 'cross-move guard defect' },
      { move: 'ss', tick: 2, pose: 'ss_01', issue: 'unrepairable special' }
    ]
  }));
  const repRes = repairFrame({
    rootDir: ROOT,
    artDir,
    verdict: verdictPath,
    mode: 'manifest',
    outDir: path.join(tmp, 'out-closed-loop')
  });
  // #18a: deduplicates the two (walk, walk_03) entries into 1 job with merged issue text + 1 (guard, guard_01) job
  assert.equal(repRes.jobsCount, 2);
  const walkJob = repRes.jobs.find(j => j.move === 'walk' && j.poseId === 'walk_03');
  const guardJob = repRes.jobs.find(j => j.move === 'guard' && j.poseId === 'guard_01');
  assert.ok(walkJob, 'deduplicated walk_03 job emitted');
  assert.match(walkJob.repairMeta.issue, /out-of-range capture tick/);
  assert.match(walkJob.repairMeta.issue, /phase-shifted capture tick/);
  assert.ok(guardJob, 'idle mapped to guard_01 job emitted');
  assert.match(guardJob.repairMeta.issue, /cross-move guard defect/);

  const emptyVerdict = path.join(tmp, 'verdict-empty.json');
  for (const [invalidVerdict, error] of [
    [[], /must be a JSON object/],
    [{ fighter: 'wiz' }, /flaggedTicks must be an array/],
    [{ fighter: '../wiz', flaggedTicks: [] }, /requires --fighter/],
    [{ fighter: 'wiz', flaggedTicks: [{ move: 'guard', tick: false, pose: 'guard_01' }] }, /Invalid --tick/],
    [{ fighter: 'wiz', flaggedTicks: [{ move: 'guard', tick: ' ', pose: 'guard_01' }] }, /Invalid --tick/]
  ]) {
    fs.writeFileSync(emptyVerdict, JSON.stringify(invalidVerdict));
    assert.throws(() => repairFrame({ rootDir: ROOT, artDir, verdict: emptyVerdict }), error);
  }
  fs.writeFileSync(emptyVerdict, JSON.stringify({ fighter: 'wiz', flaggedTicks: [] }));
  const emptyProc = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'repair-frame.js'), '--verdict', emptyVerdict], {
    env: makeHermeticEnv(), encoding: 'utf8'
  });
  assert.equal(emptyProc.status, 0, emptyProc.stderr);
  assert.match(emptyProc.stdout, /NO REPAIR JOBS: wiz/);

  // #18a: Path traversal guard rejects bad move and bad pose before filesystem access
  assert.throws(() => repairFrame({
    rootDir: ROOT,
    artDir,
    fighter: 'wiz',
    move: '../evil',
    pose: 'walk_01',
    mode: 'manifest',
    outDir: path.join(tmp, 'out-trav-move')
  }), /Invalid --move/);
  assert.throws(() => repairFrame({
    rootDir: ROOT,
    artDir,
    fighter: 'wiz',
    move: 'walk',
    pose: '../../etc/passwd',
    mode: 'manifest',
    outDir: path.join(tmp, 'out-trav-pose')
  }), /Invalid --pose/);
  assert.throws(() => repairFrame({ fighter: 'wiz', move: 'ss', pose: 'ss_01' }), /Invalid --move/);

  // #18a: Empty jobs (only specials) in --mode api skips runImageRunner cleanly without spawning uv
  const specialsOnlyVerdict = path.join(tmp, 'verdict_specials.json');
  fs.writeFileSync(specialsOnlyVerdict, JSON.stringify({
    fighter: 'wiz',
    verdict: 'FAIL',
    flaggedTicks: [{ move: 'specials', tick: 0, pose: 'sp_01', issue: 'skip me' }]
  }));
  const savedKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'dummy-key-never-invoked';
  t.after(() => {
    if (savedKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = savedKey;
  });
  const emptyApiRes = repairFrame({
    rootDir: ROOT,
    artDir,
    verdict: specialsOnlyVerdict,
    mode: 'api',
    outDir: path.join(tmp, 'out-specials-api')
  });
  assert.equal(emptyApiRes.jobsCount, 0);

  // #9 & #18a: applyRepairedImage transactional rollback on validation failure + batchMode skip
  const raw = makeSyntheticFighterRaw({ w: 256, h: 256, bg: 'green', leftSoleCenterFrac: 0.34, rightSoleCenterFrac: 0.68, soleHalfWidth: 14 });
  const rawPath = path.join(tmp, 'repair_raw.png');
  fs.writeFileSync(rawPath, raw.png);
  const walkDir = path.join(artDir, 'frames', 'walk');
  const walk02Png = path.join(walkDir, '002.png');
  const walkMovePath = path.join(walkDir, 'move.json');
  const fighterPath = path.join(artDir, 'fighter.json');
  const origFighter = fs.readFileSync(fighterPath, 'utf8');
  const badFighter = JSON.parse(origFighter);
  badFighter.density = -1;
  fs.writeFileSync(fighterPath, JSON.stringify(badFighter, null, 2) + '\n');

  const pngBefore = sha256File(walk02Png);
  const moveBefore = fs.readFileSync(walkMovePath, 'utf8');
  const target = resolveRepairTarget(JSON.parse(moveBefore), { pose: 'walk_02' });

  assert.throws(() => applyRepairedImage({
    rootDir: ROOT,
    artDir,
    templatesDir: path.join(ROOT, 'art', 'templates'),
    fighter: 'wiz',
    move: 'walk',
    archetype: 'quirky',
    target,
    rawInput: rawPath,
    batchMode: false
  }), /density/i);
  assert.equal(sha256File(walk02Png), pngBefore, 'applyRepairedImage rollback restores target PNG');
  assert.equal(fs.readFileSync(walkMovePath, 'utf8'), moveBefore, 'applyRepairedImage rollback restores move.json');

  // With batchMode: true, per-frame validateFighterDir is deferred so apply succeeds pending batch validation
  const batchApplied = repairFrame({
    rootDir: ROOT,
    artDir,
    fighter: 'wiz',
    move: 'walk',
    pose: 'walk_02',
    raw: rawPath,
    batchMode: true
  });
  assert.notEqual(sha256File(batchApplied.targetPngPath), pngBefore);
  fs.writeFileSync(fighterPath, origFighter);
  validateFighterDir(artDir, { allowPartial: true, expectedId: 'wiz' });
});

test('26. gen-fighter --overwrite dependsOn, scoped .env loading with inline comments, runner fallback/timeout, cancel_event, and gen-templates PNG-before-JSON write order', (t) => {
  const tmp = makeTempDir(t, 'ff-m2-misc-regress-');

  // #12: Existing prevRaw under --overwrite emits dependsOn + dynamicReferenceImages instead of static refImages
  const genOut = path.join(tmp, 'gen-ow');
  const freshArt = path.join(tmp, 'art-ow', 'wiz');
  const existingPrevRaw = path.join(genOut, 'wiz', 'raw', 'jab', 'jab_03.png');
  fs.mkdirSync(path.dirname(existingPrevRaw), { recursive: true });
  fs.writeFileSync(existingPrevRaw, makeSyntheticFighterRaw({ w: 64, h: 64, bg: 'white' }).png);

  const noOw = genFighter({
    rootDir: ROOT,
    artDir: freshArt,
    fighter: 'wiz',
    moves: 'jab',
    mode: 'manifest',
    outDir: genOut,
    overwrite: false
  });
  const smearNoOw = noOw.manifest.jobs.find(j => j.poseId === 'jab_04_smear');
  assert.equal(smearNoOw.referenceImages.includes(existingPrevRaw), true, 'without --overwrite, existing prevRaw stays static');
  assert.equal(smearNoOw.dependsOn, undefined);

  const withOw = genFighter({
    rootDir: ROOT,
    artDir: freshArt,
    fighter: 'wiz',
    moves: 'jab',
    mode: 'manifest',
    outDir: genOut,
    overwrite: true
  });
  const smearWithOw = withOw.manifest.jobs.find(j => j.poseId === 'jab_04_smear');
  assert.equal(smearWithOw.referenceImages.includes(existingPrevRaw), false, 'with --overwrite, prevRaw is not in static referenceImages');
  assert.deepEqual(smearWithOw.dependsOn, ['wiz__jab__jab_03']);
  assert.deepEqual(smearWithOw.dynamicReferenceImages, [existingPrevRaw]);

  // #35 & #20a: Quoted values with trailing inline # comments + allowedKeys & targetEnv isolation
  const dotenvPath = path.join(tmp, 'scoped.env');
  fs.writeFileSync(dotenvPath, [
    'GEMINI_API_KEY="gem # keep" # trailing comment',
    "OPENAI_API_KEY='oai # keep'   # trailing comment",
    'FF_IMAGE_MODEL="evil-hijack-model" # must not load when scoped',
    'UNRELATED_SECRET=nope'
  ].join('\n'));
  const scopedEnv = {};
  const loaded = maybeLoadEnv(
    { envFile: dotenvPath, allowedKeys: API_ENV_KEYS, targetEnv: scopedEnv },
    tmp
  );
  assert.equal(loaded.loaded, true);
  assert.equal(loaded.count, 2);
  assert.equal(scopedEnv.GEMINI_API_KEY, 'gem # keep');
  assert.equal(scopedEnv.OPENAI_API_KEY, 'oai # keep');
  assert.equal(scopedEnv.FF_IMAGE_MODEL, undefined);
  assert.equal(scopedEnv.UNRELATED_SECRET, undefined);
  assert.notEqual(process.env.GEMINI_API_KEY, 'gem # keep');

  // #20a: gen-fighter --mode manifest ignores --env-file (never loads .env outside --mode api)
  const missingEnvPath = path.join(tmp, 'does-not-exist.env');
  const manifestRes = genFighter({
    rootDir: ROOT,
    artDir: freshArt,
    fighter: 'wiz',
    moves: 'guard',
    poses: 'guard_01',
    mode: 'manifest',
    envFile: missingEnvPath,
    outDir: path.join(tmp, 'gen-manifest-no-env')
  });
  assert.equal(manifestRes.jobsCount, 1);

  // #27a: buildRunnerArgs falls back to repo tools/genai_image_runner.py when rootDir lacks one,
  // and resolveRunnerTimeoutMs returns bounded timeouts
  const emptyRoot = path.join(tmp, 'empty-root');
  fs.mkdirSync(emptyRoot, { recursive: true });
  const fbArgs = buildRunnerArgs({ rootDir: emptyRoot, manifestPath: '/tmp/m.json' });
  const pyRunnerArg = fbArgs[fbArgs.indexOf('python3') + 1];
  assert.equal(pyRunnerArg, path.join(ROOT, 'tools', 'genai_image_runner.py'));
  assert.ok(resolveRunnerTimeoutMs() >= 180_000);
  assert.ok(resolveRunnerTimeoutMs({ jobsCount: 10, concurrency: 2 }) >= 600_000);

  // #27a: genai_image_runner.py passes explicit HTTP timeouts to genai.Client / OpenAI and cancels sibling retries via cancel_event
  const pyCancelScript = path.join(tmp, 'check_timeout_cancel.py');
  fs.writeFileSync(pyCancelScript, `
import io
import json
import os
import sys
import threading
import time
from pathlib import Path
from unittest.mock import patch
from PIL import Image

sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'tools'))})
import genai_image_runner as runner

tmp = Path(${JSON.stringify(tmp)})
png_buf = io.BytesIO()
Image.new("RGBA", (8, 8), (10, 20, 30, 255)).save(png_buf, format="PNG")
ref_path = tmp / "cancel_ref.png"
ref_path.write_bytes(png_buf.getvalue())

captured = {"flaky_attempts": 0}
entered_backoff = threading.Event()
real_event_wait = threading.Event.wait

def observe_backoff(event, timeout=None):
    if threading.current_thread() is captured.get("flaky_worker"):
        entered_backoff.set()
    return real_event_wait(event, timeout)

manifest_path = tmp / "cancel_manifest.json"
manifest = {
    "noVideoGeneration": True,
    "jobs": [
        {"jobId": "flaky_job", "prompt": "flaky", "aspectRatio": "1:1", "referenceImages": [str(ref_path)], "rawOutputPath": str(tmp / "flaky.png")},
        {"jobId": "fatal_job", "prompt": "fatal", "aspectRatio": "1:1", "referenceImages": [str(ref_path)], "rawOutputPath": str(tmp / "fatal.png")},
    ],
}
manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
runner_args = ["--manifest", str(manifest_path), "--reference-root", str(tmp), "--output-root", str(tmp)]

os.environ["GEMINI_API_KEY"] = "dummy-gemini"
os.environ["OPENAI_API_KEY"] = "dummy-openai"

class FakeGeminiModels:
    def generate_content(self, **kwargs):
        prompt = kwargs["contents"][0]
        if prompt == "flaky":
            captured["flaky_attempts"] += 1
            assert captured["flaky_attempts"] == 1, "unexpected retry after sibling failure"
            captured["flaky_worker"] = threading.current_thread()
            e = RuntimeError("503 Service Unavailable")
            e.status_code = 503
            raise e
        assert entered_backoff.wait(timeout=3.0), "flaky worker never entered backoff"
        raise ValueError("fatal invalid prompt")

class FakeGeminiClient:
    def __init__(self, **kwargs):
        captured["gemini_http_options"] = kwargs.get("http_options")
        self.models = FakeGeminiModels()

class FakeOpenAIClient:
    def __init__(self, **kwargs):
        captured["openai_timeout"] = kwargs.get("timeout")
        captured["openai_max_retries"] = kwargs.get("max_retries")
        self.images = self
    def edit(self, **kwargs):
        raise ValueError("fatal openai")

import google.genai as ggenai
import openai as oai
with (patch.object(ggenai, "Client", FakeGeminiClient),
      patch.object(oai, "OpenAI", FakeOpenAIClient),
      patch.object(runner, "RETRY_BASE_DELAY", 10.0),
      patch.object(threading.Event, "wait", observe_backoff)):
    t0 = time.monotonic()
    try:
        runner.main([*runner_args, "--concurrency", "2", "--timeout", "120"])
        assert False, "expected fatal error"
    except ValueError:
        pass
    elapsed = time.monotonic() - t0
    assert elapsed < 3.0, f"cancel_event failed to interrupt sibling retry backoff (elapsed={elapsed:.2f}s)"
    assert captured["flaky_attempts"] == 1, f"flaky sibling retried after cancel: {captured['flaky_attempts']}"
    assert captured["gemini_http_options"]["timeout"] == 120000

    try:
        runner.main([*runner_args, "--backend", "openai", "--timeout", "95"])
        assert False, "expected fatal openai error"
    except ValueError:
        pass
    assert captured["openai_timeout"] == 95.0
    assert captured["openai_max_retries"] == 0, "the runner owns retries"

    manifest["jobs"][1]["dependsOn"] = ["flaky_job"]
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
    entered_backoff.clear()
    captured["flaky_attempts"] = 0

    def interrupt_scheduler(*args, **kwargs):
        assert entered_backoff.wait(timeout=3.0), "flaky worker never entered backoff"
        raise KeyboardInterrupt

    with patch.object(runner.concurrent.futures, "wait", interrupt_scheduler):
        try:
            runner.main([*runner_args, "--concurrency", "2"])
            assert False, "expected interrupt"
        except KeyboardInterrupt:
            pass
    assert captured["flaky_attempts"] == 1, "the interrupted worker retried during shutdown"

atomic_path = tmp / "interrupted.png"
atomic_path.write_bytes(b"previous frame")
with patch.object(runner.os, "replace", side_effect=KeyboardInterrupt):
    try:
        runner.write_png_atomic(atomic_path, png_buf.getvalue())
        assert False, "expected interrupt"
    except KeyboardInterrupt:
        pass
assert atomic_path.read_bytes() == b"previous frame"
assert not list(tmp.glob("interrupted.png.tmp.*")), "interrupted write left a temp PNG"

print("CANCEL_AND_TIMEOUT_OK")
`);
  const cancelProc = spawnSync(
    'uv',
    ['run', '--no-project', '--python', '3.12', '--with', UV_PKG_GOOGLE_GENAI, '--with', UV_PKG_OPENAI, '--with', UV_PKG_PILLOW, 'python3', '-B', pyCancelScript],
    { cwd: ROOT, env: makeHermeticEnv(), encoding: 'utf8', timeout: 30000 }
  );
  assert.equal(cancelProc.status, 0, `Python cancel/timeout test failed:\n${cancelProc.stdout}\n${cancelProc.stderr}`);
  assert.match(cancelProc.stdout, /CANCEL_AND_TIMEOUT_OK/);

  // #33: gen-templates writes pose PNGs atomically before template.json with zero leftover temp files
  const tplOut = path.join(tmp, 'atomic-tpl');
  generateTemplates({ outDir: tplOut, archetype: 'quirky', move: 'walk-stop' });
  const stopDir = path.join(tplOut, 'quirky', 'walk-stop');
  const entries = fs.readdirSync(stopDir);
  assert.equal(entries.some(f => f.includes('.tmp.')), false, 'no leftover temp files in template dir');
  const tplStat = fs.statSync(path.join(stopDir, 'template.json'));
  for (const png of entries.filter(f => f.endsWith('.png'))) {
    const pngStat = fs.statSync(path.join(stopDir, png));
    assert.ok(tplStat.mtimeMs >= pngStat.mtimeMs, `template.json must be written after ${png}`);
  }
});

test('27. gen-fighter rejects invalid moves and archetypes before writing manifests', (t) => {
  const tmp = makeTempDir(t, 'ff-gen-input-');
  const outDir = path.join(tmp, 'out');
  for (const [options, error] of [
    [{ moves: [] }, /Invalid --moves/],
    [{ moves: 'walk,../guard' }, /Invalid --moves/],
    [{ archetype: 'missing' }, /Invalid --archetype/]
  ]) {
    assert.throws(() => genFighter({ fighter: 'wiz', outDir, ...options }), error);
  }
  assert.equal(fs.existsSync(outDir), false);
  assert.throws(() => resolveTemplateMoveJson(tmp, '..', 'walk'), /Invalid template path/);
  assert.throws(() => resolveTemplateMoveJson(tmp, 'quirky', '..\\walk'), /Invalid template path/);
});

test('28. gen-fighter rolls back prior registrations after a frame failure and accepts pose-filtered incomplete moves', (t) => {
  const tmp = makeTempDir(t, 'ff-gen-transaction-');
  const artDir = path.join(tmp, 'art', 'wiz');
  seedWizBase(artDir);
  const { env } = makeOfflineImageRunner(tmp);
  env.GEMINI_API_KEY = 'dummy-gemini';
  const outDir = path.join(tmp, 'out');
  const genCli = path.join(ROOT, 'tools', 'gen-fighter.js');
  const guardDir = path.join(artDir, 'frames', 'guard');
  const guardMovePath = path.join(guardDir, 'move.json');
  const guardMove = JSON.parse(fs.readFileSync(guardMovePath, 'utf8'));
  guardMove.poses[0].file = 'custom_guard.png';
  const guardPng = path.join(guardDir, 'custom_guard.png');
  fs.copyFileSync(path.join(guardDir, '001.png'), guardPng);
  fs.writeFileSync(guardMovePath, JSON.stringify(guardMove));
  const originalFiles = [guardMovePath, guardPng, path.join(artDir, 'fighter.json')];
  const originalHashes = originalFiles.map(sha256File);

  const raw = makeSyntheticFighterRaw({ w: 256, h: 256, bg: 'white', leftSoleCenterFrac: 0.36, rightSoleCenterFrac: 0.68, soleHalfWidth: 14 });
  for (const move of ['guard', 'jump']) {
    const rawDir = path.join(outDir, 'wiz', 'raw', move);
    fs.mkdirSync(rawDir, { recursive: true });
    fs.writeFileSync(path.join(rawDir, `${move}_01.png`), raw.png);
  }
  const genArgs = [genCli, 'wiz', '--mode', 'api', '--apply', '--art-dir', artDir, '--out-dir', outDir];
  const failure = spawnSync(process.execPath, [
    ...genArgs, '--moves', 'guard,jump,jab', '--poses', 'guard_01,jump_01,jab_01'
  ], { env, encoding: 'utf8' });
  assert.notEqual(failure.status, 0);
  assert.match(failure.stderr, /jab_01\.png/);
  assert.deepEqual(originalFiles.map(sha256File), originalHashes);
  assert.equal(fs.existsSync(path.join(artDir, 'frames', 'jump')), false);

  const guardTemplate = JSON.parse(fs.readFileSync(path.join(ROOT, 'art', 'templates', 'quirky', 'guard', 'template.json'), 'utf8'));
  for (const pose of guardTemplate.poses) {
    fs.writeFileSync(path.join(outDir, 'wiz', 'raw', 'guard', `${pose.id}.png`), raw.png);
  }
  const completeGuard = spawnSync(process.execPath, [...genArgs, '--moves', 'guard'], { env, encoding: 'utf8' });
  assert.equal(completeGuard.status, 0, completeGuard.stderr);

  const jabRawDir = path.join(outDir, 'wiz', 'raw', 'jab');
  fs.mkdirSync(jabRawDir, { recursive: true });
  fs.writeFileSync(path.join(jabRawDir, 'jab_01.png'), raw.png);
  const mixArgs = [...genArgs, '--moves', 'guard,jab', '--poses', 'guard_01,jab_01'];
  const otherGuardPng = path.join(guardDir, '002.png');
  const savedGuardPng = path.join(tmp, 'saved_guard_02.png');
  fs.renameSync(otherGuardPng, savedGuardPng);
  const validationFailure = spawnSync(process.execPath, mixArgs, { env, encoding: 'utf8' });
  assert.notEqual(validationFailure.status, 0);
  assert.match(validationFailure.stderr, /002\.png/);
  const jabDir = path.join(artDir, 'frames', 'jab');
  assert.equal(fs.existsSync(jabDir), false);

  fs.renameSync(savedGuardPng, otherGuardPng);
  const success = spawnSync(process.execPath, mixArgs, { env, encoding: 'utf8' });
  assert.equal(success.status, 0, success.stderr);
  assert.notEqual(sha256File(guardPng), originalHashes[1]);
  const jab = JSON.parse(fs.readFileSync(path.join(jabDir, 'move.json'), 'utf8'));
  assert.deepEqual(jab.poses.map(pose => pose.id), ['jab_01']);
});

test('29. image runner receives only the selected provider credentials and enabled fallback credentials', (t) => {
  const tmp = makeTempDir(t, 'ff-gen-runner-env-');
  const artDir = path.join(tmp, 'art', 'wiz');
  seedWizBase(artDir);
  const { env, capturePath } = makeOfflineImageRunner(tmp);
  const envFile = path.join(tmp, 'credentials.env');
  fs.writeFileSync(envFile, [
    'GEMINI_API_KEY=fixture-gemini',
    'GOOGLE_API_KEY=fixture-google',
    'OPENAI_API_KEY=fixture-openai',
    'UNRELATED_TEST_SECRET=fixture-unrelated'
  ].join('\n'));
  const sharedArgs = ['--mode', 'api', '--env-file', envFile, '--art-dir', artDir, '--out-dir', path.join(tmp, 'out')];
  const genArgs = [path.join(ROOT, 'tools', 'gen-fighter.js'), 'wiz', '--moves', 'guard', '--poses', 'guard_01', ...sharedArgs];
  const repairArgs = [path.join(ROOT, 'tools', 'repair-frame.js'), '--fighter', 'wiz', '--move', 'guard', '--pose', 'guard_01', ...sharedArgs];

  for (const [args, inherited, expected] of [
    [
      [...genArgs, '--no-openai-fallback'],
      { OPENAI_API_KEY: 'inherited-openai' },
      { GEMINI_API_KEY: 'fixture-gemini', GOOGLE_API_KEY: 'fixture-google' }
    ],
    [
      genArgs,
      {},
      { GEMINI_API_KEY: 'fixture-gemini', GOOGLE_API_KEY: 'fixture-google', OPENAI_API_KEY: 'fixture-openai' }
    ],
    [
      [...repairArgs, '--model', 'gpt-image-2.6-sunburst'],
      { GEMINI_API_KEY: 'inherited-gemini', GOOGLE_API_KEY: 'inherited-google' },
      { OPENAI_API_KEY: 'fixture-openai' }
    ]
  ]) {
    const child = spawnSync(process.execPath, args, { env: { ...env, ...inherited }, encoding: 'utf8' });
    assert.equal(child.status, 0, child.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(capturePath, 'utf8')), expected);
  }
});
