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
import math
import os
import re
import sys
import tempfile
import zlib
from pathlib import Path, PureWindowsPath

import cv2
import numpy as np
from rtmlib import Wholebody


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
        if kp.shape[0] >= 92:
            good_face = kp[24:92][sc[24:92] >= 0.30]
            if len(good_face) >= 2:
                return max(
                    1.0,
                    0.35 * float(math.hypot(float(np.ptp(good_face[:, 0])), float(np.ptp(good_face[:, 1])))),
                )
        return max(1.0, diag)
    if kp.shape[0] >= 92:
        good_face = kp[24:92][sc[24:92] >= 0.30]
        if len(good_face) >= 2:
            return max(
                1.0,
                0.35 * float(math.hypot(float(np.ptp(good_face[:, 0])), float(np.ptp(good_face[:, 1])))),
            )
    return None


def estimate_head_diag(
    model: Wholebody,
    roi: np.ndarray,
    bbox: list[float],
    kp: np.ndarray,
    sc: np.ndarray,
) -> float | None:
    head_diag = compute_head_diag(kp, sc)
    x1, y1, x2, y2 = bbox
    # RTMPose pads to a 3:4 portrait input. A wide strike box can make the
    # face too small to distinguish from the shoulder or raised fist.
    width = (y2 - y1) * 0.75
    if x2 - x1 <= width:
        return head_diag

    center_x = (x1 + x2) * 0.5
    portrait_box = np.array([[center_x - width * 0.5, y1, center_x + width * 0.5, y2]])
    retry_kps, retry_scores = model.pose_model(roi, bboxes=portrait_box)
    if retry_kps is None or len(retry_kps) == 0:
        return head_diag
    retry_diag = compute_head_diag(retry_kps[0], retry_scores[0])
    if retry_diag is not None and (
        head_diag is None or np.mean(retry_scores[0, :5]) >= np.mean(sc[:5]) + 0.05
    ):
        return retry_diag
    return head_diag


def median_filter_3(arr: np.ndarray) -> np.ndarray:
    if len(arr) < 3:
        return arr.copy()
    padded = np.pad(arr, (1, 1), mode="edge")
    windows = np.stack([padded[:-2], padded[1:-1], padded[2:]], axis=1)
    return np.median(windows, axis=1)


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


def longest_unlocked_stance(ankles: np.ndarray, detected: np.ndarray) -> tuple[int, int]:
    """Find the longest run without a grounded ankle staying near one stage point."""
    half_window = STANCE_WINDOW_TICKS // 2
    gap_start = half_window
    longest_start, longest_length = gap_start, 0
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
        if np.any(grounded & (observed_nearby.sum(axis=0) >= STANCE_WINDOW_TICKS - 1)):
            gap_start = tick + 1
        elif tick - gap_start + 1 > longest_length:
            longest_start, longest_length = gap_start, tick - gap_start + 1
    return longest_start, longest_length


