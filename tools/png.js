// Pure-Node uncompressed RGBA8 PNG encoder and RGBA8/RGB8 PNG decoder.
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_PNG_DIM = 16384;
const MAX_PNG_RGBA_BYTES = 128 * 1024 * 1024;

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = data ? data.length : 0;
  const out = Buffer.allocUnsafe(12 + len);
  out.writeUInt32BE(len, 0);
  typeBuf.copy(out, 4);
  if (len > 0) data.copy(out, 8);
  const crc = zlib.crc32(out.subarray(4, 8 + len)) >>> 0;
  out.writeUInt32BE(crc, 8 + len);
  return out;
}

function encodePng(width, height, rgbaPixels) {
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw Error('encodePng requires positive integer width and height');
  }
  const expected = width * height * 4;
  if (!rgbaPixels || rgbaPixels.length !== expected) {
    throw Error('encodePng expected ' + expected + ' RGBA bytes, got ' + (rgbaPixels ? rgbaPixels.length : 0));
  }
  const rowBytes = width * 4;
  const raw = Buffer.allocUnsafe(height * (1 + rowBytes));
  const src = Buffer.isBuffer(rgbaPixels)
    ? rgbaPixels
    : Buffer.from(rgbaPixels.buffer, rgbaPixels.byteOffset, rgbaPixels.byteLength);
  for (let y = 0; y < height; y++) {
    const dstOff = y * (1 + rowBytes);
    raw[dstOff] = 0; // Filter type 0 (None)
    src.copy(raw, dstOff + 1, y * rowBytes, (y + 1) * rowBytes);
  }
  // level: 0 writes valid DEFLATE stored (uncompressed) blocks.
  const idat = zlib.deflateSync(raw, { level: 0 });
  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bitDepth
  ihdr[9] = 6; // colorType = RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  return Buffer.concat([
    PNG_SIGNATURE,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

function unfilterRgba(raw, pixels, w, h, label) {
  const rowBytes = w * 4;
  const stride = 1 + rowBytes;
  for (let y = 0; y < h; y++) {
    const srcOff = y * stride;
    const ftype = raw[srcOff];
    const srcRow = srcOff + 1;
    const dstRow = y * rowBytes;

    switch (ftype) {
      case 0:
        raw.copy(pixels, dstRow, srcRow, srcRow + rowBytes);
        break;
      case 1:
        for (let x = 0; x < 4; x++) {
          pixels[dstRow + x] = raw[srcRow + x];
        }
        for (let x = 4; x < rowBytes; x++) {
          pixels[dstRow + x] = (raw[srcRow + x] + pixels[dstRow + x - 4]) & 0xff;
        }
        break;
      case 2:
        if (y === 0) {
          raw.copy(pixels, dstRow, srcRow, srcRow + rowBytes);
        } else {
          const prevRow = dstRow - rowBytes;
          for (let x = 0; x < rowBytes; x++) {
            pixels[dstRow + x] = (raw[srcRow + x] + pixels[prevRow + x]) & 0xff;
          }
        }
        break;
      case 3:
        if (y === 0) {
          for (let x = 0; x < 4; x++) {
            pixels[dstRow + x] = raw[srcRow + x];
          }
          for (let x = 4; x < rowBytes; x++) {
            pixels[dstRow + x] = (raw[srcRow + x] + (pixels[dstRow + x - 4] >> 1)) & 0xff;
          }
        } else {
          const prevRow = dstRow - rowBytes;
          for (let x = 0; x < 4; x++) {
            pixels[dstRow + x] = (raw[srcRow + x] + (pixels[prevRow + x] >> 1)) & 0xff;
          }
          for (let x = 4; x < rowBytes; x++) {
            pixels[dstRow + x] = (raw[srcRow + x] + ((pixels[dstRow + x - 4] + pixels[prevRow + x]) >> 1)) & 0xff;
          }
        }
        break;
      case 4:
        if (y === 0) {
          for (let x = 0; x < 4; x++) {
            pixels[dstRow + x] = raw[srcRow + x];
          }
          for (let x = 4; x < rowBytes; x++) {
            pixels[dstRow + x] = (raw[srcRow + x] + pixels[dstRow + x - 4]) & 0xff;
          }
        } else {
          const prevRow = dstRow - rowBytes;
          for (let x = 0; x < 4; x++) {
            pixels[dstRow + x] = (raw[srcRow + x] + pixels[prevRow + x]) & 0xff;
          }
          for (let x = 4; x < rowBytes; x++) {
            const a = pixels[dstRow + x - 4];
            const b = pixels[prevRow + x];
            const c = pixels[prevRow + x - 4];
            const p = a + b - c;
            const pa = p >= a ? p - a : a - p;
            const pb = p >= b ? p - b : b - p;
            const pc = p >= c ? p - c : c - p;
            const pr = pa <= pb && pa <= pc ? a : (pb <= pc ? b : c);
            pixels[dstRow + x] = (raw[srcRow + x] + pr) & 0xff;
          }
        }
        break;
      default:
        throw Error(label + ' uses unsupported PNG scanline filter ' + ftype);
    }
  }
}

