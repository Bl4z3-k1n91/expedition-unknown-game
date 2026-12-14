import { requireTeamStage, roomEvent } from "../core/rooms/access.js";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { json } from "./_gateway.js";
import { database, logActivity, transaction } from "../db/sqlite.js";
import { validateArtifactFiles } from "../core/submissions/registry.js";
import "../modules/datasets/index.js";
import { verifyManifest } from "../core/integrity/manifest.js";

const SAFE_FILENAME = /^[A-Za-z0-9._-]+$/;

function validateName(name) {
  if (!SAFE_FILENAME.test(name) || name.includes("..") || name.includes("\\") || name.includes("/")) {
    throw new Error(`Unsafe artifact path: ${name}`);
  }
}

export default function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "POST required" });
  const body = req.body || {};
  const { room, player, stage } = body;
  if (!room || !player || !stage) return json(res, 400, { error: "room, player and stage are required" });
  try {
    const roomRow = requireTeamStage(room, player, body.teamToken, stage);
    const event = roomEvent(roomRow);
    const stageDefinition = event.stages.find(item => item.id === stage);
    if (!stageDefinition) return json(res, 400, { error: "Unknown stage" });

    const deadline = Number(body.deadline || 0);
    if (deadline && Date.now() > deadline) return json(res, 409, { error: "Submission deadline exceeded" });
    if (body.manifest) {
      const manifest = verifyManifest(body.manifest);
      if (manifest.eventId !== event.id || manifest.roomId !== room || manifest.teamId !== player) {
        return json(res, 409, { error: "Manifest identity mismatch" });
      }
      if (manifest.eventVersion !== event.version || manifest.datasetVersion !== roomRow.dataset_version) {
        return json(res, 409, { error: "Manifest version does not match this room" });
      }
      if (manifest.stageId !== stage) return json(res, 409, { error: "Manifest stage mismatch" });
    }
    const files = Array.isArray(body.files) ? body.files : [];
    for (const file of files) {
      if (!file?.name) throw new Error("Artifact filename is required");
      validateName(file.name);
      if (!Number.isInteger(file.bytes) || file.bytes < 0 || file.bytes > 50 * 1024 * 1024) throw new Error(`Invalid artifact size: ${file.name}`);
    }
    const contract = stageDefinition.artifactContract;
    if (!contract) return json(res, 409, { error: "Stage has no artifact contract." });
    const validated = validateArtifactFiles(files, contract);
    const attempt = (database.prepare("SELECT COUNT(*) AS count FROM competition_submissions WHERE room_pin = ? AND player_name = ? AND event_id = ? AND stage_id = ?").get(room, player, event.id, stage)?.count || 0) + 1;
    if (stageDefinition.maxAttempts && attempt > stageDefinition.maxAttempts) return json(res, 409, { error: "Submission attempt limit exceeded" });

    const id = randomUUID();
    const artifact = JSON.stringify(validated);
    const contentSha = createHash("sha256").update(artifact).digest("hex");
    const manifestSha = createHash("sha256").update(String(body.manifest || "")).digest("hex");
    transaction(() => {
      database.prepare(`INSERT INTO competition_submissions (id, room_pin, player_name, event_id, stage_id, artifact, content_sha256, manifest_sha256, status, payload, attempt, submitted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'received', ?, ?, ?)`).run(id, room, player, event.id, stage, artifact, contentSha, manifestSha, JSON.stringify(body.payload || {}), attempt, Date.now());
      logActivity(room, player, "submission_received", { eventId: event.id, stage, attempt, contentSha });
    });
    return json(res, 201, { submissionId: id, status: "received", attempt, contentSha256: contentSha, manifestSha256: manifestSha });
  } catch (error) {
    return json(res, error.status || 409, { error: error.message });
  }
}
