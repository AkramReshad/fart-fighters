'use strict';

const EXPRESSIONS = {
  guard: { lid: -4, cheek: 4, tilt: -9, brow: -1, gaze: 5 },
  brace: { lid: -2, cheek: 2, tilt: -14, brow: 1, gaze: 3 },
  effort: { lid: -4, cheek: 3, tilt: -17, brow: 0, gaze: 5 },
  hit: { lid: -10, cheek: 8, tilt: 5, brow: -8, gaze: 1 },
  daze: { lid: -5, cheek: 3, tilt: 4, brow: -4, gaze: -3 },
  shout: { lid: -6, cheek: 6, tilt: -17, brow: -2, gaze: 5 },
  smirk: { lid: -4, cheek: 3, tilt: -6, brow: -4, gaze: 2 },
  laugh: { lid: -2, cheek: 1, tilt: -7, brow: -2, gaze: 3 }
};

const SKULL_BOUNDARY = {
  profile: [[-43, -9], [1, -44], [62, -23], [4, 33]],
  frontal: [[-46, -12], [-17, -44], [49, -12], [0, 33]]
};

const WHISKER = {
  near: {
    controls: [[66, 0], [53, -10], [35, -9], [21, 2], [4, 15], [-15, 33], [-39, 36], [-51, 38], [-63, 34], [-77, 32]],
    returnPath: 'C -62 41 -48 44 -36 43 C -11 42 7 25 27 11 C 41 1 56 2 66 7 Q 72 5 66 0 Z',
    glint: 'M 62 2 C 49 -5 35 -5 22 5 C 4 18 -15 37 -37 39 Q -49 40 -60 36 Q -53 40 -41 40 C -16 40 4 24 24 9 Q 40 -2 60 4 Z'
  },
  far: {
    controls: [[88, -11], [100, -19], [117, -20], [125, -10], [137, 4], [125, 22], [115, 30], [108, 36], [105, 41], [106, 44]],
    returnPath: 'C 99 41 103 34 110 28 C 121 17 128 5 121 -5 C 115 -13 103 -13 91 -4 Z',
    glint: 'M 96 -13 C 107 -18 118 -18 124 -9 C 132 2 125 15 117 24 C 125 11 129 2 123 -7 Q 117 -17 96 -13 Z'
  }
};

function rotateAround([x, y], degrees, [pivotX, pivotY]) {
  const angle = degrees * Math.PI / 180;
  const dx = x - pivotX;
  const dy = y - pivotY;
  return [pivotX + dx * Math.cos(angle) - dy * Math.sin(angle),
    pivotY + dx * Math.sin(angle) + dy * Math.cos(angle)];
}

function antlers({ palette: c, path: p }, includeFar = true) {
  return `
    ${includeFar ? `
    ${p('M 3 -43 Q -7 -53 -10 -67 Q -12 -78 -23 -88 Q -30 -95 -29 -103 Q -27 -107 -24 -102 Q -20 -94 -9 -88 Q 1 -83 2 -70 Q 4 -66 10 -63 Q 12 -72 8 -79 Q 6 -83 9 -84 Q 16 -84 20 -75 Q 23 -68 20 -59 Q 25 -51 29 -43 Z', c.gold, 4.4)}
    ${p('M 8 -45 Q -2 -58 -4 -69 Q -8 -80 -18 -86 Q -10 -84 -6 -80 Q 1 -73 4 -65 Q 9 -56 15 -51 Z M 16 -66 Q 18 -74 13 -80 Q 20 -77 18 -68 Z', c.goldShadow)}
    ${p('M -22 -96 Q -19 -92 -10 -87 Q -2 -82 0 -75 Q -4 -81 -12 -85 Q -18 -88 -22 -96 Z M 10 -81 Q 15 -79 16 -75 L 15 -71 Z', c.goldLight)}
    ` : ''}
    ${p('M -21 -40 Q -34 -49 -41 -62 Q -48 -76 -61 -76 Q -82 -73 -95 -88 Q -102 -98 -100 -106 Q -98 -111 -95 -106 Q -89 -87 -76 -87 Q -65 -86 -59 -90 Q -65 -98 -74 -104 Q -82 -111 -83 -118 Q -82 -124 -77 -120 Q -73 -113 -62 -107 Q -50 -101 -45 -88 Q -34 -85 -27 -73 Q -24 -79 -27 -88 Q -29 -94 -25 -95 Q -17 -93 -14 -83 Q -11 -75 -15 -64 Q -9 -54 0 -49 L -1 -38 Z', c.gold, 5)}
    ${p('M -24 -42 Q -36 -53 -45 -69 Q -51 -79 -61 -80 Q -81 -76 -93 -90 Q -96 -94 -97 -102 Q -91 -89 -79 -85 Q -67 -81 -59 -85 Q -48 -84 -41 -75 Q -30 -59 -19 -51 L -10 -48 Z', c.goldShadow)}
    ${p('M -39 -79 Q -31 -74 -24 -67 Q -20 -65 -15 -58 Q -20 -60 -25 -62 Q -36 -74 -39 -79 Z M -61 -104 Q -51 -100 -47 -89 Q -52 -96 -58 -99 Q -69 -105 -73 -112 Z M -92 -93 Q -84 -83 -73 -84 Q -65 -83 -62 -86 Q -75 -85 -84 -88 Z M -25 -90 Q -17 -86 -17 -78 L -19 -71 Q -19 -84 -25 -90 Z', c.goldLight)}
    ${p('M -41 -70 Q -37 -65 -36 -61 M -56 -84 Q -52 -84 -49 -81', 'none', 2.1, c.goldDark)}
  `;
}

