const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { split, createAtlas } = require('../tools/pack-fighter.js');
const { generation, publish, embed, publishHosted, verifyLineupCoverage } = require('../tools/fighter-atlas.js');
const { packLineup } = require('../tools/pack-lineup.js');

function output(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-atlas-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('a build refuses to embed a bitmap or rectangles from a different generation', t => {
  const dir = output(t);
  const first = Buffer.from('first'), second = Buffer.from('second');
  const bitmap = path.join(dir, 'rex.webp'), script = path.join(dir, 'rex-frames.js');
  publish(dir, 'rex', first, 'FF.rexFrames = { idle: [] };\n');
  assert.ok(embed(dir, 'rex').includes(first.toString('base64')));
  fs.writeFileSync(bitmap, second);
  assert.throws(() => embed(dir, 'rex'), /Mismatched atlas/);
  fs.writeFileSync(bitmap, first);
  fs.appendFileSync(script, 'FF.rexFrames.idle = [null];');
  assert.throws(() => embed(dir, 'rex'), /Mismatched atlas/);
});

test('a failed rectangle replacement restores the previous bitmap', t => {
  const dir = output(t);
  const bitmap = path.join(dir, 'rex.webp');
  fs.writeFileSync(bitmap, 'working');
  fs.mkdirSync(path.join(dir, 'rex-frames.js'));
  assert.throws(() => publish(dir, 'rex', Buffer.from('new'), 'changed'));
  assert.equal(fs.readFileSync(bitmap, 'utf8'), 'working');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['rex-frames.js', 'rex.webp']);
});

test('only one publisher may replace a fighter at a time', t => {
  const dir = output(t);
  const work = path.join(dir, '.rex-packing');
  fs.mkdirSync(work);
  assert.throws(() => publish(dir, 'rex', Buffer.from('busy'), 'new'), /Atlas output is busy/);
  assert.ok(fs.existsSync(work), 'a competing writer must not release the active lock');
  publish(dir, 'gas', Buffer.from('other'), 'FF.gasFrames = {};');
  assert.match(embed(dir, 'gas'), /FF.gasFrames.src/);
  assert.ok(!fs.existsSync(path.join(dir, 'rex.webp')));
});

test('hosted URLs pair the cached file with its own rectangle generation', t => {
  const dir = output(t), image = Buffer.from('pixels');
  publish(dir, 'pin', image, 'FF.pinFrames = {first: true};');
  const first = embed(dir, 'pin', dir);
  const url = first.match(/"([^"]+\.webp)"/)[1];
  assert.match(url, /^pin-[a-f0-9]{16}\.webp$/);
  assert.deepEqual(fs.readFileSync(path.join(dir, url)), image);
  assert.match(embed(dir, 'pin'), /data:image\/webp;base64,/);
  publish(dir, 'pin', image, 'FF.pinFrames = {second: true};');
  assert.equal(embed(dir, 'pin', dir).includes(url), false);
});

test('a bad menu atlas reports the lineup rebuild command', t => {
  const dir = output(t);
  publish(dir, 'lineup', Buffer.from('title'), 'FF.lineupFrames = {};');
  fs.writeFileSync(path.join(dir, 'lineup.webp'), 'incomplete');
  assert.throws(() => embed(dir, 'lineup'), /node tools\/pack-lineup\.js$/);
});

test('a menu or fighter atlas checks the combined size before rasterizing the next tile', () => {
  const atlas = createAtlas(1);
  const pixel = { w: 1, h: 1, visible: () => true, pixels: Buffer.from([0, 0, 0, 255]) };
  const [cell] = split(pixel, 1, 1);
  atlas.add(pixel, cell, [1, 0]);
  const unreadable = { get pixels() { assert.fail('rasterized an over-budget tile'); } };
  assert.throws(() => atlas.add(unreadable, cell, [4092, 0]), /pixel budget/);
});

