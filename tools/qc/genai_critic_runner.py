"""Animation Director critic runner for Fart Fighters (M4).

Reads a critic-manifest.json and sends captured side-by-side MP4 clips,
stride strips, and optional 2D pose telemetry summary to a multimodal Gemini
model via google-genai for rubric scoring and flagged-tick identification.
Strictly visual critique — zero video synthesis.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from provider_paths import PathScope


RUBRIC_KEYS = [
    "foot_lock",
    "leg_alternation",
    "hip_head_arc",
    "volume_consistency",
    "silhouette_readability",
    "weight_vs_reference",
]

STATUS_CODE_RE = re.compile(r"\b(402|429|500|503)\b")
MEDIA_TYPES = {".mp4": "video/mp4", ".png": "image/png"}
REMOTE_FILE_NAME_RE = re.compile(r"files/[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?")


class CriticQuotaExhaustedError(RuntimeError):
    def __init__(self, status: int | None, message: str):
        super().__init__(message)
        self.status = status


def extract_http_status(exc: BaseException) -> int | None:
    for attr in ("code", "status_code"):
        val = getattr(exc, attr, None)
        if isinstance(val, int):
            return val
    text = str(exc)
    m = STATUS_CODE_RE.search(text)
    if m:
        return int(m.group(1))
    upper = text.upper()
    if "RESOURCE_EXHAUSTED" in upper:
        return 429
    if "PAYMENT_REQUIRED" in upper:
        return 402
    if "UNAVAILABLE" in upper:
        return 503
    return None


def is_quota_error(exc: BaseException) -> bool:
    status = extract_http_status(exc)
    if status in (402, 429):
        return True
    upper = str(exc).upper()
    return "RESOURCE_EXHAUSTED" in upper or ("QUOTA" in upper and "EXCEEDED" in upper)


def is_transient_error(exc: BaseException) -> bool:
    status = extract_http_status(exc)
    if status in (500, 503):
        return True
    upper = str(exc).upper()
    return "UNAVAILABLE" in upper or "INTERNAL SERVER ERROR" in upper


def call_with_retry(fn, *, max_attempts: int = 2, backoff_s: float = 2.0, sleep_fn=time.sleep):
    last_exc: BaseException | None = None
    for attempt in range(1, max_attempts + 1):
        try:
            return fn()
        except BaseException as exc:
            if is_quota_error(exc):
                raise CriticQuotaExhaustedError(extract_http_status(exc), str(exc)) from exc
            last_exc = exc
            if attempt < max_attempts and is_transient_error(exc):
                sleep_fn(backoff_s * attempt)
                continue
            raise
    assert last_exc is not None
    raise last_exc


def load_capture_meta(manifest: dict, media_root: Path, scope: PathScope) -> dict | None:
    explicit = manifest.get("captureMetaPath")
    path = scope.resolve(media_root / "capture_meta.json" if explicit is None else explicit, "Capture metadata")
    if path.name != "capture_meta.json":
        raise ValueError(f"Expected capture_meta.json for capture metadata: {path}")
    if explicit is None and not path.exists():
        return None
    if not path.is_file():
        raise ValueError(f"Capture metadata must be a regular JSON file: {path}")
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError(f"Capture metadata must be a JSON object: {path}")
    return data


def summarize_capture_meta(meta: dict) -> str:
    moves = meta.get("moves")
    if not isinstance(moves, dict) or not moves:
        return ""
    lines = ["Tick-to-pose summary (from capture_meta.json):"]
    for move_name, mv in moves.items():
        ticks = mv.get("ticks") if isinstance(mv, dict) else None
        if not isinstance(ticks, list) or not ticks:
            continue
        runs: list[tuple[int, int, str, int | None]] = []
        for idx, entry in enumerate(ticks):
            if not isinstance(entry, dict):
                continue
            t = entry.get("tick")
            if not isinstance(t, int):
                t = idx
            pose_id = entry.get("poseId")
            cel = entry.get("cel")
            if pose_id and cel:
                label = f"{pose_id}({cel})"
            else:
                label = str(pose_id or cel or "?")
            pose_move = entry.get("poseMove")
            move_tick = entry.get("moveTick")
            source_tick = None
            if pose_move:
                label = f"{pose_move}/{label}"
                if isinstance(move_tick, int):
                    source_tick = move_tick
            if runs:
                start, end, previous_label, previous_source_tick = runs[-1]
                if label == previous_label and t == end + 1:
                    runs[-1] = (start, t, label, previous_source_tick)
                    continue
            runs.append((t, t, label, source_tick))

        parts = []
        for start, end, label, source_tick in runs:
            span = f"t{start}-{end}" if start != end else f"t{start}"
            source_label = f" [moveTick={source_tick}]" if source_tick is not None else ""
            parts.append(f"{span}={label}{source_label}")
        if parts:
            lines.append(f"- {move_name}: " + ", ".join(parts))
    return "\n".join(lines) if len(lines) > 1 else ""


def format_quota_diagnostic(status: int | None, model: str, err_msg: str) -> str:
    lines = (err_msg or "").splitlines()
    first_line = (lines[0] if lines else "")[:240]
    payload = {
        "event": "CRITIC_QUOTA_EXHAUSTED",
        "status": status,
        "model": model,
        "error": first_line,
    }
    return "CRITIC_QUOTA_EXHAUSTED " + json.dumps(payload, separators=(",", ":"))


def load_api_key() -> str:
    api_key = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
    if not api_key:
        raise SystemExit(
            "Error: GEMINI_API_KEY (or GOOGLE_API_KEY) is required for --mode api."
        )
    return api_key


def wait_for_file_active(
    client,
    uploaded,
    timeout_s: float = 60.0,
    *,
    cancel_event: threading.Event | None = None,
    sleep_fn=time.sleep,
):
    deadline = time.monotonic() + timeout_s
    current = uploaded
    while True:
        if cancel_event is not None and cancel_event.is_set():
            raise RuntimeError("Upload cancelled")
        raw_state = getattr(current, "state", None)
        state = getattr(raw_state, "name", None) or (str(raw_state) if raw_state is not None else "")
        state = state.upper()
        if state in ("", "ACTIVE"):
            return current
        if state == "FAILED":
            raise RuntimeError(f"Uploaded media processing failed: {getattr(current, 'name', '')}")
        if time.monotonic() >= deadline:
            raise TimeoutError(f"Timed out waiting for uploaded media {getattr(current, 'name', '')}")
        sleep_fn(1.0)
        if cancel_event is not None and cancel_event.is_set():
            raise RuntimeError("Upload cancelled")
        current = call_with_retry(
            lambda: client.files.get(name=current.name),
            max_attempts=2,
            backoff_s=1.0,
            sleep_fn=sleep_fn,
        )


def media_type(media_path: Path, supplied_type: str | None) -> str:
    mime_type = MEDIA_TYPES.get(media_path.suffix.lower())
    if mime_type is None or supplied_type not in (None, mime_type):
        raise ValueError(f"Media type does not match a supported file extension: {media_path}")
    if not media_path.is_file():
        raise ValueError(f"Capture media must be a regular file: {media_path}")
    with media_path.open("rb") as file:
        header = file.read(24)
    if mime_type == "video/mp4":
        size = int.from_bytes(header[:4], "big")
        valid = len(header) >= 16 and header[4:8] == b"ftyp" and 16 <= size <= media_path.stat().st_size
    else:
        valid = len(header) == 24 and header.startswith(b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR")
    if not valid:
        raise ValueError(f"Invalid {mime_type} file header: {media_path}")
    return mime_type


def prepare_media_items(media_list: list[dict], scope: PathScope) -> list[tuple[int, dict, Path, str, bytes | None]]:
    if not isinstance(media_list, list):
        raise ValueError("Manifest media must be an array")
    prepared: list[tuple[int, dict, Path, str, bytes | None]] = []
    for idx, item in enumerate(media_list):
        if not isinstance(item, dict):
            raise ValueError("Each manifest media entry must be an object")
        media_path = scope.resolve(item.get("path"), "Capture media")
        mime = media_type(media_path, item.get("mimeType"))
        needs_upload = mime == "video/mp4" or media_path.stat().st_size > 4 * 1024 * 1024
        data = None if needs_upload else media_path.read_bytes()
        prepared.append((idx, item, media_path, mime, data))
    return prepared


def upload_media_items(
    client,
    upload_jobs: list[tuple[int, Path, str]],
    uploaded_files: list,
    upload_lock: threading.Lock,
    *,
    max_workers: int = 4,
    sleep_fn=time.sleep,
) -> dict[int, object]:
    upload_results: dict[int, object] = {}
    if not upload_jobs:
        return upload_results

    cancel_event = threading.Event()
    first_upload_error: BaseException | None = None

    def upload_item(media_path: Path, mime: str):
        nonlocal first_upload_error

        def _do_upload():
            if cancel_event.is_set():
                raise RuntimeError("Upload cancelled")
            up = client.files.upload(file=str(media_path), config={"mime_type": mime})
            with upload_lock:
                uploaded_files.append(up)
            return wait_for_file_active(client, up, cancel_event=cancel_event, sleep_fn=sleep_fn)

        try:
            return call_with_retry(_do_upload, max_attempts=2, sleep_fn=sleep_fn)
        except BaseException as exc:
            with upload_lock:
                if first_upload_error is None:
                    first_upload_error = exc
                cancel_event.set()
            raise

    pool = ThreadPoolExecutor(max_workers=max_workers)
    try:
        future_to_idx = {pool.submit(upload_item, mp, mime): idx for idx, mp, mime in upload_jobs}
        for fut in as_completed(future_to_idx):
            if cancel_event.is_set():
                # A cancelled sibling can complete before the original failure is collected.
                with upload_lock:
                    assert first_upload_error is not None
                    raise first_upload_error
            idx = future_to_idx[fut]
            upload_results[idx] = fut.result()
    except BaseException:
        cancel_event.set()
        pool.shutdown(wait=True, cancel_futures=True)
        raise
    else:
        pool.shutdown(wait=True)
    return upload_results


def delete_uploaded_files(client, uploaded_files: list, *, timeout_ms: int) -> None:
    config = {
        "http_options": {
            "timeout": min(timeout_ms, 3000),
            "retry_options": {"attempts": 3, "initial_delay": 0.5, "max_delay": 1.5, "jitter": 0.25},
        },
    }
    seen = set()
    remaining = []
    unidentified = 0
    for uploaded in uploaded_files:
        name = getattr(uploaded, "name", None)
        if not isinstance(name, str) or not REMOTE_FILE_NAME_RE.fullmatch(name):
            unidentified += 1
            continue
        if name in seen:
            continue
        seen.add(name)
        try:
            client.files.delete(name=name, config=config)
        except Exception as exc:
            if getattr(exc, "code", None) != 404:
                remaining.append(name)

    if remaining:
        print(f"Warning: could not delete remote critic files: {json.dumps(sorted(remaining))}", file=sys.stderr)
    if unidentified:
        print(f"Warning: {unidentified} remote critic uploads lacked a valid file ID for cleanup", file=sys.stderr)


def build_response_schema():
    return {
        "type": "object",
        "properties": {
            "fighter": {"type": "string"},
            "reference": {"type": "string"},
            "verdict": {"type": "string", "enum": ["PASS", "FAIL"]},
            "scores": {
                "type": "object",
                "properties": {k: {"type": "integer", "minimum": 1, "maximum": 5} for k in RUBRIC_KEYS},
                "required": RUBRIC_KEYS,
            },
            "flaggedTicks": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "move": {"type": "string"},
                        "poseMove": {"type": "string"},
                        "tick": {"type": "integer", "minimum": 0},
                        "pose": {"type": "string"},
                        "issue": {"type": "string"},
                    },
                    "required": ["move", "tick", "pose", "issue"],
                },
            },
            "specialReview": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "videoTick": {"type": "integer", "minimum": 0},
                        "observation": {"type": "string"},
                    },
                    "required": ["videoTick", "observation"],
                },
            },
            "notes": {"type": "string"},
        },
        "required": ["fighter", "reference", "verdict", "scores", "flaggedTicks"],
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Fart Fighters Animation Director multimodal critic runner")
    parser.add_argument("--manifest", required=True, help="Path to critic-manifest.json")
    parser.add_argument("--media-root", required=True, help="Approved QC media and metadata directory")
    parser.add_argument("--out", required=True, help="Path to write raw critic JSON verdict")
    parser.add_argument("--model", default=os.environ.get("FF_CRITIC_MODEL", "gemini-helium"))
    parser.add_argument(
        "--timeout-s",
        type=float,
        default=float(os.environ.get("FF_CRITIC_TIMEOUT_S", "180")),
        help="Per-request HTTP timeout in seconds (default: 180)",
    )
    args = parser.parse_args(argv)

    manifest_path = Path(args.manifest)
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if manifest.get("noVideoGeneration") is not True:
        raise SystemExit("Error: manifest must declare noVideoGeneration=true")
    out_path = Path(args.out)
    if out_path.is_symlink() or (out_path.exists() and not out_path.is_file()):
        parser.error(f"Output must be a regular file path: {out_path}")
    try:
        scope = PathScope([args.media_root])
        prepared = prepare_media_items(manifest.get("media", []), scope)
        capture_meta = load_capture_meta(manifest, Path(args.media_root), scope)
    except (ValueError, OSError, RuntimeError) as exc:
        parser.error(str(exc))
    api_key = load_api_key()

    from google import genai
    from google.genai import types

    timeout_ms = max(1000, int(args.timeout_s * 1000))
    client = genai.Client(api_key=api_key, http_options=types.HttpOptions(timeout=timeout_ms))
    contents: list = [manifest["prompt"]]
    if manifest.get("telemetrySummary"):
        contents.append("Pose telemetry summary:\n" + json.dumps(manifest["telemetrySummary"], indent=2))
    if capture_meta:
        meta_summary = summarize_capture_meta(capture_meta)
        if meta_summary:
            contents.append(meta_summary)

    uploaded_files = []
    upload_lock = threading.Lock()
    try:
        upload_jobs = [(idx, mp, mime) for idx, _item, mp, mime, data in prepared if data is None]
        upload_results = upload_media_items(client, upload_jobs, uploaded_files, upload_lock, max_workers=4)

        for idx, item, media_path, mime, data in prepared:
            label = f"[{item.get('kind', 'media')}] {media_path.name}"
            contents.append(label)
            if data is None:
                contents.append(upload_results[idx])
            else:
                contents.append(types.Part.from_bytes(data=data, mime_type=mime))

        response = call_with_retry(
            lambda: client.models.generate_content(
                model=args.model,
                contents=contents,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=build_response_schema(),
                    temperature=0.1,
                ),
            ),
            max_attempts=2,
        )
        raw_text = getattr(response, "text", None)
        if not raw_text:
            raise RuntimeError("Empty response from critic model")
        parsed = json.loads(raw_text)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        temp_path = None
        try:
            with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", prefix=".critic-", dir=out_path.parent, delete=False) as file:
                temp_path = Path(file.name)
                file.write(json.dumps(parsed, indent=2) + "\n")
            os.replace(temp_path, out_path)
        finally:
            if temp_path is not None:
                temp_path.unlink(missing_ok=True)
        print(f"CRITIC EVALUATED {manifest['fighter']} -> {out_path}")
        return 0
    except CriticQuotaExhaustedError as exc:
        print(format_quota_diagnostic(exc.status, args.model, str(exc)), file=sys.stderr)
        return 2
    finally:
        delete_uploaded_files(client, uploaded_files, timeout_ms=timeout_ms)


if __name__ == "__main__":
    sys.exit(main())
