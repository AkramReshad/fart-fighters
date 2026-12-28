const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { listWriteContenders } = require('./write-contenders.js');

const OWNER = /^([1-9]\d*)-[a-zA-Z0-9]+$/;
const SOURCE_FILE = /^(?:fighter\.json|frames\/[a-z][a-z0-9-]*\/(?:move\.json|[a-zA-Z0-9_.-]+\.png))$/;
const JOURNAL = 'transaction.json';
const RELEASED = 'released';
const activeWriters = new Set();
const activeReaders = new Set();

function canonicalPath(directory) {
  try {
    return fs.realpathSync.native(directory);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return path.join(canonicalPath(path.dirname(directory)), path.basename(directory));
  }
}

function ownerDirectory(canonical) {
  return path.join(path.dirname(canonical), '.fighter-registration', path.basename(canonical));
}

function syncPath(file) {
  const fd = fs.openSync(file, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

function directoryStat(dir) {
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw Error(`Expected a fighter registration directory: ${dir}`);
  return stat;
}

function regularFileStat(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw Error(`Expected a regular fighter registration file: ${file}`);
  return stat;
}

function ownerEntries(ownersDir) {
  if (!directoryStat(path.dirname(ownersDir)) || !directoryStat(ownersDir)) return [];
  return fs.readdirSync(ownersDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && OWNER.test(entry.name));
}

function assertNoPending(ownersDir, canonical) {
  for (const { name } of ownerEntries(ownersDir)) {
    if (fs.lstatSync(path.join(ownersDir, name, JOURNAL), { throwIfNoEntry: false })) {
      throw Error(`Fighter source has an incomplete registration at ${canonical}. Wait for the writer or rerun a writing command to recover it.`);
    }
  }
}

function readRevision(ownersDir) {
  if (!directoryStat(path.dirname(ownersDir)) || !directoryStat(ownersDir)) return null;
  const revision = path.join(ownersDir, 'revision');
  if (!regularFileStat(revision)) return null;
  return fs.readFileSync(revision, 'utf8');
}

function withFighterSourceRead(artDir, read) {
  const canonical = canonicalPath(path.resolve(artDir));
  if (activeWriters.has(canonical) || activeReaders.has(canonical)) return read();
  const ownersDir = ownerDirectory(canonical);
  const revision = readRevision(ownersDir);
  assertNoPending(ownersDir, canonical);
  activeReaders.add(canonical);
  try {
    const result = read();
    assertNoPending(ownersDir, canonical);
    if (readRevision(ownersDir) !== revision) {
      throw Error(`Fighter source changed while reading ${canonical}. Retry with the latest source.`);
    }
    return result;
  } finally {
    activeReaders.delete(canonical);
  }
}

function sourceTarget(canonical, relative) {
  if (typeof relative !== 'string' || !SOURCE_FILE.test(relative)) {
    throw Error(`Registration output must be a fighter manifest or a move PNG/JSON inside the fighter directory: ${relative}`);
  }
  const target = path.join(canonical, relative);
  const parents = [];
  for (let dir = path.dirname(target); dir !== path.dirname(canonical); dir = path.dirname(dir)) {
    parents.push(dir);
  }
  const parentStats = parents.slice().reverse().map(directoryStat).reverse();
  const firstPresent = parentStats.findIndex(Boolean);
  const missing = firstPresent === -1 ? parents.length : firstPresent;
  return { target, parents, missing, stat: regularFileStat(target), device: parentStats[firstPresent]?.dev };
}

function storedJournal(claim) {
  return regularFileStat(path.join(claim, JOURNAL));
}

function syncDirectories(directories) {
  for (const dir of [...new Set(directories)].sort((a, b) => b.length - a.length)) {
    if (directoryStat(dir)) syncPath(dir);
  }
}

function publishState(temporary, destination, value) {
  fs.writeFileSync(temporary, value);
  syncPath(temporary);
  fs.renameSync(temporary, destination);
  syncPath(path.dirname(destination));
}

function restoreRegistration(canonical, claim) {
  if (!storedJournal(claim)) return;
  const journal = path.join(claim, JOURNAL);
  const { version, files } = JSON.parse(fs.readFileSync(journal, 'utf8'));
  const invalid = () => Error(`Invalid fighter registration journal: ${journal}`);
  if (version !== 1 || !Array.isArray(files) || !files.length) throw invalid();

  const seen = new Set();
  const changes = files.map(({ relative, size, missing }, index) => {
    if (seen.has(relative) || (size !== null && (!Number.isSafeInteger(size) || size < 0))) throw invalid();
    seen.add(relative);
    const { target, parents, stat } = sourceTarget(canonical, relative);
    if (!Number.isSafeInteger(missing) || missing < 0 || missing > parents.length || (size !== null && missing)) throw invalid();
    const backup = path.join(claim, `backup-${index}`);
    if (size !== null && regularFileStat(backup)?.size !== size) {
      throw Error(`Missing or incomplete fighter registration backup: ${backup}`);
    }
    return { target, parents, missing, backup, stat, size };
  });

  const restore = path.join(claim, 'restore-next');
  for (const { target, backup, size, stat } of changes.reverse()) {
    if (size === null) {
      if (stat) fs.unlinkSync(target);
    } else {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (regularFileStat(restore)) fs.unlinkSync(restore);
      fs.linkSync(backup, restore);
      fs.renameSync(restore, target);
    }
  }
  const created = new Set(changes.flatMap(({ parents, missing }) => parents.slice(0, missing)));
  for (const dir of [...created].sort((a, b) => b.length - a.length)) {
    if (directoryStat(dir)) fs.rmdirSync(dir);
  }
  syncDirectories([path.dirname(canonical), ...changes.flatMap(({ parents }) => parents)]);
  fs.unlinkSync(journal);
  syncPath(claim);
}

function registrationFor(artDir, canonical, claim) {
  const files = [];
  const saved = new Set();
  const directories = new Set([path.dirname(canonical)]);
  const claimDevice = directoryStat(claim).dev;

  const snapshot = paths => {
    const additions = [];
    for (const file of paths) {
      const relative = path.relative(artDir, path.resolve(file));
      if (saved.has(relative)) continue;
      const { target, parents, missing, stat, device } = sourceTarget(canonical, relative);
      if (device !== undefined && device !== claimDevice) {
        throw Error(`Registration output is on a different filesystem from its transaction: ${target}`);
      }
      const size = stat ? stat.size : null;
      if (stat) {
        const backup = path.join(claim, `backup-${files.length + additions.length}`);
        fs.copyFileSync(target, backup);
        syncPath(backup);
      }
      additions.push({ relative, size, missing });
      saved.add(relative);
      for (const dir of parents) directories.add(dir);
    }
    if (!additions.length) return;
    const first = files.length === 0;
    files.push(...additions);
    const journal = path.join(claim, JOURNAL);
    publishState(path.join(claim, 'journal-next'), journal, JSON.stringify({ version: 1, files }));

    if (first) {
      // Readers pin this revision over their source reads, including any intervening rollback.
      const ownersDir = path.dirname(claim);
      const revision = path.join(ownersDir, 'revision');
      publishState(path.join(claim, 'revision-next'), revision, randomUUID());
      syncPath(path.dirname(ownersDir));
      syncPath(path.dirname(canonical));
    }
  };

  const writeFile = (file, content) => {
    snapshot([file]);
    const { target } = sourceTarget(canonical, path.relative(artDir, path.resolve(file)));
    const next = path.join(claim, 'write-next');
    fs.writeFileSync(next, content);
    syncPath(next);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.renameSync(next, target);
  };

  const commit = () => {
    if (!files.length) return;
    syncDirectories(directories);
    fs.unlinkSync(path.join(claim, JOURNAL));
    try {
      syncPath(claim);
    } catch (error) {
      throw Error(`Fighter registration committed at ${canonical}, but syncing the commit marker failed: ${error.message}`, { cause: error });
    }
  };
  return { owner: { artDir, snapshot, writeFile }, commit };
}

function withFighterRegistration(artDirectory, write) {
  const artDir = path.resolve(artDirectory);
  const canonical = canonicalPath(artDir);
  const ownersDir = ownerDirectory(canonical);
  for (const dir of [path.dirname(ownersDir), ownersDir]) {
    if (!directoryStat(dir)) {
      try { fs.mkdirSync(dir, { recursive: true }); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
      directoryStat(dir);
    }
  }
  const claim = fs.mkdtempSync(path.join(ownersDir, `${process.pid}-`));
  let retained = false;
  try {
    // Publish before scanning so any later contender sees the active claim.
    const entries = ownerEntries(ownersDir);
    const { alive } = listWriteContenders(entries, path.basename(claim), OWNER);
    const active = alive.find(({ name }) => !regularFileStat(path.join(ownersDir, name, RELEASED)));
    if (active) {
      const error = Error(`Fighter registration is busy at ${canonical} (PID ${active.pid}). Retry after that process finishes.`);
      error.code = 'FIGHTER_REGISTRATION_BUSY';
      throw error;
    }
    for (const { name } of entries) {
      const oldClaim = path.join(ownersDir, name);
      if (oldClaim === claim) continue;
      try {
        restoreRegistration(canonical, oldClaim);
      } catch (error) {
        throw Error(`Cannot recover fighter registration at ${oldClaim}: ${error.message}`, { cause: error });
      }
      fs.rmSync(oldClaim, { recursive: true, force: true });
    }

    const { owner, commit } = registrationFor(artDir, canonical, claim);
    activeWriters.add(canonical);
    try {
      const result = write(owner);
      commit();
      return result;
    } catch (error) {
      try {
        restoreRegistration(canonical, claim);
      } catch (rollbackError) {
        retained = true;
        const errors = [error, rollbackError];
        try { fs.writeFileSync(path.join(claim, RELEASED), '', { flag: 'wx' }); }
        catch (releaseError) { errors.push(releaseError); }
        throw new AggregateError(errors,
          `Fighter registration failed and rollback is incomplete at ${claim}: ${errors.map(failure => failure.message).join('. ')}`);
      }
      throw error;
    } finally {
      activeWriters.delete(canonical);
    }
  } finally {
    if (!retained) fs.rmSync(claim, { recursive: true, force: true });
  }
}

function entriesIn(directory) {
  try {
    return fs.readdirSync(directory);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return [];
  }
}

function captureFighterSourceState(artDir) {
  return withFighterSourceRead(artDir, () => readFighterSourceState(artDir));
}

function readFighterSourceState(artDir) {
  const files = ['fighter.json', 'layout.json', 'guard.webp'].map(file => path.join(artDir, file));
  const framesDir = path.join(artDir, 'frames');
  for (const move of entriesIn(framesDir)) {
    const moveDir = path.join(framesDir, move);
    if (!fs.statSync(moveDir, { throwIfNoEntry: false })?.isDirectory()) continue;
    for (const name of entriesIn(moveDir)) {
      if (name === 'move.json' || /\.png$/i.test(name)) files.push(path.join(moveDir, name));
    }
  }
  return new Map(files.map(file => {
    const stat = fs.statSync(file, { bigint: true, throwIfNoEntry: false });
    const identity = stat ? `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}` : null;
    return [file, identity];
  }));
}

function assertFighterSourceUnchanged(artDir, before) {
  const after = captureFighterSourceState(artDir);
  for (const file of new Set([...before.keys(), ...after.keys()])) {
    if (before.get(file) !== after.get(file)) {
      throw Error(`Fighter source changed while preparing this edit (${file}). Generate fresh references before applying.`);
    }
  }
}

module.exports = { withFighterRegistration, withFighterSourceRead, captureFighterSourceState, assertFighterSourceUnchanged };
