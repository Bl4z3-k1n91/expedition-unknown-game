import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import {
  getEvaluator,
  registerEvaluator
} from "../modules/evaluation/index.js";
import {
  publicDatasetManifest,
  readPublicDatasetFile,
  registerDataset,
  registerDatasetLoader
} from "../modules/datasets/index.js";
import "../events/index.js";
import { defineEvent } from "../core/events/registry.js";
import { validatePredictionSubmission } from "../modules/evaluation/index.js";
import { parseCsv } from "../modules/evaluation/csv.js";
import datasetHandler from "../api/dataset.js";
import evaluationHandler from "../api/evaluation.js";

const syntheticReference = "id,label\ntest-1,A\ntest-2,B\n";
registerDatasetLoader("synthetic-ml", ({ dataset, access }) => access === "private"
  ? syntheticReference
  : Object.fromEntries(dataset.publicFiles.map(file => [file.name, fs.readFileSync(path.join(dataset.root, file.name), "utf8")])));

const response = () => ({ statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; }, setHeader() {} });
async function invoke(handler, body, headers = {}) {
  const res = response();
  await handler({ method: "POST", body, headers }, res);
  return res;
}

test("starter dataset manifest pins public files and omits the private reference", () => {
  const manifest = publicDatasetManifest("synthetic-ml");
  assert.equal(manifest.version, "1.0.0");
  assert.equal(manifest.evaluator, "classification-macro-f1");
  assert.ok(manifest.publicFiles.every(file => /^[a-f0-9]{64}$/.test(file.sha256)));
  assert.ok(!JSON.stringify(manifest).includes("test_truth.csv"));
});

