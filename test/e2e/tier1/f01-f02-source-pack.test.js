'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const {
  REPO_ROOT,
  ROSTER_ALL,
  COVERED_MOVES,
  requirePhase,
  loadRuntimeVm
} = require('../lib/harness.js');
const { cloneRepoSandbox, writeSyntheticFighterPng } = require('../lib/sandbox.js');
const { assertRgbaPng } = require('../lib/canvas-probes.js');
const { runNodeScript, decodeWebpStats } = require('../lib/cli-probes.js');

function buildValidMoveFixture(dir, fighterId, move, opts = {}) {
  const moveDir = path.join(dir, 'art', fighterId, 'frames', move);
  fs.mkdirSync(moveDir, { recursive: true });
  const isStrike = move === 'jab' || move === 'kick';
  const poses = [];
  const timeline = [];
  const count = opts.count || (isStrike ? 4 : 3);
  let nextTick = 0;
  for (let i = 0; i < count; i++) {
    const isSmear = isStrike && i === 1;
    const duration = isSmear ? 1 : 2;
    const file = isSmear ? `${String(i + 1).padStart(3, '0')}_smear.png` : `${String(i + 1).padStart(3, '0')}.png`;
    writeSyntheticFighterPng(path.join(moveDir, file), {
      width: 360,
      height: 360,
      footX: 180 + (move === 'walk' ? i * 8 : 0),
      soleY: 340
    });
    const anchorX = opts.anchorX !== undefined ? opts.anchorX : 18 + i * 2;
    poses.push({
      id: `${move}_0${i + 1}`,
      file,
      width: 360,
      height: 360,
      pivot: { x: opts.pivotX ?? 180, y: 340 },
      dx: opts.dx ?? 0,
      lift: 0,
      footPlant: { planted: i % 2 === 0 ? 'lead' : 'rear', anchorX, anchorY: 0 },
      anchors: { head: [10, 240], hip: [0, 130], butt: [-18, 126], vent: [-22, 124] },
      smear: isSmear
    });
    timeline.push({
      tick: nextTick,
      duration,
      pose: `${move}_0${i + 1}`,
      phase: isSmear ? 'smear' : i === 0 ? 'anticipation' : i === count - 1 ? 'follow_through' : 'contact',
      footPlantTick: move === 'walk' && i === 0,
      brakeTick: move === 'walk-stop' && i === 0,
      dust: (move === 'walk' || move === 'walk-stop') && i === 0
    });
    nextTick += duration;
  }
  const meta = {
    schemaVersion: 1,
    fighter: fighterId,
    archetype: opts.archetype || 'standard',
    move,
    format: 'png-frames',
    atlasReady: ['webp', 'astc', 'ktx2'],
    strideLength: 64,
    cycleTicks: nextTick,
    poses,
    timeline,
    boxes: {
      hurt: [[-27, 0, 54, 178]],
      hit: isStrike ? [{ startTick: 2, endTick: 4, box: [14, 96, 72, 32] }] : []
    }
  };
  fs.writeFileSync(path.join(moveDir, 'move.json'), JSON.stringify(meta, null, 2));
  return meta;
}

function writeFighterManifest(dir, fighterId, overrides = {}) {
  const layoutPath = path.join(dir, 'art', fighterId, 'layout.json');
  const density = fs.existsSync(layoutPath) ? JSON.parse(fs.readFileSync(layoutPath, 'utf8')).density || 1 : 1;
  fs.writeFileSync(path.join(dir, 'art', fighterId, 'fighter.json'), JSON.stringify({
    schemaVersion: 1,
    id: fighterId,
    archetype: 'standard',
    scale: 1.44,
    density,
    strideLength: 64,
    atlasReady: ['webp', 'astc', 'ktx2'],
    coveredMoves: COVERED_MOVES,
    legacySheets: 'layout.json',
    ...overrides
  }, null, 2));
}

test('T1-01 [F1] Schema files exist in art/schema/ and define valid JSON schemas for fighter.json and move.json', (t) => {
  if (!requirePhase(t, 'A')) return;
  const schemaDir = path.join(REPO_ROOT, 'art', 'schema');
  assert.ok(fs.existsSync(schemaDir), 'Missing art/schema directory');
  const files = fs.readdirSync(schemaDir).filter(f => f.endsWith('.json'));
  assert.ok(files.length >= 1, `Expected schema JSON files in art/schema, found ${files.join(', ')}`);

  const parsed = new Map();
  for (const file of files) {
    const data = JSON.parse(fs.readFileSync(path.join(schemaDir, file), 'utf8'));
    assert.equal(typeof data, 'object', `${file} must parse to JSON object`);
    parsed.set(file, data);
  }
  const allText = [...parsed.values()].map(v => JSON.stringify(v)).join('\n');
  for (const key of ['poses', 'timeline', 'boxes', 'strideLength', 'atlasReady', 'coveredMoves', 'archetype']) {
    assert.ok(allText.includes(key), `Schema definitions must document required contract field "${key}"`);
  }
});

