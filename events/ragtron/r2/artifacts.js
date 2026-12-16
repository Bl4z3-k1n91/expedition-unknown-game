import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const maxArchiveBytes = 1 * 1024 * 1024;
const root = fileURLToPath(new URL("../../..", import.meta.url));
const validator = path.join(root, "ragtron", "r2", "archive.py");

export function artifactDirectory() {
  return path.resolve(process.env.RAGTRON_R2_ARTIFACT_DIR || path.join(root, "data", "private", "ragtron", "r2", "artifacts"));
}

function pythonCommand() {
  return process.env.RAGTRON_PYTHON || (process.platform === "win32" ? "python" : "python3");
}

function inspectArchive(file) {
  try {
    const output = execFileSync(pythonCommand(), [validator, file], {
      // Archive inspection is bounded by the archive limits, but a cold Python
      // process can take longer than five seconds when the test suite or an
      // event host is under load.  Keep a finite DoS boundary without turning
      // transient scheduler contention into a false malformed-upload error.
      encoding: "utf8", timeout: 15_000, maxBuffer: 64 * 1024, windowsHide: true,
    });
    return JSON.parse(output);
  } catch (error) {
    const reason = String(error.stderr || error.message || "archive validation failed").trim();
    throw Object.assign(new Error(reason.replace(/^ragtron-r2-archive:\s*/, "") || "archive validation failed"), { status: 400 });
  }
}

function archivePath(id) {
  if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    throw Object.assign(new Error("A UUID submission ID is required."), { status: 400 });
  }
  return path.join(artifactDirectory(), `${id}.zip`);
}

export function storeArchive(submissionId, content) {
  if (!Buffer.isBuffer(content) || content.length === 0 || content.length > maxArchiveBytes) {
    throw Object.assign(new Error("Round 2 archive must be a non-empty ZIP no larger than 1 MiB."), { status: 413 });
  }
  const destination = archivePath(submissionId);
  const incomingSha = createHash("sha256").update(content).digest("hex");
  fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
  if (fs.existsSync(destination)) {
    const inspection = inspectArchive(destination);
    if (inspection.sha256 !== incomingSha) throw Object.assign(new Error("Submission ID is already in use."), { status: 409 });
    return { path: destination, sha256: inspection.sha256, bytes: inspection.bytes, manifest: inspection.manifest, files: inspection.files, existing: true };
  }
  const temporary = path.join(path.dirname(destination), `.incoming-${randomUUID()}.zip`);
  try {
    fs.writeFileSync(temporary, content, { flag: "wx", mode: 0o600 });
    const inspection = inspectArchive(temporary);
    fs.renameSync(temporary, destination);
    return { path: destination, sha256: inspection.sha256, bytes: inspection.bytes, manifest: inspection.manifest, files: inspection.files, existing: false };
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

export function removeArchive(submissionId) {
  fs.rmSync(archivePath(submissionId), { force: true });
}
