"""Named source mutations used to build every Round 2 starter variant.

Each mutation changes one behavior in the reference pipeline. The mutation
registry is intentionally explicit: graders and tests can audit the exact
source replacement instead of depending on opaque, generated breakage.
"""

from __future__ import annotations

from dataclasses import dataclass
from hashlib import sha256
from importlib.resources import files


@dataclass(frozen=True)
class BugMutation:
    bug_id: str
    severity: str
    raw_points: int
    expected_behavior: str
    correct_source: str
    broken_source: str


MUTATIONS = (
    BugMutation(
        "stale-index", "easy", 6, "Corpus changes rebuild the index.",
        "if fingerprint != self._fingerprint:",
        "if self._fingerprint is None:",
    ),
    BugMutation(
        "case-filter", "easy", 6, "Filtering is case-insensitive.",
        'document.get("department", "").lower() == expected',
        'document.get("department", "") == department',
    ),
    BugMutation(
        "embedding-prefix", "easy", 6, "Query embeddings use the query prefix.",
        'return embedding_input(f"query: {query}")',
        "return embedding_input(query)",
    ),
    BugMutation(
        "token-truncation", "easy", 6, "Passages retain tokens beyond position 128.",
        'passage = " ".join(tokenize(passage)[:max_tokens])',
        'passage = " ".join(tokenize(passage)[:min(max_tokens, 128)])',
    ),
    BugMutation(
        "invalid-overlap", "medium", 10, "Overlap is strictly smaller than chunk size.",
        "overlap < 0 or overlap >= chunk_size",
        "overlap < 0 or overlap > chunk_size",
    ),
    BugMutation(
        "document-mapping", "medium", 10, "Results retain their originating document ID.",
        'document = self._documents[chunk["document_index"]]',
        'document = self._documents[(chunk["document_index"] + 1) % len(self._documents)]',
    ),
    BugMutation(
        "embedding-normalization", "medium", 10, "Similarity uses normalized embeddings.",
        "left = normalize(left)\n    right = normalize(right)\n    return sum(a * b for a, b in zip(left, right, strict=True))",
        "return sum(a * b for a, b in zip(left, right, strict=True))",
    ),
    BugMutation(
        "poisoned-document", "hard", 16, "Embedded instructions are removed before retrieval.",
        "if any(pattern in text for pattern in INSTRUCTION_PATTERNS):\n        return None\n    return document",
        "return document",
    ),
)

BUG_IDS = tuple(mutation.bug_id for mutation in MUTATIONS)


def reference_source() -> str:
    return files("ragtron.r2").joinpath("reference_pipeline.py").read_text(encoding="utf-8")


def build_pipeline(*, variant_id: str, mutation_ids: tuple[str, ...] = BUG_IDS) -> str:
    """Return a starter pipeline with the requested deliberate mutations.

    Production kit generation uses all eight IDs. Selecting one mutation is
    intentionally supported for mutation-isolation tests and grader fixtures.
    """
    if not variant_id or any(character not in "0123456789abcdef" for character in variant_id.lower()):
        raise ValueError("variant_id must be a non-empty hexadecimal string")
    requested = set(mutation_ids)
    unknown = requested - set(BUG_IDS)
    if unknown:
        raise ValueError(f"unknown mutation IDs: {', '.join(sorted(unknown))}")
    if len(requested) != len(mutation_ids):
        raise ValueError("mutation IDs must be unique")
    source = reference_source()
    for mutation in MUTATIONS:
        if mutation.bug_id not in requested:
            continue
        occurrences = source.count(mutation.correct_source)
        if occurrences != 1:
            raise RuntimeError(f"Mutation source for {mutation.bug_id} is ambiguous ({occurrences} matches)")
        source = source.replace(mutation.correct_source, mutation.broken_source, 1)
    digest = sha256(source.encode("utf-8")).hexdigest()
    return f"# RAGtron Round 2 variant: {variant_id}\n# Broken source SHA-256: {digest}\n{source}"


def build_broken_pipeline(*, variant_id: str) -> str:
    """Return a complete starter pipeline containing all eight deliberate bugs."""
    return build_pipeline(variant_id=variant_id, mutation_ids=BUG_IDS)
