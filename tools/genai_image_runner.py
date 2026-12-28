"""Pose-conditioned image generation runner for Fart Fighters (M2).

Reads a gen-manifest.json or repair-manifest.json and generates still RGBA/RGB
sprite frames via google-genai (models.generate_content or interactions) or
OpenAI images.edit fallback + Pillow.
Strictly still-frame image generation only — no video generation.
"""

from __future__ import annotations

import argparse
import base64
import concurrent.futures
import io
import json
import os
import random
import re
import sys
import tempfile
import threading
import time
from pathlib import Path

from PIL import Image

from image_output import ImageOutputBusy, image_output_ownership
from provider_paths import PathScope


DEFAULT_GEMINI_IMAGE_MODEL = "gemini-nano-banana-3"
DEFAULT_OPENAI_IMAGE_MODEL = "gpt-image-2.6-sunburst"

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
TRANSIENT_STATUS_CODES = frozenset({429, 500, 502, 503, 504})

RETRY_MAX_ATTEMPTS = 3
RETRY_BASE_DELAY = 1.0
DEFAULT_HTTP_TIMEOUT_SECONDS = 180.0
SLEEP_FN = time.sleep


class CancelledError(RuntimeError):
    """Raised when an in-flight worker is cancelled after a sibling job fails."""

TRANSPARENT_BG_SECTION = (
    "[BACKGROUND OVERRIDE — TRANSPARENT PNG]\n"
    "Render the character on a completely transparent background (alpha=0) instead of any "
    "solid green or cyan backdrop, with ZERO floor shadow, ZERO ground line, ZERO grid, "
    "ZERO text, and >=8% margin on all sides."
)
TRANSPARENT_BG_OVERRIDE = "\n\n" + TRANSPARENT_BG_SECTION

_BG_STRICT_BLOCK_RE = re.compile(
    r"\[BACKGROUND & ISOLATION — STRICT\]\r?\n[^\n]*(?:\r?\n(?!\[)[^\n]*)*"
)
_SMEAR_BG_SENTENCE_RE = re.compile(
    r"Completely flat solid [^\n.]*background[^\n.]*\."
)
_REPAIR_BG_PHRASE_RE = re.compile(
    r"on a completely flat solid [^,\n]*background"
)

ASPECT_RATIOS = json.loads(Path(__file__).with_name("image-aspect-ratios.json").read_text(encoding="utf-8"))
OPENAI_SIZE_MAP = ASPECT_RATIOS["openaiSizes"]
REFERENCE_FORMATS = {
    ".png": ("PNG", "image/png"),
    ".jpg": ("JPEG", "image/jpeg"),
    ".jpeg": ("JPEG", "image/jpeg"),
    ".webp": ("WEBP", "image/webp"),
}
MAX_REFERENCE_BYTES = 50 * 1024 * 1024


def supported_aspect_ratios(backend: str, model: str) -> list[str]:
    if backend == "openai":
        return ASPECT_RATIOS["openaiLegacy"] if model.startswith("gpt-image-1") else list(OPENAI_SIZE_MAP)
    extended = ASPECT_RATIOS["geminiExtended"]
    return (ASPECT_RATIOS["gemini"] + extended["ratios"]
            if model.startswith(tuple(extended["modelPrefixes"])) else ASPECT_RATIOS["gemini"])


def validate_aspect_ratio(ratio, backend: str, model: str, *, fallback: bool = False) -> None:
    supported = supported_aspect_ratios(backend, model)
    if ratio not in supported:
        label = "OpenAI fallback" if fallback else backend
        hint = " Use --no-openai-fallback for a Gemini-only ratio." if fallback else ""
        raise ValueError(f"Unsupported aspect ratio {ratio!r} for {label} ({model}). Expected {', '.join(supported)}.{hint}")


def reference_format(path: Path) -> tuple[str, str]:
    fmt = REFERENCE_FORMATS.get(path.suffix.lower())
    if not fmt:
        raise ValueError(f"Unsupported reference image type: {path}")
    return fmt