def stride_width_observations(ankles: np.ndarray, detected: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    separation = ankles[:, 0] - ankles[:, 1]
    width = np.abs(separation[:, 0])
    # A pair inside one ankle's position tolerance cannot resolve two
    # landmarks. Keep narrow widths when the ankles are separated vertically.
    observed = detected & (np.linalg.norm(separation, axis=1) > STANCE_LOCK_RADIUS)
    neighbors = np.pad(observed, (1, 1), mode="edge")
    filter_here = observed & neighbors[:-2] & neighbors[2:]
    return np.where(filter_here, median_filter_3(width), width), observed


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


def analyze_video(
    mp4_path: Path,
    model: Wholebody,
    move_arg: str,
    side_arg: str,
    min_det_rate: float,
    strict_visual: bool = False,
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
        sidecar = read_move_sidecar(mp4_path)
        sidecar_map = sidecar_ticks(sidecar)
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
                    head_diag = estimate_head_diag(model, roi, bbox, kp, sc)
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
                            "left_ankle_x": lx,
                            "left_ankle_y": ly,
                            "right_ankle_x": rx,
                            "right_ankle_y": ry,
                            "head_diag": head_diag,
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
    if sample_actor:
        visual_metrics["visual_sample_scope"] = "actor_matte"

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

    valid_head_indices = [i for i in detected_indices if raw_records[i]["head_diag"] is not None]
    if valid_head_indices:
        head_x = np.array(valid_head_indices, dtype=float)
        head_vals = np.array([raw_records[i]["head_diag"] / median_h for i in valid_head_indices], dtype=float)
        hs_arr = np.full(frame_count, head_vals[0], dtype=float) if len(head_vals) == 1 else np.interp(all_idx, head_x, head_vals)
    else:
        hs_arr = interp_field("raw_head_diag", scale=median_h)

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
    ank_p25 = float(np.percentile(min_step_arr, 25))
    ank_p50 = float(np.percentile(min_step_arr, 50))
    unlocked_start, unlocked_ticks = longest_unlocked_stance(ankles, detected) if is_locomotion else (0, 0)
    stance_windows = max(0, frame_count - STANCE_WINDOW_TICKS + 1)
    no_sustained_contact = unlocked_ticks > MAX_STRIDE_TICKS // 2 or (
        stance_windows > 0 and unlocked_ticks == stance_windows
    )
    ankle_stance_lock_pass = bool(valid_det and ank_p25 <= 0.016 and ank_p50 <= 0.020 and not no_sustained_contact)

    # 2. Hip-height smoothness
    dhip = np.abs(np.diff(hip_y_arr)) / median_h if frame_count >= 2 else np.array([0.0])
    ddhip = np.abs(np.diff(hip_y_arr, n=2)) / median_h if frame_count >= 3 else np.array([0.0])
    max_d1 = float(np.max(dhip))
    max_d2 = float(np.max(ddhip))
    hip_y_smooth_pass = bool(valid_det and max_d1 <= 0.090 and max_d2 <= 0.130)

    # 3. Stride alternation. A new phase needs two observed ticks beyond the
    # deadband. Sustained walks must keep changing phase throughout the clip.
    stride_width, stride_observed = stride_width_observations(ankles, detected)
    stride_samples = stride_width[stride_observed]
    stride_count = len(stride_samples)
    narrow, wide = np.percentile(stride_samples, [10, 90]) if stride_count else (0.0, 0.0)
    stride_ptp = float(np.ptp(stride_samples)) if stride_count else 0.0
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
    mean_hs = float(np.mean(hs_eval))
    hs_cv = float(np.std(hs_eval)) / max(1e-6, mean_hs)
    hs_ratio = float(np.max(hs_eval)) / max(1e-6, float(np.min(hs_eval)))
    head_scale_stable_pass = bool(valid_det and hs_cv <= 0.180 and hs_ratio <= 1.80)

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
            else:
                worst = int(np.argmax(min_step_arr)) + 1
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
            if max_d1 <= 0.090 and max_d2 > 0.130 and len(ddhip):
                worst = int(np.argmax(ddhip)) + 1
            else:
                worst = int(np.argmax(dhip)) + 1 if len(dhip) else 0
            flagged_ticks.append(
                build_flagged_tick(
                    move_name,
                    worst,
                    f"Hip vertical discontinuity (max_d1={max_d1:.4f}, max_d2={max_d2:.4f})",
                    sidecar_map,
                )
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
            deviations = np.abs(hs_eval - float(np.median(hs_eval)))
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
        "metrics": {
            "ankle_min_step_p25": round(ank_p25, 5),
            "ankle_min_step_p50": round(ank_p50, 5),
            "ankle_longest_unlocked_ticks": unlocked_ticks,
            "hip_y_max_d1": round(max_d1, 5),
            "hip_y_max_d2": round(max_d2, 5),
            "stride_ptp_norm": round(stride_ptp, 5),
            "stride_iqr90_norm": round(stride_iqr90, 5),
            "stride_tracked_ticks": stride_count,
            "stride_zero_crossings": len(changes),
            "stride_max_phase_gap_ticks": stride_gap,
            "head_scale_cv": round(hs_cv, 5),
            "head_scale_ratio": round(hs_ratio, 4),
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
    result = analyze_video(
        mp4_path, model, args.move, args.side, args.min_det_rate, strict_visual=args.strict_visual
    )
    if capture_evidence(mp4_path) != evidence:
        raise RuntimeError(f"Capture video or tick sidecar changed during analysis: {mp4_path}")
    result["captureEvidence"] = evidence
    return result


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
    args = parser.parse_args(argv)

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
    try:
        initial_revision = capture_publication_revision(capture_dir)
        model = Wholebody(mode=args.model_mode, backend="onnxruntime", device="cpu")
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
            agg_assertions["all_pass"] = all(agg_assertions.values())

            payload = {
                **primary,
                "input": capture_input_label(input_path),
                "assertions": agg_assertions,
                **agg_assertions,
                "flaggedTicks": [
                    flag for move_data in all_moves for flag in move_data["flaggedTicks"]
                    if not non_special_keys or move_data["move"] != "specials" or is_visual_flag(flag)
                ],
                "moves": moves_out,
            }
        else:
            payload = analyze_capture(input_path, model, args)
        if capture_publication_revision(capture_dir) != initial_revision:
            raise RuntimeError("QC capture evidence changed during pose telemetry. Retry analysis.")
    except Exception as exc:
        print(f"POSE TELEMETRY ERROR: {exc}", file=sys.stderr)
        return 1

    write_json_atomic(out_path, payload)
    return 0 if payload["assertions"]["all_pass"] else 2


if __name__ == "__main__":
    sys.exit(main())
