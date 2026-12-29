'use strict';

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { inflateSync } = require('node:zlib');

const { encodePng, decodePng } = require('../tools/png.js');
const { readMotionInputs } = require('../tools/qc/motion-inputs.js');
const {
  ALLOWED_MOVES,
  DEFAULT_MOVES,
  buildMoveSidecar,
  parseCli: parseCaptureCli,
  selectStripTicks,
  startStaticServer: startCaptureStaticServer,
  startMp41xEncoder
} = require('../tools/qc/capture.js');
const {
  discoverQcMedia,
  evaluateCritic,
  normalizeVerdict,
  RUBRIC_KEYS
} = require('../tools/qc/critic.js');
const {
  runRepairLoop,
  parseCli: parseRepairLoopCli,
  resolveLoopModels,
  mapFlaggedMovesToCaptureMoves,
  buildSanitizedChildEnv
} = require('../tools/qc/repair-loop.js');
const { parseQcCli } = require('../scripts/browser-use/qc.js');
const { parseMotionCli, motionGatePassed } = require('../scripts/browser-use/motion.js');
const { FORBIDDEN_VIDEO_GEN_RE, probeMedia } = require('./e2e/lib/cli-probes.js');

const ROOT = path.resolve(__dirname, '..');
const CAPTURE_JS = path.join(ROOT, 'tools', 'qc', 'capture.js');
const POSE_TELEMETRY_PY = path.join(ROOT, 'tools', 'qc', 'pose_telemetry.py');
const CRITIC_JS = path.join(ROOT, 'tools', 'qc', 'critic.js');
const REPAIR_LOOP_JS = path.join(ROOT, 'tools', 'qc', 'repair-loop.js');

function makeTempDir(t, prefix = 'ff-qc-unit-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function sha256File(filePath) {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function runUvPoseTelemetry(args, opts = {}) {
  return spawnSync(
    'uv',
    [
      'run', '--no-project', '--python', '3.12',
      '--with', 'rtmlib',
      '--with', 'onnxruntime',
      '--with', 'numpy',
      POSE_TELEMETRY_PY,
      ...args
    ],
    { cwd: opts.cwd || ROOT, encoding: 'utf8', timeout: 180000 }
  );
}

function runOfflineCriticProbe(source) {
  const result = spawnSync('uv', [
    'run', '--offline', '--no-project', '--python', '3.12', 'python', '-B', '-c', source
  ], {
    cwd: ROOT,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      UV_CACHE_DIR: process.env.UV_CACHE_DIR,
      UV_PYTHON_INSTALL_DIR: process.env.UV_PYTHON_INSTALL_DIR
    },
    encoding: 'utf8',
    timeout: 30000
  });
  assert.ifError(result.error);
  return result;
}

function runNode(scriptPath, args, opts = {}) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: opts.cwd || ROOT,
    env: opts.env ? { ...process.env, ...opts.env } : process.env,
    encoding: 'utf8',
    timeout: 120000
  });
}

function drawStickFigureIntoRgb(buf, width, height, {
  cx,
  hipY,
  headR,
  lAnkleX,
  rAnkleX,
  floorY
}) {
  const drawCircle = (px, py, r, rgb) => {
    for (let y = Math.max(0, Math.floor(py - r)); y <= Math.min(height - 1, Math.ceil(py + r)); y++) {
      for (let x = Math.max(0, Math.floor(px - r)); x <= Math.min(width - 1, Math.ceil(px + r)); x++) {
        if ((x - px) ** 2 + (y - py) ** 2 <= r * r) {
          const i = (y * width + x) * 3;
          buf[i] = rgb[0];
          buf[i + 1] = rgb[1];
          buf[i + 2] = rgb[2];
        }
      }
    }
  };
  const drawLine = (x0, y0, x1, y1, thick, rgb) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
    for (let s = 0; s <= steps; s++) {
      const u = s / steps;
      drawCircle(x0 + (x1 - x0) * u, y0 + (y1 - y0) * u, thick, rgb);
    }
  };
  const skin = [235, 195, 160];
  const shirt = [70, 140, 230];
  const pants = [45, 70, 120];
  drawLine(cx, hipY, cx, hipY - 42, 7, shirt);
  drawCircle(cx, hipY - 56, headR, skin);
  drawLine(cx - 10, hipY - 34, cx - 22, hipY - 10, 4, skin);
  drawLine(cx + 10, hipY - 34, cx + 24, hipY - 12, 4, skin);
  drawLine(cx - 6, hipY, lAnkleX, floorY, 5, pants);
  drawLine(cx + 6, hipY, rAnkleX, floorY, 5, pants);
  drawCircle(lAnkleX, floorY, 5, [220, 220, 220]);
  drawCircle(rAnkleX, floorY, 5, [220, 220, 220]);
}

function buildSyntheticMp4(mp4Path, {
  width = 320,
  height = 240,
  frames = 24,
  fps = 24,
  mode = 'good',
  sideBySide = false
} = {}) {
  const rawFrames = [];
  for (let f = 0; f < frames; f++) {
    const buf = Buffer.alloc(width * height * 3);
    for (let i = 0; i < buf.length; i += 3) {
      buf[i] = 28;
      buf[i + 1] = 24;
      buf[i + 2] = 40;
    }
    if (mode !== 'blank') {
      const phase = (f / frames) * Math.PI * 2;
      let cx = sideBySide ? 320 : 160;
      let hipY = sideBySide ? 420 : 135;
      let headR = sideBySide ? 22 : 14;
      let lAnkleX = cx - 15 + Math.sin(phase) * (sideBySide ? 36 : 20);
      let rAnkleX = cx + 15 - Math.sin(phase) * (sideBySide ? 36 : 20);
      const floorY = sideBySide ? 600 : 205;

      if (mode === 'sliding_foot') {
        cx = 90 + f * 5;
        lAnkleX = cx - 12;
        rAnkleX = cx + 12;
      } else if (mode === 'teleport_hip') {
        hipY = f === Math.floor(frames / 2) ? 75 : 135;
      } else if (mode === 'hop_no_cross') {
        lAnkleX = 140;
        rAnkleX = 180;
        hipY = 135 - Math.abs(Math.sin(phase)) * 18;
      } else if (mode === 'shrinking_head') {
        headR = f < frames / 2 ? 18 : 6;
      }

      if (sideBySide) {
        // Left panel: clean candidate
        const scale = 2.0;
        const drawScaled = (x0, y0, x1, y1, r, rgb) => {
          const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
          for (let s = 0; s <= steps; s++) {
            const u = s / steps;
            const px = x0 + (x1 - x0) * u;
            const py = y0 + (y1 - y0) * u;
            for (let y = Math.max(0, Math.floor(py - r)); y <= Math.min(height - 1, Math.ceil(py + r)); y++) {
              for (let x = Math.max(0, Math.floor(px - r)); x <= Math.min(width - 1, Math.ceil(px + r)); x++) {
                if ((x - px) ** 2 + (y - py) ** 2 <= r * r) {
                  const i = (y * width + x) * 3;
                  buf[i] = rgb[0];
                  buf[i + 1] = rgb[1];
                  buf[i + 2] = rgb[2];
                }
              }
            }
          }
        };
        const paintPerson = (pcx, phipY, plAnkleX, prAnkleX) => {
          drawScaled(pcx, phipY, pcx, phipY - 42 * scale, 7 * scale, [70, 140, 230]);
          drawScaled(pcx, phipY - 56 * scale, pcx, phipY - 56 * scale, 14 * scale, [235, 195, 160]);
          drawScaled(pcx - 10 * scale, phipY - 34 * scale, pcx - 22 * scale, phipY - 10 * scale, 4 * scale, [235, 195, 160]);
          drawScaled(pcx + 10 * scale, phipY - 34 * scale, pcx + 24 * scale, phipY - 12 * scale, 4 * scale, [235, 195, 160]);
          drawScaled(pcx - 6 * scale, phipY, plAnkleX, floorY, 5 * scale, [45, 70, 120]);
          drawScaled(pcx + 6 * scale, phipY, prAnkleX, floorY, 5 * scale, [45, 70, 120]);
          drawScaled(plAnkleX, floorY, plAnkleX, floorY, 5 * scale, [220, 220, 220]);
          drawScaled(prAnkleX, floorY, prAnkleX, floorY, 5 * scale, [220, 220, 220]);
        };
        paintPerson(320, 420, 320 - 30 + Math.sin(phase) * 40, 320 + 30 - Math.sin(phase) * 40);
        // Right panel: teleport_hip distractor (must be ignored by --side auto)
        const badHipY = f === Math.floor(frames / 2) ? 260 : 420;
        paintPerson(960, badHipY, 960 - 30 + Math.sin(phase) * 40, 960 + 30 - Math.sin(phase) * 40);
      } else {
        drawStickFigureIntoRgb(buf, width, height, { cx, hipY, headR, lAnkleX, rAnkleX, floorY });
      }
    }
    rawFrames.push(buf);
  }
  fs.mkdirSync(path.dirname(mp4Path), { recursive: true });
  const res = spawnSync(
    'ffmpeg',
    [
      '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24',
      '-s', `${width}x${height}`, '-r', String(fps),
      '-i', 'pipe:0',
      '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      mp4Path
    ],
    { input: Buffer.concat(rawFrames), encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 }
  );
  if (res.status !== 0) {
    throw Error(`ffmpeg failed: ${res.stderr.toString('utf8')}`);
  }
  return mp4Path;
}

function writeSyntheticFighterPng(filePath, { width = 360, height = 360, footX = 180, soleY = 340, tint = [40, 110, 220] } = {}) {
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const headCy = soleY - 160;
      const inHead = (x - footX) ** 2 + (y - headCy) ** 2 <= 18 * 18;
      const inTorso = Math.abs(x - footX) <= 18 && y >= headCy + 16 && y <= soleY - 60;
      const inLeg = Math.abs(x - footX) <= 10 && y >= soleY - 60 && y <= soleY;
      const inSole = Math.abs(x - footX) <= 20 && y >= soleY - 8 && y <= soleY;
      const idx = (y * width + x) * 4;
      if (inHead) {
        rgba[idx] = 230; rgba[idx + 1] = 190; rgba[idx + 2] = 150; rgba[idx + 3] = 255;
      } else if (inTorso) {
        rgba[idx] = tint[0]; rgba[idx + 1] = tint[1]; rgba[idx + 2] = tint[2]; rgba[idx + 3] = 255;
      } else if (inLeg || inSole) {
        rgba[idx] = 30; rgba[idx + 1] = 40; rgba[idx + 2] = 60; rgba[idx + 3] = 255;
      }
    }
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, encodePng(width, height, rgba));
}

function createRepairSandbox(t, fighterId = 'wiz') {
  const sandbox = makeTempDir(t, 'ff-qc-repair-sb-');
  fs.cpSync(path.join(ROOT, 'tools'), path.join(sandbox, 'tools'), { recursive: true });
  fs.mkdirSync(path.join(sandbox, 'src'), { recursive: true });
  for (const f of ['sim.js', 'cels.js', 'emissions.js', 'stance.js', `${fighterId}.js`, `${fighterId}-frames.js`, `${fighterId}.webp`]) {
    const src = path.join(ROOT, 'src', f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(sandbox, 'src', f));
  }
  fs.mkdirSync(path.join(sandbox, 'art'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'art', 'schema'), path.join(sandbox, 'art', 'schema'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'art', 'templates'), path.join(sandbox, 'art', 'templates'), { recursive: true });
  const dstArtDir = path.join(sandbox, 'art', fighterId);
  fs.mkdirSync(dstArtDir, { recursive: true });
  for (const entry of fs.readdirSync(path.join(ROOT, 'art', fighterId), { withFileTypes: true })) {
    if (entry.isFile() && (entry.name.endsWith('.webp') || entry.name === 'layout.json')) {
      fs.copyFileSync(path.join(ROOT, 'art', fighterId, entry.name), path.join(dstArtDir, entry.name));
    }
  }

  const dstDesign = path.join(sandbox, 'docs', 'design');
  fs.mkdirSync(dstDesign, { recursive: true });
  for (const entry of fs.readdirSync(path.join(ROOT, 'docs', 'design'), { withFileTypes: true })) {
    if (entry.isFile() || entry.isSymbolicLink()) {
      fs.symlinkSync(path.join(ROOT, 'docs', 'design', entry.name), path.join(dstDesign, entry.name), 'file');
    }
  }

  const moveDir = path.join(sandbox, 'art', fighterId, 'frames', 'walk');
  fs.mkdirSync(moveDir, { recursive: true });
  for (let i = 1; i <= 3; i++) {
    writeSyntheticFighterPng(path.join(moveDir, `00${i}.png`));
  }
  fs.writeFileSync(path.join(moveDir, 'move.json'), JSON.stringify({
    schemaVersion: 1,
    fighter: fighterId,
    archetype: 'quirky',
    move: 'walk',
    format: 'png-frames',
    atlasReady: ['webp', 'astc', 'ktx2'],
    strideLength: 60,
    cycleTicks: 6,
    poses: [1, 2, 3].map(i => ({
      id: `walk_0${i}`,
      file: `00${i}.png`,
      width: 360,
      height: 360,
      pivot: { x: 180, y: 340 },
      dx: 0,
      lift: 0,
      footPlant: { planted: 'lead', anchorX: 16, anchorY: 0 },
      anchors: { head: [10, 240], hip: [0, 130], butt: [-18, 126], vent: [-22, 124] },
      smear: false
    })),
    timeline: [
      { tick: 0, duration: 2, pose: 'walk_01', phase: 'contact', footPlantTick: true, brakeTick: false, dust: true },
      { tick: 2, duration: 2, pose: 'walk_02', phase: 'transition_snap', footPlantTick: false, brakeTick: false, dust: false },
      { tick: 4, duration: 2, pose: 'walk_03', phase: 'contact', footPlantTick: true, brakeTick: false, dust: true }
    ],
    boxes: { hurt: [[-27, 0, 54, 178]], hit: [] }
  }, null, 2));
  const layoutPath = path.join(sandbox, 'art', fighterId, 'layout.json');
  const density = fs.existsSync(layoutPath) ? (JSON.parse(fs.readFileSync(layoutPath, 'utf8')).density || 1) : 1;
  fs.writeFileSync(path.join(sandbox, 'art', fighterId, 'fighter.json'), JSON.stringify({
    schemaVersion: 1,
    id: fighterId,
    archetype: 'quirky',
    scale: 1.39,
    density,
    strideLength: 60,
    atlasReady: ['webp', 'astc', 'ktx2'],
    coveredMoves: ['walk'],
    legacySheets: 'layout.json'
  }, null, 2));
  return sandbox;
}

test('pose_telemetry.py rejects missing input and detects each biomechanical defect mode', (t) => {
  const dir = makeTempDir(t);

  const missing = runUvPoseTelemetry(['--input', path.join(dir, 'missing.mp4'), '--out', path.join(dir, 'missing.json')]);
  assert.notEqual(missing.status, 0);

  const cases = [
    { mode: 'blank', flag: 'ankle_stance_lock_pass', frames: 12 },
    { mode: 'sliding_foot', flag: 'ankle_stance_lock_pass', frames: 24 },
    { mode: 'teleport_hip', flag: 'hip_y_smooth_pass', frames: 24 },
    { mode: 'hop_no_cross', flag: 'stride_alternation_pass', frames: 24 },
    { mode: 'shrinking_head', flag: 'head_scale_stable_pass', frames: 24 }
  ];

  for (const tc of cases) {
    const mp4 = buildSyntheticMp4(path.join(dir, `${tc.mode}.mp4`), { mode: tc.mode, frames: tc.frames });
    const outJson = path.join(dir, `${tc.mode}.json`);
    const res = runUvPoseTelemetry(['--input', mp4, '--out', outJson]);
    assert.notEqual(res.status, 0, `${tc.mode} must exit nonzero`);
    const data = JSON.parse(fs.readFileSync(outJson, 'utf8'));
    assert.equal(data.assertions[tc.flag], false, `${tc.mode} must fail ${tc.flag}`);
  }
});

test('pose_telemetry.py passes clean walk and isolates left candidate in 1280x720 side-by-side MP4', (t) => {
  const dir = makeTempDir(t);

  const goodMp4 = buildSyntheticMp4(path.join(dir, 'good.mp4'), { mode: 'good', frames: 24 });
  const goodOut = path.join(dir, 'good.json');
  const goodRes = runUvPoseTelemetry(['--input', goodMp4, '--out', goodOut]);
  assert.equal(goodRes.status, 0, `good.mp4 failed:\n${goodRes.stderr}`);
  const goodData = JSON.parse(fs.readFileSync(goodOut, 'utf8'));
  assert.equal(goodData.assertions.all_pass, true);
  assert.equal(goodData.ticks.length, 24);
  for (const tick of goodData.ticks) {
    for (const k of ['hip_y', 'left_ankle_x', 'left_ankle_y', 'right_ankle_x', 'right_ankle_y', 'head_scale']) {
      assert.ok(Number.isFinite(tick[k]), `Expected finite ${k}`);
    }
  }

  const sbsMp4 = buildSyntheticMp4(path.join(dir, 'wiz_walk_fwd_1x.mp4'), {
    width: 1280,
    height: 720,
    frames: 24,
    mode: 'good',
    sideBySide: true
  });
  const sbsOut = path.join(dir, 'sbs.json');
  const sbsRes = runUvPoseTelemetry(['--input', sbsMp4, '--side', 'auto', '--out', sbsOut]);
  assert.equal(sbsRes.status, 0, `side-by-side isolation failed:\n${sbsRes.stderr}`);
  const sbsData = JSON.parse(fs.readFileSync(sbsOut, 'utf8'));
  assert.equal(sbsData.side, 'left');
  assert.equal(sbsData.assertions.hip_y_smooth_pass, true, 'Right-panel teleport_hip must not pollute left candidate');
  assert.equal(sbsData.assertions.all_pass, true);
});

