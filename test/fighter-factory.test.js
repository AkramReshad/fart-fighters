'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { cloneRepoSandbox, sha256File, writeRgbaPng } = require('./e2e/lib/sandbox.js');

const FIGHTER = 'riverrook';
const PROMPT = 'A bipedal river bird in a blue raincoat, with a narrow beak and long yellow boots.';
const BOARD = ['A', 'B', 'C'];
const BASELINE = ['build.js', 'browser.config.mjs', 'src/sim.js', 'tools/pack-fighter.js', 'tools/pack-lineup.js'];
const CANDIDATE_HTML = '<title>Candidate build</title>';

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeBoard(file, revision = 0) {
  const colors = [[35, 70, 135], [115 + revision, 30, 110], [15, 120, 95]];
  writeRgbaPng(file, 960, 480, (x, y) => {
    const panel = Math.floor(x / 320);
    const figureX = x % 320 - 160;
    const body = Math.abs(figureX) < 44 + 4 * panel && y > 130 && y < 340;
    const head = (figureX - 18) ** 2 + (y - 117) ** 2 < 34 ** 2;
    const boot = Math.abs(Math.abs(figureX) - 30) < 16 && y >= 340 && y < 396;
    if (boot) return [200, 140, 25, 255];
    if (body || head) return [...colors[panel], 255];
    return [235, 230, 220, 255];
  });
}

function fixture(t, id = FIGHTER) {
  const repoRoot = fs.realpathSync(cloneRepoSandbox(t, { prefix: 'ff-factory-' }));
  const sourceDir = path.join(repoRoot, 'fighters', id);
  const briefPath = path.join(sourceDir, 'brief.json');
  const boardPath = path.join(sourceDir, 'concepts.png');
  const work = path.join(repoRoot, 'artifacts', 'fighters', id);
  writeJson(briefPath, { schemaVersion: 1, id, name: 'River Rook', prompt: PROMPT });
  writeBoard(boardPath);
  return { repoRoot, sourceDir, briefPath, boardPath, work };
}

function child(command, args, opts) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 15000, ...opts });
  assert.ifError(result.error);
  return result;
}

function output(result) {
  return `${result.stdout}\n${result.stderr}`;
}

function cli(workspace, ...flags) {
  const preload = workspace.preload ? ['--require', workspace.preload] : [];
  const entry = path.join(workspace.repoRoot, 'tools', 'create-fighter.js');
  return child(process.execPath, [...preload, entry, workspace.briefPath, '--json', ...flags], {
    cwd: workspace.repoRoot,
    env: {
      ...process.env,
      FF_FACTORY_FIXTURE_INTERRUPT: workspace.interrupt ? '1' : '',
      FF_FACTORY_FIXTURE_AUTO_PASS: workspace.autoPassMotion ? '1' : ''
    }
  });
}

function jsonResult(result) {
  assert.equal(result.status, 0, output(result));
  return JSON.parse(result.stdout);
}

function inspect(workspace, ...flags) {
  return jsonResult(cli(workspace, '--status', ...flags));
}

function approve(workspace, digest, selection = 'B') {
  return cli(workspace, '--through', 'concept', '--approve', 'concept', '--digest', digest, '--select', selection);
}

function approveCurrentConcept(workspace, selection = 'B') {
  const { concept } = jsonResult(cli(workspace, '--through', 'concept'));
  return jsonResult(approve(workspace, concept.digest, selection));
}

