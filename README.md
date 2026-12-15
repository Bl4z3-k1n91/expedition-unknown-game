# Competition Platform Template

A reusable foundation for technical competitions. Event definitions provide their own stages,
budgets, dataset versions, notebook templates, artifact contracts and evaluators. Shared services
handle rooms, persistence, datasets, resources, submissions, integrity and host/participant views.

The platform issues notebooks for external execution (for example, Kaggle, Colab or local
environments); it does not train participant models in the web server or execute uploaded notebooks.

## Start locally

Requirements: Node.js 22.5 or later. Python and the packages in `requirements-local.txt` are
optional and are used only by the local tabular ML runner.

```bash
npm install
npm run dev
```

Open `/host.html` to select a registered event and create a room. Participants join at `/` using
the room PIN. The workspace renders stages and dataset contracts from the selected event.

Select **Signal Lost: Operation Clearway** to run Archive Reconstruction. The host starts the
shared 15-minute clock and teams use the recovery notes to select three incident fragments.
The server checks submissions and records scores in the host dashboard. Teams can retry incorrect
bundles until the deadline. A correct bundle earns 100 points and an expired round earns zero.

For local development, create `.env` from `.env.example` and set stable signing/evaluation secrets
when testing those flows. The SQLite database is created at `data/competition.sqlite` by default;
set `COMPETITION_DB_PATH` to use another path.

## Platform layout

```text
core/                   Shared event, stage, persistence and integrity services
modules/datasets/       Versioned public/private dataset registry and access
modules/evaluation/     Evaluator registry, CSV parser and optional local ML runner
modules/notebooks/      Notebook template registry and generators
events/                 Event definitions and event-specific adapters
api/                    HTTP handlers for platform services
public/                 Shared host, participant and template workspaces
db/                     Persistence compatibility entrypoint
data/public/<id>/<ver>/ Public, hash-pinned dataset files
data/private/<id>/<ver>/Local organizer references; ignored by Git and excluded from functions
tests/                  Service, API, integrity and example-contract tests
```

The starter event is registered in `events/synthetic/definition.js`; its dataset contract is in
`modules/datasets/synthetic-datasets.js`. These are examples, not assumptions in the shared
services. Add a new event definition, dataset registration, and any evaluator/notebook plugins
needed for its task. Keep challenge-specific rules and schemas inside that event or its modules.

## Service APIs

| Route | Purpose |
| --- | --- |
| `GET /api/events` | List registered event definitions; `?id=<event>` returns one |
| `POST /api/room` | Create/join/read/start/close rooms and manage configured stage unlocks |
| `POST /api/dataset` | Return a dataset manifest or download a hash-verified public file |
| `POST /api/resources` | Reserve configured event resources atomically and idempotently |
| `POST /api/notebooks` | Generate a registered notebook and sign its event/configuration manifest |
| `POST /api/submissions` | Validate artifact metadata against a stage contract and persist the record |
| `POST /api/evaluation` | Authenticated internal evaluator dispatch using private references |
| `GET` / `POST /api/scores` | Read or persist stage score records |
| `GET /api/health` | Availability probe |

`/api/submissions` currently records and validates artifact metadata; it does not transfer or
persist artifact bytes. Do not treat a successful metadata registration as proof that an artifact
was uploaded or executed.

## Dataset and evaluator setup

1. Put public files under `data/public/<dataset-id>/<version>/` and register each file with its
   SHA-256, schema, dataset ID and immutable version.
2. Keep organizer references under `data/private/<dataset-id>/<version>/` locally. In production,
   provision private Vercel Blob storage and configure its server-side credentials.
3. Configure `COMPETITION_EVALUATION_SECRET` for server-to-server evaluation and
   `COMPETITION_SIGNING_SECRET` for notebook manifests. Never expose either secret to browser code.
4. Register the evaluator ID and artifact/reference formats with the dataset. Built-in
   `classification-macro-f1` is one evaluator plugin; other task types can register their own
   synchronous or asynchronous evaluator.
5. Add a new dataset version rather than overwriting files used by existing rooms. Room creation
   pins the event's declared dataset version.

Private references are returned only to the server-side evaluator, are checked against their
registered hash and size limit, and are not listed in public dataset manifests. Vercel functions
include public dataset files and exclude `data/private/`.

## Local tabular runner

The optional `modules/evaluation/local_ml_pipeline.py` is configured with dataset paths and column
names; it has no built-in competition schema:

```json
{
  "train_path": "data/public/example/1.0.0/train.csv",
  "test_path": "data/public/example/1.0.0/test.csv",
  "target_column": "target",
  "id_column": "record_id",
  "task": "classification",
  "model": "random_forest",
  "metric": "f1_macro",
  "folds": 5,
  "output_path": "predictions.csv"
}
```

Install optional dependencies and run it with:

```bash
python -m pip install -r requirements-local.txt
python -m modules.evaluation.local_ml_pipeline --config path/to/config.json
```

This runner is a local tabular ML utility only. DL, RAG and other task types should use an
event-provided external notebook and evaluator plugin; the platform does not host their workloads.

## Validation

```bash
npm test
python -m unittest discover -s tests -p "test_*.py" -v
npm run build
```

Tests exercise version-pinned public downloads, private-reference evaluation, arbitrary schemas,
custom evaluator dispatch, event-driven room/stage behavior, resource reservations, notebook
generation and metadata submission contracts.
