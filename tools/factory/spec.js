const fs = require('node:fs');
const path = require('node:path');
const { ARCHETYPES } = require('../validate-source.js');

const FIGHTER_ID = /^[a-z][a-z0-9]*$/;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const CONCEPTS = {
  'concept-1': { label: 'A', approach: 'Use compact, grounded proportions and decisive blocks of color.' },
  'concept-2': { label: 'B', approach: 'Explore a taller, tapered silhouette and bold angular shapes while retaining the stated anatomy and costume.' },
  'concept-3': { label: 'C', approach: 'Use strong curved rhythms and compressed proportions. Make the pose and face express the character’s attitude.' }
};
const PREVIEW_MOVES = {
  guard: 'Animate a grounded fighting guard that loops cleanly. Keep the support stable and give the breathing and ready hands a characteristic rhythm.',
  walk: 'Animate a full forward fighting walk cycle with clear plants, passing poses, weight transfer and a seamless wrap. Preserve the stance width and ready hands.',
  jab: 'Animate the jab from guard through anticipation, contact, follow-through and full recovery to guard. Make the impact and supporting foot clear.'
};
const SPECIALS = {
  sn: { name: 'Pressure Shot', direction: 0, description: 'Fire a straight projectile.' },
  ss: { name: 'Burst Heel', direction: 176, description: 'Rush forward behind a jet-assisted heel strike.' },
  sd: { name: 'Lift Off', direction: 90, description: 'Launch upward on a burst from the rear.' },
  sb: { name: 'Back Pressure', direction: 4, description: 'Recoil out of range behind a timed burst.' },
  sx: { name: 'Pressure Break', direction: 0, description: 'Release a wide sustained blast.' }
};
const MOVEMENT = {
  agile: { scale: 1.36, strideLength: 54, walk: 5.3, jv: 23.5, pow: 0.92, def: 1.07 },
  standard: { scale: 1.44, strideLength: 54, walk: 4.5, jv: 22.5, pow: 1, def: 1 },
  heavy: { scale: 1.58, strideLength: 62, walk: 3.6, jv: 21, pow: 1.15, def: 0.92 },
  quirky: { scale: 1.44, strideLength: 52, walk: 4.3, jv: 22, pow: 1, def: 1 }
};
const ART_STYLE = 'Draw original hand-inked 2D arcade fighter art with tapered dark contours, angular deep-indigo shadow shapes and three clean cel values. Prioritize a readably different silhouette and distinct value masses at actual gameplay size.';

function shape(value, allowed, field) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) || Array.isArray(value)) {
    throw Error(`${field} must be an object`);
  }
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw Error(`Unknown ${field} field: ${key}`);
  }
  return value;
}

function requiredText(value, field, limit) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit) {
    throw Error(`${field} must contain 1–${limit} characters`);
  }
  return value.trim();
}

function numberIn(value, field, min, max, whole = false) {
  if (!Number.isFinite(value) || value < min || value > max || (whole && !Number.isInteger(value))) {
    throw Error(`${field} must be ${whole ? 'an integer' : 'a number'} from ${min} to ${max}`);
  }
  return value;
}

function color(value, field) {
  if (typeof value !== 'string' || !HEX_COLOR.test(value)) throw Error(`${field} must be a #RRGGBB color`);
  return value.toUpperCase();
}

