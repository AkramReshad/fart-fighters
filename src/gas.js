// Sir Gaston's fencing steps, empty-handed flourishes and rear-mounted blades.
(function () {
  const { sim, gasFrames: frames } = FF;
  const { cel, sourcePose, sheet, sequence, validTick } = FF.cels;

  const breath = sheet('idle', [[0,1],[9,2],[15,3],[21,4],[31,5],[37,6]]);
  const flutter = sheet('poise', [[39,1],[42,2],[46,1],[50,3]]);
  const jab = sheet('jab', [[1,2],[2,3],[4,4],[8,5],[10,6],[12,1]]);
  const cross = sequence([
    [1,'crossBridge',1],[2,'cross',2],[3,'cross',3],[4,'crossBridge',2],[5,'crossBridge',3],
    [6,'cross',4],[11,'crossBridge',4],[13,'crossBridge',5],[15,'cross',5],
    [17,'crossBridge',6],[19,'cross',6]
  ]);
  const kick = sheet('kick', [[1,1],[3,2],[5,3],[6,4],[15,5],[18,2],[20,6]]);
  const turn = sheet('turn', [[0,1],[1,2],[2,3],[3,4],[4,5],[5,6]]);
  const crescent = sheet('crescent', [[6,1],[8,2],[9,3],[15,4],[19,5],[24,6],[28,1]]);
  const dash = sheet('dash', [[0,1],[2,2],[4,3],[7,4,0,-8],[10,5],[13,6]]);
  const backdash = sequence([
    [0, 'crouch', 1], [2, 'leap', 2, 0, 14], [5, 'leap', 3, 0, 18],
    [8, 'dash', 5], [11, 'dash', 6], [14, 'defense', 1], [17, 'idle', 1]
  ]);
  const leap = sheet('leap', [[0,1],[2,2],[4,3]]);
  const tuck = sheet('tuck', [[8,1],[12,2],[16,3],[26,4],[36,5],[44,6]]);
  const crouch = sheet('crouch', [[0,3],[11,4],[19,5],[27,4],[31,3],[38,6]]);
  const low = sheet('low', [[0,1],[3,5],[4,3],[8,5],[11,6]]);
  // The palm plants before the rear boot leaves.
  // On withdrawal, the rear boot replants before the hand lifts away.
  const sweep = sequence([
    [0,'sweep',1],[2,'sweep',1,11],[3,'slide',1,-26],[4,'sweepTransfer',1],[5,'slide',2],[6,'slide',3],[7,'sweep',3],
    [8,'sweep',4],[13,'sweep',3],[15,'slide',4],[17,'slide',3],[18,'slide',2],[19,'slide',5],
    [21,'sweep',5],[23,'sweepTransfer',2],[24,'slide',1,-24],[25,'slide',6,-9],[27,'sweep',6],
    [29,'crouch',3,4],[30,'crouch',2,-8]
  ]);
  const diveHand = sheet('diveHand', [[1,1],[3,2],[5,3],[8,4],[15,5],[23,3],[25,2],[27,6]]);
  const diveBoot = sheet('diveBoot', [[1,1],[3,2],[6,3],[10,4],[18,5],[25,2],[28,6]]);
  const highBoot = sheet('airKick', [[1,1],[3,2],[6,3],[10,4],[18,5],[25,2],[27,6]]);
  const kickArc = sheet('bootDive', [[354,1],[365,2],[377,3],[388,4],[408,5]]);
  const parry = sheet('defense', [[0,2],[2,3],[6,2],[9,1],[12,4]]);
  const glove = sequence([
    [0, 'parry', 2], [2, 'parry', 3], [5, 'parry', 4], [12, 'parry', 3], [16, 'parry', 4],
    [21, 'parry', 5], [24, 'parry', 6], [30, 'parry', 5], [32, 'parry', 2], [34, 'idle', 1]
  ]);
  const riposte = sequence([
    [0, 'parry', 4], [2, 'riposte', 1], [4, 'riposte', 2], [6, 'riposte', 3],
    [8, 'riposte', 4], [12, 'riposte', 5], [15, 'riposte', 3], [18, 'riposte', 6],
    [21, 'turn', 3], [23, 'turn', 2], [26, 'idle', 1]
  ]);
  const carried = sequence([
    [0, 'defense', 5], [4, 'hurt', 4], [7, 'flung', -1], [10, 'flung', -2],
    [13, 'flung', -3], [15, 'flung', 3], [18, 'flung', 4], [21, 'flung', 5], [24, 'fall', 1]
  ]);
  const cover = sheet('lowDefense', [[0,2],[2,3],[6,2],[10,1]]);
  const escape = sheet('defense', [[0,6],[5,4],[8,1]]);
  const faceHit = sheet('hurt', [[0,1],[2,2],[7,1],[10,3]]);
  const bodyHit = sheet('hurt', [[0,4],[2,5],[8,6],[13,4]]);
  const rise = sheet('recover', [[0,1],[3,2],[6,3],[9,4],[12,5],[15,6]]);
  const drop = sheet('fall', [[0,1],[3,2],[5,3],[8,4]]);
  const landTurn = sheet('landTurn', [[0,1],[2,2,7],[3,3],[5,4,-4],[7,5,-3]]);
  const greet = sheet('greet', [[0,1],[12,2],[19,3],[30,2],[34,3],[39,4],[53,5],[64,6]]);
  const victory = sheet('victory', [[0,1],[8,2],[25,3],[51,4],[58,5],[75,6],
    [96,5],[106,4],[112,3],[127,2]]);
  const dud = sheet('dud', [[0,1],[2,2],[5,3],[8,4],[13,5],[18,6]]);
  const flight = sequence([
    [0,'idle',1],[1,'leap',1],[3,'flight',1],[7,'flight',2],[9,'flight',3],
    [12,'flight',4],[15,'flight',5],[17,'flight',6],[18,'roll',1],[20,'roll',2],
    [22,'roll',3],[24,'roll',4],[26,'wheel',1],[27,'wheel',2],[28,'wheel',3],
    [29,'roll',5],[30,'roll',6],[31,'wheel',4],[32,'wheel',5],
    [189,'wheel',6],[193,'dash',6],[195,'dash',1],[197,'idle',1]
  ]);
  const whirl = sequence([
    [2,'whirl',1],[5,'spinTurn',1],[6,'whirl',2],[7,'spinTurn',2],[8,'spinTurn',3],
    [11,'spinTurn',4],[12,'whirl',4],[13,'whirl',5],[15,'spinTurn',5],[16,'whirl',6],
    [17,'spinTurn',1],[18,'whirl',3],[22,'whirl',4],[23,'spinTurn',4],
    [24,'whirl',5],[25,'spinTurn',5],[26,'whirl',6],[27,'spinTurn',6],[29,'whirl',1]
  ]);
  const salute = sheet('honour', [[0,1],[5,2],[11,3],[22,4],[31,5]]);
  // Open pike, then twist out of the flip to drive the point down. The
  // head passes below the hips before the first possible hit on 34.
  const excaliButt = sequence([
    [1,'honour',5],[3,'honour',6],[5,'launch',1],[6,'launch',2],[8,'launch',4],
    [10,'launch',5],[11,'launch',6],[13,'surge',1],[15,'pike',1],[17,'vault',1],
    [19,'pike',2],[20,'vault',2],[21,'pike',3],[22,'vault',3],[24,'pike',4],
    [26,'vault',4],[27,'pike',5],[28,'vault',5],[29,'pike',6],[30,'unfold',1],
    [31,'unfold',2],[32,'vault',6],[33,'unfold',3],[34,'unfold',4],
    [36,'surge',3],[37,'surge',4],[39,'unfold',5],[41,'surge',5],[43,'unfold',6],
    [46,'slam',1],[50,'slam',2],[173,'slam',3],[175,'slam',4],[181,'slam',5],[187,'slam',6]
  ]);

  function airborne(t) {
    if (t < 8) return leap(t);
    if (t >= 21 && t < 26) return cel('leap', 4);
    if (t >= 38 && t < 44) return cel('leap', 5);
    return tuck(t);
  }

  function guard(t) {
    const beat = t % 56;
    return beat >= 39 ? flutter(beat) : breath(beat);
  }

  function tumble(f) {
    if (!sim.airborne(f)) return cel('flung', 6);
    if (sim.rebounding(f)) return drop(f.vy + 4);
    if (f.t < 3) return cel('flung', 1);
    if (f.t < 6 || f.vy < -3) return cel('flung', 2);
    if (f.vy < 2) return cel('flung', 3);
    if (f.vy < 7) return cel('flung', 4);
    return cel('flung', 5);
  }

  // One fencing step, read in either direction. The rear boot stays at -70
  // until the front sole plants at +164. The rear then gathers to +15.
  // Each key gives distance, drawing and body advance over the support foot.
  const stride = 85;
  const footwork = [
    [0,'idle',1,0],[4,'fence',1,10],[15,'advance',1,21],[26,'fence',2,30],
    [36,'advance',3,43],[46,'transfer',1,52],[53,'transfer',4,56],
    [58,'transfer',5,59],[64,'retreat',4,70],[72,'retreat',5,73],[79,'advance',6,85]
  ];
  const { walk, phase } = FF.cels.walkCycle(stride, footwork);

  // On release, put the free boot in guard before gathering the other.
  // The first number is how much wider the drawing is than guard.
  const rearStops = [[0,'idle',1],[10,'brake',4],[22,'brake',5],[35,'brake',6],[46,'fence',4]];
  const frontStops = [[0,'idle',1],[12,'fence',6],[19,'brake',2],[31,'brake',3]];
  function stop(distance) {
    const d = phase(distance), rear = d < 50;
    const gap = rear ? d : stride - d;
    const options = rear ? rearStops : frontStops;
    const [span, clip, key] = options.reduce((best, p) =>
      Math.abs(p[0] - gap) < Math.abs(best[0] - gap) ? p : best);
    return sourcePose('walk-stop', cel(clip, key, (span - gap) * (rear ? .5 : -.5)));
  }

  function arrival(f, m) {
    if (m.landing < 10 && m.pivot < 9) return landTurn(m.pivot);
    if (m.pivot < 6) return turn(5 - m.pivot);
    if (m.landing < 6) return m.landing < 3 ? cel('leap', 6) : cel('dash', 1);
    if (m.low && f.t < 5) {
      if (f.in & sim.B.D) return crouch(0);
      return f.t < 3 ? cel('crouch', 2, -8) : cel('crouch', 1, 1);
    }
    return null;
  }

  function attack(f, state, motion) {
    const t = f.mv === 'kick' ? FF.cels.kickPoseTick(f) : f.t;
    if (f.mv === 'gas_sx' && t === 0) return salute(36 - state.stop);
    if (t === 0 && motion.entry) return motion.entry;
    switch (f.mv) {
      case 'jab': return t ? jab(t) : guard(0);
      case 'dud': return dud(t);
      case 'jab2': {
        if (!t) return jab(7);
        const p = cross(t);
        if (t < 6 || t > 10 || motion.plant == null) return p;
        return cel(p.clip, p.number, (motion.plant - f.x) * f.f);
      }
      case 'cp': case 'sweep':
        if (t < 2 && !motion.low) return cel('crouch', t + 1);
        if (f.mv === 'sweep' && t >= 30 && (f.in & sim.B.D)) return crouch(0);
        return f.mv === 'cp' ? low(t) : sweep(t);
      case 'jp': case 'jk':
        if (t >= 30) return f.vy < 10 ? tuck(26) : f.vy < 14 ? cel('leap', 5) : tuck(45);
        if (f.mv === 'jp') {
          if (t >= 27 && f.y < 380) return tuck(26);
          if (t >= 15 && t < 23 && f.y < 365) return diveHand(8);
          return diveHand(t);
        }
        // The input can arrive anywhere in a jump. Open the kicking leg with
        // altitude so the toe meets a grounded rival on the first active hit.
        if (t >= 6 && t < 25 && f.y >= 354 && f.y < 435) return kickArc(f.y);
        if (t >= 25 && t < 28 && f.y >= 365 && f.y < 435) return cel('bootDive', 6);
        return f.y < 400 ? highBoot(t) : diveBoot(t);
      case 'kick': {
        if (motion.afterLunge && t > 0 && t < 3) return cel('crossBridge', 4 + t);
        if (motion.low && t < 3) return t === 0 ? low(8) : cel('crouch', 3 - t);
        if (!t || t >= 26) return guard(0);
        if (t >= 22) return cel('poise', t < 24 ? 4 : 5);
        // Keep the rear boot on the street while the combat root advances.
        const p = t >= 8 && t <= 13 ? cel('thrust', 1) : kick(t);
        return motion.start == null ? p : cel(p.clip, p.number, (motion.start - f.x) * f.f);
      }
      case 'gas_sn':
        if (t < 6) return turn(t);
        if (t < 31) return crescent(t);
        if (t < 37) return turn(36 - t);
        return guard(0);
      case 'gas_ss': return flight(t);
      case 'gas_sb': return glove(t);
      case 'gas_riposte': return f.skill?.waist && t < 2 ? cel('catch', 2) : riposte(t);
      case 'gas_sd':
        if (t === 0 || t >= 37) return guard(0);
        if (t < 2 || t >= 34) return cel('crouch', 1);
        return whirl(t);
      case 'gas_sx':
        if (t < 192) return excaliButt(t);
        if (t < 198) return turn(197 - t);
        return guard(0);
    }
  }

  function pose(f, state, motion = {}) {
    const t = f.t;
    switch (f.st) {
      case 'atk': return attack(f, state, motion);
      case 'jump': return sourcePose('jump', airborne(t));
      case 'dash': return dash(t);
      case 'backdash': return backdash(t);
      case 'block': return f.cr ? cover(t) : parry(t);
      case 'grabbed': return state.grab?.dir ? carried(t) : cel('defense', 5, state.grab?.until - state.frame > 4 ? 5 : 12);
      case 'hit': {
        const reaction = FF.cels.hitReaction(f, 155);
        if (reaction === 'escape') return escape(t);
        if (f.stun <= 3) return cel('defense', 1);
        return reaction === 'body' ? bodyHit(t) : faceHit(t);
      }
      case 'airhit': case 'ko': return tumble(f);
      case 'down': return t < 12 ? drop(t) : cel('flung', 6);
      case 'getup': return rise(t);
      case 'win': return victory(t % 144);
      case 'crouch':
        if (!motion.low && t < 5) return cel('crouch', t < 3 ? 1 : 2);
        return crouch(t % 46);
      case 'walk': case 'idle':
        if (state.phase === 'intro' && state.pt < 71) return greet(state.pt);
        if (motion.arrival) return motion.arrival;
        if (motion.stop && motion.blocked + (f.st === 'idle' ? t : 0) < 4) return motion.stop;
        if (f.st === 'walk' && !motion.blocked) return sourcePose('walk', walk(motion.travel ?? FF.cels.walkDistance(f)));
        break;
    }
    return sourcePose('guard', guard(f.t + (motion.blue ? 24 : 0)));
  }

  function footworkHint(m) {
    return { travel: m.travel ?? 0, pivot: m.pivot, landing: m.landing, low: !!m.low,
      blocked: Math.min(4, m.blocked || 0), stopping: !!m.stop };
  }

  function advance(actor, f, state, hint) {
    if (actor.motion?.round !== state.round) {
      actor.motion = { round: state.round, blue: actor.blue, face: f.f, pivot: 9, landing: 10 };
    }
    const m = actor.motion;
    if (m.state !== f.st || m.move !== f.mv || f.t < m.t) {
      m.start = f.x;
      m.plant = null;
      m.afterLunge = m.move === 'jab2' && m.t <= 10;
      m.low = (m.state === 'crouch' && m.t >= 4) || m.move === 'cp' || m.move === 'sweep' ||
        (m.state === 'block' && m.cr) || (m.low && m.state === 'idle' && m.t < 3);
      const leavingStep = m.state === 'walk' && !m.arrival;
      m.entry = leavingStep && !m.blocked ? stop(m.travel) :
        leavingStep || m.state === 'idle' ? actor.pose : null;
      if (f.mv === 'kick' && m.move === 'jab') m.entry = m.t < 8 ? jab(8) : actor.pose;
      if (f.mv === 'jab2') m.entry = actor.pose;
      if (f.mv === 'kick' && m.move === 'jab2') m.entry = m.afterLunge ? cross(11) : actor.pose;
      m.stop = leavingStep && f.st === 'idle' ? m.entry : null;
    }
    if (f.mv === 'jab2' && f.t === 6) m.plant = f.x;
    if (m.face !== f.f) m.pivot = 0;
    else if (!state.stop && m.pivot < 9) m.pivot++;
    if (f.st === 'idle' && (m.state === 'jump' || m.move === 'jp' || m.move === 'jk')) m.landing = 0;
    else if (!state.stop && m.landing < 10) m.landing++;
    // A turn, crouch recovery or landing owns the feet until guard is visible.
    const wasArriving = m.arrival;
    m.arrival = f.st === 'idle' || f.st === 'walk' ? arrival(f, m) : null;
    if (f.st === 'walk' && (m.state !== f.st || m.t !== f.t)) {
      const continuing = m.state === 'walk' && m.face === f.f && !wasArriving && !m.arrival;
      const moved = FF.cels.walkDistance(f, m.x);
      const stalled = continuing && Math.abs(moved) < .01;
      if (!stalled) m.travel = wasArriving || m.arrival ? 0 : (continuing && !m.blocked ? m.travel : 0) + moved;
      m.blocked = stalled ? m.blocked + 1 : 0;
      if (m.blocked === 1) m.stop = stop(m.travel);
      if (!m.blocked) m.stop = null;
    }
    if (hint && validTick(hint.pivot, 9) && validTick(hint.landing, 10) && validTick(hint.blocked, 4)) {
      m.travel = hint.travel;
      m.low = hint.low === true;
      m.pivot = hint.pivot;
      m.landing = hint.landing;
      m.blocked = hint.blocked;
      m.stop = hint.stopping === true ? stop(m.travel) : null;
      m.arrival = f.st === 'crouch' ? null : arrival(f, m);
    }
    if (f.mv === 'gas_sx' && f.t >= 31 && f.t < 177) {
      m.point = bladePoint(f, state.f[f === state.f[0] ? 1 : 0]);
    }
    m.x = f.x; m.face = f.f;
    m.state = f.st; m.move = f.mv; m.t = f.t; m.cr = f.cr;
    actor.pose = pose(f, state, m);
    locate(actor, f);
  }

  // Right-facing reference ink. Offsets are in stage units from the pivot,
  // x towards the opponent, y above ground, measured at the visible seam.
  const vents = {
    sweepTransfer: [[-53,151],[-51,151]],
    riposte: [[-35,153],[3,136],[55,132],[77,133],[55,136],[38,141]],
    crescent: [[37,152],[64,148],[61,157],[60,155],[61,147],[49,145]],
    flight: [[-38,66],[-48,127],[-66,123],[-78,127],[-81,116],[-68,149]],
    roll: [[-72,121],[-44,175],[3,214],[65,164],[25,116],[2,86]],
    wheel: [[69,155],[81,137],[56,117],[-16,91],[-62,120],[-75,93]],
    // Spin entries also hold blade length, angle and optional foreground pass.
    whirl: [[-78,122,-.46,-.22],[7,151,.59,-.12],[78,136,.46,-.1],
      [40,135,.61,.14,true],[1,151,.32,.46,true],[-29,165,-.69,-.13]],
    spinTurn: [[-28,149,-.69,-.08],[6,154,.74,-.05],[32,157,.68,-.09],
      [24,141,.63,.14,true],[-16,146,-.6,-.16,true],[-33,161,-.67,-.13]],
    launch: [[-39,92],[-47,87],null,[-45,119],[-32,131],[-34,141]],
    surge: [[-24,148],null,[-3,105],[21,117],[46,120],null],
    pike: [[-26,152],[-46,98],[-14,175],[43,187],[60,117],[46,68]],
    vault: [[-22,129],[-34,163],[-4,185],[47,188],[30,102],[22,80]],
    unfold: [[33,58],[23,83],[16,90],[4,90],[60,89],[55,74]],
    slam: [[77,143],[75,142],[70,137],[69,122],[61,139],[49,151]],
    honour: [[-30,151],[-30,151],[-30,151],[-30,151],[-30,149],[-39,121]],
    dud: [[-33,150],[-44,135],[-19,119],[-35,149],[-38,148],[-34,151]]
  };
  const heads = {
    catch: [null,-12,null],
    parry: [-10,-10,-14,18,-9,-10],
    riposte: [0,5,8,-33,-26,-9],
    fence: [-4,-3,0,-10,0,1],
    advance: [-1,0,-3,0,0,-9],
    transfer: [-9,0,0,-12,-13],
    retreat: [0,0,0,-10,-11],
    brake: [0,-9,-12,-8,-7,-6],
    jab: [-10,-22,-12,14,-15,-10],
    kick: [-40,-35,-36,-30,-30,-40],
    cross: [-8,18,27,30,29,-10],
    crossBridge: [-7,10,31,16,13,-12],
    low: [66,0,54,0,60,66],
    sweep: [55,0,-60,-61,-17,54],
    slide: [30,-28,-58,-67,-21,58],
    diveHand: [6,41,24,38,40,34],
    diveBoot: [10,1,11,6,10,19],
    airKick: [52,59,40,33,35,47],
    bootDive: [32,30,18,21,20,54],
    crouch: [13,54,64,65,64,64],
    leap: [50,32,14,10,21,49],
    tuck: [20,18,7,10,15,27],
    dash: [34,55,67,55,83,51],
    crescent: [-22,-40,-50,-55,-58,-43],
    whirl: [18,6,-14,-6,0,5],
    spinTurn: [18,9,-18,-5,16,-2],
    launch: [38,35,0,26,20,17],
    honour: [-12,-12,-12,-15,-13,39],
    turn: [-10,-10,7,5,12,12],
    landTurn: [-52,-57,17,36,35],
    defense: [-10,-7,-19,-8,-6,-14],
    lowDefense: [11,12,8],
    hurt: [-43,-74,5,-11,39,35],
    recover: [-91,-35,20,68,23,-10],
    greet: [-10,-8,-14,-25,-37,-16],
    victory: [-15,-33,0,56,87,85],
    dud: [-8,-2,28,-6,-22,-16]
  };
  const headPoints = {
    sweepTransfer: [[-21,175.1],[-19,175.1]],
    fall: [[-108,88],[-106,75],[-112,61],[-119,59]],
    flung: [[-55,267],[-97,224],[-110,145],[-112,104],[-109,69],[-117,39]],
    flight: [[50,175],[40,255],[40,230],[44,219],[39,193],[89,142]],
    roll: [[68,180],[26,72],[-17,75],[-66,116],[-33,227],[-17,222]],
    wheel: [[-63,102],[-70,151],[-34,222],[-26,210],[24,226],[56,131]],
    surge: [[3,258],null,[-5,221],[-19,218],[-42,219],null],
    pike: [[46,228],[88,120],[85,123],[-6,65],[-54,76],[-59,97]],
    vault: [[46,202],[82,126],[58,96],[-25,80],[-60,78],[-17,186]],
    unfold: [[-67,103],[-56,159],[2,197],[13,217],[-46,174],[-78,122]],
    slam: [[-55,193],[-63,188],[-80,175],[-93,141],[-76,214],[-55,255]]
  };
  function ventPoint(p, x, y, face) {
    const [offset, height] = vents[p.clip]?.[Math.abs(p.number) - 1] || [-32,151];
    return { x: x + face * (p.dx + offset * Math.sign(p.number)), y: y - height - p.lift };
  }

  function locate(actor, f) {
    const p = actor.pose, index = Math.abs(p.number) - 1;
    const root = f.x + p.dx * f.f, direction = f.f * Math.sign(p.number);
    const { rect: frame, poseMove, poseId } = actor.art.drawing(p);
    const head = poseMove === 'jump' && poseId === 'jump_01'
      ? actor.art.meta.moves.jump.poses.find(key => key.id === poseId).anchors.head
      : headPoints[p.clip]?.[index];
    actor.head.x = root + direction * (head ? head[0] : heads[p.clip]?.[index] ?? -10);
    actor.head.y = f.y - (head ? head[1] : frame[5] - 29) - p.lift;
    actor.butt = ventPoint(p, f.x, f.y, f.f);
    actor.buttDir = { x: Math.sign(actor.butt.x - root), y: 0 };
    actor.hip = { x: actor.butt.x - actor.buttDir.x * 32, y: actor.butt.y - 5 };
  }

  // Give the second duelist a peacock-blue coat. The scarlet lining, gold
  // embroidery, cream breeches and warm skin all stay in their original inks.
  function palette(d) {
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i+1], b = d[i+2];
      if (!d[i+3] || b <= g + 4 || r >= b + 27) continue;
      const amount = Math.min(1, (b - g - 4) / 17, (b - r + 27) / 15);
      d[i] += (g * .42 - r) * amount;
      d[i+1] += (b * 1.33 - g) * amount;
      d[i+2] += b * .7 * amount;
    }
  }

  function releaseOrigin(event) {
    const { mv, t, x, y, dir } = event;
    const p = pose({ st: 'atk', mv, t, x, y, f: dir }, { phase: 'fight', stop: 0 });
    return ventPoint(p, x, y, dir);
  }

  // Clockwise somersault, from a trailing blade to the crown of the roll,
  // through the opponent and back under the landing boot.
  function flightAngle(t) {
    if (t < 17) return Math.PI + (t < 9 ? -.24 : .26);
    if (t < 20) return Math.PI + (t - 17) * .17;
    if (t < 24) return 4 + (t - 20) * .36;
    return 5.68 + (t - 24) * .355;
  }

  // Split one painted ellipse at its horizon so the front edge passes over
  // the duelist and the rear edge disappears behind the coat.
  function spin(ctx, actor, f, front) {
    const t = f.t, key = actor.pose.number;
    const size = Math.min(1, (t - 4) / 4, (31 - t) / 5);
    const centre = f.y - 127;
    const [, , width, angle, ahead = false] = vents[actor.pose.clip][key - 1];
    if (front === ahead) {
      const seat = actor.butt;
      actor.art.effect(ctx, 'blade', t - 5, seat.x, seat.y, angle * f.f, .68 * size, width * size * f.f);
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(f.x - 185, front ? centre : centre - 78, 370, 78);
    ctx.clip();
    actor.art.effect(ctx, 'spiral', t - 5, f.x, centre, 0, size, size * f.f);
    ctx.restore();
  }

  // The last airborne strike is on 55. If protection expires before
  // landing, hold the line for a defender still in the path of the blade.
  function bladeRelease(f, rival) {
    if (f.hm) {
      const reacting = rival.st === 'airhit' || rival.st === 'ko' || rival.st === 'block';
      return reacting ? Math.min(1, rival.t / 5) : 1;
    }
    const wait = sim.protectedTicks(rival);
    if (!wait || f.t + wait > 55) return 1;
    const target = Math.max(sim.XL, Math.min(sim.XR, f.x + wait * f.vx));
    const [x, , width] = sim.hitBox({ ch: f.ch, f: f.f, x: target, y: f.y }, sim.M.gas_sx.hit[0]);
    const [left, , body] = sim.hurt(rival);
    return left < x + width && left + body > x ? 0 : 1;
  }

  // A restored actor must read the same line through hit stop and recoil.
  // Measure against the floor so the blade never chases a launched body up.
  function bladePoint(f, rival) {
    // A clean launch replaces the low stance on the tick it connects.
    // Use the saved contact line through hit stop, even after a rejoin.
    const recoil = f.hm && (rival.st === 'airhit' || rival.st === 'ko');
    const release = bladeRelease(f, rival);
    const height = rival.reaction?.height;
    const low = rival.st === 'crouch' || (rival.st === 'block' && rival.cr) ||
      ((rival.st === 'getup' || rival.st === 'idle') && rival.inv && (rival.in & sim.B.D)) ||
      (rival.st === 'atk' && sim.M[rival.mv].low);
    const [, top, width] = sim.hurt({ ch: rival.ch, st: low ? 'crouch' : 'idle', x: 0, y: sim.GY });
    const x = Math.max(-30, (rival.x - f.x) * f.f + width / 2);
    if (recoil && Number.isFinite(height) && height > 0) {
      const lowHeight = sim.hurt({ ch: rival.ch, st: 'crouch', x: 0, y: sim.GY })[3];
      if (height <= lowHeight) return { x, y: sim.GY - height, release };
    }
    return { x, y: top + 10, recoil, release };
  }

  function excalibur(ctx, actor, f) {
    const t = f.t, seat = actor.butt;
    function slash(angle, length) {
      const width = length / 337;
      actor.art.effect(ctx, 'spike', t - 6, seat.x, seat.y, angle * f.f,
        Math.min(1.03, width * 1.41), width * f.f);
    }
    if (t <= 30) {
      // The blade trails the rotating hips. Tuck the arc below the HUD
      // during inversion, then extend it along the attack's leading edge.
      const angle = t < 15 ? 2.74 + (t - 6) * .04 : 3.1 + (t - 15) * .22;
      const length = Math.min((t - 5) * 14, 216 + Math.max(0, t - 27) * 22);
      const rise = -Math.sin(angle);
      slash(angle, rise > 0 ? Math.min(length, (seat.y - 119) / rise) : length);
      return;
    }

    const offset = (seat.x - f.x) * f.f, point = actor.motion?.point;
    if (t < 173) {
      // Tuck the point under the seat on a guard directly below him.
      // The outside edge stays at full extension through the last active tick.
      const [x, y, w, h] = sim.hitBox(f, sim.M.gas_sx.hit[0]);
      const edge = f.f > 0 ? x + w - f.x : f.x - x;
      const reach = Math.min(point?.x ?? edge, edge);
      const height = Math.max(point?.y ?? sim.GY - 246, y + h / 2);
      const fold = Math.min(1, (edge - reach) / (edge - 120));
      const drop = Math.max(0, t - 41) / 14 * fold * (point?.release ?? 1);
      // Early launch reactions lean clear of the collision point. Follow
      // through into that silhouette, then fold the tip under the coat.
      const follow = point?.recoil ? Math.min(1, (55 - t) / 10) : 0;
      const across = reach + (120 - reach) * drop + Math.max(0, reach - 255) * .5 * follow - offset;
      const down = height + (sim.GY - height) * drop + 48 * follow - seat.y;
      const extension = Math.min(1, (t - 30) / 4);
      slash(.117 + (Math.atan2(down, across) - .117) * extension,
        282 + (Math.hypot(across, down) - 282) * extension);
      return;
    }

    // The slam lands 120 ahead. A brief wake follows the point down from
    // its last airborne position as the coat and knees compress.
    const across = 120 - offset, down = sim.GY - seat.y;
    const length = Math.hypot(across, down);
    slash(Math.atan2(down, across), t > 178 ? length * (187 - t) / 9 : length);
    if (t < 177) {
      const strength = (177 - t) / 4 * Math.min(1, Math.max(0, (point?.x ?? 375) - 120) / 255);
      ctx.save();
      ctx.globalAlpha = .28 * strength;
      for (let i = 1; i <= 3; i++) {
        const p = strength * i / 3;
        const dx = across + 255 * p, dy = down - 186 * p;
        slash(Math.atan2(dy, dx), Math.hypot(dx, dy));
      }
      ctx.restore();
    }
  }

  function jet(ctx, actor, f) {
    if (f.st !== 'atk') return;
    const t = f.t, seat = actor.butt;
    if (f.mv === 'gas_sn' && t >= 6 && t <= 24) {
      // Sweep the tip down to the travelling crescent's first rendered position.
      const angle = t < 11 ? .06 : t < 14 ? -.27 : Math.min(1.11, -.27 + (t - 13) * .345);
      const size = Math.min(.68, (t - 5) * .1, (25 - t) * .095);
      actor.art.effect(ctx, 'blade', t - 6, seat.x, seat.y, angle * f.f, size, size * f.f);
    }
    if (f.mv === 'gas_ss' && t >= 4 && t < 36) {
      const size = Math.min(.77, (t - 3) * .14, (36 - t) * .16);
      actor.art.effect(ctx, 'blade', t - 4, seat.x, seat.y, flightAngle(t) * f.f, size, size * f.f);
    }
    if (f.mv === 'gas_sd' && t >= 5 && t <= 30) spin(ctx, actor, f, false);
    if (f.mv === 'gas_sx' && t >= 6 && t <= 186 && (t < 33 || t >= 46)) excalibur(ctx, actor, f);
  }

  function foreground(ctx, actor, f) {
    if (f.st !== 'atk') return;
    if (f.mv === 'gas_riposte' && f.t >= 6 && f.t <= 15) {
      const [x, , w] = sim.M.gas_riposte.hit[0].b, seat = actor.butt;
      const length = (x + w) * sim.CH[f.ch].sc - (seat.x - f.x) * f.f;
      const size = Math.min(1, (f.t - 5) / 3, (16 - f.t) / 5);
      actor.art.effect(ctx, 'blade', f.t - 6, seat.x, seat.y, -.025 * f.f, size * .83, size * length / 190 * f.f);
    }
    if (f.mv === 'gas_sd' && f.t >= 5 && f.t <= 30) spin(ctx, actor, f, true);
    if (f.mv === 'gas_sx' && f.t >= 33 && f.t < 46) excalibur(ctx, actor, f);
  }

  const projectiles = {
    wave(ctx, p, art) {
      art.effect(ctx, 'wave', FF.cels.projectileAge(p), p.x, p.y, 0, 1, Math.sign(p.vx) || 1);
    }
  };
  FF.cels.register('gas', frames, { pose, advance, footworkHint, releaseOrigin, jet, foreground, projectiles, palette });
})();
