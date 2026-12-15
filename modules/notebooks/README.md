# Notebook generation - Amrit's module

This module turns an event-selected template, validated participant settings and pinned
public dataset references into a downloadable notebook. Participants run it externally;
the web server does not train models or execute uploaded notebook code.

## Current flow

1. The website calls `POST /api/notebooks` with the authenticated team, room, stage,
   requested parameters and a retry-safe `requestId`.
2. The server uses the room's pinned event/template versions, validates the settings,
   resolves public dataset files, generates the notebook and stores its signed manifest.
3. The participant runs all cells in Kaggle, Colab or Jupyter. The final cell creates
   `results.zip` automatically, without needing a saved notebook or manifest file.
4. The participant submits **results.zip plus the executed .ipynb notebook**.
5. The intake adapter finds the issuance from the notebook ID, checks authenticated
   ownership, verifies the stored manifest and protected cells, and validates ZIP contents.

`results.zip` contains `predictions.csv`, `training_metrics.json`, `search_results.csv`
and `artifact_checksums.json`. It excludes the notebook, manifest, input datasets and scripts.
On Kaggle it is written to `/kaggle/working`; locally it is written to the current directory.

**Integration status:** generation and verification are implemented. The actual two-file
upload form, HTTP byte intake and accepted-file persistence still need submission-service
integration. The existing `/api/submissions` route registers metadata only.

## What is implemented

- Exact template ID/version registration, lookup and listing; duplicate releases fail.
- Server-side configuration schemas, defaults, allowed choices, ranges and unknown-key rejection.
- Version/hash-pinned public dataset references and generated CSV, JSON, text and binary-path loaders.
- Stable cell IDs; immutable, restricted and editable source policies.
- Output contracts defining filenames, formats, schemas and byte limits.
- SQLite issuance records, signed-manifest handoff, retry safety and authorized re-downloads.
- Stored-manifest verification, bounded in-memory ZIP reading, schema checks and server-computed hashes.
- A working classification demo and real Jupyter/Miniconda execution tests.

The demo offers Decision Tree or Random Forest. It fits median imputation inside CV folds,
then refits on all training rows. It evaluates one approved candidate; Clearway's full timed
search and a working RAG template have not been ported into this module yet.

## Template releases

| Template ID | Version | Definition | Behavior |
| --- | --- | --- | --- |
| `generic-notebook-v1` | `1.0.0` | [generic-template.js](generic-template.js) | Placeholder |
| `generic-notebook-v1` | `1.1.0` | [generic-data-template.js](generic-data-template.js) | Validated settings and dataset loading |
| `tabular-classification` | `1.0.0` | [tabular-classification.js](templates/tabular-classification.js) | Training and artifact export |
| `tabular-classification` | `1.1.0` | [tabular-classification-packaged.js](templates/tabular-classification-packaged.js) | Earlier complete-submission ZIP flow |
| `tabular-classification` | **`1.2.0`** | [tabular-classification-results.js](templates/tabular-classification-results.js) | Current results.zip plus executed-notebook flow |

The [notebook demo](../../events/notebook-demo/definition.js) pins `tabular-classification@1.2.0`.
The synthetic starter pins `generic-notebook-v1@1.1.0`. Source filenames can differ: identity
comes from the registered **ID + version**. Submission artifact filenames follow the contract.

## Where to look

| File | Responsibility |
| --- | --- |
| [registry.js](registry.js), [index.js](index.js) | Registration, release selection and template imports |
| [configuration.js](configuration.js) | Bounded JSON Schema subset; strict types, enums, defaults, ranges and nested rules |
| [datasets.js](datasets.js), [loaders.js](loaders.js) | Dataset-service adapter and external Python loading code |
| [builder.js](builder.js) | Notebook assembly, stable IDs, editing policies and canonical source fingerprints |
| [outputs.js](outputs.js) | Output contracts and artifact-byte validation |
| [issuance.js](issuance.js), [issuance-store.js](issuance-store.js) | Signing/storage adapters, issuance, re-download and stored-manifest lookup |
| [results-archive.js](results-archive.js), [results-submission.js](results-submission.js) | Safe ZIP reading and two-file submission verification |
| [api/notebooks.js](../../api/notebooks.js) | HTTP authorization and generation entry point |

## Using it from another module

Pin these fields in an event definition; dataset roles must match the chosen template:

```js
notebookTemplateId: "tabular-classification",
notebookTemplateVersion: "1.2.0",
datasetId: "synthetic-ml",
datasetVersion: "1.0.0",
notebookDatasetBindings: { training: "train.csv", test: "test.csv" }
```

Use `action: "download"` and `notebookId` on `/api/notebooks` to retrieve an existing
issuance. Reuse the same `requestId` when retrying issuance; changed settings under the
same request ID return 409. Do not generate a replacement for a re-download.

The submission owner can validate the two uploaded byte streams with:

```js
import { verifyResultsSubmission } from "./modules/notebooks/results-submission.js";

const report = verifyResultsSubmission({
  notebook: uploadedNotebookBuffer,
  resultsZip: uploadedZipBuffer,
  context: { eventId, eventVersion, roomId, teamId, stageId }
});
```

Derive `context` from authenticated server state and the pinned room, never uploaded
metadata. The notebook ID is only a lookup key. The manifest stays on the server.
The report contains the issuance ID and verified file sizes/hashes; independent evaluation
must still score the predictions using private reference data.

### Interface changes for dependent modules

- Raw generation now uses `generateNotebook(id, version, { parameters, datasetReferences,
  artifactContract })`; it returns notebook JSON text. The old two-argument call is replaced.
  Use registry lookup/list functions instead of mutating the former exported Map.
- Events must pin `notebookTemplateVersion`. Old room snapshots without this field cannot
  issue new notebooks; recreate those rooms between events. Existing issued bytes are retained.
- Manifest `templateId` and `templateVersion` are separate. `sourceHash` covers protected
  cell descriptors; `notebookSha256` covers original bytes. Use the policy verifier for
  executed notebooks, whose outputs and execution metadata necessarily change.
- Results-transport responses omit the manifest token. Intake calls `verifyResultsSubmission`
  with authenticated context and uploaded bytes; it returns verification records, not scores
  or persisted uploads. Receiving/storing bytes and dispatching independent evaluation remain
  submission/evaluation responsibilities. Credit reservations remain the resource service's job.
- `createNotebookIssuanceService({ store, sign, verify })` accepts synchronous adapters.
  The default store creates only its additive issuance table. Reuse the existing signing
  service and configure `COMPETITION_SIGNING_SECRET` in production.

The combined regression suite includes notebook issuance and the separately routed RAGtron
event in the same database, with room/token isolation and unchanged RAGtron behavior.

## Run and test

Run from the repository root in an activated Python/Miniconda environment:

```powershell
npm install
python -m pip install -r requirements-notebook-tests.txt
node --test --test-concurrency=1 tests/*.test.mjs
python -m unittest discover -s tests -p "test_*.py" -v
npm run build
```

Serial Node execution avoids startup contention between tests sharing the SQLite database.
To create and execute a disposable sample:

```powershell
python -c "from pathlib import Path; Path('tmp').mkdir(exist_ok=True)"
node scripts/generate-notebook-sample.mjs tmp/manual-notebook
python scripts/execute-notebook-sample.py tmp/manual-notebook --hide-input
node scripts/verify-notebook-sample.mjs tmp/manual-notebook
```

Use a new sample directory and the same database/signing environment for generation and
verification. `--hide-input` tests that packaging works without the notebook file on disk.
The test harness's `sample-context.json` and `manifest-details.json` are not submission files.
Delete disposable samples after checking them; do not commit generated outputs.

## Notes for contributors and agents

- Register new template files through `index.js`. Preserve released source and register a
  new version when behavior changes. Keep old releases available for pinned rooms.
- Use the dataset service's public manifest. Never include private labels, storage roots,
  signing secrets or team/host tokens in participant notebooks.
- Protected-source hashes normalize line endings and ignore execution outputs/metadata.
  Editing permissions come from the signed manifest, not participant-controlled cell metadata.
- Do not execute uploaded notebooks on the web server. Execution counts and reported metrics
  are evidence, not proof that the submitted predictions came from that execution.
- The local issuance table is additive: `competition_notebook_issuances`. Explicit room
  deletion cascades records; closing/expiry preserves them. Shared hosting needs a shared store.
- Reuse Swathi's signing/verification interfaces, Rohith's credit reservations, Sairam's
  dataset/evaluator contracts and Sriram's upload service. Credit charging, full deadline
  orchestration, cloud/URL loaders and upload persistence are not implemented here.
