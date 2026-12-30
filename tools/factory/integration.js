const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { compileController } = require('./controller.js');
const { SLOTS, createCombat } = require('./integration-combat.js');

function replaceOnce(source, anchor, replacement, file) {
  const start = source.indexOf(anchor);
  if (start < 0 || source.indexOf(anchor, start + anchor.length) >= 0) {
    throw new Error(`Candidate integration expected a single ${file} anchor: ${anchor.split('\n')[0]}`);
  }
  return source.slice(0, start) + replacement + source.slice(start + anchor.length);
}

function patches(file, source, edits) {
  return edits.reduce((code, [anchor, replacement]) => replaceOnce(code, anchor, replacement, file), source);
}

function appendBefore(anchor, addition) {
  return [anchor, addition + anchor];
}

function objectEntries(value) {
  return JSON.stringify(value, null, 2).split('\n').slice(1, -1).join('\n');
}

function simEdits(combat) {
  const edits = [
    appendBefore("  ];\n\n  // ---------- moves ----------", `    ${JSON.stringify(combat.fighter)},\n`),
    appendBefore('  // ---------- projectiles ----------', `  Object.assign(M, ${JSON.stringify(combat.moves, null, 2)});\n\n`),
  ];
  if (Object.keys(combat.projectiles).length) edits.push(
    appendBefore('  };\n  function addProj', `${objectEntries(combat.projectiles)},\n`)
  );
  return edits;
}

function mainEdits(id, presentation) {
  const key = JSON.stringify(id);
  const trainingHash = JSON.stringify(`TRAINING-${id.toUpperCase()}`);
  return [
    ['TITLE_HELP[titleSel];', 'TITLE_HELP[titleSel + (titleSel > 0 ? 1 : 0)];'],
    ["return ['VS CPU', 'ONLINE', 'HOW TO PLAY',", "return ['VS CPU', 'HOW TO PLAY',"],
    [
      "    else if (i === 1) { mode = 'online'; net.state = 'menu'; onlineSel = 0; go('online'); }\n    else if (i === 2) go('help');\n    else if (i === 4) { mode = 'practice'; sparring = false; openSelect(); }",
      "    else if (i === 1) go('help');\n    else if (i === 3) { mode = 'practice'; sparring = false; openSelect(); }",
    ],
    ["&& titleSel === 3) titlePick(3);", '&& titleSel === 2) titlePick(2);'],
    appendBefore('  };\n  const signatureHelp = {', `    [${key}]: ${JSON.stringify(presentation.signatureTip)},\n`),
    appendBefore('  };\n  function moveRows(mv)', `    [${key}]: ${JSON.stringify(presentation.signatureHelp)},\n`),
    ['  function openSelect() {', '  function openSelect(initial) {'],
    appendBefore("    go('select'); AU().music('menu');", `    if (initial) sel.cur = initial;
    if (!FF.cels.get('lineup').ready) prepareArt(['lineup']);
`),
    ['  const portraitOffset = {\n', `  const portraitOffset = {\n    [${key}]: ${JSON.stringify(presentation.portraitOffset)},\n`],
    [
      '  const TILE = { x0: 430, y0: 114, w: 96, h: 96, gap: 12, cols: 4 };',
      `  const tileColumns = Math.max(4, Math.ceil((CH.length + 1) / 4));
  const tileGap = 12;
  const tileWidth = Math.min(96, Math.floor((500 - tileGap * (tileColumns - 1)) / tileColumns));
  const TILE = {
    x0: (W - tileWidth * tileColumns - tileGap * (tileColumns - 1)) / 2,
    y0: 114, w: tileWidth, h: 96, gap: tileGap, cols: tileColumns,
  };`,
    ],
    [
      '    const pick = function (i) { if (i === 0) paused = false; else toTitle(); };',
      `    const pick = function (i) {
      if (i === 0) paused = false;
      else if (training && i === 1) openSelect(S.f.map(f => f.ch));
      else toTitle();
    };`,
    ],
    [
      "if (n.a === 'up' || n.a === 'down') { pauseSel = 1 - pauseSel; AU().sfx('select'); }",
      "if (n.a === 'up' || n.a === 'down') { const count = training ? 3 : 2; pauseSel = (pauseSel + (n.a === 'up' ? count - 1 : 1)) % count; AU().sfx('select'); }",
    ],
    [
      "      menuList([online() ? 'KEEP FIGHTING' : 'RESUME', 'QUIT TO MENU'], 640, 264, 68, pauseSel, 40, pick, function (i) { pauseSel = i; }, 600);",
      `      const pauseItems = training ? ['RESUME', 'CHANGE FIGHTERS', 'QUIT TO MENU'] : ['RESUME', 'QUIT TO MENU'];
      menuList(pauseItems, 640, training ? 228 : 264, training ? 51 : 68, pauseSel, 40, pick, function (i) { pauseSel = i; }, 600);`,
    ],
    [
      "    await prepareArt([h === 'BEAN-STREET' ? 'rex' : 'lineup', 'impact']);\n    if (h === 'BEAN-STREET') train();\n    else {\n      if (/^[0-9]{6}$/.test(h) && FF.net && FF.net.available && FF.net.available()) { mode = 'online'; go('online'); openJoin(h); }\n      AU().music('menu');\n    }",
      `    const candidate = h === ${trainingHash} ? CH.findIndex(f => f.id === ${key}) : -1;
    const trainingArt = candidate >= 0 ? [CH[candidate].id, 'rex'] : h === 'BEAN-STREET' ? ['rex'] : ['lineup'];
    await prepareArt([...trainingArt, 'impact']);
    if (candidate >= 0) train(candidate, 0);
    else if (h === 'BEAN-STREET') train();
    else AU().music('menu');`,
    ],
  ];
}

