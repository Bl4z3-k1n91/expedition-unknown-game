"""Local test utility: execute an organizer-generated sample, never untrusted uploads."""
import json
import os
import subprocess
from pathlib import Path
import sys
import tempfile

import nbformat
from nbclient import NotebookClient
from jupyter_client import KernelManager
from jupyter_client.kernelspec import KernelSpecManager


def execute_sample(directory, hide_input=False):
    directory = Path(directory).resolve()
    notebook_path = directory / "submission.ipynb"
    notebook = nbformat.read(notebook_path, as_version=4)
    nbformat.validate(notebook)
    if hide_input:
        notebook_path.unlink()  # Test that results.zip needs no notebook file in the runtime.
    with tempfile.TemporaryDirectory() as temporary:
        kernel_root = Path(temporary)
        spec = kernel_root / "notebook-generator-test"
        spec.mkdir()
        (spec / "kernel.json").write_text(json.dumps({
            "argv": [sys.executable, "-m", "ipykernel_launcher", "-f", "{connection_file}"],
            "display_name": "Notebook generator test", "language": "python",
        }), encoding="utf-8")
        manager = KernelManager(
            kernel_name="notebook-generator-test",
            kernel_spec_manager=KernelSpecManager(kernel_dirs=[str(kernel_root)]),
            connection_file=str(kernel_root / "connection.json"),
        )
        client = NotebookClient(notebook, km=manager, timeout=120,
                                resources={"metadata": {"path": str(directory)}})
        try:
            client.execute(env={**os.environ, "IPYTHONDIR": str(kernel_root / "ipython"),
                                "JUPYTER_RUNTIME_DIR": str(kernel_root / "runtime")})
        finally:
            # A supplied KernelManager is caller-owned; nbclient does not shut it down.
            if manager.has_kernel:
                manager.shutdown_kernel(now=True)
    nbformat.validate(notebook)
    nbformat.write(notebook, notebook_path)
    if any(cell.id == "package-submission" for cell in notebook.cells):
        subprocess.run([sys.executable, str(directory / "package_submission.py"), str(directory)], check=True)
    return notebook


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3) or (len(sys.argv) == 3 and sys.argv[2] != "--hide-input"):
        raise SystemExit("Usage: python scripts/execute-notebook-sample.py <sample-directory> [--hide-input]")
    notebook = execute_sample(sys.argv[1], hide_input="--hide-input" in sys.argv)
    print(json.dumps({"status": "executed", "cells": len(notebook.cells)}))
