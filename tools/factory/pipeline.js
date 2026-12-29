const fs = require('node:fs');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');
const { readPng } = require('../png.js');
const { SHA256, digest, fingerprint, stat, directory, regular, readJson, writeJson, createJson, loadState,
  saveState, withFactoryLock, factoryWriter, treeDigest, outputDir, publishGame } = require('./state.js');

const exec = promisify(execFile);
const STAGES = Object.freeze(['spec', 'concept', 'production', 'frames', 'controller', 'build', 'review']);
const OPTIONS = Object.freeze({ A: 'concept-1', B: 'concept-2', C: 'concept-3' });
const BUDGET = 2;
const BASELINE = ['.nvmrc', 'build.js', 'browser.config.mjs', 'src', 'tools', 'scripts', 'test', 'vendor', 'art'];
const CHILD_ENV = ['PATH', 'HOME', 'USERPROFILE', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'LC_CTYPE',
  'TMPDIR', 'TMP', 'TEMP', 'SYSTEMROOT', 'XDG_CACHE_HOME', 'UV_CACHE_DIR', 'UV_PYTHON_INSTALL_DIR',
  'PLAYWRIGHT_BROWSERS_PATH', 'BROWSER_RUNTIME_DIR', 'BROWSER_RUNTIME_DAEMON_NODE', 'TORCH_HOME', 'TZ'];
const HANDOFFS = new Set(['FACTORY_UNSUPPORTED_RENDER_PROFILE', 'FACTORY_UNSUPPORTED_CONCEPT_VARIANT']);
const TRANSIENT_SPAWN = new Set(['EAGAIN', 'EBUSY', 'EMFILE', 'ENFILE', 'ENOMEM', 'ETXTBSY']);

function childEnv(extra = {}) {
  return { ...Object.fromEntries(CHILD_ENV.filter(key => process.env[key] !== undefined)
    .map(key => [key, process.env[key]])), ...extra };
}

function checkOptions(options) {
  const { select, draft, approve, digest: approvalDigest, through } = options;
  if (through !== undefined && !STAGES.includes(through)) throw Error(`Unknown factory stage ${through}. Choose ${STAGES.join(', ')}.`);
  if (select !== undefined && !Object.hasOwn(OPTIONS, select)) throw Error('--select must be A, B, or C.');
  if (draft && (!select || approve || approvalDigest)) throw Error('--draft requires --select A, B, or C.');
  if (approve !== undefined && (approve !== 'concept' || !select || !SHA256.test(approvalDigest || ''))) {
    throw Error('Use --approve concept --digest <current concept SHA-256> --select <A|B|C>.');
  }
  if (!approve && (approvalDigest || (!draft && select))) {
    throw Error('Selection requires --draft or --approve concept. An approval digest requires --approve concept.');
  }
  if (options.status && options.progress) throw Error('Choose --status or --progress.');
  if ((options.status || options.progress) && (approve || options.retry || options.verdictPath)) {
    throw Error('Inspection cannot approve, retry, or import a verdict.');
  }
  if (approve && through === 'spec') throw Error('Concept approval requires reaching the concept stage.');
}

