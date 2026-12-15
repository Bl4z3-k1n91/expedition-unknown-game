import "./generic-template.js";
import "./generic-data-template.js";
import "./templates/tabular-classification.js";

export {
  registerNotebookTemplate,
  getNotebookTemplate,
  listNotebookTemplates,
  prepareNotebookInput,
  generateNotebook,
  createNotebookTemplateRegistry
} from "./registry.js";
