import { defineEvent } from "../../core/events/registry.js";

export const ragtronEvent = defineEvent({
  id: "ragtron",
  name: "RAGtron: The Trial of ORACLE",
  version: "1.0.0",
  description: "Restore ORACLE’s campus archive search in Rebuild the Memory.",
  stages: [
    { id: "r1", name: "Rebuild the Memory", durationSeconds: 40 * 60, maxPoints: 15 },
    // Round 2's runtime is deliberately developed on its own branch.  Its
    // contract lives here so Round 3 can depend on the generic published-stage
    // record instead of importing any Round 2 implementation details.
    { id: "r2", name: "Find the Sabotage", durationSeconds: 45 * 60, maxPoints: 20, dependencies: ["r1"] },
    { id: "r3", name: "Hallucination Court", durationSeconds: 45 * 60, maxPoints: 20, dependencies: ["r2"] },
  ]
});
