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

function runWalkTelemetryFixtures(source) {
  return runTelemetryFixture(`
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import numpy as np
import pose_telemetry as telemetry

def analyze(ankles, move='walk_fwd', camera=None):
    frames = [np.full((120, 240, 3), tick, dtype=np.uint8) for tick in range(len(ankles))]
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
            keypoints[15:17] = feet
            return keypoints[None, ...], np.full((1, 133), 0.9)

    with TemporaryDirectory() as tmp:
        clip = Path(tmp) / f'fighter_{move}_1x.mp4'
        ticks = []
        for tick in range(len(frames)):
            entry = {'tick': tick, 'poseMove': 'walk', 'poseId': f'walk_{tick % 16 + 1:02}',
                     'moveTick': tick % 16}
            if camera:
                offset, scale = camera(tick)
                entry['panels'] = {'candidate': {'xOffset': offset, 'xScale': scale}}
            ticks.append(entry)
        clip.with_name(f'fighter_{move}_meta.json').write_text(json.dumps({'ticks': ticks}))
        with patch.object(telemetry.cv2, 'VideoCapture', return_value=capture):
            report = telemetry.analyze_video(clip, PoseDetector(), move, 'full', 0.5)
        return {key: report[key] for key in ('assertions', 'metrics', 'flaggedTicks')}

${source}
`);
}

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