// The CLI, input identities, filesystem state, and baseline copy are real.
// The fixture tools stand in for image validation, review, and browser/build work.
function installFixtureTools() {
  const fs = require('node:fs');
  const path = require('node:path');
  const { digest, treeDigest } = require('./tools/factory/state.js');
  const pipeline = require('./tools/factory/pipeline.js');
  const realRun = pipeline.runFactory;

  function review(target, kind, details, verdictPath) {
    const evidence = path.join(target, `${kind}-request.json`);
    const request = { ...details, attempt: path.basename(target) };
    if (!fs.existsSync(evidence)) fs.writeFileSync(evidence, JSON.stringify(request));
    if (!verdictPath) return { status: 'blocked', awaitingVerdict: true, evidence, message: 'Independent review is pending.' };

    const verdict = JSON.parse(fs.readFileSync(verdictPath, 'utf8'));
    if (verdict.fighter !== request.fighter || verdict.reviewEvidence !== digest(fs.readFileSync(evidence))) {
      return { status: 'blocked', awaitingVerdict: true, evidence, message: 'Verdict evidence does not match the current review.' };
    }
    if (verdict.verdict === 'FAIL') return { status: 'failed', evidence, message: 'Independent reviewer rejected the result.' };
    fs.copyFileSync(verdictPath, path.join(target, `${kind}-verdict.json`));
    return { status: 'passed' };
  }

  pipeline.runFactory = options => realRun({
    ...options,
    services: {
      prepareDrawings({ sourceDir, target, brief }) {
        const artDir = path.join(sourceDir, 'art');
        if (!fs.existsSync(artDir)) return { status: 'blocked', message: 'Drawings are missing.' };
        fs.cpSync(artDir, path.join(target, 'source'), { recursive: true });
        fs.cpSync(path.join(sourceDir, 'references'), path.join(target, 'references'), { recursive: true });
        fs.writeFileSync(path.join(target, 'art-summary.json'), JSON.stringify({ density: brief.gameplay.density }));
        return { status: 'passed' };
      },
      reviewDrawings({ brief, plan, artDir, referencesDir, controllerFiles, target, verdictPath }) {
        return review(target, 'drawing-review', {
          fighter: brief.id,
          concept: plan.approvedConcept.variantId,
          art: treeDigest(artDir),
          references: treeDigest(referencesDir),
          controller: JSON.parse(fs.readFileSync(controllerFiles['controller.json'], 'utf8')),
          combat: JSON.parse(fs.readFileSync(controllerFiles['combat.json'], 'utf8'))
        }, verdictPath);
      },
      integrateFighter({ gameRoot, brief, controllerDir }) {
        const controller = fs.readFileSync(path.join(controllerDir, 'controller.json'), 'utf8');
        fs.writeFileSync(path.join(gameRoot, 'src', brief.id + '.js'), `// controller ${controller}`);
        fs.appendFileSync(path.join(gameRoot, 'src', 'sim.js'), `\n// candidate ${brief.id}`);
      },
      toolchain: () => ['offline fixture'],
      runCommand(_file, [script], { cwd }) {
        if (script !== 'build.js') return;
        const html = path.join(cwd, 'index.html');
        if (process.env.FF_FACTORY_FIXTURE_INTERRUPT === '1') {
          fs.writeFileSync(html, 'partial fixture build');
          process.kill(process.pid, 'SIGKILL');
        }
        fs.mkdirSync(path.join(cwd, 'dist'));
        for (const file of ['index.html', 'dist/fart-fighters.html', 'dist/artifact.html']) {
          fs.writeFileSync(path.join(cwd, file), '<title>Candidate build</title>');
        }
      },
      reviewIdentity: () => 'offline capture fixture',
      reviewCandidate({ attemptDir, fighter, buildDigest, drawingDigest, verdictPath }) {
        if (process.env.FF_FACTORY_FIXTURE_AUTO_PASS === '1') return { status: 'passed' };
        return review(attemptDir, 'review', { fighter, buildDigest, drawingDigest }, verdictPath);
      }
    }
  });
}

function buildFixture(t) {
  const workspace = fixture(t);
  writeJson(path.join(workspace.repoRoot, 'art', 'templates', 'standard', 'template.json'), { archetype: 'standard' });
  fs.cpSync(path.resolve(__dirname, '../scripts'), path.join(workspace.repoRoot, 'scripts'), { recursive: true });
  workspace.preload = path.join(workspace.repoRoot, 'fixture-tools.js');
  fs.writeFileSync(workspace.preload, `(${installFixtureTools})();\n`);
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  const git = (...args) => {
    const result = child('git', args, { cwd: workspace.repoRoot, env });
    assert.equal(result.status, 0, output(result));
  };
  git('init', '-q');
  git('add', ...BASELINE);
  return workspace;
}

function writeAuthoredInputs(workspace) {
  const art = path.join(workspace.sourceDir, 'art');
  const references = path.join(workspace.sourceDir, 'references');
  const drawing = path.join(art, 'frames', 'walk', 'step.png');
  const reference = path.join(references, 'turnaround.png');
  const controller = path.join(workspace.sourceDir, 'controller.json');
  const combat = path.join(workspace.sourceDir, 'combat.json');
  const pixel = () => [35, 70, 135, 255];
  writeJson(path.join(art, 'fighter.json'), { id: FIGHTER });
  writeRgbaPng(drawing, 2, 2, pixel);
  writeRgbaPng(reference, 2, 2, pixel);
  writeJson(controller, { hold: [4, 6] });
  writeJson(combat, { moves: { sn: { damage: 5 } } });
  return { drawing, reference, controller, combat };
}

