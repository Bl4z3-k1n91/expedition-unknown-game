import { json } from "./_gateway.js";
import { handleArchiveRound } from "../events/clearway/round-one.js";

export default function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "POST required" });
  res.setHeader?.("Cache-Control", "no-store");
  try {
    return json(res, 200, handleArchiveRound(req.body || {}));
  } catch (error) {
    return json(res, error.status || 500, { error: error.status ? error.message : "Archive Reconstruction could not be loaded." });
  }
}
