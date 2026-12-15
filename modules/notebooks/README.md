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
and a simulated Kaggle mount.

## Notebook builder and editing policies

`buildNotebook(template, input, identity)` validates input, merges output contracts and
builds an IPYNB v4.5 notebook. Cells must declare deterministic unique `id` values;
the legacy `metadata.stableCellId` is materialized as `id` during generation only.
The notebook records its server-generated notebook ID and template release in
`metadata.competition`. Issued code cells start unexecuted; generation never runs Python.

Templates may declare an `editingPolicy`:

- `immutable`: no issued sources or structure may change.
- `restricted`: only `editableCellIds` may change source.
- `editable`: all issued cell sources may change.

All modes reject additions, deletions and reordering by default. `allowAdditions`,
`allowDeletions` and `allowReordering` must be explicitly enabled; immutable mode forbids
them. Restricted deletion applies only to editable cells. Cell types and IDs must remain
valid. Metadata/outputs cannot change the signed editing permissions.

The canonical cell hash is SHA-256 of recursively key-sorted JSON containing `id`,
`type` and joined `source`, with CRLF/CR normalized to LF. Other whitespace is preserved.
The overall `sourceHash` covers protected cell descriptors sorted by ASCII cell ID;
the signed descriptor list separately pins original order. Execution counts, outputs
and incidental metadata do not participate in protected-source hashes. `notebookSha256`
records exact originally issued bytes for evidence, not executed-notebook comparison.

`verifyNotebookPolicy(notebook, authenticatedManifest, { requireExecuted })` is a pure
policy check. Its manifest must already be authenticated. When `requireExecuted` is
true, every nonempty code cell needs a positive execution count and no error outputs.
These are evidence-format checks; execution metadata can be fabricated and cannot
prove computational provenance.

## Output contracts and submission handoff

Template `outputContract.requiredFiles` describes artifacts by safe filename, format,
MIME type, byte limit and optional schema. CSV schemas declare `requiredColumns` and
optional unique `idColumn`; JSON schemas use the configuration-schema subset above.
Stage-required files are merged with template files; the stricter size limit wins and
conflicting formats/schemas fail. Notebook packages also require:

- `submission.ipynb`: the executed notebook saved by the participant.
- `manifest.json`: `{ "token": "<signed manifest>" }`, supplied by the issuance API.
- `artifact_checksums.json`: checksums/byte sizes for generated data artifacts only.

The checksum inventory deliberately excludes itself, the saved notebook and manifest.
Submission intake must hash all received bytes independently. The output checker
`validateOutputArtifacts` rejects missing/duplicate/unexpected files, malformed schemas,
oversized content, duplicate CSV IDs and inconsistent checksum inventories. It must be
combined with identity, signature and cell verification, not used as proof of execution.

`notebookIssuanceService.verifyHandoff({ notebook, manifest, context })` authenticates
the token through the existing integrity module, matches it to its stored issuance and
the authenticated event/room/team/stage, and applies the executed-notebook policy check.
Sriram's byte-upload service can call this plus `validateOutputArtifacts` before dispatch
to evaluation. The existing `/api/submissions` remains metadata-only: this change does
not claim that route now receives artifact bytes or invokes these new handoff checks.
Scores must still come from Sairam's independent evaluator rather than reported metrics.

## Persistent issuance and signing adapter

`POST /api/notebooks` defaults to `action: "issue"`. Supply a `requestId` for retry safety.
The server authenticates the team and unlocked stage, builds the pinned template,
creates a UUID, and signs a manifest through the existing `signManifest` function.
The manifest binds identity, timestamp, template/dataset versions, approved settings,
public dataset references, cell descriptors, editing policy, output contract and hashes.
No signing secret, host token or team token is serialized into the notebook or record.
`createNotebookIssuanceService({ store, sign, verify })` supports replacement storage and
signing adapters. The current adapters are synchronous, using the local SQLite service.

The record and audit entry are saved in one transaction. Repeating a request ID within
the same room/team/stage returns the original bytes; different settings under that ID
return 409. `action: "download"` with `notebookId` returns those saved bytes after the
same authorization checks. Client-chosen notebook IDs are rejected. API responses retain
`notebook` and `manifest` and add `notebookId`, `requestId`, `issuedAt`, `filename`,
`outputContract` and `editingPolicy`. The UI's existing notebook download still works;
the sample exporter additionally creates a manifest file and manual-test instructions.
The participant workspace also offers a `manifest.json` download button after issuance.

Importing `issuance-store.js` creates the additive `competition_notebook_issuances` table
if absent. It stores original notebook/manifest bytes and a unique request key, with a
foreign key to the team. Close/expiry preserves records; explicitly deleting the room
cascades their deletion. Existing room/submission tables are not modified. Rollback:
stop the service, export any records to preserve, and drop only this module-owned table
before reverting the feature. It is recreated if the feature is loaded again.

Credit charging is not added by this change. Use Rohith's authoritative reservation
service when connecting priced templates. Stage permission checks are reused; server
deadline orchestration remains the stage-service owner's contract. Multi-instance
hosting still requires a shared persistence adapter. Manifest signing and verification
remain replaceable integrity-service responsibilities.

