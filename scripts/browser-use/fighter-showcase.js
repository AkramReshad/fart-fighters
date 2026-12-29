const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { createServer } = require('node:http');
const { createWriteStream } = require('node:fs');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { dirname, extname, join, resolve } = require('node:path');
const { pipeline } = require('node:stream/promises');
const { parseArgs, promisify } = require('node:util');

const exec = promisify(execFile);
const repo = join(__dirname, '../..');
const usage = 'Usage: node scripts/browser-use/fighter-showcase.js --root <built-game-root> --fighter <id> --out <clip.mp4> [--opponent <id>]';

// Runs inside the standalone build served by this script.
async function captureShowcase(fighter, opponent, uploadPath) {
  const fps = 60;
  const width = 1280, height = 720;
  const raf = window.requestAnimationFrame.bind(window);
  const nextFrame = () => new Promise(raf);
  let capture = false, nextLoop, loopTime = 0;
  window.requestAnimationFrame = callback => {
    if (callback.name !== 'loop') return raf(callback);
    return raf(now => {
      if (capture) nextLoop = callback;
      else callback(loopTime = now);
    });
  };
  if (window.SpeechSynthesis) SpeechSynthesis.prototype.speak = () => {};

  async function until(predicate, description) {
    const timeout = performance.now() + 20000;
    while (!predicate()) {
      if (performance.now() > timeout) throw Error('Timed out waiting for ' + description);
      await nextFrame();
    }
  }

  async function post(suffix, body) {
    const response = await fetch(uploadPath + suffix, { method: 'POST', body });
    if (!response.ok) throw Error('Saving ' + suffix + ' returned HTTP ' + response.status);
  }

  async function run() {
    const ready = () => window.FF?.game?.screen === 'fight' && FF.game.actors.every(actor => actor.art.ready);
    await until(ready, 'the built Bean Street practice match');
    const { game, sim, audio, stages } = FF;
    audio.setMuted(true);
    const playerId = sim.CH.findIndex(entry => entry.id === fighter);
    const rivalId = sim.CH.findIndex(entry => entry.id === opponent);
    const street = stages.findIndex(entry => entry.id === 'street');
    if (playerId < 0 || rivalId < 0 || street < 0) throw Error('The build must contain ' + fighter + ', ' + opponent + ' and Bean Street');
    const { B, M } = sim;
    const { mv: specials } = sim.CH[playerId];
    const buttons = { left: B.L, right: B.R, up: B.U, down: B.D, punch: B.P, kick: B.K, special: B.S, super: B.X };
    const codes = { left: 'KeyA', right: 'KeyD', up: 'KeyW', down: 'KeyS', punch: 'KeyF', kick: 'KeyG', special: 'KeyH', super: 'KeyT' };
    const step = sim.step;
    const held = new Set();

    function press(code, down) {
      window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', {
        code, key: code.slice(3).toLowerCase(), bubbles: true, cancelable: true
      }));
    }

    function keys(names) {
      for (const name of held) {
        if (names.includes(name)) continue;
        press(codes[name], false);
        held.delete(name);
      }
      for (const name of names) {
        if (held.has(name)) continue;
        press(codes[name], true);
        held.add(name);
      }
    }

    function direction(name, face) {
      if (name === 'forward') return face === 1 ? 'right' : 'left';
      if (name === 'back') return face === 1 ? 'left' : 'right';
      return name;
    }

    function schedule(inputs, face, ticks) {
      return Array.from({ length: ticks }, (_, tick) => Array.from(new Set(inputs.flatMap(([start, end, ...names]) =>
        tick >= start && tick < end ? names.map(name => direction(name, face)) : []))));
    }

    function place(match, gap, face) {
      const [player, rival] = match.f;
      match.phase = 'fight';
      player.x = (sim.W - face * gap) / 2;
      rival.x = sim.W - player.x;
      player.f = face;
      rival.f = -face;
    }

    function observe(trace, match, tick, priorHp) {
      const [player, rival] = match.f;
      if (player.mv) trace.moves.add(player.mv);
      trace.states.add(player.st);
      trace.faces.add(player.f);
      if (rival.hp < priorHp) trace.hits.push(tick);
      for (const event of match.ev) {
        if (event.k === 'draftWaterHit' && event.i === 0 && !event.blocked) {
          trace.projectileHits.push({ tick, kind: event.kind, direction: Math.sign(event.vx) });
        }
      }
      if (player.st !== 'idle' || rival.st !== 'idle') trace.lastBusy = tick;
      // The first fighter's landing produces a floor-height event at its x.
      if (match.ev.some(event => event.k === 'land' && event.x === player.x)) trace.land = tick;
    }

    const traceFor = () => ({ moves: new Set(), states: new Set(), faces: new Set(), hits: [], projectileHits: [], lastBusy: 0 });
    const verify = (shot, trace) => (!shot.moves || shot.moves.every(move => trace.moves.has(move))) &&
      (!shot.states || shot.states.every(state => trace.states.has(state))) &&
      (!shot.cross || trace.faces.size === 2) && trace.hits.length >= (shot.contacts ?? 0) &&
      (!shot.landing || trace.projectileHits.some(hit => hit.kind === shot.landing)) &&
      (!shot.returning || [shot.face, -shot.face].every(direction =>
        trace.projectileHits.some(hit => hit.kind === shot.returning && hit.direction === direction)));

    function prepare(shot) {
      const inputs = schedule(shot.keys, shot.face, shot.limit);
      const foes = [new Map()];
      if (shot.counter) {
        for (const offset of [8, 15, 22, 28, 34, 40, 48, 54]) {
          for (const button of [B.P, B.S]) foes.push(new Map([[offset, button]]));
        }
      }
      const gaps = shot.gaps ?? [shot.gap];
      for (const foe of foes) {
        for (const gap of gaps) {
          const match = sim.newMatch(playerId, rivalId, street);
          place(match, gap, shot.face);
          match.f[0].mt = 100;
          const trace = traceFor();
          for (let tick = 0; tick < shot.limit; tick++) {
            const hp = match.f[1].hp;
            const input = inputs[tick].reduce((bits, name) => bits | buttons[name], 0);
            step(match, input, foe.get(tick) ?? 0);
            observe(trace, match, tick, hp);
            match.ev.length = 0;
          }
          const ticks = Math.max(shot.minimum ?? 0, trace.lastBusy + 20, (trace.hits.at(-1) ?? 0) + 22);
          if (ticks <= shot.limit && verify(shot, trace)) return { ...shot, gap, foe, inputs, ticks };
        }
      }
      throw Error('Unable to stage ' + shot.title + ' with the requested moves, contacts and recovery');
    }

    const shotForSpecial = (slot, face, gap, ...keysForMove) => {
      const move = M[specials[slot]];
      if (!move) throw Error('Missing player action for ' + slot);
      const projectile = move.spawn?.[0]?.k;
      const projectileData = sim.PK[projectile];
      const landing = move.landingBurst?.k;
      const returning = projectileData?.reverseAt ? projectile : null;
      const contacts = projectileData?.ownerMove ? projectileData.hits : landing || returning ? 2 : 1;
      const spacing = [gap, gap - 16, gap + 16, gap - 32, gap + 32];
      for (let fallback = 64; fallback <= 710; fallback += 14) spacing.push(fallback);
      return {
        title: move.nm + (face > 0 ? ' (right)' : ' (left)'), face, gaps: spacing,
        keys: [[27, 30, ...keysForMove]], moves: [specials[slot]], contacts, landing, returning,
        minimum: 92, limit: Math.max(300, move.dur + 180), gas: true, counter: slot === 'sb'
      };
    };

    const travel = {
      title: 'Guard, footwork and reversal', face: 1, gap: 520, minimum: 222, limit: 240,
      keys: [[56, 87, 'forward'], [98, 129, 'back'], [141, 159, 'forward'], [159, 174, 'back'], [189, 203, 'down']],
      states: ['idle', 'walk', 'crouch']
    };
    const standing = {
      title: 'Jab, follow-up and kick', face: 1, gaps: [78, 70, 62, 54], minimum: 106, limit: 200,
      keys: [[23, 26, 'punch'], [35, 38, 'punch'], [53, 56, 'kick']], moves: ['jab', 'jab2', 'kick'], contacts: 3
    };
    const low = {
      title: 'Crouch punch and sweep', face: -1, gaps: [99, 85, 72, 60], minimum: 125, limit: 220,
      keys: [[13, 76, 'down'], [25, 28, 'punch'], [39, 42, 'kick']], moves: ['cp', 'sweep'], contacts: 2
    };
    const cross = {
      title: 'Cross over and turn', face: 1, gaps: [112, 94, 78], minimum: 105, limit: 140,
      keys: [[20, 23, 'forward', 'up']], cross: true, states: ['jump']
    };
    const airAttack = (face, button, move) => ({
      title: button === 'punch' ? 'Jump-in punch' : 'Jump-in kick', face,
      gaps: [239, 253, 267, 281, 295, 309, 225, 211, 197, 183, 169],
      keys: [[18, 21, 'forward', 'up'], [45, 48, button]], moves: [move], contacts: 1, minimum: 106, limit: 210
    });

    const shots = [travel, standing, cross, low, airAttack(-1, 'punch', 'jp'), airAttack(1, 'kick', 'jk')];
    for (const face of [1, -1]) {
      shots.push(shotForSpecial('sn', face, 395, 'special'), shotForSpecial('ss', face, 215, 'forward', 'special'),
        shotForSpecial('sd', face, 105, 'down', 'special'), shotForSpecial('sb', face, 205, 'back', 'special'),
        shotForSpecial('sx', face, 380, 'super'));
    }
    const plan = shots.map(prepare);

    game.startFight(playerId, rivalId, street, 'practice');
    game.setScreen('fight');
    place(game.S, travel.gap, travel.face);
    await until(() => ready() && game.S.frame > 0, fighter + ' and ' + opponent + ' stage draw');
    capture = true;

    const gameCanvas = document.querySelector('#game');
    const crop = new OffscreenCanvas(width, height);
    const context = crop.getContext('2d', { alpha: false });
    if (!window.VideoEncoder) throw Error('Chromium WebCodecs VideoEncoder is unavailable');
    const { supported, config } = await VideoEncoder.isConfigSupported({
      codec: 'vp8', width, height, framerate: fps, bitrate: 10_000_000, latencyMode: 'quality'
    });
    if (!supported) throw Error('Chromium could not configure the VP8 encoder');
    const total = plan.reduce((sum, shot) => sum + shot.ticks, 0);
    const header = new DataView(new ArrayBuffer(32));
    header.setUint32(0, 0x444b4946); // DKIF
    header.setUint16(6, 32, true);
    header.setUint32(8, 0x56503830); // VP80
    header.setUint16(12, width, true);
    header.setUint16(14, height, true);
    header.setUint32(16, fps, true);
    header.setUint32(20, 1, true);
    header.setUint32(24, total, true);
    const packets = [header.buffer];
    let encoderError;
    const encoder = new VideoEncoder({
      error(error) { encoderError = error; },
      output(chunk) {
        const index = Math.round(chunk.timestamp * fps / 1e6);
        if (packets.length !== index + 1) {
          encoderError = Error('Unexpected presentation frame ' + index + ' after ' + (packets.length - 2));
          return;
        }
        const packet = new Uint8Array(12 + chunk.byteLength);
        const fields = new DataView(packet.buffer);
        fields.setUint32(0, chunk.byteLength, true);
        fields.setBigUint64(4, BigInt(index), true);
        chunk.copyTo(packet.subarray(12));
        packets.push(packet);
      }
    });
    const chapters = [];
    let index = 0;
    try {
      encoder.configure(config);
      for (const shot of plan) {
        game.startFight(playerId, rivalId, street, 'practice');
        game.setScreen('fight');
        const match = game.S;
        place(match, shot.gap, shot.face);
        const trace = traceFor();
        const start = index;
        sim.step = (state, player, opponentInput) => {
          const tick = state.frame;
          const hp = state.f[1].hp;
          step(state, player, shot.foe.get(tick) ?? opponentInput);
          observe(trace, state, tick, hp);
        };
        for (let tick = 0; tick < shot.ticks; tick++) {
          await until(() => nextLoop && encoder.encodeQueueSize < 2, shot.title + ' refresh');
          if (encoderError) throw encoderError;
          const callback = nextLoop;
          nextLoop = null;
          keys(shot.inputs[tick]);
          if (shot.gas && tick === 18) { press('KeyQ', true); press('KeyQ', false); }
          callback(loopTime += 1000 / fps);
          if (match !== game.S || match.frame !== tick + 1 || game.paused) throw Error('Unexpected simulation advance in ' + shot.title + ' at tick ' + tick);
          if (gameCanvas.width < width || gameCanvas.height !== height) throw Error('Unexpected game canvas size ' + gameCanvas.width + '×' + gameCanvas.height);
          context.drawImage(gameCanvas, (gameCanvas.width - 1281) / 2, 0, width, height, 0, 0, width, height);
          const timestamp = Math.round(index * 1e6 / fps);
          const frame = new VideoFrame(crop, { timestamp, alpha: 'discard' });
          try { encoder.encode(frame, { keyFrame: index === start || index % 120 === 0 }); }
          finally { frame.close(); }
          index++;
        }
        keys([]);
        sim.step = step;
        if (!verify(shot, trace) || trace.lastBusy > shot.ticks - 14) {
          throw Error('Stage proof failed for ' + shot.title + ' (moves ' + [...trace.moves] + ', hits ' + trace.hits + ', last action ' + trace.lastBusy + ')');
        }
        chapters.push({ title: shot.title, start, end: index, face: shot.face, gap: shot.gap,
          hits: trace.hits.map(tick => start + tick),
          projectileHits: trace.projectileHits.map(hit => ({ ...hit, tick: start + hit.tick })),
          ...(trace.land !== undefined && { land: start + trace.land }) });
      }
      await encoder.flush();
      if (encoderError) throw encoderError;
      if (packets.length !== total + 1) throw Error('Encoded ' + (packets.length - 1) + ' frames of ' + total);
      await post('/frames', new Blob(packets, { type: 'video/x-ivf' }));
      await post('/report', JSON.stringify({ total, fps, chapters }));
    } finally {
      if (encoder.state !== 'closed') encoder.close();
      keys([]);
      sim.step = step;
    }
  }

  try {
    await run();
    document.documentElement.dataset.showcase = 'done';
  } catch (error) {
    console.error(error);
    await post('/error', error.stack || String(error));
    document.documentElement.dataset.showcase = 'failed';
  }
}

