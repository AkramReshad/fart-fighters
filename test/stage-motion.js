const guardTicks = 120;
const reversal = guardTicks + 14;
const release = reversal + 12;
const scenes = [
  { name: 'movement', gap: 420, ticks: release + 26, keys: [[guardTicks, reversal, 'forward'], [reversal, release, 'back']] },
  { name: 'lows', gap: 130, ticks: 125, keys: [[7, 110, 'down'], [15, 18, 'punch'], [66, 69, 'kick']] },
  { name: 'jp', gap: 420, ticks: 82, keys: [[8, 11, 'up'], [25, 28, 'punch']] },
  { name: 'jk', gap: 420, ticks: 82, keys: [[8, 11, 'up'], [25, 28, 'kick']] },
  { name: 'interrupt', gap: 113, ticks: 74, keys: [[16, 19, 'kick']], rivalJabAt: 14 }
];

function controlsAt(scene, tick) {
  return scene.keys.filter(([start, end]) => start <= tick && tick < end).map(([, , key]) => key);
}

function stageSample(sim, match, tick, prior) {
  const [fighter, rival] = match.f;
  return {
    tick, state: fighter.st, move: fighter.mv, face: fighter.f, speed: fighter.vx, air: sim.airborne(fighter),
    interrupted: prior.move === 'kick' && prior.tick + 1 < sim.M.kick.hit[0].a[0] &&
      rival.mv === 'jab' && fighter.st === 'hit' && match.ev.some(event => event.k === 'hit' && event.v === 0 && !event.blk)
  };
}

function verifyStage(scene, rows, face) {
  const marks = [];
  let last = -1;
  function mark(label, predicate) {
    const index = rows.findIndex((row, i) => i > last && row.face === face && predicate(row, i));
    if (index < 0) throw Error('Missing ' + label + ' after tick ' + (rows[last]?.tick ?? 0));
    last = index;
    marks.push(label + '@' + rows[index].tick);
  }
  if (scene.name === 'movement') {
    const heldGuard = row => row.state === 'idle' && row.face === face && !row.air;
    const walking = (row, direction) => row?.state === 'walk' && row.speed * face * direction > 0;
    mark('held guard', row => row.tick === guardTicks && rows.slice(0, guardTicks).every(heldGuard));
    mark('forward walk', row => row.tick === guardTicks + 1 && walking(row, 1));
    mark('reversal', (row, i) => row.tick === reversal + 1 && walking(row, -1) && walking(rows[i - 1], 1));
    mark('brake', (row, i) => row.tick === release + 1 && row.state === 'idle' && row.speed === 0 && walking(rows[i - 1], -1));
  } else if (scene.name === 'lows') {
    mark('crouch', row => row.state === 'crouch');
    mark('low punch', row => row.move === 'cp' && !row.air);
    mark('crouch recovery', row => row.state === 'crouch');
    mark('sweep', row => row.move === 'sweep' && !row.air);
  } else if (scene.name === 'interrupt') {
    mark('kick startup', row => row.move === 'kick');
    mark('jab interrupts kick startup', row => row.interrupted);
    mark('hit recovery', row => row.state === 'idle');
  } else {
    mark('jump', row => row.state === 'jump' && row.air);
    mark(scene.name === 'jp' ? 'air jab' : 'air kick', row => row.move === scene.name && row.air);
    mark('landing recovery', row => row.state === 'idle' && !row.air);
  }
  return marks.join(', ');
}

function drawingAt(actor, pose, face) {
  const frame = actor.art.drawing(pose);
  if (!frame?.rect) return null;
  const cel = frame.clip + ':' + Math.abs(frame.number);
  return { key: cel + (face * Math.sign(frame.number) > 0 ? ' right' : ' left'), label: frame.poseId ?? cel };
}

function verifyPaint(ticks, selected, painted) {
  if (selected.size !== ticks || [...selected.values()].some(frame => !frame)) {
    throw Error('Incomplete selected drawing evidence (' + selected.size + '/' + ticks + ' ticks)');
  }
  if (!painted.size) throw Error('No player canvas paint evidence');
  let previous, gap = 0, time = 0;
  for (const [tick, frame] of painted) {
    if (!frame || frame.key !== selected.get(tick)?.key) throw Error('Selected and painted drawings differ at tick ' + tick);
    if (previous) {
      gap = Math.max(gap, tick - previous.tick);
      time = Math.max(time, frame.now - previous.now);
    }
    previous = { tick, now: frame.now };
  }
  const missed = [], boundary = [];
  for (let first = 1; first <= ticks;) {
    const frame = selected.get(first);
    let last = first, shown = painted.has(first);
    while (selected.get(last + 1)?.key === frame.key) shown = painted.has(++last) || shown;
    if (!shown) {
      const span = frame.label + '@' + first + (last === first ? '' : '–' + last);
      (first === 1 || last === ticks ? boundary : missed).push(span);
    }
    first = last + 1;
  }
  return ticks + ' sim / ' + painted.size + ' painted ticks, max paint gap ' +
    (gap ? gap + (gap === 1 ? ' tick / ' : ' ticks / ') + time.toFixed(1) + ' ms' : 'unavailable') +
    ', ' + (missed.length ? 'WARNING missed ' + missed.length + ' whole exposures (' + missed.join(', ') + ')' : '0 missed whole exposures') +
    (boundary.length ? ', WARNING unpainted scene boundary (' + boundary.join(', ') + ')' : '');
}

