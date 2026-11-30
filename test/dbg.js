const { chromium } = require('playwright'); const path = require('path');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1280, height: 760 } });
  p.on('pageerror', (e) => console.log('ERR', e.message));
  await p.goto('file://' + path.resolve(__dirname, '../dist/fart-fighters.html')); await p.waitForTimeout(400);
  await p.evaluate(() => { FF.game.startFight(0, 1, 0, 'local'); FF.game.skipVs(); }); await p.waitForTimeout(2000);
  await p.evaluate(() => { const S = FF.game.S; S.f[0].x = 560; S.f[1].x = 680; });
  const log = [];
  for (let i = 0; i < 14; i++) {
    if (i === 1) await p.evaluate(() => FF.game.keys.add('KeyF'));
    if (i === 3) await p.evaluate(() => FF.game.keys.delete('KeyF'));
    if (i === 6) await p.evaluate(() => FF.game.keys.add('KeyG'));
    if (i === 8) await p.evaluate(() => FF.game.keys.delete('KeyG'));
    log.push(await p.evaluate(() => { const S = FF.game.S, f = S.f[0]; return [S.phase, f.st, f.mv, f.t, Math.round(S.f[1].hp), Math.round(f.x), Math.round(S.f[1].x), f.mt].join(' '); }));
    await p.waitForTimeout(50);
  }
  console.log(log.join('\n'));
  await b.close();
})();