function pearlAntlers({ palette: c, path: p }, includeFar = true) {
  return `
    ${includeFar ? `
      ${p('M 7 -41 Q -8 -54 -9 -68 Q -10 -80 -24 -93 Q -35 -105 -31 -119 Q -28 -125 -25 -120 Q -22 -106 -15 -100 Q -6 -91 -1 -79 Q 7 -88 3 -99 Q 2 -104 6 -104 Q 15 -97 14 -88 Q 14 -79 9 -71 Q 15 -57 25 -51 L 24 -42 Z', c.gold, 4.1)}
      ${p('M 11 -46 Q -2 -59 -4 -71 Q -8 -85 -22 -98 Q -28 -107 -28 -117 Q -24 -105 -17 -98 Q -4 -87 1 -73 Q 5 -63 17 -51 Z', c.goldShadow)}
      ${p('M -26 -117 Q -24 -106 -14 -96 Q -25 -102 -26 -117 Z M 7 -99 Q 14 -91 8 -81 Q 10 -92 7 -99 Z', c.goldLight)}
    ` : ''}
    ${p('M -21 -39 Q -43 -48 -61 -64 Q -76 -76 -79 -90 Q -82 -104 -74 -114 Q -70 -118 -67 -113 Q -67 -99 -59 -90 Q -54 -84 -46 -81 Q -52 -94 -48 -106 Q -46 -112 -42 -107 Q -39 -93 -34 -89 Q -31 -84 -25 -81 Q -23 -88 -27 -95 Q -29 -100 -25 -100 Q -17 -97 -13 -86 Q -10 -79 -14 -71 Q -7 -58 3 -50 L 1 -40 Z', c.gold, 5)}
    ${p('M -23 -43 Q -48 -54 -64 -72 Q -77 -86 -75 -105 Q -71 -88 -62 -79 Q -53 -69 -44 -68 Q -41 -65 -32 -59 Q -18 -50 -9 -49 L -5 -44 Z M -44 -103 Q -40 -86 -30 -81 Q -20 -73 -17 -63 Q -26 -73 -38 -79 Q -46 -90 -44 -103 Z', c.goldShadow)}
    ${p('M -73 -106 Q -74 -86 -54 -75 Q -65 -77 -70 -87 Q -75 -95 -73 -106 Z M -42 -101 Q -39 -91 -34 -87 L -28 -81 Q -40 -86 -42 -101 Z M -23 -95 Q -14 -88 -15 -78 Q -18 -87 -23 -95 Z', c.goldLight)}
    ${p('M -53 -66 Q -46 -62 -40 -58 M -31 -76 L -26 -73', 'none', 1.8, c.goldDark)}
  `;
}

