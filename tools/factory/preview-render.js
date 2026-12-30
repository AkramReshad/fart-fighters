const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync, spawn } = require('node:child_process');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { compileFighterMeta } = require('../compile-meta.js');

const FPS = 60;
const LANE = 648;
const GAP = 12;
const EDGE = 18;
const HEIGHT = 610;
const STAGE_TOP = 124;
const STAGE_HEIGHT = 450;
const STAGE_CROP_X = 86;
const STAGE_CROP_Y = 224;
const GROUND = STAGE_TOP + 612 - STAGE_CROP_Y;
const MOVES = ['guard', 'walk', 'jab'];
const COLORS = [[255, 196, 116], [102, 229, 243], [250, 146, 205]];
const INK = [237, 246, 251];
const MUTED = [156, 178, 198];

const FFMPEG_ARGS = [
  '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
  '-cpucount', '1', '-filter_threads', '1', '-threads', '1'
];

function ffmpeg(args, input) {
  try {
    return execFileSync('ffmpeg', [...FFMPEG_ARGS, ...args], {
      input, maxBuffer: 32 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe']
    });
  } catch (error) {
    throw Error(`Preview encoding failed: ${error.stderr?.toString().trim() || error.message}`, { cause: error });
  }
}

async function encodeVideo(args, frames, signal) {
  const encoder = spawn('ffmpeg', [...FFMPEG_ARGS, ...args], { stdio: ['pipe', 'ignore', 'pipe'], signal });
  let stderr = '';
  encoder.stderr.setEncoding('utf8');
  encoder.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-8192); });
  const exited = new Promise((resolve, reject) => {
    let processError;
    encoder.once('error', error => { processError = error; });
    encoder.once('close', (code, exitSignal) => {
      if (processError) reject(processError);
      else if (code === 0) resolve();
      else reject(Error(stderr.trim() || `ffmpeg exited with ${exitSignal ?? code}`));
    });
  });
  const streamed = pipeline(Readable.from(frames), encoder.stdin).catch(error => {
    if (error.code !== 'EPIPE' && error.code !== 'ERR_STREAM_PREMATURE_CLOSE') encoder.kill();
    throw error;
  });
  const [output, input] = await Promise.allSettled([exited, streamed]);
  signal.throwIfAborted();
  const error = input.status === 'rejected' && !['EPIPE', 'ERR_STREAM_PREMATURE_CLOSE'].includes(input.reason.code)
    ? input.reason : output.reason ?? input.reason;
  if (error) throw Error(`Preview encoding failed: ${error.message}`, { cause: error });
}

function decode(file, filter, format) {
  return ffmpeg(['-i', file, '-vf', filter, '-frames:v', '1',
    '-pix_fmt', format, '-c:v', 'rawvideo', '-threads', '1', '-f', 'rawvideo', 'pipe:1']);
}

function fill(frame, width, x, y, w, h, color) {
  const row = Buffer.alloc(w * 3, Buffer.from(color));
  for (let i = 0; i < h; i++) row.copy(frame, ((y + i) * width + x) * 3);
}

function gameFont(repoRoot, width) {
  const window = { FF: {} };
  const document = {
    createElement() {
      const pixels = new Map();
      const ctx = {
        set fillStyle(value) { this.paint = value.split(',').map(Number); },
        fillRect(x, y) { pixels.set(y * this.width + x, this.paint); }
      };
      return { pixels, getContext() { ctx.width = this.width; return ctx; } };
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(repoRoot, 'src/font.js'), 'utf8'), { window, document });
  return function text(frame, label, x, y, color, style = 'big', scale = 1, align = 'left') {
    const target = {
      drawImage(atlas, sx, sy, sw, sh, dx, dy, dw) {
        const unit = dw / sw;
        for (let row = 0; row < sh; row++) {
          for (let col = 0; col < sw; col++) {
            const paint = atlas.pixels.get((sy + row) * atlas.width + sx + col);
            if (paint) fill(frame, width, dx + col * unit, dy + row * unit, unit, unit, paint);
          }
        }
      }
    };
    window.FF.font.draw(target, label, x, y, scale, color.join(','), '', align, style);
  };
}

