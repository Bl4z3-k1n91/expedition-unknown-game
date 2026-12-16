import { defineEvent } from "../../core/events/registry.js";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const defaultData = fileURLToPath(new URL("../../data/private/ragtron/r1", import.meta.url));

function starterKitReady() {
  const directory = resolve(process.env.RAGTRON_DATA_DIR || defaultData);
  return ["manifest.json", "starter.zip", "hidden.jsonl"].every(file => existsSync(resolve(directory, file)));
}

export const ragtronEvent = defineEvent({
  id: "ragtron",
  name: "RAGtron: The Trial of ORACLE",
  version: "1.0.0",
  description: "Restore ORACLE’s campus archive search in Rebuild the Memory.",
  stages: [
    { id: "r1", name: "Rebuild the Memory", durationSeconds: 40 * 60, maxPoints: 15 },
    { id: "r2", name: "Find the Sabotage", durationSeconds: 45 * 60, maxPoints: 20, dependencies: ["r1"] },
  ],
  onStart() {
    if (!starterKitReady()) {
      throw Object.assign(new Error("Prepare the RAGtron starter kit before starting: python -m ragtron.prepare"), { status: 409 });
    }
  }
});