function alternateMane({ palette: c, path: p, variant }, sway) {
  const strands = variant === 'B' ? [
    'M 30 -37 Q 17 -55 -6 -59 Q -33 -79 -61 -65 Q -46 -65 -37 -55 Q -72 -72 -103 -48 Q -85 -55 -72 -44 Q -114 -51 -137 -16 Q -121 -26 -108 -20 Q -135 -10 -147 26 Q -134 10 -119 12 Q -132 26 -132 44 Q -117 28 -93 29 Q -111 42 -113 60 Q -97 47 -76 47 Q -77 60 -93 68 Q -61 68 -43 47 Q -49 60 -47 74 Q -23 62 -12 50 Q 6 56 32 40 L 22 26 Q 57 1 30 -37 Z',
    'M -135 18 Q -118 -11 -92 -17 Q -69 -23 -57 -39 Q -56 -16 -70 -6 Q -96 3 -107 11 Q -121 9 -135 18 Z M -127 38 Q -113 18 -81 11 Q -61 5 -48 -12 Q -48 12 -78 24 Q -107 25 -127 38 Z M -106 51 Q -92 29 -64 27 Q -51 25 -34 7 Q -35 29 -55 36 Q -83 41 -106 51 Z M -86 64 Q -65 43 -45 40 Q -32 36 -25 29 Q -30 50 -48 51 Z M -43 67 Q -37 56 -24 43 Q -14 37 -3 35 Q -13 48 -20 54 Q -30 58 -43 67 Z',
    'M -109 -40 Q -86 -56 -66 -46 L -58 -40 Q -86 -47 -109 -40 Z M -91 -19 Q -82 -28 -60 -35 Q -63 -28 -78 -23 Z M -108 12 Q -91 -2 -69 -9 L -77 -3 Q -99 7 -108 12 Z M -83 36 Q -71 29 -57 27 Q -69 35 -83 36 Z M -50 54 Q -40 46 -32 44 Q -40 51 -50 54 Z'
  ] : [
    'M 33 -33 Q 32 -55 4 -68 Q 3 -59 -5 -53 Q -25 -77 -61 -79 Q -47 -70 -43 -59 Q -63 -76 -86 -74 Q -112 -72 -122 -50 Q -106 -63 -89 -52 Q -113 -50 -133 -34 Q -144 -23 -157 -32 Q -153 -9 -130 -11 Q -153 1 -151 22 Q -161 27 -166 40 Q -156 31 -143 35 Q -135 37 -132 45 Q -129 53 -139 59 Q -150 61 -151 54 Q -157 65 -144 68 Q -128 71 -121 55 Q -113 34 -96 33 Q -111 45 -108 60 Q -96 47 -81 50 Q -94 59 -98 77 Q -86 66 -75 66 Q -57 65 -51 53 Q -55 66 -45 70 Q -35 63 -29 55 Q -20 61 -4 52 Q 18 48 39 31 Q 46 7 55 -13 Z',
    'M -151 -25 Q -139 -16 -124 -28 Q -104 -46 -83 -38 Q -104 -33 -111 -24 Q -133 -7 -151 -25 Z M -147 20 Q -134 6 -124 6 Q -111 5 -100 -8 Q -90 -22 -70 -26 Q -78 -19 -85 -5 Q -95 15 -114 16 Q -132 18 -142 28 Z M -142 61 Q -123 58 -125 47 Q -125 35 -115 28 Q -105 21 -92 17 Q -107 29 -112 51 Q -121 65 -142 61 Z M -101 54 Q -92 34 -71 32 Q -60 29 -48 18 Q -49 32 -65 43 Q -82 48 -101 54 Z M -86 68 Q -68 53 -59 48 Q -45 43 -38 30 Q -35 42 -53 55 Q -66 67 -86 68 Z M -44 66 Q -29 53 -24 40 L -12 34 Q -16 48 -27 54 Z',
    'M -111 -56 Q -95 -71 -77 -65 Q -66 -61 -58 -52 Q -80 -65 -95 -59 Z M -123 -19 Q -108 -35 -91 -36 Q -100 -31 -106 -25 Z M -129 5 Q -116 -2 -106 -13 Q -102 -18 -94 -19 Q -108 0 -121 6 Z M -146 32 Q -133 26 -128 37 Q -126 45 -130 48 Q -131 34 -146 32 Z M -92 44 Q -79 34 -68 33 Q -79 40 -84 45 Z M -70 58 Q -57 55 -48 46 Q -52 55 -70 58 Z'
  ];
  return `<g transform="rotate(${sway} -20 -8)">
    ${p(strands[0], c.mane, 5.5)}
    ${p(strands[1], c.maneShadow)}
    ${p(strands[2], c.maneLight)}
    ${p('M -117 -16 Q -103 -22 -98 -26 M -106 20 Q -94 16 -91 11 M -68 43 Q -59 39 -55 34', 'none', 1.8, c.maneDark)}
  </g>`;
}