function unfilterRgbToRgba(raw, pixels, w, h, label) {
  const rowBytes = w * 3;
  const stride = 1 + rowBytes;
  let prev = Buffer.alloc(rowBytes);
  let curr = Buffer.allocUnsafe(rowBytes);

  for (let y = 0; y < h; y++) {
    const srcOff = y * stride;
    const ftype = raw[srcOff];
    const srcRow = srcOff + 1;

    switch (ftype) {
      case 0:
        raw.copy(curr, 0, srcRow, srcRow + rowBytes);
        break;
      case 1:
        for (let x = 0; x < 3; x++) curr[x] = raw[srcRow + x];
        for (let x = 3; x < rowBytes; x++) curr[x] = (raw[srcRow + x] + curr[x - 3]) & 0xff;
        break;
      case 2:
        for (let x = 0; x < rowBytes; x++) curr[x] = (raw[srcRow + x] + prev[x]) & 0xff;
        break;
      case 3:
        for (let x = 0; x < 3; x++) curr[x] = (raw[srcRow + x] + (prev[x] >> 1)) & 0xff;
        for (let x = 3; x < rowBytes; x++) {
          curr[x] = (raw[srcRow + x] + ((curr[x - 3] + prev[x]) >> 1)) & 0xff;
        }
        break;
      case 4:
        for (let x = 0; x < 3; x++) curr[x] = (raw[srcRow + x] + prev[x]) & 0xff;
        for (let x = 3; x < rowBytes; x++) {
          const a = curr[x - 3];
          const b = prev[x];
          const c = prev[x - 3];
          const p = a + b - c;
          const pa = p >= a ? p - a : a - p;
          const pb = p >= b ? p - b : b - p;
          const pc = p >= c ? p - c : c - p;
          const pr = pa <= pb && pa <= pc ? a : (pb <= pc ? b : c);
          curr[x] = (raw[srcRow + x] + pr) & 0xff;
        }
        break;
      default:
        throw Error(label + ' uses unsupported PNG scanline filter ' + ftype);
    }

    const dstRow = y * w * 4;
    for (let x = 0, si = 0, di = dstRow; x < w; x++, si += 3, di += 4) {
      pixels[di] = curr[si];
      pixels[di + 1] = curr[si + 1];
      pixels[di + 2] = curr[si + 2];
      pixels[di + 3] = 255;
    }

    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
}

function decodePng(input, options = {}) {
  const {
    alphaCutoff = 64,
    requireTransparency = true,
    requireRgba = false,
    computeHash = false
  } = typeof options === 'number' ? { alphaCutoff: options } : options;

  let buf;
  let label = '<buffer>';
  if (typeof input === 'string') {
    label = input;
    buf = fs.readFileSync(input);
  } else if (Buffer.isBuffer(input)) {
    buf = input;
  } else if (ArrayBuffer.isView(input)) {
    buf = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  } else {
    throw Error('decodePng expected a file path or Buffer');
  }

  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw Error(label + ' is not a valid PNG file (bad signature)');
  }

  let offset = 8;
  let ihdr = null;
  const idats = [];
  let seenEnd = false;

  while (offset < buf.length) {
    if (offset + 12 > buf.length) {
      throw Error(label + ' has a truncated PNG chunk header');
    }
    const len = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buf.length) {
      throw Error(label + ' has a truncated ' + type + ' chunk');
    }
    const expectedCrc = buf.readUInt32BE(dataEnd);
    const actualCrc = zlib.crc32(buf.subarray(offset + 4, dataEnd)) >>> 0;
    if (expectedCrc !== actualCrc) {
      throw Error(label + ' has a corrupt CRC in chunk ' + type);
    }
    const data = buf.subarray(dataStart, dataEnd);
    if (!ihdr) {
      if (type !== 'IHDR' || len !== 13) {
        throw Error(label + ' missing valid IHDR chunk');
      }
      ihdr = {
        w: data.readUInt32BE(0),
        h: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
        compression: data[10],
        filter: data[11],
        interlace: data[12]
      };
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      seenEnd = true;
      break;
    }
    offset = dataEnd + 4;
  }

  if (!ihdr || !seenEnd || !idats.length) {
    throw Error(label + ' is incomplete (missing IHDR, IDAT, or IEND)');
  }
  const { w, h, bitDepth, colorType, compression, filter, interlace } = ihdr;
  if (w <= 0 || h <= 0) {
    throw Error(label + ' has invalid dimensions ' + w + 'x' + h);
  }
  if (w > MAX_PNG_DIM || h > MAX_PNG_DIM || w * h * 4 > MAX_PNG_RGBA_BYTES) {
    throw Error(label + ' exceeds maximum PNG dimensions or byte budget (' + w + 'x' + h + ')');
  }
  if (bitDepth !== 8) {
    throw Error(label + ' must be 8-bit per channel (got bitDepth=' + bitDepth + ')');
  }
  if (requireRgba && colorType !== 6) {
    throw Error(label + ' must be RGBA8 (colorType=6, got colorType=' + colorType + ')');
  }
  if (colorType !== 6 && colorType !== 2) {
    throw Error(label + ' must be RGBA8 or RGB8 (got colorType=' + colorType + ')');
  }
  if (compression !== 0 || filter !== 0 || interlace !== 0) {
    throw Error(label + ' must be non-interlaced standard PNG (interlace=' + interlace + ')');
  }

  const bpp = colorType === 6 ? 4 : 3;
  const rowBytes = w * bpp;
  const expectedRawLen = h * (1 + rowBytes);
  const raw = zlib.inflateSync(idats.length === 1 ? idats[0] : Buffer.concat(idats), {
    maxOutputLength: expectedRawLen
  });
  if (raw.length !== expectedRawLen) {
    throw Error(label + ' inflated data length mismatch: expected ' + expectedRawLen + ', got ' + raw.length);
  }

  const pixels = Buffer.allocUnsafe(w * h * 4);
  let minAlpha = 255;
  let maxAlpha = 0;

  if (colorType === 6) {
    unfilterRgba(raw, pixels, w, h, label);
    const total = w * h * 4;
    for (let i = 3; i < total; i += 4) {
      const a = pixels[i];
      if (a < minAlpha) minAlpha = a;
      if (a > maxAlpha) maxAlpha = a;
      if (minAlpha === 0 && maxAlpha === 255) break;
    }
  } else {
    unfilterRgbToRgba(raw, pixels, w, h, label);
    minAlpha = 255;
    maxAlpha = 255;
  }

  if (requireTransparency && minAlpha >= alphaCutoff) {
    throw Error(label + ' has no clear background (minimum alpha ' + minAlpha + '). Export a transparent cutout.');
  }

  const fileHash = computeHash ? createHash('sha256').update(buf).digest('hex') : undefined;

  return {
    w,
    h,
    pixels,
    colorType,
    bitDepth,
    interlace,
    minAlpha,
    maxAlpha,
    alphaCutoff,
    ...(fileHash ? { fileHash } : {}),
    visible: (x, y) => pixels[(y * w + x) * 4 + 3] >= alphaCutoff
  };
}