async function serve(build, work, fighter, opponent) {
  const html = await fs.readFile(build, 'utf8');
  if (!html.includes('<body>')) throw Error('Expected a standalone Fart Fighters build at ' + build);
  const page = html.replace('<body>', '<body>\n<script src="/showcase.js"></script>');
  const uploadPath = '/' + randomUUID();
  const script = `(${captureShowcase})(${JSON.stringify(fighter)}, ${JSON.stringify(opponent)}, ${JSON.stringify(uploadPath)});`;
  const limits = { '/frames': 80_000_000, '/report': 20_000, '/error': 20_000 };
  const server = createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page);
      return;
    }
    if (req.method === 'GET' && req.url === '/showcase.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(script);
      return;
    }
    if (req.url === '/favicon.ico') { res.writeHead(204).end(); return; }
    const suffix = req.url.startsWith(uploadPath) ? req.url.slice(uploadPath.length) : '';
    const limit = limits[suffix];
    if (req.method !== 'POST' || !limit) { res.writeHead(404).end(); return; }
    const length = Number(req.headers['content-length']);
    if (!Number.isSafeInteger(length) || length <= 0 || length > limit) { res.writeHead(413).end(); return; }
    try {
      await pipeline(req, createWriteStream(join(work, suffix.slice(1)), { flags: 'wx' }));
      res.writeHead(204).end();
    } catch (error) {
      res.writeHead(500).end(error.code ?? 'Write failed');
    }
  });
  await new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', done);
  });
  return server;
}