function pendingReview(result, stage) {
  assert.equal(result.status, 'blocked');
  assert.equal(result.next.stage, stage);
  assert.equal(result.stages[stage].status, 'blocked');
  assert.equal(path.dirname(result.next.evidence), result.stages[stage].path);
  return result;
}

function verdictFor(workspace, pending, verdict = 'PASS') {
  const request = readJson(pending.next.evidence);
  const file = path.join(workspace.repoRoot, `${request.attempt}-${verdict}.json`);
  writeJson(file, {
    fighter: request.fighter, reviewEvidence: sha256File(pending.next.evidence), verdict
  });
  return file;
}

function approveDrawings(workspace, waiting) {
  const drawing = pendingReview(waiting ?? jsonResult(cli(workspace, '--through', 'drawings')), 'drawings');
  const result = jsonResult(cli(workspace, '--through', 'drawings', '--drawing-verdict', verdictFor(workspace, drawing)));
  assert.equal(result.stages.drawings.status, 'complete');
  return result;
}

function approveMotion(workspace, waiting) {
  const motion = pendingReview(waiting ?? jsonResult(cli(workspace)), 'motion');
  const result = jsonResult(cli(workspace, '--motion-verdict', verdictFor(workspace, motion)));
  assert.equal(result.status, 'accepted');
  assert.equal(result.stages.motion.status, 'complete');
  return result;
}

test('the current concept board and creative brief determine which option can be approved', t => {
  const workspace = fixture(t);
  fs.rmSync(workspace.briefPath);
  fs.rmSync(workspace.boardPath);
  const planned = jsonResult(cli(workspace, '--init', '--prompt', PROMPT, '--name', 'River Rook'));
  const initializedBrief = readJson(workspace.briefPath);
  assert.equal(initializedBrief.prompt, PROMPT);
  const conceptPlan = readJson(path.join(planned.stages.spec.path, 'concept-plan.json'));
  assert.equal(conceptPlan.fighter, FIGHTER);
  assert.deepEqual(conceptPlan.jobs.map(job => job.jobId), ['concept-1', 'concept-2', 'concept-3']);
  assert.ok(conceptPlan.jobs.every(job => job.prompt.includes(PROMPT)));
  const awaitingBoard = jsonResult(cli(workspace, '--through', 'concept'));
  assert.equal(awaitingBoard.stages.concept.status, 'blocked');
  assert.equal(awaitingBoard.next.boardPath, workspace.boardPath);

  writeBoard(workspace.boardPath);
  const pending = jsonResult(cli(workspace, '--through', 'production'));
  assert.equal(pending.status, 'awaiting-approval');
  assert.deepEqual(Object.keys(pending.concept.options), BOARD);
  assert.equal(pending.stages.production, undefined);

  jsonResult(approve(workspace, pending.concept.digest));
  const approved = jsonResult(cli(workspace, '--through', 'production'));
  assert.equal(approved.concept.approval, 'B');
  const plan = readJson(path.join(approved.stages.production.path, 'production-plan.json'));
  assert.equal(plan.approvedConcept.variantId, 'concept-2');
  assert.equal(plan.approvedConcept.sha256, sha256File(workspace.boardPath));
  assert.deepEqual(plan.jobs.map(({ jobId, relativeOutputPath, referenceImages }) => [jobId, relativeOutputPath, referenceImages]), [
    ['turnaround', 'turnaround.png', [plan.approvedConcept.imagePath]],
    ['action-reference', 'action-reference.png', [plan.approvedConcept.imagePath]],
    ['expressions', 'expressions.png', [plan.approvedConcept.imagePath]],
    ['specials', 'specials.png', [plan.approvedConcept.imagePath]]
  ]);

  const revisions = [
    ['board pixels', () => writeBoard(workspace.boardPath, 1)],
    ['creative prompt', () => writeJson(workspace.briefPath, { ...initializedBrief, prompt: `${PROMPT} A sharp-eyed lighthouse keeper.` })],
    ['selected option', () => {
      const brief = readJson(workspace.briefPath);
      brief.art.variants['concept-2'] = { name: 'Beacon Keeper', landmarks: 'Copper goggles above the beak.' };
      writeJson(workspace.briefPath, brief);
    }]
  ];
  let priorDigest = approved.concept.digest;
  for (const [revision, edit] of revisions) {
    edit();
    const staleApproval = approve(workspace, priorDigest);
    assert.equal(staleApproval.status, 1, `${revision}\n${output(staleApproval)}`);
    assert.match(output(staleApproval), /digest|current concept/i, revision);
    const revised = jsonResult(cli(workspace, '--through', 'production'));
    assert.equal(revised.status, 'awaiting-approval', revision);
    assert.equal(revised.stages.production, undefined, revision);
    assert.equal(revised.concept.approval, null, revision);
    assert.notEqual(revised.concept.digest, priorDigest, revision);
    priorDigest = revised.concept.digest;
    jsonResult(approve(workspace, priorDigest));
  }
});

