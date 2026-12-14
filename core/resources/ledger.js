import crypto from "node:crypto";

export class ResourceLedger {
  constructor({ reserve, release, getSpent } = {}) {
    this.reserve = reserve;
    this.release = release;
    this.getSpent = getSpent;
  }
}

export function reservationId(input = crypto.randomUUID()) {
  return crypto.createHash("sha256").update(String(input)).digest("hex");
}