function baseFrame(repoRoot, candidates, text, layout) {
  const { width, height, lane, cropY, stageHeight } = layout;
  const cropX = Math.min(STAGE_CROP_X, 1280 - lane);
  const frame = Buffer.alloc(width * height * 3, Buffer.from([9, 13, 22]));
  const stage = decode(path.join(repoRoot, 'tools/factory/preview-stage.png'),
    `crop=${lane}:${stageHeight}:${cropX}:${cropY}`, 'rgb24');
  text(frame, 'FIGHTER MOTION STUDIES', EDGE, 44, INK);
  text(frame, 'BEAN STREET / 60 FPS', width - EDGE, 44, MUTED, 'mini', 1, 'right');
  fill(frame, width, EDGE, 61, width - 2 * EDGE, 1, [39, 52, 67]);
  candidates.forEach(({ id, name }, index) => {
    const x = laneX(index, lane);
    fill(frame, width, x, 76, lane, 48, [23, 32, 45]);
    fill(frame, width, x, 76, 3, 48, COLORS[index]);
    text(frame, id, x + 18, 111, COLORS[index]);
    text(frame, (name || `DESIGN ${id}`).slice(0, 24), x + 59, 108, INK, 'mini');
    for (let row = 0; row < stageHeight; row++) {
      stage.copy(frame, ((STAGE_TOP + row) * width + x) * 3, row * lane * 3, (row + 1) * lane * 3);
    }
  });
  return frame;
}

function laneX(index, lane) {
  return EDGE + index * (lane + GAP);
}

function prepareMove({ data, frames }, compiled) {
  const sprites = new Map(data.poses.map((pose, index) => {
    const factor = pose.scale;
    const width = Math.round(pose.width * factor);
    const height = Math.round(pose.height * factor);
    const pixels = decode(frames[index], `scale=${width}:${height}:flags=lanczos`, 'rgba');
    return [pose.id, { pose, factor, pixels, width, height }];
  }));
  const exposures = compiled.timeline.flatMap(segment =>
    Array.from({ length: segment.duration }, () => ({ ...segment, ...sprites.get(segment.pose) })));
  return { data, exposures, sprites, timeline: compiled.timeline };
}

function posesAt(moves, move, tick, offset, walkSpeed) {
  const { data, exposures, sprites, timeline } = moves[move];
  if (move !== 'walk') {
    const elapsed = move === 'guard' ? tick % exposures.length : Math.min(tick, exposures.length - 1);
    const sprite = exposures[elapsed];
    return { sprite, distance: offset + (move === 'jab' ? sprite.dx : 0) };
  }
  const traveled = (tick + 1) * walkSpeed;
  const cycle = Math.floor(traveled / data.strideLength);
  const phase = traveled % data.strideLength;
  const entry = timeline.findLast(exposure => phase >= exposure.atDistance) ?? timeline[0];
  const sprite = { ...entry, ...sprites.get(entry.pose) };
  // The runtime's root translation adds regDist - phase to the traveled distance.
  return { sprite, distance: cycle * data.strideLength + entry.regDist - offset };
}

function visibleIntervals(ticks, sample) {
  const exposures = [];
  for (let tick = 0; tick < ticks; tick++) {
    const { sprite } = sample(tick);
    const previous = exposures.at(-1);
    if (previous?.pose === sprite.pose.id && previous.phase === sprite.phase) previous.duration++;
    else exposures.push({ pose: sprite.pose.id, tick, duration: 1, phase: sprite.phase });
  }
  return exposures;
}

function shadow(frame, x, y, x0, layout) {
  const { width, lane } = layout;
  const center = Math.round(x);
  const radius = 75;
  for (let row = -14; row <= 14; row++) {
    const extent = Math.floor(radius * Math.sqrt(1 - (row / 15) ** 2));
    const left = Math.max(x0, center - extent);
    const right = Math.min(x0 + lane - 1, center + extent);
    for (let col = left; col <= right; col++) {
      const dest = ((y + row) * width + col) * 3;
      for (let ch = 0; ch < 3; ch++) frame[dest + ch] = Math.round(frame[dest + ch] * 0.55);
    }
  }
}

