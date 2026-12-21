// Build-time only. Needs dwebp and cwebp from libwebp. See docs/fighter-animation.md.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { publish } = require('./fighter-atlas.js');

const root = path.resolve(__dirname, '..');
const limit = 4096, pad = 2, alphaCutoff = 64;

function readSheet(file) {
  const pam = execFileSync('dwebp', ['-quiet', file, '-pam', '-o', '-'], { maxBuffer: 128 * 1024 * 1024 });
  const start = pam.indexOf('ENDHDR\n') + 7;
  const header = pam.toString('ascii', 0, start);
  const w = Number(header.match(/WIDTH (\d+)/)?.[1]), h = Number(header.match(/HEIGHT (\d+)/)?.[1]);
  if (!w || !h || !header.includes('DEPTH 4') || pam.length - start !== w * h * 4) {
    throw Error(file + ' needs an RGBA image with real transparency');
  }
  const pixels = pam.subarray(start);
  // Some exports include an alpha channel but leave a wash across the sheet.
  // Diagnose it before we look for gutters, including on single-pose sheets.
  let minAlpha = 255;
  for (let i = 3; i < pixels.length && minAlpha >= alphaCutoff; i += 4) {
    minAlpha = Math.min(minAlpha, pixels[i]);
  }
  if (minAlpha >= alphaCutoff) {
    throw Error(file + ' has no clear background (minimum alpha ' + minAlpha + '). Export a transparent cutout.');
  }
  return { w, h, pixels, visible: (x, y) => pixels[(y * w + x) * 4 + 3] >= alphaCutoff };
}

// A sheet can drift from the requested grid. Prefer an empty gutter near the
// nominal boundary. Cutting through a drawing is a production error.
function gutter(position, cellSize, empty) {
  const center = Math.round(position);
  for (let offset = 0; offset <= cellSize * .28; offset++) {
    if (empty(center - offset)) return center - offset;
    if (offset && empty(center + offset)) return center + offset;
  }
  throw Error('No transparent gutter near ' + center + '. Separate the drawings or specify a seam.');
}

function split(image, columns, rows, seams = []) {
  const { w, h, visible } = image;
  if (columns > w || rows > h || rows < 1) throw Error('Invalid sheet dimensions');
  for (const { row, column, at, above, below } of seams) {
    if (![row, column, at, above, below].every(Number.isInteger) ||
        row < 0 || row >= rows || column < 1 || column >= columns ||
        at < 1 || at >= h || Math.min(above, below) < 1 || Math.max(above, below) >= w) {
      throw Error('Invalid seam at row ' + row + ', boundary ' + column);
    }
  }
  const cells = [];
  let top = 0;
  for (let r = 0; r < rows; r++) {
    const end = r === rows - 1 ? h : gutter((r + 1) * h / rows, h / rows, y => {
      for (let x = 0; x < w; x++) if (visible(x, y)) return false;
      return true;
    });
    let left = () => 0;
    for (let col = 1; col <= columns; col++) {
      const seam = seams.find(s => s.row === r && s.column === col);
      if (seam) {
        if (seam.at <= top || seam.at >= end) throw Error('Seam step outside row ' + r);
        const from = Math.min(seam.above, seam.below), to = Math.max(seam.above, seam.below);
        for (let x = from; x < to; x++) {
          if (visible(x, seam.at - 1) && visible(x, seam.at)) throw Error('Seam crosses ink on row ' + r);
        }
      }
      const cut = col === columns ? w : seam ? null : gutter(col * w / columns, w / columns, x => {
        for (let y = top; y < end; y++) if (visible(x, y)) return false;
        return true;
      });
      const right = seam ? y => y < seam.at ? seam.above : seam.below : () => cut;
      let x0 = w, y0 = h, x1 = 0, y1 = 0;
      for (let y = top; y < end; y++) {
        const min = left(y), max = right(y);
        if (min < 0 || max > w || min >= max || (seam && visible(max, y))) throw Error('Invalid seam on row ' + r);
        for (let x = min; x < max; x++) if (visible(x, y)) {
          x0 = Math.min(x0, x); y0 = Math.min(y0, y);
          x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1);
        }
      }
      cells.push(x1 <= x0 ? null : { top, end, left, right, x0, y0, width: x1 - x0, height: y1 - y0 });
      left = right;
    }
    top = end;
  }
  return cells;
}

