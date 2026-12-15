import { defineEvent } from "../../core/events/registry.js";

export const notebookDemo = defineEvent({
  id: "notebook-demo", name: "Notebook Generator Demo", version: "1.2.0",
  description: "Small external-execution classification example for generator integration and manual verification.",
  stages: [{ id: "experiment", name: "Run and submit", durationSeconds: 3600, dependencies: [], completion: "executed-notebook",
    artifactContract: { requiredFiles: [{ name: "predictions.csv", mimeType: "text/csv", maxBytes: 5 * 1024 * 1024 }] } }],
  budgets: {}, weights: { experiment: 1 },
  datasetId: "synthetic-ml", datasetVersion: "1.0.0",
  notebookTemplateId: "tabular-classification", notebookTemplateVersion: "1.2.0",
  notebookDatasetBindings: { training: "train.csv", test: "test.csv" }
});
