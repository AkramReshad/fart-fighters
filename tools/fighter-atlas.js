// Keep the packed pixels paired with their generated rectangles, including
// when a build races a repack or an interrupted write leaves only one new file.
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SHARED_MOTION = ['sim.js', 'cels.js', 'emissions.js', 'stance.js', 'anim.js', 'fx.js', 'main.js'];

function scriptDigest(code) {
  return createHash('sha256').update(code.replace(/\r\n?/g, '\n')).digest('hex');
}

function renderScriptBlock(file, code, roster) {
  const shared = SHARED_MOTION.includes(file);
  const fighter = roster.includes(file.replace(/(?:-meta)?\.js$/, ''));
  const evidence = shared || fighter
    ? ` data-ff-motion="${file}" data-ff-sha256="${scriptDigest(code)}"${shared ? ' data-ff-shared' : ''}`
    : '';
  return `<script${evidence}>\n${code.replace(/<\/script/gi, '<\\/script')}\n</script>\n`;
}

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

function verifyLineupCoverage(srcDir) {
  const ctx = vm.createContext({ console, Math, Number, Array, Object, Set, Map, JSON });
  ctx.window = ctx;
  ctx.FF = {};

  const load = (file) => {
    const filePath = path.join(srcDir, file);
    if (!fs.existsSync(filePath)) {
      throw Error('Missing ' + filePath + ' required to verify lineup coverage');
    }
    vm.runInContext(fs.readFileSync(filePath, 'utf8'), ctx, { filename: filePath });
  };

  for (const core of ['sim.js', 'cels.js', 'emissions.js', 'stance.js', 'lineup-frames.js']) {
    load(core);
  }

  const lineupFrames = ctx.FF.lineupFrames || {};
  const missing = [];
  let checkedSlots = 0;

  for (const [ch, { id }] of ctx.FF.sim.CH.entries()) {
    const framesPath = path.join(srcDir, id + '-frames.js');
    const fighterPath = path.join(srcDir, id + '.js');
    if (!fs.existsSync(framesPath) || !fs.existsSync(fighterPath)) {
      missing.push({ id, clip: null, slot: null, reason: 'missing fighter runtime scripts' });
      continue;
    }
    load(id + '-frames.js');
    const metaPath = path.join(srcDir, id + '-meta.js');
    if (fs.existsSync(metaPath)) load(id + '-meta.js');
    load(id + '.js');

    const artist = ctx.FF.cels.get(id);
    if (!artist) {
      missing.push({ id, clip: null, slot: null, reason: 'did not register with FF.cels' });
      continue;
    }
    const used = new Map();
    for (let t = 0; t < 360; t++) {
      const pose = artist.pose({ ch, st: 'idle', t }, { frame: t });
      const { clip, number } = artist.drawing(pose);
      if (!used.has(clip)) used.set(clip, new Set());
      used.get(clip).add(Math.abs(number) - 1);
    }
    for (const [clip, slots] of used) {
      const key = id + '_' + clip;
      const rects = lineupFrames[key];
      for (const slot of [...slots].sort((a, b) => a - b)) {
        checkedSlots++;
        if (!Array.isArray(rects) || !rects[slot]) {
          missing.push({ id, clip, slot });
        }
      }
    }
  }

  if (missing.length) {
    const summary = missing
      .slice(0, 8)
      .map(m => (m.clip ? m.id + '_' + m.clip + '[' + m.slot + ']' : m.id + ' (' + m.reason + ')'))
      .join(', ');
    const more = missing.length > 8 ? ' (+' + (missing.length - 8) + ' more)' : '';
    const err = Error(
      'Stale lineup atlas: missing ' + missing.length + ' idle cel(s) (' + summary + more + '). Run node tools/pack-lineup.js'
    );
    err.missing = missing;
    throw err;
  }

  return { checkedFighters: ctx.FF.sim.CH.length, checkedSlots };
}

function embed(dir, id, output, opts = {}) {
  const image = fs.readFileSync(path.join(dir, id + '.webp'));
  const script = fs.readFileSync(path.join(dir, id + '-frames.js'), 'utf8');
  const line = script.indexOf('\n');
  const hash = generation(image, script.slice(line + 1));
  if (line < 0 || script.slice(0, line).trim() !== '// Generation ' + hash) {
    const command = id === 'lineup' ? 'pack-lineup.js' : 'pack-fighter.js ' + id;
    throw Error('Mismatched atlas and rectangles. Run node tools/' + command);
  }
  if (id === 'lineup' && fs.existsSync(path.join(dir, 'sim.js'))) {
    try {
      verifyLineupCoverage(dir);
    } catch (error) {
      if (opts.strictLineup) throw error;
      console.warn('! ' + error.message);
    }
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

module.exports = { generation, publish, embed, publishHosted, verifyLineupCoverage, SHARED_MOTION, scriptDigest, renderScriptBlock };
