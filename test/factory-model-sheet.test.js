const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { genFighter } = require('../tools/gen-fighter.js');
const { encodePng } = require('../tools/png.js');

test('custom fighter manifests require exactly one unchanged approved model sheet', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-approved-sheet-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const approved = path.join(dir, 'approved.png');
  const alternate = path.join(dir, 'alternate.png');
  const approvedPng = encodePng(1, 1, Buffer.from([20, 80, 120, 255]));
  const alternatePng = encodePng(1, 1, Buffer.from([80, 20, 50, 255]));
  fs.writeFileSync(approved, approvedPng);
  fs.writeFileSync(alternate, alternatePng);
  const options = {
    fighter: 'current', archetype: 'standard', moves: ['guard'], poses: ['guard_01'],
    outDir: path.join(dir, 'generation')
  };
  const modelSheet = {
    name: 'Current', landmarks: 'Blue river-fighter costume',
    chroma: '#FF00FF', chromaName: 'magenta', sheets: [approved],
    sha256: createHash('sha256').update(approvedPng).digest('hex')
  };

  assert.throws(() => genFighter({
    ...options, modelSheet: { ...modelSheet, sheets: [approved, alternate] }
  }), /requires exactly one PNG/);
  assert.equal(fs.existsSync(options.outDir), false);

  const { manifest } = genFighter({ ...options, modelSheet });
  assert.deepEqual(manifest.modelSheets, [fs.realpathSync(approved)]);
  assert.equal(manifest.jobs.length, 1);
  assert.equal(manifest.jobs[0].referenceImages[0], fs.realpathSync(approved));

  fs.writeFileSync(approved, alternatePng);
  assert.throws(() => genFighter({ ...options, modelSheet }), /Approved model sheet changed/);
});
