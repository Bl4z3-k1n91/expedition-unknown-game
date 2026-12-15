import { createHash } from "node:crypto";
import { prepareNotebookInput } from "./registry.js";
import { normalizeOutputContract } from "./outputs.js";

export const sha256 = value => createHash("sha256").update(value).digest("hex");
export function canonicalJSON(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJSON(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

export function readNotebook(value, { allowLegacyCellIds = false } = {}) {
  const notebook = typeof value === "string" ? JSON.parse(value) : structuredClone(value);
  if (notebook?.nbformat !== 4 || !Number.isInteger(notebook.nbformat_minor) || notebook.nbformat_minor < 5
    || !notebook.metadata || typeof notebook.metadata !== "object" || !Array.isArray(notebook.cells) || !notebook.cells.length) {
    throw new TypeError("Generator must return an IPYNB v4.5 notebook with metadata and cells.");
  }
  const ids = new Set();
  for (const cell of notebook.cells) {
    if (allowLegacyCellIds && cell && cell.id === undefined) cell.id = cell.metadata?.stableCellId;
    if (typeof cell?.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(cell.id) || ids.has(cell.id)) throw new TypeError("Notebook cells require unique stable IDs.");
    ids.add(cell.id);
    if (!["code", "markdown", "raw"].includes(cell.cell_type) || !cell.metadata || typeof cell.metadata !== "object"
      || !(typeof cell.source === "string" || (Array.isArray(cell.source) && cell.source.every(line => typeof line === "string")))) throw new TypeError(`Invalid notebook cell: ${cell.id}`);
    if (cell.cell_type === "code" && (!Array.isArray(cell.outputs) || !(cell.execution_count === null || (Number.isSafeInteger(cell.execution_count) && cell.execution_count > 0)))) throw new TypeError(`Invalid code-cell execution fields: ${cell.id}`);
  }
  return notebook;
}

export const cellSource = cell => (Array.isArray(cell.source) ? cell.source.join("") : cell.source).replace(/\r\n?/g, "\n");
const cellHash = cell => sha256(canonicalJSON({ id: cell.id, type: cell.cell_type, source: cellSource(cell) }));
const byCellId = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

export function normalizeEditingPolicy(value = { mode: "immutable" }) {
  if (!value || !["immutable", "restricted", "editable"].includes(value.mode)
    || Object.keys(value).some(key => !["mode", "editableCellIds", "allowAdditions", "allowDeletions", "allowReordering"].includes(key))) throw new TypeError("Invalid notebook editing policy.");
  const editableCellIds = value.editableCellIds ?? [];
  if (!Array.isArray(editableCellIds) || editableCellIds.some(id => typeof id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(id))
    || new Set(editableCellIds).size !== editableCellIds.length || (value.mode !== "restricted" && editableCellIds.length)) throw new TypeError("Invalid editable cell IDs.");
  const policy = { mode: value.mode, editableCellIds: [...editableCellIds] };
  for (const key of ["allowAdditions", "allowDeletions", "allowReordering"]) {
    if (value[key] !== undefined && typeof value[key] !== "boolean") throw new TypeError(`Invalid editing-policy flag: ${key}`);
    policy[key] = value[key] ?? false;
    if (value.mode === "immutable" && policy[key]) throw new TypeError("Immutable notebooks cannot change structure.");
  }
  return policy;
}

export function buildNotebook(template, input, identity) {
  const approved = prepareNotebookInput(template.id, template.version, input);
  const outputContract = normalizeOutputContract(template.outputContract, approved.artifactContract);
  const editingPolicy = normalizeEditingPolicy(template.editingPolicy);
  const notebook = readNotebook(template.generate({ ...approved, artifactContract: outputContract, issuance: identity }), { allowLegacyCellIds: true });
  const ids = new Set(notebook.cells.map(cell => cell.id));
  if (editingPolicy.editableCellIds.some(id => !ids.has(id))) throw new TypeError("Editing policy names an unknown cell.");
  notebook.metadata.competition = { notebookId: identity.notebookId, templateId: template.id, templateVersion: template.version };
  const cells = notebook.cells.map(cell => {
    const editable = editingPolicy.mode === "editable" || (editingPolicy.mode === "restricted" && editingPolicy.editableCellIds.includes(cell.id));
    cell.metadata.competition = { editable };
    return { id: cell.id, cellType: cell.cell_type, editable, sourceHash: cellHash(cell) };
  });
  const sourceHash = sha256(canonicalJSON(cells.filter(cell => !cell.editable).sort(byCellId)));
  return { notebook: JSON.stringify(notebook, null, 2), approved, outputContract, editingPolicy, cells, sourceHash };
}

// The caller must authenticate the manifest before trusting its cells or policy.
export function verifyNotebookPolicy(value, manifest, { requireExecuted = false } = {}) {
  const notebook = readNotebook(value);
  const policy = normalizeEditingPolicy(manifest.editingPolicy);
  if (!Array.isArray(manifest.cells) || !manifest.cells.length) throw new Error("Manifest cell contract required.");
  const expected = new Map(manifest.cells.map(cell => [cell.id, cell]));
  if (expected.size !== manifest.cells.length) throw new Error("Duplicate manifest cell ID.");
  const actual = new Map(notebook.cells.map(cell => [cell.id, cell]));
  const identity = notebook.metadata.competition;
  if (identity?.notebookId !== manifest.notebookId || identity.templateId !== manifest.templateId || identity.templateVersion !== manifest.templateVersion) throw new Error("Notebook issuance identity mismatch.");
  for (const cell of manifest.cells) {
    const submitted = actual.get(cell.id);
    if (!submitted) {
      if (!policy.allowDeletions || !cell.editable) throw new Error(`Issued cell deleted: ${cell.id}`);
    } else if (submitted.cell_type !== cell.cellType || (!cell.editable && cellHash(submitted) !== cell.sourceHash)) throw new Error(`Protected cell changed: ${cell.id}`);
  }
  if (!policy.allowAdditions && notebook.cells.some(cell => !expected.has(cell.id))) throw new Error("Additional notebook cells are not allowed.");
  if (!policy.allowReordering) {
    const issuedOrder = manifest.cells.filter(cell => actual.has(cell.id)).map(cell => cell.id);
    const submittedOrder = notebook.cells.filter(cell => expected.has(cell.id)).map(cell => cell.id);
    if (canonicalJSON(issuedOrder) !== canonicalJSON(submittedOrder)) throw new Error("Notebook cells reordered.");
  }
  const protectedCells = manifest.cells.filter(cell => !cell.editable).sort(byCellId);
  if (sha256(canonicalJSON(protectedCells)) !== manifest.sourceHash) throw new Error("Manifest source hash mismatch.");
  if (requireExecuted && notebook.cells.some(cell => cell.cell_type === "code" && cellSource(cell).trim()
    && (!Number.isSafeInteger(cell.execution_count) || cell.execution_count < 1 || cell.outputs.some(output => output.output_type === "error")))) throw new Error("Executed notebook without cell errors required.");
  return { notebookId: manifest.notebookId, protectedCells: protectedCells.length };
}
