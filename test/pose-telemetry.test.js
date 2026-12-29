'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { test } = require('node:test');

function runTelemetryFixture(source) {
  const result = spawnSync('uv', [
    'run', '--no-project', '--python', '3.12', '--with', 'rtmlib', '--with', 'onnxruntime', '--with', 'numpy',
    'python3', '-c', source
  ], {
    cwd: path.join(__dirname, '..', 'tools', 'qc'),
    encoding: 'utf8',
    timeout: 30000
  });
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  return JSON.parse(result.stdout);
}

test('the CLI bounds both CPU inference sessions and restores runtime state after model startup fails', () => {
  const { active, success, failure, errors } = runTelemetryFixture(`
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import onnxruntime as ort
from onnxruntime.datasets import get_example
import pose_telemetry as telemetry

session_constructor = ort.InferenceSession
active = {}

def inspect_sessions(_clip, model, args):
    active.update(mode=args.model_mode, cvThreads=telemetry.cv2.getNumThreads(),
                  ffmpegThreads=os.environ.get('OPENCV_FFMPEG_THREADS'),
                  constructorRestored=ort.InferenceSession is session_constructor)
    for name, tool in [('detector', model.det_model), ('pose', model.pose_model)]:
        options = tool.session.get_session_options()
        active[name] = {
            'providers': tool.session.get_providers(),
            'intraOp': options.intra_op_num_threads,
            'interOp': options.inter_op_num_threads,
            'intraSpinning': options.get_session_config_entry('session.intra_op.allow_spinning'),
            'interSpinning': options.get_session_config_entry('session.inter_op.allow_spinning'),
        }
    return {'assertions': {'all_pass': True}}

telemetry.analyze_capture = inspect_sessions
errors = StringIO()
results = {}
with TemporaryDirectory() as tmp, redirect_stdout(StringIO()), redirect_stderr(errors):
    directory = Path(tmp)
    clip = directory / 'wiz_guard_1x.mp4'
    clip.touch()
    invalid_pose = directory / 'invalid_pose.onnx'
    invalid_pose.write_bytes(b'invalid')
    fixture_mode = {**telemetry.Wholebody.MODE['lightweight'], 'det': get_example('sigmoid.onnx')}
    os.environ['OPENCV_FFMPEG_THREADS'] = '7'
    for name, pose in [('success', get_example('mul_1.onnx')), ('failure', str(invalid_pose))]:
        out = directory / f'{name}.json'
        with patch.dict(telemetry.Wholebody.MODE, {'lightweight': {**fixture_mode, 'pose': pose}}):
            status = telemetry.main([str(clip), '--out', str(out)])
        results[name] = {
            'status': status, 'written': out.exists(),
            'constructorRestored': ort.InferenceSession is session_constructor,
            'ffmpegThreads': os.environ.get('OPENCV_FFMPEG_THREADS'),
        }
print(json.dumps({'active': active, 'errors': errors.getvalue(), **results}))
`);
  const boundedOptions = {
    providers: ['CPUExecutionProvider'],
    intraOp: 1, interOp: 1, intraSpinning: '0', interSpinning: '0'
  };
  assert.deepEqual(success, { status: 0, written: true, constructorRestored: true, ffmpegThreads: '7' }, errors);
  assert.deepEqual(active, {
    mode: 'lightweight', cvThreads: 1, ffmpegThreads: '1', constructorRestored: true,
    detector: boundedOptions, pose: boundedOptions
  });
  assert.deepEqual(failure, { status: 1, written: false, constructorRestored: true, ffmpegThreads: '7' });
  assert.match(errors, /POSE TELEMETRY ERROR: .*invalid_pose\.onnx/);
});

test('strict telemetry targets the worst chroma frame even when the pose detector misses every frame', () => {
  const { status, data } = runTelemetryFixture(`
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import pose_telemetry as telemetry

frames = [np.zeros((16, 16, 3), dtype=np.uint8) for _ in range(5)]
frames[1][6:8, 6:8] = [0, 255, 0]
frames[3][6:14, 6:14] = [0, 255, 0]

class Capture:
    def __init__(self, _path):
        self.frames = iter(frames)

    def isOpened(self):
        return True

    def read(self):
        frame = next(self.frames, None)
        return frame is not None, frame

    def release(self):
        pass

class MissingPoseDetector:
    def __init__(self, **_options):
        pass

    def det_model(self, _frame):
        return []

telemetry.cv2.VideoCapture = Capture
telemetry.Wholebody = MissingPoseDetector

with TemporaryDirectory() as tmp:
    directory = Path(tmp)
    video = directory / 'wiz_walk_stop_1x.mp4'
    video.touch()
    (directory / 'wiz_walk_stop_meta.json').write_text(json.dumps({'ticks': [
        {'tick': 3, 'moveTick': 2, 'poseMove': 'walk', 'poseId': 'walk_02'}
    ]}))
    status = telemetry.main([str(video), '--strict-visual'])
    data = json.loads((directory / 'pose_telemetry.json').read_text())
    print(json.dumps({'status': status, 'data': data}))
`);
  assert.equal(status, 2);
  assert.equal(data.input, 'wiz_walk_stop_1x.mp4');
  assert.equal(data.detectedFrames, 0);
  assert.equal(data.assertions.chroma_green_clean_pass, false);
  assert.equal(data.metrics.chroma_green_max_pixels, 64);
  assert.equal(data.metrics.chroma_green_max_tick, 3);
  assert.deepEqual(data.flaggedTicks.find(flag => flag.issue.startsWith('Chroma-green')), {
    move: 'walk',
    captureMove: 'walk_stop',
    tick: 2,
    videoTick: 3,
    pose: 'walk_02',
    issue: 'Chroma-green fringe detected (max_pixels=64)'
  });
});

test('strict special telemetry isolates encoded actor pixels and retains true edge spill and palette flashes', () => {
  const { actor, legacy, dirty, unsegmented } = runTelemetryFixture(`
import base64
import json
import zlib
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import pose_telemetry as telemetry

height, width = 32, 64
shape = (height, width)
frames = []
ticks = []
for tick in range(10):
    frame = np.zeros((*shape, 3), dtype=np.uint8)
    bits = np.zeros(shape, dtype=np.uint8)
    if tick != 1:
        bits[8:24, 5:15] = 1
        frame[8:24, 5:15] = [180, 70, 30] if tick < 5 else [20, 100, 200]
    if tick == 3:
        frame[8:27, 19:30] = [0, 255, 0]
    frames.append(frame)
    ticks.append({
        'tick': tick, 'moveTick': tick + 8, 'poseId': f'special_{tick:02}',
        'segment': 'sn' if tick < 5 else 'ss',
        'activeMove': 'wiz_sn' if tick < 5 else 'wiz_ss',
        'actorMatte': base64.b64encode(zlib.compress(np.packbits(bits).tobytes())).decode(),
    })

class Capture:
    def __init__(self, _path): self.frames = iter(frames)
    def isOpened(self): return True
    def read(self):
        frame = next(self.frames, None)
        return frame is not None, frame
    def release(self): pass

class Detector:
    def det_model(self, _frame): return []

telemetry.cv2.VideoCapture = Capture
with TemporaryDirectory() as tmp:
    clip = Path(tmp) / 'wiz_specials_1x.mp4'
    sidecar = clip.with_name('wiz_specials_meta.json')
    header = {'encoding': 'zlib-bitmask-v1', 'width': width, 'height': height}

    def analyze(data):
        sidecar.write_text(json.dumps(data))
        report = telemetry.analyze_video(clip, Detector(), 'auto', 'left', 0.5, strict_visual=True)
        return {key: report[key] for key in ('assertions', 'metrics', 'flaggedTicks')}

    actor = analyze({'actorMatte': header, 'ticks': ticks})
    legacy = analyze({'ticks': [{key: value for key, value in tick.items() if key != 'actorMatte'} for tick in ticks]})
    unsegmented = analyze({'actorMatte': header, 'ticks': [
        {key: value for key, value in tick.items() if key != 'segment'} for tick in ticks
    ]})
    frames[7][8:24, 5:15] = [230, 20, 10]
    frames[7][8:24, 5:7] = [0, 255, 0]
    dirty = analyze({'actorMatte': header, 'ticks': ticks})
    print(json.dumps({'actor': actor, 'legacy': legacy, 'dirty': dirty, 'unsegmented': unsegmented}))
`);
  assert.equal(actor.metrics.visual_sample_scope, 'actor_matte');
  assert.deepEqual(actor.metrics.visual_active_segments, ['sn', 'ss']);
  assert.equal(actor.metrics.chroma_green_max_pixels, 0);
  assert.equal(actor.metrics.palette_flicker_max_delta, 0);
  assert.equal(actor.assertions.chroma_green_clean_pass, true);
  assert.equal(actor.assertions.palette_flicker_pass, true);
  assert.equal(legacy.metrics.chroma_green_max_pixels, 209);
  assert.equal(legacy.assertions.chroma_green_clean_pass, false);
  assert.equal(unsegmented.assertions.palette_flicker_pass, false);
  assert.equal(dirty.metrics.chroma_green_max_pixels, 32);
  assert.equal(dirty.assertions.chroma_green_clean_pass, false);
  assert.equal(dirty.assertions.palette_flicker_pass, false);
  assert.deepEqual(dirty.flaggedTicks.slice(-2).map(({ tick, videoTick, pose }) => ({ tick, videoTick, pose })), [
    { tick: 15, videoTick: 7, pose: 'special_07' },
    { tick: 15, videoTick: 7, pose: 'special_07' }
  ]);
});

