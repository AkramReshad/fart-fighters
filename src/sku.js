(function () {
  const { cel, sheet, sequence } = FF.cels;
  const { GY } = FF.sim;

  const recoverAir = play => (tick, fighter) => {
    if (tick <= 22 || !(fighter?.vy > 0)) return play(tick);
    const clearance = GY - fighter.y;
    if (clearance > 77) return play(tick);
    if (clearance > 55) return cel('jump', 6, 0, -4);
    if (clearance > 33) return cel('jump', 9, 0, 5);
    if (clearance > 14) return cel('jump', 9);
    return cel('jump', 8, 0, 2);
  };
  FF.stance.register('sku', {
    steps: [[0,'guard',1,0],[6,'stride',2,1],[13,'balance',4,2],[21,'transfer',3,0],[28,'transfer',4,44],[35,'transfer',5,46],[41,'transfer',6,46],[46,'guard',1,46]],
    brakes: [[0,'guard',4,0,0],[3,'guard',4,0.5,-1],[9.5,'balance',5,11.5,-0.5],[17,'transfer',5,19.5,0],[24.5,'balance',4,28,-0.5],[31.5,'balance',5,39.5,0.5],[38,'balance',5,40,-0.5],[43.5,'guard',4,46,0]],
    tempo: [0,8,15,20,26,33,39], guard: [1,2,3,6,4,5],
    chin: [29,93], seat: [-29,104],
    heads: {
      fall: [[-46,186],[-65,158],[-71,127],[-39,95],[-76,53],[-86,38],[-104,34],[-57,101],[-32,114],[5,135],[21,147],[24,181]],
      ambush: [[-45,186],[-45,174],[-48,170],[-60,171],[-69,155],[-52,157]],
      blackout: [[-49,163],[-44,163],[-50,148],[-48,149],[-41,166]]
    },
    vents: {
      fire: [[-36,101],[-29,103],[-5,110,1],[38,94,1],[-37,76],[-37,75],[0,81],[39,79,1],[-40,100],[-51,104],[26,101],[32,96]],
      drive: [[-34,106],[-35,74],[-29,70],[-40,55],[-15,36],[0,29],[-12,35],[-27,63],[-34,104],[-41,133],[-40,138],[-31,106]],
      ambush: [[4,85,1],[17,71,1],[11,90,1],[2,96,1],[13,95,1],[11,97,1]],
      blackout: [[30,83,1],[31,75,1],[46,68,1],[44,72,1],[43,77,1]]
    },
    mask: (r, g, b) => Math.min((b-g-5)/12,(r-g-6)/14),
    tint: [0.1,1,0.85],
    normal: {
      jp: recoverAir(sequence([[0,'air',5],[3,'air',6],[5,'air',7],[14,'contact',6],
        [23,'air',6],[25,'air',8],[29,'air',4,0,-10]])),
      jk: recoverAir(sequence([[0,'air',9],[3,'air',10],[4,'air',10,0,-10],[5,'air',10,0,-21],
        [6,'contact',7,0,7],[16,'air',11,0,7],[24,'air',11,0,13],[25,'air',10,0,-22],
        [26,'air',10,0,-16],[27,'air',12,0,-30],[28,'air',12,0,-24],[29,'air',12,0,-20],
        [30,'air',4,0,-10]])),
      kick: sheet('kick', [[0,1],[4,2],[6,3],[8,5],[14,3],[17,6],[20,1]])
    },
    charge: sequence([[0,'fire',1],[6,'fire',2],[11,'fire',3],[18,'ambush',1],[26,'blackout',1],[33,'blackout',2]]),
    specials: {
      sku_sn: sheet('fire', [[0,1],[5,2],[10,3],[16,4],[24,3],[30,2],[36,1]]),
      sku_ss: sheet('drive', [[0,1],[2,2],[5,3],[7,4],[10,5],[14,6],[20,7],[26,8],[32,2],[38,1]]),
      sku_sd: sheet('fire', [[0,1],[3,5],[6,6],[9,7],[12,8],[15,-6],[18,-7],[21,-8],[24,6],[27,7],[30,8],[33,6],[36,5],[54,2],[59,1]]),
      sku_sb: sequence([[0,'fire',1],[3,'fire',2],[6,'fire',3],[9,'ambush',1],[12,'ambush',2],[17,'ambush',6],[19,'ambush',4],[21,'ambush',5],[25,'ambush',4],[28,'ambush',6],[32,'ambush',2],[36,'ambush',1],[39,'fire',2],[42,'fire',1]]),
      sku_sx: sequence([[0,'blackout',2],[7,'blackout',3],[14,'blackout',4],[19,'blackout',5],[27,'blackout',4],[32,'blackout',5],[40,'blackout',4],[44,'blackout',5],[53,'blackout',4],[58,'blackout',3],[64,'blackout',2],[70,'blackout',1],[76,'ambush',1],[80,'fire',3],[84,'fire',2]])
    }
  });
})();
