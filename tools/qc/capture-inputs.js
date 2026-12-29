const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { createBundle } = require('../../build.js');
const { SHARED_MOTION, scriptDigest } = require('../fighter-atlas.js');
const { resolvePlaywright } = require('./capture.js');
const { digest } = require('./motion-inputs.js');

const REPO_ROOT = path.resolve(__dirname, '../..');
const STANDALONE = 'dist/fart-fighters.html';
const HARNESS = 'test/animation.html';
const BROWSER_CONFIG = 'browser.config.mjs';
const SHELL_MARKERS = new Set(['INSTALLATION_COMPLETE', 'DEPENDENCIES_VALIDATED']);
const CAPTURE_CODE = [
  'build.js',
  'scripts/browser-use/qc.js',
  'tools/fighter-atlas.js',
  'tools/fighter-registration.js',
  'tools/write-contenders.js',
  'tools/qc/capture-inputs.js',
  'tools/qc/capture-reuse.js',
  'tools/qc/capture.js',
  'tools/qc/motion-inputs.js',
  'tools/qc/roster.js'
];

function fingerprint(values) {
  return digest(JSON.stringify(values));
}

function executable(name) {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    const file = path.resolve(dir, name);
    try {
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile()) return fs.realpathSync(file);
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) throw error;
    }
  }
  throw Error(`${name} is required on PATH for roster capture.`);
}

function commandOutput(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 10000 });
  if (result.error || result.status !== 0) {
    throw Error(`Could not identify capture tool ${command} ${args.join(' ')}`, { cause: result.error });
  }
  return result.stdout;
}

function readToolchain() {
  const fingerprints = new Map();
  const chunk = Buffer.alloc(1024 * 1024);
  function hashEntry(entry, { distribution, omitRootEntries } = {}) {
    const target = fs.realpathSync(entry);
    const root = distribution ?? target;
    const relative = path.relative(root, target);
    if (path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) {
      throw Error(`Capture tool file ${entry} resolved outside ${root}`);
    }
    if (fingerprints.get(target) === null) throw Error(`Circular capture tool directory at ${entry}`);
    if (fingerprints.has(target)) return fingerprints.get(target);
    const stat = fs.statSync(target);
    let identity;
    if (stat.isDirectory()) {
      const names = fs.readdirSync(target)
        .filter(name => relative || !omitRootEntries?.has(name)).sort();
      fingerprints.set(target, null);
      identity = fingerprint(names.map(name => [name, hashEntry(path.join(target, name), { distribution: root, omitRootEntries })]));
    } else {
      if (!stat.isFile()) throw Error(`Expected a capture tool file at ${target}`);
      const file = fs.openSync(target, 'r');
      const hash = createHash('sha256');
      try {
        let count;
        while ((count = fs.readSync(file, chunk)) > 0) hash.update(chunk.subarray(0, count));
        identity = hash.digest('hex');
      } finally {
        fs.closeSync(file);
      }
    }
    fingerprints.set(target, identity);
    return identity;
  }

  function playwright(entry) {
    const requireFromPlaywright = createRequire(entry);
    const playwrightDir = path.dirname(entry);
    const coreDir = path.dirname(requireFromPlaywright.resolve('playwright-core/package.json'));
    const install = commandOutput(process.execPath, [
      path.join(playwrightDir, 'cli.js'), 'install', '--dry-run', '--only-shell', 'chromium'
    ]);
    // Playwright's chromium.executablePath() identifies the headed browser.
    const shell = install.match(/^.*chromium-headless-shell[^\r\n]*\r?\n\s*Install location:\s*([^\r\n]+)/m)?.[1].trim();
    if (!shell || !fs.statSync(shell, { throwIfNoEntry: false })?.isDirectory()) {
      throw Error('Playwright Chromium headless shell is required for roster capture. Run playwright install chromium.');
    }
    // Playwright may create these markers on its first launch.
    return [hashEntry(playwrightDir), hashEntry(coreDir), hashEntry(shell, { omitRootEntries: SHELL_MARKERS })];
  }

  const browserUseEntry = executable('browser-use');
  const requireFromBrowserUse = createRequire(browserUseEntry);
  const browserSdk = requireFromBrowserUse.resolve('@browser-runtime/sdk');
  const browserProtocol = requireFromBrowserUse.resolve('@browser-runtime/protocol');
  const browserDaemon = createRequire(browserSdk).resolve('@browser-runtime/browserd/entrypoint');
  const verifierPlaywright = createRequire(browserDaemon).resolve('playwright');
  const capturePlaywright = resolvePlaywright();
  const ffmpeg = executable('ffmpeg');
  const env = ['LANG', 'LANGUAGE', 'LC_ALL', 'LC_CTYPE', 'LC_MESSAGES', 'TZ', 'NODE_OPTIONS', 'DYLD_LIBRARY_PATH', 'LD_LIBRARY_PATH'];
  return {
    platform: [process.platform, process.arch, os.release(), os.version()],
    node: [process.versions, hashEntry(process.execPath)],
    browserUse: [browserUseEntry, ...[browserUseEntry, browserSdk, browserProtocol, browserDaemon]
      .map(file => hashEntry(path.dirname(file))), ...playwright(verifierPlaywright)],
    daemonNode: process.env.BROWSER_RUNTIME_DAEMON_NODE && hashEntry(process.env.BROWSER_RUNTIME_DAEMON_NODE),
    playwright: capturePlaywright === verifierPlaywright ? 'shared' : playwright(capturePlaywright),
    ffmpeg: [ffmpeg, hashEntry(ffmpeg), commandOutput(ffmpeg, ['-version'])],
    env: env.map(key => [key, process.env[key] ?? null])
  };
}

