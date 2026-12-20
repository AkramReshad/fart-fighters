// Headless test for src/audio.js. Run: node test/audio.test.js
const path = require('path');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const FILE = path.join(__dirname, '..', 'src', 'audio.js');
let failures = 0;
const check = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) failures++; };

(async () => {
  execFileSync(process.execPath, ['--check', FILE]);
  check(true, 'node --check');

  const browser = await chromium.launch({ args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto('about:blank');

  // Measure the pre-output graph and intercept speech before it reaches the OS.
  await page.evaluate(() => {
    window.FF = {};
    window.claude = { hot: { ready() {} } }; // Install input handlers without starting the game loop.
    const canvas = document.createElement('canvas');
    canvas.id = 'game';
    document.body.append(canvas);
    window.AudioContext = class extends AudioContext {
      get destination() { return this.silentOutput ||= this.createMediaStreamDestination(); }
    };
    window.spoken = [];
    Object.defineProperty(window, 'speechSynthesis', { value: {
      speak: u => window.spoken.push(u.text),
      cancel: () => { window.spoken.length = 0; },
      getVoices: () => []
    } });
  });
  for (const name of ['sim.js', 'audio.js', 'fx.js', 'main.js']) {
    await page.addScriptTag({ path: path.join(__dirname, '..', 'src', name) });
  }
  const pre = await page.evaluate(() => {
    const A = FF.audio;
    A.unlock(); A.sfx('hit', { p: 10 }); A.fart(3); A.music('fight'); A.say('x');
    return A.isMuted() && A._ctx === null && window.spoken.length === 0;
  });
  check(pre, 'startup and ordinary input leave the audio device and voice off');

  await page.keyboard.press('m');
  await page.waitForFunction(() => FF.audio._ctx?.state === 'running' && FF.audio.currentTrack() === 'fight', null, { timeout: 5000 });
  check(true, 'a single M press starts the pending track');
  const blocked = await page.evaluate(async () => {
    const audio = FF.audio;
    await audio._ctx.suspend();
    const waiting = audio.needsGesture();
    audio.unlock();
    return waiting;
  });
  await page.waitForFunction(() => FF.audio._ctx.state === 'running' && !FF.audio.needsGesture(), null, { timeout: 5000 });
  check(blocked, 'a suspended context asks for input only until playback starts');
  await page.evaluate(() => FF.audio.music(null));
  await page.waitForTimeout(500);

  // Measure a sound alone: sample levels every 10ms for `ms`.
  async function measure(code, ms) {
    return page.evaluate(async ({ code, ms }) => {
      await new Promise((r) => setTimeout(r, 120)); // let previous tails clear a bit
      let maxRms = 0, peak = 0, rawPeak = 0;
      const id = setInterval(() => {
        const p = FF.audio._peek();
        maxRms = Math.max(maxRms, p.rms); peak = Math.max(peak, p.peak); rawPeak = Math.max(rawPeak, p.rawPeak);
      }, 10);
      (new Function(code))();
      await new Promise((r) => setTimeout(r, ms));
      clearInterval(id);
      return { maxRms, peak, rawPeak };
    }, { code, ms });
  }

  const sfxNames = ['hit', 'block', 'swing', 'jump', 'land', 'thud', 'slam', 'boom', 'puff', 'cough', 'armor',
    'special', 'super', 'ko', 'round', 'fight', 'win', 'select', 'confirm', 'back', 'tick'];
  const cases = [];
  for (const n of sfxNames) cases.push([`sfx ${n}`, `FF.audio.sfx('${n}')`, n === 'ko' ? 1700 : 900]);
  for (const p of [3, 15, 30, 40]) cases.push([`sfx hit p=${p}`, `FF.audio.sfx('hit',{p:${p}})`, 700]);
  cases.push(['sfx swing heavy', `FF.audio.sfx('swing',{heavy:1})`, 400]);
  cases.push(['sfx boom small', `FF.audio.sfx('boom',{small:1})`, 500]);
  cases.push(['sfx with pan/vol', `FF.audio.sfx('hit',{p:20,pan:-0.7,vol:0.8})`, 500]);
  for (let sz = 0; sz <= 6; sz++) {
    for (let k = 0; k < 3; k++) cases.push([`fart ${sz} #${k + 1}`, `FF.audio.fart(${sz})`, sz === 6 ? 2500 : 600 + sz * 250]);
  }
  for (let k = 0; k < 3; k++) cases.push([`fart jet #${k + 1}`, `FF.audio.fart(2,{jet:true})`, 800]);
  cases.push(['fart jet long', `FF.audio.fart(0,{jet:true,dur:1.2,pan:0.5})`, 1400]);

  const rows = [];
  for (const [label, code, ms] of cases) {
    const r = await measure(code, ms);
    rows.push([label, r]);
    check(r.maxRms > 0.005 && r.peak < 1.0, `${label.padEnd(20)} rms=${r.maxRms.toFixed(3)} peak=${r.peak.toFixed(3)} raw=${r.rawPeak.toFixed(3)}`);
  }

  // Unknown names / bad args
  const bad = await page.evaluate(() => {
    try { FF.audio.sfx('nope'); FF.audio.sfx(); FF.audio.fart(); FF.audio.fart(99); FF.audio.fart(-3, null);
      FF.audio.fart(NaN); FF.audio.music('nope'); FF.audio.say(); return true; } catch (e) { return String(e); }
  });
  check(bad === true, 'bad args do not throw');

  // 10 sounds in the same frame: no clipping.
  const stack = await measure(`
    const A = FF.audio;
    A.sfx('hit',{p:40}); A.sfx('hit',{p:35}); A.sfx('ko'); A.sfx('boom'); A.sfx('slam');
    A.fart(6); A.fart(5); A.fart(4); A.sfx('super'); A.sfx('fight');`, 2500);
  check(stack.maxRms > 0.01 && stack.peak < 1.0, `10 stacked sounds peak=${stack.peak.toFixed(3)} raw=${stack.rawPeak.toFixed(3)}`);

  // Music tracks
  for (const tr of ['menu', 'fight', 'win']) {
    const r = await measure(`FF.audio.music('${tr}'); FF.audio.music('${tr}');`, 2000);
    const cur = await page.evaluate(() => FF.audio.currentTrack());
    check(cur === tr && r.maxRms > 0.005 && r.peak < 1.0, `music ${tr} rms=${r.maxRms.toFixed(3)} peak=${r.peak.toFixed(3)}`);
  }
  // music + sfx together
  const mix = await measure(`FF.audio.music('fight'); FF.audio.sfx('hit',{p:40}); FF.audio.fart(5);`, 1500);
  check(mix.peak < 1.0, `music+sfx peak=${mix.peak.toFixed(3)}`);

  // Mute silences, unmute restores
  const muteRes = await page.evaluate(async () => {
    const A = FF.audio;
    A.setMuted(true);
    await new Promise((r) => setTimeout(r, 400));
    let m = 0;
    for (let i = 0; i < 20; i++) { A.sfx('hit', { p: 30 }); m = Math.max(m, A._peek().peak); await new Promise((r) => setTimeout(r, 20)); }
    const mutedFlag = A.isMuted();
    A.setMuted(false);
    await new Promise((r) => setTimeout(r, 300));
    let u = 0;
    for (let i = 0; i < 20; i++) { u = Math.max(u, A._peek().rms); await new Promise((r) => setTimeout(r, 20)); }
    return { m, u, mutedFlag, after: A.isMuted() };
  });
  check(muteRes.mutedFlag && muteRes.m < 1e-4, `mute silences (peak ${muteRes.m.toExponential(2)})`);
  check(!muteRes.after && muteRes.u > 0.005, `unmute restores (rms ${muteRes.u.toFixed(3)})`);

  // Stop music
  const stopRes = await page.evaluate(async () => {
    FF.audio.music(null);
    await new Promise((r) => setTimeout(r, 1500));
    return { cur: FF.audio.currentTrack(), rms: FF.audio._peek().rms };
  });
  check(stopRes.cur === null && stopRes.rms < 0.002, `music(null) stops (rms ${stopRes.rms.toFixed(4)})`);

  const line = await page.evaluate(() => { FF.audio.say('Round one. Fight!'); return window.spoken[0]; });
  check(line === 'Round one. Fight!', 'announcer queues the requested line');

  // No AudioContext at all: everything is a no-op.
  const page2 = await browser.newPage();
  page2.on('pageerror', (e) => errors.push('page2 pageerror: ' + e.message));
  await page2.goto('about:blank');
  await page2.evaluate(() => { delete window.AudioContext; delete window.webkitAudioContext; window.AudioContext = undefined; window.FF = {}; });
  await page2.addScriptTag({ path: FILE });
  const noAC = await page2.evaluate(() => {
    try { const A = FF.audio; A.setMuted(false); A.unlock(); A.sfx('hit'); A.fart(6); A.fart(1, { jet: 1 }); A.music('fight');
      A.setMuted(true); A.isMuted(); A.say('hi'); A._peek(); return true; } catch (e) { return String(e); }
  });
  check(noAC === true, 'no AudioContext: all methods no-op');

  check(errors.length === 0, 'no page/console errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
