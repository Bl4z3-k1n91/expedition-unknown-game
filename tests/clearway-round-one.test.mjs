import assert from "node:assert/strict";
import test from "node:test";
import archiveHandler from "../api/clearway-archive.js";
import roomHandler from "../api/room.js";
import { database } from "../db/sqlite.js";

const correctFiles = [
  "JTU7_stream_A_core_20260314_0314_gen3.csv",
  "JTU7_stream_B_context_20260314_0314_gen3.csv",
  "JTU7_stream_C_labels_20260314_0314_gen3.csv"
];

function post(handler, body, expectedStatus = 200) {
  const response = {
    status(code) { this.code = code; return this; },
    json(value) { this.value = value; }
  };
  handler({ method: "POST", body }, response);
  assert.equal(response.code, expectedStatus, response.value.error);
  return response.value;
}

function createRoom(t) {
  const { room, hostToken } = post(roomHandler, { action: "create", eventId: "clearway" }, 201);
  t.after(() => database.prepare("DELETE FROM game_rooms WHERE pin = ?").run(room.pin));
  return { room, hostToken };
}

function join(pin, player) {
  const { teamToken } = post(roomHandler, { action: "join", pin, player });
  return { room: pin, player, teamToken };
}

test("Clearway teams reconstruct the archive and the host sees one server-awarded score", t => {
  const { room, hostToken } = createRoom(t);
  const { pin } = room;
  const alpha = join(pin, "alpha");
  const beta = join(pin, "beta");
  assert.equal(room.event.stages[0].workspace, "archive-reconstruction");
  assert.deepEqual(post(archiveHandler, { action: "get", ...alpha }), { status: "waiting" });
  post(archiveHandler, { action: "submit", ...alpha, files: correctFiles }, 409);
  post(archiveHandler, { action: "get", ...alpha, teamToken: beta.teamToken }, 403);

  post(roomHandler, { action: "start", pin, hostToken });
  const open = post(archiveHandler, { action: "get", ...alpha });
  assert.equal(open.status, "open");
  assert.equal(open.selectionCount, 3);
  assert.equal(open.candidates.length, 12);
  assert.ok(correctFiles.every(file => open.candidates.includes(file)));
  assert.ok(open.deadline > open.serverTime);
  assert.equal(open.deadline, post(archiveHandler, { action: "get", ...beta }).deadline);

  post(archiveHandler, { action: "submit", ...alpha, files: [correctFiles[0], correctFiles[0], correctFiles[1]] }, 400);
  post(archiveHandler, { action: "submit", ...alpha, files: [...correctFiles.slice(0, 2), "camera_diag_backup_2025.csv"] }, 422);
  assert.deepEqual(post(roomHandler, { action: "get", pin, hostToken }).room.scores, []);

  const result = post(archiveHandler, { action: "submit", ...alpha, files: correctFiles.toReversed(), timeTakenSeconds: 800 });
  assert.equal(result.status, "completed");
  assert.equal(result.score, 100);
  assert.ok(result.timeTakenSeconds < 800);
  assert.deepEqual({ ...post(archiveHandler, { action: "get", ...alpha }) }, result);
  assert.deepEqual({ ...post(archiveHandler, { action: "submit", ...alpha, files: correctFiles }) }, result);
  assert.equal(post(archiveHandler, { action: "get", ...beta }).status, "open");

  const host = post(roomHandler, { action: "get", pin, hostToken }).room;
  assert.equal(host.scores.length, 1);
  assert.equal(host.scores[0].player, alpha.player);
  assert.equal(host.scores[0].points, 100);
  assert.equal(host.activity.filter(item => item.event === "archive_reconstruction_finished").length, 1);
});

test("a valid archive arriving after the host's fifteen-minute deadline scores zero", t => {
  const { room: { pin }, hostToken } = createRoom(t);
  const alpha = join(pin, "alpha");
  post(roomHandler, { action: "start", pin, hostToken });
  database.prepare("UPDATE game_rooms SET started_at = ? WHERE pin = ?").run(Date.now() - 900001, pin);

  const result = post(archiveHandler, { action: "submit", ...alpha, files: correctFiles, timeTakenSeconds: 5 });
  assert.deepEqual(result, { status: "expired", score: 0, timeTakenSeconds: 900 });
  assert.deepEqual({ ...post(archiveHandler, { action: "get", ...alpha }) }, result);
  const host = post(roomHandler, { action: "get", pin, hostToken }).room;
  assert.equal(host.scores[0].status, "expired");
  assert.equal(host.scores[0].points, 0);
});
