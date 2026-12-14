import { clean, json } from "./_gateway.js";
import { database, logActivity, transaction } from "../db/sqlite.js";
import { getEvent } from "../events/index.js";

export default function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "POST required" });
  const body = req.body || {};
  const room = clean(body.room, 16), player = clean(body.player, 20), stage = clean(body.stage, 64), resource = clean(body.resource, 32);
  const amount = Number(body.amount);
  const reservationId = typeof body.reservationId === "string" ? body.reservationId.trim().slice(0, 128) : "";
  if (!room || !player || !stage || !resource || !Number.isInteger(amount) || amount <= 0 || !reservationId) return json(res, 400, { error: "room, player, stage, resource, positive amount and reservationId are required" });
  try {
    const roomRow = database.prepare("SELECT pin, status, event_id, expires_at FROM game_rooms WHERE pin = ?").get(room);
    if (!roomRow || roomRow.expires_at <= Date.now()) return json(res, 404, { error: "Room not found" });
    if (roomRow.status !== "started") return json(res, 409, { error: "Game is not active" });
    if (!database.prepare("SELECT 1 FROM game_players WHERE room_pin = ? AND name = ?").get(room, player)) return json(res, 409, { error: "Player is not in this room" });
    const event = getEvent(roomRow.event_id);
    const stageDefinition = event.stages.find(item => item.id === stage);
    if (!stageDefinition) return json(res, 400, { error: "Unknown stage" });
    const existing = database.prepare("SELECT 1 FROM competition_resource_ledger WHERE room_pin = ? AND player_name = ? AND event_id = ? AND stage_id = ? AND reservation_id = ?").get(room, player, event.id, stage, reservationId);
    if (existing) return json(res, 200, { reservationId, status: "already-reserved" });
    const limit = Number(event.budgets?.[resource]);
    if (!Number.isFinite(limit) || limit < 0) return json(res, 400, { error: "Resource limit is not configured" });
    const result = transaction(() => {
      const spent = database.prepare("SELECT COALESCE(SUM(amount), 0) AS spent FROM competition_resource_ledger WHERE room_pin = ? AND player_name = ? AND event_id = ? AND stage_id = ? AND resource = ?").get(room, player, event.id, stage, resource).spent;
      if (spent + amount > limit) throw Object.assign(new Error(`Resource budget exceeded: ${spent + amount}/${limit}`), { status: 409 });
      database.prepare(`INSERT INTO competition_resource_ledger (room_pin, player_name, event_id, stage_id, reservation_id, resource, amount, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(room, player, event.id, stage, reservationId, resource, amount, Date.now());
      logActivity(room, player, "resource_reserved", { stage, resource, amount, reservationId });
    });
    return json(res, 201, { reservationId, resource, amount, status: "reserved" });
  } catch (error) {
    return json(res, error.status || 409, { error: error.message });
  }
}
