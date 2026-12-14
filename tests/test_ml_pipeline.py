import csv
import tempfile
import unittest
from pathlib import Path

from modules.evaluation.local_ml_pipeline import load_dataset, run_pipeline


class LocalPipelineTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.root = Path(self.directory.name)
        self.train_path = self.root / "train.csv"
        self.test_path = self.root / "test.csv"
        with self.train_path.open("w", newline="", encoding="utf-8") as stream:
            writer = csv.writer(stream)
            writer.writerow(["record_key", "product_type", "measurement", "outcome"])
            writer.writerows([
                ("r-01", "alpha", 1, "accepted"),
                ("r-02", "alpha", 2, "accepted"),
                ("r-03", "alpha", 3, "accepted"),
                ("r-04", "alpha", 4, "accepted"),
                ("r-05", "beta", 7, "rejected"),
                ("r-06", "beta", 8, "rejected"),
                ("r-07", "beta", 9, "rejected"),
                ("r-08", "beta", 10, "rejected"),
            ])
        with self.test_path.open("w", newline="", encoding="utf-8") as stream:
            writer = csv.writer(stream)
            writer.writerow(["record_key", "product_type", "measurement"])
            writer.writerows([("t-01", "gamma", 2), ("t-02", "beta", 9)])

    def tearDown(self):
        self.directory.cleanup()

    def test_pipeline_uses_configured_columns_and_writes_predictions(self):
        output_path = self.root / "predictions.csv"
        result = run_pipeline({
            "train_path": self.train_path,
            "test_path": self.test_path,
            "target_column": "outcome",
            "id_column": "record_key",
            "task": "classification",
            "model": "decision_tree",
            "folds": 2,
            "output_path": output_path,
            "dataset_version": "v2",
        })

        self.assertEqual(result["featureColumns"], ["product_type", "measurement"])
        self.assertEqual(result["datasetVersion"], "v2")
        self.assertEqual(result["folds"], 2)
        self.assertEqual([row["record_key"] for row in result["predictions"]], ["t-01", "t-02"])
        self.assertEqual(len(result["foldScores"]), 2)
        with output_path.open(encoding="utf-8", newline="") as stream:
            rows = list(csv.DictReader(stream))
        self.assertEqual(list(rows[0]), ["record_key", "prediction"])
        self.assertEqual(len(rows), 2)

    def test_regression_uses_a_configured_metric(self):
        with self.train_path.open("w", newline="", encoding="utf-8") as stream:
            writer = csv.writer(stream)
            writer.writerow(["sample", "input_value", "target_value"])
            writer.writerows((f"r-{value}", value, value * 2) for value in range(1, 9))
        with self.test_path.open("w", newline="", encoding="utf-8") as stream:
            writer = csv.writer(stream)
            writer.writerow(["sample", "input_value"])
            writer.writerow(["t-01", 9])

        result = run_pipeline({
            "train_path": self.train_path,
            "test_path": self.test_path,
            "target_column": "target_value",
            "id_column": "sample",
            "task": "regression",
            "model": "linear_regression",
            "metric": "neg_mean_absolute_error",
            "folds": 2,
        })

        self.assertEqual(result["metric"], "mean_absolute_error")
        self.assertGreaterEqual(result["score"], 0)
        self.assertAlmostEqual(result["predictions"][0]["prediction"], 18)

    def test_schema_errors_are_reported(self):
        with self.assertRaisesRegex(ValueError, "missing target column"):
            load_dataset({"train_path": self.train_path, "target_column": "missing"})
        with self.assertRaisesRegex(ValueError, "missing feature columns"):
            with self.test_path.open("w", encoding="utf-8") as stream:
                stream.write("record_key,other\nx,1\n")
            load_dataset({
                "train_path": self.train_path,
                "test_path": self.test_path,
                "target_column": "outcome",
                "id_column": "record_key",
            })


if __name__ == "__main__":
    unittest.main()
