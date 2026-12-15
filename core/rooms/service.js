import { randomInt, randomUUID } from "node:crypto";
import { database, logActivity, transaction } from "../../db/sqlite.js";
import { getEvent, listEvents } from "../../events/index.js";
import "../../modules/datasets/index.js";
import { getDataset } from "../../modules/datasets/dataset-registry.js";
import { initialUnlockedStages } from "../stages/engine.js";
import { digest, fail, issueToken, requireHost, requireMember, requireRoom, requireTeam, roomEvent, teamName } from "./access.js";
import { roomView } from "./view.js";

const lifetimeMs = 4 * 60 * 60 * 1000;

function allocatePin() {
  const exists = database.prepare("SELECT 1 FROM game_rooms WHERE pin = ?");
  for (let attempt = 0; attempt < 100; attempt++) {
    const pin = String(randomInt(100000, 1_000_000));
    if (!exists.get(pin)) return pin;
  }
  fail(503, "Unable to allocate a room PIN");
}

function createRoom(eventId) {
  if (!listEvents().some(event => event.id === eventId)) fail(400, "Registered eventId required");
  const event = getEvent(eventId);
  const dataset = event.datasetId ? getDataset(event.datasetId, event.datasetVersion || null) : null;
  const pin = allocatePin();
  const hostToken = issueToken();
  const now = Date.now();
  database.prepare(`
    INSERT INTO game_rooms (pin, host_token, mission_seed, event_id, dataset_version, event_definition, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(pin, "sha256:" + digest(hostToken), randomUUID(), eventId, dataset?.version || null, JSON.stringify(event), now + lifetimeMs, now);

  for (const stage of initialUnlockedStages(eventId)) {
    database.prepare(`
      INSERT INTO game_stage_unlocks (room_pin, stage, player_name, unlocked_at) VALUES (?, ?, NULL, ?)
    `).run(pin, stage, now);
  }
  database.prepare(`
    INSERT OR REPLACE INTO competition_events (id, version, definition, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(eventId, event.version, JSON.stringify(event), now, now);
  logActivity(pin, null, "room_created", { eventId, eventVersion: event.version });
  return { room: roomView(requireRoom(pin), { host: true }), hostToken };
}

function join(room, name) {
  const player = teamName(name);
  const result = database.prepare(`
    INSERT OR IGNORE INTO game_players (room_pin, name, joined_at) VALUES (?, ?, ?)
  `).run(room.pin, player, Date.now());
  if (!result.changes) fail(409, "Team already joined. Resume in the original tab.");
  const teamToken = issueToken();
  database.prepare(`
    INSERT INTO team_sessions (room_pin, player_name, token_hash) VALUES (?, ?, ?)
  `).run(room.pin, player, digest(teamToken));
  logActivity(room.pin, player, room.status === "started" ? "player_joined_live_room" : "player_joined");
  return { room: roomView(room, { player }), player, teamToken };
}

function unlock(room, stage, player = null) {
  if (!roomEvent(room).stages.some(item => item.id === stage)) fail(400, "Invalid stage");
  if (player !== null) requireMember(room, player);
  // SQLite allows multiple NULL values in a composite key for global unlocks.
  const existing = database.prepare(`
    SELECT 1 FROM game_stage_unlocks WHERE room_pin = ? AND stage = ? AND player_name IS ?
  `).get(room.pin, stage, player);
  if (existing) return;
  database.prepare(`
    INSERT INTO game_stage_unlocks (room_pin, stage, player_name, unlocked_at) VALUES (?, ?, ?, ?)
  `).run(room.pin, stage, player, Date.now());
  logActivity(room.pin, player, "stage_unlocked", { stage, eventId: room.event_id });
}

function hostAction(room, { action, hostToken, stage, player }) {
  requireHost(room, hostToken);
  const now = Date.now();
  if (action === "close") {
    database.prepare("UPDATE game_rooms SET expires_at = ?, closed_at = ? WHERE pin = ?").run(now, now, room.pin);
    logActivity(room.pin, null, "room_closed");
    return { closed: true, pin: room.pin };
  }
  if (action === "start" && room.status === "lobby") {
    database.prepare("UPDATE game_rooms SET status = 'started', started_at = ? WHERE pin = ?").run(now, room.pin);
    logActivity(room.pin, null, "room_started", { eventId: room.event_id });
  }
  if (action === "unlock") unlock(room, stage, player);
  return { room: roomView(requireRoom(room.pin), { host: true }) };
}

function teamAction(room, { action, player, teamToken, progress }) {
  requireTeam(room, player, teamToken);
  if (action === "saveProgress") {
    if (!progress || typeof progress !== "object" || Array.isArray(progress)) fail(400, "Progress object required");
    database.prepare(`
      INSERT INTO game_progress (room_pin, player_name, payload, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(room_pin, player_name) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at
    `).run(room.pin, player, JSON.stringify(progress), Date.now());
  }
  return { room: roomView(room, { player }) };
}

export function roomAction(body) {
  if (body.action === "get") {
    if (body.hostToken !== undefined) {
      const room = requireRoom(body.pin, { includeArchive: true });
      requireHost(room, body.hostToken);
      return { room: roomView(room, { host: true }) };
    }
    const room = requireRoom(body.pin);
    if (body.player !== undefined || body.teamToken !== undefined) return teamAction(room, body);
    return { room: roomView(room) };
  }
  return transaction(() => {
    if (body.action === "create") return createRoom(body.eventId);
    const room = requireRoom(body.pin);
    switch (body.action) {
      case "join": return join(room, body.player);
      case "reconnect":
      case "saveProgress": return teamAction(room, body);
      case "start":
      case "unlock":
      case "close": return hostAction(room, body);
      default: fail(400, "Unknown room action");
    }
  });
}
