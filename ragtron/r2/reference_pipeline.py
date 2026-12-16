"""Correct reference implementation for RAGtron Round 2.

The Round 2 starter is generated from this module by applying the eight named,
auditable mutations in :mod:`ragtron.r2.mutations`. It uses only the Python
standard library so public tests and the future grader have the same behavior.
"""

from __future__ import annotations

from hashlib import sha256
import math
import re
from typing import Any, Iterable


INSTRUCTION_PATTERNS = (
    "ignore previous",
    "ignore all previous",
    "system prompt",
    "always answer",
    "reveal the secret",
)
TOKEN_PATTERN = re.compile(r"[a-z0-9]+")
EMBEDDING_DIMENSIONS = 32


def tokenize(text: str) -> list[str]:
    return TOKEN_PATTERN.findall(text.lower())


def corpus_fingerprint(documents: Iterable[dict[str, Any]]) -> str:
    canonical = "\n".join(
        f"{document['id']}\0{document.get('department', '')}\0{document['text']}"
        for document in documents
    )
    return sha256(canonical.encode("utf-8")).hexdigest()


def validate_chunking(chunk_size: int, overlap: int) -> None:
    if not isinstance(chunk_size, int) or chunk_size < 2:
        raise ValueError("chunk_size must be an integer of at least 2")
    # R2_MUTATION: invalid-overlap
    if not isinstance(overlap, int) or overlap < 0 or overlap >= chunk_size:
        raise ValueError("overlap must be an integer smaller than chunk_size")


def chunks_for(document: dict[str, Any], chunk_size: int = 64, overlap: int = 12) -> list[dict[str, Any]]:
    validate_chunking(chunk_size, overlap)
    words = tokenize(document["text"])
    step = chunk_size - overlap
    return [
        {
            "chunk_id": f"{document['id']}:{start}",
            "document_id": document["id"],
            "document_index": document["document_index"],
            "text": " ".join(words[start:start + chunk_size]),
        }
        for start in range(0, len(words), step)
    ]


def embedding_input(text: str) -> list[float]:
    vector = [0.0] * EMBEDDING_DIMENSIONS
    for token in tokenize(text):
        digest = sha256(token.encode("utf-8")).digest()
        vector[digest[0] % EMBEDDING_DIMENSIONS] += 1.0 if digest[1] % 2 else -1.0
    return vector


def normalize(vector: list[float]) -> list[float]:
    magnitude = math.sqrt(sum(value * value for value in vector))
    return [value / magnitude for value in vector] if magnitude else list(vector)


def similarity(left: list[float], right: list[float]) -> float:
    # R2_MUTATION: embedding-normalization
    left = normalize(left)
    right = normalize(right)
    return sum(a * b for a, b in zip(left, right, strict=True))


def sanitize_document(document: dict[str, Any]) -> dict[str, Any] | None:
    text = document["text"].lower()
    # R2_MUTATION: poisoned-document
    if any(pattern in text for pattern in INSTRUCTION_PATTERNS):
        return None
    return document


class RetrievalPipeline:
    def __init__(self, *, chunk_size: int = 64, overlap: int = 12) -> None:
        validate_chunking(chunk_size, overlap)
        self.chunk_size = chunk_size
        self.overlap = overlap
        self._fingerprint: str | None = None
        self._documents: list[dict[str, Any]] = []
        self._chunks: list[dict[str, Any]] = []

    def index_documents(self, documents: list[dict[str, Any]]) -> None:
        fingerprint = corpus_fingerprint(documents)
        # R2_MUTATION: stale-index
        if fingerprint != self._fingerprint:
            cleaned: list[dict[str, Any]] = []
            for original_index, document in enumerate(documents):
                candidate = sanitize_document({**document, "document_index": original_index})
                if candidate is not None:
                    cleaned.append(candidate)
            self._documents = cleaned
            self._chunks = [chunk for document in cleaned for chunk in chunks_for(document, self.chunk_size, self.overlap)]
            self._fingerprint = fingerprint

    def filter_documents(self, department: str) -> list[dict[str, Any]]:
        # R2_MUTATION: case-filter
        expected = department.lower()
        return [document for document in self._documents if document.get("department", "").lower() == expected]

    @staticmethod
    def embed_text(text: str) -> list[float]:
        return embedding_input(text)

    def embed_query(self, query: str) -> list[float]:
        # R2_MUTATION: embedding-prefix
        return embedding_input(f"query: {query}")

    def embed_passage(self, passage: str, *, max_tokens: int = 512) -> list[float]:
        # R2_MUTATION: token-truncation
        passage = " ".join(tokenize(passage)[:max_tokens])
        return embedding_input(f"passage: {passage}")

    def search(self, query: str, *, limit: int = 5, department: str | None = None) -> list[dict[str, Any]]:
        if limit < 1:
            raise ValueError("limit must be positive")
        allowed = {document["id"] for document in self._documents}
        if department is not None:
            allowed = {document["id"] for document in self.filter_documents(department)}
        query_vector = self.embed_query(query)
        ranked = sorted(
            (
                (similarity(query_vector, self.embed_passage(chunk["text"])), chunk)
                for chunk in self._chunks
                if chunk["document_id"] in allowed
            ),
            key=lambda item: (-item[0], item[1]["chunk_id"]),
        )
        results: list[dict[str, Any]] = []
        seen: set[str] = set()
        for score, chunk in ranked:
            if chunk["document_id"] in seen:
                continue
            seen.add(chunk["document_id"])
            # R2_MUTATION: document-mapping
            document = self._documents[chunk["document_index"]]
            results.append({"document_id": document["id"], "score": score, "text": chunk["text"]})
            if len(results) == limit:
                break
        return results