test('declared actor mattes must match capture geometry and include valid visible actor samples', () => {
  const failures = runTelemetryFixture(`
import base64
from contextlib import redirect_stderr
from io import StringIO
import json
import zlib
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import pose_telemetry as telemetry

class Capture:
    def __init__(self, _path): self.frames = iter([np.zeros((16, 32, 3), dtype=np.uint8)] * 3)
    def isOpened(self): return True
    def read(self):
        frame = next(self.frames, None)
        return frame is not None, frame
    def release(self): pass

class Detector:
    def __init__(self, **_options): pass
    def det_model(self, _frame): return []

telemetry.cv2.VideoCapture = Capture
telemetry.Wholebody = Detector
with TemporaryDirectory() as tmp:
    clip = Path(tmp) / 'wiz_specials_1x.mp4'
    clip.touch()
    sidecar = clip.with_name('wiz_specials_meta.json')
    header = {'encoding': 'zlib-bitmask-v1', 'width': 32, 'height': 16}
    visible = zlib.compress(bytes([255]) * 64)
    encoded = base64.b64encode(visible).decode()
    empty = base64.b64encode(zlib.compress(bytes(64))).decode()
    cases = {
        'geometry': ({**header, 'width': 31}, [encoded] * 3),
        'missing': (header, [encoded, None, encoded]),
        'truncated': (header, [encoded, base64.b64encode(visible[:-1]).decode(), encoded]),
        'excess': (header, [encoded, base64.b64encode(zlib.compress(bytes(65536))).decode(), encoded]),
        'invisible': (header, [empty] * 3),
    }
    results = {}
    for name, (spec, payloads) in cases.items():
        sidecar.write_text(json.dumps({'actorMatte': spec, 'ticks': [
            {'tick': tick, 'actorMatte': payload} for tick, payload in enumerate(payloads)
        ]}))
        output = Path(tmp) / f'{name}.json'
        err = StringIO()
        with redirect_stderr(err):
            status = telemetry.main([str(clip), '--side', 'left', '--strict-visual', '--out', str(output)])
        results[name] = {'status': status, 'written': output.exists(), 'error': err.getvalue()}
    print(json.dumps(results))
`);
  for (const [key, message] of [
    ['geometry', /Actor matte must describe the encoded capture/],
    ['missing', /Invalid actor matte at capture tick 1/],
    ['truncated', /Invalid actor matte at capture tick 1/],
    ['excess', /Invalid actor matte at capture tick 1/],
    ['invisible', /Actor matte contains no visible actor samples/]
  ]) {
    assert.equal(failures[key].status, 1);
    assert.equal(failures[key].written, false);
    assert.match(failures[key].error, message);
  }
});

test('strict merge gates special visuals and maps flags using the current capture sidecar', () => {
  const { strict, ordinary, missing, statuses, evidence } = runTelemetryFixture(`
import hashlib
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory

import pose_telemetry as telemetry

def passing_move(move, clip):
    return {'move': move, 'input': str(clip), 'assertions': {
        'ankle_stance_lock_pass': True,
        'hip_y_smooth_pass': True,
        'stride_alternation_pass': True,
        'head_scale_stable_pass': True,
        'all_pass': True,
    }, 'metrics': {'chroma_green_max_pixels': 0, 'palette_flicker_max_delta': 0}, 'flaggedTicks': []}

telemetry.Wholebody = lambda **_options: None
telemetry.analyze_video = lambda clip, *_args, **_options: passing_move('jab', clip)

with TemporaryDirectory() as tmp:
    directory = Path(tmp) / 'capture'
    directory.mkdir()
    (directory / 'wiz_jab_1x.mp4').touch()
    previous = Path(tmp) / 'previous_take'
    previous.mkdir()
    (previous / 'wiz_specials_meta.json').write_text(json.dumps({'ticks': [
        {'tick': 6, 'moveTick': 5, 'poseId': 'unrelated_pose'},
    ]}))
    special = passing_move('specials', previous / 'wiz_specials_1x.mp4')
    special['assertions'].update(hip_y_smooth_pass=False, all_pass=False)
    special['flaggedTicks'] = [{'move': 'specials', 'tick': 0, 'issue': 'Hip vertical discontinuity'}]
    special['metrics'] = {
        'chroma_green_max_pixels': 64,
        'chroma_green_max_tick': 6,
        'chroma_green_ticks': [1, 6],
        'palette_flicker_max_delta': 38.0,
        'palette_flicker_tick': 8,
    }
    sidecar = directory / 'wiz_specials_meta.json'
    sidecar.write_text(json.dumps({'ticks': [
        {'tick': 6, 'moveTick': 2, 'poseMove': 'sn', 'poseId': 'sn_02'},
        {'tick': 8, 'moveTick': 3, 'poseMove': 'ss', 'poseId': 'ss_03'},
    ]}))
    evidence = {'videoSha256': 'a' * 64, 'sidecarSha256': hashlib.sha256(sidecar.read_bytes()).hexdigest()}
    special['captureEvidence'] = evidence
    out = directory / 'pose_telemetry.json'
    out.write_text(json.dumps({'moves': {'specials': special}}))
    args = ['--input', str(directory), '--moves', 'jab', '--merge']
    fail_status = telemetry.main(args + ['--strict-visual'])
    strict = json.loads(out.read_text())
    cwd = Path.cwd()
    try:
        os.chdir(directory.parent)
        pass_status = telemetry.main(['--input', 'capture', '--moves', 'jab', '--merge'])
    finally:
        os.chdir(cwd)
    ordinary = json.loads(out.read_text())
    del ordinary['moves']['specials']['metrics']
    out.write_text(json.dumps(ordinary))
    missing_status = telemetry.main(args + ['--strict-visual'])
    missing = json.loads(out.read_text())
    print(json.dumps({'strict': strict, 'ordinary': ordinary, 'missing': missing,
                      'statuses': [fail_status, pass_status, missing_status], 'evidence': evidence}))
`);
  assert.deepEqual(statuses, [2, 0, 2]);
  const visualFlags = [
    { move: 'sn', captureMove: 'specials', tick: 2, videoTick: 6, pose: 'sn_02',
      issue: 'Chroma-green fringe detected (max_pixels=64)' },
    { move: 'ss', captureMove: 'specials', tick: 3, videoTick: 8, pose: 'ss_03',
      issue: 'Palette flicker detected (max_delta=38.00)' }
  ];
  const biomechanicsFlag = { move: 'specials', tick: 0, issue: 'Hip vertical discontinuity' };
  assert.equal(strict.input, 'capture');
  assert.equal(strict.moves.jab.input, 'wiz_jab_1x.mp4');
  assert.equal(strict.moves.specials.input, 'wiz_specials_1x.mp4');
  assert.deepEqual(strict.moves.specials.captureEvidence, evidence);
  assert.equal(strict.assertions.hip_y_smooth_pass, true);
  assert.equal(strict.assertions.chroma_green_clean_pass, false);
  assert.equal(strict.assertions.palette_flicker_pass, false);
  assert.deepEqual(strict.flaggedTicks, visualFlags);
  assert.deepEqual(strict.moves.specials.flaggedTicks, [biomechanicsFlag, ...visualFlags]);
  assert.equal(ordinary.moves.jab.input, 'capture/wiz_jab_1x.mp4');
  assert.deepEqual(ordinary.flaggedTicks, []);
  assert.deepEqual(ordinary.moves.specials.flaggedTicks, [biomechanicsFlag]);
  assert.equal(ordinary.assertions.all_pass, true);
  assert.equal('chroma_green_clean_pass' in ordinary.moves.specials.assertions, false);
  assert.equal('palette_flicker_pass' in ordinary.moves.specials.assertions, false);
  assert.equal(missing.assertions.chroma_green_clean_pass, false);
  assert.equal(missing.assertions.palette_flicker_pass, false);
  assert.deepEqual(missing.flaggedTicks, []);
});

test('telemetry rechecks misplaced head landmarks on wide poses and still flags actual head shrinkage', () => {
  const { stable, shrinks } = runTelemetryFixture(`
import json
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np
import pose_telemetry as telemetry

def video_capture(_path):
    capture = Mock()
    capture.isOpened.return_value = True
    capture.read.side_effect = [
        (True, np.full((200, 300, 3), tick, dtype=np.uint8)) for tick in range(12)
    ] + [(False, None)]
    return capture

class PoseDetector:
    def __init__(self, shrinks):
        self.shrinks = shrinks

    def det_model(self, _frame):
        return np.array([[50., 10., 250., 190.]])

    def pose_model(self, frame, bboxes):
        tick = frame[0, 0, 0]
        left, top, right, bottom = bboxes[0]
        portrait = right - left <= 0.75 * (bottom - top)
        keypoints = np.zeros((133, 2))
        scores = np.full(133, 0.9)
        keypoints[[5, 6, 11, 12, 15, 16]] = [[130, 70], [160, 70], [130, 120], [160, 120], [135, 180], [155, 180]]
        size = 12 if self.shrinks and 3 <= tick <= 8 else 30
        keypoints[:5] = [[150 + dx, 40] for dx in (0, size, size * 0.2, size * 0.4, size * 0.6)]
        if portrait:
            scores[:5] = 0.75
        elif 3 <= tick <= 8:
            keypoints[:5] = [[105, 73], [235, 72], [108, 73], [110, 72], [107, 74]]
            scores[:5] = 0.5
        return keypoints[None, ...], scores[None, ...]

with patch.object(telemetry.cv2, 'VideoCapture', video_capture):
    stable = telemetry.analyze_video(Path('wiz_kick_1x.mp4'), PoseDetector(False), 'kick', 'full', 0.5)
    shrinks = telemetry.analyze_video(Path('wiz_kick_1x.mp4'), PoseDetector(True), 'kick', 'full', 0.5)
    print(json.dumps({'stable': stable, 'shrinks': shrinks}))
`);
  assert.equal(stable.assertions.all_pass, true);
  assert.equal(stable.ticks[4].head_scale, 0.16667);
  assert.equal(shrinks.assertions.head_scale_stable_pass, false);
  assert.equal(shrinks.metrics.head_scale_ratio, 2.5);
  assert.equal(shrinks.ticks[4].head_scale, 0.06667);
});