test("Vercel evaluator bundles exclude the private data directory", () => {
  const config = JSON.parse(fs.readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  for (const route of ["api/evaluation.js", "api/events.js", "api/room.js", "api/dataset.js", "api/submissions.js"]) {
    const functionConfig = config.functions[route];
    assert.match(functionConfig.excludeFiles, /data\/private/);
    assert.doesNotMatch(functionConfig.includeFiles || "", /data\/private/);
  }
});

test("classification evaluator supports configured identifier and label columns", () => {
  const result = getEvaluator("classification-macro-f1")({
    rows: [
      { submission_key: "a", predicted_group: "alpha" },
      { submission_key: "b", predicted_group: "beta" }
    ],
    truthRows: [
      { source_key: "a", category: "alpha" },
      { source_key: "b", category: "beta" }
    ],
    contract: {
      format: "csv",
      filename: "predictions.csv",
      idColumn: "submission_key",
      valueColumn: "predicted_group",
      requiredColumns: ["submission_key", "predicted_group"],
      maxBytes: 1024
    },
    idColumn: "submission_key",
    truthIdColumn: "source_key",
    truthLabelColumn: "category",
    predictionColumn: "predicted_group",
    labels: ["alpha", "beta"]
  });
  assert.equal(result.metric, "Macro F1");
  assert.equal(result.score, 1);
});

test("CSV parser handles quoted commas, escaped quotes, and embedded newlines", () => {
  assert.deepEqual(parseCsv('id,note\r\n1,"road, wet"\r\n2,"said ""slow""\nplease"\r\n'), [
    { id: "1", note: "road, wet" },
    { id: "2", note: 'said "slow"\nplease' }
  ]);
  assert.throws(() => parseCsv("id,label\n1,\"unfinished"), /unterminated quoted field/);
  assert.throws(() => parseCsv("id,id\n1,2\n"), /duplicate headers/);
});

test("prediction submissions reject duplicates, missing rows, and unknown IDs", () => {
  assert.throws(
    () => validatePredictionSubmission({ rows: [{ id: "a", value: "yes" }, { id: "a", value: "no" }], expectedIds: ["a"], idColumn: "id", predictionColumn: "value" }),
    /duplicate id/
  );
  assert.throws(
    () => validatePredictionSubmission({ rows: [], expectedIds: ["a"], idColumn: "id", predictionColumn: "value" }),
    /missing IDs/
  );
  assert.throws(
    () => validatePredictionSubmission({ rows: [{ id: "b", value: "yes" }], expectedIds: ["a"], idColumn: "id", predictionColumn: "value" }),
    /missing IDs/
  );
});

test("public dataset download is version-pinned and verifies bytes", async () => {
  const manifestResponse = await invoke(datasetHandler, { stage: "manifest", datasetId: "synthetic-ml" });
  assert.equal(manifestResponse.statusCode, 200);
  const version = manifestResponse.body.dataset.version;
  const download = await invoke(datasetHandler, { stage: "download", datasetId: "synthetic-ml", version, fileName: "test.csv" });
  assert.equal(download.statusCode, 200);
  assert.equal(download.body.sha256, manifestResponse.body.dataset.publicFiles.find(file => file.name === "test.csv").sha256);
  assert.match(download.body.content, /^id,feature_a,feature_b/);
  const stale = await invoke(datasetHandler, { stage: "download", datasetId: "synthetic-ml", version: "0.9.0", fileName: "test.csv" });
  assert.equal(stale.statusCode, 409);
  const privateFile = await invoke(datasetHandler, { stage: "download", datasetId: "synthetic-ml", version, fileName: "test_truth.csv" });
  assert.equal(privateFile.statusCode, 404);
});

test("evaluation API fails closed when its server secret is missing", async () => {
  const previousSecret = process.env.COMPETITION_EVALUATION_SECRET;
  delete process.env.COMPETITION_EVALUATION_SECRET;
  try {
    const result = await invoke(evaluationHandler, {});
    assert.equal(result.statusCode, 503);
  } finally {
    if (previousSecret !== undefined) process.env.COMPETITION_EVALUATION_SECRET = previousSecret;
  }
});

test("evaluation API requires server authentication and scores using private reference only", async () => {
  const previousSecret = process.env.COMPETITION_EVALUATION_SECRET;
  process.env.COMPETITION_EVALUATION_SECRET = "unit-test-secret";
  try {
    const denied = await invoke(evaluationHandler, {
      eventId: "synthetic-ml", datasetVersion: "1.0.0", fileName: "predictions.csv",
      artifact: "id,label\ntest-1,A\ntest-2,B\n"
    });
    assert.equal(denied.statusCode, 401);

    const wrongVersion = await invoke(evaluationHandler, {
      eventId: "synthetic-ml", datasetVersion: "0.9.0", fileName: "predictions.csv",
      artifact: "id,label\ntest-1,A\ntest-2,B\n"
    }, { authorization: "Bearer unit-test-secret" });
    assert.equal(wrongVersion.statusCode, 409);

    const scored = await invoke(evaluationHandler, {
      eventId: "synthetic-ml", datasetVersion: "1.0.0", fileName: "predictions.csv",
      artifact: "id,label\ntest-1,A\ntest-2,B\n",
      labels: ["attacker-controlled"]
    }, { authorization: "Bearer unit-test-secret" });
    assert.equal(scored.statusCode, 200);
    assert.equal(scored.body.score, 1);
    assert.equal(scored.body.metric, "Macro F1");
    assert.match(scored.body.submissionSha256, /^[a-f0-9]{64}$/);
    assert.equal(Object.hasOwn(scored.body, "truth"), false);
  } finally {
    if (previousSecret === undefined) delete process.env.COMPETITION_EVALUATION_SECRET;
    else process.env.COMPETITION_EVALUATION_SECRET = previousSecret;
  }
});

test("evaluation endpoint dispatches JSON artifacts to registered evaluator plugins", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "evaluation-plugin-"));
  const input = "id,value\nsample-1,public\n";
  const reference = JSON.stringify({ expected: "answer" });
  fs.writeFileSync(path.join(directory, "input.csv"), input);
  registerEvaluator("test-json-evaluator", async ({ artifact, reference: privateReference }) => ({
    metric: "exact-match",
    score: artifact.answer === privateReference.expected ? 1 : 0
  }));
  registerDataset("json-evaluation-sample", {
    version: "v1",
    root: directory,
    privateRoot: path.resolve(directory, "../private-json-evaluation-sample"),
    publicFiles: [{ name: "input.csv", sha256: createHash("sha256").update(input).digest("hex") }],
    privateFiles: [{
      name: "reference.json",
      sha256: createHash("sha256").update(reference).digest("hex"),
      blobPath: "datasets/json-evaluation-sample/v1/reference.json",
      maxBytes: 1024
    }],
    evaluator: "test-json-evaluator",
    evaluation: {
      referenceFile: "reference.json",
      referenceFormat: "json",
      artifactContract: "answers"
    },
    artifactContracts: {
      answers: { format: "json", filename: "answers.json", maxBytes: 1024 }
    }
  });
  registerDatasetLoader("json-evaluation-sample", ({ access }) => access === "private" ? reference : { "input.csv": input });
  defineEvent({
    id: "json-evaluation-sample",
    name: "JSON evaluator sample",
    version: "v1",
    stages: [{ id: "submit", name: "Submit", dependencies: [] }],
    datasetId: "json-evaluation-sample",
    datasetVersion: "v1"
  });
  const previousSecret = process.env.COMPETITION_EVALUATION_SECRET;
  process.env.COMPETITION_EVALUATION_SECRET = "unit-test-secret";
  try {
    const result = await invoke(evaluationHandler, {
      eventId: "json-evaluation-sample",
      datasetVersion: "v1",
      fileName: "answers.json",
      artifact: { answer: "answer" }
    }, { authorization: "Bearer unit-test-secret" });
    assert.equal(result.statusCode, 200);
    assert.equal(result.body.metric, "exact-match");
    assert.equal(result.body.score, 1);
    assert.equal(Object.hasOwn(result.body, "reference"), false);
  } finally {
    if (previousSecret === undefined) delete process.env.COMPETITION_EVALUATION_SECRET;
    else process.env.COMPETITION_EVALUATION_SECRET = previousSecret;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("dataset registry rejects content changes without a new version", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "competition-dataset-integrity-"));
  const initial = "id,value\n1,public\n";
  fs.writeFileSync(path.join(directory, "public.csv"), initial);
  try {
    registerDataset("pinned-dataset", {
      version: "1.0.0",
      root: directory,
      publicFiles: [{ name: "public.csv", sha256: createHash("sha256").update(initial).digest("hex") }],
      privateFiles: []
    });
    fs.writeFileSync(path.join(directory, "public.csv"), "id,value\n1,changed\n");
    assert.throws(() => publicDatasetManifest("pinned-dataset"), /integrity check failed/);
    assert.throws(() => readPublicDatasetFile("pinned-dataset", "1.0.0", "public.csv"), /integrity check failed/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
