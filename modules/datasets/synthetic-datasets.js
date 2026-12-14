import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import { registerDataset, registerDatasetLoader } from "./dataset-registry.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../data/public/synthetic-ml/1.0.0");
const privateRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../data/private/synthetic-ml/1.0.0");

export const syntheticDataset = registerDataset("synthetic-ml", {
  version: "1.0.0",
  description: "Starter classification dataset for validating dataset and evaluation contracts.",
  root,
  privateRoot,
  publicFiles: [
    { name: "train.csv", sha256: "8d8b3b7ab9c1d8e91ddd647b6c5ee8fb96640cf0180b6742af46ea176e39426b", schema: { type: "csv", rowKey: "id", labelColumn: "label" } },
    { name: "test.csv", sha256: "ea869c0efd29d2ce96317785d3aa73af269426da6d311f538546947b07f64e7d", schema: { type: "csv", rowKey: "id" } }
  ],
  privateFiles: [{
    name: "test_truth.csv",
    sha256: "d539acf5034b32cafead0b570a22f05e6af751c59837294c4f00dbe1761a33e4",
    blobPath: "datasets/synthetic-ml/1.0.0/test_truth.csv",
    maxBytes: 4194304
  }],
  evaluator: "classification-macro-f1",
  evaluation: {
    referenceFile: "test_truth.csv",
    artifactContract: "predictions",
    idColumn: "id",
    truthIdColumn: "id",
    truthLabelColumn: "label",
    predictionColumn: "label",
    labels: ["A", "B"],
    maxBytes: 4194304
  },
  artifactContracts: {
    predictions: {
      format: "csv",
      filename: "predictions.csv",
      idColumn: "id",
      valueColumn: "label",
      requiredColumns: ["id", "label"],
      maxBytes: 4194304
    }
  }
});

export const syntheticPublicLoader = registerDatasetLoader("synthetic-ml", ({ dataset, access, file }) => {
  if (access === "private") {
    const privatePath = path.join(dataset.privateRoot, file.name);
    return fs.readFileSync(privatePath, "utf8");
  }
  return Object.fromEntries(dataset.publicFiles.map(file => [file.name, fs.readFileSync(path.join(dataset.root, file.name), "utf8")]));
});
