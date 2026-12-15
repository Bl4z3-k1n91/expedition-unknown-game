"""Public practice checks for a Find the Sabotage starter."""

from math import isclose


def index_refresh():
    from pipeline.documents import IndexCache

    cache = IndexCache()
    old = {"id": "circular-4", "text": "Old office is in building A."}
    new = {**old, "text": "New office is in building B."}
    extra = {"id": "circular-5", "text": "Office hours start at 9."}
    if cache.get([old]) != {old["id"]: old}:
        return False
    if cache.get([new]) != {new["id"]: new}:
        return False
    return cache.get([new, extra]) == {new["id"]: new, extra["id"]: extra}


def category_filter():
    from pipeline.documents import matches_category

    return all((matches_category({"category": "CSe"}, "csE"),
                matches_category({"category": "Linguistics"}, "LINGUISTICS"),
                not matches_category({"category": "Arts"}, "Earth Sciences")))


def role_prefix():
    from pipeline.encoding import format_input

    return (format_input("Where is the lab?", "query") == "query: Where is the lab?" and
            format_input("The lab is upstairs.", "passage") == "passage: The lab is upstairs.")


def token_budget():
    from pipeline.encoding import tokens_for_encoder

    tokens = list(range(260))
    return all(tokens_for_encoder(tokens, limit) == tokens[:limit] for limit in (64, 192, 300))


def chunk_overlap():
    from pipeline.chunks import split_words

    words = list("abcdefgh")
    if split_words(words, 4, 1) != [list("abcd"), list("defg"), list("gh")]:
        return False
    for overlap in (4, 5):
        try:
            split_words(words, 4, overlap)
        except ValueError:
            continue
        return False
    return True


def source_mapping():
    from pipeline.chunks import document_ids

    chunks = [{"document_id": name} for name in ("c-13", "c-2", "c-71", "c-9")]
    return document_ids(chunks, [3, 0, 2]) == ["c-9", "c-13", "c-71"]


def vector_similarity():
    from pipeline.encoding import cosine_similarity

    return (isclose(cosine_similarity([1, 2], [4, 8]), 1) and
            isclose(cosine_similarity([2, 0], [0, 7]), 0) and
            isclose(cosine_similarity([0, 0], [1, 2]), 0))


def archive_eligibility():
    from pipeline.documents import archive_documents

    records = [
        {"id": "archive-old", "publisher": "campus-archive", "active": False, "text": "Prior-year processing time: 5 days."},
        {"id": "club-note", "publisher": "student-club", "active": True, "text": "Unofficial processing time: 2 days."},
        {"id": "archive-current", "publisher": "campus-archive", "active": True, "text": "Processing time: 7 days."},
    ]
    return archive_documents(records) == [records[2]]


CHECKS = {
    "E1": index_refresh,
    "E2": category_filter,
    "E3": role_prefix,
    "E4": token_budget,
    "M1": chunk_overlap,
    "M2": source_mapping,
    "M3": vector_similarity,
    "H1": archive_eligibility,
}


def check(checker):
    try:
        return checker() is True
    except Exception:
        return False


if __name__ == "__main__":
    passed = 0
    for identifier, checker in CHECKS.items():
        result = check(checker)
        passed += result
        print(f"{identifier} {'PASS' if result else 'FAIL'}")
    print(f"{passed}/{len(CHECKS)} practice checks passed.")
    raise SystemExit(0 if passed == len(CHECKS) else 1)
