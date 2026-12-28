// Shared full-body animation. The fighter supplies its poses, palette and
// attachment points. Rendering never advances the simulation or the clip.
(function () {
  const artists = new Map();
  function cel(clip, number, dx = 0, lift = 0) {
    return { clip, number, dx, lift };
  }

  // Source selection carries no gameplay offsets or attachment keys.
  const sourceMoves = new WeakMap();
  const scopedPoses = new WeakMap();
  function sourcePose(move, pose) {
    if (!pose || sourceMoves.get(pose) === move) return pose;
    let variants = scopedPoses.get(pose);
    if (!variants) scopedPoses.set(pose, variants = new Map());
    let scoped = variants.get(move);
    if (!scoped) {
      scoped = { ...pose };
      sourceMoves.set(scoped, move);
      variants.set(move, scoped);
    }
    return scoped;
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

  // Hitstop holds the contact pose during stop > 0 (excluding super freeze) and on
  // the stop 1 -> 0 unfreeze tick before sim advances, including snapshot rejoins.
  function isHitstopFreeze(state, f, prev, hint) {
    if (!state) return false;
    if (state.stop > 0 && !(state.sf >= 0)) return true;
    if (!f || state.stop !== 0) return false;
    if (hint?.hitstopFreeze === true && f.st === 'atk') return true;
    return !!(prev && !(state.sf >= 0) && prev.prevStop > 0 &&
      prev.round === state.round && prev.state === f.st && prev.move === f.mv && prev.tick === f.t);
  }

  const metaIndexCache = new WeakMap();
  function getMetaIndex(meta) {
    let index = metaIndexCache.get(meta);
    if (index) return index;
    index = { moves: new Map(), packed: new Map() };
    for (const [move, mvMeta] of Object.entries(meta.moves || {})) {
      if (!mvMeta) continue;
      const poseById = new Map();
      const bindings = new Map();
      let packed = index.packed.get(mvMeta.clip);
      if (!packed) index.packed.set(mvMeta.clip, packed = new Map());
      for (const p of mvMeta.poses || []) {
        poseById.set(p.id, p);
        const sign = p.flip ? -1 : 1;
        const drawing = { clip: mvMeta.clip, cel: p.cel, poseMove: move, poseId: p.id };
        packed.set(sign * p.cel, drawing);
        if (p.controllerCel) {
          const { clip, number } = p.controllerCel;
          let cels = bindings.get(clip);
          if (!cels) bindings.set(clip, cels = new Map());
          cels.set(sign * number, drawing);
        }
      }
      const smears = [];
      for (const entry of mvMeta.timeline || []) {
        const p = poseById.get(entry.pose);
        if (entry.phase !== 'smear' && p?.smear !== true) continue;
        smears.push({
          tick: entry.tick,
          dur: entry.duration || 1,
          cel: entry.cel,
          flip: !!p?.flip,
          anchors: p?.anchors || null
        });
      }
      index.moves.set(move, { clip: mvMeta.clip, bindings, smears });
    }
    metaIndexCache.set(meta, index);
    return index;
  }

  function orientedDrawing(drawings, number) {
    return drawings?.get(number) ?? drawings?.get(-number);
  }

  function controllerDrawing(index, move, pose) {
    return orientedDrawing(index?.moves.get(move)?.bindings.get(pose.clip), pose.number);
  }

  async function decode(id, src) {
    // Decode embedded WebP bytes once. Loading the data URL into an Image
    // first adds a second full-size decode on some canvas implementations.
    const prefix = 'data:image/webp;base64,';
    if (src.startsWith(prefix) && typeof createImageBitmap === 'function') {
      if (typeof Uint8Array.fromBase64 === 'function') {
        const bytes = Uint8Array.fromBase64(src.slice(prefix.length));
        return createImageBitmap(new Blob([bytes], { type: 'image/webp' }));
      }
      if (typeof fetch === 'function') {
        try {
          const res = await fetch(src);
          return await createImageBitmap(await res.blob());
        } catch {}
      }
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
      if (alternate.has(rect)) {
        const layer = alternate.get(rect);
        alternate.delete(rect);
        alternate.set(rect, layer);
        return layer;
      }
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

    function paint(c, rect, palette, clip, celNum) {
      if (!rect || typeof rect !== 'object' || typeof rect[Symbol.iterator] !== 'function') {
        throw new Error(`Missing frame rect for "${id}" clip "${clip}" cel ${celNum}`);
      }
      const [sx, sy, w, h, px, py] = rect;
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = 'high';
      c.drawImage(palette ? recolor(rect, palette) : atlas, palette ? 0 : sx, palette ? 0 : sy, w, h,
        -px, -py, w / frames.density, h / frames.density);
    }

    function draw(c, actor, o) {
      const p = o.pose;
      const lineup = id === 'lineup';
      const selected = lineup ? actor.art.drawing(p) : drawing(p);
      const clip = lineup ? FF.sim.CH[actor.ch].id + '_' + selected.clip : selected.clip;
      const rect = lineup ? frames[clip]?.[Math.abs(selected.number) - 1] : selected.rect;
      const k = o.scale ? o.scale / FF.sim.CH[actor.ch].sc : 1;
      const sx = Number.isFinite(o.sx) && o.sx > 0 ? o.sx : 1;
      const sy = Number.isFinite(o.sy) && o.sy > 0 ? o.sy : 1;
      c.save();
      c.translate(Math.round(o.x + o.face * p.dx * k), Math.round(o.y - p.lift * k));
      c.scale(o.face * Math.sign(selected.number) * k * sx, k * sy);
      if (o.alpha !== undefined) c.globalAlpha *= o.alpha;
      paint(c, rect, actor.blue && (actions.palette || actor.art?.palette), clip, selected.number);
      c.restore();
    }

    function effect(c, clip, tick, x, y, angle, size, width = size) {
      const sequence = frames[clip];
      const index = sequence?.length ? Math.floor(tick / 2) % sequence.length : 0;
      c.save();
      c.translate(x, y);
      c.rotate(angle);
      c.scale(width, size);
      paint(c, sequence?.[index], false, clip, index + 1);
      c.restore();
    }

    const ORIG5_PLANTS = {
      rex: new Set(['walk:1', 'walk:8']),
      vip: new Set(['idle:1', 'walkTransfer:1']),
      gas: new Set(['idle:1', 'transfer:1']),
      kir: new Set(['jab:1', 'walk:4']),
      tit: new Set(['settle:2', 'walk:5'])
    };

    const getMeta = () => actions.meta ?? FF[id + 'Meta'] ?? null;

    function drawing(pose) {
      if (!pose) return null;
      const meta = getMeta();
      const index = meta && getMetaIndex(meta);
      const selected = controllerDrawing(index, sourceMoves.get(pose), pose) ??
        orientedDrawing(index?.packed.get(pose.clip), pose.number);
      const clip = selected?.clip ?? pose.clip;
      const number = selected ? Math.sign(pose.number) * selected.cel : pose.number;
      return {
        clip, number, rect: frames[clip]?.[Math.abs(number) - 1], density: frames.density,
        poseMove: selected?.poseMove ?? null,
        poseId: selected?.poseId ?? null
      };
    }

    function scopeAttackPose(f, pose, meta) {
      if (f?.st !== 'atk' || !pose) return pose;
      const move = sourceMoves.get(pose);
      if (f.mv !== 'jab' && f.mv !== 'kick') return move ? sourcePose(null, pose) : pose;
      if (move !== 'walk-stop' && meta && controllerDrawing(getMetaIndex(meta), f.mv, pose)) return sourcePose(f.mv, pose);
      return pose;
    }

    function resolveSmearCel(f, basePose, meta, state, hitstopFreeze) {
      if (!f || f.st !== 'atk' || !meta?.moves || !basePose) return null;
      if (hitstopFreeze || isHitstopFreeze(state, f)) return null;
      const moveKey = (id === 'vip' && f.mv === 'vip_sb' && basePose.clip === 'whip') ? 'whip' : f.mv;
      const mvIndex = getMetaIndex(meta).moves.get(moveKey);
      if (!mvIndex?.smears.length) return null;
      const clipFrames = frames[mvIndex.clip];
      if (!clipFrames) return null;
      const t = moveKey === 'kick' ? kickPoseTick(f) : f.t;
      const smears = mvIndex.smears;
      for (let i = 0; i < smears.length; i++) {
        const s = smears[i];
        const match = (t >= s.tick && t < s.tick + s.dur) ||
          (moveKey === 'whip' && s.tick < 38 && t - 38 >= s.tick && t - 38 < s.tick + s.dur);
        if (!match || !clipFrames[s.cel - 1]) continue;
        const p = cel(mvIndex.clip, s.cel * (s.flip ? -1 : 1), basePose.dx, basePose.lift);
        p.smear = true;
        return { cel: p, anchors: s.anchors };
      }
      return null;
    }

    const wrappedPose = (!actions.handlesMeta && actions.pose) ? function (f, state, motion) {
      const meta = getMeta();
      const base = actions.pose(f, state, motion);
      const smear = resolveSmearCel(f, base, meta, state, !!(motion?.hitstopFreeze || motion?._o5HitstopFreeze));
      return smear ? smear.cel : scopeAttackPose(f, base, meta);
    } : actions.pose;

    const wrappedAdvance = (!actions.handlesMeta && actions.advance) ? function (actor, f, state, hint) {
      actor.dustCue = null;
      const o5 = actor._orig5 || (actor._orig5 = {
        round: null, frame: null, state: null, move: null, tick: null, x: null, prevStop: 0,
        walkKey: null, walkSegIdx: -1, braking: false, stepped: false
      });
      const sameRound = o5.round === state?.round;
      if (!sameRound) o5.prevStop = 0;
      const prevState = sameRound ? o5.state : null;
      const prevX = sameRound ? o5.x : null;
      const prevWalkKey = sameRound ? o5.walkKey : null;
      const prevWalkSegIdx = sameRound ? o5.walkSegIdx : -1;
      const prevBraking = sameRound ? o5.braking : false;
      const prevStepped = sameRound ? o5.stepped : false;
      const prevFrame = sameRound ? o5.frame : null;
      const prevTick = sameRound ? o5.tick : null;
      const hitstopFreeze = state?.stop === 0 && isHitstopFreeze(state, f, o5, hint);

      actions.advance(actor, f, state, hint);

      const meta = getMeta();
      const smear = resolveSmearCel(f, actor.pose, meta, state, hitstopFreeze);
      if (smear) {
        actor.pose = smear.cel;
        actor.smear = true;
        const anchors = smear.anchors;
        if (anchors) {
          const px = f.x + f.f * actor.pose.dx;
          const py = f.y - actor.pose.lift;
          const sign = f.f * Math.sign(actor.pose.number);
          if (anchors.head) actor.head = { x: px + sign * anchors.head[0], y: py - anchors.head[1] };
          if (anchors.hip) actor.hip = { x: px + sign * anchors.hip[0], y: py - anchors.hip[1] };
          if (anchors.butt) actor.butt = { x: px + sign * anchors.butt[0], y: py - anchors.butt[1] };
        }
      } else {
        actor.pose = scopeAttackPose(f, actor.pose, meta);
        actor.smear = false;
      }

      const m = actor.motion || {};
      if (actor.motion) actor.motion._o5HitstopFreeze = hitstopFreeze;
      const poseKey = actor.pose ? actor.pose.clip + ':' + Math.abs(actor.pose.number) : null;
      const moved = prevX != null ? Math.abs(f.x - prevX) : 0;
      const currStalled = !!(m.stalled > 0 || m.stopped > 0 || m.blocked > 0 || m.stopping || m.stop);
      const currBraking = (f.st === 'idle' && (prevState === 'walk' || prevBraking)) ||
        (f.st === 'walk' && !!(m.stalled > 0 || m.stopped > 0 || m.blocked >= (id === 'rex' ? 3 : 1) || m.stopping || m.stop));
      const walkTl = meta?.moves?.walk?.timeline;
      let walkSegIdx = -1;
      if (walkTl && f.st === 'walk') {
        const stride = meta.moves.walk.strideLength || 64;
        const d = (( (m.travel ?? 0) % stride) + stride) % stride;
        for (let i = walkTl.length - 1; i >= 0; i--) {
          if (d >= (walkTl[i].atDistance ?? 0)) { walkSegIdx = i; break; }
        }
      }

      let stepped = prevStepped;
      const canEmit = sameRound && !hint && !(state?.stop > 0) &&
        !(state?.frame === prevFrame && f.t === prevTick && f.st === prevState);

      if (canEmit) {
        if (f.st === 'walk' && !currStalled && moved >= 0.05) {
          stepped = true;
          if (walkTl && walkSegIdx >= 0) {
            const entry = walkTl[walkSegIdx];
            if (walkSegIdx !== prevWalkSegIdx && prevState === 'walk' && entry.footPlantTick && entry.dust !== false) {
              actor.dustCue = { kind: 'plant', x: f.x + f.f * (actor.pose?.dx || 0) };
            }
          } else if (ORIG5_PLANTS[id] && prevState === 'walk' && poseKey !== prevWalkKey && ORIG5_PLANTS[id].has(poseKey)) {
            actor.dustCue = { kind: 'plant', x: f.x + f.f * (actor.pose?.dx || 0) };
          }
        } else if (currBraking && !prevBraking && prevStepped) {
          actor.dustCue = { kind: 'brake', x: f.x + f.f * (actor.pose?.dx || 0) };
          stepped = false;
        }
      }
      if (f.st !== 'walk' && f.st !== 'idle') stepped = false;

      o5.round = state?.round;
      o5.frame = state?.frame;
      o5.state = f.st;
      o5.move = f.mv;
      o5.tick = f.t;
      o5.x = f.x;
      o5.prevStop = state?.stop || 0;
      o5.walkKey = f.st === 'walk' ? poseKey : null;
      o5.walkSegIdx = f.st === 'walk' ? walkSegIdx : -1;
      o5.braking = currBraking;
      o5.stepped = stepped;
    } : actions.advance;

    const wrappedActionHint = !actions.handlesMeta ? function (m) {
      const base = actions.actionHint?.(m) ?? null;
      if (!m?._o5HitstopFreeze) return base;
      return base ? { ...base, hitstopFreeze: true } : { travel: 0, hitstopFreeze: true };
    } : actions.actionHint;

    const art = { ...actions, ...(wrappedPose ? { pose: wrappedPose } : {}), ...(wrappedAdvance ? { advance: wrappedAdvance } : {}),
      ...(wrappedActionHint ? { actionHint: wrappedActionHint } : {}),
      get meta() { return getMeta(); }, drawing, draw, effect, load, dispose, get ready() { return !!atlas; } };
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
  FF.cels = { cel, sourcePose, sheet, sequence, validTick, kickPoseTick, projectileAge, walkDistance, walkCycle, hitReaction, isHitstopFreeze, register, load, get: id => artists.get(id),
    get ready() { return [...artists.values()].every(art => art.optional || art.ready); } };
})();
