import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import { database, logActivity, transaction } from "../../../db/sqlite.js";
import { fail } from "../../../core/rooms/access.js";
import { storeArchive } from "./artifacts.js";

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function manifestSignature(manifest) {
  const secret = process.env.RAGTRON_R2_VARIANT_SECRET;
  if (!secret || Buffer.byteLength(secret) < 16) fail(503, "Round 2 organizer signing secret is not configured.");
  const payload = { ...manifest };
  delete payload.signature;
  return createHmac("sha256", secret).update(canonicalJson(payload)).digest("hex");
}

function verifyManifest(manifest, room, player) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest) ||
      manifest.room !== room || manifest.team !== player || typeof manifest.signature !== "string") {
    fail(409, "Kit manifest identity mismatch.");
  }
  const expected = manifestSignature(manifest);
  if (!/^[a-f0-9]{64}$/i.test(manifest.signature) || !timingSafeEqual(Buffer.from(manifest.signature, "hex"), Buffer.from(expected, "hex"))) {
    fail(409, "Kit manifest signature is invalid.");
  }
}

export function queueR2Archive({ room, player, submissionId, kind, archive }) {
  if (!['check', 'final'].includes(kind)) fail(400, "Round 2 upload kind must be check or final.");
  const stored = storeArchive(submissionId, archive);
  try {
    return transaction(() => {
      const existing = database.prepare("SELECT room_pin, player_name, kind, archive_sha256, status FROM ragtron_r2_artifacts WHERE id = ?").get(submissionId);
      if (existing) {
        if (existing.room_pin !== room || existing.player_name !== player || existing.kind !== kind || existing.archive_sha256 !== stored.sha256) {
          fail(409, "Submission ID is already in use.");
        }
        return { id: submissionId, status: existing.status, idempotent: true };
      }
      verifyManifest(stored.manifest, room, player);
      const now = Date.now();
      database.prepare(`
        INSERT INTO ragtron_r2_artifacts (id, room_pin, player_name, kind, archive_path, archive_sha256, archive_bytes,
          manifest_sha256, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)
      `).run(submissionId, room, player, kind, stored.path, stored.sha256, stored.bytes,
        createHash("sha256").update(canonicalJson(stored.manifest)).digest("hex"), now, now);
      logActivity(room, player, kind === "check" ? "r2_check_queued" : "r2_final_queued", { submissionId });
      return { id: submissionId, status: "queued", idempotent: false };
    });
  } catch (error) {
    if (!stored.existing) {
      // The file is not useful without its committed database metadata.
      try { fs.rmSync(stored.path, { force: true }); } catch {}
    }
    throw error;
  }
}
