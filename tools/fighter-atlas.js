// Keep the packed pixels paired with their generated rectangles, including
// when a build races a repack or an interrupted write leaves only one new file.
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function generation(image, source) {
  return createHash('sha256').update(image).update(source.replace(/\r\n/g, '\n')).digest('hex');
}

function publish(dir, id, image, source) {
  // Claim one staging directory per fighter. Other fighters can publish at
  // the same time. Only the writer that created this directory may remove it.
  const work = path.join(dir, '.' + id + '-packing');
  try {
    fs.mkdirSync(work);
  } catch (error) {
    if (error.code === 'EEXIST') throw Error('Atlas output is busy. Check the active export in ' + work);
    throw error;
  }
  const bitmap = path.join(dir, id + '.webp'), script = path.join(dir, id + '-frames.js');
  const next = path.join(work, 'image'), rects = path.join(work, 'frames'), previous = path.join(work, 'previous');
  try {
    fs.writeFileSync(next, image);
    fs.writeFileSync(rects, '// Generation ' + generation(image, source) + '\n' + source);
    if (fs.existsSync(bitmap)) fs.copyFileSync(bitmap, previous);
    fs.renameSync(next, bitmap);
    try {
      fs.renameSync(rects, script);
    } catch (error) {
      if (fs.existsSync(previous)) fs.renameSync(previous, bitmap);
      else fs.unlinkSync(bitmap);
      throw error;
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

function embed(dir, id) {
  const image = fs.readFileSync(path.join(dir, id + '.webp'));
  const script = fs.readFileSync(path.join(dir, id + '-frames.js'), 'utf8');
  const line = script.indexOf('\n');
  if (line < 0 || script.slice(0, line).trim() !== '// Generation ' + generation(image, script.slice(line + 1))) {
    throw Error('Mismatched atlas and rectangles. Run node tools/pack-fighter.js ' + id);
  }
  return script + 'FF.' + id + 'Frames.src = "data:image/webp;base64,' + image.toString('base64') + '";';
}

module.exports = { publish, embed };
