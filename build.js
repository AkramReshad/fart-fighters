// Bundles src/* into two single-file builds:
//   index.html and dist/fart-fighters.html — identical standalone builds with online play
//   dist/artifact.html        — claude.ai Artifact page (no doctype/head; no WebRTC there, so no PeerJS;
//                               online play goes through the artifact's live room instead: src/net-room.js)
const fs = require('fs'), path = require('path');
const root = __dirname, src = (f) => path.join(root, 'src', f);
const read = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null);
const page = read(src('page.html'));
const drawn = ['rex', 'gas', 'vip', 'kir', 'tit'];
const { embed } = require('./tools/fighter-atlas.js');
const atlases = new Map([...drawn, 'impact'].map(id => [id + '-frames.js', embed(src(''), id)]));
const order = ['sim.js', 'cpu.js', 'cels.js', 'impact-frames.js', ...drawn.flatMap(id => [id + '-frames.js', id + '.js']),
  'anim.js', 'font.js', 'fx.js', 'stages.js', 'audio.js', 'net.js', 'touch.js', 'main.js'];
const esc = (s) => s.replace(/<\/script/gi, '<\\/script');

function scripts(kind) {
  let out = '<script>window.FF = window.FF || {}; FF.BUILD = ' + JSON.stringify(kind) + ';</script>\n';
  if (kind === 'standalone') {
    const peer = read(path.join(root, 'vendor', 'peerjs.min.js'));
    if (peer) out += '<script>/* PeerJS (MIT) */\n' + esc(peer) + '\n</script>\n';
    else console.warn('! vendor/peerjs.min.js missing — standalone build has no online play');
  }
  for (const f of order) {
    const file = kind === 'artifact' && f === 'net.js' ? 'net-room.js' : f;
    const code = atlases.get(file) ?? read(src(file));
    if (code === null && (file === 'cels.js' || drawn.some(id => file === id + '.js'))) {
      throw Error('Missing fighter renderer src/' + file);
    }
    if (code === null) { console.warn('! missing src/' + file + ' (' + kind + ')'); continue; }
    out += '<script>\n' + esc(code) + '\n</script>\n';
  }
  return out;
}

fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
const art = page + scripts('artifact');
fs.writeFileSync(path.join(root, 'dist', 'artifact.html'), art);
const standalone = '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">\n<meta name="mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">\n<meta name="apple-mobile-web-app-title" content="Fart Fighters">\n<meta name="theme-color" content="#0b0810">\n</head>\n<body>\n' + page + scripts('standalone') + '</body>\n</html>\n';
fs.writeFileSync(path.join(root, 'dist', 'fart-fighters.html'), standalone);
fs.writeFileSync(path.join(root, 'index.html'), standalone);
console.log('artifact.html', (art.length / 1024).toFixed(0) + 'KB', '| fart-fighters.html', (standalone.length / 1024).toFixed(0) + 'KB');

// A Vercel deploy has a same-origin credential endpoint. GitHub Pages and
// downloaded copies must never depend on a serverless route that isn't there.
if (process.argv.includes('--vercel')) {
  fs.mkdirSync(path.join(root, 'public'), { recursive: true });
  fs.writeFileSync(path.join(root, 'public/index.html'), standalone.replace('FF.BUILD = "standalone";', 'FF.BUILD = "standalone"; FF.turnEndpoint = "/api/turn";'));
}