test('critic.js handles offline manifest, API credential guard, verdict normalization, and invalid inputs', (t) => {
  const dir = makeTempDir(t, 'ff-qc-critic-');

  const offOut = path.join(dir, 'offline', 'critic_verdict.json');
  const offRes = runNode(
    CRITIC_JS,
    ['rex', '--mode', 'manifest', '--qc-dir', path.join(dir, 'empty_qc'), '--out', offOut],
    { env: { GEMINI_API_KEY: '', GOOGLE_API_KEY: '' } }
  );
  assert.equal(offRes.status, 0, offRes.stderr);
  const offJson = JSON.parse(fs.readFileSync(path.join(path.dirname(offOut), 'critic-manifest.json'), 'utf8'));
  assert.equal(offJson.noVideoGeneration, true);
  assert.equal(offJson.status, 'AWAITING_REVIEW');
  assert.deepEqual(offJson.rubric, RUBRIC_KEYS);
  assert.equal(fs.existsSync(offOut), false);

  const apiOut = path.join(dir, 'should_not_exist', 'critic_verdict.json');
  const apiRes = runNode(
    CRITIC_JS,
    ['rex', '--mode', 'api', '--out', apiOut],
    { env: { GEMINI_API_KEY: '', GOOGLE_API_KEY: '' } }
  );
  assert.notEqual(apiRes.status, 0);
  assert.equal(fs.existsSync(path.dirname(apiOut)), false, 'API guard must fail before creating output dirs');

  const lowIn = path.join(dir, 'low.json');
  fs.writeFileSync(lowIn, JSON.stringify({
    fighter: 'wiz',
    reference: 'vip',
    scores: {
      foot_lock: 2,
      leg_alternation: 5,
      hip_head_arc: 5,
      volume_consistency: 5,
      silhouette_readability: 5,
      weight_vs_reference: 5
    }
  }));
  const normOut = path.join(dir, 'norm_verdict.json');
  const normRes = evaluateCritic({ fighter: 'wiz', mode: 'manifest', verdictFile: lowIn, out: normOut });
  assert.equal(normRes.verdict.verdict, 'FAIL');
  assert.deepEqual(normRes.verdict.flaggedTicks, []);

  assert.throws(() => normalizeVerdict({
    fighter: 'wiz',
    scores: {
      foot_lock: 6,
      leg_alternation: 4,
      hip_head_arc: 4,
      volume_consistency: 4,
      silhouette_readability: 4,
      weight_vs_reference: 4
    }
  }));

  const badJsonPath = path.join(dir, 'bad.json');
  fs.writeFileSync(badJsonPath, '{bad');
  const badRes = runNode(CRITIC_JS, ['wiz', '--mode', 'manifest', '--verdict-file', badJsonPath, '--out', path.join(dir, 'bad_out.json')]);
  assert.notEqual(badRes.status, 0);

  for (const dangling of [['rex', '--mode'], ['rex', '--ref'], ['rex', '--out'], ['rex', '--threshold']]) {
    const res = runNode(CRITIC_JS, dangling);
    assert.notEqual(res.status, 0, `critic.js must reject dangling ${dangling[1]}`);
  }
  for (const dangling of [['rex', '--ref'], ['rex', '--out-dir'], ['rex', '--moves'], ['rex', '--root']]) {
    const res = runNode(CAPTURE_JS, dangling);
    assert.notEqual(res.status, 0, `capture.js must reject dangling ${dangling[1]}`);
  }
});

test('repair-loop.js performs surgical single-frame repair, preserves unflagged SHA-256, and enforces --strict-pass', (t) => {
  const sandbox = createRepairSandbox(t, 'wiz');
  const moveDir = path.join(sandbox, 'art', 'wiz', 'frames', 'walk');
  const moveJsonPath = path.join(moveDir, 'move.json');

  const h1Before = sha256File(path.join(moveDir, '001.png'));
  const h2Before = sha256File(path.join(moveDir, '002.png'));
  const h3Before = sha256File(path.join(moveDir, '003.png'));
  const preMove = JSON.parse(fs.readFileSync(moveJsonPath, 'utf8'));

  const verdictPath = path.join(sandbox, 'fail_verdict.json');
  fs.writeFileSync(verdictPath, JSON.stringify({
    fighter: 'wiz',
    reference: 'vip',
    verdict: 'FAIL',
    scores: {
      foot_lock: 2,
      leg_alternation: 4,
      hip_head_arc: 4,
      volume_consistency: 4,
      silhouette_readability: 4,
      weight_vs_reference: 4
    },
    flaggedTicks: [{ move: 'walk', tick: 2, pose: 'walk_02', issue: 'Ankle slipped on transition' }]
  }, null, 2));

  // 0. Dangling, flag-swallowing, empty --flag=, and unknown CLI flags fail with exit 1 before touching filesystem
  const neverCreatedOut = path.join(sandbox, 'should_not_exist_cli', 'critic_verdict.json');
  const cliRejectCases = [
    ...['--mode', '--ref', '--out', '--qc-dir', '--max-iters', '--repaired-dir', '--threshold', '--model', '--root'].map(flag => ({
      args: ['wiz', '--verdict-file', verdictPath, '--out', neverCreatedOut, flag],
      pattern: new RegExp(`${flag} requires a value`)
    })),
    { args: ['wiz', '--out', neverCreatedOut, '--verdict-file'], pattern: /--verdict-file requires a value/ },
    { args: ['wiz', '--verdict-file', verdictPath, '--ref', '--strict-pass'], pattern: /--ref requires a value/ },
    { args: ['wiz', '--verdict-file', verdictPath, '--mode', '--skip-capture'], pattern: /--mode requires a value/ },
    ...['--mode=', '--ref=', '--max-iters=', '--out='].map(flagEq => ({
      args: ['wiz', '--verdict-file', verdictPath, flagEq],
      pattern: new RegExp(`${flagEq.slice(0, -1)} requires a value`)
    })),
    { args: ['wiz', '--verdict-file', verdictPath, '--unknown-flag'], pattern: /Unknown option: --unknown-flag/ }
  ];
  for (const tc of cliRejectCases) {
    const res = runNode(path.join(sandbox, 'tools', 'qc', 'repair-loop.js'), tc.args, { cwd: sandbox });
    assert.equal(res.status, 1, `repair-loop.js must exit 1 for ${tc.args.join(' ')}`);
    assert.match(res.stderr, tc.pattern, `Unexpected stderr for ${tc.args.join(' ')}: ${res.stderr}`);
  }
  assert.equal(fs.existsSync(path.dirname(neverCreatedOut)), false, 'Rejected CLI flags must not create --out directory');
  assert.equal(fs.existsSync(path.join(sandbox, 'artifacts')), false, 'Rejected CLI flags must not create artifacts/');

  // 1. Missing replacement frames leave the existing review unresolved.
  const strictRes = runNode(
    path.join(sandbox, 'tools', 'qc', 'repair-loop.js'),
    ['wiz', '--mode', 'manifest', '--verdict-file', verdictPath, '--max-iters', '1', '--strict-pass'],
    { cwd: sandbox }
  );
  assert.notEqual(strictRes.status, 0);
  assert.match(strictRes.stderr, /AWAITING_FRAMES/);
  assert.equal(sha256File(path.join(moveDir, '002.png')), h2Before);

  // 2. Corrupt verdict JSON must exit nonzero cleanly
  const corruptPath = path.join(sandbox, 'corrupt.json');
  fs.writeFileSync(corruptPath, '{not json');
  const corruptRes = runNode(
    REPAIR_LOOP_JS,
    ['wiz', '--mode', 'manifest', '--verdict-file', corruptPath, '--root', sandbox],
    { cwd: sandbox }
  );
  assert.notEqual(corruptRes.status, 0);

  // 3. Surgical apply via --repaired-dir updates ONLY 002.png and poses[1]
  const repairedDir = path.join(sandbox, 'repaired_raw', 'walk');
  writeSyntheticFighterPng(path.join(repairedDir, 'walk_02_t2.png'), { tint: [220, 90, 40] });

  const repRes = runNode(
    path.join(sandbox, 'tools', 'qc', 'repair-loop.js'),
    ['wiz', '--mode', 'manifest', '--verdict-file', verdictPath, '--repaired-dir', path.join(sandbox, 'repaired_raw'), '--max-iters', '1'],
    { cwd: sandbox }
  );
  assert.equal(repRes.status, 0, repRes.stderr);
  assert.equal(sha256File(path.join(moveDir, '001.png')), h1Before, 'Unflagged 001.png must stay byte-identical');
  assert.notEqual(sha256File(path.join(moveDir, '002.png')), h2Before, 'Flagged 002.png must be updated');
  assert.equal(sha256File(path.join(moveDir, '003.png')), h3Before, 'Unflagged 003.png must stay byte-identical');

  const postMove = JSON.parse(fs.readFileSync(moveJsonPath, 'utf8'));
  assert.deepEqual(postMove.timeline, preMove.timeline);
  assert.deepEqual(postMove.boxes, preMove.boxes);
  assert.deepEqual(postMove.poses[0], preMove.poses[0]);
  assert.deepEqual(postMove.poses[2], preMove.poses[2]);
  assert.ok(fs.existsSync(path.join(sandbox, 'src', 'wiz.webp')));
  const postVerdict = JSON.parse(fs.readFileSync(path.join(sandbox, 'artifacts', 'qc', 'wiz', 'critic_verdict.json'), 'utf8'));
  const report = JSON.parse(fs.readFileSync(path.join(sandbox, 'artifacts', 'qc', 'wiz', 'repair_loop_report.json'), 'utf8'));
  assert.equal(report.status, 'AWAITING_REVIEW');
  assert.equal(report.iterations[0].appliedCount, 1);
  assert.equal(postVerdict.verdict, 'FAIL');
  assert.deepEqual(postVerdict.flaggedTicks, JSON.parse(fs.readFileSync(verdictPath, 'utf8')).flaggedTicks);
});

test('tools/qc/, scripts/browser-use/qc.js, and test/animation.html contain zero forbidden video-gen tokens', () => {
  const targets = [
    ...fs.readdirSync(path.join(ROOT, 'tools', 'qc')).map(f => path.join(ROOT, 'tools', 'qc', f)),
    path.join(ROOT, 'scripts', 'browser-use', 'qc.js'),
    path.join(ROOT, 'test', 'animation.html')
  ];
  for (const file of targets) {
    if (!fs.statSync(file).isFile()) continue;
    const text = fs.readFileSync(file, 'utf8');
    const match = FORBIDDEN_VIDEO_GEN_RE.exec(text);
    assert.equal(match, null, `Forbidden token ${match?.[0]} found in ${path.relative(ROOT, file)}`);
  }
});

test('capture.js renders originX-aligned ruler numeric labels and #bbff33 major ticks on both panels and _strip.png', (t) => {
  const dir = makeTempDir(t, 'ff-qc-ruler-');
  const capRes = runNode(CAPTURE_JS, ['rex', '--ref', 'vip', '--moves', 'walk_fwd', '--out-dir', dir]);
  assert.equal(capRes.status, 0, `capture.js failed:\n${capRes.stderr}`);

  const mp4Path = path.join(dir, 'rex_walk_fwd_1x.mp4');
  const stripPath = path.join(dir, 'rex_walk_fwd_strip.png');
  assert.ok(fs.existsSync(mp4Path), 'Expected MP4 output');
  assert.ok(fs.existsSync(stripPath), 'Expected _strip.png output');

  const framePngPath = path.join(dir, 'mp4_frame0.png');
  const ffRes = spawnSync(
    'ffmpeg',
    ['-y', '-i', mp4Path, '-vf', 'select=eq(n\\,0)', '-vframes', '1', framePngPath],
    { encoding: 'utf8', timeout: 30000 }
  );
  assert.equal(ffRes.status, 0, `ffmpeg frame extract failed:\n${ffRes.stderr}`);

  const mp4Img = decodePng(framePngPath, { requireTransparency: false, requireRgba: false });
  assert.equal(mp4Img.w, 1280);
  assert.equal(mp4Img.h, 720);

  let leftLabelPixels = 0;
  let rightLabelPixels = 0;
  for (let y = 624; y <= 638; y++) {
    for (let x = 0; x < 1280; x++) {
      if (x >= 638 && x <= 642) continue;
      const i = (y * mp4Img.w + x) * 4;
      if (mp4Img.pixels[i] > 180 && mp4Img.pixels[i + 1] > 180 && mp4Img.pixels[i + 2] > 180) {
        if (x < 638) leftLabelPixels++;
        else rightLabelPixels++;
      }
    }
  }
  assert.ok(leftLabelPixels > 20, `Expected bright ruler label pixels on left panel y=624..638, got ${leftLabelPixels}`);
  assert.ok(rightLabelPixels > 20, `Expected bright ruler label pixels on right panel y=624..638, got ${rightLabelPixels}`);

  let leftMajorTicks = 0;
  let rightMajorTicks = 0;
  for (let y = 602; y <= 622; y++) {
    for (let x = 0; x < 1280; x++) {
      if (x >= 638 && x <= 642) continue;
      const i = (y * mp4Img.w + x) * 4;
      const g = mp4Img.pixels[i + 1];
      const b = mp4Img.pixels[i + 2];
      if (g > 200 && (g - b) > 80) {
        if (x < 638) leftMajorTicks++;
        else rightMajorTicks++;
      }
    }
  }
  assert.ok(leftMajorTicks > 10, `Expected #bbff33 major tick pixels on left panel y=602..622, got ${leftMajorTicks}`);
  assert.ok(rightMajorTicks > 10, `Expected #bbff33 major tick pixels on right panel y=602..622, got ${rightMajorTicks}`);

  const stripImg = decodePng(stripPath, { requireTransparency: false, requireRgba: true });
  assert.equal(stripImg.h, 360);

  let stripLabelPixels = 0;
  for (let y = 313; y <= 324; y++) {
    for (let x = 0; x < stripImg.w; x++) {
      const i = (y * stripImg.w + x) * 4;
      const r = stripImg.pixels[i];
      const g = stripImg.pixels[i + 1];
      const b = stripImg.pixels[i + 2];
      if ((r > 180 && g > 180 && b > 180) || (g > 200 && b < 80)) {
        stripLabelPixels++;
      }
    }
  }
  assert.ok(stripLabelPixels > 20, `Expected bright ruler label pixels on _strip.png y=313..324, got ${stripLabelPixels}`);

  let stripMajorTicks = 0;
  for (let y = 301; y <= 311; y++) {
    for (let x = 0; x < stripImg.w; x++) {
      const i = (y * stripImg.w + x) * 4;
      if (stripImg.pixels[i + 1] > 200 && stripImg.pixels[i + 2] < 80) {
        stripMajorTicks++;
      }
    }
  }
  assert.ok(stripMajorTicks > 10, `Expected #bbff33 major tick pixels on _strip.png y=301..311, got ${stripMajorTicks}`);
});

