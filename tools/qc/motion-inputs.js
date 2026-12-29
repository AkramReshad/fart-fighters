const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { generation, SHARED_MOTION, scriptDigest } = require('../fighter-atlas.js');

const REVIEW_MEDIA = { videoSha256: '_1x.mp4', slowSha256: '_025x.mp4', stripSha256: '_strip.png' };
const FIGHTER_ID = /^[a-z][a-z0-9]*$/;
const SHA256 = /^[a-f0-9]{64}$/;

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function readMotionInputs(rootDir, fighter, reference, { draft = false } = {}) {
  if (typeof fighter !== 'string' || typeof reference !== 'string'
      || !FIGHTER_ID.test(fighter) || !FIGHTER_ID.test(reference)) return null;
  const src = path.join(rootDir, 'src');
  const read = file => fs.readFileSync(path.join(src, file), 'utf8');
  const readFighter = (id, useDraft) => {
    const script = read(`${id}-frames.js`);
    const firstLine = script.indexOf('\n');
    const atlasGeneration = generation(fs.readFileSync(path.join(src, `${id}.webp`)), script.slice(firstLine + 1));
    if (firstLine < 0 || script.slice(0, firstLine).trim() !== `// Generation ${atlasGeneration}`) return null;
    const optionalMeta = path.join(src, `${id}-meta.js`);
    const usesFallback = !useDraft || !script.includes(`FF.${id}Meta =`);
    return {
      id,
      atlasGeneration,
      controllerSha256: scriptDigest(read(`${id}.js`)),
      moveMetaSha256: usesFallback && fs.existsSync(optionalMeta) ? scriptDigest(fs.readFileSync(optionalMeta, 'utf8')) : null
    };
  };
  try {
    const candidate = readFighter(fighter, draft);
    const comparator = readFighter(reference, draft && fighter === reference);
    if (!candidate || !comparator) return null;
    const shared = Object.fromEntries(SHARED_MOTION.map(file => [file, scriptDigest(read(file))]));
    return { candidate, reference: comparator, shared };
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function isDigest(value) {
  return typeof value === 'string' && SHA256.test(value);
}

function validCapturedMotion(inputs, fighter, reference) {
  const validFighter = (entry, id) => entry?.id === id && isDigest(entry?.atlasGeneration)
    && isDigest(entry.controllerSha256) && (entry.moveMetaSha256 === null || isDigest(entry.moveMetaSha256));
  return validFighter(inputs?.candidate, fighter) && validFighter(inputs?.reference, reference)
    && SHARED_MOTION.every(file => isDigest(inputs.shared?.[file]));
}

module.exports = { REVIEW_MEDIA, digest, isDigest, readMotionInputs, validCapturedMotion };