const BUILD_EDITS = [
  ["const esc = (s) => s.replace(/<\\/script/gi, '<\\\\/script');\n", ''],
  ["'audio.js', 'net.js', 'touch.js'", "'audio.js', 'touch.js'"],
  [
    "    if (kind === 'standalone') {\n      const peer = read(path.join(root, 'vendor', 'peerjs.min.js'));\n      if (peer) yield { html: '<script>/* PeerJS (MIT) */\\n' + esc(peer) + '\\n</script>\\n' };\n      else warn('! vendor/peerjs.min.js missing — standalone build has no online play');\n    }\n",
    '',
  ],
  ["    for (const f of order) {\n      const file = kind === 'artifact' && f === 'net.js' ? 'net-room.js' : f;", '    for (const file of order) {'],
];

function readAuthored(controllerDir, filename) {
  const file = path.join(controllerDir, filename);
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > 1024 * 1024) throw Error(`Candidate requires a local ${filename} of at most 1 MB`);
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw Error(`Invalid JSON in ${file}: ${error.message}`, { cause: error });
  }
}

function readGame(game, file) {
  const local = path.join(game, file);
  if (!fs.lstatSync(local).isFile()) throw new Error(`Candidate integration requires a local ${file} file`);
  return fs.readFileSync(local, 'utf8');
}

function readSim(source) {
  const context = vm.createContext({}, { codeGeneration: { strings: false, wasm: false } });
  vm.runInContext(source, context, { filename: 'src/sim.js', timeout: 5000 });
  return context.FF.sim;
}

function writeOverlay(root, file, contents) {
  const dest = path.join(root, file);
  const temporary = fs.mkdtempSync(path.join(path.dirname(dest), '.candidate-'));
  try {
    const draft = path.join(temporary, path.basename(file));
    fs.writeFileSync(draft, contents);
    fs.renameSync(draft, dest);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

function integrateFighter({ repoRoot, gameRoot, brief, controllerDir }) {
  const repo = fs.realpathSync(repoRoot);
  const game = fs.realpathSync(gameRoot);
  if (game === repo || fs.realpathSync(path.join(game, 'src')) !== path.join(game, 'src')) {
    throw new Error('Candidate integration requires a private game copy with a local src directory');
  }
  const id = brief?.id;
  if (typeof id !== 'string' || !/^[a-z][a-z0-9]{0,31}$/.test(id)) throw new Error('Invalid fighter ID');
  if (!controllerDir) throw new Error('Candidate integration requires a directory with controller.json and combat.json');
  const adapterFile = `src/${id}.js`;
  if (fs.lstatSync(path.join(game, adapterFile), { throwIfNoEntry: false })) {
    throw new Error(`Candidate fighter controller already exists: ${adapterFile}`);
  }
  const simSource = readGame(game, 'src/sim.js');
  const baseline = readSim(simSource);
  if (baseline.CH.some(fighter => fighter.id === id) || Object.hasOwn(baseline.PK, id) ||
      SLOTS.some(slot => Object.hasOwn(baseline.M, `${id}_${slot}`))) {
    throw Error(`Candidate fighter ${id} conflicts with the existing game`);
  }
  const combat = createCombat(brief, readAuthored(controllerDir, 'combat.json'), baseline.PK);
  const design = readAuthored(controllerDir, 'controller.json');
  const controller = compileController(design, combat);
  const presentation = {
    portraitOffset: [0, 180],
    signatureTip: brief.gameplay.specials.sb.description,
    signatureHelp: brief.gameplay.specials.sb.description,
    ...combat.presentation,
  };
  const editsByFile = {
    'src/main.js': mainEdits(id, presentation),
    'src/emissions.js': [
      ['FF.emissions = { projectiles, behind, foreground };', 'FF.emissions = { projectiles, behind, foreground, flying, streams, rearView };'],
    ],
    'build.js': BUILD_EDITS,
  };
  const files = new Map([
    ['src/sim.js', patches('src/sim.js', simSource, simEdits(combat))],
    [adapterFile, controller],
    ['src/page.html', readGame(game, 'src/page.html').replace(/<meta name="claude:search" content="[^"]*">/,
      '<meta name="claude:search" content="Fart Fighters arcade fighting game preview. Practice on Bean Street or fight the computer.">')],
  ]);
  for (const [file, edits] of Object.entries(editsByFile)) {
    files.set(file, patches(file, readGame(game, file), edits));
  }
  for (const [file, contents] of files) {
    if (file.endsWith('.js')) new vm.Script(contents, { filename: file });
  }
  const { CH, M, PK } = readSim(files.get('src/sim.js'));
  const index = CH.findIndex(fighter => fighter.id === id);
  if (index !== CH.length - 1 || SLOTS.some(slot => !Object.hasOwn(M, CH[index].mv[slot]))) {
    throw new Error(`Candidate fighter ${id} is missing or conflicts with the existing roster`);
  }
  if (Object.keys(combat.projectiles).some(kind => !Object.hasOwn(PK, kind))) {
    throw new Error(`Candidate projectile registration failed for ${id}`);
  }
  for (const [file, content] of files) writeOverlay(game, file, content);
  return { id, index, moveIds: combat.fighter.mv, trainingHash: `#training-${id}`, files: [...files.keys()] };
}

module.exports = { integrateFighter };
