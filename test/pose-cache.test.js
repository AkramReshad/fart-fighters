'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { test } = require('node:test');

function runCacheFixture(source) {
  const result = spawnSync('uv', [
    'run', '--no-project', '--python', '3.12', '--with', 'rtmlib', '--with', 'onnxruntime', '--with', 'numpy',
    'python3', '-c', `
from contextlib import redirect_stderr, redirect_stdout
from hashlib import sha256
from io import StringIO
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np
import onnxruntime as ort
import pose_telemetry as telemetry
from rtmlib import RTMPose, YOLOX

calls = []

class Capture:
    def __init__(self, name):
        seed, geometry = Path(name).read_bytes()
        self.tick = 0
        self.frames = []
        width = 960 if geometry else 240
        for tick in range(8):
            frame = np.zeros((96, width, 3), dtype=np.uint8)
            frame[:2, :2, 0] = seed + tick
            frame[:2, width // 2:width // 2 + 2, 0] = seed + tick + 20
            if tick == 3:
                frame[5:13, 5:13] = [0, 255, 0]
            self.frames.append(frame)

    def isOpened(self): return True
    def release(self): pass
    def get(self, _property): return len(self.frames)

    def set(self, _property, tick):
        self.tick = tick
        return True

    def read(self):
        if self.tick >= len(self.frames):
            return False, None
        frame = self.frames[self.tick]
        self.tick += 1
        return True, frame

class Session:
    def __init__(self, path_or_bytes, sess_options=None, *, providers):
        self.checkpoint = path_or_bytes if isinstance(path_or_bytes, bytes) else Path(path_or_bytes).read_bytes()
        self.providers = providers

    def get_providers(self): return self.providers
    def get_provider_options(self): return {name: {} for name in self.providers}

def detect(model, frame):
    marker = int(frame[0, 0, 0])
    width = frame.shape[1]
    calls.append(['detect', width, marker])
    if marker % 20 == 6:
        return np.empty((0, 4))
    boxes = [[15, 8, 105, 88]]
    if width >= 960:
        boxes.append([width // 2 + 15, 8, width // 2 + 105, 88])
    return np.array(boxes, dtype=np.float32)

def estimate(model, frame, bboxes):
    left, top, right, bottom = map(float, bboxes[0])
    marker = int(frame[0, 0, 0])
    calls.append(['pose', frame.shape[1], marker, left, top, right, bottom])
    portrait = right - left <= 0.75 * (bottom - top)
    points = np.zeros((len(bboxes), 133, 2), dtype=np.float32)
    hip_y = 55 + marker // 20 + model.session.checkpoint[0] % 3 + (8 if portrait else 0)
    points[:, :5] = [[50, 20], [70, 20], [55, 22], [65, 22], [60, 24]]
    points[:, [5, 6, 11, 12, 15, 16]] = [
        [50, 35], [70, 35], [50, hip_y], [70, hip_y], [46, 80], [74, 80]
    ]
    scores = np.full((len(bboxes), 133), 0.9, dtype=np.float32)
    if not portrait:
        points[:, 1, 0] = 85
        scores[:, :5] = 0.7
    return points, scores

def run(*options, input_path=None, cache_directory=None):
    calls.clear()
    out.unlink(missing_ok=True)
    stdout, stderr = StringIO(), StringIO()
    with redirect_stdout(stdout), redirect_stderr(stderr):
        status = telemetry.main([
            str(input_path or clip), '--cache-dir', str(cache_directory or cache), '--out', str(out), *options
        ])
    encoded = out.read_text() if out.exists() else None
    return {'status': status, 'calls': list(calls), 'encoded': encoded,
            'report': json.loads(encoded) if encoded is not None else None, 'error': stderr.getvalue()}

def replace_contents(file, content):
    original = file.stat()
    file.write_bytes(content)
    os.utime(file, ns=(original.st_atime_ns, original.st_mtime_ns))

with TemporaryDirectory() as tmp:
    directory = Path(tmp)
    clip = directory / 'wiz_guard_1x.mp4'
    clip.write_bytes(bytes([20, 0]))
    out = directory / 'result.json'
    cache = directory / 'cache'
    detector = directory / 'detector.onnx'
    detector.write_bytes(b'a')
    pose = directory / 'pose.onnx'
    pose.write_bytes(b'c')
    mode = {**telemetry.Wholebody.MODE['lightweight'], 'det': str(detector), 'pose': str(pose)}
    with (patch.object(telemetry.cv2, 'VideoCapture', Capture),
          patch.object(ort, 'InferenceSession', Session),
          patch.object(YOLOX, '__call__', detect),
          patch.object(RTMPose, '__call__', estimate),
          patch.dict(telemetry.Wholebody.MODE, {'lightweight': mode, 'balanced': {**mode}})):
${source}
`
  ], {
    cwd: path.join(__dirname, '..', 'tools', 'qc'),
    encoding: 'utf8',
    timeout: 30000
  });
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  return JSON.parse(result.stdout);
}

