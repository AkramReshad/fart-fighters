// node scripts/browser-use/motion.js [fighter [group]] [--check] [--check-normals] [--feet] [--all-gates]
// node scripts/browser-use/motion.js fighter --stage
// The full check exercises both builds. A focused check loads the local
// draft over the standalone build, just like the artist's animation page.
const { createServer } = require('node:http');
const { createReadStream, copyFileSync, mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, extname } = require('node:path');
const { promisify } = require('node:util');
const run = promisify(require('node:child_process').execFile);
const root = join(__dirname, '../..');
const usage = 'Usage: node scripts/browser-use/motion.js [fighter [group]] [--check] [--check-normals] [--feet] [--all-gates]\n' +
  '   or: node scripts/browser-use/motion.js fighter --stage';

function parseMotionCli(argv) {
  const positionals = [];
  let wantCheck = false;
  let wantCheckNormals = false;
  let wantFeet = false;
  let allGates = false;
  let stage = false;
  for (const arg of argv.slice(2)) {
    if (arg === '--check') wantCheck = true;
    else if (arg === '--check-normals') wantCheckNormals = true;
    else if (arg === '--feet') wantFeet = true;
    else if (arg === '--all-gates') allGates = true;
    else if (arg === '--stage' && !stage) stage = true;
    else if (arg.startsWith('-')) {
      throw Error(usage);
    } else {
      positionals.push(arg);
    }
  }
  const [fighter, explicitGroup] = positionals;
  const group = explicitGroup || 'all';
  const hasGateFlag = wantCheck || wantCheckNormals || wantFeet || allGates;
  if (positionals.length > 2 || (fighter !== undefined && !/^[a-z][a-z0-9]*$/.test(fighter))) {
    throw Error(usage);
  }
  if (stage) {
    if (!fighter || explicitGroup !== undefined || hasGateFlag) throw Error(usage);
    return { fighter, group, gates: [{ name: 'stage', path: `/test/stage-motion.html?fighter=${fighter}`, selector: '#status' }] };
  }
  if (hasGateFlag && !fighter) {
    throw Error('Fighter ID is required when using --check, --check-normals, --feet, or --all-gates.');
  }

  let gates;
  if (!fighter) {
    gates = [{ name: 'render', path: '/test/fighter-render.html', selector: '#status' }];
  } else if (allGates) {
    gates = [{ name: 'motion', path: `/test/animation.html?fighter=${fighter}&draft&motion=${encodeURIComponent(group)}`, selector: 'body > pre' }];
    // The all motion group checks model continuity with its shared sampler.
    if (group !== 'all') {
      gates.push({ name: 'model-continuity', path: `/test/animation.html?fighter=${fighter}&draft&model-continuity`, selector: 'body > pre' });
    }
    gates.push(
      { name: 'feet', path: `/test/animation.html?fighter=${fighter}&draft&feet`, selector: 'body > pre' },
      { name: 'check', path: `/test/animation.html?fighter=${fighter}&draft&check`, selector: 'body > pre' },
      { name: 'check-normals', path: `/test/animation.html?fighter=${fighter}&draft&check=normals`, selector: 'body > pre' }
    );
  } else if (hasGateFlag) {
    gates = [];
    if (explicitGroup !== undefined) {
      gates.push({ name: 'motion', path: `/test/animation.html?fighter=${fighter}&draft&motion=${encodeURIComponent(group)}`, selector: 'body > pre' });
    }
    if (wantFeet) gates.push({ name: 'feet', path: `/test/animation.html?fighter=${fighter}&draft&feet`, selector: 'body > pre' });
    if (wantCheck) gates.push({ name: 'check', path: `/test/animation.html?fighter=${fighter}&draft&check`, selector: 'body > pre' });
    if (wantCheckNormals) gates.push({ name: 'check-normals', path: `/test/animation.html?fighter=${fighter}&draft&check=normals`, selector: 'body > pre' });
  } else {
    gates = [{ name: 'motion', path: `/test/animation.html?fighter=${fighter}&draft&motion=${encodeURIComponent(group)}`, selector: 'body > pre' }];
  }
  return { fighter, group, gates };
}

