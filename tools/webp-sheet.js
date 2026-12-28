// Build-time WebP sprite-sheet decoding, gutter splitting, and floor-span scanning.
const { execFileSync } = require('node:child_process');

const ALPHA_CUTOFF = 64;

function readSheet(file, alphaCutoff = ALPHA_CUTOFF) {
  const pam = execFileSync('dwebp', ['-quiet', file, '-pam', '-o', '-'], { maxBuffer: 128 * 1024 * 1024 });
  const start = pam.indexOf('ENDHDR\n') + 7;
  const header = pam.toString('ascii', 0, start);
  const w = Number(header.match(/WIDTH (\d+)/)?.[1]);
  const h = Number(header.match(/HEIGHT (\d+)/)?.[1]);
  if (!w || !h || !header.includes('DEPTH 4') || pam.length - start !== w * h * 4) {
    throw Error(file + ' needs an RGBA image with real transparency');
  }
  const pixels = pam.subarray(start);
  // Some exports include an alpha channel but leave a wash across the sheet.
  // Diagnose it before looking for gutters, including on single-pose sheets.
  let minAlpha = 255;
  for (let i = 3; i < pixels.length && minAlpha >= alphaCutoff; i += 4) {
    if (pixels[i] < minAlpha) minAlpha = pixels[i];
  }
  if (minAlpha >= alphaCutoff) {
    throw Error(file + ' has no clear background (minimum alpha ' + minAlpha + '). Export a transparent cutout.');
  }
  return {
    w,
    h,
    pixels,
    alphaCutoff,
    visible: (x, y) => pixels[(y * w + x) * 4 + 3] >= alphaCutoff
  };
}

function validateMatteFloor(matteFloor) {
  if (matteFloor !== undefined && (!Number.isInteger(matteFloor) || matteFloor < 1 || matteFloor >= ALPHA_CUTOFF)) {
    throw Error('Invalid matteFloor: expected an integer from 1 to ' + (ALPHA_CUTOFF - 1));
  }
}

function readLegacySheet(file, { matteFloor } = {}) {
  validateMatteFloor(matteFloor);
  const image = readSheet(file);
  if (matteFloor === undefined) return image;

  const { w, h, pixels } = image;
  const keep = new Uint8Array(w * h);
  const fringe = 3;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w;) {
      const start = x;
      while (x < w && pixels[(row + x) * 4 + 3] > matteFloor) x++;
      if (x === start) {
        x++;
        continue;
      }
      // Extend each foreground run so the low-alpha silhouette fringe stays intact.
      const left = Math.max(0, start - fringe);
      const right = Math.min(w, x + fringe);
      for (let yy = Math.max(0, y - fringe); yy <= Math.min(h - 1, y + fringe); yy++) {
        keep.fill(1, yy * w + left, yy * w + right);
      }
    }
  }
  for (let i = 0; i < keep.length; i++) {
    if (!keep[i]) pixels[i * 4 + 3] = 0;
  }
  return image;
}

// A sheet can drift from the requested grid. Prefer an empty gutter near the
// nominal boundary. Cutting through a drawing is a production error.
function gutter(position, cellSize, empty) {
  const center = Math.round(position);
  for (let offset = 0; offset <= cellSize * 0.28; offset++) {
    if (empty(center - offset)) return center - offset;
    if (offset && empty(center + offset)) return center + offset;
  }
  throw Error('No transparent gutter near ' + center + '. Separate the drawings or specify a seam.');
}

