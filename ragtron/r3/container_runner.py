"""Run untrusted judge code against unlabeled cases only."""
from __future__ import annotations
import contextlib, importlib.util, io, json, tempfile, time
from pathlib import Path
from zipfile import ZipFile
from .submission import inspect_archive

class NullText(io.TextIOBase):
    def write(self, value): return len(value)

def load_judge(workspace):
    archive = Path("/input/submission.zip")
    inspect_archive(archive)
    with ZipFile(archive) as source: source.extract("judge.py", workspace)
    spec = importlib.util.spec_from_file_location("contestant_judge", workspace / "judge.py")
    module = importlib.util.module_from_spec(spec); assert spec and spec.loader
    spec.loader.exec_module(module)
    if not callable(getattr(module, "judge", None)): raise ValueError("judge.py must export judge")
    return module.judge

def main():
    with tempfile.TemporaryDirectory(dir="/tmp") as directory:
        judge = load_judge(Path(directory)); predictions = []
        for line in Path("/input/cases.jsonl").read_text(encoding="utf-8").splitlines():
            case = json.loads(line); started = time.perf_counter()
            with contextlib.redirect_stdout(NullText()), contextlib.redirect_stderr(NullText()):
                labels = judge(case["question"], case["answer"], case["chunks"], case["claims"])
            predictions.append({"caseId": case["caseId"], "labels": labels, "durationMs": round((time.perf_counter()-started)*1000, 3)})
        print(json.dumps({"ok": True, "predictions": predictions}, separators=(",", ":")))

if __name__ == "__main__":
    try: main()
    except Exception as error:
        print(json.dumps({"ok": False, "error": "judge-execution-failed", "detail": type(error).__name__}))
        raise
