# Notebook template registry

Templates are server-side code registered at startup. Each release has a template ID and
an explicit `major.minor.patch` version (for example, `classification@1.0.0`). Version
ranges, prereleases and implicit `latest` selection are not supported.

```js
import { registerNotebookTemplate, generateNotebook } from "./index.js";

registerNotebookTemplate("classification", {
  version: "1.0.0",
  description: "Classification notebook",
  generate: configuration => buildClassificationNotebook(configuration)
});

const notebook = generateNotebook("classification", "1.0.0", approvedConfiguration);
```

Import new template registration files from `index.js`. `getNotebookTemplate(id, version)`
resolves an exact release; `listNotebookTemplates()` returns catalog metadata without
generator functions. Registry internals are private. Duplicate ID/version pairs fail,
registered descriptors are frozen, and newer releases do not replace older ones. Keep
released source files unchanged and register a new version when behavior changes;
runtime registration checks cannot detect source edits across server restarts.

Event definitions must declare both `notebookTemplateId` and `notebookTemplateVersion`.
The room service already snapshots the event on creation. Notebook issuance uses that
snapshot's exact template release, returns its version, and includes the ID and version
in the signed manifest. Browser-supplied template selectors are not used. Keep old
template releases registered while rooms pinned to them remain active.

## Configuration validation

Each template may declare `configurationSchema`. The server validates requested
`parameters` before generation, applies declared defaults and returns a fresh object.
Unknown settings, wrong types, invalid choices and out-of-range values fail; numeric
strings are not coerced. A template without a schema accepts an empty settings object.
Direct `generateNotebook` callers receive the same validation as HTTP issuance.

This is a bounded JSON Schema subset, not a full JSON Schema implementation. Supported
types: object, array, string, integer, number, boolean and null. Supported rules:
`properties`, `required`, `additionalProperties: false`, `items`, `minItems`, `maxItems`,
`uniqueItems`, `minLength`, `maxLength`, `minimum`, `maximum`, scalar `enum` and `default`.
Undeclared object keys are always rejected. Unsupported schema keywords and invalid
defaults fail during template registration. Contracts are copied and frozen so later
mutation of an organizer's definition cannot change a registered release.

```js
configurationSchema: {
  type: "object",
  required: ["model"],
  properties: {
    model: { type: "string", enum: ["forest", "tree"] },
    randomState: { type: "integer", minimum: 0, maximum: 999999, default: 42 }
  }
}
```

Templates own their approved models, feature choices and repair rules. The generic
starter currently accepts only `mode: "template"` and `randomState`; it is not a
classification trainer. Resource, authorization and stage checks remain service concerns.
Schema validation alone does not reserve credits or approve event-specific state.

## Dataset references and external loaders

Templates declare input roles and formats; event definitions map roles to public filenames:

```js
// Template
datasetInputs: {
  training: { format: "csv", requiredColumns: ["id", "label"] },
  test: { format: "csv", requiredColumns: ["id"] }
}
// Event
notebookDatasetBindings: { training: "train.csv", test: "test.csv" }
```

`resolveNotebookDatasets` calls the existing dataset service's public manifest using
the room's pinned dataset ID/version. That service verifies registered file hashes.
Only explicit public bindings are allowed. Private files, server roots, Blob paths and
credentials are not passed to the notebook. The HTTP route ignores client-supplied
bindings/references; an explicitly supplied dataset ID/version must match the room.
References contain dataset ID/version and each role's filename, format, hash, byte
size and required columns. `prepareNotebookInput` checks reference compatibility.
The manifest records those references and the validated configuration.

Supported file schema types are `csv`, `json`, `text` and `binary`, declared as
`schema.type` in the dataset registration. Role requirements must match that format.
Column requirements combine template declarations with dataset row-key/label metadata.
CSV columns and row structure are checked when the notebook reads the file.

`buildDatasetLoader(reference)` emits standard-library Python for external execution:

- `resolve_dataset_file(role)` finds exactly one file beside the notebook or in `data/`.
  If neither exists, it searches `/kaggle/input`. Ambiguous copies fail; a unique local
  file takes priority over Kaggle files. Every access checks size and SHA-256.
- `load_csv(role)` returns string-valued row dictionaries and validates required headers.
- `load_json(role)` parses JSON; task-specific JSON schemas belong to the template.
- `load_text(role)` reads UTF-8 text.
- Binary inputs return a verified path through `resolve_dataset_file`; the template
  supplies image, archive or document parsing. No automatic extraction is performed.

URL downloads, cloud credentials, database connections and RAG/document parsers are
not implemented. Export or mount public files before running the notebook. Local
execution works in Colab after files are uploaded into its current working directory.
No participant code is executed by the web server.

The sample event now pins starter release `1.1.0`, with CSV loading and safe JSON-to-Python
configuration serialization. Release `1.0.0` stays registered with its original placeholder
generator. It has no declared configuration schema or data inputs; its settings must be
empty. Neither release trains models or exports prediction artifacts yet.

## Compatibility

`generateNotebook(id, parameters)` is replaced by `generateNotebook(id, version, parameters)`.
The mutable `notebookTemplateRegistry` export is replaced by lookup/list functions.
The bundled `generic-notebook-v1` ID is retained, with explicit version `1.0.0`.
The manifest's `templateVersion` now contains the release version rather than the ID;
`templateId` carries the ID separately. Other modules consuming these fields must use
this distinction. Existing room snapshots without `notebookTemplateVersion` cannot issue
new notebooks; recreate those rooms between events. No database migration is required.

Run `npm test` for validation, dataset binding and API tests. Run
`python -m unittest discover -s tests -p "test_notebook_loaders.py" -v` for actual generated
Python execution, including a complete starter notebook, modified files, malformed CSV
and a simulated Kaggle mount. Cell editing policies, output contracts, training templates
and complete issuance verification remain separate work.
