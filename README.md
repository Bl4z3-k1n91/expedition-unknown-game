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

## RAGtron Round 1

Run `python -m ragtron.prepare` once on the organizer laptop, then run `npm run dev`. Select
**RAGtron: The Trial of ORACLE** at `/host.html`, create a room, share its PIN and the ARENA CLI
download, and start the event when teams are ready. This path uses a single Node LAN server and
Python 3.10+ on the organizer and team laptops. Use `RAGTRON_PYTHON` to select a different grader
interpreter. If you generate the kit in a different directory, set `RAGTRON_DATA_DIR` to that path.

After downloading `arena.py` into their own working directory, teams use:

```text
python arena.py doctor
python arena.py login --server http://HOST:3000 --room PIN --team TEAM
python arena.py pull r1
python arena.py run r1
python arena.py submit r1
python arena.py status r1
```

The starter includes 3,000 fictional campus documents, 40 practice questions, and an offline
retrieval baseline. Teams tune `r1/config.yaml` and can rerun practice locally. The official grader
accepts configurations for its bundled BM25, TF-IDF, and hybrid retrievers. Custom Python code is
outside this version’s official submission format. The 150 hidden questions and labels are in the
organizer's `data/private/ragtron/r1/hidden.jsonl`. Keep that directory on the organizer machine.

New submissions are accepted once every three minutes per team during the 40-minute round.
The projector link on the host dashboard shows progress live. The round closes automatically at
the deadline, or the host can close it early. After grading completes, the highest official
recall@5 for each team is published out of 15 points. Scores stay hidden while the round is open.

## RAGtron Round 2

Create a new RAGtron room to expose **Find the Sabotage** in the stage controls. After the
Round 1 scores are published, the host unlocks Round 2. Each signed-in team can download its
own repeatable starter variant during the 45-minute window:

```text
python arena.py pull r2
python arena.py check r2
```

Repair the functions under `r2/pipeline/` and rerun the checker. It reports pass or fail for eight
public checks. A team can buy a hint with `python arena.py hint r2 E1` and submit with
`python arena.py submit r2`. Use `python arena.py status r2` to retrieve the receipt.

For official grading, the organizer uses a running Docker Engine configured for Linux containers
and a local Python image such as `python:3.13-slim`. Download the image before the event and set
`RAGTRON_R2_IMAGE` to its local name before starting Node. Practice works without Docker on team
laptops. The grader starts the image with networking disabled, a read-only filesystem, and CPU,
memory, and process limits. It sends team code and test inputs over standard input. The organizer
process keeps expected answers and relevance labels and computes the score.

The eight faults are worth 70 raw points in total. Improvement in hidden retrieval over the
team's starter earns up to 30 raw points based on the fraction of its misses recovered. Each
distinct hint deducts three raw points. The board publishes the best graded submission per team,
with hint deductions applied and the result scaled to 20 event points. Round 2 scores are visible
after the round closes and accepted grading jobs finish. The host dashboard links to the Round 2
projector and can close the round early.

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
