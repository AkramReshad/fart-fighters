const { chromium } = require('playwright'); const path = require('path'); const sc = require('./scenarios.js');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1281 + 34, height: 760 } });
  p.on('pageerror', (e) => console.log('ERR', e.message));
  await p.goto('file://' + path.resolve(__dirname, '../dist/fart-fighters.html')); await p.waitForTimeout(400);
  const pairs = [[0, 2, 0], [3, 4, 1], [1, 0, 2]];
  let n = 0;
  for (const [a, c, st] of pairs) {
    await sc.fight(p, a, c, st);
    await p.evaluate(() => { const S = FF.game.S; S.f[0].x = 540; S.f[1].x = 760; S.f[0].mt = 100; S.f[1].mt = 100; });
    await p.waitForTimeout(300);
    const box = await p.locator('#game').boundingBox();
    await p.screenshot({ path: path.resolve(__dirname, 'shots', 'z' + n + 'a.png'), clip: { x: box.x + box.width * 0.25, y: box.y + box.height * 0.35, width: box.width * 0.5, height: box.height * 0.6 } });
    await sc.hold(p, ['KeyG'], 60); await p.waitForTimeout(120);
    await p.screenshot({ path: path.resolve(__dirname, 'shots', 'z' + n + 'b.png'), clip: { x: box.x + box.width * 0.25, y: box.y + box.height * 0.35, width: box.width * 0.5, height: box.height * 0.6 } });
    n++;
  }
  await b.close();
})();