function validateBrief(input) {
  const {
    schemaVersion, id, prompt: rawPrompt, name: rawName, title = 'The New Challenger',
    quote = ['Ready when you are.', 'Still standing.'], art = {}, gameplay = {}
  } = shape(input, ['schemaVersion', 'id', 'prompt', 'name', 'title', 'quote', 'art', 'gameplay'], 'brief');
  if (schemaVersion !== 1) throw Error('brief.schemaVersion must be 1');
  if (typeof id !== 'string' || !FIGHTER_ID.test(id) || id.length > 32) {
    throw Error('brief.id must start with a lowercase letter and contain at most 32 lowercase letters or digits');
  }
  const prompt = requiredText(rawPrompt, 'brief.prompt', 2000);
  const name = requiredText(rawName === undefined ? id[0].toUpperCase() + id.slice(1) : rawName, 'brief.name', 32);
  if (!Array.isArray(quote) || quote.length !== 2) throw Error('brief.quote must contain an intro and a victory line');

  const { landmarks = prompt, chroma = '#FF00FF', chromaName = 'chroma key', variants = {} } =
    shape(art, ['landmarks', 'chroma', 'chromaName', 'variants'], 'brief.art');
  shape(variants, Object.keys(CONCEPTS), 'brief.art.variants');
  const conceptVariants = Object.fromEntries(Object.keys(CONCEPTS).filter(id => Object.hasOwn(variants, id)).map(id => {
    const field = `brief.art.variants.${id}`;
    const variant = shape(variants[id], ['name', 'landmarks'], field);
    return [id, {
      name: requiredText(variant.name, `${field}.name`, 40),
      landmarks: requiredText(variant.landmarks, `${field}.landmarks`, 2000)
    }];
  }));
  const { archetype = 'standard' } = shape(gameplay,
    ['archetype', 'scale', 'density', 'strideLength', 'walk', 'jv', 'pow', 'def', 'specials'], 'brief.gameplay');
  if (!ARCHETYPES.has(archetype)) throw Error(`brief.gameplay.archetype must be ${[...ARCHETYPES].join(', ')}`);
  const { scale, density = 1, strideLength, walk, jv, pow, def, specials = {} } = { ...MOVEMENT[archetype], ...gameplay };
  shape(specials, Object.keys(SPECIALS), 'brief.gameplay.specials');
  const specialMoves = Object.fromEntries(Object.entries(SPECIALS).map(([slot, defaults]) => {
    const field = `brief.gameplay.specials.${slot}`;
    const authored = Object.hasOwn(specials, slot)
      ? shape(specials[slot], ['name', 'direction', 'description'], field)
      : {};
    const move = { ...defaults, ...authored };
    return [slot, {
      name: requiredText(move.name, `${field}.name`, 32),
      direction: numberIn(move.direction, `${field}.direction`, 0, 359),
      description: requiredText(move.description, `${field}.description`, 120)
    }];
  }));

  return {
    schemaVersion: 1,
    id,
    name,
    title: requiredText(title, 'brief.title', 40),
    quote: quote.map((line, index) => requiredText(line, `brief.quote[${index}]`, 96)),
    prompt,
    art: {
      landmarks: requiredText(landmarks, 'brief.art.landmarks', 2000),
      chroma: color(chroma, 'brief.art.chroma'),
      chromaName: requiredText(chromaName, 'brief.art.chromaName', 32),
      variants: conceptVariants
    },
    gameplay: {
      archetype,
      scale: numberIn(scale, 'brief.gameplay.scale', 1, 2),
      density: numberIn(density, 'brief.gameplay.density', 0.5, 2),
      strideLength: numberIn(strideLength, 'brief.gameplay.strideLength', 24, 96, true),
      walk: numberIn(walk, 'brief.gameplay.walk', 2, 8),
      jv: numberIn(jv, 'brief.gameplay.jv', 16, 28),
      pow: numberIn(pow, 'brief.gameplay.pow', 0.7, 1.4),
      def: numberIn(def, 'brief.gameplay.def', 0.7, 1.4),
      specials: specialMoves
    }
  };
}

function createBrief({ id, prompt, name }) {
  return validateBrief({ schemaVersion: 1, id, prompt, name });
}

