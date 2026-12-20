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
  win.FF = { stages: [{}], anim: { makeActor: () => ({}) } };
  const context = vm.createContext(win);
  for (const filename of ['sim.js', 'cpu.js', 'audio.js', 'fx.js', 'main.js']) {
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
