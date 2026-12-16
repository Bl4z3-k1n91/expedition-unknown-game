"""Entrypoint executed inside the isolated Round 2 Docker grader image."""

from __future__ import annotations

import json
from pathlib import Path
import sys
import unittest

from ragtron.r2.archive import ArchiveError, extract_archive


SUBMISSION = Path("/input/submission.zip")
WORKSPACE = Path("/workspace/submission")
HIDDEN_TESTS = Path("/opt/ragtron-r2/hidden_tests")


def main() -> None:
    try:
        extract_archive(SUBMISSION, WORKSPACE)
        sys.path.insert(0, str(WORKSPACE))
        suite = unittest.defaultTestLoader.discover(str(HIDDEN_TESTS), pattern="test_*.py")
        result = unittest.TextTestRunner(stream=sys.stderr, verbosity=1).run(suite)
        print(json.dumps({"ok": result.wasSuccessful(), "failures": len(result.failures), "errors": len(result.errors)}))
        raise SystemExit(0 if result.wasSuccessful() else 10)
    except ArchiveError as error:
        print(json.dumps({"ok": False, "archiveError": str(error)}))
        raise SystemExit(20) from error


if __name__ == "__main__":
    main()
