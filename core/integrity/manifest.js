import { createHmac, timingSafeEqual } from "node:crypto";

function secret() {
  if (process.env.COMPETITION_SIGNING_SECRET) return process.env.COMPETITION_SIGNING_SECRET;
  if (process.env.NODE_ENV === "production") throw new Error("COMPETITION_SIGNING_SECRET is required in production.");
  return "competition-template-local-state";
}

export function signManifest(manifest) {
  const canonical = JSON.stringify(Object.keys(manifest).sort().reduce((result, key) => ({ ...result, [key]: manifest[key] }), {}));
  const payload = Buffer.from(canonical).toString("base64url");
  const signature = createHmac("sha256", secret()).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function verifyManifest(token) {
  const [payload, signature] = String(token || "").split(".");
  if (!payload || !signature) throw new Error("MANIFEST_REQUIRED");
  const expected = createHmac("sha256", secret()).update(payload).digest("base64url");
  const left = Buffer.from(signature), right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) throw new Error("INVALID_MANIFEST");
  const manifest = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  if (!manifest.notebookId || !manifest.eventId || !manifest.eventVersion || !manifest.roomId || !manifest.teamId || !manifest.stageId || !manifest.templateVersion || !manifest.sourceHash) {
    throw new Error("INCOMPLETE_MANIFEST");
  }
  if (manifest.datasetVersion !== null && typeof manifest.datasetVersion !== "string") throw new Error("INVALID_DATASET_VERSION");
  return manifest;
}
