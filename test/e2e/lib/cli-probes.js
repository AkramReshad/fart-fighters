'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { REPO_ROOT } = require('./harness.js');

function runCommand(cmd, args = [], opts = {}) {
  const start = Date.now();
  const res = spawnSync(cmd, args, {
    cwd: opts.cwd || REPO_ROOT,
    env: opts.env ? { ...process.env, ...opts.env } : process.env,
    encoding: opts.encoding || 'utf8',
    timeout: opts.timeout || 120000,
    maxBuffer: 64 * 1024 * 1024,
    input: opts.input
  });
  const result = {
    status: res.status ?? (res.error ? 1 : 0),
    stdout: res.stdout || '',
    stderr: res.stderr || '',
    error: res.error || null,
    durationMs: Date.now() - start
  };
  if (opts.assertZero && result.status !== 0) {
    throw new Error(
      `Command failed (${result.status}): ${cmd} ${args.join(' ')}\n` +
      `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`
    );
  }
  return result;
}

function runNodeScript(scriptPath, args = [], opts = {}) {
  const resolved = path.isAbsolute(scriptPath) ? scriptPath : path.join(opts.cwd || REPO_ROOT, scriptPath);
  return runCommand(process.execPath, [resolved, ...args], opts);
}

function runUvTelemetry(scriptPath, args = [], opts = {}) {
  const resolved = path.isAbsolute(scriptPath) ? scriptPath : path.join(opts.cwd || REPO_ROOT, scriptPath);
  return runCommand(
    'uv',
    [
      'run', '--no-project', '--python', '3.12',
      '--with', 'rtmlib',
      '--with', 'onnxruntime',
      '--with', 'opencv-python-headless',
      '--with', 'pillow',
      resolved,
      ...args
    ],
    { timeout: opts.timeout || 180000, ...opts }
  );
}

function parseFraction(str) {
  if (!str) return 0;
  const parts = String(str).split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]), den = Number(parts[1]);
    return den ? num / den : 0;
  }
  return Number(str) || 0;
}

function probeMedia(mediaPath) {
  const res = runCommand('ffprobe', [
    '-v', 'error',
    '-print_format', 'json',
    '-show_streams',
    '-show_format',
    mediaPath
  ], { assertZero: true });
  const data = JSON.parse(res.stdout);
  const streams = data.streams || [];
  const videoStream = streams.find(s => s.codec_type === 'video') || null;
  const audioStreams = streams.filter(s => s.codec_type === 'audio');
  const fps = videoStream ? parseFraction(videoStream.r_frame_rate || videoStream.avg_frame_rate) : 0;
  const duration = Number(data.format?.duration || videoStream?.duration || 0);
  return {
    data,
    videoStream,
    audioStreams,
    fps,
    duration,
    width: videoStream?.width || 0,
    height: videoStream?.height || 0
  };
}

function assertSilentMp4(mp4Path, { expectedFps } = {}) {
  assert.ok(fs.existsSync(mp4Path), `Missing MP4: ${mp4Path}`);
  const info = probeMedia(mp4Path);
  assert.ok(info.videoStream, `Expected video stream in ${mp4Path}`);
  if (info.audioStreams.length > 0) {
    const vol = runCommand('ffmpeg', ['-i', mp4Path, '-af', 'volumedetect', '-f', 'null', '-']);
    const m = /max_volume:\s*([-\d.]+)\s*dB/i.exec(vol.stderr);
    const maxDb = m ? Number(m[1]) : 0;
    assert.ok(maxDb <= -90, `Expected silent MP4 (<= -90 dB), got ${maxDb} dB in ${mp4Path}`);
  }
  if (expectedFps !== undefined) {
    assert.ok(
      Math.abs(info.fps - expectedFps) <= 1.0,
      `Expected ~${expectedFps} fps in ${mp4Path}, got ${info.fps}`
    );
  }
  return info;
}

function decodeWebpStats(webpPath) {
  const res = runCommand('dwebp', ['-quiet', webpPath, '-pam', '-o', '-'], {
    encoding: 'buffer',
    assertZero: true
  });
  const pam = res.stdout;
  const endHdr = pam.indexOf('ENDHDR\n');
  assert.ok(endHdr > 0, `Invalid PAM output from dwebp for ${webpPath}`);
  const header = pam.subarray(0, endHdr + 7).toString('ascii');
  const width = Number(header.match(/WIDTH (\d+)/)?.[1]);
  const height = Number(header.match(/HEIGHT (\d+)/)?.[1]);
  const depth = Number(header.match(/DEPTH (\d+)/)?.[1]);
  const pixels = pam.subarray(endHdr + 7);
  let minAlpha = 255, maxAlpha = 0;
  if (depth === 4) {
    for (let i = 3; i < pixels.length; i += 4) {
      if (pixels[i] < minAlpha) minAlpha = pixels[i];
      if (pixels[i] > maxAlpha) maxAlpha = pixels[i];
    }
  }
  return { width, height, depth, minAlpha, maxAlpha, byteLength: pixels.length };
}

/**
 * Generates a real MP4 in os.tmpdir() from synthetic stick-figure RGBA frames
 * so biomechanical telemetry boundaries (T2-44..T2-48) can be tested opaque-box.
 */
