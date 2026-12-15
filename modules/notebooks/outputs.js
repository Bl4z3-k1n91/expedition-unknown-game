import { createHash } from "node:crypto";
import { parseCsv } from "../evaluation/csv.js";
import { validateConfiguration, validateConfigurationSchema } from "./configuration.js";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const FORMATS = { csv: "text/csv", json: "application/json", ipynb: "application/x-ipynb+json" };
const packageFiles = [
  { name: "submission.ipynb", format: "ipynb", role: "executed-notebook", maxBytes: 20 * 1024 * 1024 },
  { name: "manifest.json", format: "json", role: "manifest", maxBytes: 1024 * 1024 },
  { name: "artifact_checksums.json", format: "json", role: "checksums", maxBytes: 1024 * 1024 }
];

export function normalizeOutputContract(template = { requiredFiles: [] }, stage = null) {
  const transport = template.transport ?? "submission-zip";
  if (!["submission-zip", "results-zip-and-notebook"].includes(transport)
    || (stage?.transport !== undefined && stage.transport !== transport)) throw new TypeError("Invalid output transport.");
  const files = new Map();
  const controls = transport === "results-zip-and-notebook" ? packageFiles.filter(file => file.role !== "manifest") : packageFiles;
  for (const contract of [template, stage, { requiredFiles: controls }]) {
    if (contract == null) continue;
    if (!Array.isArray(contract.requiredFiles) || contract.requiredFiles.length > 64) throw new TypeError("Invalid output contract.");
    for (const file of contract.requiredFiles) {
      if (typeof file?.name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(file.name) || file.name.includes("..")) throw new TypeError("Unsafe output filename.");
      const format = file.format ?? file.name.split(".").at(-1);
      if (!Object.hasOwn(FORMATS, format) || !Number.isSafeInteger(file.maxBytes) || file.maxBytes < 1
        || (file.mimeType !== undefined && file.mimeType !== FORMATS[format])) throw new TypeError(`Invalid output format or size: ${file.name}`);
      const schema = file.schema;
      if (schema) {
        if (format === "json") validateConfigurationSchema(schema);
        else if (format !== "csv" || !Array.isArray(schema.requiredColumns) || !schema.requiredColumns.length
          || schema.requiredColumns.some(column => typeof column !== "string" || !column) || new Set(schema.requiredColumns).size !== schema.requiredColumns.length
          || (schema.idColumn !== undefined && !schema.requiredColumns.includes(schema.idColumn))) throw new TypeError(`Invalid output schema: ${file.name}`);
      }
      const old = files.get(file.name);
      if (old && (old.format !== format || (old.schema && schema && JSON.stringify(old.schema) !== JSON.stringify(schema)))) throw new TypeError(`Conflicting output contract: ${file.name}`);
      const role = file.role ?? old?.role ?? "artifact";
      if (!["artifact", "executed-notebook", "manifest", "checksums"].includes(role)) throw new TypeError("Invalid output role.");
      files.set(file.name, { name: file.name, format, mimeType: FORMATS[format], role,
        maxBytes: Math.min(old?.maxBytes ?? Infinity, file.maxBytes), ...(old?.schema || schema ? { schema: structuredClone(old?.schema ?? schema) } : {}) });
    }
  }
  return { version: "1.0.0", transport, requiredFiles: [...files.values()] };
}

// For the submission owner: validate supplied bytes, never participant-declared sizes/hashes.
// Identity/signature/cell verification is provided separately by verifyNotebookHandoff.
export function validateOutputArtifacts(artifacts, contract) {
  if (!Array.isArray(artifacts)) throw new TypeError("Artifact byte records required.");
  const normalized = normalizeOutputContract(contract);
  const expected = new Map(normalized.requiredFiles.map(file => [file.name, file]));
  const byName = new Map();
  for (const artifact of artifacts) {
    if (!expected.has(artifact?.name) || byName.has(artifact.name)) throw new Error("Unexpected or duplicate artifact filename.");
    if (!(typeof artifact.content === "string" || Buffer.isBuffer(artifact.content))) throw new TypeError("Artifact content bytes required.");
    const bytes = Buffer.isBuffer(artifact.content) ? artifact.content : Buffer.from(artifact.content, "utf8");
    const spec = expected.get(artifact.name);
    if (bytes.length > spec.maxBytes || !bytes.length) throw new Error(`Invalid artifact size: ${artifact.name}`);
    if (spec.format === "csv") {
      const rows = parseCsv(bytes.toString("utf8"));
      if (!rows.length) throw new Error(`Empty prediction/search CSV: ${artifact.name}`);
      for (const row of rows) if ((spec.schema?.requiredColumns || []).some(column => !(column in row) || row[column] === "")) throw new Error(`Missing CSV fields: ${artifact.name}`);
      if (spec.schema?.idColumn && new Set(rows.map(row => row[spec.schema.idColumn])).size !== rows.length) throw new Error(`Duplicate CSV IDs: ${artifact.name}`);
    } else {
      const data = JSON.parse(bytes.toString("utf8"));
      if (spec.schema) validateConfiguration(spec.schema, data);
    }
    byName.set(artifact.name, { name: artifact.name, bytes: bytes.length, sha256: hash(bytes), content: bytes });
  }
  for (const spec of expected.values()) if (!byName.has(spec.name)) throw new Error(`Missing required artifact: ${spec.name}`);
  const declared = JSON.parse(byName.get("artifact_checksums.json").content.toString("utf8"));
  const dataFiles = normalized.requiredFiles.filter(file => file.role === "artifact");
  if (!Array.isArray(declared.files) || declared.files.length !== dataFiles.length || new Set(declared.files.map(file => file.name)).size !== declared.files.length) throw new Error("Invalid artifact checksum inventory.");
  for (const spec of dataFiles) {
    const actual = byName.get(spec.name), entry = declared.files.find(file => file.name === spec.name);
    if (!entry || entry.sha256 !== actual.sha256 || entry.sizeBytes !== actual.bytes) throw new Error(`Artifact checksum mismatch: ${spec.name}`);
  }
  return [...byName.values()].map(({ content, ...record }) => record);
}
