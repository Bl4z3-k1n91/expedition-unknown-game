import { registerNotebookTemplate } from "./registry.js";

export const genericNotebookTemplate = registerNotebookTemplate("generic-notebook-v1", {
  version: "1.0.0",
  description: "Starter notebook placeholder for external execution.",
  generate: ({ parameters = {}, artifactContract = {} } = {}) => JSON.stringify({
    nbformat: 4,
    nbformat_minor: 5,
    metadata: { kernelspec: { display_name: "Python 3", language: "python", name: "python3" } },
    cells: [{
      cell_type: "code",
      execution_count: null,
      metadata: { stableCellId: "template-execution" },
      outputs: [],
      source: [
        "# Replace this template with event-specific external training code.\n",
        "# The platform must not execute uploaded notebook code.\n",
        `CONFIG = ${JSON.stringify(parameters)}\n`,
        `ARTIFACT_CONTRACT = ${JSON.stringify(artifactContract)}\n`
      ]
    }]
  }, null, 2),
  filename: ({ eventId = "competition" }) => `${String(eventId).replace(/[^A-Za-z0-9_-]/g, "-")}-template.ipynb`
});