function mane({ palette: c, path: p }, sway) {
  return `<g transform="rotate(${sway} -20 -8)">
    ${p('M 19 -42 Q 18 -60 4 -68 Q 6 -55 -8 -51 Q -13 -65 -30 -63 Q -49 -60 -65 -71 Q -63 -65 -56 -59 Q -94 -79 -123 -49 Q -101 -58 -90 -50 Q -107 -46 -121 -34 Q -143 -17 -156 -40 Q -159 -23 -139 -13 Q -124 -5 -109 -14 Q -119 -3 -135 -3 Q -153 -2 -155 18 Q -148 7 -136 12 Q -112 24 -92 10 Q -99 25 -116 30 Q -95 34 -81 24 Q -77 38 -98 51 Q -72 51 -57 34 Q -64 47 -73 57 Q -54 56 -40 46 Q -31 46 -26 46 Q -22 56 -27 65 Q -7 58 2 44 Q 23 48 36 33 L 26 19 Q 41 6 43 -10 Q 47 -37 19 -42 Z', c.ivoryLight, 5.5)}
    ${p('M -148 -33 Q -138 -16 -117 -26 Q -86 -44 -62 -34 Q -78 -33 -96 -21 Q -118 -6 -137 -15 Q -147 -21 -148 -33 Z M -150 13 Q -141 4 -132 8 Q -120 13 -108 7 Q -88 -5 -76 -15 Q -73 -7 -85 3 Q -107 25 -135 11 Q -144 7 -150 13 Z M -109 29 Q -97 25 -89 12 Q -76 5 -58 -5 Q -68 9 -73 16 Q -88 32 -109 29 Z M -91 49 Q -75 39 -73 23 Q -62 18 -53 14 Q -55 28 -60 36 Q -75 50 -91 49 Z M -66 54 Q -54 43 -51 34 Q -44 29 -38 28 Q -36 40 -40 44 Q -50 51 -66 54 Z M -25 61 Q -25 50 -35 42 Q -26 30 -12 31 Q -15 43 2 40 Q -8 54 -25 61 Z', c.ivoryShadow)}
    ${p('M -118 -48 Q -92 -68 -64 -52 Q -51 -44 -44 -33 Q -62 -50 -79 -51 Q -103 -57 -118 -48 Z M -138 -15 Q -125 -10 -105 -21 Q -85 -32 -72 -31 Q -87 -29 -101 -18 Q -122 -6 -138 -15 Z M -133 8 Q -122 7 -107 -5 Q -93 -16 -82 -17 Q -93 -10 -103 1 Q -115 11 -128 10 Z M -96 26 Q -86 19 -80 9 Q -74 5 -67 3 Q -76 16 -84 22 Z M -72 39 Q -65 31 -63 24 L -57 20 Q -61 32 -72 39 Z', c.ivory)}
    ${p('M -116 -37 Q -107 -44 -99 -45 M -105 -28 Q -88 -37 -77 -36 M -131 1 Q -122 -2 -116 -6 M -93 20 Q -83 12 -82 8 M -70 38 Q -62 28 -60 22', 'none', 2.1, c.ivoryDark)}
  </g>`;
}

function ears({ palette: c, path: p }) {
  return `
    ${p('M 21 -28 Q 28 -44 44 -47 L 51 -55 Q 54 -38 44 -28 L 31 -25 Z', c.skinShadow, 4)}
    ${p('M 36 -32 Q 40 -41 47 -45 Q 47 -37 42 -33 Z', c.red)}
    ${p('M -22 -20 Q -45 -22 -55 -36 L -69 -55 Q -59 -52 -51 -50 Q -33 -47 -23 -36 L -11 -27 Z', c.skin, 4)}
    ${p('M -61 -49 Q -39 -41 -28 -27 Q -40 -29 -48 -36 Z', c.redDark)}
    ${p('M -57 -44 Q -44 -41 -34 -31 Q -42 -32 -49 -38 Z', c.red)}
    ${p('M -62 -49 Q -49 -47 -40 -42 Q -51 -43 -62 -49 Z', c.skinGlint)}
    ${p('M -26 -16 Q -43 -24 -62 -20 Q -56 -15 -45 -14 Q -52 -11 -55 -7 Q -39 -7 -30 -10 Z', c.ivoryLight, 3.4)}
    ${p('M -55 -9 Q -43 -14 -39 -15 Q -51 -15 -58 -19 Q -40 -20 -32 -14 Z', c.ivoryShadow)}
  `;
}

function eye({ palette: c, path: p }, expression, far = false, transform) {
  const { lid, cheek, tilt, brow, gaze } = expression;
  const eyeTransform = transform ?? (far ? 'translate(47 -24) scale(.61 .73)' : 'translate(9 -22)');
  const irisHeight = Math.max(1.1, (cheek - lid) * 0.37);
  const irisY = (cheek + lid) / 2 + 1;
  return `<g transform="${eyeTransform} rotate(${tilt})">
    ${p(`M -16 1 Q -3 ${lid - 5} 13 ${lid} L 19 -2 Q 12 ${cheek + 4} 2 ${cheek + 3} Q -9 ${cheek + 2} -16 1 Z`, c.goldLight, 2.6)}
    <ellipse cx="${gaze}" cy="${irisY}" rx="5.7" ry="${irisHeight}" fill="${c.gold}"/>
    <ellipse cx="${gaze + 0.7}" cy="${irisY - 0.4}" rx="2.65" ry="${irisHeight * 0.94}" fill="${c.pupil}"/>
    <ellipse cx="${gaze - 0.9}" cy="${irisY - .85}" rx="1.3" ry="1.2" fill="${c.ivoryLight}"/>
    ${p(`M -19 1 Q -4 ${lid - 7} 12 ${lid - 1} Q 16 ${lid} 20 -2 Q 13 ${lid + 2} 7 ${lid + 1} Q -6 ${lid - 2} -19 1 Z`, c.ink)}
    <g transform="translate(0 ${brow + lid * .5})">
      ${far
        ? p('M -13 -3 Q -9 -10 -4 -16 Q -3 -11 -3 -9 Q 2 -13 4 -21 Q 9 -16 8 -11 Q 13 -15 13 -20 Q 19 -15 16 -9 Q 23 -13 23 -17 Q 26 -12 21 -7 Q 17 -2 11 -1 Z', c.ivoryLight, 2.8)
        : p('M -23 -6 Q -17 -7 -12 -6 Q -14 -9 -21 -13 Q -13 -12 -6 -10 Q -7 -16 -12 -20 Q -4 -17 2 -12 Q 1 -17 -1 -20 Q 8 -16 13 -10 Q 14 -12 14 -15 Q 19 -11 21 -4 Q 22 0 17 1 Q 14 1 9 -2 Q 3 -4 -7 -3 Q -18 -2 -23 -6 Z', c.ivoryLight, 2.8)}
      ${p(far ? 'M -9 -3 Q 6 -6 7 -12 Q 11 -8 10 -5 Q 16 -5 19 -10 Q 17 -4 11 -2 Z' : 'M -21 -6 Q -13 -5 -8 -9 Q -2 -7 2 -6 Q 8 -6 13 -4 Q 18 -1 20 -4 Q 20 1 17 0 Q 11 -1 9 -2 Q 2 -5 -9 -3 Q -15 -3 -21 -6 Z', c.ivoryShadow)}
    </g>
  </g>`;
}