test('dense face landmarks distinguish misplaced measurements from shrinkage across crop views', () => {
  const { stable, shrunk, shrunkCropSwitch, stableMismatchedViews, shrunkMismatchedViews } = runTelemetryFixture(`
import json
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np
import pose_telemetry as telemetry

class PoseDetector:
    def __init__(self, shrink=False, portrait_gap=False, mismatched_views=False):
        self.shrink = shrink
        self.portrait_gap = portrait_gap
        self.mismatched_views = mismatched_views

    def det_model(self, frame):
        if self.mismatched_views and not 5 <= int(frame[0, 0, 0]) < 11:
            return np.array([[90., 10., 210., 190.]])
        return np.array([[40., 10., 260., 190.]])

    def pose_model(self, frame, bboxes):
        tick = int(frame[0, 0, 0])
        portrait = np.isclose(bboxes[0, 2] - bboxes[0, 0], 135)
        changed = 5 <= tick < 11
        points = np.zeros((133, 2))
        scores = np.full(133, 0.55)
        points[[5, 6, 11, 12, 15, 16]] = [[125, 70], [165, 70], [125, 120], [165, 120], [130, 180], [160, 180]]
        # The coarse ear/nose labels jump between features at high confidence.
        points[:5] = [[140, 38], [145, 36], [150, 37], [152, 38], [160 if changed else 191, 39]]
        angle = np.linspace(0, 2 * np.pi, 68, endpoint=False)
        scale = (1.3 if portrait and not self.mismatched_views else 1) * (0.45 if self.shrink and changed else 1)
        x, y = 150, 38
        if self.mismatched_views and changed and not portrait:
            x, y, scale = 80, 64, 2
        points[23:91] = np.column_stack((x + 22 * scale * np.cos(angle), y + 14 * scale * np.sin(angle)))
        points[91] = [280, 175]
        if portrait and changed and self.portrait_gap:
            scores[23:91] = 0.2
        return points[None, ...], scores[None, ...]

def take(**options):
    cap = Mock()
    cap.isOpened.return_value = True
    cap.set.return_value = False
    cap.read.side_effect = [(True, np.full((200, 300, 3), tick, dtype=np.uint8)) for tick in range(16)] + [(False, None)]
    with patch.object(telemetry.cv2, 'VideoCapture', return_value=cap):
        report = telemetry.analyze_video(Path('hip_kick_1x.mp4'), PoseDetector(**options), 'kick', 'full', 0.5)
    return {'passed': report['assertions']['head_scale_stable_pass'],
            'faceSamples': report['metrics']['head_face_samples'], 'ratio': report['metrics']['head_scale_ratio']}

print(json.dumps({'stable': take(portrait_gap=True), 'shrunk': take(shrink=True),
                  'shrunkCropSwitch': take(shrink=True, portrait_gap=True),
                  'stableMismatchedViews': take(mismatched_views=True),
                  'shrunkMismatchedViews': take(shrink=True, mismatched_views=True)}))
`);
  assert.deepEqual(stable, { passed: true, faceSamples: 16, ratio: 1 });
  assert.deepEqual(stableMismatchedViews, { passed: true, faceSamples: 16, ratio: 1 });
  for (const result of [shrunk, shrunkCropSwitch, shrunkMismatchedViews]) {
    assert.equal(result.passed, false);
    assert.equal(result.faceSamples, 16);
    assert.ok(Math.abs(result.ratio - 1 / 0.45) < 0.001);
  }
});

test('face pixels corroborate held landmark errors and keep brief, sustained, and occluded shrink flags', () => {
  const { stable, misplaced, briefShrink, shrunk, occluded, hinted, hintedBrief, hintedHeld, rightPanel } = runTelemetryFixture(`
import json
from pathlib import Path
from unittest.mock import patch

import numpy as np
import pose_telemetry as telemetry

rng = np.random.default_rng(12)
head = rng.integers(55, 246, (14, 18, 3), dtype=np.uint8).repeat(4, axis=0).repeat(4, axis=1)

def take(actual, hints=False, side='full'):
    def detector_outlier(tick):
        return tick == 10 if actual == 'single_shrink' else 7 <= tick < 14

    def video_frame(tick):
        changed = detector_outlier(tick)
        shape = (720, 1280, 3) if hints else (280, 320, 3)
        panel = 640 if side == 'right' else 0
        image = np.zeros(shape, dtype=np.uint8)
        image[0, panel] = tick
        shrunk = changed and (actual in ('shrink', 'single_shrink') or (actual == 'brief_shrink' and tick == 10))
        face = head[::2, ::2] if shrunk else head
        y, x = np.array(face.shape[:2]) // 2
        if not changed or actual != 'occluded':
            image[65 - y:65 + y, panel + 148 - x:panel + 148 + x] = face
        return image

    class Capture:
        def __init__(self, _path): self.position = 0
        def isOpened(self): return True
        def set(self, _property, value):
            self.position = int(value)
            return True
        def read(self):
            tick = self.position
            self.position += 1
            return (True, video_frame(tick)) if tick < 20 else (False, None)
        def release(self): pass

    class Detector:
        def det_model(self, _frame):
            return np.array([[94, 27, 202, 207]], dtype=float)
        def pose_model(self, frame, bboxes):
            tick = int(frame[0, 0, 0])
            changed = detector_outlier(tick)
            points = np.zeros((133, 2), dtype=float)
            points[:5] = [[148, 65], [143, 64], [152, 64], [128, 66], [167, 66]]
            points[5:7] = [[126, 106], [168, 106]]
            points[11:13] = [[122, 148], [173, 148]]
            points[15:17] = [[119, 198], [180, 198]]
            angle = np.linspace(0, 2 * np.pi, 68, endpoint=False)
            scale = 0.45 if changed else 1
            center_y = 35 if changed and actual == 'misplaced' else 65
            if hints and (changed or tick in (6, 14)):
                center_y = 120
                points[:5, 1] += 55
            points[23:91] = np.column_stack((148 + 28 * scale * np.cos(angle), center_y + 21 * scale * np.sin(angle)))
            return points[None], np.full((1, 133), 0.9)

    sidecar = {'ticks': [{'tick': tick, 'headCenter': [148, 65]} for tick in range(20)]} if hints else {}
    with patch.object(telemetry.cv2, 'VideoCapture', Capture), patch.object(telemetry, 'read_move_sidecar', return_value=sidecar):
        report = telemetry.analyze_video(Path('wiz_kick_1x.mp4'), Detector(), 'kick', side, 0.5)
    return {'assertions': report['assertions'], 'metrics': report['metrics'], 'ticks': report['ticks']}

print(json.dumps({'stable': take('stable'), 'misplaced': take('misplaced'),
                  'briefShrink': take('brief_shrink'),
                  'shrunk': take('shrink'), 'occluded': take('occluded'),
                  'hinted': take('stable', hints=True, side='left'),
                  'hintedBrief': take('single_shrink', hints=True, side='left'),
                  'hintedHeld': take('shrink', hints=True, side='left'),
                  'rightPanel': take('stable', hints=True, side='right')}))
`);
  assert.equal(stable.assertions.head_scale_stable_pass, true);
  assert.ok(stable.metrics.head_scale_ratio_raw > 2);
  assert.ok(stable.metrics.head_scale_ratio < 1.1);
  assert.ok(stable.ticks[7].head_scale < stable.ticks[6].head_scale / 2);
  assert.equal(misplaced.assertions.head_scale_stable_pass, true);
  assert.equal(misplaced.metrics.head_pixel_corroboration.length, 7);
  assert.equal(hinted.assertions.head_scale_stable_pass, true);
  assert.deepEqual(hinted.metrics.head_pixel_corroboration[0].references.map(ref => ref.tick), [5, 15]);
  for (const rejected of [briefShrink, shrunk, occluded, hintedBrief, hintedHeld, rightPanel]) {
    assert.equal(rejected.assertions.head_scale_stable_pass, false);
  }
});

test('rendered head proof searches distinct drawings within one action and uses the first measured geometry', () => {
  const { stable, reset, nextSegment, resized, crowded } = runTelemetryFixture(`
import json
from unittest.mock import patch
import numpy as np
import pose_telemetry as telemetry

def take(scenario):
    measured = np.full(32, 0.1)
    measured[16] = .35
    positions = np.array([80., 80.])
    valid = {2, 14, 15, 16, 17, 18, 19, 20, 21}
    detections = [
        {'rendered_head': positions, 'face_center': positions} if tick in valid else None
        for tick in range(len(measured))
    ]
    names = {2: 'return:1', 14: 'obstructed:1', 15: 'obstructed:1', 16: 'return:1',
             17: 'turn:1', 18: 'turn:1', 19: 'recover:1', 20: 'recover:1', 21: 'recover:2'}
    ticks = {tick: {'cel': names.get(tick), 'activeMove': 'jab2', 'actionTick': tick, 'segment': 'ss'}
             for tick in range(len(measured))}
    if scenario == 'reset':
        for tick in range(12):
            ticks[tick].update(activeMove='jab', actionTick=tick)
    if scenario == 'segment':
        for tick in range(17, len(measured)):
            ticks[tick]['segment'] = 'sd'
    if scenario == 'crowded':
        ticks[18]['cel'], ticks[19]['cel'], ticks[20]['cel'] = 'turn:2', 'turn:3', 'turn:4'

    def pixels(_source, reference, _centers, _height):
        if scenario == 'resized' and reference == 15:
            return 0.45, 21
        if reference == 2 or (reference == 19 and scenario != 'crowded') or reference == 21:
            return 1.0, 21
        return None

    with patch.object(telemetry, 'register_face', pixels):
        proof = telemetry.corroborate_head_scale(
            measured.copy(), measured, measured, detections, lambda tick: tick, 240, ticks
        )
    return [item['tick'] for item in proof[0]['references']] if proof else []

print(json.dumps({'stable': take('stable'), 'reset': take('reset'), 'nextSegment': take('segment'),
                  'resized': take('resized'), 'crowded': take('crowded')}))
`);
  assert.deepEqual(stable, [2, 19]);
  for (const rejected of [reset, nextSegment, resized, crowded]) assert.deepEqual(rejected, []);
});

