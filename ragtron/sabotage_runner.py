"""Evaluate pipeline function outputs inside the Round 2 grading container."""

from contextlib import redirect_stdout
from types import ModuleType
import json
import sys


def execute(sources, checks, searches):
    modules = {}
    for name, source in sources.items():
        module = ModuleType(name.removesuffix(".py"))
        exec(compile(source, name, "exec"), module.__dict__)
        modules[module.__name__] = module

    documents, chunks, encoding = (modules[name] for name in ("documents", "chunks", "encoding"))
    answers = []
    for module, name, arguments in checks:
        try:
            if name == "refresh":
                cache = documents.IndexCache()
                first, second = arguments
                cache.get(first)
                value = cache.get(second)
            else:
                value = getattr(modules[module], name)(*arguments)
            answers.append({"value": value})
        except ValueError:
            answers.append({"error": "invalid"})
        except Exception:
            answers.append({"error": "failed"})

    rankings = []
    for case in searches:
        try:
            eligible = documents.archive_documents(case["records"])
            candidates = [row for row in eligible if documents.matches_category(row, case["category"])]
            ordered = sorted(range(len(candidates)), key=lambda index: -encoding.cosine_similarity(
                case["query"], candidates[index]["vector"]))
            mappings = [{"document_id": row["id"]} for row in candidates]
            rankings.append(chunks.document_ids(mappings, ordered[:5]))
        except Exception:
            rankings.append([])
    return {"checks": answers, "rankings": rankings}


if __name__ == "__main__":
    inputs = json.load(sys.stdin)
    with redirect_stdout(sys.stderr):
        result = execute(inputs["sources"], inputs["checks"], inputs["searches"])
    print(json.dumps(result, allow_nan=False))
