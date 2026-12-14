import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { put } from "@vercel/blob";
import { listDatasets } from "../modules/datasets/index.js";

if (!process.env.BLOB_READ_WRITE_TOKEN) {
  throw new Error("Set BLOB_READ_WRITE_TOKEN for the private Blob store before publishing references.");
}

for (const dataset of listDatasets()) {
  for (const file of dataset.privateFiles) {
    if (!file.blobPath || !file.sha256) throw new Error(`Private file is missing a pinned path or hash: ${dataset.id}/${file.name}`);
    const candidateRoots = [dataset.privateRoot, dataset.localPrivateFallbackRoot].filter(Boolean);
    const sourcePath = candidateRoots.map(root => path.resolve(root, file.name)).find(candidate => fs.existsSync(candidate));
    if (!sourcePath) throw new Error(`Private reference fixture is missing: ${dataset.id}/${file.name}`);
    const localPath = fs.realpathSync(sourcePath);
    const sourceRoot = fs.realpathSync(path.dirname(sourcePath));
    if (!localPath.startsWith(`${sourceRoot}${path.sep}`)) throw new Error(`Private file is outside its configured root: ${file.name}`);
    const contents = fs.readFileSync(localPath);
    if (contents.byteLength > file.maxBytes) throw new Error(`Private reference exceeds its configured size limit: ${dataset.id}/${file.name}`);
    const sha256 = createHash("sha256").update(contents).digest("hex");
    if (sha256 !== file.sha256) throw new Error(`Private reference hash mismatch: ${dataset.id}/${file.name}`);

    await put(file.blobPath, contents, { access: "private", addRandomSuffix: false });
    console.log(`Published ${datasetId}@${dataset.version}/${file.name} (${sha256})`);
  }
}
