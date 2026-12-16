import assert from "node:assert/strict";
import test from "node:test";
import { scoreGraderResult } from "../events/ragtron/r2/scoring.js";

const all = Object.fromEntries(["stale-index","case-filter","embedding-prefix","token-truncation","invalid-overlap","document-mapping","embedding-normalization","poisoned-document"].map(id => [id, true]));
test("Round 2 scorer maps per-bug results, improvement, and hint penalties", () => { const value=scoreGraderResult({bugs:all,baselineRecall:.5,submissionRecall:.75},2); assert.equal(value.bugRaw,70); assert.equal(value.gainRaw,15); assert.equal(value.hintPenalty,6); assert.equal(value.raw,79); assert.equal(value.points,15.8); });
test("Round 2 scorer clamps gain and rejects incomplete or invalid grader output", () => { assert.equal(scoreGraderResult({bugs:all,baselineRecall:1,submissionRecall:1}).gainRaw,0); assert.throws(()=>scoreGraderResult({bugs:{...all,"stale-index":"yes"},baselineRecall:0,submissionRecall:0}),{status:500}); assert.throws(()=>scoreGraderResult({bugs:all,baselineRecall:-.1,submissionRecall:0}),{status:500}); });