function runWalkTelemetryFixtures(source) {
  return runTelemetryFixture(`
import base64
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import numpy as np
import pose_telemetry as telemetry

def jump_scale(tick):
    return {0: 1.07, 1: 1.05, 16: 0.93, 17: 0.95}.get(tick, 1)

def tuck_progress(tick):
    return max(0, min(1, (12 - tick) / 8)) if tick else 0

def analyze(ankles, move='walk_fwd', camera=None, roots=None, hip_pop=False, landing=None, takeoff=None,
            cels=None, crouch=None, contact=None, soles=None, hip_offsets=None, masks=None, shoulder_offsets=None):
    early_recovery = bool(crouch and crouch.startswith('early'))
    rise_tick = 10 if early_recovery else 12
    shape = (720, 1280, 3) if masks is not None else (120, 240, 3)
    frames = [np.full(shape, tick, dtype=np.uint8) for tick in range(len(ankles))]
    if crouch:
        for frame, feet in zip(frames, ankles):
            for x, _ in feet:
                frame[102:109, x - 5:x + 5] = (80, 140, 185)
    if soles is not None:
        for frame, contacts in zip(frames, soles):
            for x in contacts:
                frame[102:109, max(0, x - 5):x + 5] = (80, 140, 185)
    capture = Mock()
    capture.isOpened.return_value = True
    capture.read.side_effect = [(True, frame) for frame in frames] + [(False, None)]

    class PoseDetector:
        def det_model(self, frame):
            return np.array([[40., 10., 110., 110.]])

        def pose_model(self, frame, bboxes):
            tick = int(frame[0, 0, 0])
            feet = np.array(ankles[tick], dtype=float)
            if camera:
                offset, scale = camera(tick)
                feet[:, 0] = feet[:, 0] * scale + offset
            keypoints = np.zeros((133, 2))
            keypoints[:5] = [[60, 20], [80, 20], [63, 22], [77, 22], [70, 24]]
            keypoints[[5, 6, 11, 12]] = [[60, 38], [80, 38], [60, 68], [80, 68]]
            if hip_offsets is not None:
                keypoints[11:13, 1] += hip_offsets[tick]
            if shoulder_offsets is not None:
                keypoints[5:7, 1] += shoulder_offsets[tick]
            controlled_rise = early_recovery or crouch in ('recovery', 'guard_rise')
            if crouch and tick >= 4 and (not controlled_rise or tick < rise_tick):
                keypoints[11:13, 1] += 4 if crouch == 'staged' and tick == 4 else 22
                if crouch != 'hip_only':
                    keypoints[5:7, 1] += 4 if crouch == 'staged' and tick == 4 else 20
            if tick >= rise_tick:
                if crouch == 'early_overshoot':
                    keypoints[[5, 6, 11, 12], 1] -= 12
                if crouch == 'early_hip_only':
                    keypoints[5:7, 1] += 20
            if contact:
                keypoints[11:13, 1] -= 20
                if 8 <= tick < 11:
                    compression = 32 if contact == 'excessive' else 16
                    keypoints[11:13, 1] += compression
                    keypoints[5:7, 1] += compression - 2
            if roots:
                scale = jump_scale(tick)
                keypoints[:13, 1] = (keypoints[:13, 1] - 100) * scale + 100 + roots[tick] - 612
                if takeoff:
                    keypoints[11:13, 1] -= 21 * scale * tuck_progress(tick)
                    if takeoff == 'tuck':
                        keypoints[5:7, 1] -= 20 * scale * tuck_progress(tick)
                if hip_pop and 15 <= tick < 15 + hip_pop:
                    keypoints[11:13, 1] += 18
                rise = landing in ('rise', 'settled_rise')
                if landing and tick >= 16 and (not rise or tick < 18):
                    keypoints[11:13, 1] += 18 * scale
                    if landing != 'hip_only':
                        keypoints[5:7, 1] += 16 * scale
            keypoints[15:17] = feet
            return keypoints[None, ...], np.full((1, 133), 0.9)

    with TemporaryDirectory() as tmp:
        clip = Path(tmp) / f'fighter_{move}_1x.mp4'
        ticks = []
        for tick in range(len(frames)):
            entry = {'tick': tick, 'poseMove': 'walk', 'poseId': f'walk_{tick % 16 + 1:02}',
                     'moveTick': tick % 16}
            if cels:
                entry['cel'] = cels[tick]
            if soles is not None:
                entry.update(rootY=111, grounded=True, panels={'candidate': {'xOffset': 0, 'xScale': 1}})
            if crouch:
                rising = early_recovery or crouch in ('recovery', 'guard_rise')
                guard_again = 14 if early_recovery or crouch == 'recovery' else 12
                lowered = tick >= 4 and crouch != 'guard_drop' and (not rising or tick < guard_again)
                alias = crouch == 'alias_guard' and tick == 3
                acting = alias or (lowered and (not rising or tick < (11 if early_recovery else 10)))
                striking = 8 <= tick < 11 if contact else tick == (10 if crouch == 'early_strike' else 8)
                entry.update(rootY=111, grounded=True, poseMove='cp' if lowered else (None if alias else 'guard'),
                             activeMove='cp' if acting else None,
                             actionTick=tick - 4 if acting and early_recovery else (0 if alias else None),
                             strikeActive=acting and striking,
                             panels={'candidate': {'xOffset': 0, 'xScale': 1}})
            if roots:
                grounded = roots[tick] == 612
                recovery = (landing == 'rise' and tick < 19) or (landing == 'settled_rise' and tick < 18)
                pose = 'guard' if grounded and not recovery else 'jump'
                entry.update(rootY=roots[tick], grounded=grounded, poseMove=pose,
                             poseId=f'{pose}_{tick + 1:02}', renderRootY=100 + roots[tick] - 612,
                             renderScaleY=jump_scale(tick))
            if camera:
                offset, scale = camera(tick)
                entry['panels'] = {'candidate': {'xOffset': offset, 'xScale': scale}}
            if masks is not None and masks[tick] is not None:
                entry['soleMask'] = masks[tick]
            ticks.append(entry)
        sidecar = {'ticks': ticks}
        if masks is not None:
            sidecar['soleMaskFormat'] = 'alpha160-640x10-msb-v1'
        clip.with_name(f'fighter_{move}_meta.json').write_text(json.dumps(sidecar))
        with patch.object(telemetry.cv2, 'VideoCapture', return_value=capture):
            report = telemetry.analyze_video(clip, PoseDetector(), move, 'left' if masks is not None else 'full', 0.5)
        return {key: report[key] for key in ('assertions', 'metrics', 'flaggedTicks')}

${source}
`);
}

test('walk telemetry preserves a recurring one-tick stride extremum while rejecting an isolated spike', () => {
  const { repeated, spike } = runWalkTelemetryFixtures(`
pattern = [41, 41, 45, 45, 45, 47, 47, 54, 46, 43, 43, 41]
cels = [f'walk:{tick % 12 + 1}' for tick in range(48)]

def take(widths):
    return analyze([((35, 100), (35 + width, 100)) for width in widths], move='walk_back', cels=cels)

spike = pattern.copy()
spike[7] = 46
print(json.dumps({'repeated': take(pattern * 4), 'spike': take(pattern + spike * 3)}))
`);
  assert.equal(repeated.assertions.all_pass, true);
  assert.equal(repeated.metrics.stride_ptp_norm, 0.13);
  assert.equal(repeated.metrics.stride_repeated_cels_range_norm, 0.13);
  assert.equal(spike.assertions.stride_alternation_pass, false);
  assert.ok(spike.metrics.stride_ptp_norm < 0.08);
});

test('a one-pixel break in a boot still identifies its planted support', () => {
  const { planted, shifted, shiftedNearNoise } = runTelemetryFixture(`
import json
import numpy as np
import pose_telemetry as telemetry

sample = {'rootY': 100, 'grounded': True, 'panels': {'candidate': {'xOffset': 0, 'xScale': 1}}}

def boot(left, split=False, speck=False):
    frame = np.zeros((110, 120, 3), dtype=np.uint8)
    frame[91:98, left:left + 34] = (70, 145, 215)
    if split:
        frame[91:98, left + 8] = 0
    if speck:
        frame[91:98, left + 35:left + 38] = (70, 145, 215)
    return telemetry.floor_sole_spans(frame, sample, 100)

before = boot(30, split=True)
tolerance = 100 * telemetry.STANCE_LOCK_RADIUS
print(json.dumps({
    'planted': telemetry.planted_sole(before, boot(30), tolerance),
    'shifted': telemetry.planted_sole(before, boot(37), tolerance),
    'shiftedNearNoise': telemetry.planted_sole(boot(30, speck=True), boot(33), tolerance)
}))
`);
  assert.deepEqual({ planted, shifted, shiftedNearNoise }, { planted: true, shifted: false, shiftedNearNoise: false });
});

test('visible sole coverage distinguishes a widening toe from a reshaded slide', () => {
  const { planted, reshadows, translated, clipped } = runTelemetryFixture(`
import json
import numpy as np
import pose_telemetry as telemetry

sample = {'rootY': 110, 'grounded': True, 'panels': {'candidate': {'xOffset': 0, 'xScale': 1}}}

def boot(left, right, base=110, highlight=None):
    image = np.zeros((120, 140, 3), dtype=np.uint8)
    image[101:108, left:right] = base
    if highlight:
        image[101:108, left:highlight] = 230
    return telemetry.floor_sole_spans(image, sample, 235)

before = boot(30, 55)
print(json.dumps({
    'planted': telemetry.planted_sole(before, boot(33, 62, highlight=38), 4.7),
    'reshadows': telemetry.planted_sole(before, boot(36, 61, base=40, highlight=44), 4.7),
    'translated': telemetry.planted_sole(before, boot(36, 61), 4.7),
    'clipped': len(boot(0, 10)),
}))
`);
  assert.deepEqual({ planted, reshadows, translated, clipped },
    { planted: true, reshadows: false, translated: false, clipped: 0 });
});

