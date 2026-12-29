(function () {
  const { cel, sequence, sheet } = FF.cels;
  const airJab = sequence([[0,'air',5],[3,'air',6,0,-4],[4,'air',6,0,-12],
    [5,'air',7,0,10],[6,'air',7,0,5],[7,'air',7,0,2],[8,'air',7],[14,'contact',6,0,-22],[29,'air',4]]);
  const airKick = sequence([[0,'air',9],[3,'air',10,0,8],[4,'air',10],[5,'air',10,0,-9],
    [6,'contact',7,0,17],[7,'contact',7,0,10],[8,'contact',7,0,4],[9,'contact',7],[16,'air',11],
    [25,'air',10,0,-35],[26,'air',10,0,-34],[27,'air',12,0,-45],[28,'air',12,0,-43],[29,'air',12,0,-41],[30,'air',4,0,-41]]);
  function placeAirRecovery(p, f, lift) {
    const [, , , height, , pivotY] = FF.briFrames.air[p.number - 1];
    const floorLift = (f.y ?? 0) + height / FF.briFrames.density - pivotY - FF.sim.GY + 1;
    return cel(p.clip, p.number, p.dx, Math.max(lift, floorLift));
  }
  function recoverAirJab(t, f) {
    if (t < 23) return airJab(t);
    const p = t < 29 ? cel('air',8,0,(t - 29) * 10 / 3) : airJab(t);
    // Settle into the landing after the mitt has started retracting.
    const approach = Math.min(13, Math.max(0, ((f.y ?? 0) - FF.sim.GY + 72) / 4));
    const retraction = Math.min(1, (t - 23) / 4);
    return placeAirRecovery(p, f, p.lift - approach * retraction);
  }
  function recoverAirKick(t, f) {
    const p = airKick(t);
    if (t < 25) return p;
    // Keep the torso aligned as the legs fold, then extend the feet into the fall.
    const lift = Math.min(0, p.lift + Math.max(0, t - 30) * 3.5);
    return placeAirRecovery(p, f, lift);
  }
  FF.stance.register('bri', {
    steps: [[0,'guard',1,0],[6,'balance',1,0],[12,'balance',3,0],[19,'balance',4,0],[24,'transfer',3,0],[30,'balance',6,17],[35,'balance',8,37],[39,'guard',1,39]],
    brakes: [[0,'guard',1,0,0],[3,'stride',2,6,0],[9,'balance',7,12.5,-1],[15.5,'balance',6,-0.5,-20],[21.5,'stride',6,21.5,-1],[27,'balance',4,17.5,-12.5],[32.5,'guard',1,37.5,0],[37,'guard',1,39,0]],
    tempo: [0,10,19,28,37,47,56], guard: [1,2,3,6,4,5],
    chin: [22,93], seat: [-41,109],
    heads: {
      fall: [[-42,182],[-58,162],[-82,102],[-54,68],[-72,50],[-79,43],[-103,51],[-63,93],[-30,108],[12,145],[15,163],[23,186]]
    },
    vents: {
      fire: [[-38,114],[-14,125],[33,84,1],[43,50,1],[42,88,1],[-44,120],[32,123,1],[44,104,1],[22,117,1],[33,114,1],[47,123,1],[47,123,1]],
      drive: [[-50,112],[-43,108],[-63,77],[-70,97],[-67,115],[-62,109],[-66,113],[-38,90],[-34,81,0,1],[0,83,0,1],[0,52,0,1],[0,92,0,1]]
    },
    mask: (r, g, b) => Math.min((r-g-32)/48,(b-g+30)/23,(r-b-18)/23),
    tint: [0.09,0.72,1],
    normal: {
      jab2: sheet('basics', [[0,4],[2,5],[4,6],[6,7],[11,6],[14,8],[18,1]]),
      kick: sheet('kick', [[0,1],[4,2],[6,3],[8,5],[14,3],[17,6],[20,1]]),
      jp: recoverAirJab,
      jk: recoverAirKick
    },
    charge: sheet('fire', [[0,1],[10,6],[18,9],[26,2],[32,10]]),
    specials: {
      bri_sn: sheet('fire', [[0,1],[5,2],[11,3],[16,4],[25,3],[33,9],[38,6],[45,1]]),
      bri_ss: sheet('drive', [[0,1],[4,2],[8,3],[12,4],[15,5],[18,6],[21,7],[24,5],[27,6],[31,8],[36,3],[41,1]]),
      bri_sd: sequence([[0,'drive',1],[4,'drive',9],[8,'drive',10],[13,'drive',11],[23,'drive',12],[30,'drive',11],
        [39,'drive',12],[44,'yeastLand',1,0,14],[45,'yeastLand',1],[46,'yeastLand',2,0,13],[47,'yeastLand',2],
        [62,'drive',9],[66,'drive',3],[72,'drive',1]]),
      bri_sb: sheet('fire', [[0,1],[5,7],[11,2],[16,8],[25,7],[27,9],[32,6],[38,1]]),
      bri_sx: sheet('fire', [[0,10],[7,2],[15,8],[20,11],[28,12],[36,11],[45,12],[53,11],[64,10],[71,2],[78,6],[83,1]])
    }
  });
})();
