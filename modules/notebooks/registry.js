export const notebookTemplateRegistry = new Map();

export function registerNotebookTemplate(id, definition) {
  if (!id || typeof definition?.generate !== "function") throw new TypeError("Notebook template id and generator are required.");
  notebookTemplateRegistry.set(id, definition);
  return definition;
}

export function generateNotebook(templateId, parameters) {
  const template = notebookTemplateRegistry.get(templateId);
  if (!template) throw new Error(`Unknown notebook template: ${templateId}`);
  return template.generate(parameters);
}
