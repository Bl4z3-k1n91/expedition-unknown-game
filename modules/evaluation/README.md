# Evaluation modules

Independent evaluator implementations and registry contracts for competition submissions.
Evaluator code must consume submitted artifacts and private organizer references; it must not trust participant-reported metrics.

`POST /api/evaluation` is an internal server-to-server endpoint. It requires a bearer token in
`COMPETITION_EVALUATION_SECRET`; it does not accept participant-controlled labels or pre-parsed
prediction rows. It accepts a version-pinned CSV artifact, parses quoted CSV safely, validates the
exact reference IDs and allowed labels, and computes Macro F1 against a hash-verified private
reference. Missing evaluator credentials or private storage fail closed.

Reusable evaluator code is registered by ID. Artifact contracts define the ID column, value column,
required columns, file size, and filename; each dataset supplies its own ID/label columns, approved
labels, reference filename, and version. The API returns a metric and submission hash, never the
private reference data.
