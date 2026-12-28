'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const { REPO_ROOT, requirePhase } = require('../lib/harness.js');
const { cloneRepoSandbox, sha256File, writeRgbaPng, writeSyntheticFighterPng } = require('../lib/sandbox.js');
const { readPng, measureBoundingBox, measureSoleCenters } = require('../lib/canvas-probes.js');
const { runNodeScript } = require('../lib/cli-probes.js');

function resolveTemplateMoveDir(baseDir, arch, move) {
  const direct = path.join(baseDir, 'art', 'templates', arch, move);
  if (fs.existsSync(direct)) return direct;
  return path.join(baseDir, 'art', 'templates', arch, 'templates', move);
}

test('T2-14 [F3] Template PNG dimension mismatch (511x512 instead of 512x512) is detected by validator', (t) => {
  if (!requirePhase(t, 'B')) return;
  const sandbox = cloneRepoSandbox(t, { includeTemplates: true });
  const moveDir = resolveTemplateMoveDir(sandbox, 'standard', 'walk');
  const tmpl = JSON.parse(fs.readFileSync(path.join(moveDir, 'template.json'), 'utf8'));
  const badPng = path.join(moveDir, tmpl.poses[0].file || 'walk_01.png');
  assert.ok(fs.existsSync(badPng), `Expected ${badPng}`);
  writeSyntheticFighterPng(badPng, { width: 511, height: 512 });
  const res = runNodeScript(
    path.join(sandbox, 'tools', 'gen-templates.js'),
    ['--validate', '--out', path.join(sandbox, 'art', 'templates')],
    { cwd: sandbox }
  );
  assert.notEqual(res.status, 0, '511x512 template PNG must fail template validation');
});

test('T2-15 [F3] archetype.json with GY=611 or 1280x719 camera violation fails template validation', (t) => {
  if (!requirePhase(t, 'B')) return;
  const sandbox = cloneRepoSandbox(t, { includeTemplates: true });
  const archPath = path.join(sandbox, 'art', 'templates', 'standard', 'archetype.json');
  const cfg = JSON.parse(fs.readFileSync(archPath, 'utf8'));
  cfg.GY = 611;
  if (cfg.camera) {
    cfg.camera.GY = 611;
    cfg.camera.groundY = 611;
  }
  fs.writeFileSync(archPath, JSON.stringify(cfg, null, 2));
  const res = runNodeScript(
    path.join(sandbox, 'tools', 'gen-templates.js'),
    ['--validate', '--out', path.join(sandbox, 'art', 'templates')],
    { cwd: sandbox }
  );
  assert.notEqual(res.status, 0, 'GY=611 camera violation must fail template validation');
});

test('T2-16 [F3] template.json missing smear pose in jab or kick fails template validation', (t) => {
  if (!requirePhase(t, 'B')) return;
  const sandbox = cloneRepoSandbox(t, { includeTemplates: true });
  const tmplPath = path.join(resolveTemplateMoveDir(sandbox, 'standard', 'jab'), 'template.json');
  const tmpl = JSON.parse(fs.readFileSync(tmplPath, 'utf8'));
  tmpl.poses = tmpl.poses.map(p => ({ ...p, smear: false, phase: p.phase === 'smear' ? 'contact' : p.phase }));
  fs.writeFileSync(tmplPath, JSON.stringify(tmpl, null, 2));
  const res = runNodeScript(
    path.join(sandbox, 'tools', 'gen-templates.js'),
    ['--validate', '--out', path.join(sandbox, 'art', 'templates')],
    { cwd: sandbox }
  );
  assert.notEqual(res.status, 0, 'jab template missing smear must fail validation');
});

test('T2-17 [F3] template.json with off-floor footPlant (anchorY !== 0 on grounded contact) fails template validation', (t) => {
  if (!requirePhase(t, 'B')) return;
  const sandbox = cloneRepoSandbox(t, { includeTemplates: true });
  const tmplPath = path.join(resolveTemplateMoveDir(sandbox, 'standard', 'walk'), 'template.json');
  const tmpl = JSON.parse(fs.readFileSync(tmplPath, 'utf8'));
  const contactPose = tmpl.poses.find(p => p.phase === 'contact') || tmpl.poses[0];
  if (contactPose.footPlant) {
    contactPose.footPlant.anchorY = 42;
    contactPose.footPlant.anchorX = 999; // trigger >1px drift or non-zero anchorY check
  } else {
    contactPose.anchorY = 42;
  }
  fs.writeFileSync(tmplPath, JSON.stringify(tmpl, null, 2));
  const res = runNodeScript(
    path.join(sandbox, 'tools', 'gen-templates.js'),
    ['--validate', '--out', path.join(sandbox, 'art', 'templates')],
    { cwd: sandbox }
  );
  assert.notEqual(res.status, 0, 'Off-floor grounded contact template pose must fail validation');
});

