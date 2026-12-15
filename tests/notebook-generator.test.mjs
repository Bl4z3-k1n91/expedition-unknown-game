import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import room from "../api/room.js";
import notebooks from "../api/notebooks.js";
import { database, databasePath } from "../db/sqlite.js";
import { verifyManifest, signManifest } from "../core/integrity/manifest.js";
import { buildNotebook, verifyNotebookPolicy } from "../modules/notebooks/builder.js";
import { getNotebookTemplate } from "../modules/notebooks/index.js";
import { resolveNotebookDatasets } from "../modules/notebooks/datasets.js";
import { createNotebookIssuanceService, notebookIssuanceService } from "../modules/notebooks/issuance.js";
import { sqliteIssuanceStore } from "../modules/notebooks/issuance-store.js";
import { normalizeOutputContract } from "../modules/notebooks/outputs.js";
import { roundAction } from "../events/ragtron/round-one.js";

function post(handler, body, expected = 200) {
  const res = { status(code) { this.code = code; return this; }, json(data) { this.data = data; } };
  handler({ method: "POST", body }, res);
  assert.equal(res.code, expected, res.data?.error);
  return res.data;
}
function setup(t) {
  const { room: { pin }, hostToken } = post(room, { action: "create", eventId: "notebook-demo" }, 201);
  t.after(() => database.prepare("DELETE FROM game_rooms WHERE pin = ?").run(pin));
  const team = post(room, { action: "join", pin, player: "alpha" });
  const other = post(room, { action: "join", pin, player: "beta" });
  post(room, { action: "start", pin, hostToken });
  return {
    hostToken, other,
    request: { eventId: "notebook-demo", roomId: pin, teamId: "alpha", teamToken: team.teamToken, stageId: "experiment", requestId: randomUUID() }
  };
}

