"""Custom end-to-end test of issuance, real notebook execution and the handoff."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]


class NotebookGeneratorIntegrationTests(unittest.TestCase):
    def test_issue_execute_validate_and_reject_tampering(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            sample = root / "sample"
            environment = {**os.environ, "COMPETITION_DB_PATH": str(root / "issuance.sqlite"),
                           "COMPETITION_SIGNING_SECRET": "isolated-notebook-integration-test"}

            def node(script, expected=0, directory=None):
                result = subprocess.run(["node", script, str(directory or sample)], cwd=ROOT,
                                        env=environment, capture_output=True, text=True)
                self.assertEqual(result.returncode, expected, result.stdout + result.stderr)
                return result

            def package(expected=0):
                result = subprocess.run([sys.executable, str(sample / "package_submission.py"), str(sample)],
                                        cwd=ROOT, env=environment, capture_output=True, text=True)
                self.assertEqual(result.returncode, expected, result.stdout + result.stderr)
                return result

            node("scripts/generate-notebook-sample.mjs")
            original = json.loads((sample / "submission.ipynb").read_text(encoding="utf-8"))
            self.assertIn("Missing required submission file", package(1).stderr)
            self.assertFalse((sample / "submission.zip").exists())
            executed = subprocess.run([sys.executable, "scripts/execute-notebook-sample.py", str(sample)],
                                      cwd=ROOT, env=environment, capture_output=True, text=True, timeout=180)
            self.assertEqual(executed.returncode, 0, executed.stdout + executed.stderr)
            result = node("scripts/verify-notebook-sample.mjs")
            report = json.loads(result.stdout)
            self.assertEqual(report["status"], "passed")
            self.assertEqual(len(report["artifacts"]), 6)
            expected_files = {record["name"] for record in report["artifacts"]}
            with zipfile.ZipFile(sample / "submission.zip") as archive:
                self.assertEqual(set(archive.namelist()), expected_files)
                for name in expected_files:
                    self.assertEqual(archive.read(name), (sample / name).read_bytes())
                extracted = root / "extracted"
                archive.extractall(extracted)
            node("scripts/verify-notebook-sample.mjs", directory=extracted)
            manifest_path = sample / "manifest.json"
            saved_manifest = manifest_path.read_bytes()
            manifest_path.unlink()
            self.assertIn("manifest.json", package(1).stderr)
            manifest_path.write_bytes(saved_manifest)
            metrics = json.loads((sample / "training_metrics.json").read_text())
            self.assertEqual(metrics["trainingRows"], 4)
            self.assertEqual(metrics["testRows"], 2)
            self.assertEqual(metrics["model"], "random_forest")
            self.assertTrue(0 <= metrics["cvMacroF1"] <= 1)
            details = json.loads((sample / "manifest-details.json").read_text())
            self.assertEqual(details["configuration"]["trees"], 20)
            self.assertEqual(details["datasetReferences"]["version"], "1.0.0")
            notebook_path = sample / "submission.ipynb"
            completed = json.loads(notebook_path.read_text(encoding="utf-8"))
            self.assertEqual([cell["id"] for cell in completed["cells"]], [cell["id"] for cell in original["cells"]])
            notes = next(cell for cell in completed["cells"] if cell["id"] == "participant-notes")
            notes["source"] = ["Manual notes are allowed."]
            notebook_path.write_text(json.dumps(completed), encoding="utf-8")
            node("scripts/verify-notebook-sample.mjs")
            package()

            # A failed kernel execution is rejected even when source fingerprints match.
            training = next(cell for cell in completed["cells"] if cell["id"] == "training")
            saved_outputs = training["outputs"]
            training["outputs"] = [{"output_type": "error", "ename": "Error", "evalue": "failed", "traceback": []}]
            notebook_path.write_text(json.dumps(completed), encoding="utf-8")
            self.assertIn("Executed notebook", node("scripts/verify-notebook-sample.mjs", 1).stderr)
            training["outputs"] = saved_outputs
            notebook_path.write_text(json.dumps(completed), encoding="utf-8")

            for filename, malformed in [
                ("predictions.csv", "id,label\nonly-one-column\n"),
                ("training_metrics.json", '{"model":"unsupported"}'),
                ("artifact_checksums.json", '{"files":[]}'),
            ]:
                target = sample / filename
                original_bytes = target.read_bytes()
                target.write_text(malformed, encoding="utf-8")
                node("scripts/verify-notebook-sample.mjs", 1)
                package(1)
                target.write_bytes(original_bytes)

            training["source"].append("\nCONFIG['trees'] = 999\n")
            notebook_path.write_text(json.dumps(completed), encoding="utf-8")
            self.assertIn("Protected cell changed", node("scripts/verify-notebook-sample.mjs", 1).stderr)
            self.assertIn("Protected notebook cell changed", package(1).stderr)
            notebook_path.write_text(json.dumps(original), encoding="utf-8")
            self.assertIn("Executed notebook", node("scripts/verify-notebook-sample.mjs", 1).stderr)
            self.assertIn("Save the executed notebook", package(1).stderr)


if __name__ == "__main__":
    unittest.main()
