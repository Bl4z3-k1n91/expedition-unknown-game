import { requireTeamStage, roomEvent } from "../core/rooms/access.js";
import { json } from "./_gateway.js";
import { createHash, randomUUID } from "node:crypto";
import "../modules/datasets/index.js";
import { generateNotebook } from "../modules/notebooks/index.js";
import { getDataset } from "../modules/datasets/dataset-registry.js";
import { signManifest } from "../core/integrity/manifest.js";

export default function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "POST required" });
  const body = req.body || {};
  try {
    const { roomId, teamId, stageId } = body;
    const room = requireTeamStage(roomId, teamId, body.teamToken, stageId);
    if (body.eventId !== room.event_id) return json(res, 403, { error: "Event does not match room" });
    const event = roomEvent(room);
    if (!event.notebookTemplateId) return json(res, 400, { error: "Event has no notebook template" });
    const stage = event.stages.find(item => item.id === stageId);
    if (!stage) return json(res, 400, { error: "Unknown event stage." });
    const dataset = event.datasetId ? getDataset(event.datasetId, room.dataset_version || null) : null;
    if (body.datasetVersion && body.datasetVersion !== dataset?.version) {
      return json(res, 409, { error: "Dataset version does not match the event contract." });
    }
    const outputContract = stage.artifactContract || null;
    const notebook = generateNotebook(event.notebookTemplateId, event.notebookTemplateVersion, {
      parameters: body.parameters || {},
      artifactContract: outputContract
    });
    const manifest = signManifest({
      notebookId: body.notebookId || randomUUID(),
      eventId: event.id,
      eventVersion: event.version,
      roomId,
      teamId,
      stageId,
      datasetVersion: dataset?.version || null,
      templateId: event.notebookTemplateId,
      templateVersion: event.notebookTemplateVersion,
      sourceHash: createHash("sha256").update(notebook).digest("hex"),
      outputContract
    });
    return json(res, 200, { eventId: event.id, templateId: event.notebookTemplateId, templateVersion: event.notebookTemplateVersion, notebook, manifest });
  } catch (error) {
    return json(res, error.status || 400, { error: error.message });
  }
}
