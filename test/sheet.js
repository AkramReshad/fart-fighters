const { chromium } = require('playwright'); const path = require('path'), fs = require('fs');
require('../src/sim');
const IDS = FF.sim.CH.map(c => c.id);
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1280, height: 760 } });
  p.on('pageerror', (e) => console.log('PAGEERR', e.message, (e.stack || '').split('\n')[1]));
  await p.goto('file://' + path.resolve(__dirname, '../dist/fart-fighters.html'));
  const which = process.argv[2] ? process.argv[2].split(',').map(Number) : IDS.map((_, ch) => ch);
  const part = process.argv[3] || 'all';
  for (const ch of which) {
    const id = IDS[ch];
    if (!id) throw Error('Unknown fighter index ' + ch);
    await p.evaluate(id => FF.cels.load([id]), id);
    const basics = [['idle', [0, 14, 28]], ['walk', [0, 8, 16, 24]], ['crouch', [6]], ['jump', [4, 20, 34]], ['jab', [2, 5, 10]], ['jab2', [3, 8, 16]], ['kick', [5, 10, 20]], ['cp', [5]], ['sweep', [5, 10]], ['jp', [8]], ['jk', [8]],
      ['hit', [3]], ['block', [3]], ['airhit', [4, 14]], ['down', [10]], ['getup', [6, 12]], ['win', [12, 30]]];
    const sp = [[id + '_sn', [4, 12, 20, 26, 36, 44]], [id + '_ss', [4, 9, 16, 24, 34, 44]], [id + '_sd', [4, 8, 14, 22, 34, 48]], [id + '_sb', [5, 9, 14, 21, 32, 44]], [id + '_sx', [6, 20, 34, 46, 58, 74]], ['dud', [8]]];
    if (part !== 'sp') {
      const url = await p.evaluate(([ch, basics]) => FF.game.debugSheet(ch, basics, 4), [ch, basics]);
      fs.writeFileSync(path.resolve(__dirname, 'shots', 'sheet_' + id + '_basic.png'), Buffer.from(url.split(',')[1], 'base64'));
    }
    if (part !== 'basic') {
      const url2 = await p.evaluate(([ch, sp]) => FF.game.debugSheet(ch, sp, 6), [ch, sp]);
      fs.writeFileSync(path.resolve(__dirname, 'shots', 'sheet_' + id + '_sp.png'), Buffer.from(url2.split(',')[1], 'base64'));
    }
    await p.evaluate(id => FF.cels.get(id).dispose(), id);
  }
  await b.close();
})();
