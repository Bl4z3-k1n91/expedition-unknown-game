import test from "node:test";
import assert from "node:assert/strict";
import eventsHandler from "../api/events.js";
import roomHandler from "../api/room.js";
import submissionHandler from "../api/submissions.js";
import resourceHandler from "../api/resources.js";
import notebookHandler from "../api/notebooks.js";
import { randomUUID } from "node:crypto";
import { database } from "../db/sqlite.js";
import { verifyManifest } from "../core/integrity/manifest.js";
import { defineEvent } from "../core/events/registry.js";
import { registerNotebookTemplate } from "../modules/notebooks/index.js";

const response = () => ({ statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });
async function invoke(handler, body) { const res = response(); await handler({ method: "POST", body, url: "/" }, res); return res; }

test("events API returns registered template event definitions", async () => {
  const res = response();
  await eventsHandler({ method: "GET", url: "/api/events", body: {} }, res);
  assert.equal(res.statusCode, 200);
  assert.ok(res.body.events.some(event => event.id === "synthetic-ml"));
  assert.ok(res.body.events.every(event => Array.isArray(event.stages) && event.version));
});

test("room creation requires an explicit registered event and pins its dataset", async () => {
  const missingEvent = await invoke(roomHandler, { action: "create" });
  assert.equal(missingEvent.statusCode, 400);
  const created = await invoke(roomHandler, { action: "create", eventId: "synthetic-ml" });
  assert.equal(created.statusCode, 201);
  const room = created.body.room;
  assert.equal(room.eventId, "synthetic-ml");
  assert.equal(room.datasetVersion, "1.0.0");
  assert.equal(room.event.datasetVersion, "1.0.0");
  assert.deepEqual(room.stageUnlocks.global, ["configure"]);
  assert.ok(room.event.stages.map(stage => stage.id).includes("submit"));
  await invoke(roomHandler, { action: "close", pin: room.pin, hostToken: created.body.hostToken });
});

test("resource reservations are atomic and idempotent", async () => {
  const created = await invoke(roomHandler, { action: "create", eventId: "synthetic-ml" });
  const room = created.body.room;
  const hostToken = created.body.hostToken;
  await invoke(roomHandler, { action: "start", pin: room.pin, hostToken });
  const { body: { teamToken } } = await invoke(roomHandler, { action: "join", pin: room.pin, player: "template-team" });
  const reservationId = randomUUID();
  const first = await invoke(resourceHandler, { teamToken, room: room.pin, player: "template-team", stage: "configure", resource: "evaluations", amount: 2, reservationId });
  const duplicate = await invoke(resourceHandler, { teamToken, room: room.pin, player: "template-team", stage: "configure", resource: "evaluations", amount: 2, reservationId });
  assert.equal(first.statusCode, 201);
  assert.equal(duplicate.statusCode, 200);
  assert.equal(duplicate.body.status, "already-reserved");
  await invoke(roomHandler, { action: "close", pin: room.pin, hostToken });
});

test("submission intake validates required artifacts and stores hashes", async () => {
  const created = await invoke(roomHandler, { action: "create", eventId: "synthetic-ml" });
  const room = created.body.room;
  const hostToken = created.body.hostToken;
  await invoke(roomHandler, { action: "start", pin: room.pin, hostToken });
  const { body: { teamToken } } = await invoke(roomHandler, { action: "join", pin: room.pin, player: "submit-team" });
  await invoke(roomHandler, { action: "unlock", stage: "submit", pin: room.pin, hostToken });
  const missing = await invoke(submissionHandler, { teamToken, room: room.pin, player: "submit-team", stage: "submit", files: [] });
  assert.equal(missing.statusCode, 409);
  const valid = await invoke(submissionHandler, { teamToken, room: room.pin, player: "submit-team", stage: "submit", files: [{ name: "predictions.csv", bytes: 100, mimeType: "text/csv" }], manifest: null });
  assert.equal(valid.statusCode, 201);
  assert.match(valid.body.contentSha256, /^[a-f0-9]{64}$/);
  await invoke(roomHandler, { action: "close", pin: room.pin, hostToken });
});

