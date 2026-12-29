const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomInt, randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { listWriteContenders } = require('../write-contenders.js');

const CLAIM = /^([1-9]\d*)-[a-zA-Z0-9]+$/;
const SHA256 = /^[a-f0-9]{64}$/;
const ATTEMPT = /^[a-z]+-[a-zA-Z0-9]+$/;
const CONTENTION_DELAYS = [15, 35, 70];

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

function loadState(root, id) {
  const state = readJson(path.join(root, 'state.json'));
  if (!state) return { version: 1, id, common: {}, variants: {}, approval: null };
  if (state.version !== 1 || state.id !== id || !record(state.common) || !record(state.variants)) {
    throw Error(`Invalid factory state in ${path.join(root, 'state.json')}`);
  }
  for (const records of [state.common, ...Object.values(state.variants)]) {
    if (!record(records) || Object.values(records).some(row => !record(row) || !ATTEMPT.test(row.attempt) ||
        !SHA256.test(row.input) || !['running', 'blocked', 'failed', 'complete'].includes(row.status) ||
        (row.status === 'complete' && !SHA256.test(row.digest)) ||
        !Number.isInteger(row.tries) || row.tries < 1)) {
      throw Error(`Invalid stage record in ${path.join(root, 'state.json')}`);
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

function publishGame(alias, game) {
  const existing = stat(alias);
  if (existing && !existing.isSymbolicLink()) throw Error(`Expected a factory game link at ${alias}`);
  const relative = path.relative(path.dirname(alias), game);
  if (existing && fs.readlinkSync(alias) === relative) return;
  const temporary = path.join(path.dirname(alias), `.game-${randomUUID()}`);
  try {
    fs.symlinkSync(relative, temporary, 'dir');
    fs.renameSync(temporary, alias);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

module.exports = { SHA256, digest, fingerprint, stat, directory, regular, readJson, writeJson, createJson,
  loadState, saveState, withFactoryLock, factoryWriter, treeDigest, outputDir, publishGame };
