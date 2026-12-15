# Competition platform implementation

## Scope and boundaries

The repository is a technical-competition template, not an implementation of a particular event.
Shared services provide room lifecycle, event/stage contracts, persistence, resources, dataset
access, notebook generation, integrity checks, submissions and scores. Event-specific stage rules,
datasets, evaluators and notebook content belong in registered event/module adapters.

Participant computation runs externally. The server issues notebooks and validates submissions; it
must never execute uploaded notebook or model code.

```text
Host / participant browser
        │
        ├── static shared workspaces
        └── API transport
              ├── event and room registry
              ├── version-pinned public datasets
              ├── resource ledger and stage contracts
              ├── notebook and signed-manifest services
              ├── submission metadata and scores
              └── private-reference evaluator plugins
```

## Repository layers

| Layer | Responsibility |
| --- | --- |
| `core/rooms/` | Room lifecycle, role checks and filtered room views |
| `core/events/registry.js` | Register event definitions and expose stage metadata |
| `core/stages/engine.js` | Resolve initial stages, dependencies and unlocks |
| `core/persistence/sqlite.js` | Local room, team, stage, score, resource and submission persistence |
| `core/resources/ledger.js` | Resource reservations and ledger rules |
| `core/submissions/registry.js` | Validate required artifact metadata against event contracts |
| `core/integrity/manifest.js` | Sign/verify server-issued notebook manifests |
| `modules/datasets/` | Register immutable dataset versions and serve hash-pinned public files |
| `modules/evaluation/` | Evaluator registry, artifact decoding, CSV support and local tabular tooling |
| `modules/notebooks/` | Notebook template registry and generator modules |
| `events/` | Event definitions and optional event-specific adapters |
| `api/` | HTTP methods, authorization checks and service composition |
| `public/` | Shared host, participant join and event-driven workspace |

`db/sqlite.js` is the compatibility import for the persistence module. The Vercel functions use
the public dataset directory for downloads and exclude `data/private/`.

## Event and stage contracts

An event definition specifies an ID/version, stage IDs, dependency edges, optional durations,
resource budgets, dataset ID/version, notebook template ID and stage artifact policies. Register
event definitions through `events/index.js`; the room stores the selected event and dataset version
when created. Core room and workspace code must not branch on event IDs or assume stage names.

The starter event in `events/synthetic/definition.js` demonstrates three configurable stages.
Replace it or add event registrations for a competition. Keep domain rules in event adapters and
provide tests for their contract.

## Dataset access and versioning

Register datasets through `modules/datasets/index.js`. Public files live under
`data/public/<dataset-id>/<version>/`; each is registered with a SHA-256 and optional schema.
`POST /api/dataset` accepts `stage: "manifest"` or `stage: "download"` and requires an exact version
for downloads. The registry checks bytes against the registered hash before returning them.

Private references are registered separately with a size limit, SHA-256, and private Blob path.
Local fixtures belong under `data/private/<dataset-id>/<version>/`; production reads use private
Blob storage. Private files are not included in public manifests or function bundles. Add a new
immutable dataset version instead of modifying a version already in use.

## Evaluation plugins

`POST /api/evaluation` is a server-to-server route protected by `COMPETITION_EVALUATION_SECRET`.
It resolves the event's pinned dataset, checks the artifact filename/size/format, loads the
hash-verified private reference and dispatches to the evaluator ID registered for that dataset.
CSV and JSON inputs are decoded by the route; other formats can be handled by evaluator plugins.
The response contains evaluator output and the submission hash, not the private reference.

The built-in `classification-macro-f1` evaluator illustrates a classification contract. Other
metrics and task types register a plugin in `modules/evaluation/index.js` or an imported event
adapter. Evaluators may be asynchronous. Participant-provided metrics and labels are never trusted.

The local `modules/evaluation/local_ml_pipeline.py` is an optional tabular scikit-learn tool. It
loads train/test paths, target/ID columns, task, model and metric from JSON configuration. It is not
deployed or called by the web APIs. DL/RAG notebooks and evaluators remain external plugins.

## Notebook issuance and integrity

`POST /api/notebooks` resolves a registered event and template, generates an IPYNB artifact, and
signs a manifest containing notebook ID, event/version, room/team/stage, dataset version, template,
source hash and the stage's approved output contract. `COMPETITION_SIGNING_SECRET` must be set in
production. The local-only fallback key is not used in production.

Notebook policy can be extended for immutable, restricted or editable cells. A signature and source
hash establish configuration/source integrity, not proof that the submitted notebook produced its
outputs. Do not execute uploaded notebook code in the service process.

## HTTP routes

