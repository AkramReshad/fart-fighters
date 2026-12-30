// Pose-conditioned sprite generation driver for Fart Fighters (M2).
// Supports --mode manifest (offline JSON batches for Antigravity generate_image)
// and --mode api (uv + google-genai still-frame generation; fails fast if GEMINI_API_KEY is unset).
// Strictly still-frame PNG generation: zero video generation.

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { encodePng } = require('./png.js');
const { readLegacySheet, split } = require('./webp-sheet.js');
const { resolveArchetype, resolveRegistrationOutput, registerFrame } = require('./register-frame.js');
const {
  withFighterRegistration, withFighterSourceRead, captureFighterSourceState, assertFighterSourceUnchanged
} = require('./fighter-registration.js');
const { withImageOutputOwnership } = require('./image-output.js');
const { ARCHETYPES, MOVE_NAMES, validateFighter, validateFighterDir, validateMove } = require('./validate-source.js');
const {
  DEFAULT_GEMINI_IMAGE_MODEL,
  validateApiOptions,
  validateImageAspectRatio,
  prepareImageApiEnv,
  imageRunnerPathOptions,
  runImageRunner,
  resolveTemplateMoveJson,
  footPlantInstruction,
  requireArg,
  writeFileAtomic
} = require('./gen-common.js');

const ROOT = path.resolve(__dirname, '..');
const CORE_MOVES = ['guard', 'walk', 'walk-stop', 'jump', 'jab', 'kick'];

const MODEL_SHEETS = {
  wiz: {
    name: 'Gasdini',
    slug: 'gasdini',
    chroma: '#00FF00',
    chromaName: 'chroma green',
    sheets: ['gasdini-turnaround.png', 'gasdini-poses.png', 'gasdini-expressions.png', 'gasdini-specials.png'],
    landmarks: 'Lean theatrical trickster wizard; curled plum pointed hat with teal band and gold buckle, dark wavy hair, white ruffled cravat, plum tailcoat with gold trim and flared split coat tails, white gloves, dark trousers, buckled plum boots; holds brass ring-topped staff in rear hand.',
    disambiguate: null
  },
  hip: {
    name: 'Hiccup',
    slug: 'hiccup',
    chroma: '#00FF00',
    chromaName: 'chroma green',
    sheets: ['hiccup-turnaround.png', 'hiccup-poses.png', 'hiccup-expressions.png', 'hiccup-specials.png'],
    landmarks: 'Broad heavy kickboxer with purple hippo head, pink snout with freckles and tusk, barrel brown human torso, turquoise boxing trunks with white/red trim, white hand wraps and ankle/foot wraps, bare toes.',
    disambiguate: null
  },
  bee: {
    name: 'Queen B',
    slug: 'queen-b',
    chroma: '#00FF00',
    chromaName: 'chroma green',
    sheets: ['queen-b-turnaround.png', 'queen-b-poses.png', 'queen-b-expressions.png', 'queen-b-specials.png'],
    landmarks: 'Agile female fighter with dark bob hair, small gold crown, black-and-gold fitted bodysuit, layered translucent honeycomb skirt, two pairs of translucent glass bee wings on back, gold/black heeled boots.',
    disambiguate: null
  },
  bot: {
    name: 'PU 3000',
    slug: 'pu-3000',
    chroma: '#00FF00',
    chromaName: 'chroma green',
    sheets: ['pu-3000-turnaround.png', 'pu-3000-poses.png', 'pu-3000-expressions.png', 'pu-3000-specials.png'],
    landmarks: 'Streamlined combat automaton; navy-blue armor plates, glowing cyan visor slit, articulated mechanical hands, ribbed accordion waist, round rear exhaust vent port on lower back/hips, heavy robotic boots.',
    disambiguate: null
  },
  pep: {
    name: 'El Rey del Gas',
    slug: 'el-rey-del-gas',
    chroma: '#00BFFF',
    chromaName: 'sky cyan-blue',
    sheets: ['el-rey-del-gas-turnaround.png', 'el-rey-del-gas-poses.png', 'el-rey-del-gas-expressions.png', 'el-rey-del-gas-specials.png'],
    landmarks: 'Athletic luchador wrestler; emerald-green and ivory mask with gold piping, dark indigo and emerald-green sleeveless singlet with a gold V-chevron on the chest, bare muscular arms and shoulders, fingerless dark indigo/gold wrist-wrapped gloves, bright magenta waist sash, emerald-green/indigo/ivory tights, tall ivory lace-up wrestling boots with gold trim.',
    disambiguate: null
  },
  pin: {
    name: 'Pinto',
    slug: 'pinto',
    chroma: '#00FF00',
    chromaName: 'chroma green',
    sheets: ['pinto-turnaround.png', 'pinto-poses.png', 'pinto-expressions.png', 'pinto-specials.png'],
    landmarks: 'Lean cowboy gunslinger; broad-brimmed tan cowboy hat, wavy dark hair and curled dark moustache, tan/mustard rolled-sleeve button-up shirt, cropped crimson/rust-red vest with two gold buttons (NO poncho), brown leather belt with gold buckle, dark indigo jeans, bare forearms and hands, brown cowboy boots with gold spurs.',
    disambiguate: null
  },
  bri: {
    name: 'Brioche',
    slug: 'brioche',
    chroma: '#00FF00',
    chromaName: 'chroma green',
    sheets: ['brioche-turnaround.png', 'brioche-poses.png', 'brioche-expressions.png', 'brioche-specials.png'],
    landmarks: 'Sturdy French baker; tall pleated chef toque with tricolor accent, upturned dark moustache, white baker apron over jacket, bright red quilted oven mitts on both hands, dark trousers and shoes.',
    disambiguate: null
  },
  sku: {
    name: 'Smudge',
    slug: 'smudge',
    chroma: '#00FF00',
    chromaName: 'chroma green',
    sheets: ['smudge-turnaround.png', 'smudge-poses.png', 'smudge-expressions.png', 'smudge-specials.png'],
    landmarks: 'Agile skunk-themed rogue; human face, dark hair with bold cream-white front forelock stripe and skunk ears, muscular bare tan chest/torso and arms, dark purple-black fluffy skunk shoulder ruff, bright pink neck bandana/scarf, dark purple athletic shorts with dark purple outer-leg fur stripe, dark purple fingerless paw-gloves and paw-feet, huge high-curling dark-purple and cream striped skunk tail.',
    disambiguate: null
  },
  hon: {
    name: 'Honkers',
    slug: 'honkers',
    chroma: '#00FF00',
    chromaName: 'chroma green',
    sheets: ['honkers-turnaround.png', 'honkers-poses.png', 'honkers-expressions.png', 'honkers-specials.png'],
    landmarks: 'Lean circus acrobat clown; curly pink hair, striped cone party hat, colorful clown tunic/ruffle, asymmetric footwear with one oversized curled red clown shoe and one shorter teal boot.',
    disambiguate: null
  },
  mag: {
    name: 'Magmo',
    slug: 'magmo',
    chroma: '#00FF00',
    chromaName: 'chroma green',
    sheets: ['magmo-concept.png'],
    landmarks: 'Massive muscular human volcano brawler; swept fiery red hair, dark stone/charcoal skin cracked with glowing bright yellow-orange magma veins across chest and arms, heavy charcoal martial-arts trousers, terracotta-red waist sash, dark shoes.',
    disambiguate: 'IMPORTANT: magmo-concept.png shows TWO fighters. Use ONLY the red-haired magma-cracked human brawler on the RIGHT half. Completely ignore the purple hippo fighter on the left.'
  }
};