test('selectStripTicks samples one sequential stride cycle for cyclic walk moves while preserving non-cyclic and numeric callers', () => {
  assert.deepEqual(selectStripTicks(48), [0, 7, 13, 20, 27, 34, 40, 47]);

  const hipPattern = [1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6, 7, 8, 8];
  const hipFrames = Array.from({ length: 48 }, (_, t) => ({
    tick: t,
    move: 'walk_fwd',
    candPose: `walk:${hipPattern[t % hipPattern.length]}:${(-3.7 * t).toFixed(2)}:0`
  }));
  const hipTicks = selectStripTicks(hipFrames.length, { move: 'walk_fwd', frames: hipFrames });
  assert.deepEqual(hipTicks, [0, 2, 4, 5, 7, 9, 11, 12]);
  assert.deepEqual(
    hipTicks.map(t => hipFrames[t].candPose.split(':').slice(0, 2).join(':')),
    ['walk:1', 'walk:2', 'walk:3', 'walk:4', 'walk:5', 'walk:6', 'walk:7', 'walk:8']
  );

  const backFrames = Array.from({ length: 48 }, (_, t) => ({
    tick: t,
    move: 'walk_back',
    candPose: `walk:${9 - hipPattern[t % hipPattern.length]}:${(2.9 * t).toFixed(2)}:0`
  }));
  const backTicks = selectStripTicks(backFrames.length, { move: 'walk_back', frames: backFrames });
  assert.deepEqual(backTicks, [0, 2, 4, 5, 7, 9, 11, 12]);

  const rexSeq = [5, 5, 6, 6, 7, 8, 8, 9, 9, 10, 11, 11, 12, 12, 1, 2, 2, 3, 4, 4];
  const rexFrames = Array.from({ length: 48 }, (_, t) => ({
    tick: t,
    move: 'walk_fwd',
    candPose: `walk:${rexSeq[t % rexSeq.length]}:${(-4.4 * t).toFixed(2)}:0`
  }));
  const rexTicks = selectStripTicks(rexFrames.length, { move: 'walk_fwd', frames: rexFrames });
  assert.equal(rexTicks.length, 8);
  assert.ok(rexTicks[rexTicks.length - 1] < rexSeq.length, 'Must stay within the first stride cycle');
  assert.deepEqual(
    rexTicks.map(t => Number(rexFrames[t].candPose.split(':')[1])),
    [5, 7, 8, 10, 11, 1, 2, 4]
  );

  const stopFrames = hipFrames.map(f => ({ ...f, move: 'walk_stop' }));
  assert.deepEqual(selectStripTicks(stopFrames.length, { move: 'walk_stop', frames: stopFrames }), [0, 7, 13, 20, 27, 34, 40, 47]);

  const stalledFrames = Array.from({ length: 48 }, (_, t) => ({ tick: t, move: 'walk_fwd', candPose: 'idle:1:0:0' }));
  assert.deepEqual(selectStripTicks(stalledFrames.length, { move: 'walk_fwd', frames: stalledFrames }), [0, 7, 13, 20, 27, 34, 40, 47]);
  assert.deepEqual(selectStripTicks(48, { move: 'walk_fwd', strideTicks: 15 }), [0, 2, 4, 6, 8, 10, 12, 14]);
});

test('capture sidecars map stage coordinates onto the encoded ruler as each panel pans', async (t) => {
  const width = 1280;
  const rulerRow = 606;
  const rowPairBytes = width * 2 * 3;
  const sampleTicks = [0, 40];

  for (const left of [false, true]) {
    await t.test(left ? 'left facing from the right wall' : 'right facing from the left wall', () => {
      const dir = makeTempDir(t, 'ff-qc-panel-transform-');
      const args = ['sku', '--ref', 'vip', '--moves', 'ss', '--draft', '--wall', 'self', '--out-dir', dir];
      if (left) args.push('--left');
      const result = runNode(CAPTURE_JS, args);
      assert.equal(result.status, 0, result.stderr);
      const [capture] = JSON.parse(result.stdout).moves;
      const sidecar = JSON.parse(fs.readFileSync(capture.metaPath, 'utf8'));
      const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'capture_meta.json'), 'utf8'));
      assert.deepEqual(manifest.moves.ss.ticks.map(tick => tick.panels), sidecar.ticks.map(tick => tick.panels));
      for (const { tick, panels } of sidecar.ticks) {
        for (const panel of ['candidate', 'reference']) {
          assert.ok(Math.abs(panels[panel].xScale - 1281 / 1280) < 1e-6,
            `${panel}, tick ${tick}: expected native backing-canvas scale, got ${panels[panel].xScale}`);
          assert.ok(Number.isFinite(panels[panel].xOffset), `${panel}, tick ${tick}: camera translation missing`);
        }
      }

      const [first, later] = sampleTicks.map(tick => sidecar.ticks[tick].panels);
      assert.ok(Math.abs(first.reference.xOffset - first.candidate.xOffset - 640 * first.candidate.xScale) < 0.001,
        'Reference translation must include the right-panel origin');
      const candidatePan = later.candidate.xOffset - first.candidate.xOffset;
      assert.ok((left ? candidatePan : -candidatePan) > 30, `Expected camera to follow the lunge, got ${candidatePan}`);

      const select = sampleTicks.map(tick => `eq(n\\,${tick})`).join('+');
      const rulerRows = spawnSync('ffmpeg', [
        '-loglevel', 'error', '-i', capture.mp41x, '-vf', `select=${select},crop=${width}:2:0:${rulerRow}`,
        '-frames:v', String(sampleTicks.length), '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'
      ], { timeout: 30000 });
      assert.equal(rulerRows.status, 0, rulerRows.error?.message || rulerRows.stderr.toString());
      assert.equal(rulerRows.stdout.length, rowPairBytes * sampleTicks.length);

      // The ruler marks every 100 world units from the fighter's wall spawn.
      const wallX = left ? 1190 : 90;
      for (const [index, tick] of sampleTicks.entries()) {
        for (const [panel, leftEdge] of [['candidate', 0], ['reference', 640]]) {
          const { xOffset, xScale } = sidecar.ticks[tick].panels[panel];
          let projectedMarks = 0;
          const missedMarks = [];
          for (let delta = -1200; delta <= 1200; delta += 100) {
            const x = Math.round(xOffset + xScale * (wallX + delta));
            if (x <= leftEdge + 5 || x >= leftEdge + 635) continue;
            projectedMarks++;
            const marker = [x - 1, x, x + 1].some(column => {
              const offset = index * rowPairBytes + column * 3;
              const red = rulerRows.stdout[offset];
              const green = rulerRows.stdout[offset + 1];
              const blue = rulerRows.stdout[offset + 2];
              return green > 170 && green - red > 8 && green - blue > 45;
            });
            if (!marker) missedMarks.push(x);
          }
          assert.ok(projectedMarks >= 5, `${panel}, tick ${tick}: expected ruler marks inside the encoded panel`);
          assert.ok(missedMarks.length <= 1,
            `${panel}, tick ${tick}: expected stage-aligned ruler marks, missing at ${missedMarks.join(', ')}`);
        }
      }
    });
  }
});

test('pose_telemetry.py directory aggregation exempts special biomechanics and retains per-move diagnostics', (t) => {
  const dir = makeTempDir(t, 'ff-qc-dir-specials-');
  buildSyntheticMp4(path.join(dir, 'wiz_walk_fwd_1x.mp4'), { mode: 'good', frames: 24 });
  buildSyntheticMp4(path.join(dir, 'wiz_specials_1x.mp4'), { mode: 'teleport_hip', frames: 24 });
  const outJson = path.join(dir, 'pose_telemetry.json');
  const res = runUvPoseTelemetry(['--input', dir, '--out', outJson]);
  assert.equal(res.status, 0, `directory mode should pass on covered moves:\n${res.stderr}`);
  const data = JSON.parse(fs.readFileSync(outJson, 'utf8'));
  assert.equal(data.assertions.all_pass, true);
  assert.deepEqual(data.flaggedTicks, []);
  assert.equal(data.moves.walk_fwd.assertions.all_pass, true);
  assert.equal(data.moves.specials.assertions.hip_y_smooth_pass, false);
  assert.ok(data.moves.specials.flaggedTicks.length >= 1, 'moves.specials.flaggedTicks must remain intact');
});

test('capture sidecars preserve optional finite head centers in encoded video coordinates', () => {
  const fighter = 'rex';
  const ref = 'vip';
  const motionInputs = readMotionInputs(ROOT, fighter, ref);
  const sidecar = buildMoveSidecar(fighter, 'jab', ref, {
    fighter, ref, slot: 'jab', atlasGeneration: motionInputs.candidate.atlasGeneration, motionInputs,
    captureMode: 'built', facing: 'right', wall: null,
    frames: [
      { tick: 0, headCenter: [314.25, 402.5] },
      { tick: 1, headCenter: [314, Infinity] },
      { tick: 2, headCenter: [640, 400] },
      { tick: 3 }
    ]
  }, [], {});
  assert.deepEqual(sidecar.ticks.filter(tick => Object.hasOwn(tick, 'headCenter'))
    .map(({ tick, headCenter }) => ({ tick, headCenter })), [{ tick: 0, headCenter: [314.25, 402.5] }]);
});

test('capture sidecars preserve valid sole masks and horizontal body transforms and reject malformed declared evidence', () => {
  const fighter = 'rex';
  const ref = 'vip';
  const motionInputs = readMotionInputs(ROOT, fighter, ref);
  const zeroMask = Buffer.alloc(800).toString('base64');
  const onePixel = Buffer.alloc(800);
  onePixel[0] = 0x80;
  const soleMask = onePixel.toString('base64');
  const recorded = {
    fighter, ref, slot: 'jk', atlasGeneration: motionInputs.candidate.atlasGeneration, motionInputs,
    captureMode: 'built', facing: 'right', wall: null, soleMaskFormat: 'alpha160-640x10-msb-v1',
    frames: [
      { tick: 0, grounded: true, renderRootY: 612, renderScaleY: 1, soleMask, bodyScaleX: 1.12, bodyPivotX: -4.25 },
      { tick: 1, grounded: false, renderRootY: 600, renderScaleY: 1, bodyScaleX: 1, bodyPivotX: 170 },
      { tick: 2, grounded: true, renderRootY: 612, renderScaleY: 1, soleMask: zeroMask }
    ]
  };
  const sidecar = buildMoveSidecar(fighter, 'jk', ref, recorded, [], {});
  assert.equal(sidecar.soleMaskFormat, 'alpha160-640x10-msb-v1');
  assert.deepEqual(sidecar.ticks.map(({ soleMask, bodyScaleX, bodyPivotX }) => [soleMask, bodyScaleX, bodyPivotX]), [
    [soleMask, 1.12, -4.25], [undefined, 1, 170], [zeroMask, undefined, undefined]
  ]);

  for (const [change, reason] of [
    [{ soleMask: undefined }, /Invalid sole mask for rex jk tick 0/],
    [{ soleMask: Buffer.alloc(799).toString('base64') }, /800 bytes in canonical base64/],
    [{ bodyPivotX: Infinity }, /Invalid horizontal body transform/],
    [{ bodyScaleX: undefined, bodyPivotX: undefined }, /Missing horizontal body transform/]
  ]) {
    const frames = [{ ...recorded.frames[0], ...change }, ...recorded.frames.slice(1)];
    assert.throws(() => buildMoveSidecar(fighter, 'jk', ref, { ...recorded, frames }, [], {}), reason);
  }

  const legacy = buildMoveSidecar(fighter, 'jk', ref, {
    ...recorded, soleMaskFormat: undefined, frames: [{ tick: 0, grounded: true, renderRootY: 612, renderScaleY: 1 }]
  }, [], {});
  assert.equal(Object.hasOwn(legacy, 'soleMaskFormat'), false);
  assert.equal(Object.hasOwn(legacy.ticks[0], 'soleMask'), false);
});

test('capture.js prunes stale onion skins, writes sidecars, supports guard/jump and --all-covered, and remuxes 1x/025x frame rates', (t) => {
  assert.equal(ALLOWED_MOVES.has('guard'), true);
  assert.equal(ALLOWED_MOVES.has('idle'), true);
  assert.equal(ALLOWED_MOVES.has('jump'), true);
  assert.deepEqual(DEFAULT_MOVES, ['guard', 'walk_fwd', 'walk_back', 'walk_stop', 'jump', 'jab', 'jab2', 'kick', 'cp', 'sweep', 'jp', 'jk', 'specials']);

  const defaultParsed = parseCaptureCli(['node', 'capture.js', 'wiz']);
  assert.deepEqual(defaultParsed.moves, DEFAULT_MOVES);

  const coveredParsed = parseCaptureCli(['node', 'capture.js', 'wiz', '--all-covered']);
  assert.ok(coveredParsed.moves.includes('guard'), '--all-covered must include guard for wiz');
  assert.ok(coveredParsed.moves.includes('jump'), '--all-covered must include jump for wiz');
  assert.ok(coveredParsed.moves.includes('walk_fwd'), '--all-covered must expand walk into walk_fwd/walk_back');

  const dir = makeTempDir(t, 'ff-qc-capture-contracts-');
  const staleOnion = path.join(dir, 'rex_guard_onion_t999.png');
  fs.writeFileSync(staleOnion, 'stale');

  const capRes = runNode(CAPTURE_JS, ['rex', '--ref', 'vip', '--moves', 'guard,jump', '--out-dir', dir]);
  assert.equal(capRes.status, 0, `capture.js guard,jump failed:\n${capRes.stderr}`);
  assert.equal(fs.existsSync(staleOnion), false, 'Stale onion-skin PNG must be pruned before writing fresh ones');

  const bundle = fs.readFileSync(path.join(ROOT, 'dist', 'fart-fighters.html'), 'utf8');
  const builtGeneration = bundle.match(/\/\/ Generation ([a-f0-9]{64})\r?\n\/\/ Generated by tools\/pack-fighter\.js from art\/rex\./)[1];
  const captureMeta = JSON.parse(fs.readFileSync(path.join(dir, 'capture_meta.json'), 'utf8'));
  assert.equal(captureMeta.fighter, 'rex');
  assert.equal(captureMeta.requireFullCoverage, undefined);
  for (const mv of ['guard', 'jump']) {
    const mp41x = path.join(dir, `rex_${mv}_1x.mp4`);
    const mp4025x = path.join(dir, `rex_${mv}_025x.mp4`);
    const metaPath = path.join(dir, `rex_${mv}_meta.json`);
    assert.ok(fs.existsSync(mp41x), `Missing ${mp41x}`);
    assert.ok(fs.existsSync(mp4025x), `Missing ${mp4025x}`);
    assert.ok(fs.existsSync(metaPath), `Missing ${metaPath}`);

    const p1 = probeMedia(mp41x);
    const p025 = probeMedia(mp4025x);
    assert.equal(p1.videoStream.r_frame_rate, '60/1', `Expected exact 60/1 for ${mv}_1x`);
    assert.equal(p025.videoStream.r_frame_rate, '15/1', `Expected exact 15/1 for ${mv}_025x`);
    assert.equal(p1.audioStreams.length, 0, `Expected 0 audio streams in ${mv}_1x`);
    assert.equal(p025.audioStreams.length, 0, `Expected 0 audio streams in ${mv}_025x`);
    assert.equal(p025.videoStream.nb_frames, p1.videoStream.nb_frames, `025x remux must preserve exact frame count for ${mv}`);

    const sidecar = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    assert.equal(sidecar.fighter, 'rex');
    assert.equal(sidecar.move, mv);
    assert.equal(sidecar.ref, 'vip');
    assert.equal(sidecar.captureMode, 'built');
    assert.equal(sidecar.atlasGeneration, builtGeneration);
    assert.deepEqual(sidecar.motionInputs, readMotionInputs(ROOT, 'rex', 'vip'));
    assert.deepEqual(sidecar.reviewMedia, {
      videoSha256: sha256File(mp41x),
      slowSha256: sha256File(mp4025x),
      stripSha256: sha256File(path.join(dir, `rex_${mv}_strip.png`))
    });
    assert.equal(sidecar.facing, 'right');
    assert.equal(sidecar.wall, null);
    assert.deepEqual(captureMeta.moves[mv], sidecar);
    if (mv === 'guard') {
      assert.equal(sidecar.modelContinuity.fighter, 'rex');
      assert.equal(sidecar.modelContinuity.schemaVersion, 1);
      assert.ok(sidecar.modelContinuity.checks > 0, 'Guard must record rendered continuity checks');
      assert.deepEqual(sidecar.modelContinuity.failures, [], 'Rex is an approved continuity control');
    } else {
      assert.equal(sidecar.modelContinuity, undefined);
      const takeoff = sidecar.ticks.findIndex(tick => !tick.grounded && tick.rootY < 612);
      const landing = sidecar.ticks.findIndex((tick, index) => index > takeoff && tick.grounded && tick.rootY === 612);
      assert.ok(takeoff >= 0 && landing > takeoff, 'Jump must record takeoff and a subsequent landing in stage coordinates');
      const rest = sidecar.ticks.at(-1);
      const { yScale, yOffset } = rest.panels.candidate;
      assert.equal(rest.renderRootY, 612 * yScale + yOffset, 'Recovered guard must use the canvas floor as its pivot');
      assert.equal(rest.renderScaleY, yScale, 'Recovered guard must use the canvas scale without jump stretch');
      assert.ok(sidecar.ticks.some(tick => tick.renderScaleY > tick.panels.candidate.yScale), 'Jump must record the takeoff stretch');
      assert.ok(sidecar.ticks.some(tick => tick.renderScaleY < tick.panels.candidate.yScale), 'Jump must record the landing squash');
      assert.ok(sidecar.ticks[takeoff].renderRootY < rest.renderRootY, 'Rendered pivot must rise on takeoff');
    }
    assert.equal(sidecar.actorMatte, undefined, 'Ordinary movement keeps the legacy sidecar format');
    assert.ok(Array.isArray(sidecar.ticks) && sidecar.ticks.length > 0);
    assert.ok(Number.isInteger(sidecar.ticks[0].tick));
    assert.ok(Number.isInteger(sidecar.ticks[0].moveTick));
    assert.ok(typeof sidecar.ticks[0].cel === 'string' && sidecar.ticks[0].cel.includes(':'));
  }
});

