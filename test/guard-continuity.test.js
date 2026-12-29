'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { analyzeGuardContinuity } = require('./guard-continuity.js');

const BODY = [42, 85, 132, 255];
const HAND = [251, 184, 40, 255];
const WRAP = [230, 234, 239, 255];

function guard(tick, { breath = 0, extraHand = false, swapped = false, face = 1 } = {}) {
  const width = 180, height = 150, rootX = 90, rootY = 137;
  const rgba = new Uint8ClampedArray(width * height * 4);
  function ink(left, top, right, bottom, color) {
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const column = face > 0 ? x : width - 1 - x;
        rgba.set(color, (y * width + column) * 4);
      }
    }
  }
  ink(46, 94, 78, 137, BODY);
  ink(112, 94, 132, 137, BODY);
  ink(62, 46 + breath, 114, 106, BODY);
  ink(72, 17 + breath, 101, 50 + breath, BODY);
  ink(67, 58 + breath, 88, 81 + breath, swapped ? WRAP : BODY);
  ink(106, 55 + breath, 129, 78 + breath, swapped ? BODY : WRAP);
  if (extraHand) ink(46, 72 + breath, 69, 95 + breath, HAND);
  return { tick, width, height, rgba, rootX, rootY, face };
}

function failedEdges(result) {
  return result.failures.map(({ fromTick, toTick, wrap }) => [fromTick, toTick, wrap]);
}

test('a breathing guard permits the small motion of the head and both hands', () => {
  const result = analyzeGuardContinuity([
    guard(0), guard(7, { breath: 3 }), guard(13, { breath: 1 })
  ]);
  assert.equal(result.transitions, 3);
  assert.deepEqual(failedEdges(result), []);
});

test('a two-tick extra hand fails on appearance and removal at the loop seam', () => {
  const extra = guard(14, { extraHand: true });
  const result = analyzeGuardContinuity([
    guard(0), guard(8, { breath: 2 }), extra, { ...extra, tick: 15 }
  ]);
  assert.deepEqual(failedEdges(result), [[8, 14, false], [15, 0, true]]);
});

test('swapping hand markings in a mirrored guard junction fails with unchanged outlines', () => {
  const open = guard(0, { face: -1 }), swapped = guard(19, { swapped: true, face: -1 });
  for (let i = 3; i < open.rgba.length; i += 4) assert.equal(open.rgba[i], swapped.rgba[i]);
  const result = analyzeGuardContinuity([open, swapped], { loop: false });
  assert.deepEqual(failedEdges(result), [[0, 19, false]]);
});