function verifyApprovedModelSheet(id, file, sha256) {
  if (createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== sha256) {
    throw Error(`Approved model sheet changed for "${id}": ${file}`);
  }
}

function resolveModelSheets(id, rootDir = ROOT, modelSheet) {
  if (modelSheet !== undefined) {
    const { name, landmarks, chroma, chromaName, disambiguate, sheets, sha256, supportingSheets = [] } = modelSheet || {};
    if (!Array.isArray(sheets) || sheets.length !== 1) {
      throw Error(`Approved model sheet descriptor for "${id}" requires exactly one PNG`);
    }
    if (!Array.isArray(supportingSheets)) throw Error(`Invalid supporting sheets for "${id}"`);
    if (![name, landmarks, chromaName].every(value => typeof value === 'string' && value.trim()) ||
      typeof chroma !== 'string' || !/^#[0-9a-f]{6}$/i.test(chroma) ||
      (disambiguate != null && typeof disambiguate !== 'string')) {
      throw Error(`Invalid approved model sheet descriptor for "${id}"`);
    }
    const checkedSheets = [{ file: sheets[0], sha256 }, ...supportingSheets].map(sheet => {
      const { file, sha256 } = sheet || {};
      if (typeof file !== 'string' || !path.isAbsolute(file) || path.extname(file).toLowerCase() !== '.png' ||
          typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
        throw Error(`Invalid locked design sheet descriptor for "${id}"`);
      }
      if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
        throw Error(`Missing locked design sheet for "${id}": ${file}`);
      }
      const resolved = fs.realpathSync(file);
      verifyApprovedModelSheet(id, resolved, sha256);
      return { file: resolved, sha256 };
    });
    return { name, landmarks, chroma, chromaName, disambiguate, resolvedSheets: checkedSheets.map(sheet => sheet.file), checkedSheets };
  }
  if (!Object.hasOwn(MODEL_SHEETS, id)) {
    throw Error(`Fighter "${id}" requires an approved model sheet descriptor`);
  }
  const entry = MODEL_SHEETS[id];
  const designDir = path.join(rootDir, 'docs', 'design');
  const resolved = entry.sheets.map(file => {
    const abs = path.join(designDir, file);
    if (!fs.existsSync(abs)) {
      throw Error(`Missing locked design sheet for "${id}": ${abs}`);
    }
    return abs;
  });
  return { ...entry, resolvedSheets: resolved };
}

