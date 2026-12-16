import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from ragtron.r3.submission import SubmissionError, inspect_archive


CONFIG = b"max_claims_per_answer: 8\nminimum_evidence_overlap: 2\n"


def make_archive(path: Path, entries: dict[str, bytes], *, compression=ZIP_DEFLATED):
    with ZipFile(path, "w", compression=compression) as archive:
        for name, content in entries.items():
            archive.writestr(name, content)


class RoundThreeSubmissionTests(unittest.TestCase):
    def test_accepts_exact_root_submission_and_normalizes_config(self):
        with TemporaryDirectory() as directory:
            archive = Path(directory) / "submission.zip"
            make_archive(archive, {"judge.py": b"def judge(*args): return []\n", "config.yaml": CONFIG})
            inspected = inspect_archive(archive)
            self.assertEqual(inspected["config"], {"max_claims_per_answer": 8, "minimum_evidence_overlap": 2})
            self.assertEqual(len(inspected["sha256"]), 64)

    def test_rejects_extra_nested_and_missing_files(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            for name, entries in {
                "extra": {"judge.py": b"x", "config.yaml": CONFIG, "notes.txt": b"no"},
                "nested": {"pipeline/judge.py": b"x", "config.yaml": CONFIG},
                "missing": {"judge.py": b"x"},
            }.items():
                archive = root / f"{name}.zip"; make_archive(archive, entries)
                with self.assertRaises(SubmissionError): inspect_archive(archive)

    def test_rejects_invalid_config_and_non_text_source(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            for name, judge, config in [
                ("unknown", b"x", b"threshold: 2\n"),
                ("out-of-range", b"x", b"max_claims_per_answer: 9\nminimum_evidence_overlap: 2\n"),
                ("binary", b"\x00python", CONFIG),
            ]:
                archive = root / f"{name}.zip"; make_archive(archive, {"judge.py": judge, "config.yaml": config})
                with self.assertRaises(SubmissionError): inspect_archive(archive)

    def test_rejects_symlinks_and_oversized_source(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            symlink = root / "symlink.zip"
            with ZipFile(symlink, "w") as archive:
                info = ZipInfo("judge.py"); info.external_attr = 0o120777 << 16
                archive.writestr(info, "target")
                archive.writestr("config.yaml", CONFIG)
            with self.assertRaises(SubmissionError): inspect_archive(symlink)
            oversized = root / "oversized.zip"
            make_archive(oversized, {"judge.py": b"#" * (48 * 1024 + 1), "config.yaml": CONFIG})
            with self.assertRaises(SubmissionError): inspect_archive(oversized)
