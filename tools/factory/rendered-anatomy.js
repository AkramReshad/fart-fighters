const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const { isDeepStrictEqual } = require('node:util');
const { digest, readMotionInputs } = require('../qc/motion-inputs.js');
const { generation, scriptDigest } = require('../fighter-atlas.js');
const { requireProfile } = require('./profiles.js');
const { renderDragon } = require('./dragon.js');

const WIDTH = 640;
const HEIGHT = 720;
const MOVES = ['guard', 'walk_fwd', 'walk_back', 'walk_stop', 'jump', 'jab', 'jab2', 'kick',
  'cp', 'sweep', 'jp', 'jk', 'specials'];
const FRAME_BYTES = WIDTH * HEIGHT * 3;
const round = n => Math.round(n * 1000) / 1000;
const point = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function requiresRenderedAnatomy(brief) {
  return requireProfile(brief).review.requireRenderedAnatomy === true;
}

function insidePolygon(x, y, bounds) {
  let sign = 0;
  for (const [index, a] of bounds.entries()) {
    const b = bounds[(index + 1) % bounds.length];
    const cross = Math.sign((x - a[0]) * (b[1] - a[1]) - (y - a[1]) * (b[0] - a[0]));
    if (cross && sign && cross !== sign) return false;
    sign ||= cross;
  }
  return true;
}

function patch({ data, info }, rect, density, canvas, center, bounds) {
  const [left, top, width, height, pivotX, pivotY] = rect;
  const minX = Math.min(...bounds.map(p => p[0])), maxX = Math.max(...bounds.map(p => p[0]));
  const minY = Math.min(...bounds.map(p => p[1])), maxY = Math.max(...bounds.map(p => p[1]));
  const samples = [];
  for (let row = 0; row < 10; row++) {
    const y = minY + (maxY - minY) * (row + .5) / 10;
    for (let column = 0; column < 10; column++) {
      const x = minX + (maxX - minX) * (column + .5) / 10;
      if (!insidePolygon(x, y, bounds)) continue;
      const ax = Math.floor((pivotX + (x - canvas.originX) * canvas.worldScale) * density);
      const ay = Math.floor((pivotY + (y - canvas.groundY) * canvas.worldScale) * density);
      const present = ax >= 0 && ay >= 0 && ax < width && ay < height;
      const i = ((top + ay) * info.width + left + ax) * 4;
      samples.push({
        dx: (x - center[0]) * canvas.worldScale, dy: (y - center[1]) * canvas.worldScale,
        r: data[i], g: data[i + 1], b: data[i + 2], alpha: present ? data[i + 3] : 0, row, column
      });
    }
  }
  return samples;
}

function scorePatch(rgb, width, height, samples, cx, cy, sx, sy) {
  let error = 0, inliers = 0, visible = 0, spread = 0;
  for (const { dx, dy, r, g, b, row, column } of samples) {
    const x = Math.round(cx + dx * sx), y = Math.round(cy + dy * sy);
    if (x < 0 || x >= width || y < 0 || y >= height) continue;
    visible++;
    const p = (y * width + x) * 3;
    const d = (Math.abs(rgb[p] - r) + Math.abs(rgb[p + 1] - g) + Math.abs(rgb[p + 2] - b)) / 3;
    error += Math.min(d, 81);
    if (d <= 36) {
      inliers++;
      spread |= 1 << ((row < 5 ? 0 : 2) + (column < 5 ? 0 : 1));
    }
  }
  return {
    score: (error + (samples.length - visible) * 81) / samples.length,
    confidence: inliers / samples.length, spread, visible
  };
}

