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
                                              Select one design from the reviewed animated previews
  --preview-verdict <file>                    Import the independent review of all three animated previews
  --retry                                     Prepare a fresh attempt for the current blocked or failed stage
  --drawing-verdict <file>                    Import the independent review of the current drawings
  --motion-verdict <file>                     Import the independent review of the current playable motion
  --json                                      Emit machine-readable factory status`;

function parseCli(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      help: { type: 'boolean' }, status: { type: 'boolean' }, progress: { type: 'boolean' }, through: { type: 'string' },
      init: { type: 'boolean' }, prompt: { type: 'string' }, name: { type: 'string' }, id: { type: 'string' },
      approve: { type: 'string' }, digest: { type: 'string' }, select: { type: 'string' },
      retry: { type: 'boolean' }, 'preview-verdict': { type: 'string' },
      'drawing-verdict': { type: 'string' }, 'motion-verdict': { type: 'string' }, json: { type: 'boolean' }
    }
  });
  if (values.help) return { help: true };
  if (positionals.length !== 1) throw Error(USAGE);
  if (values.init && (values.prompt === undefined || values.status || values.progress || values.approve || values.retry ||
      values['preview-verdict'] || values['drawing-verdict'] || values['motion-verdict'])) {
    throw Error('--init requires --prompt and cannot be combined with inspection, approval, retry, or verdict import.');
  }
  if (!values.init && [values.prompt, values.name, values.id].some(value => value !== undefined)) {
    throw Error('--prompt, --name, and --id require --init.');
  }
  return {
    briefPath: resolve(positionals[0]), status: values.status, progress: values.progress, through: values.through ?? (values.init ? 'concept' : undefined),
    init: values.init, prompt: values.prompt, name: values.name, id: values.id,
    approve: values.approve, digest: values.digest, select: values.select,
    previewVerdictPath: values['preview-verdict'] === undefined ? undefined : resolve(values['preview-verdict']),
    retry: values.retry,
    drawingVerdictPath: values['drawing-verdict'] === undefined ? undefined : resolve(values['drawing-verdict']),
    motionVerdictPath: values['motion-verdict'] === undefined ? undefined : resolve(values['motion-verdict']),
    json: values.json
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
    console.log(`${result.fighter}: ${result.status}`);
    if (result.verification === 'recorded') console.log('Recorded progress. Use --status to verify current inputs and evidence.');
    for (const [stage, entry] of Object.entries(result.stages)) {
      console.log(`  ${stage.padEnd(11)} ${entry.status}${entry.path ? `  ${entry.path}` : ''}`);
    }
    if (result.concept) console.log(`Reviewed preview digest ${result.concept.digest}`);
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
