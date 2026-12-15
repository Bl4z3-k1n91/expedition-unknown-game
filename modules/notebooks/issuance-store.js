import { database, transaction, logActivity } from "../../db/sqlite.js";

// Additive module-owned table; no existing room/submission schema is changed.
database.exec(`CREATE TABLE IF NOT EXISTS competition_notebook_issuances (
  notebook_id TEXT PRIMARY KEY,
  room_pin TEXT NOT NULL,
  team_id TEXT NOT NULL,
  stage_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  record TEXT NOT NULL,
  UNIQUE(room_pin, team_id, stage_id, request_id),
  FOREIGN KEY (room_pin, team_id) REFERENCES game_players(room_pin, name) ON DELETE CASCADE
);`);

const read = row => row ? JSON.parse(row.record) : null;
export const sqliteIssuanceStore = {
  transaction,
  findByRequest: ({ roomId, teamId, stageId, requestId }) => read(database.prepare(
    "SELECT record FROM competition_notebook_issuances WHERE room_pin = ? AND team_id = ? AND stage_id = ? AND request_id = ?"
  ).get(roomId, teamId, stageId, requestId)),
  get: notebookId => read(database.prepare("SELECT record FROM competition_notebook_issuances WHERE notebook_id = ?").get(notebookId)),
  insert(record) {
    database.prepare(`INSERT INTO competition_notebook_issuances
      (notebook_id, room_pin, team_id, stage_id, request_id, request_hash, issued_at, record)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(record.notebookId, record.roomId, record.teamId, record.stageId,
      record.requestId, record.requestHash, record.issuedAt, JSON.stringify(record));
    logActivity(record.roomId, record.teamId, "notebook_issued", {
      notebookId: record.notebookId, eventId: record.eventId, stage: record.stageId,
      templateId: record.templateId, templateVersion: record.templateVersion
    });
  }
};
