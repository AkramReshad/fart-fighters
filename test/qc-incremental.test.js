'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const { SHARED_MOTION, scriptDigest } = require('../tools/fighter-atlas.js');
const { encodePng } = require('../tools/png.js');
const { readCaptureInputs } = require('../tools/qc/capture-inputs.js');
const { REVIEW_MEDIA, digest } = require('../tools/qc/motion-inputs.js');
const { buildMoveSidecar, captureMoveVideos, runCapture } = require('../tools/qc/capture.js');
const { buildCaptureReceipt, receiptName } = require('../tools/qc/capture-reuse.js');

const FIGHTER = 'rex';
const REF = 'vip';
const MOVES = ['jab', 'walk_stop'];
const META_FILE = 'capture_meta.json';
const ROOT = path.resolve(__dirname, '..');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-qc-incremental-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeJson(filename, data) {
  fs.writeFileSync(filename, JSON.stringify(data, null, 2) + '\n');
}

function fixtureMotionInputs() {
  const fighterInputs = id => ({
    id,
    atlasGeneration: digest(id + ' atlas'),
    controllerSha256: digest(id + ' controller'),
    moveMetaSha256: null
  });
  return {
    candidate: fighterInputs(FIGHTER),
    reference: fighterInputs(REF),
    shared: Object.fromEntries(SHARED_MOTION.map(file => [file, digest(file)]))
  };
}

function packet(t, { environment = digest('capture environment'), motionInputs = fixtureMotionInputs() } = {}) {
  const outDir = tempDir(t);
  const manifest = { schemaVersion: 1, fighter: FIGHTER, ref: REF, moves: {} };
  for (const move of MOVES) {
    const prefix = `${FIGHTER}_${move}`;
    const reviewMedia = {};
    const files = [];
    for (const [key, suffix] of Object.entries(REVIEW_MEDIA)) {
      const file = prefix + suffix;
      fs.writeFileSync(path.join(outDir, file), file);
      files.push(file);
      reviewMedia[key] = digest(file);
    }
    const onion = `${prefix}_onion_t000.png`;
    fs.writeFileSync(path.join(outDir, onion), onion);
    files.push(onion);

    const sidecar = buildMoveSidecar(FIGHTER, move, REF, {
      fighter: FIGHTER, ref: REF, slot: move,
      atlasGeneration: motionInputs.candidate.atlasGeneration,
      captureMode: 'built', motionInputs, facing: 'right', wall: null,
      frames: [{ tick: 0, frame: 0, candPose: 'idle:0', rootY: 0, grounded: true }]
    }, [0], reviewMedia);
    const sidecarFile = `${prefix}_meta.json`;
    writeJson(path.join(outDir, sidecarFile), sidecar);
    files.push(sidecarFile);
    const receipt = buildCaptureReceipt(outDir, files, sidecar, false, environment, digest(move + ' frames'));
    writeJson(path.join(outDir, receiptName(move)), receipt);
    manifest.moves[move] = sidecar;
  }
  writeJson(path.join(outDir, META_FILE), manifest);
  return { fighter: FIGHTER, ref: REF, moves: MOVES, outDir, reuse: { environment, motionInputs } };
}

function snapshot(dir) {
  return Object.fromEntries(fs.readdirSync(dir).map(name => {
    const file = path.join(dir, name);
    const stat = fs.statSync(file);
    const contents = stat.isDirectory() ? snapshot(file) : digest(fs.readFileSync(file));
    return [name, { ino: stat.ino, mtimeMs: stat.mtimeMs, contents }];
  }));
}

async function expectMisses(options, expected) {
  const stop = Error('Stopped at capture verification');
  const verified = [];
  await assert.rejects(runCapture({
    ...options,
    verify(moves) {
      verified.push(moves);
      throw stop;
    }
  }), error => error === stop);
  assert.deepEqual(verified, [expected]);
}

test('an unrelated onion-shaped directory leaves exact cache hits reusable and untouched', async t => {
  const options = packet(t);
  const unrelated = path.join(options.outDir, 'rex_jab_onion_t999.png');
  fs.mkdirSync(unrelated);
  fs.writeFileSync(path.join(unrelated, 'keep.txt'), 'unrelated output');
  const before = snapshot(options.outDir);
  const result = await runCapture({
    ...options,
    verify: () => assert.fail('Unexpected capture verification on an exact cache hit')
  });

  assert.deepEqual(result.captured, []);
  assert.deepEqual(result.revalidated, []);
  assert.deepEqual(result.reused, MOVES);
  assert.deepEqual(result.moves.map(take => take.move), MOVES);
  assert.deepEqual(snapshot(options.outDir), before);
});