test("generic notebook API generates an IPYNB contract", async () => {
  const created = await invoke(roomHandler, { action: "create", eventId: "synthetic-ml" });
  const { room: { pin }, hostToken } = created.body;
  await invoke(roomHandler, { action: "start", pin, hostToken });
  await invoke(roomHandler, { action: "unlock", pin, hostToken, stage: "execute" });
  const joined = await invoke(roomHandler, { action: "join", pin, player: "team-a" });
  const res = await invoke(notebookHandler, { teamToken: joined.body.teamToken, eventId: "synthetic-ml", roomId: pin, teamId: "team-a", stageId: "execute", datasetVersion: "1.0.0", parameters: { mode: "template" } });
  assert.equal(res.statusCode, 200);
  const notebook = JSON.parse(res.body.notebook);
  assert.equal(notebook.nbformat, 4);
  assert.equal(notebook.cells[0].metadata.stableCellId, "dataset-loader");
  assert.ok(res.body.manifest);
  assert.equal(res.body.templateVersion, "1.1.0");
  const manifest = verifyManifest(res.body.manifest);
  assert.equal(manifest.templateId, "generic-notebook-v1");
  assert.equal(manifest.templateVersion, "1.1.0");
  assert.deepEqual(manifest.configuration, { mode: "template", randomState: 42 });
  assert.equal(manifest.datasetReferences.id, "synthetic-ml");
  assert.deepEqual(manifest.datasetReferences.files.map(file => file.name), ["train.csv", "test.csv"]);
  assert.ok(!JSON.stringify(res.body).includes("test_truth.csv"));
  for (const parameters of [null, [], { randomState: "42" }, { mode: "other" }, { model: "arbitrary" }]) {
    const rejected = await invoke(notebookHandler, { teamToken: joined.body.teamToken, eventId: "synthetic-ml", roomId: pin,
      teamId: "team-a", stageId: "execute", parameters });
    assert.equal(rejected.statusCode, 400);
    assert.equal(rejected.body.notebook, undefined);
    assert.equal(rejected.body.manifest, undefined);
  }
  const mismatched = await invoke(notebookHandler, { teamToken: joined.body.teamToken, eventId: "synthetic-ml", roomId: pin,
    teamId: "team-a", stageId: "execute", datasetId: "other" });
  assert.equal(mismatched.statusCode, 409);
  for (const datasetVersion of [null, "", "2.0.0"]) {
    const rejected = await invoke(notebookHandler, { teamToken: joined.body.teamToken, eventId: "synthetic-ml", roomId: pin,
      teamId: "team-a", stageId: "execute", datasetVersion });
    assert.equal(rejected.statusCode, 409);
  }
  const injected = await invoke(notebookHandler, { teamToken: joined.body.teamToken, eventId: "synthetic-ml", roomId: pin,
    teamId: "team-a", stageId: "execute", datasetReferences: { root: "server-secret", files: ["test_truth.csv"] } });
  assert.equal(injected.statusCode, 200);
  assert.ok(!injected.body.notebook.includes("server-secret"));
  await invoke(roomHandler, { action: "close", pin, hostToken });
});

test("notebook issuance keeps a room's template release after an event update", async t => {
  const id = "version-pinning-test";
  for (const version of ["1.0.0", "2.0.0"]) {
    registerNotebookTemplate(id, { version, generate: () => JSON.stringify({
      nbformat: 4, nbformat_minor: 5, metadata: { release: version },
      cells: [{ id: "version-note", cell_type: "markdown", metadata: {}, source: [version] }]
    }) });
  }
  const event = {
    id, version: "1.0.0", stages: [{ id: "execute" }],
    notebookTemplateId: id, notebookTemplateVersion: "1.0.0"
  };
  defineEvent(event);
  const created = await invoke(roomHandler, { action: "create", eventId: id });
  assert.equal(created.statusCode, 201);
  const { room: { pin }, hostToken } = created.body;
  t.after(() => invoke(roomHandler, { action: "close", pin, hostToken }));
  await invoke(roomHandler, { action: "start", pin, hostToken });
  const joined = await invoke(roomHandler, { action: "join", pin, player: "pinned-team" });
  defineEvent({ ...event, version: "2.0.0", notebookTemplateVersion: "2.0.0" });
  const res = await invoke(notebookHandler, {
    roomId: pin, teamId: "pinned-team", teamToken: joined.body.teamToken,
    eventId: id, stageId: "execute", templateId: "unknown", templateVersion: "2.0.0"
  });
  assert.equal(res.statusCode, 200);
  assert.equal(JSON.parse(res.body.notebook).metadata.release, "1.0.0");
  assert.equal(verifyManifest(res.body.manifest).templateVersion, "1.0.0");
  assert.equal(res.body.templateId, id);
});
