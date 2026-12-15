import { database, logActivity, transaction } from "../../db/sqlite.js";
import { fail, requireTeamStage, roomEvent } from "../../core/rooms/access.js";
import { clearwayEvent } from "./definition.js";

const stageId = clearwayEvent.stages[0].id;
const candidates = [
  "JTU7_stream_A_core_20260314_0314_gen1.csv",
  "JTU7_stream_A_core_20260314_0314_gen2.csv",
  "JTU7_stream_A_core_20260314_0314_gen3.csv",
  "JTU7_stream_A_core_20260314_0314_gen3_COPY.csv",
  "JTU7_stream_B_context_20260314_0314_gen3.csv",
  "JTU7_stream_B_context_20260315_0314_gen3.csv",
  "JTU7_stream_C_labels_20260314_0314_gen3.csv",
  "JTU7_stream_C_labels_20260314_0314_gen3_partial.csv",
  "JTU9_stream_A_core_20260314_0314_gen3.csv",
  "camera_diag_backup_2025.csv",
  "weather_export_legacy_2024Q1.csv",
  "traffic/backup_feature_list.json"
];
const required = new Set([
  "JTU7_stream_A_core_20260314_0314_gen3.csv",
  "JTU7_stream_B_context_20260314_0314_gen3.csv",
  "JTU7_stream_C_labels_20260314_0314_gen3.csv"
]);

function recordResult({ pin, player, status, score, elapsedSeconds, submittedAt }) {
  database.prepare(`
    INSERT INTO game_scores (room_pin, player_name, stage, score, points, max_points,
      time_taken_seconds, status, payload, submitted_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 100, ?, ?, ?, ?, ?, ?)
  `).run(pin, player, stageId, score, score, elapsedSeconds, status,
    JSON.stringify({ passed: status === "completed" }), submittedAt, submittedAt, submittedAt);
  logActivity(pin, player, "archive_reconstruction_finished", { stage: stageId, status, score });
  return { status, score, timeTakenSeconds: elapsedSeconds };
}

export function handleArchiveRound({ room: pin, player, teamToken, action, files }) {
  if (action !== "get" && action !== "submit") fail(400, "Choose get or submit.");

  return transaction(() => {
    const room = requireTeamStage(pin, player, teamToken, stageId, { allowLobby: action === "get" });
    const event = roomEvent(room);
    if (event.id !== clearwayEvent.id) fail(404, "Archive Reconstruction is unavailable for this room.");
    if (room.status === "lobby") return { status: "waiting" };

    const previous = database.prepare(`
      SELECT status, score, time_taken_seconds AS timeTakenSeconds FROM game_scores
      WHERE room_pin = ? AND player_name = ? AND stage = ?
    `).get(pin, player, stageId);
    if (previous) return previous;

    const stage = event.stages.find(stage => stage.id === stageId);
    const { started_at: startedAt } = database.prepare("SELECT started_at FROM game_rooms WHERE pin = ?").get(pin);
    if (startedAt == null) fail(409, "The room has no recorded start time.");
    const now = Date.now();
    const deadline = startedAt + stage.durationSeconds * 1000;
    if (now >= deadline) {
      return recordResult({ pin, player, status: "expired", score: 0, elapsedSeconds: stage.durationSeconds, submittedAt: now });
    }
    if (action === "get") {
      return { status: "open", candidates, selectionCount: required.size, serverTime: now, deadline };
    }
    if (!Array.isArray(files) || files.length !== required.size || new Set(files).size !== required.size) {
      fail(400, `Choose exactly ${required.size} different archive fragments.`);
    }
    if (!files.every(file => required.has(file))) fail(422, "The fragments do not form the incident archive. Check the recovery notes and try again.");

    return recordResult({ pin, player, status: "completed", score: 100,
      elapsedSeconds: Math.floor((now - startedAt) / 1000), submittedAt: now });
  });
}
