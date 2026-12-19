// Rex's cel layers use the same joints and local coordinates as the combat rig.
(function () {
  const atlas = new Image();
  atlas.src = 'rex.webp';
  const ink = '#301322';
  // Source rectangles in the original 1254-unit model sheet.
  const parts = {
    grin: [24, 8, 405, 330], shout: [435, 9, 398, 340], hurt: [844, 9, 400, 335],
    torso: [44, 378, 356, 383], glove: [493, 405, 262, 346],
    shoe: [815, 440, 406, 298], buckle: [984, 928, 203, 173]
  };
  function cel(c, name, x, y, w, h) {
    const [u, v, width, height] = parts[name], k = atlas.naturalWidth / 1254;
    c.drawImage(atlas, u * k, v * k, width * k, height * k, x, y, w, h);
  }
  const paths = new Map();
  function shape(c, color, path, outline = 0) {
    let p = path;
    if (typeof path === 'string') {
      if (!paths.has(path)) paths.set(path, new Path2D(path));
      p = paths.get(path);
    }
    c.fillStyle = color;
    c.fill(p);
    if (outline) {
      c.strokeStyle = ink;
      c.lineWidth = outline;
      c.stroke(p);
    }
  }
  function bone(c, a, b) {
    c.translate(a.x, a.y);
    c.rotate(Math.atan2(a.x - b.x, b.y - a.y));
  }
  function arm(c, shoulder, elbow, hand, side) {
    c.save();
    bone(c, shoulder, elbow);
    c.scale(1, Math.hypot(shoulder.x - elbow.x, shoulder.y - elbow.y) / 34);
    shape(c, '#da6732', 'M-9 35 Q-18 19 -15 4 C-12 -15 11 -16 14 2 Q17 15 10 32 Q7 43 -9 35Z', 1.5);
    shape(c, '#ffab55', 'M-13 12 Q-17 -6 -2 -10 Q12 -10 13 9 L8 5 Q10 24 -3 30 L-8 19 L-4 10Z');
    shape(c, '#ffe094', 'M-12 5 Q-9 -8 2 -8 L-3 -4 L-5 -1Z');
    shape(c, '#98352b', 'M-11 19 L-5 27 L1 31 L-6 31Z');
    c.restore();
    c.save();
    bone(c, elbow, hand);
    shape(c, '#cc552c', 'M-10 3 C-12 -11 8 -12 10 1 Q13 7 7 31 H-6Z', 1.4);
    shape(c, '#ffad57', 'M-8 0 Q0 -11 8 0 L4 5 L9 3 Q11 10 5 25 L-3 23Z');
    shape(c, '#ffda81', 'M3 5 L7 0 L5 18Z');
    c.translate(0, Math.hypot(hand.x - elbow.x, hand.y - elbow.y));
    c.rotate(Math.PI);
    // Mirror around the cuff before the entire fighter turns.
    c.scale(-side, 1);
    cel(c, 'glove', -14, -20, 34, 44);
    c.restore();
  }
  function leg(c, hip, knee, ankle, toe, grounded, floor) {
    c.save();
    bone(c, hip, knee);
    shape(c, '#271932', 'M-17 -6 L15 -7 L20 12 L18 21 L21 35 Q20 55 1 55 L-16 49 L-20 27Z', 1.6);
    shape(c, '#523461', 'M-16 -4 L13 -3 L18 10 L8 25 L16 19 L-3 44 L-14 35 L-8 21 L-17 29Z');
    shape(c, '#74517c', 'M-12 0 L6 1 L-15 24Z M4 24 L14 8 L13 14Z');
    shape(c, '#ffdfb4', 'M-15 -4 L-11 -4 L-14 17 L-13 30 L-11 41 L-15 38 L-18 27Z');
    c.restore();
    c.save();
    bone(c, knee, ankle);
    shape(c, '#26182e', 'M-16 -5 L17 -4 L16 10 L20 21 L13 36 L11 42 H-10 L-12 34 L-17 28 L-14 18 L-19 8Z', 1.5);
    shape(c, '#543768', 'M-15 -7 L16 -5 L5 6 L12 4 L-10 26 L6 19 L-7 32 L-15 28 L-11 17 L-17 5Z');
    shape(c, '#ffdcac', 'M-16 -4 L-12 -5 L-14 5 L-9 17 L-12 26 L-6 32 L-11 31 L-15 26 L-13 17 L-18 6Z');
    shape(c, '#422b53', 'M-10 33 L12 33 L10 41 H-9Z', 1);
    c.restore();
    c.save();
    c.translate(ankle.x, ankle.y);
    const pitch = Math.atan2(toe.y - ankle.y, toe.x - ankle.x);
    const planted = grounded && floor - ankle.y < 28 && Math.abs(pitch) < 1.3;
    if (planted) c.translate(0, floor - ankle.y - 13);
    else c.rotate(pitch);
    cel(c, 'shoe', -13, -17, 42, 30);
    c.restore();
  }
  function scarf(c, t) {
    for (const side of [-1, 1]) {
      const lift = side * 8 + Math.sin(t / 8 + side) * 6;
      c.save();
      c.translate(-15, -7);
      c.rotate(side * 0.34);
      shape(c, '#f56112', new Path2D(`M0 0 Q-19 ${lift - 9} -38 ${lift - 6} Q-62 ${lift} -73 ${lift - 8} Q-57 ${lift + 16} -31 ${lift + 7} Q-15 ${lift} 0 7Z`), 1.4);
      shape(c, '#ffac23', new Path2D(`M-6 0 Q-25 ${lift - 9} -43 ${lift - 4} L-28 ${lift - 3}Z`));
      c.restore();
    }
  }
  function draw(c, j, { pose, tick = 0, grounded, noRibbon }, floor) {
    c.save();
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    const angle = Math.atan2(j.sh.x - j.hip.x, j.hip.y - j.sh.y);
    const offset = (at, x) => ({ x: at.x + x * Math.cos(angle), y: at.y + x * Math.sin(angle) });
    c.save();
    c.translate(j.sh.x, j.sh.y);
    c.rotate(angle * 0.32);
    if (!noRibbon) scarf(c, tick);
    c.restore();
    leg(c, offset(j.hip, -8), j.bk, j.ba, j.bt, grounded, floor);
    leg(c, offset(j.hip, 8), j.fk, j.fa, j.ft, grounded, floor);
    c.save();
    c.translate(j.hip.x, j.hip.y);
    c.rotate(angle);
    shape(c, '#30203f', 'M-19 -8 L19 -8 Q23 0 22 10 Q14 13 2 22 L-20 11Z');
    shape(c, '#543768', 'M-20 0 L18 2 L-6 9 L1 18 L-19 8Z');
    c.restore();
    function poseArm(side, elbow, hand) {
      const shift = side * 18;
      // Preserve punch reach as the elbow approaches full extension.
      const reach = Math.hypot(hand.x - j.sh.x, hand.y - j.sh.y);
      const travel = shift * Math.max(0, Math.min(1, (65 - reach) / 12));
      arm(c, offset(j.sh, shift), offset(elbow, (shift + travel) / 2), offset(hand, travel), side);
    }
    poseArm(1, j.fe, j.fh);
    c.save();
    c.translate(j.sh.x, j.sh.y);
    c.rotate(angle);
    // The waist sits to the right of the chest in the three-quarter drawing.
    // Center it on the pelvis and extend the abdomen beneath the belt.
    const drawTorso = (lift) => cel(c, 'torso', -38, -14 - lift, 67, 86);
    drawTorso(0);
    if (pose.flex !== undefined) {
      const phase = pose.flex % 72;
      for (const [x, width, start] of [[-28, 32, 2], [4, 21, 15]]) {
        const t = phase - (phase >= 30 ? 30 : start);
        if (t < 0 || t > 12) continue;
        const lift = 4 * Math.sin(t * Math.PI / 12);
        c.save();
        c.beginPath();
        c.ellipse(x + width / 2, 18, width / 2, 15, 0, 0, Math.PI * 2);
        c.clip();
        drawTorso(lift);
        c.restore();
      }
    }
    c.restore();
    c.save();
    c.translate(j.hip.x, j.hip.y);
    c.rotate(angle);
    shape(c, '#2a1920', 'M-19 -11 Q-3 -8 19 -11 Q22 -5 22 4 Q1 9 -22 4 Q-22 -6 -19 -11Z', 1.4);
    shape(c, '#573339', 'M-18 -10 L-13 -9 L-14 4 L-21 3Z');
    shape(c, '#9f6242', 'M-18 -10 L-1 -9 L-2 -8 L-20 -9Z');
    shape(c, '#ffbf39', 'M-10 -4 a1.5 1.5 0 1 0 3 0 a1.5 1.5 0 1 0 -3 0');
    // Mask the original strap above the slanted gold rim.
    c.beginPath();
    c.moveTo(-4, -8);
    c.lineTo(-2, -10);
    c.lineTo(16, -11.6);
    c.lineTo(18, -10);
    c.lineTo(18, 5);
    c.lineTo(-4, 7);
    c.closePath();
    c.clip();
    cel(c, 'buckle', -4, -12, 22, 19);
    c.restore();
    const leaning = Math.abs(angle) > 0.78;
    if (leaning) poseArm(-1, j.be, j.bh);
    c.save();
    c.translate(j.hd.x, j.hd.y);
    c.rotate(j.headAng);
    const face = pose.expr === 'h' ? 'hurt' : pose.expr === 's' ? 'shout' : 'grin';
    cel(c, face, -43, -34, 63, 51);
    if (face === 'grin' && tick % 173 < 5) {
      shape(c, '#ee8c42', 'M-1 -6 L6 -4 L10 -1 L6 -1 L0 -3Z');
      shape(c, ink, 'M-1 -5 L8 -2 L5 -2Z');
    }
    c.restore();
    if (!leaning) poseArm(-1, j.be, j.bh);
    c.restore();
  }
  window.FF.rex = { draw, get ready() { return atlas.complete && atlas.naturalWidth > 0; } };
})();