function readBrief(file) {
  try {
    return validateBrief(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch (error) {
    throw Error(`${file}: ${error.message}`, { cause: error });
  }
}

function conceptPlan(input) {
  const brief = validateBrief(input);
  const { archetype, scale, density, strideLength } = brief.gameplay;
  return {
    schemaVersion: 1,
    fighter: brief.id,
    registrationSeed: {
      schemaVersion: 1, id: brief.id, archetype, scale, density, pixelsPerUnit: 1, strideLength,
      atlasReady: ['webp', 'astc', 'ktx2'], coveredMoves: []
    },
    jobs: Object.entries(CONCEPTS).map(([jobId, { approach, label }]) => {
      const variant = brief.art.variants[jobId];
      const previewDir = `previews/${label}`;
      return {
        jobId,
        variant: label,
        relativeOutputPath: `${previewDir}/model.png`,
        aspectRatio: '3:2',
        referenceImages: [],
        prompt: [
          `Design ${brief.name} for Fart Fighters. Creative brief: ${brief.prompt}`,
          `Keep these design landmarks clear: ${brief.art.landmarks}`,
          variant ? `This version is ${variant.name}. ${variant.landmarks}` : approach,
          ART_STYLE,
          'Show one full-body screen-right three-quarter fighting guard on plain warm gray with visible floor contact. Frame the entire silhouette with clear margins. Keep the face, limbs, costume landmarks and any attachments readable. Keep the fighter isolated, with no type, effects, scenery or second figure.'
        ].join('\n'),
        moves: Object.entries(PREVIEW_MOVES).map(([move, action]) => ({
          move,
          relativeOutputPath: `${previewDir}/art/frames/${move}/move.json`,
          prompt: [
            `Animate ${brief.name} (concept ${label}) using ${previewDir}/model.png as the visual reference for this preview.`,
            `Keep these design landmarks clear: ${brief.art.landmarks}`,
            ...(variant ? [`This version is ${variant.name}. ${variant.landmarks}`] : []),
            ART_STYLE,
            action,
            'Author separate, original whole-body cels in screen-right three-quarter view. Keep the face, costume, proportions, ground line and scale continuous. Register every drawing with the game’s normal frame registration workflow.'
          ].join('\n')
        }))
      };
    })
  };
}

function productionPlan(input, { imagePath, sha256, variantId, framesDir }) {
  const brief = validateBrief(input);
  if (typeof imagePath !== 'string' || !path.isAbsolute(imagePath) || path.extname(imagePath).toLowerCase() !== '.png'
    || typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
    throw Error('Production planning requires the approved absolute PNG path and its SHA-256 digest');
  }
  if (typeof variantId !== 'string' || !Object.hasOwn(CONCEPTS, variantId)) {
    throw Error('Production planning requires a selected concept-1, concept-2 or concept-3');
  }
  if (typeof framesDir !== 'string' || !path.isAbsolute(framesDir)) {
    throw Error('Production planning requires the absolute path of the selected reviewed frames.');
  }
  const variant = brief.art.variants[variantId];
  const landmarks = variant ? `${brief.art.landmarks} ${variant.landmarks}` : brief.art.landmarks;
  const approval = `Match the attached approved concept exactly. ${landmarks}`;
  return {
    schemaVersion: 1,
    fighter: brief.id,
    approvedConcept: { imagePath, sha256, variantId, framesDir },
    modelSheet: {
      name: brief.name,
      landmarks,
      chroma: brief.art.chroma,
      chromaName: brief.art.chromaName,
      sheets: [imagePath],
      sha256
    },
    jobs: [
      {
        jobId: 'turnaround',
        relativeOutputPath: 'turnaround.png',
        aspectRatio: '3:2',
        referenceImages: [imagePath],
        prompt: [
          `Create a production turnaround for ${brief.name}. ${approval}`,
          ART_STYLE,
          'Show front, screen-right three-quarter, profile and rear views with consistent height, head volume, equipment, limb proportions and baseline. Leave empty separations between the four isolated full-body silhouettes. Clearly show the rear emission origin and any attachments. Preserve the approved costume details.',
          'Use plain light-gray background and omit text, annotations, effects, cast shadows and perspective distortion.'
        ].join('\n')
      },
      {
        jobId: 'action-reference',
        relativeOutputPath: 'action-reference.png',
        aspectRatio: '3:2',
        referenceImages: [imagePath],
        prompt: [
          `Create a production pose reference for ${brief.name}. ${approval}`,
          ART_STYLE,
          'Draw six separate full-body screen-right examples on light-gray in a 3 by 2 grid without visible dividers: guard, wide walk plant, crouch guard, jump apex, jab contact, and kick contact. Keep head volume, limb dimensions, outfit and colors consistent. Use clear weight transfer, readable hand anatomy and the same side-on camera. Omit text, arrows, cast shadows, effects and extra figures.'
        ].join('\n')
      },
      {
        jobId: 'expressions',
        relativeOutputPath: 'expressions.png',
        aspectRatio: '3:2',
        referenceImages: [imagePath],
        prompt: [
          `Create an expression sheet for ${brief.name}. ${approval}`,
          ART_STYLE,
          'Show focused guard, exertion, whiff, impact, defeat and victory. Draw the expressions at the same scale in screen-right three-quarter view and keep the skull, hair and identity landmarks consistent. Leave space around each drawing on plain light gray.'
        ].join('\n')
      },
      {
        jobId: 'specials',
        relativeOutputPath: 'specials.png',
        aspectRatio: '3:2',
        referenceImages: [imagePath],
        prompt: [
          `Create a special-move drawing reference for ${brief.name}. ${approval}`,
          ART_STYLE,
          ...Object.values(brief.gameplay.specials).map(({ name, description }) => `${name} — ${description}`),
          'Show one full-body screen-right release pose for each action, in order, on plain light gray. Keep silhouettes separate and the emission origin, facing, limb contacts and supporting foot clear. Preserve the drawing under any effects.'
        ].join('\n')
      }
    ]
  };
}

module.exports = { createBrief, validateBrief, readBrief, conceptPlan, productionPlan };
