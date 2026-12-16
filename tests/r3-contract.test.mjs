import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";

const directory = mkdtempSync(join(tmpdir(), "ragtron-r3-contract-"));
process.env.COMPETITION_DB_PATH = join(directory, "test.sqlite");
const { getEvent } = await import("../events/index.js");
const { database } = await import("../db/sqlite.js");

after(() => { database.close(); rmSync(directory, { recursive: true, force: true }); });

test("RAGtron declares the ordered Round 2 and Round 3 contracts", () => {
  const stages = getEvent("ragtron").stages;
  assert.deepEqual(stages.map(stage => stage.id), ["r1", "r2", "r3"]);
  assert.deepEqual(stages.find(stage => stage.id === "r3"), {
    id: "r3", name: "Hallucination Court", durationSeconds: 45 * 60, maxPoints: 20, dependencies: ["r2"],
  });
});

test("Round 3 persistence tables and indexes are created idempotently", () => {
  const roundColumns = database.prepare("PRAGMA table_info(ragtron_r3_rounds)").all().map(column => column.name);
  const submissionColumns = database.prepare("PRAGMA table_info(ragtron_r3_submissions)").all().map(column => column.name);
  assert.deepEqual(roundColumns, ["room_pin", "started_at", "closed_at", "ready_at", "published_at"]);
  for (const column of ["id", "room_pin", "player_name", "kind", "artifact_path", "artifact_sha256", "artifact_bytes", "config_json", "status", "score", "payload", "created_at", "updated_at"]) assert.ok(submissionColumns.includes(column));
  const indexes = database.prepare("PRAGMA index_list(ragtron_r3_submissions)").all().map(index => index.name);
  assert.ok(indexes.includes("ragtron_r3_submissions_queue_idx"));
  assert.ok(indexes.includes("ragtron_r3_submissions_team_idx"));
});
