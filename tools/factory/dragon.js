'use strict';

const { renderHead } = require('./dragon-head');
const { renderArm, renderLeg } = require('./dragon-limbs');

const width = 680;
const height = 560;

const riverJade = {
  ink: '#10202b',
  skinDark: '#0e3a40',
  skinShadow: '#12666a',
  skin: '#17948b',
  skinLight: '#43b7a4',
  skinGlint: '#91dac0',
  ivoryDark: '#86776b',
  ivoryShadow: '#b5a08c',
  ivory: '#ebce96',
  ivoryLight: '#fff0cc',
  goldDark: '#704034',
  goldShadow: '#a96729',
  gold: '#efad3e',
  goldLight: '#ffe099',
  fabricDark: '#111a30',
  fabricShadow: '#202a47',
  fabric: '#343e62',
  fabricLight: '#536284',
  redDark: '#5c2134',
  redShadow: '#a52f34',
  red: '#d54236',
  redLight: '#fa684a',
  pupil: '#111823',
};

const variants = {
  A: riverJade,
  B: {
    ...riverJade,
    ink: '#141525',
    skinDark: '#232f68',
    skinShadow: '#2943a0',
    skin: '#3e57c5',
    skinLight: '#6784e9',
    skinGlint: '#a1b4ff',
    ivoryDark: '#9f6c59',
    ivoryShadow: '#cf9c70',
    ivory: '#ebbd80',
    goldDark: '#703c32',
    goldShadow: '#aa641f',
    gold: '#f7b837',
    goldLight: '#ffe47b',
    fabricDark: '#451e2d',
    fabricShadow: '#852b36',
    fabric: '#bd3336',
    fabricLight: '#ee543c',
    redDark: '#461921',
    redShadow: '#922424',
    red: '#d43a2a',
    redLight: '#fd682e',
    maneDark: '#242330',
    maneShadow: '#353540',
    mane: '#454652',
    maneLight: '#6f7184',
  },
  C: {
    ...riverJade,
    ink: '#28182c',
    skinDark: '#762a39',
    skinShadow: '#ba423d',
    skin: '#f35d49',
    skinLight: '#ff8467',
    skinGlint: '#ffba91',
    ivoryDark: '#a45d55',
    ivoryShadow: '#ec9b77',
    ivory: '#ffc093',
    ivoryLight: '#ffe1b1',
    goldDark: '#61414a',
    goldShadow: '#a97867',
    gold: '#e5ad8d',
    goldLight: '#fff1d7',
    fabricDark: '#5d4f63',
    fabricShadow: '#998692',
    fabric: '#e6d7cb',
    fabricLight: '#fff2df',
    redDark: '#351d34',
    redShadow: '#56304f',
    red: '#753854',
    redLight: '#a3526b',
    maneDark: '#0e4f69',
    maneShadow: '#078bac',
    mane: '#19beda',
    maneLight: '#72e7ed',
  },
};

const add = ([x, y], [a, b]) => [x + a, y + b];
const subtract = ([x, y], [a, b]) => [x - a, y - b];
const scale = ([x, y], factor) => [x * factor, y * factor];
const interpolate = (a, b, t) => add(a, scale(subtract(b, a), t));
const perpendicular = ([x, y]) => [-y, x];
const unit = ([x, y]) => scale([x, y], 1 / (Math.hypot(x, y) || 1));
const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(value, maximum));
const point = ([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`;

function createArt(palette, variant) {
  function path(d, fill, strokeWidth = 0, stroke = palette.ink) {
    const border = strokeWidth > 0
      ? ` stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"`
      : '';
    return `<path d="${d}" fill="${fill}"${border}/>`;
  }
  return { path, palette, variant };
}

