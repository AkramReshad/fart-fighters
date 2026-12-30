const fs = require('node:fs');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');
const { SHA256, digest, fingerprint, stat, directory, regular, readJson, readVerdictFile, writeJson, createJson, loadState,
  saveState, withFactoryLock, factoryWriter, treeDigest, outputDir } = require('./state.js');

const exec = promisify(execFile);
const STAGES = Object.freeze(['spec', 'concept', 'previews', 'production', 'art', 'drawings', 'build', 'motion']);
const OPTIONS = Object.freeze({ A: 'concept-1', B: 'concept-2', C: 'concept-3' });
const CONTROLLER_FILES = ['controller.json', 'combat.json'];
const BASELINE = ['.nvmrc', 'build.js', 'browser.config.mjs', 'src', 'tools', 'scripts', 'vendor', 'art',
  'test/animation.html', 'test/strike-check.js', 'test/footwork-check.js', 'test/motion-check.js',
  'test/guard-continuity.js', 'test/model-continuity.js'];
const REQUIRED_BUILD_FILES = ['build.js', 'browser.config.mjs', 'src/sim.js', 'tools/pack-fighter.js', 'tools/pack-lineup.js'];
const SPEC_CODE = ['tools/factory/spec.js', 'tools/validate-source.js'];
const VERDICT_STAGES = ['previews', 'drawings', 'motion'];
const PREVIEW_CODE = ['tools/factory/previews.js', 'tools/factory/preview-render.js',
  'tools/png.js', 'tools/validate-source.js', 'tools/fighter-registration.js', 'tools/register-frame.js',
  'tools/gen-common.js', 'tools/gen-fighter.js', 'src/font.js', 'tools/factory/preview-stage.png',
  'tools/compile-meta.js', 'art/schema/animation.schema.json'];
const ART_CODE = ['tools/factory/art.js', 'tools/factory/drawings.js', 'tools/gen-fighter.js', 'tools/register-frame.js',
  'tools/validate-source.js', 'tools/fighter-registration.js', 'tools/png.js', 'tools/webp-sheet.js',
  'tools/pack-fighter.js', 'tools/atlas-packer.js', 'tools/gen-common.js', 'tools/gen-templates.js',
  'tools/image-output.js', 'tools/image-aspect-ratios.json', 'art/schema/animation.schema.json',
  'src/sim.js', 'src/stance.js'];
const BUILD_CODE = ['tools/factory/integration.js', 'tools/factory/integration-combat.js', 'tools/factory/controller.js'];
const MOTION_CODE = ['tools/factory/review.js', 'tools/factory/review-motion.js', 'tools/factory/quality.js',
  'tools/factory/balance.js', 'tools/qc/pose_telemetry.py', 'tools/qc/pose_cache.py', 'tools/qc/critic.js',
  'tools/validate-source.js', 'scripts/browser-use/fighter-showcase.js', 'scripts/browser-use/motion.js'];
const CHILD_ENV = ['PATH', 'HOME', 'USERPROFILE', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'LC_CTYPE',
  'TMPDIR', 'TMP', 'TEMP', 'SYSTEMROOT', 'XDG_CACHE_HOME', 'UV_CACHE_DIR', 'UV_PYTHON_INSTALL_DIR',
  'PLAYWRIGHT_BROWSERS_PATH', 'BROWSER_RUNTIME_DIR', 'BROWSER_RUNTIME_DAEMON_NODE', 'TORCH_HOME', 'TZ'];
const TRANSIENT_SPAWN = new Set(['EAGAIN', 'EBUSY', 'EMFILE', 'ENFILE', 'ENOMEM', 'ETXTBSY']);

function childEnv(extra = {}) {
  return { ...Object.fromEntries(CHILD_ENV.filter(key => process.env[key] !== undefined)
    .map(key => [key, process.env[key]])), ...extra };
}