test('pose_telemetry.py resolves flaggedTicks pose/moveTick from sidecar and critic.js filters stale media and specials telemetry', (t) => {
  const dir = makeTempDir(t, 'ff-qc-sidecar-resolve-');
  const mp4 = buildSyntheticMp4(path.join(dir, 'wiz_walk_fwd_1x.mp4'), { mode: 'teleport_hip', frames: 24 });
  buildSyntheticMp4(path.join(dir, 'wiz_specials_1x.mp4'), { mode: 'teleport_hip', frames: 24 });

  const sidecarTicks = Array.from({ length: 24 }, (_, i) => ({
    tick: i,
    moveTick: i % 6,
    cel: `walk:${(i % 6) + 1}`,
    poseId: `walk_0${(i % 6) + 1}`
  }));
  sidecarTicks[12] = { tick: 12, moveTick: 4, cel: 'walk:3', poseId: 'walk_03_contact' };
  sidecarTicks[13] = { tick: 13, moveTick: 5, cel: 'walk:4', poseId: 'walk_04_passing' };
  fs.writeFileSync(path.join(dir, 'wiz_walk_fwd_meta.json'), JSON.stringify({
    schemaVersion: 1,
    fighter: 'wiz',
    move: 'walk_fwd',
    ref: 'rex',
    onionTicks: [0, 12, 23],
    ticks: sidecarTicks
  }, null, 2));

  const singleOut = path.join(dir, 'single_tel.json');
  const singleRes = runUvPoseTelemetry(['--input', mp4, '--out', singleOut]);
  assert.notEqual(singleRes.status, 0);
  const singleData = JSON.parse(fs.readFileSync(singleOut, 'utf8'));
  const hipFlag = singleData.flaggedTicks.find(ft => /Hip vertical/i.test(ft.issue));
  assert.ok(hipFlag, 'Expected hip vertical discontinuity flag');
  assert.ok(hipFlag.videoTick === 12 || hipFlag.videoTick === 13, `Expected videoTick 12 or 13, got ${hipFlag.videoTick}`);
  const expectedSidecar = sidecarTicks[hipFlag.videoTick];
  assert.equal(hipFlag.tick, expectedSidecar.moveTick, 'tick must resolve to sidecar moveTick');
  assert.equal(hipFlag.pose, expectedSidecar.poseId, 'pose must resolve to sidecar canonical poseId');

  const dirOut = path.join(dir, 'pose_telemetry.json');
  runUvPoseTelemetry(['--input', dir, '--out', dirOut]);

  // Plant fresh vs stale onion skins and confirm critic.js filters stale media and excludes specials telemetry
  fs.writeFileSync(path.join(dir, 'wiz_walk_fwd_onion_t012.png'), 'fresh');
  fs.writeFileSync(path.join(dir, 'wiz_walk_fwd_onion_t999.png'), 'stale');
  const discovered = discoverQcMedia(dir).map(m => path.basename(m.path));
  assert.ok(discovered.includes('wiz_walk_fwd_onion_t012.png'));
  assert.equal(discovered.includes('wiz_walk_fwd_onion_t999.png'), false, 'Stale onion skin outside sidecar onionTicks must be filtered');

  const criticOut = path.join(dir, 'critic_verdict.json');
  evaluateCritic({ fighter: 'wiz', ref: 'rex', mode: 'manifest', qcDir: dir, telemetry: dirOut, out: criticOut });
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'critic-manifest.json'), 'utf8'));
  assert.equal(manifest.media.some(m => m.path.endsWith('wiz_walk_fwd_onion_t999.png')), false);
  assert.ok(manifest.telemetrySummary.moves.walk_fwd);
  assert.equal('specials' in manifest.telemetrySummary.moves, false, 'Non-strict critic summary omits special biomechanics');
  assert.equal(manifest.telemetrySummary.flaggedTicks.some(ft => ft.move === 'specials'), false);
  assert.ok(Number.isFinite(manifest.telemetrySummary.metrics.chroma_green_max_pixels));
  assert.ok(Number.isFinite(manifest.telemetrySummary.metrics.palette_flicker_max_delta));
});

test('pose_telemetry.py confidence-gates compute_head_diag and rejects single-frame outliers via 3-tick median filter', () => {
  const pyCode = `
import json, sys
import numpy as np
sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'tools', 'qc'))})
from pose_telemetry import compute_head_diag, median_filter_3

# Case 1: 2 confident head points + 1 extreme low-confidence outlier -> ignores outlier
kp = np.zeros((133, 2), dtype=float)
sc = np.zeros(133, dtype=float)
kp[0] = [100.0, 100.0]; sc[0] = 0.80
kp[1] = [120.0, 100.0]; sc[1] = 0.75
kp[2] = [500.0, 500.0]; sc[2] = 0.12  # visor glitch outlier
d1 = compute_head_diag(kp, sc)

# Case 2: < 2 confident head points, confident face points -> falls back to kp[24:92]
kp2 = np.zeros((133, 2), dtype=float)
sc2 = np.zeros(133, dtype=float)
kp2[0] = [100.0, 100.0]; sc2[0] = 0.90
kp2[1] = [900.0, 900.0]; sc2[1] = 0.10
kp2[24] = [100.0, 100.0]; sc2[24] = 0.70
kp2[25] = [140.0, 130.0]; sc2[25] = 0.65
d2 = compute_head_diag(kp2, sc2)

# Case 3: all low confidence -> returns None for smooth interpolation
kp3 = np.zeros((133, 2), dtype=float)
sc3 = np.full(133, 0.15, dtype=float)
kp3[0] = [10.0, 10.0]; kp3[4] = [400.0, 400.0]
d3 = compute_head_diag(kp3, sc3)

# Case 4: 3-tick median eliminates 1-frame 4x spike while preserving 12-frame shrinking_head step
spike_series = np.full(24, 0.12, dtype=float)
spike_series[11] = 0.48
filtered_spike = median_filter_3(spike_series)

shrink_series = np.array([0.18] * 12 + [0.06] * 12, dtype=float)
filtered_shrink = median_filter_3(shrink_series)

print(json.dumps({
  "d1": round(d1, 4),
  "d2": round(d2, 4),
  "d3": d3,
  "spike_max": round(float(np.max(filtered_spike)), 4),
  "shrink_ratio": round(float(np.max(filtered_shrink) / np.min(filtered_shrink)), 4)
}))
`;
  const res = spawnSync(
    'uv',
    ['run', '--no-project', '--python', '3.12', '--with', 'rtmlib', '--with', 'onnxruntime', '--with', 'numpy', 'python3', '-c', pyCode],
    { cwd: ROOT, encoding: 'utf8', timeout: 120000 }
  );
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout.trim());
  assert.equal(out.d1, 20.0, 'Low-confidence outlier keypoint must be excluded from head_diag');
  assert.equal(out.d2, 17.5, 'Face fallback 0.35 * hypot(40, 30) = 17.5');
  assert.equal(out.d3, null, 'Insufficient confident head/face points must return None');
  assert.equal(out.spike_max, 0.12, '3-tick median filter must remove single-frame 4x spike');
  assert.equal(out.shrink_ratio, 3.0, '3-tick median filter must preserve sustained shrinking_head ratio');
});

test('pose_telemetry.py measures chroma_green and palette_flicker, excludes #bbff33 floor ruler, and gates only with --strict-visual', (t) => {
  const dir = makeTempDir(t, 'ff-qc-visual-metrics-');
  const width = 640;
  const height = 720;
  const frames = 24;

  function build720pVisualMp4(mp4Path, { chromaTick = -1, flickerTick = -1 } = {}) {
    const rawFrames = [];
    for (let f = 0; f < frames; f++) {
      const buf = Buffer.alloc(width * height * 3);
      for (let i = 0; i < buf.length; i += 3) {
        buf[i] = 25; buf[i + 1] = 21; buf[i + 2] = 41;
      }
      // Paint #bbff33 ruler ticks at y=602..622 (strictly outside y in [40, 595])
      for (let y = 602; y <= 622; y++) {
        for (let x = 100; x <= 500; x += 20) {
          const idx = (y * width + x) * 3;
          buf[idx] = 0xbb; buf[idx + 1] = 0xff; buf[idx + 2] = 0x33;
        }
      }
      const phaseTicks = 6;
      const phase = Math.floor(f / phaseTicks);
      const progress = (f % phaseTicks) / phaseTicks;
      const leadingFootMoves = phase % 2 === 0;
      const stepDistance = 64;
      const advance = Math.floor(phase / 2) * stepDistance;
      const leftAnkleX = 290 + advance + (leadingFootMoves ? 0 : stepDistance * progress);
      const rightAnkleX = 350 + advance + stepDistance * (leadingFootMoves ? progress : 1);
      const cx = (leftAnkleX + rightAnkleX) / 2;
      const hipY = 420;
      const floorY = 590;
      const swingLift = 12 * Math.sin(Math.PI * progress);
      const leftAnkleY = floorY - (leadingFootMoves ? 0 : swingLift);
      const rightAnkleY = floorY - (leadingFootMoves ? swingLift : 0);
      const scale = 2.0;
      const shirt = f === flickerTick ? [245, 220, 40] : [70, 140, 230];
      const pants = f === flickerTick ? [240, 200, 60] : [45, 70, 120];
      const drawScaled = (x0, y0, x1, y1, r, rgb) => {
        const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
        for (let s = 0; s <= steps; s++) {
          const u = s / steps;
          const px = x0 + (x1 - x0) * u;
          const py = y0 + (y1 - y0) * u;
          for (let y = Math.max(0, Math.floor(py - r)); y <= Math.min(height - 1, Math.ceil(py + r)); y++) {
            for (let x = Math.max(0, Math.floor(px - r)); x <= Math.min(width - 1, Math.ceil(px + r)); x++) {
              if ((x - px) ** 2 + (y - py) ** 2 <= r * r) {
                const i = (y * width + x) * 3;
                buf[i] = rgb[0]; buf[i + 1] = rgb[1]; buf[i + 2] = rgb[2];
              }
            }
          }
        }
      };
      drawScaled(cx, hipY, cx, hipY - 42 * scale, 7 * scale, shirt);
      drawScaled(cx, hipY - 56 * scale, cx, hipY - 56 * scale, 14 * scale, [235, 195, 160]);
      drawScaled(cx - 10 * scale, hipY - 34 * scale, cx - 22 * scale, hipY - 10 * scale, 4 * scale, [235, 195, 160]);
      drawScaled(cx + 10 * scale, hipY - 34 * scale, cx + 24 * scale, hipY - 12 * scale, 4 * scale, [235, 195, 160]);
      drawScaled(cx - 6 * scale, hipY, leftAnkleX, leftAnkleY, 5 * scale, pants);
      drawScaled(cx + 6 * scale, hipY, rightAnkleX, rightAnkleY, 5 * scale, pants);
      drawScaled(leftAnkleX, leftAnkleY, leftAnkleX, leftAnkleY, 5 * scale, [220, 220, 220]);
      drawScaled(rightAnkleX, rightAnkleY, rightAnkleX, rightAnkleY, 5 * scale, [220, 220, 220]);

      if (f === chromaTick) {
        for (let y = 240; y < 260; y++) {
          for (let x = 200; x < 220; x++) {
            const idx = (y * width + x) * 3;
            buf[idx] = 10; buf[idx + 1] = 225; buf[idx + 2] = 15;
          }
        }
      }
      rawFrames.push(buf);
    }
    const enc = spawnSync(
      'ffmpeg',
      ['-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${width}x${height}`, '-r', '24', '-i', 'pipe:0', '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mp4Path],
      { input: Buffer.concat(rawFrames), encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 }
    );
    assert.equal(enc.status, 0, enc.stderr.toString('utf8'));
    return mp4Path;
  }

  const cleanMp4 = build720pVisualMp4(path.join(dir, 'clean_walk_fwd_1x.mp4'));
  const cleanOut = path.join(dir, 'clean.json');
  const cleanRes = runUvPoseTelemetry(['--input', cleanMp4, '--side', 'full', '--strict-visual', '--out', cleanOut]);
  const cleanData = fs.existsSync(cleanOut) ? JSON.parse(fs.readFileSync(cleanOut, 'utf8')) : null;
  assert.equal(cleanRes.status, 0,
    `Clean video with #bbff33 ruler must pass --strict-visual.\n${cleanRes.stderr}\n${JSON.stringify(cleanData?.flaggedTicks)}`);
  assert.equal(cleanData.metrics.chroma_green_max_pixels, 0, '#bbff33 ruler at y>=600 must not count as chroma_green');

  const dirtyMp4 = build720pVisualMp4(path.join(dir, 'dirty_walk_fwd_1x.mp4'), { chromaTick: 6, flickerTick: 12 });
  const defaultOut = path.join(dir, 'dirty_default.json');
  const defaultRes = runUvPoseTelemetry(['--input', dirtyMp4, '--side', 'full', '--out', defaultOut]);
  assert.equal(defaultRes.status, 0, 'Default mode must not fail biomechanics on visual metrics alone');
  const defaultData = JSON.parse(fs.readFileSync(defaultOut, 'utf8'));
  assert.ok(defaultData.metrics.chroma_green_max_pixels >= 300);
  assert.ok(defaultData.metrics.chroma_green_ticks.includes(6));
  assert.ok(defaultData.metrics.palette_flicker_max_delta > 25);
  assert.equal(defaultData.metrics.palette_flicker_tick, 12);

  const strictOut = path.join(dir, 'dirty_strict.json');
  const strictRes = runUvPoseTelemetry(['--input', dirtyMp4, '--move', 'specials', '--side', 'full', '--strict-visual', '--out', strictOut]);
  assert.equal(strictRes.status, 2, strictRes.stderr);
  const strictData = JSON.parse(fs.readFileSync(strictOut, 'utf8'));
  assert.equal(strictData.move, 'specials');
  assert.equal(strictData.input, path.basename(dirtyMp4));
  assert.equal(strictData.assertions.chroma_green_clean_pass, false);
  assert.equal(strictData.assertions.palette_flicker_pass, false);
});

test('pose_telemetry.py --moves and --merge update only requested moves while preserving existing moves', (t) => {
  const dir = makeTempDir(t, 'ff-qc-merge-');
  const analyzedClip = path.join(dir, 'wiz_walk_fwd_1x.mp4');
  const analyzedSidecar = path.join(dir, 'wiz_walk_fwd_meta.json');
  buildSyntheticMp4(analyzedClip, { mode: 'good', frames: 24 });
  fs.writeFileSync(analyzedSidecar, JSON.stringify({ ticks: Array.from({ length: 24 }, (_, tick) => ({ tick })) }));
  buildSyntheticMp4(path.join(dir, 'wiz_jab_1x.mp4'), { mode: 'teleport_hip', frames: 24 });

  const outJson = path.join(dir, 'pose_telemetry.json');
  const preservedKick = {
    move: 'kick',
    captureEvidence: { videoSha256: 'a'.repeat(64), sidecarSha256: 'b'.repeat(64) },
    assertions: {
      ankle_stance_lock_pass: true,
      hip_y_smooth_pass: true,
      stride_alternation_pass: true,
      head_scale_stable_pass: true,
      all_pass: true
    },
    metrics: { head_scale_cv: 0.01 },
    flaggedTicks: [],
    ticks: []
  };
  fs.writeFileSync(outJson, JSON.stringify({
    move: 'kick',
    assertions: preservedKick.assertions,
    flaggedTicks: [],
    moves: { kick: preservedKick }
  }, null, 2));

  const res = runUvPoseTelemetry(['--input', dir, '--out', outJson, '--moves', 'walk_fwd', '--merge']);
  assert.equal(res.status, 0, `--moves walk_fwd --merge failed:\n${res.stderr}`);
  const merged = JSON.parse(fs.readFileSync(outJson, 'utf8'));
  assert.deepEqual(merged.moves.walk_fwd.captureEvidence, {
    videoSha256: sha256File(analyzedClip), sidecarSha256: sha256File(analyzedSidecar)
  });
  assert.deepEqual(merged.moves.kick, preservedKick, 'Existing kick entry must be preserved untouched');
  assert.equal('jab' in merged.moves, false, 'Unrequested jab MP4 must not be analyzed');
  assert.equal(merged.assertions.all_pass, true);
});

