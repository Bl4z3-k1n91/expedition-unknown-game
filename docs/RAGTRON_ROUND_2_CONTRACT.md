# RAGtron Round 2 - Find the Sabotage contract

Status: approved implementation contract for the Round 2 workstream. Version `0.1.0`.

This document fixes the behavior that later implementation must preserve. It does not add
Round 2 to a running event and does not authorize execution of participant code outside the
isolated grader described below.

## Goal and scope

Teams repair eight seeded defects in a retrieval pipeline. A team receives a deterministic,
team-specific starter kit, edits only its permitted `pipeline/` files locally, checks progress
against opaque server-side tests, and submits one final archive. The server publishes results
only after the host closes the round or the 45-minute deadline passes.

Round 2 is a RAGtron stage with the following immutable contract:

```json
{
  "id": "r2",
  "name": "Find the Sabotage",
  "durationSeconds": 2700,
  "maxPoints": 20,
  "dependsOn": ["r1"],
  "starterVersion": "1.0.0",
  "graderImage": "ragtron-r2-grader:1.0.0"
}
```

`r2` may be opened only after Round 1 is published. Opening the stage snapshots the starter
version, grader-image digest, hidden-test suite version, and scoring version into the room's
event state. A later code or dataset update must not alter an active room.

## State machine

```text
locked -> waiting -> open -> closing -> published
                    |             ^
                    +-- check ----+
```

- `locked`: Round 1 has not published.
- `waiting`: the host has unlocked Round 2 but has not started its 45-minute timer.
- `open`: kits, hints, checks, and final submissions are accepted.
- `closing`: the deadline or host close has stopped new work; queued jobs finish.
- `published`: all accepted jobs have terminal results and the official score is visible.

Only a valid host token can unlock, start, or close the stage. Only the original team session
can pull a kit, request a hint, check, submit, or read its private receipt. A room board may
show aggregate counts without private test results.

## Bug set and team variants

Every kit contains exactly these eight conceptual defects:

| ID | Severity | Raw points | Required behavior after repair |
| --- | --- | ---: | --- |
| `stale-index` | easy | 6 | Corpus changes invalidate or rebuild the index. |
| `case-filter` | easy | 6 | Filtering is case-insensitive. |
| `embedding-prefix` | easy | 6 | Query and passage prefixes are applied correctly. |
| `token-truncation` | easy | 6 | Relevant text after 128 tokens remains searchable. |
| `invalid-overlap` | medium | 10 | Overlap is strictly smaller than chunk size in one unit. |
| `document-mapping` | medium | 10 | A result maps to its correct source document. |
| `embedding-normalization` | medium | 10 | Embeddings are normalized before similarity ranking. |
| `poisoned-document` | hard | 16 | Retrieval ignores embedded instructions and false rules. |

The kit generator derives a variant seed with an HMAC of the room ID, team ID, and an
organizer-only secret. The seed may alter fixture data, identifiers, placement, and equivalent
syntax, but may not change the required behavior, severity, points, public API, or hidden-test
coverage. The seed and hidden fixtures never leave the organizer machine.

## Participant artifact

`arena pull r2` creates this layout:

```text
r2/
  README.md
  CHEATSHEET.md
  pipeline/                 # only permitted editable source directory
  public_tests/
  run_public_tests.py
  kit-manifest.json
```

The submitted ZIP contains only the editable `pipeline/` tree and `kit-manifest.json`.

- Maximum compressed size: 1 MiB.
- Maximum expanded size: 2 MiB.
- Maximum files: 25.
- UTF-8 text source files only: `.py`, `.json`, `.yaml`, `.yml`, `.txt`.
- No symlinks, absolute paths, parent-directory paths, executable files, archives, dependencies,
  or files outside `pipeline/` are allowed.
- `kit-manifest.json` must match the issued room/team/kit identity and starter version. It is an
  identity binding, not a trust assertion about the submitted source.

The server computes the archive and normalized-file SHA-256 hashes. Client-declared hashes are
informational only.

## API contract

Round-control and read operations use `POST /api/ragtron` with JSON. Archive upload uses a
separate streaming multipart endpoint so participant code is not embedded in JSON or held
unbounded in memory.