async function main() {
  const { values } = parseArgs({ options: {
    root: { type: 'string' }, fighter: { type: 'string' }, out: { type: 'string' }, opponent: { type: 'string' },
    help: { type: 'boolean' }
  } });
  if (values.help) { console.log(usage); return; }
  const { root, fighter, out, opponent = fighter === 'rex' ? 'gas' : 'rex' } = values;
  const valid = id => /^[a-z][a-z0-9]*$/.test(id);
  if (!root || !fighter || !out || !valid(fighter) || !valid(opponent) || opponent === fighter || extname(out) !== '.mp4') throw Error(usage);
  const destination = resolve(out);
  const build = resolve(root, 'dist/fart-fighters.html');
  await fs.mkdir(dirname(destination), { recursive: true });
  const workspace = await fs.mkdtemp(join(tmpdir(), 'fighter-showcase-browser-'));
  const cancel = new AbortController();
  const stop = signal => {
    process.exitCode = signal === 'SIGINT' ? 130 : 143;
    cancel.abort();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  const browser = async (command, ...args) => {
    try {
      const { stdout } = await exec('browser-use', ['--json', command, workspace, ...args], {
        cwd: repo, timeout: command === 'locator-read' ? 245000 : 45000, killSignal: 'SIGKILL',
        signal: command === 'open' || command === 'clean' ? undefined : cancel.signal
      });
      const result = JSON.parse(stdout);
      if (!result.ok) throw Error(result.error);
      return result.data;
    } catch (error) {
      throw Error(`browser-use ${command} failed. ${error.stdout || error.stderr || error.message}`);
    }
  };
  let server, work, opened;
  try {
    work = await fs.mkdtemp(join(dirname(destination), '.fighter-showcase-'));
    await fs.copyFile(join(repo, 'browser.config.mjs'), join(workspace, 'browser.config.mjs'));
    server = await serve(build, work, fighter, opponent);
    opened = true;
    const { current } = await browser('open', `http://127.0.0.1:${server.address().port}/index.html#bean-street`, '--no-summary');
    const page = ['--page', current.pageId];
    await browser('locator-read', ...page, '--selector', 'html[data-showcase]', '--operation', 'innerText', '--timeout-ms', '240000');
    const problem = await fs.readFile(join(work, 'error'), 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (problem) throw Error(problem);
    await browser('assert-no-page-errors', ...page);
    await browser('clean');
    opened = false;
    const report = JSON.parse(await fs.readFile(join(work, 'report'), 'utf8'));
    const escape = title => title.replace(/[\\=;#\n]/g, '\\$&');
    const chapters = report.chapters.map(({ title, start, end }) =>
      `[CHAPTER]\nTIMEBASE=1/${report.fps}\nSTART=${start}\nEND=${end}\ntitle=${escape(title)}\n`);
    const metadata = join(work, 'chapters.txt');
    await fs.writeFile(metadata, [';FFMETADATA1\n', ...chapters].join(''));
    const video = join(work, 'showcase.mp4');
    await exec('ffmpeg', ['-v', 'error', '-nostdin', '-filter_threads', '1', '-threads', '1', '-f', 'ivf', '-i', join(work, 'frames'),
      '-f', 'ffmetadata', '-i', metadata, '-map', '0:v:0', '-map_chapters', '1', '-an', '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p', '-preset', 'fast', '-crf', '16', '-threads', '1', '-movflags', '+faststart', video], { timeout: 180000, signal: cancel.signal });
    cancel.signal.throwIfAborted();
    await fs.rename(video, destination);
    console.log(JSON.stringify({ video: destination, fighter, opponent, ...report }, null, 2));
  } finally {
    if (opened) await browser('clean').catch(error => console.error(error.message));
    if (server) { server.closeAllConnections(); await new Promise(done => server.close(done)); }
    await fs.rm(workspace, { recursive: true, force: true });
    if (work) await fs.rm(work, { recursive: true, force: true });
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

main().catch(error => { console.error(error.message); process.exitCode ||= 1; });
