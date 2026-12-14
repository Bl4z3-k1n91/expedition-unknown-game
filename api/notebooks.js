import { json } from "./_gateway.js";
import { createHash, randomUUID } from "node:crypto";
import "../events/index.js";
import "../modules/datasets/index.js";
import { getEvent } from "../events/index.js";
import { generateNotebook } from "../modules/notebooks/index.js";
import { getDataset } from "../modules/datasets/dataset-registry.js";
import { signManifest } from "../core/integrity/manifest.js";

export default function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "POST required" });
  const body = req.body || {};
  try {
    const event = getEvent(body.eventId);
    if (!event.notebookTemplateId) return json(res, 400, { error: "Event has no notebook template" });
    const roomId = String(body.roomId || "");
    const teamId = String(body.teamId || "");
    if (!roomId || !teamId) return json(res, 400, { error: "roomId and teamId are required." });
    const stageId = body.stageId || event.stages[0]?.id;
    const stage = event.stages.find(item => item.id === stageId);
    if (!stage) return json(res, 400, { error: "Unknown event stage." });
    const dataset = event.datasetId ? getDataset(event.datasetId, event.datasetVersion || null) : null;
    if (body.datasetVersion && body.datasetVersion !== dataset?.version) {
      return json(res, 409, { error: "Dataset version does not match the event contract." });
    }
    const outputContract = stage.artifactContract || null;
    const notebook = generateNotebook(event.notebookTemplateId, {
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
      templateVersion: event.notebookTemplateId,
      sourceHash: createHash("sha256").update(notebook).digest("hex"),
      outputContract
    });
    return json(res, 200, { eventId: event.id, templateId: event.notebookTemplateId, notebook, manifest });
  } catch (error) {
    return json(res, 400, { error: error.message });
  }
}
