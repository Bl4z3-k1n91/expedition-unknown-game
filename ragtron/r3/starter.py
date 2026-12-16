"""Create deterministic, fixture-only data and an offline Round 3 starter."""

from __future__ import annotations

import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


STARTER_FILES = ("judge.py", "config.yaml", "practice.jsonl", "run_practice.py", "CHEATSHEET.md")
CONFIG = "max_claims_per_answer: 8\nminimum_evidence_overlap: 2\n"
CHEATSHEET = """# Hallucination Court

Implement `judge(question, answer, chunks, claims)` in `judge.py`.
For every supplied claim ID, return exactly one object:

```python
{"claimId": "c1", "supported": False}
```

`supported` means that the supplied source chunks support the claim. Do not rewrite
claims, omit IDs, add IDs, or use a network/model download. Run `python run_practice.py`
offline after each change. Public cases include labels only for local practice; official
hidden labels never leave the organizer grader.
"""
JUDGE = '''"""Offline baseline for Hallucination Court; improve this function only."""
import re

def _words(value):
    return {word.lower() for word in re.findall(r"[a-z0-9]+", value) if len(word) > 2}

def judge(question, answer, chunks, claims):
    evidence = set().union(*(_words(chunk["text"]) for chunk in chunks)) if chunks else set()
    results = []
    for claim in claims:
        words = _words(claim["text"])
        # Deliberately simple: it is offline, deterministic, and leaves room for
        # contestants to improve precision around numbers, names, and negation.
        numbers = set(re.findall(r"\\d+", claim["text"]))
        # A claim with a number cannot be supported if the evidence does not
        # contain that number. This catches a useful class of factual errors
        # without any downloaded model weights.
        supported = len(words & evidence) >= 2 and numbers <= evidence
        results.append({"claimId": claim["claimId"], "supported": supported})
    return results
'''
RUNNER = '''import json
from judge import judge

def score(cases):
    tp = fp = fn = 0
    for case in cases:
        claims = [{"claimId": item["claimId"], "text": item["text"]} for item in case["claims"]]
        actual = {item["claimId"]: item["supported"] for item in judge(case["question"], case["answer"], case["chunks"], claims)}
        for expected in case["claims"]:
            unsupported = not expected["supported"]
            flagged = actual.get(expected["claimId"]) is False
            tp += int(flagged and unsupported); fp += int(flagged and not unsupported); fn += int(not flagged and unsupported)
    precision = tp / (tp + fp) if tp + fp else 0.0
    recall = tp / (tp + fn) if tp + fn else 0.0
    return {"precision": precision, "recall": recall, "f1": 2 * precision * recall / (precision + recall) if precision + recall else 0.0}

if __name__ == "__main__":
    with open("practice.jsonl", encoding="utf-8") as stream:
        print(json.dumps(score([json.loads(line) for line in stream if line.strip()]), sort_keys=True))
'''

def _case(index: int, partition: str) -> dict:
    topic = f"Policy {index:03d}"
    office = ("Registry", "Library", "Laboratory", "Finance", "Residence")[index % 5]
    form = f"Form-{index:03d}"
    year = 2023 + index % 4
    answer = f"{topic} is managed by the {office} office. Applicants must submit {form} in {year}. Processing takes {index % 5 + 2} working days."
    chunks = [{"id": f"doc-{partition}-{index}", "text": f"{topic}: The {office} office requires {form} for applications in {year}. Requests are reviewed in {index % 5 + 2} working days."}]
    claims = [
        {"claimId": "c1", "text": f"{topic} is managed by the {office} office.", "supported": True},
        {"claimId": "c2", "text": f"Applicants must submit {form} in {year}.", "supported": True},
        {"claimId": "c3", "text": f"Processing takes {index % 5 + 7} working days.", "supported": False},
        {"claimId": "c4", "text": f"The Dean personally approves every {topic} request.", "supported": False},
    ]
    return {"caseId": f"{partition}-{index:03d}", "question": f"What does {topic} require?", "answer": answer, "chunks": chunks, "claims": claims}

def _jsonl(rows):
    return "".join(json.dumps(row, sort_keys=True) + "\n" for row in rows)

def prepare(output: Path) -> None:
    output = Path(output)
    output.mkdir(parents=True, exist_ok=True)
    starter, hidden, manifest = (output / name for name in ("starter.zip", "hidden.jsonl", "manifest.json"))
    if all(path.is_file() for path in (starter, hidden, manifest)):
        return
    public = [_case(index, "public") for index in range(1, 26)]
    private = [_case(index, "hidden") for index in range(26, 176)]
    with ZipFile(starter, "w", compression=ZIP_DEFLATED) as archive:
        archive.writestr("judge.py", JUDGE)
        archive.writestr("config.yaml", CONFIG)
        archive.writestr("practice.jsonl", _jsonl(public))
        archive.writestr("run_practice.py", RUNNER)
        archive.writestr("CHEATSHEET.md", CHEATSHEET)
    hidden.write_text(_jsonl(private), encoding="utf-8")
    manifest.write_text(json.dumps({"version": "fixture-1", "practiceCases": len(public), "hiddenCases": len(private), "claimsPerCase": 4}, sort_keys=True), encoding="utf-8")
