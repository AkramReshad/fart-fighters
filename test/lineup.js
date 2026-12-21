// Produce the original five at design and game scale.
const { chromium } = require('playwright'); const path = require('path'), fs = require('fs');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1300, height: 760 } });
  p.on('pageerror', (e) => console.log('ERR', e.message));
  await p.goto('file://' + path.resolve(__dirname, '../dist/fart-fighters.html'));
  await p.evaluate(() => FF.cels.load(FF.sim.CH.slice(0, 5).map(c => c.id)));
  const poses = (process.argv[2] || 'stance,kick,toot,win1').split(',');
  const out = await p.evaluate((poses) => {
    const A = FF.anim, CH = FF.sim.CH, res = [];
    for (const lo of [false, true]) {
      const k = lo ? 1 / 3 : 1.25, cw = 300, chh = 400, cv = document.createElement('canvas');
      cv.width = Math.round(cw * 5 * k); cv.height = Math.round(chh * poses.length * k);
      const c = cv.getContext('2d'); c.fillStyle = '#443355'; c.fillRect(0, 0, cv.width, cv.height); c.scale(k, k);
      poses.forEach((pn, row) => { for (let i = 0; i < 5; i++) {
        const act = A.makeActor(i);
        const move = pn === 'toot' ? CH[i].mv.sn : pn;
        const m = FF.sim.M[move];
        const pose = A.targetPose({ ch: i, st: m ? 'atk' : pn === 'win1' ? 'win' : 'idle',
          mv: move, t: m ? m.hit?.[0].a[0] ?? m.spawn?.[0].t ?? 0 : 25 }, { phase: 'fight' });
        A.drawActor(c, act, { x: i * cw + 130, y: row * chh + chh - 20, face: 1, pose });
      } });
      if (lo) { // threshold like the game does, then blow up 4x
        const big = document.createElement('canvas'); big.width = cv.width * 4; big.height = cv.height * 4; const g = big.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(cv, 0, 0, big.width, big.height); res.push(big.toDataURL('image/png'));
      } else res.push(cv.toDataURL('image/png'));
    }
    return res;
  }, poses);
  fs.writeFileSync(path.resolve(__dirname, 'shots', 'lineup_hi.png'), Buffer.from(out[0].split(',')[1], 'base64'));
  fs.writeFileSync(path.resolve(__dirname, 'shots', 'lineup_lo.png'), Buffer.from(out[1].split(',')[1], 'base64'));
  await b.close();
})();
