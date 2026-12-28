#!/usr/bin/env node
// node scripts/browser-use/qc.js <id> [--ref <id>] [--moves <csv>] [--out-dir <dir>] [--draft] [--left] [--wall [self]] [--screenshot] [--capture]
// Verifies side-by-side QC rendering via browser-use (--mute-audio via browser.config.mjs)
// and optionally delegates full 1x/0.25x MP4, onion-skin, and stride-strip capture to tools/qc/capture.js.

const { copyFileSync, mkdirSync, mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { promisify } = require('node:util');
const run = promisify(require('node:child_process').execFile);
const { runCapture, parseCli: parseCaptureCli, startStaticServer: startServer } = require('../../tools/qc/capture.js');

const root = join(__dirname, '../..');

function parseQcCli(argv) {
  let screenshot = false;
  let capture = false;
  const forwarded = [];
  for (const arg of argv.slice(2)) {
    if (arg === '--screenshot') screenshot = true;
    else if (arg === '--capture') capture = true;
    else forwarded.push(arg);
  }
  const opts = parseCaptureCli(['node', 'qc.js', ...forwarded]);
  if (!opts.ref) opts.ref = opts.fighter === 'rex' ? 'vip' : 'rex';
  opts.outDir = resolve(opts.outDir || join(opts.rootDir || root, 'artifacts', 'qc', opts.fighter));
  opts.screenshot = screenshot;
  opts.capture = capture;
  return opts;
}

async function verifyWithBrowserUse(opts, port, signal) {
  const workspace = mkdtempSync(join(tmpdir(), 'fighter-qc-'));
  async function browser(command, ...args) {
    if (command !== 'clean') signal.throwIfAborted();
    const { stdout } = await run('browser-use', ['--json', command, workspace, ...args], {
      cwd: root,
      timeout: command === 'wait' ? 60000 : 30000,
      killSignal: 'SIGKILL',
      signal: command === 'open' || command === 'clean' ? undefined : signal
    });
    const result = JSON.parse(stdout);
    if (!result.ok) throw Error(result.error);
    return result.data;
  }

  const screenshots = [];
  const checkedMoves = [];
  try {
    copyFileSync(join(root, 'browser.config.mjs'), join(workspace, 'browser.config.mjs'));
    if (opts.screenshot) mkdirSync(opts.outDir, { recursive: true });

    const movesToVerify = (opts.capture && !opts.screenshot) ? opts.moves.slice(0, 1) : opts.moves;

    for (const move of movesToVerify) {
      const params = new URLSearchParams({
        fighter: opts.fighter,
        compare: opts.ref,
        play: move
      });
      if (opts.draft) params.set('draft', '1');
      if (opts.left) params.set('left', '1');
      if (opts.wall === 'self') params.set('wall', 'self');
      else if (opts.wall) params.set('wall', '1');

      const url = `http://127.0.0.1:${port}/test/animation.html?${params.toString()}`;
      const { current } = await browser('open', url, '--no-summary');
      const page = ['--page', current.pageId];

      await browser('wait', ...page, '--selector', 'iframe', '--state', 'visible', '--timeout-ms', '30000');
      let childFrame = null;
      const frameDeadline = Date.now() + 15000;
      while (Date.now() < frameDeadline) {
        signal.throwIfAborted();
        const bodyText = await browser('locator-read', ...page, '--selector', 'body', '--operation', 'innerText');
        const bodyVal = String(bodyText.value || '');
        if (bodyVal.startsWith('FAIL')) {
          throw Error(bodyVal);
        }
        const frameList = await browser('frames', ...page);
        childFrame = (frameList.frames || []).find(f => (f.url || '').includes('fart-fighters.html')) || null;
        if (childFrame) break;
        await new Promise(r => setTimeout(r, 250));
      }
      if (!childFrame) {
        const bodyText = await browser('locator-read', ...page, '--selector', 'body', '--operation', 'innerText').catch(() => ({ value: '' }));
        throw Error(`Child iframe for fart-fighters.html did not load; body text: ${String(bodyText.value || '').trim() || '(empty)'}`);
      }
      await browser('wait', ...page, '--frame', childFrame.frameId, '--selector', '#ff-qc-style', '--state', 'attached', '--timeout-ms', '30000');
      await browser('wait', ...page, '--frame', childFrame.frameId, '--selector', '#game', '--state', 'visible', '--timeout-ms', '30000');
      const postBodyText = await browser('locator-read', ...page, '--selector', 'body', '--operation', 'innerText');
      if (String(postBodyText.value || '').startsWith('FAIL')) {
        throw Error(postBodyText.value);
      }
      const box = await browser('locator-read', ...page, '--frame', childFrame.frameId, '--selector', '#game', '--operation', 'boundingBox');
      const width = box.value?.width ?? 0;
      if (width < 1280) {
        throw Error(`Expected side-by-side #game width >= 1280, got ${width}`);
      }
      await browser('assert-no-page-errors', ...page);

      if (opts.screenshot) {
        const outPng = join(opts.outDir, `${opts.fighter}_${move}_compare.png`);
        await browser('screenshot', ...page, '--output', outPng);
        screenshots.push(outPng);
      }
      checkedMoves.push(move);
    }
    return { fighter: opts.fighter, ref: opts.ref, checkedMoves, screenshots };
  } finally {
    await browser('clean').catch(err => console.error('Browser cleanup failed. ' + err.message));
    rmSync(workspace, { recursive: true, force: true });
  }
}

if (require.main === module) {
  (async () => {
    const cancel = new AbortController();
    const interrupt = signal => {
      if (cancel.signal.aborted) return;
      process.exitCode = signal === 'SIGINT' ? 130 : 143;
      cancel.abort();
    };
    process.on('SIGINT', interrupt);
    process.on('SIGTERM', interrupt);
    let server = null;
    try {
      const opts = parseQcCli(process.argv);
      server = await startServer(opts.rootDir);
      const browserResult = await verifyWithBrowserUse(opts, server.port, cancel.signal);
      let captureResult = null;
      if (opts.capture) {
        cancel.signal.throwIfAborted();
        await server.close();
        server = null;
        captureResult = await runCapture({ ...opts, signal: cancel.signal });
      }
      console.log(JSON.stringify({ ok: true, noVideoGeneration: true, browserResult, captureResult }, null, 2));
    } catch (err) {
      if (!cancel.signal.aborted) {
        console.error('QC CLI ERROR: ' + (err.stdout || err.message));
        process.exitCode = 1;
      }
    } finally {
      await server?.close();
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', interrupt);
    }
  })();
}

module.exports = { startServer, parseQcCli };
