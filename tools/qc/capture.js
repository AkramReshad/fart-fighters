#!/usr/bin/env node
// Headless silent QC capture for Fart Fighters (M4).
// Records 1x (60fps) and 0.25x (15fps) side-by-side MP4 clips over a 20u floor ruler,
// 3-frame color-tinted onion-skin PNGs, and full stride strips.
// Zero video synthesis — purely renders game frames via test/animation.html.

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const vm = require('node:vm');
const { withFighterSourceRead } = require('../fighter-registration.js');
const { listWriteContenders } = require('../write-contenders.js');
const { renderScriptBlock } = require('../fighter-atlas.js');
const { REVIEW_MEDIA, digest, validCapturedMotion } = require('./motion-inputs.js');

const REPO_ROOT = path.resolve(__dirname, '../..');
const DEFAULT_MOVES = [
  'guard', 'walk_fwd', 'walk_back', 'walk_stop', 'jump', 'jab', 'jab2', 'kick', 'cp', 'sweep', 'jp', 'jk', 'specials'
];
const ALLOWED_MOVES = new Set([
  'walk_fwd', 'walk_back', 'walk_stop', 'jab', 'kick', 'specials',
  'guard', 'idle', 'jump',
  'walk', 'retreat', 'jab2', 'cp', 'sweep', 'jp', 'jk', 'sn', 'ss', 'sd', 'sb', 'sx'
]);
const SOLE_MASK_FORMAT = 'alpha160-640x10-msb-v1';
const SOLE_MASK_MOVES = new Set(['walk_fwd', 'walk_back', 'jump', 'jp', 'jk', 'cp', 'sweep']);
const SOLE_MASK_BYTES = 640 * 10 / 8;
const SOLE_MASK_BASE64_LENGTH = Math.ceil(SOLE_MASK_BYTES / 3) * 4;
const FRAME_BATCH_SIZE = 8;
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8'
};

function loadPlaywright() {
  try {
    return require('playwright');
  } catch {}
  if (process.env.NODE_PATH) {
    for (const dir of process.env.NODE_PATH.split(path.delimiter).filter(Boolean)) {
      try {
        return require(path.join(dir, 'playwright'));
      } catch {}
    }
  }
  const browserRuntimeDir = process.env.BROWSER_RUNTIME_DIR || path.join(os.homedir(), 'src', 'browser-runtime');
  const fallback = path.join(browserRuntimeDir, 'node_modules', 'playwright');
  if (fs.existsSync(fallback)) return require(fallback);
  throw Error('Could not resolve playwright module. Set NODE_PATH or install playwright.');
}

function loadRoster(rootDir) {
  const simPath = fs.existsSync(path.join(rootDir, 'src', 'sim.js'))
    ? path.join(rootDir, 'src', 'sim.js')
    : path.join(REPO_ROOT, 'src', 'sim.js');
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(simPath, 'utf8'), ctx);
  return (ctx.FF || ctx.window.FF).sim.CH.map(c => c.id);
}

function checkFfmpeg() {
  const res = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8' });
  if (res.error || res.status !== 0) {
    throw Error('ffmpeg is required on PATH to encode silent QC MP4 clips.');
  }
}

function requireFlagValue(args, i, flag) {
  const next = args[i + 1];
  if (next === undefined || next === '' || next.startsWith('-')) {
    throw Error(`${flag} requires a value`);
  }
  return next;
}

function resolveCoveredMoves(rootDir, fighter) {
  const artDir = path.join(rootDir, 'art', fighter);
  return withFighterSourceRead(artDir, () => readCoveredMoves(artDir));
}

function readCoveredMoves(artDir) {
  const fallback = [...DEFAULT_MOVES];
  const fighterJsonPath = path.join(artDir, 'fighter.json');
  if (!fs.existsSync(fighterJsonPath)) return fallback;
  try {
    const meta = JSON.parse(fs.readFileSync(fighterJsonPath, 'utf8'));
    if (!Array.isArray(meta.coveredMoves) || !meta.coveredMoves.length) return fallback;
    const expanded = [];
    const seen = new Set();
    const add = (m) => {
      if (ALLOWED_MOVES.has(m) && !seen.has(m)) {
        seen.add(m);
        expanded.push(m);
      }
    };
    const raw = new Set(meta.coveredMoves);
    if (raw.has('walk')) { add('walk_fwd'); add('walk_back'); }
    if (raw.has('walk-stop') || raw.has('walk_stop')) add('walk_stop');
    for (const preferred of ['jab', 'kick', 'guard', 'idle', 'jump']) {
      if (raw.has(preferred)) add(preferred);
    }
    for (const mv of meta.coveredMoves) {
      if (mv === 'walk' || mv === 'walk-stop') continue;
      add(mv);
    }
    return expanded.length ? expanded : fallback;
  } catch {
    return fallback;
  }
}

