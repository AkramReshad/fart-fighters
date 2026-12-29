'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { cloneRepoSandbox, sha256File, writeRgbaPng } = require('./e2e/lib/sandbox.js');

const FIGHTER = 'riverrook';
const PROMPT = 'A bipedal river bird in a blue raincoat, with a narrow beak and long yellow boots.';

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
  const briefPath = path.join(repoRoot, 'fighters', id, 'brief.json');
  const boardPath = path.join(path.dirname(briefPath), 'concepts.png');
  const work = path.join(repoRoot, 'artifacts', 'factory', id);
  writeJson(briefPath, { schemaVersion: 1, id, name: 'River Rook', prompt: PROMPT });
  writeBoard(boardPath);
  return { repoRoot, briefPath, boardPath, work };
}

function child(args, opts) {
  const result = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 15000, ...opts });
  assert.ifError(result.error);
  return result;
}

function output(result) {
  return `${result.stdout}\n${result.stderr}`;
}

function cli(workspace, ...flags) {
  const preload = workspace.preload ? ['--require', workspace.preload] : [];
  const entry = path.join(workspace.repoRoot, 'tools', 'create-fighter.js');
  return child([...preload, entry, workspace.briefPath, '--json', ...flags], {
    cwd: workspace.repoRoot,
    env: { ...process.env, FF_FACTORY_FIXTURE_INTERRUPT: workspace.interrupt ? '1' : '' }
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

function installFixtureTools() {
  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  const path = require('node:path');
  const pipeline = require('./tools/factory/pipeline.js');
  const realRun = pipeline.runFactory;
  pipeline.runFactory = options => realRun({
    ...options,
    services: {
      generateArt({ design, artDir }) {
        fs.mkdirSync(path.join(artDir, 'frames'), { recursive: true });
        const { archetype, density } = design.gameplay;
        fs.writeFileSync(path.join(artDir, 'fighter.json'), JSON.stringify({ id: design.id, archetype, density }));
        return { fighter: design.id };
      },
      generateController({ brief, outputDir }) {
        fs.writeFileSync(path.join(outputDir, brief.id + '.js'), 'void 0');
      },
      integrateFighter({ gameRoot, brief, plan, controllerDir }) {
        fs.copyFileSync(path.join(controllerDir, brief.id + '.js'), path.join(gameRoot, 'src', brief.id + '.js'));
        fs.appendFileSync(path.join(gameRoot, 'src', 'sim.js'), `\n// candidate ${brief.id} ${plan.approvedConcept.variantId}`);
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
      reviewCandidate({ attemptDir, fighter, buildDigest, verdictPath }) {
        const request = { fighter, buildDigest };
        fs.writeFileSync(path.join(attemptDir, 'review-request.json'), JSON.stringify(request));
        if (!verdictPath) return { status: 'blocked', message: 'Independent review is pending.' };
        assert.deepEqual(JSON.parse(fs.readFileSync(verdictPath, 'utf8')), request);
        return { status: 'passed' };
      }
    }
  });
}

function withFixtureTools(workspace) {
  const preload = path.join(workspace.repoRoot, 'fixture-tools.js');
  fs.writeFileSync(preload, `(${installFixtureTools})();\n`);
  return { ...workspace, preload };
}

function buildFixture(t) {
  const workspace = withFixtureTools(fixture(t));
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: workspace.repoRoot, encoding: 'utf8', timeout: 15000, env });
    assert.ifError(result.error);
    assert.equal(result.status, 0, output(result));
  };
  git('init', '-q');
  git('add', 'build.js', 'browser.config.mjs', 'src/sim.js', 'tools/pack-fighter.js', 'tools/pack-lineup.js');

  return workspace;
}

test('a prompt produces three concept jobs and each creative revision needs approval', t => {
  const workspace = fixture(t);
  fs.rmSync(workspace.briefPath);
  fs.rmSync(workspace.boardPath);
  const planned = jsonResult(cli(workspace, '--init', '--prompt', PROMPT, '--name', 'River Rook'));
  const initializedBrief = readJson(workspace.briefPath);
  assert.equal(initializedBrief.prompt, PROMPT);
  assert.equal(initializedBrief.gameplay.archetype, 'standard');
  const conceptPlan = readJson(path.join(planned.stages.spec.path, 'concept-plan.json'));
  assert.equal(conceptPlan.fighter, FIGHTER);
  assert.deepEqual(conceptPlan.jobs.map(job => job.jobId), ['concept-1', 'concept-2', 'concept-3']);
  assert.ok(conceptPlan.jobs.every(job => job.prompt.includes(PROMPT)));
  const awaitingBoard = jsonResult(cli(workspace, '--through', 'concept'));
  assert.equal(awaitingBoard.stages.concept.status, 'awaiting-board');
  assert.equal(awaitingBoard.next.boardPath, workspace.boardPath);

  writeBoard(workspace.boardPath);
  const pending = jsonResult(cli(workspace, '--through', 'production'));
  assert.equal(pending.status, 'awaiting-approval');
  assert.match(pending.concept.digest, /^[a-f0-9]{64}$/);
  assert.equal(pending.stages.production, undefined);

  const draft = jsonResult(cli(workspace, '--draft', '--select', 'A', '--through', 'production'));
  const draftPlan = readJson(path.join(draft.stages.production.path, 'production-plan.json'));
  assert.equal(draftPlan.approvedConcept.variantId, 'concept-1');
  assert.equal(inspect(workspace).concept.approval, null);

  jsonResult(approve(workspace, pending.concept.digest));
  const approved = jsonResult(cli(workspace, '--through', 'production'));
  assert.equal(approved.concept.approval, 'B');
  const plan = readJson(path.join(approved.stages.production.path, 'production-plan.json'));
  assert.equal(plan.approvedConcept.variantId, 'concept-2');
  assert.equal(plan.approvedConcept.sha256, sha256File(plan.approvedConcept.imagePath));
  assert.deepEqual(plan.jobs.map(job => job.referenceImages), [[plan.approvedConcept.imagePath], [plan.approvedConcept.imagePath]]);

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

test('tuning atlas density keeps the approved option and applies the new density to fresh frames', t => {
  const workspace = withFixtureTools(fixture(t));
  const brief = readJson(workspace.briefPath);
  brief.gameplay = { archetype: 'agile', density: 1 };
  writeJson(workspace.briefPath, brief);
  const initial = jsonResult(cli(workspace, '--through', 'concept'));
  jsonResult(approve(workspace, initial.concept.digest));
  const before = jsonResult(cli(workspace, '--through', 'frames'));
  assert.deepEqual(readJson(path.join(before.stages.frames.path, 'source', 'fighter.json')), {
    id: FIGHTER, archetype: 'agile', density: 1
  });

  brief.gameplay.density = 1.5;
  writeJson(workspace.briefPath, brief);
  const tuned = jsonResult(cli(workspace, '--through', 'frames'));
  assert.equal(tuned.status, 'complete');
  assert.equal(tuned.concept.digest, before.concept.digest);
  assert.equal(tuned.concept.approval, 'B');
  assert.notEqual(tuned.stages.frames.path, before.stages.frames.path);
  assert.deepEqual(readJson(path.join(tuned.stages.frames.path, 'source', 'fighter.json')), {
    id: FIGHTER, archetype: 'agile', density: 1.5
  });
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

test('draft review can be promoted only for the approved option and unchanged build', t => {
  const workspace = buildFixture(t);
  const baseline = path.join(workspace.repoRoot, 'src', 'sim.js');
  const original = fs.readFileSync(baseline, 'utf8');
  const draftFlags = ['--draft', '--select', 'B'];
  const draft = jsonResult(cli(workspace, ...draftFlags));
  const officialLink = path.join(workspace.work, 'game');
  assert.equal(draft.status, 'blocked');
  assert.equal(draft.next.stage, 'review');
  assert.equal(draft.gameLink, path.join(workspace.work, 'drafts', 'B', 'game'));
  assert.equal(fs.realpathSync(draft.gameLink), draft.game);

  const verdict = path.join(workspace.repoRoot, 'review.json');
  fs.copyFileSync(path.join(draft.stages.review.path, 'review-request.json'), verdict);
  const reviewedDraft = jsonResult(cli(workspace, ...draftFlags, '--verdict', verdict));
  assert.equal(reviewedDraft.status, 'draft-reviewed');
  assert.equal(fs.existsSync(officialLink), false);
  assert.equal(inspect(workspace).status, 'awaiting-approval');

  jsonResult(approve(workspace, draft.concept.digest, 'A'));
  const other = jsonResult(cli(workspace));
  assert.equal(other.status, 'blocked');
  assert.equal(other.next.stage, 'review');
  assert.notEqual(other.stages.build.digest, reviewedDraft.stages.build.digest);

  jsonResult(approve(workspace, draft.concept.digest));
  const accepted = jsonResult(cli(workspace));
  assert.equal(accepted.status, 'accepted');
  assert.deepEqual(accepted.stages, reviewedDraft.stages);
  assert.equal(fs.realpathSync(officialLink), accepted.game);
  const candidateSource = path.join(accepted.game, 'src', 'sim.js');
  assert.equal(fs.readFileSync(candidateSource, 'utf8'), `${original}\n// candidate ${FIGHTER} concept-2`);
  assert.equal(fs.readFileSync(baseline, 'utf8'), original);
  assert.equal(fs.existsSync(path.join(workspace.repoRoot, 'src', `${FIGHTER}.js`)), false);

  fs.appendFileSync(path.join(workspace.repoRoot, 'build.js'), '\n// edited game build');
  const stale = inspect(workspace);
  assert.equal(stale.stages.build.status, 'stale');
  assert.equal(stale.game, undefined);
  const changed = jsonResult(cli(workspace));
  assert.equal(changed.status, 'blocked');
  assert.equal(changed.next.stage, 'review');
  assert.deepEqual(changed.stages.frames, accepted.stages.frames);
  assert.deepEqual(changed.stages.controller, accepted.stages.controller);
  assert.notEqual(changed.game, accepted.game);
  assert.notEqual(changed.stages.build.digest, accepted.stages.build.digest);
  assert.equal(readJson(path.join(changed.stages.review.path, 'review-request.json')).buildDigest, changed.stages.build.digest);
  assert.equal(fs.realpathSync(officialLink), changed.game);
  assert.equal(fs.readFileSync(candidateSource, 'utf8'), `${original}\n// candidate ${FIGHTER} concept-2`);
});

test('a hard interrupt during build leaves the attempt unpublished and a fresh CLI run recovers', t => {
  const workspace = buildFixture(t);
  const concept = jsonResult(cli(workspace, '--through', 'concept')).concept;
  jsonResult(approve(workspace, concept.digest));

  const interrupted = cli({ ...workspace, interrupt: true }, '--through', 'build');
  assert.equal(interrupted.signal, 'SIGKILL', output(interrupted));
  const incomplete = inspect(workspace);
  assert.equal(incomplete.stages.build.status, 'interrupted');
  const partial = path.join(incomplete.stages.build.path, 'game', 'index.html');
  assert.equal(fs.readFileSync(partial, 'utf8'), 'partial fixture build');
  const officialLink = path.join(workspace.work, 'game');
  assert.equal(fs.existsSync(officialLink), false);

  const resumed = jsonResult(cli(workspace, '--through', 'build', '--retry'));
  assert.equal(resumed.status, 'built');
  assert.deepEqual(resumed.stages.controller, incomplete.stages.controller);
  assert.notEqual(resumed.stages.build.path, incomplete.stages.build.path);
  assert.equal(fs.realpathSync(officialLink), resumed.game);
  assert.equal(fs.readFileSync(path.join(resumed.game, 'index.html'), 'utf8'), '<title>Candidate build</title>');
});
