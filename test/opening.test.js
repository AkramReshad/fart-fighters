// Run: node --test test/opening.test.js
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function loadGame() {
  const listeners = new Map(), spoken = [];
  const canvas = { getContext: () => ({}), addEventListener() {} };
  const win = {
    document: { createElement: () => canvas, getElementById: () => canvas },
    addEventListener: (name, listener) => listeners.set(name, listener),
    claude: { hot: { ready() {} } },
    speechSynthesis: { cancel: () => { spoken.length = 0; }, speak: utterance => spoken.push(utterance.text) },
    SpeechSynthesisUtterance: function (text) { this.text = text; },
  };
  win.window = win;
  const art = { ready: true, dispose() {} };
  win.FF = { stages: [{}], cels: { get: () => art }, anim: { makeActor: () => ({ art }) } };
  const context = vm.createContext(win);
  for (const filename of ['sim.js', 'cpu.js', 'audio.js', 'font.js', 'fx.js', 'main.js']) {
    vm.runInContext(readFileSync(join(__dirname, '../src', filename), 'utf8'), context, { filename });
  }
  return { ...win.FF, blur: listeners.get('blur'), keydown: listeners.get('keydown'), spoken };
}

test('ordinary input stays silent until M enables sound for this game only', () => {
  const { audio, keydown, spoken } = loadGame();
  keydown({ code: 'KeyF' });
  audio.say('Round one');
  assert.equal(audio.isMuted(), true);
  assert.deepEqual(spoken, []);
  keydown({ code: 'KeyM' });
  audio.say('Fight');
  assert.deepEqual(spoken, ['Fight']);
  assert.equal(loadGame().audio.isMuted(), true, 'a fresh game starts muted');
  keydown({ code: 'KeyM' });
  assert.deepEqual(spoken, [], 'muting cancels outstanding speech');
});

test('offline blur discards Rex’s queued opening special', () => {
  const { game, sim, blur } = loadGame();
  game.startFight(0, 1, 0);
  game.setScreen('fight');
  const S = game.S;
  for (let tick = 1; tick <= 95; tick++) sim.step(S, tick === 95 ? sim.B.S : 0, 0);
  blur();
  sim.step(S, 0, 0);
  sim.step(S, 0, 0);
  assert.equal(S.f[0].mv, null);
  assert.equal(S.f[0].mt, 30);
});

test('a paid finish replaces the Kickback caption, keeping an earlier Cannon and the rival’s caption', () => {
  const FF = loadGame();
  const { sim, fx } = FF, { B } = sim;
  const S = sim.newMatch(0, 3, 0);
  S.phase = 'fight';
  S.f[0].mt = 80;
  S.f[1].x = sim.XR;
  FF.anim.releaseOrigin = actor => actor.butt;
  fx.SPR.ok = true;
  const captions = [];
  FF.font.draw = (_ctx, text, x) => { if (!x) captions.push(text); };
  const actors = S.f.map(f => ({ art: {}, butt: { x: f.x, y: 460 }, buttDir: { x: f.f, y: 0 } }));
  for (let t = -49; t <= 21; t++) {
    const input = t === -49 ? B.S : t === 0 ? B.L | B.S : t === 8 ? B.R | B.S : 0;
    sim.step(S, input, t === 0 ? B.R | B.S : 0);
    for (const event of S.ev) if (event.k === 'fart') fx.onEvent(event, S, actors);
    S.ev.length = 0;
    fx.update(null);
  }
  const rows = [];
  fx.drawWords({ save() {}, translate(x, y) { rows.push(y); }, scale() {}, rotate() {}, restore() {} }, 0, true);
  assert.deepEqual(captions, ['PFFFT!', 'CHUNK!', 'BRRRRT!']);
  assert.ok(Math.abs(rows[0] - rows[2]) >= 44, 'the older Cannon and Rush captions overlap');
});

test('Hiccup keeps both current captions clear of a previous double burst at the wall', () => {
  const FF = loadGame();
  const { sim, fx } = FF;
  const S = sim.newMatch(sim.CH.findIndex(c => c.id === 'hip'), 0, 0);
  S.phase = 'fight';
  S.f[0].x = sim.XL;
  S.f[0].mt = 55;
  S.f[1].x = sim.XR;
  fx.SPR.ok = true;
  fx.SPR.gas = [{}];
  const captions = [], rows = [];
  FF.font.draw = (_ctx, text, x) => { if (!x) captions.push(text); };
  const actors = [{ head: { x: 135, y: 360 }, butt: { x: 55, y: 460 }, buttDir: { x: -1, y: 0 } }, { art: {} }];
  for (let t = 0; t <= 60; t++) {
    sim.step(S, t === 0 ? sim.B.L | sim.B.S : t === 42 ? sim.B.S : 0, 0);
    for (const e of S.ev) if (e.k === 'fart' || e.k === 'burp') fx.onEvent(e, S, actors);
    S.ev.length = 0;
    fx.update(null);
    if (t !== 16 && t !== 60) continue;
    captions.length = rows.length = 0;
    fx.drawWords({ save() {}, translate(x, y) { rows.push(y); }, scale() {}, rotate() {}, restore() {} }, 0, true);
    assert.deepEqual(captions, t === 16 ? ['GLURP!', 'PIP!'] : ['PRRRT!', 'BUUURP!']);
    assert.ok(Math.abs(rows[0] - rows[1]) >= 44);
  }
});

for (const press of [95, 98]) {
  test('Super pressed on tick ' + press + ' queues its announcement behind Fight', () => {
    const { game, sim, fx, audio, spoken } = loadGame();
    audio.setMuted(false);
    game.startFight(0, 1, 0);
    game.setScreen('fight');
    const S = game.S;
    S.f[0].mt = 100;
    for (let tick = 1; tick <= 98; tick++) {
      sim.step(S, tick === press ? sim.B.X : 0, 0);
      for (const e of S.ev) fx.onEvent(e, S, []);
      S.ev.length = 0;
    }
    assert.deepEqual(spoken, ['Fight!', 'megaton blast']);
    game.setScreen('online');
    assert.deepEqual(spoken, [], 'leaving the match clears queued speech');
  });
}