function headPlate({ palette: c, path: p }) {
  const [rear, crown, brow, base] = SKULL_BOUNDARY.profile.map(point => point.join(' '));
  return `
    ${p(`M ${rear} L -38 -24 Q -36 -31 -29 -37 Q -17 -47 ${crown} L 14 -41 Q 18 -47 14 -54 Q 27 -52 33 -41 Q 45 -43 53 -37 L ${brow} Q 62 -10 56 -3 L 49 13 Q 31 29 ${base} Q -16 31 -30 20 L -40 8 Z`, c.skin, 5)}
    ${p('M -40 -13 L -31 -7 L -21 0 L -16 13 L -6 19 L 15 22 Q 18 27 25 27 Q 13 33 2 30 Q -22 29 -34 12 Q -38 5 -40 -13 Z M 36 -37 Q 47 -41 53 -35 L 60 -24 L 48 -24 Z', c.skinShadow)}
    ${p('M -39 -13 L -27 -7 L -23 8 Q -14 23 4 29 L -4 28 Q -24 24 -33 11 Z M 22 -44 Q 34 -39 42 -27 L 39 -19 Q 38 -33 22 -44 Z', c.skinDark)}
    ${p('M -30 -33 Q -14 -44 4 -41 L 14 -35 L 2 -37 Q -6 -38 -13 -33 L -24 -30 L -32 -17 Z M 21 -49 Q 30 -43 34 -34 L 31 -26 Q 28 -39 21 -49 Z', c.skinLight)}
    ${p('M -20 -34 Q -13 -39 -7 -39 L -12 -35 Z M -4 -40 Q 0 -42 7 -39 L 3 -37 Z M 23 -47 Q 29 -42 30 -36 L 26 -42 Z', c.skinGlint)}
    ${p('M -33 -15 L -27 -12 L -29 -7 Z M -30 -3 L -24 -1 L -26 4 Z M -24 -6 L -19 -3 L -20 1 Z M -24 8 L -18 8 L -18 12 Z M -16 4 L -11 5 L -13 9 Z', c.skinDark)}
  `;
}

function beard({ palette: c, path: p, variant }, sway) {
  const shape = variant === 'C'
    ? 'M 49 21 Q 67 28 62 43 Q 60 53 52 59 Q 53 53 49 49 Q 43 64 28 65 Q 38 57 36 47 Q 28 52 21 49 Q 32 44 34 37 Q 35 30 29 25 Z'
    : 'M 50 21 Q 64 30 59 43 Q 56 54 46 60 Q 48 55 47 49 Q 40 64 28 64 Q 34 59 35 51 Q 29 53 24 52 Q 34 46 33 39 Q 26 42 21 39 Q 31 35 32 25 Z';
  const [base, highlight, shadow] = [c.mane ?? c.ivoryLight, c.maneLight ?? c.ivory, c.maneShadow ?? c.ivoryShadow];
  return `<g transform="rotate(${sway * .55} 39 26)">
    ${p(shape, base, 4.1)}
    ${p('M 33 28 Q 36 38 30 48 Q 40 45 40 37 Q 44 44 36 58 Q 45 53 49 42 Q 52 45 49 52 Q 57 43 55 36 Q 51 29 44 27 Z', shadow)}
    ${p('M 48 29 Q 54 34 54 39 Q 51 36 48 36 L 45 33 Z', highlight)}
  </g>`;
}

