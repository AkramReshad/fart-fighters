const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../src/sim.js');
const { B, CH, W, GY, XL, XR, M, newMatch, snapshot, step } = FF.sim;
const roster = id => CH.findIndex(c => c.id === id);

function open(id, slot, gap, side = 0) {
  const ch = roster(id);
  const match = newMatch(side ? 0 : ch, side ? ch : 0, 0);
  const f = match.f[side], rival = match.f[1 - side];
  f.x = (W - f.f * gap) / 2;
  rival.x = W - f.x;
  f.mt = 100;
  match.phase = 'fight';
  const button = { sn: B.S, ss: B.S | (side ? B.L : B.R), sd: B.S | B.D, sb: B.S | (side ? B.R : B.L), sx: B.X }[slot];
  step(match, side ? 0 : button, side ? button : 0);
  assert.equal(f.mv, CH[ch].mv[slot]);
  return match;
}

function play(match, ticks, watch) {
  for (let i = 0; i < ticks; i++) {
    match.ev.length = 0;
    step(match, 0, 0);
    watch?.(match, i);
  }
}

// Standing target distances, chosen for the actual attack. A cushion or a
// point-blank vent needs contact range. A ricochet needs room to bounce.
const ranges = {
  wiz: { sn: 420, ss: 250, sd: 280, sb: 320, sx: 330 },
  hip: { sn: 400, ss: 195, sd: 195, sb: 320, sx: 330 },
  bee: { sn: 450, ss: 315, sd: 140, sb: 320, sx: 330 },
  bot: { sn: 405, ss: 316, sd: 114, sb: 100, sx: 330 },
  pep: { sn: 335, ss: 315, sd: 265, sb: 180, sx: 330 },
  pin: { sn: 375, ss: 330, sd: 220, sb: 320, sx: 330 },
  bri: { sn: 400, ss: 273, sd: 119, sb: 320, sx: 330 },
  sku: { sn: 250, ss: 300, sd: 119, sb: 320, sx: 330 },
  hon: { sn: 330, ss: 310, sd: 245, sb: 100, sx: 330 },
  mag: { sn: 351, ss: 280, sd: 210, sb: 320, sx: 330 }
};
for (const [id, attacks] of Object.entries(ranges)) {
  test(id + ' spends gas, connects and recovers on both sides of a saved fight', () => {
    for (const [slot, gap] of Object.entries(attacks)) {
      const superMove = slot === 'sx';
      const damage = [];
      for (const side of [0, 1]) {
        const match = open(id, slot, gap, side);
        const fighter = match.f[side], rival = match.f[1 - side];
        assert.equal(fighter.mt, 100 - M[fighter.mv].cost);
        play(match, superMove ? 64 : 20);
        const restored = snapshot(match);
        play(match, 230);
        play(restored, 230);
        assert.deepEqual(snapshot(match), snapshot(restored));
        assert.equal(fighter.st, 'idle');
        assert.equal(fighter.y, GY);
        assert.equal(fighter.hp, 100);
        const dealt = 100 - rival.hp;
        const minimum = slot === 'sb' ? 7 : 5;
        assert.ok(superMove ? dealt > 24 && dealt < 44 : dealt >= minimum && dealt < 19, slot + ' dealt ' + dealt);
        damage.push(dealt);
      }
      assert.equal(damage[0], damage[1]);
    }
  });
}

test('Royal Flush opens in front of Gasdini and fires a delayed blast across mid-range', () => {
  const match = open('wiz', 'sb', 380);
  const caster = match.f[0].x;
  play(match, 8);
  const portal = match.pr.find(p => p.k === 'portal');
  assert.ok(portal, 'portal should open on reaction');
  assert.ok(portal.x > caster && portal.x - caster < 160);
  const initial = portal.x;
  play(match, 20);
  assert.equal(portal.x, initial);
  assert.equal(match.f[1].hp, 100);
  play(match, 30);
  assert.ok(match.f[1].hp < 100);
});