test('changing atlas density keeps the concept approval and refreshes the prepared art', t => {
  const workspace = buildFixture(t);
  writeAuthoredInputs(workspace);
  approveCurrentConcept(workspace);
  const before = jsonResult(cli(workspace, '--through', 'art'));
  const brief = readJson(workspace.briefPath);
  writeJson(workspace.briefPath, { ...brief, gameplay: { density: 1.5 } });
  const tuned = jsonResult(cli(workspace, '--through', 'art'));

  assert.equal(tuned.concept.digest, before.concept.digest);
  assert.equal(tuned.concept.approval, 'B');
  assert.equal(tuned.stages.art.status, 'complete');
  assert.notEqual(tuned.stages.art.path, before.stages.art.path);
  assert.equal(readJson(path.join(before.stages.art.path, 'art-summary.json')).density, 1);
  assert.equal(readJson(path.join(tuned.stages.art.path, 'art-summary.json')).density, 1.5);
});

test('the factory rejects a fighter ID reserved by the shipped roster', t => {
  const workspace = fixture(t, 'rex');
  const controller = path.join(workspace.repoRoot, 'src', 'rex.js');
  const existing = fs.readFileSync(path.resolve(__dirname, '../src/rex.js'));
  fs.writeFileSync(controller, existing);
  const result = cli(workspace, '--through', 'spec');

  assert.equal(result.status, 1, output(result));
  assert.match(output(result), /fighter id rex already exists/i);
  assert.equal(fs.existsSync(workspace.work), false);
  assert.deepEqual(fs.readFileSync(controller), existing);
});

test('the build waits for a review of the exact drawing packet', t => {
  const workspace = buildFixture(t);
  approveCurrentConcept(workspace);

  const missing = jsonResult(cli(workspace, '--through', 'build'));
  assert.equal(missing.status, 'blocked');
  assert.equal(missing.next.stage, 'art');
  assert.equal(missing.stages.build, undefined);

  writeAuthoredInputs(workspace);
  const waiting = pendingReview(jsonResult(cli(workspace, '--through', 'build')), 'drawings');
  assert.equal(waiting.stages.build, undefined);
  const verdict = verdictFor(workspace, waiting);
  const request = readJson(waiting.next.evidence);
  assert.equal(request.concept, 'concept-2');
  writeJson(waiting.next.evidence, { ...request, fighter: 'tiderook' });

  const tampered = cli(workspace, '--drawing-verdict', verdict);
  assert.equal(tampered.status, 1, output(tampered));
  assert.match(output(tampered), /review request|evidence|digest/i);
  assert.equal(inspect(workspace).stages.build, undefined);
  assert.equal(fs.existsSync(path.join(workspace.work, 'game')), false);

  const retry = pendingReview(jsonResult(cli(workspace, '--through', 'drawings', '--retry')), 'drawings');
  assert.notEqual(retry.stages.drawings.path, waiting.stages.drawings.path);
  const approved = approveDrawings(workspace, retry);
  const built = jsonResult(cli(workspace, '--through', 'build'));
  assert.equal(built.status, 'built');
  assert.equal(built.stages.drawings.digest, approved.stages.drawings.digest);
  assert.equal(fs.readFileSync(path.join(built.game, 'index.html'), 'utf8'), CANDIDATE_HTML);

  const revised = jsonResult(approve(workspace, built.concept.digest, 'A'));
  assert.equal(revised.concept.digest, built.concept.digest);
  const newSelection = pendingReview(jsonResult(cli(workspace, '--through', 'build')), 'drawings');
  assert.equal(readJson(newSelection.next.evidence).concept, 'concept-1');
  assert.equal(newSelection.stages.build, undefined);
  assert.equal(newSelection.game, undefined);
});

