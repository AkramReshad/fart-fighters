"""Local 2D pose estimator biomechanical telemetry for Fart Fighters (M4).

Uses rtmlib Wholebody (ONNXRuntime CPU) via uv to extract per-tick hip_y,
left/right ankle coordinates, and head_scale from rendered game MP4s or
frame directories, asserting stance lock, hip smoothness, stride alternation,
and head scale stability. Zero video synthesis.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import marshal
import math
import os
import platform
import re
import sys
import tempfile
import zlib
from collections.abc import Iterable
from functools import lru_cache
from importlib import metadata
from itertools import groupby
from pathlib import Path, PureWindowsPath
from types import CodeType, FunctionType

import cv2
import numpy as np
import rtmlib
from rtmlib import Wholebody

if __package__:
    from .pose_cache import PoseInferenceCache, json_bytes
    from .rig_telemetry import VerifiedRigClip, verify_rendered_rig
else:
    from pose_cache import PoseInferenceCache, json_bytes
    from rig_telemetry import VerifiedRigClip, verify_rendered_rig


REPO_ROOT = Path(__file__).resolve().parents[2]
LOCOMOTION_MOVES = {"walk", "walk_fwd", "walk_back", "retreat", "auto_generic"}
STANCE_WINDOW_TICKS = 5
STANCE_LOCK_RADIUS = 0.020
# At the simulation tick cadence, a complete walk cycle should fit in 24 frames.
MAX_STRIDE_TICKS = 24
MIN_STRIDE_RANGE = 0.080
MIN_STRIDE_IQR90 = 0.050
STATIONARY_MOVES = {
    "walk_stop",
    "jab",
    "jab2",
    "kick",
    "guard",
    "idle",
    "jump",
    "cp",
    "sweep",
    "jp",
    "jk",
    "sn",
    "ss",
    "sd",
    "sb",
    "sx",
    "specials",
}
MOVE_NAME_RE = re.compile(
    r"_(walk_fwd|walk_back|walk_stop|retreat|walk|jab2|jab|kick|guard|idle|jump|cp|sweep|jp|jk|sn|ss|sd|sb|sx|specials)(?:_(?:1x|025x))?\.mp4$",
    re.IGNORECASE,
)
CHROMA_GREEN_STRICT_MAX = 16
PALETTE_FLICKER_STRICT_MAX = 25.0
STRICT_VISUAL_KEYS = ("chroma_green_clean_pass", "palette_flicker_pass")
CHROMA_GREEN_ISSUE = "Chroma-green fringe detected"
PALETTE_FLICKER_ISSUE = "Palette flicker detected"
STRICT_VISUAL_ISSUE_PREFIXES = (CHROMA_GREEN_ISSUE, PALETTE_FLICKER_ISSUE)
POSE_ASSERTION_KEYS = (
    "ankle_stance_lock_pass", "hip_y_smooth_pass", "stride_alternation_pass", "head_scale_stable_pass",
)
NORMALS = ("jab", "jab2", "kick", "cp", "sweep", "jp", "jk")
AIRBORNE_MOVES = {"jump", "jp", "jk"}
CROUCHING_NORMALS = {"cp", "sweep"}
SOLE_MASK_MOVES = {"walk_fwd", "walk_back"} | AIRBORNE_MOVES | CROUCHING_NORMALS
SOLE_MASK_FORMAT = "alpha160-640x10-msb-v1"
FULL_CAPTURE_MOVES = ("guard", "walk_fwd", "walk_back", "walk_stop", "jump", *NORMALS, "specials")
SPECIAL_SEGMENTS = ("sn", "ss", "sd", "sb", "sx")
SPECIAL_RECOVERY_TICKS = 8
CAPTURE_PROVENANCE_KEYS = ("captureMode", "atlasGeneration", "facing", "wall")
REVIEW_PROVENANCE_KEYS = ("motionInputs", "reviewMedia")
MODEL_ASSERTION = "model_continuity_pass"
COVERAGE_ASSERTION = "capture_coverage_pass"
FACE_LANDMARKS = slice(23, 91)
HIP_STEP_LIMIT = 0.090
HIP_ACCEL_LIMIT = 0.130
HEAD_CV_LIMIT = 0.180
HEAD_RATIO_LIMIT = 1.80
MAX_PIXEL_OUTLIERS = 12
HEAD_REFERENCE_DRAWINGS = 3


def capture_publication_revision(directory: Path) -> tuple[int, int] | None:
    for entry in directory.iterdir():
        if (re.fullmatch(r"\.qc-publish-[1-9][0-9]*-[A-Za-z0-9]+", entry.name)
                and not entry.is_symlink() and entry.is_dir()
                and os.path.lexists(entry / "transaction.json")):
            raise RuntimeError(
                f"QC directory has an incomplete capture publication: {directory}. "
                "Rerun capture to recover it before reading evidence."
            )
    try:
        meta = (directory / "capture_meta.json").lstat()
    except FileNotFoundError:
        return None
    return (meta.st_dev, meta.st_ino)


def infer_move_name(path: Path, explicit_move: str) -> str:
    if explicit_move and explicit_move != "auto":
        return explicit_move
    m = MOVE_NAME_RE.search(path.name)
    if m:
        return m.group(1).lower()
    return "auto_generic"


def decide_side_from_cap(
    cap: cv2.VideoCapture,
    first_frame: np.ndarray,
    video_path: Path,
    requested_side: str,
    model: Wholebody,
) -> tuple[str, bool]:
    if requested_side != "auto":
        return requested_side, False
    _h, w = first_frame.shape[:2]
    if w < 960:
        return "full", False
    if re.search(r"_(1x|025x)\.mp4$", video_path.name, re.IGNORECASE):
        return "left", False

    left_dets = 0
    right_dets = 0

    def tally(frame: np.ndarray) -> None:
        nonlocal left_dets, right_dets
        bboxes = model.det_model(frame)
        if bboxes is None or len(bboxes) == 0:
            return
        for box in bboxes:
            cx = 0.5 * float(box[0] + box[2])
            if cx < w * 0.5:
                left_dets += 1
            else:
                right_dets += 1

    tally(first_frame)
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    did_seek = False
    if total_frames > 1:
        step = max(1, total_frames // 5)
        sample_indices = [idx for idx in range(step, total_frames, step)][:4]
        for idx in sample_indices:
            cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
            did_seek = True
            ok, sample_frame = cap.read()
            if not ok or sample_frame is None:
                continue
            tally(sample_frame)
    if left_dets >= 1 and right_dets >= 1:
        return "left", did_seek
    return "full", did_seek


def crop_frame(frame: np.ndarray, side: str) -> np.ndarray:
    h, w = frame.shape[:2]
    if side == "left":
        return frame[:, : w // 2]
    if side == "right":
        return frame[:, w // 2 :]
    return frame


def pick_primary_person(
    bboxes: np.ndarray,
    kps: np.ndarray,
    scs: np.ndarray,
    prev_center: tuple[float, float] | None,
):
    if bboxes is None or len(bboxes) == 0 or kps is None or len(kps) == 0:
        return None
    best = None
    best_rank = -1e18
    for i in range(min(len(bboxes), len(kps))):
        kp = kps[i]
        sc = scs[i]
        box = bboxes[i]
        body_sc = float(np.mean(sc[[5, 6, 11, 12, 15, 16]]))
        all_body_sc = float(np.mean(sc[:17]))
        if body_sc < 0.12 and all_body_sc < 0.15:
            continue
        x1, y1, x2, y2 = float(box[0]), float(box[1]), float(box[2]), float(box[3])
        bbox_h = max(1.0, y2 - y1)
        cx = 0.5 * (x1 + x2)
        cy = 0.5 * (y1 + y2)
        rank = body_sc
        if prev_center is not None:
            dist = math.hypot(cx - prev_center[0], cy - prev_center[1])
            rank -= 0.001 * dist
        if rank > best_rank:
            best_rank = rank
            best = (kp, sc, [x1, y1, x2, y2], bbox_h, (cx, cy), body_sc)
    return best


def compute_head_diag(kp: np.ndarray, sc: np.ndarray) -> float | None:
    head_pts = kp[0:5][sc[0:5] >= 0.30]
    if len(head_pts) >= 2:
        diag = float(math.hypot(float(np.ptp(head_pts[:, 0])), float(np.ptp(head_pts[:, 1]))))
        if diag >= 2.0:
            return diag
        if kp.shape[0] >= FACE_LANDMARKS.stop:
            good_face = kp[FACE_LANDMARKS][sc[FACE_LANDMARKS] >= 0.30]
            if len(good_face) >= 2:
                return max(
                    1.0,
                    0.35 * float(math.hypot(float(np.ptp(good_face[:, 0])), float(np.ptp(good_face[:, 1])))),
                )
        return max(1.0, diag)
    if kp.shape[0] >= FACE_LANDMARKS.stop:
        good_face = kp[FACE_LANDMARKS][sc[FACE_LANDMARKS] >= 0.30]
        if len(good_face) >= 2:
            return max(
                1.0,
                0.35 * float(math.hypot(float(np.ptp(good_face[:, 0])), float(np.ptp(good_face[:, 1])))),
            )
    return None


def dense_face_bounds(kp: np.ndarray, sc: np.ndarray) -> np.ndarray | None:
    if kp.shape[0] < FACE_LANDMARKS.stop:
        return None
    face = kp[FACE_LANDMARKS]
    observed = (sc[FACE_LANDMARKS] >= 0.35) & np.isfinite(face).all(axis=1)
    if np.count_nonzero(observed) < 51:
        return None
    lower, upper = np.percentile(face[observed], [5, 95], axis=0)
    return np.concatenate((lower, upper)) if np.all(upper - lower >= 2.0) else None


def measure_head(
    model: Wholebody,
    roi: np.ndarray,
    bbox: list[float],
    kp: np.ndarray,
    sc: np.ndarray,
) -> tuple[float | None, np.ndarray | None, np.ndarray | None]:
    head_diag = compute_head_diag(kp, sc)
    face = dense_face_bounds(kp, sc)
    x1, y1, x2, y2 = bbox
    # RTMPose pads to a 3:4 portrait input. A wide strike box can make the
    # face too small to distinguish from the shoulder or raised fist.
    width = (y2 - y1) * 0.75
    if x2 - x1 <= width:
        return head_diag, face, None

    center_x = (x1 + x2) * 0.5
    portrait_box = np.array([[center_x - width * 0.5, y1, center_x + width * 0.5, y2]])
    retry_kps, retry_scores = model.pose_model(roi, bboxes=portrait_box)
    if retry_kps is None or len(retry_kps) == 0:
        return head_diag, face, None
    retry_diag = compute_head_diag(retry_kps[0], retry_scores[0])
    if retry_diag is not None and (
        head_diag is None or np.mean(retry_scores[0, :5]) >= np.mean(sc[:5]) + 0.05
    ):
        head_diag = retry_diag
    return head_diag, face, dense_face_bounds(retry_kps[0], retry_scores[0])


def merge_face_views(portrait: np.ndarray, full: np.ndarray) -> np.ndarray:
    portrait_sizes = np.linalg.norm(portrait[:, 2:] - portrait[:, :2], axis=1)
    full_sizes = np.linalg.norm(full[:, 2:] - full[:, :2], axis=1)
    paired = np.isfinite(portrait_sizes) & np.isfinite(full_sizes)
    a, b = portrait[paired], full[paired]
    overlap = np.minimum(a[:, 2:], b[:, 2:]) - np.maximum(a[:, :2], b[:, :2])
    intersection = np.prod(np.maximum(overlap, 0), axis=1)
    union = np.prod(a[:, 2:] - a[:, :2], axis=1) + np.prod(b[:, 2:] - b[:, :2], axis=1) - intersection
    same_face = intersection >= 0.5 * union
    # Both views use image pixels. Calibrate only when they repeatedly
    # measure the same region, even if a wrong region has confident landmarks.
    scale = 1.0
    if np.count_nonzero(same_face) >= 3:
        scale = np.median(portrait_sizes[paired][same_face] / full_sizes[paired][same_face])
    return np.where(np.isfinite(portrait_sizes), portrait_sizes, full_sizes * scale)


def match_head_scale(preferred: np.ndarray, fallback: np.ndarray) -> np.ndarray:
    """Use overlapping observations to compare different landmark families."""
    preferred_observed = np.isfinite(preferred)
    fallback_observed = np.isfinite(fallback)
    overlap = preferred_observed & fallback_observed
    if np.count_nonzero(overlap) < 3:
        return preferred if preferred_observed.sum() >= fallback_observed.sum() else fallback
    scale = np.median(preferred[overlap] / fallback[overlap])
    return np.where(preferred_observed, preferred, fallback * scale)


def median_filter_3(arr: np.ndarray) -> np.ndarray:
    if len(arr) < 3:
        return arr.copy()
    padded = np.pad(arr, (1, 1), mode="edge")
    windows = np.stack([padded[:-2], padded[1:-1], padded[2:]], axis=1)
    return np.median(windows, axis=1)


def local_pixel_match(source: np.ndarray, target: np.ndarray, point: np.ndarray, radius: int,
                      search: int) -> np.ndarray | None:
    x, y = np.rint(point).astype(int)
    margin = radius + search
    if not (margin <= x < source.shape[1] - margin and margin <= y < source.shape[0] - margin):
        return None
    template = source[y - radius:y + radius + 1, x - radius:x + radius + 1]
    window = target[y - margin:y + margin + 1, x - margin:x + margin + 1]
    if np.std(template) < 8:
        return None
    scores = cv2.matchTemplate(window, template, cv2.TM_CCOEFF_NORMED)
    _, peak, _, (dx, dy) = cv2.minMaxLoc(scores)
    scores[max(0, dy - 5):dy + 6, max(0, dx - 5):dx + 6] = -1
    if peak < 0.65 or peak - float(np.max(scores)) < 0.035:
        return None
    return np.array([x + dx - search, y + dy - search])


def register_face(source, target, centers, height: float) -> tuple[float, int] | None:
    if source is None or target is None:
        return None
    center, destination = centers
    radii = height * np.array([0.17, 0.16])
    x0, y0 = np.maximum(np.rint(center - radii).astype(int), 0)
    x1, y1 = np.minimum(np.rint(center + radii).astype(int), source.shape[::-1])
    if min(x1 - x0, y1 - y0) < 12:
        return None
    corners = cv2.goodFeaturesToTrack(source[y0:y1, x0:x1], maxCorners=58, qualityLevel=0.01,
                                      minDistance=max(5, min(7, round(height * 0.026))), blockSize=5)
    if corners is None:
        return None
    radius = max(4, min(8, round(height * 0.03)))
    search = max(15, min(65, round(height * 0.245)))
    pairs = []
    for point in corners[:, 0, :] + (x0, y0):
        found = local_pixel_match(source, target, point, radius, search)
        if found is None or np.any(np.abs(found - destination) > radii):
            continue
        returned = local_pixel_match(target, source, found, radius, search)
        if returned is not None and np.linalg.norm(returned - point) <= 2:
            pairs.append((point, found))
    if len(pairs) < 6:
        return None
    before, after = np.asarray(pairs, dtype=np.float32).transpose(1, 0, 2)
    matrix, mask = cv2.estimateAffinePartial2D(
        np.ascontiguousarray(before), np.ascontiguousarray(after),
        ransacReprojThreshold=3, maxIters=60,
    )
    if matrix is None:
        return None
    inliers = mask.ravel().astype(bool)
    # A single shared accessory or an accidental local match cannot explain
    # a change across the region. Require spread in both image directions.
    count = int(inliers.sum())
    if count < max(6, 0.55 * len(pairs)):
        return None
    before, after = before[inliers], after[inliers]
    if np.any(np.minimum(np.ptp(before, axis=0), np.ptp(after, axis=0)) < radii * 0.60):
        return None
    if np.any(np.abs(np.array([before.mean(axis=0), after.mean(axis=0)]) - centers) > radii * 0.60):
        return None
    scale = float(np.linalg.norm(matrix[0, :2]))
    return (scale, count) if scale > 0 else None


def head_scale_metrics(values: np.ndarray) -> tuple[float, float]:
    return (
        float(np.std(values)) / max(1e-6, float(np.mean(values))),
        float(np.max(values)) / max(1e-6, float(np.min(values))),
    )


def hip_discontinuities(steps: np.ndarray, accelerations: np.ndarray, *, peak_only: bool) -> list[tuple[int, str]]:
    max_d1, max_d2 = float(np.max(steps)), float(np.max(accelerations))
    if max_d1 <= HIP_STEP_LIMIT and max_d2 <= HIP_ACCEL_LIMIT:
        return []
    failed_steps = steps > HIP_STEP_LIMIT
    worst = int(np.argmax(steps if max_d1 > HIP_STEP_LIMIT else accelerations))
    findings = [(worst + 1, f"Hip vertical discontinuity (max_d1={max_d1:.4f}, max_d2={max_d2:.4f})")]
    if peak_only:
        return findings
    findings.extend(
        (int(edge) + 1, f"Hip vertical discontinuity (d1={steps[edge]:.4f})")
        for edge in np.flatnonzero(failed_steps) if edge != worst
    )
    # An acceleration changes the step on either side of its central tick.
    # List it independently only when neither step already explains it.
    findings.extend(
        (int(edge) + 1, f"Hip vertical discontinuity (d2={accelerations[edge]:.4f})")
        for edge in np.flatnonzero(accelerations > HIP_ACCEL_LIMIT)
        if edge != worst and not (failed_steps[edge] or failed_steps[edge + 1])
    )
    return findings


def capture_head_center(sample: dict) -> np.ndarray | None:
    center = sample.get("headCenter")
    if (
        isinstance(center, list) and len(center) == 2
        and all(type(v) in (int, float) and math.isfinite(v) for v in center)
        and 0 <= center[0] < 640 and 0 <= center[1] < 720
    ):
        return np.asarray(center, dtype=float)
    return None


def head_reference_ticks(samples, trusted, tick: int, direction: int) -> Iterable[int]:
    previous = samples[tick]
    seen_action = previous.get("activeMove") is not None
    tried = set()
    for ref in range(tick + direction, len(trusted) if direction > 0 else -1, direction):
        sample = samples.get(ref)
        if sample is None or sample.get("segment") != previous.get("segment"):
            break
        action, prior_action = sample.get("activeMove"), previous.get("activeMove")
        clock, prior_clock = sample.get("actionTick"), previous.get("actionTick")
        if action is not None and seen_action and (
            action != prior_action
            or (type(clock) is int and type(prior_clock) is int and direction * (clock - prior_clock) < 0)
        ):
            break
        seen_action |= action is not None
        previous = sample
        drawing = sample.get("cel")
        if trusted[ref] and isinstance(drawing, str) and drawing and drawing not in tried:
            yield ref
            tried.add(drawing)
            if len(tried) == HEAD_REFERENCE_DRAWINGS:
                break


def corroborate_head_scale(values, evaluated, extrema, records, read_pixels, height, samples=None):
    center = float(np.median(evaluated))
    trusted = (values >= center / 1.25) & (values <= center * 1.25)
    suspect = np.flatnonzero(~trusted & (
        (values < np.max(extrema) / HEAD_RATIO_LIMIT)
        | (values > np.min(extrema) * HEAD_RATIO_LIMIT)
    ))
    evidence = []
    if len(suspect) > MAX_PIXEL_OUTLIERS:
        return evidence
    # References still supply a measured size. A shoulder reading cannot
    # become a trusted size simply by placing the crop over the helmet.
    localized = trusted & np.asarray([
        row is not None and row["rendered_head"] is not None and row["face_center"] is not None
        and np.linalg.norm(row["face_center"] - row["rendered_head"]) <= 0.10 * height
        for row in records
    ])
    original = values.copy()
    for tick in suspect.tolist():
        if records[tick] is None:
            continue
        use_rendered = records[tick]["rendered_head"] is not None
        key = "rendered_head" if use_rendered else "face_center"
        if records[tick][key] is None:
            continue
        if use_rendered and samples and samples.get(tick, {}).get("cel"):
            references = [head_reference_ticks(samples, localized, tick, direction) for direction in (-1, 1)]
        else:
            anchors = localized if use_rendered else trusted
            previous = np.flatnonzero(anchors[max(0, tick - 12):tick]) + max(0, tick - 12)
            following = np.flatnonzero(anchors[tick + 1:tick + 13]) + tick + 1
            if not len(previous) or not len(following):
                continue
            references = [(int(previous[-1]),), (int(following[0]),)]
        estimates = []
        for candidates in references:
            for ref in candidates:
                if records[ref] is None or records[ref][key] is None:
                    continue
                frames = (read_pixels(tick), read_pixels(ref))
                centers = [records[i][key] for i in (tick, ref)]
                match = register_face(*frames, centers, height * 0.75 if use_rendered else height)
                if match is None and not use_rendered:
                    # Try the midpoint if one landmark family crops an ear or muzzle.
                    alternative = centers.copy()
                    for k, i in enumerate((tick, ref)):
                        coarse = records[i]["coarse_face_center"]
                        if coarse is not None and abs(coarse[1] - centers[k][1]) > 0.16 * height:
                            alternative[k] = (centers[k] + coarse) * 0.5
                    if any(initial is not revised for initial, revised in zip(centers, alternative)):
                        match = register_face(*frames, alternative, height)
                if match is None:
                    continue
                scale, tracks = match
                # A measured scale change stops the search, even when
                # another drawing could produce a more favorable estimate.
                if not use_rendered or 1 / HEAD_RATIO_LIMIT <= scale <= HEAD_RATIO_LIMIT:
                    estimates.append((original[ref] / scale, ref, scale, tracks))
                break
        if len(estimates) != 2:
            continue
        low, high = sorted(row[0] for row in estimates)
        # The two references must independently identify the same bias.
        # Use only the correction both registrations support.
        if low > 1.15 * original[tick] and original[tick] < center:
            corrected = min(low, center)
        elif high * 1.15 < original[tick] and original[tick] > center:
            corrected = max(high, center)
        else:
            continue
        values[tick] = corrected
        evidence.append({"tick": tick, "landmarkScale": round(float(original[tick]), 5),
                         "pixelScale": round(float(corrected), 5),
                         **({"localization": "rendered_head"} if use_rendered else {}),
                         "references": [{"tick": ref, "tracks": tracks, "scale": round(scale, 4)}
                                        for _, ref, scale, tracks in estimates]})
    return evidence


def count_chroma_green_pixels(roi: np.ndarray, matte: np.ndarray | None = None) -> int:
    h = roi.shape[0]
    rows = slice(40, 596) if h >= 600 else slice(None)
    band = roi[rows]
    pixels = band[matte[rows]] if matte is not None else band
    b = pixels[..., 0].astype(np.int16)
    g = pixels[..., 1].astype(np.int16)
    r = pixels[..., 2].astype(np.int16)
    mask = (g > 140) & ((g - np.maximum(r, b)) > 55)
    return int(np.count_nonzero(mask))


def extract_foreground_rgb_mean(
    roi: np.ndarray,
    matte: np.ndarray | None = None,
) -> tuple[float, float, float, float] | None:
    h, w = roi.shape[:2]
    y0, y1 = (40, min(h, 596)) if h >= 600 else (0, h)
    if y1 <= y0 or w <= 0:
        return None
    band = roi[y0:y1, :, :]
    if matte is not None:
        fg = band[matte[y0:y1]]
    else:
        bg_sample = band[:4].reshape(-1, 3)
        bg_bgr = np.median(bg_sample, axis=0).astype(np.int16)
        diff = np.max(np.abs(band.astype(np.int16) - bg_bgr), axis=2)
        fg = band[diff > 28]
    if len(fg) < 32:
        return None
    mean_b = float(np.mean(fg[:, 0]))
    mean_g = float(np.mean(fg[:, 1]))
    mean_r = float(np.mean(fg[:, 2]))
    mean_luma = 0.299 * mean_r + 0.587 * mean_g + 0.114 * mean_b
    return (mean_r, mean_g, mean_b, mean_luma)


def compute_palette_flicker(
    fg_rgb_series: list[tuple[float, float, float, float] | None],
    seg_labels: list[str | None] | None = None,
) -> tuple[float, int]:
    max_delta = 0.0
    max_tick = 0
    n = len(fg_rgb_series)
    for i in range(n):
        cur = fg_rgb_series[i]
        if cur is None:
            continue
        neighbors = []
        for offset in (-2, -1, 1, 2):
            j = i + offset
            if j < 0 or j >= n:
                continue
            if seg_labels is not None and seg_labels[j] != seg_labels[i]:
                continue
            if fg_rgb_series[j] is not None:
                neighbors.append(fg_rgb_series[j])
        if len(neighbors) < 2:
            continue
        arr = np.array(neighbors, dtype=float)
        med = np.median(arr, axis=0)
        delta = float(np.max(np.abs(np.array(cur, dtype=float) - med)))
        if delta > max_delta:
            max_delta = delta
            max_tick = i
    return (round(max_delta, 3), int(max_tick))


def move_sidecar_path(mp4_path: Path) -> Path:
    stem = re.sub(r"_(?:1x|025x)$", "", mp4_path.stem, flags=re.IGNORECASE)
    return mp4_path.parent / f"{stem}_meta.json"


def capture_input_label(path: Path) -> str:
    windows_path = PureWindowsPath(str(path))
    if not path.is_absolute() and (windows_path.anchor or (".." in windows_path.parts and ".." not in path.parts)):
        return windows_path.name
    if not path.is_absolute() and ".." not in path.parts:
        return path.as_posix()
    absolute_path = Path(os.path.abspath(path))
    try:
        return absolute_path.relative_to(REPO_ROOT).as_posix()
    except ValueError:
        return absolute_path.name


def capture_evidence(mp4_path: Path) -> dict:
    with mp4_path.open("rb") as clip:
        video_hash = hashlib.file_digest(clip, "sha256").hexdigest()
    try:
        sidecar_hash = hashlib.sha256(move_sidecar_path(mp4_path).read_bytes()).hexdigest()
    except FileNotFoundError:
        sidecar_hash = None
    return {"videoSha256": video_hash, "sidecarSha256": sidecar_hash}


def read_move_sidecar(mp4_path: Path, expected_digest: str | None = None) -> dict:
    sidecar_path = move_sidecar_path(mp4_path)
    try:
        encoded = sidecar_path.read_bytes()
        if expected_digest is not None and hashlib.sha256(encoded).hexdigest() != expected_digest:
            return {}
        raw = json.loads(encoded)
    except (OSError, ValueError):
        return {}
    return raw if isinstance(raw, dict) else {}


def sidecar_ticks(sidecar: dict) -> dict[int, dict] | None:
    ticks = sidecar.get("ticks")
    if not isinstance(ticks, list):
        return None
    by_tick: dict[int, dict] = {}
    for idx, entry in enumerate(ticks):
        if not isinstance(entry, dict):
            continue
        t_val = entry.get("tick")
        key = int(t_val) if isinstance(t_val, int) else idx
        by_tick[key] = entry
    return by_tick if by_tick else None


def valid_model_report(report: object, fighter: str) -> bool:
    return (
        isinstance(report, dict)
        and type(report.get("schemaVersion")) is int and report["schemaVersion"] == 1
        and report.get("fighter") == fighter
        and type(report.get("checks")) is int and report["checks"] > 0
        and isinstance(report.get("metrics"), dict)
        and all(type(report["metrics"].get(key)) is int and report["metrics"][key] > 0
                for key in ("exposures", "guardEdges"))
        and isinstance(report.get("failures"), list)
        and all(
            isinstance(failure, dict)
            and all(isinstance(failure.get(key), str) and failure[key].strip() for key in ("move", "pose", "issue"))
            and type(failure.get("tick")) is int and failure["tick"] >= 0
            for failure in report["failures"]
        )
    )


def grounded_samples(sidecar_map: dict[int, dict] | None, frame_count: int) -> np.ndarray | None:
    if not sidecar_map:
        return None
    values = [sidecar_map.get(tick, {}).get("grounded") for tick in range(frame_count)]
    if not all(type(value) is bool for value in values):
        return None
    return np.asarray(values, dtype=bool)


def airborne_render_transform(sidecar_map: dict[int, dict] | None, frame_count: int) -> np.ndarray | None:
    if not sidecar_map:
        return None
    transform = []
    for tick in range(frame_count):
        sample = sidecar_map.get(tick, {})
        root, scale = sample.get("renderRootY"), sample.get("renderScaleY")
        if not all(type(value) in (int, float) and math.isfinite(value) for value in (root, scale)) or scale <= 0:
            return None
        transform.append((root, scale))
    return np.asarray(transform, dtype=float)


def rendered_cels(samples: Iterable[dict]) -> set[str]:
    return {cel for sample in samples if isinstance(cel := sample.get("cel"), str) and cel}


def airborne_coverage_issue(ticks: list[dict], sidecar: dict) -> tuple[int, str] | None:
    roots = [sample.get("rootY") for sample in ticks]
    if not all(type(y) in (int, float) and math.isfinite(y) for y in roots):
        return 0, "Airborne capture is missing simulated root height"
    grounded = [sample.get("grounded") for sample in ticks]
    phases = [(state, len(list(group))) for state, group in groupby(grounded)]
    if (
        not all(type(state) is bool for state in grounded)
        or [state for state, _ in phases] not in ([False, True], [True, False, True])
        or phases[-1][1] < 3
        or any(sample.get("poseMove") != "guard" for sample in ticks[-2:])
    ):
        return 0, "Airborne capture must include one flight and grounded recovery into guard"
    apex = roots.index(min(roots))
    floor = roots[-1]
    if (
        apex == 0 or floor - roots[apex] < 32
        or any(b > a for a, b in zip(roots[:apex], roots[1:apex + 1]))
        or any(b < a for a, b in zip(roots[apex:], roots[apex + 1:]))
        or not all(state == (y >= floor) for state, y in zip(grounded, roots))
    ):
        return apex, "Airborne capture must show ascent, descent and landing at the floor"
    if len(rendered_cels(sample for sample in ticks if not sample["grounded"])) < 2:
        return apex, "Airborne capture did not render distinct flight poses"
    if airborne_render_transform(sidecar_ticks(sidecar), len(ticks)) is None:
        return 0, "Airborne capture is missing the rendered root or vertical scale"
    return None


def normal_coverage_issue(move: str, ticks: list[dict]) -> tuple[int, str] | None:
    actions = [
        (action, list(group)) for action, group in groupby(ticks, key=lambda sample: sample.get("activeMove"))
        if action is not None
    ]
    expected = ("jab", "jab2") if move == "jab2" else (move,)
    if tuple(action for action, _ in actions) != expected:
        return 0, f"Capture did not execute {move} in the expected action sequence"
    for action, samples in actions:
        first = samples[0]["tick"]
        progression = [sample.get("actionTick") for sample in samples]
        if (
            len(progression) < 3
            or not all(type(tick) is int and tick >= 0 for tick in progression)
            or progression[0] > 1
            or any(not 0 <= b - a <= 1 for a, b in zip(progression, progression[1:]))
        ):
            return first, f"{action} capture must include its onset and consecutive action ticks"
        if not any(sample.get("strikeActive") is True for sample in samples):
            return first, f"{action} capture never reached a live strike window"
        if len(rendered_cels(samples)) < 2:
            return first, f"{action} capture did not render distinct strike poses"
        expected_ground = move not in AIRBORNE_MOVES
        if any(sample.get("grounded") is not expected_ground for sample in samples):
            return first, f"{action} capture executed in the wrong grounded or airborne state"
    if any(sample.get("poseMove") != "guard" or sample.get("activeMove") is not None
           or sample.get("grounded") is not True for sample in ticks[-2:]):
        return ticks[-1]["tick"], f"{move} capture did not recover into guard"
    return None


def special_replay_issue(sidecar: dict, ticks: list[dict], visual: dict) -> tuple[int, str] | None:
    segments = [(segment, list(group)) for segment, group in groupby(ticks, key=lambda sample: sample.get("segment"))]
    if tuple(segment for segment, _ in segments) != SPECIAL_SEGMENTS:
        return 0, "Specials capture must include neutral, forward, down, back and super in order"
    panels = [("candidate", "specialMoves", "activeMove", "actionTick", "state", "grounded")]
    if sidecar.get("ref"):
        if visual.get("visual_sample_scope") != "actor_matte":
            return 0, "Specials capture is missing actor-matte visual measurements"
        panels.append(("reference", "referenceSpecialMoves", "referenceActiveMove",
                       "referenceActionTick", "referenceState", "referenceGrounded"))
    for panel, mapping, move_key, tick_key, state_key, ground_key in panels:
        expected = sidecar.get(mapping)
        if (
            not isinstance(expected, dict) or set(expected) != set(SPECIAL_SEGMENTS)
            or not all(isinstance(move, str) and move for move in expected.values())
            or len(set(expected.values())) != len(SPECIAL_SEGMENTS)
        ):
            return 0, f"Specials capture is missing expected {panel} move IDs"
        for segment, samples in segments:
            active = [sample for sample in samples if sample.get(move_key) is not None]
            first = active[0] if active else {}
            if first.get(move_key) != expected[segment] or type(first.get(tick_key)) is not int or first[tick_key] not in (0, 1):
                return samples[0]["tick"], f"Special {segment} did not show the {panel} starting {expected[segment]}"
            attack = [sample for sample in active if sample[move_key] == expected[segment]]
            if len(attack) < 3 or (panel == "candidate" and len(rendered_cels(attack)) < 2):
                return first["tick"], f"Special {segment} did not render enough of the {panel} action"
            if panel == "candidate" and sidecar.get("ref") and segment not in visual.get("visual_active_segments", ()):
                return first["tick"], f"Special {segment} has no visible actor-matte samples during the action"
            tail = samples[-SPECIAL_RECOVERY_TICKS:]
            if len(tail) < SPECIAL_RECOVERY_TICKS or any(
                sample.get(state_key) != "idle" or sample.get(ground_key) is not True
                or move_key not in sample or sample[move_key] is not None for sample in tail
            ):
                return samples[-1]["tick"], f"Special {segment} did not finish with grounded {panel} guard recovery"
    return None


def capture_coverage_issue(move: str, sidecar: dict, result: dict) -> tuple[int, str] | None:
    ticks = sidecar.get("ticks")
    if (
        not isinstance(ticks, list) or len(ticks) < 3 or len(ticks) != result["frameCount"]
        or not all(isinstance(sample, dict) and type(sample.get("tick")) is int and sample["tick"] == tick
                   for tick, sample in enumerate(ticks))
    ):
        return 0, "Capture coverage requires one consecutive tick sample per decoded frame"
    if sidecar.get("ref") and result["side"] != "left":
        return 0, "Capture coverage requires the candidate panel"
    if "soleMaskFormat" in sidecar and (
        sidecar["soleMaskFormat"] != SOLE_MASK_FORMAT or result.get("soleMaskFormat") != SOLE_MASK_FORMAT
        or result.get("metrics", {}).get("sole_mask_grounded_samples") != sum(sample.get("grounded") is True for sample in ticks)
    ):
        return 0, "Capture is missing validated grounded sole-mask measurements"
    if move == "guard":
        cels = [sample.get("cel") for sample in ticks]
        if any(not isinstance(cel, str) or not cel for cel in cels):
            return 0, "Guard capture is missing a rendered cel"
        exposures = [cel for cel, _ in groupby(cels)]
        if exposures[0] not in exposures[2:]:
            return 0, "Guard capture did not complete a guard loop"
        if not all(sample.get("grounded") is True for sample in ticks):
            return 0, "Guard capture must remain grounded"
    elif move in AIRBORNE_MOVES:
        issue = airborne_coverage_issue(ticks, sidecar)
        if issue:
            return issue
    elif move == "specials":
        return special_replay_issue(sidecar, ticks, result.get("metrics", {}))
    return normal_coverage_issue(move, ticks) if move in NORMALS else None


def apply_capture_checks(result: dict, sidecar: dict) -> None:
    if not any(key in sidecar for key in (*CAPTURE_PROVENANCE_KEYS, "modelContinuity")):
        return
    move = result["move"]
    assertions = result["assertions"]
    flags = result["flaggedTicks"]
    for key in (*CAPTURE_PROVENANCE_KEYS, *REVIEW_PROVENANCE_KEYS):
        if key in sidecar:
            result[key] = sidecar[key]
    fighter = sidecar.get("fighter")
    generation = result.get("atlasGeneration")
    valid_provenance = (
        isinstance(fighter, str) and bool(fighter) and sidecar.get("move") == move
        and result.get("captureMode") in ("built", "draft")
        and isinstance(generation, str) and re.fullmatch(r"[a-f0-9]{64}", generation)
        and result.get("facing") in ("left", "right") and "wall" in result
        and result["wall"] in (None, "self", "rival")
    )
    coverage_issue = capture_coverage_issue(move, sidecar, result) if valid_provenance else (
        0, "Capture is missing atlas, mode, facing or wall provenance"
    )
    assertions[COVERAGE_ASSERTION] = coverage_issue is None
    if coverage_issue:
        tick, issue = coverage_issue
        flags.append({**build_flagged_tick(move, tick, issue, sidecar_ticks(sidecar)), "check": COVERAGE_ASSERTION})
    if move == "guard":
        report = sidecar.get("modelContinuity")
        result["modelContinuity"] = report
        valid = valid_provenance and valid_model_report(report, fighter)
        assertions[MODEL_ASSERTION] = bool(valid and not report["failures"])
        if valid:
            flags.extend({**failure, "captureMove": move, "tickSource": "modelSimulation"} for failure in report["failures"])
        else:
            flags.append(build_flagged_tick(move, 0, "Guard capture is missing a valid model continuity report",
                                            sidecar_ticks(sidecar)))
    result.update(assertions)


def decode_actor_matte(encoded: str | None, height: int, width: int, tick: int) -> np.ndarray:
    pixel_count = height * width
    packed_size = (pixel_count + 7) // 8
    try:
        if not isinstance(encoded, str) or len(encoded) > packed_size * 2 + 64:
            raise ValueError("Missing or oversized actor matte")
        stream = zlib.decompressobj()
        packed = stream.decompress(base64.b64decode(encoded, validate=True), packed_size + 1)
        if len(packed) != packed_size or not stream.eof or stream.unused_data:
            raise ValueError("Unexpected actor matte payload size")
    except (ValueError, zlib.error) as exc:
        raise RuntimeError(f"Invalid actor matte at capture tick {tick}") from exc
    bits = np.unpackbits(np.frombuffer(packed, dtype=np.uint8), count=pixel_count, bitorder="big")
    return bits.reshape(height, width).view(bool)


def build_flagged_tick(
    move_name: str,
    video_tick: int,
    issue: str,
    sidecar_map: dict[int, dict] | None,
) -> dict:
    vtick = max(0, int(video_tick))
    entry = sidecar_map.get(vtick) if sidecar_map else None
    if entry:
        pose_id = entry.get("poseId")
        cel = entry.get("cel")
        pose_move = entry.get("poseMove")
        flagged_move = pose_move.strip() if isinstance(pose_move, str) and pose_move.strip() else move_name
        if isinstance(pose_id, str) and pose_id.strip():
            pose = pose_id.strip()
        elif isinstance(cel, str) and cel.strip():
            pose = cel.strip()
        else:
            pose = f"{flagged_move}_{vtick + 1:02d}"
        mt = entry.get("moveTick")
        tick_val = int(mt) if isinstance(mt, int) and mt >= 0 else vtick
        flag = {
            "move": flagged_move,
            "tick": tick_val,
            "videoTick": vtick,
            "pose": pose,
            "issue": issue,
        }
        if flagged_move != move_name:
            flag["captureMove"] = move_name
        return flag
    return {
        "move": move_name,
        "tick": vtick,
        "videoTick": vtick,
        "pose": f"{move_name}_{vtick + 1:02d}",
        "issue": issue,
    }


def panel_x_transform(sidecar_map: dict[int, dict] | None, frame_count: int, side: str) -> np.ndarray | None:
    if not sidecar_map:
        return None
    panel_name = "reference" if side == "right" else "candidate"
    transforms = []
    for tick in range(frame_count):
        panels = sidecar_map.get(tick, {}).get("panels")
        panel = panels.get(panel_name) if isinstance(panels, dict) else None
        if not isinstance(panel, dict):
            return None
        offset, scale = panel.get("xOffset"), panel.get("xScale")
        if not all(type(v) in (int, float) and math.isfinite(v) for v in (offset, scale)) or scale <= 0:
            return None
        transforms.append((offset, scale))
    return np.asarray(transforms, dtype=float)


def longest_unlocked_stance(
    ankles: np.ndarray,
    detected: np.ndarray,
    soles: list[np.ndarray] | None = None,
    *,
    alpha_primary: bool = False,
) -> tuple[int, int, list[int]]:
    """Find the longest run without a grounded ankle staying near one stage point."""
    half_window = STANCE_WINDOW_TICKS // 2
    gap_start = half_window
    longest_start, longest_length = gap_start, 0
    pixel_contacts = []
    for tick in range(half_window, len(ankles) - half_window):
        start, end = tick - half_window, tick + half_window + 1
        positions = ankles[start:end]
        anchors = ankles[tick]
        # Compare both ankles to each fixed anchor. A left/right label swap
        # cannot interrupt support, and a pivot can move within the tolerance.
        distances = np.linalg.norm(positions[:, :, None] - anchors, axis=-1).min(axis=1)
        observed_nearby = (distances <= STANCE_LOCK_RADIUS) & detected[start:end, None]
        ground_y = np.median(positions[:, :, 1].max(axis=1))
        grounded = anchors[:, 1] >= ground_y - 2 * STANCE_LOCK_RADIUS
        supported = not alpha_primary and np.any(grounded & (observed_nearby.sum(axis=0) >= STANCE_WINDOW_TICKS - 1))
        if not supported and soles is not None and held_sole(soles[start:end]):
            supported = True
            pixel_contacts.append(tick)
        if supported:
            gap_start = tick + 1
        elif tick - gap_start + 1 > longest_length:
            longest_start, longest_length = gap_start, tick - gap_start + 1
    return longest_start, longest_length, pixel_contacts


def held_sole(exposures: list[np.ndarray]) -> bool:
    # Match each visible span to one fixed contact throughout the window.
    # This rejects a moving footprint even if every adjacent step is short.
    return any(
        sum(planted_sole(anchor[None, :], sample, STANCE_LOCK_RADIUS) for sample in exposures)
        >= STANCE_WINDOW_TICKS - 1
        for anchors in exposures for anchor in anchors
    )


def stride_width_observations(
    ankles: np.ndarray, detected: np.ndarray
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    separation = ankles[:, 0] - ankles[:, 1]
    width = np.abs(separation[:, 0])
    # A pair inside one ankle's position tolerance cannot resolve two
    # landmarks. Keep narrow widths when the ankles are separated vertically.
    observed = detected & (np.linalg.norm(separation, axis=1) > STANCE_LOCK_RADIUS)
    neighbors = np.pad(observed, (1, 1), mode="edge")
    filter_here = observed & neighbors[:-2] & neighbors[2:]
    return width, np.where(filter_here, median_filter_3(width), width), observed


def repeated_stride_range(width: np.ndarray, observed: np.ndarray, sidecar_map: dict[int, dict]) -> float:
    def walking_cel(tick: int) -> str | None:
        sample = sidecar_map.get(tick, {})
        cel = sample.get("cel")
        return cel if sample.get("poseMove") == "walk" and isinstance(cel, str) and cel else None

    exposures: dict[str, list[float]] = {}
    for cel, run in groupby(range(len(width)), key=walking_cel):
        samples = [width[tick] for tick in run if observed[tick]]
        if cel and samples:
            exposures.setdefault(cel, []).append(float(np.median(samples)))
    # A one-tick exposure may be a real extremum. Confirm its measured
    # width across separate occurrences of that drawing before using it.
    supported = [
        np.median(samples) for samples in exposures.values()
        if len(samples) >= 2 and np.ptp(samples) <= STANCE_LOCK_RADIUS
    ]
    return float(np.ptp(supported)) if len(supported) >= 2 else 0.0


def stride_phase_changes(width: np.ndarray, observed: np.ndarray, center: float) -> list[int]:
    # Fighting shuffles expand and close the stance without swapping which foot
    # is in front. Measure separation so detector label swaps cannot count as steps.
    deadband = MIN_STRIDE_IQR90 / 4
    phase = np.where(width > center + deadband, 1, np.where(width < center - deadband, -1, 0))
    phase[~observed] = 0
    changes = []
    confirmed = 0
    for i in range(1, len(phase)):
        if phase[i] and phase[i] == phase[i - 1] and phase[i] != confirmed:
            if confirmed:
                changes.append(i - 1)
            confirmed = phase[i]
    return changes


def decoded_sole_masks(sidecar: dict, samples, move: str, side: str, frame_size) -> dict[int, np.ndarray] | None:
    if "soleMaskFormat" not in sidecar:
        if any("soleMask" in sample for sample in (samples or {}).values()):
            raise RuntimeError("Grounded sole masks require their declared format")
        return None
    if (
        sidecar["soleMaskFormat"] != SOLE_MASK_FORMAT or move not in SOLE_MASK_MOVES
        or side != "left" or frame_size != (1280, 720) or not samples
        or panel_x_transform(samples, len(samples), "left") is None
        or grounded_samples(samples, len(samples)) is None
    ):
        raise RuntimeError("Grounded sole masks must describe consecutive candidate ticks at native capture size")
    masks = {}
    for tick, sample in samples.items():
        if not sample["grounded"]:
            continue
        encoded = sample.get("soleMask")
        try:
            payload = base64.b64decode(encoded, validate=True) if isinstance(encoded, str) and len(encoded) == 1068 else b""
        except ValueError:
            payload = b""
        if len(payload) != 800 or base64.b64encode(payload).decode("ascii") != encoded:
            raise RuntimeError(f"Missing or invalid grounded sole mask at tick {tick}")
        mask = np.unpackbits(np.frombuffer(payload, dtype=np.uint8)).reshape(10, 640)
        if move in AIRBORNE_MOVES and np.any(mask):
            pivot, scale = sample.get("bodyPivotX"), sample.get("bodyScaleX")
            if not all(type(v) in (int, float) and math.isfinite(v) for v in (pivot, scale)) or scale <= 0:
                raise RuntimeError(f"Missing body transform for grounded sole mask at tick {tick}")
        masks[tick] = mask
    if not masks or (move in LOCOMOTION_MOVES and len(masks) != len(samples)):
        raise RuntimeError("Grounded sole-mask coverage does not match the take's motion")
    return masks


def floor_sole_spans(
    roi: np.ndarray,
    sample: dict,
    bbox_height: float,
    *,
    alpha: np.ndarray | None = None,
) -> np.ndarray:
    """Return the left edge, contact center and right edge of each visible sole."""
    root = sample.get("rootY")
    panels = sample.get("panels")
    panel = panels.get("candidate") if isinstance(panels, dict) else None
    if not isinstance(panel, dict):
        return np.empty((0, 3))
    offset, scale = panel.get("xOffset"), panel.get("xScale")
    if (
        sample.get("grounded") is not True
        or not all(type(value) in (int, float) and math.isfinite(value) for value in (root, offset, scale))
        or scale <= 0
    ):
        return np.empty((0, 3))
    if alpha is None:
        render_root = sample.get("renderRootY")
        floor = round(render_root) if type(render_root) in (int, float) and math.isfinite(render_root) else round(root * scale)
        start, end = floor - 9, floor - 2
        if start < 0 or end > roi.shape[0]:
            return np.empty((0, 3))
        band = roi[start:end].astype(np.int16)
        background = np.median(band, axis=1, keepdims=True)
        contrast = np.maximum(np.max(np.abs(band - background), axis=2) - 28, 0)
        columns = np.count_nonzero(contrast, axis=0) >= 4
        weights = contrast.sum(axis=0)
    else:
        weights = alpha.sum(axis=0)
        columns = (weights >= 4) & np.any(alpha[-3:], axis=0)
    edges = np.flatnonzero(np.diff(np.r_[False, columns, False]))
    left, right = edges[::2], edges[1::2]
    sturdy = (right - left >= max(4, 0.025 * bbox_height)) & (left > 0) & (right < len(columns))
    left, right = left[sturdy], right[sturdy]
    if len(left) > 1:
        # Join a one-column raster break between two resolved spans.
        adjoining = left[1:] - right[:-1] == 1
        left, right = left[np.r_[True, ~adjoining]], right[np.r_[~adjoining, True]]
    centers = [np.average(np.arange(a, b) + 0.5, weights=weights[a:b]) for a, b in zip(left, right)]
    return (np.column_stack((left, centers, right)) - offset) / scale


def planted_sole(preceding_soles: np.ndarray, soles: np.ndarray, tolerance: float) -> bool:
    left, center, right = (soles[None, :, :] - preceding_soles[:, None, :]).transpose(2, 0, 1)
    overlap = np.minimum(soles[None, :, 2], preceding_soles[:, None, 2]) - np.maximum(
        soles[None, :, 0], preceding_soles[:, None, 0]
    )
    width = np.minimum(np.ptp(soles, axis=1)[None, :], np.ptp(preceding_soles, axis=1)[:, None])
    # Toe articulation or shading can shift either center. Require the
    # same occupied support and reject coherent translation of both edges.
    center_change = np.minimum(np.abs(center), np.abs((left + right) * 0.5))
    translated = (left * right > 0) & (np.minimum(np.abs(left), np.abs(right)) > tolerance)
    return bool(np.any((center_change <= tolerance) & (overlap >= width / 2) & ~translated))


def sustained_sole(records: list[dict | None], tolerance: float) -> bool:
    if any(record is None for record in records):
        return False
    first, *following = (record["floor_soles"] for record in records)
    return any(
        all(planted_sole(sole[None, :], spans, tolerance) for spans in following)
        for sole in first
    )


def grounded_brace(preceding_soles: np.ndarray, soles: np.ndarray, tolerance: float) -> bool:
    if planted_sole(preceding_soles, soles, tolerance):
        return True
    if len(preceding_soles) != 2 or len(soles) != 2:
        return False
    previous_center, center = preceding_soles[:, 1], soles[:, 1]
    overlap = np.minimum(preceding_soles[:, 2], soles[:, 2]) - np.maximum(preceding_soles[:, 0], soles[:, 0])
    width = np.minimum(np.ptp(preceding_soles, axis=1), np.ptp(soles, axis=1))
    return bool(
        np.all(overlap >= width / 2)
        and abs(np.mean(center - previous_center)) <= tolerance
        and center[1] - center[0] < previous_center[1] - previous_center[0]
    )


def launch_sole_spans(soles: np.ndarray, sample: dict) -> np.ndarray:
    if not len(soles) or sample.get("bodyScaleX", 1) >= 1:
        return soles
    panel = sample["panels"]["candidate"]
    pivot = (sample["bodyPivotX"] - panel["xOffset"]) / panel["xScale"]
    return pivot + (soles - pivot) / sample["bodyScaleX"]


def crouch_posture_steps(
    move: str, sidecar_map: dict[int, dict], frame_count: int,
) -> tuple[dict[int, int], dict[int, int], int | None]:
    samples = [sidecar_map.get(tick, {}) for tick in range(frame_count)]
    action = [tick for tick, sample in enumerate(samples) if sample.get("activeMove") == move]
    if not action:
        return {}, {}, None
    start, finish = action[0], action[-1]
    strikes = [tick for tick in action if samples[tick].get("strikeActive") is True]
    steps = {}
    if start and samples[start - 1].get("poseMove") == "guard":
        strike = strikes[0] if strikes else start
        steps.update((tick - 1, 1) for tick in range(start, strike))
    guard = next((tick for tick in range(finish + 1, len(samples)) if samples[tick].get("poseMove") == "guard"),
                 finish + 1)
    if start < finish and finish + 1 < guard:
        prior, last, recovery = samples[finish - 1:finish + 2]
        prior_clock = prior.get("actionTick")
        cel = last.get("cel")
        # The final action drawing can begin the planted rise before the
        # action ID clears. It must visibly continue into neutral recovery.
        if (
            prior.get("activeMove") == move and type(prior_clock) is int and last.get("actionTick") == prior_clock + 1
            and recovery.get("activeMove") is None and recovery.get("grounded") is True
            and recovery.get("rootY") == last.get("rootY")
            and isinstance(cel, str) and cel and cel == recovery.get("cel")
            and prior.get("cel") and prior["cel"] != cel
            and all(sample.get("strikeActive") is False for sample in (prior, last, recovery))
        ):
            steps[finish - 1] = -1
    for i in range(finish, guard - 1):
        steps[i] = -1
    guard_entry = None
    if finish + 1 < guard < len(samples) - 1:
        before, first, held = samples[guard - 1:guard + 2]
        cel = first.get("cel")
        if (
            isinstance(cel, str) and cel and held.get("cel") == cel
            and before.get("cel") and before["cel"] != cel and held.get("poseMove") == "guard"
            and all(
                sample.get("activeMove") is None and sample.get("strikeActive") is False
                and sample.get("grounded") is True and sample.get("rootY") == first.get("rootY")
                for sample in (before, first, held)
            )
        ):
            guard_entry = guard
    contact = {}
    if strikes and start < strikes[0] <= strikes[-1] < finish and strikes == list(range(strikes[0], strikes[-1] + 1)):
        contact = {strikes[0] - 1: 1, strikes[-1]: -1}
    return steps, contact, guard_entry


def held_crouch_core(frames, records, height: float) -> dict | None:
    if any(frame is None for frame in frames):
        return None
    hips = np.asarray([record["hip_center"] for record in records])
    shoulders = np.asarray([record["shoulder_y"] for record in records])
    if not np.isfinite(hips).all() or not np.isfinite(shoulders).all():
        return None
    x0, x1 = np.rint([hips[:, 0].min() - .10 * height, hips[:, 0].max() + .10 * height]).astype(int)
    # Intersect the two lower-torso regions above the hip centers so either
    # estimate can localize the proof without including the shoulders or feet.
    y0 = int(round(np.max((hips[:, 1] + shoulders) / 2)))
    y1 = int(round(hips[:, 1].max() + 2 * STANCE_LOCK_RADIUS * height))
    if not (0 <= x0 < x1 <= frames[0].shape[1] and 0 <= y0 < y1 <= frames[0].shape[0]):
        return None
    gray = [cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY) for frame in frames]
    strips = [frame[y0:y1].astype(np.int16) for frame in frames]
    foreground = [
        np.max(np.abs(strip[:, x0:x1] - np.median(strip, axis=1, keepdims=True)), axis=2) > 28
        for strip in strips
    ]
    radius = max(4, min(8, round(.03 * .75 * height)))
    search = max(15, round(HIP_STEP_LIMIT * height))
    tracks = []
    for top, bottom in zip((y0, (y0 + y1) // 2), ((y0 + y1) // 2, y1)):
        for left, right in zip((x0, (x0 + x1) // 2), ((x0 + x1) // 2, x1)):
            extent = np.asarray([right - left, bottom - top])
            if min(extent) < 12:
                return None
            counts = []
            for index, (source, target) in enumerate((gray, gray[::-1])):
                mask = foreground[index][top - y0:bottom - y0, left - x0:right - x0]
                if np.mean(mask) < .5:
                    return None
                corners = cv2.goodFeaturesToTrack(source[top:bottom, left:right], maxCorners=16, qualityLevel=.01,
                                                  minDistance=5, mask=mask.astype(np.uint8), blockSize=5)
                if corners is None:
                    return None
                clear = []
                for point in corners[:, 0, :] + (left, top):
                    found = local_pixel_match(source, target, point, radius, search)
                    returned = local_pixel_match(target, source, found, radius, search) if found is not None else None
                    if returned is None or np.linalg.norm(returned - point) > 2:
                        continue
                    if not np.array_equal(found, point):
                        return None
                    if np.array_equal(returned, point):
                        clear.append(point)
                if len(clear) < max(6, .55 * len(corners)) or np.any(np.ptp(clear, axis=0) < .60 * extent):
                    return None
                counts.append(len(clear))
            tracks.append(min(counts))
    return {"coreBounds": list(map(int, (x0, y0, x1, y1))), "tracks": tracks}


def opposing_crouch_accelerations(steps: np.ndarray, height: float) -> np.ndarray:
    return np.flatnonzero(
        (steps[:-1] * steps[1:] < 0) & (np.abs(np.diff(steps)) > HIP_ACCEL_LIMIT * height)
        & (np.maximum(np.abs(steps[:-1]), np.abs(steps[1:])) <= HIP_STEP_LIMIT * height)
    )


def corroborate_crouch_acceleration(steps, records, samples, read_pixels, height, move, adjusted_ticks):
    suspects = opposing_crouch_accelerations(steps, height)
    if len(suspects) > MAX_PIXEL_OUTLIERS:
        return []
    evidence = []
    attempted = set(adjusted_ticks)
    for i in suspects.tolist():
        start, middle, end = (samples.get(tick, {}) for tick in (i, i + 1, i + 2))
        clock = start.get("actionTick")
        panel = start.get("panels", {}).get("candidate")
        if not panel or type(clock) is not int or not all(
            sample.get("activeMove") == move and sample.get("strikeActive") is False
            and sample.get("grounded") is True and sample.get("rootY") == start.get("rootY")
            and sample.get("actionTick") == clock + offset
            and sample.get("panels", {}).get("candidate") == panel
            for offset, sample in enumerate((start, middle, end))
        ):
            continue
        if abs(steps[i + 1] - steps[i]) <= HIP_ACCEL_LIMIT * height:
            continue
        for tick in (i + 1, i + 2):
            if tick in attempted:
                continue
            attempted.add(tick)
            before, after = records[tick - 1:tick + 1]
            if (before is None or after is None or min(before["fold_confidence"], after["fold_confidence"]) < .30
                    or not planted_sole(before["floor_soles"], after["floor_soles"], STANCE_LOCK_RADIUS * height)):
                continue
            proof = held_crouch_core([read_pixels(tick - 1), read_pixels(tick)], (before, after), height)
            if proof is not None:
                evidence.append({"videoTick": tick, "rawHipStepPx": round(float(steps[tick - 1]), 3), **proof})
                steps[tick - 1] = 0
                break
    return evidence


def analyze_video(
    mp4_path: Path,
    model: Wholebody,
    move_arg: str,
    side_arg: str,
    min_det_rate: float,
    strict_visual: bool = False,
    *,
    verified_rig: VerifiedRigClip | None = None,
) -> dict:
    cap = cv2.VideoCapture(str(mp4_path))
    if not cap.isOpened():
        raise RuntimeError(f"Cannot open video file: {mp4_path}")

    raw_records: list[dict | None] = []
    chroma_counts: list[int] = []
    fg_rgb_series: list[tuple[float, float, float, float] | None] = []
    prev_center = None
    frame_count = 0
    try:
        ok, first_frame = cap.read()
        if not ok or first_frame is None:
            raise RuntimeError(f"Decoded 0 frames from video file: {mp4_path}")
        frame_height, frame_width = first_frame.shape[:2]
        move_name = infer_move_name(mp4_path, move_arg)
        side, did_seek = decide_side_from_cap(cap, first_frame, mp4_path, side_arg, model)
        has_candidate_coordinates = side == "left" and (frame_width, frame_height) == (1280, 720)
        sidecar = read_move_sidecar(mp4_path, verified_rig.evidence["sidecarSha256"] if verified_rig else None)
        sidecar_map = sidecar_ticks(sidecar)
        if verified_rig and (not has_candidate_coordinates or not sidecar_map):
            raise RuntimeError("Verified rig measurements require the native 1x candidate panel and current sidecar")
        sole_masks = decoded_sole_masks(sidecar, sidecar_map, move_name, side, (frame_width, frame_height))
        sample_actor = "actorMatte" in sidecar or any("actorMatte" in entry for entry in (sidecar_map or {}).values())
        if sample_actor:
            spec = sidecar.get("actorMatte")
            entries = sidecar.get("ticks")
            if (
                not isinstance(spec, dict) or spec.get("encoding") != "zlib-bitmask-v1"
                or type(spec.get("width")) is not int or type(spec.get("height")) is not int
                or (spec["height"], spec["width"]) != (frame_height, frame_width) or not sidecar_map
            ):
                raise RuntimeError("Actor matte must describe the encoded capture and its ticks")
            if not all(isinstance(entry, dict) and entry.get("tick") == tick for tick, entry in enumerate(entries)):
                raise RuntimeError("Actor matte ticks must be consecutive in capture order")

        if did_seek:
            cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
            ok, first_frame = cap.read()
            if not ok or first_frame is None:
                cap.release()
                cap = cv2.VideoCapture(str(mp4_path))
                ok, first_frame = cap.read()
                if not ok or first_frame is None:
                    raise RuntimeError(f"Decoded 0 frames from video file: {mp4_path}")

        idx = 0
        frame: np.ndarray | None = first_frame
        while frame is not None:
            roi = crop_frame(frame, side)
            matte = None
            if sample_actor:
                if frame.shape[:2] != (frame_height, frame_width):
                    raise RuntimeError(f"Actor matte dimensions changed at capture tick {idx}")
                entry = sidecar_map.get(idx, {})
                matte = crop_frame(decode_actor_matte(entry.get("actorMatte"), frame_height, frame_width, idx), side)
            chroma_counts.append(count_chroma_green_pixels(roi, matte))
            fg_rgb_series.append(extract_foreground_rgb_mean(roi, matte))
            bboxes = model.det_model(roi)
            if bboxes is None or len(bboxes) == 0:
                raw_records.append(None)
            else:
                kps, scs = model.pose_model(roi, bboxes=bboxes)
                picked = pick_primary_person(bboxes, kps, scs, prev_center)
                if picked is None:
                    raw_records.append(None)
                else:
                    kp, sc, bbox, bbox_h, center, conf = picked
                    prev_center = center
                    hip_y = float(0.5 * (kp[11, 1] + kp[12, 1]))
                    lx, ly = float(kp[15, 0]), float(kp[15, 1])
                    rx, ry = float(kp[16, 0]), float(kp[16, 1])
                    head_diag, face, portrait_face = measure_head(model, roi, bbox, kp, sc)
                    soles = np.empty((0, 3))
                    if move_name in CROUCHING_NORMALS | AIRBORNE_MOVES | LOCOMOTION_MOVES and side != "right":
                        candidate = crop_frame(roi, "left") if side == "full" and frame_width >= 960 else roi
                        if sole_masks is None or idx in sole_masks:
                            soles = floor_sole_spans(
                                candidate, (sidecar_map or {}).get(idx, {}), bbox_h,
                                alpha=sole_masks[idx] if sole_masks is not None else None,
                            )
                    head_points = kp[:5][sc[:5] >= 0.30]
                    coarse_face_center = np.median(head_points, axis=0) if len(head_points) >= 2 else None
                    face_y = float(coarse_face_center[1]) if coarse_face_center is not None else None
                    face_box = portrait_face if portrait_face is not None else face
                    face_center = (
                        np.mean(face_box.reshape(2, 2), axis=0) if face_box is not None
                        else coarse_face_center
                    )
                    raw_head_diag = max(
                        1.0,
                        float(math.hypot(float(np.ptp(kp[0:5, 0])), float(np.ptp(kp[0:5, 1])))),
                    )
                    raw_records.append(
                        {
                            "tick": idx,
                            "detected": True,
                            "confidence": round(conf, 4),
                            "bbox": [round(v, 2) for v in bbox],
                            "bbox_h": bbox_h,
                            "hip_y": hip_y,
                            "hip_center": np.mean(kp[11:13], axis=0),
                            "shoulder_y": float(np.mean(kp[5:7, 1])),
                            "face_y": face_y,
                            "face_center": face_center,
                            "coarse_face_center": coarse_face_center,
                            "rendered_head": (
                                capture_head_center((sidecar_map or {}).get(idx, {})) if has_candidate_coordinates else None
                            ),
                            "fold_confidence": min(float(np.mean(sc[group])) for group in (
                                slice(5, 7), slice(11, 13), slice(15, 17)
                            )),
                            "left_ankle_x": lx,
                            "left_ankle_y": ly,
                            "right_ankle_x": rx,
                            "right_ankle_y": ry,
                            "floor_soles": soles,
                            "head_diag": head_diag,
                            "face": face,
                            "portrait_face": portrait_face,
                            "raw_head_diag": raw_head_diag,
                        }
                    )
            idx += 1
            ok, next_frame = cap.read()
            frame = next_frame if ok and next_frame is not None else None
        frame_count = idx
    finally:
        cap.release()

    seg_labels = None
    if verified_rig and frame_count != len(verified_rig.hip_y):
        raise RuntimeError("Verified rig measurements must match the decoded take")
    if sole_masks is not None and frame_count != len(sidecar_map):
        raise RuntimeError("Grounded sole-mask ticks must match the decoded take")
    sole_proof = {"soleMaskFormat": SOLE_MASK_FORMAT} if sole_masks is not None else {}
    if sample_actor:
        if frame_count != len(sidecar_map):
            raise RuntimeError("Actor matte ticks must match the number of decoded frames")
        if not any(sample is not None for sample in fg_rgb_series):
            raise RuntimeError("Actor matte contains no visible actor samples")
        seg_labels = [sidecar_map[tick].get("segment") for tick in range(frame_count)]
    chroma_green_max_tick = max(range(frame_count), key=chroma_counts.__getitem__)
    palette_flicker_max_delta, palette_flicker_tick = compute_palette_flicker(fg_rgb_series, seg_labels)
    visual_metrics = {
        "chroma_green_max_pixels": chroma_counts[chroma_green_max_tick],
        "chroma_green_max_tick": chroma_green_max_tick,
        "chroma_green_ticks": [i for i, count in enumerate(chroma_counts) if count > 0],
        "palette_flicker_max_delta": palette_flicker_max_delta,
        "palette_flicker_tick": palette_flicker_tick,
    }
    if sole_masks is not None:
        visual_metrics["sole_mask_grounded_samples"] = len(sole_masks)
    if sample_actor:
        visual_metrics["visual_sample_scope"] = "actor_matte"
        if move_name == "specials":
            expected = sidecar.get("specialMoves")
            visual_metrics["visual_active_segments"] = list(dict.fromkeys(
                segment for tick, segment in enumerate(seg_labels)
                if isinstance(segment, str) and sidecar_map[tick].get("activeMove") and fg_rgb_series[tick] is not None
                and (not isinstance(expected, dict) or sidecar_map[tick]["activeMove"] == expected.get(segment))
            ))

    detected_indices = [i for i, r in enumerate(raw_records) if r is not None]
    detected_frames = len(detected_indices)
    detection_rate = detected_frames / max(1, frame_count)

    if detected_frames == 0:
        assertions = {
            "ankle_stance_lock_pass": False,
            "hip_y_smooth_pass": False,
            "stride_alternation_pass": False,
            "head_scale_stable_pass": False,
        }
        return apply_visual_checks({
            "schemaVersion": 1,
            "noVideoGeneration": True,
            "input": capture_input_label(mp4_path),
            "move": move_name,
            "side": side,
            "frameCount": frame_count,
            "detectedFrames": 0,
            "detectionRate": 0.0,
            "medianBboxHeight": 0.0,
            "assertions": assertions,
            **assertions,
            "all_pass": False,
            "metrics": visual_metrics,
            **sole_proof,
            **(verified_rig.proof() if verified_rig else {}),
            "flaggedTicks": [
                build_flagged_tick(
                    move_name,
                    0,
                    "No human/fighter skeleton detected in video",
                    sidecar_map,
                )
            ],
            "ticks": [],
        }, strict_visual, sidecar_map)

    median_h = max(1.0, float(np.median([raw_records[i]["bbox_h"] for i in detected_indices])))
    all_idx = np.arange(frame_count, dtype=float)
    det_x = np.array(detected_indices, dtype=float)
    panel_side = side
    if side == "full" and frame_width >= 960:
        centers = [(raw_records[i]["bbox"][0] + raw_records[i]["bbox"][2]) / 2 for i in detected_indices]
        panel_side = "right" if np.median(centers) >= frame_width // 2 else "left"
    panel_transform = panel_x_transform(sidecar_map, frame_count, panel_side)
    crop_x = frame_width // 2 if side == "right" else 0

    def interp_field(name: str, scale: float = 1.0, stage_x: bool = False) -> np.ndarray:
        vals = np.array([raw_records[i][name] / scale for i in detected_indices], dtype=float)
        if stage_x and panel_transform is not None:
            offsets, scales = panel_transform[detected_indices].T
            vals = (vals + crop_x - offsets) / scales
        if len(vals) == 1:
            return np.full(frame_count, vals[0], dtype=float)
        return np.interp(all_idx, det_x, vals)

    hip_y_arr = interp_field("hip_y")
    lx_arr = interp_field("left_ankle_x")
    ly_arr = interp_field("left_ankle_y")
    rx_arr = interp_field("right_ankle_x")
    ry_arr = interp_field("right_ankle_y")

    def face_observations(field: str) -> np.ndarray:
        bounds = [raw_records[i][field] for i in detected_indices]
        return np.asarray([box if box is not None else (math.nan,) * 4 for box in bounds])

    face_scale = merge_face_views(face_observations("portrait_face"), face_observations("face"))
    coarse_head = np.asarray([raw_records[i]["head_diag"] for i in detected_indices], dtype=float)
    measured_head_scale = match_head_scale(face_scale, coarse_head)
    valid_head = np.isfinite(measured_head_scale)
    hs_arr = (
        np.interp(all_idx, det_x[valid_head], measured_head_scale[valid_head] / median_h)
        if valid_head.any() else interp_field("raw_head_diag", scale=median_h)
    )
    if verified_rig:
        human_hip_y = hip_y_arr
        human_head_scale = hs_arr
        human_head_cv, human_head_ratio = head_scale_metrics(human_head_scale)
        hip_y_arr = np.asarray(verified_rig.hip_y, dtype=float)
        hs_arr = np.asarray(verified_rig.head_scale, dtype=float) / median_h

    ticks: list[dict] = []
    for i in range(frame_count):
        rec = raw_records[i]
        entry = {
            "tick": i,
            "detected": rec is not None,
            "interpolated": rec is None,
            "confidence": rec["confidence"] if rec is not None else 0.0,
            "bbox": rec["bbox"] if rec is not None else None,
            "hip_y": round(float(hip_y_arr[i]), 3),
            "left_ankle_x": round(float(lx_arr[i]), 3),
            "left_ankle_y": round(float(ly_arr[i]), 3),
            "right_ankle_x": round(float(rx_arr[i]), 3),
            "right_ankle_y": round(float(ry_arr[i]), 3),
            "head_scale": round(float(hs_arr[i]), 5),
        }
        if verified_rig:
            entry["hip_y_human_estimate"] = round(float(human_hip_y[i]), 3)
            entry["head_scale_human_estimate"] = round(float(human_head_scale[i]), 5)
        ticks.append(entry)

    valid_det = detected_frames >= 3 and detection_rate >= min_det_rate
    detected = np.array([record is not None for record in raw_records])
    is_locomotion = move_name in LOCOMOTION_MOVES
    stage_lx = interp_field("left_ankle_x", stage_x=True) if panel_transform is not None else lx_arr
    stage_rx = interp_field("right_ankle_x", stage_x=True) if panel_transform is not None else rx_arr
    ankles = np.stack((np.column_stack((stage_lx, ly_arr)), np.column_stack((stage_rx, ry_arr))), axis=1) / median_h

    # 1. Ankle stance lock. Keep the adjacent-tick gates and require sustained
    # contact throughout locomotion, allowing brief gaps during support changes.
    displacements = ankles[1:, :, None] - ankles[:-1, None, :]
    min_step_arr = np.linalg.norm(displacements, axis=-1).min(axis=(1, 2)) if frame_count >= 2 else np.zeros(1)
    stance_steps = np.arange(len(min_step_arr))
    grounded = None
    if move_name in AIRBORNE_MOVES:
        grounded = grounded_samples(sidecar_map, frame_count)
        if grounded is None:
            stance_steps = np.empty(0, dtype=int)
        else:
            observed_ground = grounded & detected
            stance_steps = np.flatnonzero(observed_ground[:-1] & observed_ground[1:])
    stance_motion = min_step_arr[stance_steps]
    ank_p25, ank_p50 = map(float, np.percentile(stance_motion, [25, 50])) if len(stance_motion) else (None, None)
    stance_windows = max(0, frame_count - STANCE_WINDOW_TICKS + 1)
    unlocked_start, unlocked_ticks, pixel_contacts = longest_unlocked_stance(
        ankles, detected
    ) if is_locomotion else (0, 0, [])

    def contact_lost(ticks: int) -> bool:
        return ticks > MAX_STRIDE_TICKS // 2 or (stance_windows > 0 and ticks == stance_windows)

    raw_unlocked_ticks = unlocked_ticks
    if (
        is_locomotion and (sole_masks is not None or contact_lost(unlocked_ticks))
        and panel_transform is not None and panel_side != "right"
    ):
        visible_soles = []
        for sample, joints in zip(raw_records, ankles):
            soles = sample["floor_soles"] / median_h if sample is not None else np.empty((0, 3))
            # Use floor pixels near a tracked foot, never unrelated marks
            # elsewhere on the stage. Foot association is wider than lock.
            near_foot = np.any(np.abs(soles[:, 1, None] - joints[:, 0]) <= 0.12, axis=1)
            visible_soles.append(soles[near_foot])
        unlocked_start, unlocked_ticks, pixel_contacts = longest_unlocked_stance(
            ankles, detected, visible_soles, alpha_primary=sole_masks is not None
        )
    no_sustained_contact = contact_lost(unlocked_ticks)
    ankle_stance_lock_pass = bool(
        valid_det and len(stance_motion) and ank_p25 <= 0.016 and ank_p50 <= 0.020 and not no_sustained_contact
    )

    # 2. Hip-height smoothness. Remove flight travel and the renderer's two
    # ticks of takeoff/landing stretch before assessing the authored poses.
    hip_eval = hip_y_arr
    loaded_folds: list[int] = []
    contact_folds: list[int] = []
    hip_pixels = []
    jump_transform = (
        airborne_render_transform(sidecar_map, frame_count) if move_name in AIRBORNE_MOVES and side != "right" else None
    )
    if verified_rig and move_name in AIRBORNE_MOVES and jump_transform is None:
        raise RuntimeError("Verified airborne hip measurements require exact rendered root and scale samples")
    if jump_transform is not None:
        roots, scales = jump_transform[detected_indices].T

        def root_relative(ys: np.ndarray) -> np.ndarray:
            return np.interp(all_idx, det_x, (ys[detected_indices] - roots) / scales)

        if verified_rig:
            all_roots, all_scales = jump_transform.T
            hip_eval = (hip_y_arr - all_roots) / all_scales
        else:
            hip_eval = root_relative(hip_y_arr)
        for entry, hip_y in zip(ticks, hip_eval):
            entry["hip_y_root_relative"] = round(float(hip_y), 3)
    hip_steps = np.diff(hip_eval)
    if verified_rig:
        # The verified pelvis is available on every tick, including drawing
        # transitions where the human model swaps its anatomical landmarks.
        human_hip_eval = root_relative(human_hip_y) if jump_transform is not None else human_hip_y
        human_hip_steps = np.diff(human_hip_eval) / median_h
    elif jump_transform is not None and grounded is not None:
        left_ankle_y, right_ankle_y = root_relative(ly_arr), root_relative(ry_arr)
        left_ankle_steps, right_ankle_steps = np.diff(left_ankle_y), np.diff(right_ankle_y)
        world_shoulders = interp_field("shoulder_y")
        shoulders = root_relative(world_shoulders)
        ankle_steps = (left_ankle_steps + right_ankle_steps) * 0.5
        shoulder_steps = np.diff(shoulders)
        observed = np.array([record is not None and record["fold_confidence"] >= 0.30 for record in raw_records])
        observed_pairs = observed[:-1] & observed[1:]
        direction = np.where(grounded[1:], 1, -1)
        # Landing folds the legs and lowers the hips and shoulders together.
        # A takeoff can extend the legs or tuck both feet up together.
        # Require corroborating joint motion on the exact boundary.
        tuck = (
            ~grounded[1:] & (np.maximum(left_ankle_steps, right_ankle_steps) <= -0.015 * median_h)
            & (hip_steps <= -0.020 * median_h)
        )
        fold = (
            (grounded[1:] != grounded[:-1]) & observed_pairs
            & (direction * ankle_steps >= 0.015 * median_h)
            & ((direction * (hip_steps - ankle_steps) >= 0.020 * median_h) | tuck)
            & (direction * shoulder_steps >= 0.020 * median_h)
        )
        tolerance = STANCE_LOCK_RADIUS * median_h
        takeoffs = np.flatnonzero(grounded[:-1] & ~grounded[1:])
        for takeoff in takeoffs:
            prep = takeoff - 1
            if (
                prep >= 0 and grounded[prep] and observed_pairs[prep]
                and sidecar_map[prep].get("poseMove") == "guard" and sidecar_map[takeoff].get("poseMove") == "jump"
                and hip_steps[prep] - ankle_steps[prep] >= tolerance and shoulder_steps[prep] >= tolerance
            ):
                before, after = (raw_records[i]["floor_soles"] for i in (prep, takeoff))
                if sole_masks is not None:
                    before = launch_sole_spans(before, sidecar_map[prep])
                    after = launch_sole_spans(after, sidecar_map[takeoff])
                if grounded_brace(before, after, tolerance):
                    fold[prep] = True
        landings = np.flatnonzero(~grounded[:-1] & grounded[1:]) + 1
        if len(landings) == 1:
            landing = int(landings[0])
            landing_record = raw_records[landing]
            if landing_record is not None and len(landing_record["floor_soles"]):
                lower_ankle = np.maximum(left_ankle_y, right_ankle_y)
                for tick in range(max(1, landing - 2), landing):
                    i = tick - 1
                    if not observed_pairs[i] or grounded[i] or grounded[tick]:
                        continue
                    face_before, face_after = raw_records[i]["face_y"], raw_records[tick]["face_y"]
                    if (
                        jump_transform[tick, 0] > jump_transform[i, 0]
                        and lower_ankle[tick] - lower_ankle[i] >= tolerance
                        and hip_steps[i] <= -tolerance and shoulder_steps[i] <= -tolerance
                        and world_shoulders[tick] - world_shoulders[i] >= -tolerance
                        and face_before is not None and face_after is not None and face_after - face_before >= -tolerance
                    ):
                        fold[i] = True
            guard = next(
                (tick for tick in range(landing, frame_count)
                 if sidecar_map[tick].get("poseMove") == "guard"), landing
            )
            # Between touchdown and the first guard pose, the hips and
            # shoulders can also rise together as the planted legs extend.
            recovering = np.arange(1, frame_count)
            fold |= (
                (recovering > landing) & (recovering < guard) & grounded[:-1] & grounded[1:]
                & observed_pairs & (min_step_arr <= 0.020)
                & (ankle_steps - hip_steps >= 0.020 * median_h)
                & (shoulder_steps <= -0.020 * median_h)
            )
        hip_steps[fold] -= shoulder_steps[fold]
        loaded_folds = (np.flatnonzero(fold) + 1).tolist()
    elif move_name in CROUCHING_NORMALS and sidecar_map:
        shoulder_steps = np.diff(interp_field("shoulder_y"))
        ankle_steps = np.diff((ly_arr + ry_arr) * 0.5)
        tolerance = STANCE_LOCK_RADIUS * median_h
        transitions, contact, guard_entry = crouch_posture_steps(move_name, sidecar_map, frame_count)

        def supported_fold(i: int, direction: int, action: str | None, *, to_guard: bool = False) -> bool:
            before, after = raw_records[i:i + 2]
            prior_tick, current_tick = sidecar_map.get(i, {}), sidecar_map.get(i + 1, {})
            return (
                before is not None and after is not None
                and min(before["fold_confidence"], after["fold_confidence"]) >= 0.30
                and current_tick.get("activeMove") == action and (current_tick.get("poseMove") == "guard") == to_guard
                and prior_tick.get("rootY") == current_tick.get("rootY")
                and direction * (hip_steps[i] - ankle_steps[i]) >= 0.020 * median_h
                and direction * shoulder_steps[i] >= 0.020 * median_h
                and planted_sole(before["floor_soles"], after["floor_soles"], tolerance)
            )

        loaded_range = 0.0
        last_rise = None
        for i, direction in transitions.items():
            current_tick = sidecar_map.get(i + 1, {})
            enters_recovery = direction < 0 and current_tick.get("activeMove") == move_name
            action = move_name if direction > 0 or enters_recovery else None
            if (
                current_tick.get("strikeActive") is False
                and (not enters_recovery or abs(hip_steps[i]) <= loaded_range)
                and supported_fold(i, direction, action)
            ):
                if direction > 0:
                    loaded_range = max(loaded_range, hip_steps[i])
                elif action is None:
                    last_rise = (i, -hip_steps[i])
                hip_steps[i] -= shoulder_steps[i]
                loaded_folds.append(i + 1)
        # Finish an already supported rise into the first held guard drawing.
        # Require the same loaded contact and bound the final step on both
        # sides by the observed compression and the preceding extension.
        if guard_entry is not None and last_rise is not None:
            i = guard_entry - 1
            previous, rise = last_rise
            preceding_cel = sidecar_map[i]["cel"]
            if (
                -hip_steps[i] <= min(loaded_range, rise) and supported_fold(i, -1, None, to_guard=True)
                and all(sidecar_map.get(tick, {}).get("cel") == preceding_cel for tick in range(previous + 1, guard_entry))
                and max(abs(hip_steps[guard_entry]), abs(shoulder_steps[guard_entry])) <= tolerance
                and sustained_sole(raw_records[previous:guard_entry + 2], tolerance)
            ):
                hip_steps[i] -= shoulder_steps[i]
                loaded_folds.append(guard_entry)
        # Contact can deepen an established crouch. Require planted and
        # anatomically coherent compression and release, with each step
        # bounded by the largest supported load seen during preparation.
        if contact and loaded_range > 0 and all(
            abs(hip_steps[i]) <= loaded_range and supported_fold(i, direction, move_name)
            for i, direction in contact.items()
        ):
            for i in contact:
                hip_steps[i] -= shoulder_steps[i]
            contact_folds = [i + 1 for i in contact]
        if valid_det and sole_masks is not None and len(opposing_crouch_accelerations(hip_steps, median_h)):
            cap = cv2.VideoCapture(str(mp4_path))

            @lru_cache(maxsize=3)
            def read_core_pixels(tick: int) -> np.ndarray | None:
                if not cap.set(cv2.CAP_PROP_POS_FRAMES, tick):
                    return None
                ok, frame = cap.read()
                return crop_frame(frame, side) if ok else None

            try:
                hip_pixels = corroborate_crouch_acceleration(
                    hip_steps, raw_records, sidecar_map, read_core_pixels, median_h, move_name,
                    {*loaded_folds, *contact_folds},
                )
            finally:
                cap.release()
    dhip = np.abs(hip_steps) / median_h if frame_count >= 2 else np.zeros(1)
    ddhip = np.abs(np.diff(hip_steps)) / median_h if frame_count >= 3 else np.zeros(1)

    # 3. Stride alternation. A new phase needs two observed ticks beyond the
    # deadband. Sustained walks must keep changing phase throughout the clip.
    raw_stride_width, stride_width, stride_observed = stride_width_observations(ankles, detected)
    stride_samples = stride_width[stride_observed]
    stride_count = len(stride_samples)
    narrow, wide = np.percentile(stride_samples, [10, 90]) if stride_count else (0.0, 0.0)
    repeated_range = repeated_stride_range(raw_stride_width, stride_observed, sidecar_map or {}) if is_locomotion else 0.0
    stride_ptp = max(float(np.ptp(stride_samples)) if stride_count else 0.0, repeated_range)
    stride_iqr90 = float(wide - narrow)
    changes = stride_phase_changes(stride_width, stride_observed, (narrow + wide) * 0.5)
    required_changes = math.ceil(frame_count / MAX_STRIDE_TICKS)
    boundaries = [0, *changes, frame_count - 1]
    gap_start, gap_end = max(zip(boundaries, boundaries[1:]), key=lambda gap: gap[1] - gap[0])
    stride_gap = gap_end - gap_start
    stride_alternation_pass = bool(valid_det and (not is_locomotion or (
        stride_count >= 3 and stride_count / frame_count >= min_det_rate
        and stride_ptp >= MIN_STRIDE_RANGE and stride_iqr90 >= MIN_STRIDE_IQR90
        and len(changes) >= required_changes and stride_gap <= MAX_STRIDE_TICKS
    )))

    # 4. Head scale stability (3-tick temporal median filter for >= 12 frames)
    hs_eval = median_filter_3(hs_arr) if frame_count >= 12 else hs_arr
    raw_hs_cv, raw_hs_ratio = hs_cv, hs_ratio = head_scale_metrics(hs_eval)
    has_rendered_head = verified_rig is not None or any(
        row is not None and row["rendered_head"] is not None for row in raw_records
    )
    # With a rendered seed, a one-tick resize gets the same two-sided pixel
    # check as a held resize. The temporal median must not conceal it.
    extrema = hs_arr if has_rendered_head else hs_eval
    if has_rendered_head:
        _, raw_hs_ratio = head_scale_metrics(extrema)
        hs_ratio = raw_hs_ratio
    head_pixels = []
    if verified_rig is None and valid_det and raw_hs_ratio > HEAD_RATIO_LIMIT:
        cap = cv2.VideoCapture(str(mp4_path))

        @lru_cache(maxsize=24)
        def read_pixels(tick: int) -> np.ndarray | None:
            if not cap.set(cv2.CAP_PROP_POS_FRAMES, tick):
                return None
            ok, frame = cap.read()
            return cv2.cvtColor(crop_frame(frame, side), cv2.COLOR_BGR2GRAY) if ok else None

        try:
            head_pixels = corroborate_head_scale(hs_arr, hs_eval, extrema, raw_records, read_pixels, median_h, sidecar_map)
            if head_pixels:
                hs_eval = median_filter_3(hs_arr) if frame_count >= 12 else hs_arr
                hs_cv, hs_ratio = head_scale_metrics(hs_eval)
                # A raw outlier at a neighbouring tick must get its own
                # corroboration, including one-frame size changes.
                _, unfiltered_ratio = head_scale_metrics(hs_arr)
                hs_ratio = max(hs_ratio, unfiltered_ratio)
        finally:
            cap.release()

    max_d1, max_d2 = float(np.max(dhip)), float(np.max(ddhip))
    hip_y_smooth_pass = bool(valid_det and max_d1 <= HIP_STEP_LIMIT and max_d2 <= HIP_ACCEL_LIMIT)
    head_scale_stable_pass = bool(valid_det and hs_cv <= HEAD_CV_LIMIT and hs_ratio <= HEAD_RATIO_LIMIT)

    assertions = {
        "ankle_stance_lock_pass": ankle_stance_lock_pass,
        "hip_y_smooth_pass": hip_y_smooth_pass,
        "stride_alternation_pass": stride_alternation_pass,
        "head_scale_stable_pass": head_scale_stable_pass,
    }
    flagged_ticks: list[dict] = []
    if not valid_det:
        flagged_ticks.append(
            build_flagged_tick(
                move_name,
                0,
                f"Low detection rate ({detected_frames}/{frame_count} = {detection_rate:.2f})",
                sidecar_map,
            )
        )
    else:
        if not ankle_stance_lock_pass:
            if no_sustained_contact:
                worst = unlocked_start + (unlocked_ticks - 1) // 2
                stance_details = f"no sustained contact for {unlocked_ticks} ticks"
            elif not len(stance_motion):
                worst = int(np.flatnonzero(grounded)[0]) if grounded is not None and grounded.any() else 0
                stance_details = "no adjacent observed grounded samples"
            else:
                worst = int(stance_steps[np.argmax(stance_motion)]) + 1
                stance_details = f"p25={ank_p25:.4f}, p50={ank_p50:.4f}"
            flagged_ticks.append(
                build_flagged_tick(
                    move_name,
                    worst,
                    f"Stance ankle slide detected ({stance_details})",
                    sidecar_map,
                )
            )
        if not hip_y_smooth_pass:
            flagged_ticks.extend(
                build_flagged_tick(move_name, tick, issue, sidecar_map)
                for tick, issue in hip_discontinuities(dhip, ddhip, peak_only=move_name == "specials")
            )
        if not stride_alternation_pass:
            flagged_ticks.append(
                build_flagged_tick(
                    move_name,
                    (gap_start + gap_end) // 2,
                    f"Insufficient stride alternation (range={stride_ptp:.4f}, "
                    f"phases={len(changes)}/{required_changes}, gap={stride_gap} ticks, "
                    f"tracked={stride_count}/{frame_count})",
                    sidecar_map,
                )
            )
        if not head_scale_stable_pass:
            scale_samples = extrema if verified_rig and hs_ratio > HEAD_RATIO_LIMIT else hs_eval
            deviations = np.abs(scale_samples - float(np.median(scale_samples)))
            worst = int(np.argmax(deviations))
            flagged_ticks.append(
                build_flagged_tick(
                    move_name,
                    worst,
                    f"Head scale instability (cv={hs_cv:.4f}, ratio={hs_ratio:.3f})",
                    sidecar_map,
                )
            )
    return apply_visual_checks({
        "schemaVersion": 1,
        "noVideoGeneration": True,
        "input": capture_input_label(mp4_path),
        "move": move_name,
        "side": side,
        "frameCount": frame_count,
        "detectedFrames": detected_frames,
        "detectionRate": round(detection_rate, 4),
        "medianBboxHeight": round(median_h, 2),
        "assertions": assertions,
        **assertions,
        "all_pass": all(assertions.values()),
        **sole_proof,
        **(verified_rig.proof() if verified_rig else {}),
        "metrics": {
            "ankle_min_step_p25": round(ank_p25, 5) if ank_p25 is not None else None,
            "ankle_min_step_p50": round(ank_p50, 5) if ank_p50 is not None else None,
            "ankle_stance_samples": len(stance_motion),
            "ankle_longest_unlocked_ticks": unlocked_ticks,
            **({"ankle_longest_unlocked_ticks_raw": raw_unlocked_ticks,
                "ankle_pixel_contact_ticks": pixel_contacts} if pixel_contacts else {}),
            "hip_y_max_d1": round(max_d1, 5),
            "hip_y_max_d2": round(max_d2, 5),
            **({"hip_sample_scope": "rendered_root_relative", "hip_loaded_fold_ticks": loaded_folds}
               if jump_transform is not None else {}),
            **({"hip_loaded_fold_ticks": loaded_folds} if move_name in CROUCHING_NORMALS else {}),
            **({"hip_contact_fold_ticks": contact_folds} if contact_folds else {}),
            **({"hip_pixel_corroboration": hip_pixels} if hip_pixels else {}),
            "stride_ptp_norm": round(stride_ptp, 5),
            "stride_repeated_cels_range_norm": round(repeated_range, 5),
            "stride_iqr90_norm": round(stride_iqr90, 5),
            "stride_tracked_ticks": stride_count,
            "stride_zero_crossings": len(changes),
            "stride_max_phase_gap_ticks": stride_gap,
            "head_scale_cv": round(hs_cv, 5),
            "head_scale_ratio": round(hs_ratio, 4),
            **({"head_scale_cv_raw": round(raw_hs_cv, 5), "head_scale_ratio_raw": round(raw_hs_ratio, 4),
                "head_pixel_corroboration": head_pixels} if head_pixels else {}),
            "head_face_samples": int(np.isfinite(face_scale).sum()),
            **({
                "hip_y_human_estimate_max_d1": round(float(np.max(np.abs(human_hip_steps))), 5),
                "hip_y_human_estimate_max_d2": round(float(np.max(np.abs(np.diff(human_hip_steps)))), 5),
                "head_scale_human_estimate_cv": round(human_head_cv, 5),
                "head_scale_human_estimate_ratio": round(human_head_ratio, 4),
            } if verified_rig else {}),
            **visual_metrics,
        },
        "flaggedTicks": flagged_ticks,
        "ticks": ticks,
    }, strict_visual, sidecar_map)


def is_visual_flag(flag: dict) -> bool:
    return str(flag.get("issue", "")).startswith(STRICT_VISUAL_ISSUE_PREFIXES)


def apply_visual_checks(
    move_data: dict,
    strict_visual: bool,
    sidecar_map: dict[int, dict] | None = None,
    *,
    capture_directory: Path | None = None,
) -> dict:
    assertions = move_data["assertions"]
    flags = list(move_data.get("flaggedTicks", []))
    if strict_visual:
        metrics = move_data.get("metrics") or {}
        pixels = metrics.get("chroma_green_max_pixels")
        delta = metrics.get("palette_flicker_max_delta")
        assertions["chroma_green_clean_pass"] = (
            pixels <= CHROMA_GREEN_STRICT_MAX if pixels is not None else assertions.get("chroma_green_clean_pass") is True
        )
        assertions["palette_flicker_pass"] = (
            delta <= PALETTE_FLICKER_STRICT_MAX if delta is not None else assertions.get("palette_flicker_pass") is True
        )
        existing_issues = [str(flag.get("issue", "")) for flag in flags]
        failures: list[tuple[int, str]] = []
        if pixels is not None and not assertions["chroma_green_clean_pass"] and not any(
            issue.startswith(CHROMA_GREEN_ISSUE) for issue in existing_issues
        ):
            tick = metrics.get("chroma_green_max_tick")
            if tick is None:
                ticks = metrics.get("chroma_green_ticks")
                tick = ticks[0] if isinstance(ticks, list) and ticks else 0
            failures.append((int(tick), f"{CHROMA_GREEN_ISSUE} (max_pixels={pixels})"))
        if delta is not None and not assertions["palette_flicker_pass"] and not any(
            issue.startswith(PALETTE_FLICKER_ISSUE) for issue in existing_issues
        ):
            tick = int(metrics.get("palette_flicker_tick", 0))
            failures.append((tick, f"{PALETTE_FLICKER_ISSUE} (max_delta={delta:.2f})"))
        if failures:
            clip_label = move_data.get("input")
            if sidecar_map is None and capture_directory is not None and isinstance(clip_label, str):
                clip_name = PureWindowsPath(clip_label).name
                evidence = move_data.get("captureEvidence") or {}
                expected_digest = evidence.get("sidecarSha256")
                if clip_name and ("sidecarSha256" not in evidence or expected_digest is not None):
                    sidecar_map = sidecar_ticks(read_move_sidecar(capture_directory / clip_name, expected_digest))
            flags.extend(
                build_flagged_tick(move_data["move"], tick, issue, sidecar_map) for tick, issue in failures
            )
        move_data.update({key: assertions[key] for key in STRICT_VISUAL_KEYS})
    else:
        flags = [flag for flag in flags if not is_visual_flag(flag)]
        for key in STRICT_VISUAL_KEYS:
            assertions.pop(key, None)
            move_data.pop(key, None)
    assertions["all_pass"] = all(passed for key, passed in assertions.items() if key != "all_pass")
    if "all_pass" in move_data:
        move_data["all_pass"] = assertions["all_pass"]
    move_data["flaggedTicks"] = flags
    return move_data


def analyze_capture(mp4_path: Path, model: Wholebody, args: argparse.Namespace) -> dict:
    evidence = capture_evidence(mp4_path)
    report = getattr(args, "verified_rig_report", None)
    verified_rig = {}
    if report is not None:
        sidecar = read_move_sidecar(mp4_path, evidence["sidecarSha256"]) if evidence["sidecarSha256"] else {}
        verified_rig["verified_rig"] = report.clip(infer_move_name(mp4_path, args.move), evidence, sidecar)
    cache = getattr(args, "pose_cache", None)
    clip = cache.for_clip(model, evidence["videoSha256"]) if cache is not None else None
    result = analyze_video(
        mp4_path, clip if clip is not None else model, args.move, args.side, args.min_det_rate,
        strict_visual=args.strict_visual, **verified_rig,
    )
    sidecar = read_move_sidecar(mp4_path, evidence["sidecarSha256"]) if evidence["sidecarSha256"] else {}
    if capture_evidence(mp4_path) != evidence:
        raise RuntimeError(f"Capture video or tick sidecar changed during analysis: {mp4_path}")
    result["captureEvidence"] = evidence
    apply_capture_checks(result, sidecar)
    apply_visual_checks(result, args.strict_visual)
    if clip is not None:
        clip.commit()
    return result


def full_capture_issues(directory: Path, moves: dict) -> list[dict]:
    flags = []
    scope = set()
    for move in FULL_CAPTURE_MOVES:
        result = moves.get(move)
        if not isinstance(result, dict) or result.get("move") != move:
            flags.append(build_flagged_tick(move, 0, "Full capture is missing move telemetry", None))
            continue
        clip_name = PureWindowsPath(result.get("input", "")).name
        clip = directory / clip_name
        if (not clip_name or not clip.is_file() or not result.get("captureEvidence")
                or result["captureEvidence"] != capture_evidence(clip)):
            flags.append(build_flagged_tick(move, 0, "Full capture telemetry does not match current media", None))
            continue
        sidecar = read_move_sidecar(clip, result["captureEvidence"]["sidecarSha256"])
        if move in SOLE_MASK_MOVES and (
            sidecar.get("soleMaskFormat") != SOLE_MASK_FORMAT or result.get("soleMaskFormat") != SOLE_MASK_FORMAT
        ):
            flags.append(build_flagged_tick(move, 0, "Full capture is missing validated grounded sole masks", None))
            continue
        if result.get("assertions", {}).get(COVERAGE_ASSERTION) is not True or not all(
            key in result and result[key] == sidecar.get(key) for key in CAPTURE_PROVENANCE_KEYS
        ):
            flags.append(build_flagged_tick(move, 0, "Full capture is missing validated move coverage", None))
            continue
        if move == "guard":
            proof = sidecar.get("modelContinuity")
            if (not valid_model_report(proof, sidecar.get("fighter")) or proof != result.get("modelContinuity")
                    or result["assertions"].get(MODEL_ASSERTION) is not (not proof["failures"])):
                flags.append(build_flagged_tick(move, 0, "Full capture guard model report does not match current evidence", None))
        motion = result.get("motionInputs")
        media = result.get("reviewMedia")
        if (
            not isinstance(motion, dict) or not isinstance(media, dict)
            or not all(result[key] == sidecar.get(key) for key in REVIEW_PROVENANCE_KEYS)
            or media.get("videoSha256") != result["captureEvidence"]["videoSha256"]
            or not all(isinstance(media.get(key), str) and re.fullmatch(r"[a-f0-9]{64}", media[key])
                       for key in ("videoSha256", "slowSha256", "stripSha256"))
        ):
            flags.append(build_flagged_tick(move, 0, "Full capture is missing matching review media or motion input evidence", None))
            continue
        scope.add(tuple(result[key] for key in CAPTURE_PROVENANCE_KEYS)
                  + (sidecar.get("fighter"), sidecar.get("ref"), json.dumps(motion, sort_keys=True)))
    if len(scope) > 1:
        flags.append(build_flagged_tick("guard", 0, "Full capture contains mismatched atlas or replay provenance", None))
    return flags


def write_json_atomic(out_path: Path, payload: dict) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=out_path.parent,
            prefix=f".{out_path.name}.",
            suffix=".tmp",
            delete=False,
        ) as tmp:
            tmp_path = Path(tmp.name)
            tmp.write(json.dumps(payload, indent=2) + "\n")
        os.replace(tmp_path, out_path)
    except BaseException:
        if tmp_path is not None:
            try:
                tmp_path.unlink(missing_ok=True)
            except OSError:
                pass
        raise


def cache_code(code: CodeType) -> CodeType:
    return code.replace(co_filename="", co_consts=tuple(
        cache_code(value) if isinstance(value, CodeType) else value for value in code.co_consts
    ))


def loaded_rtmlib_code(model: Wholebody) -> list[tuple[str, str, str]]:
    # Fingerprint the loaded methods and their rtmlib function dependencies as well as source
    # files. An editable package can change on disk while a process still holds its old code.
    pending = [
        value for tool in (model.det_model, model.pose_model) for cls in type(tool).__mro__
        for value in vars(cls).values() if isinstance(value, FunctionType)
    ]
    seen = set()
    signatures = []
    while pending:
        function = pending.pop()
        if function in seen:
            continue
        seen.add(function)
        code = function.__code__
        signature = hashlib.sha256(marshal.dumps(cache_code(code))).hexdigest()
        signatures.append((function.__module__, function.__qualname__, signature))
        for name in code.co_names:
            value = function.__globals__.get(name)
            if isinstance(value, FunctionType) and value.__module__.startswith("rtmlib."):
                pending.append(value)
    return sorted(signatures)


def pose_model_identity(mode: str, model: Wholebody, checkpoint_digests: dict, ort) -> str | None:
    try:
        # Include package source so editable or patched installs also invalidate inference.
        root = Path(rtmlib.__file__).parent
        sources = []
        for path in sorted(root.rglob("*.py")):
            with path.open("rb") as file:
                sources.append((path.relative_to(root).as_posix(), hashlib.file_digest(file, "sha256").hexdigest()))
        if not sources:
            return None
        runtime = (
            metadata.version("rtmlib"), sys.version, platform.uname(), sys.byteorder,
            np.__version__, cv2.__version__, cv2.getBuildInformation(), cv2.getCPUFeaturesLine(), cv2.getNumThreads(),
            ort.__version__, ort.get_build_info(),
        )
        models = []
        for tool in (model.det_model, model.pose_model):
            cls = type(tool)
            config = {
                name: getattr(tool, name, None) for name in (
                    "model_input_size", "mean", "std", "backend", "device", "det_mode", "mode",
                    "nms_thr", "score_thr", "to_openpose",
                )
            }
            session = tool.session
            models.append((
                cls.__module__, cls.__qualname__, checkpoint_digests[id(session)], config,
                session.get_providers(), session.get_provider_options(),
            ))
        return hashlib.sha256(json_bytes([
            mode, runtime, sources, loaded_rtmlib_code(model), models, POSE_SESSION_SETTINGS,
        ])).hexdigest()
    except (OSError, LookupError, AttributeError, RuntimeError, TypeError, ValueError):
        return None


POSE_SESSION_SETTINGS = {
    "intra_op_num_threads": 1,
    "inter_op_num_threads": 1,
    "session.intra_op.allow_spinning": "0",
    "session.inter_op.allow_spinning": "0",
}


def create_pose_model(mode: str, *, identify: bool = False) -> Wholebody:
    import onnxruntime as ort

    # rtmlib creates both sessions itself without exposing SessionOptions.
    inference_session = ort.InferenceSession
    checkpoint_digests = {}

    def bounded_session(path_or_bytes, sess_options=None, *args, **kwargs):
        options = sess_options if sess_options is not None else ort.SessionOptions()
        for name, value in POSE_SESSION_SETTINGS.items():
            if name.startswith("session."):
                options.add_session_config_entry(name, value)
            else:
                setattr(options, name, value)
        if identify:
            try:
                checkpoint = path_or_bytes if isinstance(path_or_bytes, bytes) else Path(path_or_bytes).read_bytes()
                session = inference_session(checkpoint, options, *args, **kwargs)
            except Exception:
                # Some checkpoints need path-relative external tensors. Preserve the regular load
                # path and skip caching if the exact bytes used cannot be established.
                pass
            else:
                checkpoint_digests[id(session)] = hashlib.sha256(checkpoint).hexdigest()
                return session
        return inference_session(path_or_bytes, options, *args, **kwargs)

    ort.InferenceSession = bounded_session
    try:
        model = Wholebody(mode=mode, backend="onnxruntime", device="cpu")
    finally:
        ort.InferenceSession = inference_session
    if identify and checkpoint_digests:
        identity = pose_model_identity(mode, model, checkpoint_digests, ort)
        if identity is not None:
            model.pose_cache_identity = identity
    return model


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Fart Fighters 2D Pose Telemetry (rtmlib CPU)")
    parser.add_argument("pos_input", nargs="?", help="MP4 video file or directory of *_1x.mp4 clips")
    parser.add_argument("--input", dest="opt_input", help="MP4 video file or directory of *_1x.mp4 clips")
    parser.add_argument("--out", help="Output JSON path (default: <input_dir>/pose_telemetry.json)")
    parser.add_argument(
        "--move",
        default="auto",
        help="Move label: auto|walk_fwd|walk_back|walk_stop|retreat|walk|jab|jab2|kick|guard|idle|jump|cp|sweep|jp|jk|sn|ss|sd|sb|sx|specials",
    )
    parser.add_argument("--moves", help="Comma-separated move subset to analyze in directory mode")
    parser.add_argument(
        "--merge",
        action="store_true",
        help="Merge newly analyzed moves into an existing output pose_telemetry.json",
    )
    parser.add_argument(
        "--strict-visual",
        action="store_true",
        help="Gate assertions on deterministic chroma-green fringe and palette-flicker checks",
    )
    parser.add_argument("--side", choices=["auto", "left", "right", "full"], default="auto")
    parser.add_argument("--model-mode", choices=["lightweight", "balanced", "performance"], default="lightweight")
    parser.add_argument("--min-det-rate", type=float, default=0.50)
    parser.add_argument("--cache-dir", type=Path, default=REPO_ROOT / "artifacts" / "pose-cache",
                        help="Raw pose inference cache directory (default: artifacts/pose-cache)")
    parser.add_argument("--no-cache", action="store_true", help="Run all pose inference without reading or writing the cache")
    parser.add_argument("--verified-rig-root", type=Path, help="Factory built game root for independent rendered rig verification")
    parser.add_argument("--verified-rig-fighter", help="Factory candidate in the built game and rendered capture")
    args = parser.parse_args(argv)
    if bool(args.verified_rig_root) != bool(args.verified_rig_fighter):
        parser.error("Rendered rig verification requires both --verified-rig-root and --verified-rig-fighter")
    if args.verified_rig_root and (args.merge or args.move != "auto"):
        parser.error("Rendered rig verification analyzes fresh telemetry against the captured move labels")

    raw_input = args.opt_input or args.pos_input
    if not raw_input:
        print("Error: --input <mp4|dir> is required.", file=sys.stderr)
        return 1

    input_path = Path(raw_input)
    if not input_path.exists():
        print(f"Error: Input path does not exist: {input_path}", file=sys.stderr)
        return 1

    out_path = Path(args.out) if args.out else (
        input_path / "pose_telemetry.json" if input_path.is_dir() else input_path.parent / "pose_telemetry.json"
    )

    capture_dir = input_path if input_path.is_dir() else input_path.parent
    ffmpeg_threads = os.environ.get("OPENCV_FFMPEG_THREADS")
    args.pose_cache = PoseInferenceCache(None if args.no_cache else args.cache_dir)
    try:
        cv2.setNumThreads(0)
        os.environ["OPENCV_FFMPEG_THREADS"] = "1"
        initial_revision = capture_publication_revision(capture_dir)
        full_capture = False
        if initial_revision is not None and input_path.is_dir() and (not args.moves or args.merge):
            published = json.loads((capture_dir / "capture_meta.json").read_text(encoding="utf-8"))
            full_capture = isinstance(published, dict) and published.get("requireFullCoverage") is True
        if full_capture:
            args.strict_visual = True
        if input_path.is_dir():
            mp4s = sorted(input_path.glob("*_1x.mp4"))
            if not mp4s:
                mp4s = sorted(input_path.glob("*.mp4"))
            if not mp4s:
                print(f"Error: No MP4 files found in directory: {input_path}", file=sys.stderr)
                return 1
            if args.moves:
                requested = {m.strip().lower() for m in args.moves.split(",") if m.strip()}
                mp4s = [p for p in mp4s if infer_move_name(p, "auto").lower() in requested]
                if not mp4s:
                    print(
                        f"Error: No MP4 files matched --moves={args.moves} in directory: {input_path}",
                        file=sys.stderr,
                    )
                    return 1
            # Prefer walk_fwd first for primary summary
            mp4s.sort(key=lambda p: (0 if "walk_fwd" in p.name else 1, p.name))
            if args.verified_rig_root:
                args.verified_rig_report = verify_rendered_rig(
                    REPO_ROOT, args.verified_rig_root, capture_dir, args.verified_rig_fighter,
                    [infer_move_name(mp4, "auto") for mp4 in mp4s],
                )
            model = create_pose_model(args.model_mode, identify=not args.no_cache)

            moves_out: dict[str, dict] = {}
            if args.merge and out_path.exists():
                try:
                    existing = json.loads(out_path.read_text(encoding="utf-8"))
                    if isinstance(existing, dict):
                        if isinstance(existing.get("moves"), dict):
                            moves_out = dict(existing["moves"])
                        elif isinstance(existing.get("move"), str):
                            moves_out = {existing["move"]: existing}
                except Exception:
                    moves_out = {}

            for mp4 in mp4s:
                res = analyze_capture(mp4, model, args)
                mv = res["move"]
                key = mv if (mv not in moves_out or args.merge) else mp4.stem
                moves_out[key] = res

            for move_data in moves_out.values():
                apply_visual_checks(move_data, args.strict_visual, capture_directory=input_path)
                if isinstance(move_data.get("input"), str):
                    move_data["input"] = capture_input_label(Path(move_data["input"]))

            non_special_keys = [key for key, data in moves_out.items() if data["move"] != "specials"]
            if "walk_fwd" in moves_out:
                primary_key = "walk_fwd"
            elif non_special_keys:
                primary_key = non_special_keys[0]
            else:
                primary_key = next(iter(moves_out))
            primary = moves_out[primary_key]
            all_moves = list(moves_out.values())
            pose_moves = [moves_out[key] for key in non_special_keys] if non_special_keys else all_moves
            agg_assertions = {
                key: all(move["assertions"][key] for move in pose_moves) for key in POSE_ASSERTION_KEYS
            }
            if args.strict_visual:
                agg_assertions.update({
                    key: all(move["assertions"][key] for move in all_moves) for key in STRICT_VISUAL_KEYS
                })
            if full_capture or any(MODEL_ASSERTION in move["assertions"] for move in all_moves):
                agg_assertions[MODEL_ASSERTION] = moves_out.get("guard", {}).get("assertions", {}).get(MODEL_ASSERTION) is True
            coverage_flags = full_capture_issues(input_path, moves_out) if full_capture else []
            coverage_results = [
                move["assertions"][COVERAGE_ASSERTION] for move in all_moves if COVERAGE_ASSERTION in move["assertions"]
            ]
            if full_capture or coverage_results:
                agg_assertions[COVERAGE_ASSERTION] = not coverage_flags and all(coverage_results)
            agg_assertions["all_pass"] = all(agg_assertions.values())

            payload = {
                **primary,
                "input": capture_input_label(input_path),
                "assertions": agg_assertions,
                **agg_assertions,
                "flaggedTicks": [
                    flag for move_data in all_moves for flag in move_data["flaggedTicks"]
                    if not non_special_keys or move_data["move"] != "specials"
                    or is_visual_flag(flag) or flag.get("check") == COVERAGE_ASSERTION
                ] + coverage_flags,
                "moves": moves_out,
            }
        else:
            if args.verified_rig_root:
                args.verified_rig_report = verify_rendered_rig(
                    REPO_ROOT, args.verified_rig_root, capture_dir, args.verified_rig_fighter,
                    [infer_move_name(input_path, "auto")],
                )
            model = create_pose_model(args.model_mode, identify=not args.no_cache)
            payload = analyze_capture(input_path, model, args)
        if capture_publication_revision(capture_dir) != initial_revision:
            raise RuntimeError("QC capture evidence changed during pose telemetry. Retry analysis.")
    except Exception as exc:
        print(f"POSE TELEMETRY ERROR: {exc}", file=sys.stderr)
        return 1
    finally:
        print(args.pose_cache.summary(), file=sys.stderr)
        if ffmpeg_threads is None:
            os.environ.pop("OPENCV_FFMPEG_THREADS", None)
        else:
            os.environ["OPENCV_FFMPEG_THREADS"] = ffmpeg_threads

    write_json_atomic(out_path, payload)
    return 0 if payload["assertions"]["all_pass"] else 2


if __name__ == "__main__":
    sys.exit(main())
