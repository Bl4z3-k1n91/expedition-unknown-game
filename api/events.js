import { json } from "./_gateway.js";
import "../events/index.js";
import "../modules/datasets/index.js";
import { listEvents, getEvent } from "../events/index.js";

export default function handler(req, res) {
  if (req.method !== "GET") return json(res, 405, { error: "GET required" });
  const url = new URL(req.url || "/api/events", "http://localhost");
  const id = url.searchParams.get("id");
  try {
    return json(res, 200, id ? { event: getEvent(id) } : { events: listEvents() });
  } catch (error) {
    return json(res, 404, { error: error.message });
  }
}
