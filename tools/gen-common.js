// Shared CLI, validation, credential, template-path, and runner utilities
// for Fart Fighters generation, repair, and registration tools.

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { maybeLoadEnv } = require('./load-env.js');
const imageAspectRatios = require('./image-aspect-ratios.json');

const DEFAULT_GEMINI_IMAGE_MODEL = 'gemini-nano-banana-3';
const DEFAULT_OPENAI_IMAGE_MODEL = 'gpt-image-2.6-sunburst';

const UV_PKG_GOOGLE_GENAI = 'google-genai>=3.7.0,<4';
const UV_PKG_OPENAI = 'openai>=3,<4';
const UV_PKG_PILLOW = 'pillow>=10,<14';
const GEMINI_ENV_KEYS = ['GEMINI_API_KEY', 'GOOGLE_API_KEY'];
const API_ENV_KEYS = [...GEMINI_ENV_KEYS, 'OPENAI_API_KEY'];
const DEFAULT_RUNNER_TIMEOUT_MS = 600_000;
const PER_JOB_RUNNER_TIMEOUT_MS = 180_000;
const MAX_RUNNER_TIMEOUT_MS = 3_600_000;

const VALID_API_BACKENDS = new Set(['auto', 'interactions', 'generate_content', 'openai']);
const VALID_OPENAI_BACKGROUNDS = new Set(['transparent', 'opaque', 'auto']);
const VALID_OPENAI_QUALITIES = new Set(['low', 'medium', 'high', 'xhigh', 'max', 'auto']);

function resolveEffectiveApiBackend(model, apiBackend = 'auto') {
  const backend = apiBackend || 'auto';
  if (backend !== 'auto') return backend;
  if (typeof model === 'string' && model.startsWith('gpt-image')) {
    return 'openai';
  }
  return 'generate_content';
}

function validateApiOptions({
  mode,
  apiBackend = 'auto',
  openaiBackground,
  openaiQuality,
  concurrency,
  allowSkipMode = false
} = {}) {
  if (!allowSkipMode && mode !== 'manifest' && mode !== 'api') {
    throw Error(`Invalid --mode "${mode}". Expected manifest or api.`);
  }
  if (!VALID_API_BACKENDS.has(apiBackend)) {
    throw Error(`Invalid --api-backend "${apiBackend}". Expected auto, interactions, generate_content, or openai.`);
  }
  if (openaiBackground && !VALID_OPENAI_BACKGROUNDS.has(openaiBackground)) {
    throw Error(`Invalid --openai-background "${openaiBackground}". Expected transparent, opaque, or auto.`);
  }
  if (openaiQuality && !VALID_OPENAI_QUALITIES.has(openaiQuality)) {
    throw Error(`Invalid --openai-quality "${openaiQuality}". Expected low, medium, high, xhigh, max, or auto.`);
  }
  if (concurrency !== undefined) {
    if (!Number.isInteger(concurrency) || concurrency < 1) {
      throw Error(`Invalid --concurrency "${concurrency}". Expected positive integer >= 1.`);
    }
  }
}

function validateImageAspectRatio(aspectRatio, { model, apiBackend, openaiModel, noOpenaiFallback, apiEnv }) {
  const backend = resolveEffectiveApiBackend(model, apiBackend);
  const effectiveOpenaiModel = model.startsWith('gpt-image')
    ? model
    : openaiModel || process.env.FF_OPENAI_IMAGE_MODEL || DEFAULT_OPENAI_IMAGE_MODEL;
  const openaiRatios = effectiveOpenaiModel.startsWith('gpt-image-1')
    ? imageAspectRatios.openaiLegacy
    : Object.keys(imageAspectRatios.openaiSizes);
  const { gemini, geminiExtended } = imageAspectRatios;
  const geminiRatios = geminiExtended.modelPrefixes.some(prefix => model.startsWith(prefix))
    ? [...gemini, ...geminiExtended.ratios]
    : gemini;
  const supported = backend === 'openai' ? openaiRatios : geminiRatios;
  if (!supported.includes(aspectRatio)) {
    throw Error(`Unsupported --aspect-ratio "${aspectRatio}" for ${backend}. Expected ${supported.join(', ')}.`);
  }
  if (backend !== 'openai' && apiBackend === 'auto' && !noOpenaiFallback && apiEnv?.OPENAI_API_KEY
      && !openaiRatios.includes(aspectRatio)) {
    throw Error(`Unsupported --aspect-ratio "${aspectRatio}" for OpenAI fallback. Use --no-openai-fallback for a Gemini-only ratio.`);
  }
}

