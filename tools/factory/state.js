const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomInt, randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { listWriteContenders } = require('../write-contenders.js');

const CLAIM = /^([1-9]\d*)-[a-zA-Z0-9]+$/;
const SHA256 = /^[a-f0-9]{64}$/;
const ATTEMPT = /^[a-z]+-[a-zA-Z0-9]+$/;
const CONTENTION_DELAYS = [15, 35, 70];
const MAX_VERDICT_BYTES = 1024 * 1024;
const READ_REGULAR = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function fingerprint(value) {
  return digest(JSON.stringify(value));
}

function stat(file) {
  return fs.lstatSync(file, { throwIfNoEntry: false });
}

function directory(dir, create = false) {
  let existing = stat(dir);
  if (!existing && create) {
    try { fs.mkdirSync(dir, { mode: 0o700 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    existing = stat(dir);
  }
  if (existing && !existing.isDirectory()) throw Error(`Expected a factory directory at ${dir}`);
  return Boolean(existing);
}

function regular(file) {
  const existing = stat(file);
  if (existing && !existing.isFile()) throw Error(`Expected a regular factory file at ${file}`);
  return Boolean(existing);
}

function readJson(file) {
  return regular(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

function readVerdictFile(file) {
  const oversized = () => Error(`Independent verdict exceeds 1 MiB: ${file}`);
  const fd = fs.openSync(file, READ_REGULAR);
  try {
    const info = fs.fstatSync(fd);
    if (!info.isFile()) throw Error(`Expected a regular verdict file: ${file}`);
    if (info.size > MAX_VERDICT_BYTES) throw oversized();

    const bytes = Buffer.allocUnsafe(MAX_VERDICT_BYTES + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = fs.readSync(fd, bytes, length, bytes.length - length, null);
      if (count === 0) return bytes.subarray(0, length);
      length += count;
    }
    throw oversized();
  } finally {
    fs.closeSync(fd);
  }
}

function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
}

function createJson(file, value) {
  const temporary = path.join(path.dirname(file), `.brief-${randomUUID()}`);
  try {
    writeJson(temporary, value);
    sync(temporary);
    fs.linkSync(temporary, file);
    sync(path.dirname(file));
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function sync(file) {
  const fd = fs.openSync(file, 'r');
  try { fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
}

function saveState(root, state) {
  const destination = path.join(root, 'state.json');
  const temporary = path.join(root, `.state-${randomUUID()}`);
  regular(destination);
  try {
    writeJson(temporary, state);
    sync(temporary);
    fs.renameSync(temporary, destination);
    sync(root);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function loadState(root, id, stages) {
  const file = path.join(root, 'state.json');
  if (!regular(file)) return { version: 1, id, stages: {}, approval: null };
  const state = readJson(file);
  if (!record(state) || state.version !== 1 || state.id !== id || !record(state.stages)) {
    throw Error(`Invalid factory state in ${file}`);
  }
  if (state.approval !== null && (!record(state.approval) || !/^[ABC]$/.test(state.approval.variant) ||
      !SHA256.test(state.approval.previewDigest))) {
    throw Error(`Invalid concept approval in ${file}`);
  }
  for (const [stage, row] of Object.entries(state.stages)) {
    if (!stages.includes(stage) || !record(row) || !ATTEMPT.test(row.attempt) || !row.attempt.startsWith(`${stage}-`) ||
        !SHA256.test(row.input) || !['running', 'blocked', 'failed', 'complete'].includes(row.status) ||
        ((row.status === 'complete' || row.awaitingVerdict) && !SHA256.test(row.digest)) ||
        (row.awaitingVerdict && (row.status !== 'blocked' || !['previews', 'drawings', 'motion'].includes(stage))) ||
        (stage === 'previews' && row.status === 'complete' &&
          (!record(row.review) || row.review.verdict !== 'PASS' || !SHA256.test(row.reviewHash))) ||
        !Number.isInteger(row.tries) || row.tries < 1) {
      throw Error(`Invalid stage record in ${file}`);
    }
  }
  return state;
}

function record(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

async function withFactoryLock(root, run) {
  const locks = path.join(root, '.writers');
  directory(locks, true);
  for (let attempt = 0; ; attempt++) {
    const claim = fs.mkdtempSync(path.join(locks, `${process.pid}-`));
    try {
      const entries = fs.readdirSync(locks, { withFileTypes: true });
      const { alive, dead } = listWriteContenders(entries, path.basename(claim), CLAIM);
      if (!alive.length) {
        for (const owner of dead) fs.rmdirSync(path.join(locks, owner.name));
        return await run();
      }
      if (attempt === CONTENTION_DELAYS.length) {
        throw Error(`Factory is busy at ${root} (PID ${alive[0].pid}). Check --progress or retry when the writer exits.`);
      }
    } finally {
      fs.rmdirSync(claim);
    }
    const interval = CONTENTION_DELAYS[attempt];
    await delay(interval + randomInt(interval));
  }
}

function factoryWriter(root) {
  const locks = path.join(root, '.writers');
  if (!directory(locks)) return null;
  const entries = fs.readdirSync(locks, { withFileTypes: true });
  return listWriteContenders(entries, null, CLAIM).alive[0] ?? null;
}

function treeDigest(root) {
  if (!directory(root)) throw Error(`Missing factory output directory ${root}`);
  const files = [];
  function visit(rel) {
    for (const name of fs.readdirSync(path.join(root, rel)).sort()) {
      const child = path.join(rel, name);
      const file = path.join(root, child);
      const info = stat(file);
      if (info?.isDirectory()) visit(child);
      else if (info?.isFile()) files.push([child, digest(fs.readFileSync(file))]);
      else throw Error(`Expected a regular factory output at ${file}`);
    }
  }
  visit('');
  return fingerprint(files);
}

function outputDir(root, row) {
  return path.join(root, '.runs', row.attempt);
}

module.exports = { SHA256, digest, fingerprint, stat, directory, regular, readJson, readVerdictFile, writeJson, createJson,
  loadState, saveState, withFactoryLock, factoryWriter, treeDigest, outputDir };