function resolveGuardAnchor(id, outDir, options = {}) {
  const rootDir = path.resolve(options.rootDir || ROOT);
  const artDir = path.resolve(options.artDir || path.join(rootDir, 'art', id));
  if (options.anchor) {
    const abs = path.resolve(options.anchor);
    if (!fs.existsSync(abs)) throw Error(`Explicit guard anchor not found: ${abs}`);
    return { path: abs, source: 'explicit' };
  }
  const newGuard = path.join(artDir, 'frames', 'guard', '001.png');
  if (fs.existsSync(newGuard)) {
    return { path: newGuard, source: 'frames/guard/001.png' };
  }
  const layoutPath = path.join(artDir, 'layout.json');
  const guardWebp = path.join(artDir, 'guard.webp');
  if (fs.existsSync(layoutPath) && fs.existsSync(guardWebp)) {
    const layout = JSON.parse(fs.readFileSync(layoutPath, 'utf8'));
    const sheetDef = layout?.sheets?.guard;
    if (sheetDef && Array.isArray(sheetDef.cels) && sheetDef.cels.length) {
      const refOut = path.join(outDir, 'refs', 'legacy_guard_01.png');
      if (!fs.existsSync(refOut)) {
        const img = readLegacySheet(guardWebp, sheetDef);
        const cells = split(img, sheetDef.columns, sheetDef.cels.length / sheetDef.columns, sheetDef.seams);
        const cell = cells[0];
        if (cell) {
          const margin = 4;
          const pw = cell.width + margin * 2;
          const ph = cell.height + margin * 2;
          const rgba = Buffer.alloc(pw * ph * 4);
          for (let dy = 0; dy < cell.height; dy++) {
            const sy = cell.y0 + dy;
            const minX = cell.left(sy);
            const maxX = cell.right(sy);
            for (let dx = 0; dx < cell.width; dx++) {
              const sx = cell.x0 + dx;
              if (sx < minX || sx >= maxX) continue;
              const si = (sy * img.w + sx) * 4;
              const di = ((dy + margin) * pw + (dx + margin)) * 4;
              rgba[di] = img.pixels[si];
              rgba[di + 1] = img.pixels[si + 1];
              rgba[di + 2] = img.pixels[si + 2];
              rgba[di + 3] = img.pixels[si + 3];
            }
          }
          return { path: refOut, source: 'legacy_guard_webp', png: encodePng(pw, ph, rgba) };
        }
      }
      if (fs.existsSync(refOut)) {
        return { path: refOut, source: 'legacy_guard_webp' };
      }
    }
  }
  return { path: null, source: null };
}

function smearLimbDescription(move) {
  if (move === 'jab' || move === 'jab2') return 'lead punching arm, forearm, and fist/glove/mitt';
  if (move === 'kick') return 'kicking leg and boot/foot';
  return 'whipping limb/tail/coat';
}

