"""Configuration-driven local tabular ML runner for development and examples."""

import argparse
import csv
import json
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LinearRegression, LogisticRegression
from sklearn.metrics import get_scorer
from sklearn.model_selection import KFold, StratifiedKFold, cross_val_score
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from sklearn.tree import DecisionTreeClassifier, DecisionTreeRegressor


CLASSIFICATION_MODELS = {
    "decision_tree": lambda: DecisionTreeClassifier(random_state=42),
    "logistic_regression": lambda: LogisticRegression(max_iter=1000, random_state=42),
    "random_forest": lambda: RandomForestClassifier(n_estimators=100, n_jobs=1, random_state=42),
}
REGRESSION_MODELS = {
    "decision_tree": lambda: DecisionTreeRegressor(random_state=42),
    "linear_regression": LinearRegression,
    "random_forest": lambda: RandomForestRegressor(n_estimators=100, n_jobs=1, random_state=42),
}
DEFAULT_METRICS = {
    "classification": "f1_macro",
    "regression": "neg_root_mean_squared_error",
}


def _read_frame(file_path: str | Path, id_column: str | None = None) -> pd.DataFrame:
    path = Path(file_path)
    with path.open("r", encoding="utf-8-sig", newline="") as stream:
        headers = next(csv.reader(stream), None)
    if not headers:
        raise ValueError(f"CSV file has no header: {path}")
    if len(headers) != len(set(headers)):
        raise ValueError(f"CSV file contains duplicate column names: {path}")
    dtype = {id_column: "string"} if id_column and id_column in headers else None
    return pd.read_csv(path, dtype=dtype)


def load_dataset(config: dict[str, Any]) -> tuple[pd.DataFrame, pd.DataFrame | None, list[str]]:
    train_path = config.get("train_path")
    target_column = config.get("target_column")
    id_column = config.get("id_column")
    if not train_path or not isinstance(target_column, str) or not target_column:
        raise ValueError("train_path and target_column are required.")

    train = _read_frame(train_path, id_column)
    if target_column not in train.columns:
        raise ValueError(f"Training CSV is missing target column: {target_column}")
    if train[target_column].isna().any():
        raise ValueError(f"Training target column contains missing values: {target_column}")
    if id_column and id_column not in train.columns:
        raise ValueError(f"Training CSV is missing ID column: {id_column}")

    excluded = {target_column}
    if id_column:
        excluded.add(id_column)
    feature_columns = [column for column in train.columns if column not in excluded]
    if not feature_columns:
        raise ValueError("Training CSV must contain at least one feature column.")

    test_path = config.get("test_path")
    test = _read_frame(test_path, id_column) if test_path else None
    if test is not None:
        if id_column and id_column not in test.columns:
            raise ValueError(f"Test CSV is missing ID column: {id_column}")
        missing_features = [column for column in feature_columns if column not in test.columns]
        if missing_features:
            raise ValueError(f"Test CSV is missing feature columns: {', '.join(missing_features)}")
        test = test.loc[:, feature_columns]

    return train, test, feature_columns


def build_pipeline(
    features: pd.DataFrame,
    task: str = "classification",
    model: str | None = None,
) -> Pipeline:
    models = CLASSIFICATION_MODELS if task == "classification" else REGRESSION_MODELS if task == "regression" else None
    if models is None:
        raise ValueError("task must be classification or regression.")
    model_name = model or next(iter(models))
    if model_name not in models:
        raise ValueError(f"Unsupported {task} model: {model_name}")

    numeric_columns = features.select_dtypes(include=np.number).columns.tolist()
    categorical_columns = [column for column in features.columns if column not in numeric_columns]
    transformers = []
    if numeric_columns:
        transformers.append((
            "numeric",
            Pipeline([
                ("imputer", SimpleImputer(strategy="median")),
                ("scaler", StandardScaler()),
            ]),
            numeric_columns,
        ))
    if categorical_columns:
        transformers.append((
            "categorical",
            Pipeline([
                ("imputer", SimpleImputer(strategy="most_frequent")),
                ("encoder", OneHotEncoder(handle_unknown="ignore")),
            ]),
            categorical_columns,
        ))

    return Pipeline([
        ("features", ColumnTransformer(transformers=transformers, remainder="drop")),
        ("estimator", models[model_name]()),
    ])


