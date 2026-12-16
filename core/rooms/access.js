import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { getEvent } from "../../events/index.js";
import { database } from "../../db/sqlite.js";

export const roomLifetimeMs = 4 * 60 * 60 * 1000;

export function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

export function digest(token) {
  return createHash("sha256").update(token).digest("hex");
}

export function issueToken() {
  return randomBytes(32).toString("base64url");
}

function verify(token, hash) {
  if (token == null || token === "") fail(401, "Session token required");
  if (typeof token !== "string" || !hash || !/^[a-f0-9]{64}$/.test(hash)) {
    fail(403, "Invalid session for this room");
  }
  if (!timingSafeEqual(Buffer.from(digest(token), "hex"), Buffer.from(hash, "hex"))) {
    fail(403, "Invalid session for this room");
  }
}

export function requireRoom(pin) {
  if (typeof pin !== "string" || !/^\d{6}$/.test(pin)) fail(400, "Six-digit room PIN required");
  const room = database.prepare(`
    SELECT room.pin, room.status, room.mission_seed, room.host_token, room.expires_at, room.event_id,
           room.dataset_version, room.event_definition, room.started_at, room.closed_at, release.published_at,
           round_two.published_at AS round_two_published_at,
           EXISTS (SELECT 1 FROM game_stage_unlocks AS unlock WHERE unlock.room_pin = room.pin AND unlock.stage = 'r2') AS round_two_unlocked
    FROM game_rooms AS room
    LEFT JOIN competition_round_releases AS release
      ON room.event_id = 'ragtron' AND release.room_pin = room.pin AND release.stage_id = 'r1'
    LEFT JOIN competition_round_releases AS round_two
      ON room.event_id = 'ragtron' AND round_two.room_pin = room.pin AND round_two.stage_id = 'r2'
    WHERE room.pin = ?
  `).get(pin);
  if (!room || room.closed_at != null) fail(404, "Room not found");
  const expiresAt = roomExpiry(room);
  if (expiresAt != null && expiresAt <= Date.now()) fail(404, "Room not found");
  return room;
}

export function roomExpiry(room) {
  if (room.event_id !== "ragtron" || room.status !== "started") return room.expires_at;
  const publishedAt = room.round_two_unlocked ? room.round_two_published_at : room.published_at;
  return publishedAt == null ? null : publishedAt + roomLifetimeMs;
}

// Older databases have no per-room snapshot. Only those rooms need the registry fallback.
export function roomEvent(room) {
  return room.event_definition ? JSON.parse(room.event_definition) : getEvent(room.event_id);
}

export function requireHost(room, token) {
  // Rooms created before token hashing stored the original UUID.
  const stored = room.host_token;
  verify(token, stored.startsWith("sha256:") ? stored.slice(7) : digest(stored));
}

export function teamName(value) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,20}$/.test(value)) {
    fail(400, "Use 1–20 letters, digits, underscores or hyphens for the team name");
  }
  return value;
}

export function requireMember(room, player) {
  teamName(player);
  if (!database.prepare("SELECT 1 FROM game_players WHERE room_pin = ? AND name = ?").get(room.pin, player)) {
    fail(404, "Team not found in this room");
  }
}

export function requireTeam(room, player, token) {
  teamName(player);
  const session = database.prepare(
    "SELECT token_hash FROM team_sessions WHERE room_pin = ? AND player_name = ?"
  ).get(room.pin, player);
  verify(token, session?.token_hash);
}

export function requireTeamStage(pin, player, token, stage) {
  const room = requireRoom(pin);
  requireTeam(room, player, token);
  if (room.status !== "started") fail(409, "Game is not active");
  if (typeof stage !== "string" || !stage) fail(400, "Stage required");
  const unlocked = database.prepare(`
    SELECT 1 FROM game_stage_unlocks
    WHERE room_pin = ? AND stage = ? AND (player_name IS NULL OR player_name = ?)
  `).get(pin, stage, player);
  if (!unlocked) fail(403, "Stage is locked for this team");
  return room;
}
