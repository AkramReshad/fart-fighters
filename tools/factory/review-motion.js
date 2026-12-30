const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_MOVES } = require('../qc/capture.js');
const { digest, fingerprint, regular } = require('./state.js');

const CHECKS = {
  fullRedraws: 'Verify each action uses deliberate full-body drawings. Reject articulated cutouts, reused still parts moving as a rig, or a still image warped to imitate new poses.',
  modelContinuity: 'Compare the full-body silhouette, face, hands, limbs, materials and equipment to the approved model and across consecutive exposures. Reject visible seams or unexplained changes of anatomy, volume or accessories.',
  groundedWeight: 'Check support changes, soles, contact, crossing, balance, and landings. Reject sliding, floating, or abrupt popping in either facing.',
  actingAndTiming: 'Check the fighter-specific intent of anticipation, contact, overlap, follow-through, settle and loop seams against the approved action reference. Reject mechanical timing or generic poses that miss the approved character.',
  gameFeel: 'Watch the 1x fight film at game size. Compare responsiveness, hit and miss readability, clean interruptions, recovery and immediate retry to the original fighter in the comparative takes.'
};

const FACINGS = ['right', 'left'];
const FILM_SHOTS = ['travel', 'cross', 'jab-chain', 'low', 'jump-punch', 'jump-kick', 'whiff-retry', 'interruption',
  'sn', 'ss', 'sd', 'sb', 'sx'];

function validTick(tick, start, end) {
  return Number.isSafeInteger(tick) && tick >= start && tick < end;
}

function filmBlocker(report, scope) {
  if (report?.fighter !== scope.fighter || report.opponent !== scope.reference || report.fps !== 60 ||
      report.width !== 1280 || report.height !== 720 || !Array.isArray(report.chapters)) {
    return 'The fight film must be a 60 Hz render of this built fighter and reference at game size.';
  }
  const expected = new Set(FACINGS.flatMap(facing => FILM_SHOTS.map(shot => `${facing}/${shot}`)));
  let end = 0;
  for (const chapter of report.chapters) {
    if (!expected.delete(chapter?.id) || chapter.start !== end || !validTick(chapter.end, end + 1, report.total + 1) ||
        !validTick(chapter.actionTick, chapter.start, chapter.end) ||
        !validTick(chapter.recoveryTick, chapter.actionTick + 1, chapter.end)) {
      return 'The fight film must cover all required actions and recoveries in order, with separate chapters for both facings.';
    }
    if (chapter.id.endsWith('/interruption') &&
        !validTick(chapter.interruptTick, chapter.actionTick + 1, chapter.recoveryTick)) {
      return 'The fight film must confirm the initiating action actually changed to hitstun before recovery.';
    }
    if (/\/(whiff-retry|interruption)$/.test(chapter.id) &&
        !validTick(chapter.retryTick, chapter.recoveryTick, chapter.end)) {
      return 'The fight film must confirm a real retry after the miss or interruption.';
    }
    end = chapter.end;
  }
  return expected.size || end !== report.total ? 'The fight film is missing required chapters.' : null;
}

function readFilm(video, proofPath, scope) {
  if (!regular(video) || !regular(proofPath)) throw Error('The fight film and its play-by-play proof are required.');
  const proof = JSON.parse(fs.readFileSync(proofPath, 'utf8'));
  const issue = filmBlocker(proof, scope);
  if (issue) throw Error(issue);
  const bytes = fs.readFileSync(video);
  if (bytes.length < 12 || bytes.toString('ascii', 4, 8) !== 'ftyp' || proof.videoSha256 !== digest(bytes)) {
    throw Error('The fight film does not match its play-by-play proof.');
  }
  return { ...proof, video, proofPath };
}

function motionReviewPacket({ scope, sourceDir, sourceDigest, film, captures }) {
  const takes = Object.fromEntries(FACINGS.map(facing => [facing, Object.fromEntries(DEFAULT_MOVES.map(move => {
    const { directory, inputs } = captures[facing];
    const stem = `${scope.fighter}_${move}`;
    const sidecar = `${stem}_meta.json`;
    return [move, {
      video: path.join(directory, `${stem}_1x.mp4`), sidecar: path.join(directory, sidecar),
      ticks: inputs.files.get(sidecar).json.ticks.length
    }];
  }))]));
  const evidence = fingerprint({ scope, sourceDigest, film, checks: CHECKS,
    captures: FACINGS.map(facing => captures[facing].inputs.reviewEvidence) });
  return { schemaVersion: 1, evidence, checks: CHECKS, sourceDir, takes, film,
    instructions: 'Use an independent reviewer who did not produce this art, controller, or footage. Include the reviewer name and observations specific to the submitted evidence.' };
}

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sameKeys(object, expected) {
  return record(object) && Object.keys(object).length === expected.length && expected.every(key => Object.hasOwn(object, key));
}

function nonblank(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function motionReviewBlocker(review, packet) {
  if (review?.schemaVersion !== 1 || review.evidence !== packet.evidence || !['PASS', 'FAIL'].includes(review.verdict)) {
    return 'A fresh independent animation review must identify the current drawings, comparison captures and fight film.';
  }
  if (!nonblank(review.reviewer)) return 'Independent animation review must name the reviewer.';
  const checks = Object.keys(packet.checks);
  if (!sameKeys(review.checks, checks) || !checks.every(key => typeof review.checks[key] === 'boolean')) {
    return 'Independent animation review must explicitly evaluate every drawing and gameplay check.';
  }
  const allTakes = FACINGS.flatMap(facing => Object.entries(packet.takes[facing]).map(([move, take]) => [`${facing}/${move}`, take.ticks]));
  const frameCounts = new Map([...allTakes, ['film', packet.film.total ?? packet.film.chapters.at(-1)?.end]]);
  if (!Array.isArray(review.findings) || !review.findings.every(finding =>
    validTick(finding?.videoTick, 0, frameCounts.get(finding?.take)) && nonblank(finding?.issue))) {
    return 'Independent animation findings must identify an actual take and video tick and describe the observed defect.';
  }
  if (review.verdict === 'FAIL') return review.findings.length ? null : 'A rejected animation must have at least one timed defect.';
  if (review.findings.length || !checks.every(key => review.checks[key] === true)) {
    return 'Animation approval requires every check to pass and an empty findings list.';
  }

  const unique = new Set();
  function observe(entry, start, end) {
    if (!validTick(entry?.videoTick, start, end) || !nonblank(entry?.observation)) return false;
    const observation = entry.observation.trim().toLowerCase().replace(/\s+/g, ' ');
    if (unique.has(observation)) return false;
    unique.add(observation);
    return true;
  }
  if (!sameKeys(review.takes, FACINGS)) return 'Review the full 1x comparison takes in both facings.';
  for (const facing of FACINGS) {
    const moves = Object.keys(packet.takes[facing]);
    if (!sameKeys(review.takes[facing], moves) || !moves.every(move =>
      observe(review.takes[facing][move], 0, packet.takes[facing][move].ticks))) {
      return `Provide a distinct timed drawing observation for every ${facing}-facing comparison take.`;
    }
  }
  const chapters = packet.film.chapters;
  if (!sameKeys(review.chapters, chapters.map(({ id }) => id)) || !chapters.every(({ id, start, end }) =>
    observe(review.chapters[id], start, end))) {
    return 'Provide a distinct timed gameplay observation for every fight-film chapter.';
  }
  return null;
}

module.exports = { FACINGS, readFilm, motionReviewPacket, motionReviewBlocker };
