import { createHash, createHmac } from "node:crypto";
import { database, logActivity, transaction } from "../../db/sqlite.js";
import { fail, requireHost, requireRoom, requireTeam, requireTeamStage, roomEvent } from "../../core/rooms/access.js";
import { runArenaPython } from "./python.js";

const files = ["documents.py", "chunks.py", "encoding.py"];
const hints = {
  E1: "Compare the current records with the cached snapshot. A document can change without the number of records changing.",
  E2: "Normalize the category on both sides of the comparison.",
  E3: "The encoder expects an explicit role prefix for both inputs.",
  E4: "Use the budget the caller passes instead of a fixed cutoff.",
  M1: "Reject overlaps greater than or equal to the window size before computing the step.",
  M2: "Use ranked positions against the same zero-based chunk list.",
  M3: "Normalize the dot product by both vector lengths and handle zero vectors.",
  H1: "Check both the record's active status and its publisher when selecting archive entries."
};

function stageFor(room) {
  const event = roomEvent(room);
  const stage = event.stages.find(item => item.id === "r2");
  if (event.id !== "ragtron" || !stage) fail(404, "This room does not run Find the Sabotage.");
  return stage;
}

function roundOnePublication(pin) {
  return database.prepare("SELECT published_at FROM competition_round_releases WHERE room_pin = ? AND stage_id = 'r1'")
    .get(pin)?.published_at;
}

function release(pin) {
  return database.prepare("SELECT closed_at, published_at FROM competition_round_releases WHERE room_pin = ? AND stage_id = 'r2'").get(pin);
}

function teamWindow({ room: pin, player, teamToken }, now) {
  const room = requireTeamStage(pin, player, teamToken, "r2");
  const stage = stageFor(room);
  const published = roundOnePublication(pin);
  if (published == null) fail(409, "Wait for the Rebuild the Memory results before starting Round 2.");
  const { unlockAt } = database.prepare(`
    SELECT MIN(unlocked_at) AS unlockAt FROM game_stage_unlocks
    WHERE room_pin = ? AND stage = 'r2' AND (player_name IS NULL OR player_name = ?)
  `).get(pin, player);
  const deadline = Math.max(unlockAt, published) + stage.durationSeconds * 1000;
  if (now >= deadline || release(pin)) fail(409, "Find the Sabotage has ended for this team.");
  return room;
}

export function teamSeed(room, player) {
  return createHmac("sha256", room.host_token).update(`ragtron:r2:${room.pin}:${player}`).digest("hex");
}

export async function roundTwoStarter(body) {
  const room = teamWindow(body, Date.now());
  return runArenaPython("ragtron.sabotage", teamSeed(room, body.player), [], 10_000);
}

function submit(body, now) {
  const { room: pin, player, submissionId, sources } = body;
  const room = requireRoom(pin);
  requireTeam(room, player, body.teamToken);
  stageFor(room);
  if (typeof submissionId !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(submissionId)) {
    fail(400, "A valid submission ID is required.");
  }
  if (!sources || Object.keys(sources).length !== files.length || !files.every(name => typeof sources[name] === "string" && sources[name].trim())) {
    fail(400, "Send documents.py, chunks.py, and encoding.py.");
  }
  const artifact = JSON.stringify(Object.fromEntries(files.map(name => [name, sources[name]])));
  if (Buffer.byteLength(artifact) > 48 * 1024) fail(413, "Round 2 source exceeds 48 KiB.");
  const existing = database.prepare("SELECT room_pin, player_name, stage_id, artifact, status FROM competition_submissions WHERE id = ?").get(submissionId);
  if (existing) {
    if (existing.room_pin !== pin || existing.player_name !== player || existing.stage_id !== "r2" || existing.artifact !== artifact) {
      fail(409, "This submission ID is already in use.");
    }
    return { id: submissionId, status: existing.status };
  }
  teamWindow(body, now);
  if (!process.env.RAGTRON_R2_IMAGE) fail(503, "The organizer has not configured the Round 2 grading container.");
  const previous = database.prepare(`
    SELECT COUNT(*) AS attempts, MAX(submitted_at) AS latest FROM competition_submissions
    WHERE room_pin = ? AND player_name = ? AND event_id = 'ragtron' AND stage_id = 'r2'
  `).get(pin, player);
  if (previous.latest != null && now < previous.latest + 180_000) fail(429, "Wait three minutes between official submissions.");
  database.prepare(`
    INSERT INTO competition_submissions (id, room_pin, player_name, event_id, stage_id, artifact, content_sha256,
      manifest_sha256, status, attempt, submitted_at) VALUES (?, ?, ?, 'ragtron', 'r2', ?, ?, '', 'queued', ?, ?)
  `).run(submissionId, pin, player, artifact, createHash("sha256").update(artifact).digest("hex"), previous.attempts + 1, now);
  return { id: submissionId, status: "queued" };
}

