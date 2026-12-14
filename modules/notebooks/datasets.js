import { publicDatasetManifest } from "../datasets/dataset-registry.js";

const FORMATS = new Set(["csv", "json", "text", "binary"]);
const ROLE = /^[a-z][a-z0-9_]*$/;
const SAFE_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

export function validateDatasetInputs(inputs) {
  if (!isObject(inputs)) throw new TypeError("datasetInputs must be an object.");
  for (const [role, requirement] of Object.entries(inputs)) {
    if (!ROLE.test(role) || ["constructor", "prototype", "__proto__"].includes(role) || !isObject(requirement)) throw new TypeError("Invalid dataset input role.");
    if (!FORMATS.has(requirement.format)) throw new TypeError(`Unsupported dataset format for ${role}.`);
    if (Object.keys(requirement).some(key => !["format", "requiredColumns"].includes(key))) throw new TypeError(`Unknown dataset requirement for ${role}.`);
    if (requirement.requiredColumns !== undefined && (requirement.format !== "csv" || !Array.isArray(requirement.requiredColumns)
      || requirement.requiredColumns.some(column => typeof column !== "string" || !column)
      || new Set(requirement.requiredColumns).size !== requirement.requiredColumns.length)) throw new TypeError(`Invalid requiredColumns for ${role}.`);
  }
}

// Read only the existing dataset service's public manifest, never its private references.
export function resolveNotebookDatasets({ datasetId, datasetVersion, bindings = {}, inputs = {} }) {
  validateDatasetInputs(inputs);
  if (!isObject(bindings) || Object.keys(bindings).some(role => !Object.hasOwn(inputs, role))) throw new TypeError("Unknown dataset binding role.");
  const roles = Object.keys(inputs);
  if (!roles.length) return null;
  if (typeof datasetId !== "string" || !datasetId || typeof datasetVersion !== "string" || !datasetVersion) throw new TypeError("Notebook inputs require a pinned dataset ID and version.");
  const manifest = publicDatasetManifest(datasetId, datasetVersion);
  const files = roles.map(role => {
    const name = bindings[role];
    if (typeof name !== "string" || !SAFE_FILE.test(name) || name.includes("..")) throw new TypeError(`Missing or invalid public dataset binding: ${role}`);
    const file = manifest.publicFiles.find(item => item.name === name);
    if (!file) throw new TypeError(`Notebook input ${role} must reference a public dataset file.`);
    if (file.schema?.type !== inputs[role].format) throw new TypeError(`Dataset format does not match ${role}: expected ${inputs[role].format}.`);
    const requiredColumns = [...new Set([...(inputs[role].requiredColumns || []),
      ...(inputs[role].format === "csv" ? [file.schema?.rowKey, file.schema?.labelColumn].filter(Boolean) : [])])];
    return { role, name, format: inputs[role].format, sha256: file.sha256, sizeBytes: file.sizeBytes, requiredColumns };
  });
  return { id: manifest.id, version: manifest.version, files };
}

export function validateDatasetReferences(inputs, reference) {
  const roles = Object.keys(inputs);
  if (!roles.length) {
    if (reference != null) throw new TypeError("Template does not accept dataset references.");
    return null;
  }
  if (!isObject(reference) || typeof reference.id !== "string" || !reference.id || typeof reference.version !== "string" || !reference.version
    || !Array.isArray(reference.files) || reference.files.length !== roles.length) throw new TypeError("Template requires dataset references for every input role.");
  const seen = new Set();
  for (const file of reference.files) {
    const requirement = inputs[file?.role];
    if (!requirement || seen.has(file.role) || !Object.hasOwn(inputs, file.role)) throw new TypeError("Unknown or duplicate dataset role.");
    seen.add(file.role);
    if (typeof file.name !== "string" || !SAFE_FILE.test(file.name) || file.name.includes("..") || file.format !== requirement.format
      || typeof file.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(file.sha256) || !Number.isSafeInteger(file.sizeBytes) || file.sizeBytes < 0
      || !Array.isArray(file.requiredColumns) || file.requiredColumns.some(column => typeof column !== "string" || !column)
      || (requirement.requiredColumns || []).some(column => !file.requiredColumns.includes(column))) throw new TypeError(`Invalid dataset reference: ${file.role}`);
  }
  // Whitelist fields even for direct server-side generator callers.
  return { id: reference.id, version: reference.version, files: reference.files.map(({ role, name, format, sha256, sizeBytes, requiredColumns }) =>
    ({ role, name, format, sha256, sizeBytes, requiredColumns: [...requiredColumns] })) };
}
