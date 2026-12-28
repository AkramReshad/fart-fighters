'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const REPO_ROOT = path.resolve(__dirname, '../../..');
const BROWSER_RUNTIME_MODULES = path.join(
  process.env.BROWSER_RUNTIME_DIR || path.join(os.homedir(), 'src', 'browser-runtime'), 'node_modules'
);

const ROSTER_ORIG5 = ['rex', 'gas', 'vip', 'kir', 'tit'];
const ROSTER_NEWER10 = ['wiz', 'hip', 'bee', 'bot', 'pep', 'pin', 'bri', 'sku', 'hon', 'mag'];
const ROSTER_ALL = [...ROSTER_ORIG5, ...ROSTER_NEWER10];
const COVERED_MOVES = ['walk', 'walk-stop', 'guard', 'jump', 'jab', 'kick'];
const ARCHETYPES = ['agile', 'standard', 'heavy', 'quirky'];
const QC_MOVES = ['walk_fwd', 'walk_back', 'walk_stop', 'jab', 'kick', 'specials'];
const RUBRIC_KEYS = [
  'foot_lock',
  'leg_alternation',
  'hip_head_arc',
  'volume_consistency',
  'silhouette_readability',
  'weight_vs_reference'
];

const PHASES = Object.freeze({
  baseline: 0,
  A: 1,
  B: 2,
  C: 3,
  D: 4,
  all: 4
});

function getPhase() {
  const raw = (process.env.FF_E2E_PHASE || 'all').trim();
  if (!Object.hasOwn(PHASES, raw)) {
    throw new Error(`Invalid FF_E2E_PHASE "${raw}". Expected baseline, A, B, C, D, or all.`);
  }
  return raw;
}

function phaseActive(requiredPhase = 'all') {
  const current = getPhase();
  if (!Object.hasOwn(PHASES, requiredPhase)) {
    throw new Error(`Invalid required phase "${requiredPhase}".`);
  }
  return PHASES[current] >= PHASES[requiredPhase];
}

function requirePhase(t, requiredPhase) {
  if (phaseActive(requiredPhase)) return true;
  t.skip(`Gated: requires phase ${requiredPhase} (current FF_E2E_PHASE=${getPhase()})`);
  return false;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.svg': 'image/svg+xml'
};

async function startStaticServer(rootDir = REPO_ROOT, { publicBuild = false } = {}) {
  if (publicBuild && !fs.lstatSync(rootDir).isDirectory()) throw Error('Expected a real hosted output directory');
  const resolvedRoot = fs.realpathSync(rootDir);
  const allowedPath = publicBuild
    ? /^(?:index\.html|[a-z][a-z0-9]*-[a-f0-9]{16}\.webp)$/
    : /^(?:index\.html$|(?:test|src|dist)\/)/;
  const server = http.createServer((req, res) => {
    try {
      if (req.headers.host !== '127.0.0.1:' + server.address().port) {
        res.writeHead(403).end();
        return;
      }
      const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);
      if (reqPath === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
      }
      const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
      const fullPath = path.resolve(resolvedRoot, rel);
      if (!allowedPath.test(rel) ||
          rel.split(/[\\/]/).some(segment => segment.startsWith('.')) ||
          !fullPath.startsWith(resolvedRoot + path.sep)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      if (!fs.existsSync(fullPath) || fs.realpathSync(fullPath) !== fullPath || !fs.statSync(fullPath).isFile()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
      res.setHeader('Cache-Control', 'no-store');
      const stream = fs.createReadStream(fullPath);
      stream.on('error', () => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
      res.on('close', () => stream.destroy());
      stream.pipe(res);
    } catch {
      if (!res.headersSent) res.writeHead(400);
      res.end('Bad request');
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const { port } = server.address();
  return {
    server,
    port,
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    })
  };
}

function loadPlaywright() {
  try {
    return require('playwright');
  } catch {
    return require(path.join(BROWSER_RUNTIME_MODULES, 'playwright'));
  }
}

const activeBrowsers = new Set();
let cleanupHookInstalled = false;

function installProcessCleanup() {
  if (cleanupHookInstalled) return;
  cleanupHookInstalled = true;
  const closeAll = async (sig) => {
    const browsers = [...activeBrowsers];
    activeBrowsers.clear();
    await Promise.allSettled(browsers.map((b) => b.close().catch(() => {})));
    process.exit(128 + (sig === 'SIGINT' ? 2 : 15));
  };
  process.once('SIGINT', () => { closeAll('SIGINT'); });
  process.once('SIGTERM', () => { closeAll('SIGTERM'); });
}

async function launchSilentBrowser(extraArgs = []) {
  installProcessCleanup();
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--mute-audio',
      '--autoplay-policy=no-user-gesture-required',
      '--disable-renderer-backgrounding',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      ...extraArgs
    ]
  });
  activeBrowsers.add(browser);
  const origClose = browser.close.bind(browser);
  browser.close = async () => {
    activeBrowsers.delete(browser);
    await origClose();
  };
  return browser;
}

