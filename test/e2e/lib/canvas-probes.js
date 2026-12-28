'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const zlib = require('node:zlib');

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function readPng(filePath, { requireStored = false } = {}) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error(`Invalid PNG signature: ${filePath}`);
  }
  let offset = 8;
  let ihdr = null;
  const idatChunks = [];

  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buf.length) {
      throw new Error(`Truncated PNG chunk (${type}) in ${filePath}`);
    }
    const data = buf.subarray(dataStart, dataEnd);
    if (type === 'IHDR') {
      ihdr = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
        compression: data[10],
        filter: data[11],
        interlace: data[12]
      };
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  if (!ihdr || !idatChunks.length) {
    throw new Error(`Missing IHDR or IDAT in ${filePath}`);
  }
  if (ihdr.bitDepth !== 8 || ihdr.interlace !== 0) {
    throw new Error(`Unsupported PNG format (bitDepth=${ihdr.bitDepth}, interlace=${ihdr.interlace}) in ${filePath}`);
  }
  const channels = ({ 0: 1, 2: 3, 4: 2, 6: 4 })[ihdr.colorType];
  if (!channels) {
    throw new Error(`Unsupported PNG colorType=${ihdr.colorType} in ${filePath}`);
  }

  const idat = Buffer.concat(idatChunks);
  const raw = zlib.inflateSync(idat);
  if (requireStored) {
    // Skip the two-byte zlib header. Each stored DEFLATE block has a
    // byte-aligned header, a little-endian length and its complement.
    let offset = 2;
    for (;;) {
      const header = idat[offset];
      assert.equal(header & 6, 0, `Compressed source PNG block at byte ${offset} in ${filePath}`);
      offset += 5 + idat.readUInt16LE(offset + 1);
      if (header & 1) break;
    }
    assert.equal(offset, idat.length - 4, `Unexpected data before PNG checksum in ${filePath}`);
  }
  const stride = ihdr.width * channels;
  const expectedLen = (stride + 1) * ihdr.height;
  if (raw.length < expectedLen) {
    throw new Error(`Decompressed PNG too short (${raw.length} < ${expectedLen}) in ${filePath}`);
  }

  const unfilt = Buffer.alloc(stride * ihdr.height);
  for (let y = 0; y < ihdr.height; y++) {
    const ftype = raw[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    for (let x = 0; x < stride; x++) {
      const curr = raw[rowIn + x];
      const a = x >= channels ? unfilt[rowOut + x - channels] : 0;
      const b = y > 0 ? unfilt[rowOut - stride + x] : 0;
      const c = (y > 0 && x >= channels) ? unfilt[rowOut - stride + x - channels] : 0;
      let val;
      if (ftype === 0) val = curr;
      else if (ftype === 1) val = (curr + a) & 0xff;
      else if (ftype === 2) val = (curr + b) & 0xff;
      else if (ftype === 3) val = (curr + ((a + b) >> 1)) & 0xff;
      else if (ftype === 4) val = (curr + paethPredictor(a, b, c)) & 0xff;
      else throw new Error(`Unknown PNG filter type ${ftype} in ${filePath}`);
      unfilt[rowOut + x] = val;
    }
  }

  let rgba;
  if (channels === 4) {
    rgba = unfilt;
  } else {
    rgba = Buffer.alloc(ihdr.width * ihdr.height * 4);
    for (let i = 0, j = 0; i < unfilt.length; i += channels, j += 4) {
      if (channels === 3) {
        rgba[j] = unfilt[i]; rgba[j + 1] = unfilt[i + 1]; rgba[j + 2] = unfilt[i + 2]; rgba[j + 3] = 255;
      } else if (channels === 2) {
        rgba[j] = rgba[j + 1] = rgba[j + 2] = unfilt[i]; rgba[j + 3] = unfilt[i + 1];
      } else {
        rgba[j] = rgba[j + 1] = rgba[j + 2] = unfilt[i]; rgba[j + 3] = 255;
      }
    }
  }

  let minAlpha = 255;
  let maxAlpha = 0;
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] < minAlpha) minAlpha = rgba[i];
    if (rgba[i] > maxAlpha) maxAlpha = rgba[i];
  }

  return {
    width: ihdr.width,
    height: ihdr.height,
    bitDepth: ihdr.bitDepth,
    colorType: ihdr.colorType,
    rgba,
    minAlpha,
    maxAlpha
  };
}