function buildPrompt({ fighter, sheetInfo, move, pose, templateBasename, guardAnchorBasename, anchorFrameBasename, turnaroundBasename, posesRefBasename }) {
  const fpDesc = footPlantInstruction(pose.footPlant);
  const identityClause = sheetInfo.disambiguate ? ` ${sheetInfo.disambiguate}` : '';
  const posesClause = posesRefBasename ? ` and Reference 2 (${posesRefBasename})` : '';
  const guardClause = guardAnchorBasename
    ? `Reference (${guardAnchorBasename}) locks the standing head scale, torso mass, and silhouette volume.`
    : 'Establish canonical standing guard_01 head scale and silhouette volume matching the model sheet.';

  if (pose.smear) {
    const anchorWindup = anchorFrameBasename
      ? `Anchor body alignment to preceding windup frame (${anchorFrameBasename}).`
      : '';
    const limb = smearLimbDescription(move);
    return [
      `Create a SINGLE 1-frame hand-inked arcade motion-smear sprite cel for ${sheetInfo.name} (${fighter}), facing SCREEN RIGHT, at the 1280x720 orthographic 3/4 side-on camera (floor baseline GY=612), for the peak-velocity smear frame of ${move} (${pose.id}).`,
      '',
      '[STYLE & BACKGROUND — LOCKED]',
      `Hand-drawn 1980s-90s Modern Arcade cel-shaded 2D ink art (crisp tapered black ink outlines, angular deep-indigo shadows, 3-value cel colors). Completely flat solid ${sheetInfo.chromaName} (${sheetInfo.chroma}) background with ZERO floor shadow, ZERO ground line, ZERO text, ZERO grid, ZERO separate particle clouds, and >=8% margin on all sides.`,
      '',
      '[SOLID ANCHOR BODY + VOLUME LOCK]',
      `Keep ${sheetInfo.name}'s head, torso, hips, trailing arm, and planted support leg completely ON-MODEL, crisp, and solid — matching exact identity from ${turnaroundBasename} (${sheetInfo.landmarks}) and ${guardClause}${identityClause}`,
      anchorWindup,
      '',
      '[1-FRAME HAND-INKED SMEAR TECHNIQUE]',
      `Redraw the entire body for this exposure. Follow the pose guide (${templateBasename}) for balance and full target reach, using the approved fighter's proportions and anatomy.`,
      `Apply classic 1980s-90s hand-drawn 2D arcade smear animation ONLY to the striking limb (${limb}):`,
      `- Stretch and taper the ${limb} smoothly along the swing trajectory into an expressive multi-edge ink smear connecting the shoulder/hip to the full-reach impact silhouette.`,
      '- Use integrated cel-shaded speed streaks and crisp black contour lines inside the stretched limb silhouette (NO blurry photographic motion blur, NO detached floating swooshes or comic text).',
      `- Foot support contract (GY=612): ${fpDesc}`
    ].filter(Boolean).join('\n');
  }

  return [
    `Create a single full-body 2D arcade fighting-game sprite frame for ${sheetInfo.name} (${fighter}), facing SCREEN RIGHT, at the 1280x720 orthographic 3/4 side-on camera (floor baseline GY=612).`,
    '',
    '[STYLE — LOCKED MODERN ARCADE]',
    'Hand-drawn 1980s-90s Modern Arcade cel-shaded 2D fighting game ink art: crisp tapered black ink outlines, bold angular shadow shapes in deep indigo, clean 3-value cel shading (shadow, midtone, narrow warm highlight), bright readable eyes/knuckles/silhouette at gameplay size. NO painterly gradients, NO soft airbrush, NO 3D shading, NO photorealism.',
    '',
    '[BACKGROUND & ISOLATION — STRICT]',
    `Place the character alone on a completely flat, solid, uniform ${sheetInfo.chromaName} (${sheetInfo.chroma}) background with ZERO floor shadow, ZERO ground line, ZERO grid, ZERO text labels, ZERO sparks/dust/smoke/effects, and ZERO other characters. Leave at least 8% clean margin around the entire silhouette.`,
    '',
    '[IDENTITY & GUARD_01 VOLUME LOCK]',
    `Reference 1 (${turnaroundBasename})${posesClause} defines the exact character design, colors, materials, and costume landmarks: ${sheetInfo.landmarks}.${identityClause}`,
    guardClause,
    'Keep head-to-body ratio, head size, shoulder width, limb thickness, glove/shoe scale, and costume proportions 100% locked to the model sheet and guard_01 reference — zero shrinkage or bloat.',
    '',
    '[EXACT POSE & FOOT-PLANT CONDITIONING]',
    `Redraw the entire body for this exposure. Use the pose guide (${templateBasename}) for spine lean, weight transfer, head angle, limb positions and spacing. Draw ${sheetInfo.name}'s own silhouette and anatomy, preserving the approved character's proportions.`,
    `- Move / Pose: ${move} (${pose.id}, phase="${pose.phase}", floor baseline GY=612)`,
    `- Foot support contract: ${fpDesc}`,
    'Ensure both hands and both feet are anatomically clean, grounded soles sit flat on the implied GY=612 horizontal baseline (unless airborne), and loose garments/hair/tail follow the momentum.'
  ].join('\n');
}

