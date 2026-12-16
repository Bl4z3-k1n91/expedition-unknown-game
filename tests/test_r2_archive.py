from __future__ import annotations

import json
from pathlib import Path
import tempfile
import unittest
import warnings
from zipfile import ZIP_DEFLATED, ZipFile

from ragtron.r2.archive import ArchiveError, extract_archive, inspect_archive


MANIFEST = {"room": "123456", "team": "alpha", "variantId": "a" * 24, "signature": "b" * 64}


def write_archive(path: Path, files: dict[str, str]) -> None:
    with ZipFile(path, "w", compression=ZIP_DEFLATED) as archive:
        for name, value in files.items():
            archive.writestr(name, value)


class RoundTwoArchiveTests(unittest.TestCase):
    def test_valid_archive_is_inspected_and_extracted_without_zip_slip(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            archive = root / "submission.zip"
            write_archive(archive, {
                "kit-manifest.json": json.dumps(MANIFEST),
                "pipeline/retriever.py": "print('safe')\n",
            })
            details = inspect_archive(archive)
            self.assertEqual(details["manifest"], MANIFEST)
            self.assertEqual({entry["name"] for entry in details["files"]}, {"kit-manifest.json", "pipeline/retriever.py"})
            extract_archive(archive, root / "output")
            self.assertEqual((root / "output" / "pipeline" / "retriever.py").read_text(encoding="utf-8"), "print('safe')\n")

    def test_unsafe_paths_and_unapproved_files_are_rejected(self):
        cases = {
            "zip-slip": {"kit-manifest.json": json.dumps(MANIFEST), "pipeline/../../escape.py": "x"},
            "binary": {"kit-manifest.json": json.dumps(MANIFEST), "pipeline/run.exe": "x"},
            "outside": {"kit-manifest.json": json.dumps(MANIFEST), "secret.txt": "x"},
        }
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name, files in cases.items():
                archive = root / f"{name}.zip"
                write_archive(archive, files)
                with self.subTest(name=name), self.assertRaises(ArchiveError):
                    inspect_archive(archive)

    def test_duplicate_paths_and_missing_manifest_are_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            duplicate = root / "duplicate.zip"
            with warnings.catch_warnings():
                warnings.simplefilter("ignore", UserWarning)
                with ZipFile(duplicate, "w", compression=ZIP_DEFLATED) as archive:
                    archive.writestr("kit-manifest.json", json.dumps(MANIFEST))
                    archive.writestr("pipeline/retriever.py", "first")
                    archive.writestr("pipeline/retriever.py", "second")
            with self.assertRaises(ArchiveError):
                inspect_archive(duplicate)
            missing = root / "missing.zip"
            write_archive(missing, {"pipeline/retriever.py": "x"})
            with self.assertRaises(ArchiveError):
                inspect_archive(missing)


if __name__ == "__main__":
    unittest.main()