// Report ink close to the floor before resizing. A lifted toe, a cape or a
// palm may be present too, so the artist chooses the actual support point.
function footprint(image, cell) {
  const { x0, y0, width, height } = cell;
  const end = y0 + height, top = end - Math.ceil(height * .04);
  const spans = [];
  for (let x = 0; x < width; x++) {
    for (let y = top; y < end; y++) {
      if (x0 + x < cell.left(y) || x0 + x >= cell.right(y) || !image.visible(x0 + x, y)) continue;
      const run = spans.at(-1);
      if (run && x <= run[1] + 2) run[1] = x;
      else spans.push([x, x]);
      break;
    }
  }
  return spans.map(pair => pair.join('–')).join(', ');
}

// Downsample uniformly in premultiplied RGBA. Discard faint alpha noise in
// clear space, retain antialiasing at the silhouette and leave a filter margin.
function rasterize(image, cell, scale, w, h) {
  const { pixels } = image;
  const data = Buffer.alloc(w * h * 4);
  for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) {
    const x0 = cell.x0 + (u - pad) / scale, x1 = x0 + 1 / scale;
    const y0 = cell.y0 + (v - pad) / scale, y1 = y0 + 1 / scale;
    let r = 0, g = 0, b = 0, a = 0;
    for (let y = Math.max(cell.top, Math.floor(y0)); y < Math.min(cell.end, y1); y++) {
      const dy = Math.min(y + 1, y1) - Math.max(y, y0);
      for (let x = Math.max(cell.left(y), Math.floor(x0)); x < Math.min(cell.right(y), x1); x++) {
        const i = (y * image.w + x) * 4;
        const weight = (Math.min(x + 1, x1) - Math.max(x, x0)) * dy * pixels[i + 3];
        a += weight;
        r += weight * pixels[i]; g += weight * pixels[i+1]; b += weight * pixels[i+2];
      }
    }
    const alpha = Math.round((a * scale * scale - 17) * 255 / 222);
    if (alpha <= 0) continue;
    const j = (v * w + u) * 4;
    data[j] = Math.round(r / a); data[j+1] = Math.round(g / a); data[j+2] = Math.round(b / a);
    data[j+3] = Math.min(alpha, 255);
  }
  return data;
}

function prepare(cell, spec, density, effect) {
  if (!Array.isArray(spec) || ![2,3].includes(spec.length) || !spec.every(Number.isFinite) || spec[0] <= 0) {
    throw Error('Expected [size, x, optional y] with a positive size');
  }
  const [size, x, y = 0] = spec;
  const scale = size / (effect ? cell.width : cell.height);
  const w = Math.round(cell.width * scale * density) + pad * 2;
  const h = Math.round(cell.height * scale * density) + pad * 2;
  if (w > limit || h > limit) throw Error('Cel exceeds ' + limit + ' pixels');
  const pivot = n => Math.round((n + pad / density) * 10) / 10;
  const px = pivot(effect ? x * scale : x), py = pivot(effect ? y * scale : size + y);
  return { w, h, rect: [0, 0, w, h, px, py], scale: scale * density };
}

// Largest first, then fill the shortest shelf that still has room.
function place(frames, width) {
  let height = 0;
  const shelves = [];
  for (const { w, h, rect } of frames) {
    let shelf;
    for (const row of shelves) if (row.x + w <= width && (!shelf || row.h < shelf.h)) shelf = row;
    if (!shelf) {
      shelf = { x: 0, y: height, h };
      shelves.push(shelf);
      height += h + 2;
    }
    rect[0] = shelf.x; rect[1] = shelf.y;
    shelf.x += w + 2;
  }
  return height + height % 2;
}