## Classification demo and manual test

The `notebook-demo` event uses `tabular-classification@1.2.0` and the tiny existing
public synthetic dataset. It offers Decision Tree or Random Forest, seed, folds, tree
count and numeric-feature selection. Median imputation is fitted inside each CV fold.
One approved candidate is cross-validated, then refitted on all training rows; the
search-results file records that one candidate. This is not Clearway's timed model search.
Prediction output columns are the demo contract's `id,label` even when input column
names are configured differently. Features must exclude the distinct ID and target.

The demo emits `predictions.csv`, `training_metrics.json`, `search_results.csv` and a
checksum inventory. Only the notes cell is editable. The first two generic releases
remain available with their original placeholder behavior.

### Current Kaggle workflow: release 1.2.0

The final `package-results` cell creates `/kaggle/working/results.zip` (or `results.zip`
in the current directory outside Kaggle). The ZIP contains only predictions, metrics,
search results and checksums. It requires no saved notebook or manifest file. The
participant downloads this ZIP and the executed notebook and submits the two files.
The notebook keeps its issuance ID in competition metadata; no upload-back-to-Kaggle
step or local packaging helper is required.

The output contract declares `transport: "results-zip-and-notebook"`. It still requires
the executed notebook, but no uploaded manifest. `verifyStoredHandoff` treats the ID as
a lookup key, checks ownership against authenticated event/room/team/stage context,
authenticates the server-stored signed manifest and checks executed cells/source policy.
`verifyResultsSubmission({ notebook, resultsZip, context })` then reads the ZIP in memory
and validates actual artifact bytes against that stored contract. No participant manifest
is used. The issuance response omits the manifest token for this transport; the website
does not offer a manifest download for it. Legacy transports keep their previous behavior.

The bounded ZIP reader accepts stored/deflated entries and rejects unexpected/duplicate
or unsafe filenames, encryption, unsupported compression/flags, links/directories,
multi-disk archives, inconsistent headers, overlapping records, bad CRCs and oversized
declared/actual decompression. It never extracts paths. The archive is limited to 50 MiB,
64 entries and 64 MiB total inflated bytes, in addition to each contract's file limits.
ZIP64 sentinel sizes and extra directory records are not supported.

The local sample verifier reads `sample-context.json` as test harness context only.
Production intake must derive context from its authenticated session and pinned room,
never from uploaded notebook or ZIP metadata. Actual HTTP byte-upload/persistence remains
the submission owner's integration; `/api/submissions` is still metadata-only. Its adapter
can call `verifyResultsSubmission` after receiving the two uploaded byte streams.

The Miniconda/Jupyter integration test hides the input notebook file while its cells run
and supplies no manifest file, proving that results.zip is created independently. It then
verifies an upload directory containing only results.zip and the executed notebook (plus
test harness context), and rejects unsafe ZIPs, invalid checksums and cross-team access.

### Earlier complete-package workflow: release 1.1.0

Release `1.1.0` adds a final protected packaging cell and a standalone generated
`package_submission.py`. It preserves the `1.0.0` template for already-pinned rooms.
The helper reads the issued manifest's output contract and creates `submission.zip`
with exactly the six required files; no data inputs, helper scripts or preview files
are included. It checks safe filenames, byte limits, execution evidence, protected
sources, schemas/CSV shape and existing artifact checksums before writing atomically.
It never executes uploaded code, downloads data or creates new signatures. Offline
manifest decoding is not signature authentication; the server still verifies HMAC and
the stored issuance at intake. Full schema checking remains the server checker's job.

A running kernel cannot reliably read its frontend's unsaved notebook. After Run All,
save/download the executed notebook as `submission.ipynb` alongside `manifest.json`,
then rerun the packaging cell or run `python package_submission.py`. On the initial
run, a stale/unexecuted saved notebook produces instructions rather than a partial ZIP.
On Kaggle/Colab, upload the downloaded executed notebook back into the working directory
or package the downloaded files locally. The local sample execution utility saves the
executed notebook before invoking the helper automatically.

```powershell
node scripts/generate-notebook-sample.mjs tmp/manual-notebook
# Open submission.ipynb, run all cells and save it as submission.ipynb in that folder.
# Or execute the trusted organizer-generated sample locally:
python scripts/execute-notebook-sample.py tmp/manual-notebook
node scripts/verify-notebook-sample.mjs tmp/manual-notebook
```

Use the same `COMPETITION_DB_PATH` and signing secret for generation and verification.
The exporter refuses to overwrite an existing sample directory. Disposable sample files
are not committed. `manifest-details.json` is a readable preview, never a trusted manifest.
Install `requirements-notebook-tests.txt` for the optional local Jupyter execution test:

```powershell
python -m unittest discover -s tests -p test_notebook_generator.py -v
```

This custom test creates an isolated database, issues a real notebook through the API,
executes it in a temporary Jupyter kernel, validates actual artifacts and tests tampering.
The execution utility is for trusted organizer-generated samples only; never expose it
as an uploaded-notebook execution endpoint.
