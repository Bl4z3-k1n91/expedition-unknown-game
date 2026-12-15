import { defineEvent } from "../../core/events/registry.js";

export const ragtronEvent = defineEvent({
  id: "ragtron",
  name: "RAGtron: The Trial of ORACLE",
  version: "1.0.0",
  description: "Restore ORACLE’s campus archive search in Rebuild the Memory.",
  stages: [{ id: "r1", name: "Rebuild the Memory", durationSeconds: 40 * 60, maxPoints: 15 }]
});
