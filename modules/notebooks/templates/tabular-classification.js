import { registerNotebookTemplate } from "../registry.js";
import { buildDatasetLoader, pythonJSON } from "../loaders.js";

const metricsSchema = {
  type: "object", required: ["model", "cvMacroF1", "folds", "trainingRows", "testRows", "randomState"], properties: {
    model: { type: "string", enum: ["decision_tree", "random_forest"] },
    cvMacroF1: { type: "number", minimum: 0, maximum: 1 }, folds: { type: "integer", minimum: 2 },
    trainingRows: { type: "integer", minimum: 1 }, testRows: { type: "integer", minimum: 1 }, randomState: { type: "integer", minimum: 0 }
  }
};

const cell = (id, source, cell_type = "code") => ({
  id, cell_type, metadata: {}, source: source.split("\n").map(line => `${line}\n`),
  ...(cell_type === "code" ? { execution_count: null, outputs: [] } : {})
});

export const tabularClassification = registerNotebookTemplate("tabular-classification", {
  version: "1.0.0", description: "External classification with fold-local imputation and independently verifiable prediction artifacts.",
  configurationSchema: { type: "object", properties: {
    model: { type: "string", enum: ["decision_tree", "random_forest"], default: "decision_tree" },
    features: { type: "array", minItems: 1, maxItems: 256, uniqueItems: true, items: { type: "string", minLength: 1, maxLength: 128 }, default: ["feature_a", "feature_b"] },
    idColumn: { type: "string", minLength: 1, maxLength: 128, default: "id" },
    targetColumn: { type: "string", minLength: 1, maxLength: 128, default: "label" },
    randomState: { type: "integer", minimum: 0, maximum: 999999, default: 42 },
    folds: { type: "integer", minimum: 2, maximum: 10, default: 2 },
    trees: { type: "integer", minimum: 1, maximum: 1000, default: 100 }
  } },
  datasetInputs: { training: { format: "csv" }, test: { format: "csv" } },
  editingPolicy: { mode: "restricted", editableCellIds: ["participant-notes"] },
  outputContract: { requiredFiles: [
    { name: "predictions.csv", format: "csv", maxBytes: 5 * 1024 * 1024,
      schema: { requiredColumns: ["id", "label"], idColumn: "id" } },
    { name: "training_metrics.json", format: "json", maxBytes: 1024 * 1024, schema: metricsSchema },
    { name: "search_results.csv", format: "csv", maxBytes: 5 * 1024 * 1024,
      schema: { requiredColumns: ["model", "cv_macro_f1", "folds"] } }
  ] },
  generate: ({ parameters, datasetReferences, artifactContract, issuance }) => {
    if (parameters.features.includes(parameters.idColumn) || parameters.features.includes(parameters.targetColumn)
      || parameters.idColumn === parameters.targetColumn) throw new TypeError("Features must exclude distinct ID and target columns.");
    const references = structuredClone(datasetReferences);
    for (const file of references.files) file.requiredColumns = [...new Set([...file.requiredColumns, ...parameters.features,
      parameters.idColumn, ...(file.role === "training" ? [parameters.targetColumn] : [])])];
    return JSON.stringify({ nbformat: 4, nbformat_minor: 5,
      metadata: { kernelspec: { display_name: "Python 3", language: "python", name: "python3" }, language_info: { name: "python" } },
      cells: [
        cell("instructions", `# Classification experiment\nRun all cells in order using Python 3.10+, numpy, pandas and scikit-learn 1.2+.\nAttach the exact public train/test files beside the notebook, in data/, or under /kaggle/input.\nOnly the participant-notes cell may be edited. Training and artifact export run externally.\nDownload predictions.csv, training_metrics.json, search_results.csv and artifact_checksums.json.\nSave this executed notebook as submission.ipynb, and include the separately issued manifest.json.\nReported CV is diagnostic; the server evaluator scores predictions against private references.`, "markdown"),
        cell("configuration", `import json\nCONFIG = ${pythonJSON(parameters)}\nOUTPUT_CONTRACT = ${pythonJSON(artifactContract)}\nISSUANCE = ${pythonJSON(issuance ?? null)}`),
        cell("dataset-loader", buildDatasetLoader(references)),
        cell("participant-notes", "## Participant notes\nWrite your observations here. This cell is editable.", "markdown"),
        cell("training", TRAINING),
        cell("export-artifacts", EXPORT)
      ] }, null, 2);
  },
  filename: () => "submission.ipynb"
});

