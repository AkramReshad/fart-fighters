'use strict';

const pair = (x, y) => `${+x.toFixed(2)} ${+y.toFixed(2)}`;
const clamp = (value) => Math.min(1, Math.max(0, value));
const mix = (a, b, t) => a + (b - a) * t;

function bone(start, end, fallback = [0, 1]) {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const length = Math.hypot(dx, dy);
  const [x, y] = length ? [dx / length, dy / length] : fallback;
  return {
    along: [x, y],
    at(t, width, extension = 0) {
      return pair(start[0] + dx * t + y * width + x * extension, start[1] + dy * t - x * width + y * extension);
    },
  };
}

function limbColors(p, foreground) {
  const tone = (far, near) => {
    if (foreground === 0) return far;
    if (foreground === 1) return near;
    if (!/^#[\da-f]{6}$/i.test(far) || !/^#[\da-f]{6}$/i.test(near)) return foreground < .5 ? far : near;
    const first = Number.parseInt(far.slice(1), 16);
    const last = Number.parseInt(near.slice(1), 16);
    return `#${[16, 8, 0].map((shift) => {
      const start = (first >> shift) & 255;
      const end = (last >> shift) & 255;
      return Math.round(start + (end - start) * foreground).toString(16).padStart(2, '0');
    }).join('')}`;
  };
  return {
    skin: tone(p.skinShadow, p.skin),
    shade: tone(p.skinDark, p.skinShadow),
    dark: tone(p.ink, p.skinDark),
    light: tone(p.skin, p.skinLight),
    metal: tone(p.goldShadow, p.gold),
    metalShade: tone(p.goldDark, p.goldShadow),
    metalDark: tone(p.ink, p.goldDark),
    metalLight: tone(p.gold, p.goldLight),
    cloth: tone(p.fabricShadow, p.fabric),
    clothShade: tone(p.fabricDark, p.fabricShadow),
    clothDark: tone(p.ink, p.fabricDark),
    clothLight: tone(p.fabric, p.fabricLight),
  };
}

function hand(arm, colors, art, bulk) {
  const { path, palette: p, variant } = art;
  const { skin, shade, dark, light } = colors;
  const authoredGrip = clamp(arm.grip ?? 1);
  const grip = variant === 'B' ? mix(.66, 1, authoredGrip) : variant === 'C' ? mix(.45, 1, authoredGrip) : authoredGrip;
  const size = bulk * mix(1.03, 1.19, grip);
  const digit = (x, y, u, v) => pair(x + (u - x) * grip, y + (v - y) * grip);

  const silhouette = `M -8 -14 C 0 -15 6 -19 ${digit(16, -18, 13, -24)}
    C ${digit(25, -18, 21, -27)} ${digit(33, -27, 28, -25)} ${digit(40, -30, 30, -20)}
    Q ${digit(47, -33, 35, -21)} ${digit(48, -27, 36, -15)}
    Q ${digit(46, -23, 38, -11)} ${digit(32, -13, 35, -8)}
    C ${digit(41, -18, 39, -6)} ${digit(50, -23, 40, -3)} ${digit(52, -18, 39, 2)}
    Q ${digit(56, -14, 40, 8)} ${digit(49, -11, 35, 9)}
    Q ${digit(41, -8, 36, 13)} ${digit(35, -3, 32, 14)}
    C ${digit(43, -5, 29, 19)} ${digit(51, -8, 30, 21)} ${digit(52, -3, 25, 21)}
    Q ${digit(51, 1, 22, 24)} ${digit(43, 3, 17, 21)}
    Q ${digit(34, 5, 14, 23)} ${digit(27, 12, 10, 17)}
    C ${digit(25, 22, 23, 17)} ${digit(18, 22, 29, 13)} ${digit(13, 25, 25, 6)}
    Q ${digit(11, 32, 29, 2)} ${digit(4, 29, 23, 0)}
    C ${digit(1, 26, 20, -1)} ${digit(4, 23, 14, 4)} ${digit(3, 19, 10, 9)}
    Q -4 17 -9 13 Q -12 0 -8 -14 Z`;
  const palmShade = `M -8 1 C 0 6 10 10 ${digit(20, 5, 7, 2)}
    Q ${digit(26, 1, 16, -4)} ${digit(33, -1, 22, 0)}
    Q ${digit(29, 6, 24, 4)} ${digit(26, 12, 23, 7)}
    C ${digit(24, 19, 27, 12)} ${digit(17, 22, 22, 16)} ${digit(13, 23, 16, 18)}
    L ${digit(9, 28, 13, 16)} ${digit(6, 27, 10, 14)} ${digit(8, 19, 7, 14)} Q 0 16 -8 13 Z`;
  const planes = `M 0 -10 Q 9 -15 ${digit(21, -14, 17, -21)}
    L ${digit(31, -17, 27, -21)} Q ${digit(30, -13, 31, -20)} ${digit(24, -10, 31, -14)}
    L ${digit(16, -6, 22, -15)} ${digit(8, 0, 14, -7)} Q 4 -2 0 -10 Z`;
  const fingers = `M ${digit(11, -3, 16, -14)} Q ${digit(20, -7, 25, -17)} ${digit(32, -13, 35, -8)}
    M ${digit(18, 1, 20, -4)} Q ${digit(29, -3, 27, -6)} ${digit(35, -3, 35, 9)}
    M ${digit(13, 8, 10, 8)} Q ${digit(22, 6, 18, 3)} ${digit(27, 12, 24, 3)}`;
  const nails = [
    `M ${digit(39, -28, 30, -20)} Q ${digit(47, -36, 36, -21)} ${digit(52, -31, 38, -15)} Q ${digit(48, -30, 39, -16)} ${digit(45, -24, 35, -12)} Q ${digit(41, -23, 32, -15)} ${digit(39, -28, 30, -20)} Z`,
    `M ${digit(47, -18, 34, -8)} Q ${digit(55, -26, 39, -9)} ${digit(60, -20, 40, -4)} Q ${digit(55, -18, 41, -4)} ${digit(51, -12, 37, 0)} Q ${digit(48, -13, 35, -2)} ${digit(47, -18, 34, -8)} Z`,
    `M ${digit(45, -3, 33, 10)} Q ${digit(54, -10, 38, 8)} ${digit(59, -5, 38, 15)} Q ${digit(54, -5, 39, 14)} ${digit(50, 1, 34, 17)} Q ${digit(45, 1, 33, 15)} ${digit(45, -3, 33, 10)} Z`,
    `M ${digit(7, 24, 23, 3)} Q ${digit(4, 31, 24, 0)} ${digit(-2, 34, 29, 0)} Q ${digit(5, 36, 30, 5)} ${digit(10, 30, 26, 9)} Q ${digit(11, 27, 24, 8)} ${digit(7, 24, 23, 3)} Z`,
  ];

  return `<g transform="translate(${pair(...arm.wrist)}) rotate(${arm.handAngle ?? 0}) scale(${size})">
    ${path(silhouette, skin, 4.8)}${path(palmShade, shade)}${path(planes, light)}
    ${path(fingers, 'none', 1.8, dark)}
    ${nails.map((nail) => path(nail, p.ivory, 1.9)).join('')}
  </g>`;
}

function bracer(at, colors, art) {
  const { path, palette: p, variant } = art;
  const { metal, metalShade, metalDark, metalLight } = colors;
  if (variant === 'C') {
    const bands = [[.19, .12], [.36, .26], [.53, .43], [.7, .59], [.87, .76]];
    return [
      path(`M ${at(.15, 24)} Q ${at(.05, 8)} ${at(.15, -22)} Q ${at(.65, -22)} ${at(1.01, -15)}
        Q ${at(1.11, 0)} ${at(1.02, 16)} Q ${at(.51, 20)} ${at(.15, 24)} Z`, p.red, 4.6),
      path(`M ${at(.15, -21)} Q ${at(.57, -23)} ${at(1, -14)} L ${at(1.05, -5)}
        Q ${at(.72, -12)} ${at(.48, -10)} L ${at(.17, -4)} Q ${at(.13, -9)} ${at(.15, -21)} Z`, p.redDark),
      ...bands.map(([top, bottom]) => path(`M ${at(top, 20 - top * 4)} Q ${at(top + .02, 0)} ${at(bottom, -19 + top * 5)}
        Q ${at(top - .055, 1)} ${at(top - .065, 20 - top * 4)} Z`, p.redShadow)),
      ...bands.map(([top]) => path(`M ${at(top + .025, 19 - top * 4)} Q ${at(top + .07, 7)} ${at(top + .007, 1)}
        Q ${at(top + .11, 9)} ${at(top + .068, 18 - top * 4)} Z`, p.redLight)),
    ].join('');
  }
  if (variant === 'B') {
    return [
      path(`M ${at(.26, 28)} Q ${at(.12, 2)} ${at(.24, -26)} C ${at(.57, -24)} ${at(.76, -25)} ${at(1.03, -17)}
        Q ${at(1.12, 0)} ${at(1.03, 17)} Q ${at(.66, 27)} ${at(.26, 28)} Z`, metal, 5.3),
      path(`M ${at(.26, -22)} Q ${at(.58, -23)} ${at(.96, -14)} L ${at(.99, -5)} Q ${at(.78, -13)} ${at(.38, -9)} Z`, metalShade),
      path(`M ${at(.36, 21)} Q ${at(.27, 3)} ${at(.36, -19)} Q ${at(.64, -18)} ${at(.9, -13)}
        Q ${at(.84, -1)} ${at(.92, 14)} Q ${at(.64, 21)} ${at(.36, 21)} Z`, p.redDark, 2.9),
      path(`M ${at(.34, 12)} Q ${at(.58, 17)} ${at(.86, 10)} L ${at(.87, -.1)}
        Q ${at(.61, 4)} ${at(.34, -2)} Z`, p.redShadow),
      path(`M ${at(.47, -5)} C ${at(.51, 15)} ${at(.7, 21)} ${at(.78, 6)}
        Q ${at(.84, -3)} ${at(.73, -10)} Q ${at(.6, -12)} ${at(.64, 0)}
        Q ${at(.67, 7)} ${at(.72, 1)} Q ${at(.74, 10)} ${at(.68, 12)}
        Q ${at(.53, 10)} ${at(.56, -2)} Q ${at(.51, 3)} ${at(.47, -5)} Z`, metal),
      path(`M ${at(.24, 19)} Q ${at(.22, 11)} ${at(.25, 6)} L ${at(.29, 11)} ${at(.3, 24)} Z
        M ${at(.94, 13)} Q ${at(.91, 5)} ${at(.94, -1)} L ${at(1.05, 1)} ${at(1.02, 11)} Z`, metalLight),
    ].join('');
  }
  return [
    path(`M ${at(.32, 26)} Q ${at(.17, 1)} ${at(.29, -23)} Q ${at(.64, -24)} ${at(.99, -16)}
      Q ${at(1.07, -1)} ${at(1.02, 15)} Q ${at(.76, 24)} ${at(.32, 26)} Z`, metal, 4.8),
    path(`M ${at(.29, -23)} Q ${at(.72, -24)} ${at(.99, -16)} L ${at(1.03, -7)}
      Q ${at(.65, -17)} ${at(.45, -5)} Q ${at(.32, 7)} ${at(.35, 20)} L ${at(.29, 24)}
      Q ${at(.18, 2)} ${at(.29, -23)} Z`, metalShade),
    path(`M ${at(.37, 18)} Q ${at(.68, 18)} ${at(.93, 12)} L ${at(.69, 10)} ${at(.43, 11)} Z`, metalLight),
    path(`M ${at(.52, -19)} Q ${at(.43, 0)} ${at(.48, 12)}
      M ${at(.58, -8)} C ${at(.62, 3)} ${at(.69, 13)} ${at(.79, 9)}
      C ${at(.9, 4)} ${at(.81, -5)} ${at(.74, -2)} Q ${at(.7, 2)} ${at(.76, 4)}
      M ${at(.55, -13)} Q ${at(.7, -12)} ${at(.83, -9)}`, 'none', 2.2, metalDark),
    path(`M ${at(.9, 17)} Q ${at(.86, 1)} ${at(.93, -18)} L ${at(1.02, -16)}
      Q ${at(1.11, -2)} ${at(1.04, 14)} Z`, metal, 2.8),
    path(`M ${at(.94, 15)} Q ${at(.91, 6)} ${at(.94, -1)} L ${at(1.04, 0)} ${at(1.02, 11)} Z`, metalLight),
  ].join('');
}

function spauldron(at, colors, art) {
  const { path, palette: p } = art;
  const { metal, metalShade, metalLight } = colors;
  return [
    path(`M ${at(-.44, -12)} Q ${at(-.31, 19)} ${at(-.56, 34)} Q ${at(-.24, 40)} ${at(.07, 39)}
      Q ${at(.31, 41)} ${at(.52, 31)} L ${at(.41, 13)} Q ${at(.31, -2)} ${at(.44, -21)}
      L ${at(.19, -35)} Q ${at(-.14, -31)} ${at(-.44, -12)} Z`, metal, 5.2),
    path(`M ${at(-.35, -11)} Q ${at(-.23, 15)} ${at(-.41, 30)} Q ${at(.09, 30)} ${at(.33, 32)}
      Q ${at(.38, 28)} ${at(.43, 26)} L ${at(.32, 10)} Q ${at(.24, -6)} ${at(.35, -19)}
      L ${at(.15, -28)} Q ${at(-.12, -26)} ${at(-.35, -11)} Z`, p.red, 2.7),
    path(`M ${at(-.35, -10)} Q ${at(-.08, -19)} ${at(.06, -24)} L ${at(.32, -20)}
      Q ${at(.19, -4)} ${at(.33, 16)} L ${at(.4, 24)} ${at(.29, 27)}
      Q ${at(.18, 17)} ${at(.13, 7)} Q ${at(-.01, -4)} ${at(-.35, -10)} Z`, p.redShadow),
    path(`M ${at(-.27, 18)} Q ${at(-.24, 6)} ${at(-.06, 4)} Q ${at(.1, 4)} ${at(.14, 15)}
      Q ${at(.14, 23)} ${at(.03, 26)} Q ${at(-.09, 26)} ${at(-.07, 18)}
      Q ${at(-.01, 20)} ${at(.02, 17)} Q ${at(.02, 10)} ${at(-.08, 11)} Q ${at(-.18, 11)} ${at(-.27, 18)} Z`, metal),
    path(`M ${at(-.39, -15)} Q ${at(-.14, -23)} ${at(.14, -35)} L ${at(.2, -33)} ${at(.09, -27)}
      Q ${at(-.18, -20)} ${at(-.39, -15)} Z`, metalLight),
    path(`M ${at(.27, -19)} Q ${at(.39, -29)} ${at(.48, -21)} Q ${at(.58, -14)} ${at(.49, -6)}
      Q ${at(.38, 1)} ${at(.31, -5)} Q ${at(.25, -9)} ${at(.27, -19)} Z`, metalShade, 3.1),
    path(`M ${at(.31, -18)} Q ${at(.39, -23)} ${at(.46, -19)} Q ${at(.51, -13)} ${at(.46, -9)}
      Q ${at(.38, -5)} ${at(.33, -9)} Q ${at(.28, -12)} ${at(.31, -18)} Z`, metal, 1.7),
  ].join('');
}

function renderArm(pose, side, art, geometry) {
  const arm = pose[`${side}Arm`];
  const { path, palette, variant } = art;
  const depth = clamp(arm.depth ?? 0);
  const upper = bone(arm.shoulder, arm.elbow);
  const lower = bone(arm.elbow, arm.wrist, upper.along);
  const extension = clamp((1 + upper.along[0] * lower.along[0] + upper.along[1] * lower.along[1]) * .5) ** 6;
  const colors = limbColors(palette, side === 'near' ? 1 : Math.max(depth * .7, extension * .5));
  const { skin, shade, dark, light } = colors;
  const bulk = variant === 'B' ? 1.24 : variant === 'C' ? .87 : 1;
  const width = bulk * (side === 'near' ? 1 : .87) * (1 + .09 * depth + .12 * extension);
  const a = (t, r, extend) => upper.at(t, r * width, extend);
  const b = (t, r, extend) => lower.at(t, r * width, extend);
  const upperShell = `M ${a(-.28, 6)} C ${a(-.25, 26)} ${a(.04, 35)} ${a(.31, 33)}
    C ${a(.58, 34)} ${a(.66, 26)} ${a(.84, 24)} Q ${a(.98, 26)} ${a(1, 23)}
    C ${a(1, 22, 19)} ${a(1, -17, 20)} ${a(1, -22)}
    C ${a(.77, -23)} ${a(.65, -29)} ${a(.44, -30)}
    C ${a(.13, -35)} ${a(-.2, -26)} ${a(-.28, -11)} Q ${a(-.32, -3)} ${a(-.28, 6)} Z`;
  const lowerShell = `M ${b(0, 22)} C ${b(0, 22, -16)} ${b(0, -17, -17)} ${b(0, -21)}
    Q ${b(.15, -24)} ${b(.36, -23)} C ${b(.55, -22)} ${b(.8, -15)} ${b(1.01, -13)}
    Q ${b(1.14, 0)} ${b(1.03, 13)} Q ${b(.87, 18)} ${b(.52, 21)} Q ${b(.24, 27)} ${b(0, 22)} Z`;
  if (geometry) {
    geometry.limbs ??= {};
    geometry.limbs[`${side}Arm`] = { wrist: arm.wrist };
  }

  return [
    path(upperShell, skin, 5), path(lowerShell, skin, 5), path(upperShell, skin), path(lowerShell, skin),
    path(`M ${a(-.18, -13)} Q ${a(.05, -25)} ${a(.36, -28)} C ${a(.62, -27)} ${a(.83, -20)} ${a(1, -20)}
      Q ${a(1, -18, 13)} ${a(1, -3, 14)} L ${a(.88, -8)} C ${a(.77, -1)} ${a(.67, -11)} ${a(.56, -5)}
      Q ${a(.46, 2)} ${a(.41, 12)} Q ${a(.32, -12)} ${a(.18, -9)} Q ${a(-.02, -9)} ${a(-.18, -13)} Z`, shade),
    path(`M ${a(-.19, 3)} Q ${a(-.15, 20)} ${a(.06, 27)} Q ${a(.31, 34)} ${a(.44, 24)}
      Q ${a(.27, 24)} ${a(.16, 14)} Q ${a(.04, 2)} ${a(-.19, 3)} Z`, light),
    path(`M ${a(.28, 22)} Q ${a(.52, 34)} ${a(.75, 23)} Q ${a(.72, 17)} ${a(.52, 15)}
      Q ${a(.61, 24)} ${a(.28, 22)} Z`, light),
    path(`M ${a(.34, -15)} Q ${a(.41, -1)} ${a(.36, 15)} Q ${a(.46, 5)} ${a(.45, -5)} Z`, dark),
    path(`M ${a(.49, 14)} Q ${a(.73, 18)} ${a(.87, 8)} Q ${a(.82, 19)} ${a(.63, 21)} Z`, shade),
    path(`M ${a(.14, 19)} Q ${a(.19, 25)} ${a(.29, 23)} Q ${a(.21, 27)} ${a(.16, 26)} Z
      M ${a(.19, 5)} Q ${a(.23, 11)} ${a(.31, 10)} Q ${a(.26, 15)} ${a(.22, 14)} Z
      M ${a(.58, 20)} Q ${a(.64, 28)} ${a(.71, 23)} Q ${a(.67, 29)} ${a(.62, 28)} Z`, shade),
    path(`M ${b(0, -17)} Q ${b(.13, -22)} ${b(.34, -20)} L ${b(.62, -17)} ${b(.57, -1)}
      Q ${b(.29, -15)} ${b(.14, -8)} L ${b(0, -8, -6)} Z`, shade),
    path(`M ${b(0, 19)} Q ${b(.22, 22)} ${b(.34, 17)} L ${b(.36, 10)} Q ${b(.2, 15)} ${b(0, 19)} Z`, light),
    path(`M ${b(.07, -13)} Q ${b(.16, -9)} ${b(.25, -9)} Q ${b(.19, -14)} ${b(.03, -16)} Z`, dark),
    hand(arm, colors, art, bulk),
    bracer(b, colors, art),
    variant === 'B' ? spauldron(a, colors, art) : '',
  ].join('');
}

function foot(leg, side, colors, art, geometry) {
  const { path, palette: p, variant } = art;
  const { skin, shade, dark, light } = colors;
  const view = clamp(leg.footView ?? (side === 'near' ? .86 : .12));
  const heel = mix(-18, -25, view);
  const facing = (leg.footFacing ?? 1) * (variant === 'B' ? 1.1 : variant === 'C' ? .94 : 1);
  const angle = leg.footAngle ?? 0;
  const profile = [[14, 1, 23, 13], [23, -2, 34, 12.5], [32, -4, 43, 9], [38, -5, 48, 5.5]];
  const frontal = [[-19, -2, -23, 12.5], [-5, -4, -5, 13], [12, -4, 14, 13], [25, -4, 32, 11.5]];
  const digits = profile.map((digit, index) => digit.map((value, dimension) => mix(value, frontal[index][dimension], view)));
  const [[firstX, firstY], [secondX, secondY], [thirdX, thirdY], [outerX, outerY]] = digits;
  const solePad = Math.min(-9, firstX - 5);
  const sine = Math.sin(angle * Math.PI / 180);
  const cosine = Math.cos(angle * Math.PI / 180);
  const sole = [[heel, 8.5], [solePad, 10.9], ...digits.map(([, , x, y]) => [x, y])];
  const lowest = Math.max(...sole.map(([x, y]) => x * facing * sine + y * cosine)) + 1.05;
  const contactY = leg.planted && leg.contact ? leg.contact[1] - lowest : leg.ankle[1];
  const origin = [leg.ankle[0], contactY];
  if (geometry) {
    geometry.limbs ??= {};
    geometry.limbs[`${side}Leg`] = { ankle: origin, sole: leg.contact };
  }

  return `<g transform="translate(${pair(...origin)}) rotate(${angle}) scale(${facing} 1)">
    ${path(`M -8 -16 C -15 -16 -11 -5 -15 -1 Q ${heel - 2} 3 ${heel} 8.5
      Q ${heel + 6} 12 ${solePad} 10.9 Q ${firstX - 4} 10.1 ${firstX + 2} 10.3
      Q ${secondX + 1} 11 ${secondX + 7} 9 Q ${thirdX + 4} 10 ${thirdX + 7} 6
      Q ${outerX + 9} 7 ${outerX + 8} -.5 Q ${outerX + 6} -8 ${outerX} ${outerY - 1}
      Q ${outerX - 4} -8 ${thirdX} ${thirdY - 1} Q ${thirdX - 5} -8 ${Math.max(8, secondX)} ${secondY - 2}
      Q 7 -11 8 -14 Q 2 -18 -8 -16 Z`, skin, 4.6)}
    ${path(`M -10 -13 Q -11 -3 -15 2 Q ${heel + 2} 5 ${heel + 2} 8
      Q ${heel + 6} 11 -8 9 Q ${firstX - 5} 8.2 ${firstX + 1} 9 L ${secondX + 5} 8
      Q ${secondX - 6} 4 ${firstX - 1} 5 Q -5 6 -3 -1 L -4 -14 Z`, shade)}
    ${path(`M -3 -13 Q 3 -15 6 -12 Q 7 -7 15 -5 L ${thirdX - 2} ${thirdY - 2}
      Q ${secondX + 4} -3 ${secondX - 1} 1 Q 3 -1 -1 2 Q 2 -4 -2 -5 Z`, light)}
    ${path(`M ${firstX + 1} ${firstY + 3} Q ${firstX + 5} ${firstY - 5} ${firstX + 10} ${firstY - 4}
      M ${secondX + 1} ${secondY + 5} Q ${secondX + 5} ${secondY - 1} ${secondX + 9} ${secondY - 2}
      M ${thirdX + 1} ${thirdY + 4} Q ${thirdX + 3} ${thirdY} ${thirdX + 6} ${thirdY - 1}`, 'none', 1.55, dark)}
    ${digits.toReversed().map(([x, y, tipX, tipY], index) => {
      const width = index === 0 ? 5.25 : 6.5;
      return path(`M ${x - width} ${y + 5} Q ${x - width * .6} ${y - 1} ${x} ${y}
        Q ${x + width * .9} ${y} ${tipX} ${tipY}
        Q ${x + width * .2} ${tipY - 1.8} ${x - width * .55} ${y + 8} Z`, index === 0 ? p.ivoryShadow : p.ivory, 2.1)
        + path(`M ${x - width * .55} ${y + 3.2} Q ${x - width * .1} ${y + .5} ${x + 1} ${y + 1.7}
        Q ${mix(x + width * .55, tipX, .4)} ${y + 3.5} ${tipX - 1.9} ${tipY - 2}
        Q ${x + width * .15} ${y + 5} ${x - width * .55} ${y + 3.2} Z`, index === 0 ? p.ivory : p.ivoryLight);
    }).join('')}
  </g>`;
}

function pantCuff(at, colors, art) {
  const { path, variant } = art;
  const { metal, metalShade, metalLight } = colors;
  if (variant === 'B' || variant === 'C') {
    const { cloth, clothShade, clothDark, clothLight } = colors;
    const heavy = variant === 'B';
    return [
      path(`M ${at(.66, 25)} Q ${at(.72, 6)} ${at(.64, -25)} L ${at(.75, -24)}
        Q ${at(.84, 1)} ${at(.8, 21)} Q ${at(.75, 25)} ${at(.66, 25)} Z`, heavy ? clothDark : clothShade, 3.9),
      path(`M ${at(.71, 18)} Q ${at(.75, 4)} ${at(.72, -4)} Q ${at(.8, 5)} ${at(.77, 17)} Z`, heavy ? cloth : clothLight),
    ].join('');
  }
  return [
    path(`M ${at(.64, 26)} Q ${at(.68, 2)} ${at(.61, -26)} L ${at(.78, -24)}
      Q ${at(.85, 1)} ${at(.82, 22)} Q ${at(.76, 27)} ${at(.64, 26)} Z`, metal, 4),
    path(`M ${at(.62, -25)} L ${at(.78, -23)} Q ${at(.81, -10)} ${at(.81, -5)}
      Q ${at(.74, -14)} ${at(.66, -13)} Z`, metalShade),
    path(`M ${at(.69, 21)} Q ${at(.72, 11)} ${at(.7, -1)} Q ${at(.78, 6)} ${at(.77, 19)} Z`, metalLight),
  ].join('');
}

function renderLeg(pose, side, art, geometry) {
  const leg = pose[`${side}Leg`];
  const { path, palette, variant } = art;
  const depth = clamp(leg.depth ?? 0);
  const colors = limbColors(palette, side === 'near' ? 1 : depth * .7);
  const { skin, shade, light, cloth, clothShade, clothDark, clothLight } = colors;
  const bulk = variant === 'B' ? 1.2 : variant === 'C' ? .96 : 1;
  const width = bulk * (side === 'near' ? 1 : .89) * (1 + .07 * depth);
  const upper = bone(leg.hip, leg.knee);
  const lower = bone(leg.knee, leg.ankle, upper.along);
  const a = (t, r, extend) => upper.at(t, r * width, extend);
  const b = (t, r, extend) => lower.at(t, r * width, extend);
  const [hipX, hipY] = upper.along;
  const [ankleX, ankleY] = lower.along;
  const crease = (hipY * ankleX - hipX * ankleY) * 10;
  const straight = Math.max(0, hipX * ankleX + hipY * ankleY) ** 4;
  const jointWidth = 33 - 7 * straight;
  const upperShell = `M ${a(-.23, 12)} Q ${a(-.19, 31)} ${a(.04, 38)} Q ${a(.37, 44)} ${a(.69, 36)}
    Q ${a(.93, jointWidth + 1)} ${a(1, jointWidth)} Q ${a(1, jointWidth + 2, 18)} ${a(1, 17, 22)}
    Q ${a(1, -20, 26)} ${a(1, -jointWidth + 1)} L ${a(.72, -34)} ${a(.57, -38)}
    Q ${a(.31, -45)} ${a(.05, -39)} Q ${a(-.19, -32)} ${a(-.23, -9)} Z`;
  const lowerShell = `M ${b(0, jointWidth - 1)} Q ${b(0, jointWidth + 1, -17)} ${b(0, 10, -23)}
    L ${b(0, -16, -20)} Q ${b(0, -jointWidth, -15)} ${b(0, -jointWidth + 1)}
    Q ${b(.15, -jointWidth - 5)} ${b(.37, -33)} L ${b(.53, -31)} ${b(.7, -24)}
    Q ${b(.75, 2)} ${b(.7, 25)} L ${b(.52, 35)} ${b(.28, 33)} Q ${b(.1, jointWidth + 3)} ${b(0, jointWidth - 1)} Z`;

  return [
    path(`M ${b(.57, 19)} Q ${b(.76, 19)} ${b(.88, 11)} L ${b(1.06, 9)}
      Q ${b(1.14, -1)} ${b(1.05, -10)} Q ${b(.87, -11)} ${b(.63, -18)} Z`, skin, 4.6),
    path(`M ${b(.63, -16)} Q ${b(.81, -10)} ${b(.98, -8)} L ${b(1.06, -7)} ${b(.96, -1)}
      Q ${b(.87, -4)} ${b(.76, 2)} L ${b(.62, 3)} Z`, shade),
    path(`M ${b(.69, 13)} Q ${b(.9, 12)} ${b(1, 6)} Q ${b(.81, 7)} ${b(.72, 4)} Z`, light),
    foot(leg, side, colors, art, geometry),
    path(upperShell, cloth, 5.2), path(lowerShell, cloth, 5.2), path(upperShell, cloth), path(lowerShell, cloth),
    path(`M ${a(-.16, -16)} Q ${a(.07, -34)} ${a(.34, -38)} L ${a(.65, -31)}
      Q ${a(.83, -jointWidth + 4)} ${a(1, -jointWidth + 3)} Q ${a(1, -jointWidth + 6, 19)} ${a(1, -9, 19)}
      L ${a(1, -5 + crease * .6)}
      L ${a(.73, -7)} ${a(.51, -20)} ${a(.35, -20)} ${a(.62, -4)} L ${a(.33, -5)} ${a(.12, -17)} Z`, clothDark),
    path(`M ${a(.18, 29)} Q ${a(.42, 39)} ${a(.71, 33)} Q ${a(.89, jointWidth - 3)} ${a(1, jointWidth - 5, 4)}
      L ${a(1, 13 + crease * .7, 11)} ${a(.77, 18)} Q ${a(.54, 23)} ${a(.4, 23)} Z`, clothLight),
    path(`M ${a(.37, 14)} Q ${a(.63, 18)} ${a(.85, 13)} L ${a(1, 5 + crease, 8)}
      L ${a(.91, -4 + crease * .5)} ${a(.79, 3)} Z`, clothShade),
    path(`M ${b(0, -jointWidth + 7, -5)} Q ${b(.17, -jointWidth)} ${b(.36, -31)} L ${b(.52, -28)} ${b(.62, -20)}
      L ${b(.66, -4)} ${b(.45, -10)} ${b(.29, -19)} ${b(.15, -14)} ${b(0, -5 + crease * .6, -7)} Z`, clothDark),
    path(`M ${b(.12, 25)} L ${b(.33, 29)} ${b(.49, 31)} ${b(.64, 24)} L ${b(.51, 20)}
      ${b(.43, 12)} ${b(.59, 11)} Q ${b(.51, 5)} ${b(.36, 3)} Z`, clothShade),
    path(`M ${b(.31, -21)} Q ${b(.47, -14)} ${b(.6, -17)} L ${b(.66, -10)}
      L ${b(.51, -7)} ${b(.42, -8)} Z`, clothLight),
    path(`M ${a(.52, -25)} L ${a(.83, -16)} ${a(.99, -10 + crease * .4, 3)} L ${a(.8, -12)} Z`, clothShade),
    pantCuff(b, colors, art),
  ].join('');
}

module.exports = { renderArm, renderLeg };