function jaw(art, open, sway) {
  const { palette: c, path: p } = art;
  const drop = 30 * open;
  return `
    ${p(`M 3 5 Q 29 6 51 4 Q 68 2 82 4 Q 72 ${15 + drop * 0.7} 61 ${17 + drop} L 31 ${19 + drop * .55} Q 9 ${23 + drop * .2} 3 5 Z`, c.redDark, 3.6)}
    ${p(`M 18 12 Q 46 ${15 + drop * .2} 66 ${11 + drop * .8} Q 58 ${21 + drop * .85} 38 ${18 + drop * .55} Q 23 ${17 + drop * .55} 18 12 Z`, c.red)}
    ${p('M 55 2 L 65 1 Q 62 11 57 15 L 54 14 Q 57 8 55 2 Z', c.ivoryLight, 2)}
    <g transform="rotate(${open * 25} 9 9)">
      ${beard(art, sway)}
      ${p('M 2 6 Q 13 14 25 13 Q 47 12 72 7 Q 76 10 76 14 Q 71 23 58 26 L 27 28 Q 11 26 5 16 Z', c.ivory, 4.1)}
      ${p('M 7 11 Q 17 20 30 20 Q 60 20 74 12 Q 70 22 58 24 L 26 25 Q 14 22 7 13 Z', c.ivoryShadow)}
      ${p('M 15 16 Q 28 19 42 16 L 48 16 Q 35 23 24 21 Z', c.ivoryLight)}
      ${p('M 51 11 Q 54 6 57 4 L 57 12 Z M 65 9 L 69 3 L 70 9 Z', c.ivoryLight, 1.8)}
    </g>
  `;
}

function muzzle({ palette: c, path: p }, smirk) {
  const corner = smirk ? 3 : 8;
  return `
    ${p(`M -12 2 Q -3 -5 14 -7 Q 28 -18 43 -17 L 55 -21 L 68 -18 L 77 -20 L 88 -14 L 93 -8 L 89 1 L 80 7 Q 64 8 56 6 Q 38 13 19 12 Q 6 ${corner} -3 12 Z`, c.skin, 4.6)}
    ${p('M -9 2 Q 2 -5 18 -4 Q 31 -16 43 -15 L 55 -19 L 70 -16 L 76 -17 L 72 -13 L 55 -12 L 41 -10 Q 32 -6 23 0 L 3 6 Z', c.skinLight)}
    ${p('M 30 -5 Q 38 -11 44 -12 L 55 -16 L 66 -14 L 50 -11 L 43 -7 Z', c.skinGlint)}
    ${p('M 5 5 Q 18 7 35 2 L 54 -2 L 67 2 L 87 0 L 80 5 Q 66 7 56 4 Q 35 11 19 10 Z', c.skinShadow)}
    ${p('M 69 -16 L 77 -19 L 87 -14 L 92 -8 L 88 0 L 78 2 L 69 0 L 65 -7 Z', c.skinShadow, 2.2)}
    ${p('M 76 -16 L 86 -12 L 89 -8 L 81 -10 L 72 -12 Z', c.skinLight)}
    ${p('M 69 -8 Q 75 -13 80 -7 Q 77 -5 73 -5 Q 70 -5 69 -8 Z M 88 -8 Q 91 -10 92 -8 L 89 -3 Q 86 -4 88 -8 Z', c.ink)}
    ${p('M -7 4 Q -4 -1 4 -1 M 52 -9 L 55 -10 M 57 -5 L 60 -6 M 50 -4 L 52 -5', 'none', 2, c.skinDark)}
  `;
}

function whisker({ palette: c, path: p, variant }, sway, side) {
  const { controls, returnPath, glint } = WHISKER[side];
  const [start, ...curves] = controls;
  const curvePath = `M ${start.join(' ')} C ${curves.map(point => point.join(' ')).join(' ')}`;
  return `<g transform="rotate(${sway} ${start.join(' ')})">
    ${p(`${curvePath} ${returnPath}`, variant === 'B' ? c.gold : c.ivory, 3.45)}
    ${p(glint, variant === 'B' ? c.goldLight : c.ivoryLight)}
  </g>`;
}