test('T2-18 [F3] gen-templates.js invoked with unknown --archetype unknown exits nonzero', (t) => {
  if (!requirePhase(t, 'B')) return;
  const sandbox = cloneRepoSandbox(t, {});
  const res = runNodeScript(path.join(sandbox, 'tools', 'gen-templates.js'), ['--archetype', 'unknown'], { cwd: sandbox });
  assert.notEqual(res.status, 0, 'Unknown archetype must exit nonzero');
});

test('T2-19 [F4] mag single-sheet edge case resolves docs/design/magmo-concept.png cleanly without ENOENT', (t) => {
  if (!requirePhase(t, 'B')) return;
  assert.ok(fs.existsSync(path.join(REPO_ROOT, 'docs', 'design', 'magmo-concept.png')), 'Missing docs/design/magmo-concept.png');
  const sandbox = cloneRepoSandbox(t, { fighters: ['mag'], includeTemplates: true, includeDesign: true });
  const outDir = path.join(sandbox, 'out_gen');
  const res = runNodeScript(
    path.join(sandbox, 'tools', 'gen-fighter.js'),
    ['--fighter', 'mag', '--moves', 'walk', '--mode', 'manifest', '--out', outDir],
    { cwd: sandbox }
  );
  assert.equal(res.status, 0, `mag manifest generation failed:\n${res.stdout}\n${res.stderr}`);
  const manifestText = fs.readFileSync(path.join(outDir, 'gen-manifest.json'), 'utf8');
  assert.ok(manifestText.includes('magmo-concept.png'), 'mag manifest must resolve magmo-concept.png');
});

test('T2-20 [F4] gen-fighter.js --mode api without GEMINI_API_KEY / GOOGLE_API_KEY exits nonzero with explicit credential error', (t) => {
  if (!requirePhase(t, 'B')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['wiz'], includeTemplates: true, includeDesign: true });
  const outDir = path.join(sandbox, 'out_gen');
  const res = runNodeScript(
    path.join(sandbox, 'tools', 'gen-fighter.js'),
    ['--fighter', 'wiz', '--moves', 'walk', '--mode', 'api', '--out', outDir],
    { cwd: sandbox, env: { GEMINI_API_KEY: '', GOOGLE_API_KEY: '' } }
  );
  assert.notEqual(res.status, 0, 'API mode without key must exit nonzero');
  assert.match(res.stderr + res.stdout, /API_KEY|key|credential|missing/i);
});

test('T2-21 [F4] register-frame.js shifts/aligns off-floor grounded pose so sole lands at registered baseline within <= 1px', (t) => {
  if (!requirePhase(t, 'B')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['wiz'], includeTemplates: true, includeFrames: false });
  const shiftedPng = path.join(sandbox, 'shifted.png');
  // Draw sole 15px higher than nominal bottom (soleY=300 instead of 340)
  writeSyntheticFighterPng(shiftedPng, { width: 360, height: 360, footX: 180, soleY: 300, bodyHeight: 170 });
  const res = runNodeScript(
    path.join(sandbox, 'tools', 'register-frame.js'),
    ['--fighter', 'wiz', '--move', 'walk', '--pose', 'walk_01', '--input', shiftedPng, '--allow-incomplete-move'],
    { cwd: sandbox }
  );
  assert.equal(res.status, 0, `register-frame.js failed:\n${res.stdout}\n${res.stderr}`);
  const meta = JSON.parse(fs.readFileSync(path.join(sandbox, 'art', 'wiz', 'frames', 'walk', 'move.json'), 'utf8'));
  const pose = meta.poses.find(p => p.id === 'walk_01') || meta.poses[0];
  const outPng = path.join(sandbox, 'art', 'wiz', 'frames', 'walk', pose.file);
  const img = readPng(outPng);
  const bbox = measureBoundingBox(img.rgba, img.width, img.height);
  assert.ok(bbox, 'Registered PNG must contain visible ink');
  assert.ok(Math.abs((bbox.maxY + 1) - pose.pivot.y) <= 1,
    `Registered sole maxY+1=${bbox.maxY + 1} must align to pivot.y=${pose.pivot.y} within <= 1px`);
  const soles = measureSoleCenters(img.rgba, img.width, img.height, pose.pivot.y, 4);
  assert.ok(soles.length >= 1, 'Registered PNG must have grounded sole within 4px of pivot.y');
});

test('T2-22 [F4] register-frame.js rejects completely transparent (empty) PNG cleanly with nonzero exit', (t) => {
  if (!requirePhase(t, 'B')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['wiz'], includeTemplates: true });
  const blankPng = path.join(sandbox, 'blank.png');
  writeRgbaPng(blankPng, 360, 360, () => [0, 0, 0, 0]);
  const res = runNodeScript(
    path.join(sandbox, 'tools', 'register-frame.js'),
    ['--fighter', 'wiz', '--move', 'walk', '--pose', 'walk_01', '--input', blankPng, '--allow-incomplete-move'],
    { cwd: sandbox }
  );
  assert.notEqual(res.status, 0, 'Empty transparent PNG must be rejected by register-frame.js');
});

