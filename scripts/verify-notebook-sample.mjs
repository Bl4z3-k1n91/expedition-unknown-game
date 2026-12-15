import fs from "node:fs";
import path from "node:path";
import { verifyManifest } from "../core/integrity/manifest.js";
import { notebookIssuanceService } from "../modules/notebooks/issuance.js";
import { validateOutputArtifacts } from "../modules/notebooks/outputs.js";
import { verifyResultsSubmission } from "../modules/notebooks/results-submission.js";

if (!process.argv[2]) throw new Error("Usage: node scripts/verify-notebook-sample.mjs <sample-directory>");
const directory = path.resolve(process.argv[2]);
if (fs.existsSync(path.join(directory, "results.zip"))) {
  const context = JSON.parse(fs.readFileSync(path.join(directory, "sample-context.json"), "utf8"));
  const report = verifyResultsSubmission({ notebook: fs.readFileSync(path.join(directory, "submission.ipynb")),
    resultsZip: fs.readFileSync(path.join(directory, "results.zip")), context });
  console.log(JSON.stringify({ status: "passed", ...report }, null, 2));
  process.exit(0);
}
const { token } = JSON.parse(fs.readFileSync(path.join(directory, "manifest.json"), "utf8"));
const details = verifyManifest(token);
const context = Object.fromEntries(["eventId", "eventVersion", "roomId", "teamId", "stageId"].map(key => [key, details[key]]));
notebookIssuanceService.verifyHandoff({ notebook: fs.readFileSync(path.join(directory, "submission.ipynb"), "utf8"), manifest: token, context });
const records = validateOutputArtifacts(details.outputContract.requiredFiles.map(file => ({ name: file.name,
  content: fs.readFileSync(path.join(directory, file.name)) })), details.outputContract);
console.log(JSON.stringify({ status: "passed", notebookId: details.notebookId, artifacts: records }, null, 2));