test('repair-loop.js supports opt-in --load-env / --env-file while preserving default fail-fast', (t) => {
  const sandbox = createRepairSandbox(t, 'wiz');
  const passVerdictPath = path.join(sandbox, 'pass_verdict.json');
  fs.writeFileSync(passVerdictPath, JSON.stringify({
    fighter: 'wiz',
    reference: 'vip',
    verdict: 'PASS',
    scores: {
      foot_lock: 5, leg_alternation: 5, hip_head_arc: 5,
      volume_consistency: 5, silhouette_readability: 5, weight_vs_reference: 5
    },
    flaggedTicks: []
  }, null, 2));
  fs.writeFileSync(path.join(sandbox, '.env'), 'GEMINI_API_KEY=dotenv-test-key\n');

  const cleanEnv = { ...process.env };
  delete cleanEnv.GEMINI_API_KEY;
  delete cleanEnv.GOOGLE_API_KEY;
  delete cleanEnv.FF_LOAD_ENV;

  // Without --load-env: fail fast BEFORE creating artifacts/
  const failRes = spawnSync(
    process.execPath,
    [path.join(sandbox, 'tools', 'qc', 'repair-loop.js'), 'wiz', '--mode', 'api', '--verdict-file', passVerdictPath],
    { cwd: sandbox, env: cleanEnv, encoding: 'utf8', timeout: 30000 }
  );
  assert.notEqual(failRes.status, 0, 'Without --load-env, --mode api must fail fast when key is unset');
  assert.match(failRes.stderr, /GEMINI_API_KEY/);
  assert.equal(fs.existsSync(path.join(sandbox, 'artifacts')), false);

  // Dangling --env-file rejected cleanly
  const danglingRes = spawnSync(
    process.execPath,
    [path.join(sandbox, 'tools', 'qc', 'repair-loop.js'), 'wiz', '--env-file'],
    { cwd: sandbox, env: cleanEnv, encoding: 'utf8', timeout: 30000 }
  );
  assert.notEqual(danglingRes.status, 0);
  assert.match(danglingRes.stderr, /--env-file requires a value/);

  // With --load-env, the pending review shows that the credential guard succeeded.
  const okRes = spawnSync(
    process.execPath,
    [path.join(sandbox, 'tools', 'qc', 'repair-loop.js'), 'wiz', '--mode', 'api', '--load-env', '--verdict-file', passVerdictPath],
    { cwd: sandbox, env: cleanEnv, encoding: 'utf8', timeout: 30000 }
  );
  assert.equal(okRes.status, 1);
  assert.match(okRes.stderr, /AWAITING_REVIEW/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(sandbox, 'artifacts', 'qc', 'wiz', 'repair_loop_report.json'))).status, 'AWAITING_REVIEW');

  // With explicit --env-file: loads custom env file
  const customEnvPath = path.join(sandbox, 'custom.env');
  fs.writeFileSync(customEnvPath, 'GOOGLE_API_KEY=custom-env-key\n');
  const outCustom = path.join(sandbox, 'custom_out', 'critic_verdict.json');
  const customRes = spawnSync(
    process.execPath,
    [path.join(sandbox, 'tools', 'qc', 'repair-loop.js'), 'wiz', '--mode', 'api', '--env-file', customEnvPath, '--verdict-file', passVerdictPath, '--out', outCustom],
    { cwd: sandbox, env: cleanEnv, encoding: 'utf8', timeout: 30000 }
  );
  assert.equal(customRes.status, 1);
  assert.match(customRes.stderr, /AWAITING_REVIEW/);
  assert.equal(fs.existsSync(outCustom), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(path.dirname(outCustom), 'repair_loop_report.json'))).status, 'AWAITING_REVIEW');
});

test('genai_critic_runner.py formats tick-to-pose summary, retries transient 503 once, and emits CRITIC_QUOTA_EXHAUSTED on 429', () => {
  const pyCode = `
import json, sys
sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'tools', 'qc'))})
from genai_critic_runner import (
    CriticQuotaExhaustedError,
    call_with_retry,
    format_quota_diagnostic,
    summarize_capture_meta,
)

summary = summarize_capture_meta({
    "moves": {
        "walk_fwd": {
            "ticks": [
                {"tick": 0, "moveTick": 0, "cel": "walk:1", "poseId": "walk_01"},
                {"tick": 1, "moveTick": 1, "cel": "walk:1", "poseId": "walk_01"},
                {"tick": 2, "moveTick": 2, "cel": "walk:2", "poseId": "walk_02"},
            ]
        },
        "walk_stop": {
            "ticks": [
                {"tick": 0, "moveTick": 7, "cel": "stop:2", "poseId": "walk_stop_02", "poseMove": "walk-stop"},
                {"tick": 1, "moveTick": 8, "cel": "stop:2", "poseId": "walk_stop_02", "poseMove": "walk-stop"},
                {"tick": 2, "moveTick": 1, "cel": "guard:1", "poseId": "guard_01", "poseMove": "guard"},
            ]
        },
    }
})

attempts = {"n": 0}
class Fake503(Exception):
    code = 503
def flaky():
    attempts["n"] += 1
    if attempts["n"] == 1:
        raise Fake503("503 UNAVAILABLE")
    return "ok"
retry_result = call_with_retry(flaky, max_attempts=2, sleep_fn=lambda _: None)

quota_attempts = {"n": 0}
class Fake429(Exception):
    code = 429
def quota_fail():
    quota_attempts["n"] += 1
    raise Fake429("429 RESOURCE_EXHAUSTED\\nsecond line")
quota_diag = None
try:
    call_with_retry(quota_fail, max_attempts=2, sleep_fn=lambda _: None)
except CriticQuotaExhaustedError as exc:
    quota_diag = format_quota_diagnostic(exc.status, "gemini-helium", str(exc))

print(json.dumps({
    "summary": summary,
    "retry_attempts": attempts["n"],
    "retry_result": retry_result,
    "quota_attempts": quota_attempts["n"],
    "quota_diag": quota_diag,
}))
`;
  const res = runOfflineCriticProbe(pyCode);
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout.trim());
  assert.match(out.summary, /walk_fwd: t0-1=walk_01\(walk:1\), t2=walk_02\(walk:2\)/);
  assert.ok(out.summary.includes('walk_stop: t0-1=walk-stop/walk_stop_02(stop:2) [moveTick=7], t2=guard/guard_01(guard:1) [moveTick=1]'));
  assert.equal(out.retry_attempts, 2);
  assert.equal(out.retry_result, 'ok');
  assert.equal(out.quota_attempts, 1, 'Quota errors must fail immediately without retry');
  assert.ok(out.quota_diag.startsWith('CRITIC_QUOTA_EXHAUSTED '), 'Expected structured CRITIC_QUOTA_EXHAUSTED line');
  assert.equal(out.quota_diag.includes('\n'), false, 'CRITIC_QUOTA_EXHAUSTED diagnostic must be single-line');
});

function rawHttpGet(port, reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      method: 'GET',
      path: reqPath,
      headers
    }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('capture.js encoder rejects early on crashed ffmpeg and cleans up temp MP4 files (#6)', async (t) => {
  const dir = makeTempDir(t, 'ff-qc-enc-');
  const outMp4 = path.join(dir, 'crash_test.mp4');
  const startCrashedEncoder = () => startMp41xEncoder(outMp4, {
    ffmpegBin: process.execPath,
    args: ['-e', 'process.stderr.write("synthetic encoder crash\\n"); process.exit(1);']
  });
  const writing = startCrashedEncoder();
  fs.writeFileSync(writing.tmpMp4, 'incomplete');
  let writes = 0;
  await assert.rejects(async () => {
    const payload = Buffer.alloc(1024 * 1024, 0x41);
    for (; writes < 64; writes++) {
      await writing.writeFrame(payload);
    }
  });
  assert.ok(writes < 64, 'writeFrame must reject while feeding the crashed encoder');
  assert.equal(fs.existsSync(writing.tmpMp4), false, 'writeFrame failure must clean up the temp MP4');

  const finishing = startCrashedEncoder();
  fs.writeFileSync(finishing.tmpMp4, 'incomplete');
  await assert.rejects(finishing.finish(), /synthetic encoder crash/);
  assert.equal(fs.existsSync(outMp4), false, 'Target MP4 must not be created on encoder failure');
  const leftovers = fs.readdirSync(dir).filter(f => f.includes('.tmp.mp4'));
  assert.deepEqual(leftovers, [], 'Temp MP4 sibling must be cleaned up on failure');
});

test('capture.js encoder cancellation waits for child cleanup', async (t) => {
  const dir = makeTempDir(t, 'ff-qc-abort-');
  const outMp4 = path.join(dir, 'interrupted.mp4');
  const encoder = startMp41xEncoder(outMp4, {
    ffmpegBin: process.execPath,
    args: ['-e', 'process.stdin.resume();']
  });
  fs.writeFileSync(encoder.tmpMp4, 'incomplete');
  await encoder.abort();
  assert.deepEqual(fs.readdirSync(dir), [], 'Cancellation must discard the partial MP4 before it resolves');
});

async function interruptCaptureWhenReady(child, readyPath, signal) {
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  let interrupted = false;
  const poll = setInterval(() => {
    if (!fs.existsSync(readyPath)) return;
    clearInterval(poll);
    interrupted = child.kill(signal);
  }, 25);
  const timeout = setTimeout(() => child.kill('SIGKILL'), 30000);
  try {
    const status = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    assert.ok(interrupted, `Capture never reached the requested interruption point:\n${stderr}`);
    assert.equal(status, 1, stderr);
    assert.equal(stderr.trim(), `QC CAPTURE ERROR: Capture interrupted by ${signal}`);
  } finally {
    clearInterval(poll);
    clearTimeout(timeout);
  }
}

