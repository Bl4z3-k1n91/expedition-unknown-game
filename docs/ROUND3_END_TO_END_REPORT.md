# RAGtron Round 3 — End-to-End Implementation Report

## Purpose

Round 3, **Hallucination Court**, asks teams to identify unsupported claims in an answer using its supplied source chunks. Teams implement:

```python
judge(question, answer, chunks, claims)
```

The function must return exactly one `{"claimId": ..., "supported": bool}` record for every organizer-supplied claim ID. Scoring is global micro-F1 over unsupported claims.

## Scope delivered

### Contract and persistence

- Added `r3` after `r2`, with a 45-minute duration and 20-point maximum.
- R3 starts only after the generic R2 published-release record exists.
- Added idempotent SQLite tables for R3 round state and submissions.
- Added queue and team lookup indexes.

### Starter and fixtures

- Added `python -m ragtron.prepare --round r3`.
- Generates a deterministic fixture kit with 25 public cases and 150 private cases.
- Starter ZIP contains only `judge.py`, `config.yaml`, `practice.jsonl`, `run_practice.py`, and `CHEATSHEET.md`.
- Starter uses an offline heuristic; no model download is required.
- Hidden labels are generated under ignored `data/private/` output and are never included in the starter ZIP.

### Submission security

- Requires a ZIP with exactly root `judge.py` and `config.yaml`.
- Rejects extra/nested files, symlinks, encrypted/corrupt archives, unsupported compression, unsafe ratios, oversized files, binary source, and invalid config.
- Validates fixed config keys and value ranges before queueing.
- Multipart route enforces boundary/header/body limits, one archive, duplicate-field rejection, and traversal-filename rejection.
- Submission IDs are UUIDs with idempotent same-byte retry protection.

### Lifecycle and grading

- States: `locked`, `waiting`, `open`, `closing`, `checking`, `ready`, and `published`.
- Five practice attempts with a 180-second cooldown; one final submission.
- Host-only start, finish, and publish actions.
- Queue worker claims one job atomically and persists normalized score/failure state.
- Published final scores are written to `game_scores`.
- Before publication, receipts expose status only; after publication, they expose the team’s official metrics.

### Docker isolation

- Round 3 uses a fresh Docker container per grade.
- Container has no network, read-only root filesystem, non-root UID, dropped capabilities, `no-new-privileges`, CPU/memory/PID limits, and bounded temporary storage.
- Docker receives only the contestant ZIP and unlabeled cases.
- Hidden labels and micro-F1 aggregation remain on the host.

### Participant and host workflows

- Participant CLI: `arena pull r3`, `arena run r3`, `arena submit r3`, and `arena status r3`.
- Host controls: start, finish, publish, and host-only team job progress.
- Projector supports `?round=r3` and shows F1/precision/recall only after publication.

## Verification evidence

Latest full regression results:

```text
Node tests:   42 passed, 0 failed
Python tests: 14 passed, 0 failed
```

The CLI test starts a real local server and runs pull, submit, and status as Python subprocesses.

Real Docker verification passed with the fixture starter:

```json
{"f1": 0.6666666666666666, "precision": 1.0, "recall": 0.5, "totalClaims": 300}
```

This proves a real Docker container ran the deliberately imperfect baseline and received partial credit.

## Important limitations

- Fixture data is not production competition data. Replace it with a human-reviewed corpus and labels before the event.
- DeBERTa/CrossEncoder is intentionally deferred. If added, pin and bundle the model, benchmark organizer hardware, and prohibit runtime downloads.
- The 300 ms target is not yet a final enforced per-case policy.
- Full browser automation is not implemented.
- Final human review should use a combined R1+R2+R3 integration branch.

## Integration warning

Round 2 and Round 3 both modify shared integration files. Merge them manually into a review branch, preserving both routes, workers, database tables, CLI commands, host controls, and event stages. Do not resolve conflicts by taking either branch wholesale.

## Sensitive/generated files

Never commit private data, submission artifacts, Docker temporary files, organizer secrets, logs, or `.arena` session data. `data/private/` is ignored by the repository.
