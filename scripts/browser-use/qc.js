#!/usr/bin/env node
// node scripts/browser-use/qc.js <id> [--ref <id>] [--moves <csv>] [--out-dir <dir>] [--draft] [--left] [--wall [self]] [--screenshot] [--capture]
// node scripts/browser-use/qc.js --roster --capture --jobs <count> [--out-dir <dir>] [--force]
// Verifies side-by-side QC rendering via browser-use (--mute-audio via browser.config.mjs)
// and optionally delegates full 1x/0.25x MP4, onion-skin, and stride-strip capture to tools/qc/capture.js.

const {
  lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync
} = require('node:fs');
const { availableParallelism, tmpdir } = require('node:os');
const { basename, join, resolve } = require('node:path');
const { performance } = require('node:perf_hooks');
const { parseArgs, promisify } = require('node:util');
const run = promisify(require('node:child_process').execFile);
const { captureLabelFontDigest, runCapture, parseCli: parseCaptureCli, startStaticServer: startServer } = require('../../tools/qc/capture.js');
const { digest } = require('../../tools/qc/motion-inputs.js');
const { ROSTER_ALL, ROSTER_NEWER10, ROSTER_ORIG5 } = require('../../tools/qc/roster.js');
const { listWriteContenders } = require('../../tools/write-contenders.js');

const root = join(__dirname, '../..');
const qcRoot = join(root, 'artifacts', 'qc');
const ROSTER_CLAIM = /^\.qc-roster-([1-9]\d*)-[a-zA-Z0-9]+$/;

function readRosterReference(fighter) {
  const evidenceDir = join(qcRoot, fighter);
  const evidencePath = join(evidenceDir, 'pose_telemetry.json');
  const evidence = JSON.parse(readFileSync(evidencePath, 'utf8'));
  const ref = evidence?.motionInputs?.reference?.id;
  const allowedRefs = ROSTER_NEWER10.includes(fighter) ? ROSTER_ORIG5 : ROSTER_ALL;
  if (evidence?.captureMode !== 'built' || evidence.motionInputs?.candidate?.id !== fighter
      || !allowedRefs.includes(ref) || ref === fighter) {
    throw Error(`Invalid release capture pairing in ${evidencePath}`);
  }
  const verdictPath = join(evidenceDir, 'critic_verdict.json');
  const verdictStat = lstatSync(verdictPath, { throwIfNoEntry: false });
  if (verdictStat) {
    if (!verdictStat.isFile()) throw Error(`Expected a regular critic verdict file at ${verdictPath}`);
    const verdict = JSON.parse(readFileSync(verdictPath, 'utf8'));
    if (verdict?.fighter !== fighter || verdict.reference !== ref) {
      throw Error(`Critic verdict in ${verdictPath} must identify ${fighter} vs ${ref} from built telemetry`);
    }
  }
  return ref;
}

function parseRosterCli(args) {
  const { values } = parseArgs({
    args,
    options: {
      roster: { type: 'boolean' },
      capture: { type: 'boolean' },
      force: { type: 'boolean', default: false },
      jobs: { type: 'string', multiple: true },
      'out-dir': { type: 'string', multiple: true }
    }
  });
  if (!values.capture) throw Error('--roster requires --capture');
  const maxJobs = Math.min(4, availableParallelism());
  const [jobCount] = values.jobs || [];
  const jobs = Number(jobCount);
  if (values.jobs?.length !== 1 || !/^[1-9]\d*$/.test(jobCount) || jobs > maxJobs) {
    throw Error(`--roster requires one --jobs value from 1 to ${maxJobs}`);
  }
  const [directory] = values['out-dir'] || [];
  if (values['out-dir']?.length > 1 || directory === '') {
    throw Error('--out-dir requires a single directory');
  }
  const outDir = resolve(directory || qcRoot);
  const fighters = ROSTER_ALL.map(fighter => {
    const ref = readRosterReference(fighter);
    const fighterOut = join(outDir, fighter);
    const stat = lstatSync(fighterOut, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) throw Error(`Expected a fighter output directory at ${fighterOut}`);
    return {
      ...parseCaptureCli(['node', 'qc.js', fighter]),
      ref,
      outDir: fighterOut,
      capture: true
    };
  });
  return { roster: true, rootDir: root, outDir, fighters, jobs, force: values.force };
}