test('both verdict imports reject files over 1 MiB and keep their review requests available', t => {
  const workspace = buildFixture(t);
  writeAuthoredInputs(workspace);
  approveCurrentConcept(workspace);
  const maxBytes = 1024 * 1024;

  for (const [stage, flag] of [['drawings', '--drawing-verdict'], ['motion', '--motion-verdict']]) {
    const waiting = pendingReview(jsonResult(cli(workspace, '--through', stage)), stage);
    const verdict = verdictFor(workspace, waiting);
    fs.appendFileSync(verdict, ' '.repeat(maxBytes + 1 - fs.statSync(verdict).size));

    const oversized = cli(workspace, '--through', stage, flag, verdict);
    assert.equal(oversized.status, 1, output(oversized));
    assert.match(oversized.stderr, /verdict.*1 MiB/i);
    const pending = pendingReview(inspect(workspace), stage);
    assert.equal(pending.next.evidence, waiting.next.evidence);
    assert.equal(pending.stages[stage].digest, waiting.stages[stage].digest);

    fs.truncateSync(verdict, maxBytes);
    const approved = jsonResult(cli(workspace, '--through', stage, flag, verdict));
    assert.equal(approved.stages[stage].status, 'complete');
  }
});

test('a rejected motion review needs a fresh packet and a new verdict before acceptance', t => {
  const workspace = buildFixture(t);
  writeAuthoredInputs(workspace);
  approveCurrentConcept(workspace);
  approveDrawings(workspace);
  jsonResult(cli(workspace, '--through', 'build'));
  const wrongFighterVerdict = path.join(workspace.repoRoot, 'unrelated-verdict.json');
  writeJson(wrongFighterVerdict, { fighter: 'tiderook', verdict: 'PASS' });
  const premature = cli(workspace, '--motion-verdict', wrongFighterVerdict);
  assert.equal(premature.status, 1, output(premature));
  assert.match(output(premature), /review request|evidence|pending/i);

  const automatic = cli({ ...workspace, autoPassMotion: true });
  assert.equal(automatic.status, 1, output(automatic));
  const automaticResult = JSON.parse(automatic.stdout);
  assert.equal(automaticResult.stages.motion.status, 'failed');
  assert.match(automaticResult.next.message, /requires an independent verdict/i);

  const waiting = pendingReview(jsonResult(cli(workspace, '--retry')), 'motion');
  const oldPassingVerdict = verdictFor(workspace, waiting);
  writeJson(wrongFighterVerdict, { ...readJson(oldPassingVerdict), fighter: 'tiderook' });
  const foreign = pendingReview(jsonResult(cli(workspace, '--motion-verdict', wrongFighterVerdict)), 'motion');
  assert.equal(foreign.next.evidence, waiting.next.evidence);

  const rejected = cli(workspace, '--motion-verdict', verdictFor(workspace, waiting, 'FAIL'));
  assert.equal(rejected.status, 1, output(rejected));
  assert.equal(JSON.parse(rejected.stdout).status, 'failed');
  const blocked = inspect(workspace);
  assert.equal(blocked.stages.motion.status, 'failed');
  assert.equal(blocked.stages.motion.path, waiting.stages.motion.path);
  const reuseRejection = cli(workspace, '--motion-verdict', oldPassingVerdict);
  assert.equal(reuseRejection.status, 1, output(reuseRejection));
  assert.equal(inspect(workspace).stages.motion.status, 'failed');

  const combined = cli(workspace, '--retry', '--motion-verdict', oldPassingVerdict);
  assert.equal(combined.status, 1, output(combined));
  assert.match(output(combined), /retry|verdict/i);

  const retry = pendingReview(jsonResult(cli(workspace, '--retry')), 'motion');
  assert.equal(retry.stages.build.digest, waiting.stages.build.digest);
  assert.notEqual(retry.stages.motion.path, waiting.stages.motion.path);
  const request = readJson(retry.next.evidence);
  assert.equal(request.buildDigest, retry.stages.build.digest);
  assert.equal(request.drawingDigest, retry.stages.drawings.digest);

  const stale = pendingReview(jsonResult(cli(workspace, '--motion-verdict', oldPassingVerdict)), 'motion');
  assert.equal(stale.next.evidence, retry.next.evidence);
  const accepted = approveMotion(workspace, retry);
  assert.equal(accepted.game, waiting.game);
  assert.equal(inspect(workspace).status, 'accepted');
});