function hint(body, now) {
  teamWindow(body, now);
  if (typeof body.check !== "string" || !Object.hasOwn(hints, body.check)) {
    fail(400, "Choose a check from E1–E4, M1–M3, or H1.");
  }
  const result = database.prepare(`
    INSERT OR IGNORE INTO competition_resource_ledger (room_pin, player_name, event_id, stage_id, reservation_id,
      resource, amount, created_at) VALUES (?, ?, 'ragtron', 'r2', ?, 'hint', 3, ?)
  `).run(body.room, body.player, body.check, now);
  return { hint: hints[body.check], charged: result.changes ? 3 : 0 };
}

function deadlineFor(pin, stage) {
  const published = roundOnePublication(pin);
  const latest = database.prepare(`
    SELECT COALESCE(MIN(CASE WHEN player_name IS NULL THEN unlocked_at END), MAX(unlocked_at)) AS at
    FROM game_stage_unlocks WHERE room_pin = ? AND stage = 'r2'
  `).get(pin).at;
  return published == null || latest == null ? null : Math.max(published, latest) + stage.durationSeconds * 1000;
}

function advance(pin, stage, deadline, now, close = false) {
  if (deadline != null && (close || now >= deadline)) {
    database.prepare("INSERT OR IGNORE INTO competition_round_releases (room_pin, stage_id, closed_at) VALUES (?, 'r2', ?)")
      .run(pin, Math.min(deadline, now));
  }
  const state = release(pin);
  if (!state || state.published_at != null) return state;
  const pending = database.prepare(`
    SELECT 1 FROM competition_submissions WHERE room_pin = ? AND stage_id = 'r2' AND status IN ('queued', 'grading') LIMIT 1
  `).get(pin);
  if (pending) return state;

  const graded = database.prepare(`
    SELECT player_name, score, payload, submitted_at FROM (
      SELECT *, ROW_NUMBER() OVER (PARTITION BY player_name ORDER BY score DESC, submitted_at, id) AS position
      FROM competition_submissions WHERE room_pin = ? AND event_id = 'ragtron' AND stage_id = 'r2' AND status = 'graded'
    ) WHERE position = 1
  `).all(pin);
  const deductions = database.prepare(`
    SELECT COALESCE(SUM(amount), 0) AS points FROM competition_resource_ledger WHERE room_pin = ? AND player_name = ?
      AND event_id = 'ragtron' AND stage_id = 'r2' AND resource = 'hint'
  `);
  const store = database.prepare(`
    INSERT INTO game_scores (room_pin, player_name, stage, score, points, max_points, status, payload,
      submitted_at, created_at, updated_at) VALUES (?, ?, 'r2', ?, ?, ?, 'published', ?, ?, ?, ?)
    ON CONFLICT (room_pin, player_name, stage) DO UPDATE SET score = excluded.score, points = excluded.points,
      max_points = excluded.max_points, status = excluded.status, payload = excluded.payload,
      submitted_at = excluded.submitted_at, updated_at = excluded.updated_at
  `);
  for (const entry of graded) {
    const hintCost = deductions.get(pin, entry.player_name).points;
    const total = Math.max(0, entry.score * 100 - hintCost);
    store.run(pin, entry.player_name, total, total * stage.maxPoints / 100, stage.maxPoints,
      JSON.stringify({ ...JSON.parse(entry.payload), hintCost }), entry.submitted_at, now, now);
  }
  database.prepare("UPDATE competition_round_releases SET published_at = ? WHERE room_pin = ? AND stage_id = 'r2'").run(now, pin);
  logActivity(pin, null, "ragtron_round_two_published", { stage: "r2", teams: graded.length });
  return release(pin);
}