test('capture CLI handles SIGINT and SIGTERM during encoding and removes the partial recording', async (t) => {
  const dir = makeTempDir(t, 'ff-qc-signal-');
  fs.writeFileSync(path.join(dir, 'ffmpeg'), `#!/usr/bin/env node
const fs = require('node:fs');
if (process.argv[2] === '-version') process.exit(0);
fs.writeFileSync(process.argv.at(-1), 'partial recording');
fs.writeFileSync(process.env.FF_QC_TEST_READY, 'encoding');
process.stdin.resume();
`, { mode: 0o755 });

  for (const signal of ['SIGINT', 'SIGTERM']) {
    await t.test(signal, async () => {
      const outDir = path.join(dir, signal);
      const readyPath = path.join(dir, `${signal}.ready`);
      fs.mkdirSync(outDir);
      const child = spawn(process.execPath, [CAPTURE_JS, 'wiz', '--moves', 'walk_fwd', '--out-dir', outDir], {
        cwd: ROOT,
        env: { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}`, FF_QC_TEST_READY: readyPath },
        stdio: ['ignore', 'ignore', 'pipe']
      });
      await interruptCaptureWhenReady(child, readyPath, signal);
      assert.deepEqual(fs.readdirSync(outDir), []);
    });
  }
});

test('capture removes abandoned encoding and pre-journal work after SIGKILL', (t) => {
  const dir = makeTempDir(t, 'ff-qc-abandoned-work-');
  const outDir = path.join(dir, 'out');
  const args = ['wiz', '--moves', 'walk_stop', '--out-dir', outDir];
  const first = runNode(CAPTURE_JS, args);
  assert.equal(first.status, 0, first.stderr);
  const evidence = new Map(fs.readdirSync(outDir).map(name => [name, sha256File(path.join(outDir, name))]));

  fs.writeFileSync(path.join(dir, 'ffmpeg'), `#!/usr/bin/env node
const fs = require('node:fs');
if (process.argv[2] === '-version') process.exit(0);
if (process.env.FF_QC_TEST_KILL_DURING_ENCODING === '1') {
  fs.writeFileSync(process.argv.at(-1), 'unfinished encoding');
  process.kill(process.ppid, 'SIGKILL');
}
process.stderr.write('Controlled encoder failure');
process.exit(1);
`, { mode: 0o755 });
  const controlledEncoder = { PATH: `${dir}${path.delimiter}${process.env.PATH}` };
  const killedEncoder = runNode(CAPTURE_JS, args, { env: { ...controlledEncoder, FF_QC_TEST_KILL_DURING_ENCODING: '1' } });
  assert.equal(killedEncoder.signal, 'SIGKILL', killedEncoder.stderr);
  const encodingWork = fs.readdirSync(outDir).find(name => !evidence.has(name));
  assert.ok(encodingWork, 'Expected private encoding work after the crash');
  const [unfinished] = fs.readdirSync(path.join(outDir, encodingWork));
  assert.equal(fs.readFileSync(path.join(outDir, encodingWork, unfinished), 'utf8'), 'unfinished encoding');

  const preload = path.join(dir, 'kill-before-journal.cjs');
  fs.writeFileSync(preload, `const fs = require('node:fs');
const path = require('node:path');
const rename = fs.renameSync;
fs.renameSync = (source, target) => {
  rename(source, target);
  if (path.basename(target) === 'next' && path.dirname(path.dirname(target)) === process.env.FF_QC_TEST_OUT) {
    process.kill(process.pid, 'SIGKILL');
  }
};
`);
  const killedPublisher = spawnSync(process.execPath, ['--require', preload, CAPTURE_JS, ...args], {
    cwd: ROOT, encoding: 'utf8', timeout: 120000,
    env: { ...process.env, FF_QC_TEST_OUT: outDir }
  });
  assert.equal(killedPublisher.signal, 'SIGKILL', killedPublisher.stderr);
  const publicationWork = fs.readdirSync(outDir).find(name => name.startsWith('.qc-publish-'));
  assert.ok(publicationWork, 'Expected staged publication work after the crash');
  assert.ok(fs.existsSync(path.join(outDir, publicationWork, 'next', 'wiz_walk_stop_1x.mp4')));
  assert.equal(fs.existsSync(path.join(outDir, publicationWork, 'transaction.json')), false);

  const live = `.qc-encode-${process.pid}-parent`;
  const legacy = '.qc-wiz-walk_stop-legacy';
  for (const name of [live, legacy]) {
    fs.mkdirSync(path.join(outDir, name));
    fs.writeFileSync(path.join(outDir, name, 'keep.txt'), name);
  }
  const unrelated = path.join(dir, 'unrelated');
  fs.mkdirSync(unrelated);
  fs.writeFileSync(path.join(unrelated, 'keep.txt'), 'unrelated evidence');
  const link = '.qc-encode-2147483647-linked';
  fs.symlinkSync(unrelated, path.join(outDir, link));
  const legacyPublication = '.qc-publish-2147483647-linked';
  fs.mkdirSync(path.join(outDir, legacyPublication));
  fs.symlinkSync(unrelated, path.join(outDir, legacyPublication, 'next'));

  const restart = runNode(CAPTURE_JS, args, { env: controlledEncoder });
  assert.equal(restart.status, 1);
  assert.match(restart.stderr, /Controlled encoder failure/);
  assert.deepEqual(fs.readdirSync(outDir).sort(), [...evidence.keys(), live, legacy, link, legacyPublication].sort());
  for (const [name, digest] of evidence) assert.equal(sha256File(path.join(outDir, name)), digest, name);
  assert.equal(fs.readFileSync(path.join(outDir, live, 'keep.txt'), 'utf8'), live);
  assert.equal(fs.readFileSync(path.join(outDir, legacy, 'keep.txt'), 'utf8'), legacy);
  assert.equal(fs.readlinkSync(path.join(outDir, link)), unrelated);
  assert.equal(fs.readlinkSync(path.join(outDir, legacyPublication, 'next')), unrelated);
  assert.equal(fs.readFileSync(path.join(unrelated, 'keep.txt'), 'utf8'), 'unrelated evidence');
});

test('capture preserves complete evidence after interruption or failure and updates only the recaptured move', async (t) => {
  const dir = makeTempDir(t, 'ff-qc-publish-');
  const outDir = path.join(dir, 'out');
  const base = ['wiz', '--out-dir', outDir];
  const first = runNode(CAPTURE_JS, [...base, '--ref', 'rex', '--moves', 'walk_stop,guard']);
  assert.equal(first.status, 0, first.stderr);
  assert.equal(probeMedia(path.join(outDir, 'wiz_walk_stop_1x.mp4')).videoStream.r_frame_rate, '60/1');
  assert.equal(probeMedia(path.join(outDir, 'wiz_walk_stop_025x.mp4')).videoStream.r_frame_rate, '15/1');
  const staleOnion = 'wiz_walk_stop_onion_t999.png';
  const unrelatedFile = 'wiz_walk_stop_onion_tnotes.png';
  fs.copyFileSync(path.join(outDir, 'wiz_walk_stop_onion_t000.png'), path.join(outDir, staleOnion));
  fs.writeFileSync(path.join(outDir, unrelatedFile), 'unrelated');

  const snapshot = () => Object.fromEntries(fs.readdirSync(outDir).map(name => {
    const file = path.join(outDir, name);
    return [name, { bytes: sha256File(file), mtimeMs: fs.statSync(file).mtimeMs }];
  }));
  const previous = snapshot();
  const previousCapture = JSON.parse(fs.readFileSync(path.join(outDir, 'capture_meta.json'), 'utf8'));
  const conflict = runNode(CAPTURE_JS, [...base, '--ref', 'vip', '--moves', 'walk_stop']);
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /reference conflict.*different --out-dir/);
  assert.deepEqual(snapshot(), previous);
  fs.writeFileSync(path.join(dir, 'ffmpeg'), `#!/usr/bin/env node
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
if (args.includes('-itsscale')) {
  const input = fs.readFileSync(args[args.indexOf('-i') + 1]);
  if (input.toString('ascii', 4, 8) !== 'ftyp') throw Error('Expected a healthy 1x input');
  if (!process.env.FF_QC_TEST_READY) {
    process.stderr.write('Injected remux failure');
    process.exit(1);
  }
  fs.writeFileSync(args.at(-1), 'partial remux');
  fs.writeFileSync(process.env.FF_QC_TEST_READY, 'remuxing');
  const owner = process.ppid;
  setInterval(() => { if (process.ppid !== owner) process.exit(0); }, 100);
} else {
  const child = spawnSync('ffmpeg', args, { stdio: 'inherit', env: { ...process.env, PATH: process.env.FF_QC_TEST_ORIGINAL_PATH } });
  if (child.error) throw child.error;
  process.exit(child.status ?? 1);
}
`, { mode: 0o755 });

  const retry = [...base, '--ref', 'rex', '--moves', 'walk_stop', '--left'];
  const controlledFfmpeg = {
    PATH: `${dir}${path.delimiter}${process.env.PATH}`,
    FF_QC_TEST_ORIGINAL_PATH: process.env.PATH
  };
  const failedRemux = runNode(CAPTURE_JS, retry, { env: controlledFfmpeg });
  assert.equal(failedRemux.status, 1);
  assert.match(failedRemux.stderr, /Injected remux failure/);
  assert.deepEqual(snapshot(), previous, 'Remux failure must preserve the full previous capture and leave no temporary files');

  const readyPath = path.join(dir, 'remux.ready');
  const interrupted = spawn(process.execPath, [CAPTURE_JS, ...retry], {
    cwd: ROOT,
    env: { ...process.env, ...controlledFfmpeg, FF_QC_TEST_READY: readyPath },
    stdio: ['ignore', 'ignore', 'pipe']
  });
  await interruptCaptureWhenReady(interrupted, readyPath, 'SIGTERM');
  assert.deepEqual(snapshot(), previous, 'Cancellation during remux must preserve the full previous capture');

  const preload = path.join(dir, 'fail-publish.cjs');
  fs.writeFileSync(preload, `const fs = require('node:fs');
const path = require('node:path');
const rename = fs.renameSync;
let injected = false;
fs.renameSync = (source, target) => {
  if (!injected && target === path.join(process.env.FF_QC_TEST_OUT, 'capture_meta.json')) {
    injected = true;
    throw Object.assign(Error('Injected publication failure'), { code: 'EACCES' });
  }
  return rename(source, target);
};
`);
  const failedPublish = spawnSync(process.execPath, ['--require', preload, CAPTURE_JS, ...retry], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 120000,
    env: { ...process.env, FF_QC_TEST_OUT: outDir }
  });
  assert.equal(failedPublish.status, 1);
  assert.match(failedPublish.stderr, /Injected publication failure/);
  assert.deepEqual(snapshot(), previous, 'Publication failure must roll back the files already replaced');

  const killDuringSwap = path.join(dir, 'kill-during-swap.cjs');
  fs.writeFileSync(killDuringSwap, `const fs = require('node:fs');
const path = require('node:path');
const rename = fs.renameSync;
fs.renameSync = (source, target) => {
  rename(source, target);
  if (target === path.join(process.env.FF_QC_TEST_OUT, 'wiz_walk_stop_1x.mp4')) {
    process.kill(process.pid, 'SIGKILL');
  }
};
`);
  const crashed = spawnSync(process.execPath, ['--require', killDuringSwap, CAPTURE_JS, ...retry], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 120000,
    env: { ...process.env, FF_QC_TEST_OUT: outDir }
  });
  assert.equal(crashed.signal, 'SIGKILL', crashed.stderr);
  const videoName = 'wiz_walk_stop_1x.mp4';
  const sidecarName = 'wiz_walk_stop_meta.json';
  assert.notEqual(sha256File(path.join(outDir, videoName)), previous[videoName].bytes);
  assert.equal(sha256File(path.join(outDir, sidecarName)), previous[sidecarName].bytes);
  assert.throws(() => discoverQcMedia(outDir), /incomplete capture publication/);
  const blockedReview = runNode(CRITIC_JS, ['wiz', '--ref', 'rex', '--qc-dir', outDir]);
  assert.equal(blockedReview.status, 1);
  assert.match(blockedReview.stderr, /incomplete capture publication/);
  assert.equal(fs.existsSync(path.join(outDir, 'critic-manifest.json')), false);
  const telemetryPath = path.join(outDir, 'pose_telemetry.json');
  const blockedTelemetry = runUvPoseTelemetry(['--input', outDir, '--out', telemetryPath]);
  assert.equal(blockedTelemetry.status, 1, blockedTelemetry.stderr);
  assert.match(blockedTelemetry.stderr, /incomplete capture publication/);
  assert.equal(fs.existsSync(telemetryPath), false);
  const restart = runNode(CAPTURE_JS, retry, { env: controlledFfmpeg });
  assert.equal(restart.status, 1);
  assert.match(restart.stderr, /Injected remux failure/);
  assert.deepEqual(snapshot(), previous, 'Restart must restore the complete prior evidence, including freshness timestamps');
  assert.ok(discoverQcMedia(outDir).some(media => media.path.endsWith(videoName)));

  const orphanedBackup = path.join(outDir, '.qc-publish-2147483647-orphan');
  fs.mkdirSync(orphanedBackup);
  const recoveryFile = path.join(orphanedBackup, 'wiz_walk_stop_meta.json');
  fs.writeFileSync(recoveryFile, 'recoverable evidence');
  const updated = runNode(CAPTURE_JS, retry);
  assert.equal(updated.status, 0, updated.stderr);
  assert.equal(fs.readFileSync(recoveryFile, 'utf8'), 'recoverable evidence');
  fs.rmSync(orphanedBackup, { recursive: true });
  const [published] = JSON.parse(updated.stdout).moves;
  const sidecar = JSON.parse(fs.readFileSync(published.metaPath, 'utf8'));
  const captureMeta = JSON.parse(fs.readFileSync(path.join(outDir, 'capture_meta.json'), 'utf8'));
  assert.equal(sidecar.ref, 'rex');
  assert.deepEqual(captureMeta.moves.walk_stop, sidecar);
  assert.deepEqual(captureMeta.moves.guard, previousCapture.moves.guard);
  const current = snapshot();
  assert.notEqual(current['wiz_walk_stop_1x.mp4'].bytes, previous['wiz_walk_stop_1x.mp4'].bytes);
  assert.notEqual(current['wiz_walk_stop_025x.mp4'].bytes, previous['wiz_walk_stop_025x.mp4'].bytes);
  assert.equal(current[staleOnion], undefined);
  for (const [name, hash] of Object.entries(previous)) {
    if (name.startsWith('wiz_guard_') || name === unrelatedFile) assert.deepEqual(current[name], hash, name);
  }
});

test('critic refuses an existing capture packet with comparison identities that disagree', (t) => {
  const dir = makeTempDir(t, 'ff-qc-mixed-labels-');
  fs.writeFileSync(path.join(dir, 'capture_meta.json'), JSON.stringify({
    schemaVersion: 1,
    fighter: 'wiz',
    ref: 'rex',
    moves: { jab: { fighter: 'wiz', move: 'jab', ref: 'vip', ticks: [] } }
  }));
  fs.writeFileSync(path.join(dir, 'wiz_jab_1x.mp4'), 'existing capture');
  assert.throws(() => discoverQcMedia(dir), /reference conflict.*vip.*rex/);
  const result = runNode(CRITIC_JS, ['wiz', '--ref', 'rex', '--qc-dir', dir]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /reference conflict.*vip.*rex/);
  assert.equal(fs.existsSync(path.join(dir, 'critic-manifest.json')), false);
});

test('capture rejects an unsafe recovery journal without touching paths outside the capture directory', (t) => {
  const dir = makeTempDir(t, 'ff-qc-unsafe-journal-');
  const outDir = path.join(dir, 'out');
  const ownerDir = path.join(outDir, '.qc-publish-2147483647-abandoned');
  fs.mkdirSync(ownerDir, { recursive: true });
  const canary = path.join(dir, 'outside.txt');
  fs.writeFileSync(canary, 'keep this');
  const journal = path.join(ownerDir, 'transaction.json');
  fs.writeFileSync(journal, JSON.stringify({
    version: 1,
    fighter: 'wiz',
    move: 'jab',
    entries: [{ name: '../outside.txt', previous: false, nextInode: String(fs.statSync(canary, { bigint: true }).ino) }]
  }));

  const result = runNode(CAPTURE_JS, ['wiz', '--moves', 'jab', '--out-dir', outDir]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid QC publication journal/);
  assert.equal(fs.readFileSync(canary, 'utf8'), 'keep this');
  assert.ok(fs.existsSync(journal));
  assert.throws(() => discoverQcMedia(outDir), /incomplete capture publication/);
});

test('shared QC static server enforces Host, decode, dot-segment, allowlist, and symlink boundaries', async (t) => {
  const rootDir = makeTempDir(t, 'ff-qc-srv-root-');
  const outsideDir = makeTempDir(t, 'ff-qc-srv-outside-');
  fs.mkdirSync(path.join(rootDir, 'test'), { recursive: true });
  fs.writeFileSync(path.join(rootDir, 'test', 'ok.html'), '<html>ok</html>');
  fs.writeFileSync(path.join(rootDir, '.env'), 'SECRET=1\n');
  fs.writeFileSync(path.join(rootDir, 'test', '.secret'), 'hidden\n');
  fs.writeFileSync(path.join(outsideDir, 'escape.txt'), 'outside\n');
  fs.symlinkSync(path.join(outsideDir, 'escape.txt'), path.join(rootDir, 'test', 'escape_link.html'));
  fs.symlinkSync(path.join(rootDir, 'test', '.secret'), path.join(rootDir, 'test', 'hidden_link.html'));
  fs.mkdirSync(path.join(rootDir, 'internal'));
  fs.writeFileSync(path.join(rootDir, 'internal', 'note.txt'), 'internal\n');
  fs.symlinkSync(path.join(rootDir, 'internal', 'note.txt'), path.join(rootDir, 'test', 'internal_link.html'));

  const server = await startCaptureStaticServer(rootDir);
  t.after(() => server.close());
  const { port } = server;
  const validHost = { Host: `127.0.0.1:${port}` };

  assert.deepEqual(await rawHttpGet(port, '/test/ok.html', validHost), { status: 200, body: '<html>ok</html>' });
  assert.equal((await rawHttpGet(port, '/test/ok.html', { Host: 'example.invalid:80' })).status, 403);
  for (const [request, status] of [
    ['/test/%E0%A4%A', 400],
    ['/.env', 403],
    ['/test/.secret', 403],
    ['/test/../.env', 403],
    ['/test/escape_link.html', 403],
    ['/test/hidden_link.html', 403],
    ['/test/internal_link.html', 403],
    ['/tools/qc/capture.js', 404],
    ['/src/absent-meta.js?optional=1', 204],
    ['/src/absent-meta.js', 404],
    ['/src/absent.js?optional=1', 404]
  ]) {
    assert.equal((await rawHttpGet(port, request, validHost)).status, status, request);
  }
});

test('shared QC static server returns 500 for standalone build and file stat failures', async (t) => {
  const rootDir = makeTempDir(t, 'ff-qc-srv-build-error-');
  fs.mkdirSync(path.join(rootDir, 'src'));
  fs.writeFileSync(path.join(rootDir, 'src', 'sim.js'), 'invalid JavaScript');
  const disappearingFile = path.join(rootDir, 'src', 'disappears.js');
  fs.writeFileSync(disappearingFile, 'const presentAtLookup = true;');
  const disappearingPath = fs.realpathSync(disappearingFile);
  const statSync = fs.statSync;
  t.mock.method(fs, 'statSync', (name, ...args) => {
    if (name === disappearingPath) throw new Error('File disappeared after realpath');
    return statSync(name, ...args);
  });
  const server = await startCaptureStaticServer(rootDir);
  t.after(() => server.close());
  assert.equal((await rawHttpGet(server.port, '/dist/fart-fighters.html')).status, 500);
  assert.equal((await rawHttpGet(server.port, '/src/disappears.js')).status, 500);
  assert.deepEqual(await rawHttpGet(server.port, '/src/sim.js'), { status: 200, body: 'invalid JavaScript' });
});

test('browser QC defaults capture output to the selected root', () => {
  const root = path.join(os.tmpdir(), 'ff-custom-qc');
  const base = ['node', 'qc.js', 'wiz', '--root', root];
  assert.equal(parseQcCli(base).outDir, path.join(root, 'artifacts', 'qc', 'wiz'));
  const explicitOut = path.join(root, 'other-output');
  assert.equal(parseQcCli([...base, '--out-dir', explicitOut]).outDir, explicitOut);
});

test('motion CLI selects the full roster or the requested draft gates and recognizes their reports', () => {
  assert.deepEqual(parseMotionCli(['node', 'motion.js']).gates, [
    { name: 'render', path: '/test/fighter-render.html', selector: '#status' }
  ]);
  const gateRoutes = args => parseMotionCli(['node', 'motion.js', 'wiz', ...args, '--all-gates'])
    .gates.map(gate => [gate.name, gate.path]);
  for (const args of [[], ['all']]) {
    assert.deepEqual(gateRoutes(args), [
      ['motion', '/test/animation.html?fighter=wiz&draft&motion=all'],
      ['feet', '/test/animation.html?fighter=wiz&draft&feet'],
      ['check', '/test/animation.html?fighter=wiz&draft&check'],
      ['check-normals', '/test/animation.html?fighter=wiz&draft&check=normals']
    ]);
  }
  assert.deepEqual(gateRoutes(['jab']), [
    ['motion', '/test/animation.html?fighter=wiz&draft&motion=jab'],
    ['model-continuity', '/test/animation.html?fighter=wiz&draft&model-continuity'],
    ['feet', '/test/animation.html?fighter=wiz&draft&feet'],
    ['check', '/test/animation.html?fighter=wiz&draft&check'],
    ['check-normals', '/test/animation.html?fighter=wiz&draft&check=normals']
  ]);
  assert.throws(() => parseMotionCli(['node', 'motion.js', '--feet']), /Fighter ID is required/);
  assert.equal(motionGatePassed('feet', 'Wiz\nboth facings\nPASS — both facings'), true);
  assert.equal(motionGatePassed('check', 'FAIL — contact missed\nPASS — another strike'), false);
  assert.equal(motionGatePassed('motion', 'Wiz\nPASS — motion sample'), false);
  assert.equal(motionGatePassed('check-normals', 'PASS — all active ticks'), true);
});

test('repair-loop.js separates models, strips child API keys, holds incomplete approval, and fast-fails on zero repairable jobs', (t) => {
  const parsed = parseRepairLoopCli([
    'node', 'repair-loop.js', 'wiz',
    '--image-model', 'gemini-nano-banana-3',
    '--critic-model', 'gemini-helium'
  ]);
  assert.deepEqual(resolveLoopModels(parsed), {
    imageModel: 'gemini-nano-banana-3',
    criticModel: 'gemini-helium'
  });

  assert.deepEqual(resolveLoopModels({ model: 'gemini-nano-banana-3' }), {
    imageModel: 'gemini-nano-banana-3',
    criticModel: undefined
  });
  assert.deepEqual(resolveLoopModels({ model: 'gpt-image-2.6-sunburst' }), {
    imageModel: 'gpt-image-2.6-sunburst',
    criticModel: undefined
  });
  assert.deepEqual(resolveLoopModels({ model: 'gemini-helium' }), {
    imageModel: undefined,
    criticModel: 'gemini-helium'
  });

  const sanitized = buildSanitizedChildEnv({
    PATH: '/usr/bin',
    GEMINI_API_KEY: 'secret-g',
    GOOGLE_API_KEY: 'secret-go',
    OPENAI_API_KEY: 'secret-o'
  });
  assert.equal(sanitized.PATH, '/usr/bin');
  assert.equal('GEMINI_API_KEY' in sanitized, false);
  assert.equal('GOOGLE_API_KEY' in sanitized, false);
  assert.equal('OPENAI_API_KEY' in sanitized, false);

  assert.deepEqual(
    mapFlaggedMovesToCaptureMoves([
      { move: 'retreat' },
      { move: 'jab2' },
      { move: 'sweep' },
      { move: 'sn' },
      { move: 'walk-stop' }
    ]),
    ['retreat', 'jab2', 'sweep', 'sn', 'walk_stop']
  );

  const sandbox = createRepairSandbox(t, 'wiz');

  // Critic approval by itself leaves the repair awaiting evidence.
  const passVerdictPath = path.join(sandbox, 'pass.json');
  fs.writeFileSync(passVerdictPath, JSON.stringify({
    fighter: 'wiz',
    reference: 'vip',
    verdict: 'PASS',
    scores: {
      foot_lock: 5, leg_alternation: 5, hip_head_arc: 5,
      volume_consistency: 5, silhouette_readability: 5, weight_vs_reference: 5
    },
    flaggedTicks: []
  }));
  const earlyOut = path.join(sandbox, 'early_qc', 'critic_verdict.json');
  const earlyRes = runRepairLoop({
    rootDir: sandbox,
    fighter: 'wiz',
    mode: 'manifest',
    verdictFile: passVerdictPath,
    out: earlyOut
  });
  assert.deepEqual(earlyRes.iterations, []);
  const earlyReport = JSON.parse(fs.readFileSync(earlyRes.reportPath, 'utf8'));
  assert.equal(earlyReport.status, 'AWAITING_REVIEW');
  assert.equal(earlyReport.finalVerdict, null);
  assert.deepEqual(earlyReport.iterations, []);

  // Zero repairable jobs (specials-only verdict) must fail fast on iteration 1 (#18b)
  const specialsVerdictPath = path.join(sandbox, 'specials_fail.json');
  fs.writeFileSync(specialsVerdictPath, JSON.stringify({
    fighter: 'wiz',
    reference: 'vip',
    verdict: 'FAIL',
    scores: {
      foot_lock: 5, leg_alternation: 5, hip_head_arc: 2,
      volume_consistency: 5, silhouette_readability: 5, weight_vs_reference: 5
    },
    flaggedTicks: [{ move: 'specials', tick: 4, pose: 'sn_01', issue: 'Special pop' }]
  }));
  const specialsOut = path.join(sandbox, 'specials_qc', 'critic_verdict.json');
  assert.throws(
    () => runRepairLoop({
      rootDir: sandbox,
      fighter: 'wiz',
      mode: 'manifest',
      maxIters: 3,
      verdictFile: specialsVerdictPath,
      out: specialsOut
    }),
    /No repairable jobs produced.*iteration 1/
  );
  const unrepairableReport = JSON.parse(fs.readFileSync(path.join(sandbox, 'specials_qc', 'repair_loop_report.json'), 'utf8'));
  assert.equal(unrepairableReport.unrepairable, true);
  assert.deepEqual(unrepairableReport.iterations, []);
});

test('critic.js rejects disallowed flaggedTicks move and unsafe pose strings (#18b)', () => {
  const baseScores = {
    foot_lock: 2, leg_alternation: 4, hip_head_arc: 4,
    volume_consistency: 4, silhouette_readability: 4, weight_vs_reference: 4
  };
  assert.throws(
    () => normalizeVerdict({
      fighter: 'wiz',
      scores: baseScores,
      flaggedTicks: [{ move: '../../etc', tick: 0, pose: 'walk_01', issue: 'bad move' }]
    }),
    /not an allowed move/
  );
  assert.throws(
    () => normalizeVerdict({
      fighter: 'wiz',
      scores: baseScores,
      flaggedTicks: [{ move: 'walk', tick: 0, pose: '../bad/pose', issue: 'bad pose' }]
    }),
    /invalid characters/
  );
  const ok = normalizeVerdict({
    fighter: 'wiz',
    scores: baseScores,
    flaggedTicks: [{ move: 'retreat', tick: 2, pose: 'walk:3', issue: 'ankle slide' }]
  });
  assert.equal(ok.verdict, 'FAIL');
  assert.equal(ok.flaggedTicks[0].move, 'retreat');
  assert.equal(ok.flaggedTicks[0].pose, 'walk:3');
});

test('pose_telemetry.py exit codes (0/1/2), --merge --strict-visual metrics, primary_key, MOVE_NAME_RE, valid_det, and ddhip tick (#13, #22, #23, #37)', (t) => {
  const dir = makeTempDir(t, 'ff-qc-tel-fixes-');

  // Exit code 1 on missing input vs exit code 2 on assertion failure (#13)
  const errRes = runUvPoseTelemetry(['--input', path.join(dir, 'nope.mp4'), '--out', path.join(dir, 'nope.json')]);
  assert.equal(errRes.status, 1, 'CLI/runtime error must exit 1');

  const badMp4 = buildSyntheticMp4(path.join(dir, 'wiz_teleport_hip.mp4'), { mode: 'teleport_hip', frames: 24 });
  const badOut = path.join(dir, 'bad.json');
  const failRes = runUvPoseTelemetry(['--input', badMp4, '--out', badOut]);
  assert.equal(failRes.status, 2, 'Biomechanical assertion failure must exit 2');
  assert.equal(fs.readdirSync(dir).some(f => f.endsWith('.tmp')), false, 'Atomic write must leave no .tmp files');

  // --merge with --strict-visual evaluates preserved move metrics & strips strict-only top-level keys when non-strict, preferring non-specials primary_key (#22)
  const mergeDir = makeTempDir(t, 'ff-qc-tel-merge-strict-');
  buildSyntheticMp4(path.join(mergeDir, 'wiz_jab_1x.mp4'), { mode: 'good', frames: 24 });
  const mergedOut = path.join(mergeDir, 'pose_telemetry.json');
  fs.writeFileSync(mergedOut, JSON.stringify({
    move: 'specials',
    assertions: {
      ankle_stance_lock_pass: true,
      hip_y_smooth_pass: true,
      stride_alternation_pass: true,
      head_scale_stable_pass: true,
      chroma_green_clean_pass: false,
      palette_flicker_pass: true,
      all_pass: false
    },
    chroma_green_clean_pass: false,
    palette_flicker_pass: true,
    moves: {
      specials: {
        move: 'specials',
        assertions: {
          ankle_stance_lock_pass: false,
          hip_y_smooth_pass: false,
          stride_alternation_pass: true,
          head_scale_stable_pass: false,
          all_pass: false
        },
        metrics: { chroma_green_max_pixels: 0, palette_flicker_max_delta: 0 },
        flaggedTicks: [{ move: 'specials', tick: 0, videoTick: 0, pose: 'specials_01', issue: 'Special pop' }],
        ticks: []
      },
      kick: {
        move: 'kick',
        assertions: {
          ankle_stance_lock_pass: true,
          hip_y_smooth_pass: true,
          stride_alternation_pass: true,
          head_scale_stable_pass: true,
          all_pass: true
        },
        metrics: {
          chroma_green_max_pixels: 99,
          chroma_green_ticks: [5],
          palette_flicker_max_delta: 40.0,
          palette_flicker_tick: 7
        },
        flaggedTicks: [],
        ticks: []
      }
    }
  }, null, 2));

  // Strict merge must fail (exit 2) due to preserved kick metrics and pick non-specials primary_key
  const strictMerge = runUvPoseTelemetry(['--input', mergeDir, '--out', mergedOut, '--moves', 'jab', '--merge', '--strict-visual']);
  assert.equal(strictMerge.status, 2, `Strict merge must fail on preserved kick visual metrics:\n${strictMerge.stderr}`);
  const strictMerged = JSON.parse(fs.readFileSync(mergedOut, 'utf8'));
  assert.notEqual(strictMerged.move, 'specials', 'primary_key must prefer non-specials move');
  assert.equal(strictMerged.assertions.chroma_green_clean_pass, false);
  assert.equal(strictMerged.assertions.palette_flicker_pass, false);
  assert.equal(strictMerged.assertions.all_pass, false);

  // Subsequent non-strict merge must strip strict-only top-level keys/flags cleanly and pass
  const nonStrictMerge = runUvPoseTelemetry(['--input', mergeDir, '--out', mergedOut, '--moves', 'jab', '--merge']);
  assert.equal(nonStrictMerge.status, 0, `Non-strict merge must pass:\n${nonStrictMerge.stderr}`);
  const nonStrictMerged = JSON.parse(fs.readFileSync(mergedOut, 'utf8'));
  assert.equal('chroma_green_clean_pass' in nonStrictMerged, false, 'Non-strict payload must not keep stale top-level chroma_green_clean_pass');
  assert.equal('palette_flicker_pass' in nonStrictMerged, false, 'Non-strict payload must not keep stale top-level palette_flicker_pass');
  assert.equal(nonStrictMerged.assertions.all_pass, true);

  // Python unit checks for MOVE_NAME_RE / LOCOMOTION_MOVES (#23), valid_det gating (#22), and ddhip argmax+1 (#37)
  const pyCheck = `
import json, sys
from pathlib import Path
import numpy as np
sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'tools', 'qc'))})
import pose_telemetry as pt

moves_inferred = {
    name: pt.infer_move_name(Path(f"wiz_{name}_1x.mp4"), "auto")
    for name in ["retreat", "jab2", "cp", "sweep", "jp", "jk", "sn", "ss", "sd", "sb", "sx"]
}
retreat_loco = "retreat" in pt.LOCOMOTION_MOVES

# Synthetic hip_y where max_d1 <= 0.090 (0.08) but max_d2 > 0.130 (0.16 at tick 5 -> ddhip[4] = |y6 - 2*y5 + y4|)
class FakeModel:
    def __init__(self, mode):
        self.mode = mode
        self.frame_idx = 0
    def det_model(self, roi):
        if self.mode == "low_det" and self.frame_idx >= 2:
            self.frame_idx += 1
            return np.zeros((0, 4))
        return np.array([[100.0, 100.0, 200.0, 300.0]])
    def pose_model(self, roi, bboxes=None):
        i = self.frame_idx
        self.frame_idx += 1
        kp = np.zeros((133, 2), dtype=float)
        sc = np.full(133, 0.9, dtype=float)
        # Head points (bbox_h = 200)
        kp[0] = [140.0, 120.0]; kp[1] = [160.0, 120.0]
        # Hip y: flat at 200, dips to 184 at tick 5 -> d1 = 16/200 = 0.08 <= 0.09, d2 = 32/200 = 0.16 > 0.13
        hy = 184.0 if (self.mode == "d2_only" and i == 5) else 200.0
        kp[11] = [145.0, hy]; kp[12] = [155.0, hy]
        kp[15] = [145.0, 290.0]; kp[16] = [155.0, 290.0]
        return np.array([kp]), np.array([sc])

mp4 = Path(${JSON.stringify(badMp4)})
res_d2 = pt.analyze_video(mp4, FakeModel("d2_only"), "jab", "full", 0.5)
res_low = pt.analyze_video(mp4, FakeModel("low_det"), "jab", "full", 0.5)

print(json.dumps({
    "moves_inferred": moves_inferred,
    "retreat_loco": retreat_loco,
    "d2_flags": res_d2["flaggedTicks"],
    "low_flags": res_low["flaggedTicks"],
}))
`;
  const pyRes = spawnSync(
    'uv',
    ['run', '--no-project', '--python', '3.12', '--with', 'rtmlib', '--with', 'onnxruntime', '--with', 'numpy', 'python3', '-c', pyCheck],
    { cwd: ROOT, encoding: 'utf8', timeout: 120000 }
  );
  assert.equal(pyRes.status, 0, pyRes.stderr);
  const pyOut = JSON.parse(pyRes.stdout.trim());
  assert.equal(pyOut.retreat_loco, true);
  for (const mv of ['retreat', 'jab2', 'cp', 'sweep', 'jp', 'jk', 'sn', 'ss', 'sd', 'sb', 'sx']) {
    assert.equal(pyOut.moves_inferred[mv], mv, `infer_move_name must recognize ${mv}`);
  }
  const d2Flag = pyOut.d2_flags.find(ft => /Hip vertical/i.test(ft.issue));
  assert.ok(d2Flag, 'Expected hip_y_smooth_pass flag for max_d2-only spike');
  assert.equal(d2Flag.videoTick, 5, 'max_d2-only failure must flag argmax(ddhip) + 1 (tick 5)');
  assert.equal(pyOut.low_flags.length, 1, 'Low detection rate must not emit noisy biomechanical flags');
  assert.match(pyOut.low_flags[0].issue, /Low detection rate/);
});

test('genai_critic_runner.py guards empty quota error, skips reading MP4 bytes, tracks uploads before polling, and cancels queued uploads (#19, #36)', (t) => {
  const dir = makeTempDir(t, 'ff-qc-genai-');
  const fakeMp4 = path.join(dir, 'clip.mp4');
  const smallPng = path.join(dir, 'strip.png');
  fs.writeFileSync(fakeMp4, Buffer.from('000000186674797069736f6d0000020069736f6d61766331', 'hex'));
  const stripBytes = encodePng(1, 1, new Uint8Array([100, 100, 100, 255]));
  fs.writeFileSync(smallPng, stripBytes);

  const pyCode = `
import json, sys, threading
from concurrent.futures import wait
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'tools', 'qc'))})
import genai_critic_runner as gcr