function parseQcCli(argv) {
  const args = argv.slice(2);
  if (args.includes('--roster')) return parseRosterCli(args);
  let screenshot = false;
  let capture = false;
  const forwarded = [];
  for (const arg of args) {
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

async function verifyWithBrowserUse(opts, port, signal, browserConfig) {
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
    writeFileSync(join(workspace, 'browser.config.mjs'), browserConfig ?? readFileSync(join(root, 'browser.config.mjs')));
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

async function runRosterCapture({ fighters, jobs }, captureFighter, cancel) {
  const { signal } = cancel;
  const results = [];
  let next = 0;
  async function work() {
    while (!signal.aborted && next < fighters.length) {
      const index = next++;
      const opts = fighters[index];
      try {
        results[index] = await captureFighter(opts, signal);
      } catch (err) {
        const detail = err?.stdout || err?.message || String(err);
        cancel.abort(Error(`${opts.fighter}: ${detail}`, { cause: err }));
      }
    }
  }
  await Promise.all(Array.from({ length: jobs }, work));
  signal.throwIfAborted();
  return results;
}

async function withRosterOutput(outDir, capture) {
  mkdirSync(outDir, { recursive: true });
  const claim = mkdtempSync(join(outDir, `.qc-roster-${process.pid}-`));
  try {
    const entries = readdirSync(outDir, { withFileTypes: true });
    const { alive, dead } = listWriteContenders(entries, basename(claim), ROSTER_CLAIM);
    if (alive.length) {
      throw Error(`QC roster output directory is in use by process ${alive[0].pid}: ${outDir}`);
    }
    for (const { name } of dead) rmdirSync(join(outDir, name));
    return await capture();
  } finally {
    rmdirSync(claim);
  }
}

async function captureRoster(opts, cancel) {
  const started = performance.now();
  return withRosterOutput(opts.outDir, async () => {
    const { readCaptureInputs } = require('../../tools/qc/capture-inputs.js');
    cancel.signal.throwIfAborted();
    const inputs = readCaptureInputs(opts.rootDir);
    const labelFont = await captureLabelFontDigest(cancel.signal);
    cancel.signal.throwIfAborted();
    const environment = digest(JSON.stringify([inputs.environment, labelFont]));
    let verificationServer;
    let results;
    try {
      results = await runRosterCapture(opts, async (fighterOpts, signal) => {
        const fighterStarted = performance.now();
        const { fighter, ref } = fighterOpts;
        const result = await runCapture({
          ...fighterOpts,
          signal,
          captureFiles: inputs.files,
          reuse: {
            motionInputs: inputs.motionInputs(fighter, ref),
            environment,
            force: opts.force
          },
          verify: async moves => {
            const { port } = await (verificationServer ??= startServer(opts.rootDir, inputs.files));
            await verifyWithBrowserUse({ ...fighterOpts, moves }, port, signal, inputs.browserConfig);
          }
        });
        const counts = {
          moves: result.moves.length,
          captured: result.captured.length,
          revalidated: result.revalidated.length,
          reused: result.reused.length
        };
        const elapsedMs = Math.round(performance.now() - fighterStarted);
        console.error(`${fighter} vs ${ref}: ${counts.captured} captured, ${counts.revalidated} revalidated, ${counts.reused} reused in ${(elapsedMs / 1000).toFixed(1)}s`);
        return {
          verifyPublished: result.verifyPublished,
          summary: {
            fighter,
            ref,
            outDir: result.outDir,
            ...counts,
            capturedMoves: result.captured,
            revalidatedMoves: result.revalidated,
            elapsedMs
          }
        };
      }, cancel);
    } finally {
      const server = await verificationServer?.catch(() => null);
      await server?.close();
    }
    const currentLabelFont = await captureLabelFontDigest(cancel.signal);
    cancel.signal.throwIfAborted();
    if (readCaptureInputs(opts.rootDir).identity !== inputs.identity || currentLabelFont !== labelFont) {
      throw Error('QC capture inputs changed during the roster run. Rerun roster capture.');
    }
    const totals = { moves: 0, captured: 0, revalidated: 0, reused: 0 };
    const fighters = [];
    for (const { summary, verifyPublished } of results) {
      const { fighter, ref } = summary;
      if (readRosterReference(fighter) !== ref) {
        throw Error(`Release capture pairing for ${fighter} changed during the roster run. Rerun roster capture.`);
      }
      verifyPublished();
      fighters.push(summary);
      for (const field of Object.keys(totals)) totals[field] += summary[field];
    }
    return {
      ok: true,
      noVideoGeneration: true,
      jobs: opts.jobs,
      outDir: opts.outDir,
      ...totals,
      elapsedMs: Math.round(performance.now() - started),
      fighters
    };
  });
}

if (require.main === module) {
  (async () => {
    const cancel = new AbortController();
    const interrupt = signal => {
      if (cancel.signal.aborted) return;
      process.exitCode = signal === 'SIGINT' ? 130 : 143;
      cancel.abort(Error(`QC interrupted by ${signal}`));
    };
    process.on('SIGINT', interrupt);
    process.on('SIGTERM', interrupt);
    let server = null;
    try {
      const opts = parseQcCli(process.argv);
      if (opts.roster) {
        const result = await captureRoster(opts, cancel);
        console.log(JSON.stringify(result, null, 2));
        return;
      }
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
      if (!process.exitCode) {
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

module.exports = { startServer, parseQcCli, runRosterCapture };
