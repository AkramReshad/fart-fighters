const fs = require('node:fs');
const path = require('node:path');
const { listWriteContenders } = require('./write-contenders.js');

const OUTPUT_CLAIM = /^\.image-output-([1-9]\d*)-[a-zA-Z0-9_]+$/;

function canonicalArtifactPath(file) {
  try {
    return fs.realpathSync.native(file);
  } catch (error) {
    if (error.code !== 'ENOENT' || fs.lstatSync(file, { throwIfNoEntry: false })) throw error;
    return path.join(canonicalArtifactPath(path.dirname(file)), path.basename(file));
  }
}

function artifactPath(base, canonicalBase, file) {
  const relative = path.relative(base, file);
  const canonical = canonicalArtifactPath(file);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) ||
      canonical !== path.join(canonicalBase, relative)) {
    throw Error(`Image output path escapes the approved output directory or traverses a symlink: ${file}`);
  }
  return canonical;
}

function withOutputClaims(directories, write) {
  const claims = [];
  try {
    for (const directory of directories) {
      fs.mkdirSync(directory, { recursive: true });
      const claim = fs.mkdtempSync(path.join(directory, `.image-output-${process.pid}-`));
      claims.push(claim);
      const entries = fs.readdirSync(directory, { withFileTypes: true });
      const { alive, dead } = listWriteContenders(entries, path.basename(claim), OUTPUT_CLAIM);
      if (alive.length) {
        const error = Error(`Image output directory is busy at ${directory} (PID ${alive[0].pid}). Retry after that process finishes.`);
        error.code = 'IMAGE_OUTPUT_BUSY';
        throw error;
      }
      for (const { name } of dead) {
        try {
          fs.rmdirSync(path.join(directory, name));
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
    }
    return write(claims);
  } finally {
    for (const claim of claims.reverse()) fs.rmdirSync(claim);
  }
}

function withImageOutputOwnership(outBase, fighterOutDir, jobs, mode, write) {
  const base = canonicalArtifactPath(outBase);
  const fighterDirectory = artifactPath(outBase, base, fighterOutDir);
  for (const subdir of ['raw', 'refs', 'prompts']) {
    artifactPath(outBase, base, path.join(fighterOutDir, subdir));
  }
  const rawRoot = path.join(fighterOutDir, 'raw');
  const canonicalRawRoot = path.join(fighterDirectory, 'raw');
  const directories = new Set([base, fighterDirectory]);
  for (const job of jobs) {
    const target = artifactPath(rawRoot, canonicalRawRoot, job.rawOutputPath);
    if (path.dirname(job.rawOutputPath) !== path.join(rawRoot, job.move) ||
        path.extname(target).toLowerCase() !== '.png') {
      throw Error(`Expected a raw PNG in the job's move directory: ${job.rawOutputPath}`);
    }
    const existing = fs.lstatSync(target, { throwIfNoEntry: false });
    if (existing && !existing.isFile()) throw Error(`Raw image output must be a regular file: ${target}`);
    const directory = path.dirname(target);
    const parent = fs.lstatSync(directory, { throwIfNoEntry: false });
    if (parent && !parent.isDirectory()) throw Error(`Raw image output directory is not a directory: ${directory}`);
    if (mode === 'api') directories.add(directory);
  }
  return withOutputClaims(directories, write);
}

module.exports = { withImageOutputOwnership };
