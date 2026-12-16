import { defineEvent } from "../../core/events/registry.js";

export const ragtronEvent = defineEvent({
  id: "ragtron",
  name: "RAGtron: The Trial of ORACLE",
  version: "1.1.0",
  description: "Restore ORACLE’s campus archive search and repair its sabotaged retrieval pipeline.",
  stages: [
    { id: "r1", name: "Rebuild the Memory", durationSeconds: 40 * 60, maxPoints: 15 },
    { id: "r2", name: "Find the Sabotage", durationSeconds: 45 * 60, maxPoints: 20, dependencies: ["r1"] }
  ]
});