function genFighter(options = {}) {
  const rootDir = path.resolve(options.rootDir || ROOT);
  const fighter = options.fighter;
  if (!fighter || !/^[a-z][a-z0-9]*$/.test(fighter)) {
    throw Error('genFighter requires a fighter id containing lowercase letters and digits');
  }
  const mode = options.mode || 'manifest';
  const apiBackend = options.apiBackend || 'auto';
  validateApiOptions({
    mode,
    apiBackend,
    openaiBackground: options.openaiBackground,
    openaiQuality: options.openaiQuality,
    concurrency: options.concurrency
  });

  const model = options.model || process.env.FF_IMAGE_MODEL || DEFAULT_GEMINI_IMAGE_MODEL;
  const apiEnv = mode === 'api'
    ? prepareImageApiEnv({ ...options, rootDir, model, apiBackend })
    : null;
  const aspectRatio = options.aspectRatio ?? '1:1';
  validateImageAspectRatio(aspectRatio, { ...options, model, apiBackend, apiEnv });

  const sheetInfo = resolveModelSheets(fighter, rootDir, options.modelSheet);
  const artDir = path.resolve(options.artDir || path.join(rootDir, 'art', fighter));
  const templatesDir = path.resolve(options.templatesDir || path.join(rootDir, 'art', 'templates'));
  if (options.archetype && !ARCHETYPES.has(options.archetype)) {
    throw Error(`Invalid --archetype "${options.archetype}". Expected one of: ${[...ARCHETYPES].join(', ')}`);
  }

  const outBase = path.resolve(options.outDir || path.join(rootDir, 'artifacts', 'gen', fighter));
  const fighterOutDir = path.basename(outBase) === fighter ? outBase : path.join(outBase, fighter);

  const moves = options.moves == null
    ? CORE_MOVES
    : Array.isArray(options.moves) ? options.moves : String(options.moves).split(',').map(s => s.trim()).filter(Boolean);
  if (!moves.length || !moves.every(move => MOVE_NAMES.has(move))) {
    throw Error(`Invalid --moves. Expected one or more of: ${[...MOVE_NAMES].join(', ')}`);
  }
  const poseFilter = options.poses
    ? new Set(Array.isArray(options.poses) ? options.poses : String(options.poses).split(',').map(s => s.trim()).filter(Boolean))
    : null;

  if (mode === 'api' && options.apply) withFighterRegistration(artDir, () => {});
  return generateFighterImages({
    options, rootDir, fighter, mode, apiBackend, model, apiEnv, aspectRatio, sheetInfo, artDir,
    templatesDir, outBase, fighterOutDir, moves, poseFilter
  });
}

