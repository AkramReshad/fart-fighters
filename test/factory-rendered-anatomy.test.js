const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const sharp = createRequire(require.resolve('../tools/factory/package.json'))('sharp');
const { createAtlas, poseToSpec } = require('../tools/atlas-packer.js');
const { publish, SHARED_MOTION } = require('../tools/fighter-atlas.js');
const { renderDragon } = require('../tools/factory/dragon.js');
const { poseFor, VIEW } = require('../tools/factory/poses.js');
const { buildMoveSidecar, startMp41xEncoder } = require('../tools/qc/capture.js');
const { digest, readMotionInputs } = require('../tools/qc/motion-inputs.js');
const { ALPHA_CUTOFF, trimPng } = require('../tools/webp-sheet.js');

const ROOT = path.resolve(__dirname, '..');
const FIGHTER = 'riverkin';
const VARIANT = 'concept-3';
const WORLD_SCALE = 0.70;
const FRAME_COUNT = 14;
const DEFECT_TICK = 8;
const ROOT_X = 320;
const ROOT_Y = 612;
const HIP_DROP = 68;
const HEAD_SCALE = 0.42;

function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value));
}

function project([x, y]) {
  return [(x - VIEW.originX) * WORLD_SCALE, (VIEW.groundY - y) * WORLD_SCALE];
}

async function drawGuard(tick, defect, poseTick = tick) {
  const pose = poseFor('guard', 0, { tick: poseTick, variant: VARIANT });
  if (defect === 'hip') {
    pose.hip[1] += HIP_DROP;
    pose.waist[1] += HIP_DROP / 2;
    for (const leg of [pose.nearLeg, pose.farLeg]) leg.hip[1] += HIP_DROP;
  }
  const geometry = {};
  let svg = renderDragon(pose, {}, { concept: { variantId: VARIANT }, geometry });
  if (defect === 'head' || defect === 'head-pixels') {
    const translate = `translate(${pose.head.join(' ')}) rotate(`;
    assert.ok(svg.includes(translate), 'the fixture must resize the head layer');
    svg = svg.replace(translate, `translate(${pose.head.join(' ')}) scale(${HEAD_SCALE}) rotate(`);
  }
  if (defect === 'head') {
    geometry.head.skull = geometry.head.skull.map(point => point.map((coordinate, axis) =>
      pose.head[axis] + (coordinate - pose.head[axis]) * HEAD_SCALE));
  }
  const pixels = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer();
  return { image: { pixels, w: VIEW.width, h: VIEW.height, alphaCutoff: ALPHA_CUTOFF },
    pose: { ...pose, geometry, tick } };
}

async function buildFixture(t) {
  sharp.concurrency(1);
  const gameRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-rendered-anatomy-'));
  t.after(() => fs.rmSync(gameRoot, { recursive: true, force: true }));
  const src = path.join(gameRoot, 'src');
  const artDir = path.join(gameRoot, 'art', FIGHTER);
  fs.mkdirSync(src);
  fs.mkdirSync(artDir, { recursive: true });
  for (const file of SHARED_MOTION) fs.copyFileSync(path.join(ROOT, 'src', file), path.join(src, file));
  const controller = `(function (data) {\n})(${JSON.stringify({ id: FIGHTER, variant: VARIANT })});\n`;
  fs.writeFileSync(path.join(src, `${FIGHTER}.js`), controller);

  const atlas = createAtlas(1);
  const poses = [];
  const rects = [];
  for (const drawing of [[0], [4], [8, 'head'], [9, 'hip'], [10, 'head-pixels', 0]]) {
    const { image, pose } = await drawGuard(...drawing);
    const cell = trimPng(image, `${FIGHTER} fixture drawing ${pose.tick}`);
    const spec = poseToSpec(cell, { pivot: { x: VIEW.originX, y: VIEW.groundY }, scale: WORLD_SCALE }, {}, null);
    poses.push(pose);
    rects.push(atlas.add(image, cell, spec));
  }
  const { webp } = atlas.encodeWithLayout();
  publish(src, FIGHTER, webp, `FF.${FIGHTER}Frames = ${JSON.stringify({ density: 1, guard: rects })};\n`);
  writeJson(path.join(artDir, 'rig-poses.json'), {
    schemaVersion: 1, canvas: { ...VIEW, worldScale: WORLD_SCALE }, clips: { guard: poses }
  });
  writeJson(path.join(artDir, 'anchors.json'), {
    guard: poses.map(pose => ({ head: project(pose.head), hip: project(pose.hip) }))
  });

  const frames = [];
  for (const [x, y, width, height, pivotX, pivotY] of rects) {
    const actor = await sharp(webp).extract({ left: x, top: y, width, height }).png().toBuffer();
    frames.push(await sharp({ create: {
      width: 1280, height: 720, channels: 3, background: { r: 28, g: 24, b: 40 }
    } }).composite([{
      input: actor, left: Math.round(ROOT_X - pivotX), top: Math.round(ROOT_Y - pivotY)
    }]).png().toBuffer());
  }
  return { gameRoot, poses, frames };
}