def run_pipeline(config: dict[str, Any]) -> dict[str, Any]:
    train, test, feature_columns = load_dataset(config)
    target_column = config["target_column"]
    id_column = config.get("id_column")
    task = config.get("task", "classification")
    metric = config.get("metric", DEFAULT_METRICS.get(task))
    model_name = config.get("model")
    folds = config.get("folds", 5)
    if task not in DEFAULT_METRICS:
        raise ValueError("task must be classification or regression.")
    if not isinstance(folds, int) or folds < 2 or folds > len(train):
        raise ValueError("folds must be between 2 and the number of training rows.")
    if not isinstance(metric, str):
        raise ValueError("metric must be a supported scikit-learn scorer name.")
    try:
        get_scorer(metric)
    except ValueError as error:
        raise ValueError(f"Unsupported scikit-learn metric: {metric}") from error

    features = train.loc[:, feature_columns]
    labels = train[target_column]
    pipeline = build_pipeline(features, task, model_name)
    splitter = (
        StratifiedKFold(n_splits=folds, shuffle=True, random_state=42)
        if task == "classification"
        else KFold(n_splits=folds, shuffle=True, random_state=42)
    )
    try:
        fold_scores = cross_val_score(
            pipeline,
            features,
            labels,
            cv=splitter,
            scoring=metric,
            error_score="raise",
        )
    except ValueError as error:
        raise ValueError(f"Unable to evaluate this dataset with {folds} folds: {error}") from error

    pipeline.fit(features, labels)
    result: dict[str, Any] = {
        "task": task,
        "model": model_name or next(iter(CLASSIFICATION_MODELS if task == "classification" else REGRESSION_MODELS)),
        "metric": metric.removeprefix("neg_"),
        "score": float(np.mean(fold_scores)) * (-1 if metric.startswith("neg_") else 1),
        "foldScores": [float(score) * (-1 if metric.startswith("neg_") else 1) for score in fold_scores],
        "folds": folds,
        "trainingRows": len(train),
        "featureColumns": feature_columns,
        "datasetVersion": config.get("dataset_version"),
    }

    if test is not None:
        predictions = pipeline.predict(test).tolist()
        prediction_column = config.get("prediction_column", "prediction")
        if not isinstance(prediction_column, str) or not prediction_column or prediction_column == id_column:
            raise ValueError("prediction_column must be a non-empty name distinct from id_column.")
        if id_column:
            identifiers = _read_frame(config["test_path"], id_column)[id_column].tolist()
        else:
            identifiers = list(range(1, len(predictions) + 1))
            id_column = config.get("output_id_column", "id")
        result["predictions"] = [
            {id_column: identifier, prediction_column: prediction}
            for identifier, prediction in zip(identifiers, predictions, strict=True)
        ]
        output_path = config.get("output_path")
        if output_path:
            with Path(output_path).open("w", encoding="utf-8", newline="") as stream:
                writer = csv.DictWriter(stream, fieldnames=[id_column, prediction_column], lineterminator="\n")
                writer.writeheader()
                writer.writerows(result["predictions"])
            result["outputPath"] = str(output_path)

    return result


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate and predict from configured tabular CSV datasets.")
    parser.add_argument("--config", required=True, help="Path to a JSON configuration file.")
    args = parser.parse_args()
    config = json.loads(Path(args.config).read_text(encoding="utf-8"))
    result = run_pipeline(config)
    print(json.dumps({key: value for key, value in result.items() if key != "predictions"}, indent=2))


if __name__ == "__main__":
    main()
