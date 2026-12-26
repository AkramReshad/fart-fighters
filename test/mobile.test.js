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
  // Map game coordinates through the rendered rectangle, including the upright phone's quarter-turn.
  const at = (p, x, y) => p.evaluate(([x, y]) => {
    const r = document.getElementById('game').getBoundingClientRect(), v = FF.game.view;
    const u = (x - v.x0) / v.w, t = y / 720;
    return r.height > r.width
      ? { x: r.right - t * r.width, y: r.top + u * r.height }
      : { x: r.left + u * r.width, y: r.top + t * r.height };
  }, [x, y]);
  const tapGame = async (p, x, y) => { const c = await at(p, x, y); await p.touchscreen.tap(c.x, c.y); await p.waitForTimeout(150); };
  const box = async (p, sel) => { const b = await p.locator(sel).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  const tapEl = async (p, sel) => { const c = await box(p, sel); await p.touchscreen.tap(c.x, c.y); await p.waitForTimeout(120); };
  const touches = async (p, type, pts) => {
    const points = await p.evaluate((pts) => {
      const r = document.getElementById('cabinet').getBoundingClientRect();
      return pts.map(({ id, x, y }) => r.height > r.width
        ? { id, x: r.right - y, y: r.top + x }
        : { id, x: r.left + x, y: r.top + y });
    }, pts);
    return p.cdp.send('Input.dispatchTouchEvent', {
      type, touchPoints: points.map((t) => ({ ...t, radiusX: 8, radiusY: 8, force: 1 }))
    });
  };
  const st = (p) => p.evaluate(() => ({ screen: FF.game.screen, paused: FF.game.paused, net: FF.game.net.state, typed: FF.game.net.typed, phase: FF.game.S && FF.game.S.phase }));
  const shot = (p, n) => p.screenshot({ path: path.join(SHOTS, n + '.png') });
  // Controls stay inside the viewport and clear of the HUD, including when the whole game opens sideways.
  async function geometry(p, tag, upright) {
    const g = await p.evaluate((upright) => {
      const vw = innerWidth, vh = innerHeight, c = document.getElementById('game').getBoundingClientRect();
      const v = FF.game.view, out = [], hud = [];
      const corner = (x, y) => {
        const u = (x - v.x0) / v.w, t = y / 720;
        return upright ? [c.right - t * c.width, c.top + u * c.height] : [c.left + u * c.width, c.top + t * c.height];
      };
      const bounds = (x0, y0, x1, y1) => {
        const [x, y] = corner(x0, y0), [a, b] = corner(x1, y1);
        return { left: Math.min(x, a), top: y, right: Math.max(x, a), bottom: b };
      };
      const HUD = [bounds(90, 33, 570, 69), bounds(710, 33, 1190, 69), bounds(592, 27, 688, 93), bounds(90, 672, 402, 699), bounds(878, 672, 1190, 699)];
      const hit = (r, q) => r.left < q.right && r.right > q.left && r.top < q.bottom && r.bottom > q.top;
      for (const el of document.querySelectorAll('#tc-dpad, #tc-btns, #tc-pause, #tc-full, #tc-keys')) {
        const r = el.getBoundingClientRect(); if (!r.width || getComputedStyle(el).display === 'none') continue;
        if (r.left < 0 || r.top < 0 || r.right > vw + 0.5 || r.bottom > vh + 0.5) out.push(el.id);
        if (el.id !== 'tc-keys' && HUD.some((q) => hit(r, q))) hud.push(el.id);
      }
      return { out, hud, rotated: c.height > c.width, vw, vh };
    }, upright);
    check(g.rotated === upright, tag + ': landscape game ' + (upright ? 'rotates to fit an upright device' : 'fills a sideways device'));
    check(!g.out.length, tag + ': controls inside the ' + g.vw + 'x' + g.vh + ' viewport ' + g.out.join(','));
    check(!g.hud.length, tag + ': floating controls stay off the health bars, timer and meters ' + g.hud.join(','));
  }

  // ---------- a full touch-only CPU run on one device ----------
  async function cpuRun(dev, tag) {
    console.log('\n[' + tag + ']');
    const ctx = await browser.newContext({ ...dev }); const p = await open(ctx, tag);
    const upright = dev.viewport.height > dev.viewport.width;
    check(await p.evaluate(() => FF.touch.on && getComputedStyle(document.getElementById('tc')).display !== 'none'), 'touch controls shown on a touch device');
    await geometry(p, tag, upright);
    await shot(p, tag + '_title');
    // title -> VS CPU
    await tapGame(p, 640, 395);
    check((await st(p)).screen === 'select', 'tap VS CPU opens character select');
    await shot(p, tag + '_select');
    // tap fighters to preview without locking, then tap READY to lock in, BACK to unlock, then pick fighter 1 vs CPU fighter 2
    const tile = (i) => [430 + (i % 4) * 108 + 48, 114 + Math.floor(i / 4) * 108 + 48];
    const ready = [640, 573];
    await tapGame(p, ...tile(3));
    await tapGame(p, ...tile(0));
    await tapGame(p, ...ready);
    check(await p.locator('#tc-pause').isVisible(), 'BACK button visible on select');
    await tapEl(p, '#tc-pause');
    await tapGame(p, ...tile(1));
    await tapGame(p, ...ready);
    await shot(p, tag + '_select_opponent');
    await tapGame(p, ...tile(2));
    await tapGame(p, ...ready);
    await p.waitForFunction(() => FF.game.screen === 'vs', null, { timeout: 3000 });
    check(await p.evaluate(() => FF.game.S.f[0].ch === 1 && FF.game.S.f[1].ch === 2), 'BACK undid the first pick; picked fighter 1 vs CPU fighter 2 by tapping');
    await p.waitForFunction(() => FF.game.screen === 'fight' && FF.game.S.phase === 'fight', null, { timeout: 12000 });
    await geometry(p, tag + ' fight', upright);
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
    if (upright) {
      await touches(p, 'touchStart', [dl]);
      await p.waitForFunction(() => FF.touch.peek() === (FF.sim.B.D | FF.sim.B.L));
      await p.setViewportSize({ width: dev.viewport.height, height: dev.viewport.width });
      await p.waitForFunction(() => FF.touch.peek() === 0);
      await geometry(p, tag + ' turned during a held input', false);
      await touches(p, 'touchEnd', []);
      await p.setViewportSize(dev.viewport);
      await p.waitForFunction(() => {
        const r = document.getElementById('game').getBoundingClientRect();
        return r.height > r.width;
      });
    }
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
    await tapGame(p, 640, 451);
    if ((await st(p)).screen !== 'online') { await tapEl(p, '#tc-pause'); await tapGame(p, 640, 507); }
    check((await st(p)).screen === 'online', 'tap ONLINE');
    await shot(p, tag + '_online');
    await tapGame(p, 640, 351); // JOIN A ROOM
    check((await st(p)).net === 'join', 'tap JOIN A ROOM opens the code screen');
    check(await p.locator('#tc-keys').isVisible() && !(await p.locator('#tc-dpad').isVisible()), 'keypad replaces the fight controls');
    await geometry(p, tag + ' join', upright);
    const keypad = await p.evaluate(() => {
      const box = document.getElementById('tc-keys');
      const keys = Array.from(box.querySelectorAll('.tc-key'));
      const names = keys.map((el) => el.dataset.k);
      const want = FF.net.ALPHABET.split('').concat(['DEL', 'JOIN']);
      const alphabetOk = names.length === want.length && new Set(names).size === want.length && want.every((k) => names.includes(k));
      const pos = (k) => { const el = box.querySelector('.tc-key[data-k="' + k + '"]'); return { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight }; };
      const k2 = pos('2'), kQ = pos('Q'), kW = pos('W'), kA = pos('A'), kZ = pos('Z'), kDel = pos('DEL'), kJoin = pos('JOIN');
      const qwertyOk = k2.y < kQ.y && kQ.y < kA.y && kA.y < kZ.y && k2.x < kQ.x && kQ.x < kA.x && kA.x < kZ.x && kQ.x < kW.x && kQ.y === kW.y && kDel.y === k2.y && kJoin.y === kZ.y && Math.abs(kDel.w - kQ.w) <= 1 && kJoin.w > kQ.w * 1.15;
      const gRect = document.getElementById('game').getBoundingClientRect(), kRect = box.getBoundingClientRect();
      const clearPrompt = gRect.height > gRect.width
        ? kRect.right <= gRect.right - (290 / 720) * gRect.width + 1
        : kRect.top >= gRect.top + (290 / 720) * gRect.height - 1;
      const byRow = new Map();
      let fitOk = true;
      for (const el of keys) {
        const lab = el.firstElementChild;
        if (el.offsetLeft < 0 || el.offsetTop < 0 || el.offsetLeft + el.offsetWidth > box.clientWidth + 1 || el.offsetTop + el.offsetHeight > box.clientHeight + 1) fitOk = false;
        if (!lab || lab.offsetWidth > el.clientWidth || lab.offsetHeight > el.clientHeight) fitOk = false;
        if (!byRow.has(el.offsetTop)) byRow.set(el.offsetTop, []);
        byRow.get(el.offsetTop).push(el);
      }
      let rowsOk = byRow.size === 4;
      for (const row of byRow.values()) {
        row.sort((a, b) => a.offsetLeft - b.offsetLeft);
        for (let i = 1; i < row.length; i++) if (row[i - 1].offsetLeft + row[i - 1].offsetWidth > row[i].offsetLeft) rowsOk = false;
      }
      return { alphabetOk, qwertyOk, fitOk, rowsOk, clearPrompt };
    });
    check(keypad.alphabetOk && keypad.qwertyOk && keypad.fitOk && keypad.rowsOk && keypad.clearPrompt, 'join keypad uses staggered 4-row QWERTY layout matching FF.net.ALPHABET and clears the room-code prompt');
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

  // Narrow-margin 16:9 phones exercise controlsBelowHealth and the compact/fallback fullscreen corner sizing.
  for (const [tag, viewport] of [['se_667x375', { width: 667, height: 375 }], ['compact_568x320', { width: 568, height: 320 }]]) {
    console.log('\n[' + tag + ']');
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: devices['iPhone SE'].userAgent });
    const p = await open(ctx, tag);
    await geometry(p, tag, false);
    await p.evaluate(() => { FF.game.startFight(0, 2, 0, 'cpu'); FF.game.skipVs(); });
    await p.waitForFunction(() => FF.game.screen === 'fight' && FF.game.S.phase === 'fight', null, { timeout: 8000 });
    await geometry(p, tag + ' fight', false);
    await ctx.close();
  }

  // ---------- online, touch only: one phone creates a room, the other types the code on the keypad ----------
  console.log('\n[online, two phones]');
  {
    const ctx = await browser.newContext({ ...android }); const A = await open(ctx, 'A'), Bp = await open(ctx, 'B');
    for (const p of [A, Bp]) { await tapGame(p, 640, 451); if ((await st(p)).screen !== 'online') { await tapEl(p, '#tc-pause'); await tapGame(p, 640, 507); } }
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
    await tapGame(A, 478, 162); await tapGame(A, 640, 573);
    await tapGame(A, 640, 573); // CANCEL unlocks before opponent locks in
    await tapGame(A, 586, 162); await tapGame(A, 640, 573);
    await tapGame(Bp, 586, 270); await tapGame(Bp, 640, 573);
    await A.waitForFunction(() => FF.game.screen === 'fight' && FF.game.S.phase === 'fight', null, { timeout: 15000 });
    await Bp.waitForFunction(() => FF.game.screen === 'fight' && FF.game.S.phase === 'fight', null, { timeout: 15000 });
    check(await A.evaluate(() => FF.game.S.f[0].ch === 1), 'online CANCEL unlocked host pick and switched to fighter 1');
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
    const ctx = await browser.newContext({ viewport: { width: 700, height: 900 }, hasTouch: true });
    // Chromium emulates a coarse primary pointer for hasTouch. Model a laptop with a fine primary pointer.
    await ctx.addInitScript(() => {
      const match = window.matchMedia.bind(window);
      window.matchMedia = (query) => match(query === '(hover: none) and (pointer: coarse)' ? 'not all' : query);
    });
    const p = await open(ctx, 'laptop');
    const state = () => p.evaluate(() => {
      const r = document.getElementById('game').getBoundingClientRect();
      return { touch: FF.touch.on, rotated: r.height > r.width };
    });
    const initial = await state();
    check(!initial.touch && !initial.rotated, 'on opening, the portrait laptop window uses the keyboard layout');
    await p.touchscreen.tap(350, 10);
    const tapped = await state();
    check(tapped.touch && tapped.rotated, 'touch opens the sideways layout in a portrait laptop window');
    await p.keyboard.press('KeyW');
    const typed = await state();
    check(!typed.touch && !typed.rotated, 'keyboard input restores the laptop layout');
    await ctx.close();
  }

  console.log('\n' + (errs.length ? errs.join('\n') : 'no page errors'));
  const ok = !fails && !errs.length;
  console.log(ok ? 'MOBILE OK' : 'MOBILE FAILED (' + fails + ' checks)');
  await browser.close(); srv.close(); process.exit(ok ? 0 : 1);
})();
