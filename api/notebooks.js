import { requireTeamStage, roomEvent } from "../core/rooms/access.js";
import { json } from "./_gateway.js";
import "../modules/datasets/index.js";
import { getNotebookTemplate, prepareNotebookInput } from "../modules/notebooks/index.js";
import { resolveNotebookDatasets } from "../modules/notebooks/datasets.js";
import { getDataset } from "../modules/datasets/dataset-registry.js";
import { notebookIssuanceService } from "../modules/notebooks/issuance.js";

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
    const context = { eventId: event.id, eventVersion: event.version, roomId, teamId, stageId,
      datasetId: event.datasetId || null, datasetVersion: room.dataset_version || null };
    if (body.action === "download") return json(res, 200, notebookIssuanceService.download(body.notebookId, context));
    if (body.action !== undefined && body.action !== "issue") return json(res, 400, { error: "Unknown notebook action." });
    if (body.notebookId !== undefined) return json(res, 400, { error: "Notebook IDs are assigned by the server. Use action download to retrieve an issuance." });
    if (event.datasetId && !room.dataset_version) throw new Error("Room has no pinned dataset version.");
    const dataset = event.datasetId ? getDataset(event.datasetId, room.dataset_version) : null;
    if (body.datasetId !== undefined && body.datasetId !== dataset?.id) {
      return json(res, 409, { error: "Dataset ID does not match the event contract." });
    }
    if (body.datasetVersion !== undefined && body.datasetVersion !== dataset?.version) {
      return json(res, 409, { error: "Dataset version does not match the event contract." });
    }
    const outputContract = stage.artifactContract || null;
    const template = getNotebookTemplate(event.notebookTemplateId, event.notebookTemplateVersion);
    const datasetReferences = resolveNotebookDatasets({
      datasetId: dataset?.id, datasetVersion: dataset?.version,
      bindings: event.notebookDatasetBindings, inputs: template.datasetInputs
    });
    const approved = prepareNotebookInput(template.id, template.version, {
      parameters: body.parameters === undefined ? {} : body.parameters,
      datasetReferences,
      artifactContract: outputContract
    });
    return json(res, 200, notebookIssuanceService.issue({ template, input: approved, context, requestId: body.requestId }));
  } catch (error) {
    return json(res, error.status || 400, { error: error.message });
  }
}
