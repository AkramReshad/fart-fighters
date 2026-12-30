const path = require('node:path');
const { validateFighterDir } = require('../validate-source.js');
const { auditCombat } = require('./balance.js');

function evaluateFighterQuality({ sandboxDir, fighter, reference, artDir }) {
  if (typeof fighter !== 'string' || !/^[a-z][a-z0-9]*$/.test(fighter)) {
    throw Error('Quality requires a valid fighter id.');
  }
  const sourceDir = path.join(sandboxDir, 'art', fighter);
  if (artDir && path.resolve(artDir) !== sourceDir) throw Error('Quality requires the source registered in the candidate game.');
  const source = validateFighterDir(sourceDir, {
    expectedId: fighter, strict: true, checkSim: true, collectAll: true, rootDir: sandboxDir
  });
  if (!source.valid) {
    return { status: 'failed', diagnostics: source.errors.map(({ code, path, message }) =>
      ({ stage: 'animation-source', code, path, issue: message })) };
  }
  const { diagnostics, metrics } = auditCombat({ gameRoot: sandboxDir, fighter, reference });
  return { status: diagnostics.length ? 'failed' : 'passed', diagnostics, metrics };
}

module.exports = { evaluateFighterQuality };