async function runStage() {
  const status = document.querySelector('#status');
  const frame = document.querySelector('iframe');
  const win = frame.contentWindow;
  const requested = new URLSearchParams(location.search).get('fighter') ?? 'bri';
  const ready = () => win.FF?.game?.screen === 'fight' && win.FF.game.actors.every(actor => actor.art.ready);
  async function until(predicate, description) {
    const deadline = performance.now() + 10000;
    while (!predicate()) {
      if (performance.now() > deadline) throw Error('Timed out waiting for ' + description);
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
  }
  await until(ready, 'built Bean Street practice');
  const { game, sim, anim, audio, stages } = win.FF;
  audio.setMuted(true);
  if (win.speechSynthesis) win.speechSynthesis.speak = () => {};
  const fighter = sim.CH.findIndex(character => character.id === requested);
  const rex = sim.CH.findIndex(character => character.id === 'rex');
  const stage = stages.findIndex(scene => scene.id === 'street');
  if (fighter < 0) throw Error('Unknown fighter ' + requested);
  if (rex < 0 || stage < 0) throw Error('Built Bean Street or Rex is unavailable');
  const trace = [];
  for (const face of [1, -1]) {
    const direction = face > 0 ? 'right' : 'left';
    const codes = { forward: face > 0 ? 'KeyD' : 'KeyA', back: face > 0 ? 'KeyA' : 'KeyD',
      up: 'KeyW', down: 'KeyS', punch: 'KeyF', kick: 'KeyG' };
    const held = new Set();
    const keyboard = (key, down) => {
      const code = codes[key];
      win.dispatchEvent(new win.KeyboardEvent(down ? 'keydown' : 'keyup', { code, key: code[3].toLowerCase(), bubbles: true }));
    };
    function controls(keys) {
      for (const key of held) if (!keys.includes(key)) { keyboard(key, false); held.delete(key); }
      for (const key of keys) if (!held.has(key)) { keyboard(key, true); held.add(key); }
    }
    for (const scene of scenes) {
      status.textContent = 'Playing ' + requested + ' facing ' + direction + ' · ' + scene.name;
      game.startFight(fighter, rex, stage, 'practice');
      game.setScreen('fight');
      const match = game.S;
      match.phase = 'fight';
      const [player, rival] = match.f;
      player.x = (sim.W - face * scene.gap) / 2;
      rival.x = sim.W - player.x;
      player.f = face;
      rival.f = -face;
      await until(ready, scene.name + ' fighter atlases');
      const start = match.frame;
      const rows = [];
      const selected = new Map(), painted = new Map();
      const actor = game.actors[0];
      const step = sim.step, advance = anim.advance, drawActor = anim.drawActor;
      let paints;
      sim.step = (state, input, opponent) => {
        const tick = state.frame - start;
        if (state !== match || tick >= scene.ticks) return step(state, input, opponent);
        const prior = { move: player.mv, tick: player.t };
        step(state, input, tick === scene.rivalJabAt ? sim.B.P : opponent);
        rows.push(stageSample(sim, match, tick + 1, prior));
        // Input was already sampled for this tick. Arm the game's regular
        // keyboard listeners for the next, even if a refresh runs two ticks.
        controls(controlsAt(scene, tick + 1));
      };
      try {
        anim.advance = function (body, fighter, state, hint) {
          advance.call(this, body, fighter, state, hint);
          const tick = state.frame - start;
          if (body === actor && state === match && tick > 0 && tick <= scene.ticks) {
            selected.set(tick, drawingAt(body, body.pose || anim.targetPose(fighter, state), body.presentation?.face ?? fighter.f));
          }
        };
        anim.drawActor = function (ctx, body, options) {
          drawActor.call(this, ctx, body, options);
          const tick = match.frame - start;
          if (body === actor && game.S === match && options.sx !== undefined && options.sy !== undefined &&
              tick > 0 && tick <= scene.ticks) {
            const frame = drawingAt(body, options.pose, options.face);
            painted.set(tick, frame && { ...frame, now: win.performance.now() });
          }
        };
        controls(controlsAt(scene, 0));
        await until(() => {
          if (game.S !== match || game.paused) throw Error('Training changed or paused');
          return rows.length === scene.ticks;
        }, direction + ' ' + scene.name);
        paints = verifyPaint(scene.ticks, selected, painted);
        trace.push(direction + ' ' + scene.name + ': ' + verifyStage(scene, rows, face) + '\n  ' + paints);
      } catch (error) {
        const observed = rows.filter((row, index) => {
          const prior = rows[index - 1];
          return row.state !== prior?.state || row.move !== prior?.move;
        }).map(row => (row.move ?? row.state) + '@' + row.tick).join(', ');
        throw Error([direction + ' ' + scene.name + ': ' + error.message,
          observed && 'Observed ' + observed, paints, ...trace].filter(Boolean).join('\n'));
      } finally {
        sim.step = step;
        anim.advance = advance;
        anim.drawActor = drawActor;
        controls([]);
      }
    }
  }
  status.textContent = 'PASS ' + requested + ' stage coverage\n' + trace.join('\n');
}

if (typeof module !== 'undefined') module.exports = { scenes, controlsAt, stageSample, verifyStage, verifyPaint };
else runStage().catch(error => { document.querySelector('#status').textContent = 'FAIL ' + error.message; });
