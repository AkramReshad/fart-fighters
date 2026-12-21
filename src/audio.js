/* Fart Fighters - audio.js
 * 100% synthesized Web Audio: serious arcade-fighter SFX, procedural music,
 * and (most importantly) farts. Classic script, exposes FF.audio.
 */
(function () {
  'use strict';
  const FF = window.FF = window.FF || {};
  const AC = window.AudioContext || window.webkitAudioContext;

  // ---------------------------------------------------------------- state
  let ctx = null;
  let master, comp, clipper, sfxBus, musicBus, revIn, rawAn, postAn;
  let noiseBuf = null, pulseWave = null, pulseWide = null, crunchCurve = null;
  let muted = true;
  let lastUnlock = 0;
  const MASTER_VOL = 0.8;

  // ---------------------------------------------------------------- utils
  const R = (a, b) => a + Math.random() * (b - a);
  const RI = (a, b) => Math.floor(R(a, b + 1));
  const chance = (p) => Math.random() < p;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

  function ok() {
    if (muted || !ctx || ctx.state === 'closed') return false;
    // While suspended, sounds would queue up and burst on resume; only allow
    // them in the moment right after an unlock gesture.
    return ctx.state === 'running' || (performance.now() - lastUnlock < 400);
  }
  const now = () => ctx.currentTime + 0.003;

  // ---------------------------------------------------------------- graph
  function build() {
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : MASTER_VOL;

    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.knee.value = 8;
    comp.ratio.value = 6;
    comp.attack.value = 0.002;
    comp.release.value = 0.18;

    // Soft clipper: linear below 0.6, smoothly saturates to max 0.95.
    clipper = ctx.createWaveShaper();
    const n = 4096, c = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1, ax = Math.abs(x);
      c[i] = ax < 0.6 ? x : Math.sign(x) * (0.6 + 0.35 * Math.tanh((ax - 0.6) / 0.35));
    }
    clipper.curve = c;

    rawAn = ctx.createAnalyser(); rawAn.fftSize = 2048;
    postAn = ctx.createAnalyser(); postAn.fftSize = 2048;

    sfxBus = ctx.createGain(); sfxBus.gain.value = 1;
    musicBus = ctx.createGain(); musicBus.gain.value = 0.25;
    sfxBus.connect(master);
    musicBus.connect(master);
    master.connect(comp);
    master.connect(rawAn);
    comp.connect(clipper);
    clipper.connect(ctx.destination);
    clipper.connect(postAn);

    // Noise
    const len = Math.floor(ctx.sampleRate * 2);
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const nd = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) nd[i] = Math.random() * 2 - 1;

    // Pulse waves (narrow = flappier)
    pulseWave = makePulse(0.18);
    pulseWide = makePulse(0.32);

    // Crunch distortion curve
    crunchCurve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) {
      const x = (i / 1023) * 2 - 1, k = 12;
      crunchCurve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
    }

    // Fake hall reverb (generated impulse response)
    const conv = ctx.createConvolver();
    const irLen = Math.floor(ctx.sampleRate * 2.4);
    const ir = ctx.createBuffer(2, irLen, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < irLen; i++) {
        const x = i / irLen;
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - x, 3.2) * (i < 40 ? i / 40 : 1);
      }
    }
    conv.buffer = ir;
    revIn = conv;
    const revOut = ctx.createGain(); revOut.gain.value = 0.45;
    conv.connect(revOut); revOut.connect(sfxBus);
  }

  function makePulse(duty) {
    const N = 48, re = new Float32Array(N), im = new Float32Array(N);
    for (let k = 1; k < N; k++) re[k] = (2 / (k * Math.PI)) * Math.sin(Math.PI * k * duty);
    return ctx.createPeriodicWave(re, im);
  }

  // ---------------------------------------------------------------- building blocks
  // Output node for one sound: vol / pan / reverb send; auto-disconnects.
  function out(opts, vol, rev, life) {
    const g = ctx.createGain();
    const v = opts && typeof opts.vol === 'number' ? clamp(opts.vol, 0, 2) : 1;
    g.gain.value = vol * v;
    let pan = null;
    if (opts && typeof opts.pan === 'number' && opts.pan && ctx.createStereoPanner) {
      pan = ctx.createStereoPanner();
      pan.pan.value = clamp(opts.pan, -1, 1);
      g.connect(pan); pan.connect(sfxBus);
    } else g.connect(sfxBus);
    let send = null;
    if (rev) { send = ctx.createGain(); send.gain.value = rev; g.connect(send); send.connect(revIn); }
    setTimeout(() => {
      try { g.disconnect(); if (pan) pan.disconnect(); if (send) send.disconnect(); } catch (e) { /* */ }
    }, ((life || 2) + 0.5) * 1000);
    return g;
  }

  // Gain with fast attack + exponential decay.
  function env(dest, t, a, peak, d) {
    const g = ctx.createGain();
    peak = Math.max(peak, 0.0002);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + Math.max(a, 0.0005));
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(a, 0.0005) + d);
    g.gain.setValueAtTime(0, t + a + d + 0.01);
    g.connect(dest);
    return g;
  }

  function tone(type, f0, f1, t, dur, dest, sweep) {
    const o = ctx.createOscillator();
    if (type === 'pulse') o.setPeriodicWave(pulseWave);
    else if (type === 'pulse2') o.setPeriodicWave(pulseWide);
    else o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + (sweep || dur));
    o.connect(dest);
    o.start(t); o.stop(t + dur + 0.05);
    return o;
  }

  function noise(t, dur, dest) {
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf; s.loop = true;
    s.connect(dest);
    s.start(t, Math.random() * (noiseBuf.duration - 0.2));
    s.stop(t + dur + 0.05);
    return s;
  }

  function filt(type, f, q, dest) {
    const b = ctx.createBiquadFilter();
    b.type = type; b.frequency.value = f; b.Q.value = q == null ? 0.7 : q;
    b.connect(dest);
    return b;
  }

  function shaper(dest) {
    const w = ctx.createWaveShaper(); w.curve = crunchCurve; w.oversample = '2x';
    w.connect(dest); return w;
  }

  // ---------------------------------------------------------------- SFX
  const SFX = {
    fuse(o) {
      const t = now(), dest = out(o, 0.28, 0, 0.2);
      noise(t, 0.19, filt('bandpass', 2600, 1.2, env(dest, t, 0.008, 0.7, 0.17)));
    },

    pressure(o) {
      const t = now(), dest = out(o, 0.32, 0, 0.3);
      tone('triangle', 105, 61, t, 0.22, env(dest, t, 0.018, 0.65, 0.19), 0.19);
      tone('sine', 82, 45, t + 0.07, 0.21, env(dest, t + 0.07, 0.025, 0.5, 0.16), 0.16);
    },

    hit(o) {
      const p = clamp(typeof o.p === 'number' ? o.p : 10, 3, 40), k = (p - 3) / 37;
      const t = now(), big = p >= 30;
      const o1 = out(o, 0.32 + 0.22 * k, big ? 0.35 : 0.06 + 0.1 * k, 1.6);
      // thump: sine with fast pitch drop
      tone('sine', R(175, 205) - 95 * k, (52 - 18 * k) * R(0.9, 1.1), t, 0.12 + 0.4 * k,
        env(o1, t, 0.002, 0.95, 0.1 + 0.3 * k), 0.04 + 0.1 * k);
      // smack: lowpassed noise burst
      noise(t, 0.12 + 0.25 * k,
        filt('lowpass', (3400 - 2200 * k) * R(0.9, 1.1), 0.9, env(o1, t, 0.001, 0.9, 0.035 + 0.13 * k)));
      // transient click
      noise(t, 0.03, filt('highpass', 2200 + R(0, 800), 0.7, env(o1, t, 0.0005, 0.35, 0.012)));
      if (p >= 14) { // crunch
        const cg = env(o1, t, 0.001, 0.22 + 0.25 * k, 0.05 + 0.12 * k);
        const sh = shaper(filt('bandpass', R(700, 1300), 0.9, cg));
        noise(t, 0.25, sh);
        tone('square', R(70, 110), 40, t, 0.2, sh, 0.15);
      }
      if (big) { // huge finishing blow
        tone('sine', R(62, 70), 26, t, 0.8, env(o1, t + 0.005, 0.004, 0.9, 0.75), 0.6);
        noise(t, 0.7, filt('lowpass', 280, 1.2, env(o1, t, 0.004, 0.8, 0.6)));
        noise(t + 0.035, 0.15, filt('bandpass', 1800, 1, env(o1, t + 0.035, 0.001, 0.5, 0.08)));
      }
    },

    block(o) {
      const t = now(), o1 = out(o, 0.22, 0.05, 0.5);
      const hp = filt('highpass', 1200, 0.7, env(o1, t, 0.0008, 0.6, 0.075));
      const f = R(0.95, 1.06);
      tone('square', 2100 * f, 0, t, 0.1, hp);
      tone('square', 3170 * f, 0, t, 0.1, hp);
      tone('triangle', 4420 * f, 0, t, 0.1, hp);
      noise(t, 0.04, filt('bandpass', 3500, 1.5, env(o1, t, 0.0005, 1.0, 0.03)));
      tone('sine', 320, 180, t, 0.05, env(o1, t, 0.001, 0.6, 0.035));
    },

    swing(o) {
      const heavy = !!o.heavy, t = now(), d = heavy ? 0.24 : 0.13;
      const o1 = out(o, heavy ? 0.5 : 0.4, 0, 0.6);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(1, t + d * 0.4);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      g.connect(o1);
      const bp = filt('bandpass', heavy ? 300 : 700, 1.3, g);
      bp.frequency.setValueAtTime(heavy ? 300 : 700, t);
      bp.frequency.exponentialRampToValueAtTime((heavy ? 1500 : 2800) * R(0.9, 1.1), t + d * 0.6);
      bp.frequency.exponentialRampToValueAtTime(heavy ? 600 : 1500, t + d);
      const n = ctx.createGain(); n.gain.value = 3; n.connect(bp);
      noise(t, d, n);
    },

    jump(o) {
      const t = now(), o1 = out(o, 0.25, 0, 0.4);
      tone('sine', 180, 420, t, 0.1, env(o1, t, 0.003, 0.5, 0.09), 0.08);
      noise(t, 0.12, filt('bandpass', 1400, 1, env(o1, t, 0.01, 0.6, 0.09)));
    },

    land(o) {
      const t = now(), o1 = out(o, 0.35, 0, 0.4);
      tone('sine', 120, 55, t, 0.1, env(o1, t, 0.002, 0.7, 0.08), 0.06);
      noise(t, 0.08, filt('lowpass', 500, 0.7, env(o1, t, 0.001, 0.7, 0.05)));
    },

    thud(o) {
      const t = now(), o1 = out(o, 0.45, 0.05, 0.6);
      tone('sine', 95, 38, t, 0.25, env(o1, t, 0.002, 0.9, 0.22), 0.15);
      noise(t, 0.2, filt('lowpass', 350, 1, env(o1, t, 0.001, 1, 0.15)));
    },

    slam(o) {
      const t = now(), o1 = out(o, 0.5, 0.2, 1.2);
      tone('sine', 72, 26, t, 0.7, env(o1, t, 0.003, 1, 0.65), 0.5);
      noise(t, 0.5, filt('lowpass', 650, 0.8, env(o1, t, 0.001, 0.9, 0.35)));
      const sh = shaper(filt('lowpass', 1600, 0.7, env(o1, t, 0.001, 0.3, 0.12)));
      noise(t, 0.15, sh);
    },

    boom(o) {
      const small = !!o.small, t = now(), d = small ? 0.35 : 1.0;
      const o1 = out(o, small ? 0.4 : 0.55, small ? 0.08 : 0.3, d + 0.5);
      const lp = filt('lowpass', small ? 3000 : 2200, 0.8, env(o1, t, 0.002, 1, d));
      lp.frequency.setValueAtTime(small ? 3000 : 2200, t);
      lp.frequency.exponentialRampToValueAtTime(small ? 250 : 90, t + d);
      noise(t, d, lp);
      tone('sine', small ? 120 : 65, small ? 50 : 24, t, d, env(o1, t, 0.003, small ? 0.6 : 0.9, d * 0.9), d * 0.8);
      if (!small) noise(t, 0.2, shaper(filt('lowpass', 1200, 0.7, env(o1, t, 0.001, 0.25, 0.15))));
    },

    puff(o) {
      const t = now(), o1 = out(o, 0.4, 0.05, 0.6);
      const lp = filt('lowpass', 1800, 0.6, env(o1, t, 0.04, 0.8, 0.33));
      lp.frequency.setValueAtTime(1800, t);
      lp.frequency.exponentialRampToValueAtTime(400, t + 0.35);
      noise(t, 0.4, lp);
    },

    cough(o) {
      const t = now(), o1 = out(o, 0.35, 0, 0.5);
      [[0, 1], [0.11, 0.7]].forEach(([dt, a]) => {
        const tt = t + dt, f = R(170, 210) * (a < 1 ? 0.85 : 1);
        const g = env(o1, tt, 0.004, a, 0.06);
        const bp = filt('bandpass', R(900, 1300), 3, g);
        const ng = ctx.createGain(); ng.gain.value = 4; ng.connect(bp);
        noise(tt, 0.08, ng);
        const sg = ctx.createGain(); sg.gain.value = 0.25; sg.connect(filt('lowpass', 1500, 1, g));
        tone('pulse2', f, f * 0.75, tt, 0.07, sg);
      });
    },

    armor(o) {
      const t = now(), o1 = out(o, 0.4, 0.08, 0.6);
      const lp = filt('lowpass', 1400, 1, env(o1, t, 0.001, 0.5, 0.3));
      const f = R(0.95, 1.05);
      tone('triangle', 180 * f, 0, t, 0.35, lp);
      tone('triangle', 263 * f, 0, t, 0.35, lp);
      tone('square', 411 * f, 0, t, 0.35, lp);
      noise(t, 0.06, filt('lowpass', 800, 0.7, env(o1, t, 0.001, 0.8, 0.05)));
    },

    special(o) {
      const t = now(), o1 = out(o, 0.25, 0.15, 0.6);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.8, t + 0.02);
      g.gain.setValueAtTime(0.8, t + 0.18);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      g.connect(o1);
      const lp = filt('lowpass', 800, 4, g);
      lp.frequency.setValueAtTime(800, t);
      lp.frequency.exponentialRampToValueAtTime(5000, t + 0.2);
      const a = tone('sawtooth', 200, 900, t, 0.3, lp, 0.2);
      const b = tone('square', 302, 1350, t, 0.3, lp, 0.2);
      const lfo = ctx.createOscillator(); lfo.frequency.value = 32;
      const lg = ctx.createGain(); lg.gain.value = 25; lfo.connect(lg);
      lg.connect(a.frequency); lg.connect(b.frequency);
      lfo.start(t); lfo.stop(t + 0.35);
    },

    super(o) {
      const t = now(), o1 = out(o, 0.35, 0.45, 2);
      // rising sweep
      const sg = ctx.createGain();
      sg.gain.setValueAtTime(0.0001, t);
      sg.gain.exponentialRampToValueAtTime(0.7, t + 0.45);
      sg.gain.exponentialRampToValueAtTime(0.0001, t + 0.62);
      sg.connect(o1);
      const bp = filt('bandpass', 300, 5, sg);
      bp.frequency.setValueAtTime(300, t);
      bp.frequency.exponentialRampToValueAtTime(4000, t + 0.5);
      tone('sawtooth', 110, 1760, t, 0.62, bp, 0.5);
      tone('sawtooth', 111.5, 1790, t, 0.62, bp, 0.5);
      const ng = ctx.createGain(); ng.gain.value = 1.2; ng.connect(sg);
      const hp = filt('highpass', 500, 0.7, ng);
      hp.frequency.setValueAtTime(500, t);
      hp.frequency.exponentialRampToValueAtTime(7000, t + 0.5);
      noise(t, 0.62, hp);
      // shimmer pings
      for (let i = 0; i < 9; i++) {
        const tt = t + R(0.08, 0.6);
        tone('sine', R(2000, 5200), 0, tt, 0.25, env(o1, tt, 0.002, 0.12, 0.22));
      }
      // low boom on the flash
      const tb = t + 0.48;
      tone('sine', 95, 32, tb, 0.5, env(o1, tb, 0.003, 0.9, 0.45), 0.4);
      noise(tb, 0.4, filt('lowpass', 900, 0.8, env(o1, tb, 0.002, 0.6, 0.35)));
    },

    ko(o) {
      const t = now(), o1 = out(o, 0.55, 0.7, 3);
      const lp = filt('lowpass', 3000, 0.8, env(o1, t, 0.003, 1, 1.5));
      lp.frequency.setValueAtTime(3000, t);
      lp.frequency.exponentialRampToValueAtTime(60, t + 1.5);
      noise(t, 1.5, lp);
      tone('sine', 75, 18, t, 1.5, env(o1, t, 0.004, 1, 1.45), 1.3);
      const saw = filt('lowpass', 220, 1.5, env(o1, t, 0.005, 0.5, 1.2));
      tone('sawtooth', 58, 28, t, 1.3, saw, 1.2);
      noise(t, 0.3, shaper(filt('lowpass', 1500, 0.7, env(o1, t, 0.001, 0.3, 0.25))));
      // slow-mo echo boom
      const t2 = t + 0.14;
      tone('sine', 60, 22, t2, 0.9, env(o1, t2, 0.01, 0.45, 0.85), 0.8);
    },

    round(o) {
      const t = now(), o1 = out(o, 0.25, 0.4, 1.8);
      const lp = filt('lowpass', 2600, 1.5, env(o1, t, 0.004, 0.8, 1.0));
      lp.frequency.setValueAtTime(2600, t);
      lp.frequency.exponentialRampToValueAtTime(260, t + 0.95);
      [45, 52, 57, 60, 64].forEach((m) => {
        tone('sawtooth', mtof(m) * 0.997, 0, t, 1.05, lp);
        tone('sawtooth', mtof(m) * 1.004, 0, t, 1.05, lp);
      });
      tone('sine', 110, 50, t, 0.9, env(o1, t, 0.003, 0.9, 0.85), 0.4);
      noise(t, 0.6, filt('highpass', 2500, 0.7, env(o1, t, 0.002, 0.35, 0.55)));
    },

    fight(o) {
      const t = now(), o1 = out(o, 0.28, 0.3, 1.4);
      const lp = filt('lowpass', 5000, 2, env(o1, t, 0.0015, 0.7, 0.55));
      lp.frequency.setValueAtTime(5000, t);
      lp.frequency.exponentialRampToValueAtTime(500, t + 0.45);
      const sh = shaper(lp);
      const pre = ctx.createGain(); pre.gain.value = 0.35; pre.connect(sh);
      [38, 45, 50, 57, 62].forEach((m) => {
        tone('sawtooth', mtof(m) * 0.996, 0, t, 0.6, pre);
        tone('sawtooth', mtof(m) * 1.005, 0, t, 0.6, pre);
      });
      tone('sine', 150, 40, t, 0.4, env(o1, t, 0.001, 1, 0.35), 0.15);
      noise(t, 0.15, filt('bandpass', 2200, 0.8, env(o1, t, 0.0005, 1, 0.09)));
    },

    win(o) {
      const t = now(), o1 = out(o, 0.2, 0.3, 2);
      const brass = (m, tt, d, a) => {
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, tt);
        g.gain.exponentialRampToValueAtTime(a, tt + 0.015);
        g.gain.setValueAtTime(a * 0.8, tt + d - 0.05);
        g.gain.exponentialRampToValueAtTime(0.0001, tt + d + 0.12);
        g.connect(o1);
        const lp = filt('lowpass', 700, 1.2, g);
        lp.frequency.setValueAtTime(700, tt);
        lp.frequency.exponentialRampToValueAtTime(3200, tt + 0.06);
        lp.frequency.exponentialRampToValueAtTime(1600, tt + d);
        tone('sawtooth', mtof(m) * 0.997, 0, tt, d + 0.15, lp);
        tone('sawtooth', mtof(m) * 1.004, 0, tt, d + 0.15, lp);
      };
      brass(67, t, 0.09, 0.5); brass(72, t + 0.11, 0.09, 0.5); brass(76, t + 0.22, 0.09, 0.5);
      const th = t + 0.33;
      [60, 64, 67, 72, 79].forEach((m) => brass(m, th, 0.85, 0.3));
      tone('sine', 130, 45, th, 0.4, env(o1, th, 0.002, 1, 0.35), 0.12);
      noise(th, 0.9, filt('highpass', 4000, 0.7, env(o1, th, 0.002, 0.5, 0.85)));
    },

    select(o) {
      const t = now(), o1 = out(o, 0.18, 0, 0.3);
      tone('square', 880, 0, t, 0.04, filt('lowpass', 3500, 0.7, env(o1, t, 0.001, 0.6, 0.035)));
    },

    confirm(o) {
      const t = now(), o1 = out(o, 0.2, 0.08, 0.5);
      [[0, 660], [0.06, 990]].forEach(([dt, f]) => {
        const g = filt('lowpass', 4000, 0.7, env(o1, t + dt, 0.001, 0.6, 0.09));
        tone('square', f, 0, t + dt, 0.1, g);
        tone('triangle', f * 2, 0, t + dt, 0.1, g);
      });
    },

    back(o) {
      const t = now(), o1 = out(o, 0.2, 0, 0.4);
      tone('square', 520, 300, t, 0.1, filt('lowpass', 2500, 0.7, env(o1, t, 0.001, 0.6, 0.09)), 0.09);
    },

    tick(o) {
      const t = now(), o1 = out(o, 0.25, 0, 0.3);
      tone('sine', 1800, 0, t, 0.05, env(o1, t, 0.0005, 0.6, 0.04));
      tone('triangle', 900, 0, t, 0.06, env(o1, t, 0.0005, 0.6, 0.05));
    },
  };

  // ---------------------------------------------------------------- FARTS
  // Random-walk pitch contour: exponential glide a->b with wandering.
  function contour(n, a, b, wander) {
    const c = new Float32Array(n);
    let w = 0, vel = 0;
    for (let i = 0; i < n; i++) {
      const x = i / (n - 1);
      vel = vel * 0.7 + (Math.random() * 2 - 1) * wander * 0.35;
      w = (w + vel) * 0.92;
      c[i] = Math.max(20, a * Math.pow(b / a, x) * Math.exp(w));
    }
    return c;
  }

  // Irregular amplitude envelope (fast attack, wobbly sustain, gaps, release).
  function ampCurve(n, dur, P) {
    const c = new Float32Array(n);
    const a = Math.min(0.3, (P.att || 0.01) / dur);
    const r = clamp(P.rel || 0.15, 0.04, 0.8);
    const gaps = [];
    for (let g = 0; g < (P.gaps || 0); g++) gaps.push([R(0.2, 0.8), R(0.015, 0.045)]);
    let w = Math.random();
    for (let i = 0; i < n; i++) {
      const x = i / (n - 1);
      let e = x < a ? x / a : (x > 1 - r ? Math.pow((1 - x) / r, 1.4) : 1);
      w = w * 0.75 + Math.random() * 0.25;
      e *= 1 - (P.irr || 0) * w;
      for (const [gc, gw] of gaps) if (Math.abs(x - gc) < gw) e *= 0.05;
      if (P.cresc) e *= 0.12 + 0.88 * Math.pow(x, P.cresc);
      c[i] = e;
    }
    c[0] = 0; c[n - 1] = 0;
    return c;
  }

  function scaled(src, mul, lo, hi) {
    const c = new Float32Array(src.length);
    for (let i = 0; i < src.length; i++) c[i] = clamp(src[i] * mul, lo, hi);
    return c;
  }

  // The core fart voice.
  function fartVoice(t, P, dest) {
    const dur = P.dur;
    const n = Math.max(24, Math.round(dur * 220));
    const pc = contour(n, P.f0, P.f1, P.wander);
    if (P.squeak) { // comedic upward squeak at the end
      const s = Math.floor(n * (1 - R(0.15, 0.25)));
      for (let i = s; i < n; i++) pc[i] *= 1 + (P.squeak - 1) * Math.pow((i - s) / (n - 1 - s), 1.5);
    }

    const e = ctx.createGain(); e.gain.value = 0;
    e.gain.setValueCurveAtTime(ampCurve(n, dur, P), t, dur);
    const vol = ctx.createGain(); vol.gain.value = P.vol;
    e.connect(vol); vol.connect(dest);

    // resonant lowpass that tracks pitch a bit
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = P.q;
    const fc = new Float32Array(n);
    for (let i = 0; i < n; i++) fc[i] = clamp(P.ff * Math.pow(pc[i] / P.f0, 0.8), 120, 5000);
    lp.frequency.setValueCurveAtTime(fc, t, dur);
    lp.connect(e);

    // sputter AM
    const am = ctx.createGain();
    const depth = clamp(P.sputDepth || 0, 0, 0.95);
    am.gain.value = 1 - depth / 2;
    am.connect(lp);
    const stops = [];
    if (depth > 0) {
      const lfo = ctx.createOscillator();
      lfo.type = P.lfoType || pick(['triangle', 'sine', 'square']);
      lfo.frequency.setValueCurveAtTime(
        contour(Math.max(8, Math.round(n / 4)), P.sput, (P.sputEnd || P.sput) * R(0.75, 1.25), 0.25), t, dur);
      const lg = ctx.createGain(); lg.gain.value = depth / 2;
      lfo.connect(lg); lg.connect(am.gain);
      stops.push(lfo);
    }

    // main buzzy oscillator
    const o1 = ctx.createOscillator();
    if (P.wave === 'saw') o1.type = 'sawtooth';
    else o1.setPeriodicWave(P.wave === 'pulse2' ? pulseWide : pulseWave);
    o1.frequency.setValueCurveAtTime(pc, t, dur);
    const g1 = ctx.createGain(); g1.gain.value = 0.6; o1.connect(g1); g1.connect(am);
    stops.push(o1);

    // detuned second osc -> irregular beating
    const o2 = ctx.createOscillator(); o2.type = 'sawtooth';
    o2.frequency.setValueCurveAtTime(scaled(pc, R(1.012, 1.035), 20, 4000), t, dur);
    const g2 = ctx.createGain(); g2.gain.value = 0.3; o2.connect(g2); g2.connect(am);
    stops.push(o2);

    // air
    if (P.noise) {
      const ng = ctx.createGain(); ng.gain.value = P.noise * 2.5;
      ng.connect(am);
      const bp = filt('bandpass', P.ff * R(1.1, 1.6), 0.8, ng);
      noise(t, dur, bp);
    }

    // low end
    if (P.sub) {
      const so = ctx.createOscillator(); so.type = 'sine';
      so.frequency.setValueCurveAtTime(pc, t, dur);
      const sg = ctx.createGain(); sg.gain.value = P.sub * 0.6;
      so.connect(sg); sg.connect(e);
      stops.push(so);
    }

    // wet bubbles: short rising sine "bloops"
    if (P.wet) {
      const m = Math.max(16, Math.round(dur * 300));
      const bc = new Float32Array(m), bf = new Float32Array(m);
      let f = R(250, 500);
      for (let i = 0; i < m;) {
        if (Math.random() < P.wet * 0.1) {
          const len = RI(2, 5); f = R(220, 650);
          for (let j = 0; j < len && i < m; j++, i++) {
            bc[i] = Math.sin(Math.PI * (j + 0.5) / len) * R(0.5, 1);
            bf[i] = f * (1 + j * 0.25);
          }
        } else { bf[i] = f; i++; }
      }
      bc[0] = 0; bc[m - 1] = 0;
      const bo = ctx.createOscillator(); bo.type = 'sine';
      bo.frequency.setValueCurveAtTime(bf, t, dur);
      const bg = ctx.createGain(); bg.gain.value = 0;
      bg.gain.setValueCurveAtTime(bc, t, dur);
      const bv = ctx.createGain(); bv.gain.value = P.wet * 0.25;
      bo.connect(bg); bg.connect(bv); bv.connect(e);
      stops.push(bo);
    }

    stops.forEach((s) => { s.start(t); s.stop(t + dur + 0.02); });
  }

  const SQ = (p, a, b) => (chance(p) ? R(a, b) : 0);

  function fartParams(sz) {
    switch (sz) {
      case 0: return { // pathetic dud
        dur: R(0.07, 0.14), f0: R(190, 300), f1: R(100, 150), wander: 0.12,
        sput: R(25, 40), sputDepth: 0.7, ff: R(900, 1400), q: R(3, 5), vol: 0.45,
        noise: 0.5, wave: 'pulse', att: 0.004, rel: 0.6, irr: 0.5 };
      case 1: return { // cute poot
        dur: R(0.11, 0.19), f0: R(140, 210), f1: 0, wander: 0.08, squeak: SQ(0.3, 1.3, 1.7),
        sput: R(20, 35), sputDepth: R(0, 0.25), ff: R(700, 1100), q: R(4, 7), vol: 0.55,
        noise: 0.1, sub: 0.25, wave: chance(0.5) ? 'pulse' : 'pulse2', att: 0.006, rel: 0.35, irr: 0.15 };
      case 2: return { // medium rip
        dur: R(0.28, 0.42), f0: R(95, 140), f1: R(55, 80), wander: 0.18, squeak: SQ(0.25, 1.5, 2.2),
        sput: R(18, 32), sputDepth: R(0.4, 0.7), ff: R(550, 850), q: R(2.5, 5), vol: 0.6,
        noise: 0.2, sub: 0.3, wet: 0.3, wave: pick(['pulse', 'pulse', 'saw']), att: 0.008, rel: 0.2,
        irr: 0.4, gaps: chance(0.3) ? 1 : 0 };
      case 3: return { // big wet blast
        dur: R(0.5, 0.7), f0: R(80, 110), f1: R(45, 60), wander: 0.22, squeak: SQ(0.2, 1.6, 2.5),
        sput: R(14, 26), sputDepth: R(0.5, 0.7), ff: R(450, 750), q: R(2, 4), vol: 0.65,
        noise: 0.25, sub: 0.55, wet: 0.8, wave: pick(['pulse', 'saw']), att: 0.01, rel: 0.15,
        irr: 0.45, gaps: RI(0, 1) };
      case 4: return { // huge ripper
        dur: R(0.85, 1.05), f0: R(85, 120), f1: R(45, 60), wander: 0.3, squeak: SQ(0.35, 1.6, 2.6),
        sput: R(12, 30), sputDepth: R(0.55, 0.75), ff: R(500, 800), q: R(2.5, 4), vol: 0.65,
        noise: 0.22, sub: 0.55, wet: 0.6, wave: pick(['pulse', 'pulse2', 'saw']), att: 0.01, rel: 0.12,
        irr: 0.5, gaps: RI(1, 2) };
      default: return { // 5: even huger, flappier
        dur: R(1.1, 1.35), f0: R(70, 100), f1: R(40, 55), wander: 0.36, squeak: SQ(0.4, 1.8, 3),
        sput: R(10, 28), sputEnd: R(20, 40), sputDepth: R(0.6, 0.8), ff: R(450, 800), q: R(2.5, 5),
        vol: 0.7, noise: 0.25, sub: 0.65, wet: 1, wave: pick(['pulse', 'saw']), att: 0.012, rel: 0.1,
        irr: 0.55, gaps: RI(2, 3) };
    }
  }

  // Toot Cannon's dry report is the attack transient for all four Rex releases.
  function rexRelease(t, sz, opts) {
    const rush = sz === 2 && opts.jet;
    const rising = sz === 3;
    const megaton = sz === 5;
    const tail = megaton ? 0.64 : rush ? 0.26 : rising ? 0.15 : 0.09;
    const dest = out(opts, 0.85, 0, tail);

    noise(t, 0.04, filt('bandpass', 1760, 0.85, env(dest, t, 0.002, 0.58, 0.027)));
    tone('pulse2', 178, 96, t, 0.085,
      filt('lowpass', 1160, 0.75, env(dest, t, 0.003, 0.72, 0.075)));

    if (rush) {
      const air = filt('bandpass', 1600, 0.8, env(dest, t, 0.013, 0.62, tail));
      air.frequency.exponentialRampToValueAtTime(740, t + tail);
      noise(t, tail, air);
      tone('pulse', 114, 83, t, tail,
        filt('lowpass', 630, 0.8, env(dest, t, 0.012, 0.38, tail)));
    } else if (rising) {
      // The floor slap is part of the downward exhaust, even on a whiff.
      tone('triangle', 125, 48, t, tail, env(dest, t, 0.004, 0.66, tail));
      noise(t, 0.08, filt('lowpass', 620, 0.8, env(dest, t, 0.004, 0.42, 0.065)));
    } else if (megaton) {
      const body = filt('lowpass', 1260, 0.85, env(dest, t, 0.02, 0.7, tail));
      body.frequency.exponentialRampToValueAtTime(360, t + tail);
      tone('pulse2', 116, 54, t, tail, body);
      tone('triangle', 63, 38, t, tail, env(dest, t, 0.014, 0.48, tail));
      noise(t, tail, filt('bandpass', 1030, 0.65, env(dest, t, 0.016, 0.5, tail)));
    }
  }

  // Keep the same voice through a full kit. Attack size still determines
  // the envelope. The short accent makes even a quick neutral shot legible.
  const voices = {
    wiz: { pitch: 1.29, ff: 1050, sput: 16, wave: 'pulse2', accent: ['sine', 540, 1080, .16] },
    hip: { pitch: .72, ff: 410, sput: 12, wet: 1, sub: .66, accent: ['triangle', 119, 43, .19] },
    bee: { pitch: 1.68, ff: 1460, sput: 52, wave: 'saw', accent: ['sawtooth', 371, 537, .095] },
    bot: { pitch: .95, ff: 820, sput: 39, wave: 'pulse2', accent: ['square', 650, 322, .065] },
    pep: { pitch: 1.11, ff: 940, sput: 23, wave: 'pulse', accent: ['triangle', 165, 330, .12] },
    pin: { pitch: 1.4, ff: 1230, sput: 34, wave: 'pulse', accent: ['pulse2', 570, 126, .074] },
    bri: { pitch: .88, ff: 615, sput: 18, wet: .55, sub: .4, accent: ['sine', 156, 343, .13] },
    sku: { pitch: 1.19, ff: 1340, sput: 28, noise: .54, accent: ['triangle', 520, 187, .19] },
    hon: { pitch: 1.52, ff: 1080, sput: 10, wave: 'pulse2', accent: ['pulse', 320, 232, .12] },
    mag: { pitch: .65, ff: 380, sput: 9, sub: .8, noise: .46, accent: ['sawtooth', 97, 32, .24] }
  };
  function castRelease(t, sz, opts, voice) {
    const P = fartParams(sz);
    const { pitch, ff, sput, accent, wave = 'pulse', noise: airMix = .16, wet = 0, sub = .18 } = voice;
    const f0 = P.f0 * pitch;
    Object.assign(P, { f0, f1: (P.f1 || 122) * pitch, ff, sput, sputEnd: sput * 1.2,
      wave, noise: airMix, wet, sub, sputDepth: .52, squeak: 0, gaps: 0 });
    if (opts.jet) P.dur = Math.max(.32, P.dur);
    if (opts.fighter === 'bot') Object.assign(P, { f0: 124, f1: 62, wander: .01, irr: 0, lfoType: 'square' });
    if (opts.fighter === 'hon') P.squeak = 2.4;
    if (opts.fighter === 'bee' && sz === 1) { P.dur = .11; P.vol *= .76; }
    const dest = out(opts, .71, opts.fighter === 'wiz' ? .14 : .025, P.dur + .6);
    fartVoice(t, P, dest);
    const [type, start, end, length] = accent;
    tone(type, start, end, t, length, env(dest, t, .005, type === 'sine' ? .35 : .16, length));
    if (opts.fighter === 'hon' || opts.fighter === 'wiz') {
      tone(type, end, end * 1.5, t + length, length * .75, env(dest, t + length, .007, .13, length * .7));
    }
    if (opts.jet) {
      const air = filt('bandpass', ff * 1.7, .8, env(dest, t, .018, .55, P.dur));
      air.frequency.exponentialRampToValueAtTime(ff * .65, t + P.dur);
      noise(t, P.dur, air);
    }
  }

  function fart(sz, opts) {
    if (!ok()) return;
    try {
      opts = opts || {};
      const t = now();
      if (opts.burp) {
        // Falling pitch through a throat resonance, with a short rattling onset.
        const dur = sz >= 4 ? 0.8 : 0.42;
        const throat = filt('bandpass', 510, 2, env(out(opts, 0.75, 0.03, dur + 0.2), t, 0.02, 0.85, dur));
        tone('sawtooth', 155, 49, t, dur, throat);
        tone('square', 78, 26, t, dur, throat);
        noise(t, 0.08, throat);
        return;
      }
      if (opts.fighter === 'rex' && (sz === 2 || (sz === 3 && opts.down) || sz === 5)) {
        return rexRelease(t, sz, opts);
      }
      sz = clamp(Math.round(typeof sz === 'number' && isFinite(sz) ? sz : 2), 0, 6);
      if (sz && voices[opts.fighter]) return castRelease(t, sz, opts, voices[opts.fighter]);
      if (opts.jet) return jetFart(t, opts);
      if (sz === 6) return nuke(t, opts);
      const P = fartParams(sz);
      if (!P.f1) P.f1 = P.f0 * R(0.72, 0.95);
      const o1 = out(opts, 0.75, sz >= 3 ? 0.08 : 0.02, P.dur + 0.6);
      if (sz === 0) {
        // "p" : a weak puff of air before the squeak
        const pg = env(o1, t, 0.003, 0.4, 0.05);
        noise(t, 0.06, filt('bandpass', R(1500, 2500), 1, pg));
        fartVoice(t + 0.02, P, o1);
        if (chance(0.55)) { // "...t" tiny afterthought
          const t2 = t + 0.02 + P.dur + R(0.1, 0.25);
          fartVoice(t2, Object.assign({}, P, { dur: R(0.03, 0.06), f0: P.f1 * R(0.9, 1.3), f1: P.f1 * 0.7, vol: 0.25 }), o1);
        }
        return;
      }
      fartVoice(t, P, o1);
      // big ones sometimes get a little trailing "afterflap"
      if (sz >= 3 && chance(0.35)) {
        const t2 = t + P.dur + R(0.04, 0.12);
        const Q = fartParams(1); Q.f0 = R(110, 180); Q.f1 = Q.f0 * R(0.6, 0.9); Q.vol = 0.35;
        fartVoice(t2, Q, o1);
      }
    } catch (e) { /* never throw */ }
  }

  function jetFart(t, opts) {
    const d = typeof opts.dur === 'number' ? clamp(opts.dur, 0.15, 3) : R(0.45, 0.6);
    const o1 = out(opts, 0.45, 0.05, d + 0.5);
    const e = ctx.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.exponentialRampToValueAtTime(1, t + 0.03);
    e.gain.setValueAtTime(1, t + d - 0.1);
    e.gain.exponentialRampToValueAtTime(0.0001, t + d);
    e.connect(o1);
    // flutter on the air
    const fl = ctx.createGain(); fl.gain.value = 0.8; fl.connect(e);
    const lfo = ctx.createOscillator(); lfo.frequency.value = R(25, 40);
    const lg = ctx.createGain(); lg.gain.value = 0.25; lfo.connect(lg); lg.connect(fl.gain);
    lfo.start(t); lfo.stop(t + d + 0.05);
    const bp = filt('bandpass', 1500, 0.7, fl);
    bp.frequency.setValueAtTime(R(1300, 1800), t);
    bp.frequency.exponentialRampToValueAtTime(R(700, 1000), t + d);
    const ng = ctx.createGain(); ng.gain.value = 2.2; ng.connect(bp);
    noise(t, d, ng);
    const hg = ctx.createGain(); hg.gain.value = 0.5; hg.connect(filt('highpass', 4000, 0.7, e));
    noise(t, d, hg);
    // fart undertone
    fartVoice(t, {
      dur: d, f0: R(85, 120), f1: R(60, 80), wander: 0.15, sput: R(28, 40), sputDepth: 0.35,
      ff: R(500, 700), q: 3, vol: 0.45, noise: 0, sub: 0.2, wave: 'pulse', att: 0.02, rel: 0.15, irr: 0.3,
    }, o1);
  }

  function nuke(t, opts) {
    const build = R(1.05, 1.25);
    const o1 = out(opts, 0.75, 0.3, build + 1.6);
    // rumbling build: low, rising, sputter accelerating, crescendo
    fartVoice(t, {
      dur: build + 0.03, f0: R(36, 44), f1: R(62, 75), wander: 0.25, sput: R(6, 9), sputEnd: R(30, 40),
      sputDepth: 0.7, ff: 250, q: 3, vol: 0.85, noise: 0.15, sub: 0.7, wet: 0.5, wave: 'saw',
      att: 0.05, rel: 0.04, irr: 0.35, cresc: 1.6,
    }, o1);
    // rising hiss
    const hg = ctx.createGain();
    hg.gain.setValueAtTime(0.0001, t);
    hg.gain.exponentialRampToValueAtTime(0.5, t + build);
    hg.gain.setValueAtTime(0, t + build + 0.01);
    hg.connect(o1);
    const bp = filt('bandpass', 200, 1.5, hg);
    bp.frequency.setValueAtTime(200, t);
    bp.frequency.exponentialRampToValueAtTime(2200, t + build);
    noise(t, build, bp);
    // filter opening on the build: emulate with an extra brighter layer fading in
    fartVoice(t + build * 0.4, {
      dur: build * 0.6, f0: R(55, 65), f1: R(80, 95), wander: 0.2, sput: 20, sputEnd: 38, sputDepth: 0.6,
      ff: R(700, 900), q: 4, vol: 0.4, noise: 0.1, wave: 'pulse', att: 0.1, rel: 0.03, irr: 0.3, cresc: 2,
    }, o1);

    // KABOOM
    const tb = t + build;
    const lp = filt('lowpass', 2500, 0.8, env(o1, tb, 0.002, 0.9, 1.0));
    lp.frequency.setValueAtTime(2500, tb);
    lp.frequency.exponentialRampToValueAtTime(70, tb + 1.0);
    noise(tb, 1.0, lp);
    tone('sine', 70, 20, tb, 1.0, env(o1, tb, 0.003, 1, 0.95), 0.9);
    noise(tb, 0.25, shaper(filt('lowpass', 1200, 0.7, env(o1, tb, 0.001, 0.25, 0.2))));
    // ...and the massive fart riding the explosion
    fartVoice(tb + 0.02, {
      dur: R(0.75, 0.9), f0: R(85, 105), f1: R(38, 48), wander: 0.3, squeak: SQ(0.3, 1.8, 2.6),
      sput: R(14, 22), sputDepth: 0.65, ff: R(500, 700), q: 3, vol: 0.75, noise: 0.25, sub: 0.7, wet: 1,
      wave: 'pulse', att: 0.008, rel: 0.2, irr: 0.45, gaps: 1,
    }, o1);
  }

  // ---------------------------------------------------------------- MUSIC
  // Instruments (dest = track gain)
  const I = {
    kick(t, d, v) {
      tone('sine', 160, 42, t, 0.3, env(d, t, 0.002, 0.9 * v, 0.27), 0.11);
      noise(t, 0.02, filt('highpass', 3000, 0.7, env(d, t, 0.0005, 0.15 * v, 0.01)));
    },
    snare(t, d, v) {
      const ng = ctx.createGain(); ng.gain.value = 2;
      ng.connect(filt('bandpass', 1900, 0.7, env(d, t, 0.001, 0.6 * v, 0.14)));
      noise(t, 0.16, ng);
      tone('triangle', 190, 150, t, 0.1, env(d, t, 0.001, 0.45 * v, 0.08), 0.06);
    },
    hat(t, d, v, open) {
      noise(t, open ? 0.2 : 0.05, filt('highpass', 7500, 0.7, env(d, t, 0.0008, 0.3 * v, open ? 0.16 : 0.035)));
    },
    crash(t, d, v) {
      noise(t, 1.3, filt('highpass', 4000, 0.6, env(d, t, 0.002, 0.3 * v, 1.2)));
    },
    tom(t, d, v) {
      tone('sine', 95, 48, t, 0.7, env(d, t, 0.003, 0.8 * v, 0.6), 0.4);
      noise(t, 0.1, filt('lowpass', 600, 0.7, env(d, t, 0.002, 0.4 * v, 0.08)));
    },
    bass(t, d, m, len, v) {
      const g = ctx.createGain(), f = mtof(m);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.5 * v, t + 0.005);
      g.gain.setTargetAtTime(0.32 * v, t + 0.01, 0.08);
      g.gain.setValueAtTime(0.32 * v, t + len * 0.85);
      g.gain.linearRampToValueAtTime(0, t + len);
      g.connect(d);
      const lp = filt('lowpass', 1500, 5, g);
      lp.frequency.setValueAtTime(1600, t);
      lp.frequency.exponentialRampToValueAtTime(240, t + Math.min(0.16, len));
      tone('sawtooth', f * 0.997, 0, t, len, lp);
      tone('sawtooth', f * 1.003, 0, t, len, lp);
      tone('square', f / 2, 0, t, len, lp);
    },
    lead(t, d, m, len, v) {
      const g = ctx.createGain(), f = mtof(m);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.22 * v, t + 0.012);
      g.gain.setTargetAtTime(0.16 * v, t + 0.02, 0.1);
      g.gain.setValueAtTime(0.16 * v, t + Math.max(0.02, len - 0.04));
      g.gain.linearRampToValueAtTime(0, t + len + 0.06);
      g.connect(d);
      const lp = filt('lowpass', 2800, 1, g);
      const a = tone('sawtooth', f * 0.995, 0, t, len + 0.08, lp);
      const b = tone('sawtooth', f * 1.005, 0, t, len + 0.08, lp);
      const c = tone('square', f / 2, 0, t, len + 0.08, lp);
      if (len > 0.25) { // delayed vibrato
        const lfo = ctx.createOscillator(); lfo.frequency.value = 5.5;
        const lg = ctx.createGain();
        lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(f * 0.012, t + 0.3);
        lfo.connect(lg); lg.connect(a.frequency); lg.connect(b.frequency);
        lfo.start(t); lfo.stop(t + len + 0.1);
      }
      void c;
    },
    pluck(t, d, m, v) {
      const lp = filt('lowpass', 3200, 2, env(d, t, 0.002, 0.25 * v, 0.17));
      lp.frequency.setValueAtTime(3200, t);
      lp.frequency.exponentialRampToValueAtTime(600, t + 0.15);
      tone('square', mtof(m), 0, t, 0.2, lp);
    },
    pad(t, d, ms, len, v) {
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.12 * v, t + Math.min(0.5, len * 0.4));
      g.gain.setValueAtTime(0.12 * v, t + len * 0.8);
      g.gain.linearRampToValueAtTime(0, t + len + 0.3);
      g.connect(d);
      const lp = filt('lowpass', 900, 0.6, g);
      ms.forEach((m) => {
        tone('sawtooth', mtof(m) * 0.994, 0, t, len + 0.35, lp);
        tone('sawtooth', mtof(m) * 1.006, 0, t, len + 0.35, lp);
      });
    },
  };

  // Chords (MIDI) and bass roots
  const CH = {
    Dm: [50, 53, 57], Bb: [46, 50, 53], C: [48, 52, 55], A: [45, 49, 52], Gm: [43, 46, 50], F: [45, 48, 53],
    D: [50, 54, 57], G: [47, 50, 55], Amaj: [49, 52, 57],
  };
  const ROOT = { Dm: 38, Bb: 34, C: 36, A: 33, Gm: 31, F: 29, D: 38, G: 43, Amaj: 45 };
  const arpOf = (c) => [c[0], c[1], c[2], c[0] + 12];

  // ---- FIGHT: 150 BPM, D minor, 16 bars (A: 0-7, B: 8-15)
  const F_CH = ['Dm', 'Dm', 'Bb', 'C', 'Dm', 'Dm', 'Bb', 'A', 'Gm', 'Gm', 'Dm', 'Dm', 'Bb', 'C', 'A', 'A'];
  const F_BASS_A = [0, null, 12, 0, null, 0, 12, 0, 0, null, 12, 0, 7, null, 10, 12];
  const F_BASS_B = [0, 12, 0, 12, 0, 12, 0, 12, 0, 12, 0, 12, 0, 12, 10, 7];
  const F_ARP = [0, 1, 2, 3, 2, 1, 0, 1, 0, 1, 2, 3, 2, 3, 1, 2];
  const F_MEL = {
    4: [[0, 74, 3], [3, 72, 3], [6, 69, 2], [8, 65, 4], [12, 69, 4]],
    5: [[0, 74, 3], [3, 72, 3], [6, 69, 2], [8, 77, 6], [14, 76, 2]],
    6: [[0, 74, 6], [6, 70, 2], [8, 72, 4], [12, 74, 4]],
    7: [[0, 73, 12]],
    8: [[0, 67, 6], [6, 70, 2], [8, 69, 4], [12, 67, 4]],
    9: [[0, 65, 4], [4, 67, 8], [12, 62, 4]],
    10: [[0, 69, 6], [6, 72, 2], [8, 74, 8]],
    11: [[0, 72, 4], [4, 69, 4], [8, 65, 4], [12, 69, 4]],
    12: [[0, 70, 6], [6, 69, 2], [8, 65, 4], [12, 62, 4]],
    13: [[0, 64, 6], [6, 67, 2], [8, 72, 8]],
    14: [[0, 73, 8], [8, 69, 4], [12, 64, 4]],
    15: [[0, 69, 12]],
  };
  function fightStep(s, t, d, sd) {
    const bar = Math.floor(s / 16), st = s % 16, B = bar >= 8, ch = F_CH[bar];
    const fill = (bar === 7 || bar === 15) && st >= 12;
    // drums
    if (st === 0 && (bar === 0 || bar === 8)) I.crash(t, d, 1);
    if (!fill) {
      if (B ? [0, 3, 8, 11].includes(st) : st % 4 === 0) I.kick(t, d, 1);
      if (st === 4 || st === 12) I.snare(t, d, 1);
      if (B && st === 14) I.snare(t, d, 0.35);
    } else {
      I.snare(t, d, 0.4 + (st - 12) * 0.2);
      if (st === 12) I.kick(t, d, 1);
    }
    if (B) I.hat(t, d, st % 2 ? 0.5 : 0.9, st === 14);
    else if (st % 2 === 0) I.hat(t, d, st % 4 === 2 ? 0.9 : 0.45, false);
    // bass
    const off = (B ? F_BASS_B : F_BASS_A)[st];
    if (off !== null) I.bass(t, d, ROOT[ch] + off, sd * 0.9, 1);
    // arp
    const arp = arpOf(CH[ch]);
    I.pluck(t, d, arp[F_ARP[st]] + 24, B ? 0.45 : (bar < 4 ? 0.9 : 0.6));
    // pad in B
    if (B && st === 0) I.pad(t, d, CH[ch].map((m) => m + 12), sd * 16, 0.8);
    // lead
    const mel = F_MEL[bar];
    if (mel) for (const [ms, m, l] of mel) if (ms === st) I.lead(t, d, m, l * sd * 0.95, 1);
  }

  // ---- MENU: 100 BPM, ominous/heroic, 8 bars
  const M_CH = ['Dm', 'Bb', 'Gm', 'A', 'Dm', 'F', 'Gm', 'A'];
  const M_ARP = [0, 1, 2, 3, 2, 1, 2, 3];
  const M_MEL = {
    4: [[0, 74, 8], [8, 72, 4], [12, 74, 4]],
    5: [[0, 77, 12], [12, 76, 4]],
    6: [[0, 74, 8], [8, 70, 8]],
    7: [[0, 73, 16]],
  };
  function menuStep(s, t, d, sd) {
    const bar = Math.floor(s / 16), st = s % 16, ch = M_CH[bar];
    if (st === 0) {
      I.pad(t, d, CH[ch].concat([CH[ch][0] + 12]), sd * 16, 1.2);
      I.bass(t, d, ROOT[ch] + 12, sd * 15, 0.6);
    }
    if (st === 0 || st === 10 || ((bar === 3 || bar === 7) && (st === 12 || st === 14))) I.tom(t, d, st === 0 ? 1 : 0.7);
    if (st % 2 === 0) I.pluck(t, d, arpOf(CH[ch])[M_ARP[st / 2]] + 24, 0.7);
    if (st % 4 === 2) I.hat(t, d, 0.3, false);
    const mel = M_MEL[bar];
    if (mel) for (const [ms, m, l] of mel) if (ms === st) I.lead(t, d, m, l * sd * 0.95, 0.7);
  }

  // ---- WIN: 132 BPM, D major, 4 bars
  const W_CH = ['D', 'G', 'Amaj', 'D'];
  const W_MEL = {
    0: [[0, 74, 2], [2, 74, 2], [4, 74, 2], [6, 74, 6], [12, 78, 4]],
    1: [[0, 79, 6], [6, 78, 2], [8, 79, 8]],
    2: [[0, 81, 4], [4, 79, 4], [8, 78, 4], [12, 76, 4]],
    3: [[0, 74, 12]],
  };
  function winStep(s, t, d, sd) {
    const bar = Math.floor(s / 16), st = s % 16, ch = W_CH[bar];
    if (st === 0 && bar === 0) I.crash(t, d, 0.8);
    if (st === 0 || st === 8 || st === 10) I.kick(t, d, 1);
    if (st === 4 || st === 12) I.snare(t, d, 1);
    if (st % 2 === 0) I.hat(t, d, 0.6, false);
    if (st % 2 === 0) I.bass(t, d, ROOT[ch] - 12 + (st % 4 === 2 ? 12 : 0), sd * 1.8, 0.9);
    I.pluck(t, d, arpOf(CH[ch])[st % 4] + 24, 0.5);
    if (st === 0) I.pad(t, d, CH[ch].map((m) => m + 12), sd * 16, 0.8);
    const mel = W_MEL[bar];
    if (mel) for (const [ms, m, l] of mel) if (ms === st) I.lead(t, d, m, l * sd * 0.95, 1);
  }

  const TRACKS = {
    fight: { bpm: 150, bars: 16, step: fightStep },
    menu: { bpm: 100, bars: 8, step: menuStep },
    win: { bpm: 132, bars: 4, step: winStep },
  };

  let wanted = null, cur = null, timer = null;

  function stopCurrent() {
    if (!cur) return;
    const g = cur.gain, t = ctx.currentTime;
    try {
      g.gain.cancelScheduledValues(t);
      g.gain.setValueAtTime(g.gain.value, t);
      g.gain.linearRampToValueAtTime(0, t + 0.35);
    } catch (e) { /* */ }
    setTimeout(() => { try { g.disconnect(); } catch (e) { /* */ } }, 3000);
    cur = null;
  }

  function syncMusic() {
    if (!ctx) return;
    const curName = cur ? cur.name : null;
    if (curName === wanted) return;
    stopCurrent();
    if (wanted) {
      const def = TRACKS[wanted];
      const g = ctx.createGain();
      const t = ctx.currentTime;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.6, t + 0.25);
      g.connect(musicBus);
      cur = { name: wanted, def, gain: g, step: 0, next: t + 0.08, sd: 60 / def.bpm / 4 };
      if (!timer) timer = setInterval(schedule, 25);
      schedule();
    } else if (timer) { clearInterval(timer); timer = null; }
  }

  function schedule() {
    if (!cur || !ctx || ctx.state !== 'running') return;
    try {
      const t = ctx.currentTime;
      if (cur.next < t - 0.2) cur.next = t + 0.05; // recover after throttling/suspend
      const total = cur.def.bars * 16;
      while (cur.next < t + 0.1) {
        cur.def.step(cur.step, cur.next, cur.gain, cur.sd);
        cur.step = (cur.step + 1) % total;
        cur.next += cur.sd;
      }
    } catch (e) { /* never throw */ }
  }

  // ---------------------------------------------------------------- speech
  let voice = null;
  function findVoice() {
    try {
      const vs = window.speechSynthesis.getVoices() || [];
      const en = vs.filter((v) => /^en/i.test(v.lang));
      voice = en.find((v) => /male|daniel|alex|fred|david|george|guy/i.test(v.name) && !/female/i.test(v.name)) ||
        en[0] || vs[0] || null;
    } catch (e) { voice = null; }
  }

  // ---------------------------------------------------------------- public API
  FF.audio = {
    unlock() {
      if (muted || !AC) return;
      try {
        lastUnlock = performance.now();
        if (!ctx) { build(); syncMusic(); }
        if (ctx.state === 'suspended') {
          const p = ctx.resume();
          if (p && p.then) p.then(() => { syncMusic(); schedule(); }, () => {});
        }
      } catch (e) { /* */ }
    },
    sfx(name, opts) {
      if (!ok()) return;
      const f = Object.prototype.hasOwnProperty.call(SFX, name) ? SFX[name] : null;
      if (!f) return;
      try { f(opts && typeof opts === 'object' ? opts : {}); } catch (e) { /* never throw */ }
    },
    fart,
    music(track) {
      try {
        wanted = track && TRACKS[track] ? track : null;
        syncMusic();
      } catch (e) { /* */ }
    },
    setMuted(b) {
      muted = !!b;
      try {
        if (muted && window.speechSynthesis) window.speechSynthesis.cancel();
      } catch (e) { /* */ }
      if (!ctx) return;
      try {
        const t = ctx.currentTime;
        master.gain.cancelScheduledValues(t);
        master.gain.setValueAtTime(master.gain.value, t);
        master.gain.linearRampToValueAtTime(muted ? 0 : MASTER_VOL, t + 0.08);
      } catch (e) { /* */ }
    },
    isMuted() { return muted; },
    needsGesture() { return !muted && ctx?.state === 'suspended'; },
    cancelSpeech() {
      try { window.speechSynthesis?.cancel(); } catch (e) { /* */ }
    },
    say(text, { interrupt = true } = {}) {
      if (muted || !text) return;
      try {
        const ss = window.speechSynthesis;
        if (!ss || !window.SpeechSynthesisUtterance) return;
        if (interrupt) ss.cancel();
        if (!voice) findVoice();
        const u = new SpeechSynthesisUtterance(String(text));
        if (voice) u.voice = voice;
        u.pitch = 0.3; u.rate = 0.85; u.volume = 1;
        ss.speak(u);
      } catch (e) { /* */ }
    },
    // ---- extras
    currentTrack() { return cur ? cur.name : null; },
    // Test/debug hook: instantaneous levels. rms/peak = final output,
    // rawPeak = master bus before compressor/limiter.
    _peek() {
      if (!ctx) return { rms: 0, peak: 0, rawPeak: 0 };
      const a = new Float32Array(postAn.fftSize), b = new Float32Array(rawAn.fftSize);
      postAn.getFloatTimeDomainData(a); rawAn.getFloatTimeDomainData(b);
      let s = 0, p = 0, rp = 0;
      for (let i = 0; i < a.length; i++) { s += a[i] * a[i]; p = Math.max(p, Math.abs(a[i])); }
      for (let i = 0; i < b.length; i++) rp = Math.max(rp, Math.abs(b[i]));
      return { rms: Math.sqrt(s / a.length), peak: p, rawPeak: rp };
    },
    get _ctx() { return ctx; },
    get _analyser() { return postAn || null; },
  };

  try {
    if (window.speechSynthesis && 'onvoiceschanged' in window.speechSynthesis) {
      window.speechSynthesis.addEventListener('voiceschanged', findVoice);
    }
  } catch (e) { /* */ }
})();
