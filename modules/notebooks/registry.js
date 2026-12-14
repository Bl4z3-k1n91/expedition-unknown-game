const TEMPLATE_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const RELEASE_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function validateReference(id, version) {
  if (typeof id !== "string" || !TEMPLATE_ID.test(id)) {
    throw new TypeError("Notebook template id must be a lowercase, hyphen-separated identifier.");
  }
  if (typeof version !== "string" || !RELEASE_VERSION.test(version)) {
    throw new TypeError("Notebook template version must be an exact major.minor.patch release.");
  }
}

// Separate instances let tests and tools avoid changing the server catalog.
export function createNotebookTemplateRegistry() {
  const templates = new Map();

  function registerNotebookTemplate(id, definition) {
    validateReference(id, definition?.version);
    if (typeof definition.generate !== "function") throw new TypeError("Notebook template generator is required.");
    if (definition.filename !== undefined && typeof definition.filename !== "function") {
      throw new TypeError("Notebook template filename must be a function.");
    }
    if (definition.description !== undefined && typeof definition.description !== "string") {
      throw new TypeError("Notebook template description must be a string.");
    }
    const key = `${id}@${definition.version}`;
    if (templates.has(key)) throw new Error(`Notebook template already registered: ${key}`);
    const template = Object.freeze({
      id, version: definition.version, description: definition.description || "",
      generate: definition.generate,
      ...(definition.filename ? { filename: definition.filename } : {})
    });
    templates.set(key, template);
    return template;
  }

  function getNotebookTemplate(id, version) {
    validateReference(id, version);
    const template = templates.get(`${id}@${version}`);
    if (!template) throw new Error(`Unknown notebook template: ${id}@${version}`);
    return template;
  }

  function listNotebookTemplates() {
    return [...templates.values()].map(({ id, version, description }) => ({ id, version, description }));
  }

  function generateNotebook(id, version, parameters) {
    return getNotebookTemplate(id, version).generate(parameters);
  }

  return Object.freeze({ registerNotebookTemplate, getNotebookTemplate, listNotebookTemplates, generateNotebook });
}

export const {
  registerNotebookTemplate, getNotebookTemplate, listNotebookTemplates, generateNotebook
} = createNotebookTemplateRegistry();
