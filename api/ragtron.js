import { json } from "./_gateway.js";
import { roundAction } from "../events/ragtron/round-one.js";
import { r3Action, r3Board } from "../events/ragtron/round-three.js";

export default function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "POST required" });
  res.setHeader("Cache-Control", "no-store");
  try {
    const result = req.body?.action === "r3Board" ? r3Board(req.body || {}) : String(req.body?.action || "").startsWith("r3") ? r3Action(req.body || {}) : roundAction(req.body || {});
    if (Buffer.isBuffer(result)) {
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", `attachment; filename="${String(req.body?.action || "") === "r3Starter" ? "ragtron-r3.zip" : "ragtron-r1.zip"}"`);
      return res.end(result);
    }
    return json(res, req.body?.action === "submit" ? 202 : 200, result);
  } catch (error) {
    if (!error.status) console.error("RAGtron request failed", error);
    return json(res, error.status || 500, { error: error.status ? error.message : "RAGtron request failed." });
  }
}
