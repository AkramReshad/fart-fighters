(function () {
  const { cel, sheet, sequence } = FF.cels;
  const { GY } = FF.sim;
  const airJab = sequence([[0,'air',8,-20],[2,'air',8,-9],[3,'air',6,7],[4,'air',6,16],
    [5,'air',7],[14,'contact',6],[23,'air',8,2,-3],[25,'air',8,-5,-6],[27,'air',8,-13,-10]]);
  const airKick = sequence([[0,'air',9,8,-36],[3,'air',10,9,-9],[4,'air',10,12,-15],
    [5,'air',10,16,-24],[6,'contact',7],[16,'air',11],[25,'air',10,10,-22],[26,'air',10,12,-19],
    [27,'air',12,8,-36],[28,'air',12,8,-37],[29,'air',12,8,-28]]);
  const skyPress = sequence([[0,'drive',1],[5,'drive',9],[12,'drive',10],[19,'drive',11],[28,'drive',12],
    [34,'air',4],[59,'jump',8],[63,'drive',8],[65,'low',2],[69,'low',1]]);

  function airborneNormal(sequence, recoveryTick, t, fighter) {
    const heightAboveFloor = GY - fighter.y;
    const settle = Math.max(0, Math.min(1, (35 - heightAboveFloor) / 35));
    const pose = t >= recoveryTick ? cel('jump', 6, -3 - 9 * settle, -5) : sequence(t);
    if (pose.lift >= 0) return pose;
    // Match the torso through the fold while keeping the lowest boot above the floor.
    const [, , , height, , pivotY] = FF.pepFrames[pose.clip][pose.number - 1];
    const floorLift = height / FF.pepFrames.density - pivotY - heightAboveFloor;
    return cel(pose.clip, pose.number, pose.dx, Math.max(pose.lift, floorLift));
  }

  FF.stance.register('pep', {
    steps: [[0,'guard',1,0],[5,'stride',2,0],[10,'stride',1,1],[15,'balance',4,1],[20,'stride',5,1],[26,'transfer',4,37],[31,'transfer',5,37],[36,'transfer',6,37],[41,'guard',1,41]],
    brakes: [[0,'guard',4,0,-0.5],[2.5,'balance',2,0.5,-4],[7.5,'balance',1,5.5,-0.5],[12.5,'balance',6,0.5,-14.5],[17.5,'transfer',5,24.5,-0.5],[23,'transfer',5,22.5,-0.5],[28.5,'stride',1,35,0],[33.5,'guard',1,38,0],[38.5,'guard',4,40.5,0]],
    tempo: [0,8,13,20,28,35,42], guard: [1,2,6,4,5,6],
    chin: [21,44], seat: [-37,117],
    heads: {
      fall: [[-39,199],[-59,155],[-88,94],[-57,69],[-70,53],[-95,53],[-109,36],[-71,99],[-40,132],[9,168],[27,191],[19,223]],
      rope: [[3,202]]
    },
    vents: {
      fire: [[-38,121],[-13,128],[28,115,1],[7,133,1],[-62,106,1],[-58,83,1],[-34,68,1],[-48,41,1],[0,118,0,1],[0,117,0,1],[0,113,0,1],[0,87,0,1]],
      drive: [[-42,113],[-25,113],[-53,89],[-55,74],[-43,62],[-47,61],[-42,61],[-59,97],[-12,126,0,1],[0,112,0,1],[-4,93,0,1],[0,67,0,1]]
    },
    mask: (r, g, b) => Math.min((g-r-3)/12,(g-b-2)/9),
    tint: [2.4,0.08,2.55],
    normal: {
      jab2: sheet('basics', [[0,4],[2,5],[4,6],[6,7],[11,6],[14,8],[18,1]]),
      cp: sheet('low', [[0,3],[2,8],[4,7],[8,8],[11,4],[13,3]]),
      sweep: sheet('low', [[0,3],[2,9],[5,10],[8,11],[13,10],[17,12],[21,3],[27,4]]),
      jp: (t, f) => airborneNormal(airJab, 29, t, f),
      jk: (t, f) => airborneNormal(airKick, 30, t, f)
    },
    charge: sheet('fire', [[0,1],[6,2],[13,9],[25,11],[32,10]]),
    specials: {
      pep_sn: sheet('fire', [[0,1],[4,2],[13,4],[24,9],[32,2],[38,1]]),
      pep_ss: sequence([[0,'drive',1],[3,'drive',2],[8,'drive',4],[11,'drive',5],[14,'drive',6],[20,'drive',7],
        [25,'drive',6],[29,'drive',5],[33,'drive',8],[39,'low',2],[43,'low',1]]),
      pep_sd: (t, f) => t >= 40 && f.y < GY
        ? cel('jump', 5, 0, (GY - f.y) * .45)
        : skyPress(t),
      pep_sb: sequence([[0,'fire',1],[4,'drive',1],[8,'fire',5],[11,'fire',6],[15,'fire',7],[20,'fire',8],
        [25,'fire',7],[28,'fall',2,5,-16],[29,'rope',1,-17,-5],[30,'drive',1,-27],[31,'drive',1,-15],
        [42,'drive',1],[47,'low',2],[51,'low',1]]),
      pep_sx: sheet('fire', [[0,10],[6,11],[14,9],[21,12],[28,10],[35,11],[44,10],[56,11],[63,10],[72,9],[81,2],[87,1]])
    }
  });
})();
