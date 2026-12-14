import test from "node:test";
import assert from "node:assert/strict";
import "../modules/datasets/index.js";
import { createNotebookTemplateRegistry } from "../modules/notebooks/registry.js";
import { resolveNotebookDatasets, validateDatasetReferences } from "../modules/notebooks/datasets.js";

const schema = {
  type: "object", required: ["model", "features"], properties: {
    model: { type: "string", enum: ["forest", "tree"] },
    features: { type: "array", minItems: 2, maxItems: 2, uniqueItems: true, items: { type: "string", enum: ["speed", "count", "rain"] } },
    tuning: { type: "object", default: {}, properties: { seed: { type: "integer", minimum: 0, maximum: 999999, default: 42 },
      fraction: { type: "number", minimum: 0, maximum: 1, default: 0.5 }, enabled: { type: "boolean", default: true } } },
    repairs: { type: "object", properties: { speed: { type: "string", enum: ["median", "mean"] } } }
  }
};
const configuration = () => ({ model: "forest", features: ["speed", "count"] });
const inputs = { training: { format: "csv", requiredColumns: ["id", "label"] }, test: { format: "csv", requiredColumns: ["id"] } };
const references = (overrides = {}) => resolveNotebookDatasets({ datasetId: "synthetic-ml", datasetVersion: "1.0.0", inputs,
  bindings: { training: "train.csv", test: "test.csv" }, ...overrides });

test("generation validates settings and applies defaults before the template is called", () => {
  const registry = createNotebookTemplateRegistry();
  registry.registerNotebookTemplate("classification", { version: "1.0.0", configurationSchema: schema, generate: input => input.parameters });
  const requested = configuration();
  assert.deepEqual(registry.generateNotebook("classification", "1.0.0", { parameters: requested }), {
    ...requested, tuning: { seed: 42, fraction: 0.5, enabled: true }
  });
  assert.deepEqual(requested, configuration());
  schema.properties.model.enum.push("bad-after-registration");
  const invalid = [null, [], "settings", { features: ["speed", "count"] }, { ...configuration(), model: "bad-after-registration" },
    { ...configuration(), features: ["speed", "speed"] }, { ...configuration(), features: ["speed"] },
    { ...configuration(), features: ["speed", "unknown"] }, { ...configuration(), tuning: { seed: "42" } },
    { ...configuration(), tuning: { seed: -1 } }, { ...configuration(), tuning: { seed: 1.5 } },
    { ...configuration(), tuning: { fraction: Infinity } }, { ...configuration(), tuning: { enabled: "true" } },
    { ...configuration(), tuning: { unexpected: 1 } }, { ...configuration(), repairs: { speed: "execute-python" } },
    { ...configuration(), credits: 999 }, JSON.parse('{"__proto__": {"polluted": true}}')];
  for (const parameters of invalid) assert.throws(() => registry.generateNotebook("classification", "1.0.0", { parameters }), /parameters/);
  assert.equal({}.polluted, undefined);
});

test("invalid or unsupported configuration contracts cannot be registered", () => {
  const registry = createNotebookTemplateRegistry();
  for (const configurationSchema of [
    { type: "object", additionalProperties: true }, { type: "object", properties: null },
    { type: "object", properties: { seed: { type: "integer", default: "42" } } },
    { type: "object", required: ["undeclared"] }, { type: "object", properties: { name: { type: "string", pattern: "x" } } },
    { type: "object", properties: { seed: { type: "integer", minimum: 10, maximum: 1 } } }
  ]) assert.throws(() => registry.registerNotebookTemplate("bad", { version: "1.0.0", configurationSchema, generate() {} }), TypeError);
});

test("notebook dataset references expose only pinned public files and explicit role mappings", () => {
  const reference = references();
  assert.equal(reference.version, "1.0.0");
  assert.deepEqual(reference.files.map(file => file.role), ["training", "test"]);
  const serialized = JSON.stringify(reference);
  for (const forbidden of ["privateRoot", "blobPath", "test_truth", "referenceFile", "token", "root"]) assert.ok(!serialized.includes(forbidden));
  assert.deepEqual(validateDatasetReferences(inputs, reference), reference);
  for (const overrides of [
    { datasetVersion: "2.0.0" }, { datasetVersion: null }, { bindings: { training: "test_truth.csv", test: "test.csv" } },
    { bindings: { training: "../train.csv", test: "test.csv" } }, { bindings: { training: "train.csv" } },
    { inputs: { training: { format: "json" } }, bindings: { training: "train.csv" } }
  ]) assert.throws(() => references(overrides));
  assert.throws(() => validateDatasetReferences(inputs, { ...reference, files: [reference.files[0], reference.files[0]] }), /duplicate/);
  assert.throws(() => validateDatasetReferences(inputs, null), /every input role/);
});

test("dataset contracts are checked before a generator runs", () => {
  const registry = createNotebookTemplateRegistry();
  let generated = false;
  registry.registerNotebookTemplate("tabular", { version: "1.0.0", datasetInputs: inputs, generate: () => { generated = true; } });
  assert.throws(() => registry.generateNotebook("tabular", "1.0.0"), /every input role/);
  assert.equal(generated, false);
  registry.generateNotebook("tabular", "1.0.0", { datasetReferences: references() });
  assert.equal(generated, true);
});