function matchPatch(rgb, width, height, samples, x, y, sx, sy) {
  if (samples.length < 22) return null;
  let best = null;
  function tryMatch(tx, ty, scale) {
    const measured = scorePatch(rgb, width, height, samples, tx, ty, sx * scale, sy * scale);
    const rank = measured.score + Math.abs(1 - scale) * 2.5 + Math.hypot(tx - x, ty - y) * .13;
    if (!best || rank < best.rank) best = { ...measured, rank, x: tx, y: ty, scale };
  }
  tryMatch(x, y, 1);
  for (const scale of [.62, .76, .89, 1, 1.11, 1.24, 1.38]) {
    for (const dx of [-5, -2, 0, 2, 5]) {
      for (const dy of [-5, -2, 0, 2, 5]) tryMatch(x + dx, y + dy, scale);
    }
  }
  const coarse = best;
  for (const scale of [coarse.scale - .045, coarse.scale, coarse.scale + .045]) {
    for (const dx of [-1, 0, 1]) {
      for (const dy of [-1, 0, 1]) tryMatch(coarse.x + dx, coarse.y + dy, scale);
    }
  }
  return best;
}

function rectangle([x, y], left, top, right, bottom) {
  return [[x - left, y - top], [x + right, y - top], [x + right, y + bottom], [x - left, y + bottom]];
}

function loadAtlasMeta(source, fighter, atlas) {
  const context = { FF: {} };
  vm.runInNewContext(source, context, { filename: fighter + '-frames.js', timeout: 1000 });
  const frames = context.FF[fighter + 'Frames'];
  if (!Number.isFinite(frames?.density) || frames.density <= 0) throw Error('Missing built atlas density.');
  for (const [clip, rects] of Object.entries(frames)) {
    if (clip === 'density') continue;
    if (!Array.isArray(rects) || rects.some(rect => rect && (!Array.isArray(rect) || rect.length !== 6 ||
        !rect.every(Number.isFinite) || rect[0] < 0 || rect[1] < 0 || rect[2] < 1 || rect[3] < 1 ||
        rect[0] + rect[2] > atlas.info.width || rect[1] + rect[3] > atlas.info.height))) {
      throw Error(`Invalid packed atlas rectangle in ${clip}.`);
    }
  }
  return frames;
}

function vector(a, b) {
  return [a[0] - b[0], a[1] - b[1]];
}

function headReference(pose, variantId) {
  const geometry = {};
  const svg = renderDragon(pose, {}, { concept: { variantId }, geometry });
  return { svg, skull: geometry.head.skull, root: geometry.head.root };
}

function controllerVariant(source, fighter) {
  const marker = '\n})(';
  const start = source.lastIndexOf(marker);
  const payload = start < 0 ? null : /^(\{.*\})\);\s*$/s.exec(source.slice(start + marker.length));
  const data = payload && JSON.parse(payload[1]);
  if (data?.id !== fighter || !['concept-1', 'concept-2', 'concept-3'].includes(data.variant)) {
    throw Error('The built fighter controller lacks its selected reference rendering variant.');
  }
  return data.variant;
}

