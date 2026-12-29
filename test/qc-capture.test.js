'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const { encodePng } = require('../tools/png.js');
const { remuxMp4025x, startMp41xEncoder, writeCaptureFrames } = require('../tools/qc/capture.js');

const WIDTH = 1280;
const HEIGHT = 720;
const BACKING_WIDTH = 1281;
const BACKING_HEIGHT = 721;

function motionFrame(x) {
  const rgba = Buffer.alloc(WIDTH * HEIGHT * 4);
  rgba.fill(Buffer.from([32, 32, 32, 255]));
  const opaque = Buffer.from([35, 150, 230, 255]);
  const translucent = Buffer.from([190, 47, 125, 127]);
  for (let y = 340; y < 430; y++) {
    const start = (y * WIDTH + x) * 4;
    rgba.fill(opaque, start, start + 20 * 4);
    rgba.fill(translucent, start + 20 * 4, start + 60 * 4);
  }
  rgba.fill(0, (HEIGHT - 1) * WIDTH * 4);
  return rgba;
}

function encodeBackingPng(rgba) {
  const backing = Buffer.alloc(BACKING_WIDTH * BACKING_HEIGHT * 4);
  backing.fill(Buffer.from([255, 230, 70, 255]));
  for (let y = 0; y < HEIGHT; y++) {
    rgba.copy(backing, y * BACKING_WIDTH * 4, y * WIDTH * 4, (y + 1) * WIDTH * 4);
  }
  return encodePng(BACKING_WIDTH, BACKING_HEIGHT, backing);
}

async function encodeClip(filename, writeFrames) {
  const encoder = startMp41xEncoder(filename);
  try {
    await writeFrames(encoder);
    await encoder.finish();
  } catch (err) {
    await encoder.abort();
    throw err;
  }
}

function runMediaTool(command, args, options = {}) {
  const result = spawnSync(command, args, { timeout: 30000, ...options });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr.toString());
  return result.stdout;
}

function readEncodedFrames(filename, frameCount, fps) {
  const metadata = JSON.parse(runMediaTool('ffprobe', [
    '-v', 'error', '-threads', '1', '-show_streams', '-show_frames', '-print_format', 'json', filename
  ]));
  assert.equal(metadata.streams.length, 1, 'expected silent video');
  const [stream] = metadata.streams;
  assert.equal(stream.codec_name, 'h264');
  assert.equal(stream.pix_fmt, 'yuv420p');
  assert.deepEqual([stream.width, stream.height], [WIDTH, HEIGHT]);
  assert.equal(stream.r_frame_rate, `${fps}/1`);
  assert.equal(metadata.frames.length, frameCount);
  const [numerator, denominator] = stream.time_base.split('/').map(Number);
  for (const [tick, { pts }] of metadata.frames.entries()) {
    assert.equal(pts * numerator * fps, tick * denominator, `presentation time of tick ${tick}`);
  }

  const frameBytes = WIDTH * HEIGHT * 3 / 2;
  const decoded = runMediaTool('ffmpeg', [
    '-v', 'error', '-threads', '1', '-i', filename,
    '-fps_mode', 'passthrough', '-threads', '1', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-'
  ], { maxBuffer: frameBytes * frameCount + 16384 });
  assert.equal(decoded.length, frameBytes * frameCount);
  return Array.from({ length: frameCount }, (_, tick) => decoded.subarray(tick * frameBytes, (tick + 1) * frameBytes));
}

test('batched QC capture preserves every frame and its 60/15 fps presentation timing', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-qc-frame-equivalence-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const reference = path.join(dir, 'reference.mp4');
  const regular = path.join(dir, 'regular.mp4');
  const slow = path.join(dir, 'slow.mp4');
  const hold = motionFrame(398);
  const singlePixel = Buffer.from(hold);
  singlePixel.set([255, 255, 255, 255], (211 * WIDTH + 417) * 4);
  const moved = motionFrame(638);
  const frames = [...Array(8).fill(hold), singlePixel, hold, moved, moved];
  const pngForFrame = new Map([hold, singlePixel, moved].map(frame => [frame, encodeBackingPng(frame)]));
  const pngs = frames.map(frame => pngForFrame.get(frame));
  const base64ForPng = new Map([...pngForFrame.values()].map(png => [png, png.toString('base64')]));
  const encodedPngs = pngs.map(png => base64ForPng.get(png));

  await encodeClip(reference, async encoder => {
    for (const png of pngs) await encoder.writeFrame(png);
  });
  await encodeClip(regular, encoder => writeCaptureFrames(
    async (start, count) => encodedPngs.slice(start, start + count), encoder, frames.length
  ));
  await remuxMp4025x(regular, slow);

  const expected = readEncodedFrames(reference, frames.length, 60);
  assert.ok(!expected[8].equals(expected[7]), 'reference must retain the one-pixel transient');
  assert.ok(!expected[10].equals(expected[9]), 'reference must retain the actor motion');
  for (const [file, fps] of [[regular, 60], [slow, 15]]) {
    const actual = readEncodedFrames(file, frames.length, fps);
    for (const [tick, bytes] of actual.entries()) {
      assert.ok(bytes.equals(expected[tick]), `${fps} fps tick ${tick} differs from the PNG reference`);
    }
  }
});

test('capture overlaps one batch with a blocked encoder and reports the encoder failure', { timeout: 5000 }, async () => {
  const writing = Promise.withResolvers();
  const blockedWrite = Promise.withResolvers();
  const lookahead = Promise.withResolvers();
  const requests = [];
  const writes = [];
  const captureBatch = async (start, count) => {
    requests.push([start, count]);
    if (start === 0) return Array(count).fill('AA==');
    return lookahead.promise;
  };
  const encoder = {
    writeFrame(frame) {
      writes.push([...frame]);
      writing.resolve();
      return blockedWrite.promise;
    }
  };
  const encoderError = Error('encoder disconnected');
  const rejection = assert.rejects(writeCaptureFrames(captureBatch, encoder, 24), err => err === encoderError);

  try {
    await writing.promise;
    assert.deepEqual(requests, [[0, 8], [8, 8]]);
    assert.deepEqual(writes, [[0]]);
  } finally {
    blockedWrite.reject(encoderError);
    if (requests.length > 1) lookahead.reject(Error('browser disconnected'));
    await rejection;
  }
});

test('an incomplete final capture batch is rejected before any of that batch reaches the encoder', async () => {
  const encoded = [];
  const captureBatch = async (start, count) => Array(count - (start > 0 ? 1 : 0)).fill('AA==');
  const encoder = { writeFrame(frame) { encoded.push([...frame]); } };

  await assert.rejects(writeCaptureFrames(captureBatch, encoder, 10), /Invalid QC frame batch at tick 8: expected 2 PNGs/);
  assert.deepEqual(encoded, Array.from({ length: 8 }, () => [0]));
});
