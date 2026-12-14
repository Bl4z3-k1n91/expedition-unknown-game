import { json } from "./_gateway.js";
import { roomAction } from "../core/rooms/service.js";

export default function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "POST required" });
  res.setHeader?.("Cache-Control", "no-store");
  try {
    const result = roomAction(req.body || {});
    return json(res, req.body.action === "create" ? 201 : 200, result);
  } catch (error) {
    return json(res, error.status || 500, { error: error.status ? error.message : "Room operation failed" });
  }
}
