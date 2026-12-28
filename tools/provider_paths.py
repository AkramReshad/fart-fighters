"""Filesystem boundaries shared by the provider CLIs."""

from pathlib import Path


def _absolute_path(value: str | Path, label: str) -> Path:
    if not isinstance(value, (str, Path)) or not str(value).strip() or "\0" in str(value):
        raise ValueError(f"{label} must be a non-empty filesystem path")
    path = Path(value).absolute()
    if ".." in path.parts:
        raise ValueError(f"{label} contains path traversal: {path}")
    return path


class PathScope:
    """Authorize manifest paths using directories or exact files supplied by the caller."""

    def __init__(self, roots=(), files=()):
        root_paths = [_absolute_path(root, "Approved root") for root in roots]
        file_paths = [_absolute_path(file, "Approved file") for file in files]
        self.roots = [(path, path.resolve()) for path in root_paths]
        self.files = {path: path.resolve() for path in file_paths}

    def resolve(self, value, label: str, *, output: bool = False) -> Path:
        path = _absolute_path(value, label)
        target = path.resolve()
        for root, resolved_root in self.roots:
            if path != root and path.is_relative_to(root) and target.is_relative_to(resolved_root):
                if output and target != resolved_root / path.relative_to(root):
                    raise ValueError(f"{label} must not traverse a symlink: {path}")
                return target
        if not output and self.files.get(path) == target:
            return target
        raise ValueError(f"{label} is outside the approved paths: {path}")