test('Royal Flush reflects an incoming projectile back at the shooter before firing', () => {
  const match = newMatch(CH.findIndex(c => c.id === 'wiz'), 0, 0);
  match.phase = 'fight';
  match.f[0].x = 400; match.f[1].x = 710;
  match.f[0].mt = match.f[1].mt = 100;
  step(match, 0, B.S);
  play(match, 15);
  step(match, B.L | B.S, 0);
  let reflected = false, hitByBall = false;
  play(match, 45, ({ f, pr, ev }) => {
    const ball = pr.find(p => p.k === 'ball');
    if (ball && ball.o === 0 && ball.source === 1 && ball.vx > 0) reflected = true;
    if (reflected && !pr.some(p => p.k === 'flush') && ev.some(e => e.k === 'hit' && e.v === 1) && f[1].hp < 100) {
      hitByBall = true;
    }
  });
  assert.ok(reflected);
  assert.ok(hitByBall);
  assert.equal(match.f[0].hp, 100);
});

test('punching Royal Flush before it shoots triggers mirror knockback and cancels the shot', () => {
  const match = open('wiz', 'sb', 140);
  play(match, 8);
  const attackerX = match.f[1].x;
  step(match, 0, B.P);
  let shotFlush = false;
  play(match, 30, ({ pr }) => {
    if (pr.some(p => p.k === 'flush')) shotFlush = true;
  });
  assert.equal(match.f[0].hp, 100);
  assert.ok(match.f[1].hp < 100);
  assert.ok(match.f[1].x > attackerX + 40);
  assert.equal(shotFlush, false);
  assert.equal(match.pr.some(p => p.k === 'portal'), false);
});

test('punching Royal Flush after it fires does not trigger mirror knockback', () => {
  const match = open('wiz', 'sb', 460);
  play(match, 30);
  const portal = match.pr.find(p => p.k === 'portal');
  assert.ok(portal && portal.t >= FF.sim.PK.portal.fire);
  match.pr = match.pr.filter(p => p.k === 'portal');
  match.f[1].x = portal.x + 60;
  const attackerX = match.f[1].x;
  let armored = false;
  step(match, 0, B.P);
  play(match, 8, ({ ev }) => {
    if (ev.some(e => e.k === 'armor')) armored = true;
  });
  assert.equal(armored, false);
  assert.equal(match.f[1].hp, 100);
  assert.equal(match.f[1].x, attackerX);
});

test('Bubble Lift launches a standing rival and vents the rear as Hiccup burps', () => {
  const match = open('hip', 'sb', 340);
  let vented = false, height = 0;
  play(match, 75, ({ f, ev }) => {
    if (ev.some(e => e.k === 'burp')) vented = ev.some(e => e.k === 'fart');
    height = Math.max(height, GY - f[1].y);
  });
  assert.ok(vented);
  assert.ok(height > 175);
});

test('Honey Hunt releases two helpers from the hive and commits their final approach', () => {
  const match = open('bee', 'sb', 510);
  let count = 0;
  const committed = new Set();
  play(match, 105, ({ f, pr }) => {
    for (const p of pr) {
      if (p.k !== 'drone') continue;
      if (p.t === 1) { count++; assert.ok(p.x < f[0].x); }
      if (p.committed) committed.add(p);
    }
  });
  assert.equal(count, 2);
  assert.equal(committed.size, 2);
});

test('Sky Press connects from the air and leaves no landing quake', () => {
  const match = open('pep', 'sd', 240);
  let impact;
  play(match, 92, ({ f, pr, ev }) => {
    assert.equal(pr.some(p => p.k === 'quake'), false);
    if (ev.some(e => e.k === 'hit')) impact = f[0].y;
  });
  assert.ok(impact < GY - 90);
  assert.equal(match.f[0].y, GY);
});

test('Bean Ball hops off the pavement before it catches a distant opponent', () => {
  const match = open('pin', 'sb', 330);
  let bounced = false;
  play(match, 60, ({ pr, f }) => {
    if (pr.some(p => p.k === 'bean' && p.vy < 0) && f[1].hp === 100) bounced = true;
  });
  assert.ok(bounced);
  assert.ok(match.f[1].hp < 100);
});