test('grounded captures use complete actor alpha evidence even when video shows planted shoes', () => {
  const { planted, lifted, clipped, invalid, missing } = runWalkTelemetryFixtures(`
feet = [[(50, 100), (85, 100)]] * 20

def encode(columns, bottom):
    alpha = np.zeros((10, 640), dtype=np.uint8)
    for start, stop in columns:
        alpha[:bottom, start:stop] = 1
    return base64.b64encode(np.packbits(alpha).tobytes()).decode()

def take(mask):
    try:
        return analyze(feet, move='cp', crouch='fold', masks=[mask] * len(feet))
    except RuntimeError as error:
        return str(error)

print(json.dumps({
    'planted': take(encode([(45, 55), (80, 90)], 10)),
    'lifted': take(encode([(45, 55), (80, 90)], 7)),
    'clipped': take(encode([(0, 10)], 10)),
    'invalid': take('bad'),
    'missing': take(None),
}))
`);
  assert.equal(planted.assertions.hip_y_smooth_pass, true);
  assert.equal(planted.metrics.sole_mask_grounded_samples, 20);
  assert.equal(lifted.assertions.hip_y_smooth_pass, false);
  assert.equal(clipped.assertions.hip_y_smooth_pass, false);
  assert.match(invalid, /grounded sole mask.*tick 0/i);
  assert.match(missing, /grounded sole mask.*tick 0/i);
});

test('takeoff contact removes drawn squash and retains stage pivot translation', () => {
  const { brace, translated, hovering } = runTelemetryFixture(`
import json
import numpy as np
import pose_telemetry as telemetry

sample = {'bodyPivotX': 330, 'bodyScaleX': .93, 'panels': {'candidate': {'xOffset': -100, 'xScale': 1}}}
before = np.array([[363.79, 377.46, 390.77]])
after = np.array([[369.79, 383.81, 397.77]])
fixed = telemetry.launch_sole_spans(after, sample)
shifted = telemetry.launch_sole_spans(after + 10, {**sample, 'bodyPivotX': 340})
print(json.dumps({
    'brace': telemetry.grounded_brace(before, fixed, 4.69),
    'translated': telemetry.grounded_brace(before, shifted, 4.69),
    'hovering': telemetry.grounded_brace(before, np.empty((0, 3)), 4.69),
}))
`);
  assert.deepEqual({ brace, translated, hovering }, { brace: true, translated: false, hovering: false });
});

test('grounded crouch telemetry requires an observed sole and coherent torso motion outside guard', () => {
  const { fold, aliasGuard, stagedCrouch, recovery, hipOnly, footJump, guardDrop, guardRise } = runWalkTelemetryFixtures(`
def take(posture):
    feet = []
    for tick in range(20):
        shift = 24 if posture == 'foot_jump' and tick >= 4 else 0
        feet.append(((50 + shift, 100), (85 + shift, 100)))
    return analyze(feet, move='cp', crouch=posture)

print(json.dumps({'fold': take('fold'), 'aliasGuard': take('alias_guard'), 'stagedCrouch': take('staged'),
                  'recovery': take('recovery'),
                  'hipOnly': take('hip_only'), 'footJump': take('foot_jump'), 'guardDrop': take('guard_drop'),
                  'guardRise': take('guard_rise')}))
`);
  for (const legitimate of [fold, aliasGuard, stagedCrouch, recovery]) {
    assert.equal(legitimate.assertions.all_pass, true);
    assert.equal(legitimate.metrics.hip_y_max_d1, 0.02);
  }
  assert.deepEqual(fold.metrics.hip_loaded_fold_ticks, [4]);
  assert.deepEqual(aliasGuard.metrics.hip_loaded_fold_ticks, [4]);
  assert.deepEqual(stagedCrouch.metrics.hip_loaded_fold_ticks, [4, 5]);
  assert.deepEqual(recovery.metrics.hip_loaded_fold_ticks, [4, 12]);
  for (const unexplained of [hipOnly, footJump, guardDrop]) {
    assert.equal(unexplained.assertions.hip_y_smooth_pass, false);
    assert.deepEqual(unexplained.metrics.hip_loaded_fold_ticks, []);
    assert.equal(unexplained.flaggedTicks[0].videoTick, 4);
  }
  assert.equal(guardRise.assertions.hip_y_smooth_pass, false);
  assert.deepEqual(guardRise.metrics.hip_loaded_fold_ticks, [4]);
  assert.equal(guardRise.flaggedTicks[0].videoTick, 12);
});

test('a grounded strike can add a supported compression within its observed preparation', () => {
  const { supported, excessive, unanchoredRelease } = runWalkTelemetryFixtures(`
def take(contact):
    feet = []
    for tick in range(20):
        shift = 22 if contact == 'unanchored_release' and tick >= 11 else 0
        feet.append(((50 + shift, 100), (85 + shift, 100)))
    return analyze(feet, move='cp', crouch='fold', contact=contact)

print(json.dumps({'supported': take('supported'), 'excessive': take('excessive'),
                  'unanchoredRelease': take('unanchored_release')}))
`);
  assert.equal(supported.assertions.hip_y_smooth_pass, true);
  assert.deepEqual(supported.metrics.hip_contact_fold_ticks, [8, 11]);
  for (const rejected of [excessive, unanchoredRelease]) {
    assert.equal(rejected.assertions.hip_y_smooth_pass, false);
    assert.equal(rejected.metrics.hip_contact_fold_ticks, undefined);
  }
});

test('a planted rise can begin in the last nonstriking drawing that holds into recovery', () => {
  const { supported, ...rejected } = runWalkTelemetryFixtures(`
def take(case):
    feet = [((50, 100), (85, 100))] * 20
    cels = ['idle:1'] * 4 + ['low:2'] * 6 + ['low:1'] * 4 + ['idle:1'] * 6
    if case == 'early_slide':
        feet[10:] = [((74, 100), (109, 100))] * 10
    if case == 'early_swap':
        cels[11:14] = ['low:3'] * 3
    return analyze(feet, move='cp', crouch=case, cels=cels)

print(json.dumps({'supported': take('early'), 'differentDrawing': take('early_swap'),
                  'striking': take('early_strike'), 'slid': take('early_slide'),
                  'hipOnly': take('early_hip_only'), 'overshoot': take('early_overshoot')}))
`);
  assert.equal(supported.assertions.hip_y_smooth_pass, true);
  assert.deepEqual(supported.metrics.hip_loaded_fold_ticks, [4, 10]);
  assert.equal(supported.metrics.hip_y_max_d1, 0.02);
  for (const [caseName, result] of Object.entries(rejected)) {
    assert.equal(result.assertions.hip_y_smooth_pass, false, caseName);
    assert.deepEqual(result.metrics.hip_loaded_fold_ticks, [4], caseName);
    assert.equal(result.flaggedTicks.find(flag => flag.issue.startsWith('Hip vertical')).videoTick, 10, caseName);
  }
});

test('a staged planted recovery can continue into the first held guard', () => {
  const { supported, direct, ...rejected } = runWalkTelemetryFixtures(`
def take(case):
    feet = [((50, 100), (85, 100))] * 20
    cels = ['idle:1'] * 4 + ['low:2'] * 8 + ['low:1'] * 2 + ['idle:1'] * 6
    hips = [0] * 4 + [10] * 8 + [14] * 2 + [0] * 6
    shoulders = [0] * 4 + [8] * 8 + [13] * 2 + [0] * 6
    if case == 'direct':
        cels[12:14] = ['idle:1'] * 2
        return analyze(feet, move='cp', crouch='guard_rise', cels=cels)
    if case in ('brace_changed', 'slid'):
        contact_change = 13 if case == 'brace_changed' else 14
        feet[contact_change:] = [((74, 100), (109, 100))] * (20 - contact_change)
    if case == 'overshoot':
        hips[14:] = [-8] * 6
        shoulders[14:] = [-7] * 6
    if case == 'small_preload':
        hips[4:12] = [-9, -9, -9, -9, -5, -1, 4, 10]
        shoulders[4:12] = [-10, -10, -10, -10, -6, -2, 3, 8]
    if case == 'hip_only':
        shoulders[14:] = [13] * 6
    if case == 'pop':
        hips[14:16] = [-2, 14]
    if case == 'unheld':
        cels[15] = 'idle:2'
    return analyze(feet, move='cp', crouch='recovery', cels=cels,
                   hip_offsets=hips, shoulder_offsets=shoulders)

print(json.dumps({case: take(case) for case in
    ('supported', 'direct', 'brace_changed', 'slid', 'overshoot', 'small_preload', 'hip_only', 'pop', 'unheld')}))
`);
  assert.equal(supported.assertions.hip_y_smooth_pass, true);
  assert.deepEqual(supported.metrics.hip_loaded_fold_ticks, [4, 12, 14]);
  assert.equal(supported.metrics.hip_y_max_d1, 0.04);
  assert.equal(direct.assertions.hip_y_smooth_pass, false);
  assert.deepEqual(direct.metrics.hip_loaded_fold_ticks, [4]);
  for (const [caseName, result] of Object.entries(rejected)) {
    assert.equal(result.assertions.hip_y_smooth_pass, false, caseName);
    assert.deepEqual(result.metrics.hip_loaded_fold_ticks, [4, 12], caseName);
    assert.equal(result.flaggedTicks.find(flag => flag.issue.startsWith('Hip vertical')).videoTick, 14, caseName);
  }
});