test('pose cache replays the same report without detector or portrait retry calls', () => {
  const { cold, warm, bypassed, disabledCreated } = runCacheFixture(`
        cold = run('--side', 'left')
        warm = run('--side', 'left')
        disabled = directory / 'disabled'
        bypassed = run('--side', 'left', '--no-cache')
        run('--side', 'left', '--no-cache', cache_directory=disabled)
        print(json.dumps({'cold': cold, 'warm': warm, 'bypassed': bypassed, 'disabledCreated': disabled.exists()}))
`);
  assert.equal(cold.status, 0, cold.error);
  assert.deepEqual(cold.calls.slice(0, 3), [
    ['detect', 120, 20], ['pose', 120, 20, 15, 8, 105, 88], ['pose', 120, 20, 30, 8, 90, 88]
  ]);
  assert.equal(cold.report.ticks[0].hip_y, 56);
  assert.equal(cold.report.ticks[0].head_scale, 0.25495);
  assert.equal(cold.report.ticks[6].interpolated, true);
  assert.equal(warm.status, cold.status, warm.error);
  assert.deepEqual(warm.calls, []);
  assert.equal(warm.encoded, cold.encoded);
  assert.deepEqual(bypassed.calls, cold.calls);
  assert.equal(bypassed.encoded, cold.encoded);
  assert.equal(disabledCreated, false);
});

test('pose cache reruns inference when a clip, crop or loaded model identity changes', () => {
  const { cold, changed, right, checkpoint, detector, modelMode, config, dependency } = runCacheFixture(`
        cold = run('--side', 'left')
        replace_contents(clip, bytes([40, 0]))
        changed = run('--side', 'left')
        right = run('--side', 'right')
        replace_contents(pose, b'd')
        checkpoint = run('--side', 'right')
        replace_contents(detector, b'b')
        detector_changed = run('--side', 'right')
        model_mode = run('--side', 'right', '--model-mode', 'balanced')
        mode['pose_input_size'] = (144, 192)
        config = run('--side', 'right')
        installed_version = telemetry.metadata.version
        with patch.object(telemetry.metadata, 'version',
                          side_effect=lambda name: '9999.0.0' if name == 'rtmlib' else installed_version(name)):
            dependency = run('--side', 'right')
        print(json.dumps({'cold': cold, 'changed': changed, 'right': right, 'checkpoint': checkpoint,
                          'detector': detector_changed, 'modelMode': model_mode, 'config': config,
                          'dependency': dependency}))
`);
  for (const [name, result, marker] of [
    ['original', cold, 20], ['clip bytes', changed, 40], ['crop', right, 60], ['pose checkpoint', checkpoint, 60],
    ['detector checkpoint', detector, 60], ['model mode', modelMode, 60], ['model config', config, 60],
    ['runtime dependency', dependency, 60]
  ]) {
    assert.equal(result.status, 0, `${name}: ${result.error}`);
    assert.deepEqual(result.calls[0], ['detect', 120, marker], name);
  }
  assert.notEqual(changed.report.captureEvidence.videoSha256, cold.report.captureEvidence.videoSha256);
  assert.equal(changed.report.ticks[0].hip_y, cold.report.ticks[0].hip_y + 1);
  assert.equal(right.report.side, 'right');
  assert.equal(right.report.ticks[0].hip_y, changed.report.ticks[0].hip_y + 1);
  assert.equal(checkpoint.report.ticks[0].hip_y, right.report.ticks[0].hip_y + 1);
});

