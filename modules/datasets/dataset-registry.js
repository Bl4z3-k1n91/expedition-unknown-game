import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const registry = new Map();
const currentVersions = new Map();
const loaders = new Map();
const SHA256 = /^[a-f0-9]{64}$/;
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function normalizeFiles(files, { privateFile = false } = {}) {
  const normalized = files.map(file => typeof file === "string" ? { name: file } : { ...file });
  const names = new Set();
  for (const file of normalized) {
    if (typeof file.name !== "string" || !SAFE_NAME.test(file.name) || file.name.includes("..")) {
      throw new TypeError(`Invalid dataset filename: ${file.name}`);
    }
    if (names.has(file.name)) throw new TypeError(`Duplicate dataset filename: ${file.name}`);
    names.add(file.name);
    if (file.sha256 !== undefined && !SHA256.test(file.sha256)) {
      throw new TypeError(`Invalid SHA-256 for dataset file: ${file.name}`);
    }
    if (!privateFile && !file.sha256) {
      throw new TypeError(`Public dataset file requires a pinned SHA-256: ${file.name}`);
    }
    if (privateFile && file.blobPath && (file.blobPath.startsWith("/") || file.blobPath.split("/").some(part => !SAFE_NAME.test(part)))) {
      throw new TypeError(`Invalid private Blob pathname: ${file.blobPath}`);
    }
    if (file.maxBytes !== undefined && (!Number.isSafeInteger(file.maxBytes) || file.maxBytes < 1)) {
      throw new TypeError(`Invalid size limit for dataset file: ${file.name}`);
    }
  }
  return normalized;
}

export function registerDataset(id, definition) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id || "") || !definition || typeof definition !== "object") {
    throw new TypeError("Dataset id and definition are required.");
  }
  if (!definition.version || typeof definition.version !== "string" || definition.version.length > 64) {
    throw new TypeError("Dataset version is required.");
  }
  if (!definition.root || typeof definition.root !== "string") throw new TypeError("Dataset root is required.");
  const root = path.resolve(definition.root);
  const privateRoot = definition.privateRoot ? path.resolve(definition.privateRoot) : null;
  if (!Array.isArray(definition.publicFiles) || !Array.isArray(definition.privateFiles)) {
    throw new TypeError("Dataset publicFiles and privateFiles must be arrays.");
  }
  const publicFiles = normalizeFiles(definition.publicFiles);
  const privateFiles = normalizeFiles(definition.privateFiles, { privateFile: true });
  const publicNames = new Set(publicFiles.map(file => file.name));
  if (privateFiles.some(file => publicNames.has(file.name))) {
    throw new TypeError("A dataset file cannot be both public and private.");
  }
  if (definition.evaluator) {
    const evaluation = definition.evaluation;
    const contract = definition.artifactContracts?.[evaluation?.artifactContract];
    const reference = privateFiles.find(file => file.name === evaluation?.referenceFile);
    if (!evaluation || !contract || !reference || !privateRoot) {
      throw new TypeError("Evaluation requires a private reference, private fixture root, and artifact contract.");
    }
    if (privateRoot === root || privateRoot.startsWith(`${root}${path.sep}`)) {
      throw new TypeError("Private dataset fixtures must be stored outside the public dataset root.");
    }
    if (!reference.sha256 || !reference.blobPath || !reference.maxBytes) {
      throw new TypeError("Evaluation reference files require a pinned hash, size limit, and private Blob pathname.");
    }
    if (typeof contract.format !== "string" || !contract.format || !contract.filename || !Number.isSafeInteger(contract.maxBytes) || contract.maxBytes < 1) {
      throw new TypeError("Evaluation artifact contracts require a format, filename, and size limit.");
    }
    if (definition.evaluator === "classification-macro-f1") {
      if (![evaluation.idColumn, evaluation.truthIdColumn, evaluation.truthLabelColumn, evaluation.predictionColumn].every(value => typeof value === "string" && value)) {
        throw new TypeError("Classification evaluation requires ID, label and prediction columns.");
      }
      if (!Array.isArray(evaluation.labels) || !evaluation.labels.length || evaluation.labels.some(label => typeof label !== "string" || !label) || new Set(evaluation.labels).size !== evaluation.labels.length) {
        throw new TypeError("Classification evaluation requires a unique, non-empty label list.");
      }
      if (contract.format !== "csv") throw new TypeError("Classification evaluation artifacts must use CSV format.");
      const requiredColumns = contract.requiredColumns || [contract.idColumn, contract.valueColumn];
      if (!requiredColumns.includes(evaluation.idColumn) || !requiredColumns.includes(evaluation.predictionColumn)) {
        throw new TypeError("Evaluation artifact contract must require its configured ID and prediction columns.");
      }
    }
  }

  const dataset = {
    ...definition,
    id,
    root,
    privateRoot,
    publicFiles,
    privateFiles
  };
  const versions = registry.get(id) || new Map();
  if (versions.has(dataset.version)) throw new Error(`Dataset version is already registered: ${id}@${dataset.version}`);
  versions.set(dataset.version, dataset);
  registry.set(id, versions);
  if (definition.current !== false || !currentVersions.has(id)) currentVersions.set(id, dataset.version);
  return dataset;
}

