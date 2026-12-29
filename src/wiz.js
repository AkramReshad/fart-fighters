(function () {
  const { sheet, sequence } = FF.cels;
  const airKick = sequence([
    [0,'air',9,0,-29],[3,'air',10],[6,'contact',7],[16,'air',11],[25,'air',10],
    [27,'air',12,0,-24],[28,'air',12,0,-16],[29,'air',12,0,-9],[30,'air',4]
  ]);
  function airKickPose(t, fighter) {
    const pose = airKick(t);
    if (pose.lift >= 0 || !Number.isFinite(fighter.y)) return pose;
    const frames = FF.wizFrames;
    const [, , , height, , pivotY] = frames.air[pose.number - 1];
    const clearance = FF.sim.GY - fighter.y + pivotY - height / frames.density;
    const drop = Math.min(-pose.lift, Math.max(0, Math.floor(clearance)));
    return drop === -pose.lift ? pose : { ...pose, lift: -drop };
  }
  FF.stance.register('wiz', {
    steps: [[0,'guard',1,0],[5,'stride',1,0],[11,'stride',2,1],[18,'stride',5,1],[25,'stride',4,20],[33,'stride',6,39],[40,'guard',1,40]],
    brakes: [[0,'guard',1,0,0],[2.5,'guard',1,2.5,0],[8,'balance',8,9,-1],[14.5,'guard',5,19,1.5],[21.5,'transfer',6,-12.5,-40.5],[29,'stride',4,28,-8],[36.5,'guard',1,40,0]],
    tempo: [0,12,20,27,34,43,54], guard: [1,6,2,4,5,4],
    chin: [18,84], seat: [-29,116],
    heads: {
      fire: [[19,213],[4,214],[-18,212],[-46,202],[-51,185],[-23,196],[-13,201],[4,203],[19,204],[-46,202],[2,211],[9,210]],
      fall: [[-42,183],[-65,148],[-89,100],[-69,85],[-78,55],[-95,65],[-102,51],[-78,114],[-18,125],[13,131],[18,160],[22,200]]
    },
    vents: {
      fire: [[-23,132],[13,130,1],[33,127,1],[19,111,1],[32,112,1],[24,116,1],[22,111,1],[19,118,1],[28,119,1],[19,111,1],[12,132,1],[-8,131]],
      drive: [[-25,134],[-30,139],[-44,133],[-35,135],[-43,119],[-52,113],[-54,119],[-58,123],[-31,121],[-16,130],[-16,142],[-12,143]]
    },
    mask: (r, g, b) => Math.min((b-g-8)/28,(r-g-7)/30),
    tint: [0.12,0.79,1],
    normal: {
      jab2: sequence([[0,'basics',4],[2,'basics',5],[4,'basics',2],[6,'contact',2],[11,'basics',2],[14,'basics',8],[18,'basics',1]]),
      kick: sheet('kick', [[0,1],[4,2],[6,3],[8,5],[14,3],[17,6],[20,1]]),
      jp: sequence([
        [0,'air',5],[3,'air',6],[5,'air',7],[14,'contact',6],
        [23,'air',6,0,-26],[24,'air',6,0,-16],[25,'air',8,0,-7],[26,'air',8],[29,'air',4]
      ]),
      jk: airKickPose
    },
    charge: sheet('fire', [[0,1],[9,11],[16,6],[26,5],[31,4]]),
    specials: {
      wiz_sn: sheet('fire', [[0,1],[4,11],[8,6],[11,5],[15,4],[20,5],[24,6],[30,11],[36,9],[40,1]]),
      wiz_ss: sheet('fire', [[0,1],[3,11],[7,6],[11,4],[15,5],[19,6],[26,4],[30,5],[34,6],[39,11],[44,9],[47,1]]),
      wiz_sd: sheet('fire', [[0,1],[3,11],[6,6],[9,5],[12,7],[18,8],[22,7],[26,6],[32,11],[36,9],[38,1]]),
      wiz_sb: sheet('drive', [[0,2],[2,3],[4,4],[6,7],[12,8],[24,7],[29,9],[33,10],[37,11],[40,12]]),
      wiz_sx: sheet('fire', [[0,4],[6,5],[13,9],[19,5],[24,10],[33,4],[38,10],[50,4],[55,10],[65,4],[70,10],[75,5],[80,6],[85,11],[90,9],[94,12]])
    }
  });
})();