function buildGenerationManifest({
  options, rootDir, fighter, mode, aspectRatio, sheetInfo, artDir, templatesDir, fighterOutDir, moves, poseFilter
}) {
  const archetype = resolveArchetype(fighter, options.archetype, artDir, templatesDir);
  if (!ARCHETYPES.has(archetype)) {
    throw Error(`Invalid --archetype "${archetype}". Expected one of: ${[...ARCHETYPES].join(', ')}`);
  }
  const guardAnchor = options.requireRegisteredGuard && !options.anchor ? { path: null, source: null }
    : resolveGuardAnchor(fighter, fighterOutDir, { rootDir, artDir, anchor: options.anchor });

  const quote = value => /^[\w./-]+$/.test(value) ? value : `'${value.replace(/'/g, "'\\''")}'`;
  const extraRegFlags = [
    ...(options.artDir ? ['--art-dir', artDir] : []),
    ...(options.guardSource ? ['--guard-source', path.resolve(options.guardSource)] : []),
    ...(options.templatesDir ? ['--templates-dir', templatesDir] : []),
    '--allow-incomplete-move',
    ...(options.strictRegistration ? ['--strict'] : [])
  ];

  const jobs = [];

  for (const move of moves) {
    const tplJsonPath = resolveTemplateMoveJson(templatesDir, archetype, move);
    const tplDir = path.dirname(tplJsonPath);
    const tpl = JSON.parse(fs.readFileSync(tplJsonPath, 'utf8'));
    const moveDir = path.join(artDir, 'frames', move);
    const moveJsonPath = path.join(moveDir, 'move.json');
    const existingMove = fs.existsSync(moveJsonPath) ? JSON.parse(fs.readFileSync(moveJsonPath, 'utf8')) : null;
    const existingPoses = new Map((existingMove?.poses || []).map((pose, idx) => [
      pose.id, { ...pose, celNumber: pose.celNumber ?? idx + 1 }
    ]));
    const registeredOutputs = tpl.poses.map((pose, idx) => resolveRegistrationOutput({
      moveDir,
      existingPose: existingPoses.get(pose.id),
      templatePose: pose,
      templatePoseIndex: idx
    }));
    const tlByPose = new Map();
    for (const entry of tpl.timeline) {
      if (!tlByPose.has(entry.pose)) tlByPose.set(entry.pose, entry);
    }

    for (let idx = 0; idx < tpl.poses.length; idx++) {
      const pose = tpl.poses[idx];
      if (poseFilter && !poseFilter.has(pose.id)) continue;

      const templatePng = path.join(tplDir, pose.file);
      if (!fs.existsSync(templatePng)) {
        throw Error(`Missing template pose PNG: ${templatePng}`);
      }

      const rawOutputPath = path.join(fighterOutDir, 'raw', move, `${pose.id}.png`);
      const { celNumber, pngOutPath: registeredOutputPath } = registeredOutputs[idx];

      const refImages = [];
      const turnaroundPng = sheetInfo.resolvedSheets[0];
      const posesPng = sheetInfo.resolvedSheets[1] || null;
      refImages.push(turnaroundPng);
      if (posesPng) refImages.push(posesPng);
      if (sheetInfo.checkedSheets) refImages.push(...sheetInfo.resolvedSheets.slice(2));

      const isGuard01 = move === 'guard' && (pose.id === 'guard_01' || idx === 0);
      const useGuardAnchor = guardAnchor.path && (!isGuard01 || fighter === 'mag');
      if (useGuardAnchor) refImages.push(guardAnchor.path);

      refImages.push(templatePng);

      let anchorFramePng = null;
      const dependsOn = [];
      const dynamicReferenceImages = [];
      if ((pose.smear || pose.phase === 'follow_through') && idx > 0) {
        const prevPose = tpl.poses[idx - 1];
        const prevRaw = path.join(fighterOutDir, 'raw', move, `${prevPose.id}.png`);
        const prevReg = registeredOutputs[idx - 1].pngOutPath;
        const prevInBatch = !poseFilter || poseFilter.has(prevPose.id);
        if (fs.existsSync(prevReg)) {
          anchorFramePng = prevReg;
          if (!refImages.includes(anchorFramePng)) refImages.push(anchorFramePng);
        } else if (prevInBatch && (!fs.existsSync(prevRaw) || options.overwrite)) {
          dependsOn.push(`${fighter}__${move}__${prevPose.id}`);
          dynamicReferenceImages.push(prevRaw);
        } else if (fs.existsSync(prevRaw)) {
          anchorFramePng = prevRaw;
          if (!refImages.includes(anchorFramePng)) refImages.push(anchorFramePng);
        }
      }

      const prompt = buildPrompt({
        fighter,
        sheetInfo,
        move,
        pose,
        templateBasename: path.basename(templatePng),
        guardAnchorBasename: useGuardAnchor ? path.basename(guardAnchor.path) : null,
        anchorFrameBasename: anchorFramePng ? path.basename(anchorFramePng) : null,
        turnaroundBasename: path.basename(turnaroundPng),
        posesRefBasename: posesPng ? path.basename(posesPng) : null
      });

      const jobId = `${fighter}__${move}__${pose.id}`;

      const tlEntry = tlByPose.get(pose.id);
      const regFlags = [
        ...extraRegFlags,
        ...(options.strictRegistration && (move === 'jab' || move === 'kick') ? ['--check-reach'] : []),
        ...(pose.smear ? ['--allow-smear-stretch'] : [])
      ];
      jobs.push({
        jobId,
        fighter,
        archetype,
        move,
        poseId: pose.id,
        celNumber,
        phase: pose.phase,
        smear: !!pose.smear,
        aspectRatio,
        referenceImages: refImages,
        ...(dependsOn.length ? { dependsOn } : {}),
        ...(dynamicReferenceImages.length ? { dynamicReferenceImages } : {}),
        rawOutputPath,
        registeredOutputPath,
        templateMeta: {
          footPlant: pose.footPlant,
          tick: tlEntry?.tick ?? 0,
          duration: tlEntry?.duration ?? 1,
          groundY: 612
        },
        registerCommand: ['node', 'tools/register-frame.js', '--fighter', fighter, '--move', move, '--pose', pose.id,
          '--input', rawOutputPath, ...regFlags].map(quote).join(' '),
        prompt
      });
    }
  }

  const manifest = {
    schemaVersion: 1,
    tool: 'gen-fighter',
    mode,
    noVideoGeneration: true,
    fighter,
    archetype,
    camera: { stageWidth: 1280, stageHeight: 720, groundY: 612 },
    chromaKey: sheetInfo.chroma,
    modelSheets: sheetInfo.resolvedSheets,
    guardAnchor: guardAnchor.path,
    jobs
  };
  return { manifest, guardAnchor };
}

