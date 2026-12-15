import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, unlinkSync, writeFileSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";

const databaseDir = mkdtempSync(join(tmpdir(), "ragtron-database-"));
const databaseFile = join(databaseDir, "round.sqlite");
process.env.COMPETITION_DB_PATH = databaseFile;
const { default: roomHandler } = await import("../api/room.js");
const { database } = await import("../db/sqlite.js");
const { roundAction } = await import("../events/ragtron/round-one.js");

after(() => {
  database.close();
  for (const suffix of ["", "-wal", "-shm"]) rmSync(databaseFile + suffix, { force: true });
  rmdirSync(databaseDir);
});

const config = { chunk_size: 240, overlap: 40, retriever: "bm25", reranker: false };

function room(body, expected = 200) {
  const res = { status(code) { this.code = code; return this; }, json(value) { this.value = value; } };
  roomHandler({ method: "POST", body }, res);
  assert.equal(res.code, expected, res.value.error);
  return res.value;
}

function create(t) {
  const { room: { pin }, hostToken } = room({ action: "create", eventId: "ragtron" }, 201);
  t.after(() => database.prepare("DELETE FROM game_rooms WHERE pin = ?").run(pin));
  const { teamToken } = room({ action: "join", pin, player: "memory-team" });
  return { host: { pin, hostToken }, team: { room: pin, player: "memory-team", teamToken } };
}

test("RAGtron accepts only authenticated submissions, rate-limits new attempts and releases scores after grading", t => {
  const kit = mkdtempSync(join(tmpdir(), "ragtron-test-kit-"));
  const files = ["manifest.json", "hidden.jsonl", "starter.zip"].map(name => join(kit, name));
  for (const file of files) writeFileSync(file, "test kit");
  const previous = process.env.RAGTRON_DATA_DIR;
  process.env.RAGTRON_DATA_DIR = kit;
  t.after(() => {
    if (previous === undefined) delete process.env.RAGTRON_DATA_DIR;
    else process.env.RAGTRON_DATA_DIR = previous;
    for (const file of files) unlinkSync(file);
    rmdirSync(kit);
  });

  const { host, team } = create(t);
  const board = () => roundAction({ action: "board", room: host.pin });
  const first = randomUUID();
  const second = randomUUID();
  const submit = (submissionId, fields = {}) => roundAction({ action: "submit", ...team, submissionId, config, ...fields });
  assert.equal(board().status, "waiting");
  assert.throws(() => roundAction({ action: "starter", ...team }), { status: 409 });
  room({ action: "start", ...host });
  assert.equal(board().status, "open");
  assert.throws(() => roundAction({ action: "starter", ...team, teamToken: "wrong" }), { status: 403 });
  assert.equal(roundAction({ action: "starter", ...team }).toString(), "test kit");
  assert.throws(() => submit(first, { config: { ...config, retriever: "unknown" } }), { status: 400 });
  assert.deepEqual(submit(first), { id: first, status: "queued" });
  assert.deepEqual(submit(first), { id: first, status: "queued" });
  assert.throws(() => submit(second), { status: 429 });

  const finishJob = database.prepare("UPDATE competition_submissions SET status = 'graded', score = ?, payload = ? WHERE id = ?");
  finishJob.run(0.5, '{"hits":75,"total":150}', first);
  assert.deepEqual(board().leaderboard, []);
  assert.equal(roundAction({ action: "receipt", ...team, submissionId: first }).score, null);
  assert.deepEqual(room({ action: "get", ...host }).room.scores, []);

  database.prepare("UPDATE competition_submissions SET submitted_at = ? WHERE id = ?").run(Date.now() - 180001, first);
  assert.equal(submit(second).status, "queued");
  assert.throws(() => roundAction({ action: "finish", room: host.pin, hostToken: "wrong" }), { status: 403 });
  assert.equal(roundAction({ action: "finish", room: host.pin, hostToken: host.hostToken }).status, "closing");
  assert.throws(() => submit(randomUUID()), { status: 409 });
  assert.deepEqual(board().leaderboard, []);

  finishJob.run(0.8, '{"hits":120,"total":150}', second);
  const final = board();
  assert.equal(final.status, "published");
  assert.deepEqual(final.leaderboard, [{ team: team.player, points: 12, hits: 120, total: 150 }]);
  assert.equal(roundAction({ action: "receipt", ...team, submissionId: second }).score.points, 12);
  assert.equal(room({ action: "get", ...host }).room.scores[0].points, 12);
  assert.equal(board().leaderboard.length, 1);
});

test("the server deadline closes a RAGtron round without a host action", t => {
  const { host } = create(t);
  room({ action: "start", ...host });
  database.prepare("UPDATE game_rooms SET started_at = ? WHERE pin = ?").run(Date.now() - 40 * 60 * 1000 - 1, host.pin);
  const result = roundAction({ action: "board", room: host.pin });
  assert.equal(result.status, "published");
  assert.deepEqual(result.leaderboard, []);
});
