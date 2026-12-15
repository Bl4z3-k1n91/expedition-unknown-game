import { notebookIssuanceService } from "./issuance.js";
import { readResultsArchive } from "./results-archive.js";
import { validateOutputArtifacts } from "./outputs.js";

// Intake adapter: context comes from authenticated server state, not notebook metadata.
// The uploaded notebook ID is a lookup key only; ownership and the saved signature are checked.
export function verifyResultsSubmission({ notebook, resultsZip, context }, service = notebookIssuanceService) {
  const source = Buffer.isBuffer(notebook) ? notebook.toString("utf8") : notebook;
  if (typeof source !== "string") throw new TypeError("Uploaded notebook bytes or text required.");
  const details = service.verifyStoredHandoff({ notebook: source, context });
  const files = readResultsArchive(resultsZip, details.outputContract);
  const artifacts = validateOutputArtifacts([...files, { name: "submission.ipynb", content: notebook }], details.outputContract);
  return { notebookId: details.notebookId, manifestSource: "stored", artifacts };
}