function parseCli(argv) {
  const args = argv.slice(2);
  let explicitMoves = false;
  const opts = {
    fighter: null,
    ref: null,
    moves: [...DEFAULT_MOVES],
    allCovered: false,
    outDir: null,
    draft: false,
    left: false,
    wall: null,
    rootDir: REPO_ROOT
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('-') && !opts.fighter) {
      opts.fighter = a;
    } else if (a === '--ref') {
      opts.ref = requireFlagValue(args, i++, a);
    } else if (a.startsWith('--ref=')) {
      const val = a.slice('--ref='.length);
      if (!val) throw Error('--ref requires a value');
      opts.ref = val;
    } else if (a === '--moves') {
      const raw = requireFlagValue(args, i++, a);
      opts.moves = raw.split(',').map(s => s.trim()).filter(Boolean);
      explicitMoves = true;
    } else if (a.startsWith('--moves=')) {
      const raw = a.slice('--moves='.length);
      if (!raw) throw Error('--moves requires a comma-separated move list');
      opts.moves = raw.split(',').map(s => s.trim()).filter(Boolean);
      explicitMoves = true;
    } else if (a === '--all-covered') {
      opts.allCovered = true;
    } else if (a === '--out-dir' || a === '--out') {
      opts.outDir = requireFlagValue(args, i++, a);
    } else if (a.startsWith('--out-dir=') || a.startsWith('--out=')) {
      const val = a.slice(a.indexOf('=') + 1);
      if (!val) throw Error(`${a.split('=')[0]} requires a value`);
      opts.outDir = val;
    } else if (a === '--root') {
      opts.rootDir = path.resolve(requireFlagValue(args, i++, a));
    } else if (a.startsWith('--root=')) {
      const val = a.slice('--root='.length);
      if (!val) throw Error('--root requires a value');
      opts.rootDir = path.resolve(val);
    } else if (a === '--draft') {
      opts.draft = true;
    } else if (a === '--left') {
      opts.left = true;
    } else if (a === '--wall') {
      const next = args[i + 1];
      if (next === 'self') {
        opts.wall = 'self';
        i++;
      } else {
        opts.wall = true;
      }
    } else if (a === '--wall=self') {
      opts.wall = 'self';
    } else {
      throw Error(`Unknown option: ${a}`);
    }
  }
  if (!opts.fighter || !/^[a-z][a-z0-9]*$/.test(opts.fighter)) {
    throw Error('Usage: node tools/qc/capture.js <id> [--ref <id>] [--moves <csv>] [--all-covered] [--out-dir <dir>] [--draft] [--left] [--wall [self]]');
  }
  if (opts.allCovered && !explicitMoves) {
    opts.moves = resolveCoveredMoves(opts.rootDir, opts.fighter);
  }
  validateMoves(opts.moves);
  return opts;
}

function validateMoves(moves) {
  if (!Array.isArray(moves) || !moves.length) throw Error('--moves cannot be empty');
  for (const mv of moves) {
    if (!ALLOWED_MOVES.has(mv)) {
      throw Error(`Unknown QC move "${mv}". Allowed: ${[...ALLOWED_MOVES].join(', ')}`);
    }
  }
}

function buildStandaloneHtmlInMemory(rootDir) {
  const srcFile = (f) => {
    const local = path.join(rootDir, 'src', f);
    if (fs.existsSync(local)) return local;
    const fb = path.join(REPO_ROOT, 'src', f);
    return fs.existsSync(fb) ? fb : null;
  };
  const readSrc = (f) => {
    const p = srcFile(f);
    return p ? fs.readFileSync(p, 'utf8') : null;
  };
  const atlasModPath = fs.existsSync(path.join(rootDir, 'tools', 'fighter-atlas.js'))
    ? path.join(rootDir, 'tools', 'fighter-atlas.js')
    : path.join(REPO_ROOT, 'tools', 'fighter-atlas.js');
  const { embed } = require(atlasModPath);
  const roster = loadRoster(rootDir);
  const page = readSrc('page.html');
  const order = [
    'sim.js', 'cpu.js', 'cels.js', 'emissions.js', 'stance.js',
    'lineup-frames.js', 'impact-frames.js',
    ...roster.flatMap(id => [id + '-frames.js', id + '-meta.js', id + '.js']),
    'anim.js', 'font.js', 'fx.js', 'stages.js', 'audio.js', 'net.js', 'touch.js', 'main.js'
  ];
  let scripts = '<script>window.FF = window.FF || {}; FF.BUILD = "standalone";</script>\n';
  for (const f of order) {
    let code = null;
    if (f.endsWith('-frames.js')) {
      const id = f.slice(0, -'-frames.js'.length);
      const localDir = path.join(rootDir, 'src');
      const useLocal = fs.existsSync(path.join(localDir, id + '.webp')) && fs.existsSync(path.join(localDir, id + '-frames.js'));
      const dir = useLocal ? localDir : path.join(REPO_ROOT, 'src');
      if (fs.existsSync(path.join(dir, id + '.webp'))) code = embed(dir, id);
    }
    if (code === null) code = readSrc(f);
    if (code === null) continue;
    scripts += renderScriptBlock(f, code, roster);
  }
  return '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n</head>\n<body>\n' + page + scripts + '</body>\n</html>\n';
}

const FALLBACK_DIRS = new Set(['test', 'src']);
const STATIC_DIRS = new Set([...FALLBACK_DIRS, 'dist']);
const hasHiddenSegment = segments => segments.some(seg => seg.startsWith('.'));