test('nonregular entries at required evidence paths prevent reuse', async t => {
  await t.test('directory at a required onion path', async t => {
    const options = packet(t);
    const required = path.join(options.outDir, 'rex_jab_onion_t000.png');
    fs.unlinkSync(required);
    fs.mkdirSync(required);
    await assert.rejects(runCapture({
      ...options,
      verify: () => assert.fail('Unexpected capture verification with a directory at a required output path')
    }), /Expected a regular capture file: .*rex_jab_onion_t000\.png/);
    assert.ok(fs.lstatSync(required).isDirectory());
  });

  await t.test('symlink to matching video bytes', async t => {
    const options = packet(t);
    const required = path.join(options.outDir, 'rex_jab_1x.mp4');
    const original = path.join(tempDir(t), 'previous.mp4');
    fs.renameSync(required, original);
    fs.symlinkSync(original, required);
    await expectMisses(options, ['jab']);
    assert.equal(fs.readlinkSync(required), original);
  });
});

test('changed capture inputs and force require fresh verification for both takes', async t => {
  const options = packet(t);
  const before = snapshot(options.outDir);
  for (const [scenario, change] of [
    ['candidate controller', reuse => { reuse.motionInputs.candidate.controllerSha256 = digest('new controller'); }],
    ['reference move metadata', reuse => { reuse.motionInputs.reference.moveMetaSha256 = digest('new metadata'); }],
    ['capture environment', reuse => { reuse.environment = digest('new environment'); }],
    ['forced capture', reuse => { reuse.force = true; }]
  ]) {
    await t.test(scenario, async () => {
      const reuse = structuredClone(options.reuse);
      change(reuse);
      await expectMisses({ ...options, reuse }, MOVES);
      assert.deepEqual(snapshot(options.outDir), before);
    });
  }
});

test('invalid evidence requires verification for the affected take only', async t => {
  for (const [scenario, invalidate] of [
    ['no prior receipt', dir => fs.unlinkSync(path.join(dir, receiptName('jab')))],
    ['unreadable receipt', dir => fs.writeFileSync(path.join(dir, receiptName('jab')), '{')],
    ['truncated sidecar', dir => fs.writeFileSync(path.join(dir, 'rex_jab_meta.json'), '{')],
    ['manifest entry and sidecar disagree', dir => {
      const file = path.join(dir, META_FILE);
      const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
      manifest.moves.jab.ticks[0].moveTick++;
      writeJson(file, manifest);
    }],
    ['slow video was modified', dir => fs.writeFileSync(path.join(dir, 'rex_jab_025x.mp4'), 'rex_jab_026x.mp4')],
    ['onion image is missing', dir => fs.unlinkSync(path.join(dir, 'rex_jab_onion_t000.png'))],
    ['unexpected onion image', dir => fs.copyFileSync(path.join(dir, 'rex_jab_onion_t000.png'), path.join(dir, 'rex_jab_onion_t001.png'))]
  ]) {
    await t.test(scenario, async t => {
      const options = packet(t);
      invalidate(options.outDir);
      await expectMisses(options, ['jab']);
    });
  }
});

test('an unreadable aggregate manifest cannot produce a cache hit', async t => {
  const options = packet(t);
  fs.writeFileSync(path.join(options.outDir, META_FILE), '{');
  await expectMisses(options, MOVES);
});

test('restart rolls back an interrupted evidence refresh before looking up reusable takes', async t => {
  const options = packet(t);
  const { outDir } = options;
  const before = snapshot(outDir);
  const backup = fs.mkdtempSync(path.join(outDir, '.qc-publish-2147483647-'));
  const next = path.join(backup, 'next');
  fs.mkdirSync(next);
  const files = ['rex_jab_onion_t000.png', 'rex_jab_strip.png', 'rex_jab_meta.json', receiptName('jab'), META_FILE];
  const entries = files.map(name => {
    fs.linkSync(path.join(outDir, name), path.join(backup, name));
    const staged = path.join(next, name);
    fs.copyFileSync(path.join(outDir, name), staged);
    fs.appendFileSync(staged, ' ');
    return { name, previous: true, nextInode: String(fs.statSync(staged, { bigint: true }).ino) };
  });
  writeJson(path.join(backup, 'transaction.json'), {
    version: 2, preserveVideos: true, fighter: FIGHTER, move: 'jab', entries
  });
  for (const name of files.slice(0, -1)) fs.renameSync(path.join(next, name), path.join(outDir, name));

  const result = await runCapture({
    ...options,
    verify: () => assert.fail('Unexpected capture verification after restoring a reusable take')
  });
  assert.deepEqual(result.reused, MOVES);
  assert.deepEqual(snapshot(outDir), before);
});