test('sheet splitting rejects zero and fractional grid dimensions on either axis', () => {
  const image = { w: 2, h: 2, visible: () => false };
  for (const [columns, rows] of [[0, 2], [2, 0], [1.5, 2], [2, 1.5]]) {
    assert.throws(() => split(image, columns, rows), /Invalid sheet dimensions/, `${columns} × ${rows}`);
  }
});

test('publishing keeps one previous hosted generation and leaves unrelated files intact', t => {
  const source = output(t), dir = output(t);
  const unrelated = 'other-0011223344556677.webp';
  fs.writeFileSync(path.join(dir, unrelated), 'other');
  function build(version) {
    publish(source, 'wiz', Buffer.from(version), 'FF.wizFrames = {};');
    publishHosted(dir, ['wiz'], work => embed(source, 'wiz', work));
    return fs.readFileSync(path.join(dir, 'index.html'), 'utf8').match(/"([^"]+\.webp)"/)[1];
  }
  const first = build('one'), second = build('two');
  assert.equal(build('two'), second);
  assert.equal(fs.readFileSync(path.join(dir, first), 'utf8'), 'one');
  const third = build('three');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['index.html', second, third, unrelated].sort());
  assert.equal(fs.readFileSync(path.join(dir, second), 'utf8'), 'two');
  assert.equal(fs.readFileSync(path.join(dir, third), 'utf8'), 'three');
});

test('a busy publication gives recovery guidance and leaves the active writer alone', t => {
  const dir = output(t), busy = path.join(dir, '.publishing');
  fs.mkdirSync(busy);
  assert.throws(() => publishHosted(dir, [], () => 'oops'), /busy.*move.*\.publishing.*aside/i);
  assert.deepEqual(fs.readdirSync(dir), ['.publishing']);
});

test('an interrupted hosted build cannot corrupt the published page or its textures', t => {
  const source = output(t), dir = output(t);
  publish(source, 'pin', Buffer.from('working'), 'FF.pinFrames = {};');
  publishHosted(dir, ['pin'], work => embed(source, 'pin', work));
  const contents = () => fs.readdirSync(dir).sort().map(f => [f, fs.readFileSync(path.join(dir, f))]);
  const before = contents();
  assert.throws(() => publishHosted(dir, ['pin'], work => {
    const url = embed(source, 'pin', work).match(/"([^"]+\.webp)"/)[1];
    fs.writeFileSync(path.join(work, url), 'incomplete');
    throw Error('interrupted');
  }), /interrupted/);
  assert.deepEqual(contents(), before);
});

test('rebuilding the HTML bundles preserves open readers and publishes complete new pages', t => {
  const root = path.resolve(__dirname, '..');
  const sandbox = output(t);
  for (const dir of ['src', 'dist', 'tools']) fs.mkdirSync(path.join(sandbox, dir));
  for (const file of ['build.js', 'tools/fighter-atlas.js']) {
    fs.copyFileSync(path.join(root, file), path.join(sandbox, file));
  }
  const src = path.join(sandbox, 'src');
  fs.writeFileSync(path.join(src, 'sim.js'), 'globalThis.FF = { sim: { CH: [] } };');
  for (const file of ['cels.js', 'emissions.js', 'stance.js']) fs.writeFileSync(path.join(src, file), '');
  fs.writeFileSync(path.join(src, 'page.html'), '<canvas></canvas>');
  const stages = 'FF.stages = { fixture: true };';
  fs.writeFileSync(path.join(src, 'stages.js'), stages);
  publish(src, 'impact', Buffer.from('impact'), 'FF.impactFrames = {};');
  publish(src, 'lineup', Buffer.from('lineup'), 'FF.lineupFrames = {};');

  const readers = [];
  try {
    for (const file of ['index.html', 'dist/fart-fighters.html', 'dist/artifact.html']) {
      const dest = path.join(sandbox, file);
      const previous = `previous ${file}`;
      fs.writeFileSync(dest, previous);
      fs.chmodSync(dest, 0o640);
      readers.push({ dest, previous, fd: fs.openSync(dest, 'r') });
    }
    execFileSync(process.execPath, ['build.js'], { cwd: sandbox, stdio: 'pipe' });
    for (const { dest, previous, fd } of readers) {
      assert.equal(fs.readFileSync(fd, 'utf8'), previous, dest);
      assert.ok(fs.readFileSync(dest, 'utf8').includes(stages), dest);
      assert.equal(fs.statSync(dest).mode & 0o777, 0o640, dest);
    }
  } finally {
    for (const { fd } of readers) fs.closeSync(fd);
  }
});

