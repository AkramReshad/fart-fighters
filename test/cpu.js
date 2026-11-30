const { chromium } = require('playwright'); const path = require('path');
(async () => {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] }); const p = await b.newPage({ viewport: { width: 1280, height: 760 } });
  const errs = []; p.on('pageerror', (e) => errs.push(e.message + (e.stack || '').split('\n')[1])); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto('file://' + path.resolve(__dirname, '../dist/fart-fighters.html')); await p.waitForTimeout(400);
  for (const [a, c, st] of [[0, 2, 2], [3, 4, 0], [1, 3, 1]]) {
    await p.evaluate(([a, c, st]) => { FF.game.startFight(a, c, st, 'cpu'); FF.game.skipVs(); window.__ev = {}; const o = FF.fx.onEvent; if (!FF.fx.__w) { FF.fx.__w = 1; FF.fx.onEvent = function (e, S, A) { if (e.k === 'special' || e.k === 'super') window.__ev[e.nm] = (window.__ev[e.nm] || 0) + 1; return o(e, S, A); }; } }, [a, c, st]);
    // player mashes a simple pattern so the CPU has something to react to
    await p.evaluate(() => { clearInterval(window.__m); let n = 0; const seq = ['KeyD', 'KeyF', 'KeyF', 'KeyG', 'KeyH', 'KeyD', 'KeyG', 'KeyT', 'KeyS']; window.__m = setInterval(() => { FF.game.keys.clear(); FF.game.keys.add(seq[n++ % seq.length]); if (n % 3 === 0) FF.game.keys.add('KeyD'); }, 130); });
    await p.waitForTimeout(6000);
    await p.screenshot({ path: path.resolve(__dirname, 'shots', 'cpu_' + a + c + '.png') });
    await p.waitForTimeout(9000);
    console.log(a, c, await p.evaluate(() => { const S = FF.game.S; return JSON.stringify({ screen: FF.game.screen, hp: S.f.map((f) => Math.round(f.hp)), wins: S.wins, round: S.round, ev: window.__ev }); }));
  }
  // frame cost
  const cost = await p.evaluate(() => new Promise((res) => { let n = 0, t0 = performance.now(), worst = 0, last = t0; function f(t) { const d = t - last; last = t; if (d > worst) worst = d; if (++n < 180) requestAnimationFrame(f); else res({ avgFrameMs: (performance.now() - t0) / n, worst }); } requestAnimationFrame(f); }));
  console.log('raf', JSON.stringify(cost));
  console.log(errs.length ? errs.join('\n') : 'no errors');
  await b.close();
})();