function generateFighterImages({
  options, rootDir, fighter, mode, apiBackend, model, apiEnv, aspectRatio, sheetInfo, artDir,
  templatesDir, outBase, fighterOutDir, moves, poseFilter
}) {
  const { sourceState, manifest, guardAnchor } = withFighterSourceRead(artDir, () => ({
    sourceState: mode === 'api' ? captureFighterSourceState(artDir) : null,
    ...buildGenerationManifest({
      options, rootDir, fighter, mode, aspectRatio, sheetInfo, artDir, templatesDir, fighterOutDir, moves, poseFilter
    })
  }));
  const { archetype, jobs } = manifest;
  const { checkedSheets, resolvedSheets } = sheetInfo;
  const verifySheets = () => {
    for (const sheet of checkedSheets ?? []) verifyApprovedModelSheet(fighter, sheet.file, sheet.sha256);
  };
  return withImageOutputOwnership(outBase, fighterOutDir, jobs, mode, ownerClaims => {
    verifySheets();
    if (guardAnchor.png && !fs.existsSync(guardAnchor.path)) writeFileAtomic(guardAnchor.path, guardAnchor.png);
    for (const { jobId, prompt } of jobs) {
      writeFileAtomic(path.join(fighterOutDir, 'prompts', `${jobId}.txt`), prompt + '\n');
    }

    const manifestPath = path.join(fighterOutDir, 'gen-manifest.json');
    const manifestJson = JSON.stringify(manifest, null, 2) + '\n';
    writeFileAtomic(manifestPath, manifestJson);

    if (fighterOutDir !== outBase) {
      writeFileAtomic(path.join(outBase, 'gen-manifest.json'), manifestJson);
    }

    if (mode === 'api' && jobs.length > 0) {
      if (sourceState) assertFighterSourceUnchanged(artDir, sourceState);
      verifySheets();
      runImageRunner({
        rootDir,
        manifestPath,
        ...imageRunnerPathOptions({ rootDir, artDir, templatesDir, outBase, fighterOutDir, anchor: options.anchor, jobs }),
        ...(checkedSheets ? {
          referenceFiles: [...resolvedSheets, ...(options.anchor ? [path.resolve(options.anchor)] : [])]
        } : {}),
        ownerClaims,
        model,
        apiBackend,
        openaiModel: options.openaiModel,
        openaiBackground: options.openaiBackground,
        openaiQuality: options.openaiQuality,
        noOpenaiFallback: options.noOpenaiFallback,
        overwrite: options.overwrite,
        concurrency: options.concurrency,
        jobsCount: jobs.length,
        env: apiEnv
      });

      if (options.apply) {
        withFighterRegistration(artDir, registration => {
          assertFighterSourceUnchanged(artDir, sourceState);
          const registeredMoves = new Map();
          for (const job of jobs) {
            const registered = registerFrame({
              rootDir,
              artDir,
              templatesDir,
              guardSource: options.guardSource,
              fighter: job.fighter,
              move: job.move,
              pose: job.poseId,
              input: job.rawOutputPath,
              archetype,
              allowSmearStretch: job.smear,
              bgMode: options.bgMode,
              volumeTolerance: options.volumeTolerance,
              preserveAnchors: options.preserveAnchors,
              allowIncompleteMove: true,
              batchMode: true
            }, registration);
            registeredMoves.set(job.move, registered);
          }
          if (poseFilter && [...registeredMoves.values()].some(result => !result.isComplete)) {
            const fighterJsonPath = path.join(artDir, 'fighter.json');
            const fighterMeta = validateFighter(JSON.parse(fs.readFileSync(fighterJsonPath, 'utf8')), {
              dir: artDir, filePath: fighterJsonPath, allowPartial: true, expectedId: fighter
            });
            for (const [move, result] of registeredMoves) {
              if (!result.isComplete) continue;
              validateMove(result.moveMeta, {
                dir: artDir,
                moveDir: path.dirname(result.moveJsonPath),
                filePath: result.moveJsonPath,
                expectedMove: move,
                fighterMeta
              });
            }
          } else {
            validateFighterDir(artDir, { allowPartial: true, expectedId: fighter });
          }
        });
      }
    }

    return { manifestPath, manifest, jobsCount: jobs.length };
  });
}