# 1. Empty err_msg must not crash format_quota_diagnostic (#36)
diag_empty = gcr.format_quota_diagnostic(429, "gemini-helium", "")

# 2. prepare_media_items skips read_bytes() for video/mp4 (#36)
read_paths = []
orig_read_bytes = Path.read_bytes
def spy_read_bytes(self):
    read_paths.append(self.name)
    return orig_read_bytes(self)
Path.read_bytes = spy_read_bytes
try:
    prepared = gcr.prepare_media_items([
        {"kind": "video_1x", "mimeType": "video/mp4", "path": ${JSON.stringify(fakeMp4)}},
        {"kind": "stride_strip", "mimeType": "image/png", "path": ${JSON.stringify(smallPng)}},
    ], gcr.PathScope([${JSON.stringify(dir)}]))
finally:
    Path.read_bytes = orig_read_bytes

# 3. upload_media_items tracks up BEFORE wait_for_file_active and cancels remaining jobs on first error (#19)
class FakeState:
    def __init__(self, name):
        self.name = name
class FakeFile:
    def __init__(self, name, state_name):
        self.name = name
        self.state = FakeState(state_name)

class Fake503(Exception):
    code = 503

class FakeFilesApi:
    def __init__(self):
        self.uploaded_names = []
        self.get_calls = {}
        self.lock = threading.Lock()
    def upload(self, file, config):
        with self.lock:
            idx = len(self.uploaded_names)
            name = f"files/up_{idx}_{Path(file).name}"
            self.uploaded_names.append(name)
        if "fail" in Path(file).name:
            return FakeFile(name, "FAILED")
        if Path(file).name == "ready.mp4":
            return SimpleNamespace(name=name, state=None)
        return FakeFile(name, "PROCESSING")
    def get(self, name):
        with self.lock:
            self.get_calls[name] = self.get_calls.get(name, 0) + 1
            n = self.get_calls[name]
        if n == 1:
            raise Fake503("503 UNAVAILABLE")
        return FakeFile(name, "ACTIVE")

class FakeClient:
    def __init__(self):
        self.files = FakeFilesApi()

# 3a: Transient 503 on files.get inside wait_for_file_active retries and succeeds
c1 = FakeClient()
up1 = []
res1 = gcr.upload_media_items(c1, [(0, Path("ok.mp4"), "video/mp4")], up1, threading.Lock(), max_workers=2, sleep_fn=lambda _: None)

# Files without a processing state are ready immediately.
ready = FakeClient()
up_ready = []
ready_results = gcr.upload_media_items(ready, [(0, Path("ready.mp4"), "video/mp4")], up_ready, threading.Lock(), sleep_fn=lambda _: None)

# 3b: Failed processing still appends to uploaded_files and cancels queued uploads
c2 = FakeClient()
up2 = []
jobs2 = [(0, Path("fail.mp4"), "video/mp4")] + [(i, Path(f"queued_{i}.mp4"), "video/mp4") for i in range(1, 8)]
failed_msg = None

def collect_after_workers_finish(futures):
    wait(futures)
    # A cancelled worker can be observed before the worker that caused cancellation.
    return reversed(futures)

with patch.object(gcr, "as_completed", collect_after_workers_finish):
    try:
        gcr.upload_media_items(c2, jobs2, up2, threading.Lock(), max_workers=1, sleep_fn=lambda _: None)
    except RuntimeError as exc:
        failed_msg = str(exc)

print(json.dumps({
    "diag_empty": diag_empty,
    "read_paths": read_paths,
    "mp4_data_is_none": prepared[0][4] is None,
    "png_data_len": len(prepared[1][4]),
    "retry_get_calls": c1.files.get_calls[up1[0].name],
    "retry_ok": res1[0].state.name == "ACTIVE",
    "readiness_polls": ready.files.get_calls,
    "no_state_is_ready": ready_results[0] is up_ready[0],
    "failed_msg": failed_msg,
    "tracked_on_fail": len(up2),
    "total_uploads_on_fail": len(c2.files.uploaded_names),
}))
`;
  const res = runOfflineCriticProbe(pyCode);
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout.trim());
  assert.ok(out.diag_empty.startsWith('CRITIC_QUOTA_EXHAUSTED '));
  assert.deepEqual(out.read_paths, ['strip.png'], 'Must not read bytes for video/mp4');
  assert.equal(out.mp4_data_is_none, true);
  assert.equal(out.png_data_len, stripBytes.length);
  assert.equal(out.retry_get_calls, 2, 'wait_for_file_active must retry transient 503 on files.get');
  assert.equal(out.retry_ok, true);
  assert.deepEqual(out.readiness_polls, {}, 'A missing file state must skip polling');
  assert.equal(out.no_state_is_ready, true);
  assert.match(out.failed_msg, /processing failed/i);
  assert.equal(out.tracked_on_fail, 1, 'Uploaded file must be tracked before wait_for_file_active fails');
  assert.equal(out.total_uploads_on_fail, 1, 'Queued uploads must be cancelled on first error');
});

test('critic runner confines uploaded media and capture metadata to the caller-approved QC directory', (t) => {
  const tmp = makeTempDir(t, 'ff-critic-scope-');
  const qcDir = path.join(tmp, 'custom-qc');
  fs.mkdirSync(qcDir);
  const clipName = 'clip.mp4';
  const clip = path.join(qcDir, clipName);
  const outside = path.join(tmp, clipName);
  const clipBytes = Buffer.from('000000186674797069736f6d0000020069736f6d61766331', 'hex');
  fs.writeFileSync(clip, clipBytes);
  fs.writeFileSync(outside, clipBytes);
  fs.symlinkSync(outside, path.join(qcDir, 'linked.mp4'));
  fs.writeFileSync(path.join(qcDir, 'invalid.mp4'), 'synthetic non-media fixture');
  const fakeMeta = { moves: { walk: { ticks: [{ tick: 0, poseId: 'walk_01' }] } } };
  fs.writeFileSync(path.join(qcDir, 'capture_meta.json'), JSON.stringify(fakeMeta));
  fs.writeFileSync(path.join(tmp, 'capture_meta.json'), JSON.stringify(fakeMeta));
  const pyCode = `
