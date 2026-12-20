// Shared full-body animation. The fighter supplies its poses, palette and
// attachment points. Rendering never advances the simulation or the clip.
(function () {
  const artists = new Map();
  function cel(clip, number, dx = 0, lift = 0) {
    return { clip, number, dx, lift };
  }

  // Key = [first tick, drawing, horizontal correction?, lift?]. Numbering is
  // one-based within the packed clip. Negative numbers turn one drawing over.
  function sheet(name, keys) {
    const poses = keys.map(([tick, number, x, y]) => [tick, cel(name, number, x, y)]);
    return t => {
      for (let i = poses.length - 1; i > 0; i--) if (t >= poses[i][0]) return poses[i][1];
      return poses[0][1];
    };
  }

  function register(id, frames, actions) {
    let atlas, loading;
    function load() {
      if (loading) return loading;
      loading = new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(Error('Failed to load the ' + id + ' atlas'));
        image.src = frames.src || id + '.webp';
      }).then(async image => {
        // Make the canvas-ready texture before the combat clock starts. Some
        // browsers decode an HTML image again when first drawn on the CPU.
        atlas = typeof createImageBitmap === 'function' ? await createImageBitmap(image) : image;
      });
      return loading;
    }
    // Keep one backing texture. Mirror matches cache only the drawings in use.
    const alternate = new Map();
    function recolor(rect) {
      if (alternate.has(rect)) return alternate.get(rect);
      const [x, y, w, h] = rect;
      const layer = document.createElement('canvas');
      layer.width = w; layer.height = h;
      const c = layer.getContext('2d', { willReadFrequently: true });
      c.drawImage(atlas, x, y, w, h, 0, 0, w, h);
      const pixels = c.getImageData(0, 0, w, h);
      actions.palette(pixels.data);
      c.putImageData(pixels, 0, 0);
      if (alternate.size >= 36) alternate.delete(alternate.keys().next().value);
      alternate.set(rect, layer);
      return layer;
    }

    function paint(c, rect, second) {
      const [sx, sy, w, h, px, py] = rect;
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = 'high';
      c.drawImage(second ? recolor(rect) : atlas, second ? 0 : sx, second ? 0 : sy, w, h,
        -px, -py, w / frames.density, h / frames.density);
    }

    function draw(c, actor, o) {
      const p = o.pose;
      const k = o.scale ? o.scale / FF.sim.CH[actor.ch].sc : 1;
      c.save();
      c.translate(Math.round(o.x + o.face * p.dx * k), Math.round(o.y - p.lift * k));
      c.scale(o.face * Math.sign(p.number) * k, k);
      if (o.alpha !== undefined) c.globalAlpha *= o.alpha;
      paint(c, frames[p.clip][Math.abs(p.number) - 1], actor.blue && actions.palette);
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

    const art = { ...actions, draw, effect, load, get ready() { return !!atlas; } };
    artists.set(id, art);
    return art;
  }

  FF.cels = { cel, sheet, register, get: id => artists.get(id),
    load: () => Promise.all([...artists.values()].map(art => art.load())) };
})();
