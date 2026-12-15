import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { database, logActivity, transaction } from "../../db/sqlite.js";
import { fail, requireHost, requireRoom, requireTeam, roomEvent } from "../../core/rooms/access.js";
import { ragtronEvent } from "./definition.js";

const eventId = ragtronEvent.id;
const stageId = "r1";
const cooldown = 180_000;
const configKeys = ["chunk_size", "overlap", "retriever", "reranker"];
const submissionPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const defaultData = fileURLToPath(new URL("../../data/private/ragtron/r1", import.meta.url));

export function dataDirectory() {
  return resolve(process.env.RAGTRON_DATA_DIR || defaultData);
}

function kitReady(directory) {
  return ["manifest.json", "starter.zip", "hidden.jsonl"].every(file => existsSync(resolve(directory, file)));
}

function requireKit() {
  const directory = dataDirectory();
  if (!kitReady(directory)) {
    fail(503, "The organizer needs to prepare the Round 1 starter kit.");
  }
  return directory;
}

function validateConfig(config) {
  if (!config || typeof config !== "object" || Object.keys(config).length !== configKeys.length ||
      !configKeys.every(key => Object.hasOwn(config, key))) {
    fail(400, "Send chunk_size, overlap, retriever, and reranker.");
  }
  const { chunk_size, overlap, retriever, reranker } = config;
  if (!Number.isInteger(chunk_size) || chunk_size < 40 || chunk_size > 600 ||
      !Number.isInteger(overlap) || overlap < 0 || overlap > Math.floor(chunk_size / 2) ||
      !["bm25", "tfidf", "hybrid"].includes(retriever) || typeof reranker !== "boolean") {
    fail(400, "The retriever configuration contains an unsupported setting.");
  }
  return JSON.stringify({ chunk_size, overlap, retriever, reranker });
}

function roundStage(room) {
  const event = roomEvent(room);
  const stage = event.stages.find(item => item.id === stageId);
  if (event.id !== eventId || !stage) fail(404, "This room does not run RAGtron Round 1.");
  return stage;
}

function submissionDeadline(room, stage) {
  return room.started_at == null ? null : room.started_at + stage.durationSeconds * 1000;
}

function releaseFor(pin) {
  return database.prepare("SELECT closed_at, published_at FROM competition_round_releases WHERE room_pin = ? AND stage_id = ?")
    .get(pin, stageId);
}

function closeRound(pin, at) {
  database.prepare("INSERT OR IGNORE INTO competition_round_releases (room_pin, stage_id, closed_at) VALUES (?, ?, ?)")
    .run(pin, stageId, at);
}

function publishIfReady(room, stage, now) {
  const release = releaseFor(room.pin);
  if (!release || release.published_at != null) return;
  const pending = database.prepare(`
    SELECT 1 FROM competition_submissions
    WHERE room_pin = ? AND event_id = ? AND stage_id = ? AND status IN ('queued', 'grading') LIMIT 1
  `).get(room.pin, eventId, stageId);
  if (pending) return;

  const best = database.prepare(`
    SELECT player_name, score, payload, submitted_at FROM (
      SELECT *, ROW_NUMBER() OVER (PARTITION BY player_name ORDER BY score DESC, submitted_at, id) AS position
      FROM competition_submissions WHERE room_pin = ? AND event_id = ? AND stage_id = ? AND status = 'graded'
    ) WHERE position = 1
  `).all(room.pin, eventId, stageId);
  const store = database.prepare(`
    INSERT INTO game_scores (room_pin, player_name, stage, score, points, max_points, status, payload,
      submitted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'published', ?, ?, ?, ?)
    ON CONFLICT (room_pin, player_name, stage) DO UPDATE SET score = excluded.score,
      points = excluded.points, max_points = excluded.max_points, status = excluded.status,
      payload = excluded.payload, submitted_at = excluded.submitted_at, updated_at = excluded.updated_at
  `);
  for (const entry of best) {
    store.run(room.pin, entry.player_name, stageId, entry.score * 100, entry.score * stage.maxPoints,
      stage.maxPoints, entry.payload, entry.submitted_at, now, now);
  }
  database.prepare("UPDATE competition_round_releases SET published_at = ? WHERE room_pin = ? AND stage_id = ?")
    .run(now, room.pin, stageId);
  logActivity(room.pin, null, "ragtron_scores_published", { stage: stageId, teams: best.length });
}

function advanceRound(room, stage, deadline, now) {
  if (deadline != null && now >= deadline) closeRound(room.pin, deadline);
  publishIfReady(room, stage, now);
  return releaseFor(room.pin);
}

function getOfficialScore(pin, player) {
  const result = database.prepare("SELECT points, payload FROM game_scores WHERE room_pin = ? AND player_name = ? AND stage = ? AND status = 'published'")
    .get(pin, player, stageId);
  return result ? { ...JSON.parse(result.payload), points: result.points } : null;
}