class ReferenceCache:
    """Thread-safe cache for reference image bytes, base64 strings, and decoded RGBA PIL images."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._bytes: dict[tuple[str, int, int], bytes] = {}
        self._b64: dict[tuple[str, int, int], str] = {}
        self._rgba: dict[tuple[str, int, int], Image.Image] = {}

    @staticmethod
    def _key(rp: Path) -> tuple[str, int, int]:
        st = rp.stat()
        return (str(rp.resolve()), st.st_mtime_ns, st.st_size)

    def get_bytes(self, rp: Path) -> bytes:
        key = self._key(rp)
        with self._lock:
            cached = self._bytes.get(key)
            if cached is not None:
                return cached
        expected_format, _ = reference_format(rp)
        if not rp.is_file() or key[2] <= 0 or key[2] > MAX_REFERENCE_BYTES:
            raise ValueError(f"Reference image must be a regular file within 50 MiB: {rp}")
        with rp.open("rb") as file:
            raw = file.read(MAX_REFERENCE_BYTES + 1)
        if len(raw) > MAX_REFERENCE_BYTES:
            raise ValueError(f"Reference image exceeds 50 MiB: {rp}")
        try:
            with Image.open(io.BytesIO(raw), formats=[expected_format]) as image:
                image.verify()
        except (OSError, SyntaxError, ValueError) as exc:
            raise ValueError(f"Invalid {expected_format} reference image: {rp}") from exc
        with self._lock:
            self._bytes[key] = raw
        return raw

    def get_b64(self, rp: Path) -> str:
        key = self._key(rp)
        with self._lock:
            cached = self._b64.get(key)
            if cached is not None:
                return cached
        encoded = base64.b64encode(self.get_bytes(rp)).decode("ascii")
        with self._lock:
            self._b64[key] = encoded
        return encoded

    def get_rgba_image(self, rp: Path) -> Image.Image:
        key = self._key(rp)
        with self._lock:
            cached = self._rgba.get(key)
            if cached is not None:
                return cached.copy()
        with Image.open(io.BytesIO(self.get_bytes(rp))) as im:
            rgba = im.convert("RGBA")
            rgba.load()
        with self._lock:
            self._rgba[key] = rgba
        return rgba.copy()


_DEFAULT_REF_CACHE = ReferenceCache()


def load_api_key() -> str:
    api_key = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
    if not api_key:
        raise SystemExit(
            "Error: GEMINI_API_KEY (or GOOGLE_API_KEY) is required for --mode api."
        )
    return api_key


def load_openai_api_key() -> str:
    api_key = os.environ.get("OPENAI_API_KEY")
    if not api_key:
        raise SystemExit(
            "Error: OPENAI_API_KEY is required for --backend openai."
        )
    return api_key


def resolve_backend(model: str, backend: str) -> str:
    if backend != "auto":
        return backend
    if model.startswith("gpt-image"):
        return "openai"
    return "generate_content"


def apply_transparent_background_prompt(prompt: str) -> str:
    """Replace chroma-key backdrop instructions cleanly when requesting transparent OpenAI PNGs."""
    if _BG_STRICT_BLOCK_RE.search(prompt):
        return _BG_STRICT_BLOCK_RE.sub(TRANSPARENT_BG_SECTION, prompt, count=1)

    updated = prompt
    if _SMEAR_BG_SENTENCE_RE.search(updated):
        updated = _SMEAR_BG_SENTENCE_RE.sub(
            "Completely transparent background (alpha=0) with ZERO floor shadow, ZERO ground line, "
            "ZERO text, ZERO grid, ZERO separate particle clouds, and >=8% margin on all sides.",
            updated,
            count=1,
        )
    if _REPAIR_BG_PHRASE_RE.search(updated):
        updated = _REPAIR_BG_PHRASE_RE.sub(
            "on a completely transparent background (alpha=0)",
            updated,
            count=1,
        )

    if "[BACKGROUND OVERRIDE" not in updated:
        return updated + TRANSPARENT_BG_OVERRIDE
    return updated


def _decode_image_data(data) -> bytes:
    if isinstance(data, str):
        return base64.b64decode(data)
    return bytes(data)


def extract_image_bytes_from_interaction(interaction) -> bytes:
    output_image = getattr(interaction, "output_image", None)
    if output_image and getattr(output_image, "data", None):
        return _decode_image_data(output_image.data)

    steps = getattr(interaction, "steps", None) or []
    for step in reversed(steps):
        content = getattr(step, "content", None) or []
        for item in content:
            if getattr(item, "type", None) == "image" and getattr(item, "data", None):
                return _decode_image_data(item.data)

    outputs = getattr(interaction, "outputs", None) or []
    for output in outputs:
        if getattr(output, "type", None) == "image" and getattr(output, "data", None):
            return _decode_image_data(output.data)

    raise RuntimeError("No image output returned by client.interactions.create")


def extract_image_bytes_from_generate_content(response) -> bytes:
    candidates = getattr(response, "candidates", None) or []
    for cand in candidates:
        content = getattr(cand, "content", None)
        parts = getattr(content, "parts", None) or []
        for part in parts:
            inline = getattr(part, "inline_data", None)
            if inline and getattr(inline, "data", None):
                return _decode_image_data(inline.data)
    raise RuntimeError("No inline image data returned by client.models.generate_content")


def is_gemini_402_exhausted(exc: Exception) -> bool:
    code = getattr(exc, "code", None)
    status_code = getattr(exc, "status_code", None)
    if code == 402 or status_code == 402:
        return True

    data_err = getattr(getattr(exc, "data", None), "error", None)
    parts = [
        str(exc),
        str(getattr(exc, "status", "") or ""),
        str(getattr(exc, "message", "") or ""),
        str(getattr(exc, "body", "") or ""),
        str(getattr(data_err, "status", "") or ""),
        str(getattr(data_err, "message", "") or ""),
    ]
    combined = " ".join(parts)
    upper = combined.upper()
    lower = combined.lower()
    if "402" in combined and ("RESOURCE_EXHAUSTED" in upper or "CREDITS ARE DEPLETED" in upper):
        return True
    if "credits are depleted" in lower:
        return True
    return False


def is_transient_error(exc: Exception) -> bool:
    """Return True for retryable 429/5xx/network errors; NEVER True for 402 depletion."""
    if is_gemini_402_exhausted(exc):
        return False

    code = getattr(exc, "code", None)
    status_code = getattr(exc, "status_code", None)
    if code in TRANSIENT_STATUS_CODES or status_code in TRANSIENT_STATUS_CODES:
        return True

    if isinstance(exc, (TimeoutError, ConnectionError)):
        return True
    if isinstance(exc, OSError) and not isinstance(exc, (FileNotFoundError, PermissionError, IsADirectoryError)):
        return True

    cls_name = type(exc).__name__.lower()
    if any(tok in cls_name for tok in ("timeout", "ratelimit", "connection", "apiconnection", "internalserver", "serviceunavailable")):
        return True

    msg = " ".join(
        [
            str(exc),
            str(getattr(exc, "message", "") or ""),
            str(getattr(exc, "status", "") or ""),
        ]
    ).lower()
    if any(
        tok in msg
        for tok in (
            "429",
            "500",
            "502",
            "503",
            "504",
            "rate limit",
            "too many requests",
            "temporarily unavailable",
            "service unavailable",
            "bad gateway",
            "gateway timeout",
            "timed out",
            "timeout",
            "connection reset",
            "connection aborted",
            "remote protocol",
            "overloaded",
        )
    ):
        return True
    return False


def call_with_retry(
    fn,
    *,
    max_retries: int | None = None,
    base_delay: float | None = None,
    sleep_fn=None,
    cancel_event: threading.Event | None = None,
):
    retries = RETRY_MAX_ATTEMPTS if max_retries is None else max_retries
    delay_base = RETRY_BASE_DELAY if base_delay is None else base_delay
    sleeper = SLEEP_FN if sleep_fn is None else sleep_fn

    attempt = 0
    while True:
        if cancel_event is not None and cancel_event.is_set():
            raise CancelledError("Image generation cancelled due to sibling failure")
        try:
            return fn()
        except Exception as exc:
            if cancel_event is not None and cancel_event.is_set():
                raise CancelledError("Image generation cancelled due to sibling failure") from exc
            if is_gemini_402_exhausted(exc) or not is_transient_error(exc) or attempt >= retries:
                raise
            delay = delay_base * (2**attempt) * random.uniform(0.5, 1.5)
            attempt += 1
            if cancel_event is not None and sleep_fn is None and sleeper is time.sleep:
                if cancel_event.wait(timeout=delay):
                    raise CancelledError("Image generation cancelled due to sibling failure") from exc
            else:
                sleeper(delay)
                if cancel_event is not None and cancel_event.is_set():
                    raise CancelledError("Image generation cancelled due to sibling failure") from exc


def _is_valid_rgba_png(img_bytes: bytes) -> bool:
    if len(img_bytes) < 33 or not img_bytes.startswith(PNG_SIGNATURE):
        return False
    try:
        with Image.open(io.BytesIO(img_bytes)) as im:
            if im.format != "PNG" or im.mode != "RGBA":
                return False
            im.verify()
        return True
    except Exception:
        return False


def write_png_atomic(
    out_path: Path, img_bytes: bytes, *, ensure_rgba: bool = False, overwrite: bool = True
) -> Path:
    """Publish a verified PNG atomically.

    Skips redundant Pillow decode/re-encode when img_bytes is already a valid RGBA PNG.
    """
    out_path.parent.mkdir(parents=True, exist_ok=True)
    if _is_valid_rgba_png(img_bytes):
        final_bytes = img_bytes
    else:
        with Image.open(io.BytesIO(img_bytes)) as im:
            target = im.convert("RGBA") if (ensure_rgba or im.mode != "RGBA") else im
            buf = io.BytesIO()
            target.save(buf, format="PNG")
            final_bytes = buf.getvalue()

    if not final_bytes.startswith(PNG_SIGNATURE):
        raise RuntimeError(f"Output buffer for {out_path} failed PNG header verification")

    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="wb", prefix=f"{out_path.name}.tmp.", dir=out_path.parent, delete=False
        ) as fh:
            tmp_path = Path(fh.name)
            fh.write(final_bytes)
        if overwrite:
            os.replace(tmp_path, out_path)
        else:
            try:
                os.link(tmp_path, out_path)
            except FileExistsError:
                pass
    finally:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)
    return out_path


def _validate_reference_paths(job: dict) -> list[Path]:
    ref_paths: list[Path] = []
    seen: set[str] = set()
    for p in job.get("referenceImages", []):
        rp = Path(p)
        if not rp.exists():
            raise FileNotFoundError(f"Missing reference image: {rp}")
        resolved = str(rp.resolve())
        if resolved not in seen:
            seen.add(resolved)
            ref_paths.append(rp)

    for p in job.get("dynamicReferenceImages", []) or []:
        rp = Path(p)
        if not rp.is_file():
            raise FileNotFoundError(f"Missing dependency reference image: {rp}")
        resolved = str(rp.resolve())
        if resolved not in seen:
            seen.add(resolved)
            ref_paths.append(rp)

    return ref_paths


def run_openai_edit(
    openai_client,
    job: dict,
    openai_model: str = DEFAULT_OPENAI_IMAGE_MODEL,
    openai_background: str = "transparent",
    openai_quality: str = "high",
    overwrite: bool = False,
    ref_cache: ReferenceCache | None = None,
    cancel_event: threading.Event | None = None,
) -> Path:
    out_path = Path(job["rawOutputPath"])
    if out_path.exists() and not overwrite:
        return out_path

    cache = ref_cache or _DEFAULT_REF_CACHE
    out_path.parent.mkdir(parents=True, exist_ok=True)
    ref_paths = _validate_reference_paths(job)

    prompt = job["prompt"]
    if openai_background == "transparent":
        prompt = apply_transparent_background_prompt(prompt)

    aspect_ratio = job.get("aspectRatio", "1:1")
    validate_aspect_ratio(aspect_ratio, "openai", openai_model)
    size = OPENAI_SIZE_MAP[aspect_ratio]
    image_files = [
        (rp.name, cache.get_bytes(rp), reference_format(rp)[1])
        for rp in ref_paths[:16]
    ]

    kwargs = {
        "model": openai_model,
        "image": image_files,
        "prompt": prompt,
        "background": openai_background,
        "output_format": "png",
        "quality": openai_quality,
        "size": size,
    }
    if openai_model.startswith("gpt-image-1"):
        kwargs["input_fidelity"] = "high"

    resp = call_with_retry(
        lambda: openai_client.images.edit(**kwargs),
        cancel_event=cancel_event,
    )
    img_bytes = base64.b64decode(resp.data[0].b64_json)
    return write_png_atomic(out_path, img_bytes, ensure_rgba=True, overwrite=overwrite)


def run_job(
    client,
    job: dict,
    model: str,
    backend: str,
    overwrite: bool = False,
    ref_cache: ReferenceCache | None = None,
    cancel_event: threading.Event | None = None,
) -> Path:
    out_path = Path(job["rawOutputPath"])
    if out_path.exists() and not overwrite:
        return out_path

    cache = ref_cache or _DEFAULT_REF_CACHE
    out_path.parent.mkdir(parents=True, exist_ok=True)
    ref_paths = _validate_reference_paths(job)

    prompt = job["prompt"]
    aspect_ratio = job.get("aspectRatio", "1:1")
    chosen_backend = resolve_backend(model, backend)
    validate_aspect_ratio(aspect_ratio, chosen_backend, model)

    if chosen_backend == "interactions":
        input_items = [{"type": "text", "text": prompt}]
        for rp in ref_paths:
            mime_type = reference_format(rp)[1]
            input_items.append(
                {
                    "type": "image",
                    "data": cache.get_b64(rp),
                    "mime_type": mime_type,
                }
            )
        interaction = call_with_retry(
            lambda: client.interactions.create(
                model=model,
                input=input_items,
                api_version="v1beta",
                response_format={
                    "type": "image",
                    "image_size": "1K",
                    "aspect_ratio": aspect_ratio,
                },
            ),
            cancel_event=cancel_event,
        )
        img_bytes = extract_image_bytes_from_interaction(interaction)
    else:
        from google.genai import types

        pil_images = [cache.get_rgba_image(rp) for rp in ref_paths]
        response = call_with_retry(
            lambda: client.models.generate_content(
                model=model,
                contents=[prompt, *pil_images],
                config=types.GenerateContentConfig(
                    response_modalities=["IMAGE"],
                    image_config=types.ImageConfig(
                        aspect_ratio=aspect_ratio,
                        image_size="1K",
                    ),
                ),
            ),
            cancel_event=cancel_event,
        )
        img_bytes = extract_image_bytes_from_generate_content(response)

    return write_png_atomic(out_path, img_bytes, ensure_rgba=False, overwrite=overwrite)


def _normalize_job_deps(jobs: list[dict]) -> dict[str, set[str]]:
    job_ids = {j["jobId"] for j in jobs}
    deps: dict[str, set[str]] = {}
    for j in jobs:
        jid = j["jobId"]
        raw_deps = j.get("dependsOn") or []
        deps[jid] = {d for d in raw_deps if d in job_ids and d != jid}

    # Verify acyclic dependency graph (Kahn's algorithm)
    remaining = {jid: set(ds) for jid, ds in deps.items()}
    ready = [j["jobId"] for j in jobs if not remaining[j["jobId"]]]
    visited = 0
    while ready:
        cur = ready.pop(0)
        visited += 1
        for jid, ds in remaining.items():
            if cur in ds:
                ds.remove(cur)
                if not ds:
                    ready.append(jid)
    if visited != len(jobs):
        raise SystemExit("Error: cyclic dependsOn detected in manifest jobs")
    return deps


def _order_jobs_topologically(jobs: list[dict], deps: dict[str, set[str]]) -> list[dict]:
    """Preserve manifest order whenever dependencies allow."""
    pending = list(jobs)
    completed: set[str] = set()
    ordered: list[dict] = []
    while pending:
        progressed = False
        for i, job in enumerate(pending):
            if deps[job["jobId"]].issubset(completed):
                ordered.append(pending.pop(i))
                completed.add(job["jobId"])
                progressed = True
                break
        if not progressed:
            raise SystemExit("Error: unable to schedule manifest jobs due to unresolved dependsOn")
    return ordered


def prepare_jobs(
    jobs: list[dict], args, backend: str, openai_model: str, *, fallback: bool
) -> list[dict]:
    if not isinstance(jobs, list):
        raise ValueError("Manifest jobs must be an array")
    input_scope = PathScope(args.reference_root, args.reference_file)
    output_scope = PathScope([args.output_root])
    expected_outputs = {output_scope.resolve(p, "Approved output file", output=True) for p in args.output_file}
    prepared: list[dict] = []
    outputs_by_job: dict[str, Path] = {}
    used_outputs: set[Path] = set()

    for job in jobs:
        if not isinstance(job, dict) or not isinstance(job.get("jobId"), str) or not job["jobId"]:
            raise ValueError("Each manifest job must have a non-empty jobId")
        job_id = job["jobId"]
        if job_id in outputs_by_job:
            raise ValueError(f"Duplicate jobId: {job_id}")
        output = output_scope.resolve(job.get("rawOutputPath"), f"{job_id} raw output", output=True)
        if output.suffix.lower() != ".png":
            raise ValueError(f"{job_id} raw output must be a PNG: {output}")
        if expected_outputs and output not in expected_outputs:
            raise ValueError(f"{job_id} raw output is not an approved job target: {output}")
        if output in used_outputs:
            raise ValueError(f"Duplicate raw output target: {output}")
        if output.exists() and not output.is_file():
            raise ValueError(f"{job_id} raw output must be a regular file: {output}")
        for parent in output.parents:
            if parent.exists():
                if not parent.is_dir():
                    raise ValueError(f"{job_id} raw output parent must be a directory: {parent}")
                break
        used_outputs.add(output)
        outputs_by_job[job_id] = output

        ratio = job.get("aspectRatio", "1:1")
        validate_aspect_ratio(ratio, backend, openai_model if backend == "openai" else args.model)
        if fallback:
            validate_aspect_ratio(ratio, "openai", openai_model, fallback=True)

        for field in ("referenceImages", "dynamicReferenceImages", "dependsOn"):
            values = job.get(field, [])
            if not isinstance(values, list) or not all(isinstance(value, str) for value in values):
                raise ValueError(f"{job_id} {field} must be an array of strings")
        refs = [input_scope.resolve(p, f"{job_id} reference image") for p in job.get("referenceImages", [])]
        prepared.append({**job, "rawOutputPath": output, "referenceImages": refs})

    for job in prepared:
        job_id = job["jobId"]
        dep_outputs = {outputs_by_job[dep] for dep in job.get("dependsOn", []) if dep in outputs_by_job and dep != job_id}
        dynamic_refs = [
            output_scope.resolve(p, f"{job_id} dynamic reference image", output=True)
            for p in job.get("dynamicReferenceImages", [])
        ]
        for ref in dynamic_refs:
            if ref not in dep_outputs:
                raise ValueError(f"{job_id} dynamic reference must be a dependency's raw output: {ref}")
        job["dynamicReferenceImages"] = dynamic_refs
    return prepared


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Fart Fighters still-frame GenAI image runner")
    parser.add_argument("--manifest", required=True, help="Path to gen-manifest.json or repair-manifest.json")
    parser.add_argument("--reference-root", action="append", default=[], help="Approved image input directory, repeatable")
    parser.add_argument("--reference-file", action="append", default=[], help="Approved individual image input, repeatable")
    parser.add_argument("--output-root", required=True, help="Approved directory for generated PNGs")
    parser.add_argument("--output-file", action="append", default=[], help="Limit PNG output to these approved job targets")
    parser.add_argument("--owner-claim", action="append", default=[], help=argparse.SUPPRESS)
    parser.add_argument("--model", default=os.environ.get("FF_IMAGE_MODEL", DEFAULT_GEMINI_IMAGE_MODEL))
    parser.add_argument(
        "--backend",
        choices=["auto", "interactions", "generate_content", "openai"],
        default="auto",
    )
    parser.add_argument(
        "--openai-model",
        default=os.environ.get("FF_OPENAI_IMAGE_MODEL", DEFAULT_OPENAI_IMAGE_MODEL),
    )
    parser.add_argument(
        "--openai-background",
        choices=["transparent", "opaque", "auto"],
        default="transparent",
    )
    parser.add_argument(
        "--openai-quality",
        choices=["low", "medium", "high", "xhigh", "max", "auto"],
        default="high",
    )
    parser.add_argument("--no-openai-fallback", action="store_true")
    parser.add_argument("--overwrite", action="store_true")
    parser.add_argument("--concurrency", type=int, default=1, help="Max concurrent image generation requests (default: 1)")
    parser.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_HTTP_TIMEOUT_SECONDS,
        help=f"Per-request HTTP timeout in seconds (default: {DEFAULT_HTTP_TIMEOUT_SECONDS:g})",
    )
    args = parser.parse_args(argv)

    if args.concurrency < 1:
        raise SystemExit("Error: --concurrency must be >= 1")
    if args.timeout <= 0:
        raise SystemExit("Error: --timeout must be > 0")

    chosen_initial = resolve_backend(args.model, args.backend)
    manifest_path = Path(args.manifest)
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if manifest.get("noVideoGeneration") is not True:
        raise SystemExit("Error: manifest must declare noVideoGeneration=true")

    effective_openai_model = args.model if args.model.startswith("gpt-image") else args.openai_model
    openai_api_key = os.environ.get("OPENAI_API_KEY")
    fallback = (chosen_initial != "openai" and args.backend == "auto"
                and not args.no_openai_fallback and bool(openai_api_key))
    ref_cache = ReferenceCache()
    try:
        jobs = prepare_jobs(manifest.get("jobs", []), args, chosen_initial, effective_openai_model, fallback=fallback)
        deps = _normalize_job_deps(jobs)
        for job in jobs:
            for ref in job["referenceImages"]:
                ref_cache.get_bytes(ref)
    except (ValueError, OSError, RuntimeError, Image.DecompressionBombError) as exc:
        parser.error(str(exc))

    targets = [job["rawOutputPath"] for job in jobs]
    try:
        with image_output_ownership(args.output_root, manifest_path, targets, args.owner_claim):
            try:
                for job in jobs:
                    output = job["rawOutputPath"]
                    if output.exists() and not args.overwrite:
                        try:
                            ref_cache.get_bytes(output)
                        except (OSError, ValueError, Image.DecompressionBombError) as exc:
                            raise ValueError(f"Invalid cached PNG at {output}. Use --overwrite to regenerate it.") from exc
            except (ValueError, OSError, Image.DecompressionBombError) as exc:
                parser.error(str(exc))
            return execute_jobs(args, jobs, deps, chosen_initial, effective_openai_model, openai_api_key, fallback, ref_cache)
    except ImageOutputBusy as exc:
        parser.error(str(exc))


def execute_jobs(args, jobs, deps, chosen_initial, effective_openai_model, openai_api_key, fallback, ref_cache) -> int:
    if chosen_initial == "openai":
        gemini_api_key = None
        openai_api_key = load_openai_api_key()
    else:
        gemini_api_key = load_api_key()

    state_lock = threading.Lock()
    cancel_event = threading.Event()
    first_fatal_exc: BaseException | None = None
    gemini_client = None
    openai_client = None
    force_openai = chosen_initial == "openai"
    http_timeout_ms = max(1, int(args.timeout * 1000))

    def record_fatal(exc: BaseException) -> None:
        nonlocal first_fatal_exc
        if not isinstance(exc, CancelledError):
            with state_lock:
                if first_fatal_exc is None:
                    first_fatal_exc = exc
        cancel_event.set()

    def get_gemini_client():
        nonlocal gemini_client
        with state_lock:
            if gemini_client is None:
                from google import genai

                gemini_client = genai.Client(
                    api_key=gemini_api_key,
                    http_options={
                        "api_version": "v1beta",
                        "timeout": http_timeout_ms,
                    },
                )
            return gemini_client

    def get_openai_client():
        nonlocal openai_client
        with state_lock:
            if openai_client is None:
                from openai import OpenAI

                openai_client = OpenAI(
                    api_key=openai_api_key,
                    timeout=args.timeout,
                    max_retries=0,
                )
            return openai_client

    def execute_one(job: dict) -> tuple[str, Path]:
        nonlocal force_openai
        if cancel_event.is_set():
            raise CancelledError("Image generation cancelled due to sibling failure")

        out_path = Path(job["rawOutputPath"])
        if out_path.exists() and not args.overwrite:
            with state_lock:
                print(f"CACHED {job['jobId']} -> {out_path}", flush=True)
            return ("CACHED", out_path)

        with state_lock:
            use_openai = force_openai

        if use_openai:
            try:
                out_path = run_openai_edit(
                    get_openai_client(),
                    job,
                    openai_model=effective_openai_model,
                    openai_background=args.openai_background,
                    openai_quality=args.openai_quality,
                    overwrite=args.overwrite,
                    ref_cache=ref_cache,
                    cancel_event=cancel_event,
                )
            except Exception as exc:
                record_fatal(exc)
                raise
        else:
            try:
                out_path = run_job(
                    get_gemini_client(),
                    job,
                    args.model,
                    args.backend,
                    overwrite=args.overwrite,
                    ref_cache=ref_cache,
                    cancel_event=cancel_event,
                )
            except Exception as exc:
                can_fallback = (
                    not cancel_event.is_set()
                    and fallback
                    and is_gemini_402_exhausted(exc)
                )
                if not can_fallback:
                    record_fatal(exc)
                    raise
                with state_lock:
                    if not force_openai:
                        print(
                            f"FALLBACK gemini -> openai (402 RESOURCE_EXHAUSTED) starting at {job['jobId']}",
                            flush=True,
                        )
                        force_openai = True
                try:
                    out_path = run_openai_edit(
                        get_openai_client(),
                        job,
                        openai_model=effective_openai_model,
                        openai_background=args.openai_background,
                        openai_quality=args.openai_quality,
                        overwrite=args.overwrite,
                        ref_cache=ref_cache,
                        cancel_event=cancel_event,
                    )
                except Exception as oai_exc:
                    record_fatal(oai_exc)
                    raise

        with state_lock:
            print(f"GENERATED {job['jobId']} -> {out_path}", flush=True)
        return ("GENERATED", out_path)

    if args.concurrency == 1 or len(jobs) <= 1:
        for job in _order_jobs_topologically(jobs, deps):
            execute_one(job)
        return 0

    pending = list(jobs)
    completed: set[str] = set()
    in_flight: dict[concurrent.futures.Future, dict] = {}

    executor = concurrent.futures.ThreadPoolExecutor(max_workers=args.concurrency)
    try:
        while pending or in_flight:
            # Submit all ready jobs up to concurrency limit
            still_pending = []
            for job in pending:
                if len(in_flight) < args.concurrency and deps[job["jobId"]].issubset(completed):
                    fut = executor.submit(execute_one, job)
                    in_flight[fut] = job
                else:
                    still_pending.append(job)
            pending = still_pending

            if not in_flight:
                raise SystemExit("Error: deadlock scheduling manifest jobs")

            done, _ = concurrent.futures.wait(
                in_flight.keys(),
                return_when=concurrent.futures.FIRST_COMPLETED,
            )
            for fut in done:
                finished_job = in_flight.pop(fut)
                fut.result()
                completed.add(finished_job["jobId"])
    except BaseException as exc:
        cancel_event.set()
        for fut in in_flight:
            fut.cancel()
        executor.shutdown(wait=True, cancel_futures=True)
        if isinstance(exc, CancelledError) and first_fatal_exc is not None:
            raise first_fatal_exc
        raise
    else:
        executor.shutdown(wait=True)

    return 0


if __name__ == "__main__":
    sys.exit(main())
