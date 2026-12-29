#!/usr/bin/env node

const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_MOVES, assertCapturePublished } = require('./capture.js');
const {
  buildTelemetrySummary, readOptionalTelemetry, releaseMotionBlocker, releaseReviewBlocker, releaseTelemetryBlocker
} = require('./critic.js');
const { REVIEW_MEDIA, digest, isDigest } = require('./motion-inputs.js');
const { ROSTER_ALL, ROSTER_NEWER10 } = require('./roster.js');

const ROOT = path.resolve(__dirname, '../..');
const USAGE = 'Usage: node tools/qc/status.js [fighter ...] [--qc-dir <root of fighter folders>]';

function parseArgs(args) {
  const fighters = new Set();
  let qcRoot = path.join(ROOT, 'artifacts', 'qc');
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--qc-dir') {
      const value = args[++i];
      if (!value || value.startsWith('-')) throw Error('--qc-dir requires a directory');
      qcRoot = path.resolve(value);
    } else if (ROSTER_ALL.includes(arg)) {
      fighters.add(arg);
    } else {
      throw Error(`Unknown fighter or option ${JSON.stringify(arg)}`);
    }
  }
  return { qcRoot, fighters: fighters.size ? fighters : ROSTER_ALL };
}

function localEvidence(dir, fighter, reports) {
  const files = [];
  for (const move of DEFAULT_MOVES) {
    const report = reports[move]?.move === move ? reports[move] : null;
    const stem = `${fighter}_${move}`;
    for (const [key, suffix] of Object.entries(REVIEW_MEDIA)) {
      files.push([stem + suffix, report, report?.reviewMedia?.[key] ?? report?.captureEvidence?.[key]]);
    }
    files.push([stem + '_meta.json', report, report?.captureEvidence?.sidecarSha256]);
  }
  const present = files.filter(([name]) => fs.existsSync(path.join(dir, name)));
  const measured = present.filter(([, report]) => report);
  const stale = measured.find(([name, , expected]) => (
    isDigest(expected) && digest(fs.readFileSync(path.join(dir, name))) !== expected
  ));
  if (stale) return { present: present.length, stale: stale[0] };
  const unverified = measured.find(([, , expected]) => !isDigest(expected));
  if (unverified) return { present: present.length, unverified: unverified[0] };
  const note = !present.length ? 'local media unavailable'
    : present.length === files.length ? 'local media verified'
      : `local media verified for ${present.length}/${files.length} files, remaining files unavailable`;
  return { present: present.length, expected: files.length, note };
}

function flagDetails(flags) {
  if (!Array.isArray(flags)) return '';
  return flags.slice(0, 3).map(flag => {
    const move = flag?.captureMove || flag?.move || 'take';
    const clock = Number.isSafeInteger(flag?.videoTick) ? ` videoTick ${flag.videoTick}`
      : Number.isSafeInteger(flag?.tick) ? ` ${flag.tickSource === 'modelSimulation' ? 'simTick' : 'sourceTick'} ${flag.tick}` : '';
    const issue = typeof flag?.issue === 'string' ? ` ${flag.issue.replace(/\s+/g, ' ').slice(0, 100)}` : '';
    return ` | ${move}${clock}${issue}`;
  }).join('');
}

function captureWithMotion(dir, fighter) {
  const guard = readOptionalTelemetry(path.join(dir, `${fighter}_guard_meta.json`));
  if (guard) return guard;
  const index = readOptionalTelemetry(path.join(dir, 'capture_meta.json'));
  return index?.moves?.guard ?? Object.values(index?.moves ?? {})[0] ?? index;
}