function createSyntheticTestVideo(mp4Path, {
  width = 320,
  height = 240,
  frames = 24,
  fps = 24,
  mode = 'blank'
} = {}) {
  const rawFrames = [];
  for (let f = 0; f < frames; f++) {
    const buf = Buffer.alloc(width * height * 3); // rgb24
    // Background dark gray
    for (let i = 0; i < buf.length; i += 3) {
      buf[i] = 28; buf[i + 1] = 24; buf[i + 2] = 40;
    }
    if (mode !== 'blank') {
      const drawCircle = (cx, cy, r, rgb) => {
        for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(height - 1, Math.ceil(cy + r)); y++) {
          for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(width - 1, Math.ceil(cx + r)); x++) {
            if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) {
              const i = (y * width + x) * 3;
              buf[i] = rgb[0]; buf[i + 1] = rgb[1]; buf[i + 2] = rgb[2];
            }
          }
        }
      };
      const drawLine = (x0, y0, x1, y1, thick, rgb) => {
        const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          drawCircle(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, thick, rgb);
        }
      };

      const phase = (f / frames) * Math.PI * 2;
      let cx = 160;
      let hipY = 135;
      let headR = 14;
      let lAnkleX = 145 + Math.sin(phase) * 20;
      let rAnkleX = 175 - Math.sin(phase) * 20;
      const floorY = 205;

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
    rawFrames.push(buf);
  }
  fs.mkdirSync(path.dirname(mp4Path), { recursive: true });
  runCommand('ffmpeg', [
    '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24',
    '-s', `${width}x${height}`, '-r', String(fps),
    '-i', 'pipe:0',
    '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    mp4Path
  ], {
    input: Buffer.concat(rawFrames),
    encoding: 'buffer',
    assertZero: true
  });
  return mp4Path;
}

async function runAudioTestSerialized(browserRuntimeModules) {
  const { execFile } = require('node:child_process');
  const os = require('node:os');
  const lockDir = path.join(os.tmpdir(), 'ff-e2e-audio-test.lock');
  const deadline = Date.now() + 360000;
  while (true) {
    try {
      fs.mkdirSync(lockDir);
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      try {
        const ageMs = Date.now() - fs.statSync(lockDir).mtimeMs;
        if (ageMs > 300000) fs.rmSync(lockDir, { recursive: true, force: true });
      } catch {}
      if (Date.now() > deadline) throw new Error('Timed out waiting for audio.test.js lock');
      await new Promise(r => setTimeout(r, 250));
    }
  }
  try {
    return await new Promise((resolve) => {
      execFile(
        process.execPath,
        [path.join(REPO_ROOT, 'test', 'audio.test.js')],
        {
          cwd: REPO_ROOT,
          env: { ...process.env, NODE_PATH: browserRuntimeModules },
          timeout: 180000,
          maxBuffer: 16 * 1024 * 1024
        },
        (error, stdout, stderr) => {
          resolve({
            status: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
            stdout: stdout || '',
            stderr: stderr || ''
          });
        }
      );
    });
  } finally {
    fs.rmSync(lockDir, { recursive: true, force: true });
  }
}

const FORBIDDEN_VIDEO_GEN_RE = /\b(generateVideos|generate_videos|veo[_-]?\d|sora[_-]?\d|video_generation|image_to_video|text_to_video|runwayml|klingai|lumalabs|dream_machine|pika_labs)\b/i;
const FORBIDDEN_VIDEO_EXT_RE = /\.(mp4|mov|webm|avi|gif)$/i;

function scanRepoForVideoGen(rootDir) {
  const dirs = ['src', 'tools', 'scripts', 'art', 'api'];
  const matches = [];
  const walk = (dir, topDir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        walk(full, topDir);
      } else {
        const rel = path.relative(rootDir, full).replace(/\\/g, '/');
        if ((topDir === 'art' || topDir === 'src') && FORBIDDEN_VIDEO_EXT_RE.test(entry.name)) {
          matches.push({ file: rel, token: `forbidden-video-file:${path.extname(entry.name).toLowerCase()}` });
        } else if (/\.(js|mjs|cjs|py|json|sh|html|md)$/i.test(entry.name)) {
          const content = fs.readFileSync(full, 'utf8');
          const m = FORBIDDEN_VIDEO_GEN_RE.exec(content);
          if (m) matches.push({ file: rel, token: m[0] });
        }
      }
    }
  };
  for (const d of dirs) walk(path.join(rootDir, d), d);
  const buildJs = path.join(rootDir, 'build.js');
  if (fs.existsSync(buildJs)) {
    const m = FORBIDDEN_VIDEO_GEN_RE.exec(fs.readFileSync(buildJs, 'utf8'));
    if (m) matches.push({ file: 'build.js', token: m[0] });
  }
  return matches;
}

module.exports = {
  runCommand,
  runNodeScript,
  runUvTelemetry,
  probeMedia,
  assertSilentMp4,
  decodeWebpStats,
  createSyntheticTestVideo,
  runAudioTestSerialized,
  FORBIDDEN_VIDEO_GEN_RE,
  FORBIDDEN_VIDEO_EXT_RE,
  scanRepoForVideoGen
};