function assertApiCredentials({
  model,
  apiBackend = 'auto',
  fallbackHint = 'use --mode manifest for offline generation.',
  env = process.env
} = {}) {
  const effectiveBackend = resolveEffectiveApiBackend(model, apiBackend);
  if (effectiveBackend === 'openai') {
    if (!env.OPENAI_API_KEY) {
      throw Error(
        `OPENAI_API_KEY is not set in environment. Backend "openai" requires OPENAI_API_KEY; ${fallbackHint}`
      );
    }
  } else if (!(env.GEMINI_API_KEY || env.GOOGLE_API_KEY)) {
    throw Error(
      `GEMINI_API_KEY (or GOOGLE_API_KEY) is not set in environment. --mode api requires GEMINI_API_KEY; ${fallbackHint}`
    );
  }
  return effectiveBackend;
}

function prepareImageApiEnv({ rootDir, loadEnv, envFile, model, apiBackend, noOpenaiFallback, fallbackHint }) {
  const effectiveBackend = resolveEffectiveApiBackend(model, apiBackend);
  const allowedKeys = effectiveBackend === 'openai'
    ? ['OPENAI_API_KEY']
    : noOpenaiFallback ? GEMINI_ENV_KEYS : API_ENV_KEYS;
  const env = { ...process.env };
  for (const key of API_ENV_KEYS) {
    if (!allowedKeys.includes(key)) delete env[key];
  }
  maybeLoadEnv({ loadEnv, envFile, allowedKeys }, rootDir, env);
  assertApiCredentials({ model, apiBackend, fallbackHint, env });
  return env;
}

function imageRunnerPathOptions({ rootDir, artDir, templatesDir, outBase, fighterOutDir, anchor, jobs }) {
  return {
    referenceRoots: [
      path.join(rootDir, 'docs', 'design'),
      templatesDir,
      path.join(artDir, 'frames'),
      path.join(fighterOutDir, 'raw'),
      path.join(fighterOutDir, 'refs')
    ],
    referenceFiles: anchor ? [path.resolve(anchor)] : [],
    outputRoot: outBase,
    outputFiles: jobs.map(job => job.rawOutputPath)
  };
}

function buildRunnerArgs({
  rootDir,
  manifestPath,
  referenceRoots = [],
  referenceFiles = [],
  outputRoot,
  outputFiles = [],
  ownerClaims = [],
  model = DEFAULT_GEMINI_IMAGE_MODEL,
  apiBackend = 'auto',
  openaiModel,
  openaiBackground,
  openaiQuality,
  noOpenaiFallback = false,
  overwrite = false,
  concurrency
} = {}) {
  const candidateRunner = rootDir ? path.join(rootDir, 'tools', 'genai_image_runner.py') : null;
  const runner = (candidateRunner && fs.existsSync(candidateRunner))
    ? candidateRunner
    : path.join(__dirname, 'genai_image_runner.py');
  const effectiveBackend = resolveEffectiveApiBackend(model, apiBackend);
  const runnerArgs = ['run', '--no-project', '--python', '3.12'];

  if (effectiveBackend !== 'openai') {
    runnerArgs.push('--with', UV_PKG_GOOGLE_GENAI);
  }
  if (effectiveBackend === 'openai' || !noOpenaiFallback) {
    runnerArgs.push('--with', UV_PKG_OPENAI);
  }
  runnerArgs.push('--with', UV_PKG_PILLOW);

  runnerArgs.push(
    'python3', runner,
    '--manifest', manifestPath,
    '--model', model,
    '--backend', apiBackend
  );
  for (const dir of referenceRoots) runnerArgs.push('--reference-root', dir);
  for (const file of referenceFiles) runnerArgs.push('--reference-file', file);
  if (outputRoot) runnerArgs.push('--output-root', outputRoot);
  for (const file of outputFiles) runnerArgs.push('--output-file', file);
  for (const claim of ownerClaims) runnerArgs.push('--owner-claim', claim);
  if (openaiModel) runnerArgs.push('--openai-model', openaiModel);
  if (openaiBackground) runnerArgs.push('--openai-background', openaiBackground);
  if (openaiQuality) runnerArgs.push('--openai-quality', openaiQuality);
  if (noOpenaiFallback) runnerArgs.push('--no-openai-fallback');
  if (overwrite) runnerArgs.push('--overwrite');
  if (concurrency !== undefined) runnerArgs.push('--concurrency', String(concurrency));

  return runnerArgs;
}

