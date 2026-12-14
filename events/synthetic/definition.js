import { defineEvent } from "../../core/events/registry.js";

export const syntheticEvent = defineEvent({
  id: "synthetic-ml",
  name: "Model Adaptation Lab",
  version: "1.0.0",
  description: "Starter event demonstrating data-driven stages, notebook issuance and artifact contracts.",
  stages: [
    { id: "configure", name: "Configure", durationSeconds: 20 * 60, dependencies: [], completion: "configuration" },
    { id: "execute", name: "External Execution", durationSeconds: 60 * 60, dependencies: ["configure"], completion: "executed-notebook", maxAttempts: 8, artifactContract: { requiredFiles: [
      { name: "submission.ipynb", maxBytes: 20 * 1024 * 1024, mimeType: "application/x-ipynb+json" },
      { name: "predictions.csv", maxBytes: 5 * 1024 * 1024, mimeType: "text/csv" }
    ] } },
    { id: "submit", name: "Submit Predictions", durationSeconds: 30 * 60, dependencies: ["execute"], completion: "submission", artifactContract: { requiredFiles: [
      { name: "predictions.csv", maxBytes: 5 * 1024 * 1024, mimeType: "text/csv" }
    ] } }
  ],
  weights: { configure: 0.2, execute: 0.3, submit: 0.5 },
  budgets: { evaluations: 8 },
  datasetId: "synthetic-ml",
  datasetVersion: "1.0.0",
  notebookTemplateId: "generic-notebook-v1",
  notebookTemplateVersion: "1.1.0",
  notebookDatasetBindings: { training: "train.csv", test: "test.csv" }
});