function checkOptions(options) {
  const { select, approve, digest: approvalDigest, through } = options;
  if (through !== undefined && !STAGES.includes(through)) {
    throw Error(`Unknown factory stage ${through}. Choose ${STAGES.join(', ')}.`);
  }
  if (approve !== undefined && (approve !== 'concept' || !Object.hasOwn(OPTIONS, select) || !SHA256.test(approvalDigest || ''))) {
    throw Error('Use --approve concept --digest <reviewed preview SHA-256> --select <A|B|C>.');
  }
  if (!approve && (approvalDigest !== undefined || select !== undefined)) {
    throw Error('--digest and --select require --approve concept.');
  }
  const verdictStages = VERDICT_STAGES.filter(stage => verdictPathFor(options, stage) !== undefined);
  if (verdictStages.length > 1) throw Error('Submit verdicts in separate runs.');
  const [verdictStage] = verdictStages;
  if (verdictStage && (approve || options.retry || options.status || options.progress ||
      (through && STAGES.indexOf(through) < STAGES.indexOf(verdictStage)))) {
    throw Error(`Verdict import must reach ${verdictStage} and run separately from approval, inspection, and retry.`);
  }
  if (options.status && options.progress) throw Error('Choose --status or --progress.');
  if ((options.status || options.progress) && (approve || options.retry)) throw Error('Inspection cannot approve or retry.');
  if (approve && through && STAGES.indexOf(through) < STAGES.indexOf('previews')) {
    throw Error('Concept approval requires reaching the previews stage.');
  }
  return verdictStage;
}

function verdictPathFor(options, stage) {
  return { previews: options.previewVerdictPath, drawings: options.drawingVerdictPath, motion: options.motionVerdictPath }[stage];
}

function ensurePath(root, children, create = false) {
  let current = root;
  for (const child of children) {
    current = path.join(current, child);
    if (!directory(current, create)) return null;
  }
  return current;
}

function checkFighterId(repoRoot, id) {
  if (typeof id !== 'string' || !/^[a-z][a-z0-9]{0,31}$/.test(id)) throw Error('Invalid fighter id.');
  if (stat(path.join(repoRoot, 'art', id)) || stat(path.join(repoRoot, 'src', `${id}.js`))) {
    throw Error(`Fighter id ${id} already exists in the game. Choose a new fighter id.`);
  }
}

function initializeBrief(options) {
  checkOptions(options);
  const repoRoot = fs.realpathSync(options.repoRoot);
  const briefPath = path.resolve(options.briefPath);
  const id = options.id ?? path.basename(path.dirname(briefPath));
  checkFighterId(repoRoot, id);
  if (briefPath !== path.join(repoRoot, 'fighters', id, 'brief.json')) {
    throw Error('--init must target fighters/<id>/brief.json in this project.');
  }
  const brief = service(options.services ?? {}, 'spec', 'createBrief')({ id, name: options.name, prompt: options.prompt });
  ensurePath(repoRoot, ['fighters', id], true);
  if (stat(briefPath)) throw Error(`Fighter brief already exists at ${briefPath}.`);
  createJson(briefPath, brief);
  return brief;
}

function snapshotFile(file) {
  if (!regular(file)) throw Error(`Missing required file ${file}`);
  return digest(fs.readFileSync(file));
}

function pathDigest(root, names) {
  return fingerprint(names.map(name => [name, snapshotFile(path.join(root, name))]));
}

function verifyInput(name, expected, actual) {
  if (fingerprint(expected) !== fingerprint(actual)) throw Error(`${name} changed during this run. Run the factory again.`);
}

function copySnapshot(from, to, expected) {
  if (!regular(from)) throw Error(`Missing required file ${from}`);
  fs.copyFileSync(from, to, fs.constants.COPYFILE_FICLONE | fs.constants.COPYFILE_EXCL);
  if (snapshotFile(to) !== expected) throw Error(`Input changed while copying ${from}. Run the factory again.`);
}