function assemble(frames) {
  if (!frames.length) throw Error('No drawings to pack. Add a sheet to layout.json.');
  frames.sort((a,b) => b.h - a.h || b.w - a.w);
  let width = limit, height = place(frames, limit);
  const widest = Math.max(...frames.map(f => f.w));
  for (let w = limit - 8; w >= widest; w -= 8) {
    const h = place(frames, w);
    if (h <= limit && w * h < width * height) { width = w; height = h; }
  }
  if (height > limit) throw Error('Atlas exceeds 4096 × 4096. Trim unused drawings or reduce density.');
  place(frames, width);
  const out = Buffer.alloc(width * height * 4);
  for (const { rect: [x, y, w, h], data } of frames) {
    for (let row = 0; row < h; row++) {
      data.copy(out, ((row + y) * width + x) * 4, row * w * 4, (row + 1) * w * 4);
    }
  }
  const header = Buffer.from('P7\nWIDTH ' + width + '\nHEIGHT ' + height + '\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n');
  const webp = execFileSync('cwebp', ['-quiet','-sharp_yuv','-q','90','-m','5','-alpha_q','72','-o','-','--','-'],
    { input: Buffer.concat([header, out]), maxBuffer: 128 * 1024 * 1024 });
  console.log(frames.length + ' cels, ' + width + ' × ' + height + ', ' + webp.length + ' bytes');
  return webp;
}

// Both combat and menu atlases share one decoded pixel budget. Reject an
// overflowing tile before allocating or scaling its pixels.
function createAtlas(density) {
  if (!Number.isFinite(density) || density <= 0) throw Error('Invalid atlas density');
  const frames = [];
  let remaining = limit * limit;
  function add(image, cell, spec, effect = false) {
    const tile = prepare(cell, spec, density, effect);
    remaining -= tile.w * tile.h;
    if (remaining < 0) throw Error('Drawings exceed the atlas pixel budget');
    tile.data = rasterize(image, cell, tile.scale, tile.w, tile.h);
    frames.push(tile);
    return tile.rect;
  }
  return { add, encode: () => assemble(frames) };
}

function pack(id) {
  if (!/^[a-z][a-z0-9]*$/.test(id || '')) throw Error('Usage: node tools/pack-fighter.js <fighter-id>');
  const dir = path.join(root, 'art', id);
  const { density, sheets } = JSON.parse(fs.readFileSync(path.join(dir, 'layout.json'), 'utf8'));
  const atlas = createAtlas(density), clips = [];
  for (const [name, { columns, cels, seams, effect }] of Object.entries(sheets)) {
    if (!/^[a-z]\w*$/.test(name) || ['density', 'src'].includes(name) ||
        !Number.isInteger(columns) || columns < 1 || !Array.isArray(cels) || !cels.length || cels.length % columns) {
      throw Error('Invalid sheet ' + name);
    }
    try {
      const image = readSheet(path.join(dir, name + '.webp'));
      const cells = split(image, columns, cels.length / columns, seams);
      const rects = [];
      cels.forEach((spec, i) => {
        if (spec === null) {
          if (effect) throw Error('Effect loops need a drawing in every slot');
          rects.push(null);
          return;
        }
        if (!cells[i]) throw Error('Empty cel ' + (i + 1));
        rects.push(atlas.add(image, cells[i], spec, effect));
      });
      if (!rects.some(Boolean)) throw Error('No drawings selected');
      clips.push([name, rects]);
    } catch (error) {
      throw Error(name + ': ' + error.message);
    }
  }
  const image = atlas.encode(); // Packing assigns the source coordinates in each rectangle.
  const code = [
    '// Generated by tools/pack-fighter.js from art/' + id + '/layout.json.',
    '// [source x, y, width, height, pivot x, y]. Pivots are in logical game units.',
    'FF.' + id + 'Frames = {', '  density: ' + density + ',',
    clips.map(([name, rects]) => '  ' + name + ': ' + JSON.stringify(rects)).join(',\n'), '};', ''
  ].join('\n');
  publish(path.join(root, 'src'), id, image, code);
}

if (require.main !== module) {
  module.exports = { readSheet, split, createAtlas };
} else if (process.argv[2] === '--measure') {
  const [, , , file, cols, rows] = process.argv;
  if (![cols, rows].every(n => Number.isInteger(+n) && +n > 0)) throw Error('Expected <sheet.webp> <columns> <rows>');
  const image = readSheet(file);
  const layout = path.join(path.dirname(file), 'layout.json');
  const name = path.basename(file, '.webp');
  const seams = fs.existsSync(layout) ? JSON.parse(fs.readFileSync(layout, 'utf8')).sheets?.[name]?.seams : undefined;
  const cells = split(image, +cols, +rows, seams);
  console.table(cells.map((cell, i) => {
    if (!cell) return { cel: i + 1, base: 'empty' };
    const { x0, y0, width, height } = cell;
    return { cel: i + 1, x0, y0, width, height, base: footprint(image, cell) };
  }));
} else pack(process.argv[2]);
