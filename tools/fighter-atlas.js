// Keep the packed pixels paired with their generated rectangles, including
// when a build races a repack or an interrupted write leaves only one new file.
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function generation(image, source) {
  return createHash('sha256').update(image).update(source.replace(/\r\n/g, '\n')).digest('hex');
}

// Only the writer that created a staging directory may remove it.
function claim(work) {
  try {
    fs.mkdirSync(work);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw Error('Atlas output is busy. Wait for the active build. If the writer has stopped, move ' + work + ' aside and retry.');
  }
}

function publish(dir, id, image, source) {
  const work = path.join(dir, '.' + id + '-packing');
  claim(work);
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

function embed(dir, id, output) {
  const image = fs.readFileSync(path.join(dir, id + '.webp'));
  const script = fs.readFileSync(path.join(dir, id + '-frames.js'), 'utf8');
  const line = script.indexOf('\n');
  const hash = generation(image, script.slice(line + 1));
  if (line < 0 || script.slice(0, line).trim() !== '// Generation ' + hash) {
    const command = id === 'lineup' ? 'pack-lineup.js' : 'pack-fighter.js ' + id;
    throw Error('Mismatched atlas and rectangles. Run node tools/' + command);
  }
  // A hosted texture can be cached across deploys only if both halves match.
  const url = output ? id + '-' + hash.slice(0, 16) + '.webp' : 'data:image/webp;base64,' + image.toString('base64');
  if (output) fs.writeFileSync(path.join(output, url), image);
  return script + 'FF.' + id + 'Frames.src = "' + url + '";';
}

// Build in isolation, publish complete bitmaps first and switch the page last.
// On in-place builds keep the preceding page's textures for open tabs too.
function publishHosted(dir, ids, render) {
  fs.mkdirSync(dir, { recursive: true });
  const work = path.join(dir, '.publishing');
  claim(work);
  try {
    const index = path.join(dir, 'index.html');
    const html = fs.existsSync(index) ? fs.readFileSync(index, 'utf8') : '';
    const previous = new Set(Array.from(html.matchAll(/"([a-z][a-z0-9]*-[a-f0-9]{16}\.webp)"/g), m => m[1]));
    const page = render(work);
    const files = new Set(fs.readdirSync(work));
    const next = path.join(work, 'index.html');
    fs.writeFileSync(next, page);
    for (const file of files) {
      const staged = path.join(work, file), dest = path.join(dir, file);
      if (fs.existsSync(dest) && fs.readFileSync(dest).equals(fs.readFileSync(staged))) continue;
      fs.renameSync(staged, dest);
    }
    fs.renameSync(next, index);
    // Code-only releases don't retire the last distinct set of drawings.
    if (files.size === previous.size && [...files].every(file => previous.has(file))) return;
    for (const file of fs.readdirSync(dir)) {
      const match = /^([a-z][a-z0-9]*)-[a-f0-9]{16}\.webp$/.exec(file);
      if (!match || !ids.includes(match[1]) || files.has(file) || previous.has(file)) continue;
      fs.unlinkSync(path.join(dir, file));
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

module.exports = { publish, embed, publishHosted };
