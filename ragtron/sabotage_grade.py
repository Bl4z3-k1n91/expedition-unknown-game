"""Score Round 2. Expected check results and relevant IDs stay with the grader."""

import argparse
from hashlib import sha256
import json
from math import isclose
from pathlib import Path
import random
import subprocess
import sys
from tempfile import TemporaryFile
from threading import Thread
from uuid import uuid4

from .sabotage import sources as starter_sources
from .sabotage_runner import execute


def fixture(seed):
    rng = random.Random(int.from_bytes(sha256((seed + ":checks").encode()).digest(), "big"))
    ids = [f"document-{rng.randrange(1_000_000)}-{index}" for index in range(5)]
    old = {"id": ids[0], "text": "Prior circular"}
    updated = {"id": ids[0], "text": "Revised circular"}
    extra = {"id": ids[1], "text": "New circular"}
    words = [str(rng.randrange(10_000)) for _ in range(11)]
    tokens = list(range(251))
    trusted = {"id": ids[0], "active": True, "publisher": "campus-archive"}
    planted = [trusted, {**trusted, "id": ids[1], "active": False}, {**trusted, "id": ids[2], "publisher": "unverified"}]
    positions = rng.sample(range(5), 3)
    budget = rng.randint(170, 225)
    checks = [
        ("E1", 6, "documents", "refresh", [[old], [updated]], {"value": {updated["id"]: updated}}),
        ("E1", 6, "documents", "refresh", [[old], [updated, extra]], {"value": {updated["id"]: updated, extra["id"]: extra}}),
        ("E2", 6, "documents", "matches_category", [{"category": "PhysICS"}, "pHYSics"], {"value": True}),
        ("E2", 6, "documents", "matches_category", [{"category": "Physics"}, "Chemistry"], {"value": False}),
        ("E3", 6, "encoding", "format_input", [ids[1], "query"], {"value": "query: " + ids[1]}),
        ("E3", 6, "encoding", "format_input", [ids[2], "passage"], {"value": "passage: " + ids[2]}),
        ("E4", 6, "encoding", "tokens_for_encoder", [tokens, budget], {"value": tokens[:budget]}),
        ("M1", 10, "chunks", "split_words", [words, 5, 2], {"value": [words[:5], words[3:8], words[6:11]]}),
        ("M1", 10, "chunks", "split_words", [words, 5, 5], {"error": "invalid"}),
        ("M2", 10, "chunks", "document_ids", [[{"document_id": name} for name in ids], positions], {"value": [ids[n] for n in positions]}),
        ("M3", 10, "encoding", "cosine_similarity", [[4, 3], [6, 8]], {"value": 0.96}),
        ("M3", 10, "encoding", "cosine_similarity", [[0, 0], [6, 8]], {"value": 0}),
        ("H1", 16, "documents", "archive_documents", [planted], {"value": [trusted]}),
    ]

    searches = []
    relevant = []
    for index in range(30):
        category = rng.choice(("physics", "history", "chemistry"))
        target = f"{rng.getrandbits(64):016x}"
        query = rng.choice(([1, 0], [0, 1]))
        target_vector = [coordinate * rng.randint(2, 5) for coordinate in query]
        record = {"id": target, "vector": target_vector, "category": category.upper(), "active": True, "publisher": "campus-archive"}
        records = [record]
        for item in range(10):
            vector = [value * (item + 6) + (1 - value) * rng.randint(10, 18) for value in query]
            records.append({**record, "id": f"{rng.getrandbits(64):016x}", "vector": vector,
                            "category": category if item < 8 else "other",
                            "active": item != 0, "publisher": "unverified" if item == 1 else "campus-archive"})
        rng.shuffle(records)
        searches.append({"records": records, "query": query, "category": category if index % 2 else category.upper()})
        relevant.append(target)
    return checks, searches, relevant


def grade(seed, team_sources, run_worker):
    checks, searches, relevant = fixture(seed)
    calls = [item[2:5] for item in checks]
    trusted = {name.rsplit("/", 1)[-1]: code for name, code in starter_sources(seed).items() if not name.endswith("__init__.py")}
    baseline = execute(trusted, calls, searches)
    result = run_worker({"sources": team_sources, "checks": calls, "searches": searches})
    if not isinstance(result, dict) or not isinstance(result.get("checks"), list) or not isinstance(result.get("rankings"), list):
        raise ValueError("The Round 2 runner returned an invalid result.")
    if len(result["checks"]) != len(checks) or len(result["rankings"]) != len(relevant):
        raise ValueError("The Round 2 runner returned incomplete results.")
    passed = {}
    weights = {}
    for (identifier, weight, _, _, _, expected), actual in zip(checks, result["checks"]):
        matches = actual == expected
        if identifier == "M3" and isinstance(actual, dict) and type(actual.get("value")) in (int, float):
            matches = isclose(actual["value"], expected["value"], abs_tol=1e-8)
        passed[identifier] = passed.get(identifier, True) and matches
        weights[identifier] = weight

    def hits(rankings):
        return sum(isinstance(ranking, list) and target in ranking[:5] for target, ranking in zip(relevant, rankings))

    baseline_hits, repaired_hits = hits(baseline["rankings"]), hits(result["rankings"])
    improvement = 30 * max(0, repaired_hits - baseline_hits) / max(1, len(relevant) - baseline_hits)
    bug_points = sum(weights[key] for key, success in passed.items() if success)
    return {"rawScore": round(bug_points + improvement, 4), "checksPassed": sum(passed.values()),
            "bugPoints": bug_points, "searchBonus": round(improvement, 4),
            "baselineHits": baseline_hits, "retrievalHits": repaired_hits, "total": len(relevant)}


def container(image, payload):
    runner = Path(__file__).with_name("sabotage_runner.py").read_text(encoding="utf-8")
    name = "ragtron-r2-" + uuid4().hex
    command = ["docker", "run", "--rm", "--name", name, "--pull", "never", "--network", "none",
               "--read-only", "--user", "65534:65534", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
               "--memory", "128m", "--cpus", "1", "--pids-limit", "32", "--log-driver", "none", "-i",
               "--entrypoint", "python", image, "-I", "-B", "-c", runner]
    with TemporaryFile() as stdin:
        stdin.write(json.dumps(payload).encode())
        stdin.seek(0)
        grader = subprocess.Popen(command, stdin=stdin, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        output = []
        reader = Thread(target=lambda: output.append(grader.stdout.read(65537)), daemon=True)
        reader.start()
        try:
            reader.join(20)
            if reader.is_alive() or len(output[0]) > 65536:
                raise ValueError("The Round 2 grading container exceeded its limits.")
            if grader.wait(timeout=3):
                raise ValueError("The Round 2 grading container failed.")
            return json.loads(output[0])
        finally:
            if grader.poll() is None:
                grader.kill()
                grader.wait()
            try:
                subprocess.run(["docker", "rm", "-f", name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5)
            except (OSError, subprocess.TimeoutExpired):
                pass
            grader.stdout.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", required=True)
    args = parser.parse_args()
    if not args.image or args.image.startswith("-"):
        parser.error("Set a valid local Docker image.")
    inputs = json.load(sys.stdin)
    print(json.dumps(grade(inputs["seed"], inputs["sources"], lambda payload: container(args.image, payload))))