function ensurePath(root, children, create) {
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

function codeDigest(repoRoot, matches, dependencies = []) {
  const codeDir = path.join(repoRoot, 'tools', 'factory');
  const files = fs.readdirSync(codeDir).filter(file => matches.test(file));
  return pathDigest(codeDir, [...new Set([...files, ...dependencies])].sort());
}

function pathDigest(root, entries) {
  return fingerprint(entries.map(file => [file, snapshotFile(path.join(root, file))]));
}

function readBaseline(repoRoot) {
  const names = execFileSync('git', ['ls-files', '--cached', '-z', '--', ...BASELINE], {
    cwd: repoRoot, env: childEnv(), encoding: 'utf8'
  }).split('\0').filter(name => name && name !== 'tools/create-fighter.js' && !name.startsWith('tools/factory/'));
  const manifest = [...new Set(names)].sort().map(name => {
    const file = path.join(repoRoot, name);
    if (fs.realpathSync(file) !== file) throw Error(`Expected a regular tracked game file at ${file}`);
    return [name, snapshotFile(file)];
  });
  for (const required of ['build.js', 'browser.config.mjs', 'src/sim.js', 'tools/pack-fighter.js', 'tools/pack-lineup.js']) {
    if (!names.includes(required)) throw Error(`Candidate baseline is missing tracked game file ${required}`);
  }
  return {
    identity: fingerprint(manifest),
    copyTo(target) {
      for (const [name, expected] of manifest) {
        const from = path.join(repoRoot, name);
        const to = path.join(target, name);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        if (fs.realpathSync(from) !== from || !regular(from)) throw Error(`Game baseline changed at ${name}; rerun the factory.`);
        fs.copyFileSync(from, to, fs.constants.COPYFILE_FICLONE | fs.constants.COPYFILE_EXCL);
        if (snapshotFile(to) !== expected) throw Error(`Game baseline changed at ${name}; rerun the factory.`);
      }
    }
  };
}

function toolchain(repoRoot) {
  const env = childEnv();
  const versions = ['cwebp', 'dwebp'].map(tool => {
    try {
      return execFileSync(tool, ['-version'], { cwd: repoRoot, env, encoding: 'utf8', timeout: 10000 }).trim();
    } catch (error) {
      throw Error(`Install ${tool} from libwebp and make it available on PATH.`, { cause: error });
    }
  });
  return [process.version, ...versions];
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
        if (attempt === BUDGET || !TRANSIENT_SPAWN.has(error.code) || !error.syscall?.startsWith('spawn ')) throw error;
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
    ...(row.next ? { next: row.next } : {})
  };
}

function accurateApproval(state, concept, boardDigest) {
  const approval = state.approval;
  return approval?.conceptInput === concept.input && approval.conceptDigest === concept.digest &&
    approval.boardDigest === boardDigest && Object.hasOwn(OPTIONS, approval.variant) ? approval : null;
}

function nextTask(stage, message, options = {}) {
  return { stage, message, ...options };
}

function outcome(report, status, next) {
  report.status = status;
  if (next) report.next = next;
  return report;
}