test('revision checks preserve only the approvals upstream of the changed input', t => {
  const workspace = buildFixture(t);
  const files = writeAuthoredInputs(workspace);
  approveCurrentConcept(workspace);
  approveDrawings(workspace);
  let accepted = approveMotion(workspace);
  const stages = ['spec', 'concept', 'production', 'art', 'drawings', 'build', 'motion'];
  const revisions = [
    ['review logic', 'motion', () => fs.appendFileSync(path.join(workspace.repoRoot, 'tools/factory/review.js'), '\n// motion revision')],
    ['tracked baseline', 'build', () => fs.appendFileSync(path.join(workspace.repoRoot, 'build.js'), '\n// game revision')],
    ['controller timings', 'drawings', () => writeJson(files.controller, { hold: [5, 7] })],
    ['combat timing', 'drawings', () => writeJson(files.combat, { moves: { sn: { damage: 9 } } })],
    ['reference art', 'art', () => writeRgbaPng(files.reference, 2, 2, () => [95, 25, 45, 255])],
    ['motion cel', 'art', () => writeRgbaPng(files.drawing, 2, 2, () => [90, 25, 45, 255])]
  ];
  for (const [revision, first, edit] of revisions) {
    edit();
    const stale = inspect(workspace);
    const index = stages.indexOf(first);
    assert.equal(stale.stages[first].status, 'stale', revision);
    assert.equal(stale.next.stage, first, revision);
    assert.equal(stale.concept.approval, 'B', revision);
    for (const stage of stages.slice(0, index)) {
      assert.equal(stale.stages[stage].digest, accepted.stages[stage].digest, `${revision}: ${stage}`);
    }
    for (const stage of stages.slice(index + 1)) {
      assert.equal(stale.stages[stage], undefined, `${revision}: ${stage}`);
    }

    if (first === 'art' || first === 'drawings') approveDrawings(workspace);
    const next = approveMotion(workspace);
    assert.notEqual(next.stages[first].path, accepted.stages[first].path, revision);
    assert.equal(next.concept.digest, accepted.concept.digest, revision);
    accepted = next;
  }
});

test('an interrupted build remains isolated and a fresh attempt can finish', t => {
  const workspace = buildFixture(t);
  const inputs = writeAuthoredInputs(workspace);
  const baseline = path.join(workspace.repoRoot, 'src', 'sim.js');
  const original = fs.readFileSync(baseline, 'utf8');
  approveCurrentConcept(workspace);
  const reviewed = approveDrawings(workspace);

  const interrupted = cli({ ...workspace, interrupt: true }, '--through', 'build');
  assert.equal(interrupted.signal, 'SIGKILL', output(interrupted));
  const progress = jsonResult(cli(workspace, '--progress'));
  assert.equal(progress.verification, 'recorded');
  assert.equal(progress.stages.build.status, 'interrupted');
  const incomplete = inspect(workspace);
  assert.equal(incomplete.stages.build.status, 'interrupted');
  const partial = path.join(incomplete.stages.build.path, 'game', 'index.html');
  assert.equal(fs.readFileSync(partial, 'utf8'), 'partial fixture build');
  assert.equal(incomplete.game, undefined);

  const resumed = jsonResult(cli(workspace, '--through', 'build', '--retry'));
  assert.equal(resumed.status, 'built');
  assert.equal(resumed.stages.drawings.digest, reviewed.stages.drawings.digest);
  assert.notEqual(resumed.stages.build.path, incomplete.stages.build.path);
  assert.equal(fs.readFileSync(path.join(resumed.game, 'index.html'), 'utf8'), CANDIDATE_HTML);
  assert.equal(fs.readFileSync(path.join(resumed.game, 'src', 'sim.js'), 'utf8'), `${original}\n// candidate ${FIGHTER}`);
  assert.equal(fs.readFileSync(path.join(resumed.game, 'src', `${FIGHTER}.js`), 'utf8'), `// controller ${fs.readFileSync(inputs.controller, 'utf8')}`);
  assert.equal(fs.readFileSync(baseline, 'utf8'), original);
  assert.equal(fs.existsSync(path.join(workspace.repoRoot, 'src', `${FIGHTER}.js`)), false);
  assert.equal(fs.existsSync(path.join(workspace.repoRoot, 'art', FIGHTER)), false);
  assert.equal(fs.existsSync(path.join(workspace.repoRoot, 'index.html')), false);
});
