export const evaluatorRegistry = new Map();

export function registerEvaluator(id, evaluator) {
  if (!id || typeof evaluator !== "function") throw new TypeError("Evaluator id and function are required.");
  if (evaluatorRegistry.has(id)) throw new Error(`Evaluator is already registered: ${id}`);
  evaluatorRegistry.set(id, evaluator);
  return evaluator;
}

export function getEvaluator(id) {
  const evaluator = evaluatorRegistry.get(id);
  if (!evaluator) throw new Error(`Unknown evaluator: ${id}`);
  return evaluator;
}

export function validatePredictionSubmission({ rows, expectedIds, idColumn = "id", predictionColumn = "prediction" }) {
  if (!Array.isArray(rows) || !Array.isArray(expectedIds) || !expectedIds.length) {
    throw new TypeError("Submission rows and non-empty expected IDs are required.");
  }
  const expected = new Set();
  for (const rawId of expectedIds) {
    const id = String(rawId ?? "").trim();
    if (!id || expected.has(id)) throw new Error("Reference data contains an invalid or duplicate ID.");
    expected.add(id);
  }

  const seen = new Set();
  const normalized = [];
  for (const row of rows) {
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error("Submission contains an invalid row.");
    const id = String(row[idColumn] ?? "").trim();
    const prediction = String(row[predictionColumn] ?? "").trim();
    if (!id) throw new Error(`Submission contains a missing ${idColumn}.`);
    if (seen.has(id)) throw new Error(`Submission contains duplicate ${idColumn}: ${id}`);
    if (!prediction) throw new Error(`Submission contains a missing prediction for ${idColumn}: ${id}`);
    seen.add(id);
    normalized.push({ [idColumn]: id, [predictionColumn]: prediction });
  }

  const missing = [...expected].filter(id => !seen.has(id));
  const unknown = [...seen].filter(id => !expected.has(id));
  if (missing.length) throw new Error(`Submission is missing IDs: ${missing.slice(0, 5).join(", ")}`);
  if (unknown.length) throw new Error(`Submission contains unknown IDs: ${unknown.slice(0, 5).join(", ")}`);
  return normalized;
}

export function validateArtifact({ rows, contract = {}, allowedValues = null }) {
  if (!Array.isArray(rows)) throw new TypeError("Artifact rows must be an array.");
  const idColumn = contract.idColumn || "id";
  const valueColumn = contract.valueColumn || "value";
  const requiredColumns = contract.requiredColumns || [idColumn, valueColumn];
  if (rows.length === 0) throw new Error("Artifact must contain at least one prediction.");

  for (const row of rows) {
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error("Artifact contains an invalid row.");
    for (const column of requiredColumns) {
      if (row[column] === null || row[column] === undefined || String(row[column]).trim() === "") {
        throw new Error(`Artifact is missing required column value: ${column}`);
      }
    }
  }
  if (contract.expectedRowCount !== undefined && rows.length !== contract.expectedRowCount) {
    throw new Error(`Artifact must contain exactly ${contract.expectedRowCount} rows.`);
  }

  const validated = validatePredictionSubmission({
    rows,
    expectedIds: contract.expectedIds,
    idColumn,
    predictionColumn: valueColumn
  });
  if (allowedValues) {
    const allowed = new Set(allowedValues);
    const invalid = [...new Set(validated.map(row => row[valueColumn]).filter(value => !allowed.has(value)))];
    if (invalid.length) throw new Error(`Artifact contains invalid values: ${invalid.slice(0, 5).join(", ")}`);
  }
  return validated;
}

export function classificationMacroF1({ predictions, truth, idColumn = "id", predictionColumn = "prediction", labelColumn = "label", labels = null }) {
  if (!Array.isArray(predictions) || !Array.isArray(truth) || !truth.length) {
    throw new TypeError("Predictions and non-empty reference rows are required.");
  }
  const predictionById = new Map(predictions.map(row => [String(row[idColumn]), String(row[predictionColumn])]));
  const normalizedTruth = truth.map(row => ({
    id: String(row[idColumn] ?? "").trim(),
    label: String(row[labelColumn] ?? "").trim()
  }));
  if (normalizedTruth.some(row => !row.id || !row.label)) throw new Error("Reference data contains an empty ID or label.");
  if (new Set(normalizedTruth.map(row => row.id)).size !== normalizedTruth.length) {
    throw new Error("Reference data contains duplicate IDs.");
  }

  const expectedLabels = labels
    ? [...new Set(labels)]
    : [...new Set([...normalizedTruth.map(row => row.label), ...predictionById.values()])];
  if (!expectedLabels.length || expectedLabels.some(label => typeof label !== "string" || !label)) {
    throw new Error("Evaluator labels must be a non-empty list of strings.");
  }
  const allowed = new Set(expectedLabels);
  const invalidTruthLabels = [...new Set(normalizedTruth.map(row => row.label).filter(label => !allowed.has(label)))];
  if (invalidTruthLabels.length) throw new Error("Reference data contains labels outside the evaluator contract.");

  let score = 0;
  for (const label of expectedLabels) {
    let truePositive = 0, actualCount = 0, predictedCount = 0;
    for (const row of normalizedTruth) {
      const prediction = predictionById.get(row.id);
      if (row.label === label) actualCount++;
      if (prediction === label) {
        predictedCount++;
        if (row.label === label) truePositive++;
      }
    }
    const precision = predictedCount ? truePositive / predictedCount : 0;
    const recall = actualCount ? truePositive / actualCount : 0;
    score += precision + recall ? 2 * precision * recall / (precision + recall) : 0;
  }
  return score / expectedLabels.length;
}

registerEvaluator("classification-macro-f1", ({ rows, truthRows, contract, labels, idColumn, truthIdColumn, truthLabelColumn, predictionColumn }) => {
  if (!Array.isArray(truthRows) || !truthRows.length) throw new Error("Reference data is empty.");
  const resolvedIdColumn = idColumn || contract?.idColumn || "id";
  const resolvedTruthIdColumn = truthIdColumn || resolvedIdColumn;
  const resolvedTruthLabelColumn = truthLabelColumn || "label";
  const resolvedPredictionColumn = predictionColumn || contract?.valueColumn || "prediction";
  const truthIds = truthRows.map(row => row[resolvedTruthIdColumn]);
  const predictions = validateArtifact({
    rows,
    contract: {
      ...contract,
      idColumn: resolvedIdColumn,
      valueColumn: resolvedPredictionColumn,
      expectedIds: truthIds
    },
    allowedValues: labels
  });
  const normalizedTruth = truthRows.map(row => ({
    [resolvedIdColumn]: row[resolvedTruthIdColumn],
    [resolvedTruthLabelColumn]: row[resolvedTruthLabelColumn]
  }));
  const normalizedPredictions = predictions.map(row => ({
    [resolvedIdColumn]: row[resolvedIdColumn],
    [resolvedPredictionColumn]: row[resolvedPredictionColumn]
  }));
  return {
    metric: "Macro F1",
    score: classificationMacroF1({
      predictions: normalizedPredictions,
      truth: normalizedTruth,
      idColumn: resolvedIdColumn,
      predictionColumn: resolvedPredictionColumn,
      labelColumn: resolvedTruthLabelColumn,
      labels
    })
  };
});
