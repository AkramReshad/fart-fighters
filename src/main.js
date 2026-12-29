// ===== FART FIGHTERS — screens, input, CPU opponent, main loop =====
// Everything is drawn in 1280x720 logical units onto a 427x240 arcade-resolution screen (1 pixel = 3 units).
(function () {
  const FF = window.FF, sim = FF.sim, fx = FF.fx, anim = FF.anim, CH = sim.CH, M = sim.M, B = sim.B, W = sim.W, H = sim.H, GY = sim.GY;
  const LW = 427, LH = 240, PX = 3, MAXW = 561;
  // On screens wider than 16:9 the canvas grows sideways (VW pixels) and shows more of the stage;
  // the fight, HUD and menus stay in the middle 427 pixels. OX = how far that middle sits from the left edge.
  let VW = LW, OX = 0;
  const view = FF.view = { x0: 0, w: LW * PX };
  const canvas = document.getElementById('game');
  canvas.width = LW; canvas.height = LH;
  const mainCtx = canvas.getContext('2d', { willReadFrequently: true });
  let ctx = mainCtx;
  const layer = document.createElement('canvas'); layer.width = LW; layer.height = LH;
  const lctx = layer.getContext('2d', { willReadFrequently: true });
  const sbuf = document.createElement('canvas'); sbuf.width = LW + 14; sbuf.height = LH + 10; // the stage, with a little bleed for screen shake
  const sctx = sbuf.getContext('2d');
  const AU = () => FF.audio || { sfx() {}, fart() {}, say() {}, music() {}, unlock() {}, setMuted() {}, isMuted() { return false; } };
  const txt = fx.txt, big = fx.bigText, snap = fx.snap;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const INK = '#110011', BONE = '#ffffee', GAS = '#bbff33', GOLD = '#ffcc22', RED = '#ff5533', BLUE = '#44aaff', GREY = '#bbbbcc', DIM = '#8888aa';
  const LOGO = ['#ffffff', '#ffff99', '#ffdd33', '#ff9911', '#992200', '#ffbb33', '#ffee99'];

  // ---------- screen sizing ----------
  let startup = null;
  function drawStartup() {
    const scale = canvas.height / H;
    mainCtx.setTransform(scale, 0, 0, scale, -view.x0 * scale, 0);
    mainCtx.clearRect(view.x0, 0, view.w, H);
    txt(mainCtx, startup, 640, 360, 26, GAS, 'center');
  }
  function resize() {
    const box = canvas.parentElement.parentElement;
    let s = Math.max(0.5, Math.min(box.clientWidth / LW, box.clientHeight / LH));
    const si = Math.floor(s); if (si >= 2 && si / s > 0.84) s = si;
    let vw = Math.max(LW, Math.min(MAXW, Math.floor(box.clientWidth / s))); if ((vw - LW) % 2) vw--;
    if (vw !== VW) { VW = vw; OX = (VW - LW) / 2; canvas.width = VW * (detailedFrame ? PX : 1); layer.width = VW; view.x0 = -OX * PX; view.w = VW * PX; }
    canvas.style.width = Math.floor(VW * s) + 'px'; canvas.style.height = Math.floor(LH * s) + 'px';
    canvas.parentElement.style.setProperty('--px', s + 'px');
    if (startup) drawStartup();
  }
  window.addEventListener('resize', resize);

  // ---------- sprite layer: fighters are drawn here, then given hard pixel edges ----------
  function beginSprites() {
    if (detailedFrame) return;
    lctx.setTransform(1, 0, 0, 1, 0, 0); lctx.clearRect(0, 0, VW, LH);
    lctx.setTransform(mainCtx.getTransform()); lctx.globalAlpha = 1; lctx.imageSmoothingEnabled = false;
    ctx = lctx;
  }
  function endSprites() {
    if (detailedFrame) return;
    const img = lctx.getImageData(0, 0, VW, LH), d = img.data;
    for (let i = 3; i < d.length; i += 4) d[i] = d[i] > 105 ? 255 : 0;
    lctx.putImageData(img, 0, 0);
    ctx = mainCtx;
    mainCtx.save(); mainCtx.setTransform(1, 0, 0, 1, 0, 0); mainCtx.globalAlpha = 1; mainCtx.drawImage(layer, 0, 0); mainCtx.restore();
  }
  // final pass: 16 levels per channel with ordered dithering, like a late-80s arcade board
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5], QLUT = new Uint8ClampedArray(256 + 32);
  for (let v = 0; v < QLUT.length; v++) QLUT[v] = Math.max(0, Math.min(255, Math.round((v - 16) / 17) * 17));
  function arcadePalette() {
    const img = mainCtx.getImageData(0, 0, VW, LH), d = img.data;
    let i = 0;
    for (let y = 0; y < LH; y++) for (let x = 0; x < VW; x++) {
      const t = BAYER[((y & 3) << 2) | (x & 3)] + 8; // -8..+7 around the table's +16 offset
      d[i] = QLUT[d[i] + t]; d[i + 1] = QLUT[d[i + 1] + t]; d[i + 2] = QLUT[d[i + 2] + t]; d[i + 3] = 255; i += 4;
    }
    mainCtx.putImageData(img, 0, 0);
  }

  // ---------- input ----------
  const keys = new Set();
  const taps = [];
  let held = 0, sampled = 0, lastPress = 0;
  const MAP_A = { L: ['KeyA'], R: ['KeyD'], U: ['KeyW'], D: ['KeyS'], P: ['KeyF'], K: ['KeyG'], S: ['KeyH'], X: ['KeyT'] };
  const MAP_B = { L: ['ArrowLeft'], R: ['ArrowRight'], U: ['ArrowUp'], D: ['ArrowDown'], P: ['KeyJ', 'Numpad1'], K: ['KeyK', 'Numpad2'], S: ['KeyL', 'Numpad3'], X: ['KeyI', 'Numpad0'] };
  function mapBits(m) {
    let b = 0;
    for (const k in m) for (const code of m[k]) if (keys.has(code)) { b |= B[k]; break; }
    return b;
  }
  function pads() { const all = navigator.getGamepads ? navigator.getGamepads() : [], list = []; for (const p of all) if (p && p.connected) list.push(p); return list; }
  function padBits(p) {
    if (!p) return 0;
    let b = 0; const bt = (n) => p.buttons[n] && p.buttons[n].pressed, ax = p.axes;
    if (bt(14) || ax[0] < -0.5) b |= B.L; if (bt(15) || ax[0] > 0.5) b |= B.R;
    if (bt(12) || ax[1] < -0.6) b |= B.U; if (bt(13) || ax[1] > 0.6) b |= B.D;
    if (bt(2)) b |= B.P; if (bt(0)) b |= B.K; if (bt(1) || bt(3)) b |= B.S; if (bt(5) || bt(7) || bt(4) || bt(6)) b |= B.X;
    return b;
  }
  function clean(b) { if ((b & 3) === 3) b &= ~3; if ((b & 12) === 12) b &= ~8; return b; }
  function keyboard() { return mapBits(MAP_A) | mapBits(MAP_B) | (keys.has('Space') ? B.X : 0); }
  function resetInputs() { taps.length = 0; held = sampled = 0; }
  function observeInputs() {
    // Snapshot every device together. Adding live gamepad buttons to a
    // previously released touch or key would invent a throw.
    // Age stalled network input in game ticks. A slow render must never
    // discard a tap that has yet to get its first simulation step.
    if (taps.length && tick - lastPress > 7) taps.length = 0;
    const before = held;
    held = keyboard() | padBits(pads()[0]) | (FF.touch?.peek() || 0);
    const pressed = held & ~before;
    if (!pressed) return;
    const previous = taps.length ? taps[taps.length - 1] : sampled;
    // Extend a pending chord only if the keys were physically down together.
    if (taps.length && previous === before && (held & before) === before) taps.pop();
    else if (previous & pressed) taps.push(before); // release between two fast taps
    taps.push(held);
    lastPress = tick;
    if (taps.length > 4) taps.splice(0, taps.length - 4); // bound input during network stalls
  }
  function soloBits() {
    observeInputs();
    sampled = taps.length ? taps.shift() : held;
    return clean(sampled);
  }
  FF.touch?.onInput(observeInputs);

  // menu actions: [action, player, isStartButton]
  const NAV = { KeyW: ['up', 0], KeyS: ['down', 0], KeyA: ['left', 0], KeyD: ['right', 0], KeyF: ['ok', 0], KeyH: ['ok', 0], KeyG: ['back', 0],
    ArrowUp: ['up', 1], ArrowDown: ['down', 1], ArrowLeft: ['left', 1], ArrowRight: ['right', 1], KeyJ: ['ok', 1], KeyL: ['ok', 1], KeyK: ['back', 1],
    Enter: ['ok', -1, 1], NumpadEnter: ['ok', -1, 1], Space: ['ok', -1], Escape: ['esc', -1], Backspace: ['esc', -1], KeyP: ['pause', -1] };
  let navQ = [];
  let rawKey = null; // screens that want typed characters
  window.addEventListener('keydown', function (e) {
    if (startup || e.ctrlKey || e.metaKey || e.altKey) return;
    AU().unlock();
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Backspace', 'Tab'].indexOf(e.code) >= 0) e.preventDefault();
    if (e.repeat) { if (rawKey && e.code === 'Backspace') rawKey(e); return; }
    if (mode === 'practice' && screen === 'fight' && !paused) {
      if (e.code === 'KeyR') { resetTraining(); return; }
      if (S.phase === 'fight' && e.code === 'KeyC') { toggleCpu(); return; }
      if (S.phase === 'fight' && e.code === 'KeyQ') { fillTank(); return; }
    }
    keys.add(e.code);
    if (screen === 'fight' && !paused) observeInputs();
    if (e.code === 'KeyM' && !rawKey) { toggleSound(); return; }
    if (rawKey && rawKey(e)) return;
    const n = NAV[e.code]; if (n) navQ.push({ a: n[0], pl: n[1], st: !!n[2] });
  });
  window.addEventListener('keyup', function (e) {
    keys.delete(e.code);
    if (screen === 'fight' && !paused) observeInputs();
  });
  window.addEventListener('blur', function () {
    keys.clear(); resetInputs();
    if (screen !== 'fight' || online() || !S) return;
    sim.clearAttackBuffer(S.f[0]);
    if (S.phase === 'fight') { paused = true; pauseSel = 0; hot = []; }
  });
  let padPrev = [0, 0], padStart = [false, false];
  function pollPadNav(syncOnly = false) {
    const list = pads();
    for (let i = 0; i < 2; i++) {
      const b = padBits(list[i]), ed = b & ~padPrev[i];
      const st = !!list[i]?.buttons[9]?.pressed, startPressed = st && !padStart[i];
      padPrev[i] = b; padStart[i] = st;
      if (syncOnly) continue;
      if (startPressed) navQ.push({ a: 'pause', pl: i });
      if (!ed) continue;
      AU().unlock();
      if (ed & B.U) navQ.push({ a: 'up', pl: i }); if (ed & B.D) navQ.push({ a: 'down', pl: i });
      if (ed & B.L) navQ.push({ a: 'left', pl: i }); if (ed & B.R) navQ.push({ a: 'right', pl: i });
      if (ed & (B.K | B.P)) navQ.push({ a: 'ok', pl: i }); if (ed & B.S) navQ.push({ a: 'back', pl: i });
    }
  }
  // mouse
  let hot = [], mouse = { x: -1, y: -1 }, mouseDirty = false;
  function toGame(e) {
    const { x, y } = FF.touch.point(e, canvas);
    return { x: x / canvas.clientWidth * view.w + view.x0, y: y / canvas.clientHeight * H };
  }
  canvas.addEventListener('pointermove', function (e) { mouse = toGame(e); mouseDirty = true; });
  canvas.addEventListener('pointerdown', function (e) {
    if (startup || e.button !== 0) return;
    AU().unlock(); mouse = toGame(e);
    for (let i = hot.length - 1; i >= 0; i--) { const h = hot[i]; if (mouse.x >= h.x && mouse.x <= h.x + h.w && mouse.y >= h.y && mouse.y <= h.y + h.h) { h.fn(); return; } }
  });
  function hotspot(x, y, w, h, fn, hover) { hot.push({ x: x, y: y, w: w, h: h, fn: fn }); if (hover && mouseDirty && mouse.x >= x && mouse.x <= x + w && mouse.y >= y && mouse.y <= y + h) hover(); }

  // ---------- global state ----------
  let tick = 0, screen = 'title', mode = 'cpu', cpuLevel = 1;
  let S = null, actors = [null, null], ghosts = [null, null], stage = 0, paused = false, pauseSel = 0;
  const makeDustStats = () => ({ emitted: 0, total: 0 });
  const makeTelemetry = () => ({ frame: 0, sx: 1, sy: 1, shudderX: 0, shudder: 0, smear: false, hitstop: false, takeoffT: null, landT: null, dustEmitted: 0, dustTotal: 0, pose: null });
  let dustStats = [makeDustStats(), makeDustStats()], renderTelemetry = [makeTelemetry(), makeTelemetry()];
  let cpuInput;
  let net = { conn: null, ls: null, local: 0, state: 'menu', code: '', err: '', typed: '', remotePick: -1, rematch: [false, false], rtt: 0, delay: 3 };
  let toastMsg = null;
  function toast(s) { toastMsg = { s: s, t: 90 }; }
  function toggleSound() {
    const audio = AU();
    audio.setMuted(!audio.isMuted());
    if (!audio.isMuted()) audio.unlock();
    if (audio.needsGesture?.()) toastMsg = null;
    else toast(audio.isMuted() ? 'SOUND OFF' : 'SOUND ON');
  }
  const LEVELS = ['EASY', 'NORMAL', 'HARD'];
  const online = () => mode === 'online';
  const stages = () => FF.stages && FF.stages.length ? FF.stages : [{ name: 'TRAINING HALL', draw(c) { c.fillStyle = '#332244'; c.fillRect(-40, -40, W + 80, H + 80); c.fillStyle = '#221133'; c.fillRect(-40, 552, W + 80, 300); } }];
  function drawStage(i, pan = 0) {
    const scene = stages()[i % stages().length];
    const width = (scene.wide ? VW : LW) + 14;
    const origin = 7 + (scene.wide ? OX + pan / PX : 0);
    if (sbuf.width !== width) sbuf.width = width;
    sctx.setTransform(1 / PX, 0, 0, 1 / PX, origin, 5); sctx.globalAlpha = 1; sctx.globalCompositeOperation = 'source-over';
    sctx.imageSmoothingEnabled = true; sctx.imageSmoothingQuality = 'high';
    scene.draw(sctx, tick);
    const c = mainCtx, bw = sbuf.width * PX, bh = sbuf.height * PX;
    c.imageSmoothingEnabled = false; c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    c.drawImage(sbuf, -origin * PX, -15, bw, bh);
    if (!scene.wide && (OX || pan)) { // Continue the scenery past the edges of the normal camera.
      c.save(); c.scale(-1, 1); c.drawImage(sbuf, 7, 0, LW, sbuf.height, 0, -15, LW * PX, bh); c.restore();
      c.save(); c.translate(2 * LW * PX, 0); c.scale(-1, 1); c.drawImage(sbuf, 7, 0, LW, sbuf.height, 0, -15, LW * PX, bh); c.restore();
    }
  }

  function go(s) {
    if (artRequest?.match && (artRequest.match !== S || (s !== 'vs' && s !== 'fight'))) cancelArt();
    if (screen === 'fight' && s !== 'fight') AU().cancelSpeech?.();
    screen = s; navQ = []; rawKey = null; resetInputs();
  }

  // ---------- Bean Street training ----------
  let sparring = false;
  function train(player = 0, partner = 0) {
    mode = 'practice';
    startFight(player, partner, stages().findIndex(stage => stage.id === 'street'));
    S.phase = 'fight';
    S.f[0].x = 430;
    S.f[1].x = 850;
    go('fight');
    // Locking in a training partner with Punch can leave the key held.
    S.f[0].pin = soloBits();
  }
  function resetTraining() {
    train(S.f[0].ch, S.f[1].ch);
  }
  function toggleCpu() {
    sparring = !sparring;
    cpuInput = FF.cpu.create(cpuLevel);
    sim.clearAttackBuffer(S.f[1]);
  }
  function fillTank() {
    S.f[0].mt = 100;
    AU().sfx('pressure');
  }
  function trainingControls() {
    const mobile = touching();
    const controls = [
      [384, mobile ? 'RESET' : 'R RESET', resetTraining],
      [516, mobile ? '+GAS' : 'Q GAS', fillTank],
      [764, mobile ? 'MOVES' : 'P MOVES', () => navQ.push({ a: 'pause' })],
      [896, mobile ? 'CPU' : sparring ? 'C CPU ON' : 'C CPU OFF', toggleCpu]
    ];
    for (const [x, label, action] of controls) {
      if (S.phase !== 'fight' && action !== resetTraining) continue;
      panel(x - 60, 72, 120, mobile ? 45 : 36, .88);
      txt(ctx, label, x, mobile ? 105 : 99, mobile ? 26 : 18, action === toggleCpu && sparring ? GAS : BONE, 'center');
      hotspot(x - 66, 42, 132, 111, () => {
        if (screen === 'fight' && mode === 'practice' && !paused && (S.phase === 'fight' || action === resetTraining)) action();
      });
    }
  }

  // ---------- match control ----------
  function resetActors() {
    const [c0, c1] = S.f.map(f => f.ch);
    actors = [anim.makeActor(c0), anim.makeActor(c1)];
    ghosts = [anim.makeActor(c0), anim.makeActor(c1)];
    if (c0 === c1) actors[1].blue = ghosts[1].blue = true;
    dustStats = [makeDustStats(), makeDustStats()];
    renderTelemetry = [makeTelemetry(), makeTelemetry()];
  }
  function startFight(c0, c1, st) {
    stage = st % stages().length;
    S = sim.newMatch(c0, c1, stage);
    resetActors();
    fx.reset(); cpuInput = FF.cpu.create(cpuLevel); paused = false;
    if (online()) {
      net.ls = FF.net.lockstep({ conn: net.conn, sim: sim, S: S, local: net.local, sample: soloBits, delay: net.delay,
        onStep: function (S2, silent) { drain(silent); },
        footwork: () => actors.map(anim.footworkHint),
        onSync(state, steps) {
          // A snapshot can jump in either direction. Recover any matching
          // stride before discarding the old poses.
          // One marker covers both fighters when an older host only tags the attacker.
          const hitstopFreeze = steps?.[0]?.hitstopFreeze === true || steps?.[1]?.hitstopFreeze === true;
          // Hosts that send no marker can still describe the frozen tick both actors just observed.
          const localFreeze = !hitstopFreeze && actors.every((actor, i) => anim.canRestoreHitstop(actor, state.f[i], state));
          const hints = actors.map((actor, i) => {
            const step = steps?.[i];
            const restore = actor.art?.restoreStep?.(actor, state.f[i], state, step) ?? step;
            if (hitstopFreeze || localFreeze) return {
              ...step, ...restore, hitstopFreeze: true,
              ...(localFreeze && actor.armorHit && { armorHit: true })
            };
            return restore !== step ? { ...step, ...restore } : step;
          });
          resetActors();
          drain(true, hints);
        } });
      net.rematch = [false, false];
    }
    vs = { t: 0, c: [c0, c1] };
    go('vs'); AU().music('fight');
    // Install lockstep first so input packets arriving during decode are kept.
    const pair = new Set([CH[c0].id, CH[c1].id]);
    for (const fighter of CH) if (!pair.has(fighter.id)) FF.cels.get(fighter.id).dispose();
    if (actors.some(actor => !actor.art.ready)) prepareArt(pair, S);
  }
  function drain(silent, steps) {
    const ev = S.ev;
    for (let i = 0; i < 2; i++) {
      const f = S.f[i], actor = actors[i], dust = dustStats[i];
      dust.emitted = 0;
      anim.advance(actor, f, S, steps?.[i]);
      if (!silent && !actor.wasFrozen) {
        const cue = actor.dustCue;
        if (cue && !actor.hitstop) {
          const dustX = Number.isFinite(cue.x) ? cue.x : f.x;
          fx.onEvent({ k: cue.kind === 'brake' ? 'brakeDust' : 'footDust', i, x: dustX, y: GY }, S, actors);
          dust.emitted++;
        }
        if (actor.takeoffTick === 0 || actor.landTick === 0) dust.emitted++;
      }
      actor.dustCue = null;
      dust.total += dust.emitted;
      sampleFighter(i);
    }
    if (!silent) for (let i = 0; i < ev.length; i++) fx.onEvent(ev[i], S, actors);
    ev.length = 0;
  }
  function fightTick() {
    if (online()) {
      const ls = net.ls; if (!ls) return;
      const adv = ls.tick();
      if (adv && ls.behind > 2) ls.tick();
    } else if (!paused) {
      const a = soloBits(); // 'test' mode (test hook only): fighter 1 gets no input
      const training = mode === 'practice';
      const b = mode === 'cpu' || (training && sparring) ? cpuInput(S, 1) : 0;
      if (training) {
        S.timer = sim.ROUND_FRAMES;
        if (!sparring) for (const f of S.f) {
          if (f.st === 'idle' && f.t >= 40) {
            f.hp = Math.min(100, f.hp + 1);
            f.mt = Math.max(f.mt, 30);
          }
        }
      }
      sim.step(S, a, b);
      drain(false);
      if (training && S.phase === 'ko' && S.pt >= 215) { resetTraining(); return; }
    }
    if (!paused || online()) fx.update(S, actors);
    if (S.phase === 'over' && S.pt > 70) { result = { t: 0, sel: 0, w: S.win }; paused = false; go('result'); AU().music('win'); }
  }
  function leaveNet(msg) {
    if (net.ls) { net.ls.stop(); net.ls = null; }
    if (net.conn) { try { net.conn.send({ t: 'bye' }); } catch (e) {} try { net.conn.close(); } catch (e) {} net.conn = null; }
    net.state = 'menu'; net.err = msg || ''; net.typed = ''; net.remotePick = -1;
  }
  function toTitle() {
    if (net.conn) leaveNet();
    if (mode === 'practice') mode = 'cpu';
    fx.reset();
    S = null; paused = false; go('title'); AU().music('menu');
    if (!FF.cels.get('lineup').ready) prepareArt(['lineup']);
  }

  // ---------- drawing helpers ----------
  function fullRect() { ctx.fillRect(view.x0 - 30, -30, view.w + 60, H + 60); } // the whole visible screen, in the current fill
  function panel(x, y, w, h, a) { ctx.fillStyle = 'rgba(17,0,17,' + (a === undefined ? 0.8 : a) + ')'; ctx.fillRect(snap(x), snap(y), snap(w), snap(h)); }
  function frame(x, y, w, h, col) { ctx.fillStyle = col; ctx.fillRect(x, y, w, 3); ctx.fillRect(x, y + h - 3, w, 3); ctx.fillRect(x, y, 3, h); ctx.fillRect(x + w - 3, y, 3, h); }
  function backdrop(dim) {
    drawStage(Math.floor(tick / 900));
    ctx.fillStyle = 'rgba(17,0,34,' + dim + ')'; fullRect();
  }
  function menuList(items, x, y, lh, sel, size, onPick, onHover, w) {
    w = w || 440;
    const k = FF.font.pick(size)[1], h = 7 * k * 3;
    for (let i = 0; i < items.length; i++) {
      const on = i === sel, yy = y + i * lh;
      if (on) { ctx.fillStyle = INK; ctx.fillRect(x - w / 2 - 3, yy - h - 6, w + 6, h + 12); ctx.fillStyle = GAS; ctx.fillRect(x - w / 2, yy - h - 3, w, h + 6); ctx.fillStyle = '#eeffaa'; ctx.fillRect(x - w / 2, yy - h - 3, w, 3); }
      txt(ctx, items[i], x, yy, size, on ? INK : BONE, 'center', on ? null : INK);
      (function (i) { hotspot(x - w / 2, yy - h - 6, w, h + 12, function () { onPick(i); }, function () { if (onHover) onHover(i); }); })(i);
    }
  }
  function previewActor(A, x, y, sc, face, an) {
    const pose = A.art.pose({ ch: A.ch, st: an || 'idle', t: screen === 'result' ? result.t : tick }, { frame: tick });
    const opts = { x, y, face, pose, scale: sc * CH[A.ch].sc / 1.2 };
    if (screen === 'select' || screen === 'title') FF.cels.get('lineup').draw(ctx, A, opts);
    else anim.drawActor(ctx, A, opts);
  }
  function shadow(x, y, w) { mainCtx.fillStyle = 'rgba(0,0,0,0.45)'; mainCtx.beginPath(); mainCtx.ellipse(snap(x), snap(y), w, w * 0.2, 0, 0, 7); mainCtx.fill(); }
  const touching = () => !!(FF.touch && FF.touch.on); // on-screen pad showing: don't talk about keys
  const SOUND_PROMPT = 'TAP OR PRESS AN ARROW KEY FOR SOUND';
  function soundControl(x, y, selected = false) {
    const muted = AU().isMuted(), waiting = AU().needsGesture?.(), origin = screen, wasPaused = paused;
    if (selected) { ctx.fillStyle = GAS; ctx.fillRect(x - 108, y - 30, 216, 60); }
    else panel(x - 108, y - 30, 216, 60);
    frame(x - 108, y - 30, 216, 60, selected ? INK : muted ? DIM : GAS);
    txt(ctx, waiting ? 'TAP HERE' : muted ? 'SOUND OFF' : 'SOUND ON', x, y + 9, 26, selected ? INK : muted ? BONE : GAS, 'center', selected ? null : INK);
    hotspot(x - 108, y - 36, 216, 72, () => {
      // A tap to resume a blocked context already called unlock on pointerdown.
      if (!waiting && screen === origin && paused === wasPaused) toggleSound();
    });
  }
  function hint(s, y) { if (!touching()) txt(ctx, s, 640, y || 708, 26, GREY, 'center'); }

  // ---------- TITLE ----------
  let titleSel = 0, titleActors = null;
  const TITLE_HELP = ['FIGHT THE COMPUTER', 'TWO PLAYERS, ONE ROOM CODE', 'CONTROLS AND TIPS', 'HOW TOUGH THE COMPUTER IS', 'PRACTICE ON BEAN STREET'];
  function titleItems() { return ['VS CPU', 'ONLINE', 'HOW TO PLAY', 'CPU: ' + LEVELS[cpuLevel], 'TRAINING']; }
  function titlePick(i) {
    AU().sfx('confirm');
    if (i === 0) { mode = 'cpu'; openSelect(); }
    else if (i === 1) { mode = 'online'; net.state = 'menu'; onlineSel = 0; go('online'); }
    else if (i === 2) go('help');
    else if (i === 4) { mode = 'practice'; sparring = false; openSelect(); }
    else { cpuLevel = (cpuLevel + 1) % 3; }
  }
  function drawLogo(cx, y) {
    ctx.save(); ctx.translate(cx, y); ctx.transform(1, 0, -0.14, 1, 0, 0);
    big(ctx, 'FART', 0, 0, 7, LOGO);
    big(ctx, 'FIGHTERS', 0, 126, 5, LOGO);
    ctx.restore();
  }
  function drawTitle() {
    backdrop(0.7);
    if (!titleActors) titleActors = [anim.makeActor(0), anim.makeActor(4), anim.makeActor(2), anim.makeActor(1), anim.makeActor(3)];
    if (tick % 4 === 0) fx.gas(rnd(0, W), H + 30, 0, -1, 1, { sp: 3.4, r: 34, life: 170, grow: 0.25 });
    fx.drawParts(ctx);
    shadow(170, GY + 40, 100); shadow(1111, GY + 18, 120); shadow(985, GY + 38, 78);
    beginSprites();
    previewActor(titleActors[2], 54, GY + 10, 0.9, 1); previewActor(titleActors[4], 290, GY + 8, 0.9, 1); previewActor(titleActors[0], 170, GY + 34, 1.05, 1);
    previewActor(titleActors[1], 1111, GY + 12, .99, -1); previewActor(titleActors[3], 985, GY + 34, .96, -1);
    endSprites();
    drawLogo(650, 168);
    txt(ctx, 'SILENT. DEADLY. LEGENDARY.', 640, 342, 26, fx.GRAD.gas, 'center');
    const items = titleItems(), sound = items.length, count = sound + 1;
    for (const n of navQ) {
      if (n.a === 'up') { titleSel = (titleSel + count - 1) % count; AU().sfx('select'); }
      else if (n.a === 'down') { titleSel = (titleSel + 1) % count; AU().sfx('select'); }
      else if (n.a === 'ok') {
        if (titleSel === sound) toggleSound();
        else titlePick(titleSel);
        break;
      }
      else if ((n.a === 'left' || n.a === 'right') && titleSel === 3) titlePick(3);
    }
    navQ = [];
    menuList(items, 640, 416, 56, titleSel, 40, titlePick, function (i) { titleSel = i; }, 510);
    if (screen === 'title') soundControl(1152, 54, titleSel === sound);
    const help = titleSel === sound ? 'TOGGLE MUSIC, EFFECTS AND VOICE' : TITLE_HELP[titleSel];
    txt(ctx, AU().needsGesture?.() ? SOUND_PROMPT : help, 640, 678, 18, GAS, 'center');
    hint('W/S OR UP/DOWN: CHOOSE   F, J OR ENTER: SELECT   M: SOUND', 708);
  }

  // ---------- HOW TO PLAY ----------
  function drawHelp() {
    backdrop(0.86);
    big(ctx, 'HOW TO PLAY', 640, 78, 3, 'gold');
    const rows = touching()
      ? [['', 'ON SCREEN', ''], ['MOVE / JUMP / CROUCH', 'THE ARROW PAD', ''], ['PUNCH', 'RED BUTTON', ''], ['KICK', 'BLUE BUTTON', ''], ['FART', 'GREEN BUTTON', ''], ['SUPER FART (FULL METER)', 'GOLD BUTTON', '']]
      : [['', 'KEYS', 'OR'], ['MOVE / JUMP / CROUCH', 'W A S D', 'ARROWS'], ['PUNCH', 'F', 'J'], ['KICK', 'G', 'K'], ['FART', 'H', 'L'], ['SUPER FART (FULL METER)', 'T', 'I OR SPACE']];
    panel(111, 102, 1059, 210); frame(111, 102, 1059, 210, GAS);
    for (let r = 0; r < rows.length; r++) {
      const y = 144 + r * 30, head = r === 0;
      txt(ctx, rows[r][0], 148, y, 26, BONE, 'left');
      txt(ctx, rows[r][1], 768, y, 26, head ? GAS : GOLD, 'center');
      txt(ctx, rows[r][2], 1004, y, 26, head ? GREY : GOLD, 'center');
    }
    txt(ctx, touching() ? 'UP ON THE PAD JUMPS. DOWN CROUCHES. HOLD AWAY FROM THE OTHER FIGHTER TO BLOCK.' : 'USE WHICHEVER KEYS YOU LIKE - BOTH SETS ALWAYS WORK. GAMEPADS WORK TOO.', 640, 344, 18, GREY, 'center');
    const tips = [
      ['FILL THE FART-O-METER', 'PUNCHES AND KICKS THAT LAND BUILD GAS. FARTS SPEND IT.'],
      ['SPECIAL MOVES', 'FART ALONE, FORWARD OR DOWN + FART. AWAY + FART COSTS 30 GAS.'],
      ['SUPER FART', 'METER FULL AND FLASHING? HIT SUPER FOR THE BIG ONE.'],
      ['BLOCK', 'HOLD AWAY FROM THE OTHER FIGHTER. DOWN + AWAY STOPS SWEEPS.'],
      ['COMBO', 'PUNCH, PUNCH, KICK KNOCKS THEM FLAT.'],
      ['DASH / BACKDASH', 'DOUBLE-TAP FORWARD TO DASH, OR DOUBLE-TAP AWAY TO EVADE.'],
      ['REX THROW / ESCAPE', 'PUNCH + KICK TO GRAB OR ESCAPE REX. JUMP TO DODGE TITAN.'],
      ['REX OVERHEAD', 'FORWARD + KICK BEATS LOW GUARD. STAND TO BLOCK.'],
      ['PAUSE', touching() ? 'TAP PAUSE DURING A FIGHT.' : 'PRESS P OR ENTER DURING A FIGHT.'],
    ];
    for (let i = 0; i < tips.length; i++) {
      const y = 384 + i * 33;
      txt(ctx, tips[i][0], 148, y, 18, GAS, 'left');
      txt(ctx, tips[i][1], 448, y, 17, BONE, 'left');
    }
    hint('ESC OR ENTER: BACK', 708);
    hotspot(0, 0, W, H, toTitle);
    for (const n of navQ) if (n.a === 'ok' || n.a === 'esc' || n.a === 'back') { AU().sfx('back'); go('title'); }
    navQ = [];
  }

  // ---------- CHARACTER SELECT ----------
  let sel = null, tileActors = null, bigActors = null;
  const signatureTips = {
    rex: 'SLIP A PUNCH AND HOOK BACK',
    gas: 'CATCH A PUNCH AS THEY SWING',
    vip: 'VAULT OVER AND KICK FROM BEHIND',
    kir: 'AUTO-AIMS AT LAUNCH',
    tit: 'STEP IN AND TOSS THEM BEHIND YOU',
    pin: 'BOUNCE A BEAN ACROSS THE FLOOR',
    bri: 'HIT AGAIN ON THE RETURN TRIP',
    sku: 'VANISH AND KICK FROM BEHIND',
    hon: 'SLIDE BACK AND SET A CUSHION TRAP',
    mag: 'ERUPT UNDER THEIR FEET',
    wiz: 'SHIELD IN FRONT, THEN BLAST',
    hip: 'LAUNCH THEM WITH A BURP BUBBLE',
    bee: 'SEND TWO BEES TO CHASE THEM',
    bot: 'BOUNCE SHOTS BACK AT THEM',
    pep: 'LEAP BACK AND FIRE THREE PUFFS',
  };
  const signatureHelp = {
    rex: 'BEFORE THE STAMP, FART OR FWD + FART FOR 25 MORE',
    gas: 'AFTER THE COUNTER HITS, FWD + FART FOR 30 MORE',
    vip: 'LEAVE ROOM TO LAND. JAB AFTER THE HEEL HITS',
    kir: 'TAP FART ON THE WRIST FLASH TO BURST EARLY',
    tit: 'BEATS A BLOCK. THEY CAN JUMP OR JAB FIRST',
    wiz: 'REFLECTS SHOTS AND COUNTERS PUNCHES BEFORE IT FIRES',
    hip: 'CATCH THEIR JUMP. FOLLOW WITH RIVER RUSH',
    bee: 'MOVE IN BEHIND THE TWO BEES',
    bot: 'TIME IT BEFORE A SHOT ARRIVES. SUPERS WIN',
    pep: 'USE IT UP CLOSE TO BREAK AWAY',
    pin: 'THE BEAN SKIPS UNDER A HIGH SHOT',
    bri: 'CHASE THE FIRST HIT TO CATCH THE RETURN',
    sku: 'AT THE WALL YOU STAY IN FRONT',
    hon: 'LURE THEM BACK OVER THE CUSHION',
    mag: 'CATCH THEIR LANDING ON THE CRACK',
  };
  function moveRows(mv) {
    return [['FART', M[mv.sn].nm], ['FWD + FART', M[mv.ss].nm], ['DOWN + FART', M[mv.sd].nm],
      ['AWAY + FART', M[mv.sb].nm], ['SUPER', M[mv.sx].nm]];
  }
  function openSelect() {
    sel = { cur: [0, 2], lock: [false, false], pick: [-1, -1], t: 0, sent: false };
    if (mode === 'cpu') sel.cur[1] = CH.length;
    if (mode === 'practice') sel.cur[1] = 0;
    if (!tileActors) { tileActors = CH.map(function (c, i) { return anim.makeActor(i); }); bigActors = [CH.map(function (c, i) { return anim.makeActor(i); }), CH.map(function (c, i) { return anim.makeActor(i); })]; }
    net.remotePick = -1;
    go('select'); AU().music('menu');
  }
  function selWho() { // which side does the player's input control?
    if (mode === 'online') return net.local;
    return sel.lock[0] ? 1 : 0;
  }
  function resolve(c) { return c === CH.length ? (Math.random() * CH.length) | 0 : c; }
  function selLock(s) {
    if (sel.lock[s]) return;
    sel.pick[s] = resolve(sel.cur[s]); sel.cur[s] = sel.pick[s]; sel.lock[s] = true; AU().sfx('confirm');
    AU().say(CH[sel.pick[s]].name.toLowerCase());
    if (online()) net.conn.send({ t: 'pick', c: sel.pick[s] });
  }
  function selBack(s) {
    if (!online()) { if (sel.lock[1]) sel.lock[1] = false; else if (sel.lock[0]) { sel.lock[0] = false; } else { toTitle(); } }
    else { if (sel.lock[s]) { sel.lock[s] = false; net.conn.send({ t: 'unpick' }); } }
    AU().sfx('back');
  }
  // Keep the eyes clear of both player tags, including hats, wings and tails.
  const portraitOffset = {
    tit: [10, 264],
    wiz: [8,216], hip: [21,191], bee: [11,211], bot: [19,209], pep: [18,204],
    pin: [15,211], bri: [6,208], sku: [20,184], hon: [18,202], mag: [19,184]
  };
  const TILE = { x0: 430, y0: 114, w: 96, h: 96, gap: 12, cols: 4 };
  function tileRect(i) { return { x: TILE.x0 + (i % TILE.cols) * (TILE.w + TILE.gap), y: TILE.y0 + Math.floor(i / TILE.cols) * (TILE.h + TILE.gap) }; }
  function drawSelect() {
    backdrop(0.82);
    sel.t++;
    for (const n of navQ) {
      if (n.a === 'pause') continue;
      if (n.a === 'esc' && online()) { leaveNet(); toTitle(); return; }
      const s = selWho();
      if (n.a === 'back' || n.a === 'esc') { selBack(s); if (screen !== 'select') return; continue; }
      if (sel.lock[s]) continue;
      let c = sel.cur[s];
      const row = c - c % TILE.cols, count = Math.min(TILE.cols, CH.length + 1 - row);
      if (n.a === 'left' || n.a === 'right') c = row + (c % TILE.cols + (n.a === 'left' ? count - 1 : 1)) % count;
      else if (n.a === 'up' || n.a === 'down') {
        const cells = Math.ceil((CH.length + 1) / TILE.cols) * TILE.cols;
        do { c = (c + cells + (n.a === 'up' ? -TILE.cols : TILE.cols)) % cells; } while (c > CH.length);
      }
      else if (n.a === 'ok') { selLock(s); continue; }
      if (c !== sel.cur[s]) { sel.cur[s] = c; AU().sfx('select'); }
    }
    navQ = [];
    const cols = [RED, mode === 'cpu' ? GREY : BLUE];
    const partner = mode === 'practice' ? 'TRAINING PARTNER' : 'CPU - ' + LEVELS[cpuLevel];
    const tags = online() ? (net.local === 0 ? ['YOU', 'OPPONENT'] : ['OPPONENT', 'YOU']) : ['YOU', partner];
    const shown = [true, online() || sel.lock[0]];
    if (mode === 'online') shown[1 - net.local] = net.remotePick >= 0;
    const selectTitle = !online() && sel.lock[0] && !sel.lock[1]
      ? (mode === 'practice' ? 'CHOOSE TRAINING PARTNER' : 'CHOOSE YOUR OPPONENT')
      : 'CHOOSE YOUR FIGHTER';
    big(ctx, selectTitle, 640, 75, 2, 'gold');
    // tile backgrounds
    for (let i = 0; i <= CH.length; i++) {
      const r = tileRect(i);
      ctx.fillStyle = INK; ctx.fillRect(r.x - 3, r.y - 3, TILE.w + 6, TILE.h + 6);
      ctx.fillStyle = '#332255'; ctx.fillRect(r.x, r.y, TILE.w, TILE.h); ctx.fillStyle = '#221133'; ctx.fillRect(r.x, r.y + 60, TILE.w, TILE.h - 60);
      (function (i) {
        hotspot(r.x, r.y, TILE.w, TILE.h, function () {
          const s = selWho();
          if (!sel.lock[s] && sel.cur[s] !== i) { sel.cur[s] = i; AU().sfx('select'); }
        });
      })(i);
    }
    for (let s = 0; s < 2; s++) if (shown[s] && sel.cur[s] !== CH.length) shadow(s ? 1055 : 225, 466, 80);
    // all the fighters, on the sprite layer
    beginSprites();
    for (let i = 0; i < CH.length; i++) {
      const r = tileRect(i);
      ctx.save(); ctx.beginPath(); ctx.rect(r.x, r.y, TILE.w, TILE.h); ctx.clip();
      const { id, sc } = CH[i];
      const [offset, y] = portraitOffset[id] || [10,216];
      // Frame Viper's eyes above the second cursor in her low stance.
      const scale = id === 'vip' ? 1.12 : id === 'tit' ? 1.56 / sc : 1.2 / sc;
      previewActor(tileActors[i], r.x + TILE.w / 2 - offset, r.y + y, scale, 1, 'idle');
      ctx.restore();
    }
    for (let s = 0; s < 2; s++) if (shown[s] && sel.cur[s] !== CH.length) {
      const actor = bigActors[s][sel.cur[s]];
      actor.blue = s === 1 && shown[0] && sel.cur[0] === sel.cur[1];
      previewActor(actor, s ? 1055 : 225, 464, 0.96, s ? -1 : 1, 'idle');
    }
    endSprites();
    { const r = tileRect(CH.length); big(ctx, '?', r.x + TILE.w / 2 + 2, r.y + 78, 3, 'gas'); }
    // cursors
    for (let s = 1; s >= 0; s--) {
      if (!shown[s]) continue;
      const r = tileRect(sel.cur[s]), blink = sel.lock[s] || (sel.t >> 3) % 2;
      ctx.fillStyle = cols[s];
      const g = blink ? 6 : 3;
      ctx.fillRect(r.x - g, r.y - g, TILE.w + g * 2, 6); ctx.fillRect(r.x - g, r.y + TILE.h + g - 6, TILE.w + g * 2, 6); ctx.fillRect(r.x - g, r.y - g, 6, TILE.h + g * 2); ctx.fillRect(r.x + TILE.w + g - 6, r.y - g, 6, TILE.h + g * 2);
    }
    // Keep player tags flush inside the tile corners so they don't overlap neighboring portraits.
    for (let s = 0; s < 2; s++) {
      if (!shown[s]) continue;
      const r = tileRect(sel.cur[s]);
      const x = s ? r.x + TILE.w - 48 : r.x, y = s ? r.y + TILE.h - 21 : r.y;
      const lab = online() ? (s === net.local ? 'YOU' : 'OPP') : s ? (mode === 'practice' ? 'P2' : 'CPU') : 'YOU';
      ctx.fillStyle = cols[s]; ctx.fillRect(x, y, 48, 21);
      txt(ctx, lab, x + 24, y + 18, 18, INK, 'center', null);
    }
    // names + move lists
    for (let s = 0; s < 2; s++) {
      const cx = s ? 1055 : 225, c = sel.cur[s];
      // On narrow screens the system buttons sit below the title.
      const locked = touching() && sel.lock[s];
      txt(ctx, locked ? 'READY!' : tags[s], cx, touching() ? 102 : 126, 26, locked ? GAS : cols[s], 'center');
      if (!shown[s]) { txt(ctx, mode === 'online' ? 'CHOOSING…' : 'WAITING…', cx, 400, 26, DIM, 'center'); continue; }
      if (c === CH.length) { big(ctx, '?', cx, 450, 7, 'gas'); big(ctx, 'RANDOM', cx, 522, 2, BONE); continue; }
      const C = CH[c];
      const fit = Math.min(1, 366 / FF.font.width(C.name, 2));
      ctx.save();
      ctx.translate(cx, 518); ctx.scale(fit, fit);
      big(ctx, C.name, 0, 0, 2, BONE);
      ctx.restore();
      txt(ctx, C.title, cx, 542, 18, GAS, 'center');
      const mv = C.mv, rows = moveRows(mv);
      for (let k = 0; k < rows.length; k++) {
        txt(ctx, rows[k][0], cx - 36, 566 + k * 21, 18, GREY, 'right');
        txt(ctx, rows[k][1], cx - 21, 566 + k * 21, 18, k === rows.length - 1 ? GOLD : k === 3 ? GAS : BONE, 'left');
      }
      if (!touching() && sel.lock[s] && (sel.t >> 3) % 4) big(ctx, 'READY!', cx, 180, 2, 'gas');
    }
    const hints = mode !== 'online' ? (sel.lock[0] ? ['F OR ENTER: LOCK IN', 'G OR ESC: BACK'] : ['WASD/ARROWS: CHOOSE', 'F OR ENTER: LOCK IN', 'ESC: BACK'])
      : ['WASD/ARROWS: CHOOSE', 'F OR ENTER: LOCK IN', 'ESC: LEAVE'];
    hint(hints.join('    '), 708);
    const activeSide = selWho();
    if (!sel.lock[0] || !sel.lock[1]) {
      const rx = 540, ry = 549, rw = 201, rh = 48;
      if (!sel.lock[activeSide]) {
        ctx.fillStyle = INK; ctx.fillRect(rx - 3, ry - 3, rw + 6, rh + 6);
        ctx.fillStyle = GAS; ctx.fillRect(rx, ry, rw, rh);
        ctx.fillStyle = '#eeffaa'; ctx.fillRect(rx, ry, rw, 3);
        txt(ctx, 'READY', 640, ry + 34, 26, INK, 'center', null);
        hotspot(rx, ry - 6, rw, rh + 12, function () { if (screen === 'select' && !sel.lock[activeSide] && (!online() || net.conn)) selLock(activeSide); });
      } else if (online()) {
        panel(rx, ry, rw, rh); frame(rx, ry, rw, rh, DIM);
        txt(ctx, 'CANCEL', 640, ry + 34, 26, BONE, 'center');
        hotspot(rx, ry - 6, rw, rh + 12, function () { if (screen === 'select' && sel.lock[activeSide] && net.conn) selBack(activeSide); });
      }
    }
    const pick = CH[sel.cur[activeSide]];
    if (pick) {
      txt(ctx, M[pick.mv.sb].nm + ' / ' + M[pick.mv.sb].cost + ' GAS', 640, 627, 18, GAS, 'center');
      txt(ctx, signatureTips[pick.id], 640, 651, 18, BONE, 'center');
    }
    // everyone ready?
    if (sel.lock[0] && sel.lock[1]) {
      if (mode === 'practice') train(sel.pick[0], sel.pick[1]);
      else if (!online()) { if (!sel.go) sel.go = sel.t; if (sel.t - sel.go > 40) startFight(sel.pick[0], sel.pick[1], (Math.random() * 97) | 0); }
      else if (net.local === 0 && !sel.sent) { sel.sent = true; const st = (Math.random() * 97) | 0; net.delay = pickDelay(); net.conn.send({ t: 'start', c: sel.pick, stage: st, d: net.delay }); startFight(sel.pick[0], sel.pick[1], st); }
    } else sel.go = 0;
  }

  // ---------- VS splash ----------
  let vs = null;
  function drawVs() {
    vs.t++;
    drawStage(stage);
    ctx.fillStyle = 'rgba(17,0,34,0.8)'; fullRect();
    const sl = Math.min(1, vs.t / 12), e = 1 - (1 - sl) * (1 - sl);
    ctx.fillStyle = 'rgba(255,85,51,0.2)'; ctx.beginPath(); ctx.moveTo(view.x0, 0); ctx.lineTo(700, 0); ctx.lineTo(580, H); ctx.lineTo(view.x0, H); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(68,170,255,0.2)'; ctx.beginPath(); ctx.moveTo(700, 0); ctx.lineTo(view.x0 + view.w, 0); ctx.lineTo(view.x0 + view.w, H); ctx.lineTo(580, H); ctx.closePath(); ctx.fill();
    const x0 = 300 - (1 - e) * 500, x1 = 980 + (1 - e) * 500;
    shadow(x0, 560, 110); shadow(x1, 560, 110);
    beginSprites(); previewActor(ghosts[0], x0, 552, 1.5, 1, 'idle'); previewActor(ghosts[1], x1, 552, 1.5, -1, 'idle'); endSprites();
    big(ctx, CH[vs.c[0]].name, 300, 642, 2, BONE); big(ctx, CH[vs.c[1]].name, 980, 642, 2, BONE);
    if (vs.t > 10) { const p = Math.max(1, 2.4 - (vs.t - 10) / 8 * 1.4); ctx.save(); ctx.translate(640, 330); ctx.scale(p, p); big(ctx, 'VS', 0, 84, 8, 'ko'); ctx.restore(); if (vs.t === 11) { AU().sfx('fight'); fx.shake = 10; } }
    txt(ctx, stages()[stage].name || '', 640, 84, 26, fx.GRAD.gas, 'center');
    if (vs.t > 110) go('fight');
    navQ = [];
  }

  // ---------- FIGHT ----------
  function drawTrail(i) {
    const f = S.f[i];
    // Clear the afterimages on contact. Knockback and hit stop can leave
    // velocity high even though the strike has already connected.
    if (S.stop || actors[i].presentation || f.x === sim.XL || f.x === sim.XR) return;
    if (f.st !== 'dash' && !(f.st === 'backdash' && Math.abs(f.vx) > 6) && !(f.st === 'atk' && !f.hm && Math.abs(f.vx) > 10)) return;
    const pose = actors[i].pose || anim.targetPose(f, S);
    const opacity = .12;
    for (let k = 2; k >= 1; k--) {
      anim.drawActor(mainCtx, ghosts[i], {
        x: f.x - f.vx * k * 2.4, y: f.y, face: f.f, pose, alpha: opacity * (3 - k)
      });
    }
  }
  // An ambush can show a fighter beside the target while the simulation
  // keeps the real position for collisions, pushback and recovery.
  function drawBody(c, actor, f, pose, shake = 0, sx = 1, sy = 1) {
    const at = actor.presentation;
    if (at?.hidden || (f.mv === 'sku_sb' && f.t >= 8 && f.t <= 14)) return;
    // Keep the last get-up drawing connected to guard during wake-up immunity.
    const waking = f.inv > 0 && f.st === 'idle';
    const fade = 1 - Math.min(f.inv, 5) * .07;
    anim.drawActor(c, actor, {
      x: (at?.x ?? f.x) + shake, y: at?.y ?? f.y, face: at?.face ?? f.f, pose, sx, sy,
      alpha: waking ? fade : undefined
    });
    actor.art.foreground?.(c, actor, f);
  }
  function sampleFighter(i) {
    const f = S.f[i], actor = actors[i], dust = dustStats[i];
    const pose = actor.pose || anim.targetPose(f, S);
    const { sx, sy, hitstop, shudderX } = anim.effects(actor, f, S.frame, paused);
    renderTelemetry[i] = {
      frame: S.frame, sx, sy, shudderX, shudder: shudderX,
      smear: !!pose?.smear, hitstop,
      takeoffT: actor.takeoffTick, landT: actor.landTick,
      dustEmitted: dust.emitted, dustTotal: dust.total,
      pose: pose ? { clip: pose.clip, number: pose.number, dx: pose.dx, lift: pose.lift, smear: !!pose.smear } : null
    };
    return pose;
  }
  function drawFighter(i) {
    const pose = sampleFighter(i);
    const { sx, sy, shudderX } = renderTelemetry[i];
    drawBody(ctx, actors[i], S.f[i], pose, shudderX, sx, sy);
  }
  // Leave room for a fallen body at either wall. At very long range on a
  // phone, fit the combat plane between the pads. Keep the HUD at full size.
  function framing() {
    const inset = Math.min(300, FF.touch?.rects?.padInset ?? -OX * PX);
    const margin = Math.max(0, Math.min(350, 86 + inset));
    if (!detailedFrame || !margin) return { pan: 0, scale: 1 };
    const [a, b] = S.f;
    const left = Math.min(a.x, b.x), right = Math.max(a.x, b.x);
    const weight = d => {
      const t = Math.max(0, 1 - d / Math.max(300, margin * 2));
      return t * t * (3 - 2 * t);
    };
    let pan = (weight(left - sim.XL) - weight(sim.XR - right)) * margin;
    if (inset <= 0) return { pan: snap(pan), scale: 1 };
    const room = W - 2 * inset, span = right - left + 240;
    const scale = Math.min(1, room / span);
    const center = (W - left - right) * scale / 2;
    const slack = Math.max(0, (room - span * scale) / 2);
    pan = Math.max(center - slack, Math.min(center + slack, pan));
    return { pan: snap(pan), scale };
  }
  function drawFight() {
    const training = mode === 'practice';
    const sh = paused ? 0 : fx.shake;
    const camera = framing();
    const pan = camera.pan + (sh ? snap(rnd(-sh, sh)) : 0), bounce = sh ? snap(rnd(-sh, sh) * .6) : 0;
    ctx.save();
    ctx.translate(pan, bounce);
    drawStage(stage, pan);
    const scale = camera.scale;
    const cx = W / 2 * (1 - scale), cy = (GY - 60) * (1 - scale);
    ctx.transform(scale, 0, 0, scale, cx, cy);
    fx.drawSuperBack(ctx, S, actors);
    ctx.restore();
    // Let a high jump cross the nameplates. Health and time stay on top.
    fx.nameplates(ctx, S, training);
    fx.drawBanner(ctx);
    if (training && !paused) trainingControls();
    if (!training && !paused && S.phase === 'fight' && !touching()) txt(ctx, 'P: PAUSE', 640, 114, 18, GREY, 'center');
    ctx.save();
    ctx.transform(scale, 0, 0, scale, pan + cx, bounce + cy);
    fx.drawProjectiles(ctx, S, 0);
    for (let i = 0; i < 2; i++) {
      const f = S.f[i], at = actors[i].presentation;
      if (at?.hidden) continue;
      const h = Math.max(0, GY - (at?.y ?? f.y));
      shadow(at?.x ?? f.x, GY + 6, Math.max(18, 62 * CH[f.ch].sc * (1 - h / 520)));
    }
    if (detailedFrame) fx.drawParts(ctx, 'back');
    if (detailedFrame && !fx.superT && !fx.banner) fx.drawWords(ctx, pan, true);
    const first = S.f[0].st === 'atk' && S.f[1].st !== 'atk' ? 1 : 0;
    for (let i = 0; i < 2; i++) actors[i].art?.jet?.(ctx, actors[i], S.f[i]);
    drawTrail(first); drawTrail(1 - first);
    beginSprites(); drawFighter(first); drawFighter(1 - first); endSprites();
    fx.drawParts(ctx, detailedFrame ? 'impact' : undefined);
    fx.drawProjectiles(ctx, S, 1);
    if (!fx.superT) fx.drawWords(ctx, pan);
    ctx.restore();
    fx.drawFlash(ctx);
    const tags = mode === 'online' ? (net.local === 0 ? ['YOU', 'OPPONENT'] : ['OPPONENT', 'YOU']) : ['YOU', 'CPU'];
    if (training && !sparring) tags[1] = 'TRAINING';
    fx.hud(ctx, S, { tags, practice: training });
    fx.drawSuperFront(ctx, S);
    if (online() && net.ls && net.ls.stalled > 45) { panel(view.x0, 300, view.w + 6, 120, 0.85); big(ctx, 'WAITING FOR OPPONENT…', 640, 381, 2, 'gas'); }
    // pause: P, ENTER, ESC or the gamepad START button
    const pick = function (i) { if (i === 0) paused = false; else toTitle(); };
    for (const n of navQ) {
      if (n.a === 'esc' || n.a === 'pause' || (n.st && !paused)) { paused = !paused; pauseSel = 0; AU().sfx(paused ? 'confirm' : 'back'); }
      else if (paused) {
        if (n.a === 'up' || n.a === 'down') { pauseSel = 1 - pauseSel; AU().sfx('select'); }
        else if (n.a === 'ok') { pick(pauseSel); if (screen !== 'fight') return; }
      }
    }
    navQ = [];
    if (paused && screen === 'fight') {
      hot = [];
      if (!online()) resetInputs();
      panel(view.x0, 0, view.w + 6, H, 0.92);
      big(ctx, online() ? 'LEAVE THE MATCH?' : 'PAUSED', 640, 156, online() ? 3 : 4, 'gold');
      if (online()) txt(ctx, 'THE FIGHT KEEPS GOING WHILE THIS IS OPEN!', 640, 192, 18, RED, 'center');
      menuList([online() ? 'KEEP FIGHTING' : 'RESUME', 'QUIT TO MENU'], 640, 264, 68, pauseSel, 40, pick, function (i) { pauseSel = i; }, 600);
      const top = touching() ? 378 : 418;
      for (let s = 0; s < 2; s++) {
        if (training && s === 0 && S.f.every(f => CH[f.ch].id === 'rex')) {
          txt(ctx, 'REX COMBOS', 320, top, 26, RED, 'center');
          const tips = ['PUNCH, PUNCH, KICK', 'FORWARD + KICK   OVERHEAD', 'PUNCH + KICK   THROW / ESCAPE', 'DOWN + KICK   SWEEP', 'TAP TWICE   DASH / BACKDASH'];
          tips.forEach((label, i) => txt(ctx, label, 320, top + 36 + i * 28, 18, BONE, 'center'));
          continue;
        }
        const C = CH[S.f[s].ch], cx = s ? 960 : 320, mv = C.mv;
        txt(ctx, C.name, cx, top, 26, s ? BLUE : RED, 'center');
        const rows = moveRows(mv);
        for (let k = 0; k < rows.length; k++) {
          const y = top + 36 + k * 28;
          txt(ctx, rows[k][0], cx - 36, y, 18, GREY, 'right');
          txt(ctx, rows[k][1], cx - 21, y, 18, k === rows.length - 1 ? GOLD : k === 3 ? GAS : BONE, 'left');
        }
        txt(ctx, M[mv.sb].cost + ' GAS / ' + signatureTips[C.id], cx, top + 182, 18, GAS, 'center');
        if (signatureHelp[C.id]) txt(ctx, signatureHelp[C.id], cx, top + 208, 18, BONE, 'center');
      }
      if (!touching()) txt(ctx, 'PUNCH: F OR J   KICK: G OR K   FART: H OR L   SUPER: T OR I', 640, 376, 18, GREY, 'center');
      hint('UP/DOWN: CHOOSE   ENTER: SELECT   P: BACK TO THE FIGHT', 708);
    }
  }

  // ---------- RESULT ----------
  let result = null;
  function resultPick(i) {
    AU().sfx('confirm');
    if (i === 0) {
      if (online()) { net.rematch[net.local] = true; net.conn.send({ t: 'rematch' }); tryRematch(); }
      else startFight(S.f[0].ch, S.f[1].ch, stage + 1);
    } else if (i === 1) { if (online()) net.conn.send({ t: 'reselect' }); if (net.ls) { net.ls.stop(); net.ls = null; } openSelect(); }
    else toTitle();
  }
  function tryRematch() {
    if (net.rematch[0] && net.rematch[1] && net.local === 0) {
      const st = stage + 1, c = [S.f[0].ch, S.f[1].ch];
      if (net.ls) net.ls.stop();
      net.delay = pickDelay(); net.conn.send({ t: 'start', c: c, stage: st, d: net.delay }); startFight(c[0], c[1], st);
    }
  }
  function drawResult() {
    result.t++;
    drawStage(stage);
    ctx.fillStyle = 'rgba(17,0,34,0.82)'; fullRect();
    fx.update(null, actors);
    if (tick % 4 === 0) fx.gas(rnd(0, W), H + 30, 0, -1, 1, { sp: 3.4, r: 34, life: 170, grow: 0.25 });
    fx.drawParts(ctx);
    const w = result.w, mx = w >= 0 ? 860 : 640;
    if (w >= 0) {
      const C = CH[S.f[w].ch], lose = CH[S.f[1 - w].ch];
      shadow(300, 600, 120);
      beginSprites(); previewActor(ghosts[w], 300, 592, 1.55, 1, 'win'); endSprites();
      const youWon = online() ? w === net.local : w === 0;
      big(ctx, youWon ? 'YOU WIN!' : 'YOU LOSE', mx, 126, 3, youWon ? 'gold' : 'ko');
      big(ctx, C.name, mx, 189, 2, BONE);
      const lines = FF.font.wrap('"' + C.quote[(S.frame + w) % C.quote.length] + '"', 27);
      panel(560, 213, 600, 90, 0.85); frame(560, 213, 600, 90, GAS);
      for (let i = 0; i < lines.length; i++) txt(ctx, lines[i], mx, (lines.length === 1 ? 267 : 252) + i * 30, 26, GAS, 'center');
      txt(ctx, lose.name + ' HAS BEEN AIRED OUT.', mx, 336, 18, GREY, 'center');
    } else big(ctx, 'DRAW', 640, 240, 6, 'gold');
    const items = ['REMATCH', 'CHANGE FIGHTERS', 'MAIN MENU'];
    if (online() && net.rematch[net.local]) items[0] = net.rematch[1 - net.local] ? 'STARTING…' : 'WAITING…';
    else if (online() && net.rematch[1 - net.local]) items[0] = 'REMATCH (READY!)';
    for (const n of navQ) {
      if (n.a === 'up') { result.sel = (result.sel + 2) % 3; AU().sfx('select'); }
      else if (n.a === 'down') { result.sel = (result.sel + 1) % 3; AU().sfx('select'); }
      else if (n.a === 'ok' && result.t > 30) { resultPick(result.sel); if (screen !== 'result') return; }
    }
    navQ = [];
    menuList(items, mx, 434, 68, result.sel, 40, function (i) { if (result.t > 30) resultPick(i); }, function (i) { result.sel = i; }, 700);
  }

  // ---------- ONLINE lobby ----------
  let onlineSel = 0;
  function netHandler(ev) {
    if (ev.t === 'retry') { net.err = 'JOIN FAILED. YOUR CODE IS STILL ACTIVE. ASK THEM TO RETRY.'; }
    else if (ev.t === 'code') { net.code = ev.code; net.state = 'hosting'; }
    else if (ev.t === 'open') { net.state = 'ready'; net.err = ''; net.rtt = 0; AU().sfx('confirm'); toast('OPPONENT CONNECTED!'); openSelect(); }
    else if (ev.t === 'error') { const m = ev.message || 'Connection problem.'; leaveNet(m); if (screen !== 'online') { go('online'); } net.state = 'menu'; }
    else if (ev.t === 'close') { if (net.conn) { leaveNet('Your opponent left the room.'); S = null; paused = false; go('online'); AU().music('menu'); } }
    else if (ev.t === 'msg') {
      const d = ev.data; if (!d) return;
      if (net.ls && net.ls.onMessage(d)) return;
      const other = 1 - net.local;
      if (d.t === 'pick' && sel) { const c = d.c | 0; if (c >= 0 && c < CH.length) { net.remotePick = c; sel.cur[other] = c; sel.pick[other] = c; sel.lock[other] = true; AU().sfx('confirm'); } }
      else if (d.t === 'unpick' && sel) { sel.lock[other] = false; }
      else if (d.t === 'ping') { net.conn.send({ t: 'pong', ts: d.ts }); }
      else if (d.t === 'pong') { const r = performance.now() - d.ts; if (r >= 0 && r < 5000) net.rtt = net.rtt ? net.rtt * 0.7 + r * 0.3 : r; }
      else if (d.t === 'start' && net.local === 1) { const c = d.c || [0, 0]; if (net.ls) net.ls.stop(); net.delay = Math.max(2, Math.min(15, d.d | 0)) || 3; startFight((c[0] | 0) % CH.length, (c[1] | 0) % CH.length, d.stage | 0); }
      else if (d.t === 'rematch') { net.rematch[other] = true; tryRematch(); }
      else if (d.t === 'reselect') { if (net.ls) { net.ls.stop(); net.ls = null; } openSelect(); toast('OPPONENT WANTS NEW FIGHTERS'); }
      else if (d.t === 'bye') { leaveNet('Your opponent left the room.'); S = null; paused = false; go('online'); AU().music('menu'); }
    }
  }
  function pickDelay() { return FF.net.suggestDelay ? FF.net.suggestDelay(net.rtt || 60) : 3; }
  function netHost() { net.local = 0; net.state = 'creating'; net.err = ''; net.conn = FF.net.host(netHandler, netOpts()); }
  function netJoin(code) { net.local = 1; net.state = 'connecting'; net.err = ''; net.code = code; net.conn = FF.net.join(code, netHandler, netOpts()); }
  function netOpts() { const q = new URLSearchParams(location.search); return q.get('net') === 'bc' ? { transport: 'bc' } : undefined; }
  function inviteLink() { return FF.BUILD !== 'artifact' && /^https?:$/.test(location.protocol) ? location.origin + location.pathname + '#' + net.code : ''; }
  function codeLen() { return (FF.net && FF.net.CODE_LEN) || 6; }
  function codeBoxes(str, cursor, top) {
    const y0 = top || 240, n = codeLen();
    const bw = 114, bh = 132, pitch = 132, mid = n === 6 ? 18 : 0;
    const x0 = snap((W - ((n - 1) * pitch + bw + mid)) / 2);
    for (let i = 0; i < n; i++) {
      const bx = x0 + i * pitch + (n === 6 && i >= 3 ? mid : 0), cur = cursor && i === str.length;
      panel(bx, y0, bw, bh, 0.9);
      if (str[i]) big(ctx, str[i], bx + 54, y0 + 105, 4, 'gold');
      frame(bx, y0, bw, bh, cur && (tick >> 4) % 2 ? GOLD : GAS);
    }
  }
  function drawOnline() {
    backdrop(0.86);
    const touchJoin = net.state === 'join' && touching();
    if (!touchJoin) big(ctx, 'ONLINE', 640, 99, 3, 'gold');
    const ok = FF.net && FF.net.available && (FF.net.available() || netOpts());
    if (!ok) {
      panel(150, 174, 981, 312); frame(150, 174, 981, 312, GAS);
      const lines = FF.BUILD === 'artifact'
        ? [['THIS VIEW CAN\'T REACH ANOTHER PLAYER.', GAS], ['', BONE], ['OPEN THE GAME ON CLAUDE.AI, SIGNED IN.', BONE], ['YOUR OPPONENT NEEDS THE GAME SHARED', BONE], ['WITH THEM, AND TO BE SIGNED IN TOO.', BONE]]
        : [['THIS BROWSER CAN\'T REACH ANOTHER PLAYER.', GAS], ['', BONE], ['TRY A CURRENT CHROME, EDGE OR FIREFOX.', BONE]];
      for (let i = 0; i < lines.length; i++) txt(ctx, lines[i][0], 640, 243 + i * 45, 26, lines[i][1], 'center');
      hint('ESC OR ENTER: BACK');
      hotspot(0, 0, W, H, toTitle);
      for (const n of navQ) if (n.a === 'ok' || n.a === 'esc' || n.a === 'back') toTitle();
      navQ = []; return;
    }
    if (net.state === 'menu') {
      txt(ctx, 'ONE OF YOU CREATES A ROOM. THE OTHER JOINS WITH THE CODE.', 640, 180, 26, BONE, 'center');
      if (FF.BUILD === 'artifact') txt(ctx, 'BOTH OF YOU NEED THIS GAME OPEN IN CLAUDE. SHARE IT FIRST.', 640, 222, 18, DIM, 'center');
      for (const n of navQ) {
        if (n.a === 'up' || n.a === 'down') { onlineSel = 1 - onlineSel; AU().sfx('select'); }
        else if (n.a === 'ok') onlinePick(onlineSel);
        else if (n.a === 'esc' || n.a === 'back') { toTitle(); navQ = []; return; }
      }
      menuList(['CREATE A ROOM', 'JOIN A ROOM'], 640, 300, 78, onlineSel, 40, onlinePick, function (i) { onlineSel = i; }, 620);
      if (net.err) { const ls = FF.font.wrap(net.err, 50); panel(150, 426, 981, 36 + ls.length * 30); for (let i = 0; i < ls.length; i++) txt(ctx, ls[i], 640, 468 + i * 30, 26, RED, 'center'); }
      hint('ESC: BACK');
    } else if (net.state === 'creating') {
      big(ctx, 'OPENING A ROOM…', 640, 366, 2, 'gas'); escLeaves();
    } else if (net.state === 'hosting') {
      big(ctx, 'YOUR ROOM CODE', 640, 204, 2, BONE);
      codeBoxes(net.code, false);
      txt(ctx, 'TELL YOUR OPPONENT: ONLINE, JOIN A ROOM, TYPE THIS CODE.', 640, 444, 26, BONE, 'center');
      const link = inviteLink();
      if (link) {
        const copied = net.copied && tick - net.copied < 120;
        panel(450, 480, 381, 51, 0.9); frame(450, 480, 381, 51, GAS);
        txt(ctx, copied ? 'COPIED!' : 'COPY INVITE LINK', 640, 519, 26, copied ? GOLD : BONE, 'center');
        hotspot(450, 480, 381, 51, function () { try { navigator.clipboard.writeText(link).then(function () { net.copied = tick; }, function () {}); } catch (e) {} });
      }
      if (net.err) txt(ctx, net.err, 640, 570, 18, GOLD, 'center');
      big(ctx, 'WAITING FOR OPPONENT' + '.'.repeat(1 + (Math.floor(tick / 25) % 3)), 640, 630, 2, 'gas');
      escLeaves();
    } else if (net.state === 'join') {
      const n = codeLen(), full = net.typed.length === n;
      big(ctx, 'TYPE THE ROOM CODE', 640, touchJoin ? 75 : 204, 2, touchJoin ? 'gold' : BONE);
      codeBoxes(net.typed, true, touchJoin ? 102 : 240);
      txt(ctx, full ? (touching() ? 'TAP JOIN' : 'PRESS ENTER TO JOIN') : 'ASK THE ROOM CREATOR FOR THEIR ' + n + '-DIGIT CODE.', 640, touchJoin ? 276 : 444, 26, full ? GAS : BONE, 'center');
      hint('ENTER: JOIN   BACKSPACE: FIX   ESC: BACK');
    } else if (net.state === 'connecting') {
      big(ctx, 'JOINING ROOM ' + net.code + '…', 640, 366, 2, 'gas'); escLeaves();
    }
    navQ = [];
  }
  function escLeaves() {
    hint('ESC: CANCEL');
    for (const n of navQ) if (n.a === 'esc') { leaveNet(); AU().sfx('back'); }
  }
  function onlinePick(i) {
    AU().sfx('confirm');
    if (i === 0) netHost(); else openJoin('');
  }
  function openJoin(pre) {
    net.state = 'join'; net.typed = pre || ''; net.err = '';
    rawKey = function (e) {
      if (screen !== 'online' || net.state !== 'join') { rawKey = null; return false; }
      if (e.code === 'Escape') { net.state = 'menu'; rawKey = null; AU().sfx('back'); return true; }
      if (e.code === 'Backspace') { net.typed = net.typed.slice(0, -1); return true; }
      if (e.code === 'Enter' || e.code === 'NumpadEnter') { if (net.typed.length === codeLen()) { rawKey = null; netJoin(net.typed); } return true; }
      if (e.key && e.key.length === 1 && /[0-9]/.test(e.key) && net.typed.length < codeLen()) { net.typed += e.key; AU().sfx('select'); }
      return true;
    };
  }

  // ---------- main loop ----------
  const STEP = 1000 / 60;
  // Allow a tenth of a millisecond for quantized display timestamps. Keep
  // the fractional debt so a slightly early refresh never speeds up play.
  const CLOCK_TOLERANCE = 0.1;
  let last = 0, acc = 0;
  function logicTick() {
    tick++;
    pollPadNav();
    if (screen === 'fight') fightTick();
    else if (screen !== 'result') fx.update(null, actors);
    if (toastMsg && --toastMsg.t <= 0) toastMsg = null;
    if (net.conn && net.state === 'ready' && screen !== 'fight' && tick % 30 === 0) { try { net.conn.send({ t: 'ping', ts: performance.now() }); } catch (e) {} }
  }
  let detailedFrame = false;
  function draw() {
    if (startup) return drawStartup();
    const detailed = screen === 'title' || screen === 'select' || screen === 'vs' ||
      screen === 'fight' || (screen === 'result' && result.w >= 0);
    if (detailedFrame !== detailed) {
      detailedFrame = detailed;
      canvas.width = VW * (detailedFrame ? PX : 1);
      canvas.height = LH * (detailedFrame ? PX : 1);
      canvas.parentElement.classList.toggle('detailed', detailedFrame);
    }
    hot = []; ctx = mainCtx;
    if (detailedFrame) ctx.setTransform(1, 0, 0, 1, OX * PX, 0);
    else ctx.setTransform(1 / PX, 0, 0, 1 / PX, OX, 0);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.imageSmoothingEnabled = false;
    if (screen === 'title') drawTitle();
    else if (screen === 'help') drawHelp();
    else if (screen === 'select') drawSelect();
    else if (screen === 'vs') drawVs();
    else if (screen === 'fight') drawFight();
    else if (screen === 'result') drawResult();
    else if (screen === 'online') drawOnline();
    ctx = mainCtx;
    if (toastMsg && !(toastMsg.t < 12 && (toastMsg.t & 1))) { const w = FF.font.width(toastMsg.s, 1) + 48; panel(640 - w / 2, 111, w, 45, 0.9); frame(snap(640 - w / 2), 111, snap(w), 45, GAS); txt(ctx, toastMsg.s, 640, 144, 26, GAS, 'center'); }
    mouseDirty = false;
    if (screen === 'fight' && paused && touching()) soundControl(640, 654);
    if (!detailedFrame) arcadePalette();
  }
  function loop(now) {
    requestAnimationFrame(loop);
    if (startup) return;
    if (!last) last = now;
    let dt = now - last; last = now;
    if (dt > 250) dt = 250;
    acc += dt;
    // A display interval uses two quantized timestamps. Near a whole step,
    // follow the display until the signed remainder reaches a full tick.
    // Keeping that remainder preserves the 60 Hz rate through drift.
    const refreshTicks = Math.round(dt / STEP);
    const followingRefresh = refreshTicks > 0 &&
      Math.abs(dt - refreshTicks * STEP) <= 2 * CLOCK_TOLERANCE &&
      Math.abs(acc - refreshTicks * STEP) < STEP;
    let n = 0;
    while (n < 5 && !startup && (followingRefresh ? n < refreshTicks : acc + CLOCK_TOLERANCE >= STEP)) {
      acc -= STEP; logicTick(); n++;
    }
    if (n >= 5) acc = 0;
    if (n > 0) draw();
  }

  // Keep one animation loop. While the match art loads it draws no frames
  // and advances no ticks. A peer leaving can return straight to the lobby.
  let artRequest = null;
  function cancelArt() {
    const request = artRequest;
    if (!request) return;
    artRequest = startup = null;
    if (request.retry) {
      canvas.removeEventListener('pointerdown', request.retry);
      request.retry();
    }
    for (const id of request.ids) FF.cels.get(id).dispose();
    pollPadNav(true);
  }
  async function prepareArt(ids, match = null) {
    cancelArt();
    const request = artRequest = { ids, match };
    last = acc = 0;
    hot = []; navQ = []; keys.clear(); resetInputs();
    let failedOnce = false;
    while (request === artRequest) {
      startup = 'LOADING FIGHTERS...';
      drawStartup();
      try {
        await FF.cels.load(ids);
      } catch (error) {
        if (request !== artRequest) return;
        console.error('Could not prepare fighter art', error);
        // A tab opened before a deploy may point to a retired atlas. Retry
        // transient failures in place, then offer to refresh the game.
        const reload = FF.hostedArt && failedOnce;
        failedOnce = true;
        startup = reload ? 'FIGHTER ART UNAVAILABLE. TAP TO RELOAD GAME.' : 'FIGHTER ART COULD NOT LOAD. TAP TO RETRY.';
        drawStartup();
        await new Promise(resolve => {
          request.retry = resolve;
          canvas.addEventListener('pointerdown', resolve, { once: true });
        });
        request.retry = null;
        if (request !== artRequest) return;
        if (reload) { location.reload(); return; }
        continue;
      }
      if (request !== artRequest) return;
      artRequest = startup = null;
      pollPadNav(true); // A button held through loading is not a new menu press.
    }
  }

  async function boot() {
    resize(); fx.initSprites();
    const h = (location.hash || '').replace('#', '').toUpperCase();
    // The instant practice link needs neither the title lineup nor the rest
    // of the roster. Prepare them only if this player returns to the menu.
    await prepareArt([h === 'BEAN-STREET' ? 'rex' : 'lineup', 'impact']);
    if (h === 'BEAN-STREET') train();
    else {
      if (/^[0-9]{6}$/.test(h) && FF.net && FF.net.available && FF.net.available()) { mode = 'online'; go('online'); openJoin(h); }
      AU().music('menu');
    }
    draw();
    requestAnimationFrame(loop);
  }

  // Art checks use isolated actors and state. Opening a contact sheet during
  // a match must not replace its actors, consume events or move the camera.
  function debugSheet(ch, list, cols, options = {}) {
    const k = options.scale || .5, dir = options.left ? -1 : 1;
    const cv = document.createElement('canvas'), cw = 460 * k, height = 380 * k;
    cv.width = cw * cols; cv.height = height * list.length;
    const c = cv.getContext('2d');
    c.fillStyle = '#2a2438'; c.fillRect(0, 0, cv.width, cv.height);
    for (const [row, [mv, frames]] of list.entries()) {
      const state = sim.newMatch(ch, 0, 0), actor = anim.makeActor(ch);
      state.phase = 'fight';
      const f = state.f[0];
      f.x = dir === 1 ? 300 : 980; f.f = dir; f.mt = options.meter ?? 30;
      state.f[1].x = dir === 1 ? sim.XR : sim.XL;
      if (mv === 'vip_sb') {
        // Leave room for the crossover. Keep the sheet clock free of hitstop.
        state.f[1].x = sim.W / 2;
        state.f[1].inv = M[mv].dur;
      }
      if (M[mv]) {
        if (M[mv].air) { f.y = GY - 170; f.vy = -5; }
        f.st = 'atk'; f.mv = mv;
      } else {
        f.st = mv; f.stun = 999;
        if (mv === 'airhit' || mv === 'ko') { f.vy = -12; f.vx = -dir * 6; }
        if (mv === 'jump') { f.vy = -CH[ch].jv; f.vx = dir * 3; }
        if (mv === 'walk') f.vx = CH[ch].walk * dir;
        if (mv === 'dash') f.vx = sim.dashSpeed(f) * dir;
        if (mv === 'backdash') f.vx = -18 * dir;
      }
      for (let n = 0; n <= frames[frames.length - 1]; n++) {
        anim.advance(actor, f, state);
        const col = frames.indexOf(n);
        if (col >= 0) {
          c.save();
          c.translate(col * cw, row * height);
          c.beginPath(); c.rect(0, 0, cw, height); c.clip();
          c.scale(k, k);
          if (options.labels) {
            c.fillStyle = '#ffffff'; c.font = '16px monospace'; c.fillText(mv + '  ' + n, 10, 19);
          }
          c.translate(230 - f.x, 360 - f.y);
          c.fillStyle = '#635676'; c.fillRect(f.x - 230, GY, 460, 3);
          const pose = actor.pose || anim.targetPose(f, state);
          const move = f.st === 'atk' ? M[f.mv] : null;
          fx.drawProjectiles(c, state, 0);
          actor.art?.jet?.(c, actor, f);
          drawBody(c, actor, f, pose);
          fx.drawProjectiles(c, state, 1);
          if (options.boxes) {
            c.lineWidth = 2;
            c.strokeStyle = '#66ccff'; c.strokeRect(...sim.hurt(f));
            c.strokeStyle = '#ff805a';
            for (const hit of move?.hit || []) if (f.t >= hit.a[0] && f.t <= hit.a[1]) c.strokeRect(...sim.hitBox(f, hit));
            c.fillStyle = '#ddff33'; c.fillRect(actor.butt.x - 3, actor.butt.y - 3, 6, 6);
          }
          c.restore();
        }
        state.ev.length = 0;
        sim.step(state, mv === 'walk' ? (dir === 1 ? B.R : B.L) : mv === 'crouch' ? B.D : 0, 0);
      }
    }
    return cv.toDataURL('image/png');
  }
  // test hooks
  FF.game = { get S() { return S; }, get screen() { return screen; }, get net() { return net; }, get paused() { return paused; }, startFight: function (a, b, st, m) { mode = m || 'test'; startFight(a, b, st || 0); }, skipVs: function () { if (vs) vs.t = 200; },
    setScreen: go, keys: keys, get view() { return view; }, debugSheet: debugSheet, get actors() { return actors; }, get renderTelemetry() { return renderTelemetry; } };
  if (window.claude && window.claude.hot && window.claude.hot.ready) window.claude.hot.ready(boot); else boot();
})();
