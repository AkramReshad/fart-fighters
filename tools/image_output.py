"""Join or acquire the output claims shared with image-output.js."""

import os
import re
import subprocess
import tempfile
from contextlib import contextmanager
from pathlib import Path


CLAIM = re.compile(r"\.image-output-([1-9]\d*)-[a-zA-Z0-9_]+")


class ImageOutputBusy(ValueError):
    pass


def _pid_alive(pid: int) -> bool:
    if os.name == "nt":
        # Python's Windows os.kill(pid, 0) sends a console event. Node uses a liveness probe.
        probe = (
            "try { process.kill(Number(process.argv[1]), 0); } "
            "catch (err) { if (err.code === 'ESRCH') process.exitCode = 3; "
            "else if (err.code !== 'EPERM') throw err; }"
        )
        result = subprocess.run(["node", "-e", probe, str(pid)], check=False)
        if result.returncode not in (0, 3):
            raise ImageOutputBusy(f"Could not check image output owner PID {pid}")
        return result.returncode == 0
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        pass
    return True


@contextmanager
def image_output_ownership(output_root: str, manifest_path: Path, targets: list[Path], owner_claims: list[str]):
    root = Path(output_root).resolve()
    target_dirs = {target.parent for target in targets}
    owners = [Path(claim) for claim in owner_claims]
    owner_directories = {owner.parent for owner in owners}
    if owners:
        wrapper_pid = os.environ.get("FF_IMAGE_OWNER_PID")
        manifest_dir = manifest_path.resolve().parent
        expected = target_dirs | {root}
        if manifest_dir.is_relative_to(root):
            expected.add(manifest_dir)
        if (not wrapper_pid or len(owners) != len(owner_directories)
                or owner_directories != expected
                or any(not owner.parent.is_relative_to(root)
                       or owner.parent.resolve() != owner.parent
                       or (match := CLAIM.fullmatch(owner.name)) is None
                       or match[1] != wrapper_pid for owner in owners)):
            raise ImageOutputBusy("Invalid parent image output claim")

    claims = []
    try:
        for directory in sorted(target_dirs | owner_directories):
            directory.mkdir(parents=True, exist_ok=True)
            claim = Path(tempfile.mkdtemp(prefix=f".image-output-{os.getpid()}-", dir=directory))
            claims.append(claim)
            for entry in directory.iterdir():
                match = CLAIM.fullmatch(entry.name)
                if entry == claim or entry in owners or not match or entry.is_symlink() or not entry.is_dir():
                    continue
                pid = int(match[1])
                if _pid_alive(pid):
                    raise ImageOutputBusy(f"Image output directory is busy at {directory} (PID {pid}).")
                try:
                    entry.rmdir()
                except FileNotFoundError:
                    pass
        # A replacement writer either sees our worker claim or removes the exact stale
        # parent claim before we verify it. An already running worker retains ownership.
        for owner in owners:
            if owner.is_symlink() or not owner.is_dir() or not _pid_alive(int(CLAIM.fullmatch(owner.name)[1])):
                raise ImageOutputBusy(f"Parent image output claim expired: {owner}")
        yield
    finally:
        for claim in reversed(claims):
            claim.rmdir()
