'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const {
  REPO_ROOT,
  ARCHETYPES,
  COVERED_MOVES,
  ROSTER_NEWER10,
  requirePhase
} = require('../lib/harness.js');
const { cloneRepoSandbox, writeSyntheticFighterPng } = require('../lib/sandbox.js');
const { assertRgbaPng, measureSoleCenters } = require('../lib/canvas-probes.js');
const { runNodeScript } = require('../lib/cli-probes.js');

function resolveTemplateMoveDir(baseDir, arch, move) {
  const direct = path.join(baseDir, 'art', 'templates', arch, move);
  if (fs.existsSync(direct)) return direct;
  return path.join(baseDir, 'art', 'templates', arch, 'templates', move);
}

test('T1-12 [F3] All 4 archetype directories (agile, standard, heavy, quirky) exist under art/templates/', (t) => {
  if (!requirePhase(t, 'B')) return;
  for (const arch of ARCHETYPES) {
    const dir = path.join(REPO_ROOT, 'art', 'templates', arch);
    assert.ok(fs.existsSync(dir) && fs.statSync(dir).isDirectory(), `Missing archetype dir ${dir}`);
    assert.ok(fs.existsSync(path.join(dir, 'archetype.json')), `Missing ${dir}/archetype.json`);
  }
});

test('T1-13 [F3] Each archetype.json enforces 1280x720, GY=612 camera invariant, strideLength, walkSpeedRange, targetHeight, fighters[]', (t) => {
  if (!requirePhase(t, 'B')) return;
  const strides = new Set();
  for (const arch of ARCHETYPES) {
    const cfg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'art', 'templates', arch, 'archetype.json'), 'utf8'));
    assert.equal(cfg.camera?.stageWidth ?? cfg.camera?.width ?? cfg.width ?? 1280, 1280, `${arch} camera width must be 1280`);
    assert.equal(cfg.camera?.stageHeight ?? cfg.camera?.height ?? cfg.height ?? 720, 720, `${arch} camera height must be 720`);
    assert.equal(cfg.GY ?? cfg.camera?.groundY ?? cfg.camera?.GY, 612, `${arch} camera GY must be 612`);
    assert.ok(Number.isFinite(cfg.strideLength) && cfg.strideLength > 0, `${arch} invalid strideLength`);
    strides.add(cfg.strideLength);
    assert.ok(Array.isArray(cfg.walkSpeedRange) && cfg.walkSpeedRange.length === 2, `${arch} invalid walkSpeedRange`);
    assert.ok(Number.isFinite(cfg.targetHeight) && cfg.targetHeight > 0, `${arch} invalid targetHeight`);
    assert.ok(Array.isArray(cfg.fighters) && cfg.fighters.length > 0, `${arch} fighters[] must be non-empty`);
  }
  assert.ok(strides.size >= 2, 'Archetypes should define distinct strideLength values');
});

test('T1-14 [F3] Each archetype covers all 6 required moves with PNG guides + template.json', (t) => {
  if (!requirePhase(t, 'B')) return;
  for (const arch of ARCHETYPES) {
    for (const move of COVERED_MOVES) {
      const moveDir = resolveTemplateMoveDir(REPO_ROOT, arch, move);
      const tmplPath = path.join(moveDir, 'template.json');
      assert.ok(fs.existsSync(tmplPath), `Missing ${tmplPath}`);
      const tmpl = JSON.parse(fs.readFileSync(tmplPath, 'utf8'));
      assert.ok(Array.isArray(tmpl.poses) && tmpl.poses.length > 0, `${arch}/${move} template.json missing poses[]`);
      if (move === 'jab' || move === 'kick') {
        assert.ok(tmpl.poses.some(p => p.phase === 'smear' || p.smear === true), `${arch}/${move} template missing smear pose`);
      }
      for (const pose of tmpl.poses) {
        const planted = pose.footPlant?.planted ?? 'lead';
        const ax = pose.footPlant ? pose.footPlant.anchorX : pose.anchorX;
        const ay = pose.footPlant ? pose.footPlant.anchorY : pose.anchorY;
        if (planted !== 'none') {
          assert.ok(Number.isFinite(ax) && Number.isFinite(ay), `${arch}/${move} ${pose.id} missing anchorX/Y`);
        }
        const pngFile = pose.file || `${pose.id}.png`;
        assert.ok(fs.existsSync(path.join(moveDir, pngFile)), `Missing template pose PNG ${moveDir}/${pngFile}`);
      }
    }
  }
});

