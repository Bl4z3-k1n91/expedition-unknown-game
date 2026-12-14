import { registerNotebookTemplate } from "./registry.js";
import { buildDatasetLoader, pythonJSON } from "./loaders.js";

// Preserve the previously registered 1.0.0 generator; this release adds input contracts.
export const genericDataTemplate = registerNotebookTemplate("generic-notebook-v1", {
  version: "1.1.0",
  description: "Starter notebook with validated settings and public CSV inputs; training is not implemented yet.",
  configurationSchema: {
    type: "object",
    properties: {
      mode: { type: "string", enum: ["template"], default: "template" },
      randomState: { type: "integer", minimum: 0, maximum: 999999, default: 42 }
    }
  },
  datasetInputs: {
    training: { format: "csv", requiredColumns: ["id", "label"] },
    test: { format: "csv", requiredColumns: ["id"] }
  },
  generate: ({ parameters, datasetReferences, artifactContract = null }) => {
    const cell = (id, source) => ({
      id, cell_type: "code", execution_count: null, metadata: { stableCellId: id }, outputs: [],
      source: source.split("\n").map(line => `${line}\n`)
    });
    return JSON.stringify({
      nbformat: 4, nbformat_minor: 5,
      metadata: { kernelspec: { display_name: "Python 3", language: "python", name: "python3" } },
      cells: [
        cell("dataset-loader", buildDatasetLoader(datasetReferences)),
        cell("template-execution", `# Run all cells. Attach the exact public files locally or as a Kaggle Dataset.\nCONFIG = ${pythonJSON(parameters)}\nARTIFACT_CONTRACT = ${pythonJSON(artifactContract)}\ntraining_rows = load_csv('training')\ntest_rows = load_csv('test')\nprint(f'Loaded {len(training_rows)} training rows and {len(test_rows)} test rows.')\nprint('Starter template only: model training and artifact export are not implemented yet.')`)
      ]
    }, null, 2);
  },
  filename: ({ eventId = "competition" }) => `${String(eventId).replace(/[^A-Za-z0-9_-]/g, "-")}-template.ipynb`
});
