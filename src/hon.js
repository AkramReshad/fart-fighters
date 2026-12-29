(function () {
  const { sheet, sequence } = FF.cels;
  FF.stance.register('hon', {
    steps: [[0,'guard',1,0],[5,'balance',3,1],[11,'balance',4,1],[17,'transfer',3,2],[23,'transfer',4,28],[26,'balance',8,28],[30,'guard',1,30]],
    brakes: [[0,'guard',6,1,0.5],[2.5,'guard',1,0.5,0],[8,'balance',7,15,5],[14,'balance',5,2,-13],[20,'balance',7,27,5],[24.5,'guard',1,28,0],[28,'guard',6,30.5,1]],
    tempo: [0,6,12,17,22,28,36], guard: [1,2,6,4,5,6],
    chin: [21,70], seat: [-34,112],
    heads: {
      contact: [null, null, [46,160]],
      fire: [null, [-6,202], [60,192], [-54,182], null, null, null, null, null, [86,136], [165,126]],
      fall: [[-50,205],[-62,155],[-101,93],[-65,75],[-79,65],[-98,48],[-105,41],[-69,97],[-37,129],[17,145],[17,170],[24,190]]
    },
    vents: {
      fire: [[-35,127],[-5,116],[-33,106],[41.5,104.4],[-41,111],[-36,90,0,1],[-30,70,0,1],[-19,19,0,1],[-46,92],[-28,109],[17,104],[-43,87]],
      drive: [[-30,112],[-35,111],[-29,97],[-41,112],[-54,102],[-64,86],[-47,84],[-48,59],[-28,78,0,1],[-16,98,0,1],[-20,63,0,1],[0,63,0,1]]
    },
    mask: (r, g, b) => Math.min((r-g-19)/47,(b-g+9)/14,(r-b-8)/26),
    tint: [0.22,0.49,1.09],
    normal: {
      kick: sheet('kick', [[0,1],[4,2],[6,3],[8,5],[14,3],[17,6],[20,1]]),
      sweep: sequence([[0,'low',3],[2,'low',9],[5,'low',10],[7,'low',11],[8,'contact',4],
        [13,'low',11],[14,'low',10],[17,'low',12],[21,'low',3],[27,'low',4]])
    },
    charge: sequence([[0,'guard',2],[6,'fire',1,4],[14,'guard',4],[22,'fire',1,4],[30,'fire',5,10]]),
    specials: {
      // The release turns the seat toward the rival over the same planted shoes.
      hon_sn: sequence([[0,'fire',1,4],[4,'guard',2],[9,'fire',3],[13,'fire',2],[15,'fire',4],[24,'fire',2],[26,'fire',9,6],[32,'guard',6],[38,'fire',1,4]]),
      // The reaching hand descends with the raised shoe. Touchdown advances
      // Big Shoe to tick 41, where the braced sole takes the weight.
      hon_ss: sequence([[0,'drive',1],[3,'drive',2],[5,'drive',3],[7,'drive',4],[10,'drive',5],[12,'drive',6],
        [18,'drive',7],[23,'drive',6],[25,'drive',8],[36,'drive',3,45],[46,'drive',2,16],[51,'drive',1,6]]),
      hon_sd: sheet('drive', [[0,1],[3,9],[6,10],[12,11],[23,12],[30,11],[37,10],[42,12],[56,9],[62,3],[67,1]]),
      hon_sb: sequence([[0,'fire',1],[3,'fire',5],[6,'fire',6,9,4],[8,'fire',7,21,16],[10,'fire',8,36,18],[15,'fire',7,21,16],[19,'fire',6,7,4],[23,'drive',9],[27,'drive',3],[31,'drive',1]]),
      hon_sx: sequence([[0,'fire',5,10],[7,'fire',9,6],[14,'fire',10],[21,'fire',11],[29,'fire',10],[37,'fire',12,6],[45,'fire',9,6],[55,'fire',5,10],[64,'fire',1,4]])
    }
  });
})();