function readPng(filePath, options = {}) {
  const opts = typeof options === 'number' ? { alphaCutoff: options } : (options || {});
  const {
    cache = null,
    alphaCutoff = 64,
    requireTransparency = true,
    requireRgba = true,
    requireVisibleInk = true,
    expectedWidth = null,
    expectedHeight = null,
    computeHash = false
  } = opts;

  const cacheKey = cache && typeof filePath === 'string' ? path.resolve(filePath) : null;
  let png = cacheKey ? cache.get(cacheKey) : null;

  if (!png) {
    png = decodePng(filePath, {
      alphaCutoff,
      requireTransparency,
      requireRgba,
      computeHash
    });
    if (cacheKey) cache.set(cacheKey, png);
  } else {
    if (requireRgba && png.colorType !== 6) {
      throw Error(filePath + ' must be RGBA8 (colorType=6, got colorType=' + png.colorType + ')');
    }
    if (requireTransparency && png.minAlpha >= alphaCutoff) {
      throw Error(filePath + ' has no clear background (minimum alpha ' + png.minAlpha + '). Export a transparent cutout.');
    }
    if (computeHash && !png.fileHash && typeof filePath === 'string') {
      png.fileHash = createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
    }
    if (png.alphaCutoff !== alphaCutoff) {
      png = {
        ...png,
        alphaCutoff,
        visible: (x, y) => png.pixels[(y * png.w + x) * 4 + 3] >= alphaCutoff
      };
    }
  }

  if (requireVisibleInk && png.maxAlpha < alphaCutoff) {
    throw Error(filePath + ' has no visible ink (maxAlpha ' + png.maxAlpha + ' < ' + alphaCutoff + ')');
  }
  if (expectedWidth != null && png.w !== expectedWidth) {
    throw Error(filePath + ' width mismatch: expected ' + expectedWidth + ', got ' + png.w);
  }
  if (expectedHeight != null && png.h !== expectedHeight) {
    throw Error(filePath + ' height mismatch: expected ' + expectedHeight + ', got ' + png.h);
  }
  return png;
}

module.exports = { encodePng, decodePng, readPng };
