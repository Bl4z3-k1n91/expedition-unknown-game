"""Execute generated notebook loaders in temporary participant directories."""
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


def node_output(script, payload=None):
    return subprocess.run(
        ["node", "--input-type=module", "-e", script], cwd=ROOT,
        input=json.dumps(payload) if payload is not None else None,
        capture_output=True, text=True, check=True,
    ).stdout


class NotebookLoaderTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        old = Path.cwd()
        os.chdir(self.root)
        self.addCleanup(os.chdir, old)

    def loader(self, files):
        references = []
        for role, (name, content, file_format, columns) in files.items():
            payload = content.encode("utf-8")
            (self.root / name).write_bytes(payload)
            references.append({
                "role": role, "name": name, "format": file_format,
                "sizeBytes": len(payload), "sha256": hashlib.sha256(payload).hexdigest(),
                "requiredColumns": columns,
            })
        source = node_output("""
import fs from 'node:fs';
import { buildDatasetLoader } from './modules/notebooks/loaders.js';
process.stdout.write(buildDatasetLoader(JSON.parse(fs.readFileSync(0, 'utf8'))));
""", {"id": "fixture", "version": "1.0.0", "files": references})
        namespace = {}
        exec(compile(source, "<generated-loader>", "exec"), namespace)
        return namespace

    def test_csv_json_text_and_binary_paths(self):
        ns = self.loader({
            "training": ("train.csv", 'id,text\n1,"hello, world"\n', "csv", ["id", "text"]),
            "questions": ("questions.json", '{"enabled":true,"answer":null}', "json", []),
            "documents": ("documents.txt", "Document text", "text", []),
            "archive": ("archive.bin", "binary fixture", "binary", []),
        })
        self.assertEqual(ns["load_csv"]("training"), [{"id": "1", "text": "hello, world"}])
        self.assertEqual(ns["load_json"]("questions"), {"enabled": True, "answer": None})
        self.assertEqual(ns["load_text"]("documents"), "Document text")
        self.assertEqual(ns["resolve_dataset_file"]("archive").name, "archive.bin")
        with self.assertRaisesRegex(ValueError, "not a CSV"):
            ns["load_csv"]("questions")

    def test_tampered_and_missing_files_are_rejected(self):
        ns = self.loader({"training": ("train.csv", "id,label\n1,A\n", "csv", ["id", "label"])})
        target = self.root / "train.csv"
        target.write_bytes(b"id,label\n1,B\n")
        with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
            ns["load_csv"]("training")
        target.write_bytes(b"short")
        with self.assertRaisesRegex(ValueError, "size mismatch"):
            ns["load_csv"]("training")
        target.unlink()
        with self.assertRaisesRegex(ValueError, "Expected one copy"):
            ns["load_csv"]("training")

    def test_bad_csv_headers_and_rows_are_rejected(self):
        for content, error in [
            ("id,other\n1,A\n", "Missing CSV columns"),
            ("id,label,label\n1,A,B\n", "Duplicate CSV columns"),
            ("id,label\n1,A,extra\n", "Malformed CSV row"),
        ]:
            with self.subTest(content=content):
                ns = self.loader({"training": ("train.csv", content, "csv", ["id", "label"])})
                with self.assertRaisesRegex(ValueError, error):
                    ns["load_csv"]("training")

    def test_kaggle_fallback_and_ambiguous_copies(self):
        ns = self.loader({"training": ("train.csv", "id,label\n1,A\n", "csv", ["id", "label"])})
        hosted = self.root / "mock-kaggle-input"
        first = hosted / "dataset-a"
        first.mkdir(parents=True)
        (self.root / "train.csv").rename(first / "train.csv")

        # Map Kaggle's absolute mount to a temporary directory on every test platform.
        class ParticipantPath:
            def __new__(cls, value):
                return hosted if value == "/kaggle/input" else Path(value)

            @staticmethod
            def cwd():
                return self.root

        ns["Path"] = ParticipantPath
        self.assertEqual(ns["load_csv"]("training"), [{"id": "1", "label": "A"}])
        second = hosted / "dataset-b"
        second.mkdir()
        shutil.copyfile(first / "train.csv", second / "train.csv")
        with self.assertRaisesRegex(ValueError, "found 2"):
            ns["load_csv"]("training")
        shutil.copyfile(first / "train.csv", self.root / "train.csv")
        self.assertEqual(len(ns["load_csv"]("training")), 1)

    def test_complete_generated_starter_notebook_loads_pinned_inputs(self):
        notebook = json.loads(node_output("""
import './modules/datasets/index.js';
import { generateNotebook, getNotebookTemplate } from './modules/notebooks/index.js';
import { resolveNotebookDatasets } from './modules/notebooks/datasets.js';
const template = getNotebookTemplate('generic-notebook-v1', '1.1.0');
const datasetReferences = resolveNotebookDatasets({datasetId:'synthetic-ml',datasetVersion:'1.0.0',
  inputs:template.datasetInputs,bindings:{training:'train.csv',test:'test.csv'}});
process.stdout.write(generateNotebook(template.id,template.version,{datasetReferences}));
"""))
        for filename in ["train.csv", "test.csv"]:
            shutil.copyfile(ROOT / "data/public/synthetic-ml/1.0.0" / filename, self.root / filename)
        namespace = {}
        with contextlib.redirect_stdout(io.StringIO()):
            for cell in notebook["cells"]:
                exec(compile("".join(cell["source"]), cell["id"], "exec"), namespace)
        self.assertEqual(len(namespace["training_rows"]), 4)
        self.assertEqual(len(namespace["test_rows"]), 2)
        self.assertEqual(namespace["CONFIG"], {"mode": "template", "randomState": 42})
        self.assertIsNone(namespace["ARTIFACT_CONTRACT"])


if __name__ == "__main__":
    unittest.main()
