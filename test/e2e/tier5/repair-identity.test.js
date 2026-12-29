'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { genFighter } = require('../../../tools/gen-fighter.js');
const { pack } = require('../../../tools/pack-fighter.js');
const { decodePng, encodePng } = require('../../../tools/png.js');
const { registerFrame } = require('../../../tools/register-frame.js');
const { repairFrame } = require('../../../tools/repair-frame.js');
const { validateFighterDir } = require('../../../tools/validate-source.js');
const { REPO_ROOT } = require('../lib/harness.js');
const { createTempDir, sha256File } = require('../lib/sandbox.js');

function copyGuardSource(t) {
  const tmp = createTempDir(t, 'ff-repair-identity-');
  const artDir = path.join(tmp, 'wiz');
  const moveDir = path.join(artDir, 'frames', 'guard');
  const repoArtDir = path.join(REPO_ROOT, 'art', 'wiz');
  fs.cpSync(path.join(repoArtDir, 'frames', 'guard'), moveDir, { recursive: true });

  const fighterMeta = JSON.parse(fs.readFileSync(path.join(repoArtDir, 'fighter.json'), 'utf8'));
  fighterMeta.coveredMoves = ['guard'];
  fighterMeta.legacySheets = null;
  delete fighterMeta.preserveLegacySlots;
  fs.writeFileSync(path.join(artDir, 'fighter.json'), JSON.stringify(fighterMeta));

  const moveJsonPath = path.join(moveDir, 'move.json');
  const readMove = () => JSON.parse(fs.readFileSync(moveJsonPath, 'utf8'));
  const opts = { rootDir: REPO_ROOT, artDir, fighter: 'wiz', move: 'guard', pose: 'guard_02' };
  return { tmp, artDir, moveDir, moveJsonPath, readMove, opts };
}

test('T5 repair preserves flipped facing and exact neighbors across pack and repack', (t) => {
  const { tmp, artDir, moveDir, moveJsonPath, readMove, opts } = copyGuardSource(t);
  const before = readMove();
  const target = before.poses.find(pose => pose.id === opts.pose);
  target.flip = true;
  fs.writeFileSync(moveJsonPath, JSON.stringify(before));
  const targetPng = path.join(moveDir, target.file);
  const originalTargetHash = sha256File(targetPng);
  const neighbors = before.poses.filter(pose => pose.id !== target.id);
  const originalNeighborHashes = neighbors.map(pose => sha256File(path.join(moveDir, pose.file)));
  const packOptions = { artDir, outDir: path.join(tmp, 'packed'), noCache: true, quiet: true };
  const packedBefore = pack('wiz', packOptions).meta.moves.guard;
  assert.equal(packedBefore.poses.find(pose => pose.id === target.id).flip, true);

  const raw = path.join(moveDir, before.poses[2].file);
  repairFrame({ ...opts, raw });
  const updated = readMove();
  const updatedTarget = updated.poses.find(pose => pose.id === target.id);
  assert.equal(updatedTarget.flip, true);
  assert.equal(updatedTarget.file, target.file);
  assert.notEqual(sha256File(targetPng), originalTargetHash);
  assert.deepEqual(updated.poses.filter(pose => pose.id !== target.id), neighbors);
  assert.deepEqual(updated.timeline, before.timeline);
  assert.deepEqual(updated.boxes, before.boxes);

  const packedAfter = pack('wiz', packOptions).meta.moves.guard;
  assert.equal(packedAfter.poses.find(pose => pose.id === target.id).flip, true);
  assert.deepEqual(packedAfter.poses.filter(pose => pose.id !== target.id), packedBefore.poses.filter(pose => pose.id !== target.id));

  const imported = registerFrame({ ...opts, input: raw });
  assert.equal(imported.pngOutPath, targetPng);
  assert.equal(readMove().poses.find(pose => pose.id === target.id).flip, true);
  assert.deepEqual(neighbors.map(pose => sha256File(path.join(moveDir, pose.file))), originalNeighborHashes);
});