async function installSilentProbes(context) {
  await context.addInitScript(() => {
    window.__ffSpeechCalls = [];
    window.__ffAudioCtxConstructions = 0;
    const origSpeak = window.speechSynthesis?.speak?.bind(window.speechSynthesis);
    try {
      const synthProxy = {
        speak(u) {
          window.__ffSpeechCalls.push(u?.text ?? String(u ?? ''));
        },
        cancel() {},
        getVoices() { return []; }
      };
      Object.defineProperty(window, 'speechSynthesis', {
        configurable: true,
        value: synthProxy
      });
    } catch {
      if (origSpeak && window.speechSynthesis) {
        window.speechSynthesis.speak = (u) => {
          window.__ffSpeechCalls.push(u?.text ?? String(u ?? ''));
        };
      }
    }
    if (typeof window.AudioContext === 'function') {
      const RealAC = window.AudioContext;
      window.AudioContext = class extends RealAC {
        constructor(...args) {
          super(...args);
          window.__ffAudioCtxConstructions++;
        }
      };
    }
    if (typeof window.webkitAudioContext === 'function') {
      const RealWAC = window.webkitAudioContext;
      window.webkitAudioContext = class extends RealWAC {
        constructor(...args) {
          super(...args);
          window.__ffAudioCtxConstructions++;
        }
      };
    }
  });
}

async function assertPageSilent(page) {
  const probe = await page.evaluate(() => {
    const readWin = (w) => {
      if (!w) return null;
      const audio = w.FF?.audio;
      return {
        hasAudio: Boolean(audio),
        muted: audio ? audio.isMuted() : true,
        ctxNull: audio ? audio._ctx === null : true,
        speechCalls: Array.isArray(w.__ffSpeechCalls) ? w.__ffSpeechCalls.slice() : [],
        ctxCount: w.__ffAudioCtxConstructions || 0
      };
    };
    const top = readWin(window);
    const iframes = Array.from(document.querySelectorAll('iframe')).map((f) => {
      try { return readWin(f.contentWindow); } catch { return null; }
    }).filter(Boolean);
    return { top, iframes };
  });
  assert.deepEqual(probe.top.speechCalls, [], 'Unexpected speechSynthesis calls on main window');
  assert.equal(probe.top.ctxCount, 0, 'Expected 0 AudioContext constructions on main window');
  if (probe.top.hasAudio) {
    assert.equal(probe.top.muted, true, 'FF.audio.isMuted() must be true by default');
    assert.equal(probe.top.ctxNull, true, 'FF.audio._ctx must remain null while muted');
  }
  for (const child of probe.iframes) {
    assert.deepEqual(child.speechCalls, [], 'Unexpected speechSynthesis calls in iframe');
    assert.equal(child.ctxCount, 0, 'Expected 0 AudioContext constructions in iframe');
    if (child.hasAudio) {
      assert.equal(child.muted, true, 'Iframe FF.audio.isMuted() must be true by default');
      assert.equal(child.ctxNull, true, 'Iframe FF.audio._ctx must remain null while muted');
    }
  }
}

