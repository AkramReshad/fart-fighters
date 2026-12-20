const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { publish, embed } = require('../tools/fighter-atlas.js');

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
