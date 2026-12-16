import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

from ragtron.r3.starter import STARTER_FILES, prepare


class RoundThreeStarterTests(unittest.TestCase):
    def test_fixture_starter_is_offline_and_hidden_labels_stay_outside_the_zip(self):
        with TemporaryDirectory() as directory:
            output = Path(directory) / "r3"
            prepare(output)
            manifest = json.loads((output / "manifest.json").read_text())
            self.assertEqual(manifest["practiceCases"], 25)
            self.assertEqual(manifest["hiddenCases"], 150)
            with ZipFile(output / "starter.zip") as archive:
                self.assertEqual(set(archive.namelist()), set(STARTER_FILES))
                self.assertNotIn("hidden.jsonl", archive.namelist())
                public = [json.loads(line) for line in archive.read("practice.jsonl").decode().splitlines()]
                self.assertEqual(len(public), 25)
                self.assertTrue(all(len(case["claims"]) == 4 for case in public))
            private = [json.loads(line) for line in (output / "hidden.jsonl").read_text().splitlines()]
            self.assertEqual(len(private), 150)
            self.assertNotIn("hidden", (output / "starter.zip").read_bytes().decode("latin1", errors="ignore"))

    def test_prepare_is_idempotent(self):
        with TemporaryDirectory() as directory:
            output = Path(directory) / "r3"
            prepare(output)
            original = (output / "hidden.jsonl").read_bytes()
            prepare(output)
            self.assertEqual((output / "hidden.jsonl").read_bytes(), original)
