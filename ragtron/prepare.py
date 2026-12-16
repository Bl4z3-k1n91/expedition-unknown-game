"""Generate an offline starter and a private question set for the organizer."""

import argparse
from hashlib import blake2s
from itertools import product
import json
from pathlib import Path
import random
import secrets
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parents[1]
DEPARTMENTS = (
    "Computer Science", "Mechanical Engineering", "Civil Engineering", "Electrical Engineering",
    "Physics", "Chemistry", "Mathematics", "Biology", "Economics", "History", "Design",
    "Architecture", "Materials Science", "Statistics", "Linguistics", "Environmental Science",
    "Psychology", "Public Policy", "Astronomy", "Applied Mechanics",
)
TOPICS = (
    ("equipment checkout", "borrow a device from the inventory desk", "inventory form and faculty approval"),
    ("hostel transfer", "move to a different residence hall", "residence request and current room number"),
    ("library renewal", "keep a borrowed book past its due date", "library card and item barcode"),
    ("lab induction", "get permission to work in a laboratory", "safety attestation and attendance record"),
    ("travel reimbursement", "claim expenses after an academic trip", "travel approval and original receipts"),
    ("exam deferral", "take a missed exam in the next sitting", "medical evidence and course registration"),
    ("course withdrawal", "stop taking a registered class", "course code and academic adviser approval"),
    ("project extension", "request extra time for a project deadline", "milestone report and supervisor note"),
    ("transcript collection", "pick up an official record of grades", "student identification and release form"),
    ("printing allowance", "get more pages added to a printer balance", "print log and account identifier"),
)
COHORTS = ("undergraduate", "postgraduate", "doctoral")
YEARS = range(2022, 2027)
CONFIG = "chunk_size: 240\noverlap: 40\nretriever: bm25\nreranker: false\n"
GUIDE = """# Rebuild the Memory

Tune the search settings in `config.yaml`. Run `python arena.py run r1` from the
folder where you ran `pull`. The practice score counts how many questions retrieve
the correct document in five results. It runs offline.

- `chunk_size` is the number of words in each indexed chunk (40–600).
- `overlap` repeats words across chunk boundaries (up to half the chunk size).
- `retriever` is `bm25`, `tfidf`, or `hybrid`.
- `reranker` can be `true` to favor coverage of uncommon query terms.

Run `python arena.py submit r1` to send the configuration for official grading.
Use `python arena.py status r1` to check the receipt. Official scores are released
when the round closes. Submissions are spaced at least three minutes apart.
"""


def dump_jsonl(records):
    return "".join(json.dumps(record, ensure_ascii=False) + "\n" for record in records)


def make_records():
    for index, (department, topic, cohort, year) in enumerate(product(DEPARTMENTS, TOPICS, COHORTS, YEARS)):
        title, paraphrase, evidence = topic
        doc_id = "OR-" + blake2s(f"{department}/{title}/{cohort}/{year}".encode(), digest_size=5).hexdigest()
        related_title, related_description, _ = TOPICS[(index // len(YEARS) + 1) % len(TOPICS)]
        full_title = f"{department} {title} circular for {cohort} students, {year}"
        text = (
            f"Registry circular {index + 3000}. The {department} office adopts the following {title} procedure "
            f"for {cohort} students in the {year} academic cycle. Students who need to {paraphrase} must bring "
            f"their {evidence}. The ordinary processing time is {2 + index % 12} working days. Contact the "
            f"department coordinator about exceptions. The coordinator records the decision in the department ledger.\n\n"
            f"This circular applies to the named cohort and year. Later circulars replace it for newer cohorts. "
            f"Cases already accepted continue under the rules in force on the date of receipt. Students should "
            f"keep a copy of the receipt and confirm the reference number when following up. Requests submitted "
            f"on a campus holiday are reviewed on the next working day. Evidence is checked by the office before "
            f"a case is transferred to the academic coordinator. The transfer does not change the original submission date.\n\n"
            f"Related business at the same office includes {related_title}. A student who needs to {related_description} "
            f"should use the circular for that service. This document only records the approval rules for {title}. "
            f"The index includes older circulars and related minutes for context. Check the year and cohort when citing a rule. "
            f"The registrar publishes a correction when an administrative detail changes. Preserve the original reference "
            f"number in any request for clarification."
        )
        yield {"id": doc_id, "title": full_title, "text": text}, (department, title, paraphrase, cohort, year)


def question_for(record, position, mode):
    document, (department, title, paraphrase, cohort, year) = record
    templates = (
        f"Where can a {cohort} student in {department} find the {title} requirements for {year}?",
        f"I was a {cohort} student in {department} in {year}. Which circular explains how to {paraphrase}?",
        f"Which {year} document should {department} cite when a {cohort} student asks to {paraphrase}?",
        f"Find the policy that applied when {department}'s {cohort} cohort needed to {paraphrase} during {year}.",
    )
    return {"id": f"{mode}-{position + 1:03}", "question": templates[position % len(templates)], "doc_id": document["id"]}


def prepare(output):
    output = Path(output)
    output.mkdir(parents=True, exist_ok=True)
    starter, private, manifest = (output / name for name in ("starter.zip", "hidden.jsonl", "manifest.json"))
    if all(path.is_file() for path in (starter, private, manifest)):
        return

    records = list(make_records())
    rng = random.Random(secrets.randbits(128))
    chosen = rng.sample(records, 190)
    public_questions = [question_for(record, index, "practice") for index, record in enumerate(chosen[:40])]
    hidden = [question_for(record, index, "hidden") for index, record in enumerate(chosen[40:])]
    corpus = dump_jsonl(document for document, _ in records)

    # Write the readiness manifest last. A second prepare preserves the existing hidden set.
    with ZipFile(starter, "w", compression=ZIP_DEFLATED) as archive:
        archive.writestr("config.yaml", CONFIG)
        archive.writestr("CHEATSHEET.md", GUIDE)
        archive.writestr("corpus.jsonl", corpus)
        archive.writestr("practice.jsonl", dump_jsonl(public_questions))
        archive.write(ROOT / "ragtron" / "retriever.py", "retriever.py")
    private.write_text(dump_jsonl(hidden), encoding="utf-8")
    manifest.write_text(json.dumps({"version": "1.0.0", "documents": len(records), "practice": 40, "hidden": 150}), encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--round", choices=("r1", "r3"), default="r1")
    parser.add_argument("--output", type=Path, default=ROOT / "data" / "private" / "ragtron" / "r1")
    args = parser.parse_args()
    if args.round == "r3":
        from .r3.starter import prepare as prepare_r3
        prepare_r3(args.output)
        print(f"RAGtron Round 3 kit ready at {args.output}")
        return
    prepare(args.output)
    print(f"RAGtron Round 1 kit ready at {args.output}")


if __name__ == "__main__":
    main()