test('T1-02 [F1] Covered moves across all 15 fighters use uncompressed RGBA PNGs + move.json', (t) => {
  if (!requirePhase(t, 'D')) return;
  for (const id of ROSTER_ALL) {
    for (const move of COVERED_MOVES) {
      const moveDir = path.join(REPO_ROOT, 'art', id, 'frames', move);
      const moveJsonPath = path.join(moveDir, 'move.json');
      assert.ok(fs.existsSync(moveJsonPath), `Missing ${moveJsonPath}`);
      const meta = JSON.parse(fs.readFileSync(moveJsonPath, 'utf8'));
      assert.ok(Array.isArray(meta.poses) && meta.poses.length > 0, `${id}/${move} must have poses`);
      for (const pose of meta.poses) {
        const pngPath = path.join(moveDir, pose.file);
        assert.ok(fs.existsSync(pngPath), `Missing PNG frame ${pngPath}`);
        assertRgbaPng(pngPath, { requireTransparentBg: true, requireNonEmpty: true, requireStored: true });
      }
    }
  }
});

test('T1-03 [F1] move.json declares engine-agnostic atlasReady targets (webp, astc, ktx2)', (t) => {
  if (!requirePhase(t, 'D')) return;
  for (const id of ROSTER_ALL) {
    for (const move of COVERED_MOVES) {
      const meta = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'art', id, 'frames', move, 'move.json'), 'utf8'));
      assert.ok(Array.isArray(meta.atlasReady), `${id}/${move} missing atlasReady array`);
      for (const target of ['webp', 'astc', 'ktx2']) {
        assert.ok(meta.atlasReady.includes(target), `${id}/${move} atlasReady missing "${target}"`);
      }
    }
  }
});

test('T1-04 [F1] move.json poses[] include pivot, dx, lift, footPlant, anchors, and smear boolean', (t) => {
  if (!requirePhase(t, 'D')) return;
  for (const id of ROSTER_ALL) {
    for (const move of COVERED_MOVES) {
      const meta = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'art', id, 'frames', move, 'move.json'), 'utf8'));
      for (const pose of meta.poses) {
        assert.ok(pose.pivot && Number.isFinite(pose.pivot.x) && Number.isFinite(pose.pivot.y), `${id}/${move} ${pose.id} invalid pivot`);
        assert.ok(Number.isFinite(pose.dx) && Number.isFinite(pose.lift), `${id}/${move} ${pose.id} invalid dx/lift`);
        assert.ok(pose.footPlant && typeof pose.footPlant === 'object', `${id}/${move} ${pose.id} missing footPlant`);
        assert.ok(pose.anchors && typeof pose.anchors === 'object', `${id}/${move} ${pose.id} missing anchors`);
        assert.equal(typeof pose.smear, 'boolean', `${id}/${move} ${pose.id} smear must be boolean`);
      }
    }
  }
});

test('T1-05 [F1] tools/validate-source.js passes with exit 0 on a valid PNG+JSON fighter in sandbox', (t) => {
  if (!requirePhase(t, 'A')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['rex'] });
  for (const move of COVERED_MOVES) {
    buildValidMoveFixture(sandbox, 'rex', move);
  }
  writeFighterManifest(sandbox, 'rex');

  const res = runNodeScript(path.join(sandbox, 'tools', 'validate-source.js'), ['rex'], { cwd: sandbox });
  assert.equal(res.status, 0, `validate-source.js failed:\nstdout: ${res.stdout}\nstderr: ${res.stderr}`);
  assert.equal(res.stderr.trim(), '', `Expected empty stderr on valid fighter, got: ${res.stderr}`);
});

