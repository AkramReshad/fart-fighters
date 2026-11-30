// End-to-end: two browser pages find each other with a room code (BroadcastChannel transport), pick fighters, and fight in lockstep.
const { chromium } = require('playwright'); const http = require('http'), fs = require('fs'), path = require('path');
(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../dist/fart-fighters.html'));
  const srv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end(html); }); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + srv.address().port + '/?net=bc';
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'] });
  const cx = await b.newContext({ viewport: { width: 1280, height: 760 } });
  const A = await cx.newPage(), B = await cx.newPage(); const errs = [];
  for (const [n, p] of [['A', A], ['B', B]]) { p.on('pageerror', (e) => errs.push(n + ' ' + e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(n + ' console ' + m.text()); }); }
  await A.goto(url); await B.goto(url); await A.waitForTimeout(500);
  const key = async (p, k) => { await p.keyboard.press(k); await p.waitForTimeout(120); };
  // A: ONLINE -> CREATE
  await key(A, 'KeyS'); await key(A, 'KeyS'); await key(A, 'Enter'); await key(A, 'Enter');
  await A.waitForFunction(() => FF.game.net.state === 'hosting', null, { timeout: 8000 });
  const code = await A.evaluate(() => FF.game.net.code); console.log('room code', code);
  await A.screenshot({ path: path.resolve(__dirname, 'shots/o_host.png') });
  // B: ONLINE -> JOIN -> type code
  await key(B, 'KeyS'); await key(B, 'KeyS'); await key(B, 'Enter'); await key(B, 'KeyS'); await key(B, 'Enter');
  for (const ch of code) await key(B, 'Key' + ch).catch(() => key(B, 'Digit' + ch));
  await B.screenshot({ path: path.resolve(__dirname, 'shots/o_join.png') });
  await key(B, 'Enter');
  await A.waitForFunction(() => FF.game.screen === 'select', null, { timeout: 10000 });
  await B.waitForFunction(() => FF.game.screen === 'select', null, { timeout: 10000 });
  await A.waitForTimeout(1200);
  await key(A, 'KeyF'); await key(B, 'KeyD'); await key(B, 'KeyD'); await key(B, 'KeyF');
  await B.screenshot({ path: path.resolve(__dirname, 'shots/o_select.png') });
  await A.waitForFunction(() => FF.game.screen === 'fight', null, { timeout: 10000 });
  await B.waitForFunction(() => FF.game.screen === 'fight', null, { timeout: 10000 });
  console.log('delay', await A.evaluate(() => FF.game.net.delay), await B.evaluate(() => FF.game.net.delay), 'rtt', await A.evaluate(() => Math.round(FF.game.net.rtt)));
  await A.waitForTimeout(2500);
  for (const [n, p, i] of [['A', A, 0], ['B', B, 1]]) {
    await p.evaluate(() => FF.game.keys.add('KeyF')); await p.waitForTimeout(120);
    console.log(n, 'punch ->', await p.evaluate((i) => { const S = FF.game.S, f = S.f[i]; return [S.phase, f.st, f.mv, f.in, f.bt, [...FF.game.keys].join('+')].join(' '); }, i));
    await p.evaluate(() => FF.game.keys.delete('KeyF')); await p.waitForTimeout(300);
  }
  // mash
  const mash = (p, seed) => p.evaluate((seed) => { let s = seed; const codes = ['KeyA', 'KeyD', 'KeyW', 'KeyS', 'KeyF', 'KeyG', 'KeyH', 'KeyT']; window.__m = setInterval(() => { s = (s * 1103515245 + 12345) & 0x7fffffff; const c = codes[s % codes.length]; if ((s >> 8) % 2) FF.game.keys.add(c); else FF.game.keys.delete(c); }, 45); }, seed);
  await mash(A, 11); await mash(B, 97);
  await A.waitForTimeout(9000);
  await A.screenshot({ path: path.resolve(__dirname, 'shots/o_fightA.png') }); await B.screenshot({ path: path.resolve(__dirname, 'shots/o_fightB.png') });
  await A.waitForTimeout(9000);
  const st = (p) => p.evaluate(() => { const n = FF.game.net, S = FF.game.S; return { screen: FF.game.screen, frame: S && S.frame, ls: n.ls && { frame: n.ls.frame, desyncs: n.ls.desyncs, syncs: n.ls.syncs, stalled: n.ls.stalled, rtt: Math.round(n.ls.rtt) }, hp: S && S.f.map((f) => Math.round(f.hp)), wins: S && S.wins, round: S && S.round }; });
  const sa = await st(A), sb = await st(B);
  console.log('A', JSON.stringify(sa)); console.log('B', JSON.stringify(sb));
  const ok = sa.ls && sb.ls && sa.ls.desyncs === 0 && sb.ls.desyncs === 0 && sa.ls.frame > 600 && Math.abs(sa.ls.frame - sb.ls.frame) < 30 && !errs.length;
  console.log(errs.length ? errs.join('\n') : 'no page errors'); console.log(ok ? 'ONLINE E2E OK' : 'ONLINE E2E FAILED');
  await b.close(); srv.close(); process.exit(ok ? 0 : 1);
})();
