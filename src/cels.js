// Shared full-body animation. The fighter supplies its poses, palette and
// attachment points. Rendering never advances the simulation or the clip.
(function () {
  const artists = new Map();
  function cel(clip, number, dx = 0, lift = 0) {
    return { clip, number, dx, lift };
  }

  // Snapshots from a peer can omit this presentation hint.
  function hitReaction(f, bodyLimit) {
    const impact = f.reaction;
    if (impact?.escape === true) return 'escape';
    return Number.isFinite(impact?.height) && impact.height < bodyLimit ? 'body' : 'high';
  }

  // Key = [first tick, drawing, horizontal correction?, lift?]. Numbering is
  // one-based within the packed clip. Negative numbers turn one drawing over.
  function sheet(name, keys) {
    return sequence(keys.map(([tick, ...drawing]) => [tick, name, ...drawing]));
  }

  // Mixed sheets include the clip name between the tick and cel number.
  function sequence(keys) {
    const poses = keys.map(([tick, ...drawing]) => [tick, cel(...drawing)]);
    return t => {
      for (let i = poses.length - 1; i > 0; i--) if (t >= poses[i][0]) return poses[i][1];
      return poses[0][1];
    };
  }

  function validTick(t, limit) {
    return Number.isInteger(t) && t >= 0 && t <= limit;
  }

  function kickPoseTick(f) {
    const sim = FF.sim, move = sim.M.kick, planted = 22;
    if (f.hc === undefined || f.t <= planted) return f.t;
    // Keep the contact and foot plant on time. Slow the return to guard.
    const recovery = move.dur - planted;
    return planted + (f.t - planted) * recovery / (sim.attackDuration(f, move) - planted);
  }

  // A missing age in a match snapshot must never select an invalid frame.
  function projectileAge(p) {
    return validTick(p.t, Number.MAX_SAFE_INTEGER) ? p.t : 0;
  }

  // Sample the street, including pushback and partial steps at the walls.
  // Recover net travel from the walk origin on rejoin. Older snapshots
  // and isolated pose previews have only the clock and velocity.
  function walkDistance(f, previousX) {
    const face = f.f || 1;
    if (previousX != null) return (f.x - previousX) * face;
    if ((f.x === FF.sim.XL && f.vx < 0) || (f.x === FF.sim.XR && f.vx > 0)) return 0;
    if (Number.isFinite(f.walkStart?.x)) return (f.x - f.walkStart.x) * face;
    return (f.vx || 0) * f.t * face;
  }

  // A walking key is [first distance, clip, number, registered distance].
  // Hold the drawing still in stage space until the next weight transfer.
  function walkCycle(length, keys) {
    const sample = sequence(keys);
    const phase = distance => (distance % length + length) % length;
    function walk(distance) {
      const d = phase(distance);
      const p = sample(d);
      return cel(p.clip, p.number, p.dx - d, p.lift);
    }
    return { walk, phase };
  }

  async function decode(id, src) {
    // Decode embedded WebP bytes once. Loading the data URL into an Image
    // first adds a second full-size decode on some canvas implementations.
    const prefix = 'data:image/webp;base64,';
    if (src.startsWith(prefix) && Uint8Array.fromBase64 && typeof createImageBitmap === 'function') {
      const bytes = Uint8Array.fromBase64(src.slice(prefix.length));
      return createImageBitmap(new Blob([bytes], { type: 'image/webp' }));
    }
    // Draft previews use blob URLs. Older browsers can still draw the Image.
    const image = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(Error('Failed to load the ' + id + ' atlas'));
      img.src = src;
    });
    return typeof createImageBitmap === 'function' ? createImageBitmap(image) : image;
  }

  function register(id, frames, actions) {
    let atlas, loading;
    function load() {
      if (loading) return loading;
      const pending = decode(id, frames.src || id + '.webp').then(image => {
        if (loading === pending) atlas = image;
        else image.close?.();
      }, cause => {
        if (loading !== pending) return;
        const error = new Error('Failed to decode the ' + id + ' atlas', { cause });
        if (!actions.optional) throw error;
        console.warn(error);
      });
      loading = pending;
      return loading;
    }
    // Keep one backing texture. Mirror matches cache only the drawings in use.
    const alternate = new Map();
    function dispose(request) {
      if (request && request !== loading) return;
      atlas?.close?.();
      alternate.clear();
      atlas = loading = null;
    }
    function recolor(rect, palette) {
      if (alternate.has(rect)) return alternate.get(rect);
      const [x, y, w, h] = rect;
      const layer = document.createElement('canvas');
      layer.width = w; layer.height = h;
      const c = layer.getContext('2d', { willReadFrequently: true });
      c.drawImage(atlas, x, y, w, h, 0, 0, w, h);
      const pixels = c.getImageData(0, 0, w, h);
      palette(pixels.data);
      c.putImageData(pixels, 0, 0);
      if (alternate.size >= 36) alternate.delete(alternate.keys().next().value);
      alternate.set(rect, layer);
      return layer;
    }

    function paint(c, rect, palette) {
      const [sx, sy, w, h, px, py] = rect;
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = 'high';
      c.drawImage(palette ? recolor(rect, palette) : atlas, palette ? 0 : sx, palette ? 0 : sy, w, h,
        -px, -py, w / frames.density, h / frames.density);
    }

    function draw(c, actor, o) {
      const p = o.pose;
      const k = o.scale ? o.scale / FF.sim.CH[actor.ch].sc : 1;
      c.save();
      c.translate(Math.round(o.x + o.face * p.dx * k), Math.round(o.y - p.lift * k));
      c.scale(o.face * Math.sign(p.number) * k, k);
      if (o.alpha !== undefined) c.globalAlpha *= o.alpha;
      paint(c, frames[p.clip][Math.abs(p.number) - 1], actor.blue && (actions.palette || actor.art?.palette));
      c.restore();
    }

    function effect(c, clip, tick, x, y, angle, size, width = size) {
      const sequence = frames[clip];
      c.save();
      c.translate(x, y);
      c.rotate(angle);
      c.scale(width, size);
      paint(c, sequence[Math.floor(tick / 2) % sequence.length], false);
      c.restore();
    }

    const art = { ...actions, draw, effect, load, dispose, get ready() { return !!atlas; } };
    artists.set(id, art);
    return art;
  }

  async function load(ids = artists.keys()) {
    // Wait for late decoders too, so no texture can arrive after cleanup.
    const batch = Array.from(ids, id => artists.get(id));
    const pending = batch.map(art => art.load());
    const results = await Promise.allSettled(pending);
    const failed = results.find(result => result.status === 'rejected');
    if (failed) {
      batch.forEach((art, i) => art.dispose(pending[i]));
      throw failed.reason;
    }
  }
  FF.cels = { cel, sheet, sequence, validTick, kickPoseTick, projectileAge, walkDistance, walkCycle, hitReaction, register, load, get: id => artists.get(id),
    get ready() { return [...artists.values()].every(art => art.optional || art.ready); } };
})();