function frontalFace(art, hornArt, facing, expression, open, maneSway, whiskerSway) {
  const { palette: c, path: p } = art;
  const [left, crown, right, base] = SKULL_BOUNDARY.frontal.map(point => point.join(' '));
  const narrow = 1 - Math.abs(facing) * .34;
  const cheek = side => {
    const turn = 14 * facing * side;
    return `<g transform="scale(${side} 1)">
      ${p('M 26 -27 Q 45 -48 65 -42 Q 56 -32 45 -23 L 41 -10 Z', c.skin, 4.1)}
      ${p('M 44 -33 Q 55 -39 59 -39 L 48 -29 L 43 -28 Z', c.red)}
      ${p('M 36 -11 Q 47 -18 63 -14 Q 59 -10 50 -8 Q 55 -5 58 0 Q 45 -1 36 -4 Z', c.ivoryLight, 3.4)}
      ${eye(art, { ...expression, gaze: 4 - turn * .38 }, false, `translate(${21 - turn} -18) scale(-.96 .92)`)}
    </g>`;
  };
  const maneBase = c.mane ?? c.ivoryLight;
  const maneShadow = c.maneShadow ?? c.ivoryShadow;
  const maneLight = c.maneLight ?? c.ivory;
  const horns = art.variant === 'C' ? pearlAntlers : antlers;
  return `
    <g transform="rotate(${maneSway * .48} 0 -12)">
      <g transform="translate(-7 1) scale(.86 .96)">${horns(hornArt, false)}</g>
      <g transform="translate(7 3) scale(-.86 .92)">${horns(hornArt, false)}</g>
      ${p('M 0 -49 Q -16 -68 -37 -62 L -34 -55 Q -57 -58 -77 -42 Q -64 -45 -62 -34 Q -85 -27 -97 -7 Q -84 -15 -72 -7 Q -80 3 -95 12 Q -82 18 -67 13 Q -70 24 -81 29 Q -64 32 -54 25 Q -59 43 -74 50 Q -53 51 -41 42 Q -40 54 -47 65 Q -23 63 -13 45 Q 1 55 18 47 Q 39 66 59 63 Q 49 57 49 45 Q 67 50 82 44 Q 67 35 65 26 Q 78 34 93 30 Q 81 25 79 12 Q 92 15 101 7 Q 83 6 77 -11 Q 89 -14 96 -22 Q 79 -22 70 -34 Q 76 -41 84 -44 Q 65 -54 44 -51 L 48 -59 Q 16 -65 0 -49 Z', maneBase, 5)}
      ${p('M -87 -6 Q -75 -22 -52 -30 Q -61 -19 -65 -10 Q -72 -12 -87 -6 Z M -86 12 Q -62 2 -53 -13 Q -59 8 -64 11 Q -73 16 -86 12 Z M -63 46 Q -47 33 -49 18 Q -35 27 -41 40 Q -51 47 -63 46 Z M -39 59 Q -32 51 -30 39 Q -22 39 -18 45 Q -29 59 -39 59 Z M 82 26 Q 67 21 67 7 Q 72 14 77 15 Z M 69 43 Q 53 42 47 35 L 50 26 Q 58 36 69 43 Z M 49 58 Q 31 55 22 44 L 35 34 Q 37 51 49 58 Z', maneShadow)}
      ${p('M -72 -42 Q -57 -53 -42 -50 Q -50 -46 -57 -43 Z M -73 -19 Q -62 -29 -50 -31 Q -59 -24 -66 -19 Z M -63 35 Q -55 29 -51 20 Q -49 27 -54 31 Z M 69 -45 L 76 -42 Q 60 -41 55 -36 L 53 -41 Q 61 -45 69 -45 Z M 69 4 Q 72 12 86 10 Q 78 15 72 12 Z', maneLight)}
    </g>
    ${p(`M ${left} L -40 -29 Q -33 -42 ${crown} L -7 -42 Q -7 -49 -1 -58 Q 4 -49 10 -44 L 19 -46 Q 37 -43 44 -29 L ${right} L 45 7 Q 35 25 15 30 L ${base} L -19 28 Q -38 24 -43 9 Z`, c.skin, 4.8)}
    ${p('M -43 -8 L -29 2 L -17 7 L -9 24 L -1 29 L -18 26 Q -36 23 -41 6 Z M 44 -12 L 40 6 L 25 24 L 7 29 Q 15 22 18 14 L 35 4 Z', c.skinShadow)}
    ${p('M -38 -29 Q -29 -43 -17 -40 L -10 -36 Q -22 -39 -36 -25 Z M -5 -42 Q -1 -49 -1 -53 Q 4 -42 13 -34 L 5 -26 L -1 -29 Z M 15 -42 Q 31 -44 38 -32 L 34 -28 Q 26 -38 15 -42 Z', c.skinLight)}
    ${cheek(-1)}
    ${cheek(1)}
    <g transform="translate(${facing * 31} 0) scale(${narrow} 1)">
      ${p(`M -34 13 Q -22 10 0 13 Q 23 10 34 13 Q 23 ${24 + 22 * open} 0 ${28 + 25 * open} Q -24 ${22 + 22 * open} -34 13 Z`, c.redDark, 3.5)}
      ${p(`M -18 ${19 + 12 * open} Q 0 ${17 + 18 * open} 18 ${19 + 12 * open} Q 9 ${30 + 19 * open} 0 ${28 + 19 * open} Q -11 ${27 + 19 * open} -18 ${19 + 12 * open} Z`, c.red)}
      <g transform="translate(0 ${open * 21})">
        <g transform="translate(-32 0) scale(.85 .9)">${beard(art, maneSway)}</g>
        ${p('M -29 17 Q -14 23 1 21 Q 17 21 30 16 Q 25 27 13 31 Q 0 34 -14 31 Q -28 27 -29 17 Z', c.ivory, 3.3)}
        ${p('M -25 23 Q 0 34 26 22 Q 17 32 0 32 Q -18 29 -25 23 Z', c.ivoryShadow)}
      </g>
      ${p('M -33 10 L -30 1 L -24 -4 Q -10 -5 -7 -10 L 0 -17 L 8 -9 Q 14 -4 24 -4 L 31 1 L 35 10 L 29 17 L 17 20 L 7 17 L -7 17 L -20 20 Z', c.skin, 4)}
      ${p('M -30 8 L -23 -2 L -7 -6 L 0 -11 L 7 -6 L 24 -2 L 31 7 L 22 5 L 5 8 L -7 8 L -19 5 Z', c.skinLight)}
      ${p('M -19 8 Q -16 3 -9 7 Q -7 12 -13 12 Z M 19 8 Q 14 4 10 8 Q 8 12 13 12 Z', c.ink)}
      ${p('M -29 15 Q -17 18 -8 13 L 9 13 Q 20 17 29 15 L 17 19 L 8 16 L -8 16 L -19 19 Z', c.skinShadow)}
      <g transform="translate(-68 15)">${whisker(art, whiskerSway * .78, 'far')}</g>
      <g transform="translate(68 15) scale(-1 1)">${whisker(art, -whiskerSway, 'far')}</g>
    </g>`;
}