async function verifyPackedSkull(sharp, pose, variant, samples, worldScale) {
  const authored = pose.geometry.head.skull;
  const [ax, ay] = vector(authored[2], authored[0]);
  const [bx, by] = vector(authored[3], authored[1]);
  const determinant = ax * by - ay * bx;
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1) return false;
  const { svg, skull, root: center } = headReference(pose, variant);
  const [ux, uy] = vector(skull[2], skull[0]);
  const [vx, vy] = vector(skull[3], skull[1]);
  const positions = samples.map(({ dx, dy }) => {
    const a = (dx * by - dy * bx) / (determinant * worldScale);
    const b = (ax * dy - ay * dx) / (determinant * worldScale);
    return [Math.floor(center[0] + ux * a + vx * b), Math.floor(center[1] + uy * a + vy * b)];
  });
  const left = Math.min(...positions.map(p => p[0])) - 2;
  const top = Math.min(...positions.map(p => p[1])) - 2;
  const width = Math.max(...positions.map(p => p[0])) - left + 3;
  const height = Math.max(...positions.map(p => p[1])) - top + 3;
  if (width > 240 || height > 240 || !positions.length) return false;
  const crop = svg.replace(/^[^>]+>/, `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"
    viewBox="${left} ${top} ${width} ${height}">`);
  const reference = await sharp(Buffer.from(crop)).ensureAlpha().raw().toBuffer();
  let visible = 0, inliers = 0, error = 0;
  for (const [index, [x, y]] of positions.entries()) {
    const ix = x - left, iy = y - top;
    const origin = (iy * width + ix) * 4;
    if (reference[origin + 3] < 248) continue;
    visible++;
    const sample = samples[index];
    let best = 81;
    if (sample.alpha >= 248) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const offset = origin + (dy * width + dx) * 4;
          if (reference[offset + 3] < 248) continue;
          const delta = Math.abs(reference[offset] - sample.r) + Math.abs(reference[offset + 1] - sample.g) +
            Math.abs(reference[offset + 2] - sample.b);
          best = Math.min(best, delta / 3);
        }
      }
    }
    error += best;
    if (best <= 30) inliers++;
  }
  return visible >= 22 && inliers / visible >= .68 && error / visible <= 27;
}

async function posePatches(atlas, frames, rig, anchors, cel, cache, sharp, variant, location) {
  const key = /^([A-Za-z][A-Za-z0-9_-]*):(-?[1-9]\d*)$/.exec(cel);
  if (!key) throw Error(`Invalid rendered atlas cel ${cel}.`);
  const [, clip, n] = key;
  const number = Number(n);
  const index = Math.abs(number) - 1;
  const identity = clip + ':' + index;
  if (cache.has(identity)) return { ...cache.get(identity), facing: Math.sign(number) };
  const pose = rig.clips[clip]?.[index];
  const rect = frames[clip]?.[index];
  const head = pose?.geometry?.head?.root, hip = pose?.hip;
  const skull = pose?.geometry?.head?.skull;
  if (!pose || !rect || !point(head) || !point(hip) ||
      !Array.isArray(skull) || skull.length !== 4 || !skull.every(point)) {
    throw Error(`Missing packed anatomy landmarks for ${cel}.`);
  }
  const { originX, groundY, worldScale } = rig.canvas;
  for (const [name, landmark] of [['head', head], ['hip', hip]]) {
    const stored = anchors[clip]?.[index]?.[name];
    const projected = [(landmark[0] - originX) * worldScale, (groundY - landmark[1]) * worldScale];
    if (!point(stored) || distance(stored, projected) > .15) {
      throw Error(`The packed ${name} landmark disagrees with its source anchor in ${cel}.`);
    }
  }
  const headBounds = skull.map(p => [head[0] + .90 * (p[0] - head[0]), head[1] + .90 * (p[1] - head[1])]);
  const hipBounds = rectangle(hip, 33, 28, 33, 24);
  const headSamples = patch(atlas, rect, frames.density, rig.canvas, head, headBounds);
  if (!await verifyPackedSkull(sharp, pose, variant, headSamples, worldScale)) {
    throw Error(`Packed skull pixels disagree with the independent skull reference at ${location} (${cel}).`);
  }
  const data = {
    skullHeight: distance(skull[1], skull[3]) * worldScale,
    head, hip, headTemplate: headSamples.filter(sample => sample.alpha >= 248),
    hipTemplate: patch(atlas, rect, frames.density, rig.canvas, hip, hipBounds).filter(sample => sample.alpha >= 248)
  };
  cache.set(identity, data);
  return { ...data, facing: Math.sign(number) };
}

