// Exercise the actual synth in an isolated window. Even if a test fails,
// no hardware context, microphone or speech request is created.
async function checkVoices(fighters) {
  async function render(fighter, jet) {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    document.body.append(frame);
    try {
      const target = frame.contentWindow;
      const samples = 44100;
      target.AudioContext = class extends OfflineAudioContext {
        constructor() { super(1, samples, 44100); }
      };
      // Use identical noise and pitch draws for every fighter. Otherwise two
      // calls to the generic voice can sound different by chance.
      let seed = 347;
      target.Math.random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
      await new Promise((resolve, reject) => {
        const script = target.document.createElement('script');
        script.onload = resolve;
        script.onerror = () => reject(Error('Could not load the synth'));
        script.src = new URL('../src/audio.js', location.href);
        target.document.body.append(script);
      });
      const audio = target.FF.audio;
      if (!audio.isMuted() || audio._ctx || !(target.AudioContext.prototype instanceof OfflineAudioContext)) {
        throw Error('Expected a muted start and an offline destination');
      }
      audio.setMuted(false);
      audio.unlock();
      if (!(audio._ctx instanceof OfflineAudioContext)) throw Error('Missing offline mixer');
      audio.fart(2, { fighter, jet });
      const output = await audio._ctx.startRendering();
      return output.getChannelData(0);
    } finally {
      frame.remove();
    }
  }

  for (const jet of [false, true]) {
    const sounds = new Map();
    for (const id of ['control', ...fighters]) {
      const signal = await render(id, jet);
      let energy = 0, peak = 0;
      for (const value of signal) {
        energy += value * value;
        peak = Math.max(peak, Math.abs(value));
      }
      const rms = Math.sqrt(energy / signal.length);
      if (!(rms > .003 && peak < 1)) throw Error(id + ' invalid gas level ' + rms + ', peak ' + peak);
      for (const [other, previous] of sounds) {
        let delta = 0;
        for (let i = 0; i < signal.length; i++) delta += (signal[i] - previous[i]) ** 2;
        if (delta < energy * .02) throw Error(id + ' and ' + other + ' have the same ' + (jet ? 'jet' : 'gas') + ' sound');
      }
      sounds.set(id, signal);
    }
  }
}