test('Smoke Swap turns into a front attack when the rival has no space behind', () => {
  for (const side of [0, 1]) {
    const match = open('sku', 'sb', 240, side);
    const f = match.f[side], o = match.f[1 - side], dir = f.f;
    o.x = side ? XL : XR;
    play(match, 30);
    assert.equal(f.f, dir);
    assert.ok((o.x - f.x) * dir > 0);
    assert.ok(o.hp < 100);
  }
});

test('a full Baker’s Dozen launches thirteen individual pastries', () => {
  const match = open('bri', 'sx', 475);
  const pastries = new Set();
  play(match, 180, ({ pr }) => {
    for (const p of pr) if (p.k === 'pastry') pastries.add(p);
  });
  assert.equal(pastries.size, 13);
});

test('the return shield preserves the original caster for a reflected shot', () => {
  const match = open('bot', 'sb', 340);
  match.f[1].ch = roster('pin');
  step(match, 0, B.S);
  let reflection = false;
  play(match, 100, ({ pr }) => {
    for (const p of pr) if (p.o === 0 && p.k === 'slug') {
      assert.equal(p.source, 1);
      assert.ok(p.vx > 0);
      reflection = true;
    }
  });
  assert.ok(reflection);
  assert.equal(match.f[0].hp, 100);
  assert.ok(match.f[1].hp < 100);
});

test('a reflected Lava Lob leaves visible fire credited to PU 3000', () => {
  const match = newMatch(roster('bot'), roster('mag'), 0);
  match.phase = 'fight';
  match.f[0].x = 440;
  match.f[1].x = 840;
  step(match, B.L | B.S, B.S);
  play(match, 55);
  const flame = match.pr.find(p => p.k === 'flame');
  assert.ok(flame);
  assert.equal(flame.o, 0);
  assert.equal(flame.source, 1);
});

test('a normal hit interrupts each unarmored opening before its first shot', () => {
  for (const id of Object.keys(ranges)) {
    const match = open(id, 'sn', 105);
    const [f, other] = match.f;
    const launch = M[f.mv].spawn[0].t;
    step(match, 0, B.P);
    play(match, launch + 15);
    assert.ok(f.hp < 100, id);
    assert.equal(other.hp, 100, id);
    assert.equal(match.pr.length, 0, id);
  }
});
test('one hit spends a ground burst without cutting its animation short', () => {
  for (const [id, slot, gap, kind] of [
    ['mag', 'sb', 415, 'vent'], ['hip', 'sd', 178, 'mud'], ['hon', 'sb', 100, 'pad']
  ]) {
    const match = open(id, slot, gap);
    let impacts = 0, after = 0;
    play(match, 120, ({ ev, pr, stop }) => {
      if (ev.some(e => e.k === 'hit' && e.v === 1)) impacts++;
      if (impacts && !stop && pr.some(p => p.k === kind && p.hits === 0)) after++;
    });
    assert.equal(impacts, 1, kind + ' hit count');
    assert.ok(after >= 4, kind + ' disappeared at impact');
    assert.equal(match.pr.length, 0, kind + ' never cleared');
  }
});

test('marks and Smoke Swap use the same moving target in either player slot', () => {
  for (const [id, slot, kind, offset] of [
    ['mag', 'sb', 'vent', 0], ['mag', 'sx', 'meteor', 0],
    ['sku', 'sx', 'stink', 0], ['sku', 'sb', 'cross', 110]
  ]) for (const side of [0, 1]) {
    const match = open(id, slot, 560, side);
    const f = match.f[side], other = match.f[1 - side], dir = f.f;
    const walk = dir > 0 ? B.L : B.R;
    let confirmed = false;
    for (let t = 0; t < 90; t++) {
      step(match, side ? walk : 0, side ? 0 : walk);
      const shot = match.pr.find(p => p.k === kind);
      if (kind === 'cross' ? f.f === dir : !shot) continue;
      const x = kind === 'cross' ? f.x : kind === 'stink' ? shot.target : shot.x;
      assert.equal(x, other.x + dir * offset, id + ' ' + slot + ' from slot ' + side);
      confirmed = true;
      break;
    }
    assert.ok(confirmed, kind);
  }
});
