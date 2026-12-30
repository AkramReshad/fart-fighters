const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { readPng } = require('../png.js');
const { CORE_MOVES } = require('../gen-fighter.js');
const { digest, directory, fingerprint, readJson, readVerdictFile, regular, treeDigest, writeJson } = require('./state.js');

const REFERENCE_PNG = /^[a-z][a-z0-9-]*\.png$/;
const CHECKS = [
  'Compare the approved variant, each production sheet, and the actual submitted body drawings. Verify distinctive silhouette, face, costume, proportions, materials and palette at gameplay size.',
  'Inspect every declared cel in sequence order. Look for whole-body redrawing, anatomically continuous joints, deliberate changes of weight and expression, credible limb volumes and costume follow-through.',
  'Reject template art, part transforms, mismatched models, frozen or recycled action cels, deformed limbs, clipped drawings, and failed silhouettes. A held exposure may repeat its existing cel intentionally.',
  'Read the authored drawings against their registration and the controller and combat timing. Check floor contact, attack direction and reach, and special outlets or attachments against the art.',
  'Inspect body and effect separation, matte edges, seams, gutters and legibility. Inspect all the submitted material, including supplemental performances, effects, and supporting sheets.'
];

function sourceFile(file) {
  if (!regular(file)) throw Error(`Missing drawing evidence file ${file}`);
  const bytes = fs.readFileSync(file);
  if (!bytes.length) throw Error(`Empty drawing evidence file ${file}`);
  return { path: file, sha256: digest(bytes) };
}

function referencePng(file) {
  if (!regular(file)) throw Error(`Missing drawing reference ${file}`);
  const { fileHash, pixels } = readPng(file, { requireTransparency: false, requireRgba: false, computeHash: true });
  return { file: { path: file, sha256: fileHash }, pixelHash: digest(pixels) };
}

function productionReferences(plan, referencesDir) {
  const { approvedConcept, modelSheet, jobs } = plan;
  const { file: concept, pixelHash: conceptPixels } = referencePng(approvedConcept.imagePath);
  if (concept.sha256 !== approvedConcept.sha256 || concept.sha256 !== modelSheet.sha256 ||
      !isDeepStrictEqual(modelSheet.sheets, [concept.path])) {
    throw Error('The selected concept no longer matches the model sheet.');
  }
  if (!Array.isArray(jobs) || !jobs.length) throw Error('The production plan needs reference-sheet jobs.');

  const outputNames = new Set();
  const jobIds = new Set();
  const seen = new Set([conceptPixels]);
  const references = [], missing = [];
  for (const { jobId, relativeOutputPath } of jobs) {
    if (typeof jobId !== 'string' || !jobId.trim() || jobIds.has(jobId) ||
        typeof relativeOutputPath !== 'string' || !REFERENCE_PNG.test(relativeOutputPath) || outputNames.has(relativeOutputPath)) {
      throw Error('Invalid production reference job.');
    }
    jobIds.add(jobId);
    outputNames.add(relativeOutputPath);
    const file = path.join(referencesDir, relativeOutputPath);
    if (!regular(file)) {
      missing.push(file);
      continue;
    }
    const { file: entry, pixelHash } = referencePng(file);
    if (seen.has(pixelHash)) throw Error(`Production reference repeats another sheet: ${file}`);
    seen.add(pixelHash);
    references.push({ id: jobId, ...entry });
  }
  if (directory(referencesDir)) {
    for (const file of fs.readdirSync(referencesDir)) {
      if (!outputNames.has(file)) throw Error(`Undeclared production reference ${path.join(referencesDir, file)}`);
    }
  }
  return { concept, missing, references };
}

function sourceGroups(artDir, references, concept) {
  const frames = CORE_MOVES.map(move => {
    const moveDir = path.join(artDir, 'frames', move);
    const metadata = sourceFile(path.join(moveDir, 'move.json'));
    const { poses, timeline } = readJson(metadata.path);
    return { id: `move:${move}`, metadata, timeline, drawings: poses.map(pose =>
      ({ pose: pose.id, cel: pose.celNumber, ...sourceFile(path.join(moveDir, pose.file)) })) };
  });
  const layout = sourceFile(path.join(artDir, 'layout.json'));
  const sheets = Object.entries(readJson(layout.path).sheets).map(([clip, sheet]) => ({
    id: `sheet:${clip}`, sheet: sourceFile(path.join(artDir, `${clip}.webp`)),
    columns: sheet.columns, cels: sheet.cels, effect: sheet.effect === true
  }));
  return [
    { id: 'concept', sheet: concept },
    ...references.map(({ id, ...sheet }) => ({ id: `reference:${id}`, sheet })),
    ...frames, ...sheets
  ];
}