async function captureGuard({ gameRoot, frames, poses }, name, drawingAtDefect) {
  const dir = path.join(gameRoot, name);
  fs.mkdirSync(dir);
  const clip = path.join(dir, `${FIGHTER}_guard_1x.mp4`);
  const sidecarPath = path.join(dir, `${FIGHTER}_guard_meta.json`);
  const motionInputs = readMotionInputs(gameRoot, FIGHTER, FIGHTER);
  const ticks = Array.from({ length: FRAME_COUNT }, (_, tick) => {
    const drawing = tick === DEFECT_TICK && drawingAtDefect !== undefined ? drawingAtDefect
      : Number(tick >= 4 && tick < DEFECT_TICK);
    const [x, y] = project(poses[drawing].head);
    return {
      tick, drawing, moveTick: tick, poseMove: 'guard', poseId: `guard_0${drawing + 1}`,
      candPose: `guard:${drawing + 1}`, grounded: true, rootY: ROOT_Y,
      headCenter: [ROOT_X + x, ROOT_Y - y], panels: { candidate: { xScale: 1, xOffset: 0 } }
    };
  });
  const encoder = startMp41xEncoder(clip);
  try {
    for (const tick of ticks) await encoder.writeFrame(frames[tick.drawing]);
    await encoder.finish();
  } catch (error) {
    await encoder.abort();
    throw error;
  }

  const sidecar = buildMoveSidecar(FIGHTER, 'guard', FIGHTER, {
    fighter: FIGHTER, slot: 'guard', ref: FIGHTER, frames: ticks, motionInputs,
    atlasGeneration: motionInputs.candidate.atlasGeneration, captureMode: 'built', facing: 'right', wall: null,
    modelContinuity: { schemaVersion: 1, fighter: FIGHTER, checks: 2,
      metrics: { exposures: 3, guardEdges: 2 }, failures: [] }
  }, [], { videoSha256: digest(fs.readFileSync(clip)) });
  writeJson(sidecarPath, sidecar);
  return { clip, sidecarPath, sidecar };
}

function analyze(gameRoot, clip, { noisy = false, verified = true } = {}) {
  const out = path.join(path.dirname(clip), verified ? 'verified.json' : 'human.json');
  const source = `
import sys
import numpy as np
import pose_telemetry as telemetry

noisy = ${noisy ? 'True' : 'False'}

class Detector:
    tick = 0

    def det_model(self, _image):
        return np.array([[230, 318, 410, 616]])

    def pose_model(self, _image, bboxes):
        bad = noisy and self.tick == ${DEFECT_TICK}
        self.tick += 1
        points = np.zeros((1, 17, 2), dtype=float)
        spread = .05 if bad else 1
        head_y = 360 if noisy else 403
        points[0, :5] = [[330 + spread * offset, head_y] for offset in (-25, -10, 0, 10, 25)]
        points[0, 5:7] = [[309, 448], [346, 448]]
        hip_y = 445 if bad else 505
        points[0, 11:13] = [[300, hip_y], [340, hip_y]]
        points[0, 15:17] = [[290, 611], [357, 611]]
        return points, np.full((1, 17), .9)

telemetry.create_pose_model = lambda *_args, **_kwargs: Detector()
raise SystemExit(telemetry.main(sys.argv[1:]))
`;
  const args = ['--input', clip, '--out', out, '--side', 'left', '--no-cache', '--strict-visual'];
  if (verified) args.push('--verified-rig-root', gameRoot, '--verified-rig-fighter', FIGHTER);
  const run = spawnSync('uv', ['run', '--no-project', '--python', '3.12',
    '--with', 'rtmlib', '--with', 'onnxruntime', '--with', 'numpy', 'python3', '-B', '-c', source, ...args],
  { cwd: path.join(ROOT, 'tools', 'qc'), encoding: 'utf8', timeout: 30_000 });
  assert.ifError(run.error);
  return { status: run.status, stderr: run.stderr,
    report: fs.existsSync(out) ? JSON.parse(fs.readFileSync(out)) : null };
}