const TRAINING = `import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.tree import DecisionTreeClassifier
from sklearn.impute import SimpleImputer
from sklearn.pipeline import make_pipeline
from sklearn.model_selection import StratifiedKFold, cross_val_score

train_rows, test_rows = load_csv('training'), load_csv('test')
if not train_rows or not test_rows:
    raise ValueError('Training and test inputs must contain rows.')
train, test = pd.DataFrame(train_rows), pd.DataFrame(test_rows)
id_column, target = CONFIG['idColumn'], CONFIG['targetColumn']
for frame in [train, test]:
    if frame[id_column].eq('').any() or frame[id_column].duplicated().any():
        raise ValueError('Input record IDs must be nonempty and unique.')
if train[target].eq('').any():
    raise ValueError('Training labels must be nonempty.')
X = train[CONFIG['features']].replace('', np.nan).apply(pd.to_numeric, errors='raise')
X_test = test[CONFIG['features']].replace('', np.nan).apply(pd.to_numeric, errors='raise')
if np.isinf(X.to_numpy(dtype=float)).any() or np.isinf(X_test.to_numpy(dtype=float)).any():
    raise ValueError('Features must not contain infinite values.')
y = train[target].astype(str)
if y.nunique() < 2 or y.value_counts().min() < CONFIG['folds']:
    raise ValueError('Each of at least two classes needs enough rows for the approved folds.')
classifier = (DecisionTreeClassifier(random_state=CONFIG['randomState']) if CONFIG['model'] == 'decision_tree'
    else RandomForestClassifier(n_estimators=CONFIG['trees'], random_state=CONFIG['randomState'], n_jobs=1))
model = make_pipeline(SimpleImputer(strategy='median', keep_empty_features=True), classifier)
cv = StratifiedKFold(n_splits=CONFIG['folds'], shuffle=True, random_state=CONFIG['randomState'])
scores = cross_val_score(model, X, y, cv=cv, scoring='f1_macro', error_score='raise', n_jobs=1)
model.fit(X, y)
predictions = model.predict(X_test)
metrics = {'model': CONFIG['model'], 'cvMacroF1': float(scores.mean()), 'folds': CONFIG['folds'],
    'trainingRows': len(train), 'testRows': len(test), 'randomState': CONFIG['randomState']}
print('Cross-validation Macro F1:', metrics['cvMacroF1'])
print('A single approved candidate was evaluated; hidden-test scoring happens on the server.')
`;

const EXPORT = `from pathlib import Path
import hashlib

pd.DataFrame({'id': test[id_column], 'label': predictions}).to_csv('predictions.csv', index=False)
Path('training_metrics.json').write_text(json.dumps(metrics, indent=2, allow_nan=False), encoding='utf-8')
pd.DataFrame([{'model': CONFIG['model'], 'cv_macro_f1': metrics['cvMacroF1'], 'folds': CONFIG['folds']}]).to_csv('search_results.csv', index=False)
checksums = []
for spec in OUTPUT_CONTRACT['requiredFiles']:
    if spec['role'] != 'artifact':
        continue
    target_file = Path(spec['name'])
    contents = target_file.read_bytes()
    if len(contents) > spec['maxBytes']:
        raise ValueError(f"Output exceeds its size limit: {spec['name']}")
    checksums.append({'name': spec['name'], 'sha256': hashlib.sha256(contents).hexdigest(), 'sizeBytes': len(contents)})
Path('artifact_checksums.json').write_text(json.dumps({'files': checksums}, indent=2), encoding='utf-8')
print('Artifacts written. Save the executed notebook as submission.ipynb and retain manifest.json.')
try:
    from IPython.display import display, FileLink
    for name in [item['name'] for item in checksums] + ['artifact_checksums.json']:
        display(FileLink(name))
except ImportError:
    pass
`;
