const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const QC_TOOLS = path.join(__dirname, '..', 'tools', 'qc');
const MP4_HEADER = Buffer.from('000000186674797069736f6d0000020069736f6d61766331', 'hex');

const OFFLINE_RUNNER = `
import json
import sys
from pathlib import Path
from types import SimpleNamespace

tools_path, media_root, outcome = sys.argv[1:]
sys.path.insert(0, tools_path)
import genai_critic_runner as runner

class ProviderError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code

deleted = {}

class Provider:
    def __init__(self, **kwargs):
        self.files = self.models = self

    def upload(self, file, config):
        return SimpleNamespace(name=f"files/{Path(file).stem}", state="ACTIVE")

    def generate_content(self, **kwargs):
        if outcome == "quota":
            raise ProviderError(429, "Primary critic quota exhausted")
        return SimpleNamespace(text='{"verdict":"PASS"}')

    def delete(self, name, config=None):
        deleted[name] = config
        if name == "files/deleted":
            raise ProviderError(404, "Already deleted")
        if name == "files/unavailable":
            raise ProviderError(503, "Request failed with credential offline-test-key")

types = SimpleNamespace(HttpOptions=lambda **kwargs: kwargs, GenerateContentConfig=lambda **kwargs: kwargs)
genai = SimpleNamespace(Client=Provider, types=types)
sys.modules["google"] = SimpleNamespace(genai=genai)
sys.modules["google.genai"] = genai

root = Path(media_root)
try:
    raise SystemExit(runner.main([
        "--manifest", str(root / "manifest.json"), "--media-root", media_root,
        "--out", str(root / "verdict.json"),
    ]))
finally:
    print(json.dumps(deleted))
`;

function runCritic(t, outcome) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-critic-cleanup-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const media = ['clean', 'deleted', 'unavailable'].map(name => {
    fs.writeFileSync(path.join(root, `${name}.mp4`), MP4_HEADER);
    return { path: path.join(root, `${name}.mp4`), mimeType: 'video/mp4' };
  });
  fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify({
    noVideoGeneration: true, fighter: 'wiz', prompt: 'Review the capture.', media
  }));
  const result = spawnSync('uv', [
    'run', '--quiet', '--offline', '--no-project', '--python', '3.12',
    'python', '-B', '-c', OFFLINE_RUNNER, QC_TOOLS, root, outcome
  ], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      UV_CACHE_DIR: process.env.UV_CACHE_DIR,
      UV_PYTHON_INSTALL_DIR: process.env.UV_PYTHON_INSTALL_DIR,
      GEMINI_API_KEY: 'offline-test-key'
    },
    timeout: 30000
  });
  assert.ifError(result.error);
  return { ...result, outPath: path.join(root, 'verdict.json') };
}

const CLEANUP_WARNING = 'Warning: could not delete remote critic files: ["files/unavailable"]';

test('critic cleanup sets bounded retries and reports only remaining files alongside a saved verdict', (t) => {
  const { status, stderr, stdout, outPath } = runCritic(t, 'pass');
  assert.equal(status, 0, stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(outPath, 'utf8')), { verdict: 'PASS' });
  assert.equal(stderr.trim(), CLEANUP_WARNING);
  const config = {
    http_options: {
      timeout: 3000,
      retry_options: { attempts: 3, initial_delay: 0.5, max_delay: 1.5, jitter: 0.25 }
    }
  };
  assert.deepEqual(JSON.parse(stdout.trim().split('\n').at(-1)), {
    'files/clean': config,
    'files/deleted': config,
    'files/unavailable': config
  });
});

test('critic cleanup reports remaining files after quota failure and preserves the primary diagnostic', (t) => {
  const { status, stderr, outPath } = runCritic(t, 'quota');
  assert.equal(status, 2, stderr);
  assert.equal(fs.existsSync(outPath), false);
  const [quota, cleanup] = stderr.trim().split('\n');
  assert.match(quota, /^CRITIC_QUOTA_EXHAUSTED .*Primary critic quota exhausted/);
  assert.equal(cleanup, CLEANUP_WARNING);
});