function measureFrame(rgb, frame, sidecar, pose, worldScale) {
  const panel = frame.panels?.candidate;
  const sx = panel?.xScale * (frame.bodyScaleX ?? 1) * pose.facing * (sidecar.facing === 'left' ? -1 : 1);
  const sy = frame.renderScaleY ?? panel?.yScale ?? 1;
  if (!point(frame.headCenter) || !Number.isFinite(sx) || Math.abs(sx) < .5 || !Number.isFinite(sy) || sy < .5) {
    return { tick: frame.tick, headScale: null, hipY: null, headConfidence: 0, hipConfidence: 0 };
  }
  const [x, y] = frame.headCenter;
  const hipX = x + (pose.hip[0] - pose.head[0]) * worldScale * sx;
  const hipY = y + (pose.hip[1] - pose.head[1]) * worldScale * sy;
  const head = matchPatch(rgb, WIDTH, HEIGHT, pose.headTemplate, x, y, sx, sy);
  const hip = matchPatch(rgb, WIDTH, HEIGHT, pose.hipTemplate, hipX, hipY, sx, sy);
  const accepted = match => match && match.confidence >= .57 && match.score <= 38 && match.spread === 15;
  return {
    tick: frame.tick,
    headScale: accepted(head) ? round(pose.skullHeight * head.scale * sy) : null,
    hipY: accepted(hip) ? round(hip.y) : null,
    headConfidence: round(head?.confidence ?? 0), hipConfidence: round(hip?.confidence ?? 0),
    headError: head ? round(head.score) : null, hipError: hip ? round(hip.score) : null
  };
}

