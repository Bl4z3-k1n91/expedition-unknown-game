import test from "node:test";
import assert from "node:assert/strict";
import { createNotebookTemplateRegistry } from "../modules/notebooks/registry.js";

test("template versions coexist and generation uses the exact requested release", () => {
  const registry = createNotebookTemplateRegistry();
  registry.registerNotebookTemplate("classification", {
    version: "1.0.0", generate: input => ({ release: 1, input }),
    configurationSchema: { type: "object", properties: { seed: { type: "integer" } } }
  });
  registry.registerNotebookTemplate("classification", { version: "2.0.0", generate: () => ({ release: 2 }) });
  registry.registerNotebookTemplate("rag", { version: "1.0.0", generate: () => "rag notebook" });
  const input = { parameters: { seed: 42 } };
  assert.deepEqual(registry.generateNotebook("classification", "1.0.0", input), { release: 1, input: { ...input, datasetReferences: null } });
  assert.deepEqual(registry.generateNotebook("classification", "2.0.0"), { release: 2 });
  assert.equal(registry.generateNotebook("rag", "1.0.0"), "rag notebook");
  assert.throws(() => registry.getNotebookTemplate("classification", "3.0.0"), /Unknown notebook template/);
  assert.throws(() => registry.generateNotebook("unknown", "1.0.0"), /Unknown notebook template/);
  for (const version of [undefined, "latest", "^1.0.0", "1", "01.0.0", "1.0.0-beta"]) {
    assert.throws(() => registry.generateNotebook("classification", version), /exact major.minor.patch/);
  }
});

test("registered releases cannot be overwritten or redirected by mutating their definitions", () => {
  const registry = createNotebookTemplateRegistry();
  const definition = { version: "1.0.0", generate: () => "original" };
  const registered = registry.registerNotebookTemplate("example", definition);
  assert.throws(() => registry.registerNotebookTemplate("example", { ...definition, generate: () => "replacement" }), /already registered/);
  definition.generate = () => "changed";
  definition.version = "2.0.0";
  assert.throws(() => { registered.generate = () => "changed"; }, TypeError);
  assert.equal(registry.generateNotebook("example", "1.0.0"), "original");
  const listing = registry.listNotebookTemplates();
  listing[0].version = "9.0.0";
  listing.length = 0;
  assert.deepEqual(registry.listNotebookTemplates(), [{ id: "example", version: "1.0.0", description: "" }]);
});

test("invalid registrations fail without adding entries", () => {
  const registry = createNotebookTemplateRegistry();
  for (const id of [undefined, "", "Bad ID", "../example", "example@1"]) {
    assert.throws(() => registry.registerNotebookTemplate(id, { version: "1.0.0", generate() {} }), /identifier/);
  }
  for (const definition of [undefined, {}, { version: 1 }, { version: "1" }, { version: "1.0.0" },
    { version: "1.0.0", generate() {}, filename: "notebook.ipynb" },
    { version: "1.0.0", generate() {}, description: {} }]) {
    assert.throws(() => registry.registerNotebookTemplate("example", definition), TypeError);
  }
  assert.deepEqual(registry.listNotebookTemplates(), []);
});
