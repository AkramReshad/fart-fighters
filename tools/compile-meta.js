// Deterministic anchor-to-runtime metadata compiler for per-frame PNG+JSON fighters.

function round1(n) {
  return Math.round(n * 10) / 10;
}

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

function compileFighterMeta(id, fighterMeta, moves, density) {
  const guardEntry = moves.get('guard');
  const walkEntry = moves.get('walk');
  const refPose = guardEntry?.moveMeta?.poses?.[0] ?? walkEntry?.moveMeta?.poses?.[0];
  const gRear = refPose?.footPlant?.rearX ?? refPose?.footPlant?.anchorX ?? 0;
  const gLead = refPose?.footPlant?.leadX ?? gRear;

  const compiledMoves = {};
  let fallbackArchetype = null;
  let fallbackStride = null;

  for (const [moveName, { moveMeta, clip }] of moves.entries()) {
    fallbackArchetype ??= moveMeta.archetype;
    if (moveMeta.strideLength > 0) fallbackStride ??= moveMeta.strideLength;

    const L = moveMeta.strideLength || fighterMeta?.strideLength || 0;
    const Tc = moveMeta.cycleTicks;
    const poseById = new Map();

    const compiledPoses = moveMeta.poses.map((pose, idx) => {
      const cel = pose.celNumber ?? (idx + 1);
      const sign = pose.flip ? -1 : 1;
      const fp = pose.footPlant;
      const ax = fp.anchorX == null ? null : sign * fp.anchorX;
      const binding = pose.controllerCel;

      let dx = pose.dx ?? 0;
      if (fp.planted === 'rear' || fp.planted === 'both') {
        if (ax != null) dx = round3(gRear - ax);
      } else if (fp.planted === 'lead') {
        if (ax != null) dx = round3(gLead - ax);
      }

      const entry = {
        id: pose.id,
        cel,
        dx,
        lift: pose.lift ?? 0,
        ...(pose.flip ? { flip: true } : {}),
        ...(binding ? { controllerCel: { clip: binding.clip, number: binding.number } } : {}),
        footPlant: fp,
        anchors: pose.anchors,
        smear: pose.smear
      };
      poseById.set(pose.id, { raw: pose, compiled: entry, ax });
      return entry;
    });

    let compiledTimeline;
    if (moveName === 'walk') {
      let plantWorldX = gRear;
      let prevPlanted = null;
      compiledTimeline = moveMeta.timeline.map(entry => {
        const pInfo = poseById.get(entry.pose);
        const planted = pInfo.raw.footPlant.planted;
        if (!prevPlanted) {
          if (planted === 'lead') plantWorldX = gLead;
          else if (planted === 'rear' || planted === 'both') plantWorldX = gRear;
        } else if (planted !== 'none' && planted !== prevPlanted) {
          if (planted === 'lead' && (prevPlanted === 'rear' || prevPlanted === 'both')) {
            plantWorldX = gLead + L;
          } else if ((planted === 'rear' || planted === 'both') && prevPlanted === 'lead') {
            plantWorldX = gRear + L;
          }
        }
        if (planted !== 'none') prevPlanted = planted;
        const atDistance = round3(entry.distance ?? entry.atDistance ?? (L * entry.tick / Tc));
        const regDist = pInfo.ax != null ? round3(plantWorldX - pInfo.ax) : 0;
        return {
          ...entry,
          cel: pInfo.compiled.cel,
          atDistance,
          regDist
        };
      });
    } else {
      compiledTimeline = moveMeta.timeline.map(entry => {
        const pInfo = poseById.get(entry.pose);
        return {
          ...entry,
          cel: pInfo.compiled.cel,
          dx: pInfo.compiled.dx
        };
      });
    }

    const compiledMove = {
      move: moveName,
      clip,
      archetype: moveMeta.archetype,
      strideLength: moveMeta.strideLength,
      cycleTicks: moveMeta.cycleTicks,
      poses: compiledPoses,
      timeline: compiledTimeline,
      boxes: moveMeta.boxes
    };

    if (moveName === 'walk-stop') {
      compiledMove.walkStop = compiledPoses.map(cp => {
        const fp = cp.footPlant;
        const sign = cp.flip ? -1 : 1;
        const rawRear = fp.rearX ?? (fp.planted === 'rear' || fp.planted === 'both' ? fp.anchorX : null);
        const rawLead = fp.leadX ?? (fp.planted === 'lead' ? fp.anchorX : null);
        const rearX = rawRear != null ? sign * rawRear : null;
        const leadX = rawLead != null ? sign * rawLead : null;
        const anchorX = fp.anchorX != null ? sign * fp.anchorX : null;
        let street;
        let plantedDx;
        if (fp.planted === 'lead') {
          street = round3((gLead + L) - (leadX ?? anchorX ?? 0));
          plantedDx = round3(rearX != null ? gRear - rearX : (leadX != null ? gLead - leadX : 0));
        } else {
          street = round3(gRear - (rearX ?? anchorX ?? 0));
          plantedDx = round3(leadX != null ? gLead - leadX : street);
        }
        return {
          pose: cp.id,
          cel: cp.cel,
          ...(cp.flip ? { flip: true } : {}),
          foot: fp.planted,
          rearX,
          leadX,
          street,
          planted: plantedDx
        };
      });
    }

    if (moveName === 'kick') {
      const grounded = compiledPoses.find(cp => cp.footPlant.planted === 'rear' || cp.footPlant.planted === 'both') || compiledPoses[0];
      compiledMove.kickPlantBase = {
        pose: grounded.id,
        cel: grounded.cel,
        dx: grounded.dx,
        anchorX: grounded.footPlant.anchorX
      };
    }

    compiledMoves[moveName] = compiledMove;
  }

  return {
    schemaVersion: 1,
    id,
    archetype: fighterMeta?.archetype ?? fallbackArchetype ?? 'standard',
    scale: fighterMeta?.scale ?? null,
    density,
    strideLength: fighterMeta?.strideLength ?? fallbackStride ?? null,
    guardAnchors: { rearX: gRear, leadX: gLead },
    moves: compiledMoves
  };
}

module.exports = {
  round1,
  round3,
  compileFighterMeta
};