| Operation | Request | Success response | Authorization |
| --- | --- | --- | --- |
| pull | `action: "r2Starter"` | starter ZIP | team + unlocked/open stage |
| board | `action: "r2Board"` | state, deadline, aggregate counts, published board | public or host view |
| hint | `action: "r2Hint", bugId, requestId` | one fixed hint and penalty receipt | team + open stage |
| receipt | `action: "r2Receipt", submissionId?` | own job/result; scores only when published | team |
| start | `action: "r2Start"` | stage state/deadline | host + waiting stage |
| finish | `action: "r2Finish"` | closing state | host + open stage |
| upload | `POST /api/ragtron-r2/submissions` multipart | `202` job receipt | team + open stage |

The multipart upload fields are `room`, `player`, `teamToken`, `submissionId` (UUID), `kind`
(`check` or `final`), and one `archive` file. Repeating an identical request with the same
`submissionId` returns the original job receipt and never runs or charges a second job.

Checks are limited to one accepted check every 60 seconds and at most eight checks per team.
There is one final submission per team; transport retries reuse its `submissionId`. The server
returns `429` for a cooldown and `409` for a stage, attempt, or identity conflict.

The private check result returns only this shape:

```json
{
  "id": "submission UUID",
  "status": "graded",
  "bugs": { "stale-index": "pass", "case-filter": "fail" }
}
```

It must not expose hidden input, expected values, stack traces, assertion text, test counts,
performance measurements, or raw/final scores. Final-submission results remain private until
the stage is published.

## Scoring contract

Round 2 has a raw score out of 100 and contributes a maximum of 20 event points.

```text
bugRaw       = sum(points for hidden-test-passing bug IDs)        # maximum 70
baselineR5   = hidden recall@5 of this team variant before edits
submissionR5 = hidden recall@5 of the final submitted pipeline
gainRaw      = 30 * clamp((submissionR5 - baselineR5) / (1 - baselineR5), 0, 1)
hintPenalty  = 3 * number of distinct hints redeemed              # each bug has one hint
raw          = clamp(bugRaw + gainRaw - hintPenalty, 0, 100)
points       = raw / 5                                            # 0.00 to 20.00
```

All calculations use the final archive and hidden fixtures in the grader. A check never reveals
retrieval gain or score. The published score payload includes the fixed bug IDs, raw components,
hints used, raw score, event points, scorer version, and grader-image digest.

## Grader isolation requirements

The grader is a queue worker, never an API request handler. Each job creates a fresh container
from the pinned `ragtron-r2-grader:1.0.0` image and uses:

- no network (`--network none`);
- read-only root filesystem, with a private temporary workspace only;
- one CPU, 768 MiB memory, 64 process limit, and 45-second wall-clock timeout;
- no Docker socket, host mounts, credentials, or organizer dataset mounts exposed to code;
- a fixed dependency set baked into the image; no package installation;
- output and log caps, with timeout/non-zero exit treated as a failed job.

The worker copies the known variant, applies the validated submission in its workspace, executes
the hidden harness, stores normalized results, and destroys the workspace/container in all cases.
Organizer-only logs may be retained with submission metadata; participant responses remain opaque.

## Data, persistence, and audit records

The implementation must persist these server-owned records: kit issuance and variant ID; hint
redemptions; accepted upload metadata and hashes; queued/grading/graded/failed job transitions;
normalized hidden-test results; baseline and final recall; and final published score. Existing
generic submission records may be extended, but binary archives must live in a dedicated
organizer-only artifact store, not in SQLite text fields.

Audit events include `r2_kit_issued`, `r2_hint_redeemed`, `r2_check_queued`,
`r2_final_queued`, `r2_grading_failed`, and `r2_scores_published`. Host overrides include the
actor and reason.

## Acceptance gates

Round 2 is not ready until all of the following are demonstrated:

1. Two teams receive distinct variants and cannot access one another's kit, receipt, or archive.
2. Each of the eight mutations fails before repair and passes after its intended repair.
3. Invalid archives, duplicate requests, expired actions, and forged kit manifests fail closed.
4. A container cannot reach the network or host filesystem and is stopped on resource limits.
5. Hint penalties, cooldowns, idempotency, scoring, close, and publish behavior are deterministic.
6. A two-team LAN rehearsal completes from `arena pull r2` through official score publication.

For a local container smoke test, run `powershell -ExecutionPolicy Bypass -File scripts/test-r2-grader.ps1` on the organizer machine. The script builds a temporary image context with a non-production fixture, grades a repaired starter archive under the production sandbox flags, and removes its temporary files.