function readBaseline(repoRoot) {
  const tracked = execFileSync('git', ['ls-files', '--cached', '-z', '--', ...BASELINE], {
    cwd: repoRoot, env: childEnv(), encoding: 'utf8'
  }).split('\0').filter(name => name && name !== 'tools/create-fighter.js' && !name.startsWith('tools/factory/'));
  const manifest = [];
  for (const name of [...new Set(tracked)].sort()) {
    const file = path.join(repoRoot, name);
    if (!regular(file)) continue;
    if (fs.realpathSync(file) !== file) throw Error(`Expected a local tracked game file at ${file}`);
    manifest.push([name, snapshotFile(file)]);
  }
  const names = new Set(manifest.map(([name]) => name));
  for (const required of REQUIRED_BUILD_FILES) {
    if (!names.has(required)) throw Error(`Candidate baseline is missing tracked game file ${required}`);
  }
  return {
    identity: fingerprint(manifest),
    copyTo(target) {
      for (const [name, expected] of manifest) {
        const from = path.join(repoRoot, name);
        const to = path.join(target, name);
        if (fs.realpathSync(from) !== from) throw Error(`Game baseline changed at ${name}. Run the factory again.`);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        copySnapshot(from, to, expected);
      }
    }
  };
}

function toolchain(repoRoot) {
  const versions = ['cwebp', 'dwebp'].map(tool => {
    try {
      return execFileSync(tool, ['-version'], { cwd: repoRoot, env: childEnv(), encoding: 'utf8', timeout: 10000 }).trim();
    } catch (error) {
      throw Error(`Install ${tool} from libwebp and make it available on PATH.`, { cause: error });
    }
  });
  return [process.version, process.platform, process.arch, ...versions];
}

async function reviewIdentity(gameRoot) {
  const tools = path.join(gameRoot, 'tools', 'qc');
  const { readCaptureInputs } = require(path.join(tools, 'capture-inputs.js'));
  const { captureLabelFontDigest } = require(path.join(tools, 'capture.js'));
  const capture = readCaptureInputs(gameRoot).identity;
  const labels = await captureLabelFontDigest(AbortSignal.timeout(30_000));
  return fingerprint([capture, labels]);
}

function commandRunner(log) {
  return async (command, args, options = {}) => {
    const opts = {
      cwd: options.cwd, env: childEnv(options.env), shell: false, encoding: 'utf8',
      timeout: options.timeout ?? 15 * 60 * 1000, maxBuffer: 8 * 1024 * 1024
    };
    fs.appendFileSync(log, `\n${path.basename(command)} ${args.join(' ')}\n`);
    const writeOutput = result => fs.appendFileSync(log, `${result.stdout || ''}${result.stderr || ''}\n`);
    for (let attempt = 1; ; attempt++) {
      try {
        const result = await exec(command, args, opts);
        writeOutput(result);
        return result;
      } catch (error) {
        writeOutput(error);
        if (attempt === 2 || !TRANSIENT_SPAWN.has(error.code) || !error.syscall?.startsWith('spawn ')) throw error;
        fs.appendFileSync(log, `Process did not start (${error.code}). Retrying ${path.basename(command)}.\n`);
        await delay(100);
      }
    }
  };
}

function service(services, module, name) {
  return services[name] ?? require(`./${module}.js`)[name];
}

function artifact(root, row, file) {
  return path.join(outputDir(root, row), file);
}

function sameOutput(root, row) {
  try { return treeDigest(outputDir(root, row)) === row.digest; }
  catch (error) {
    if (error.code === 'EACCES' || error.code === 'EPERM') throw error;
    return false;
  }
}

function viewStage(root, row, status = row.status) {
  return {
    status,
    path: outputDir(root, row),
    attempts: row.tries,
    ...(row.digest ? { digest: row.digest } : {}),
    ...(row.awaitingVerdict ? { awaitingVerdict: true } : {}),
    ...(row.next ? { next: row.next } : {})
  };
}

function outcome(report, status, next) {
  report.status = status;
  if (next) report.next = next;
  return report;
}

