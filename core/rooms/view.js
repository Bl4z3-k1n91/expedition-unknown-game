import { database } from "../../db/sqlite.js";
import { legacyRoomEvent } from "../../events/index.js";
import { isArchivedRoom, roomEvent } from "./access.js";

export function roomView(room, { host = false, player = null } = {}) {
  const archived = isArchivedRoom(room);
  const event = archived ? legacyRoomEvent : roomEvent(room);
  const datasetVersion = room.dataset_version || event.datasetVersion || null;
  const view = {
    pin: room.pin,
    status: room.status,
    archived,
    expiresAt: room.expires_at,
    eventId: event.id,
    datasetVersion,
    event: {
      id: event.id, name: event.name, version: event.version,
      datasetId: event.datasetId, datasetVersion, stages: event.stages
    },
    players: [],
    stageUnlocks: { global: [], players: Object.create(null) },
    progress: {},
    scores: [],
    activity: []
  };
  if (!host && !player) return view;

  view.missionSeed = room.mission_seed;
  const params = host ? [room.pin] : [room.pin, player];
  const progress = database.prepare(`
    SELECT player_name, payload FROM game_progress
    WHERE room_pin = ? ${host ? "" : "AND player_name = ?"}
  `).all(...params);
  view.progress = Object.fromEntries(progress.map(row => [row.player_name, JSON.parse(row.payload)]));

  const unlocks = database.prepare(`
    SELECT stage, player_name FROM game_stage_unlocks
    WHERE room_pin = ? ${host ? "" : "AND (player_name IS NULL OR player_name = ?)"}
    ORDER BY unlocked_at
  `).all(...params);
  for (const row of unlocks) {
    if (row.player_name === null) view.stageUnlocks.global.push(row.stage);
    else (view.stageUnlocks.players[row.player_name] ||= []).push(row.stage);
  }
  if (!host) return view;

  view.players = database.prepare(
    "SELECT name, joined_at AS joinedAt FROM game_players WHERE room_pin = ? ORDER BY joined_at"
  ).all(room.pin);
  view.scores = database.prepare(`
    SELECT stage, player_name AS player, score, points, max_points AS maxPoints, credits,
           time_taken_seconds AS timeTakenSeconds, status, payload,
           submitted_at AS submittedAt, updated_at AS updatedAt
    FROM game_scores WHERE room_pin = ? ORDER BY stage, updated_at, player_name
  `).all(room.pin).map(row => ({ ...JSON.parse(row.payload), ...row }));
  view.activity = database.prepare(`
    SELECT id, player_name AS player, event_type AS event, payload, created_at AS createdAt
    FROM game_activity_log WHERE room_pin = ? ORDER BY id DESC LIMIT 500
  `).all(room.pin).map(row => ({ ...row, payload: JSON.parse(row.payload) }));
  return view;
}