function createMotionServer(fighter) {
  const files = new Set(['/test/animation.html', '/test/fighter-render.html', '/test/strike-check.js',
    '/test/footwork-check.js', '/test/motion-check.js', '/test/guard-continuity.js',
    '/test/model-continuity.js', '/test/voices.js', '/src/audio.js',
    '/test/stage-motion.html', '/test/stage-motion.js',
    '/dist/fart-fighters.html', '/dist/artifact.html']);
  if (fighter) {
    for (const suffix of ['.js', '-frames.js', '-meta.js', '.webp']) files.add('/src/' + fighter + suffix);
  }
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.webp': 'image/webp' };
  return createServer((req, res) => {
    const path = req.url.split('?')[0];
    if (path === '/favicon.ico') return res.writeHead(204).end();
    if (!files.has(path)) return res.writeHead(404).end();
    res.setHeader('Content-Type', types[extname(path)]);
    const stream = createReadStream(join(root, path));
    res.on('close', () => stream.destroy());
    stream.on('error', error => {
      if (res.headersSent) return res.destroy();
      const optionalMetadata = error.code === 'ENOENT' && req.url.endsWith('-meta.js?optional=1');
      res.writeHead(optionalMetadata ? 204 : 404).end();
    });
    stream.pipe(res);
  });
}

function failure(error, prefix = '') {
  console.error(prefix + (error.stdout || error.message));
  process.exitCode ||= 1;
}

function motionGatePassed(gateName, value) {
  return gateName === 'feet' || gateName === 'check'
    ? (!/^FAIL\b/.test(value) && /(?:^|\n)PASS\b/.test(value))
    : value.startsWith('PASS');
}

async function check(gates, port, signal) {
  // Keep the test page and its cleanup separate from an artist's open preview.
  const workspace = mkdtempSync(join(tmpdir(), 'fighter-motion-'));
  async function browser(command, ...args) {
    if (command !== 'clean') signal.throwIfAborted();
    // Let startup register its session before cleanup looks for it.
    const { stdout } = await run('browser-use', ['--json', command, workspace, ...args], {
      cwd: root, timeout: command === 'locator-read' ? 130000 : 30000, killSignal: 'SIGKILL',
      signal: command === 'open' || command === 'clean' ? undefined : signal
    });
    const result = JSON.parse(stdout);
    if (!result.ok) throw Error(result.error);
    return result.data;
  }
  try {
    copyFileSync(join(root, 'browser.config.mjs'), join(workspace, 'browser.config.mjs'));
    const outputs = [];
    for (const gate of gates) {
      const url = 'http://127.0.0.1:' + port + gate.path;
      const { current } = await browser('open', url, '--no-summary');
      const page = ['--page', current.pageId];
      const matchPattern = gate.name === 'feet' || gate.name === 'check' ? 'PASS|FAIL' : '^(PASS|FAIL)';
      // The native locator waits for terminal text without capturing an ARIA summary.
      const { value } = await browser('locator-read', ...page, '--selector',
        `${gate.selector}:text-matches("${matchPattern}")`, '--operation', 'innerText', '--timeout-ms', '120000');
      if (!motionGatePassed(gate.name, value)) throw Error(gates.length > 1 ? `[${gate.name}] ${value}` : value);
      await browser('assert-no-page-errors', ...page);
      outputs.push({ name: gate.name, value });
    }
    return outputs.length === 1
      ? outputs[0].value
      : outputs.map(o => `[${o.name}]\n${o.value}`).join('\n\n');
  } finally {
    await browser('clean').catch(error => failure(error, 'Browser cleanup failed. '));
    rmSync(workspace, { recursive: true, force: true });
  }
}

async function main() {
  const { fighter, gates } = parseMotionCli(process.argv);
  const server = createMotionServer(fighter);
  const cancel = new AbortController();
  const interrupt = signal => {
    if (cancel.signal.aborted) return;
    process.exitCode = signal === 'SIGINT' ? 130 : 143;
    cancel.abort();
  };
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const result = await check(gates, server.address().port, cancel.signal);
    if (!process.exitCode) console.log(result);
  } catch (error) {
    if (!cancel.signal.aborted) failure(error);
  } finally {
    await new Promise(resolve => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
}

if (require.main === module) main().catch(error => failure(error));

module.exports = { parseMotionCli, motionGatePassed };
