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
const { advanceDueRounds, roundAction } = await import("../events/ragtron/round-one.js");
const { advanceRoundTwo, roundTwoAction, roundTwoStarter } = await import("../events/ragtron/round-two.js");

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

function useTestKit(t) {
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
}

test("RAGtron accepts only authenticated submissions, rate-limits new attempts and releases scores after grading", t => {
  useTestKit(t);
  const { host, team } = create(t);
  const join = player => ({ room: host.pin, player, teamToken: room({ action: "join", pin: host.pin, player }).teamToken });
  const other = join("other-team");
  const noSubmission = join("no-submission");
  const board = () => roundAction({ action: "board", room: host.pin });
  const first = randomUUID();
  const second = randomUUID();
  const otherId = randomUUID();
  const submit = (submissionId, fields = {}) => roundAction({ action: "submit", ...team, submissionId, config, ...fields });
  const receipt = (identity = team, fields = {}) => roundAction({ action: "receipt", ...identity, ...fields });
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
  assert.equal(receipt(team, { submissionId: first }).score, null);
  assert.equal(receipt().submission.id, first);
  assert.equal(receipt().score, null);
  assert.deepEqual(receipt(noSubmission), { submission: null, roundStatus: "open", score: null });
  assert.deepEqual(room({ action: "get", ...host }).room.scores, []);

  database.prepare("UPDATE competition_submissions SET submitted_at = ? WHERE id = ?").run(Date.now() - 180001, first);
  assert.equal(submit(second).status, "queued");
  assert.equal(submit(otherId, other).status, "queued");
  finishJob.run(0, '{"hits":0,"total":150}', otherId);
  assert.equal(receipt().submission.id, second);
  assert.deepEqual(receipt(team, { submissionId: otherId }), { submission: null, roundStatus: "open", score: null });
  assert.throws(() => roundAction({ action: "finish", room: host.pin, hostToken: "wrong" }), { status: 403 });
  assert.equal(roundAction({ action: "finish", room: host.pin, hostToken: host.hostToken }).status, "closing");
  assert.throws(() => submit(randomUUID()), { status: 409 });
  assert.deepEqual(board().leaderboard, []);

  finishJob.run(0.8, '{"hits":120,"total":150}', second);
  const final = board();
  assert.equal(final.status, "published");
  assert.deepEqual(final.leaderboard, [
    { team: team.player, points: 12, hits: 120, total: 150 },
    { team: other.player, points: 0, hits: 0, total: 150 }
  ]);
  assert.equal(receipt(team, { submissionId: second }).score.points, 12);
  assert.equal(receipt().submission.id, second);
  assert.equal(receipt().score.points, 12);
  assert.equal(receipt(other).score.points, 0);
  assert.deepEqual(receipt(noSubmission), { submission: null, roundStatus: "published", score: null });
  assert.deepEqual(receipt(team, { submissionId: otherId }), { submission: null, roundStatus: "published", score: null });
  assert.equal(room({ action: "get", ...host }).room.scores.find(score => score.player === team.player).points, 12);
  assert.equal(board().leaderboard.length, 2);
});

test("a late start gets all 40 minutes, and grading can publish after the original room expiry", t => {
  useTestKit(t);
  let clock = 1_800_000_000_000;
  t.mock.method(Date, "now", () => clock);
  const created = clock;
  const originalExpiry = created + 4 * 60 * 60 * 1000;
  const { host, team } = create(t);
  const board = () => roundAction({ action: "board", room: host.pin });
  const receipt = () => roundAction({ action: "receipt", ...team });
  const id = randomUUID();
  assert.equal(room({ action: "get", ...host }).room.expiresAt, originalExpiry);

  clock += (3 * 60 + 50) * 60 * 1000;
  const cutoff = clock + 40 * 60 * 1000;
  assert.equal(room({ action: "start", ...host }).room.expiresAt, null);
  assert.equal(board().deadline, cutoff);
  clock = cutoff - 1;
  assert.deepEqual(roundAction({ action: "submit", ...team, submissionId: id, config }), { id, status: "queued" });
  clock = cutoff;
  assert.throws(() => roundAction({ action: "submit", ...team, submissionId: randomUUID(), config }), { status: 409 });
  advanceDueRounds();
  assert.equal(board().status, "closing");
  assert.equal(receipt().score, null);

  clock += 120_000;
  database.prepare("UPDATE competition_submissions SET status = 'graded', score = 0, payload = ? WHERE id = ?")
    .run('{"hits":0,"total":150}', id);
  advanceDueRounds();
  assert.equal(board().status, "published");
  assert.deepEqual(board().leaderboard, [{ team: team.player, points: 0, hits: 0, total: 150 }]);
  assert.equal(receipt().submission.id, id);
  assert.equal(receipt().score.points, 0);
  const retentionEnd = clock + 4 * 60 * 60 * 1000;
  assert.equal(room({ action: "get", ...host }).room.expiresAt, retentionEnd);
  clock = retentionEnd - 1;
  assert.equal(board().status, "published");
  clock++;
  assert.throws(board, { status: 404 });
  assert.throws(receipt, { status: 404 });
});