test("issuance persists, retries exactly, re-downloads across process restarts and enforces ownership", t => {
  const { request, other } = setup(t);
  const first = post(notebooks, request);
  const manifest = verifyManifest(sqliteIssuanceStore.get(first.notebookId).manifest);
  assert.equal(first.manifest, undefined);
  assert.equal(first.outputContract.transport, "results-zip-and-notebook");
  assert.match(first.notebookId, /^[a-f0-9-]{36}$/);
  assert.equal(manifest.templateId, "tabular-classification");
  assert.equal(manifest.cells.length, 7);
  assert.equal(manifest.editingPolicy.mode, "restricted");
  assert.equal(manifest.configuration.randomState, 42);
  assert.ok(!first.notebook.includes(request.teamToken));
  assert.deepEqual(post(notebooks, request), first);
  post(notebooks, { ...request, parameters: { randomState: 1 } }, 409);
  assert.equal(database.prepare("SELECT count(*) AS count FROM competition_notebook_issuances WHERE room_pin = ?").get(request.roomId).count, 1);
  assert.deepEqual(post(notebooks, { ...request, action: "download", notebookId: first.notebookId }), first);
  post(notebooks, { ...request, action: "download", notebookId: first.notebookId, teamId: "beta", teamToken: other.teamToken }, 404);
  post(notebooks, { ...request, teamToken: "invalid" }, 403);
  post(notebooks, { ...request, notebookId: "chosen-by-client" }, 400);
  const context = { eventId: request.eventId, eventVersion: "1.2.0", roomId: request.roomId, teamId: request.teamId, stageId: request.stageId };
  const restarted = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { notebookIssuanceService } from './modules/notebooks/issuance.js';
    const result = notebookIssuanceService.download(process.argv[1], JSON.parse(process.argv[2]));
    process.stdout.write(JSON.stringify(result));
  `, first.notebookId, JSON.stringify(context)], { cwd: process.cwd(), encoding: "utf8", env: { ...process.env, COMPETITION_DB_PATH: databasePath } });
  assert.equal(restarted.status, 0, restarted.stderr);
  assert.deepEqual(JSON.parse(restarted.stdout), first);
});

test("manifest handoff detects protected edits and replay while ignoring execution metadata", t => {
  const { request } = setup(t);
  const issued = post(notebooks, request);
  const token = sqliteIssuanceStore.get(issued.notebookId).manifest;
  const manifest = verifyManifest(token);
  const notebook = JSON.parse(issued.notebook);
  notebook.cells.find(cell => cell.id === "participant-notes").source = ["My experiment observations"];
  notebook.metadata.language_info = { name: "python", version: "3.12" };
  for (const cell of notebook.cells.filter(cell => cell.cell_type === "code")) {
    cell.execution_count = 1;
    cell.outputs = [{ output_type: "stream", name: "stdout", text: ["Executed output\n"] }];
    cell.source = cell.source.join("").replaceAll("\n", "\r\n");
  }
  assert.doesNotThrow(() => verifyNotebookPolicy(notebook, manifest, { requireExecuted: true }));
  const context = Object.fromEntries(["eventId", "eventVersion", "roomId", "teamId", "stageId"].map(key => [key, manifest[key]]));
  assert.equal(notebookIssuanceService.verifyStoredHandoff({ notebook, context }).notebookId, issued.notebookId);
  for (const mutate of [
    nb => { nb.cells.find(cell => cell.id === "configuration").source += "\nCONFIG['trees'] = 999"; },
    nb => nb.cells.pop(), nb => nb.cells.reverse(),
    nb => nb.cells.push({ id: "extra", cell_type: "markdown", metadata: {}, source: "extra" }),
    nb => { nb.cells[1].id = nb.cells[0].id; },
    nb => { nb.cells.find(cell => cell.id === "training").outputs = [{ output_type: "error", ename: "Error", evalue: "failed", traceback: [] }]; }
  ]) {
    const changed = structuredClone(notebook);
    mutate(changed);
    assert.throws(() => notebookIssuanceService.verifyStoredHandoff({ notebook: changed, context }));
  }
  assert.throws(() => notebookIssuanceService.verifyStoredHandoff({ notebook, context: { ...context, teamId: "beta" } }), /not issued/);
  assert.throws(() => notebookIssuanceService.verifyHandoff({ notebook, manifest: signManifest({ ...manifest, configuration: { trees: 999 } }), context }), /not issued/);
  const [payload, signature] = token.split(".");
  assert.throws(() => verifyManifest(`${payload}.${signature[0] === "a" ? "b" : "a"}${signature.slice(1)}`), /INVALID_MANIFEST/);
  assert.throws(() => verifyNotebookPolicy(issued.notebook, manifest, { requireExecuted: true }), /Executed notebook/);
});

test("immutable, editable and restricted policies have explicit structural permissions", () => {
  const legacy = getNotebookTemplate("generic-notebook-v1", "1.0.0");
  const legacyBuilt = buildNotebook(legacy, {}, { notebookId: "legacy-test" });
  assert.equal(JSON.parse(legacyBuilt.notebook).cells[0].id, "template-execution");
  const template = getNotebookTemplate("tabular-classification", "1.0.0");
  const datasetReferences = resolveNotebookDatasets({ datasetId: "synthetic-ml", datasetVersion: "1.0.0",
    inputs: template.datasetInputs, bindings: { training: "train.csv", test: "test.csv" } });
  for (const editingPolicy of [{ mode: "immutable" }, { mode: "editable", allowAdditions: true, allowDeletions: true, allowReordering: true },
    { mode: "restricted", editableCellIds: ["participant-notes"], allowDeletions: true }]) {
    const built = buildNotebook({ ...template, editingPolicy }, { datasetReferences }, { notebookId: "policy-test" });
    const manifest = { ...built, notebookId: "policy-test", templateId: template.id, templateVersion: template.version };
    const notebook = JSON.parse(built.notebook);
    notebook.cells.find(cell => cell.id === "participant-notes").source = ["Changed"];
    if (editingPolicy.mode === "immutable") assert.throws(() => verifyNotebookPolicy(notebook, manifest), /Protected cell/);
    else assert.doesNotThrow(() => verifyNotebookPolicy(notebook, manifest));
    if (editingPolicy.allowDeletions) {
      notebook.cells = notebook.cells.filter(cell => cell.id !== "participant-notes");
      assert.doesNotThrow(() => verifyNotebookPolicy(notebook, manifest));
    }
    if (editingPolicy.mode === "restricted") {
      notebook.cells = notebook.cells.filter(cell => cell.id !== "training");
      assert.throws(() => verifyNotebookPolicy(notebook, manifest), /deleted/);
    }
    if (editingPolicy.mode === "editable") {
      notebook.cells.reverse();
      notebook.cells.push({ id: "new-notes", cell_type: "markdown", metadata: {}, source: "Added" });
      assert.doesNotThrow(() => verifyNotebookPolicy(notebook, manifest));
    }
  }
  assert.throws(() => normalizeOutputContract({ requiredFiles: [{ name: "../escape.csv", maxBytes: 10 }] }), /Unsafe/);
});

test("signing failures leave no issuance or audit row", t => {
  const { request } = setup(t);
  const template = getNotebookTemplate("generic-notebook-v1", "1.1.0");
  const datasetReferences = resolveNotebookDatasets({ datasetId: "synthetic-ml", datasetVersion: "1.0.0", inputs: template.datasetInputs,
    bindings: { training: "train.csv", test: "test.csv" } });
  const context = { eventId: request.eventId, eventVersion: "1.2.0", roomId: request.roomId, teamId: request.teamId, stageId: request.stageId };
  const service = createNotebookIssuanceService({ store: sqliteIssuanceStore, sign() { throw new Error("signer unavailable"); } });
  assert.throws(() => service.issue({ template, context, requestId: request.requestId, input: { datasetReferences } }), /signer unavailable/);
  assert.equal(database.prepare("SELECT count(*) AS count FROM competition_notebook_issuances WHERE room_pin = ?").get(request.roomId).count, 0);
});

test("notebook issuance coexists with the merged RAGtron room and storage services", t => {
  const { request } = setup(t);
  const created = post(room, { action: "create", eventId: "ragtron" }, 201);
  const pin = created.room.pin;
  t.after(() => database.prepare("DELETE FROM game_rooms WHERE pin = ?").run(pin));
  const ragTeam = post(room, { action: "join", pin, player: "alpha" });
  post(room, { action: "start", pin, hostToken: created.hostToken });
  const issued = post(notebooks, request);
  assert.equal(roundAction({ action: "board", room: pin }).status, "open");
  const unsupported = post(notebooks, { eventId: "ragtron", roomId: pin, teamId: "alpha",
    teamToken: ragTeam.teamToken, stageId: "r1" }, 400);
  assert.equal(unsupported.error, "Event has no notebook template");
  post(notebooks, { ...request, teamToken: ragTeam.teamToken }, 403);
  assert.deepEqual(post(notebooks, { ...request, action: "download", notebookId: issued.notebookId }), issued);
  assert.equal(database.prepare("SELECT count(*) AS count FROM competition_notebook_issuances WHERE room_pin = ?").get(pin).count, 0);
  assert.equal(database.prepare("SELECT dataset_version FROM game_rooms WHERE pin = ?").get(request.roomId).dataset_version, "1.0.0");
});
