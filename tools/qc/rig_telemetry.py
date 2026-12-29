"""Factory verification of rendered measurements for authored fighter rigs."""

from __future__ import annotations

import hashlib
import json
import math
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path


def is_digest(value: object) -> bool:
    return isinstance(value, str) and re.fullmatch(r"[a-f0-9]{64}", value) is not None


@dataclass(frozen=True)
class VerifiedRigClip:
    report_digest: str
    evidence: dict[str, str]
    head_scale: tuple[float, ...]
    hip_y: tuple[float, ...]

    def proof(self) -> dict:
        return {
            "rigMeasurementsSha256": self.report_digest,
            "rigMeasurements": {
                **self.evidence,
                "headSamples": len(self.head_scale),
                "hipSamples": len(self.hip_y),
            },
        }


@dataclass(frozen=True)
class VerifiedRigReport:
    fighter: str
    digest: str
    moves: dict

    def clip(self, move: str, evidence: dict, sidecar: dict) -> VerifiedRigClip:
        sample = self.moves.get(move)
        if (
            sidecar.get("fighter") != self.fighter or sidecar.get("move") != move
            or sidecar.get("captureMode") != "built"
            or not isinstance(sample, dict)
            or not is_digest(sample.get("atlasGeneration")) or sample["atlasGeneration"] != sidecar.get("atlasGeneration")
            or not all(is_digest(evidence.get(key)) and sample.get(key) == evidence[key]
                       for key in ("videoSha256", "sidecarSha256"))
        ):
            raise RuntimeError(f"Verified rig measurements do not match the current built {move} capture")

        ticks = sample.get("ticks")
        sidecar_ticks = sidecar.get("ticks")
        if (not isinstance(ticks, list) or not isinstance(sidecar_ticks, list)
                or len(ticks) < 3 or len(sidecar_ticks) != len(ticks)):
            raise RuntimeError(f"Verified rig measurements are missing ticks for {move}")

        def finite_in_range(value: object, minimum: float, maximum: float) -> bool:
            return type(value) in (int, float) and math.isfinite(value) and minimum <= value < maximum

        for tick, (entry, captured) in enumerate(zip(ticks, sidecar_ticks)):
            if (
                not isinstance(entry, dict) or not isinstance(captured, dict)
                or type(entry.get("tick")) is not int or entry["tick"] != tick
                or type(captured.get("tick")) is not int or captured["tick"] != tick
                or not finite_in_range(entry.get("headScale"), 1, math.hypot(640, 720))
                or not finite_in_range(entry.get("hipY"), 0, 720)
            ):
                raise RuntimeError(f"Invalid verified rig measurement at {move} tick {tick}")

        return VerifiedRigClip(
            self.digest, dict(evidence),
            tuple(entry["headScale"] for entry in ticks), tuple(entry["hipY"] for entry in ticks),
        )


def verify_rendered_rig(repo_root: Path, game_root: Path, capture_dir: Path, fighter: str,
                        moves: list[str]) -> VerifiedRigReport:
    verifier = repo_root / "tools/factory/rendered-anatomy.js"
    command = ["node", str(verifier), str(game_root.resolve()), str(capture_dir.resolve()), fighter, ",".join(moves)]
    result = subprocess.run(command, capture_output=True, check=False, timeout=300)
    if result.returncode != 0:
        diagnostic = result.stderr.decode("utf-8", errors="replace").strip()
        raise RuntimeError(f"Rendered rig verification failed: {diagnostic or result.returncode}")

    report = json.loads(result.stdout)
    if (
        not isinstance(report, dict) or type(report.get("schemaVersion")) is not int or report["schemaVersion"] != 1
        or report.get("fighter") != fighter or not is_digest(report.get("rigSha256")) or "diagnosticOnly" in report
        or not isinstance(report.get("moves"), dict)
        or set(report["moves"]) != set(moves)
    ):
        raise RuntimeError("Rendered rig verifier returned mismatched fighter or move coverage")
    return VerifiedRigReport(fighter, hashlib.sha256(result.stdout).hexdigest(), report["moves"])
