'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { REPO_ROOT } = require('../lib/harness.js');
const { cloneRepoSandbox, sha256File } = require('../lib/sandbox.js');
const { pack } = require('../../../tools/pack-fighter.js');
const { packLineup } = require('../../../tools/pack-lineup.js');

test('fighter and lineup packing preserve the last good atlases when a declared move loses its metadata', async t => {
  const rootDir = cloneRepoSandbox(t, { fighters: ['wiz'], includeFrames: false });
  const srcDir = path.join(rootDir, 'src');
  const artDir = path.join(rootDir, 'art', 'wiz');
  const framesDir = path.join(artDir, 'frames');
  const guardDir = path.join(framesDir, 'guard');
  const originalArt = path.join(REPO_ROOT, 'art', 'wiz');
  const originalManifest = JSON.parse(fs.readFileSync(path.join(originalArt, 'fighter.json'), 'utf8'));
  fs.writeFileSync(path.join(artDir, 'fighter.json'), JSON.stringify({
    ...originalManifest, coveredMoves: ['guard']
  }));
  fs.cpSync(path.join(originalArt, 'frames', 'guard'), guardDir, { recursive: true });
  fs.mkdirSync(path.join(framesDir, 'walk'));
  fs.appendFileSync(path.join(srcDir, 'sim.js'), '\nFF.sim.CH = FF.sim.CH.filter(fighter => fighter.id === "wiz");\n');

  const packFighter = () => pack('wiz', { rootDir, quiet: true, noCache: true });
  const packMenu = () => packLineup({ rootDir, quiet: true });
  assert.deepEqual(Object.keys(packFighter().meta.moves), ['guard']);
  assert.deepEqual(Object.keys(packMenu().clips), ['wiz_guard']);

  const outputFiles = ['wiz.webp', 'wiz-frames.js', 'lineup.webp', 'lineup-frames.js'];
  const digests = () => outputFiles.map(file => sha256File(path.join(srcDir, file)));
  const published = digests();

  fs.unlinkSync(path.join(guardDir, 'move.json'));
  for (const [name, packAtlas] of [['fighter', packFighter], ['lineup', packMenu]]) {
    await t.test(`${name} rejects missing guard metadata with its PNGs still on disk`, () => {
      assert.throws(packAtlas, { code: 'COVERED_MOVE_MISSING_DIR', message: /guard.*move\.json/ });
      assert.deepEqual(digests(), published);
    });
  }

  fs.renameSync(framesDir, path.join(rootDir, 'saved-frames'));
  assert.throws(packFighter, { code: 'COVERED_MOVE_MISSING_DIR', message: /guard.*move\.json/ });
  assert.deepEqual(digests(), published);
});
