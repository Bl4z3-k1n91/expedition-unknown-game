import { clean, json } from "./_gateway.js";
import { getDataset, publicDatasetManifest, readPublicDatasetFile } from "../modules/datasets/dataset-registry.js";
import "../modules/datasets/index.js";

export default function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "POST required" });
  const body = req.body || {};
  const stage = clean(body.stage, 16);
  try {
    if (stage === "manifest") {
      const datasetId = clean(body.datasetId, 64);
      if (!datasetId) return json(res, 400, { error: "datasetId is required." });
      const dataset = getDataset(datasetId, body.version || null);
      res.setHeader?.("Cache-Control", "public, max-age=60");
      res.setHeader?.("X-Content-Type-Options", "nosniff");
      return json(res, 200, { stage, dataset: publicDatasetManifest(datasetId, dataset.version) });
    }
    if (stage === "download") {
      const datasetId = clean(body.datasetId, 64);
      const dataset = getDataset(datasetId, body.version);
      const { contents, sha256, sizeBytes, file } = readPublicDatasetFile(datasetId, body.version, body.fileName);
      res.setHeader?.("Cache-Control", "public, max-age=31536000, immutable");
      res.setHeader?.("X-Content-Type-Options", "nosniff");
      return json(res, 200, {
        datasetId,
        version: dataset.version,
        fileName: file.name,
        sha256,
        sizeBytes,
        content: contents.toString("utf8")
      });
    }
    return json(res, 400, { error: "Choose manifest or download dataset stage." });
  } catch (error) {
    const status = error.message.startsWith("Unknown dataset") || error.message.startsWith("Unknown public dataset file") ? 404 : 409;
    if (stage === "manifest" || stage === "download") {
      if (status === 404 || error.message.startsWith("Dataset version unavailable") || error.message.startsWith("Dataset download requires")) {
        return json(res, error.message.startsWith("Dataset version unavailable") || error.message.startsWith("Dataset download requires") ? 409 : 404, { error: error.message });
      }
      console.error("Public dataset integrity or storage check failed.", error);
      return json(res, 503, { error: "Public dataset files are unavailable." });
    }
    return json(res, status, { error: error.message });
  }
}
