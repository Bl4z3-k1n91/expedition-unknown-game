"""Grade a validated configuration against organizer-only questions."""

import argparse
import io
import json
from pathlib import Path
import sys
from zipfile import ZipFile

from .retriever import Retriever, evaluate, read_jsonl, validate_config


def grade(data, config):
    validate_config(config)
    with ZipFile(data / "starter.zip") as archive:
        with io.TextIOWrapper(archive.open("corpus.jsonl"), encoding="utf-8") as stream:
            corpus = [json.loads(line) for line in stream if line.strip()]
    questions = read_jsonl(data / "hidden.jsonl")
    if len(corpus) != 3000 or len(questions) != 150:
        raise ValueError("The Round 1 grading dataset is incomplete.")
    return evaluate(Retriever(corpus, config), questions)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", required=True, type=Path)
    args = parser.parse_args()
    print(json.dumps(grade(args.data, json.load(sys.stdin))))


if __name__ == "__main__":
    main()
