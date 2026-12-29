const waterCombat = require('./integration-combat.js');

const WATER_CONTROLLER = {
  renderer: '.js', effects: '-water.js', outlets: '-outlets.json',
};

const PROFILES = Object.freeze({
  'water-dragon': {
    id: 'water-dragon',
    combat: {
      module: 'integration-combat',
      slots: waterCombat.SLOTS,
      create: waterCombat.createCombat,
      runtimeEdits: waterCombat.runtimeEdits,
    },
    controller: {
      module: 'controller',
      method: 'generateController',
      artifacts: Object.values(WATER_CONTROLLER),
      ...WATER_CONTROLLER,
    },
    presentation: {
      portraitOffset: [18, 191],
      signatureTip: 'SLIDE AWAY AND FIRE A RETURNING WAVE',
      signatureHelp: 'CATCH THEM AS THE WAVE SWINGS BACK',
    },
    review: {
      requireJet: true,
      verifyRender: true,
      requireRenderedAnatomy: true,
      requireContact: true,
      requireWaterContact: true,
      requiredClips: ['guard', 'walk', 'walkStop', 'jump', 'jab', 'kick', 'thread', 'rush', 'geyser', 'undertow', 'spillway'],
      requiredFeatures: ['tail', 'whiskers', 'limbs'],
      releaseTicks: Object.fromEntries(waterCombat.SLOTS.map(slot => [slot, waterCombat.TIMING[slot].release])),
    },
  },
});

function requireProfile(brief) {
  const name = brief?.art?.renderProfile;
  if (typeof name === 'string' && Object.hasOwn(PROFILES, name)) return PROFILES[name];
  const available = Object.keys(PROFILES).join(', ');
  const reason = name === undefined ? 'No fighter render profile was selected.' : `Unsupported fighter render profile ${JSON.stringify(name)}.`;
  const error = new Error(`${reason} Set art.renderProfile to a compatible registered profile (${available}), or register a new fighter profile with an art renderer, combat, controller and review requirements.`);
  error.code = 'FACTORY_UNSUPPORTED_RENDER_PROFILE';
  throw error;
}

module.exports = { requireProfile };
