// node scripts/browser-use/motion.js [fighter [group]]
// The full check exercises both builds. A focused check loads the local
// draft over the standalone build, just like the artist's animation page.
const { createServer } = require('node:http');
const { createReadStream, copyFileSync, mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, extname } = require('node:path');
const { promisify } = require('node:util');
const run = promisify(require('node:child_process').execFile);
const root = join(__dirname, '../..');
const [fighter, group = 'all'] = process.argv.slice(2);
if (process.argv.length > 4 || (fighter !== undefined && !/^[a-z][a-z0-9]*$/.test(fighter))) {
  throw Error('Usage: node scripts/browser-use/motion.js [fighter [group]]');
}

const files = new Set(['/test/animation.html', '/test/fighter-render.html', '/test/strike-check.js',
  '/test/footwork-check.js', '/test/motion-check.js', '/test/voices.js', '/src/audio.js',
   '/dist/fart-fighters.html', '/dist/artifact.html']);
if (fighter) for (const suffix of ['.js', '-frames.js', '.webp']) files.add('/src/' + fighter + suffix);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.webp': 'image/webp' };
const server = createServer((req, res) => {
  const path = req.url.split('?')[0];
  if (path === '/favicon.ico') return res.writeHead(204).end();
  if (!files.has(path)) return res.writeHead(404).end();
  res.setHeader('Content-Type', types[extname(path)]);
  const stream = createReadStream(join(root, path));
  res.on('close', () => stream.destroy());
  stream.on('error', () => res.headersSent ? res.destroy() : res.writeHead(404).end());
  stream.pipe(res);
});

const cancel = new AbortController();
function interrupt(code) {
  if (cancel.signal.aborted) return;
  process.exitCode = code;
  cancel.abort();
}
process.on('SIGINT', () => interrupt(130));
process.on('SIGTERM', () => interrupt(143));

function failure(error, prefix = '') {
  console.error(prefix + (error.stdout || error.message));
  process.exitCode ||= 1;
}

async function check() {
  // Keep the test page and its cleanup separate from an artist's open preview.
  const workspace = mkdtempSync(join(tmpdir(), 'fighter-motion-'));
  async function browser(command, ...args) {
    if (command !== 'clean') cancel.signal.throwIfAborted();
    // Let startup register its session before cleanup looks for it.
    const signal = command === 'open' || command === 'clean' ? undefined : cancel.signal;
    const { stdout } = await run('browser-use', ['--json', command, workspace, ...args], {
      cwd: root, timeout: command === 'wait' ? 130000 : 30000, killSignal: 'SIGKILL', signal
    });
    const result = JSON.parse(stdout);
    if (!result.ok) throw Error(result.error);
    return result.data;
  }
  try {
    copyFileSync(join(root, 'browser.config.mjs'), join(workspace, 'browser.config.mjs'));
    const path = fighter ? '/test/animation.html?fighter=' + fighter + '&draft&motion=' + encodeURIComponent(group)
      : '/test/fighter-render.html';
    const { current } = await browser('open', 'http://127.0.0.1:' + server.address().port + path, '--no-summary');
    const page = ['--page', current.pageId];
    const selector = fighter ? 'body > pre' : '#status';
    await browser('wait', ...page, '--selector', selector + ':text-matches("^(PASS|FAIL)")', '--timeout-ms', '120000');
    const { value } = await browser('locator-read', ...page, '--selector', selector, '--operation', 'innerText');
    if (!value.startsWith('PASS')) throw Error(value);
    await browser('assert-no-page-errors', ...page);
    return value;
  } catch (error) {
    if (!cancel.signal.aborted) failure(error);
  } finally {
    await browser('clean').catch(error => failure(error, 'Browser cleanup failed. '));
    rmSync(workspace, { recursive: true, force: true });
  }
}

server.listen(0, '127.0.0.1', async () => {
  try {
    const result = await check();
    if (!process.exitCode) console.log(result);
  } catch (error) {
    failure(error);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