async function videoFrames(bytes, count, consume, label) {
  const ffmpeg = spawn('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-threads', '1',
    '-i', 'pipe:0', '-map', '0:v:0', '-an', '-sn', '-filter_threads', '1',
    '-vf', 'crop=640:720:0:0', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1']);
  const errors = [];
  ffmpeg.stderr.on('data', chunk => errors.push(chunk));
  ffmpeg.stdin.on('error', () => {});
  const done = new Promise((resolve, reject) => {
    ffmpeg.once('error', reject);
    ffmpeg.once('close', resolve);
  });
  ffmpeg.stdin.end(bytes);
  let offset = 0, index = 0;
  const frame = Buffer.allocUnsafe(FRAME_BYTES);
  try {
    for await (const chunk of ffmpeg.stdout) {
      for (let start = 0; start < chunk.length;) {
        const length = Math.min(chunk.length - start, FRAME_BYTES - offset);
        chunk.copy(frame, offset, start, start + length);
        offset += length;
        start += length;
        if (offset === FRAME_BYTES) {
          if (index >= count) throw Error(`${label} contains more decoded frames than recorded ticks.`);
          consume(frame, index++);
          offset = 0;
        }
      }
    }
    if (await done !== 0) throw Error(`Could not decode ${label}: ${Buffer.concat(errors).toString().trim()}`);
    if (offset || index !== count) throw Error(`${label} decoded ${index} of ${count} recorded ticks.`);
  } catch (error) {
    ffmpeg.kill();
    await done.catch(() => {});
    throw error;
  }
}

async function measureRenderedAnatomy({ gameRoot, captureDir, fighter, moves = MOVES }) {
  if (typeof fighter !== 'string' || !/^[a-z][a-z0-9]*$/.test(fighter) || !moves.length ||
      moves.some(move => !MOVES.includes(move)) || new Set(moves).size !== moves.length) {
    throw Error('Rendered anatomy requires a fighter id and distinct canonical capture moves.');
  }
  const src = path.join(gameRoot, 'src');
  const art = path.join(gameRoot, 'art', fighter);
  const rigBytes = fs.readFileSync(path.join(art, 'rig-poses.json'));
  const anchorBytes = fs.readFileSync(path.join(art, 'anchors.json'));
  const rig = JSON.parse(rigBytes);
  const anchors = JSON.parse(anchorBytes);
  if (rig?.schemaVersion !== 1 || !rig.clips || !rig.canvas ||
      ![rig.canvas.originX, rig.canvas.groundY, rig.canvas.worldScale].every(Number.isFinite) || rig.canvas.worldScale <= 0 ||
      !anchors || typeof anchors !== 'object' || Array.isArray(anchors)) {
    throw Error('Invalid built anatomy rig geometry.');
  }
  const sharp = require('sharp');
  sharp.concurrency(1);
  const controllerSource = fs.readFileSync(path.join(src, fighter + '.js'), 'utf8');
  const variant = controllerVariant(controllerSource, fighter);
  const atlasBytes = fs.readFileSync(path.join(src, fighter + '.webp'));
  const atlasSource = fs.readFileSync(path.join(src, fighter + '-frames.js'), 'utf8');
  const atlasGeneration = generation(atlasBytes, atlasSource.slice(atlasSource.indexOf('\n') + 1));
  const controllerSha256 = scriptDigest(controllerSource);
  const atlas = await sharp(atlasBytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const frames = loadAtlasMeta(atlasSource, fighter, atlas);
  const cache = new Map();
  const motionCache = new Map();
  const report = { schemaVersion: 1, fighter, rigSha256: digest(rigBytes), anchorsSha256: digest(anchorBytes), moves: {} };
  for (const move of moves) {
    const prefix = path.join(captureDir, fighter + '_' + move);
    const sidecarBytes = fs.readFileSync(prefix + '_meta.json');
    const sidecar = JSON.parse(sidecarBytes);
    const video = fs.readFileSync(prefix + '_1x.mp4');
    const videoSha256 = digest(video);
    if (!motionCache.has(sidecar.ref)) motionCache.set(sidecar.ref, readMotionInputs(gameRoot, fighter, sidecar.ref));
    const motion = motionCache.get(sidecar.ref);
    if (sidecar.fighter !== fighter || sidecar.move !== move || sidecar.captureMode !== 'built' ||
        !['left', 'right'].includes(sidecar.facing) || !motion ||
        !isDeepStrictEqual(sidecar.motionInputs, motion) || motion.candidate.atlasGeneration !== atlasGeneration ||
        motion.candidate.controllerSha256 !== controllerSha256 ||
        sidecar.reviewMedia?.videoSha256 !== videoSha256 || !Array.isArray(sidecar.ticks) ||
        !sidecar.ticks.length || sidecar.ticks.some((tick, i) => tick.tick !== i)) {
      throw Error(`The ${move} video and sidecar do not match the built motion inputs.`);
    }
    const poses = new Map();
    for (const frame of sidecar.ticks) {
      if (!poses.has(frame.cel)) {
        const pose = await posePatches(atlas, frames, rig, anchors, frame.cel, cache, sharp, variant, `${move} tick ${frame.tick}`);
        poses.set(frame.cel, pose);
      }
    }
    const ticks = [];
    await videoFrames(video, sidecar.ticks.length, (rgb, index) => {
      const frame = sidecar.ticks[index];
      const pose = poses.get(frame.cel);
      ticks.push(measureFrame(rgb, frame, sidecar, pose, rig.canvas.worldScale));
    }, move);
    report.moves[move] = { videoSha256, sidecarSha256: digest(sidecarBytes), atlasGeneration: motion.candidate.atlasGeneration, ticks };
  }
  return report;
}

if (require.main === module) {
  const [gameRoot, captureDir, fighter, moves, ...excess] = process.argv.slice(2);
  if (!gameRoot || !captureDir || !fighter || excess.length) {
    console.error('Usage: rendered-anatomy.js GAME_ROOT CAPTURE_DIR FIGHTER [MOVES]');
    process.exitCode = 1;
  } else {
    measureRenderedAnatomy({ gameRoot, captureDir, fighter, moves: moves?.split(',') })
      .then(report => process.stdout.write(JSON.stringify(report) + '\n'))
      .catch(error => { console.error(error.message); process.exitCode = 1; });
  }
}

module.exports = { matchPatch, measureRenderedAnatomy, requiresRenderedAnatomy };
