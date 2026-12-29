const assert = require('node:assert/strict');
const { test } = require('node:test');
const { inspectModelTakes, measureModelRegions, sampleSmearFace } = require('./model-continuity.js');
const guardContinuity = require('./guard-continuity.js');

function drawing(clip, number, frame, widths, state) {
  const rows = widths.flatMap(([length, width]) => Array(length).fill(width));
  const area = rows.reduce((sum, value) => sum + value, 0);
  return {
    drawing: { clip, number },
    frame,
    face: 1,
    state,
    pose: {},
    model: measureModelRegions(rows, 0, rows.length - 1, area)
  };
}

const standing = [[40, 62], [76, 106], [84, 66]];

test('the guard loop reports a single-exposure volume change at its actual tick', () => {
  const rows = [
    drawing('guard', 1, 0, standing, 'idle'),
    drawing('guard', 2, 8, [[40, 61], [76, 104], [84, 66]], 'idle'),
    drawing('guard', 3, 16, [[40, 46], [76, 82], [84, 53]], 'idle'),
    drawing('guard', 1, 17, standing, 'idle')
  ];
  const result = inspectModelTakes([{ move: 'guard', scope: 'guard', rows }]);
  assert.equal(result.metrics.wrapEdges, 1);
  assert.deepEqual(result.failures.filter(f => !f.issue.includes('reference')).map(({ pose, tick }) => [pose, tick]),
    [['guard:3', 16], ['guard:1', 17]]);
});

test('a geometrically smaller airborne drawing is flagged even when its world position changes', () => {
  const rows = [
    drawing('guard', 1, 0, standing, 'idle'),
    drawing('jump', 1, 11, [[35, 55], [67, 93], [74, 58]], 'jump'),
    drawing('jump', 2, 12, standing, 'jump')
  ];
  rows[1].rootY = 580;
  rows[2].rootY = 515;
  const result = inspectModelTakes([{ move: 'jump', scope: 'action', rows }]);
  assert.ok(result.failures.some(f => f.move === 'jump' && f.pose === 'jump:1' && f.tick === 11 &&
    f.issue.includes('head and torso scale changed')));
});

test('a low fold with stable upper body clears the scale gate', () => {
  const rows = [
    drawing('guard', 1, 0, standing, 'idle'),
    drawing('low', 1, 11, [[40, 62], [71, 106], [37, 107]], 'crouch'),
    drawing('guard', 1, 22, standing, 'idle')
  ];
  const result = inspectModelTakes([{ move: 'crouch', scope: 'action', rows }]);
  assert.deepEqual(result.failures, []);
});

test('a kneeling-to-rise drawing change retains measurements without treating it as rescaling', () => {
  const rows = [
    drawing('fall', 6, 14, [[35, 55], [67, 93], [74, 58]], 'getup'),
    drawing('crouch', 4, 15, standing, 'getup')
  ];
  const result = inspectModelTakes([{ move: 'knockdown', scope: 'action', rows }]);
  assert.equal(result.metrics.peakMass, 14);
  assert.deepEqual(result.failures, []);
});

test('the guard-phase junction checks actual guard drawings while a lingering low drawing can rise', () => {
  function matte(extra) {
    const width = 180, height = 150;
    const rgba = new Uint8ClampedArray(width * height * 4);
    function box(left, top, right, bottom, color) {
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) rgba.set(color, (y * width + x) * 4);
      }
    }
    const body = [42, 85, 132, 255];
    box(50, 90, 83, 137, body);
    box(105, 90, 138, 137, body);
    box(65, 55, 116, 102, body);
    box(73, 17, 104, 54, body);
    if (extra) box(34, 55, 61, 88, [251, 184, 40, 255]);
    return { width, height, rgba, rootX: 90, rootY: 137 };
  }
  const guard = { ...drawing('guard', 1, 0, standing, 'idle'), guard: matte(false) };
  const low = { ...drawing('low', 1, 22, standing, 'idle'), guard: matte(false) };
  const jab = { ...drawing('jab', 1, 23, standing, 'atk'), guard: matte(true), guardPhase: true };
  const result = inspectModelTakes([
    { move: 'guard', scope: 'guard', rows: [guard] },
    { move: 'low string', scope: 'action', rows: [low, jab] },
    { move: 'jab', scope: 'action', rows: [guard, jab] }
  ], guardContinuity);
  assert.deepEqual(result.failures.map(({ move, tick }) => [move, tick]), [['jab', 23]]);
});

function strikeTake(move, face, middle) {
  const first = move === 'kick' ? 6 : 2;
  const rows = [drawing('guard', 1, 0, standing, 'idle')];
  for (let i = 0; i < 3; i++) {
    const pose = drawing(move, i + 4, 16 + i, standing, 'atk');
    rows.push({ ...pose, move, face, tick: first + i, headX: 10 + i * 8, headY: -170 + i * 5,
      hipX: i * 4, hipY: -115, ...(i === 1 && { ...middle, pose: { smear: true } }) });
  }
  return { move, scope: 'action', rows };
}

test('a kick smear reports a one-tick torso overshoot in either facing', () => {
  const takes = [1, -1].map(face => strikeTake('kick', face, { hipX: face * 36 }));
  const result = inspectModelTakes(takes);
  assert.deepEqual(result.failures.map(({ move, pose, tick }) => [move, pose, tick]),
    [['kick', 'kick:5', 17], ['kick', 'kick:5', 17]]);
  for (const { issue } of result.failures) assert.match(issue, /t7.*hip overshoot/);
});

test('ordinary body travel and a long striking limb pass the smear check', () => {
  const longReach = [[40, 62], [20, 188], [56, 106], [84, 66]];
  const { model } = drawing('kick', 5, 17, longReach, 'atk');
  const take = strikeTake('kick', 1, { model });
  const result = inspectModelTakes([take]);
  assert.equal(result.metrics.smearChecks, 1);
  assert.deepEqual(result.failures, []);
});

test('a jab smear with a different face fails even when the landmarks and outline are stable', () => {
  function faceInk(color, x) {
    const width = 120, rgba = new Uint8ClampedArray(width * width * 4);
    for (let y = 30; y < 80; y++) {
      for (let column = x - 19; column < x + 19; column++) rgba.set(color, (y * width + column) * 4);
    }
    return sampleSmearFace(rgba, width, width, x, 60, 1, 200);
  }
  const normal = [211, 147, 94, 255], redraw = [52, 74, 97, 255];
  const take = strikeTake('jab', 1, { smearFace: faceInk(redraw, 58) });
  take.rows[1].smearFace = faceInk(normal, 52);
  take.rows[3].smearFace = faceInk(normal, 64);
  const { failures } = inspectModelTakes([take]);
  assert.deepEqual(failures.map(({ pose, tick }) => [pose, tick]), [['jab:5', 17]]);
  assert.match(failures[0].issue, /t3.*face ink changed/);
});