export function roundTwoAction(body) {
  if (body.action === "starter") return roundTwoStarter(body);
  return transaction(() => {
    const now = Date.now();
    if (body.action === "submit") return submit(body, now);
    if (body.action === "hint") return hint(body, now);
    const room = requireRoom(body.room);
    const stage = stageFor(room);
    if (body.action === "finish") requireHost(room, body.hostToken);
    else if (body.action === "receipt") requireTeam(room, body.player, body.teamToken);
    else if (body.action !== "board") fail(400, "Unknown Round 2 action.");
    const deadline = deadlineFor(room.pin, stage);
    if (body.action === "finish" && deadline == null) fail(409, "Unlock Round 2 after Round 1 is published.");
    const state = advance(room.pin, stage, deadline, now, body.action === "finish");
    const roundStatus = state?.published_at != null ? "published" : state ? "closing" : deadline != null ? "open" : "waiting";
    if (body.action === "receipt") {
      const id = body.submissionId ?? null;
      if (id != null && typeof id !== "string") fail(400, "Invalid submission ID.");
      const submission = database.prepare(`
        SELECT id, status FROM competition_submissions WHERE room_pin = ? AND player_name = ? AND event_id = 'ragtron'
          AND stage_id = 'r2' AND (? IS NULL OR id = ?) ORDER BY submitted_at DESC, attempt DESC LIMIT 1
      `).get(room.pin, body.player, id, id);
      const published = submission && roundStatus === "published" && database.prepare(`
        SELECT points, payload FROM game_scores WHERE room_pin = ? AND player_name = ? AND stage = 'r2' AND status = 'published'
      `).get(room.pin, body.player);
      return { submission: submission ?? null, roundStatus,
        score: published ? { ...JSON.parse(published.payload), points: published.points } : null };
    }
    const counts = database.prepare(`
      SELECT COUNT(*) AS submissions, COUNT(DISTINCT player_name) AS teams FROM competition_submissions
      WHERE room_pin = ? AND event_id = 'ragtron' AND stage_id = 'r2'
    `).get(room.pin);
    const leaderboard = roundStatus === "published" ? database.prepare(`
      SELECT player_name AS team, points, payload FROM game_scores WHERE room_pin = ? AND stage = 'r2' AND status = 'published'
      ORDER BY points DESC, submitted_at, player_name
    `).all(room.pin).map(({ team, points, payload }) => ({ team, points, ...JSON.parse(payload) })) : [];
    return { status: roundStatus, gradingConfigured: Boolean(process.env.RAGTRON_R2_IMAGE), ...counts, leaderboard,
      maxPoints: stage.maxPoints, deadline: state?.closed_at ?? deadline };
  });
}

export function advanceRoundTwo() {
  transaction(() => {
    const rooms = database.prepare(`
      SELECT room.pin, room.event_id, room.event_definition FROM game_rooms AS room
      JOIN competition_round_releases AS previous ON previous.room_pin = room.pin AND previous.stage_id = 'r1'
      LEFT JOIN competition_round_releases AS current ON current.room_pin = room.pin AND current.stage_id = 'r2'
      WHERE room.event_id = 'ragtron' AND room.closed_at IS NULL AND previous.published_at IS NOT NULL AND current.published_at IS NULL
    `).all();
    const now = Date.now();
    for (const room of rooms) {
      const stage = roomEvent(room).stages.find(item => item.id === "r2");
      if (stage) advance(room.pin, stage, deadlineFor(room.pin, stage), now);
    }
  });
}