function renderHead(pose, art, geometry) {
  const [x, y] = pose.head;
  const facing = pose.headFacing ?? 1;
  const side = facing < 0 ? -1 : 1;
  const expression = EXPRESSIONS[pose.expression] ?? EXPRESSIONS.guard;
  const open = pose.jaw ?? 0;
  const sway = pose.mane ?? 0;
  const nearSway = pose.whisker ?? 0;
  const farSway = nearSway * .78;
  const angle = pose.headAngle ?? 0;
  const width = (0.65 + 0.35 * Math.abs(facing)) * (art.variant === 'B' ? 1.04 : .92);
  const height = art.variant === 'C' ? .85 : .92;
  const reach = art.variant === 'B' ? 1.08 : 1.17;
  const frontal = Math.abs(facing) < .4;
  const c = art.palette;
  const hornArt = art.variant === 'C'
    ? { ...art, palette: { ...c, gold: c.goldLight, goldLight: '#fff9e5' } } : art;
  const horns = art.variant === 'C' ? pearlAntlers : antlers;
  const branchedHorns = `<g transform="scale(1.02 ${art.variant === 'B' ? 1.15 : 1.09})">
    ${horns(hornArt)}
  </g>`;
  const flow = art.palette.mane ? alternateMane(art, sway) : mane(art, sway);
  const snout = `translate(-4 0) scale(${reach} 1)`;

  if (geometry) {
    const toScene = (u, v) => rotateAround([x + u, y + v * height], angle, [x, y]);
    const skull = frontal ? SKULL_BOUNDARY.frontal : SKULL_BOUNDARY.profile;
    const skullWidth = frontal ? 1 : side * width;
    const controlsInScene = (key, swing, scaleX, offsetX, offsetY) => {
      const { controls } = WHISKER[key];
      return controls.map(control => {
        const [u, v] = rotateAround(control, swing, controls[0]);
        return toScene(scaleX * u + offsetX, v + offsetY);
      });
    };
    const narrow = 1 - Math.abs(facing) * .34;
    const nose = facing * 31;
    geometry.head = {
      root: [x, y],
      skull: skull.map(([u, v]) => toScene(u * skullWidth, v)),
      snout: frontal ? [[0, -17], [0, -3], [0, 11]].map(([u, v]) => toScene(u * narrow + nose, v))
        : [[9, 4], [56, -7], [90, -6]].map(([u, v]) => toScene((u * reach - 4) * side * width, v)),
      whiskers: {
        near: frontal ? controlsInScene('far', -nearSway, -narrow, nose + 68 * narrow, 15)
          : controlsInScene('near', nearSway, reach * side * width, -4 * side * width, 0),
        far: frontal ? controlsInScene('far', farSway, narrow, nose - 68 * narrow, 15)
          : controlsInScene('far', farSway, reach * side * width, -4 * side * width, 0)
      }
    };
  }

  if (frontal) {
    return `<g transform="translate(${x} ${y}) rotate(${angle}) scale(1 ${height})">
      ${frontalFace(art, hornArt, facing, expression, open, sway, nearSway)}
    </g>`;
  }

  return `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${side * width} ${height})">
    <g transform="${snout}">${whisker(art, farSway, 'far')}</g>
    ${branchedHorns}
    ${flow}
    ${ears(art)}
    ${headPlate(art)}
    ${eye(art, expression, true)}
    <g transform="${snout}">
      ${jaw(art, open, sway)}
      ${muzzle(art, pose.expression === 'smirk' || pose.expression === 'laugh')}
    </g>
    ${eye(art, expression)}
    <g transform="${snout}">${whisker(art, nearSway, 'near')}</g>
  </g>`;
}

module.exports = { renderHead };