test('T2-23 [F4] repair-frame.js rejects out-of-range ticks (-1, 999) and missing moves cleanly without touching PNGs', (t) => {
  if (!requirePhase(t, 'B')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['wiz'], includeTemplates: true, includeDesign: true });
  const moveDir = path.join(sandbox, 'art', 'wiz', 'frames', 'walk');
  fs.mkdirSync(moveDir, { recursive: true });
  const p1 = writeSyntheticFighterPng(path.join(moveDir, '001.png'));
  const h1 = sha256File(p1);
  fs.writeFileSync(path.join(moveDir, 'move.json'), JSON.stringify({
    schemaVersion: 1, fighter: 'wiz', archetype: 'quirky', move: 'walk', format: 'png-frames',
    atlasReady: ['webp', 'astc', 'ktx2'], strideLength: 60, cycleTicks: 2,
    poses: [{
      id: 'walk_01', file: '001.png', width: 360, height: 360,
      pivot: { x: 180, y: 340 }, dx: 0, lift: 0,
      footPlant: { planted: 'lead', anchorX: 16, anchorY: 0 },
      anchors: { head: [10, 240], hip: [0, 130], butt: [-18, 126], vent: [-22, 124] },
      smear: false
    }],
    timeline: [{ tick: 0, duration: 2, pose: 'walk_01', phase: 'contact', footPlantTick: true, brakeTick: false, dust: true }],
    boxes: { hurt: [[-27, 0, 54, 178]], hit: [] }
  }));

  for (const badArgs of [
    ['--fighter', 'wiz', '--move', 'walk', '--tick', '-1', '--mode', 'manifest'],
    ['--fighter', 'wiz', '--move', 'walk', '--tick', '999', '--mode', 'manifest'],
    ['--fighter', 'wiz', '--move', 'nonexistent_move', '--tick', '0', '--mode', 'manifest']
  ]) {
    const res = runNodeScript(path.join(sandbox, 'tools', 'repair-frame.js'), badArgs, { cwd: sandbox });
    assert.notEqual(res.status, 0, `Invalid repair args ${badArgs.join(' ')} must exit nonzero`);
  }
  assert.equal(sha256File(p1), h1, 'Existing frame PNG must remain unmodified on invalid repair args');
});

test('T2-24 [F4] repair-frame.js preserves byte-identical SHA-256 on all non-flagged neighbor frames', (t) => {
  if (!requirePhase(t, 'B')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['wiz'], includeTemplates: true, includeDesign: true });
  const moveDir = path.join(sandbox, 'art', 'wiz', 'frames', 'walk');
  fs.mkdirSync(moveDir, { recursive: true });
  const p1 = writeSyntheticFighterPng(path.join(moveDir, '001.png'));
  const p2 = writeSyntheticFighterPng(path.join(moveDir, '002.png'));
  const p3 = writeSyntheticFighterPng(path.join(moveDir, '003.png'));
  const h1 = sha256File(p1), h3 = sha256File(p3);
  fs.writeFileSync(path.join(moveDir, 'move.json'), JSON.stringify({
    schemaVersion: 1, fighter: 'wiz', archetype: 'quirky', move: 'walk', format: 'png-frames',
    atlasReady: ['webp', 'astc', 'ktx2'], strideLength: 60, cycleTicks: 6,
    poses: [1, 2, 3].map(i => ({
      id: `walk_0${i}`, file: `00${i}.png`, width: 360, height: 360,
      pivot: { x: 180, y: 340 }, dx: 0, lift: 0,
      footPlant: { planted: 'lead', anchorX: 16, anchorY: 0 },
      anchors: { head: [10, 240], hip: [0, 130], butt: [-18, 126], vent: [-22, 124] },
      smear: false
    })),
    timeline: [
      { tick: 0, duration: 2, pose: 'walk_01', phase: 'contact', footPlantTick: true, brakeTick: false, dust: true },
      { tick: 2, duration: 2, pose: 'walk_02', phase: 'transition_snap', footPlantTick: false, brakeTick: false, dust: false },
      { tick: 4, duration: 2, pose: 'walk_03', phase: 'contact', footPlantTick: true, brakeTick: false, dust: true }
    ],
    boxes: { hurt: [[-27, 0, 54, 178]], hit: [] }
  }));

  const outDir = path.join(sandbox, 'out_repair');
  const res = runNodeScript(
    path.join(sandbox, 'tools', 'repair-frame.js'),
    ['--fighter', 'wiz', '--move', 'walk', '--tick', '2', '--mode', 'manifest', '--out', outDir],
    { cwd: sandbox }
  );
  assert.equal(res.status, 0, res.stderr);
  assert.equal(sha256File(p1), h1, 'Neighbor frame 001.png SHA-256 changed unexpectedly');
  assert.equal(sha256File(p3), h3, 'Neighbor frame 003.png SHA-256 changed unexpectedly');
});