test('T1-06 [F2] tools/pack-fighter.js compiles PNG+JSON + legacy layout.json into WebP, -frames.js (SHA-256), and -meta.js in sandbox', (t) => {
  if (!requirePhase(t, 'A')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['rex'] });
  for (const move of COVERED_MOVES) {
    buildValidMoveFixture(sandbox, 'rex', move);
  }
  writeFighterManifest(sandbox, 'rex');

  const res = runNodeScript(path.join(sandbox, 'tools', 'pack-fighter.js'), ['rex'], { cwd: sandbox });
  assert.equal(res.status, 0, `pack-fighter.js failed:\n${res.stdout}\n${res.stderr}`);

  const webpPath = path.join(sandbox, 'src', 'rex.webp');
  const framesPath = path.join(sandbox, 'src', 'rex-frames.js');
  const metaPath = path.join(sandbox, 'src', 'rex-meta.js');
  assert.ok(fs.existsSync(webpPath) && fs.statSync(webpPath).size > 100, 'Missing packed src/rex.webp');
  assert.ok(fs.existsSync(framesPath), 'Missing packed src/rex-frames.js');

  const framesContent = fs.readFileSync(framesPath, 'utf8');
  assert.match(framesContent, /^\/\/ Generation [a-f0-9]{64}\n/, 'Missing SHA-256 generation header');
  const metaContent = fs.existsSync(metaPath) ? fs.readFileSync(metaPath, 'utf8') : framesContent;
  assert.ok(metaContent.includes('FF.rexMeta'), 'Expected FF.rexMeta compiled in -frames.js or -meta.js');

  const { embed } = require(path.join(sandbox, 'tools', 'fighter-atlas.js'));
  const embedded = embed(path.join(sandbox, 'src'), 'rex');
  assert.ok(embedded.includes('FF.rexFrames.src = "data:image/webp;base64,'), 'embed() must succeed with matching generation hash');
});

test('T1-07 [F2] Anchor-based registration computes dx/regDist deterministically from footPlant without manual dx overrides', (t) => {
  if (!requirePhase(t, 'A')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['rex'] });
  for (const move of COVERED_MOVES) {
    // Supply bogus dx=999 on walk to prove pack-fighter derives dx & regDist from guard/walk footPlant anchors.
    buildValidMoveFixture(
      sandbox,
      'rex',
      move,
      move === 'walk' ? { anchorX: 14, dx: 999, pivotX: 210 } : move === 'guard' ? { anchorX: 18 } : {}
    );
  }
  writeFighterManifest(sandbox, 'rex');

  const res = runNodeScript(path.join(sandbox, 'tools', 'pack-fighter.js'), ['rex'], { cwd: sandbox });
  assert.equal(res.status, 0, `pack-fighter failed: ${res.stderr}`);

  const vmFiles = ['rex-frames'];
  if (fs.existsSync(path.join(sandbox, 'src', 'rex-meta.js'))) vmFiles.push('rex-meta');
  const ff = loadRuntimeVm(vmFiles, {}, sandbox);
  const walkMeta = ff.rexMeta?.moves?.walk;
  assert.ok(walkMeta && Array.isArray(walkMeta.poses) && Array.isArray(walkMeta.timeline), 'Expected compiled FF.rexMeta.moves.walk');
  // guard anchorX=18 sets gLead=18, gRear=18; walk poses all have anchorX=14 -> dx = 18 - 14 = 4 (ignoring dx=999)
  assert.equal(walkMeta.poses[0].dx, 4, `Expected anchor-computed walk pose[0].dx=4, got ${walkMeta.poses[0].dx}`);
  assert.equal(walkMeta.timeline[0].regDist, 4, `Expected anchor-computed walk timeline[0].regDist=4, got ${walkMeta.timeline[0].regDist}`);
  // Second timeline entry switches planted lead->rear (gRear + strideLength - anchorX = 18 + 64 - 14 = 68)
  assert.equal(walkMeta.timeline[1].regDist, 68, `Expected stride-advanced walk timeline[1].regDist=68, got ${walkMeta.timeline[1].regDist}`);
});

test('T1-08 [F2] tools/export-webp-to-png.js exports legacy WebP sheet cels into valid RGBA PNG + JSON in sandbox', (t) => {
  if (!requirePhase(t, 'A')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['rex'], includeFrames: false });
  const res = runNodeScript(path.join(sandbox, 'tools', 'export-webp-to-png.js'), ['rex'], { cwd: sandbox });
  assert.equal(res.status, 0, `export-webp-to-png.js failed:\n${res.stdout}\n${res.stderr}`);

  const framesRoot = path.join(sandbox, 'art', 'rex', 'frames');
  assert.ok(fs.existsSync(framesRoot), 'Expected art/rex/frames directory after export');
  const moves = fs.readdirSync(framesRoot).filter(m => fs.statSync(path.join(framesRoot, m)).isDirectory());
  assert.ok(moves.length > 0, 'Expected at least one exported move directory');
  const firstMoveDir = path.join(framesRoot, moves[0]);
  const pngs = fs.readdirSync(firstMoveDir).filter(f => f.endsWith('.png'));
  assert.ok(pngs.length > 0, `Expected exported PNGs in ${firstMoveDir}`);
  assertRgbaPng(path.join(firstMoveDir, pngs[0]), { requireTransparentBg: true, requireNonEmpty: true });
});