test('ordered frame evidence preserves matching MP4s and encodes a changed take in one render pass', async t => {
  const dir = tempDir(t);
  const width = 1280;
  const height = 720;
  const rgba = Buffer.alloc(width * height * 4).fill(Buffer.from([16, 16, 16, 255]));
  const still = encodePng(width, height, rgba).toString('base64');
  rgba.fill(Buffer.from([230, 16, 16, 255]));
  const flash = encodePng(width, height, rgba).toString('base64');
  const frames = [...Array(8).fill(still), flash];
  const prefix = 'rex_jab';
  const videos = [`${prefix}_1x.mp4`, `${prefix}_025x.mp4`];

  async function render(name, frames, previousFramesSha256) {
    const stagedDir = path.join(dir, name);
    fs.mkdirSync(stagedDir);
    const ticks = [];
    const result = await captureMoveVideos({
      stagedDir, prefix, totalTicks: frames.length, previousFramesSha256,
      async captureBatch(start, count) {
        const batch = frames.slice(start, start + count);
        for (let tick = start; tick < start + batch.length; tick++) ticks.push(tick);
        return batch;
      }
    });
    assert.deepEqual(ticks, frames.map((_, tick) => tick));
    return { ...result, stagedDir };
  }

  const original = await render('original', frames);
  assert.equal(original.preserveVideos, false);
  const matching = await render('matching', frames, original.framesSha256);
  assert.equal(matching.preserveVideos, true);
  assert.equal(matching.framesSha256, original.framesSha256);
  for (const file of videos) assert.equal(fs.existsSync(path.join(matching.stagedDir, file)), false, file);

  const updated = await render('updated', [flash, ...frames.slice(0, -1)], original.framesSha256);
  assert.equal(updated.preserveVideos, false);
  assert.notEqual(updated.framesSha256, original.framesSha256);
  for (const file of videos) {
    assert.notEqual(digest(fs.readFileSync(path.join(updated.stagedDir, file))),
      digest(fs.readFileSync(path.join(original.stagedDir, file))), file);
  }
});

function rebuild(dir) {
  const result = spawnSync(process.execPath, ['build.js'], { cwd: dir, encoding: 'utf8', timeout: 30_000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
}

test('built input identity distinguishes fighter, simulation and capture environment edits', async t => {
  const root = tempDir(t);
  for (const name of [
    'build.js', 'browser.config.mjs', 'src', 'vendor/peerjs.min.js', 'tools/fighter-atlas.js',
    'test/animation.html', 'test/footwork-check.js', 'test/guard-continuity.js',
    'test/model-continuity.js', 'test/motion-check.js', 'test/strike-check.js'
  ]) {
    fs.cpSync(path.join(ROOT, name), path.join(root, name), { recursive: true });
  }
  const read = () => readCaptureInputs(root, { toolchain: () => ['test runtime'] });
  rebuild(root);
  const before = read();
  const candidate = before.motionInputs('gas', 'rex');
  const reference = before.motionInputs('vip', 'gas');
  const unrelated = before.motionInputs('wiz', 'rex');

  fs.appendFileSync(path.join(root, 'src', 'gas.js'), '\n// Edited Gaston controller for the built-input check.\n');
  assert.throws(read, /node build\.js/);

  rebuild(root);
  const updated = read();
  const changedCandidate = updated.motionInputs('gas', 'rex');
  const changedReference = updated.motionInputs('vip', 'gas');
  assert.notEqual(changedCandidate.candidate.controllerSha256, candidate.candidate.controllerSha256);
  assert.deepEqual(changedCandidate.reference, candidate.reference);
  assert.notEqual(changedReference.reference.controllerSha256, reference.reference.controllerSha256);
  assert.deepEqual(changedReference.candidate, reference.candidate);
  assert.deepEqual(updated.motionInputs('wiz', 'rex'), unrelated);
  assert.equal(updated.environment, before.environment);

  const capturedMotion = updated.motionInputs(FIGHTER, REF);
  const options = packet(t, { environment: updated.environment, motionInputs: capturedMotion });
  const priorEvidence = snapshot(options.outDir);
  const initialCapture = await runCapture({
    ...options,
    verify: () => assert.fail('Expected the packet to be reusable before editing the simulation')
  });
  assert.deepEqual(initialCapture.reused, MOVES);

  const simFile = path.join(root, 'src', 'sim.js');
  const sim = fs.readFileSync(simFile, 'utf8');
  const edited = sim.replace(/(\bM\.bot_sb = signature\([^\n]+\n\s*dur:\s*)(\d+)/,
    (_, declaration, duration) => declaration + (Number(duration) + 1));
  assert.notEqual(edited, sim, 'expected to edit the duration of M.bot_sb');
  fs.writeFileSync(simFile, edited);
  rebuild(root);

  const simulationChanged = read();
  const changedMotion = simulationChanged.motionInputs(FIGHTER, REF);
  assert.notEqual(simulationChanged.identity, updated.identity);
  assert.equal(simulationChanged.environment, updated.environment);
  assert.notEqual(changedMotion.shared['sim.js'], capturedMotion.shared['sim.js']);
  assert.deepEqual(changedMotion, {
    ...capturedMotion,
    shared: { ...capturedMotion.shared, 'sim.js': scriptDigest(edited) }
  });
  await expectMisses({
    ...options,
    reuse: { environment: simulationChanged.environment, motionInputs: changedMotion }
  }, MOVES);
  assert.deepEqual(snapshot(options.outDir), priorEvidence);

  fs.appendFileSync(path.join(root, 'test', 'motion-check.js'), '\n// Edited the shared capture harness.\n');
  const changedHarness = read();
  assert.notEqual(changedHarness.environment, simulationChanged.environment);
  assert.deepEqual(changedHarness.motionInputs(FIGHTER, REF), changedMotion);
});
