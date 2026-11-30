const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  const errs = [];
  p.on('console', m => { if (m.type() === 'error' || m.type()==='warning') errs.push(m.text()); });
  p.on('pageerror', e => errs.push(String(e)));
  await p.goto('file://' + path.join(__dirname, 'preview.html'));
  const names = await p.evaluate(() => FF.stages.map(s => s.id + ' | ' + s.name));
  console.log(names);
  for (let i = 0; i < 3; i++) {
    const id = names[i].split(' ')[0];
    for (const [tick, f] of [[0, false], [137, true]]) {
      await p.evaluate(([i, t, f]) => render(i, t, f), [i, tick, f]);
      await p.screenshot({ path: path.join(__dirname, `${id}_${tick}${f ? '_fighters' : ''}.png`) });
    }
    const ms = await p.evaluate(i => timeIt(i), i);
    console.log(id, 'avg draw ms', ms.toFixed(3));
  }
  console.log('errors:', errs);
  await b.close();
})();
