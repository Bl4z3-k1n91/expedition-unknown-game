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

## Compatibility

`generateNotebook(id, parameters)` is replaced by `generateNotebook(id, version, parameters)`.
The mutable `notebookTemplateRegistry` export is replaced by lookup/list functions.
The bundled `generic-notebook-v1` ID is retained, with explicit version `1.0.0`.
The manifest's `templateVersion` now contains the release version rather than the ID;
`templateId` carries the ID separately. Other modules consuming these fields must use
this distinction. Existing room snapshots without `notebookTemplateVersion` cannot issue
new notebooks; recreate those rooms between events. No database migration is required.

This change establishes registration and release selection only. The generic notebook
remains a placeholder. Participant configuration validation, data loaders, cell policies,
artifact contracts and complete issuance verification are separate work.