function blend(frame, sprite, x, y, facing, x0, layout) {
  const { pixels, width, height, pose, factor } = sprite;
  const front = Math.round(x);
  const top = Math.round(y - (pose.lift ?? 0) - pose.pivot.y * factor);
  const left = Math.round(front - (facing === 1 ? pose.pivot.x * factor : width - pose.pivot.x * factor));
  if (left < x0 || left + width > x0 + layout.lane || top < STAGE_TOP || top + height > STAGE_TOP + layout.stageHeight) {
    throw Error(`Preview cel ${pose.id} exceeds its game-scale stage panel.`);
  }
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const source = (row * width + (facing === 1 ? col : width - 1 - col)) * 4;
      const alpha = pixels[source + 3] / 255;
      if (!alpha) continue;
      const dest = ((top + row) * layout.width + left + col) * 3;
      for (let ch = 0; ch < 3; ch++) frame[dest + ch] = Math.round(
        pixels[source + ch] * alpha + frame[dest + ch] * (1 - alpha));
    }
  }
}

async function renderPreviewComparison({ repoRoot, outputDir, candidates, walkSpeed }) {
  if (!Number.isFinite(walkSpeed) || walkSpeed <= 0) throw Error('Preview walk speed must be positive.');
  const names = candidates.map(({ id, name }) => ({ id, name }));
  if (names.map(({ id }) => id).join('') !== 'ABC') throw Error('Expected preview candidates A, B and C in order.');
  const prepared = candidates.map(({ moves }) => {
    const source = new Map(MOVES.map(move => [move, {
      moveMeta: moves[move].data, clip: moves[move].data.clip
    }]));
    const compiled = compileFighterMeta(moves.guard.data.fighter, null, source).moves;
    return Object.fromEntries(MOVES.map(move => [move, prepareMove(moves[move], compiled[move])]));
  });
  const walkCycles = 2;
  const walkLengths = prepared.map(moves => Math.ceil(moves.walk.data.strideLength * walkCycles / walkSpeed));
  const walkTicks = Math.max(...walkLengths);
  const jabTicks = Math.max(...prepared.map(moves => moves.jab.exposures.length));
  const contact = prepared[0].jab.exposures.findIndex(pose => pose.phase === 'contact');
  const phases = [
    { action: 'Guard', ticks: 60 }, { action: 'Advance', ticks: walkTicks },
    { action: 'Jab', ticks: jabTicks }, { action: 'Return to guard', ticks: 48 }
  ];
  function sample(moves, index, action, tick) {
    const stride = moves.walk.data.strideLength * walkCycles / 2;
    let move = 'guard';
    if (action === 'Jab') move = 'jab';
    if (action === 'Advance' && tick < walkLengths[index]) move = 'walk';
    const offset = action === 'Guard' ? -stride
      : action === 'Advance' && move === 'walk' ? stride
        : walkLengths[index] * walkSpeed - stride;
    return posesAt(moves, move, tick, offset, walkSpeed);
  }
  const playback = Object.fromEntries(candidates.map(({ id }, index) => [id, Object.fromEntries(
    phases.slice(0, 3).map(({ action, ticks }, phaseIndex) => [MOVES[phaseIndex],
      visibleIntervals(ticks, tick => sample(prepared[index], index, action, tick))])
  )]));
  let top = GROUND - STAGE_TOP;
  let bottom = STAGE_TOP + STAGE_HEIGHT - GROUND;
  let halfLane = LANE / 2;
  for (const { action, ticks } of phases) {
    for (let tick = 0; tick < ticks; tick++) {
      prepared.forEach((moves, index) => {
        const { sprite, distance } = sample(moves, index, action, tick);
        const { pose, factor } = sprite;
        const up = pose.pivot.y * factor + (pose.lift ?? 0);
        const left = distance - pose.pivot.x * factor;
        top = Math.max(top, Math.ceil(up));
        bottom = Math.max(bottom, Math.ceil(sprite.height - up));
        halfLane = Math.max(halfLane, Math.ceil(Math.max(Math.abs(left), Math.abs(left + sprite.width))) + 4);
      });
    }
  }
  const cropY = 612 - top;
  const lane = 2 * halfLane;
  if (cropY < 0 || 612 + bottom > 720 || lane > 1280) {
    throw Error('Preview poses exceed the full game stage at their registered scale.');
  }
  const stageHeight = top + bottom;
  const stageGrowth = stageHeight - STAGE_HEIGHT;
  const layout = {
    lane, cropY, stageHeight, ground: STAGE_TOP + top,
    width: 3 * lane + 2 * GAP + 2 * EDGE, height: HEIGHT + stageGrowth + stageGrowth % 2
  };
  const { width, height, ground } = layout;
  const text = gameFont(repoRoot, width);
  const background = baseFrame(repoRoot, names, text, layout);
  fs.mkdirSync(outputDir, { recursive: true });
  let temp;
  const clip = path.resolve(outputDir, 'comparison.mp4');
  const poster = path.resolve(outputDir, 'comparison.png');
  const metadata = path.resolve(outputDir, 'comparison.json');
  const chapters = [];
  let totalTicks = 0;
  let posterFrame;
  function* renderFrames() {
    for (const facing of [1, -1]) {
      const direction = facing === 1 ? 'right' : 'left';
      for (const { action, ticks } of phases) {
        const chapterStart = totalTicks;
        const plate = Buffer.from(background);
        text(plate, action, EDGE, height - 12, INK, 'mini');
        text(plate, `FACING ${direction}`, width - EDGE, height - 12, MUTED, 'mini', 1, 'right');
        for (let tick = 0; tick < ticks; tick++) {
          const frame = Buffer.from(plate);
          prepared.forEach((moves, index) => {
            const x = laneX(index, lane);
            const { sprite, distance } = sample(moves, index, action, tick);
            const center = x + lane / 2 + facing * distance;
            shadow(frame, center, ground + 6, x, layout);
            blend(frame, sprite, center, ground, facing, x, layout);
          });
          if (facing === 1 && action === 'Jab' && tick === Math.max(0, contact)) posterFrame = Buffer.from(frame);
          totalTicks++;
          yield frame;
        }
        chapters.push({ action, facing: direction, startTick: chapterStart, endTick: totalTicks });
      }
    }
  }
  const cancel = new AbortController();
  const interrupt = signal => cancel.abort(Error(`Preview interrupted by ${signal}`));
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  try {
    temp = fs.mkdtempSync(path.join(outputDir, '.preview-render-'));
    const rawArgs = ['-f', 'rawvideo', '-pixel_format', 'rgb24', '-video_size', `${width}x${height}`, '-framerate', String(FPS)];
    await encodeVideo([...rawArgs, '-i', 'pipe:0', '-an', '-c:v', 'libx264', '-threads', '1', '-preset', 'fast',
      '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(temp, 'comparison.mp4')], renderFrames(), cancel.signal);
    ffmpeg([...rawArgs, '-i', 'pipe:0', '-frames:v', '1', '-threads', '1', '-update', '1',
      path.join(temp, 'comparison.png')], posterFrame);
    fs.writeFileSync(path.join(temp, 'comparison.json'), JSON.stringify({
      schemaVersion: 1, width, height, fps: FPS,
      stage: 'Bean Street, 2 A.M.', stageSource: 'src/stages.js', stageTick: 0, candidates: names, totalTicks, chapters, playback
    }, null, 2) + '\n');
    for (const output of [clip, poster, metadata]) fs.renameSync(path.join(temp, path.basename(output)), output);
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
    if (temp) fs.rmSync(temp, { recursive: true, force: true });
  }
  return { clip, poster, metadata, playback };
}

module.exports = { renderPreviewComparison };
