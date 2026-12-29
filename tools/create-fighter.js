#!/usr/bin/env node
const { parseArgs } = require('node:util');
const { resolve } = require('node:path');
const { STAGES, initializeBrief, runFactory } = require('./factory/pipeline.js');

const USAGE = `Usage: node tools/create-fighter.js <brief.json> [options]
  --init --prompt <text> [--name <name>] [--id <id>]
                                              Create fighters/<id>/brief.json and plan concepts
  --progress                                  Read the last recorded stage results
  --status                                    Verify current inputs and evidence
  --through <${STAGES.join('|')}>       Stop after the specified stage
  --approve concept --digest <sha256> --select <A|B|C>
                                              Approve one option from the current concept board
  --draft --select <A|B|C>                      Run a trial before creative approval
  --concept-board <png>                       Use a local board (default: concepts.png beside brief)
  --retry                                     Retry the current failed stage
  --verdict <file>                            Import an independent review of the current evidence
  --allow-remote                              Permit the configured external critic
  --json                                      Emit machine-readable factory status`;

function parseCli(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      help: { type: 'boolean' }, status: { type: 'boolean' }, progress: { type: 'boolean' }, through: { type: 'string' },
      init: { type: 'boolean' }, prompt: { type: 'string' }, name: { type: 'string' }, id: { type: 'string' },
      approve: { type: 'string' }, digest: { type: 'string' }, select: { type: 'string' },
      draft: { type: 'boolean' }, 'concept-board': { type: 'string' }, retry: { type: 'boolean' },
      verdict: { type: 'string' }, 'allow-remote': { type: 'boolean' }, json: { type: 'boolean' }
    }
  });
  if (values.help) return { help: true };
  if (positionals.length !== 1) throw Error(USAGE);
  if (values.init && (values.prompt === undefined || values.status || values.progress || values.approve || values.draft || values.retry || values.verdict)) {
    throw Error('--init requires --prompt and cannot be combined with status, progress, approval, draft, retry, or verdict import.');
  }
  if (!values.init && [values.prompt, values.name, values.id].some(value => value !== undefined)) {
    throw Error('--prompt, --name, and --id require --init.');
  }
  return {
    briefPath: resolve(positionals[0]), status: values.status, progress: values.progress, through: values.through ?? (values.init ? 'spec' : undefined),
    init: values.init, prompt: values.prompt, name: values.name, id: values.id,
    approve: values.approve, digest: values.digest, select: values.select, draft: values.draft,
    conceptBoard: values['concept-board'] === undefined ? undefined : resolve(values['concept-board']),
    retry: values.retry, verdictPath: values.verdict === undefined ? undefined : resolve(values.verdict),
    allowRemote: values['allow-remote'] === true, json: values.json
  };
}

async function main(argv) {
  const options = parseCli(argv);
  if (options.help) {
    console.log(USAGE);
    return;
  }
  const repoRoot = resolve(__dirname, '..');
  if (options.init) initializeBrief({ ...options, repoRoot });
  const result = await runFactory({ ...options, repoRoot });
  if (options.json) console.log(JSON.stringify(result, null, 2));
  else {
    const mode = result.draft ? ` draft ${result.variant}` : '';
    console.log(`${result.fighter}${mode}: ${result.status}`);
    if (result.verification === 'recorded') console.log('Recorded progress. Use --status to verify current inputs and evidence.');
    for (const [stage, entry] of Object.entries(result.stages)) {
      console.log(`  ${stage.padEnd(11)} ${entry.status}${entry.path ? `  ${entry.path}` : ''}`);
    }
    if (result.concept) console.log(`Concept digest ${result.concept.digest}`);
    if (result.game) console.log(`Playable candidate ${result.game}`);
    if (result.next) console.log(result.next.message);
    if (result.next?.log) console.log(`Command log ${result.next.log}`);
    if (result.next?.evidence) console.log(`Evidence ${result.next.evidence}`);
  }
  if (!options.status && !options.progress && result.status === 'failed') process.exitCode = 1;
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error(`Factory: ${error.message}`);
  process.exitCode = 1;
});

module.exports = { parseCli };