function reviewScope({ brief, plan, artDir, referencesDir, controllerFiles, target }) {
  const { concept, references, missing } = productionReferences(plan, referencesDir);
  if (missing.length) throw Error(`Missing production reference evidence: ${missing.join(', ')}`);
  if (!controllerFiles || !isDeepStrictEqual(Object.keys(controllerFiles).sort(), ['combat.json', 'controller.json'])) {
    throw Error('The drawing review requires controller.json and combat.json.');
  }
  const control = Object.fromEntries(Object.entries(controllerFiles).sort(([a], [b]) => a.localeCompare(b))
    .map(([name, file]) => [name, sourceFile(file)]));
  return {
    schemaVersion: 1,
    attempt: path.basename(target),
    fighter: brief.id,
    approvedConcept: plan.approvedConcept,
    briefSha256: fingerprint(brief),
    productionPlanSha256: fingerprint(plan),
    artSha256: treeDigest(artDir),
    controllerFiles: control,
    fighterManifest: sourceFile(path.join(artDir, 'fighter.json')),
    layout: sourceFile(path.join(artDir, 'layout.json')),
    groups: sourceGroups(artDir, references, concept),
    checks: CHECKS
  };
}

function observation(text) {
  return typeof text === 'string' && text.trim().length > 0 && text.trim().length <= 1600;
}

function checkVerdict(response, request) {
  const allowed = ['schemaVersion', 'fighter', 'reviewEvidence', 'verdict', 'reviewer', 'observations', 'findings'];
  if (!response || Object.keys(response).some(key => !allowed.includes(key)) ||
      response.schemaVersion !== 1 || response.fighter !== request.fighter ||
      response.reviewEvidence !== request.reviewEvidence || !['PASS', 'FAIL'].includes(response.verdict) ||
      !observation(response.reviewer) || !response.observations || typeof response.observations !== 'object' ||
      Array.isArray(response.observations) || !Array.isArray(response.findings)) {
    throw Error('Submit the independent reviewer, current evidence digest, explicit verdict, observations and findings.');
  }
  const groupIds = new Set(request.groups.map(group => group.id));
  const observations = Object.entries(response.observations);
  if (observations.some(([group, detail]) => !groupIds.has(group) || !observation(detail))) {
    throw Error('Each review observation must describe a group in the current request.');
  }
  if (response.findings.some(finding => !groupIds.has(finding?.group) || !observation(finding?.issue))) {
    throw Error('Each finding must identify a current group and describe the visual issue.');
  }
  if (response.verdict === 'PASS' && (observations.length !== groupIds.size || response.findings.length)) {
    throw Error('Approval requires observations for every drawing group and zero unresolved findings.');
  }
  if (response.verdict === 'PASS' && new Set(observations.map(([, detail]) => detail.trim().toLowerCase()
    .replace(/\s+/g, ' '))).size !== observations.length) {
    throw Error('Approval requires a distinct visual observation for each drawing group.');
  }
  if (response.verdict === 'FAIL' && !response.findings.length) {
    throw Error('Rejection requires at least one drawing finding.');
  }
}

function reviewDrawings(options) {
  const { target, verdictPath } = options;
  const requestPath = path.join(target, 'drawing-review-request.json');
  const scope = reviewScope(options);
  const request = {
    ...scope,
    reviewEvidence: fingerprint(scope),
    instructions: [
      'Use an independent reviewer who did not produce the candidate art or its controller. Review the files under groups and cite observations specific to the assets.',
      'Return JSON with schemaVersion 1, fighter, reviewEvidence, reviewer, verdict, observations and findings. Copy fighter and reviewEvidence from this request. Set reviewer to your name and verdict to PASS or FAIL.',
      'Set observations to an object keyed by group id with specific visual observations as its values. For PASS, cover every group with a distinct observation and set findings to an empty list.',
      'For FAIL, list each visual problem in findings as an object with group and issue strings. Identify the affected cels in the issue so the artist can redraw them.'
    ]
  };
  if (!regular(requestPath)) {
    writeJson(requestPath, request);
  } else if (!isDeepStrictEqual(readJson(requestPath), request)) {
    throw Error('The source review packet changed. Start a fresh drawing review.');
  }

  function pending(message) {
    return { status: 'blocked', awaitingVerdict: true, evidence: requestPath, message };
  }
  if (!verdictPath) return pending('Independent drawing review is required. Give the reviewer the current drawing packet and submit their verdict with --drawing-verdict.');
  let response;
  try {
    response = JSON.parse(readVerdictFile(verdictPath).toString('utf8'));
    checkVerdict(response, request);
  } catch (error) {
    return pending(error.message);
  }
  if (fingerprint(reviewScope(options)) !== request.reviewEvidence) {
    throw Error('Drawing review evidence changed during verdict import. Start a fresh drawing review.');
  }
  const evidence = path.join(target, 'drawing-review-verdict.json');
  writeJson(evidence, response);
  if (response.verdict === 'FAIL') {
    return {
      status: 'failed', evidence, message: 'Independent review rejected the drawings.',
      diagnostics: response.findings.map(finding => ({ stage: 'drawings', ...finding }))
    };
  }
  return { status: 'passed', evidence, reviewEvidence: request.reviewEvidence };
}

module.exports = { productionReferences, reviewDrawings };
