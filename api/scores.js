import { requireHost, requireMember, requireRoom } from "../core/rooms/access.js";
import { json } from "./_gateway.js";
import { database, logActivity, transaction } from "../db/sqlite.js";
import "../events/index.js";
import { getEvent } from "../events/index.js";

const numeric = value => value === undefined || value === null || value === "" ? null : Number(value);
const decode = row => ({
  ...JSON.parse(row.payload),
  room: row.room_pin,
  player: row.player_name,
  stage: row.stage,
  score: row.score,
  points: row.points,
  maxPoints: row.max_points,
  credits: row.credits,
  timeTakenSeconds: row.time_taken_seconds,
  status: row.status,
  submittedAt: row.submitted_at,
  createdAt: row.created_at,
  updatedAt: row.updated_at
});

export default function handler(req, res) {
  const body = req.body || {};
  const url = new URL(req.url || "/api/scores", "http://localhost");
  if (!["GET", "POST"].includes(req.method)) return json(res, 405, { error: "GET or POST required" });
  res.setHeader?.("Cache-Control", "no-store");
  const room = req.method === "GET" ? url.searchParams.get("room") : body.room;
  const bearer = req.headers?.authorization?.match(/^Bearer (\S+)$/i)?.[1];
  let roomRow;
  try {
    roomRow = requireRoom(room);
    requireHost(roomRow, req.method === "GET" ? bearer : body.hostToken ?? bearer);
    if (req.method === "POST") requireMember(roomRow, body.player);
  } catch (error) {
    return json(res, error.status || 500, { error: error.status ? error.message : "Score authorization failed" });
  }

  if (req.method === "GET") {
    const stage = url.searchParams.get("stage");
    const rows = database.prepare(`SELECT * FROM game_scores WHERE room_pin = ? ${stage ? "AND stage = ?" : ""} ORDER BY stage, updated_at, player_name`).all(...(stage ? [room, stage] : [room]));
    const activity = database.prepare("SELECT id, player_name AS player, event_type AS event, payload, created_at AS createdAt FROM game_activity_log WHERE room_pin = ? ORDER BY id DESC LIMIT 500").all(room).map(row => ({ ...row, payload: JSON.parse(row.payload) }));
    return json(res, 200, { room, scores: rows.map(decode), activity });
  }

  const { player, stage, payload } = body;
  let event;
  try {
    event = getEvent(roomRow.event_id);
  } catch (error) {
    return json(res, 409, { error: error.message });
  }
  const eventStages = event.stages.map(item => item.id);
  if (!player || !eventStages.includes(stage) || !payload || typeof payload !== "object" || Array.isArray(payload)) return json(res, 400, { error: "room, player, valid event stage, and score payload are required" });
  const now = Date.now();
  const record = {
    score: numeric(payload.score),
    points: numeric(payload.points),
    maxPoints: numeric(payload.maxPoints),
    credits: numeric(payload.credits),
    timeTakenSeconds: numeric(payload.timeTakenSeconds),
    status: payload.status == null ? null : String(payload.status).slice(0, 40)
  };
  transaction(() => {
    database.prepare(`INSERT INTO game_scores (room_pin, player_name, stage, score, points, max_points, credits, time_taken_seconds, status, payload, submitted_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(room_pin, player_name, stage) DO UPDATE SET score = excluded.score, points = excluded.points, max_points = excluded.max_points, credits = excluded.credits, time_taken_seconds = excluded.time_taken_seconds, status = excluded.status, payload = excluded.payload, submitted_at = excluded.submitted_at, updated_at = excluded.updated_at`).run(room, player, stage, record.score, record.points, record.maxPoints, record.credits, record.timeTakenSeconds, record.status, JSON.stringify(payload), now, now, now);
    logActivity(room, player, "score_submitted", { stage, payload });
  });
  const row = database.prepare("SELECT * FROM game_scores WHERE room_pin = ? AND player_name = ? AND stage = ?").get(room, player, stage);
  return json(res, 200, { score: decode(row) });
}