test('crouch acceleration proof requires the whole visible core to stay planted and still', () => {
  const { held, ...rejected } = runTelemetryFixture(`
import json
import numpy as np
import pose_telemetry as telemetry

height = 250
rng = np.random.default_rng(33)
texture = rng.integers(65, 245, (18, 22, 3), dtype=np.uint8).repeat(4, 0).repeat(4, 1)

def take(case):
    frames = np.zeros((3, 250, 240, 3), dtype=np.uint8)
    frames[1:, 85:157, 76:164] = texture
    frames[1, 47:69, 99:140] = (55, 110, 185)
    frames[2, 52:74, 94:135] = (55, 110, 185)
    if case in ('pelvis', 'knee'):
        y = 85 if case == 'pelvis' else 121
        # The other half, standing foot and background stay in place.
        moving = frames[2, y:y + 36, 76:164].copy()
        frames[2, y:y + 36, 76:164] = 0
        frames[2, y + 11:y + 47, 76:164] = moving
    if case == 'occluded':
        frames[2, 85:119, 76:164] = 0
    if case == 'accessory':
        frames[1:, 85:157, 76:164] = 0
        frames[1:, 94:106, 101:125] = texture[:12, :24]
    if case == 'background':
        frames[1:] = np.tile(np.repeat(texture[:1, :, :], 250, axis=0), (1, 3, 1))[:, :240]
    frames[:, 220:231, 78:101] = (90, 110, 145)

    records = [{'hip_center': np.array([x, y]), 'shoulder_y': 65., 'fold_confidence': .9,
                'floor_soles': np.array([[79., 89., 99.]])} for x, y in ((115, 116), (113, 138), (127, 118))]
    samples = {tick: {'grounded': True, 'rootY': 200, 'strikeActive': False, 'activeMove': 'sweep',
                      'actionTick': tick + 2, 'panels': {'candidate': {'xOffset': 0, 'xScale': 1}}}
               for tick in range(3)}
    if case == 'slide':
        records[2]['floor_soles'] += 9
    if case == 'contact':
        samples[2]['strikeActive'] = True
    if case == 'camera':
        samples[2]['panels']['candidate']['xOffset'] = 3
    if case == 'unrelated':
        samples[2]['activeMove'] = 'cp'
    steps = np.array({'clean': [7., -6.], 'large_step': [23., -20.]}.get(case, [22., -20.]))
    reads = []
    def read_pixels(tick):
        reads.append(tick)
        return frames[tick]
    proof = telemetry.corroborate_crouch_acceleration(
        steps, records, samples, read_pixels, height, 'sweep', set()
    )
    return {'steps': steps.tolist(), 'proof': proof, 'reads': reads}

print(json.dumps({name: take(name) for name in ('held', 'pelvis', 'knee', 'occluded', 'accessory', 'background',
    'slide', 'contact', 'camera', 'unrelated', 'clean', 'large_step')}))
`);
  assert.deepEqual(held.steps, [22, 0]);
  assert.equal(held.proof[0].videoTick, 2);
  assert.equal(held.proof[0].rawHipStepPx, -20);
  assert.equal(held.proof[0].tracks.length, 4);
  for (const [caseName, result] of Object.entries(rejected)) {
    assert.deepEqual(result.steps, { clean: [7, -6], large_step: [23, -20] }[caseName] ?? [22, -20], caseName);
    assert.deepEqual(result.proof, [], caseName);
  }
  for (const caseName of ['contact', 'camera', 'unrelated', 'clean', 'large_step']) {
    assert.deepEqual(rejected[caseName].reads, [], caseName);
  }
});

test('airborne telemetry distinguishes grounded bracing and a reached landing from body pops', () => {
  const { brace, driftingBrace, reach, reverse, noReach } = runTelemetryFixture(`
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import numpy as np
import pose_telemetry as telemetry

roots = [612, 612, 612, 612, 598, 582, 570, 560, 556, 559, 565, 574, 582, 600, 610,
         612, 612, 612, 612, 612]

def take(mode):
    frames, ticks, poses = [], [], []
    for i, root_y in enumerate(roots):
        airborne = root_y < 612
        floor = 100 + root_y - 612
        bracing = i == 3 and mode in ('brace', 'drifting_brace')
        x = (35, 75)
        if bracing:
            x = (40, 70) if mode == 'brace' else (40, 80)
        normal_ankle = 92 if i <= 3 or i >= 15 else 78
        hip, chest = (21, 18) if bracing else (0, 0)
        if mode in ('reach', 'reverse', 'no_reach') and i >= 13:
            hip = -22
            chest = -27 if mode == 'reverse' else -18
            if mode != 'no_reach':
                normal_ankle = 93
        y = floor - 100
        kp = np.zeros((133, 2))
        kp[:5] = [[60, 20], [80, 20], [63, 22], [77, 22], [70, 24]]
        kp[[5, 6, 11, 12]] = [[60, 38], [80, 38], [60, 68], [80, 68]]
        kp[:7, 1] += y + chest
        kp[11:13, 1] += y + hip
        kp[15:17] = [[x[0], normal_ankle + y], [x[1], normal_ankle + y]]
        frame = np.full((120, 240, 3), i, dtype=np.uint8)
        if not airborne:
            for cx in x:
                frame[91:98, cx - 7:cx + 7] = (70, 145, 215)
        poses.append(kp)
        frames.append(frame)
        pose_move = 'guard' if i < 3 or i >= 16 else 'jump'
        ticks.append({'tick': i, 'rootY': root_y, 'grounded': not airborne, 'poseMove': pose_move,
                      'poseId': f'{pose_move}_{i:02}', 'renderRootY': floor, 'renderScaleY': 1,
                      'panels': {'candidate': {'xOffset': 0, 'xScale': 1}}})

    class Detector:
        def det_model(self, _frame):
            return np.array([[40., 10., 110., 110.]])
        def pose_model(self, frame, bboxes):
            return poses[int(frame[0, 0, 0])][None], np.full((1, 133), .9)

    capture = Mock()
    capture.isOpened.return_value = True
    capture.read.side_effect = [(True, frame) for frame in frames] + [(False, None)]
    with TemporaryDirectory() as tmp:
        path = Path(tmp) / 'fighter_jp_1x.mp4'
        path.with_name('fighter_jp_meta.json').write_text(json.dumps({'ticks': ticks}))
        with patch.object(telemetry.cv2, 'VideoCapture', return_value=capture):
            report = telemetry.analyze_video(path, Detector(), 'jp', 'full', .5)
    return {'hipSmooth': report['assertions']['hip_y_smooth_pass'], 'folds': report['metrics']['hip_loaded_fold_ticks'],
            'flags': report['flaggedTicks']}

print(json.dumps({'brace': take('brace'), 'driftingBrace': take('drifting_brace'), 'reach': take('reach'),
                  'reverse': take('reverse'), 'noReach': take('no_reach')}))
`);
  assert.equal(brace.hipSmooth, true);
  assert.deepEqual(brace.folds, [3, 4]);
  assert.equal(reach.hipSmooth, true);
  assert.deepEqual(reach.folds, [13]);
  for (const [outcome, tick] of [[driftingBrace, 3], [reverse, 13], [noReach, 13]]) {
    assert.equal(outcome.hipSmooth, false);
    assert.equal(outcome.flags.find(({ issue }) => issue.startsWith('Hip vertical')).videoTick, tick);
  }
});

test('regular takes report separate hip jumps and unexplained acceleration in one run', () => {
  const { regular, specials } = runWalkTelemetryFixtures(`
feet = [[(55, 100), (85, 100)]] * 32
offsets = [0] * len(feet)
offsets[4:8] = [21] * 4
offsets[13:16] = [-28] * 3
offsets[23] = 7

def take(move):
    report = analyze(feet, move, hip_offsets=offsets)
    return [flag for flag in report['flaggedTicks'] if flag['issue'].startswith('Hip vertical')]

print(json.dumps({'regular': take('kick'), 'specials': take('specials')}))
`);
  assert.deepEqual(regular.map(({ videoTick }) => videoTick), [13, 4, 8, 16, 23]);
  assert.equal(regular[0].issue, 'Hip vertical discontinuity (max_d1=0.2800, max_d2=0.2800)');
  assert.match(regular.at(-1).issue, /d2=0\.1400/);
  assert.deepEqual(specials.map(({ videoTick }) => videoTick), [13]);
});