test('generation() matches publish header and verifyLineupCoverage catches stale lineup cels', t => {
  const dir = output(t);
  const img = Buffer.from('atlas-bytes');
  const src = 'FF.rexFrames = { idle: [] };\n';
  publish(dir, 'rex', img, src);
  const header = fs.readFileSync(path.join(dir, 'rex-frames.js'), 'utf8').split('\n')[0];
  assert.equal(header, '// Generation ' + generation(img, src));

  // Build an isolated sandbox with full src/ and art/, run packLineup(), then verify coverage
  const root = path.resolve(__dirname, '..');
  const sandbox = output(t);
  fs.cpSync(path.join(root, 'src'), path.join(sandbox, 'src'), { recursive: true });
  const packed = packLineup({ rootDir: sandbox, artDir: path.join(root, 'art'), quiet: true });
  assert.ok(packed.cels > 0);
  const verified = verifyLineupCoverage(path.join(sandbox, 'src'));
  assert.equal(verified.checkedFighters, 15);
  assert.ok(verified.checkedSlots >= 15);

  // Drop one idle slot from lineup-frames.js and re-publish with a valid generation hash
  const staleClips = { ...packed.clips, wiz_guard: [] };
  const staleBody =
    '// Generated by tools/pack-lineup.js from the roster idle cycles.\n' +
    'FF.lineupFrames = ' + JSON.stringify({ density: packed.density, ...staleClips }) + ';\n' +
    "FF.cels.register('lineup', FF.lineupFrames, {});\n";
  publish(path.join(sandbox, 'src'), 'lineup', fs.readFileSync(path.join(sandbox, 'src', 'lineup.webp')), staleBody);

  assert.throws(() => verifyLineupCoverage(path.join(sandbox, 'src')), /Stale lineup atlas.*wiz_guard\[.*pack-lineup\.js/);
  fs.mkdirSync(path.join(sandbox, 'tools'));
  for (const file of ['build.js', 'tools/fighter-atlas.js']) {
    fs.copyFileSync(path.join(root, file), path.join(sandbox, file));
  }
  const previous = path.join(sandbox, 'index.html');
  fs.writeFileSync(previous, 'last playable build');
  assert.throws(() => execFileSync(process.execPath, ['build.js'], { cwd: sandbox, stdio: 'pipe' }),
    /Stale lineup atlas.*wiz_guard\[.*pack-lineup\.js/);
  assert.equal(fs.readFileSync(previous, 'utf8'), 'last playable build');
});

test('pack-fighter.js --with-lineup builds only the lineup without a fighter target', t => {
  const root = path.resolve(__dirname, '..');
  const sandbox = output(t);
  fs.cpSync(path.join(root, 'tools'), path.join(sandbox, 'tools'), { recursive: true });
  fs.cpSync(path.join(root, 'src'), path.join(sandbox, 'src'), { recursive: true });
  fs.symlinkSync(path.join(root, 'art'), path.join(sandbox, 'art'));

  const stdout = execFileSync(
    process.execPath,
    [path.join(sandbox, 'tools', 'pack-fighter.js'), '--with-lineup', '--json'],
    { cwd: sandbox, encoding: 'utf8' }
  );
  const parsed = JSON.parse(stdout);
  assert.deepEqual(parsed.packed, []);
  assert.ok(parsed.lineup && parsed.lineup.cels > 0);
  assert.ok(fs.existsSync(path.join(sandbox, 'src', 'lineup.webp')));
  assert.ok(fs.existsSync(path.join(sandbox, 'src', 'lineup-frames.js')));
});
