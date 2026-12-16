from __future__ import annotations

from pathlib import Path
import json
import subprocess
import sys
import tempfile
import unittest
from zipfile import ZipFile

from ragtron.r2.mutations import BUG_IDS
from ragtron.r2.starter import build_starter, build_starter_zip, verify_manifest


SECRET = b"round-two-organizer-secret-material"


class RoundTwoStarterTests(unittest.TestCase):
    def test_starter_has_only_expected_files_and_a_verifiable_manifest(self):
        with tempfile.TemporaryDirectory() as directory:
            starter = Path(directory) / "r2"
            manifest = build_starter(starter, room_pin="123456", team_name="alpha", secret=SECRET)
            files = {path.relative_to(starter).as_posix() for path in starter.rglob("*") if path.is_file()}
            self.assertEqual(files, {
                "README.md", "CHEATSHEET.md", "pipeline/retriever.py", "kit-manifest.json",
                "run_public_tests.py", "public_tests/test_pipeline.py",
            })
            self.assertEqual(manifest["bugIds"], list(BUG_IDS))
            self.assertTrue(verify_manifest(manifest, SECRET))
            self.assertFalse(verify_manifest({**manifest, "team": "beta"}, SECRET))
            self.assertEqual(json.loads((starter / "kit-manifest.json").read_text(encoding="utf-8")), manifest)

    def test_variants_are_team_specific_but_repeatable(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            alpha = build_starter(root / "alpha", room_pin="123456", team_name="alpha", secret=SECRET)
            alpha_repeat = build_starter(root / "alpha-repeat", room_pin="123456", team_name="alpha", secret=SECRET)
            beta = build_starter(root / "beta", room_pin="123456", team_name="beta", secret=SECRET)
            self.assertEqual(alpha["variantId"], alpha_repeat["variantId"])
            self.assertNotEqual(alpha["variantId"], beta["variantId"])
            self.assertEqual(
                (root / "alpha" / "pipeline" / "retriever.py").read_text(encoding="utf-8"),
                (root / "alpha-repeat" / "pipeline" / "retriever.py").read_text(encoding="utf-8"),
            )

    def test_starter_zip_has_a_flat_safe_layout(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            starter = root / "r2"
            archive = root / "r2.zip"
            build_starter(starter, room_pin="123456", team_name="alpha", secret=SECRET)
            build_starter_zip(starter, archive)
            with ZipFile(archive) as zip_file:
                names = set(zip_file.namelist())
            self.assertEqual(names, {
                "README.md", "CHEATSHEET.md", "pipeline/retriever.py", "kit-manifest.json",
                "run_public_tests.py", "public_tests/test_pipeline.py",
            })
            self.assertFalse(any(name.startswith("/") or ".." in Path(name).parts for name in names))

    def test_public_runner_fails_before_repairs_and_passes_with_reference_source(self):
        with tempfile.TemporaryDirectory() as directory:
            starter = Path(directory) / "r2"
            build_starter(starter, room_pin="123456", team_name="alpha", secret=SECRET)
            broken = subprocess.run([sys.executable, "run_public_tests.py"], cwd=starter, capture_output=True, text=True)
            self.assertNotEqual(broken.returncode, 0)
            reference = Path(__file__).resolve().parents[1] / "ragtron" / "r2" / "reference_pipeline.py"
            (starter / "pipeline" / "retriever.py").write_text(reference.read_text(encoding="utf-8"), encoding="utf-8")
            repaired = subprocess.run([sys.executable, "run_public_tests.py"], cwd=starter, capture_output=True, text=True)
            self.assertEqual(repaired.returncode, 0, repaired.stdout + repaired.stderr)


if __name__ == "__main__":
    unittest.main()