test('T1-09 [F2] tools/pack-lineup.js compiles src/lineup.webp + src/lineup-frames.js with valid SHA-256 header in sandbox', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ROSTER_ALL });
  const res = runNodeScript(path.join(sandbox, 'tools', 'pack-lineup.js'), [], { cwd: sandbox });
  assert.equal(res.status, 0, `pack-lineup.js failed:\n${res.stdout}\n${res.stderr}`);

  const lineupWebp = path.join(sandbox, 'src', 'lineup.webp');
  const lineupFrames = path.join(sandbox, 'src', 'lineup-frames.js');
  assert.ok(fs.existsSync(lineupWebp), 'Missing src/lineup.webp');
  assert.ok(fs.existsSync(lineupFrames), 'Missing src/lineup-frames.js');

  const stats = decodeWebpStats(lineupWebp);
  assert.ok(stats.width > 0 && stats.height > 0 && stats.depth === 4, 'lineup.webp must decode to RGBA');
  const { embed } = require(path.join(sandbox, 'tools', 'fighter-atlas.js'));
  const embedded = embed(path.join(sandbox, 'src'), 'lineup');
  assert.match(embedded, /FF\.lineupFrames\.src = "data:image\/webp;base64,/);
});

test('T1-10 [F2] node build.js produces identical index.html & dist/fart-fighters.html plus dist/artifact.html in sandbox', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const sandbox = cloneRepoSandbox(t, { fullSrc: true });
  const res = runNodeScript(path.join(sandbox, 'build.js'), [], { cwd: sandbox });
  assert.equal(res.status, 0, `build.js failed:\n${res.stdout}\n${res.stderr}`);

  const idx = fs.readFileSync(path.join(sandbox, 'index.html'), 'utf8');
  const standalone = fs.readFileSync(path.join(sandbox, 'dist', 'fart-fighters.html'), 'utf8');
  const artifact = fs.readFileSync(path.join(sandbox, 'dist', 'artifact.html'), 'utf8');

  assert.equal(idx, standalone, 'index.html and dist/fart-fighters.html must be byte-identical');
  assert.ok(standalone.startsWith('<!doctype html>'), 'Standalone build must start with <!doctype html>');
  assert.ok(standalone.includes('FF.BUILD = "standalone"'), 'Standalone build missing FF.BUILD');
  assert.ok(!artifact.startsWith('<!doctype'), 'Artifact build must omit <!doctype');
  assert.ok(artifact.includes('FF.BUILD = "artifact"'), 'Artifact build missing FF.BUILD');
});

test('T1-11 [F2] node build.js --vercel publishes hashed <id>-<16hex>.webp assets and FF.hostedArt = true in sandbox public/', (t) => {
  if (!requirePhase(t, 'baseline')) return;
  const sandbox = cloneRepoSandbox(t, { fullSrc: true });
  const res = runNodeScript(path.join(sandbox, 'build.js'), ['--vercel'], { cwd: sandbox });
  assert.equal(res.status, 0, `build.js --vercel failed:\n${res.stdout}\n${res.stderr}`);

  const pubDir = path.join(sandbox, 'public');
  const html = fs.readFileSync(path.join(pubDir, 'index.html'), 'utf8');
  assert.ok(html.includes('FF.hostedArt = true'), 'public/index.html must set FF.hostedArt = true');
  assert.ok(html.includes('FF.turnEndpoint = "/api/turn"'), 'public/index.html must set FF.turnEndpoint');

  const refs = [...new Set(Array.from(html.matchAll(/"([a-z][a-z0-9]*-[a-f0-9]{16}\.webp)"/g), m => m[1]))];
  assert.ok(refs.length >= 17, `Expected >= 17 hashed WebP references (15 fighters + impact + lineup), got ${refs.length}`);
  for (const file of refs) {
    assert.ok(fs.existsSync(path.join(pubDir, file)), `Missing hosted WebP asset public/${file}`);
  }
});