function recordedProgress(workspace, id, options, through) {
  const state = loadState(workspace, id);
  const variant = options.draft ? options.select : state.approval?.variant;
  const selectedStages = Object.hasOwn(OPTIONS, variant) ? state.variants[variant] : null;
  const report = { fighter: id, workspace, draft: Boolean(options.draft), verification: 'recorded', stages: {} };
  if (Object.hasOwn(OPTIONS, variant)) report.variant = variant;
  for (const stage of STAGES) {
    const row = state.common[stage] ?? selectedStages?.[stage];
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

function verifyInput(name, expected, actual) {
  if (fingerprint(expected) !== fingerprint(actual)) {
    throw Error(`${name} changed during this run. Run the factory again.`);
  }
}

async function runFactory(options) {
  checkOptions(options);
  const services = options.services ?? {};
  const repoRoot = fs.realpathSync(options.repoRoot ?? path.resolve(__dirname, '../..'));
  const briefPath = path.resolve(options.briefPath);
  const briefHash = options.progress ? null : snapshotFile(briefPath);
  const brief = options.progress ? readJson(briefPath) : service(services, 'spec', 'readBrief')(briefPath);
  if (briefHash && snapshotFile(briefPath) !== briefHash) throw Error('Fighter brief changed while reading it. Run the factory again.');
  checkFighterId(repoRoot, brief?.id);
  const workspace = path.join(repoRoot, 'artifacts', 'factory', brief.id);
  ensurePath(repoRoot, ['artifacts', 'factory', brief.id], !options.status && !options.progress);
  const through = options.through ?? 'review';
  if (options.progress) return recordedProgress(workspace, brief.id, options, through);
  const boardPath = path.resolve(options.conceptBoard ?? path.join(path.dirname(briefPath), 'concepts.png'));

  async function run() {
    directory(path.join(workspace, '.runs'));
    const state = loadState(workspace, brief.id);
    const report = { fighter: brief.id, workspace, draft: Boolean(options.draft), verification: 'checked', stages: {} };
    let records = state.common;
    if (options.draft) report.variant = options.select;
    const verifyBrief = () => {
      if (snapshotFile(briefPath) !== briefHash) throw Error('Fighter brief changed during this run. Run the factory again.');
    };

    async function step(stage, inputs, perform, verify) {
      const input = fingerprint([1, stage, ...inputs]);
      let row = records[stage];
      const sameInput = row?.input === input;
      if (sameInput && row.status === 'complete' && sameOutput(workspace, row)) {
        report.stages[stage] = viewStage(workspace, row);
        return row;
      }
      if (options.status) {
        if (!sameInput || row.status === 'complete') {
          report.stages[stage] = row ? viewStage(workspace, row, 'stale') : { status: 'pending' };
          outcome(report, 'pending', nextTask(stage, `Run the factory to prepare ${stage}.`));
        } else if (row.status === 'running') {
          const owner = factoryWriter(workspace);
          const status = owner ? 'running' : 'interrupted';
          report.stages[stage] = viewStage(workspace, row, status);
          outcome(report, status, nextTask(stage, owner ? `${stage} is running (PID ${owner.pid}).` :
            `Run the factory to resume after ${stage} was interrupted.`, { evidence: outputDir(workspace, row) }));
        } else {
          report.stages[stage] = viewStage(workspace, row);
          outcome(report, row.status, row.next);
        }
        return null;
      }
      if (sameInput && row.status === 'failed' && !options.retry) {
        report.stages[stage] = viewStage(workspace, row);
        outcome(report, 'failed', row.next);
        return null;
      }

      const pending = sameInput && stage === 'review' && row.status === 'blocked' &&
        (!options.retry || options.verdictPath) && directory(outputDir(workspace, row));
      const runs = path.join(workspace, '.runs');
      const logs = path.join(workspace, 'logs');
      directory(runs, true);
      directory(logs, true);
      for (let attempt = 1; attempt <= BUDGET; attempt++) {
        const target = pending && attempt === 1 ? outputDir(workspace, row) : fs.mkdtempSync(path.join(runs, `${stage}-`));
        const log = path.join(logs, `${path.basename(target)}.log`);
        if (!regular(log)) fs.writeFileSync(log, '', { flag: 'wx', mode: 0o600 });
        row = { input, status: 'running', attempt: path.basename(target), tries: attempt };
        records[stage] = row;
        saveState(workspace, state);
        try {
          const result = await perform(target, services.runCommand ?? commandRunner(log));
          verifyBrief();
          await verify?.();
          if (result?.status === 'blocked' || result?.status === 'failed') {
            row.status = result.status;
            row.next = nextTask(stage, result.message ?? `${stage} ${result.status}.`, {
              evidence: result.evidence ?? result.manifestPath ?? target, log,
              ...(result.diagnostics ? { diagnostics: result.diagnostics } : {})
            });
          } else {
            row.digest = treeDigest(target);
            row.status = 'complete';
          }
        } catch (error) {
          fs.appendFileSync(log, `\n${error.message}\n`);
          if (error.retryable && attempt < BUDGET) continue;
          const handoff = HANDOFFS.has(error.code);
          row.status = handoff ? 'blocked' : 'failed';
          row.next = nextTask(stage, handoff ? error.message : `${error.message} Inspect the evidence and rerun with --retry.`, {
            evidence: target, log, ...(handoff ? { code: error.code } : {}),
            ...(error.diagnostics ? { diagnostics: error.diagnostics } : {})
          });
        }
        saveState(workspace, state);
        report.stages[stage] = viewStage(workspace, row);
        if (row.status === 'complete') return row;
        outcome(report, row.status, row.next);
        return null;
      }
      throw Error(`${stage} exhausted its retry budget.`);
    }

    const readSpecCode = () => codeDigest(repoRoot, /^spec\.js$/);
    const specCode = readSpecCode();
    const spec = await step('spec', [briefHash, specCode], target => {
      writeJson(path.join(target, 'brief.json'), brief);
      writeJson(path.join(target, 'concept-plan.json'), service(services, 'spec', 'conceptPlan')(brief));
    }, () => verifyInput('Fighter brief tooling', specCode, readSpecCode()));
    if (!spec) return report;
    if (through === 'spec') return outcome(report, 'complete');

    if (!regular(boardPath)) {
      report.stages.concept = { status: 'awaiting-board' };
      return outcome(report, 'blocked', nextTask('concept', `Generate the concept board from ${artifact(workspace, spec, 'concept-plan.json')} and save it to ${boardPath}.`, {
        evidence: outputDir(workspace, spec), boardPath
      }));
    }
    const boardDigest = snapshotFile(boardPath);
    const conceptPlanPath = artifact(workspace, spec, 'concept-plan.json');
    const conceptPlanDigest = snapshotFile(conceptPlanPath);
    const concept = await step('concept', [conceptPlanDigest, boardDigest], target => {
      const board = path.join(target, 'concepts.png');
      fs.copyFileSync(boardPath, board, fs.constants.COPYFILE_EXCL);
      if (snapshotFile(board) !== boardDigest) throw Error('Concept board changed while copying it.');
      const { w, h } = readPng(board, { requireTransparency: false, requireRgba: false });
      writeJson(path.join(target, 'choices.json'), { options: OPTIONS, conceptPlanDigest, boardDigest, width: w, height: h });
    }, () => {
      if (snapshotFile(boardPath) !== boardDigest) throw Error('Concept board changed during this run.');
      verifyInput('Concept planning inputs', conceptPlanDigest, snapshotFile(conceptPlanPath));
    });
    if (!concept) return report;
    let approval = accurateApproval(state, concept, boardDigest);
    if (options.approve) {
      if (options.digest !== concept.digest || !sameOutput(workspace, concept) || snapshotFile(boardPath) !== boardDigest) {
        throw Error(`Concept approval digest is stale. Review ${artifact(workspace, concept, 'concepts.png')} (${concept.digest}).`);
      }
      verifyBrief();
      approval = { conceptInput: concept.input, conceptDigest: concept.digest, boardDigest, variant: options.select };
      state.approval = approval;
      saveState(workspace, state);
    }
    report.concept = { path: artifact(workspace, concept, 'concepts.png'), digest: concept.digest,
      options: OPTIONS, approval: approval?.variant ?? null };
    if (through === 'concept') return outcome(report, 'complete');
    const variant = options.draft ? options.select : approval?.variant;
    if (!variant) return outcome(report, 'awaiting-approval', nextTask('concept', `Review ${report.concept.path}. To approve one design, rerun with --approve concept --digest ${concept.digest} --select A, B, or C.`, { evidence: report.concept.path }));

    report.variant = variant;
    records = state.variants[variant] ?? (state.variants[variant] = {});
    const selected = { imagePath: report.concept.path, sha256: boardDigest, variantId: OPTIONS[variant], board: true };
    const verifyStages = (...rows) => {
      if (snapshotFile(boardPath) !== boardDigest || rows.some(row => !sameOutput(workspace, row))) {
        throw Error('A verified factory input changed during this run. Run the factory again.');
      }
    };
    const production = await step('production', [spec.digest, concept.input, concept.digest, variant, specCode], target => {
      const plan = service(services, 'spec', 'productionPlan')(brief, selected);
      writeJson(path.join(target, 'production-plan.json'), plan);
      writeJson(path.join(target, 'brief.json'), brief);
    }, () => {
      verifyStages(spec, concept);
      verifyInput('Production planning tooling', specCode, readSpecCode());
    });
    if (!production) return report;
    if (through === 'production') return outcome(report, 'complete');
    const plan = readJson(artifact(workspace, production, 'production-plan.json'));
    const getProfile = services.requireProfile ?? (services.generateArt ? () => null :
      service(services, 'profiles', 'requireProfile'));

    const getProfileFiles = service(services, 'art', 'getRenderProfileFiles');
    const profileFiles = getProfileFiles?.(brief.art.renderProfile) ?? [];
    const readFrameCode = () => pathDigest(path.join(repoRoot, 'tools', 'factory'), [
      'art.js', 'controller-clips.js', 'package.json', 'package-lock.json', ...profileFiles,
      '../validate-source.js', '../webp-sheet.js', '../atlas-packer.js', '../png.js', '../fighter-registration.js',
      '../../art/schema/animation.schema.json', '../../src/sim.js'
    ]);
    const frameCode = readFrameCode();
    const readProfileCode = () => codeDigest(repoRoot, /^profiles\.js$/);
    const profileCode = readProfileCode();
    const frames = await step('frames', [production.digest, frameCode, profileCode, process.version, process.platform, process.arch], async target => {
      getProfile(brief);
      const artDir = path.join(target, 'source');
      const result = await service(services, 'art', 'generateArt')({ repoRoot, design: brief, artDir, concept: selected, plan });
      if (!regular(path.join(artDir, 'fighter.json')) || !directory(path.join(artDir, 'frames'))) {
        throw Error('Art export did not produce fighter.json and frames/.');
      }
      writeJson(path.join(target, 'art-result.json'), result);
    }, () => {
      verifyStages(concept, production);
      verifyInput('Art export inputs', frameCode, readFrameCode());
      verifyInput('Fighter profile', profileCode, readProfileCode());
    });
    if (!frames) return report;
    if (through === 'frames') return outcome(report, 'complete');
    const artDir = artifact(workspace, frames, 'source');
    const profile = getProfile(brief);
    const controllerService = profile?.controller ?? { module: 'controller', method: 'generateController', artifacts: ['.js'] };
    const combatFiles = profile ? [`${profile.combat.module}.js`] : [];

    const readControllerCode = () => codeDigest(repoRoot, /^(profiles|controller[\w.-]*)\.js$/,
      [`${controllerService.module}.js`]);
    const controllerCode = readControllerCode();
    const controller = await step('controller', [production.digest, frames.digest, controllerCode], async (target, runCommand) => {
      const artResult = readJson(artifact(workspace, frames, 'art-result.json'));
      await service(services, controllerService.module, controllerService.method)({
        repoRoot, brief, plan, artDir, artResult, outputDir: target, runCommand
      });
      for (const suffix of controllerService.artifacts) {
        const file = `${brief.id}${suffix}`;
        if (!regular(path.join(target, file))) throw Error(`Controller stage did not produce ${file}.`);
      }
    }, () => {
      verifyStages(concept, production, frames);
      verifyInput('Controller tooling', controllerCode, readControllerCode());
    });
    if (!controller) return report;
    if (through === 'controller') return outcome(report, 'complete');

    const getBaseline = services.readBaseline ?? readBaseline;
    const getToolchain = services.toolchain ?? toolchain;
    const baseline = await getBaseline(repoRoot);
    let tools;
    try { tools = await getToolchain(repoRoot); }
    catch (error) {
      report.stages.build = { status: 'blocked' };
      return outcome(report, 'blocked', nextTask('build', error.message));
    }
    const readIntegrationCode = () => codeDigest(repoRoot, /^(profiles|integration[\w.-]*|combat[\w.-]*)\.js$/, combatFiles);
    const integrationCode = readIntegrationCode();
    const build = await step('build', [production.digest, frames.digest, controller.digest, baseline.identity, tools,
      integrationCode], async (target, runCommand) => {
      const gameRoot = path.join(target, 'game');
      fs.mkdirSync(gameRoot);
      baseline.copyTo(gameRoot);
      const gameArt = path.join(gameRoot, 'art', brief.id);
      if (stat(gameArt) || stat(path.join(gameRoot, 'src', `${brief.id}.js`))) {
        throw Error(`Fighter id ${brief.id} already exists in the game baseline. Choose a new fighter id.`);
      }
      fs.cpSync(artDir, gameArt, { recursive: true, errorOnExist: true, force: false,
        mode: fs.constants.COPYFILE_FICLONE });
      const integrationDir = path.join(target, 'integration');
      fs.mkdirSync(integrationDir);
      const integration = await service(services, 'integration', 'integrateFighter')({ repoRoot, gameRoot, brief, plan,
        artDir: gameArt, controllerDir: outputDir(workspace, controller), outputDir: integrationDir });
      if (integration) writeJson(path.join(integrationDir, 'overlay.json'), integration);
      const node = args => runCommand(process.execPath, args, { cwd: gameRoot });
      await node(['tools/validate-source.js', brief.id, '--strict', '--check-sim']);
      await node(['tools/pack-fighter.js', brief.id, '--no-cache']);
      await node(['tools/pack-lineup.js']);
      await node(['tools/pack-lineup.js', '--verify-lineup']);
      await node(['build.js']);
      for (const file of ['index.html', 'dist/fart-fighters.html', 'dist/artifact.html']) {
        if (!regular(path.join(gameRoot, file))) throw Error(`Game build did not produce ${file}.`);
      }
    }, async () => {
      verifyStages(concept, production, frames, controller);
      verifyInput('Game baseline', baseline.identity, (await getBaseline(repoRoot)).identity);
      verifyInput('Game build tooling', tools, await getToolchain(repoRoot));
      verifyInput('Game integration tooling', integrationCode, readIntegrationCode());
    });
    if (!build) return report;

    const gameRoot = artifact(workspace, build, 'game');
    const aliasRoot = options.draft ? path.join(workspace, 'drafts', variant) : workspace;
    if (!options.status) {
      if (options.draft) ensurePath(workspace, ['drafts', variant], true);
      publishGame(path.join(aliasRoot, 'game'), gameRoot);
    }
    report.game = gameRoot;
    const gameLink = path.join(aliasRoot, 'game');
    if (stat(gameLink)?.isSymbolicLink() && path.resolve(aliasRoot, fs.readlinkSync(gameLink)) === gameRoot) {
      report.gameLink = gameLink;
    }
    if (through === 'build') return outcome(report, options.draft ? 'draft-built' : 'built');

    if (options.status && !records.review) {
      report.stages.review = { status: 'pending' };
      return outcome(report, 'pending', nextTask('review', 'Run the factory to review the built candidate.', { evidence: gameRoot }));
    }

    const getReviewIdentity = services.reviewIdentity ?? (services.reviewCandidate ? () => null : reviewIdentity);
    let captureIdentity;
    try { captureIdentity = await getReviewIdentity(gameRoot); }
    catch (error) {
      report.stages.review = { status: 'blocked' };
      return outcome(report, 'blocked', nextTask('review', error.message, { evidence: gameRoot }));
    }
    const readReviewCode = () => codeDigest(repoRoot, /^(profiles|review[\w.-]*|quality[\w.-]*|balance[\w.-]*)\.js$/, [
      ...combatFiles, 'rendered-anatomy.js', '../qc/rig_telemetry.py', '../qc/pose_telemetry.py', '../qc/pose_cache.py'
    ]);
    const reviewCode = readReviewCode();
    const reference = brief.reference ?? brief.gameplay.reference ?? 'rex';
    const anatomy = brief.art.anatomy;
    const review = await step('review', [build.digest, concept.digest, production.digest, reference, anatomy,
      captureIdentity, reviewCode], async (target, runCommand) => {
      const result = await service(services, 'review', 'reviewCandidate')({ repoRoot, sandboxDir: gameRoot,
        attemptDir: target, fighter: brief.id, reference, anatomy, brief, plan,
        allowRemote: options.allowRemote === true, verdictPath: options.verdictPath,
        buildDigest: build.digest, artDir: path.join(gameRoot, 'art', brief.id),
        controllerDir: outputDir(workspace, controller), draft: options.draft === true, runCommand });
      if (!['passed', 'blocked', 'failed'].includes(result?.status)) throw Error('Independent quality review returned an invalid status.');
      return result;
    }, async () => {
      verifyStages(concept, production, controller, build);
      verifyInput('Review tooling', reviewCode, readReviewCode());
      verifyInput('Capture and review settings', captureIdentity, await getReviewIdentity(gameRoot));
    });
    if (!review) return report;
    return outcome(report, options.draft ? 'draft-reviewed' : 'accepted');
  }

  return options.status ? run() : withFactoryLock(workspace, run);
}

module.exports = { STAGES, initializeBrief, runFactory };
