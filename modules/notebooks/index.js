import "./generic-template.js";
import "./generic-data-template.js";
import "./templates/tabular-classification.js";
import "./templates/tabular-classification-packaged.js";
import "./templates/tabular-classification-results.js";

export {
  registerNotebookTemplate,
  getNotebookTemplate,
  listNotebookTemplates,
  prepareNotebookInput,
  generateNotebook,
  createNotebookTemplateRegistry
} from "./registry.js";
