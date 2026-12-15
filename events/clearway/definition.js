import { defineEvent } from "../../core/events/registry.js";

export const clearwayEvent = defineEvent({
  id: "clearway",
  name: "Signal Lost: Operation Clearway",
  version: "1.0.0",
  description: "Reconstruct the incident archive to bring the Meridian Avenue junction back online.",
  stages: [{
    id: "event1",
    name: "Archive Reconstruction",
    durationSeconds: 15 * 60,
    workspace: "archive-reconstruction"
  }]
});
