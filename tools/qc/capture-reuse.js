const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { REVIEW_MEDIA, digest, isDigest, validCapturedMotion } = require('./motion-inputs.js');

const READ_REGULAR = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;

function receiptName(move) {
  return `.qc-receipt-${move}.json`;
}

function onionName(prefix, tick) {
  return `${prefix}_onion_t${String(tick).padStart(3, '0')}.png`;
}

function onionPattern(prefix) {
  return new RegExp(`^${prefix}_onion_t\\d+\\.png$`);
}

function hashCaptureFile(filename) {
  const fd = fs.openSync(filename, READ_REGULAR);
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    if (!before.isFile()) throw Error(`Expected a regular capture file: ${filename}`);
    const hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(128 * 1024);
    for (let size; (size = fs.readSync(fd, buffer)) !== 0;) hash.update(buffer.subarray(0, size));
    const after = fs.lstatSync(filename, { bigint: true });
    if (before.ino !== after.ino || before.dev !== after.dev || before.size !== after.size ||
        before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) {
      throw Error(`Capture file changed while hashing: ${filename}`);
    }
    return hash.digest('hex');
  } finally {
    fs.closeSync(fd);
  }
}

function readReceipt(filename) {
  const fd = fs.openSync(filename, READ_REGULAR);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > 8192) return null;
    const bytes = Buffer.alloc(stat.size);
    if (fs.readSync(fd, bytes) !== bytes.length) return null;
    return JSON.parse(bytes.toString('utf8'));
  } finally {
    fs.closeSync(fd);
  }
}

function aggregateEntryHash(move, sidecar, { fighter, ref, requireFullCoverage }, receipt) {
  return digest(JSON.stringify({ schemaVersion: 1, fighter, ref, requireFullCoverage: requireFullCoverage === true, move, sidecar, receipt }));
}

function buildCaptureReceipt(stagedDir, files, sidecar, requireFullCoverage, environment, framesSha256, retainedFiles = {}) {
  const { move, motionInputs } = sidecar;
  const receipt = {
    version: 1,
    environment,
    motionInputs,
    framesSha256,
    files: {
      ...retainedFiles,
      ...Object.fromEntries(files.map(name => [name, hashCaptureFile(path.join(stagedDir, name))]))
    }
  };
  return { ...receipt, aggregateEntrySha256: aggregateEntryHash(move, sidecar, { ...sidecar, requireFullCoverage }, receipt) };
}

function readReusableTake(outDir, metadata, scope) {
  const { fighter, ref, move, captureMode, facing, wall, requireFullCoverage, environment } = scope;
  const prefix = `${fighter}_${move}`;
  const sidecar = metadata?.moves?.[move];
  if (metadata?.schemaVersion !== 1 || metadata.fighter !== fighter || metadata.ref !== ref ||
      (requireFullCoverage && metadata.requireFullCoverage !== true) ||
      sidecar?.schemaVersion !== 1 || sidecar.fighter !== fighter || sidecar.ref !== ref || sidecar.move !== move ||
      sidecar.captureMode !== captureMode || sidecar.facing !== facing || sidecar.wall !== wall ||
      !validCapturedMotion(sidecar.motionInputs, fighter, ref)) return null;

  const { ticks, onionTicks } = sidecar;
  if (!Array.isArray(ticks) || !ticks.length || ticks.some((tick, i) => tick?.tick !== i) ||
      !Array.isArray(onionTicks) || onionTicks[0] !== 0 || onionTicks.at(-1) !== ticks.length - 1 ||
      onionTicks.some((tick, i) => !Number.isSafeInteger(tick) || (i > 0 && tick <= onionTicks[i - 1]))) return null;

  const mp41x = `${prefix}_1x.mp4`;
  const mp4025x = `${prefix}_025x.mp4`;
  const stripFile = `${prefix}_strip.png`;
  const metaFile = `${prefix}_meta.json`;
  const onionFiles = onionTicks.map(tick => onionName(prefix, tick));
  const expectedFiles = [mp41x, mp4025x, stripFile, metaFile, ...onionFiles];
  try {
    const receipt = readReceipt(path.join(outDir, receiptName(move)));
    if (receipt?.version !== 1 || receipt.environment !== environment || !isDigest(receipt.framesSha256) ||
        !isDeepStrictEqual(receipt.motionInputs, sidecar.motionInputs) ||
        !receipt.files || Object.keys(receipt.files).length !== expectedFiles.length ||
        expectedFiles.some(name => !isDigest(receipt.files[name]))) return null;
    const { aggregateEntrySha256, ...content } = receipt;
    if (aggregateEntrySha256 !== aggregateEntryHash(move, sidecar, metadata, content)) return null;
    for (const [key, suffix] of Object.entries(REVIEW_MEDIA)) {
      if (sidecar.reviewMedia?.[key] !== receipt.files[prefix + suffix]) return null;
    }
    if (receipt.files[metaFile] !== digest(JSON.stringify(sidecar, null, 2) + '\n')) return null;

    const isOnion = onionPattern(prefix);
    if (fs.readdirSync(outDir, { withFileTypes: true })
      .some(entry => entry.isFile() && isOnion.test(entry.name) && !onionFiles.includes(entry.name)) ||
        expectedFiles.some(name => hashCaptureFile(path.join(outDir, name)) !== receipt.files[name])) return null;
    return {
      receipt,
      result: {
        move,
        totalTicks: ticks.length,
        mp41x: path.join(outDir, mp41x),
        mp4025x: path.join(outDir, mp4025x),
        onionFiles: onionFiles.map(name => path.join(outDir, name)),
        stripPath: path.join(outDir, stripFile),
        metaPath: path.join(outDir, metaFile)
      }
    };
  } catch (error) {
    if (error instanceof SyntaxError || error.code) return null;
    throw error;
  }
}

module.exports = { receiptName, onionName, onionPattern, hashCaptureFile, buildCaptureReceipt, readReusableTake };