function resolveRunnerTimeoutMs(opts = {}) {
  if (Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0) {
    return opts.timeoutMs;
  }
  if (Number.isInteger(opts.jobsCount) && opts.jobsCount > 0) {
    const conc = Math.max(1, Number.isInteger(opts.concurrency) ? opts.concurrency : 1);
    const waves = Math.ceil(opts.jobsCount / conc);
    return Math.min(MAX_RUNNER_TIMEOUT_MS, Math.max(DEFAULT_RUNNER_TIMEOUT_MS, waves * PER_JOB_RUNNER_TIMEOUT_MS));
  }
  return DEFAULT_RUNNER_TIMEOUT_MS;
}

function runImageRunner(opts) {
  const runnerArgs = buildRunnerArgs(opts);
  const timeout = resolveRunnerTimeoutMs(opts);
  execFileSync('uv', runnerArgs, {
    stdio: 'inherit',
    cwd: opts.rootDir,
    env: { ...(opts.env || process.env), FF_IMAGE_OWNER_PID: String(process.pid) },
    timeout
  });
  return runnerArgs;
}

function resolveTemplateMoveJson(templatesDir, archetype, move) {
  for (const segment of [archetype, move]) {
    if (typeof segment !== 'string' || !segment || segment === '.' || segment.includes('..') || /[\\/]/.test(segment)) {
      throw Error(`Invalid template path for ${archetype}/${move}`);
    }
  }
  const direct = path.join(templatesDir, archetype, move, 'template.json');
  if (fs.existsSync(direct)) return direct;
  const nested = path.join(templatesDir, archetype, 'templates', move, 'template.json');
  if (fs.existsSync(nested)) return nested;
  throw Error(`Missing template.json for ${archetype}/${move} under ${templatesDir}`);
}

function footPlantInstruction(fp, variant = 'gen') {
  if (variant === 'repair') {
    switch (fp?.planted) {
      case 'both':
        return 'BOTH feet planted flat on the GY=612 floor baseline at the template\'s exact rear and lead marks; zero sliding.';
      case 'rear':
        return 'REAR foot locked flat on the GY=612 floor baseline at the template\'s rear mark; lead foot lifted cleanly.';
      case 'lead':
        return 'LEAD foot locked flat on the GY=612 floor baseline at the template\'s lead mark; rear foot lifted cleanly.';
      default:
        return 'AIRBORNE pose — neither foot touches the GY=612 floor baseline.';
    }
  }
  switch (fp?.planted) {
    case 'both':
      return 'BOTH feet planted flat on the GY=612 floor baseline at the template\'s exact rear and lead positions; zero floating.';
    case 'rear':
      return 'REAR foot planted flat on the GY=612 floor baseline at the template\'s rear mark; lead foot lifted/positioned exactly as shown in the template.';
    case 'lead':
      return 'LEAD foot planted flat on the GY=612 floor baseline at the template\'s lead mark; rear heel/foot lifted/trailing as shown in the template.';
    default:
      return 'AIRBORNE pose — neither foot touches the GY=612 floor baseline; match the template\'s tuck, limb angles, and center of mass.';
  }
}

function requireArg(args, i, flag, { allowLeadingDash = false } = {}) {
  if (i + 1 >= args.length) {
    throw Error(`${flag} requires a value`);
  }
  const val = args[i + 1];
  if (typeof val !== 'string' || val.trim() === '') {
    throw Error(`${flag} requires a non-empty value`);
  }
  if (!allowLeadingDash && val.startsWith('--')) {
    throw Error(`${flag} requires a value (got option "${val}")`);
  }
  return val;
}

function writeFileAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.${path.basename(filePath)}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`
  );
  try {
    fs.writeFileSync(tmpPath, data);
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore temp cleanup failure
    }
    throw err;
  }
}

module.exports = {
  DEFAULT_GEMINI_IMAGE_MODEL,
  DEFAULT_OPENAI_IMAGE_MODEL,
  UV_PKG_GOOGLE_GENAI,
  UV_PKG_OPENAI,
  UV_PKG_PILLOW,
  API_ENV_KEYS,
  DEFAULT_RUNNER_TIMEOUT_MS,
  VALID_API_BACKENDS,
  VALID_OPENAI_BACKGROUNDS,
  VALID_OPENAI_QUALITIES,
  resolveEffectiveApiBackend,
  validateApiOptions,
  validateImageAspectRatio,
  assertApiCredentials,
  prepareImageApiEnv,
  imageRunnerPathOptions,
  buildRunnerArgs,
  resolveRunnerTimeoutMs,
  runImageRunner,
  resolveTemplateMoveJson,
  footPlantInstruction,
  requireArg,
  writeFileAtomic
};
