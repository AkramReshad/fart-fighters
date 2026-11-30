const hold = (p, codes, ms) => p.evaluate(([codes, ms]) => { codes.forEach(c => FF.game.keys.add(c)); return new Promise(r => setTimeout(() => { codes.forEach(c => FF.game.keys.delete(c)); r(); }, ms)); }, [codes, ms]);
const fight = async (p, a, b, st) => { await p.evaluate(([a, b, st]) => { FF.game.startFight(a, b, st, 'test'); FF.game.skipVs(); }, [a, b, st || 0]); await p.waitForTimeout(1900); };
module.exports = {
  title: async (p, shot) => { await shot('title'); },
  select: async (p, shot) => { await p.keyboard.press('Enter'); await p.waitForTimeout(500); await shot('select'); },
  poses: async (p, shot) => {
    for (const [a, b] of [[0, 1], [2, 3], [4, 0]]) {
      await fight(p, a, b, a); await shot('idle_' + a + b);
    }
  },
  hold, fight,
};
const press = async (p, codes, ms) => { await hold(p, codes, ms || 60); };
const setS = (p, fn) => p.evaluate(fn);
module.exports.action = async (p, shot) => {
  await fight(p, 0, 4, 0);
  await setS(p, () => { const S = FF.game.S; S.f[0].mt = 100; S.f[1].mt = 100; S.f[0].x = 420; S.f[1].x = 800; });
  await press(p, ['KeyH']); await p.waitForTimeout(430); await shot('a_toot');
  await p.waitForTimeout(700);
  await press(p, ['KeyL']); await p.waitForTimeout(600); await shot('a_fog');
  await p.waitForTimeout(900);
  await setS(p, () => { const S = FF.game.S; S.f[0].x = 560; S.f[1].x = 700; });
  await press(p, ['KeyF']); await p.waitForTimeout(90); await shot('a_jab');
  await p.waitForTimeout(500);
  await setS(p, () => { const S = FF.game.S; S.f[0].mt = 100; S.f[0].x = 300; S.f[1].x = 760; });
  await press(p, ['KeyT']); await p.waitForTimeout(350); await shot('a_superfreeze');
  await p.waitForTimeout(800); await shot('a_beam');
};
module.exports.action2 = async (p, shot) => {
  await fight(p, 1, 2, 1);
  await setS(p, () => { const S = FF.game.S; S.f[0].mt = 100; S.f[1].mt = 100; S.f[0].x = 460; S.f[1].x = 720; });
  await press(p, ['KeyD', 'KeyH']); await p.waitForTimeout(330); await shot('b_blade');
  await p.waitForTimeout(1500);
  await setS(p, () => { const S = FF.game.S; S.f[0].x = 400; S.f[1].x = 760; S.f[1].hp = 6; S.f[0].mt = 100; });
  await press(p, ['KeyT']); await p.waitForTimeout(1250); await shot('b_excal');
  await p.waitForTimeout(700); await shot('b_ko');
  await p.waitForTimeout(2600); await shot('b_win');
};
module.exports.screens = async (p, shot) => {
  await shot('s_title');
  await p.keyboard.press('KeyS'); await p.keyboard.press('KeyS'); await p.keyboard.press('Enter'); await p.waitForTimeout(300); await shot('s_help');
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  await p.keyboard.press('KeyW'); await p.keyboard.press('Enter'); await p.waitForTimeout(400); await shot('s_online');
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  await p.keyboard.press('KeyW'); await p.keyboard.press('Enter'); await p.waitForTimeout(500);
  await p.keyboard.press('KeyD'); await p.waitForTimeout(300); await shot('s_select');
  await p.keyboard.press('KeyF'); await p.waitForTimeout(300); await shot('s_select_opp');
  await p.keyboard.press('KeyD'); await p.keyboard.press('KeyD'); await p.waitForTimeout(100); await p.keyboard.press('KeyF'); await p.waitForTimeout(250); await shot('s_select2');
  await p.waitForTimeout(1100); await shot('s_vs');
  await p.waitForTimeout(3200);
  await p.evaluate(() => { const S = FF.game.S; S.wins[0] = 1; S.f[1].hp = 1; S.f[0].x = 500; S.f[1].x = 600; });
  await hold(p, ['KeyG'], 80); await p.waitForTimeout(7500); await shot('s_result');
};
module.exports.pause = async (p, shot) => {
  await fight(p, 2, 3, 2);
  await p.keyboard.press('KeyP'); await p.waitForTimeout(300); await shot('s_pause');
  console.log('paused after P:', await p.evaluate(() => FF.game.paused));
  const f0 = await p.evaluate(() => FF.game.S.frame); await p.waitForTimeout(500); console.log('frames advanced while paused:', (await p.evaluate(() => FF.game.S.frame)) - f0);
  await p.keyboard.press('KeyP'); await p.waitForTimeout(200); console.log('paused after 2nd P:', await p.evaluate(() => FF.game.paused));
  await p.keyboard.press('Enter'); await p.waitForTimeout(200); console.log('paused after Enter:', await p.evaluate(() => FF.game.paused));
  await p.keyboard.press('Enter'); await p.waitForTimeout(200); console.log('after Enter on RESUME:', await p.evaluate(() => FF.game.paused));
  await p.keyboard.press('Escape'); await p.waitForTimeout(200); console.log('paused after Esc:', await p.evaluate(() => FF.game.paused));
};
