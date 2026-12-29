(function () {
  const { sheet, sequence } = FF.cels;
  FF.stance.register('bee', {
    steps: [[0,'guard',1,0],[7,'stride',2,1],[14,'balance',4,1],[20,'balance',5,2],[27,'transfer',3,0],[34,'balance',6,29],[42,'transfer',5,46],[48,'guard',1,48]],
    brakes: [[0,'guard',4,0,-0.5],[3.5,'transfer',2,0.5,-6.5],[10.5,'balance',5,1.5,-13.5],[17,'balance',7,16,0.5],[23.5,'balance',4,28,0],[30.5,'balance',7,32,0.5],[38,'balance',7,46.5,2.5],[45,'guard',4,47.5,0]],
    tempo: [0,7,13,21,28,34,40], guard: [1,2,6,4,5,6],
    chin: [32,50], seat: [-21,128],
    heads: {
      fall: [[-37,196],[-46,158],[-79,107],[-51,62],[-76,56],[-88,41],[-105,37],[-49,101],[-37,130],[3,141],[14,174],[17,216]]
    },
    vents: {
      liftLaunch: [[1,55,0,1],[-2,61,0,1],[-27,121,0,1],[-24,126.5,0,1]],
      fire: [[-29,134],[-19,125],[-43,130],[-44,131],[-33,142],[-29,134],[-41,132],[-21,134],[-5,128,0,1],[0,123,0,1],[0,123,0,1],[-26,140]],
      drive: [[-37,116],[-34,83],[-35,100],[-28,93],[-53,87],[-51,77],[-45,92],[-27,89],[2,49,0,1],[-21,131,0,1],[-35,72,0,1],[0,119,0,1]]
    },
    mask: (r, g, b) => Math.min((r-b-18)/44,(g-b-13)/35,(g-r*.53)/27),
    tint: [1,0.18,0.57],
    normal: {
      kick: sheet('kick', [[0,1],[4,2],[6,3],[8,5],[14,3],[17,6],[20,1]]),
      jk: sequence([[0,'air',9],[3,'air',10],[4,'airChamber',1],[5,'airChamber',2],[6,'contact',7],[16,'air',11],
        [25,'airRecovery',1],[27,'airRecovery',2],[30,'airRecovery',3]])
    },
    charge: sheet('fire', [[0,1],[7,5],[15,6],[23,9],[31,10]]),
    specials: {
      bee_sn: sheet('fire', [[0,1],[4,2],[8,3],[12,4],[16,3],[20,4],[25,3],[30,2],[35,1]]),
      bee_ss: sequence([[0,'drive',1],[3,'drive',2],[7,'drive',3],[10,'drive',4],[12,'drive',5],[15,'drive',6],[19,'drive',7],[22,'drive',6],[25,'drive',5],[28,'drive',8],[32,'drive',12],[50,'drive',1],[55,'driveSettle',1],[57,'driveSettle',2],[59,'guard',3,3]]),
      bee_sd: sequence([[0,'drive',1],[3,'drive',9],[4,'liftLaunch',1],[5,'liftLaunch',2],
        [6,'liftLaunch',3],[7,'liftLaunch',4],[8,'drive',10],
        // Align the airborne body across the tuck and extension drawings, whose boot pivots differ.
        [12,'drive',11,0,68],[18,'drive',8,0,49],[22,'drive',11,0,68],[28,'drive',12,0,-10],
        [37,'liftLanding',1],[38,'liftLanding',2],[39,'liftLanding',3],[44,'drive',12],[54,'drive',1],
        [56,'liftLanding',4],[57,'liftLanding',5],[59,'driveSettle',1],[62,'driveSettle',2],[64,'guard',3,3]]),
      bee_sb: sheet('fire', [[0,1],[3,5],[9,6],[13,7],[17,6],[20,7],[26,8],[31,5],[38,1]]),
      bee_sx: sheet('fire', [[0,10],[9,9],[15,10],[18,11],[29,10],[32,11],[43,10],[46,11],[57,10],[60,11],[71,9],[77,8],[82,12]])
    }
  });
})();