test('pose cache replays automatic panel probes and keys inference on the actual decoded inputs', () => {
  const { cold, warm, differentDecode } = runCacheFixture(`
        wide = directory / 'wiz_guard.mp4'
        wide.write_bytes(bytes([20, 1]))
        cold = run(input_path=wide)
        warm = run(input_path=wide)

        class ShiftedPixels(Capture):
            def __init__(self, name):
                super().__init__(name)
                for frame in self.frames:
                    frame[:2, :2, 0] += 20

        with patch.object(telemetry.cv2, 'VideoCapture', ShiftedPixels):
            different = run(input_path=wide)
        print(json.dumps({'cold': cold, 'warm': warm, 'differentDecode': different}))
`);
  assert.equal(cold.status, 0, cold.error);
  assert.equal(cold.report.side, 'left');
  assert.deepEqual(cold.calls.slice(0, 6), [
    ['detect', 960, 20], ['detect', 960, 21], ['detect', 960, 22],
    ['detect', 960, 23], ['detect', 960, 24], ['detect', 480, 20]
  ]);
  assert.equal(warm.status, cold.status, warm.error);
  assert.deepEqual(warm.calls, []);
  assert.equal(warm.encoded, cold.encoded);
  assert.equal(differentDecode.status, 0, differentDecode.error);
  assert.equal(differentDecode.report.captureEvidence.videoSha256, cold.report.captureEvidence.videoSha256);
  assert.deepEqual(differentDecode.calls[0], ['detect', 960, 40]);
  assert.equal(differentDecode.report.ticks[0].hip_y, cold.report.ticks[0].hip_y + 1);
});