function split(image, columns, rows, seams = []) {
  const { w, h, pixels } = image;
  const useDirectAlpha = Boolean(pixels && Number.isFinite(image.alphaCutoff));
  const cutoff = useDirectAlpha ? image.alphaCutoff : ALPHA_CUTOFF;
  const visible = image.visible;

  if (!Number.isInteger(columns) || !Number.isInteger(rows) || columns < 1 || rows < 1 || columns > w || rows > h) {
    throw Error('Invalid sheet dimensions');
  }
  for (const { row, column, at, above, below } of seams) {
    if (![row, column, at, above, below].every(Number.isInteger) ||
        row < 0 || row >= rows || column < 1 || column >= columns ||
        at < 1 || at >= h || Math.min(above, below) < 1 || Math.max(above, below) >= w) {
      throw Error('Invalid seam at row ' + row + ', boundary ' + column);
    }
  }

  const rowStride = w * 4;
  const isRowEmpty = useDirectAlpha
    ? (y) => {
        let i = y * rowStride + 3;
        const lim = i + rowStride;
        for (; i < lim; i += 4) if (pixels[i] >= cutoff) return false;
        return true;
      }
    : (y) => {
        for (let x = 0; x < w; x++) if (visible(x, y)) return false;
        return true;
      };

  const cells = [];
  let top = 0;
  for (let r = 0; r < rows; r++) {
    const end = r === rows - 1 ? h : gutter((r + 1) * h / rows, h / rows, isRowEmpty);
    let left = () => 0;
    for (let col = 1; col <= columns; col++) {
      const seam = seams.find(s => s.row === r && s.column === col);
      if (seam) {
        if (seam.at <= top || seam.at >= end) throw Error('Seam step outside row ' + r);
        const from = Math.min(seam.above, seam.below);
        const to = Math.max(seam.above, seam.below);
        if (useDirectAlpha) {
          const rowA = (seam.at - 1) * rowStride;
          const rowB = seam.at * rowStride;
          for (let x = from; x < to; x++) {
            const ox = x * 4 + 3;
            if (pixels[rowA + ox] >= cutoff && pixels[rowB + ox] >= cutoff) {
              throw Error('Seam crosses ink on row ' + r);
            }
          }
        } else {
          for (let x = from; x < to; x++) {
            if (visible(x, seam.at - 1) && visible(x, seam.at)) throw Error('Seam crosses ink on row ' + r);
          }
        }
      }
      const cut = col === columns ? w : seam ? null : gutter(col * w / columns, w / columns, useDirectAlpha
        ? (x) => {
            let i = top * rowStride + x * 4 + 3;
            const lim = end * rowStride + x * 4 + 3;
            for (; i < lim; i += rowStride) if (pixels[i] >= cutoff) return false;
            return true;
          }
        : (x) => {
            for (let y = top; y < end; y++) if (visible(x, y)) return false;
            return true;
          });
      const right = seam ? y => y < seam.at ? seam.above : seam.below : () => cut;
      let x0 = w, y0 = h, x1 = 0, y1 = 0;
      if (useDirectAlpha) {
        for (let y = top; y < end; y++) {
          const min = left(y);
          const max = right(y);
          const rowOff = y * rowStride;
          if (min < 0 || max > w || min >= max || (seam && pixels[rowOff + max * 4 + 3] >= cutoff)) {
            throw Error('Invalid seam on row ' + r);
          }
          let i = rowOff + min * 4 + 3;
          for (let x = min; x < max; x++, i += 4) {
            if (pixels[i] >= cutoff) {
              if (x < x0) x0 = x;
              if (y < y0) y0 = y;
              if (x + 1 > x1) x1 = x + 1;
              if (y + 1 > y1) y1 = y + 1;
            }
          }
        }
      } else {
        for (let y = top; y < end; y++) {
          const min = left(y);
          const max = right(y);
          if (min < 0 || max > w || min >= max || (seam && visible(max, y))) throw Error('Invalid seam on row ' + r);
          for (let x = min; x < max; x++) {
            if (visible(x, y)) {
              if (x < x0) x0 = x;
              if (y < y0) y0 = y;
              if (x + 1 > x1) x1 = x + 1;
              if (y + 1 > y1) y1 = y + 1;
            }
          }
        }
      }
      cells.push(x1 <= x0 ? null : { top, end, left, right, x0, y0, width: x1 - x0, height: y1 - y0 });
      left = right;
    }
    top = end;
  }
  return cells;
}

// Scan contiguous horizontal ink spans near the bottom edge of a trimmed cel.
function scanFloorSpans(image, cell, { bandFraction = 0.04, minBandHeight = 0, gapTolerance = 2 } = {}) {
  const { x0, y0, width, height } = cell;
  const end = y0 + height;
  const band = Math.max(minBandHeight, Math.ceil(height * bandFraction));
  const top = Math.max(y0, end - band);
  const spans = [];
  for (let x = 0; x < width; x++) {
    const sx = x0 + x;
    for (let y = top; y < end; y++) {
      if (sx < cell.left(y) || sx >= cell.right(y) || !image.visible(sx, y)) continue;
      const run = spans.at(-1);
      if (run && x <= run[1] + gapTolerance) run[1] = x;
      else spans.push([x, x]);
      break;
    }
  }
  return spans;
}

// Report ink close to the floor before resizing. A lifted toe, a cape or a
// palm may be present too, so the artist chooses the actual support point.
function footprint(image, cell) {
  return scanFloorSpans(image, cell).map(pair => pair.join('–')).join(', ');
}

function trimPng(image, filePath = '<png>') {
  const { w, h, pixels, visible } = image;
  let x0 = w, y0 = h, x1 = 0, y1 = 0;
  if (pixels && Number.isFinite(image.alphaCutoff)) {
    const cutoff = image.alphaCutoff;
    const rowStride = w * 4;
    for (let y = 0; y < h; y++) {
      let i = y * rowStride + 3;
      for (let x = 0; x < w; x++, i += 4) {
        if (pixels[i] >= cutoff) {
          if (x < x0) x0 = x;
          if (y < y0) y0 = y;
          if (x + 1 > x1) x1 = x + 1;
          if (y + 1 > y1) y1 = y + 1;
        }
      }
    }
  } else {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (visible(x, y)) {
          if (x < x0) x0 = x;
          if (y < y0) y0 = y;
          if (x + 1 > x1) x1 = x + 1;
          if (y + 1 > y1) y1 = y + 1;
        }
      }
    }
  }
  if (x1 <= x0 || y1 <= y0) throw Error(filePath + ' has no visible pixels');
  return { top: 0, end: h, left: () => 0, right: () => w, x0, y0, width: x1 - x0, height: y1 - y0 };
}

module.exports = {
  ALPHA_CUTOFF,
  readSheet,
  readLegacySheet,
  validateMatteFloor,
  gutter,
  split,
  scanFloorSpans,
  footprint,
  trimPng
};