function printHelp() {
  console.log([
    'Usage: node tools/gen-fighter.js [options] <fighter>',
    '',
    'Options:',
    '  --fighter <id>             Fighter ID',
    '  --model-sheet <path>       Descriptor JSON for one approved PNG',
    '  --archetype <name>         Override archetype (agile|standard|heavy|quirky)',
    '  --moves <csv>              Comma-separated moves (default: core 6)',
    '  --poses <csv>              Comma-separated pose IDs filter',
    '  --mode <manifest|api>      Generation mode (default: manifest)',
    '  --out-dir, --out <dir>     Output artifacts directory',
    '  --anchor <path>            Explicit guard anchor PNG',
    '  --model <name>             Image model (default: gemini-nano-banana-3)',
    '  --api-backend <backend>    auto|interactions|generate_content|openai',
    '  --openai-model <name>      OpenAI fallback/direct model',
    '  --openai-background <mode> transparent|opaque|auto',
    '  --openai-quality <q>       low|medium|high|xhigh|max|auto',
    '  --no-openai-fallback       Disable Gemini 402 -> OpenAI fallback',
    '  --concurrency <n>          Max concurrent API calls in runner (default: 1)',
    '  --load-env                 Opt-in load .env from repo root',
    '  --env-file <path>          Opt-in load specific .env file (fails if missing)',
    '  --aspect-ratio <ratio>     Aspect ratio (default: 1:1)',
    '  --templates-dir <dir>      Templates directory',
    '  --art-dir <dir>            Target art/<fighter> directory',
    '  --bg-mode <mode>           Background matting mode forwarded to --apply',
    '  --volume-tolerance <frac>  Standing volume tolerance forwarded to --apply',
    '  --preserve-anchors         Preserve existing anchors during --apply',
    '  --apply                    Register generated raw PNGs into art/<fighter>',
    '  --overwrite                Overwrite existing raw PNGs during API run',
    '  -h, --help                 Show this help message'
  ].join('\n'));
}

function parseCli(argv) {
  const args = argv.slice(2);
  const opts = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--fighter') { opts.fighter = requireArg(args, i, a); i++; }
    else if (a === '--model-sheet') { opts.modelSheet = JSON.parse(fs.readFileSync(requireArg(args, i, a), 'utf8')); i++; }
    else if (a === '--archetype') { opts.archetype = requireArg(args, i, a); i++; }
    else if (a === '--moves') { opts.moves = requireArg(args, i, a); i++; }
    else if (a === '--poses') { opts.poses = requireArg(args, i, a); i++; }
    else if (a === '--mode') { opts.mode = requireArg(args, i, a); i++; }
    else if (a === '--out-dir' || a === '--out') { opts.outDir = requireArg(args, i, a); i++; }
    else if (a === '--anchor') { opts.anchor = requireArg(args, i, a); i++; }
    else if (a === '--model') { opts.model = requireArg(args, i, a); i++; }
    else if (a === '--api-backend') { opts.apiBackend = requireArg(args, i, a); i++; }
    else if (a === '--openai-model') { opts.openaiModel = requireArg(args, i, a); i++; }
    else if (a === '--openai-background') { opts.openaiBackground = requireArg(args, i, a); i++; }
    else if (a === '--openai-quality') { opts.openaiQuality = requireArg(args, i, a); i++; }
    else if (a === '--no-openai-fallback') opts.noOpenaiFallback = true;
    else if (a === '--concurrency') { opts.concurrency = Number(requireArg(args, i, a)); i++; }
    else if (a === '--load-env') opts.loadEnv = true;
    else if (a === '--env-file') { opts.envFile = requireArg(args, i, a); i++; }
    else if (a === '--aspect-ratio') { opts.aspectRatio = requireArg(args, i, a); i++; }
    else if (a === '--templates-dir') { opts.templatesDir = requireArg(args, i, a); i++; }
    else if (a === '--art-dir') { opts.artDir = requireArg(args, i, a); i++; }
    else if (a === '--bg-mode') { opts.bgMode = requireArg(args, i, a); i++; }
    else if (a === '--volume-tolerance') { opts.volumeTolerance = Number(requireArg(args, i, a)); i++; }
    else if (a === '--preserve-anchors') opts.preserveAnchors = true;
    else if (a === '--apply') opts.apply = true;
    else if (a === '--overwrite') opts.overwrite = true;
    else if (a.startsWith('--')) throw Error(`Unknown option: ${a}`);
    else if (!opts.fighter) opts.fighter = a;
    else throw Error(`Unexpected positional argument: ${a}`);
  }
  return opts;
}

if (require.main === module) {
  try {
    const opts = parseCli(process.argv);
    if (opts.help) {
      printHelp();
      process.exit(0);
    }
    const res = genFighter(opts);
    console.log(`GEN-FIGHTER (${res.manifest.mode}): ${res.manifest.fighter} [${res.manifest.archetype}] -> ${res.jobsCount} jobs -> ${res.manifestPath}`);
  } catch (err) {
    console.error('GEN-FIGHTER ERROR: ' + err.message);
    process.exit(1);
  }
}

module.exports = {
  MODEL_SHEETS,
  CORE_MOVES,
  resolveModelSheets,
  resolveArchetype,
  resolveGuardAnchor,
  buildPrompt,
  genFighter,
  parseCli
};
