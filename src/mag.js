(function () {
  const { sequence, sheet } = FF.cels;
  FF.stance.register('mag', {
    steps: [[0,'guard',1,0],[7,'stride',2,-1],[13,'stride',4,-1],[20,'balance',4,0],[28,'balance',6,20],[37,'guard',1,37]],
    brakes: [[0,'guard',6,-0.5,-0.5],[3.5,'balance',7,5,-0.5],[10,'balance',6,-1,-16],[16.5,'balance',6,20.5,-1],[24,'balance',7,26,-0.5],[32.5,'guard',6,36.5,-0.5]],
    tempo: [0,11,20,30,39,47,57], guard: [1,2,6,4,5,6],
    chin: [24,47], seat: [-42,123],
    heads: {
      fall: [[-45,195],[-62,151],[-89,96],[-54,58],[-90,52],[-100,41],[-120,48],[-81,105],[-37,128],[18,146],[22,170],[26,213]],
      transition: [[19,220],[32,180],[54,218]],
      followthrough: [[33,233],[1,253],[1,229]]
    },
    vents: {
      fire: [[-39,123],[-12,115],[-19,121],[-43,117,-1],[23,116,0,1],[2,117,0,1],[0,87,0,1],[0,122,0,1],[0,91,0,1],[0,114,0,1],[0,120,0,1],[0,107,0,1]],
      drive: [[-39,111],[-45,110],[-46,106],[-62,112],[-59,114],[-51,119],[-48,104],[-45,107],[-23,80,0,1],[0,97,0,1],[0,120,0,1],[0,82,0,1]],
      transition: [[7,124,0,1],[0,109,0,1],[0,105,0,1]],
      followthrough: [[-37,122],[0,138,0,1],[0,114,0,1]]
    },
    mask: (r, g, b) => Math.min((r-g-31)/41,(g-b-3)/24),
    tint: [0.26,0.86,1],
    charge: sheet('fire', [[0,1],[8,2],[15,5],[21,7],[27,6],[32,10]]),
    normal: {
      jab2: sheet('basics', [[0,4],[2,5],[4,6],[6,7],[11,6],[14,8],[18,1]]),
      jp: sequence([[0,'air',5],[3,'air',6],[5,'air',7],[14,'contact',6],[23,'air',8],[24,'jump',6],[25,'jump',8]]),
      jk: sequence([[0,'air',9],[3,'followthrough',1],[4,'air',10],[6,'contact',7],[16,'air',11],[25,'air',10],[27,'jump',8]])
    },
    specials: {
      mag_sn: sheet('fire', [[0,1],[5,2],[10,3],[14,-3],[17,-4],[27,-3],[32,3],[39,2],[45,1]]),
      mag_ss: sheet('drive', [[0,1],[4,2],[8,3],[13,4],[16,5],[20,6],[24,7],[28,6],[32,7],[36,8],[42,3],[50,1]]),
      mag_sd: sequence([
        [0,'drive',1],[3,'drive',9],[7,'drive',10],[16,'drive',11],
        [19,'transition',1],[20,'transition',2],
        [23,'drive',12],[48,'drive',9],[54,'drive',3],[59,'drive',1]
      ]),
      mag_sb: sequence([
        [0,'fire',1],[4,'fire',5],[9,'fire',7],[12,'transition',3],[14,'fire',8],
        [17,'fire',9],[25,'transition',3],[28,'fire',5],[34,'fire',2],[39,'fire',1]
      ]),
      mag_sx: sequence([
        [0,'fire',10],[8,'fire',6],[13,'fire',7],[18,'transition',3],
        [20,'fire',8],[22,'fire',11],
        [28,'fire',8],[31,'followthrough',2],[32,'followthrough',3],[33,'fire',9],
        [35,'followthrough',3],[36,'followthrough',2],[37,'fire',11],
        [42,'fire',8],[45,'followthrough',2],[46,'followthrough',3],[47,'fire',9],
        [49,'followthrough',3],[50,'followthrough',2],[51,'fire',11],
        [56,'fire',8],[59,'followthrough',2],[60,'followthrough',3],[61,'fire',9],
        [64,'followthrough',3],[65,'followthrough',2],[66,'fire',11],
        [72,'fire',8],[78,'fire',3],[86,'fire',2],[92,'fire',1]
      ])
    }
  });
})();