function recordedProgress(workspace, id, through) {
  const state = loadState(workspace, id, STAGES);
  const report = { fighter: id, workspace, verification: 'recorded', stages: {} };
  for (const stage of STAGES) {
    const row = state.stages[stage];
    if (!row) {
      report.stages[stage] = { status: 'pending' };
      return outcome(report, 'pending');
    }
    const status = row.status === 'running' && !factoryWriter(workspace) ? 'interrupted' : row.status;
    report.stages[stage] = viewStage(workspace, row, status);
    if (status !== 'complete') return outcome(report, status, row.next);
    if (stage === through) break;
  }
  return outcome(report, 'recorded');
}

function stageResult(result) {
  if (!['passed', 'blocked', 'failed'].includes(result?.status) ||
      (result.awaitingVerdict && (result.status !== 'blocked' || !result.evidence))) {
    throw Error('Factory stage returned an invalid result.');
  }
  return result;
}

async function runFactory(options) {
  const verdictStage = checkOptions(options);
  const verdictPath = verdictPathFor(options, verdictStage);
  const services = options.services ?? {};
  const repoRoot = fs.realpathSync(options.repoRoot ?? path.resolve(__dirname, '../..'));
  const briefPath = path.resolve(options.briefPath);
  const briefHash = options.progress ? null : snapshotFile(briefPath);
  const brief = service(services, 'spec', 'readBrief')(briefPath);
  checkFighterId(repoRoot, brief.id);
  const sourceDir = path.join(repoRoot, 'fighters', brief.id);
  if (briefPath !== path.join(sourceDir, 'brief.json') || !ensurePath(repoRoot, ['fighters', brief.id])) {
    throw Error('The fighter brief must be at fighters/<id>/brief.json in this project.');
  }
  const verifyBrief = () => verifyInput('Fighter brief', briefHash, snapshotFile(briefPath));
  if (!options.progress) verifyBrief();
  const workspace = path.join(repoRoot, 'artifacts', 'fighters', brief.id);
  ensurePath(repoRoot, ['artifacts', 'fighters', brief.id], !options.status && !options.progress && !options.approve && !verdictStage);
  const through = options.through ?? 'motion';
  if (options.progress) return recordedProgress(workspace, brief.id, through);
  if (options.approve && !directory(workspace)) throw Error('Prepare and review all three animated previews before selecting a concept.');
  if (verdictStage && !directory(workspace)) throw Error(`Prepare a current ${verdictStage} review request before importing a verdict.`);
  let imported = false;

  async function run() {
    const state = loadState(workspace, brief.id, STAGES);
    const records = state.stages;
    const report = { fighter: brief.id, workspace, verification: 'checked', stages: {} };
    const readPipelineCode = () => pathDigest(repoRoot, ['tools/factory/pipeline.js', 'tools/factory/state.js']);
    const pipelineCode = readPipelineCode();

    function forgetAfter(stage) {
      const later = STAGES.slice(STAGES.indexOf(stage) + 1);
      for (const entry of later) delete records[entry];
      if (STAGES.indexOf(stage) <= STAGES.indexOf('previews')) state.approval = null;
    }

    function show(stage, status, message, details = {}) {
      report.stages[stage] = { status };
      return outcome(report, status, { stage, message, ...details });
    }

    function verifyStages(...rows) {
      if (rows.some(row => !sameOutput(workspace, row))) {
        throw Error('A verified factory artifact changed during this run. Run the factory again.');
      }
    }

    async function step(stage, scope, perform, verify) {
      const input = fingerprint([1, stage, pipelineCode, scope]);
      const previous = records[stage];
      const sameInput = previous?.input === input;
      const importing = verdictStage === stage;
      const preview = options.status || (verdictStage && !imported && !importing) ||
        (options.approve && STAGES.indexOf(stage) <= STAGES.indexOf('previews'));
      const sealed = sameInput && (previous.status === 'complete' || previous.awaitingVerdict);
      const current = sealed && sameOutput(workspace, previous);
      const verifyCurrentScope = async () => {
        verifyBrief();
        await verify();
        verifyInput('Factory tooling', pipelineCode, readPipelineCode());
      };
      if (importing && (!current || !previous.awaitingVerdict)) {
        throw Error(`There is no current ${stage} review request awaiting a verdict. Run the factory to prepare one.`);
      }
      if (!importing && current && previous.status === 'complete') {
        if (stage === through) {
          await verifyCurrentScope();
          verifyStages(previous);
        }
        report.stages[stage] = viewStage(workspace, previous);
        return previous;
      }
      if (preview) {
        if (!sameInput || (sealed && !current)) {
          show(stage, 'pending', `Run the factory to prepare ${stage}.`);
          if (previous) report.stages[stage] = viewStage(workspace, previous, 'stale');
        } else if (previous.status === 'running') {
          const owner = factoryWriter(workspace);
          const status = owner ? 'running' : 'interrupted';
          show(stage, status, owner ? `${stage} is running (PID ${owner.pid}).` :
            `Run the factory to resume after ${stage} was interrupted.`, { evidence: outputDir(workspace, previous) });
          report.stages[stage] = viewStage(workspace, previous, status);
        } else {
          report.stages[stage] = viewStage(workspace, previous);
          outcome(report, previous.status, previous.next);
        }
        return null;
      }
      if (!importing && !options.retry && current && previous.awaitingVerdict) {
        report.stages[stage] = viewStage(workspace, previous);
        outcome(report, previous.status, previous.next);
        return null;
      }
      if (!importing && !options.retry && sameInput && !sealed && ['blocked', 'failed'].includes(previous.status)) {
        report.stages[stage] = viewStage(workspace, previous);
        outcome(report, previous.status, previous.next);
        return null;
      }
      if (!importing && !options.retry && sealed && previous.awaitingVerdict && !current) {
        show(stage, 'blocked', `${stage} review evidence changed. Run with --retry to prepare a fresh review request.`);
        report.stages[stage] = viewStage(workspace, previous, 'stale');
        return null;
      }

      const verdictHash = importing ? digest(readVerdictFile(verdictPath)) : null;
      const runs = ensurePath(workspace, ['.runs'], true);
      const logs = ensurePath(workspace, ['logs'], true);
      const target = importing ? outputDir(workspace, previous) : fs.mkdtempSync(path.join(runs, `${stage}-`));
      const log = path.join(logs, `${path.basename(target)}.log`);
      if (!regular(log)) fs.writeFileSync(log, '', { flag: 'wx', mode: 0o600 });
      const row = { input, status: 'running', attempt: path.basename(target),
        tries: sameInput ? previous.tries + Number(!importing) : 1 };
      if (!importing) {
        forgetAfter(stage);
        records[stage] = row;
        saveState(workspace, state);
      }

      try {
        const result = stageResult(await perform(target, services.runCommand ?? commandRunner(log), importing ? verdictPath : undefined));
        await verifyCurrentScope();
        if (importing) {
          verifyInput('Independent verdict', verdictHash, digest(readVerdictFile(verdictPath)));
          imported = true;
        }
        if (result.status === 'passed' && VERDICT_STAGES.includes(stage) && !importing) {
          throw Error(`${stage} approval requires an independent verdict for the current review request.`);
        }
        row.status = result.status === 'passed' ? 'complete' : result.status;
        if (importing && stage === 'previews') {
          verifyStages(previous);
          if (!result.awaitingVerdict && (result.reviewHash !== verdictHash ||
              result.review?.verdict !== (row.status === 'complete' ? 'PASS' : 'FAIL'))) {
            throw Error('Missing verified preview verdict for the current review request.');
          }
          if (!result.awaitingVerdict) Object.assign(row, { review: result.review, reviewHash: result.reviewHash });
        }
        if (result.awaitingVerdict || row.status === 'complete') {
          row.digest = importing && stage === 'previews' ? previous.digest : treeDigest(target);
        }
        if (result.awaitingVerdict) {
          if (importing && row.digest !== previous.digest) throw Error(`${stage} review evidence changed during verdict import.`);
          row.awaitingVerdict = true;
        }
        if (row.status !== 'complete') {
          row.next = { stage, message: result.message ?? `${stage} ${row.status}.`, evidence: result.evidence ?? target, log,
            ...(result.diagnostics ? { diagnostics: result.diagnostics } : {}) };
        }
      } catch (error) {
        fs.appendFileSync(log, `\n${error.message}\n`);
        if (importing && sameOutput(workspace, previous)) throw error;
        row.status = 'failed';
        delete row.awaitingVerdict;
        delete row.digest;
        row.next = { stage, message: `${error.message} Inspect the evidence and rerun with --retry.`, evidence: target, log,
          ...(error.diagnostics ? { diagnostics: error.diagnostics } : {}) };
      }
      records[stage] = row;
      saveState(workspace, state);
      report.stages[stage] = viewStage(workspace, row);
      if (row.status === 'complete') return row;
      outcome(report, row.status, row.next);
      return null;
    }

    const readSpecCode = () => pathDigest(repoRoot, SPEC_CODE);
    const specCode = readSpecCode();
    const spec = await step('spec', [briefHash, specCode], target => {
      writeJson(path.join(target, 'brief.json'), brief);
      return { status: 'passed' };
    }, () => verifyInput('Fighter brief tooling', specCode, readSpecCode()));
    if (!spec) return report;
    if (through === 'spec') return outcome(report, 'complete');

    const concept = await step('concept', [spec.digest, specCode], target => {
      writeJson(path.join(target, 'concept-plan.json'), service(services, 'spec', 'conceptPlan')(brief));
      return { status: 'passed' };
    }, () => {
      verifyStages(spec);
      verifyInput('Concept planning tooling', specCode, readSpecCode());
    });
    if (!concept) return report;
    if (through === 'concept') return outcome(report, 'complete');

    const planPath = artifact(workspace, concept, 'concept-plan.json');
    const conceptPlan = readJson(planPath);
    const readPreviewScope = async () => [
      await service(services, 'previews', 'readPreviewInputs')({ sourceDir }),
      pathDigest(repoRoot, PREVIEW_CODE),
      treeDigest(path.join(repoRoot, 'art', 'templates', brief.gameplay.archetype)),
      process.version
    ];
    const previewScope = await readPreviewScope();
    const verifyPreviewScope = async () => {
      verifyStages(spec, concept);
      verifyInput('Animated preview sources and tooling', previewScope, await readPreviewScope());
    };
    const previews = await step('previews', [concept.digest, previewScope], (target, _command, verdictPath) =>
      service(services, 'previews', 'reviewPreviews')({
        repoRoot, sourceDir, brief, target, verdictPath, plan: conceptPlan, planDigest: concept.digest
      }), verifyPreviewScope);
    if (!previews) return report;

    const requestPath = artifact(workspace, previews, 'review-request.json');
    const previewDigest = readJson(requestPath)?.evidenceDigest;
    if (!SHA256.test(previewDigest || '')) throw Error('The completed animated preview packet is missing its evidence digest.');
    const reviewedPreview = fingerprint([previews.digest, previews.reviewHash, previews.review]);
    let approval = state.approval;
    if (approval?.previewDigest !== reviewedPreview) approval = null;
    if (options.approve) {
      if (options.digest !== previewDigest || !sameOutput(workspace, previews)) {
        throw Error(`Concept approval digest is stale. Review ${requestPath} (${previewDigest}).`);
      }
      verifyBrief();
      await verifyPreviewScope();
      verifyStages(previews);
      if (approval?.variant !== options.select) {
        forgetAfter('previews');
        approval = { previewDigest: reviewedPreview, variant: options.select };
        state.approval = approval;
        saveState(workspace, state);
      }
    }
    report.concept = { path: requestPath, digest: previewDigest, options: OPTIONS, approval: approval?.variant ?? null };
    if (!approval && through !== 'previews') {
      return outcome(report, 'awaiting-approval', { stage: 'previews', evidence: requestPath,
        message: `Review the three animated previews in ${requestPath}. To approve one design, use --approve concept --digest ${previewDigest} --select <A|B|C>.` });
    }
    if (through === 'previews') return outcome(report, 'complete');

    report.variant = approval.variant;
    const imagePath = artifact(workspace, previews, path.join(approval.variant, 'model.png'));
    const selected = { imagePath, sha256: snapshotFile(imagePath), variantId: OPTIONS[approval.variant],
      framesDir: artifact(workspace, previews, path.join(approval.variant, 'art', 'frames')) };
    const verifySelection = async () => {
      await verifyPreviewScope();
      verifyStages(previews);
    };
    const production = await step('production', [spec.digest, reviewedPreview, approval.variant, specCode], target => {
      writeJson(path.join(target, 'production-plan.json'), service(services, 'spec', 'productionPlan')(brief, selected));
      return { status: 'passed' };
    }, async () => {
      await verifySelection();
      verifyInput('Production planning tooling', specCode, readSpecCode());
    });
    if (!production) return report;
    if (through === 'production') return outcome(report, 'complete');

    const plan = readJson(artifact(workspace, production, 'production-plan.json'));
    const getDrawingInputs = service(services, 'art', 'readDrawingInputs');
    const readArtScope = async () => [
      await getDrawingInputs({ sourceDir }),
      pathDigest(repoRoot, ART_CODE),
      treeDigest(path.join(repoRoot, 'art', 'templates', brief.gameplay.archetype)),
      process.version
    ];
    const artScope = await readArtScope();
    const verifyArtScope = async (...rows) => {
      await verifySelection();
      verifyStages(production, ...rows);
      verifyInput('Drawing source and tools', artScope, await readArtScope());
    };
    const art = await step('art', [production.digest, artScope], async target => {
      const result = stageResult(await service(services, 'art', 'prepareDrawings')({ repoRoot, sourceDir, brief, plan, target }));
      if (result.status === 'passed' && (!regular(path.join(target, 'source', 'fighter.json')) ||
          !directory(path.join(target, 'source', 'frames')) || !directory(path.join(target, 'references')))) {
        throw Error('The drawing intake did not produce source/fighter.json, source/frames and references.');
      }
      return result;
    }, verifyArtScope);
    if (!art) return report;
    if (through === 'art') return outcome(report, 'complete');

    const artDir = artifact(workspace, art, 'source');
    const referencesDir = artifact(workspace, art, 'references');
    const sourceFiles = Object.fromEntries(CONTROLLER_FILES.map(name => [name, path.join(sourceDir, name)]));
    const readControllerInputs = () => Object.fromEntries(Object.entries(sourceFiles)
      .map(([name, file]) => [name, regular(file) ? snapshotFile(file) : null]));
    const controllerInputs = readControllerInputs();
    const verifyDrawingScope = async (...rows) => {
      await verifyArtScope(art, ...rows);
      verifyInput('Fighter controller and combat', controllerInputs, readControllerInputs());
    };
    const drawings = await step('drawings', [production.digest, art.digest, controllerInputs], async (target, _command, verdict) => {
      const missing = CONTROLLER_FILES.filter(name => !controllerInputs[name]);
      if (missing.length) {
        return { status: 'blocked', message: `Author ${missing.join(' and ')} under ${sourceDir} before drawing review.`, evidence: sourceDir };
      }
      const controllerFiles = Object.fromEntries(CONTROLLER_FILES.map(name => [name, path.join(target, name)]));
      if (!verdict) {
        for (const name of CONTROLLER_FILES) copySnapshot(sourceFiles[name], controllerFiles[name], controllerInputs[name]);
      }
      return service(services, 'drawings', 'reviewDrawings')({ brief, plan, artDir, referencesDir, controllerFiles, target, verdictPath: verdict });
    }, verifyDrawingScope);
    if (!drawings) return report;
    if (through === 'drawings') return outcome(report, 'complete');

    const getBaseline = services.readBaseline ?? readBaseline;
    const getToolchain = services.toolchain ?? toolchain;
    const readBuildCode = () => pathDigest(repoRoot, BUILD_CODE);
    let tools;
    try { tools = await getToolchain(repoRoot); }
    catch (error) { return show('build', 'blocked', error.message); }
    const baseline = await getBaseline(repoRoot);
    const buildCode = readBuildCode();
    const verifyBuildScope = async (...rows) => {
      await verifyDrawingScope(drawings, ...rows);
      verifyInput('Game baseline', baseline.identity, (await getBaseline(repoRoot)).identity);
      verifyInput('Game build tooling', tools, await getToolchain(repoRoot));
      verifyInput('Candidate integration tooling', buildCode, readBuildCode());
    };
    const build = await step('build', [art.digest, drawings.digest, baseline.identity, tools, buildCode], async (target, runCommand) => {
      const gameRoot = path.join(target, 'game');
      fs.mkdirSync(gameRoot);
      baseline.copyTo(gameRoot);
      const gameArt = path.join(gameRoot, 'art', brief.id);
      if (stat(gameArt) || stat(path.join(gameRoot, 'src', `${brief.id}.js`))) {
        throw Error(`Fighter id ${brief.id} already exists in the game baseline.`);
      }
      fs.mkdirSync(path.dirname(gameArt), { recursive: true });
      fs.cpSync(artDir, gameArt, { recursive: true, errorOnExist: true, force: false, mode: fs.constants.COPYFILE_FICLONE });
      verifyInput('Candidate drawing source', treeDigest(artDir), treeDigest(gameArt));
      const integration = await service(services, 'integration', 'integrateFighter')({
        repoRoot, gameRoot, brief, controllerDir: outputDir(workspace, drawings)
      });
      if (integration) writeJson(path.join(target, 'integration.json'), integration);
      const node = args => runCommand(process.execPath, args, { cwd: gameRoot });
      await node(['tools/validate-source.js', brief.id, '--strict', '--check-sim']);
      await node(['tools/pack-fighter.js', brief.id, '--no-cache']);
      await node(['tools/pack-lineup.js']);
      await node(['tools/pack-lineup.js', '--verify-lineup']);
      await node(['build.js']);
      for (const file of ['index.html', 'dist/fart-fighters.html', 'dist/artifact.html']) {
        if (!regular(path.join(gameRoot, file))) throw Error(`Game build did not produce ${file}.`);
      }
      return { status: 'passed' };
    }, verifyBuildScope);
    if (!build) return report;

    const gameRoot = artifact(workspace, build, 'game');
    report.game = gameRoot;
    if (through === 'build') return outcome(report, 'built');
    if (options.status && !records.motion) {
      return show('motion', 'pending', 'Run the factory to review the built candidate.', { evidence: gameRoot });
    }

    const getReviewIdentity = services.reviewIdentity ?? reviewIdentity;
    let captureIdentity;
    try { captureIdentity = await getReviewIdentity(gameRoot); }
    catch (error) { return show('motion', 'blocked', error.message, { evidence: gameRoot }); }
    const readMotionCode = () => pathDigest(repoRoot, MOTION_CODE);
    const motionCode = readMotionCode();
    const reference = 'rex';
    const motion = await step('motion', [build.digest, drawings.digest, captureIdentity, motionCode, reference], (target, runCommand, verdict) =>
      service(services, 'review', 'reviewCandidate')({ repoRoot, sandboxDir: gameRoot, attemptDir: target, fighter: brief.id,
        reference, buildDigest: build.digest, artDir: path.join(gameRoot, 'art', brief.id), plan,
        drawingDigest: drawings.digest, verdictPath: verdict, runCommand }), async () => {
      await verifyBuildScope(build);
      verifyInput('Capture and review settings', captureIdentity, await getReviewIdentity(gameRoot));
      verifyInput('Motion review tooling', motionCode, readMotionCode());
    });
    if (!motion) return report;
    return outcome(report, 'accepted');
  }

  const report = await (options.status ? run() : withFactoryLock(workspace, run));
  if (options.approve && !report.concept?.approval) {
    throw Error(`Prepare and review all three animated previews before selecting a concept. ${report.next?.message ?? ''}`.trim());
  }
  if (verdictStage && !imported && report.next?.stage !== verdictStage) {
    throw Error(`Prepare the current ${verdictStage} review request before importing a verdict. ${report.next?.message ?? ''}`.trim());
  }
  return report;
}

module.exports = { STAGES, initializeBrief, runFactory };
