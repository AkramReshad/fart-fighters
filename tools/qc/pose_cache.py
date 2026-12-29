"""Content-addressed storage for raw pose inference responses."""

from __future__ import annotations

import base64
import hashlib
import json
import math
import os
import re
import stat
import tempfile
import time
from pathlib import Path

import numpy as np


CACHE_VERSION = 1
MAX_CLIP_BYTES = 8 * 1024 * 1024
MAX_CACHE_BYTES = 256 * 1024 * 1024
MAX_CACHE_FILES = 1024
CACHE_FILE = re.compile(r"pose-v[0-9]+-[0-9a-f]{64}\.json")
CACHE_TEMP = re.compile(r"\.pose-cache-[A-Za-z0-9_-]+\.tmp")


def json_bytes(value) -> bytes:
    return json.dumps(value, separators=(",", ":"), sort_keys=True).encode("ascii")


def array_key(array: np.ndarray) -> tuple:
    return array.shape, array.dtype.str, hashlib.sha256(np.ascontiguousarray(array)).hexdigest()


def encode_array(array: np.ndarray) -> list:
    return [array.dtype.str, array.shape, base64.b64encode(array.tobytes()).decode("ascii")]


def decode_array(record: list) -> np.ndarray:
    dtype, shape, data = record
    if not re.fullmatch(r"[<>]f[248]", dtype) or not 1 <= len(shape) <= 3 or any(
        type(size) is not int or not 0 <= size <= MAX_CLIP_BYTES for size in shape
    ):
        raise ValueError("Invalid pose cache array")
    data = base64.b64decode(data, validate=True)
    if len(data) != math.prod(shape) * int(dtype[2]):
        raise ValueError("Invalid pose cache array length")
    return np.frombuffer(data, dtype=dtype).reshape(shape).copy()


def valid_response(method: str, result, box_count: int) -> bool:
    if method == "det_model":
        return result is None or (type(result) is list and not result) or (
            type(result) is np.ndarray and result.dtype.kind == "f"
            and (result.shape == (0,) or (result.ndim == 2 and result.shape[1] == 4))
        )
    if not isinstance(result, tuple) or len(result) != 2:
        return False
    points, scores = result
    return (
        type(points) is np.ndarray and type(scores) is np.ndarray
        and points.dtype.kind == scores.dtype.kind == "f"
        and points.ndim == 3 and points.shape[0] == box_count
        and points.shape[1] >= 17 and points.shape[2] == 2 and scores.shape == points.shape[:2]
    )


def decode_response(method: str, record):
    if method == "det_model":
        return record if record is None or record == [] else decode_array(record)
    points, scores = record
    return decode_array(points), decode_array(scores)


def encode_response(method: str, result):
    if method == "det_model":
        return encode_array(result) if type(result) is np.ndarray else result
    return [encode_array(array) for array in result]


def payload_checksum(identity: str, payload: bytes) -> str:
    digest = hashlib.sha256(identity.encode("ascii"))
    digest.update(payload)
    return digest.hexdigest()


def private_cache_directory(directory: Path) -> bool:
    info = directory.lstat()
    return (
        stat.S_ISDIR(info.st_mode)
        and (not hasattr(os, "geteuid") or info.st_uid == os.geteuid())
        and not info.st_mode & (stat.S_IWGRP | stat.S_IWOTH)
    )