test('jump telemetry evaluates stance on grounded recovery and flags a sliding landing', () => {
  const { steady, sliding, popping, heldPop, landingFold, landingPop, recoveryRise, guardPop,
    airKicking, airPunchPop, tuckedLaunch, launchPop } = runWalkTelemetryFixtures(`
roots = [611, 599, 592, 587, 582, 578, 575, 572, 572, 577, 582, 587, 592, 597, 602, 607,
         612, 612, 612, 612]

def take(slide=0, hip_pop=False, landing=None, move='jump', takeoff=None):
    path = [612, *roots[1:]] if takeoff else roots
    feet = []
    for tick, root_y in enumerate(path):
        x = 48 + min(tick, 16) * 4 + max(tick - 16, 0) * slide
        y = 100 + root_y - 612 + (5 if landing and tick >= 16 else 0)
        if takeoff:
            y -= 24 * jump_scale(tick) * tuck_progress(tick)
        feet.append(((x, y), (x + 20, y)))
    return analyze(feet, move=move, roots=path, hip_pop=hip_pop, landing=landing, takeoff=takeoff)

print(json.dumps({'steady': take(), 'sliding': take(4), 'popping': take(hip_pop=1),
                  'heldPop': take(hip_pop=2),
                  'landingFold': take(landing='fold'), 'landingPop': take(landing='hip_only'),
                  'recoveryRise': take(landing='rise'), 'guardPop': take(landing='settled_rise'),
                  'airKicking': take(move='jk'), 'airPunchPop': take(move='jp', hip_pop=True),
                  'tuckedLaunch': take(takeoff='tuck'), 'launchPop': take(takeoff='hip_only')}))
`);
  assert.equal(steady.assertions.all_pass, true);
  assert.equal(steady.metrics.ankle_stance_samples, 3);
  assert.equal(steady.metrics.ankle_min_step_p50, 0);
  assert.equal(steady.metrics.hip_sample_scope, 'rendered_root_relative');
  assert.equal(steady.metrics.hip_y_max_d1, 0);
  assert.equal(sliding.assertions.ankle_stance_lock_pass, false);
  assert.equal(sliding.flaggedTicks.length, 1);
  const [flag] = sliding.flaggedTicks;
  assert.equal(flag.move, 'guard');
  assert.equal(flag.captureMove, 'jump');
  assert.equal(flag.pose, `guard_${flag.videoTick + 1}`);
  assert.ok(flag.videoTick >= 17 && flag.videoTick <= 19);
  assert.match(flag.issue, /Stance ankle slide/);
  assert.equal(popping.assertions.hip_y_smooth_pass, false);
  assert.deepEqual(popping.flaggedTicks.map(({ move, videoTick, pose }) => ({ move, videoTick, pose })),
    [{ move: 'jump', videoTick: 15, pose: 'jump_16' }, { move: 'guard', videoTick: 16, pose: 'guard_17' }]);
  assert.equal(heldPop.assertions.hip_y_smooth_pass, false);
  assert.deepEqual(heldPop.flaggedTicks.map(({ move, videoTick, pose }) => ({ move, videoTick, pose })),
    [{ move: 'guard', videoTick: 17, pose: 'guard_18' }, { move: 'jump', videoTick: 15, pose: 'jump_16' }]);
  assert.equal(landingFold.assertions.all_pass, true);
  assert.deepEqual(landingFold.metrics.hip_loaded_fold_ticks, [16]);
  assert.equal(landingPop.assertions.hip_y_smooth_pass, false);
  assert.deepEqual(landingPop.metrics.hip_loaded_fold_ticks, []);
  assert.equal(landingPop.flaggedTicks[0].videoTick, 16);
  assert.equal(recoveryRise.assertions.all_pass, true);
  assert.deepEqual(recoveryRise.metrics.hip_loaded_fold_ticks, [16, 18]);
  assert.equal(guardPop.assertions.hip_y_smooth_pass, false);
  assert.deepEqual(guardPop.metrics.hip_loaded_fold_ticks, [16]);
  assert.equal(guardPop.flaggedTicks[0].videoTick, 18);
  assert.equal(airKicking.assertions.all_pass, true);
  assert.equal(airKicking.metrics.ankle_stance_samples, 3);
  assert.equal(airKicking.metrics.hip_y_max_d1, 0);
  assert.equal(airPunchPop.assertions.hip_y_smooth_pass, false);
  assert.equal(airPunchPop.flaggedTicks[0].captureMove, 'jp');
  assert.equal(tuckedLaunch.assertions.all_pass, true);
  assert.deepEqual(tuckedLaunch.metrics.hip_loaded_fold_ticks, [1]);
  assert.equal(launchPop.assertions.hip_y_smooth_pass, false);
  assert.deepEqual(launchPop.metrics.hip_loaded_fold_ticks, []);
  assert.equal(launchPop.flaggedTicks[0].videoTick, 1);
});

test('published full telemetry requires current proof of guard, flight, normals and specials', () => {
  const reports = runTelemetryFixture(`
import base64
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import pose_telemetry as telemetry

def fake_analysis(clip, *_, **__):
    sidecar = json.loads(clip.with_name(clip.name.replace('_1x.mp4', '_meta.json')).read_text())
    result = {'move': sidecar['move'], 'input': str(clip), 'frameCount': len(sidecar['ticks']), 'side': 'left',
            'assertions': dict.fromkeys(('ankle_stance_lock_pass', 'hip_y_smooth_pass',
                                        'stride_alternation_pass', 'head_scale_stable_pass'), True),
            'metrics': {'chroma_green_max_pixels': 0, 'palette_flicker_max_delta': 0,
                        'visual_sample_scope': 'actor_matte', 'visual_active_segments':
                        sidecar.get('visibleSegments', ['sn', 'ss', 'sd', 'sb', 'sx'])}, 'flaggedTicks': []}
    if 'soleMaskFormat' in sidecar:
        result['soleMaskFormat'] = sidecar['soleMaskFormat']
        result['metrics']['sole_mask_grounded_samples'] = sum(row.get('grounded') is True for row in sidecar['ticks'])
    return result

with TemporaryDirectory() as tmp:
    directory = Path(tmp)
    segments = ('sn', 'ss', 'sd', 'sb', 'sx')
    special_moves = {slot: 'bri_' + slot for slot in segments}
    reference_special_moves = {slot: 'rex_' + slot for slot in segments}

    def write(move, ticks, legacy_mask=False, **extra):
        clip = directory / f'bri_{move}_1x.mp4'
        clip.write_bytes(move.encode())
        sidecar = clip.with_name(f'bri_{move}_meta.json')
        media = {'videoSha256': hashlib.sha256(clip.read_bytes()).hexdigest(), 'slowSha256': 'b' * 64, 'stripSha256': 'c' * 64}
        special_metadata = {'specialMoves': special_moves, 'referenceSpecialMoves': reference_special_moves} if move == 'specials' else {}
        if move in {'walk_fwd', 'walk_back', 'jump', 'jp', 'jk', 'cp', 'sweep'} and not legacy_mask:
            extra['soleMaskFormat'] = 'alpha160-640x10-msb-v1'
            ticks = [{'grounded': True, **sample} for sample in ticks]
            ticks = [
                {**sample, 'soleMask': base64.b64encode(bytes(800)).decode()} if sample['grounded'] else sample
                for sample in ticks
            ]
        sidecar.write_text(json.dumps({'move': move, 'fighter': 'bri', 'ref': 'rex', 'captureMode': 'built',
            'motionInputs': {'candidate': {'id': 'bri'}, 'reference': {'id': 'rex'}, 'shared': {}}, 'reviewMedia': media,
            'atlasGeneration': 'a' * 64, 'facing': 'right', 'wall': None, **special_metadata, 'ticks': [
                {'tick': tick, **sample} for tick, sample in enumerate(ticks)
            ], **extra}))

    proof = {'schemaVersion': 1, 'fighter': 'bri', 'checks': 36,
             'metrics': {'exposures': 11, 'guardEdges': 6}, 'failures': []}
    guard = [{'grounded': True, 'cel': 'guard:' + cel} for cel in ('1', '2', '3', '2', '1')]
    jump = [{'rootY': y, 'grounded': y == 612, 'cel': cel, 'poseMove': cel.split(':')[0],
             'renderRootY': y, 'renderScaleY': 1} for y, cel in [
        (610, 'jump:1'), (585, 'jump:2'), (572, 'jump:3'), (585, 'jump:4'), (611.9999999999999, 'jump:5'),
        (612, 'jump:5'), (612, 'guard:1'), (612, 'guard:1')
    ]]
    def attack(move, tick):
        return {'actionTick': tick, 'activeMove': move, 'strikeActive': tick == 1, 'cel': move + ':' + str(tick + 1)}

    def standing_normal(move):
        actions = ('jab', 'jab2') if move == 'jab2' else (move,)
        attack_frames = [{**attack(action, tick), 'grounded': True} for action in actions for tick in range(3)]
        recovery = {'poseMove': 'guard', 'cel': 'guard:1', 'grounded': True}
        return attack_frames + [recovery, recovery]

    def air_normal(move):
        frames = [dict(sample) for sample in jump]
        for tick in range(3):
            frames[tick + 1].update(attack(move, tick), poseMove=None)
        return frames

    specials = []
    for segment in segments:
        specials.extend({'segment': segment, 'cel': cel, 'activeMove': special_moves[segment], 'actionTick': tick,
                         'state': 'atk', 'grounded': True, 'referenceActiveMove': reference_special_moves[segment],
                         'referenceActionTick': tick, 'referenceState': 'atk', 'referenceGrounded': True}
                        for tick, cel in enumerate(('fire:1', 'fire:2', 'fire:2')))
        specials.extend({'segment': segment, 'cel': 'guard:1', 'activeMove': None, 'actionTick': None,
                         'state': 'idle', 'grounded': True, 'referenceActiveMove': None,
                         'referenceActionTick': None, 'referenceState': 'idle', 'referenceGrounded': True}
                        for _ in range(8))
    for move in ('walk_fwd', 'walk_back', 'walk_stop'):
        write(move, [{}, {}, {}])
    for move in ('jab', 'jab2', 'kick', 'cp', 'sweep'):
        write(move, standing_normal(move))
    for move in ('jp', 'jk'):
        write(move, air_normal(move))
    write('guard', guard, modelContinuity=proof)
    write('jump', jump)
    write('specials', specials)
    (directory / 'capture_meta.json').write_text(json.dumps({'requireFullCoverage': True}))

    def run(*args):
        with patch.object(telemetry, 'analyze_video', fake_analysis), patch.object(telemetry, 'Wholebody'):
            status = telemetry.main(['--input', str(directory), *args])
        report = json.loads((directory / 'pose_telemetry.json').read_text())
        return {'status': status, 'assertions': report['assertions'], 'flags': report['flaggedTicks'],
                'moves': list(report['moves']), 'proof': report['moves'].get('guard', {}).get('modelContinuity')}

    reports = {'clean': run(), 'specials_merge': run('--moves', 'specials', '--merge')}
    write('walk_back', [{}, {}, {}], legacy_mask=True)
    reports['missing_sole_mask'] = run()
    write('walk_back', [{}, {}, {}])
    (directory / 'bri_jump_1x.mp4').write_bytes(b'new take, old telemetry')
    reports['stale_jump'] = run('--moves', 'jab', '--merge')
    write('jump', jump)
    write('guard', guard[:-1], modelContinuity=proof)
    reports['partial_guard'] = run()
    failure = {'move': 'guard', 'pose': 'guard:4', 'tick': 18, 'issue': 'left guard:3 → guard:4: local guard ink changed'}
    write('guard', guard, modelContinuity={**proof, 'failures': [failure]})
    reports['redesign'] = run('--moves', 'guard', '--merge')
    write('guard', guard, modelContinuity={**proof, 'checks': 0})
    reports['empty_proof'] = run('--moves', 'guard', '--merge')
    write('guard', guard, modelContinuity=proof)
    write('jump', jump[:-3])
    reports['airborne_only'] = run()
    write('jump', jump)
    write('specials', [{**sample, 'activeMove': None} if sample['segment'] == 'sx' else sample for sample in specials])
    reports['empty_special'] = run()
    write('specials', specials, visibleSegments=['sn', 'ss', 'sd', 'sb'])
    reports['invisible_special'] = run()
    write('specials', specials[:-1])
    reports['truncated_super'] = run('--moves', 'specials', '--merge')
    write('specials', specials[:-1] + [{**specials[-1], 'referenceState': 'atk', 'referenceActiveMove': 'rex_sx'}])
    reports['truncated_reference'] = run()
    write('specials', [{**sample, 'activeMove': 'bri_sd'}
                       if sample['segment'] == 'sx' and sample['actionTick'] == 0 else sample for sample in specials])
    reports['wrong_special'] = run()
    write('specials', specials)
    write('jab2', standing_normal('jab'))
    reports['untriggered_jab2'] = run()
    write('jab2', standing_normal('jab2'))
    no_kick_window = [{**sample, 'strikeActive': False} for sample in standing_normal('kick')]
    write('kick', no_kick_window)
    reports['no_kick_window'] = run()
    write('kick', standing_normal('kick'))
    static_sweep = [{**sample, 'cel': 'low:1'} if sample.get('activeMove') else sample
                    for sample in standing_normal('sweep')]
    write('sweep', static_sweep)
    reports['static_sweep'] = run()
    write('sweep', standing_normal('sweep'))
    write('jp', jump)
    reports['nonstriking_jump'] = run()
    write('jp', air_normal('jp'))
    (directory / 'bri_jump_1x.mp4').unlink()
    reports['missing_jump'] = run()
    reports['focused'] = run('--moves', 'jab')
    print(json.dumps(reports))
`);
  assert.equal(reports.clean.status, 0);
  assert.equal(reports.clean.moves.length, 13);
  assert.equal(reports.clean.assertions.capture_coverage_pass, true);
  assert.equal(reports.clean.assertions.model_continuity_pass, true);
  assert.equal(reports.clean.assertions.chroma_green_clean_pass, true);
  assert.equal(reports.clean.proof.checks, 36);
  assert.equal(reports.specials_merge.status, 0);
  assert.deepEqual(reports.specials_merge.flags, []);
  assert.equal(reports.redesign.status, 2);
  assert.equal(reports.redesign.assertions.model_continuity_pass, false);
  assert.deepEqual(reports.redesign.flags, [{
    move: 'guard', pose: 'guard:4', tick: 18, issue: 'left guard:3 → guard:4: local guard ink changed',
    captureMove: 'guard', tickSource: 'modelSimulation'
  }]);
  assert.equal(reports.empty_proof.status, 2);
  assert.equal(reports.empty_proof.assertions.model_continuity_pass, false);
  assert.match(reports.empty_proof.flags[0].issue, /valid model continuity report/);
  for (const [scenario, issue] of [
    ['stale_jump', /does not match current media/],
    ['missing_sole_mask', /missing validated grounded sole masks/],
    ['partial_guard', /did not complete a guard loop/],
    ['airborne_only', /grounded recovery/],
    ['empty_special', /Special sx did not show the candidate starting bri_sx/],
    ['invisible_special', /Special sx has no visible actor-matte samples/],
    ['truncated_super', /Special sx did not finish with grounded candidate guard recovery/],
    ['truncated_reference', /Special sx did not finish with grounded reference guard recovery/],
    ['wrong_special', /Special sx did not show the candidate starting bri_sx/],
    ['untriggered_jab2', /did not execute jab2/],
    ['no_kick_window', /kick capture never reached a live strike window/],
    ['static_sweep', /sweep capture did not render distinct strike poses/],
    ['nonstriking_jump', /did not execute jp/],
    ['missing_jump', /missing move telemetry/]
  ]) {
    assert.equal(reports[scenario].status, 2);
    assert.equal(reports[scenario].assertions.capture_coverage_pass, false);
    assert.ok(reports[scenario].flags.some(flag => issue.test(flag.issue)));
  }
  assert.equal(reports.focused.status, 0);
  assert.deepEqual(reports.focused.moves, ['jab']);
});

