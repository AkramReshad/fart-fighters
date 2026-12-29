// Bundles src/* into two single-file builds:
//   index.html and dist/fart-fighters.html — identical standalone builds with online play
//   dist/artifact.html        — claude.ai Artifact page (no doctype/head; no WebRTC there, so no PeerJS;
//                               online play goes through the artifact's live room instead: src/net-room.js)
const fs = require('fs'), path = require('path'), vm = require('node:vm');
const { embed, publishHosted, renderScriptBlock } = require('./tools/fighter-atlas.js');
const read = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null);
const esc = (s) => s.replace(/<\/script/gi, '<\\/script');

const header = '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">\n<meta name="mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">\n<meta name="apple-mobile-web-app-title" content="Fart Fighters">\n<meta name="theme-color" content="#0b0810">\n</head>\n<body>\n';
const footer = '</body>\n</html>\n';

function createBundle(root, { warn = console.warn } = {}) {
  const src = file => path.join(root, 'src', file);
  const sim = fs.readFileSync(src('sim.js'), 'utf8');
  const runtime = {};
  vm.runInNewContext(sim, runtime, { filename: src('sim.js') });
  const roster = runtime.FF.sim.CH.map(c => c.id);
  const renderers = new Map([['sim.js', sim]]);
  for (const file of ['cels.js', 'emissions.js', 'stance.js', ...roster.map(id => id + '.js')]) {
    const code = read(src(file));
    if (code === null) throw Error('Missing fighter renderer src/' + file);
    renderers.set(file, code);
  }

  const page = read(src('page.html'));
  const atlasIds = [...roster, 'impact', 'lineup'];
  const atlasScripts = output => new Map(atlasIds.map(id => [
    id + '-frames.js', embed(src(''), id, output, { strictLineup: true })
  ]));
  const embedded = atlasScripts();
  const order = ['sim.js', 'cpu.js', 'cels.js', 'emissions.js', 'stance.js', 'lineup-frames.js', 'impact-frames.js',
    ...roster.flatMap(id => [id + '-frames.js', id + '-meta.js', id + '.js']),
    'anim.js', 'font.js', 'fx.js', 'stages.js', 'audio.js', 'net.js', 'touch.js', 'main.js'];

  function* blocks(kind, atlases = embedded) {
    if (kind === 'standalone') yield { html: header };
    yield { file: 'page.html', html: String(page) };
    yield { html: '<script>window.FF = window.FF || {}; FF.BUILD = ' + JSON.stringify(kind) + ';</script>\n' };
    if (kind === 'standalone') {
      const peer = read(path.join(root, 'vendor', 'peerjs.min.js'));
      if (peer) yield { html: '<script>/* PeerJS (MIT) */\n' + esc(peer) + '\n</script>\n' };
      else warn('! vendor/peerjs.min.js missing — standalone build has no online play');
    }
    for (const f of order) {
      const file = kind === 'artifact' && f === 'net.js' ? 'net-room.js' : f;
      const code = atlases.get(file) ?? renderers.get(file) ?? read(src(file));
      if (code === null) {
        if (!file.endsWith('-meta.js')) warn('! missing src/' + file + ' (' + kind + ')');
        continue;
      }
      yield { file, code, html: renderScriptBlock(file, code, roster) };
    }
    if (kind === 'standalone') yield { html: footer };
  }

  return { roster, atlasIds, blocks, atlasScripts };
}

function publishBundle(destination, html) {
  // An open reader keeps its complete page while a new reader gets the replacement.
  const work = fs.mkdtempSync(path.join(path.dirname(destination), '.bundle-'));
  const staged = path.join(work, path.basename(destination));
  try {
    fs.writeFileSync(staged, html);
    const existing = fs.statSync(destination, { throwIfNoEntry: false });
    if (existing?.isFile()) fs.chmodSync(staged, existing.mode & 0o777);
    fs.renameSync(staged, destination);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (require.main === module) {
  const root = __dirname;
  const { atlasIds, blocks, atlasScripts } = createBundle(root);
  const render = (kind, atlases) => Array.from(blocks(kind, atlases), block => block.html).join('');
  const dist = path.join(root, 'dist');
  fs.mkdirSync(dist, { recursive: true });
  const art = render('artifact');
  const standalone = render('standalone');
  publishBundle(path.join(dist, 'artifact.html'), art);
  publishBundle(path.join(dist, 'fart-fighters.html'), standalone);
  publishBundle(path.join(root, 'index.html'), standalone);
  console.log('artifact.html', (art.length / 1024).toFixed(0) + 'KB', '| fart-fighters.html', (standalone.length / 1024).toFixed(0) + 'KB');

  // A Vercel deploy has a same-origin credential endpoint. GitHub Pages and
  // downloaded copies must never depend on a serverless route that isn't there.
  if (process.argv.includes('--vercel')) {
    publishHosted(path.join(root, 'public'), atlasIds, work => {
      const hosted = render('standalone', atlasScripts(work));
      return hosted.replace('FF.BUILD = "standalone";', 'FF.BUILD = "standalone"; FF.hostedArt = true; FF.turnEndpoint = "/api/turn";');
    });
  }
}

module.exports = { createBundle };