test('pose cache reapplies current visual and detection policies and sidecar evidence on hits', () => {
  const { cold, strict, sidecar, thresholds } = runCacheFixture(`
        cold = run()
        strict = run('--strict-visual')
        clip.with_name('wiz_guard_meta.json').write_text(json.dumps({'captureMode': 'draft', 'ticks': [
            {'tick': 3, 'moveTick': 9, 'poseMove': 'idle', 'poseId': 'revised_idle'}
        ]}))
        sidecar = run('--strict-visual')
        thresholds = run('--min-det-rate', '0.95')
        print(json.dumps({'cold': cold, 'strict': strict, 'sidecar': sidecar, 'thresholds': thresholds}))
`);
  assert.equal(cold.status, 0, cold.error);
  for (const result of [strict, sidecar, thresholds]) {
    assert.equal(result.status, 2, result.error);
    assert.deepEqual(result.calls, []);
  }
  assert.equal(strict.report.assertions.chroma_green_clean_pass, false);
  assert.equal(sidecar.report.assertions.capture_coverage_pass, false);
  assert.equal(sidecar.report.captureMode, 'draft');
  assert.match(sidecar.report.captureEvidence.sidecarSha256, /^[a-f0-9]{64}$/);
  const flag = sidecar.report.flaggedTicks.find(item => item.issue.startsWith('Chroma-green'));
  assert.deepEqual(flag, {
    move: 'idle', captureMove: 'guard', tick: 9, videoTick: 3, pose: 'revised_idle',
    issue: 'Chroma-green fringe detected (max_pixels=64)'
  });
  assert.equal(thresholds.report.assertions.hip_y_smooth_pass, false);
  assert.match(thresholds.report.flaggedTicks[0].issue, /Low detection rate \(7\/8/);
});

test('pose cache recomputes and repairs a damaged entry', () => {
  const { cold, partial, incomplete, repaired } = runCacheFixture(`
        cold = run()
        entry, = cache.glob('*.json')
        entry.write_text('{')
        partial = run()
        envelope = json.loads(entry.read_text())
        envelope['responses'] = dict.fromkeys(envelope['responses'], {'invalid': 'response'})
        payload = json.dumps(envelope['responses'], separators=(',', ':'), sort_keys=True).encode('ascii')
        envelope['checksum'] = sha256(envelope['identity'].encode('ascii') + payload).hexdigest()
        entry.write_text(json.dumps(envelope))
        incomplete = run()
        repaired = run()
        print(json.dumps({'cold': cold, 'partial': partial, 'incomplete': incomplete, 'repaired': repaired}))
`);
  assert.equal(cold.status, 0, cold.error);
  for (const result of [partial, incomplete]) {
    assert.equal(result.status, 0, result.error);
    assert.deepEqual(result.calls, cold.calls);
    assert.equal(result.encoded, cold.encoded);
  }
  assert.equal(repaired.status, 0, repaired.error);
  assert.deepEqual(repaired.calls, []);
  assert.equal(repaired.encoded, cold.encoded);
});

test('pose cache rejects an otherwise valid entry copied from a different model identity', () => {
  const { original, updated, substituted } = runCacheFixture(`
        original = run()
        original_entry, = cache.glob('*.json')
        replace_contents(pose, b'd')
        updated = run()
        updated_entry, = set(cache.glob('*.json')) - {original_entry}
        updated_entry.write_bytes(original_entry.read_bytes())
        substituted = run()
        print(json.dumps({'original': original, 'updated': updated, 'substituted': substituted}))
`);
  assert.equal(original.status, 0, original.error);
  assert.equal(updated.status, 0, updated.error);
  assert.equal(updated.report.ticks[0].hip_y, original.report.ticks[0].hip_y + 1);
  assert.equal(substituted.status, 0, substituted.error);
  assert.deepEqual(substituted.calls, updated.calls);
  assert.equal(substituted.encoded, updated.encoded);
});

test('pose cache write failures leave telemetry usable and no incomplete entry to replay', () => {
  const { cold, blocked, unavailable, leftovers, retry, warm } = runCacheFixture(`
        cold = run('--no-cache')
        blocked_path = directory / 'blocked-cache'
        blocked_path.write_text('not a directory')
        blocked = run(cache_directory=blocked_path)
        replace = os.replace

        def deny_cache_write(source, target):
            if Path(target).is_relative_to(cache):
                raise PermissionError('fixture denied cache publication')
            replace(source, target)

        with patch.object(os, 'replace', side_effect=deny_cache_write):
            unavailable = run()
        leftovers = [file.name for file in cache.rglob('*') if file.is_file()]
        retry, warm = run(), run()
        print(json.dumps({'cold': cold, 'blocked': blocked, 'unavailable': unavailable, 'leftovers': leftovers,
                          'retry': retry, 'warm': warm}))
`);
  assert.equal(cold.status, 0, cold.error);
  for (const result of [blocked, unavailable, retry]) {
    assert.equal(result.status, 0, result.error);
    assert.deepEqual(result.calls, cold.calls);
    assert.equal(result.encoded, cold.encoded);
  }
  assert.deepEqual(leftovers, []);
  assert.equal(warm.status, 0, warm.error);
  assert.deepEqual(warm.calls, []);
  assert.equal(warm.encoded, cold.encoded);
});

test('pose analysis cannot publish cache results when the clip changes during decoding', () => {
  const { changed, restored, original } = runCacheFixture(`
        original = run('--no-cache')

        def replace_during_open(name):
            Path(name).write_bytes(bytes([40, 0]))
            return Capture(name)

        with patch.object(telemetry.cv2, 'VideoCapture', side_effect=replace_during_open):
            changed = run()
        clip.write_bytes(bytes([20, 0]))
        restored = run()
        print(json.dumps({'changed': changed, 'restored': restored, 'original': original}))
`);
  assert.equal(original.status, 0, original.error);
  assert.equal(changed.status, 1);
  assert.equal(changed.encoded, null);
  assert.match(changed.error, /Capture video or tick sidecar changed during analysis/);
  assert.deepEqual(changed.calls[0], ['detect', 240, 40]);
  assert.equal(restored.status, 0, restored.error);
  assert.deepEqual(restored.calls, original.calls);
  assert.equal(restored.encoded, original.encoded);
});