test('telemetry flags continuously sliding ankles even when each tick stays below the stance velocity limits', () => {
  const sliding = runWalkTelemetryFixtures(`
print(json.dumps(analyze([
    [(35 + tick * 1.2, 100), (65 + tick * 1.2, 100)] for tick in range(48)
])))
`);
  assert.equal(sliding.metrics.ankle_min_step_p25, 0.012);
  assert.equal(sliding.metrics.ankle_min_step_p50, 0.012);
  assert.equal(sliding.assertions.ankle_stance_lock_pass, false);
  const flag = sliding.flaggedTicks.find(flag => flag.issue.startsWith('Stance ankle slide'));
  assert.equal(flag.videoTick, 23);
  assert.equal(flag.tick, 7);
  assert.equal(flag.pose, 'walk_08');
});

test('walk telemetry keeps directly observed planted soles and rejects tracked shoes that slide or disappear', () => {
  const { planted, sliding, absent } = runWalkTelemetryFixtures(`
ankles = [[(35 + tick * 1.2, 100), (65 + tick * 1.2, 100)] for tick in range(48)]
planted = [[39 + round((tick // 8) * 9.6)] for tick in range(48)]
sliding = [[round(35 + tick * 2.2)] for tick in range(48)]
print(json.dumps({
    'planted': analyze(ankles, 'walk_back', soles=planted),
    'sliding': analyze(ankles, 'walk_back', soles=sliding),
    'absent': analyze(ankles, 'walk_back', soles=planted[:12] + [[]] * 36),
}))
`);
  assert.equal(planted.assertions.ankle_stance_lock_pass, true);
  assert.equal(planted.metrics.ankle_longest_unlocked_ticks_raw, 44);
  assert.equal(planted.metrics.ankle_longest_unlocked_ticks, 2);
  assert.equal(planted.metrics.ankle_pixel_contact_ticks.includes(3), true);
  assert.equal(sliding.assertions.ankle_stance_lock_pass, false);
  assert.equal(absent.assertions.ankle_stance_lock_pass, false);
});

test('telemetry requires repeated stride changes and ignores landmark relabeling during a planted shuffle', () => {
  const { labelSwap, oneStep, planted, stopping } = runWalkTelemetryFixtures(`
label_swap = [
    [(35, 100), (65, 100)] if tick < 24 else [(65, 100), (35, 100)]
    for tick in range(48)
]
one_step = [
    [(35, 100), (65 + min(14, max(0, tick - 17) * 2), 100)] for tick in range(48)
]
shuffle = []
for tick in range(48):
    phase, step_tick = divmod(tick, 8)
    base = 14 * (phase // 2)
    shift = 14 * step_tick / 8
    lift = 5 * np.sin(np.pi * step_tick / 8)
    feet = [(35 + base, 100), (65 + base + shift, 100 - lift)] if phase % 2 == 0 else [
        (35 + base + shift, 100 - lift), (79 + base, 100)
    ]
    shuffle.append(feet[::-1] if tick == 13 else feet)

print(json.dumps({
    'labelSwap': analyze(label_swap),
    'oneStep': analyze(one_step),
    'planted': analyze(shuffle, 'walk_back', camera=lambda tick: (2.3 * tick - 10 + (12 if tick >= 24 else 0), 1.125)),
    'stopping': analyze(shuffle[:8] + [shuffle[7]] * 34, 'walk_stop'),
}))
`);
  assert.equal(labelSwap.assertions.stride_alternation_pass, false);
  assert.equal(oneStep.assertions.ankle_stance_lock_pass, true);
  assert.equal(oneStep.assertions.stride_alternation_pass, false);
  assert.equal(oneStep.flaggedTicks.find(flag => flag.issue.startsWith('Insufficient stride')).videoTick, 34);
  assert.equal(planted.assertions.all_pass, true);
  assert.deepEqual(planted.flaggedTicks, []);
  assert.equal(stopping.assertions.all_pass, true);
});

test('telemetry ignores duplicated ankle landmarks when measuring recurring stride phases', () => {
  const { shuffling, stationary } = runWalkTelemetryFixtures(`
shuffling = []
stationary = []
for tick in range(48):
    phase, step_tick = divmod(tick, 8)
    advance = 14 * (phase // 2)
    shift = 14 * step_tick / 8
    left = (35 + advance + (shift if phase % 2 else 0), 100)
    right = (65 + advance + (14 if phase % 2 else shift), 100)
    if tick in {0, 1, 3, 4, 5, 33, 44, 45, 46}:
        planted = right if phase % 2 else left
        left = right = planted
    shuffling.append([left, right])
    duplicates = tick in {8, 9, 10, 24, 25, 26, 39, 40, 41}
    stationary.append([(35, 100), (35 if duplicates else 65, 100)])

print(json.dumps({
    'shuffling': analyze(shuffling),
    'stationary': analyze(stationary),
}))
`);
  assert.equal(shuffling.assertions.ankle_stance_lock_pass, true);
  assert.equal(shuffling.assertions.stride_alternation_pass, true);
  assert.equal(stationary.assertions.ankle_stance_lock_pass, true);
  assert.equal(stationary.assertions.stride_alternation_pass, false);
  assert.equal(stationary.metrics.stride_zero_crossings, 0);
});
