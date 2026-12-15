import { json } from "./_gateway.js";
import { roundAction } from "../events/ragtron/round-one.js";
import { roundTwoStarter } from "../events/ragtron/round-two.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "POST required" });
  res.setHeader("Cache-Control", "no-store");
  try {
    const body = req.body || {};
    const round = body.round ?? "r1";
    if (round !== "r1" && round !== "r2") return json(res, 400, { error: "Unknown RAGtron round." });
    if (round === "r2" && body.action !== "starter") {
      return json(res, 400, { error: "Round 2 currently supports starter download and local practice checks." });
    }
    const result = round === "r2" ? await roundTwoStarter(body) : roundAction(body);
    if (Buffer.isBuffer(result)) {
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", `attachment; filename="ragtron-${round}.zip"`);
      return res.end(result);
    }
    return json(res, req.body?.action === "submit" ? 202 : 200, result);
  } catch (error) {
    if (!error.status) console.error("RAGtron request failed", error);
    return json(res, error.status || 500, { error: error.status ? error.message : "RAGtron request failed." });
  }
}