test('T1-15 [F3] Template PNGs are 512x512 RGBA with explicit floor baseline and non-empty pose ink', (t) => {
  if (!requirePhase(t, 'B')) return;
  for (const arch of ARCHETYPES) {
    for (const move of COVERED_MOVES) {
      const moveDir = resolveTemplateMoveDir(REPO_ROOT, arch, move);
      const pngs = fs.readdirSync(moveDir).filter(f => f.endsWith('.png'));
      assert.ok(pngs.length > 0, `No template PNGs in ${moveDir}`);
      for (const png of pngs) {
        const img = assertRgbaPng(path.join(moveDir, png), {
          width: 512,
          height: 512,
          requireTransparentBg: true,
          requireNonEmpty: true
        });
        assert.ok(img.maxAlpha >= 200, `${arch}/${move}/${png} pose guide must contain solid ink`);
      }
    }
  }
});

test('T1-16 [F3] tools/gen-templates.js regenerates all 4 archetype templates deterministically in sandbox', (t) => {
  if (!requirePhase(t, 'B')) return;
  const sandbox = cloneRepoSandbox(t, {});
  const res = runNodeScript(path.join(sandbox, 'tools', 'gen-templates.js'), [], { cwd: sandbox });
  assert.equal(res.status, 0, `gen-templates.js failed:\n${res.stdout}\n${res.stderr}`);
  for (const arch of ARCHETYPES) {
    const cfgPath = path.join(sandbox, 'art', 'templates', arch, 'archetype.json');
    assert.ok(fs.existsSync(cfgPath), `Regenerated missing ${cfgPath}`);
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(cfg.GY ?? cfg.camera?.groundY ?? cfg.camera?.GY, 612);
  }
});

test('T1-17 [F4] tools/gen-fighter.js --mode manifest emits pose-conditioned job referencing docs/design/ sheet + template', (t) => {
  if (!requirePhase(t, 'B')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['wiz'], includeTemplates: true, includeDesign: true });
  const outDir = path.join(sandbox, 'out_gen');
  const res = runNodeScript(
    path.join(sandbox, 'tools', 'gen-fighter.js'),
    ['--fighter', 'wiz', '--moves', 'walk', '--mode', 'manifest', '--out', outDir],
    { cwd: sandbox }
  );
  assert.equal(res.status, 0, `gen-fighter.js --mode manifest failed:\n${res.stdout}\n${res.stderr}`);
  const manifestPath = path.join(outDir, 'gen-manifest.json');
  assert.ok(fs.existsSync(manifestPath), `Expected gen-manifest.json at ${manifestPath}`);
  const text = fs.readFileSync(manifestPath, 'utf8');
  assert.ok(text.includes('gasdini') || text.includes('docs/design'), 'Manifest must reference locked docs/design/ model sheet');
  assert.ok(text.includes('art/templates') || text.includes('template'), 'Manifest must reference archetype template');
});

test('T1-18 [F4] tools/register-frame.js crops, scales, and registers sole to template anchorX/Y and updates move.json in sandbox', (t) => {
  if (!requirePhase(t, 'B')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['wiz'], includeTemplates: true, includeFrames: false });
  const rawPng = path.join(sandbox, 'raw_pose.png');
  writeSyntheticFighterPng(rawPng, { width: 512, height: 512, footX: 256, soleY: 460, bodyHeight: 240 });

  const res = runNodeScript(
    path.join(sandbox, 'tools', 'register-frame.js'),
    ['--fighter', 'wiz', '--move', 'walk', '--pose', 'walk_01', '--input', rawPng, '--allow-incomplete-move'],
    { cwd: sandbox }
  );
  assert.equal(res.status, 0, `register-frame.js failed:\n${res.stdout}\n${res.stderr}`);

  const moveJson = path.join(sandbox, 'art', 'wiz', 'frames', 'walk', 'move.json');
  assert.ok(fs.existsSync(moveJson), 'register-frame.js must write/update move.json');
  const meta = JSON.parse(fs.readFileSync(moveJson, 'utf8'));
  const pose = meta.poses.find(p => p.id === 'walk_01') || meta.poses[0];
  assert.ok(pose && pose.footPlant && Number.isFinite(pose.dx), 'Registered pose must contain footPlant and dx');
  const outPng = path.join(sandbox, 'art', 'wiz', 'frames', 'walk', pose.file);
  assertRgbaPng(outPng, { requireTransparentBg: true, requireNonEmpty: true });
});

