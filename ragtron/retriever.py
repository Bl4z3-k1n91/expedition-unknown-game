"""Offline retrieval baseline shared by the practice kit and official grader."""

from collections import Counter, defaultdict
import json
from math import log, sqrt
import re
from pathlib import Path


TERMS = re.compile(r"[a-z0-9]+")
CONFIG_KEYS = {"chunk_size", "overlap", "retriever", "reranker"}
MODES = {"bm25", "tfidf", "hybrid"}


def read_jsonl(path):
    with Path(path).open(encoding="utf-8") as stream:
        return [json.loads(line) for line in stream if line.strip()]


def validate_config(config):
    if not isinstance(config, dict) or config.keys() != CONFIG_KEYS:
        raise ValueError("Config requires chunk_size, overlap, retriever, and reranker.")
    size, overlap = config["chunk_size"], config["overlap"]
    if type(size) is not int or not 40 <= size <= 600:
        raise ValueError("chunk_size must be an integer from 40 to 600 words.")
    if type(overlap) is not int or not 0 <= overlap < size or overlap > size // 2:
        raise ValueError("overlap must be between zero and half the chunk size.")
    if not isinstance(config["retriever"], str) or config["retriever"] not in MODES:
        raise ValueError("retriever must be bm25, tfidf, or hybrid.")
    if type(config["reranker"]) is not bool:
        raise ValueError("reranker must be true or false.")
    return config


def load_config(path):
    config = {}
    for number, line in enumerate(Path(path).read_text(encoding="utf-8-sig").splitlines(), 1):
        content = line.split("#", 1)[0].strip()
        if not content:
            continue
        key, separator, value = content.partition(":")
        key, value = key.strip(), value.strip().strip("\"'")
        if not separator or key not in CONFIG_KEYS or key in config:
            raise ValueError(f"Invalid or duplicate setting on config line {number}.")
        if key in {"chunk_size", "overlap"}:
            value = int(value)
        elif key == "reranker":
            if value not in {"true", "false"}:
                raise ValueError("reranker must be true or false.")
            value = value == "true"
        config[key] = value
    return validate_config(config)


class Retriever:
    def __init__(self, documents, config):
        self.config = validate_config(config)
        self.postings = defaultdict(list)
        self.chunks = []
        self.document_terms = {}
        size, overlap = config["chunk_size"], config["overlap"]
        for document in documents:
            title_terms = TERMS.findall(document["title"].lower())
            words = document["text"].lower().split()
            self.document_terms[document["id"]] = set(title_terms + TERMS.findall(document["text"].lower()))
            for start in range(0, len(words), size - overlap):
                terms = title_terms + TERMS.findall(" ".join(words[start:start + size]))
                frequencies = Counter(terms)
                index = len(self.chunks)
                self.chunks.append((document["id"], len(terms), frequencies))
                for token, frequency in frequencies.items():
                    self.postings[token].append((index, frequency))
                if start + size >= len(words):
                    break

        count = len(self.chunks)
        self.mean_length = sum(length for _, length, _ in self.chunks) / count
        self.idf = {term: log(1 + (count - len(pairs) + 0.5) / (len(pairs) + 0.5))
                    for term, pairs in self.postings.items()}
        self.norms = [sqrt(sum((frequency * self.idf[term]) ** 2 for term, frequency in frequencies.items())) or 1
                      for _, _, frequencies in self.chunks]

    def search(self, question, limit=5):
        terms = Counter(TERMS.findall(question.lower()))
        bm25, cosine = defaultdict(float), defaultdict(float)
        for term, count in terms.items():
            if term not in self.idf:
                continue
            weight = self.idf[term]
            for index, frequency in self.postings[term]:
                _, length, _ = self.chunks[index]
                length_norm = 1.5 * (0.25 + 0.75 * length / self.mean_length)
                bm25[index] += weight * frequency * 2.5 / (frequency + length_norm)
                cosine[index] += count * frequency * weight ** 2 / self.norms[index]

        rankings = {}
        for mode, chunk_scores in (("bm25", bm25), ("tfidf", cosine)):
            by_document = defaultdict(float)
            for index, score in chunk_scores.items():
                document, _, _ = self.chunks[index]
                by_document[document] = max(by_document[document], score)
            rankings[mode] = sorted(by_document, key=lambda doc: (-by_document[doc], doc))
        if self.config["retriever"] == "hybrid":
            fused = defaultdict(float)
            for ranking in rankings.values():
                for position, document in enumerate(ranking[:100], 1):
                    fused[document] += 1 / (60 + position)
            ranked = sorted(fused, key=lambda doc: (-fused[doc], doc))
        else:
            ranked = rankings[self.config["retriever"]]
        if self.config["reranker"]:
            ranked = sorted(ranked[:30], key=lambda doc: -sum(self.idf.get(term, 0)
                            for term in terms.keys() & self.document_terms[doc]))
        return ranked[:limit]


def evaluate(retriever, questions):
    hits = sum(case["doc_id"] in retriever.search(case["question"]) for case in questions)
    return {"hits": hits, "total": len(questions)}
