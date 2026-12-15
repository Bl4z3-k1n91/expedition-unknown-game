"""Real execution of the two-file workflow, using only the server-stored manifest."""
import io
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
import warnings
import zipfile

ROOT = Path(__file__).resolve().parents[1]


class NotebookGeneratorIntegrationTests(unittest.TestCase):
    def test_issue_execute_validate_and_reject_tampering(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            sample = root / "sample"
            environment = {**os.environ, "COMPETITION_DB_PATH": str(root / "issuance.sqlite"),
                           "COMPETITION_SIGNING_SECRET": "isolated-notebook-integration-test"}

            def verify(expected=0, directory=None):
                result = subprocess.run(["node", "scripts/verify-notebook-sample.mjs", str(directory or sample)],
                                        cwd=ROOT, env=environment, capture_output=True, text=True)
                self.assertEqual(result.returncode, expected, result.stdout + result.stderr)
                return result

            created = subprocess.run(["node", "scripts/generate-notebook-sample.mjs", str(sample)],
                                     cwd=ROOT, env=environment, capture_output=True, text=True)
            self.assertEqual(created.returncode, 0, created.stderr)
            original = json.loads((sample / "submission.ipynb").read_text(encoding="utf-8"))
            details = json.loads((sample / "manifest-details.json").read_text())
            self.assertEqual(details["templateVersion"], "1.2.0")
            self.assertFalse((sample / "manifest.json").exists())
            self.assertFalse((sample / "package_submission.py").exists())
            # No notebook file exists in the runtime while cells run, as on Kaggle.
            # The execution utility reads it first; use its isolation option to hide the file.
            executed = subprocess.run([sys.executable, "scripts/execute-notebook-sample.py", str(sample), "--hide-input"],
                                      cwd=ROOT, env=environment, capture_output=True, text=True, timeout=180)
            self.assertEqual(executed.returncode, 0, executed.stdout + executed.stderr)
            report = json.loads(verify().stdout)
            self.assertEqual(report["manifestSource"], "stored")
            self.assertEqual(len(report["artifacts"]), 5)
            expected_results = {"predictions.csv", "training_metrics.json", "search_results.csv", "artifact_checksums.json"}
            archive_path = sample / "results.zip"
            original_zip = archive_path.read_bytes()
            with zipfile.ZipFile(io.BytesIO(original_zip)) as archive:
                self.assertEqual(set(archive.namelist()), expected_results)
                result_files = {name: archive.read(name) for name in archive.namelist()}
            for name, content in result_files.items():
                self.assertEqual(content, (sample / name).read_bytes())
            # Two uploaded files alone are sufficient. Test context represents server session state.
            uploaded = root / "uploaded"
            uploaded.mkdir()
            for name in ["submission.ipynb", "results.zip", "sample-context.json"]:
                shutil.copyfile(sample / name, uploaded / name)
            verify(directory=uploaded)
            metrics = json.loads(result_files["training_metrics.json"])
            self.assertEqual((metrics["trainingRows"], metrics["testRows"], metrics["model"]), (4, 2, "random_forest"))

            def zip_members(entries):
                buffer = io.BytesIO()
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore", UserWarning)
                    with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as archive:
                        for name, content in entries:
                            archive.writestr(name, content)
                return buffer.getvalue()

            for changed in [
                [(name, data) for name, data in result_files.items() if name != "predictions.csv"],
                [("../" + name if name == "predictions.csv" else name, data) for name, data in result_files.items()],
                [("manifest.json" if name == "predictions.csv" else name, data) for name, data in result_files.items()],
                [("training_metrics.json" if name == "predictions.csv" else name, data) for name, data in result_files.items()],
                [(name, b'id,label\n1,changed\n' if name == "predictions.csv" else data) for name, data in result_files.items()],
                [(name, b'{"files":[]}' if name == "artifact_checksums.json" else data) for name, data in result_files.items()],
            ]:
                archive_path.write_bytes(zip_members(changed))
                verify(1)
            for field, value in [(8, 99), (6, 1)]:  # unsupported compression / encryption in local header
                corrupted = bytearray(original_zip)
                struct.pack_into('<H', corrupted, field, value)
                archive_path.write_bytes(corrupted)
                verify(1)
            corrupted = bytearray(original_zip)
            central = corrupted.index(b'PK\x01\x02')
            struct.pack_into('<I', corrupted, central + 24, 0x7fffffff)  # oversized declared inflation
            archive_path.write_bytes(corrupted)
            verify(1)
            for offset, value in [(central + 38, 0o120777 << 16), (central + 16, 0)]:
                corrupted = bytearray(original_zip)
                struct.pack_into('<I', corrupted, offset, value)  # symlink attributes / invalid CRC
                archive_path.write_bytes(corrupted)
                verify(1)
            archive_path.write_bytes(original_zip[:-4])
            verify(1)
            archive_path.write_bytes(original_zip)

            notebook_path = sample / "submission.ipynb"
            completed = json.loads(notebook_path.read_text(encoding="utf-8"))
            self.assertEqual([cell["id"] for cell in completed["cells"]], [cell["id"] for cell in original["cells"]])
            next(cell for cell in completed["cells"] if cell["id"] == "participant-notes")["source"] = ["Notes may change."]
            notebook_path.write_text(json.dumps(completed), encoding="utf-8")
            verify()
            protected = next(cell for cell in completed["cells"] if cell["id"] == "training")
            protected["source"].append("\nCONFIG['trees'] = 999\n")
            notebook_path.write_text(json.dumps(completed), encoding="utf-8")
            self.assertIn("Protected cell changed", verify(1).stderr)
            notebook_path.write_text(json.dumps(original), encoding="utf-8")
            self.assertIn("Executed notebook", verify(1).stderr)
            # Unknown/other-team contexts cannot select a stored manifest by ID alone.
            notebook_path.write_text(json.dumps(completed), encoding="utf-8")
            context_file = sample / "sample-context.json"
            context = json.loads(context_file.read_text())
            context["teamId"] = "someone-else"
            context_file.write_text(json.dumps(context))
            self.assertIn("not issued", verify(1).stderr)


if __name__ == "__main__":
    unittest.main()