function readHarness(rootDir, files) {
  const html = fs.readFileSync(path.join(rootDir, HARNESS));
  files.set(HARNESS, html);
  for (const [, source] of html.toString('utf8').matchAll(/<script\b[^>]*\ssrc\s*=\s*["']([^"']+)["']/gi)) {
    const url = new URL(source, 'http://localhost/' + HARNESS);
    const entry = decodeURIComponent(url.pathname.slice(1));
    if (url.origin !== 'http://localhost' || !/^test\/(?:[\w-]+\/)*[\w.-]+\.m?js$/.test(entry)) {
      throw Error(`Unsupported animation harness script ${source}`);
    }
    files.set(entry, fs.readFileSync(path.join(rootDir, entry)));
  }
}

function recordFighterDataAccess(code, owner, fighters, dependencies) {
  for (const [, id] of code.matchAll(/\b([a-z][a-z0-9]*)(?:Frames|Meta)\b/g)) {
    if (id !== owner && fighters.has(id)) dependencies.add(id);
  }
}

// Controllers own their matching registry entry. This catches explicit uses of
// shared state outside that convention.
function hasSharedControllerBehavior(code, id) {
  for (const [, name] of code.matchAll(/\bFF\.([\w$]+)/g)) {
    if (!['cels', 'sim', 'stance', `${id}Frames`, `${id}Meta`].includes(name)) return true;
  }
  for (const [, name] of code.matchAll(/\b(?:cels|stance)\.register\(\s*(['"][a-z][a-z0-9]*['"])?/g)) {
    if (name?.slice(1, -1) !== id) return true;
  }
  return /\b(?:window|globalThis|document)\s*(?:\.|\[)|\bFF\s*\[/.test(code)
    || /\b(?:FF\.)?(?:cels|sim|stance)(?:\.[\w$]+)+\s*(?:[+*/-]?=(?!=|>)|\+\+|--)/.test(code);
}

function isPackedFighterData(code, id, isAtlas) {
  const lines = code.replace(/\r\n/g, '\n').split('\n').filter(line => line.trim() && !/^\s*\/\//.test(line));
  if (!lines.length) return false;
  try {
    if (isAtlas) {
      if (lines.shift() !== `FF.${id}Frames = {`) return false;
      const close = lines.indexOf('};');
      if (close < 1) return false;
      for (const line of lines.splice(0, close + 1).slice(0, -1)) {
        const property = /^  ([a-z_][\w]*): (.+?),?$/i.exec(line);
        if (!property || property[1] === '__proto__') return false;
        const value = JSON.parse(property[2]);
        if (property[1] === 'density' ? typeof value !== 'number' : !Array.isArray(value)) return false;
      }
    }
    if (!lines.length) return isAtlas;
    const prefix = `FF.${id}Meta = `;
    if (lines.length !== 1 || !lines[0].startsWith(prefix) || !lines[0].endsWith(';')) return false;
    return JSON.parse(lines[0].slice(prefix.length, -1))?.id === id;
  } catch (error) {
    if (error instanceof SyntaxError) return false;
    throw error;
  }
}

function readCaptureInputs(rootDir, { toolchain = readToolchain } = {}) {
  const dist = path.join(rootDir, STANDALONE);
  const stale = detail => Error(`${STANDALONE} ${detail}. Run node build.js before roster capture.`);
  if (!fs.statSync(dist, { throwIfNoEntry: false })?.isFile()) throw stale('is missing');
  const html = fs.readFileSync(dist);
  const { roster, blocks } = createBundle(rootDir);
  const fighters = new Map(roster.map(id => [id, {
    id, atlasGeneration: null, controllerSha256: null, moveMetaSha256: null
  }]));
  const fighterFiles = new Map(roster.flatMap(id => [
    [`${id}-frames.js`, [id, 'atlasGeneration']],
    [`${id}.js`, [id, 'controllerSha256']],
    [`${id}-meta.js`, [id, 'moveMetaSha256']]
  ]));
  const shared = {};
  const sharedBlocks = [];
  const sharedFighterData = new Set();
  const fighterData = [];
  let offset = 0;
  for (const block of blocks('standalone')) {
    const bytes = Buffer.from(block.html);
    const end = offset + bytes.length;
    if (!html.subarray(offset, end).equals(bytes)) throw stale(`does not match current source at ${block.file ?? 'bundle markup'}`);
    offset = end;
    const fighterFile = fighterFiles.get(block.file);
    if (fighterFile) {
      const [id, field] = fighterFile;
      const isAtlas = field === 'atlasGeneration';
      const code = isAtlas ? block.code.slice(0, block.code.lastIndexOf(`FF.${id}Frames.src =`)) : block.code;
      recordFighterDataAccess(code, id, fighters, sharedFighterData);
      const data = field !== 'controllerSha256';
      const shared = data ? !isPackedFighterData(code, id, isAtlas) : hasSharedControllerBehavior(code, id);
      if (shared) sharedBlocks.push([block.file, digest(bytes)]);
      else if (data) fighterData.push([id, block.file, digest(bytes)]);
      if (isAtlas) {
        // The builder already recomputed and verified the generation against the source pair.
        const generation = /^\s*\/\/ Generation ([a-f0-9]{64})\r?\n/.exec(code)?.[1];
        if (!generation) throw stale(`does not declare a usable atlas generation for ${id}`);
        fighters.get(id).atlasGeneration = generation;
      } else {
        fighters.get(id)[field] = scriptDigest(code);
      }
    } else {
      recordFighterDataAccess(block.code ?? block.html, null, fighters, sharedFighterData);
      if (SHARED_MOTION.includes(block.file)) shared[block.file] = scriptDigest(block.code);
      else sharedBlocks.push([block.file, digest(bytes)]);
    }
  }
  if (offset !== html.length) throw stale('does not match current source at the end of the bundle');

  const files = new Map();
  readHarness(rootDir, files);
  const browserConfig = fs.readFileSync(path.join(rootDir, BROWSER_CONFIG));
  const code = CAPTURE_CODE.map(file => [file, digest(fs.readFileSync(path.join(REPO_ROOT, file)))]);
  const harness = [...files].map(([file, bytes]) => [file, digest(bytes)]);
  for (const bytes of files.values()) recordFighterDataAccess(bytes.toString('utf8'), null, fighters, sharedFighterData);
  for (const [id, file, hash] of fighterData) {
    if (sharedFighterData.has(id)) sharedBlocks.push([file, hash]);
  }
  const environment = fingerprint([sharedBlocks, code, harness, digest(browserConfig), toolchain()]);
  const identity = fingerprint([environment, digest(html)]);

  files.set(STANDALONE, html);
  return {
    environment,
    identity,
    files,
    browserConfig,
    motionInputs(fighter, reference) {
      if (!fighters.has(fighter) || !fighters.has(reference)) return null;
      return { candidate: { ...fighters.get(fighter) }, reference: { ...fighters.get(reference) }, shared: { ...shared } };
    }
  };
}

module.exports = { readCaptureInputs };