function roundBoard(room, stage, deadline, release) {
  const counts = database.prepare(`
    SELECT COUNT(*) AS submissions, COUNT(DISTINCT player_name) AS teams
    FROM competition_submissions WHERE room_pin = ? AND event_id = ? AND stage_id = ?
  `).get(room.pin, eventId, stageId);
  const published = release?.published_at != null;
  const leaderboard = published ? database.prepare(`
    SELECT player_name AS team, score, points, payload FROM game_scores
    WHERE room_pin = ? AND stage = ? AND status = 'published' ORDER BY score DESC, submitted_at, player_name
  `).all(room.pin, stageId).map(row => ({ team: row.team, points: row.points, ...JSON.parse(row.payload) })) : [];
  const status = published ? "published" : release ? "closing" : deadline == null ? "waiting" : "open";
  return { status, ready: kitReady(dataDirectory()), deadline: release?.closed_at ?? deadline,
    maxPoints: stage.maxPoints, ...counts, leaderboard };
}

function submit(room, player, submissionId, config, board, now) {
  if (typeof submissionId !== "string" || !submissionPattern.test(submissionId)) fail(400, "A submission ID is required.");
  const artifact = validateConfig(config);
  const existing = database.prepare("SELECT room_pin, player_name, artifact, status FROM competition_submissions WHERE id = ?")
    .get(submissionId);
  if (existing) {
    if (existing.room_pin !== room.pin || existing.player_name !== player || existing.artifact !== artifact) {
      fail(409, "This submission ID is already in use.");
    }
    return { id: submissionId, status: existing.status };
  }
  if (board.status !== "open") fail(409, "Round 1 is not accepting submissions.");
  requireKit();
  const previous = database.prepare(`
    SELECT COUNT(*) AS attempts, MAX(submitted_at) AS latest FROM competition_submissions
    WHERE room_pin = ? AND player_name = ? AND event_id = ? AND stage_id = ?
  `).get(room.pin, player, eventId, stageId);
  const remaining = previous.latest == null ? 0 : previous.latest + cooldown - now;
  if (remaining > 0) fail(429, `Try again in ${Math.ceil(remaining / 1000)} seconds.`);

  const sha = createHash("sha256").update(artifact).digest("hex");
  database.prepare(`
    INSERT INTO competition_submissions (id, room_pin, player_name, event_id, stage_id, artifact,
      content_sha256, manifest_sha256, status, attempt, submitted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, '', 'queued', ?, ?)
  `).run(submissionId, room.pin, player, eventId, stageId, artifact, sha, previous.attempts + 1, now);
  logActivity(room.pin, player, "ragtron_submission_queued", { stage: stageId, attempt: previous.attempts + 1 });
  return { id: submissionId, status: "queued" };
}

export function roundAction({ action, room: pin, player, teamToken, hostToken, submissionId, config }) {
  if (action === "starter") {
    const room = requireRoom(pin);
    requireTeam(room, player, teamToken);
    roundStage(room);
    if (room.status !== "started") fail(409, "Wait for the host to start Rebuild the Memory.");
    return readFileSync(resolve(requireKit(), "starter.zip"));
  }
  if (!["board", "finish", "submit", "receipt"].includes(action)) fail(400, "Unknown RAGtron action.");

  return transaction(() => {
    const room = requireRoom(pin);
    const stage = roundStage(room);
    if (action === "finish") requireHost(room, hostToken);
    if (action === "submit" || action === "receipt") requireTeam(room, player, teamToken);

    const now = Date.now();
    const deadline = submissionDeadline(room, stage);
    if (action === "finish") {
      if (deadline == null) fail(409, "Start Round 1 before closing it.");
      closeRound(pin, Math.min(now, deadline));
    }
    const release = advanceRound(room, stage, deadline, now);
    const board = roundBoard(room, stage, deadline, release);
    if (action === "submit") return submit(room, player, submissionId, config, board, now);
    if (action === "receipt") {
      if (submissionId != null && typeof submissionId !== "string") fail(400, "Invalid submission ID.");
      const id = submissionId ?? null;
      const receipt = database.prepare(`
        SELECT id, status FROM competition_submissions
        WHERE room_pin = ? AND event_id = ? AND stage_id = ? AND player_name = ? AND (? IS NULL OR id = ?)
        ORDER BY submitted_at DESC, attempt DESC LIMIT 1
      `).get(pin, eventId, stageId, player, id, id);
      return { submission: receipt ?? null, roundStatus: board.status,
        score: receipt && board.status === "published" ? getOfficialScore(pin, player) : null };
    }
    return board;
  });
}

export function advanceDueRounds() {
  transaction(() => {
    const rooms = database.prepare(`
      SELECT room.pin, room.started_at, room.event_id, room.event_definition
      FROM game_rooms AS room LEFT JOIN competition_round_releases AS release
        ON release.room_pin = room.pin AND release.stage_id = ?
      WHERE room.status = 'started' AND room.event_id = ? AND room.closed_at IS NULL
        AND release.published_at IS NULL
    `).all(stageId, eventId);
    const now = Date.now();
    for (const room of rooms) {
      const stage = roundStage(room);
      advanceRound(room, stage, submissionDeadline(room, stage), now);
    }
  });
}