// Each painted shape can attach to the same anatomical landmarks without
// stretching the shoulder, abdomen and pelvis as a single rigid cutout.
function mappedPath(path, map) {
  return (d, fill, weight, stroke) => path(d.replace(/(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g,
    (_, x, y) => point(map(Number(x), Number(y)))), fill, weight, stroke);
}

function torsoPaths(pose, art) {
  const { chest, waist, hip, neck } = pose;
  const baseWidth = art.variant === 'B' ? 1.29 : art.variant === 'C' ? 0.91 : 1;
  const widthRatio = baseWidth * (1 - 0.16 * Math.max(0, pose.yaw || 0));
  const axis = unit(subtract(chest, hip));
  const across = perpendicular(axis);
  return mappedPath(art.path, (x, y) => {
    const center = y < 0 ? interpolate(chest, neck, -y / 51)
      : y < 71 ? interpolate(chest, waist, y / 71)
        : interpolate(waist, hip, (y - 71) / 47);
    const neckBlend = clamp((y + 63) / 43, 0, 1);
    return add(center, scale(across, x * (1 - neckBlend + neckBlend * widthRatio)));
  });
}

function drawTorso(pose, art) {
  const { palette: p, variant } = art;
  const shape = torsoPaths(pose, art);
  const rear = clamp(((pose.yaw ?? 0) - 0.25) / 0.53, 0, 1);
  const throat = mappedPath(shape, (x, y) => {
    // The segmented chest moves across the volume and around the side of the rib cage as he turns.
    const breadth = variant === 'B' && y > -14 && y < 34 ? 1.13 : 1;
    return [x * breadth * (1 - rear * 0.96) - rear * (33 + y * 0.045), y];
  });

  const skin = shape(`M -25 -58
    C -37 -58 -34 -45 -31 -33 C -30 -22 -39 -16 -50 -11
    C -66 -6 -69 8 -61 21 C -57 30 -53 31 -47 43
    C -41 56 -42 66 -32 83 C -26 92 -29 105 -31 113
    C -10 124 23 120 40 108 C 37 99 34 88 39 74
    C 47 52 55 34 61 19 C 67 5 58 -10 42 -15
    C 29 -18 27 -31 31 -47 C 34 -58 14 -63 -25 -58 Z`, p.skin, 5.6);

  const form = [
    shape(`M -31 -55 C -21 -53 -15 -45 -20 -28 C -24 -14 -38 -9 -47 3
      C -57 14 -47 32 -37 44 C -31 52 -39 61 -31 74
      L -15 98 L -23 114 L -31 112 C -29 100 -26 94 -32 83
      C -42 66 -41 56 -47 43 C -53 31 -57 30 -61 21
      C -69 8 -66 -6 -50 -11 C -39 -16 -30 -22 -31 -33
      C -34 -45 -37 -52 -31 -55 Z`, p.skinDark),
    shape(`M -18 -54 C -12 -41 -25 -21 -36 -13 C -17 -23 -9 -37 -9 -51
      Z M -53 -2 C -61 6 -58 16 -49 20 C -53 12 -47 4 -41 -2 C -46 -1 -51 -2 -53 -2 Z`, p.skinLight),
    shape(`M -40 3 C -33 -5 -19 -5 -11 0 C -8 6 2 7 7 10
      C -1 26 -21 34 -40 26 C -44 20 -43 9 -40 3 Z`, p.skinLight),
    shape(`M -44 21 C -27 34 -13 28 -1 16 C -8 35 -25 39 -38 34
      L -38 44 C -31 52 -32 62 -23 67 L -19 80 C -31 74 -37 60 -39 50
      C -44 40 -48 31 -44 21 Z`, p.skinShadow),
    shape(`M 34 -16 C 40 -8 59 -2 58 11 C 56 21 52 25 45 29
      L 44 40 C 53 34 54 24 61 19 C 64 11 65 1 57 -6 C 51 -12 42 -11 34 -16 Z`, p.skinLight),
    shape(`M 49 24 C 43 37 43 49 36 57 L 28 79 C 26 87 26 100 31 111
      L 40 108 C 37 99 34 88 39 74 C 48 49 54 34 61 19 C 56 23 52 24 49 24 Z`, p.skinDark),
    shape('M -42 -4 C -32 -11 -19 -13 -12 -10 C -23 -9 -29 -5 -33 -2 Z', p.skinGlint),
    shape('M 46 1 C 53 4 55 8 54 12 L 49 11 C 50 8 48 4 46 1 Z', p.skinGlint),
  ];

  const plates = [
    throat(`M -10 -57 C -18 -46 -12 -29 -19 -14 C -23 -6 -29 6 -25 18
      C -21 29 -12 33 -7 44 C -4 53 -5 62 -4 71 C -3 79 -4 89 0 99
      L 28 101 C 34 87 29 80 34 67 C 39 54 34 45 41 33
      C 50 19 47 6 43 -5 C 37 -18 23 -23 23 -35 C 22 -46 31 -54 24 -61 Z`, p.ivory, 3.3, p.skinDark),
    throat(`M -10 -54 C -11 -34 -8 -23 -14 -9 C -20 6 -18 16 -12 27
      C -9 34 -2 38 1 50 C 3 62 1 77 6 91 L 6 99 L 0 99
      C -4 89 -3 79 -4 71 C -5 62 -4 53 -7 44 C -12 33 -21 29 -25 18
      C -29 6 -23 -6 -19 -14 C -12 -29 -16 -48 -10 -54 Z`, p.ivoryDark),
    throat(`M -11 -44 Q 3 -32 24 -40 C 23 -35 24 -31 27 -26
      Q 1 -23 -14 -37 Z M -16 -21 Q 2 -8 34 -19 L 39 -12 Q 3 1 -19 -15 Z`, p.ivoryShadow),
    throat(`M -24 0 C -7 12 12 6 42 -4 L 46 8 C 28 10 15 16 1 16
      C -10 15 -19 11 -27 8 Z M -22 23 C -3 32 26 30 44 24 L 40 34
      C 23 37 6 39 -12 37 Z`, p.ivoryShadow),
    throat(`M -5 50 C 7 54 25 52 37 46 L 37 55 Q 20 62 -4 59 Z
      M -3 72 Q 14 78 32 70 L 30 79 Q 15 84 -3 82 Z`, p.ivoryShadow),
    throat('M -13 -31 Q 2 -19 25 -25 Q 5 -15 -13 -26 Z M -17 -8 Q 0 2 34 -10 Q 16 3 -17 -2 Z', p.ivoryLight),
    throat(`M -17 15 C 0 24 20 19 38 15 C 27 20 14 26 1 27
      C -6 26 -13 21 -17 15 Z M -3 39 Q 12 45 27 40 Q 18 48 0 46 Z
      M 1 62 Q 12 65 23 62 Q 15 68 1 66 Z M 4 84 Q 14 87 23 84 Q 16 90 4 89 Z`, p.ivoryLight),
    throat(`M -13 -39 Q 3 -25 24 -34 M -17 -16 Q 4 -3 35 -16
      M -25 7 C -8 20 13 15 44 5 M -21 28 C 3 40 24 35 42 30
      M -5 53 Q 13 60 36 51 M -4 75 Q 10 82 31 75`, 'none', 1.55, p.goldDark),
    throat('M 13 37 Q 13 46 17 54 M 17 58 Q 14 65 15 75 M 15 80 L 18 92', 'none', 1.35, p.ivoryDark),
  ];

  const scales = [
    shape(`M -51 0 Q -46 1 -42 -3 Q -43 4 -49 6 Z M -53 9 Q -47 10 -44 7 Q -46 14 -52 15 Z
      M -44 -8 Q -39 -6 -34 -10 Q -35 -4 -42 -3 Z M -41 37 Q -36 41 -32 40 Q -35 47 -40 44 Z
      M -33 45 Q -27 48 -24 45 Q -25 52 -31 52 Z M -33 57 Q -28 61 -25 59 Q -26 65 -32 65 Z
      M -29 72 Q -24 76 -20 73 Q -21 80 -26 80 Z M 51 2 Q 55 6 55 11 L 50 7 Z`, p.skinShadow),
    shape(`M -50 2 L -44 0 L -48 4 Z M -40 -6 L -35 -8 L -39 -4 Z
      M -38 42 L -34 43 L -38 45 Z M -31 48 L -26 49 L -30 51 Z`, p.skinLight),
  ];

  const back = [
    shape(`M -17 -31 C -27 -18 -40 -7 -54 0 C -57 8 -56 19 -42 26
      C -28 24 -19 13 -11 3 C -8 14 -12 26 -20 35 L -13 51 C -10 33 3 27 5 7
      C 9 18 22 24 36 23 C 48 21 51 14 51 4 C 38 -3 25 -6 15 -20
      C 17 -9 23 0 32 7 C 15 7 6 -9 0 -18 C -6 -4 -18 4 -29 6
      C -23 -4 -18 -17 -17 -31 Z`, p.skinLight),
    shape(`M -53 13 C -46 23 -35 24 -23 17 C -27 27 -41 34 -49 28
      L -45 43 C -34 50 -26 71 -25 98 C -16 83 -20 65 -23 54
      C -18 56 -10 55 -9 49 C -8 39 -2 30 3 24 C 7 30 10 47 18 55
      C 20 62 20 72 17 82 Q 15 91 19 101 L 28 97 C 23 87 29 78 28 70
      C 25 61 24 58 32 53 L 35 39 C 47 34 56 22 58 14 C 50 23 40 23 32 22
      C 20 21 9 14 5 4 C 3 16 -6 26 -11 33 C -13 22 -11 13 -10 4
      C -22 16 -39 30 -53 13 Z`, p.skinShadow),
    shape(`M -1 -36 Q 1 -29 7 -27 L 3 -21 L -4 -25 Z M -2 -17 Q 0 -12 7 -10
      L 3 -3 L -5 -7 Z M -1 1 Q 0 5 7 9 L 2 17 L -6 12 Z M -1 20 Q 1 25 6 29
      L 3 37 L -5 31 Z M 0 40 Q 1 46 6 49 L 2 56 L -5 50 Z
      M 1 59 Q 3 65 7 68 L 3 76 L -4 70 Z`, p.skinDark),
    shape('M -2 -27 L 3 -26 L 1 -23 Z M -4 -8 L 3 -5 L -1 -4 Z M -4 11 L 3 13 L 1 15 Z M -3 30 L 3 34 L 0 34 Z', p.skinGlint),
  ];

  const spine = mappedPath(shape, (x, y) => [x + (1 - rear) * 36, y]);
  const ridge = [spine(`M 2 -38 Q 6 -33 10 -32 L 8 -24 L 2 -28 Z
    M 2 -21 Q 7 -18 12 -17 L 9 -9 L 1 -12 Z M 1 -5 Q 5 -1 12 1 L 7 10 L 0 5 Z
    M 0 13 Q 4 18 9 19 L 6 28 L -1 23 Z M -1 31 Q 2 36 7 38 L 6 45 L -2 42 Z
    M -2 46 Q 1 51 5 54 L 3 62 L -3 57 Z M -2 64 Q 1 69 4 70 L 3 76 L -3 74 Z`, p.skinDark),
  spine('M 3 -29 L 8 -28 L 7 -26 Z M 3 -13 L 8 -12 L 6 -11 Z M 2 5 L 7 6 L 6 8 Z M 0 23 L 5 24 L 4 26 Z', p.skinLight)];
  const chest = [
    shape(`M -36 -4 C -29 -16 -17 -17 -9 -14 Q -4 -3 5 1
      C 16 2 24 -10 34 -11 Q 42 -3 44 9 C 45 20 39 29 25 33
      Q 10 36 1 26 C -7 42 -29 37 -40 28 C -44 15 -43 6 -36 -4 Z`, p.ivory, 3.45, p.skinDark),
    shape(`M -40 12 C -33 25 -24 23 -10 21 L 1 18 C 9 26 24 25 41 16
      C 39 27 34 29 25 33 Q 10 35 1 26 C -6 40 -29 39 -40 28 Q -43 19 -40 12 Z`, p.ivoryDark),
    shape(`M -37 4 Q -29 -10 -18 -10 L -10 -6 C -22 -7 -23 4 -29 11 L -37 14 Z
      M 7 5 C 20 5 22 -6 32 -7 Q 39 -4 40 6 Q 26 14 7 9 Z`, p.ivoryLight),
    shape('M -23 29 Q -11 30 -2 22 M 2 21 Q 15 29 27 26', 'none', 1.75, p.goldDark),
  ];
  const ventral = rear < 0.9 ? plates.join('') : '';
  const rearForm = rear > 0.67 ? `<g opacity="${Math.min(1, (rear - 0.67) / 0.22)}">${back.join('')}</g>` : '';
  const dorsal = rear > 0.38 && rear < 0.82 ? `<g opacity="${clamp((rear - 0.38) * 6, 0, 1)}">${ridge.join('')}</g>` : '';
  const broadChest = variant === 'B' && rear < 0.65 ? `<g opacity="${clamp(1 - rear * 2, 0, 1)}">${chest.join('')}</g>` : '';
  return skin + form.join('') + ventral + rearForm + dorsal + broadChest + scales.join('');
}

function drawSeat(pose, art) {
  const { palette: p } = art;
  const shape = torsoPaths(pose, art);
  const rear = clamp(((pose.yaw ?? 0) - 0.4) * 2, 0, 1);
  return [
    shape(`M -33 82 C -46 89 -51 100 -56 112 C -64 126 -50 145 -36 147
      L -11 151 C 2 151 9 144 14 139 C 28 153 45 148 53 139
      C 65 126 56 112 50 101 C 43 87 37 86 28 82 Z`, p.fabric, 5.6),
    shape(`M -53 112 C -45 123 -27 134 -17 131 L 2 126 C 12 127 14 131 16 133
      C 25 136 37 122 48 121 C 52 120 58 123 58 127 C 57 141 36 155 14 139
      C 6 147 1 152 -11 151 L -36 147 C -51 144 -64 127 -53 112 Z`, p.fabricDark),
    shape(`M -46 104 C -39 98 -33 97 -24 95 L -1 109 L -26 105 L -49 114 Z
      M 17 111 C 28 104 42 111 48 118 L 35 116 L 20 123 Z`, p.fabricLight),
    shape('M -43 124 L -28 129 L -9 124 L -21 136 L -35 134 Z M 19 130 L 33 129 L 48 124 L 45 132 L 30 137 Z', p.fabricShadow),
    rear ? `<g opacity="${rear}">${shape(`M 1 92 C 10 108 8 124 19 139 Q 20 143 19 144
      C 8 137 3 130 0 117 Q -4 102 1 92 Z M 34 103 Q 53 116 54 127 Q 47 116 32 111 Z`, p.fabricLight)}
      ${shape('M -2 101 Q 0 126 13 142', 'none', 2.5, p.fabricDark)}</g>` : '',
  ].join('');
}

function drawLoadedSeat(pose, art) {
  const tension = pose.seatTension ?? 0;
  if (tension <= 0) return '';
  const { palette: p } = art;
  const shape = torsoPaths(pose, art);
  const folds = [
    shape(`M 27 104 C 39 100 48 109 53 119 C 48 115 40 112 36 113
      L 43 121 Q 31 118 26 115 Z`, p.fabricLight),
    shape(`M 26 112 C 37 110 49 113 54 124 Q 44 118 36 118 L 29 124
      C 34 122 47 124 53 132 Q 40 127 31 132 L 22 128 Q 25 123 30 120 Z`, p.fabricDark),
    shape(`M 49 135 Q 41 139 29 136 Q 23 142 15 144 C 29 147 42 142 49 135 Z`, p.fabricShadow),
    shape('M 30 110 C 42 109 49 114 54 122', 'none', 1.85, p.fabricDark),
  ];
  return `<g opacity="${tension}">${folds.join('')}</g>`;
}

function fabricPanel(art, points, wide) {
  const { palette: p, variant } = art;
  const [start, elbow, end] = points;
  const side = perpendicular(unit(subtract(end, start)));
  const edge = (center, x) => add(center, scale(side, x));
  const panel = mappedPath(art.path, (x, y) => {
    const center = y < 50 ? interpolate(start, elbow, y / 50) : interpolate(elbow, end, (y - 50) / 50);
    return edge(center, x * wide);
  });
  const embroidery = variant === 'C' ? p.goldLight : p.gold;
  return [
    panel('M -7 0 C -6 27 -15 62 -20 92 Q -4 89 13 100 C 19 55 14 17 7 1 Z', p.red, 4.25),
    panel('M 5 3 C 13 24 15 65 13 99 L 3 95 C 9 70 8 28 5 3 Z', p.redDark),
    panel('M -5 6 C -3 27 -9 55 -13 76 L -7 73 C -5 61 -2 42 0 25 L -2 10 Z', p.redLight),
    panel(`M -18 84 Q -8 79 4 84 Q 9 87 15 91 L 14 96 Q 4 87 -19 90 Z
      M -12 79 C -12 71 -4 68 2 72 C 6 74 6 82 0 81 C -5 80 -4 77 -2 76
      C -5 74 -9 77 -9 80 Z M 4 83 C 6 77 13 77 15 82 L 15 88 C 11 84 9 83 4 86 Z`, embroidery),
    panel('M -19 91 Q -4 88 13 99', 'none', 1, p.redDark),
  ].join('');
}

function drawArmorBelt(pose, art) {
  const { palette: p } = art;
  const shape = torsoPaths(pose, art);
  const rear = clamp(((pose.yaw ?? 0) - 0.15) / 0.85, 0, 1);
  const buckleX = 21 - rear * 73;
  const coin = mappedPath(shape, (x, y) => [x * (1 - rear * 0.63) + buckleX, y]);
  const panel = mappedPath(shape, (x, y) => [x + buckleX, y]);
  const lamella = (offset, side) => mappedPath(shape, (x, y) => [offset + x * side, y + side * 4]);
  const hipGuards = [lamella(-8, -1), lamella(15, 1)].map(guard => [
    guard(`M -9 95 C 11 96 33 95 52 100 L 67 126 L 56 148
      Q 28 148 7 160 C 3 136 -15 116 -9 95 Z`, p.gold, 4.6),
    guard(`M -6 98 Q 30 99 48 103 L 61 125 L 52 141
      Q 27 141 11 152 C 5 132 -11 113 -6 98 Z`, p.red, 2, p.goldDark),
    guard(`M -5 100 C 6 109 28 119 52 107 Q 50 112 49 118 Q 12 120 -5 108 Z`, p.redLight),
    guard('M 11 142 Q 31 129 55 131 L 52 141 Q 28 140 11 152 Z', p.redShadow),
    guard('M 9 154 Q 31 143 54 144 L 60 136 L 56 148 Q 29 148 8 159 Z', p.goldShadow),
  ].join('')).join('');
  const apron = [
    panel(`M -21 102 C -28 136 -28 174 -22 207 L -2 221 L 19 208
      C 24 173 25 141 18 105 Z`, p.gold, 4.5),
    panel(`M -15 106 C -20 136 -22 171 -17 201 L -2 212 L 13 203
      C 17 172 20 133 13 108 Z`, p.red, 1.9, p.goldDark),
    panel(`M -10 110 Q -5 144 -11 173 C -9 153 3 139 1 119
      L 9 110 L 9 129 Q 1 152 0 166 L 5 183 L 13 179 L 12 202
      L -3 211 L -17 200 Q -21 178 -19 157 Q -17 139 -17 108 Z`, p.redShadow),
    panel(`M -10 187 C -20 175 -6 168 1 174 C 5 177 4 185 -1 184
      C 1 180 -5 178 -8 182 C -12 190 0 189 1 195 C 2 202 -4 204 -9 198
      C -2 199 -3 195 -7 194 C -11 194 -12 190 -10 187 Z
      M 2 193 C 5 185 14 187 14 194 L 11 201 L 7 201 C 11 196 9 193 6 195 Q 5 199 2 193 Z`, p.gold),
  ].join('');
  const buckle = [
    coin(`M -20 86 C -24 84 -23 76 -17 73 C -13 70 -8 73 -4 68 C 1 62 12 67 13 74
      C 22 74 27 82 23 90 C 30 93 25 105 20 107 C 18 108 15 105 13 113
      C 8 120 -3 120 -7 113 C -13 108 -20 113 -23 104 Q -28 93 -20 86 Z`, p.gold, 4.4),
    coin(`M -15 88 C -21 84 -18 78 -13 79 Q -8 79 -5 74 C 0 70 9 73 9 80
      C 17 77 22 84 18 89 Q 25 99 16 102 Q 11 102 10 109 Q 1 117 -6 109
      Q -8 104 -15 105 C -21 104 -24 95 -15 88 Z`, p.goldShadow, 1.8, p.goldDark),
    coin(`M -12 90 C -16 87 -13 81 -8 82 Q -3 83 -2 77 Q 6 73 9 82
      C 17 82 19 88 15 91 C 20 98 14 101 9 99 Q 7 109 0 109 Q -7 107 -7 100
      C -15 103 -20 96 -12 90 Z`, p.gold, 1.6, p.goldDark),
    coin('M -10 84 Q -4 87 -2 80 Q 4 80 5 82 Q 2 90 -7 89 Q -12 89 -10 84 Z', p.goldLight),
  ].join('');
  const band = [
    shape(`M -42 81 Q -20 82 0 82 Q 25 82 41 78 L 45 84 L 44 104
      Q 6 116 -45 104 L -46 86 Z`, p.gold, 5.4),
    shape('M -45 87 Q 4 92 44 84 L 44 99 Q 4 110 -45 100 Z', p.redDark, 1.9, p.goldDark),
    shape('M -43 89 Q 3 94 43 86 L 43 91 Q 4 101 -43 93 Z', p.red),
  ].join('');
  const front = rear < 0.72 ? `${hipGuards}${apron}${band}${buckle}` : `${hipGuards}${band}`;
  return { front, behind: rear >= 0.72 ? apron + buckle : '' };
}

function drawSash(pose, art) {
  if (art.variant === 'B') return drawArmorBelt(pose, art);
  const { palette: p } = art;
  const shape = torsoPaths(pose, art);
  const rear = clamp(((pose.yaw ?? 0) - 0.14) / 0.86, 0, 1);
  const knotX = 23 - 68 * rear;
  const hips = unit(subtract(pose.hip, pose.waist));
  const lateral = perpendicular(scale(hips, -1));
  const anchor = add(interpolate(pose.waist, pose.hip, 0.47), scale(lateral, knotX));
  const sway = pose.sashSway ?? pose.mane ?? 0;
  const flutter = clamp(sway * 1.4, -26, 26);
  const panel1Mid = add(anchor, add(scale(hips, 57), scale(lateral, -18 + flutter * 0.4)));
  const panel1End = add(anchor, add(scale(hips, 121), scale(lateral, -24 + flutter)));
  const panel2Mid = add(anchor, add(scale(hips, 38), scale(lateral, 13 + flutter * 0.7)));
  const panel2End = add(anchor, add(scale(hips, 80), scale(lateral, 26 + flutter * 1.35)));
  const knot = mappedPath(shape, (x, y) => [x * (1 - rear * 0.4) + knotX, y]);
  const band = [
    shape(`M -37 82 C -29 77 -22 84 -7 84 C 6 84 29 76 40 83
      C 44 87 35 96 41 105 C 27 116 -18 113 -39 106 C -45 100 -36 97 -40 91 Z`, p.red, 4.8),
    shape(`M -38 85 Q -12 95 17 87 C 25 83 32 83 39 85 L 36 91
      C 18 91 -1 98 -24 94 Q -34 92 -38 91 Z`, p.redLight),
    shape(`M -38 94 C -23 102 0 98 17 97 C 29 96 35 91 38 94 L 38 100
      C 20 106 -21 107 -40 102 Z M -35 105 C -13 110 20 109 38 103
      C 32 111 -14 115 -35 106 Z`, p.redDark),
  ].join('');
  const ends = [
    fabricPanel(art, [anchor, panel2Mid, panel2End], 0.69),
    fabricPanel(art, [anchor, panel1Mid, panel1End], 1.0),
    knot(`M -12 86 Q -7 78 5 82 L 14 88 L 12 98
      C 15 104 5 110 -1 106 L -9 99 Z`, p.red, 3.8),
    knot(`M -11 88 C -2 89 3 93 8 101 L 2 107 L -1 106 L -9 99 Z`, p.redShadow),
    knot('M -7 85 Q 0 82 8 89 L 7 94 Q 0 89 -7 85 Z', p.redLight),
  ].join('');
  return rear < 0.71 ? { front: band + ends, behind: '' } : { front: band, behind: ends };
}

function tailCurve(nodes) {
  return (t, lateral = 0) => {
    const k = clamp(t, 0, 1) * (nodes.length - 1);
    const index = Math.min(nodes.length - 2, Math.floor(k));
    const s = k - index;
    const a = nodes[Math.max(0, index - 1)];
    const b = nodes[index];
    const c = nodes[index + 1];
    const d = nodes[Math.min(nodes.length - 1, index + 2)];
    const tangentStart = scale(subtract(c, a), 0.5);
    const tangentEnd = scale(subtract(d, b), 0.5);
    const ss = s * s;
    const sss = ss * s;
    const center = add(add(scale(b, 2 * sss - 3 * ss + 1), scale(tangentStart, sss - 2 * ss + s)),
      add(scale(c, -2 * sss + 3 * ss), scale(tangentEnd, sss - ss)));
    const tangent = add(add(scale(b, 6 * ss - 6 * s), scale(tangentStart, 3 * ss - 4 * s + 1)),
      add(scale(c, -6 * ss + 6 * s), scale(tangentEnd, 3 * ss - 2 * s)));
    const radius = 2.6 + 23.4 * (1 - t) ** 1.26;
    const normal = perpendicular(unit(tangent));
    return add(center, scale(normal, lateral * radius));
  };
}

function drawTail(pose, art, geometry) {
  const { path, palette: p, variant } = art;
  const nodes = pose.tail;
  const curve = tailCurve(nodes);
  const samples = Array.from({ length: 51 }, (_, n) => n / 50);
  if (geometry) geometry.tail = { root: nodes[0], centerline: samples.map(t => curve(t)), tip: nodes.at(-1) };
  const roll = Math.cos(clamp(pose.yaw ?? 0, 0, 1) * Math.PI);
  const side = Math.sign(roll);
  const belly = Math.max(0.025, Math.abs(roll));
  const radial = value => value <= 0 ? side * (-1 + (value + 1) * belly) : side * value;
  const ribbon = (a, b) => `M ${samples.map(t => point(curve(t, a))).join(' L ')}
    L ${samples.slice().reverse().map(t => point(curve(t, b))).join(' L ')} Z`;
  const spot = (t, value) => point(curve(t, radial(value)));
  const embellishments = [];
  for (let t = 0.08; t < 0.88; t += 0.085) {
    if (belly > 0.19) {
      embellishments.push(path(`M ${spot(t, -0.985)} Q ${spot(t + 0.018, -0.69)} ${spot(t + 0.001, -0.38)}`,
        'none', belly * 1.65, p.ivoryDark));
    }
    const d = t + 0.015 * Math.sin(t * 31);
    embellishments.push(path(`M ${spot(d, 0.37)} Q ${spot(d + 0.022, 0.48)} ${spot(d + 0.035, 0.88)}
      Q ${spot(d + 0.036, 0.55)} ${spot(d + 0.062, 0.52)} Q ${spot(d + 0.034, 0.17)} ${spot(d, 0.37)} Z`, p.skinShadow));
    embellishments.push(path(`M ${spot(d + 0.014, 0.50)} L ${spot(d + 0.044, 0.69)}
      Q ${spot(d + 0.027, 0.37)} ${spot(d + 0.014, 0.50)} Z`, p.skinLight));
  }

  if (variant === 'C') {
    for (const t of [0.16, 0.41, 0.59]) {
      embellishments.push(path(`M ${spot(t, 0.1)} Q ${spot(t + 0.03, 0.62)} ${spot(t + 0.056, 0.4)}
        Q ${spot(t + 0.075, 0.2)} ${spot(t + 0.061, -0.06)} Q ${spot(t + 0.049, -0.16)} ${spot(t + 0.045, 0.11)}
        Q ${spot(t + 0.043, 0.31)} ${spot(t + 0.03, 0.23)} Q ${spot(t + 0.023, 0.09)} ${spot(t + 0.032, 0.07)}
        Q ${spot(t + 0.019, -0.19)} ${spot(t, 0.1)} Z`, p.ivory));
    }
  }

  const end = nodes[nodes.length - 1];
  const along = unit(subtract(end, nodes[nodes.length - 2]));
  const cross = perpendicular(along);
  const away = unit(subtract(end, pose.head));
  const distance = Math.hypot(...subtract(end, pose.head));
  const curlsTowardHead = Math.max(0, -along[0] * away[0] - along[1] * away[1]);
  const flex = clamp((238 - distance) / 100, 0, 1) * curlsTowardHead;
  const tuft = mappedPath(path, (x, y) => {
    const tip = Math.max(0, x);
    const fan = add(scale(along, x - 0.23 * flex * tip), scale(cross, y));
    return add(end, add(fan, scale(away, 0.48 * flex * tip)));
  });
  const plume = [
    tuft(`M -20 4 C -14 -9 -10 -21 1 -26 C 15 -37 42 -37 54 -24
      C 41 -28 33 -24 24 -20 C 40 -23 58 -17 66 -6 C 50 -11 36 -5 29 1
      C 42 0 49 7 54 17 C 37 11 30 14 22 16 C 7 21 -3 16 -20 4 Z`, p.ivoryLight, 4.8),
    tuft(`M -17 4 C -3 -7 0 -8 9 -9 C 18 -9 27 -18 39 -16 C 29 -13 25 -7 22 -3
      C 34 -9 45 -10 55 -9 C 41 -6 37 -2 29 1 C 45 2 49 8 52 15
      C 40 10 29 14 21 16 C 7 21 -6 15 -17 4 Z`, p.ivoryShadow),
    tuft(`M -9 7 C 4 6 13 -2 17 -10 Q 5 -6 2 -6 C 8 -18 23 -21 38 -19
      C 21 -17 21 -5 13 2 C 21 0 26 -4 35 -4 C 29 -1 25 4 20 9
      Q 29 8 35 11 Q 21 16 9 15 C 3 13 -3 11 -9 7 Z`, p.ivory),
    tuft('M -3 -13 C 4 -23 15 -27 31 -27 C 20 -24 12 -19 7 -15 Z M 24 3 Q 32 -2 44 -2 Q 36 0 32 4 Z', p.ivoryLight),
    tuft('M -12 4 C -3 4 7 1 12 -4 M 14 10 C 23 8 27 9 32 10', 'none', 1.55, p.ivoryDark),
  ].join('');
  const crest = [
    tuft(`M -26 4 C -21 -7 -15 -19 -12 -39 C -4 -62 13 -71 38 -71
      C 22 -63 18 -55 20 -47 C 41 -60 59 -57 75 -47 C 60 -48 50 -37 43 -25
      C 51 -30 63 -31 71 -24 Q 59 -21 51 -8 C 45 2 35 4 29 9
      C 20 16 8 15 -10 8 Z`, p.skin, 5.2),
    tuft(`M -22 3 C -16 -8 -10 -20 -9 -36 C -2 -56 15 -62 27 -63
      C 10 -50 8 -34 7 -20 C 15 -36 37 -51 59 -50 C 45 -46 26 -27 21 -15
      C 35 -24 54 -27 61 -25 C 40 -16 40 -1 25 7 C 13 15 0 11 -22 3 Z`,
    p.skinShadow),
    tuft(`M -12 -11 C -5 -23 -5 -53 17 -61 C 6 -51 2 -32 6 -29
      C 16 -48 36 -58 53 -52 C 31 -49 18 -32 12 -22 C 27 -34 35 -39 45 -38
      C 30 -28 27 -14 16 -11 C 29 -14 41 -21 54 -21 C 43 -16 39 -10 30 -5
      C 18 2 5 6 -12 -11 Z`, p.skinLight),
    tuft('M -21 4 C -1 7 7 -5 21 -17 C 11 0 6 7 -7 11 Q -15 9 -21 4 Z', p.ivory),
    tuft('M -10 -3 C 3 -8 10 -19 19 -24 M 19 0 Q 25 -7 35 -8', 'none', 1.75, p.ink),
  ].join('');
  const fin = [
    tuft(`M -23 5 C -8 -9 -3 -17 -4 -30 C -6 -50 11 -75 44 -77
      C 26 -64 23 -47 30 -35 C 46 -52 72 -44 81 -29 C 60 -39 48 -21 40 -10
      C 48 -14 60 -11 65 -5 C 53 -3 50 11 38 16 C 22 24 1 15 -23 5 Z`, p.mane, 4.9),
    tuft(`M -18 6 C 3 -1 4 -14 2 -28 C 2 -52 19 -64 29 -68 C 22 -54 19 -37 28 -28
      C 12 -31 13 -12 11 -8 C 19 -21 31 -23 37 -24 C 45 -25 54 -38 70 -34
      C 59 -32 52 -24 43 -12 C 50 -13 59 -12 65 -5 C 53 -3 50 11 38 16 C 24 22 4 17 -18 6 Z`, p.maneShadow),
    tuft(`M 7 -29 C 8 -44 17 -57 28 -63 C 18 -52 17 -39 18 -32 L 14 -19 Z
      M 11 3 C 23 -4 20 -20 43 -22 C 34 -17 33 -8 28 -1 C 36 -4 42 -8 52 -6
      C 40 -1 41 8 26 12 Q 19 13 11 3 Z M -17 5 C -5 0 -1 -6 6 -11 C 5 -4 -1 6 -7 9 Z`, p.maneLight),
    tuft(`M -21 4 C -8 2 -1 -3 4 -12 C 13 -26 16 -32 24 -35 C 18 -23 15 -6 5 4
      Q -8 14 -21 4 Z`, p.ivory),
    tuft('M -6 11 C 8 10 19 4 22 -6 M 26 12 Q 37 12 41 4', 'none', 1.65, p.maneDark),
  ].join('');

  const bellyBands = `${path(ribbon(radial(-1), radial(-0.43)), p.ivory, 1.4 * belly, p.skinDark)}
    ${path(ribbon(radial(-1), radial(-0.82)), p.ivoryShadow)}
    ${path(ribbon(radial(-0.52), radial(-0.41)), p.ivoryLight)}`;
  const edge = [path(ribbon(0.74, 1), p.skinShadow), path(ribbon(0.67, 0.74), p.skinLight)];
  return path(ribbon(-1, 1), p.skin, 5.2) + bellyBands + edge.join('') + embellishments.join('')
    + { A: plume, B: crest, C: fin }[variant];
}

function drawSmear(pose, art) {
  if (!pose.smear?.limb) return '';
  const { limb, intensity = 1 } = pose.smear;
  const { wrist, elbow, ankle, knee } = pose[limb] ?? {};
  const end = wrist ?? ankle;
  const joint = elbow ?? knee;
  if (!end || !joint || intensity <= 0) return '';
  const axis = unit(subtract(end, joint));
  const across = scale(perpendicular(axis), axis[0] >= 0 ? -1 : 1);
  const lane = (forward, aside) => point(add(end, add(scale(axis, forward), scale(across, aside))));
  const width = wrist ? 27 : 38;
  const weight = clamp(intensity, 0.15, 1);
  const shade = wrist ? art.palette.skinLight : art.palette.fabricLight;
  return art.path(`M ${lane(-94, width + 6)} Q ${lane(-45, width + 10 * weight)} ${lane(2, width - 2)}
    Q ${lane(-44, width - 4)} ${lane(-94, width + 6)} Z`, shade)
    + art.path(`M ${lane(-68, width + 17)} Q ${lane(-39, width + 19)} ${lane(-15, width + 11)}
    Q ${lane(-41, width + 12)} ${lane(-68, width + 17)} Z`, art.palette.ivoryLight);
}

function renderDragon(pose, design, context = {}) {
  const choice = context.concept?.variantId ?? design?.variant ?? 'A';
  const variant = { 'concept-1': 'A', 'concept-2': 'B', 'concept-3': 'C' }[choice] ?? choice.toUpperCase();
  if (!Object.hasOwn(variants, variant)) throw new Error(`Unknown Long concept variant ${choice}`);
  const art = createArt({ ...variants[variant], ...design?.palette }, variant);
  const geometry = context.geometry;
  const arms = ['far', 'near'].sort((a, b) => (pose[`${a}Arm`]?.depth ?? 0) - (pose[`${b}Arm`]?.depth ?? 0));
  const legs = ['far', 'near'].sort((a, b) => (pose[`${a}Leg`]?.depth ?? 0) - (pose[`${b}Leg`]?.depth ?? 0));
  const sash = drawSash(pose, art);
  const body = [
    drawTail(pose, art, geometry),
    sash.behind,
    drawSmear(pose, art),
    renderLeg(pose, legs[0], art, geometry),
    renderArm(pose, arms[0], art, geometry),
    drawTorso(pose, art),
    drawSeat(pose, art),
    renderLeg(pose, legs[1], art, geometry),
    drawLoadedSeat(pose, art),
    sash.front,
    renderHead(pose, art, geometry),
    renderArm(pose, arms[1], art, geometry),
  ];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body.join('')}</svg>`;
}

module.exports = { renderDragon };
