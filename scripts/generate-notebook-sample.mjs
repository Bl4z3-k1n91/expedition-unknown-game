import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import roomHandler from "../api/room.js";
import notebookHandler from "../api/notebooks.js";
import { readPublicDatasetFile } from "../modules/datasets/dataset-registry.js";
import { verifyManifest } from "../core/integrity/manifest.js";
import { SUBMISSION_PACKAGER } from "../modules/notebooks/packaging.js";

const destination = process.argv[2];
if (!destination) throw new Error("Usage: node scripts/generate-notebook-sample.mjs <new-output-directory>");
const directory = path.resolve(destination);
fs.mkdirSync(directory); // Refuse to overwrite an earlier manual run.
const post = (handler, body) => {
  const res = { status(code) { this.code = code; return this; }, json(data) { this.data = data; } };
  handler({ method: "POST", body }, res);
  if (res.code >= 400) throw new Error(res.data.error);
  return res.data;
};
const { room: { pin }, hostToken } = post(roomHandler, { action: "create", eventId: "notebook-demo" });
post(roomHandler, { action: "start", pin, hostToken });
const { teamToken } = post(roomHandler, { action: "join", pin, player: "manual-test" });
const issued = post(notebookHandler, { eventId: "notebook-demo", roomId: pin, teamId: "manual-test", teamToken,
  stageId: "experiment", requestId: randomUUID(), parameters: { model: "random_forest", trees: 20 } });
const details = verifyManifest(issued.manifest);
fs.writeFileSync(path.join(directory, "submission.ipynb"), issued.notebook);
fs.writeFileSync(path.join(directory, "manifest.json"), JSON.stringify({ token: issued.manifest }, null, 2));
fs.writeFileSync(path.join(directory, "manifest-details.json"), JSON.stringify(details, null, 2));
fs.writeFileSync(path.join(directory, "package_submission.py"), SUBMISSION_PACKAGER);
for (const name of ["train.csv", "test.csv"]) fs.writeFileSync(path.join(directory, name), readPublicDatasetFile("synthetic-ml", "1.0.0", name).contents);
fs.writeFileSync(path.join(directory, "README.txt"), `Notebook generator manual sample

1. Open submission.ipynb in Jupyter, Kaggle or Colab. Requires Python 3.10+, numpy,
   pandas and scikit-learn 1.2+. Attach train.csv and test.csv beside the notebook
   (or as a Kaggle Dataset). Do not resave the CSVs: hashes cover their exact bytes.
2. Run all cells. You may edit only participant-notes. Save/download the executed
   notebook as submission.ipynb, preserving cell IDs and competition metadata.
3. Keep predictions.csv, training_metrics.json, search_results.csv and
   artifact_checksums.json alongside submission.ipynb and manifest.json.
4. Rerun the final packaging cell after saving, or run python package_submission.py
   in this folder. Upload submission.zip. It contains only the six required files,
   not datasets, the helper script, README or manifest-details.json.
5. From the repository, verify with:
   node scripts/verify-notebook-sample.mjs "${directory}"
   Use the same COMPETITION_DB_PATH and COMPETITION_SIGNING_SECRET as generation.

Expected: two predictions, four training rows, two CV folds, seed 42 and Random Forest.
manifest-details.json is a readable preview only; manifest.json contains the signed token.
No team/host credentials are included. This sample uses the local development signer
unless COMPETITION_SIGNING_SECRET was set. The verifier compares against the issuance
saved in this checkout's database. Re-downloading an issued notebook preserves bytes.

These files are disposable test outputs, not source templates. Delete the sample folder
after manual verification. Production uploads/evaluation and credit charging are separate.
`);
console.log(JSON.stringify({ directory, notebookId: issued.notebookId, cells: details.cells.length, files: fs.readdirSync(directory) }, null, 2));