function makeTempMp4Path(outMp4) {
  const dir = path.dirname(outMp4);
  const base = path.basename(outMp4, '.mp4');
  const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}`;
  return path.join(dir, `.${base}.${suffix}.tmp.mp4`);
}

function startStaticServer(rootDir = REPO_ROOT) {
  const realRootDir = fs.realpathSync(rootDir);
  const realRepoRoot = fs.realpathSync(REPO_ROOT);
  let cachedHtml = null;
  const server = http.createServer((req, res) => {
    const addr = server.address();
    const expectedHost = addr && typeof addr === 'object' ? `127.0.0.1:${addr.port}` : null;
    if (!expectedHost || req.headers.host !== expectedHost) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    const reqPath = (req.url || '/').split('?')[0];
    if (reqPath === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }
    let decodedPath;
    try {
      decodedPath = decodeURIComponent(reqPath);
    } catch {
      res.writeHead(400);
      res.end('Bad request');
      return;
    }
    if (decodedPath.includes('\0') || decodedPath.includes('\\')) {
      res.writeHead(400);
      res.end('Bad request');
      return;
    }
    const segments = decodedPath.split('/').filter(Boolean);
    if (segments.length === 0 || hasHiddenSegment(segments)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    const rel = segments.join('/');
    if (segments.length < 2 || !STATIC_DIRS.has(segments[0])) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    let filePath = path.join(rootDir, rel);
    let allowedBase = realRootDir;
    let allowedDirs = STATIC_DIRS;
    if (rel === 'dist/fart-fighters.html' && !fs.existsSync(filePath)) {
      try {
        cachedHtml ??= buildStandaloneHtmlInMemory(rootDir);
      } catch {
        res.writeHead(500);
        res.end('Standalone build failed');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(cachedHtml);
      return;
    }
    if (!fs.existsSync(filePath) && FALLBACK_DIRS.has(segments[0])) {
      const fb = path.join(REPO_ROOT, rel);
      if (fs.existsSync(fb)) {
        filePath = fb;
        allowedBase = realRepoRoot;
        allowedDirs = FALLBACK_DIRS;
      }
    }
    if (!fs.existsSync(filePath)) {
      if (/^\/src\/[a-z][a-z0-9]*-meta\.js\?optional=1$/.test(req.url)) return res.writeHead(204).end();
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    let realFile;
    try {
      realFile = fs.realpathSync(filePath);
    } catch {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const realRel = path.relative(allowedBase, realFile);
    const realSegments = realRel.split(path.sep);
    if (path.isAbsolute(realRel) || hasHiddenSegment(realSegments) || !allowedDirs.has(realSegments[0])) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    try {
      if (!fs.statSync(realFile).isFile()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
    } catch {
      res.writeHead(500);
      res.end('Read error');
      return;
    }
    const ext = path.extname(realFile).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store'
    });
    const stream = fs.createReadStream(realFile);
    res.on('close', () => stream.destroy());
    stream.on('error', () => {
      if (res.headersSent) res.destroy();
      else {
        res.writeHead(500);
        res.end('Read error');
      }
    });
    stream.pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({
        port: server.address().port,
        close: () => new Promise(r => {
          server.closeAllConnections?.();
          server.close(() => r());
        })
      });
    });
  });
}

function startMp41xEncoder(outMp4, opts = {}) {
  const ffmpegBin = opts.ffmpegBin || 'ffmpeg';
  const tmpMp4 = makeTempMp4Path(outMp4);
  const args = opts.args || [
    '-filter_threads', '1',
    '-filter_complex_threads', '1',
    '-y',
    '-f', 'image2pipe',
    '-vcodec', 'png',
    '-framerate', '60',
    '-threads', '1',
    '-i', 'pipe:0',
    '-an',
    '-vf', 'crop=1280:720:0:0',
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    '-f', 'mp4',
    '-threads', '1',
    tmpMp4
  ];
  const proc = spawn(ffmpegBin, args, { stdio: ['pipe', 'ignore', 'pipe'] });
  let stderr = '';
  let exitErr = null;
  let closed = false;
  let stdinClosed = false;
  const cleanupTmp = () => {
    try { fs.rmSync(tmpMp4, { force: true }); } catch {}
  };

  proc.stderr.on('data', chunk => { stderr += chunk.toString('utf8'); });
  proc.stdin.on('close', () => { stdinClosed = true; });
  proc.stdin.on('error', (err) => {
    stdinClosed = true;
    if (!exitErr) exitErr = err;
  });

  const done = new Promise((resolve, reject) => {
    proc.on('error', (err) => {
      closed = true;
      if (!exitErr) exitErr = err;
      cleanupTmp();
      reject(err);
    });
    proc.on('close', (code, signal) => {
      closed = true;
      if (code === 0) {
        resolve();
      } else {
        const reason = code !== null ? `exit ${code}` : `signal ${signal}`;
        const err = Error(`ffmpeg failed (${reason}) encoding ${outMp4}:\n${stderr}`);
        if (!exitErr) exitErr = err;
        cleanupTmp();
        reject(err);
      }
    });
  });
  done.catch(() => {});

  return {
    tmpMp4,
    async writeFrame(buf) {
      if (exitErr || closed || stdinClosed || proc.stdin.destroyed || proc.stdin.writableEnded) {
        await done;
        throw exitErr || Error(`ffmpeg stdin closed while encoding ${outMp4}`);
      }
      if (!proc.stdin.write(buf)) {
        await new Promise((resolve, reject) => {
          let settled = false;
          const cleanup = () => {
            proc.stdin.off('drain', onDrain);
            proc.stdin.off('close', onStdinClose);
            proc.stdin.off('error', onStdinErr);
            proc.off('close', onProcClose);
            proc.off('error', onProcErr);
          };
          const failWithDone = (fallbackErr) => {
            done.then(
              () => {
                if (settled) return;
                settled = true;
                cleanup();
                reject(exitErr || fallbackErr);
              },
              (err) => {
                if (settled) return;
                settled = true;
                cleanup();
                reject(err);
              }
            );
          };
          const onDrain = () => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve();
          };
          const onStdinClose = () => failWithDone(Error(`ffmpeg stdin closed while encoding ${outMp4}`));
          const onStdinErr = (err) => failWithDone(err);
          const onProcClose = () => failWithDone(Error(`ffmpeg exited while encoding ${outMp4}`));
          const onProcErr = (err) => failWithDone(err);

          if (closed || stdinClosed || exitErr) {
            failWithDone(exitErr || Error(`ffmpeg closed while encoding ${outMp4}`));
            return;
          }
          proc.stdin.once('drain', onDrain);
          proc.stdin.once('close', onStdinClose);
          proc.stdin.once('error', onStdinErr);
          proc.once('close', onProcClose);
          proc.once('error', onProcErr);
        });
      }
    },
    async finish() {
      try {
        if (!proc.stdin.destroyed && !proc.stdin.writableEnded) {
          proc.stdin.end();
        }
        await done;
        fs.renameSync(tmpMp4, outMp4);
      } catch (err) {
        cleanupTmp();
        throw err;
      }
    },
    abort() {
      try { proc.stdin.destroy(); } catch {}
      try { proc.kill('SIGKILL'); } catch {}
      return done.finally(cleanupTmp).catch(() => {});
    }
  };
}

async function writeCaptureFrames(captureBatch, encoder, totalTicks, signal) {
  if (!Number.isSafeInteger(totalTicks) || totalTicks < 1) throw Error(`Invalid QC tick count: ${totalTicks}`);

  function request(start) {
    signal?.throwIfAborted();
    const count = Math.min(FRAME_BATCH_SIZE, totalTicks - start);
    const pending = captureBatch(start, count);
    // Encoding can fail while the next batch is still rendering.
    pending.catch(() => {});
    return pending;
  }

  let pending = request(0);
  for (let start = 0; start < totalTicks; start += FRAME_BATCH_SIZE) {
    const frames = await pending;
    signal?.throwIfAborted();
    const end = Math.min(start + FRAME_BATCH_SIZE, totalTicks);
    if (!Array.isArray(frames) || frames.length !== end - start ||
        frames.some(frame => typeof frame !== 'string' || !frame.length)) {
      throw Error(`Invalid QC frame batch at tick ${start}: expected ${end - start} PNGs`);
    }

    if (end < totalTicks) pending = request(end);
    for (const frame of frames) {
      signal?.throwIfAborted();
      await encoder.writeFrame(Buffer.from(frame, 'base64'));
    }
  }
}

async function remuxMp4025x(mp41x, mp4025x, signal) {
  const tmpMp4 = makeTempMp4Path(mp4025x);
  const args = [
    '-y',
    '-itsscale', '4',
    '-i', mp41x,
    '-an',
    '-r', '15',
    '-c:v', 'copy',
    '-movflags', '+faststart',
    '-f', 'mp4',
    tmpMp4
  ];
  try {
    const proc = spawn('ffmpeg', args, { signal, killSignal: 'SIGKILL', stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    let processError;
    proc.stderr.on('data', chunk => { stderr += chunk.toString('utf8'); });
    proc.once('error', error => { processError = error; });
    const status = await new Promise(resolve => proc.once('close', resolve));
    signal?.throwIfAborted();
    if (processError || status !== 0) {
      throw Error(`ffmpeg failed (${status}) remuxing ${mp4025x}:\n${stderr || processError?.message || ''}`);
    }
    fs.renameSync(tmpMp4, mp4025x);
  } catch (err) {
    try { fs.rmSync(tmpMp4, { force: true }); } catch {}
    throw err;
  }
}

function validHeadCenter(center) {
  if (!Array.isArray(center) || center.length !== 2) return false;
  const [x, y] = center;
  return Number.isFinite(x) && x >= 0 && x < 640 && Number.isFinite(y) && y >= 0 && y < 720;
}

function validateSoleMasks(captured, airborneTake) {
  const { fighter, slot, soleMaskFormat, frames } = captured;
  if (soleMaskFormat === undefined) return;
  if (soleMaskFormat !== SOLE_MASK_FORMAT || !SOLE_MASK_MOVES.has(slot) || !Array.isArray(frames) || !frames.length) {
    throw Error(`Invalid sole mask contract for ${fighter} ${slot}`);
  }
  for (const frame of frames) {
    const location = `${fighter} ${slot} tick ${frame.tick}`;
    const hasBodyTransform = frame.bodyScaleX !== undefined || frame.bodyPivotX !== undefined;
    if (airborneTake && hasBodyTransform && (!Number.isFinite(frame.bodyScaleX) || frame.bodyScaleX <= 0
        || !Number.isFinite(frame.bodyPivotX))) {
      throw Error(`Invalid horizontal body transform for ${location}`);
    }
    if (typeof frame.grounded !== 'boolean') throw Error(`Missing grounded state for ${location}`);
    if (!frame.grounded && frame.soleMask === undefined) continue;
    const encoded = frame.soleMask;
    const bytes = typeof encoded === 'string' && encoded.length === SOLE_MASK_BASE64_LENGTH
      ? Buffer.from(encoded, 'base64') : null;
    if (bytes?.length !== SOLE_MASK_BYTES || bytes.toString('base64') !== encoded) {
      throw Error(`Invalid sole mask for ${location}. Expected ${SOLE_MASK_BYTES} bytes in canonical base64.`);
    }
    if (frame.grounded && airborneTake && !hasBodyTransform && bytes.some(value => value !== 0)) {
      throw Error(`Missing horizontal body transform for grounded soles at ${location}`);
    }
  }
}

function buildMoveSidecar(fighter, move, ref, captured, onionTicks, reviewMedia) {
  const { frames, actorMatte, atlasGeneration, captureMode, facing, wall, modelContinuity, motionInputs, soleMaskFormat } = captured;
  if (captured.fighter !== fighter || captured.ref !== ref || captured.slot !== move) {
    throw Error(`Rendered capture scope does not match ${fighter} ${move} against ${ref}`);
  }
  if (!/^[a-f0-9]{64}$/.test(atlasGeneration) || !['built', 'draft'].includes(captureMode) ||
      !['left', 'right'].includes(facing) || ![null, 'self', 'rival'].includes(wall)) {
    throw Error(`Missing runtime capture provenance for ${fighter} ${move}`);
  }
  if (!validCapturedMotion(motionInputs, fighter, ref) || motionInputs.candidate.atlasGeneration !== atlasGeneration) {
    throw Error(`Missing loaded motion inputs for ${fighter} ${move} against ${ref}`);
  }
  if (move === 'guard' && (modelContinuity?.schemaVersion !== 1 || modelContinuity.fighter !== fighter ||
      !Number.isInteger(modelContinuity.checks) || modelContinuity.checks < 1 ||
      !modelContinuity.metrics || !Array.isArray(modelContinuity.failures))) {
    throw Error(`Invalid rendered model continuity report for ${fighter} ${move}`);
  }
  const airborneTake = ['jump', 'jp', 'jk'].includes(move);
  validateSoleMasks(captured, airborneTake);
  if (airborneTake && frames.some(frame => !Number.isFinite(frame.renderRootY) ||
      !Number.isFinite(frame.renderScaleY) || frame.renderScaleY <= 0)) {
    throw Error(`Missing rendered vertical transform for ${fighter} ${move}`);
  }
  if (actorMatte && (move !== 'specials' || actorMatte.encoding !== 'zlib-bitmask-v1'
      || actorMatte.width !== 1280 || actorMatte.height !== 720
      || frames.some(frame => typeof frame.actorMatte !== 'string' || !frame.actorMatte || frame.actorMatte.length > 154000))) {
    throw Error(`Invalid actor matte evidence for ${fighter} ${move}`);
  }
  return {
    schemaVersion: 1,
    fighter,
    move,
    ref,
    atlasGeneration,
    captureMode,
    motionInputs,
    reviewMedia,
    facing,
    wall,
    onionTicks,
    ...(modelContinuity && { modelContinuity }),
    ...(move === 'specials' && {
      specialMoves: captured.specialMoves,
      referenceSpecialMoves: captured.referenceSpecialMoves
    }),
    ...(actorMatte && { actorMatte }),
    ...(soleMaskFormat && { soleMaskFormat }),
    ticks: (frames || []).map(f => ({
      tick: f.tick,
      moveTick: Number.isInteger(f.moveTick) ? f.moveTick : (Number.isInteger(f.frame) ? f.frame : f.tick),
      cel: stripPoseKey(f),
      poseId: f.poseId || null,
      poseMove: f.poseMove || null,
      rootY: f.rootY,
      grounded: f.grounded,
      activeMove: f.activeMove,
      actionTick: f.actionTick,
      strikeActive: f.strikeActive,
      ...(validHeadCenter(f.headCenter) && { headCenter: f.headCenter }),
      ...(soleMaskFormat && f.grounded && { soleMask: f.soleMask }),
      ...(soleMaskFormat && airborneTake && f.bodyScaleX !== undefined
        && { bodyScaleX: f.bodyScaleX, bodyPivotX: f.bodyPivotX }),
      ...(airborneTake && { renderRootY: f.renderRootY, renderScaleY: f.renderScaleY }),
      ...(f.panels && { panels: f.panels }),
      ...(move === 'specials' && {
        segment: f.move,
        state: f.state,
        referenceActiveMove: f.referenceActiveMove,
        referenceActionTick: f.referenceActionTick,
        referenceState: f.referenceState,
        referenceGrounded: f.referenceGrounded
      }),
      ...(actorMatte && { actorMatte: f.actorMatte })
    }))
  };
}

const CAPTURE_META = 'capture_meta.json';
const PUBLICATION = /^\.qc-publish-([1-9]\d*)-[a-zA-Z0-9]+$/;
const ENCODING = /^\.qc-encode-([1-9]\d*)-[a-zA-Z0-9]+$/;
const JOURNAL = 'transaction.json';
const FIGHTER_ID = /^[a-z][a-z0-9]*$/;

function readCaptureMetadata(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile()) throw Error(`Cannot read non-regular capture metadata: ${file}`);
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error(`Invalid capture metadata: ${file}`);
  return data;
}

function assertCaptureScope(outDir, { fighter, ref } = {}) {
  if (!fs.existsSync(outDir)) return null;
  const reconcile = (current, label, field, file) => {
    if (label == null) return current;
    if (typeof label !== 'string' || !FIGHTER_ID.test(label) || (current !== undefined && current !== label)) {
      throw Error(`QC capture ${field} conflict in ${file}: found ${JSON.stringify(label)}, expected ${current || 'a valid fighter ID'}. Use a different --out-dir.`);
    }
    return label;
  };
  const check = (data, file) => {
    fighter = reconcile(fighter, data?.fighter, 'fighter', file);
    ref = reconcile(ref, data?.ref, 'reference', file);
  };
  const manifestPath = path.join(outDir, CAPTURE_META);
  const manifest = readCaptureMetadata(manifestPath);
  check(manifest, manifestPath);
  for (const [move, sidecar] of Object.entries(manifest?.moves || {})) {
    check(sidecar, `${manifestPath} (${move})`);
  }
  for (const name of fs.readdirSync(outDir)) {
    const match = /^([a-z][a-z0-9]*)_(.+)_(meta\.json|1x\.mp4|025x\.mp4|strip\.png|onion_t\d+\.png)$/.exec(name);
    if (!match || !ALLOWED_MOVES.has(match[2])) continue;
    const file = path.join(outDir, name);
    fighter = reconcile(fighter, match[1], 'fighter', file);
    if (match[3] === 'meta.json') check(readCaptureMetadata(file), file);
  }
  return manifest;
}

function publicationDirs(outDir) {
  if (!fs.existsSync(outDir)) return [];
  return fs.readdirSync(outDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && PUBLICATION.test(entry.name))
    .map(entry => path.join(outDir, entry.name));
}

function hasPublicationJournal(directory) {
  return Boolean(fs.lstatSync(path.join(directory, JOURNAL), { throwIfNoEntry: false }));
}

function assertCapturePublished(outDir) {
  if (publicationDirs(outDir).some(hasPublicationJournal)) {
    throw Error(`QC directory has an incomplete capture publication: ${outDir}. Rerun capture to recover it before reading evidence.`);
  }
}

function removeCaptureWorkDir(directory) {
  try {
    fs.rmSync(directory, { recursive: true, force: true });
  } catch (error) {
    console.warn(`Could not remove capture work directory ${directory}: ${error.message}`);
  }
}

function discardAbandonedEncodings(outDir) {
  const entries = fs.readdirSync(outDir, { withFileTypes: true });
  const { dead } = listWriteContenders(entries, null, ENCODING);
  for (const { name } of dead) removeCaptureWorkDir(path.join(outDir, name));
}

function syncPath(filename) {
  const fd = fs.openSync(filename, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

function regularFileInode(file) {
  const stat = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile()) throw Error(`Cannot replace non-regular capture file: ${file}`);
  return String(stat.ino);
}

function restorePublication(outDir, backupDir) {
  const journalPath = path.join(backupDir, JOURNAL);
  const { version, fighter, move, entries } = readCaptureMetadata(journalPath);
  const invalid = () => Error(`Invalid QC publication journal: ${journalPath}`);
  if (version !== 1 || typeof fighter !== 'string' || !FIGHTER_ID.test(fighter)
      || !ALLOWED_MOVES.has(move) || !Array.isArray(entries)) throw invalid();

  const stem = `${fighter}_${move}`;
  const required = new Set([`${stem}_1x.mp4`, `${stem}_025x.mp4`, `${stem}_strip.png`, `${stem}_meta.json`, CAPTURE_META]);
  const onionPattern = new RegExp(`^${stem}_onion_t\\d+\\.png$`);
  const seen = new Set();
  const changes = [];
  for (const entry of entries) {
    const { name, previous, nextInode } = entry || {};
    if (typeof name !== 'string' || seen.has(name) || (!required.has(name) && !onionPattern.test(name))
        || typeof previous !== 'boolean' || (nextInode === null ? (!previous || required.has(name))
          : typeof nextInode !== 'string' || !/^\d+$/.test(nextInode))) throw invalid();
    seen.add(name);
    const target = path.join(outDir, name);
    const backup = path.join(backupDir, name);
    const oldInode = previous ? regularFileInode(backup) : null;
    if (previous && oldInode === null) throw Error(`Missing QC capture recovery backup: ${backup}`);
    const current = regularFileInode(target);
    if (current === oldInode) continue;
    if (current !== null && current !== nextInode) throw Error(`Capture file changed after interrupted publication: ${target}`);
    changes.push({ target, backup, previous });
  }
  if ([...required].some(name => !seen.has(name))) throw invalid();

  const restoreNext = path.join(backupDir, 'restore-next');
  for (const { target, backup, previous } of changes.reverse()) {
    if (previous) {
      if (regularFileInode(restoreNext) !== null) fs.unlinkSync(restoreNext);
      fs.linkSync(backup, restoreNext);
      fs.renameSync(restoreNext, target);
    } else {
      fs.unlinkSync(target);
    }
  }
  syncPath(outDir);
  fs.unlinkSync(journalPath);
}

function withCapturePublication(outDir, publish) {
  const backupDir = fs.mkdtempSync(path.join(outDir, `.qc-publish-${process.pid}-`));
  try {
    const entries = fs.readdirSync(outDir, { withFileTypes: true });
    const { alive, dead } = listWriteContenders(entries, path.basename(backupDir), PUBLICATION);
    if (alive.length) {
      throw Error(`QC output directory is being published by process ${alive[0].pid}: ${outDir}`);
    }
    for (const { name } of dead) {
      const directory = path.join(outDir, name);
      if (hasPublicationJournal(directory)) {
        restorePublication(outDir, directory);
      } else {
        // A journal-free `next` directory is private to the transactional publisher.
        const staged = fs.lstatSync(path.join(directory, 'next'), { throwIfNoEntry: false });
        if (!staged?.isDirectory() && fs.readdirSync(directory).length > 0) continue;
      }
      removeCaptureWorkDir(directory);
    }
    return publish(backupDir);
  } finally {
    if (!hasPublicationJournal(backupDir)) removeCaptureWorkDir(backupDir);
  }
}

function publishMoveEvidence(outDir, stagedDir, files, sidecar, requireFullCoverage) {
  const { fighter, move, ref } = sidecar;
  withCapturePublication(outDir, backupDir => {
    const previousMeta = assertCaptureScope(outDir, { fighter, ref });
    const nextDir = path.join(backupDir, 'next');
    fs.renameSync(stagedDir, nextDir);
    const metadata = {
      schemaVersion: 1, fighter, ref,
      ...((requireFullCoverage || previousMeta?.requireFullCoverage === true) && { requireFullCoverage: true }),
      moves: { ...previousMeta?.moves, [move]: sidecar }
    };
    fs.writeFileSync(path.join(nextDir, CAPTURE_META), JSON.stringify(metadata, null, 2) + '\n');

    const onionPattern = new RegExp(`^${fighter}_${move}_onion_t\\d+\\.png$`);
    const staleOnions = fs.readdirSync(outDir, { withFileTypes: true })
      .filter(entry => entry.isFile() && onionPattern.test(entry.name) && !files.includes(entry.name))
      .map(entry => entry.name);
    const entries = [];
    for (const name of [...files, ...staleOnions, CAPTURE_META]) {
      const destination = path.join(outDir, name);
      const next = path.join(nextDir, name);
      const previous = regularFileInode(destination) !== null;
      const nextInode = regularFileInode(next);
      if (previous) fs.linkSync(destination, path.join(backupDir, name));
      if (nextInode !== null) syncPath(next);
      entries.push({ name, previous, nextInode });
    }
    const temporaryJournal = path.join(backupDir, 'transaction.tmp');
    const journalPath = path.join(backupDir, JOURNAL);
    fs.writeFileSync(temporaryJournal, JSON.stringify({ version: 1, fighter, move, entries }));
    syncPath(temporaryJournal);
    fs.renameSync(temporaryJournal, journalPath);

    try {
      syncPath(backupDir);
      syncPath(outDir);
      for (const { name, nextInode } of entries) {
        const target = path.join(outDir, name);
        if (nextInode === null) fs.unlinkSync(target);
        else fs.renameSync(path.join(nextDir, name), target);
      }
      syncPath(outDir);
      fs.unlinkSync(journalPath);
    } catch (error) {
      try {
        restorePublication(outDir, backupDir);
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError],
          `QC publication failed and rollback is incomplete. Backups retained at ${backupDir}: ${error.message}`);
      }
      throw error;
    }
  });
}

function selectOnionTicks(frames) {
  const dur = frames.length;
  if (dur <= 1) return [0];
  const moving = [];
  for (let t = 1; t <= dur - 2; t++) {
    const prev = frames[t - 1];
    const cur = frames[t];
    const next = frames[t + 1];
    if (cur.move !== prev.move || cur.move !== next.move) continue;
    const diffPrev = cur.candX !== prev.candX || cur.candPose !== prev.candPose;
    const diffNext = next.candX !== cur.candX || next.candPose !== cur.candPose;
    if (diffPrev && diffNext) moving.push(t);
  }
  const interior = [];
  if (moving.length > 0) {
    const count = Math.min(5, moving.length);
    for (let i = 0; i < count; i++) {
      const idx = count === 1
        ? Math.floor(moving.length / 2)
        : Math.round((i / (count - 1)) * (moving.length - 1));
      interior.push(moving[idx]);
    }
  } else if (dur >= 3) {
    interior.push(Math.floor(dur / 2));
  }
  return [...new Set([0, ...interior, dur - 1])].sort((a, b) => a - b);
}

const CYCLIC_WALK_MOVES = new Set(['walk_fwd', 'walk_back', 'walk', 'retreat']);

function stripPoseKey(frame) {
  if (!frame || !frame.candPose) return '';
  const parts = String(frame.candPose).split(':');
  return parts.length >= 2 ? `${parts[0]}:${parts[1]}` : String(frame.candPose);
}

function uniformStripTicks(dur) {
  if (dur <= 1) return [0];
  const k = Math.min(8, Math.max(4, dur));
  const ticks = [];
  for (let i = 0; i < k; i++) {
    ticks.push(Math.round((i / (k - 1)) * (dur - 1)));
  }
  return ticks;
}

function selectStripTicks(durOrFrames, opts = {}) {
  const frames = Array.isArray(durOrFrames) ? durOrFrames : (Array.isArray(opts?.frames) ? opts.frames : null);
  const dur = Array.isArray(durOrFrames) ? durOrFrames.length : durOrFrames;
  const move = opts?.move || frames?.[0]?.move || null;
  if (dur <= 1) return [0];
  if (CYCLIC_WALK_MOVES.has(move)) {
    if (frames && frames.length > 1) {
      const cyclePoses = [];
      const seen = new Set();
      let prevKey = null;
      for (let i = 0; i < frames.length; i++) {
        const key = stripPoseKey(frames[i]);
        if (!key || key === prevKey) continue;
        if (seen.has(key)) {
          if (cyclePoses.length >= 4) break;
        } else {
          seen.add(key);
          cyclePoses.push({ tick: Number.isInteger(frames[i].tick) ? frames[i].tick : i, key });
        }
        prevKey = key;
      }
      if (cyclePoses.length >= 4) {
        if (cyclePoses.length <= 8) return cyclePoses.map(p => p.tick);
        const ticks = [];
        for (let i = 0; i < 8; i++) {
          ticks.push(cyclePoses[Math.round((i / 7) * (cyclePoses.length - 1))].tick);
        }
        return ticks;
      }
    }
    if (Number.isFinite(opts?.strideTicks) && opts.strideTicks >= 4) {
      return uniformStripTicks(Math.min(dur, Math.round(opts.strideTicks)));
    }
  }
  return uniformStripTicks(dur);
}

async function runCapture(options = {}) {
  const signal = options.signal || null;
  signal?.throwIfAborted?.();
  checkFfmpeg();
  const rootDir = path.resolve(options.rootDir || REPO_ROOT);
  const roster = loadRoster(rootDir);
  const fighter = options.fighter;
  if (!roster.includes(fighter)) {
    throw Error(`Unknown fighter "${fighter}". Expected one of: ${roster.join(', ')}`);
  }
  const ref = options.ref || (fighter === 'rex' ? 'vip' : 'rex');
  if (!roster.includes(ref)) {
    throw Error(`Unknown reference fighter "${ref}". Expected one of: ${roster.join(', ')}`);
  }
  const moves = options.moves || DEFAULT_MOVES;
  validateMoves(moves);
  const requireFullCoverage = DEFAULT_MOVES.every(move => moves.includes(move));
  const outDir = path.resolve(options.outDir || path.join(rootDir, 'artifacts', 'qc', fighter));
  fs.mkdirSync(outDir, { recursive: true });
  discardAbandonedEncodings(outDir);
  if (publicationDirs(outDir).length) {
    withCapturePublication(outDir, () => assertCaptureScope(outDir, { fighter, ref }));
  } else {
    assertCaptureScope(outDir, { fighter, ref });
  }

  const { chromium } = loadPlaywright();
  const results = [];
  const captureMetaPath = path.join(outDir, 'capture_meta.json');
  let server = null;
  let browser = null;
  let context = null;
  let page = null;
  let activeEncoder = null;

  const onAbort = () => {
    try { activeEncoder?.abort(); } catch {}
    page?.close().catch(() => {});
    browser?.close().catch(() => {});
    server?.close().catch(() => {});
  };
  if (signal) signal.addEventListener('abort', onAbort, { once: true });

  try {
    signal?.throwIfAborted?.();
    server = await startStaticServer(rootDir);
    signal?.throwIfAborted?.();
    browser = await chromium.launch({
      headless: true,
      handleSIGINT: !signal,
      handleSIGTERM: !signal,
      args: [
        '--mute-audio',
        '--autoplay-policy=no-user-gesture-required',
        '--disable-renderer-backgrounding',
        '--disable-background-timer-throttling',
        '--disable-backgrounding-occluded-windows'
      ]
    });
    signal?.throwIfAborted?.();

    context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    page = await context.newPage();
    const errors = [];
    page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
    page.on('console', msg => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });

    for (let moveIdx = 0; moveIdx < moves.length; moveIdx++) {
      signal?.throwIfAborted?.();
      const move = moves[moveIdx];
      errors.length = 0;

      if (moveIdx === 0) {
        const params = new URLSearchParams({
          fighter,
          compare: ref,
          play: move,
          manual: '1'
        });
        if (options.draft) params.set('draft', '1');
        if (options.left) params.set('left', '1');
        if (options.wall === 'self') params.set('wall', 'self');
        else if (options.wall) params.set('wall', '1');

        const url = `http://127.0.0.1:${server.port}/test/animation.html?${params.toString()}`;
        await page.goto(url, { waitUntil: 'domcontentloaded' });
      } else {
        await page.evaluate((nextMove) => window.__ffQc.switchMove(nextMove), move);
      }

      const readyHandle = await page.waitForFunction(() => {
        const bodyText = document.body?.innerText || '';
        if (bodyText.startsWith('FAIL')) return { fail: bodyText };
        if (window.__ffQc && window.__ffQc.ready === true &&
          (!window.__ffQc.renderedFirstFrame || window.__ffQc.renderedFirstFrame())) {
          return { ok: true };
        }
        return false;
      }, null, { timeout: 45000 });
      const readyState = await readyHandle.jsonValue();
      await readyHandle.dispose();
      if (readyState && readyState.fail) {
        throw Error(readyState.fail);
      }
      if (errors.length) throw Error(`Browser errors loading ${move}: ${errors.join('; ')}`);

      const initialMeta = await page.evaluate(() => window.__ffQc.getMeta());
      const totalTicks = initialMeta.totalTicks;

      const stagedDir = fs.mkdtempSync(path.join(outDir, `.qc-encode-${process.pid}-`));
      try {
        const prefix = `${fighter}_${move}`;
        const mp41x = `${prefix}_1x.mp4`;
        const mp4025x = `${prefix}_025x.mp4`;
        const encoder = startMp41xEncoder(path.join(stagedDir, mp41x));
        activeEncoder = encoder;
        try {
          await writeCaptureFrames((start, count) => page.evaluate(async ({ start, count }) => {
            const qc = window.__ffQc;
            if (typeof qc.captureFrameBatch === 'function') return qc.captureFrameBatch(start, count);

            // A custom root can supply an older animation harness with the per-tick API.
            const frames = [];
            for (let tick = start; tick < start + count; tick++) {
              frames.push(await qc.stepAndCapturePngBase64(tick > 0));
            }
            return frames;
          }, { start, count }), encoder, totalTicks, signal);
          signal?.throwIfAborted?.();
          await encoder.finish();
        } catch (err) {
          await encoder.abort();
          throw err;
        } finally {
          activeEncoder = null;
        }
        signal?.throwIfAborted?.();
        await remuxMp4025x(path.join(stagedDir, mp41x), path.join(stagedDir, mp4025x), signal);

        const finalMeta = await page.evaluate(() => window.__ffQc.getMeta());
        const onionTicks = selectOnionTicks(finalMeta.frames);
        const onionFiles = [];
        for (const t of onionTicks) {
          signal?.throwIfAborted?.();
          const b64 = await page.evaluate((idx) => window.__ffQc.renderOnionSkinPngBase64(idx), t);
          const onionFile = `${prefix}_onion_t${String(t).padStart(3, '0')}.png`;
          fs.writeFileSync(path.join(stagedDir, onionFile), Buffer.from(b64, 'base64'));
          onionFiles.push(onionFile);
        }

        signal?.throwIfAborted?.();
        const stripTicks = selectStripTicks(finalMeta.frames.length, { move, frames: finalMeta.frames });
        const stripB64 = await page.evaluate((ticks) => window.__ffQc.renderStrideStripPngBase64(ticks), stripTicks);
        const stripFile = `${prefix}_strip.png`;
        fs.writeFileSync(path.join(stagedDir, stripFile), Buffer.from(stripB64, 'base64'));

        const reviewMedia = Object.fromEntries(Object.entries(REVIEW_MEDIA).map(([key, suffix]) => (
          [key, digest(fs.readFileSync(path.join(stagedDir, prefix + suffix)))]
        )));
        const sidecar = buildMoveSidecar(fighter, move, ref, finalMeta, onionTicks, reviewMedia);
        const metaFile = `${prefix}_meta.json`;
        fs.writeFileSync(path.join(stagedDir, metaFile), JSON.stringify(sidecar, null, 2) + '\n');

        if (errors.length) throw Error(`Browser errors during ${move}: ${errors.join('; ')}`);
        signal?.throwIfAborted?.();
        publishMoveEvidence(outDir, stagedDir, [mp41x, mp4025x, ...onionFiles, stripFile, metaFile], sidecar, requireFullCoverage);
        results.push({
          move,
          totalTicks: finalMeta.frames.length,
          mp41x: path.join(outDir, mp41x),
          mp4025x: path.join(outDir, mp4025x),
          onionFiles: onionFiles.map(file => path.join(outDir, file)),
          stripPath: path.join(outDir, stripFile),
          metaPath: path.join(outDir, metaFile)
        });
      } finally {
        removeCaptureWorkDir(stagedDir);
      }
    }
  } finally {
    if (signal) signal.removeEventListener('abort', onAbort);
    await activeEncoder?.abort();
    await page?.close().catch(() => {});
    await context?.close().catch(() => {});
    await browser?.close().catch(() => {});
    await server?.close().catch(() => {});
  }

  return { fighter, ref, outDir, captureMetaPath, noVideoGeneration: true, moves: results };
}

if (require.main === module) {
  (async () => {
    const cancel = new AbortController();
    const interrupt = signal => cancel.abort(Error(`Capture interrupted by ${signal}`));
    process.on('SIGINT', interrupt);
    process.on('SIGTERM', interrupt);
    try {
      const opts = parseCli(process.argv);
      const summary = await runCapture({ ...opts, signal: cancel.signal });
      console.log(JSON.stringify(summary, null, 2));
    } catch (err) {
      console.error('QC CAPTURE ERROR: ' + (cancel.signal.reason || err).message);
      process.exitCode = 1;
    } finally {
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', interrupt);
    }
  })();
}

module.exports = {
  ALLOWED_MOVES,
  DEFAULT_MOVES,
  SOLE_MASK_FORMAT,
  SOLE_MASK_MOVES,
  assertCapturePublished,
  assertCaptureScope,
  buildMoveSidecar,
  runCapture,
  parseCli,
  selectOnionTicks,
  selectStripTicks,
  remuxMp4025x,
  startStaticServer,
  startMp41xEncoder,
  writeCaptureFrames
};
