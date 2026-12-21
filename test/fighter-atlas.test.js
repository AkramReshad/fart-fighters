const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { split, createAtlas } = require('../tools/pack-fighter.js');
const { publish, embed, publishHosted } = require('../tools/fighter-atlas.js');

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
