(function () {
  const HEIGHT = 120;
  const GRID = 3;
  const PATCH_RADIUS = 2;
  const SEARCH_RADIUS = 8;
  const LIMIT = .15;
  const OFFSETS = [[0, 0]];
  for (let y = -SEARCH_RADIUS; y <= SEARCH_RADIUS; y += 2) {
    for (let x = -SEARCH_RADIUS; x <= SEARCH_RADIUS; x += 2) {
      if ((x || y) && x * x + y * y <= SEARCH_RADIUS * SEARCH_RADIUS) OFFSETS.push([x, y]);
    }
  }

  function bounds({ width, height, rgba, tick }) {
    let left = width, right = -1, top = height, bottom = -1;
    for (let at = 3; at < rgba.length; at += 4) {
      if (rgba[at] < 64) continue;
      const index = at >> 2, x = index % width, y = Math.floor(index / width);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    if (right < left) throw Error('Missing guard pixels at tick ' + tick);
    if (left === 0 || top === 0 || right === width - 1 || bottom === height - 1) {
      throw Error('Clipped guard pixels at tick ' + tick);
    }
    return { left, right: right + 1, top, bottom: bottom + 1 };
  }

  // Use one scale across the whole take so a changing arm cannot reset its own
  // measuring stick. Keep the rendered position of the ink relative to the root.
  function raster(sample, space) {
    const { width, height, rgba, rootX, rootY, face = 1 } = sample;
    const { width: outWidth, height: outHeight, left, top, scale } = space;
    const ink = new Float32Array(outWidth * outHeight * 4);
    for (let y = 0; y < outHeight; y++) {
      const v = rootY + (y + top + .5) / scale - .5;
      const row = Math.floor(v);
      if (row < 0 || row + 1 >= height) continue;
      for (let x = 0; x < outWidth; x++) {
        const u = rootX + face * (x + left + .5) / scale - .5;
        const column = Math.floor(u);
        if (column < 0 || column + 1 >= width) continue;
        const dst = (y * outWidth + x) * 4;
        for (let dy = 0; dy <= 1; dy++) {
          const wy = dy ? v - row : 1 - (v - row);
          for (let dx = 0; dx <= 1; dx++) {
            const src = ((row + dy) * width + column + dx) * 4;
            const alpha = wy * (dx ? u - column : 1 - (u - column)) * rgba[src + 3] / 255;
            for (let channel = 0; channel < 3; channel++) {
              ink[dst + channel] += (rgba[src + channel] / 255 - .18) * alpha;
            }
            ink[dst + 3] += alpha;
          }
        }
      }
    }
    // Smooth subpixel raster and antialiasing differences before matching full
    // color. The fourth channel keeps the outline visible for dark costumes.
    const smooth = new Float32Array(ink.length), row = outWidth * 4;
    for (let y = 1; y < outHeight - 1; y++) {
      for (let x = 4; x < row - 4; x++) {
        const i = y * row + x;
        smooth[i] = (4 * ink[i] + 2 * (ink[i - row] + ink[i + row] + ink[i - 4] + ink[i + 4]) +
          ink[i - row - 4] + ink[i - row + 4] + ink[i + row - 4] + ink[i + row + 4]) / 16;
      }
    }
    return smooth;
  }

  function register(samples, referenceHeight) {
    const regions = samples.map(bounds);
    const heights = regions.map(b => b.bottom - b.top).sort((a, b) => a - b);
    const scale = HEIGHT / (referenceHeight ?? heights[Math.floor(heights.length / 2)]);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < samples.length; i++) {
      const { rootX, rootY, face = 1 } = samples[i];
      const { left, top, right, bottom } = regions[i];
      const a = face * (left - rootX), b = face * (right - rootX);
      minX = Math.min(minX, a, b);
      maxX = Math.max(maxX, a, b);
      minY = Math.min(minY, top - rootY);
      maxY = Math.max(maxY, bottom - rootY);
    }
    const padding = SEARCH_RADIUS + PATCH_RADIUS * GRID * 2 + 3;
    const start = edge => GRID * Math.floor((edge * scale - padding) / GRID);
    const end = edge => GRID * Math.ceil((edge * scale + padding) / GRID);
    const left = start(minX), top = start(minY);
    return { left, top, scale, width: end(maxX) - left, height: end(maxY) - top };
  }

  function matcher(space) {
    const { width, height } = space;
    const radius = PATCH_RADIUS * GRID;
    const margin = GRID * Math.ceil((radius + SEARCH_RADIUS + 1) / GRID);
    const patch = [];
    for (let dy = -radius; dy <= radius; dy += GRID) {
      for (let dx = -radius; dx <= radius; dx += GRID) patch.push(dy * width + dx);
    }
    const shifts = OFFSETS.map(([x, y]) => (y * width + x) * 4);
    const costs = new Float32Array(width * height);

    function directed(a, b) {
      costs.fill(0);
      for (let y = margin; y < height - margin; y += GRID) {
        for (let x = margin; x < width - margin; x += GRID) {
          const center = y * width + x;
          let coverage = 0;
          for (const offset of patch) {
            const i = (center + offset) * 4 + 3;
            coverage += a[i] + b[i];
          }
          if (coverage < patch.length * .4) continue;
          let best = Infinity;
          for (const shift of shifts) {
            let residual = 0;
            for (const offset of patch) {
              const i = (center + offset) * 4, j = i + shift;
              residual += Math.abs(a[i] - b[j]) + Math.abs(a[i + 1] - b[j + 1]) +
                Math.abs(a[i + 2] - b[j + 2]) + Math.abs(a[i + 3] - b[j + 3]);
              if (residual >= best) break;
            }
            best = Math.min(best, residual);
            if (!best) break;
          }
          costs[center] = best / (4 * patch.length);
        }
      }

      // A region must change coherently. One pixel, fringe or texture stroke
      // cannot fail the take. Both directions catch added and removed ink.
      let score = 0, x = 0, y = 0;
      for (let row = margin; row < height - margin; row += GRID) {
        for (let column = margin; column < width - margin; column += GRID) {
          let sum = 0;
          const center = row * width + column;
          for (const offset of patch) sum += costs[center + offset];
          const next = sum / patch.length;
          if (next > score) {
            score = next;
            x = (space.left + column + .5) / space.scale;
            y = -(space.top + row + .5) / space.scale;
          }
        }
      }
      return { score, x, y };
    }

    return (a, b) => {
      const forward = directed(a, b), backward = directed(b, a);
      return forward.score >= backward.score ? forward : backward;
    };
  }

  // Supply runtime exposures in order, keeping briefly held poses and giving
  // each facing and palette its own take. Use loop:false at guard junctions.
  function analyzeGuardContinuity(samples, { loop = true, referenceHeight } = {}) {
    const failures = [];
    if (samples.length < 2) return { failures, peak: 0, transitions: 0, limit: LIMIT };
    const space = register(samples, referenceHeight), compare = matcher(space), rasters = new Map();
    const drawings = samples.map(sample => {
      const { rgba, rootX, rootY, face = 1 } = sample;
      let at = rasters.get(rgba);
      if (!at) rasters.set(rgba, at = new Map());
      const key = [rootX, rootY, face].join('/');
      if (!at.has(key)) at.set(key, raster(sample, space));
      return at.get(key);
    });
    const pairs = new Map();
    let peak = 0, transitions = 0;
    for (let i = 1; i < samples.length + Number(loop); i++) {
      const next = i % samples.length, a = drawings[i - 1], b = drawings[next];
      if (a === b) continue;
      transitions++;
      let prior = pairs.get(a)?.get(b) ?? pairs.get(b)?.get(a);
      if (!prior) {
        prior = compare(a, b);
        let matches = pairs.get(a);
        if (!matches) pairs.set(a, matches = new Map());
        matches.set(b, prior);
      }
      peak = Math.max(peak, prior.score);
      if (prior.score > LIMIT) {
        failures.push({ fromTick: samples[i - 1].tick, toTick: samples[next].tick, wrap: next === 0, ...prior });
      }
    }
    return { failures, peak, transitions, limit: LIMIT };
  }

  const api = { analyzeGuardContinuity };
  if (typeof module !== 'undefined') module.exports = api;
  else window.FFGuardContinuity = api;
})();