def read_cache(path: Path, identity: str) -> dict:
    # Restrict reads to regular files without following individual entry symlinks.
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    try:
        if not private_cache_directory(path.parent):
            return {}
        with os.fdopen(os.open(path, flags), "rb") as file:
            info = os.fstat(file.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_size > MAX_CLIP_BYTES:
                return {}
            data = file.read(MAX_CLIP_BYTES + 1)
        if len(data) > MAX_CLIP_BYTES:
            return {}
        entry = json.loads(data)
        if not isinstance(entry, dict) or type(entry.get("schemaVersion")) is not int or (
            entry["schemaVersion"] != CACHE_VERSION or entry.get("identity") != identity
        ):
            return {}
        records = entry.get("responses")
        if isinstance(records, dict) and entry.get("checksum") == payload_checksum(identity, json_bytes(records)):
            return records
    except (OSError, ValueError, RecursionError):
        pass
    return {}


def cache_entry(identity: str, records: dict) -> bytes:
    payload = json_bytes(records)
    header = json_bytes({
        "schemaVersion": CACHE_VERSION, "identity": identity, "checksum": payload_checksum(identity, payload),
    })
    return header[:-1] + b',"responses":' + payload + b"}"


def prune_cache(directory: Path) -> None:
    entries = []
    now = time.time()
    for path in directory.iterdir():
        if not (CACHE_FILE.fullmatch(path.name) or CACHE_TEMP.fullmatch(path.name)):
            continue
        try:
            info = path.lstat()
            if not stat.S_ISREG(info.st_mode):
                continue
            if CACHE_FILE.fullmatch(path.name):
                entries.append((info.st_mtime_ns, info.st_size, path))
            elif now - info.st_mtime > 86400:
                path.unlink(missing_ok=True)
        except OSError:
            continue
    total_bytes = 0
    for index, (_, size, path) in enumerate(sorted(entries, reverse=True)):
        total_bytes += size
        if index >= MAX_CACHE_FILES or total_bytes > MAX_CACHE_BYTES:
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass


class PoseInferenceCache:
    def __init__(self, directory: Path | None):
        self.directory = directory
        self.hits = 0
        self.detector_calls = 0
        self.pose_calls = 0

    def for_clip(self, detector, video_digest: str) -> ClipInference:
        return ClipInference(self, detector, video_digest)

    def summary(self) -> str:
        return (
            f"POSE CACHE: hits={self.hits} misses={self.detector_calls + self.pose_calls} "
            f"detector_calls={self.detector_calls} pose_calls={self.pose_calls}"
        )


class ClipInference:
    def __init__(self, cache: PoseInferenceCache, detector, video_digest: str):
        self.cache = cache
        self.detector = detector
        self.path = None
        self.identity = None
        self.records: dict = {}
        self.pending: dict = {}
        self.pending_bytes = 0
        model_identity = getattr(detector, "pose_cache_identity", None)
        if cache.directory is not None and isinstance(model_identity, str):
            self.identity = hashlib.sha256(json_bytes([CACHE_VERSION, video_digest, model_identity])).hexdigest()
            self.path = cache.directory / f"pose-v{CACHE_VERSION}-{self.identity}.json"
            self.records = read_cache(self.path, self.identity)

    def det_model(self, frame: np.ndarray):
        return self.call("det_model", frame)

    def pose_model(self, frame: np.ndarray, *, bboxes: np.ndarray):
        return self.call("pose_model", frame, bboxes=bboxes)

    def call(self, method: str, frame: np.ndarray, **options):
        key = None
        bboxes = options.get("bboxes")
        box_count = max(1, len(bboxes)) if isinstance(bboxes, np.ndarray) else 0
        if self.path is not None and type(frame) is np.ndarray and frame.dtype.kind in "ufi" and (
            method == "det_model" or (type(bboxes) is np.ndarray and bboxes.dtype.kind in "ufi")
        ):
            inputs = [method, array_key(frame)]
            if method == "pose_model":
                inputs.append(array_key(bboxes))
            key = hashlib.sha256(json_bytes(inputs)).hexdigest()
            if key in self.records:
                try:
                    result = decode_response(method, self.records[key])
                    if valid_response(method, result, box_count):
                        self.cache.hits += 1
                        return result
                except (ValueError, TypeError, OverflowError):
                    pass

        if method == "det_model":
            self.cache.detector_calls += 1
        else:
            self.cache.pose_calls += 1
        result = getattr(self.detector, method)(frame, **options)
        if key is not None and key not in self.pending and self.pending_bytes < MAX_CLIP_BYTES and (
            valid_response(method, result, box_count)
        ):
            record = encode_response(method, result)
            self.pending_bytes += len(key) + len(json_bytes(record))
            self.pending[key] = record
        return result

    def commit(self) -> None:
        if self.path is None or not self.pending or self.pending_bytes >= MAX_CLIP_BYTES:
            return
        temp_path = None
        try:
            self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            if not private_cache_directory(self.path.parent):
                return
            data = cache_entry(self.identity, {**self.records, **self.pending})
            if len(data) > MAX_CLIP_BYTES:
                data = cache_entry(self.identity, self.pending)
            if len(data) > MAX_CLIP_BYTES:
                return
            with tempfile.NamedTemporaryFile(
                dir=self.path.parent, prefix=".pose-cache-", suffix=".tmp", delete=False
            ) as file:
                temp_path = Path(file.name)
                file.write(data)
            os.replace(temp_path, self.path)
            prune_cache(self.path.parent)
        except OSError:
            pass
        finally:
            if temp_path is not None:
                try:
                    temp_path.unlink(missing_ok=True)
                except OSError:
                    pass
