import { createHash, timingSafeEqual } from "node:crypto";
import { json } from "./_gateway.js";
import { getEvent } from "../events/index.js";
import { getEvaluator } from "../modules/evaluation/index.js";
import { parseCsv } from "../modules/evaluation/csv.js";
import { getDataset, loadPrivateReference } from "../modules/datasets/dataset-registry.js";
import "../modules/datasets/index.js";
import "../events/index.js";

const MAX_REQUEST_BYTES = 4 * 1024 * 1024;

function parseEvaluationContent(content, format, description) {
  if (format === "csv") {
    if (typeof content !== "string") throw new TypeError(`${description} must be a CSV string.`);
    return parseCsv(content);
  }
  if (format === "json") {
    if (typeof content === "string") {
      try {
        return JSON.parse(content);
      } catch (error) {
        throw new TypeError(`${description} contains invalid JSON: ${error.message}`);
      }
    }
    return content;
  }
  return content;
}

function serializedBytes(content) {
  return Buffer.byteLength(typeof content === "string" ? content : JSON.stringify(content), "utf8");
}

function isAuthorized(req) {
  const secret = process.env.COMPETITION_EVALUATION_SECRET;
  if (!secret) return null;
  const authorization = req.headers?.authorization || "";
  const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  const expectedBytes = Buffer.from(secret);
  const suppliedBytes = Buffer.from(supplied);
  return suppliedBytes.length === expectedBytes.length && timingSafeEqual(suppliedBytes, expectedBytes);
}

export default async function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "POST required" });
  res.setHeader?.("Cache-Control", "no-store, private");
  const authorized = isAuthorized(req);
  if (authorized === null) return json(res, 503, { error: "Independent evaluation is not configured." });
  if (!authorized) return json(res, 401, { error: "Unauthorized." });

  const body = req.body || {};
  const submittedArtifact = body.artifact ?? body.csv;
  if (submittedArtifact === undefined || submittedArtifact === null || submittedArtifact === "") {
    return json(res, 400, { error: "Submission artifact is required." });
  }
  const submittedBytes = serializedBytes(submittedArtifact);
  if (submittedBytes > MAX_REQUEST_BYTES) return json(res, 413, { error: "Submission artifact exceeds the size limit." });

  try {
    const eventId = String(body.eventId || "");
    const event = getEvent(eventId);
    if (typeof body.datasetVersion !== "string" || !body.datasetVersion) return json(res, 400, { error: "Dataset version is required." });
    const dataset = getDataset(event.datasetId, body.datasetVersion);

    const evaluation = dataset.evaluation;
    const contract = dataset.artifactContracts?.[evaluation?.artifactContract];
    if (!evaluation || !contract || !dataset.evaluator) {
      return json(res, 409, { error: "Dataset has no independent evaluator contract." });
    }
    if (body.fileName !== contract.filename) return json(res, 400, { error: "Submission filename does not match the dataset contract." });
    const maxBytes = Math.min(evaluation.maxBytes || MAX_REQUEST_BYTES, contract.maxBytes || MAX_REQUEST_BYTES, MAX_REQUEST_BYTES);
    if (submittedBytes > maxBytes) return json(res, 413, { error: "Submission artifact exceeds the dataset contract limit." });

    const artifact = parseEvaluationContent(submittedArtifact, contract.format, "Submission artifact");
    let referenceContent;
    try {
      referenceContent = await loadPrivateReference(dataset.id, evaluation.referenceFile, dataset.version);
    } catch (error) {
      console.error("Independent evaluator could not load its private reference.", error);
      return json(res, 503, { error: "Private evaluation data is unavailable." });
    }
    const referenceFormat = evaluation.referenceFormat || (evaluation.referenceFile.endsWith(".json") ? "json" : "csv");
    const reference = parseEvaluationContent(referenceContent, referenceFormat, "Private reference");
    const evaluator = getEvaluator(dataset.evaluator);
    const result = await evaluator({
      artifact,
      reference,
      rows: Array.isArray(artifact) ? artifact : undefined,
      truthRows: Array.isArray(reference) ? reference : undefined,
      contract,
      evaluation,
      labels: evaluation.labels,
      idColumn: evaluation.idColumn,
      truthIdColumn: evaluation.truthIdColumn,
      truthLabelColumn: evaluation.truthLabelColumn,
      predictionColumn: evaluation.predictionColumn
    });
    if (!result || typeof result !== "object" || Array.isArray(result)) {
      throw new TypeError("Independent evaluator returned an invalid result.");
    }

    return json(res, 200, {
      eventId: event.id,
      datasetVersion: dataset.version,
      submissionSha256: createHash("sha256").update(typeof submittedArtifact === "string" ? submittedArtifact : JSON.stringify(submittedArtifact)).digest("hex"),
      ...result
    });
  } catch (error) {
    const message = error?.message || "Evaluation failed.";
    if (message.startsWith("Unknown event") || message.startsWith("Unknown dataset")) return json(res, 404, { error: message });
    if (message.startsWith("Dataset version unavailable")) return json(res, 409, { error: "Dataset version unavailable." });
    return json(res, 400, { error: message });
  }
}
