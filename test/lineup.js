// hi-res vector lineup of all fighters (for checking the designs), plus a true low-res game-pixel version
const { chromium } = require('playwright'); const path = require('path'), fs = require('fs');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1300, height: 760 } });
  p.on('pageerror', (e) => console.log('ERR', e.message));
  await p.goto('file://' + path.resolve(__dirname, '../dist/fart-fighters.html'));
  await p.evaluate(() => FF.cels.load());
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
        const pose = act.art ? A.targetPose({ ch: i, st: m ? 'atk' : pn === 'win1' ? 'win' : 'idle',
          mv: move, t: m ? m.hit?.[0].a[0] ?? m.spawn?.[0].t ?? 0 : 25 }, { phase: 'fight' })
          : { p: A.P[pn].slice(), rot: 0, turn: 1, spin: 0, expr: pn === 'win1' ? 'w' : pn === 'toot' ? 's' : 'n' };
        const reverse = pn === 'toot' && !act.art;
        A.drawActor(c, act, { x: i * cw + (reverse ? 190 : 130), y: row * chh + chh - 20, face: reverse ? -1 : 1,
          pose, grounded: true, tick: 0, hard: true, noRibbon: false });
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
