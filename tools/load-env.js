// Opt-in .env loader for Fart Fighters CLI tools.
// Never loads automatically on startup; only runs when --load-env, --env-file <path>,
// or FF_LOAD_ENV=1 is explicitly provided. Never overwrites existing env vars (including '')
// and never logs or prints key names or values.

const fs = require('node:fs');
const path = require('node:path');

function parseEnvLine(line) {
  let trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;
  if (trimmed.startsWith('export ')) {
    trimmed = trimmed.slice(7).trim();
  }
  const eq = trimmed.indexOf('=');
  if (eq <= 0) return null;
  const key = trimmed.slice(0, eq).trim();
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return null;

  let val = trimmed.slice(eq + 1).trim();
  if (val.startsWith('"') || val.startsWith("'")) {
    const quote = val[0];
    let endIdx = -1;
    for (let i = 1; i < val.length; i++) {
      if (quote === '"' && val[i] === '\\' && i + 1 < val.length) {
        i++;
        continue;
      }
      if (val[i] === quote) {
        endIdx = i;
        break;
      }
    }
    if (endIdx !== -1) {
      const trailing = val.slice(endIdx + 1).trim();
      if (trailing === '' || trailing.startsWith('#')) {
        val = val.slice(1, endIdx);
      } else {
        val = val.replace(/\s+#.*$/, '').trim();
      }
    } else {
      val = val.replace(/\s+#.*$/, '').trim();
    }
  } else {
    val = val.replace(/\s+#.*$/, '').trim();
  }
  return [key, val];
}

function resolveAllowedSet(allowedKeys) {
  if (!allowedKeys) return null;
  if (allowedKeys instanceof Set) return allowedKeys;
  if (Array.isArray(allowedKeys)) return new Set(allowedKeys);
  return null;
}

function loadEnvFile(envPath, targetEnv = process.env, { allowedKeys } = {}) {
  if (!envPath || !fs.existsSync(envPath)) {
    return { loaded: false, path: envPath || null, count: 0 };
  }
  const allowedSet = resolveAllowedSet(allowedKeys);
  const content = fs.readFileSync(envPath, 'utf8');
  let count = 0;
  for (const line of content.split(/\r?\n/)) {
    const parsed = parseEnvLine(line);
    if (!parsed) continue;
    const [key, val] = parsed;
    if (allowedSet && !allowedSet.has(key)) continue;
    if (targetEnv[key] === undefined) {
      targetEnv[key] = val;
      count++;
    }
  }
  return { loaded: true, path: envPath, count };
}

function maybeLoadEnv(opts = {}, rootDir = process.cwd(), targetEnv = process.env) {
  const destEnv = opts.targetEnv || targetEnv || process.env;
  const allowedKeys = opts.allowedKeys;
  const hasExplicitEnvFile = opts.envFile !== undefined && opts.envFile !== null && opts.envFile !== false;
  const shouldLoad = Boolean(opts.loadEnv || hasExplicitEnvFile || destEnv.FF_LOAD_ENV === '1');
  if (!shouldLoad) {
    return { loaded: false, path: null, count: 0 };
  }
  if (hasExplicitEnvFile) {
    const rawPath = String(opts.envFile).trim();
    if (!rawPath) {
      throw Error('Explicit --env-file path cannot be empty');
    }
    const envPath = path.resolve(rawPath);
    if (!fs.existsSync(envPath)) {
      throw Error(`Env file not found: ${envPath}`);
    }
    return loadEnvFile(envPath, destEnv, { allowedKeys });
  }
  const envPath = path.join(rootDir, '.env');
  return loadEnvFile(envPath, destEnv, { allowedKeys });
}

module.exports = {
  loadEnvFile,
  maybeLoadEnv
};