test("waiting-room expiry and explicit host close still stop RAGtron access", t => {
  let clock = 1_800_000_000_000;
  t.mock.method(Date, "now", () => clock);
  const waiting = create(t);
  const active = create(t);
  room({ action: "start", ...active.host });
  clock += 4 * 60 * 60 * 1000;
  room({ action: "start", ...waiting.host }, 404);
  room({ action: "close", ...active.host });
  advanceDueRounds();
  assert.throws(() => roundAction({ action: "board", room: active.host.pin }), { status: 404 });
  assert.throws(() => roundAction({ action: "receipt", ...active.team }), { status: 404 });
  assert.equal(database.prepare("SELECT 1 FROM competition_round_releases WHERE room_pin = ?").get(active.host.pin), undefined);
  assert.ok(database.prepare("SELECT 1 FROM game_rooms WHERE pin = ?").get(active.host.pin));
});

test("the server deadline closes a RAGtron round without a host action", t => {
  const { host } = create(t);
  room({ action: "start", ...host });
  database.prepare("UPDATE game_rooms SET started_at = ? WHERE pin = ?").run(Date.now() - 40 * 60 * 1000 - 1, host.pin);
  const result = roundAction({ action: "board", room: host.pin });
  assert.equal(result.status, "published");
  assert.deepEqual(result.leaderboard, []);
});

test("the Round 2 starter requires a team unlock after Round 1 and closes after 45 minutes", async t => {
  const { host, team } = create(t);
  await assert.rejects(roundTwoStarter(team), { status: 409 });
  room({ action: "start", ...host });
  await assert.rejects(roundTwoStarter(team), { status: 403 });
  room({ action: "unlock", stage: "r2", ...host });
  await assert.rejects(roundTwoStarter(team), { status: 409, message: /Rebuild the Memory results/ });
  await assert.rejects(roundTwoStarter({ ...team, teamToken: "incorrect" }), { status: 403 });

  assert.equal(roundAction({ action: "finish", room: host.pin, hostToken: host.hostToken }).status, "published");
  const past = Date.now() - 45 * 60 * 1000 - 1;
  database.prepare("UPDATE competition_round_releases SET published_at = ? WHERE room_pin = ? AND stage_id = 'r1'").run(past, host.pin);
  database.prepare("UPDATE game_stage_unlocks SET unlocked_at = ? WHERE room_pin = ? AND stage = 'r2'").run(past, host.pin);
  await assert.rejects(roundTwoStarter(team), { status: 409, message: /has ended/ });
});

test("Round 2 hints are charged once and the score is held until grading finishes", t => {
  const { host, team } = create(t);
  room({ action: "start", ...host });
  roundAction({ action: "finish", room: host.pin, hostToken: host.hostToken });
  room({ action: "unlock", stage: "r2", ...host });
  const id = randomUUID();
  const submit = submissionId => roundTwoAction({ action: "submit", ...team, submissionId,
    sources: { "documents.py": "# documents", "chunks.py": "# chunks", "encoding.py": "# encoding" } });
  const previous = process.env.RAGTRON_R2_IMAGE;
  t.after(() => {
    if (previous === undefined) delete process.env.RAGTRON_R2_IMAGE;
    else process.env.RAGTRON_R2_IMAGE = previous;
  });
  delete process.env.RAGTRON_R2_IMAGE;
  assert.throws(() => submit(id), { status: 503 });
  process.env.RAGTRON_R2_IMAGE = "round-two-test";

  assert.equal(roundTwoAction({ action: "hint", ...team, check: "E1" }).charged, 3);
  assert.equal(roundTwoAction({ action: "hint", ...team, check: "E1" }).charged, 0);
  assert.equal(submit(id).status, "queued");
  assert.equal(submit(id).status, "queued");
  assert.throws(() => submit(randomUUID()), { status: 429 });
  assert.equal(roundTwoAction({ action: "finish", room: host.pin, hostToken: host.hostToken }).status, "closing");
  assert.throws(() => roundTwoAction({ action: "hint", ...team, check: "E2" }), { status: 409 });
  assert.equal(roundTwoAction({ action: "receipt", ...team }).score, null);
  database.prepare("UPDATE competition_submissions SET status = 'graded', score = 1, payload = ? WHERE id = ?")
    .run('{"rawScore":100,"checksPassed":8}', id);
  advanceRoundTwo();
  const board = roundTwoAction({ action: "board", room: host.pin });
  assert.equal(board.status, "published");
  assert.deepEqual(board.leaderboard, [{ team: team.player, points: 19.4, rawScore: 100, checksPassed: 8, hintCost: 3 }]);
  assert.equal(roundTwoAction({ action: "receipt", ...team }).score.points, 19.4);
});
