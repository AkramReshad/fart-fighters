// usage: node test/shot.js <scenario>
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const p = await b.newPage({ viewport: { width: 1280, height: 760 }, deviceScaleFactor: 1 });
  const errs = [];
  p.on('pageerror', (e) => errs.push('PAGEERR ' + e.message + '\n' + (e.stack || '').split('\n').slice(0, 4).join('\n')));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.goto('file://' + path.resolve(__dirname, '../dist/fart-fighters.html'));
  await p.waitForTimeout(600);
  const shot = (n) => p.screenshot({ path: path.resolve(__dirname, 'shots', n + '.png') });
  const sc = process.argv[2] || 'title';
  const fn = require('./scenarios.js')[sc];
  await fn(p, shot);
  if (errs.length) console.log(errs.slice(0, 8).join('\n')); else console.log('no errors');
  await b.close();
})();