async function openSilentPage(browser, url, opts = {}) {
  const contextOpts = {};
  if (opts.viewport) contextOpts.viewport = opts.viewport;
  if (opts.hasTouch !== undefined) contextOpts.hasTouch = opts.hasTouch;
  if (opts.isMobile !== undefined) contextOpts.isMobile = opts.isMobile;
  if (opts.deviceScaleFactor !== undefined) contextOpts.deviceScaleFactor = opts.deviceScaleFactor;
  if (opts.serviceWorkers !== undefined) contextOpts.serviceWorkers = opts.serviceWorkers;

  const context = await browser.newContext(contextOpts);
  if (!opts.skipInitProbe) {
    await installSilentProbes(context);
  }
  await opts.prepareContext?.(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => {
    errors.push(`pageerror: ${err.message}`);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (opts.ignoreConsoleError && opts.ignoreConsoleError(txt)) return;
      errors.push(`console.error: ${txt}`);
    }
  });
  await page.goto(url, { waitUntil: opts.waitUntil || 'domcontentloaded', timeout: opts.timeout || 30000 });

  return {
    context,
    page,
    errors,
    assertClean() {
      assert.deepEqual(errors, [], `Expected 0 page/console errors, got:\n${errors.join('\n')}`);
    },
    async assertSilent() {
      await assertPageSilent(page);
    },
    async close() {
      await context.close();
    }
  };
}

async function withBrowserSession(fn, { rootDir = REPO_ROOT, publicBuild = false } = {}) {
  const srv = await startStaticServer(rootDir, { publicBuild });
  let browser;
  try {
    browser = await launchSilentBrowser();
    return await fn({
      server: srv,
      serverUrl: srv.url,
      browser,
      openPage: (relOrUrl, opts) => {
        const target = /^https?:\/\//.test(relOrUrl) ? relOrUrl : `${srv.url}${relOrUrl.startsWith('/') ? '' : '/'}${relOrUrl}`;
        return openSilentPage(browser, target, opts);
      }
    });
  } finally {
    await browser?.close().catch(() => {});
    await srv.close().catch(() => {});
  }
}

function loadRuntimeVm(files, hooks = {}, rootDir = REPO_ROOT) {
  const context = vm.createContext({
    console,
    Math,
    Number,
    String,
    Array,
    Object,
    Map,
    Set,
    JSON,
    Uint8Array,
    Int16Array,
    Uint8ClampedArray,
    Buffer,
    Error,
    setImmediate,
    ...hooks
  });
  context.window = context;
  context.globalThis = context;
  context.FF = context.FF || {};
  for (const name of files) {
    const filename = name.endsWith('.js')
      ? path.join(rootDir, 'src', name)
      : path.join(rootDir, 'src', `${name}.js`);
    vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename });
  }
  return context.FF;
}

function loadSimVm(rootDir = REPO_ROOT) {
  return loadRuntimeVm(['sim'], {}, rootDir).sim;
}

module.exports = {
  REPO_ROOT,
  BROWSER_RUNTIME_MODULES,
  ROSTER_ORIG5,
  ROSTER_NEWER10,
  ROSTER_ALL,
  COVERED_MOVES,
  ARCHETYPES,
  QC_MOVES,
  RUBRIC_KEYS,
  PHASES,
  getPhase,
  phaseActive,
  requirePhase,
  startStaticServer,
  loadPlaywright,
  launchSilentBrowser,
  installSilentProbes,
  assertPageSilent,
  openSilentPage,
  withBrowserSession,
  loadRuntimeVm,
  loadSimVm
};