function inspectFighter(qcRoot, fighter) {
  const dir = path.join(qcRoot, fighter);
  const captureRevision = () => {
    const stat = fs.statSync(path.join(dir, 'capture_meta.json'), { throwIfNoEntry: false, bigint: true });
    return stat ? `${stat.ino}:${stat.mtimeNs}` : null;
  };
  const blocked = message => ({ ready: false, message });
  assertCapturePublished(dir);
  const initialRevision = captureRevision();
  const telemetryFile = path.join(dir, 'pose_telemetry.json');
  const telemetry = readOptionalTelemetry(telemetryFile);
  const reports = telemetry?.moves ?? (telemetry?.move ? { [telemetry.move]: telemetry } : {});
  const poseBlocker = telemetry && releaseTelemetryBlocker(ROOT, fighter, telemetry);
  const capture = telemetry ? reports.guard
    ?? Object.values(reports).find(move => move?.motionInputs)
    ?? telemetry : captureWithMotion(dir, fighter);
  const motionBlocker = (!telemetry || poseBlocker) && (telemetry || capture)
    ? releaseMotionBlocker(ROOT, fighter, capture, capture?.ref) : null;
  const media = localEvidence(dir, fighter, motionBlocker ? {} : reports);
  assertCapturePublished(dir);
  if (captureRevision() !== initialRevision) return blocked('capture evidence changed during inspection');
  if (motionBlocker) return blocked(`stale capture motion inputs | ${motionBlocker} Capture the current built fighter.`);
  if (!telemetry) {
    if (fs.existsSync(telemetryFile)) return blocked('unreadable pose telemetry');
    if (media.present && media.present < media.expected) {
      return blocked(`partial local capture | ${media.present}/${media.expected} required take files present`);
    }
    return blocked(media.present ? 'missing pose telemetry' : 'missing capture and pose telemetry');
  }
  if (media.stale) return blocked(`stale local capture or pose telemetry | ${media.stale} differs from the report`);
  if (media.unverified) return blocked(`incomplete pose telemetry | missing capture hash for ${media.unverified}`);

  if (poseBlocker) {
    const flags = buildTelemetrySummary(telemetry)?.flaggedTicks;
    const missing = DEFAULT_MOVES.filter(move => reports[move]?.move !== move).length;
    if (missing) {
      const action = media.present === media.expected ? 'Analyze the remaining takes with --moves and --merge.'
        : `Restore missing local media (${media.present}/${media.expected} files present) before merging telemetry.`;
      return blocked(`missing pose telemetry for ${missing} ${missing === 1 ? 'take' : 'takes'} | ${action}${flagDetails(flags)}`);
    }
    const stage = flags?.length ? 'pose telemetry failed' : 'pose telemetry incomplete or stale';
    return blocked(`${stage} | ${poseBlocker}${flagDetails(flags)} | ${media.note}`);
  }

  if (ROSTER_NEWER10.includes(fighter)) {
    const verdictFile = path.join(dir, 'critic_verdict.json');
    const verdict = readOptionalTelemetry(verdictFile);
    if (!verdict) return blocked(`${fs.existsSync(verdictFile) ? 'unreadable' : 'missing'} critic verdict | ${media.note}`);
    const criticBlocker = releaseReviewBlocker(ROOT, verdict, telemetry, fighter);
    if (criticBlocker) {
      const stage = verdict.verdict === 'FAIL' ? 'critic failed' : 'critic approval incomplete or stale';
      return blocked(`${stage} | ${criticBlocker}${flagDetails(verdict.flaggedTicks)} | ${media.note}`);
    }
  }
  return { ready: true, message: `QC evidence current | ${media.note}` };
}

if (process.argv.includes('--help', 2)) {
  console.log(USAGE);
} else {
  try {
    const { qcRoot, fighters } = parseArgs(process.argv.slice(2));
    for (const fighter of fighters) {
      try {
        const result = inspectFighter(qcRoot, fighter);
        console.log(`${fighter} ${result.message}`);
        if (!result.ready) process.exitCode = 1;
      } catch (error) {
        console.log(`${fighter} QC evidence unavailable | ${error.message}`);
        process.exitCode = 1;
      }
    }
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    process.exitCode = 1;
  }
}