function measureBoundingBox(rgba, width, height, alphaThreshold = 160) {
  let minX = width, minY = height, maxX = -1, maxY = -1;
  let area = 0, sumX = 0, sumY = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = rgba[(y * width + x) * 4 + 3];
      if (a < alphaThreshold) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      sumX += x;
      sumY += y;
      area++;
    }
  }
  if (!area) return null;
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
    area,
    cx: sumX / area,
    cy: sumY / area
  };
}

function measureSoleCenters(rgba, width, height, floorY = height, soleDepth = 10, alphaThreshold = 160) {
  const yStart = Math.max(0, Math.floor(floorY) - soleDepth);
  const yEnd = Math.min(height, Math.floor(floorY));
  const soles = [];
  let start = -1;
  for (let x = 0; x <= width; x++) {
    let ink = false;
    if (x < width) {
      for (let y = yStart; y < yEnd; y++) {
        if (rgba[(y * width + x) * 4 + 3] >= alphaThreshold) {
          ink = true;
          break;
        }
      }
    }
    if (ink && start < 0) start = x;
    if (!ink && start >= 0) {
      if (x - start >= 6) soles.push((x + start) / 2);
      start = -1;
    }
  }
  return soles;
}

function detectOnionSkinTints(rgba, width, height) {
  let redGhostPixels = 0;
  let cyanGhostPixels = 0;
  let solidPixels = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2], a = rgba[i + 3];
    if (a < 32) continue;
    if (r > g + 35 && r > b + 15) redGhostPixels++;
    else if (b > r + 35 && (g + b) / 2 > r + 25) cyanGhostPixels++;
    if (a >= 220) solidPixels++;
  }
  return { redGhostPixels, cyanGhostPixels, solidPixels };
}

function detectFloorRuler(rgba, width, height, gy = 612) {
  let lineInk = 0;
  const bandTop = Math.max(0, gy - 2);
  const bandBottom = Math.min(height, gy + 3);
  for (let y = bandTop; y < bandBottom; y++) {
    let rowInk = 0;
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const lum = (rgba[idx] + rgba[idx + 1] + rgba[idx + 2]) / 3;
      if (rgba[idx + 3] >= 128 && lum > 60) rowInk++;
    }
    if (rowInk > lineInk) lineInk = rowInk;
  }
  let verticalTicks = 0;
  for (let x = 0; x < width; x += 20) {
    let colInk = 0;
    for (let y = Math.max(0, gy - 12); y < Math.min(height, gy + 18); y++) {
      const idx = (y * width + x) * 4;
      if (rgba[idx + 3] >= 128) colInk++;
    }
    if (colInk >= 4) verticalTicks++;
  }
  return { lineInk, verticalTicks };
}

function assertRgbaPng(filePath, opts = {}) {
  const img = readPng(filePath, opts);
  assert.equal(img.colorType, 6, `Expected RGBA (colorType 6) in ${filePath}, got ${img.colorType}`);
  assert.equal(img.bitDepth, 8, `Expected 8-bit PNG in ${filePath}`);
  if (opts.width !== undefined) assert.equal(img.width, opts.width, `Expected width ${opts.width} in ${filePath}`);
  if (opts.height !== undefined) assert.equal(img.height, opts.height, `Expected height ${opts.height} in ${filePath}`);
  if (opts.requireTransparentBg) {
    assert.ok(img.minAlpha < 64, `Expected transparent background (minAlpha < 64) in ${filePath}, got ${img.minAlpha}`);
  }
  if (opts.requireNonEmpty) {
    assert.ok(img.maxAlpha >= 160, `Expected visible ink (maxAlpha >= 160) in ${filePath}, got ${img.maxAlpha}`);
  }
  return img;
}

module.exports = {
  readPng,
  assertRgbaPng,
  measureBoundingBox,
  measureSoleCenters,
  detectOnionSkinTints,
  detectFloorRuler
};
