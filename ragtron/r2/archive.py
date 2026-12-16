"""Validate and extract Round 2 submission archives without executing them."""

from __future__ import annotations

import argparse
from hashlib import sha256
import json
from pathlib import Path, PurePosixPath
import shutil
import stat
import sys
from typing import Any
from zipfile import BadZipFile, ZipFile


MAX_ARCHIVE_BYTES = 1 * 1024 * 1024
MAX_EXPANDED_BYTES = 2 * 1024 * 1024
MAX_FILES = 25
ALLOWED_SUFFIXES = {".py", ".json", ".yaml", ".yml", ".txt"}
MANIFEST_NAME = "kit-manifest.json"


class ArchiveError(ValueError):
    """Raised when a participant archive is outside the Round 2 contract."""


def _safe_name(name: str) -> PurePosixPath:
    path = PurePosixPath(name)
    if not name or "\\" in name or path.is_absolute() or ".." in path.parts or path == PurePosixPath("."):
        raise ArchiveError("archive contains an unsafe path")
    return path


def _allowed_file(path: PurePosixPath) -> bool:
    if path.as_posix() == MANIFEST_NAME:
        return True
    return len(path.parts) >= 2 and path.parts[0] == "pipeline" and path.suffix.lower() in ALLOWED_SUFFIXES


def inspect_archive(archive: Path) -> dict[str, Any]:
    """Return safe archive metadata after enforcing the Round 2 ZIP contract."""
    archive = Path(archive)
    try:
        archive_size = archive.stat().st_size
    except OSError as error:
        raise ArchiveError("archive is unavailable") from error
    if not 0 < archive_size <= MAX_ARCHIVE_BYTES:
        raise ArchiveError("archive exceeds the 1 MiB compressed limit")

    try:
        with ZipFile(archive) as zip_file:
            infos = [info for info in zip_file.infolist() if not info.is_dir()]
            if len(infos) == 0 or len(infos) > MAX_FILES:
                raise ArchiveError("archive has an invalid file count")
            seen: set[str] = set()
            total_size = 0
            manifest: dict[str, Any] | None = None
            files: list[dict[str, Any]] = []
            for info in infos:
                path = _safe_name(info.filename)
                name = path.as_posix()
                if name in seen:
                    raise ArchiveError("archive contains duplicate paths")
                seen.add(name)
                mode = info.external_attr >> 16
                if stat.S_ISLNK(mode):
                    raise ArchiveError("archive contains a symbolic link")
                if info.flag_bits & 0x1:
                    raise ArchiveError("encrypted archives are not accepted")
                if not _allowed_file(path):
                    raise ArchiveError("archive contains a file outside the allowed layout")
                total_size += info.file_size
                if total_size > MAX_EXPANDED_BYTES:
                    raise ArchiveError("archive exceeds the 2 MiB expanded limit")
                if info.compress_size == 0 and info.file_size > 0:
                    raise ArchiveError("archive contains an invalid compressed entry")
                if info.compress_size and info.file_size / info.compress_size > 100:
                    raise ArchiveError("archive compression ratio is too high")
                if name == MANIFEST_NAME:
                    try:
                        manifest = json.loads(zip_file.read(info).decode("utf-8"))
                    except (UnicodeDecodeError, json.JSONDecodeError) as error:
                        raise ArchiveError("kit manifest is not valid UTF-8 JSON") from error
                files.append({"name": name, "bytes": info.file_size})
            if manifest is None or not isinstance(manifest, dict):
                raise ArchiveError("archive must include a JSON kit manifest")
            if not any(item["name"].startswith("pipeline/") for item in files):
                raise ArchiveError("archive must include at least one pipeline source file")
            if zip_file.testzip() is not None:
                raise ArchiveError("archive contains corrupt content")
    except BadZipFile as error:
        raise ArchiveError("submitted file is not a valid ZIP archive") from error

    digest = sha256(archive.read_bytes()).hexdigest()
    return {"sha256": digest, "bytes": archive_size, "expandedBytes": total_size, "files": files, "manifest": manifest}


def extract_archive(archive: Path, destination: Path) -> dict[str, Any]:
    """Validate then manually extract a ZIP into an empty private directory."""
    details = inspect_archive(archive)
    destination = Path(destination)
    if destination.exists() and any(destination.iterdir()):
        raise ArchiveError("extraction destination must be empty")
    destination.mkdir(parents=True, exist_ok=True)
    try:
        with ZipFile(archive) as zip_file:
            for item in details["files"]:
                target = destination.joinpath(*PurePosixPath(item["name"]).parts)
                target.parent.mkdir(parents=True, exist_ok=True)
                with zip_file.open(item["name"]) as source, target.open("xb") as output:
                    shutil.copyfileobj(source, output, length=64 * 1024)
    except Exception:
        shutil.rmtree(destination, ignore_errors=True)
        raise
    return details


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--extract", type=Path, help="optional empty output directory")
    args = parser.parse_args()
    details = extract_archive(args.archive, args.extract) if args.extract else inspect_archive(args.archive)
    print(json.dumps(details, sort_keys=True, separators=(",", ":")))


if __name__ == "__main__":
    try:
        main()
    except ArchiveError as error:
        print(f"ragtron-r2-archive: {error}", file=sys.stderr)
        raise SystemExit(2) from error