test('T1-19 [F4] tools/repair-frame.js --mode manifest targets only flagged tick and binds neighbor approved frames as anchors', (t) => {
  if (!requirePhase(t, 'B')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ['wiz'], includeTemplates: true, includeDesign: true });
  const moveDir = path.join(sandbox, 'art', 'wiz', 'frames', 'walk');
  fs.mkdirSync(moveDir, { recursive: true });
  for (let i = 1; i <= 3; i++) {
    writeSyntheticFighterPng(path.join(moveDir, `00${i}.png`));
  }
  fs.writeFileSync(path.join(moveDir, 'move.json'), JSON.stringify({
    schemaVersion: 1,
    fighter: 'wiz',
    archetype: 'quirky',
    move: 'walk',
    format: 'png-frames',
    atlasReady: ['webp', 'astc', 'ktx2'],
    strideLength: 64,
    cycleTicks: 6,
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
  }, null, 2));

  const outDir = path.join(sandbox, 'out_repair');
  const res = runNodeScript(
    path.join(sandbox, 'tools', 'repair-frame.js'),
    ['--fighter', 'wiz', '--move', 'walk', '--tick', '2', '--mode', 'manifest', '--out', outDir],
    { cwd: sandbox }
  );
  assert.equal(res.status, 0, `repair-frame.js failed:\n${res.stdout}\n${res.stderr}`);
  const manifestPath = path.join(outDir, 'repair-manifest.json');
  assert.ok(fs.existsSync(manifestPath), `Expected repair-manifest.json at ${manifestPath}`);
  const text = fs.readFileSync(manifestPath, 'utf8');
  assert.ok(text.includes('001.png') && text.includes('003.png'), 'Repair manifest must reference t-1 and t+1 neighbor anchor frames');
});

test('T1-20 [F4] tools/gen-fighter.js covers all 10 newer fighter IDs (wiz..mag) without missing model-sheet lookups', (t) => {
  if (!requirePhase(t, 'B')) return;
  const sandbox = cloneRepoSandbox(t, { fighters: ROSTER_NEWER10, includeTemplates: true, includeDesign: true });
  for (const id of ROSTER_NEWER10) {
    const outDir = path.join(sandbox, 'out_gen', id);
    const res = runNodeScript(
      path.join(sandbox, 'tools', 'gen-fighter.js'),
      ['--fighter', id, '--moves', 'walk', '--mode', 'manifest', '--out', outDir],
      { cwd: sandbox }
    );
    assert.equal(res.status, 0, `gen-fighter.js --mode manifest failed for ${id}:\n${res.stdout}\n${res.stderr}`);
    const manifest = JSON.parse(fs.readFileSync(path.join(outDir, 'gen-manifest.json'), 'utf8'));
    assert.equal(manifest.fighter || id, id);
  }
});

test('T1-21 [F4] Registered frame sole ink aligns with GY=612 floor baseline when rendered via anim.drawActor', async (t) => {
  if (!requirePhase(t, 'B')) return;
  const { withBrowserSession } = require('../lib/harness.js');
  await withBrowserSession(async ({ openPage }) => {
    const sess = await openPage('/dist/fart-fighters.html');
    try {
      await sess.page.waitForFunction(() => Boolean(window.FF?.sim && window.FF?.anim && window.FF?.cels), null, { timeout: 30000 });
      const solePixels = await sess.page.evaluate(async () => {
        const { sim, anim, cels } = FF;
        await cels.load(['wiz']);
        const ch = sim.CH.findIndex(c => c.id === 'wiz');
        const state = sim.newMatch(ch, 0, 1);
        state.phase = 'fight';
        const actor = anim.makeActor(ch);
        anim.advance(actor, state.f[0], state);
        const cv = document.createElement('canvas');
        cv.width = sim.W; cv.height = sim.H;
        const c = cv.getContext('2d', { willReadFrequently: true });
        anim.drawActor(c, actor, { x: 640, y: sim.GY, face: 1, pose: actor.pose });
        const data = c.getImageData(0, sim.GY - 6, sim.W, 6).data;
        let count = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i] >= 160) count++;
        return count;
      });
      assert.ok(solePixels >= 20, `Expected grounded sole ink at GY=612 band, got ${solePixels} pixels`);
      await sess.assertSilent();
      sess.assertClean();
    } finally {
      await sess.close();
    }
  });
});
