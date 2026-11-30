const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  await p.goto('file://' + path.join(__dirname, 'preview.html'));
  const r = await p.evaluate(() => {
    const c = document.getElementById('c').getContext('2d');
    const big = document.createElement('canvas'); big.width = 1320; big.height = 760; big.getContext('2d').fillRect(0,0,50,50);
    const mist = document.createElement('canvas'); mist.width = 1600; mist.height = 170; mist.getContext('2d').fillRect(0,0,50,50);
    function tm(f){ for(let i=0;i<20;i++) f(); c.getImageData(0,0,1,1); const t0=performance.now(); for(let i=0;i<300;i++) f(); c.getImageData(0,0,1,1); return ((performance.now()-t0)/300).toFixed(3); }
    const o = {
      bigBlit: tm(()=>c.drawImage(big,-20,-20)),
      mist4: tm(()=>{ c.drawImage(big,-20,-20); c.globalAlpha=0.8; c.drawImage(mist,-100,395); c.drawImage(mist,1500,395); c.drawImage(mist,-300,470); c.drawImage(mist,1300,470); c.globalAlpha=1; }),
    };
    for (let i=0;i<3;i++) o['stage'+i] = tm((()=>{let t=0; return ()=>FF.stages[i].draw(c,t++);})());
    return o;
  });
  console.log(r);
  await b.close();
})();