test('T5 repair and registration reject a shared PNG before changing either pose', (t) => {
  const { tmp, artDir, moveDir, moveJsonPath, readMove, opts } = copyGuardSource(t);
  const move = readMove();
  const raw = path.join(moveDir, move.poses.find(pose => pose.id === 'guard_05').file);
  const candidate = registerFrame({ ...opts, input: raw, dryRun: true });
  const sharedName = 'shared_guard.png';
  const targetPng = path.join(moveDir, sharedName);
  const { w, h, pixels } = decodePng(candidate.pngBuffer);
  const firstInk = pixels.findIndex((channel, i) => i % 4 === 3 && channel === 255);
  assert.ok(firstInk >= 3);
  pixels[firstInk - 3] ^= 1;
  fs.writeFileSync(targetPng, encodePng(w, h, pixels));

  const targetIndex = move.poses.findIndex(pose => pose.id === opts.pose);
  const aliasIndex = move.poses.findIndex(pose => pose.id === 'guard_04');
  const alias = move.poses[aliasIndex];
  move.poses[targetIndex] = { ...candidate.pose, file: sharedName };
  const paths = [targetPng, moveJsonPath, path.join(artDir, 'fighter.json')];
  const aliasNames = [sharedName];
  const alternateCase = 'SHARED_GUARD.png';
  if (fs.existsSync(path.join(moveDir, alternateCase))) aliasNames.push(alternateCase);
  const outDir = path.join(tmp, 'repair');
  for (const file of aliasNames) {
    move.poses[aliasIndex] = { ...candidate.pose, id: alias.id, celNumber: alias.celNumber, file };
    fs.writeFileSync(moveJsonPath, JSON.stringify(move));
    validateFighterDir(artDir, { allowPartial: true, expectedId: 'wiz' });
    const originalHashes = paths.map(sha256File);

    assert.throws(() => repairFrame({ ...opts, outDir }), /shared_guard\.png.*guard_04/);
    assert.equal(fs.existsSync(outDir), false);
    assert.throws(() => repairFrame({ ...opts, raw }), /shared_guard\.png.*guard_04/);
    assert.throws(() => registerFrame({ ...opts, input: raw }), /shared_guard\.png.*guard_04/);
    assert.deepEqual(paths.map(sha256File), originalHashes);
  }
});

test('T5 generation and registration preserve an existing index-derived cel slot', (t) => {
  const { tmp, artDir, moveDir, moveJsonPath, readMove, opts } = copyGuardSource(t);
  const move = readMove();
  const target = move.poses.find(pose => pose.id === opts.pose);
  const other = move.poses.find(pose => pose.celNumber === 4);
  delete target.celNumber;
  move.poses = move.poses.filter(pose => pose !== target && pose !== other);
  move.poses.splice(1, 0, { ...other, celNumber: 2 });
  move.poses.splice(3, 0, target);
  fs.writeFileSync(moveJsonPath, JSON.stringify(move));
  validateFighterDir(artDir, { allowPartial: true, expectedId: 'wiz' });

  const { manifest } = genFighter({
    rootDir: REPO_ROOT, artDir, fighter: 'wiz', moves: 'guard', poses: target.id, outDir: path.join(tmp, 'gen')
  });
  assert.equal(manifest.jobs[0].celNumber, 4);
  assert.equal(manifest.jobs[0].registeredOutputPath, path.join(moveDir, target.file));

  registerFrame({ ...opts, input: path.join(moveDir, other.file) });
  const updated = readMove();
  assert.deepEqual(updated.poses.map(pose => pose.id), move.poses.map(pose => pose.id));
  assert.equal(Object.hasOwn(updated.poses[3], 'celNumber'), false);
  assert.equal(updated.poses[1].celNumber, 2);
});