| Route | Request method | Role |
| --- | --- | --- |
| `/api/health` | GET | Availability response |
| `/api/events` | GET | List or retrieve event definitions |
| `/api/room` | POST | Create/join/read/start/close rooms and unlock stages |
| `/api/dataset` | POST | Read public manifest or download a verified public file |
| `/api/resources` | POST | Reserve configured resources idempotently |
| `/api/notebooks` | POST | Generate notebook and signed manifest |
| `/api/submissions` | POST | Validate/persist artifact metadata |
| `/api/evaluation` | POST | Authenticate, load private reference and dispatch evaluator |
| `/api/scores` | GET/POST | Read and persist stage scores |

The submission endpoint currently stores artifact metadata and hashes of that metadata; it does not
receive or persist uploaded file bytes. A production artifact store and authenticated upload flow
are required before treating it as a file-upload service.

## Rooms and authorization

Send JSON to `POST /api/room`. A PIN is a six-digit string. The case-sensitive `player`
field identifies a team within one room and accepts 1–20 ASCII letters, digits, underscores
or hyphens. Identity fields are checked exactly. Use HTTPS and keep tokens out of URLs,
logs, progress objects, notebook parameters and artifact metadata.

| Action | Required fields besides action | Result |
| --- | --- | --- |
| `create` | `eventId` | 201 with the room and a new `hostToken` |
| `join` | `pin`, `player` | First join in lobby or live room returns `room`, `player` and `teamToken` |
| `get` | `pin` | Public event and room metadata only |
| `get` | `pin`, `hostToken` | Roster, progress, scores, unlocks and activity |
| `get` or `reconnect` | `pin`, `player`, `teamToken` | Own progress and applicable unlocks |
| `saveProgress` | `pin`, `player`, `teamToken`, `progress` object | Replaces the team's progress |
| `start` or `close` | `pin`, `hostToken` | Starts once or ends access immediately |
| `unlock` | `pin`, `hostToken`, `stage` | Global access unless an existing `player` is specified |

Creation snapshots the registered event in `game_rooms.event_definition` alongside
the dataset version and initial unlocks. Earlier template rooms with an event ID use the
registry until they expire. New rooms use their snapshot for reads, unlocks, resource
limits, notebook issuance, submission contracts and score stage validation. A team may use a stage
after start if either a global or personal unlock exists. Send `teamToken` alongside
`room`, `player` and `stage` to resources and submissions. Notebooks use `teamToken`,
`roomId`, `teamId`, `stageId` and the room's `eventId`. Use the host's
`Authorization: Bearer <hostToken>` header for score reads and writes. Score POST also
accepts `hostToken` in JSON. Public datasets and internal evaluation keep their existing policies.

New tokens are returned once and stored as SHA-256 hashes on the server. The browser
keeps the current session in sessionStorage. Reloading the same tab resumes access.
A duplicate join returns 409. Losing the token or replacing the tab's saved session
requires a new team name. Existing host UUIDs still work. Teams created before this
migration have no session and cannot reclaim progress by name. Roll out between events.

The room's `expiresAt` is Unix time in milliseconds, four hours after creation.
Closing or expiring a template room ends both roles and preserves history. Malformed identifiers
return 400, missing tokens 401, invalid credentials or locked stages 403, unknown or
expired rooms 404 and inactive games 409.

### Upgrading a Clearway database

Stop the Clearway server after the event and back up its SQLite database. Point
`COMPETITION_DB_PATH` at a copy and start the template. The upgrade retains historical
rosters, progress, unlocks, scores and activity. Room-column changes and the score-table
upgrade run in a SQLite transaction. To roll back, point the original server at the
backup taken before the upgrade.

Rooms created before the event registry are archived. `POST /api/room` with `action: "get"`,
the old PIN and the original host token returns `room.archived: true` and the stored
history, including expired rooms. `GET /api/scores?room=<pin>` with the original host
token as a Bearer credential returns the archived scores. These views are read-only.
The host dashboard can restore the old session when opened in the original browser
tab on the same origin. Hosts can create a fresh event room from the dashboard.

## Local and serverless operation

Run the local server with `npm run dev`. SQLite defaults to `data/competition.sqlite` and can be
relocated with `COMPETITION_DB_PATH`. SQLite is suitable for local/single-instance use; use shared
persistent storage before relying on multiple serverless instances. Configure
`COMPETITION_SIGNING_SECRET`, `COMPETITION_EVALUATION_SECRET`, and private Blob credentials as
server-only environment variables.

## Validation

```bash
npm test
python -m unittest discover -s tests -p "test_*.py" -v
npm run build
```

Service tests cover registered event contracts, room persistence, resource idempotency, dataset
hash/version enforcement, private-reference access, evaluator dispatch, notebook generation, and
submission metadata validation.