export function getDataset(id, version = null) {
  const versions = registry.get(id);
  if (!versions) throw new Error(`Unknown dataset: ${id}`);
  const selectedVersion = version || currentVersions.get(id);
  const dataset = versions.get(selectedVersion);
  if (!dataset) throw new Error(`Dataset version unavailable: ${id}@${selectedVersion}`);
  return dataset;
}

export function listDatasets() {
  return [...registry.values()].flatMap(versions => [...versions.values()]);
}

function resolvePublicFile(dataset, filename) {
  const file = dataset.publicFiles.find(item => item.name === filename);
  if (!file) throw new Error(`Unknown public dataset file: ${filename}`);

  const root = fs.realpathSync(dataset.root);
  const resolved = fs.realpathSync(path.resolve(root, file.name));
  if (!resolved.startsWith(`${root}${path.sep}`) || !fs.statSync(resolved).isFile()) {
    throw new Error(`Dataset file is outside the configured root: ${file.name}`);
  }
  return { file, resolved };
}

function verifyHash(contents, expected, filename) {
  const actual = createHash("sha256").update(contents).digest("hex");
  if (actual !== expected) throw new Error(`Dataset integrity check failed for ${filename}`);
  return actual;
}

async function readPrivateStream(stream, maxBytes, filename) {
  const reader = stream.getReader();
  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new Error(`Private dataset file exceeds its configured size limit: ${filename}`);
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function fileSha256(filePath) {
  return createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

export function publicDatasetManifest(id, version = null) {
  const dataset = getDataset(id, version);
  const publicFiles = dataset.publicFiles.map(file => {
    const { resolved } = resolvePublicFile(dataset, file.name);
    const contents = fs.readFileSync(resolved);
    const sha256 = verifyHash(contents, file.sha256, file.name);
    return {
      name: file.name,
      required: file.required !== false,
      schema: file.schema || null,
      sizeBytes: contents.length,
      sha256
    };
  });
  return {
    id,
    version: dataset.version,
    description: dataset.description || null,
    publicFiles,
    artifactContracts: dataset.artifactContracts || {},
    evaluator: dataset.evaluator
  };
}

export function readPublicDatasetFile(id, version, filename) {
  if (typeof version !== "string" || !version) throw new Error("Dataset download requires a version.");
  const dataset = getDataset(id, version);
  const { file, resolved } = resolvePublicFile(dataset, filename);
  const contents = fs.readFileSync(resolved);
  const sha256 = verifyHash(contents, file.sha256, file.name);
  return { contents, sha256, sizeBytes: contents.length, file };
}

export function registerDatasetLoader(id, loader) {
  if (!id || typeof loader !== "function") throw new TypeError("Dataset id and loader are required.");
  loaders.set(id, loader);
  return loader;
}

export function loadPublicDataset(id, version = null) {
  const dataset = getDataset(id, version);
  const loader = loaders.get(id);
  if (!loader) throw new Error(`No public loader registered for dataset: ${id}`);
  return loader({ dataset, access: "public" });
}

export async function loadPrivateReference(id, filename = null, version = null) {
  const dataset = getDataset(id, version);
  const file = filename
    ? dataset.privateFiles.find(item => item.name === filename)
    : dataset.privateFiles[0];
  if (!file) throw new Error(`Unknown private dataset file: ${filename || ""}`);

  let contents;
  if (process.env.NODE_ENV === "production") {
    if (!file.blobPath || (!process.env.BLOB_STORE_ID && !process.env.BLOB_READ_WRITE_TOKEN)) {
      throw new Error("Private dataset storage is not configured.");
    }
    const { get } = await import("@vercel/blob");
    const result = await get(file.blobPath, { access: "private" });
    if (!result || result.statusCode !== 200) throw new Error(`Private dataset file is unavailable: ${file.name}`);
    if (Number.isSafeInteger(result.blob?.size) && result.blob.size > file.maxBytes) {
      await result.stream.cancel();
      throw new Error(`Private dataset file exceeds its configured size limit: ${file.name}`);
    }
    contents = await readPrivateStream(result.stream, file.maxBytes, file.name);
  } else {
    const loader = loaders.get(id);
    if (!loader) throw new Error(`No private loader registered for dataset: ${id}`);
    contents = await loader({ dataset, access: "private", file });
  }

  if (typeof contents !== "string") throw new TypeError(`Private dataset loader returned invalid content: ${file.name}`);
  if (file.maxBytes && Buffer.byteLength(contents, "utf8") > file.maxBytes) {
    throw new Error(`Private dataset file exceeds its configured size limit: ${file.name}`);
  }
  if (file.sha256) verifyHash(contents, file.sha256, file.name);
  return contents;
}
