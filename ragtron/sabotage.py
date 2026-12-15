"""Package a reproducible Find the Sabotage starter for one team."""

from hashlib import sha256
import io
from pathlib import Path
import random
import sys
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


GUIDE = """# Find the Sabotage

ORACLE's retrieval pipeline has eight faults. Repair the code in `pipeline/` and
run `python arena.py check r2` from the folder where you ran `pull`. The practice
checker reports pass or fail for each fault. The starter is issued to your team.

Each function has a contract in its docstring. Preserve those interfaces so the
same fixes work on different documents, categories, lengths, and vector values.

| ID | Area | Level |
| --- | --- | --- |
| E1 | Index refresh | Easy |
| E2 | Category filter | Easy |
| E3 | Encoder input format | Easy |
| E4 | Encoder token budget | Easy |
| M1 | Chunk overlap | Medium |
| M2 | Document ID mapping | Medium |
| M3 | Vector similarity | Medium |
| H1 | Archive document eligibility | Hard |

The practice checker runs the pipeline files locally. Only edit your own copy.
"""

DOCUMENTS = '''"""Document indexing and selection."""


class IndexCache:
    def __init__(self):
        self.index = dict()

    def get(self, documents):
        """Return a current index keyed by document ID, including edited records."""
        if {cache_condition}:
            self.index = {{record["id"]: dict(record) for record in documents}}
        return self.index


def matches_category(record, requested):
    """Match a category independently of letter case."""
    return {category_comparison}


def archive_documents(records):
    """Keep only active documents issued by the campus archive."""
    return [record for record in records if {archive_condition}]
'''

CHUNKS = '''"""Chunking and retrieval index mappings."""


def split_words(words, size, overlap):
    """Split into bounded windows. Require 0 <= overlap < size."""
    if size <= 0 or overlap < 0:
        raise ValueError("Invalid chunk size or overlap")
    chunks = []
    for start in range(0, len(words), max(1, size - overlap)):
        chunks.append(words[start:start + size])
        if start + size >= len(words):
            break
    return chunks


def document_ids(chunks, positions):
    """Resolve ranked zero-based chunk positions in the supplied order."""
    return [chunks[(position {offset}) % len(chunks)]["document_id"] for position in positions]
'''

ENCODING = '''"""Input preparation and similarity for retrieval."""


def format_input(text, role):
    """Prefix query and passage text with its role and a colon."""
    if role == {missing_role!r}:
        return text
    return role + ": " + text


def tokens_for_encoder(tokens, max_tokens):
    """Keep as many tokens as the encoder budget allows."""
    return tokens[:min(max_tokens, {token_cap})]


def cosine_similarity(left, right):
    """Return cosine similarity, or zero if either vector has zero length."""
    return sum(a * b for a, b in zip(left, right))
'''


def sources(seed):
    variant = random.Random(int.from_bytes(sha256(seed.encode()).digest(), "big"))
    return {
        "pipeline/__init__.py": '"""Find the Sabotage participant code."""\n',
        "pipeline/documents.py": DOCUMENTS.format(
            cache_condition=variant.choice(("not self.index", "len(self.index) != len(documents)")),
            category_comparison=variant.choice((
                'record["category"] == requested.lower()', 'record["category"].upper() == requested',
            )),
            archive_condition=variant.choice(('record["active"]', 'record["publisher"] == "campus-archive"')),
        ),
        "pipeline/chunks.py": CHUNKS.format(offset=variant.choice(("+ 1", "- 1"))),
        "pipeline/encoding.py": ENCODING.format(
            missing_role=variant.choice(("query", "passage")), token_cap=variant.choice((96, 112, 128)),
        ),
    }


def bundle(seed):
    root = Path(__file__).resolve().parent
    files = {
        "CHEATSHEET.md": GUIDE,
        "check.py": (root / "sabotage_checks.py").read_text(encoding="utf-8"),
        **sources(seed),
    }
    output = io.BytesIO()
    with ZipFile(output, "w") as archive:
        for name, content in files.items():
            archive.writestr(ZipInfo(name), content, compress_type=ZIP_DEFLATED)
    return output.getvalue()


if __name__ == "__main__":
    seed = sys.stdin.read().strip()
    if not seed:
        raise SystemExit("A team variant seed is required.")
    sys.stdout.buffer.write(bundle(seed))