test('factory anatomy verifies an encoded dragon against its built atlas', async t => {
  const fixture = await buildFixture(t);
  const { gameRoot } = fixture;

  await t.test('stable skull and hips pass while retaining conflicting human estimates', async () => {
    const { clip, sidecarPath } = await captureGuard(fixture, 'stable');
    const ordinary = analyze(gameRoot, clip, { noisy: true, verified: false });
    assert.equal(ordinary.status, 2, ordinary.stderr);
    assert.ok(ordinary.report, ordinary.stderr);
    assert.equal(ordinary.report.assertions.hip_y_smooth_pass, false);
    assert.equal(ordinary.report.assertions.head_scale_stable_pass, false);

    const { status, report, stderr } = analyze(gameRoot, clip, { noisy: true });
    assert.equal(status, 0, report ? JSON.stringify(report.flaggedTicks) : stderr);
    assert.equal(report.rigMeasurements.headSamples, FRAME_COUNT);
    assert.equal(report.rigMeasurements.hipSamples, FRAME_COUNT);
    assert.equal(report.rigMeasurements.videoSha256, digest(fs.readFileSync(clip)));
    assert.equal(report.rigMeasurements.sidecarSha256, digest(fs.readFileSync(sidecarPath)));
    assert.ok(report.metrics.head_scale_human_estimate_ratio >= 20);
    assert.ok(report.metrics.hip_y_human_estimate_max_d1 > 0.19);
    assert.ok(report.metrics.head_scale_ratio < 1.12);
    assert.ok(report.metrics.hip_y_max_d1 < 0.03);
  });

  await t.test('a one-tick skull resize fails with an otherwise stable human estimate', async () => {
    const { clip } = await captureGuard(fixture, 'head-resize', 2);
    const { status, report, stderr } = analyze(gameRoot, clip);
    assert.equal(status, 2, stderr);
    assert.ok(report, stderr);
    assert.equal(report.assertions.head_scale_stable_pass, false);
    assert.equal(report.assertions.hip_y_smooth_pass, true);
    assert.equal(report.metrics.head_scale_human_estimate_ratio, 1);
    assert.ok(report.metrics.head_scale_ratio > 2);
    assert.deepEqual(report.flaggedTicks.filter(flag => flag.issue.startsWith('Head scale instability'))
      .map(flag => flag.videoTick), [DEFECT_TICK]);
  });

  await t.test('a one-tick pixel-only skull shrink invalidates the packed anatomy evidence', async () => {
    const pixelResizeDrawing = 4;
    assert.deepEqual(fixture.poses[pixelResizeDrawing].geometry.head, fixture.poses[0].geometry.head);
    const { clip } = await captureGuard(fixture, 'head-pixel-resize', pixelResizeDrawing);
    const { status, report, stderr } = analyze(gameRoot, clip);
    assert.equal(status, 1, report ? JSON.stringify(report.flaggedTicks) : stderr);
    assert.equal(report, null);
    assert.match(stderr, /packed skull pixels disagree .* guard tick 8 \(guard:5\)/i);
  });

  await t.test('a one-tick pelvis jump fails with an otherwise stable human estimate', async () => {
    const { clip } = await captureGuard(fixture, 'hip-jump', 3);
    const { status, report, stderr } = analyze(gameRoot, clip);
    assert.equal(status, 2, stderr);
    assert.ok(report, stderr);
    assert.equal(report.assertions.head_scale_stable_pass, true);
    assert.equal(report.assertions.hip_y_smooth_pass, false);
    assert.equal(report.metrics.hip_y_human_estimate_max_d1, 0);
    assert.ok(Math.abs(report.ticks[DEFECT_TICK].hip_y - report.ticks[DEFECT_TICK + 1].hip_y - HIP_DROP * WORLD_SCALE) < 5);
    assert.ok(report.flaggedTicks.some(flag => flag.videoTick === DEFECT_TICK && flag.issue.startsWith('Hip vertical discontinuity')));
  });

  await t.test('media bytes changed after publication block the verified analysis', async () => {
    const { clip } = await captureGuard(fixture, 'changed-media');
    const freeAtom = Buffer.alloc(8);
    freeAtom.writeUInt32BE(8);
    freeAtom.write('free', 4);
    fs.appendFileSync(clip, freeAtom);
    const { status, report, stderr } = analyze(gameRoot, clip);
    assert.equal(status, 1, stderr);
    assert.equal(report, null);
    assert.match(stderr, /video and sidecar do not match/);
  });

  await t.test('a stale head anchor for one published frame blocks the verified analysis', async () => {
    const { clip, sidecarPath, sidecar } = await captureGuard(fixture, 'stale-anchor');
    sidecar.ticks[DEFECT_TICK].headCenter[0] += 140;
    writeJson(sidecarPath, sidecar);
    const { status, report, stderr } = analyze(gameRoot, clip);
    assert.equal(status, 1, stderr);
    assert.equal(report, null);
    assert.match(stderr, /guard tick 8/);
  });

  await t.test('a stale source hip anchor blocks verification despite valid capture bytes', async t => {
    const { clip } = await captureGuard(fixture, 'stale-source-anchor');
    const filename = path.join(gameRoot, 'art', FIGHTER, 'anchors.json');
    const original = fs.readFileSync(filename);
    t.after(() => fs.writeFileSync(filename, original));
    const anchors = JSON.parse(original);
    anchors.guard[1].hip[1] += 15;
    writeJson(filename, anchors);
    const { status, report, stderr } = analyze(gameRoot, clip);
    assert.equal(status, 1, stderr);
    assert.equal(report, null);
    assert.match(stderr, /packed hip landmark disagrees with its source anchor in guard:2/);
  });
});
