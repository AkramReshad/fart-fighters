const { chromium } = require('playwright'); const path = require('path'), fs = require('fs');
const IDS = ['rex', 'gas', 'vip', 'kir', 'tit'];
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1280, height: 760 } });
  p.on('pageerror', (e) => console.log('PAGEERR', e.message, (e.stack || '').split('\n')[1]));
  await p.goto('file://' + path.resolve(__dirname, '../dist/fart-fighters.html')); await p.waitForTimeout(500);
  const which = process.argv[2] ? process.argv[2].split(',').map(Number) : [0, 1, 2, 3, 4];
  const part = process.argv[3] || 'all';
  for (const ch of which) {
    const id = IDS[ch];
    const basics = [['idle', [0, 14, 28]], ['walk', [0, 8, 16, 24]], ['crouch', [6]], ['jump', [4, 20, 34]], ['jab', [2, 5, 10]], ['jab2', [3, 8, 16]], ['kick', [5, 10, 20]], ['cp', [5]], ['sweep', [5, 10]], ['jp', [8]], ['jk', [8]],
      ['hit', [3]], ['block', [3]], ['airhit', [4, 14]], ['down', [10]], ['getup', [6, 12]], ['win', [12, 30]]];
    const sp = [[id + '_sn', [4, 12, 20, 26, 36, 44]], [id + '_ss', [4, 9, 16, 24, 34, 44]], [id + '_sd', [4, 8, 14, 22, 34, 48]], [id + '_sx', [6, 20, 34, 46, 58, 74]], ['dud', [8]]];
    if (part !== 'sp') {
      // pack basics into rows of 6
      const flat = []; for (const m of basics) for (const t of m[1]) flat.push([m[0], t]);
      const url = await p.evaluate(([ch, basics]) => FF.game.debugSheet(ch, basics, 4), [ch, basics]);
      fs.writeFileSync(path.resolve(__dirname, 'shots', 'sheet_' + id + '_basic.png'), Buffer.from(url.split(',')[1], 'base64'));
    }
    if (part !== 'basic') {
      const url2 = await p.evaluate(([ch, sp]) => FF.game.debugSheet(ch, sp, 6), [ch, sp]);
      fs.writeFileSync(path.resolve(__dirname, 'shots', 'sheet_' + id + '_sp.png'), Buffer.from(url2.split(',')[1], 'base64'));
    }
  }
  await b.close();
})();
