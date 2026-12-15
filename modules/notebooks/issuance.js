import { randomUUID } from "node:crypto";
import { signManifest, verifyManifest } from "../../core/integrity/manifest.js";
import { buildNotebook, canonicalJSON, readNotebook, sha256, verifyNotebookPolicy } from "./builder.js";
import { prepareNotebookInput } from "./registry.js";
import { sqliteIssuanceStore } from "./issuance-store.js";

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const owned = (record, context) => record && ["roomId", "teamId", "stageId", "eventId", "eventVersion"].every(key => record[key] === context[key]);
const response = record => ({
  notebookId: record.notebookId, requestId: record.requestId, issuedAt: record.issuedAt,
  eventId: record.eventId, templateId: record.templateId, templateVersion: record.templateVersion,
  notebook: record.notebook, filename: record.filename,
  ...(record.manifestDetails.outputContract.transport === "results-zip-and-notebook" ? {} : { manifest: record.manifest }),
  outputContract: record.manifestDetails.outputContract, editingPolicy: record.manifestDetails.editingPolicy
});

export function createNotebookIssuanceService({ store = sqliteIssuanceStore, sign = signManifest, verify = verifyManifest,
  uuid = randomUUID, now = Date.now } = {}) {
  function issue({ template, input, context, requestId = uuid() }) {
    if (typeof requestId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(requestId)) fail(400, "Invalid issuance request ID.");
    const approved = prepareNotebookInput(template.id, template.version, input);
    const requestHash = sha256(canonicalJSON({ context, templateId: template.id, templateVersion: template.version, input: approved }));
    return store.transaction(() => {
      const existing = store.findByRequest({ ...context, requestId });
      if (existing) {
        if (existing.requestHash !== requestHash) fail(409, "Issuance request ID was already used with different settings.");
        return response(existing);
      }
      const notebookId = uuid(), issuedAt = now();
      const built = buildNotebook(template, approved, { notebookId, issuedAt });
      const manifestDetails = {
        manifestVersion: "1.0.0", notebookId, issuedAt, ...context,
        templateId: template.id, templateVersion: template.version,
        configuration: built.approved.parameters, datasetReferences: built.approved.datasetReferences,
        sourceHash: built.sourceHash, notebookSha256: sha256(built.notebook),
        cells: built.cells, editingPolicy: built.editingPolicy, outputContract: built.outputContract
      };
      const manifest = sign(manifestDetails);
      if (typeof manifest !== "string" || !manifest) throw new TypeError("Manifest signer must return a token synchronously.");
      const filename = template.filename?.({ eventId: context.eventId }) || "submission.ipynb";
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.ipynb$/.test(filename) || filename.includes("..")) throw new TypeError("Invalid generated notebook filename.");
      const record = { ...context, notebookId, issuedAt, requestId, requestHash, templateId: template.id,
        templateVersion: template.version, notebook: built.notebook, manifest, manifestDetails, filename };
      store.insert(record);
      return response(record);
    });
  }

  function download(notebookId, context) {
    const record = store.get(notebookId);
    if (!owned(record, context)) fail(404, "Notebook issuance not found for this team and stage.");
    return response(record);
  }

  function verifyHandoff({ notebook, manifest, context, requireExecuted = true }) {
    const details = verify(manifest);
    const record = store.get(details.notebookId);
    if (!owned(record, context) || record.manifest !== manifest) fail(403, "Notebook manifest is not issued to this team and stage.");
    verifyNotebookPolicy(notebook, details, { requireExecuted });
    return details;
  }
  function verifyStoredHandoff({ notebook, context, requireExecuted = true }) {
    const parsed = readNotebook(notebook);
    const notebookId = parsed.metadata.competition?.notebookId;
    const record = typeof notebookId === "string" ? store.get(notebookId) : null;
    if (!owned(record, context)) fail(403, "Notebook is not issued to this team and stage.");
    return verifyHandoff({ notebook: parsed, manifest: record.manifest, context, requireExecuted });
  }
  return { issue, download, verifyHandoff, verifyStoredHandoff };
}

export const notebookIssuanceService = createNotebookIssuanceService();
