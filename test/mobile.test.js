// Touch controls on phones/tablets: taps through every screen using touch only, proves true multi-touch fight input,
// the pause button, room-code entry on the on-screen keypad (and a full touch-only online pairing), and that desktop
// keyboard play is untouched. Screenshots go to test/shots-mobile/.   Run: node build.js && node test/mobile.test.js
const { chromium, devices } = require('playwright'); const http = require('http'), fs = require('fs'), path = require('path');
const SHOTS = path.resolve(__dirname, 'shots-mobile'); fs.mkdirSync(SHOTS, { recursive: true });
const B = { L: 1, R: 2, U: 4, D: 8, P: 16, K: 32, S: 64, X: 128 };
let fails = 0;
const check = (ok, msg) => { console.log((ok ? '  ok   ' : '  FAIL ') + msg); if (!ok) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../dist/fart-fighters.html'));
  const srv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end(html); }); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const URL = 'http://127.0.0.1:' + srv.address().port + '/?net=bc';
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'] });
  const errs = [];
  async function open(ctx, name) {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(name + ' ' + e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(name + ' console ' + m.text()); });
    await p.goto(URL); await p.waitForTimeout(500);
    p.cdp = await ctx.newCDPSession(p);
    return p;
  }
  // game units (1280x720) -> page coords
  const at = (p, x, y) => p.evaluate(([x, y]) => { const r = document.getElementById('game').getBoundingClientRect(), v = FF.game.view; return { x: r.left + (x - v.x0) / v.w * r.width, y: r.top + y / 720 * r.height }; }, [x, y]);
  const tapGame = async (p, x, y) => { const c = await at(p, x, y); await p.touchscreen.tap(c.x, c.y); await p.waitForTimeout(150); };
  const box = async (p, sel) => { const b = await p.locator(sel).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  const tapEl = async (p, sel) => { const c = await box(p, sel); await p.touchscreen.tap(c.x, c.y); await p.waitForTimeout(120); };
  const touches = (p, type, pts) => p.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((t) => ({ x: t.x, y: t.y, id: t.id, radiusX: 8, radiusY: 8, force: 1 })) });
  const st = (p) => p.evaluate(() => ({ screen: FF.game.screen, paused: FF.game.paused, net: FF.game.net.state, typed: FF.game.net.typed, phase: FF.game.S && FF.game.S.phase }));
  const shot = (p, n) => p.screenshot({ path: path.join(SHOTS, n + '.png') });
  // every visible control must be inside the viewport. Held upright nothing may overlap the game; held sideways the
  // controls float over the game but must stay off the health bars, the timer and the fart-o-meters.
  async function geometry(p, tag) {
    const g = await p.evaluate(() => {
      const vw = innerWidth, vh = innerHeight, c = document.getElementById('game').getBoundingClientRect(), out = [], over = [], hud = [];
      const v = FF.game.view, gx = (x) => c.left + (x - v.x0) / v.w * c.width;
      const L = (x0, y0, x1, y1) => ({ left: gx(x0), top: c.top + y0 / 720 * c.height, right: gx(x1), bottom: c.top + y1 / 720 * c.height });
      const HUD = [L(90, 33, 570, 69), L(710, 33, 1190, 69), L(592, 27, 688, 93), L(90, 672, 402, 699), L(878, 672, 1190, 699)];
      const hit = (r, q) => r.left < q.right && r.right > q.left && r.top < q.bottom && r.bottom > q.top;
      for (const el of document.querySelectorAll('#tc-dpad, #tc-btns, #tc-pause, #tc-full, #tc-hint, #tc-keys')) {
        const r = el.getBoundingClientRect(); if (!r.width || getComputedStyle(el).display === 'none') continue;
        if (r.left < 0 || r.top < 0 || r.right > vw + 0.5 || r.bottom > vh + 0.5) out.push(el.id);
        if (el.id !== 'tc-keys' && hit(r, c)) over.push(el.id);
        if (el.id !== 'tc-keys' && HUD.some((q) => hit(r, q))) hud.push(el.id);
      }
      return { out, over, hud, floating: FF.touch.rects.over, game: [Math.round(c.width), Math.round(c.height)], vw, vh };
    });
    check(!g.out.length, tag + ': controls inside the ' + g.vw + 'x' + g.vh + ' viewport ' + (g.out.length ? g.out.join(',') : ''));
    if (g.floating) check(!g.hud.length, tag + ': floating controls stay off the health bars, timer and meters (game ' + g.game.join('x') + ') ' + g.hud.join(','));
    else check(!g.over.length, tag + ': no control covers the game (band below, game ' + g.game.join('x') + ') ' + g.over.join(','));
  }

  // ---------- a full touch-only CPU run on one device ----------
  async function cpuRun(dev, tag) {
    console.log('\n[' + tag + ']');
    const ctx = await browser.newContext({ ...dev }); const p = await open(ctx, tag);
    check(await p.evaluate(() => FF.touch.on && getComputedStyle(document.getElementById('tc')).display !== 'none'), 'touch controls shown on a touch device');
    await geometry(p, tag);
    await shot(p, tag + '_title');
    // title -> VS CPU
    await tapGame(p, 640, 420);
    check((await st(p)).screen === 'select', 'tap VS CPU opens character select');
    await shot(p, tag + '_select');
    // lock in fighter 0, then BACK un-locks it (no other tap target for that), then fighter 1, then CPU opponent 2
    const tile = (i) => [453 + (i % 3) * 129 + 58, 114 + Math.floor(i / 3) * 129 + 58];
    await tapGame(p, ...tile(0));
    check(await p.locator('#tc-pause').isVisible(), 'BACK button visible on select');
    await tapEl(p, '#tc-pause');
    await tapGame(p, ...tile(1));
    await shot(p, tag + '_select_opponent');
    await tapGame(p, ...tile(2));
    await p.waitForFunction(() => FF.game.screen === 'vs', null, { timeout: 3000 });
    check(await p.evaluate(() => FF.game.S.f[0].ch === 1 && FF.game.S.f[1].ch === 2), 'BACK undid the first pick; picked fighter 1 vs CPU fighter 2 by tapping');
    await p.waitForFunction(() => FF.game.screen === 'fight' && FF.game.S.phase === 'fight', null, { timeout: 12000 });
    await geometry(p, tag + ' fight');
    // multi-touch: hold down-back on the D-pad and press PUNCH with another finger
    const R = await p.evaluate(() => FF.touch.rects), c = R.dc, btn = (k) => R.btn.find((b) => b.k === k);
    const dl = { id: 1, x: c.x - c.r * 0.6, y: c.y + c.r * 0.6 }, pu = { id: 2, ...btn('P') };
    await touches(p, 'touchStart', [dl]); await sleep(60);
    await touches(p, 'touchStart', [dl, pu]); await sleep(40);
    const both = await p.evaluate(() => [FF.touch.peek(), FF.game.S.f[0].in]);
    check(both[0] === (B.D | B.L | B.P), 'held down+left and PUNCH together -> bits ' + both[0] + ' (want ' + (B.D | B.L | B.P) + ')');
    check((both[1] & (B.D | B.L)) === (B.D | B.L), 'the fight sim received down+left this tick (f.in=' + both[1] + ')');
    await shot(p, tag + '_fight_pressed');
    // slide the D-pad thumb to the right and the button thumb onto KICK without lifting
    const rr = { id: 1, x: c.x + c.r * 0.7, y: c.y }, kk = { id: 2, ...btn('K') };
    await touches(p, 'touchMove', [rr, kk]); await sleep(40);
    const slid = await p.evaluate(() => [FF.touch.peek(), FF.game.S.f[0].in]);
    check(slid[0] === (B.R | B.K), 'slide: D-pad -> right, PUNCH -> KICK gives bits ' + slid[0] + ' (want ' + (B.R | B.K) + ')');
    check((slid[1] & B.R) && !(slid[1] & B.L), 'the fight sim now sees right, not left (f.in=' + slid[1] + ')');
    const ur = { id: 1, x: c.x + c.r * 0.6, y: c.y - c.r * 0.6 };
    await touches(p, 'touchMove', [ur, kk]); await sleep(30);
    check(await p.evaluate(() => FF.touch.peek()) === (B.U | B.R | B.K), 'up+forward diagonal works');
    await touches(p, 'touchEnd', [kk]); await sleep(30); // CDP touchEnd lifts the points it lists
    check(await p.evaluate(() => FF.touch.peek()) === (B.U | B.R), 'lifting the button finger keeps the direction held');
    await touches(p, 'touchEnd', []); await sleep(40);
    check(await p.evaluate(() => [FF.touch.peek(), FF.game.S.f[0].in].join()) === '0,0', 'lifting everything clears the input');
    // super meter is mirrored on the SUPER button
    await p.evaluate(() => { FF.game.S.f[0].mt = 100; }); await p.waitForTimeout(150);
    check(await p.evaluate(() => document.querySelector('.tc-btn[data-b=X]').classList.contains('ready')), 'SUPER button lights up when the meter is full');
    await shot(p, tag + '_fight');
    // pause button
    await tapEl(p, '#tc-pause');
    check((await st(p)).paused === true, 'PAUSE button pauses');
    await shot(p, tag + '_pause');
    await tapEl(p, '#tc-pause');
    check((await st(p)).paused === false, 'PAUSE button again resumes');
    await tapEl(p, '#tc-pause');
    await tapGame(p, 640, 312); // QUIT TO MENU
    check((await st(p)).screen === 'title', 'tap QUIT TO MENU in the pause menu');
    // title -> ONLINE (index 1 or 2 depending on whether the 2-player item still exists)
    await tapGame(p, 640, 471);
    if ((await st(p)).screen !== 'online') { await tapEl(p, '#tc-pause'); await tapGame(p, 640, 522); }
    check((await st(p)).screen === 'online', 'tap ONLINE');
    await shot(p, tag + '_online');
    await tapGame(p, 640, 351); // JOIN A ROOM
    check((await st(p)).net === 'join', 'tap JOIN A ROOM opens the code screen');
    check(await p.locator('#tc-keys').isVisible() && !(await p.locator('#tc-dpad').isVisible()), 'keypad replaces the fight controls');
    await geometry(p, tag + ' join');
    for (const k of ['Q', 'Z', '7', 'DEL', 'X', 'M']) await tapEl(p, '.tc-key[data-k="' + k + '"]');
    check((await st(p)).typed === 'QZXM', 'code typed on the keypad (with a DEL): ' + (await st(p)).typed);
    await shot(p, tag + '_join');
    await tapEl(p, '#tc-pause');
    check((await st(p)).net === 'menu', 'BACK leaves the code screen');
    await ctx.close();
  }

  await cpuRun(devices['iPhone 13 landscape'], 'iphone_land');
  await cpuRun(devices['iPhone 13'], 'iphone_port');
  const android = { viewport: { width: 800, height: 360 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, userAgent: devices['Pixel 7'].userAgent };
  await cpuRun(android, 'android_800x360');
  await cpuRun(devices['iPad Mini landscape'], 'ipad_land');

  // ---------- online, touch only: one phone creates a room, the other types the code on the keypad ----------
  console.log('\n[online, two phones]');
  {
    const ctx = await browser.newContext({ ...android }); const A = await open(ctx, 'A'), Bp = await open(ctx, 'B');
    for (const p of [A, Bp]) { await tapGame(p, 640, 471); if ((await st(p)).screen !== 'online') { await tapEl(p, '#tc-pause'); await tapGame(p, 640, 522); } }
    await tapGame(A, 640, 279); // CREATE A ROOM
    await A.waitForFunction(() => FF.game.net.state === 'hosting', null, { timeout: 8000 });
    const code = await A.evaluate(() => FF.game.net.code);
    await shot(A, 'online_host');
    await tapGame(Bp, 640, 351);
    for (const ch of code) await tapEl(Bp, '.tc-key[data-k="' + ch + '"]');
    await tapEl(Bp, '.tc-key[data-k="JOIN"]');
    await A.waitForFunction(() => FF.game.screen === 'select', null, { timeout: 10000 });
    await Bp.waitForFunction(() => FF.game.screen === 'select', null, { timeout: 10000 });
    check(true, 'room ' + code + ' joined by keypad; both phones on character select');
    await A.waitForTimeout(800);
    await tapGame(A, 453 + 58, 114 + 58); await tapGame(Bp, 453 + 129 * 2 + 58, 114 + 129 + 58);
    await A.waitForFunction(() => FF.game.screen === 'fight' && FF.game.S.phase === 'fight', null, { timeout: 15000 });
    await Bp.waitForFunction(() => FF.game.screen === 'fight' && FF.game.S.phase === 'fight', null, { timeout: 15000 });
    const R = await Bp.evaluate(() => FF.touch.rects);
    await touches(Bp, 'touchStart', [{ id: 1, x: R.dc.x, y: R.dc.y + R.dc.r * 0.7 }, { id: 2, ...R.btn[0] }]);
    await A.waitForFunction((b) => (FF.game.S.f[1].in & b) === b, B.D | B.P, { timeout: 3000 }).then(() => check(true, 'joiner\'s touch down+PUNCH reached the host through lockstep'), () => check(false, 'joiner\'s touch input reached the host'));
    await shot(Bp, 'online_fight_joiner');
    await touches(Bp, 'touchEnd', []);
    await ctx.close();
  }

  // ---------- desktop: no touch UI, keyboard unchanged ----------
  console.log('\n[desktop]');
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 760 } }); const p = await open(ctx, 'desk');
    check(await p.evaluate(() => !FF.touch.on && getComputedStyle(document.getElementById('tc')).display === 'none'), 'no touch controls on a desktop');
    await p.keyboard.press('Enter'); await p.waitForTimeout(150);
    check((await st(p)).screen === 'select', 'Enter on title still opens VS CPU select');
    await p.evaluate(() => { FF.game.startFight(0, 2, 0, 'cpu'); FF.game.skipVs(); });
    await p.waitForFunction(() => FF.game.screen === 'fight' && FF.game.S.phase === 'fight', null, { timeout: 8000 });
    await p.keyboard.down('KeyS'); await p.keyboard.down('KeyF'); await p.waitForTimeout(50);
    const inp = await p.evaluate(() => FF.game.S.f[0].in);
    check((inp & (B.D | B.P)) === (B.D | B.P), 'keyboard S+F still reach the fight (f.in=' + inp + ')');
    await p.keyboard.up('KeyS'); await p.keyboard.up('KeyF');
    await shot(p, 'desktop_fight');
    await ctx.close();
  }
  console.log('\n[touch-screen laptop]');
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true }); const p = await open(ctx, 'laptop');
    const onNow = () => p.evaluate(() => FF.touch.on);
    // Chromium's hasTouch emulation reports (pointer: coarse) + (hover: none), unlike a real touch laptop whose primary
    // pointer is fine; so model "someone was typing" first, then check the touch/keyboard hand-off both ways.
    const coarse = await p.evaluate(() => matchMedia('(hover: none) and (pointer: coarse)').matches);
    if (coarse) { await p.keyboard.press('KeyW'); await p.waitForTimeout(100); }
    check(!(await onNow()), 'hidden while the keyboard is in use' + (coarse ? ' (emulation reports a coarse pointer, so a key press came first)' : ''));
    await p.touchscreen.tap(640, 10); await p.waitForTimeout(100);
    check(await onNow(), 'appear on the first touch');
    await p.keyboard.press('KeyW'); await p.waitForTimeout(100);
    check(!(await onNow()), 'a real key press puts them away again');
    await ctx.close();
  }

  console.log('\n' + (errs.length ? errs.join('\n') : 'no page errors'));
  const ok = !fails && !errs.length;
  console.log(ok ? 'MOBILE OK' : 'MOBILE FAILED (' + fails + ' checks)');
  await browser.close(); srv.close(); process.exit(ok ? 0 : 1);
})();
