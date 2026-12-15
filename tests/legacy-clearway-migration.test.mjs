import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

function request(handler, req, expectedStatus) {
  const response = {
    status(code) { this.code = code; return this; },
    json(value) { this.value = value; }
  };
  handler(req, response);
  assert.equal(response.code, expectedStatus, response.value.error);
  return response.value;
}

test("a Clearway database upgrade preserves host-only room history", async t => {
  const directory = mkdtempSync(join(tmpdir(), "clearway-migration-"));
  const filename = join(directory, "clearway.sqlite");
  const previousDatabasePath = process.env.COMPETITION_DB_PATH;
  let migrated;
  t.after(() => {
    migrated?.close();
    if (previousDatabasePath === undefined) delete process.env.COMPETITION_DB_PATH;
    else process.env.COMPETITION_DB_PATH = previousDatabasePath;
    rmSync(directory, { recursive: true, force: true });
  });

  const now = Date.now();
  const pin = "123456";
  const expiredPin = "654321";
  const hostToken = "legacy-host-token";
  const team = "archive-team";
  const progress = { stage: "manual", selectedFeatures: ["vehicle_count"] };
  const legacy = new DatabaseSync(filename);
  try {
    legacy.exec(readFileSync(new URL("./fixtures/legacy-clearway.sql", import.meta.url), "utf8"));
    const insertRoom = legacy.prepare(`
      INSERT INTO game_rooms (pin, host_token, mission_seed, status, expires_at, created_at)
      VALUES (?, ?, 'seed', 'started', ?, ?)
    `);
    insertRoom.run(pin, hostToken, now + 3600000, now - 60000);
    insertRoom.run(expiredPin, "expired-host-token", now - 3600000, now - 7200000);
    legacy.prepare("INSERT INTO game_players VALUES (?, ?, ?)").run(pin, team, now);
    legacy.prepare("INSERT INTO game_progress VALUES (?, ?, ?, ?)").run(pin, team, JSON.stringify(progress), now);
    legacy.prepare("INSERT INTO game_stage_unlocks VALUES (?, 'manual', NULL, ?)").run(pin, now);
    legacy.prepare("INSERT INTO game_evaluations VALUES (?, ?, 2)").run(pin, team);
    legacy.prepare(`
      INSERT INTO game_scores (room_pin, player_name, stage, score, points, payload, submitted_at, created_at, updated_at)
      VALUES (?, ?, 'manual', 24, 12, '{"correct":12}', ?, ?, ?)
    `).run(pin, team, now, now, now);
    legacy.prepare(`
      INSERT INTO game_activity_log (room_pin, player_name, event_type, created_at)
      VALUES (?, ?, 'score_submitted', ?)
    `).run(pin, team, now);
  } finally {
    legacy.close();
  }

  process.env.COMPETITION_DB_PATH = filename;
  const { database } = await import("../db/sqlite.js");
  migrated = database;
  const { default: roomHandler } = await import("../api/room.js");
  const { default: scoresHandler } = await import("../api/scores.js");
  const postRoom = (body, status = 200) => request(roomHandler, { method: "POST", body }, status);

  const { room } = postRoom({ action: "get", pin, hostToken });
  assert.equal(room.archived, true);
  assert.equal(room.event.name, "Signal Lost: Operation Clearway");
  assert.ok(room.event.stages.some(stage => stage.id === "manual"));
  assert.deepEqual(room.players.map(player => player.name), [team]);
  assert.deepEqual(room.progress[team], progress);
  assert.deepEqual(room.stageUnlocks.global, ["manual"]);
  assert.equal(room.scores[0].score, 24);
  assert.equal(room.scores[0].points, 12);
  assert.equal(room.scores[0].correct, 12);
  assert.equal(room.activity[0].event, "score_submitted");
  assert.equal(postRoom({ action: "get", pin: expiredPin, hostToken: "expired-host-token" }).room.archived, true);

  postRoom({ action: "get", pin }, 404);
  postRoom({ action: "get", pin, hostToken: "incorrect" }, 403);
  postRoom({ action: "join", pin, player: "new-team" }, 404);
  postRoom({ action: "unlock", pin, hostToken, stage: "features" }, 404);

  const url = `/api/scores?room=${pin}`;
  const headers = { authorization: `Bearer ${hostToken}` };
  assert.equal(request(scoresHandler, { method: "GET", url, headers }, 200).scores[0].score, 24);
  request(scoresHandler, { method: "GET", url }, 404);
  request(scoresHandler, {
    method: "POST", headers, body: { room: pin, player: team, stage: "manual", payload: { score: 50 } }
  }, 404);
  assert.equal(migrated.prepare("SELECT used FROM game_evaluations WHERE room_pin = ?").get(pin).used, 2);
  assert.deepEqual(migrated.prepare("PRAGMA foreign_key_check").all(), []);
  assert.ok(migrated.prepare("PRAGMA foreign_key_list(game_scores)").all().some(key => key.table === "game_players"));

  const { room: newRoom } = postRoom({ action: "create", eventId: "synthetic-ml" }, 201);
  assert.equal(newRoom.archived, false);
  assert.notEqual(newRoom.pin, pin);
});
