import { createHash } from "node:crypto";

export const submissionTypeRegistry = new Map();

export function registerSubmissionType(id, contract) {
  if (!id || typeof contract !== "object") throw new TypeError("Submission type id and contract are required.");
  submissionTypeRegistry.set(id, contract);
  return contract;
}

export function getSubmissionType(id) {
  const contract = submissionTypeRegistry.get(id);
  if (!contract) throw new Error(`Unknown submission type: ${id}`);
  return contract;
}

export function validateArtifactFiles(files, contract) {
  if (!Array.isArray(files)) throw new TypeError("Submitted files must be an array.");
  if (!contract?.requiredFiles?.length) throw new Error("Submission contract has no required files.");
  const byName = new Map(files.map(file => [file.name, file]));
  for (const required of contract.requiredFiles) {
    const file = byName.get(required.name);
    if (!file) throw new Error(`Missing required artifact: ${required.name}`);
    if (required.maxBytes && file.bytes > required.maxBytes) throw new Error(`Artifact exceeds size limit: ${required.name}`);
    if (required.mimeType && file.mimeType && file.mimeType !== required.mimeType) throw new Error(`Invalid artifact type: ${required.name}`);
  }
  return files.map(file => ({ ...file, sha256: file.content ? createHash("sha256").update(file.content).digest("hex") : file.sha256 }));
}