import contextlib
import io
import json
import os
import sys
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'tools', 'qc'))})
import genai_critic_runner as runner

tmp = Path(${JSON.stringify(tmp)})
qc = tmp / "custom-qc"
clip = qc / "${clipName}"
manifest_path = tmp / "manifest.json"
out_path = tmp / "custom-output" / "review.json"
args = ["--manifest", str(manifest_path), "--media-root", str(qc), "--out", str(out_path)]
manifest = {"noVideoGeneration": True, "fighter": "wiz", "prompt": "Review the capture.",
            "media": [{"path": str(clip), "kind": "video_1x"}]}
calls = []
class FakeClient:
    def __init__(self, **kwargs):
        calls.append("client")
        self.files = self.models = self
    def upload(self, file, config):
        calls.append((Path(file), config["mime_type"]))
        return SimpleNamespace(name="files/clip", state="ACTIVE")
    def generate_content(self, **kwargs):
        calls.append(kwargs["contents"])
        return SimpleNamespace(text=json.dumps({"verdict": "PASS"}))
    def delete(self, name, config=None):
        calls.append(name)

types = SimpleNamespace(HttpOptions=lambda **kw: kw, GenerateContentConfig=lambda **kw: kw)
genai = SimpleNamespace(Client=FakeClient, types=types)
sys.modules["google"] = SimpleNamespace(genai=genai)
sys.modules["google.genai"] = genai
os.environ["GEMINI_API_KEY"] = "offline-critic-fixture"

def rejected(changes, diagnostic):
    manifest_path.write_text(json.dumps({**manifest, **changes}))
    stderr = io.StringIO()
    with contextlib.redirect_stderr(stderr):
        try:
            runner.main(args)
        except SystemExit as exc:
            assert exc.code == 2, stderr.getvalue()
        else:
            raise AssertionError("expected critic input rejection")
    assert diagnostic in stderr.getvalue(), stderr.getvalue()
    assert calls == [], "invalid media batch reached the critic provider"
    assert not out_path.exists()

rejected({"media": [*manifest["media"], {"path": str(tmp / clip.name)}]}, "outside the approved paths")
rejected({"media": [{"path": str(qc / "linked.mp4")}]}, "outside the approved paths")
rejected({"media": [{"path": str(qc / "invalid.mp4")}]}, "Invalid video/mp4 file header")
rejected({"media": [{"path": str(clip), "mimeType": "image/png"}]}, "Media type does not match")
rejected({"captureMetaPath": str(tmp / "capture_meta.json")}, "Capture metadata is outside the approved paths")

manifest_path.write_text(json.dumps(manifest))
assert runner.main(args) == 0
assert calls[:2] == ["client", (clip.resolve(), "video/mp4")], calls
assert any(isinstance(item, str) and "- walk: t0=walk_01" in item for item in calls[2]), calls
assert calls[3:] == ["files/clip"], calls
assert json.loads(out_path.read_text()) == {"verdict": "PASS"}
`;
  const res = runOfflineCriticProbe(pyCode);
  assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
});

test('capture.js identifies source moves and their timeline ticks across a walk stop', (t) => {
  const dir = makeTempDir(t, 'ff-qc-canonical-tick-');
  const capRes = runNode(CAPTURE_JS, ['wiz', '--ref', 'rex', '--moves', 'walk_fwd,walk_stop', '--draft', '--out-dir', dir]);
  assert.equal(capRes.status, 0, `capture.js wiz walk_fwd,walk_stop --draft failed:\n${capRes.stderr}`);
  const sourceMoves = new Map(['guard', 'walk', 'walk-stop'].map(move => [move,
    JSON.parse(fs.readFileSync(path.join(ROOT, 'art', 'wiz', 'frames', move, 'move.json'), 'utf8'))
  ]));
  const captureMeta = JSON.parse(fs.readFileSync(path.join(dir, 'capture_meta.json'), 'utf8'));
  const framesScript = fs.readFileSync(path.join(ROOT, 'src', 'wiz-frames.js'), 'utf8');
  const atlasGeneration = /^\/\/ Generation ([a-f0-9]{64})/.exec(framesScript)[1];
  for (const move of ['walk_fwd', 'walk_stop']) {
    const sidecar = JSON.parse(fs.readFileSync(path.join(dir, `wiz_${move}_meta.json`), 'utf8'));
    assert.deepEqual(captureMeta.moves[move], sidecar);
    assert.equal(sidecar.captureMode, 'draft');
    assert.equal(sidecar.atlasGeneration, atlasGeneration);
    const mappedTicks = sidecar.ticks.filter(tk => tk.poseId);
    assert.ok(mappedTicks.filter(tk => tk.poseMove === 'walk').length >= 20, `${move} must contain walk poses`);
    if (move === 'walk_stop') {
      assert.ok(mappedTicks.some(tk => tk.poseMove === 'walk-stop'), 'walk_stop must record braking poses');
    }
    for (const tk of mappedTicks) {
      const moveMeta = sourceMoves.get(tk.poseMove);
      assert.ok(moveMeta, `Unexpected source move ${tk.poseMove} for ${tk.poseId} at ${move} tick ${tk.tick}`);
      assert.ok(tk.moveTick >= 0 && tk.moveTick < moveMeta.cycleTicks,
        `Canonical moveTick ${tk.moveTick} out of range [0, ${moveMeta.cycleTicks}) for ${tk.poseId} at videoTick=${tk.tick}`);
      const tl = moveMeta.timeline.find(e => e.tick <= tk.moveTick && tk.moveTick < e.tick + e.duration);
      assert.equal(tl?.pose, tk.poseId, `${tk.poseMove} moveTick ${tk.moveTick} at videoTick=${tk.tick}`);
    }
  }
});

test('capture.js preserves Bot’s one-tick kick smear between windup and contact', (t) => {
  const dir = makeTempDir(t, 'ff-qc-kick-smear-');
  const capRes = runNode(CAPTURE_JS, ['bot', '--ref', 'rex', '--moves', 'kick', '--draft', '--out-dir', dir]);
  assert.equal(capRes.status, 0, capRes.stderr);
  const sidecar = JSON.parse(fs.readFileSync(path.join(dir, 'bot_kick_meta.json'), 'utf8'));
  const smearTicks = sidecar.ticks.filter(tick => tick.poseId === 'kick_05_smear');
  assert.deepEqual(smearTicks.map(({ tick, moveTick, cel, poseMove }) => ({ tick, moveTick, cel, poseMove })), [
    { tick: 13, moveTick: 7, cel: 'kick:5', poseMove: 'kick' }
  ]);
  assert.deepEqual(sidecar.ticks.slice(12, 15).map(tick => tick.moveTick), [6, 7, 8]);
});

test('capture.js replays Kira’s remote bracer foreground in the onion skins and stride strip', (t) => {
  const dir = makeTempDir(t, 'ff-qc-kir-remote-');
  const result = runNode(CAPTURE_JS, ['kir', '--ref', 'vip', '--moves', 'sb', '--draft', '--out-dir', dir]);
  assert.equal(result.status, 0, result.stderr);
  const [capture] = JSON.parse(result.stdout).moves;
  const hasRemoteReticle = file => {
    const { pixels } = decodePng(file, { requireTransparency: false });
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === 86 && pixels[i + 1] === 252 && pixels[i + 2] === 255 && pixels[i + 3] === 255) return true;
    }
    return false;
  };
  assert.ok(capture.onionFiles.some(hasRemoteReticle), 'Expected the cyan remote reticle in an onion skin');
  assert.ok(hasRemoteReticle(capture.stripPath), 'Expected the cyan remote reticle in the stride strip');
});

test('capture.js renders Gaston’s cyclone and Excalibur snapshots through their active poses', (t) => {
  const dir = makeTempDir(t, 'ff-qc-gas-effects-');
  const result = runNode(CAPTURE_JS, ['gas', '--ref', 'rex', '--moves', 'sd,sx', '--draft', '--out-dir', dir]);
  assert.equal(result.status, 0, result.stderr);
  const captures = JSON.parse(result.stdout).moves;
  assert.deepEqual(captures.map(capture => capture.move), ['sd', 'sx']);
  for (const capture of captures) {
    const sidecar = JSON.parse(fs.readFileSync(capture.metaPath, 'utf8'));
    const activeClip = capture.move === 'sd' ? 'whirl:' : 'surge:';
    const activeTick = sidecar.onionTicks.find(tick => sidecar.ticks[tick].cel.startsWith(activeClip));
    assert.ok(Number.isInteger(activeTick), `Expected a sampled ${activeClip} cel for ${capture.move}`);
    const onion = capture.onionFiles[sidecar.onionTicks.indexOf(activeTick)];
    assert.equal(decodePng(onion, { requireTransparency: false }).h, 720);
    assert.equal(decodePng(capture.stripPath, { requireTransparency: false }).h, 360);
  }
});

function readComparisonFrames(mp4, ticks) {
  const frameBytes = 1280 * 720 * 3;
  const select = ticks.map(tick => `eq(n\\,${tick})`).join('+');
  const frames = spawnSync('ffmpeg', [
    '-loglevel', 'error', '-i', mp4, '-vf', `select=${select}`,
    '-frames:v', String(ticks.length), '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'
  ], { maxBuffer: frameBytes * ticks.length + 16384, timeout: 30000 });
  assert.equal(frames.status, 0, frames.error?.message || frames.stderr.toString());
  assert.equal(frames.stdout.length, frameBytes * ticks.length);
  return ticks.map((_, i) => frames.stdout.subarray(i * frameBytes, (i + 1) * frameBytes));
}

function specialsActionVideoTick(sidecar, segment, actionTick) {
  const move = sidecar.specialMoves?.[segment];
  assert.ok(move, `Specials capture must identify the active move for ${segment}`);
  const frame = sidecar.ticks.find(tick => tick.segment === segment && tick.activeMove === move && tick.actionTick === actionTick);
  assert.ok(frame, `Specials capture must include ${move} action tick ${actionTick}`);
  return frame.tick;
}

test('comparison capture keeps Smudge’s wide drive and ambush inside both panels', async (t) => {
  const samples = [['ss', 27], ['ss', 39], ['sb', 21]];
  const panelWidth = 640;
  const frameWidth = panelWidth * 2;

  for (const facing of ['right', 'left']) {
    await t.test(facing, () => {
      const dir = makeTempDir(t, 'ff-qc-special-framing-');
      const args = ['sku', '--ref', 'sku', '--moves', 'specials', '--draft', '--out-dir', dir];
      if (facing === 'left') args.push('--left');
      const result = runNode(CAPTURE_JS, args);
      assert.equal(result.status, 0, result.stderr);
      const [capture] = JSON.parse(result.stdout).moves;
      const sidecar = JSON.parse(fs.readFileSync(capture.metaPath, 'utf8'));
      const ticks = samples.map(([segment, actionTick]) => specialsActionVideoTick(sidecar, segment, actionTick));
      assert.deepEqual(ticks.map(tick => sidecar.ticks[tick].cel), ['drive:8', 'drive:1', 'ambush:5']);
      assert.deepEqual(ticks.map(tick => sidecar.ticks[tick].segment), ['ss', 'ss', 'sb']);
      assert.deepEqual(sidecar.actorMatte, { encoding: 'zlib-bitmask-v1', width: frameWidth, height: 720 });

      const frames = readComparisonFrames(capture.mp41x, ticks);
      for (const [index, tick] of ticks.entries()) {
        const matteBytes = frameWidth * 720 / 8;
        const matte = inflateSync(Buffer.from(sidecar.ticks[tick].actorMatte, 'base64'), { maxOutputLength: matteBytes });
        assert.equal(matte.length, matteBytes);
        for (const panel of [0, 1]) {
          let bodyPixels = 0;
          let edgePixels = 0;
          let actorPixels = 0;
          let warmActorPixels = 0;
          for (let y = 180; y < 590; y++) {
            for (let x = 0; x < panelWidth; x++) {
              const pixel = y * frameWidth + panel * panelWidth + x;
              const inMatte = Boolean(matte[pixel >> 3] & (1 << (7 - (pixel & 7))));
              if (inMatte) actorPixels++;
              const offset = pixel * 3;
              const red = frames[index][offset], green = frames[index][offset + 1], blue = frames[index][offset + 2];
              // Smudge's warm sprite highlights are distinct from the purple smoke and grid.
              if (red <= 100 || red - blue < 12 || red - green < 8) continue;
              bodyPixels++;
              if (inMatte) warmActorPixels++;
              if (x < 12 || x >= panelWidth - 12) edgePixels++;
            }
          }
          assert.ok(bodyPixels > 5000, `Smudge must be visible at tick ${tick}, panel ${panel}`);
          assert.ok(edgePixels < 50, `Smudge clipped at tick ${tick}, panel ${panel}: ${edgePixels} near-edge body pixels`);
          assert.ok(actorPixels < 90000 && warmActorPixels > 5000,
            `Actor matte must cover the visible sprite while excluding the panel background at tick ${tick}, panel ${panel}`);
        }
      }
    });
  }
});

test('Pep’s specials capture preserves its sprite matte and projectile phase across move orders', (t) => {
  const dir = makeTempDir(t, 'ff-qc-special-matte-');
  const result = runNode(CAPTURE_JS, ['pep', '--ref', 'vip', '--moves', 'specials', '--draft', '--out-dir', dir]);
  assert.equal(result.status, 0, result.stderr);
  const [capture] = JSON.parse(result.stdout).moves;
  const sidecar = JSON.parse(fs.readFileSync(capture.metaPath, 'utf8'));
  const ticks = Array.from({ length: 9 }, (_, offset) => specialsActionVideoTick(sidecar, 'sx', 27 + offset));
  const frames = readComparisonFrames(capture.mp41x, ticks);
  const matteBytes = 1280 * 720 / 8;
  for (const [index, tick] of ticks.entries()) {
    const frame = frames[index];
    const { segment, actorMatte } = sidecar.ticks[tick];
    const matte = inflateSync(Buffer.from(actorMatte, 'base64'), { maxOutputLength: matteBytes });
    assert.equal(segment, 'sx');
    assert.equal(matte.length, matteBytes);
    let panelGreen = 0;
    let actorGreen = 0;
    let actorPixels = 0;
    for (let y = 40; y < 596; y++) {
      for (let x = 0; x < 640; x++) {
        const pixel = y * 1280 + x;
        const offset = pixel * 3;
        const onActor = Boolean(matte[pixel >> 3] & (1 << (7 - (pixel & 7))));
        if (onActor) actorPixels++;
        const [red, green, blue] = [frame[offset], frame[offset + 1], frame[offset + 2]];
        if (green <= 140 || green - Math.max(red, blue) <= 55) continue;
        panelGreen++;
        if (onActor) actorGreen++;
      }
    }
    assert.ok(panelGreen > 1000, `Pep must render the intentional green gas at tick ${tick}`);
    assert.ok(actorPixels > 20000, `Pep’s sprite matte is too sparse at tick ${tick}`);
    assert.ok(actorGreen <= 16, `Green gas leaked into the sprite matte at tick ${tick}: ${actorGreen} pixels`);
  }

  const reorderedDir = path.join(dir, 'after-jab');
  const reordered = runNode(CAPTURE_JS, ['pep', '--ref', 'vip', '--moves', 'jab,specials', '--draft', '--out-dir', reorderedDir]);
  assert.equal(reordered.status, 0, reordered.stderr);
  const reorderedCapture = JSON.parse(reordered.stdout).moves.find(({ move }) => move === 'specials');
  const reorderedSidecar = JSON.parse(fs.readFileSync(reorderedCapture.metaPath, 'utf8'));
  assert.equal(reorderedSidecar.ticks.length, sidecar.ticks.length);
  for (const [tick, { actorMatte }] of reorderedSidecar.ticks.entries()) {
    assert.ok(actorMatte === sidecar.ticks[tick].actorMatte, `Pep’s sprite matte changed after jab at tick ${tick}`);
  }
  assert.equal(sha256File(reorderedCapture.mp41x), sha256File(capture.mp41x), 'Pep’s 1x clip changed after jab');
  assert.equal(sha256File(reorderedCapture.mp4025x), sha256File(capture.mp4025x), 'Pep’s 0.25x clip changed after jab');
});
