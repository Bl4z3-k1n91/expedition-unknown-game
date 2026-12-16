"""Validate the deliberately small Round 3 submission archive contract."""

from __future__ import annotations

import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import stat
import sys
from typing import Any
from zipfile import BadZipFile, ZIP_DEFLATED, ZipFile


MAX_ARCHIVE_BYTES = 64 * 1024
MAX_FILE_BYTES = {"judge.py": 48 * 1024, "config.yaml": 4 * 1024}
REQUIRED_FILES = frozenset(MAX_FILE_BYTES)
CONFIG_LIMITS = {"max_claims_per_answer": (int, 1, 8), "minimum_evidence_overlap": (int, 1, 5)}


class SubmissionError(ValueError):
    """Raised for a participant archive outside the Round 3 submission contract."""


def parse_config(data: bytes) -> dict[str, int]:
    if len(data) > MAX_FILE_BYTES["config.yaml"]:
        raise SubmissionError("config.yaml exceeds the size limit")
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError as error:
        raise SubmissionError("config.yaml must be UTF-8") from error
    config: dict[str, int] = {}
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        match = re.fullmatch(r"([a-z_]+):\s*([0-9]+)\s*", stripped)
        if not match:
            raise SubmissionError("config.yaml must use simple integer key/value entries")
        key, value = match.groups()
        if key in config:
            raise SubmissionError("config.yaml contains a duplicate key")
        config[key] = int(value)
    if set(config) != set(CONFIG_LIMITS):
        raise SubmissionError("config.yaml keys do not match the Round 3 schema")
    for key, (_, minimum, maximum) in CONFIG_LIMITS.items():
        if not minimum <= config[key] <= maximum:
            raise SubmissionError(f"config.yaml value for {key} is outside the allowed range")
    return config


def inspect_archive(archive: Path) -> dict[str, Any]:
    archive = Path(archive)
    try:
        archive_bytes = archive.stat().st_size
    except OSError as error:
        raise SubmissionError("submission archive is unavailable") from error
    if not 0 < archive_bytes <= MAX_ARCHIVE_BYTES:
        raise SubmissionError("submission archive exceeds the 64 KiB limit")
    try:
        with ZipFile(archive) as source:
            infos = [entry for entry in source.infolist() if not entry.is_dir()]
            names = [entry.filename for entry in infos]
            if len(infos) != 2 or set(names) != REQUIRED_FILES or len(set(names)) != len(names):
                raise SubmissionError("submission must contain exactly root judge.py and config.yaml files")
            contents: dict[str, bytes] = {}
            for entry in infos:
                if "/" in entry.filename or "\\" in entry.filename or entry.filename.startswith("."):
                    raise SubmissionError("submission files must be at the archive root")
                if entry.flag_bits & 0x1:
                    raise SubmissionError("encrypted archives are not accepted")
                if entry.compress_type not in {0, ZIP_DEFLATED}:
                    raise SubmissionError("unsupported ZIP compression method")
                mode = entry.external_attr >> 16
                if stat.S_ISLNK(mode):
                    raise SubmissionError("symbolic links are not accepted")
                if entry.file_size <= 0 or entry.file_size > MAX_FILE_BYTES[entry.filename]:
                    raise SubmissionError(f"{entry.filename} is outside the allowed size limit")
                if entry.compress_size == 0 and entry.file_size > 0 and entry.compress_type == ZIP_DEFLATED:
                    raise SubmissionError("submission contains an invalid compressed entry")
                if entry.compress_size and entry.file_size / entry.compress_size > 25:
                    raise SubmissionError("submission compression ratio is too high")
                contents[entry.filename] = source.read(entry)
            if source.testzip() is not None:
                raise SubmissionError("submission archive contains corrupt content")
    except BadZipFile as error:
        raise SubmissionError("submission is not a valid ZIP archive") from error
    if b"\x00" in contents["judge.py"]:
        raise SubmissionError("judge.py must be text source")
    try:
        contents["judge.py"].decode("utf-8")
    except UnicodeDecodeError as error:
        raise SubmissionError("judge.py must be UTF-8 text") from error
    config = parse_config(contents["config.yaml"])
    return {"sha256": sha256(archive.read_bytes()).hexdigest(), "bytes": archive_bytes, "config": config}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    print(json.dumps(inspect_archive(args.archive), sort_keys=True, separators=(",", ":")))


if __name__ == "__main__":
    try:
        main()
    except SubmissionError as error:
        print(f"ragtron-r3-submission: {error}", file=sys.stderr)
        raise SystemExit(2) from error
