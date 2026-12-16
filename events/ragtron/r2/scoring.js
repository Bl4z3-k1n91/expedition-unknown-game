const weights = Object.freeze({ "stale-index": 6, "case-filter": 6, "embedding-prefix": 6, "token-truncation": 6, "invalid-overlap": 10, "document-mapping": 10, "embedding-normalization": 10, "poisoned-document": 16 });
const ids = Object.keys(weights);
const fail = message => { throw Object.assign(new Error(message), { status: 500 }); };

export function scoreGraderResult(result, hintsUsed = 0) {
  if (!result || typeof result !== "object" || Array.isArray(result) || !result.bugs || typeof result.bugs !== "object") fail("Invalid Round 2 grader result.");
  if (!Number.isInteger(hintsUsed) || hintsUsed < 0) fail("Invalid Round 2 hint count.");
  if (ids.length !== Object.keys(result.bugs).length || !ids.every(id => typeof result.bugs[id] === "boolean")) fail("Round 2 grader must report every bug as pass or fail.");
  for (const key of ["baselineRecall", "submissionRecall"]) if (typeof result[key] !== "number" || !Number.isFinite(result[key]) || result[key] < 0 || result[key] > 1) fail("Invalid Round 2 recall result.");
  const bugRaw = ids.reduce((total, id) => total + (result.bugs[id] ? weights[id] : 0), 0);
  const denominator = 1 - result.baselineRecall;
  const gainRaw = denominator <= 0 ? 0 : 30 * Math.max(0, Math.min(1, (result.submissionRecall - result.baselineRecall) / denominator));
  const hintPenalty = hintsUsed * 3;
  const raw = Math.max(0, Math.min(100, bugRaw + gainRaw - hintPenalty));
  return { bugs: result.bugs, bugRaw, gainRaw, hintPenalty, raw, points: raw / 5, maxPoints: 20 };
}
