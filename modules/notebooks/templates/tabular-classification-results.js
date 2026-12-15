import { tabularClassification } from "./tabular-classification.js";
import { registerNotebookTemplate } from "../registry.js";

export const resultsTabularClassification = registerNotebookTemplate("tabular-classification", {
  ...tabularClassification,
  version: "1.2.0", description: "Classification with automatic results ZIP; submit the executed notebook separately.",
  outputContract: { ...tabularClassification.outputContract, transport: "results-zip-and-notebook" },
  generate: input => {
    const notebook = JSON.parse(tabularClassification.generate(input));
    notebook.cells[0].source = [
      "# Classification experiment\n",
      "Run all cells in order using Python 3.10+, numpy, pandas and scikit-learn 1.2+.\n",
      "Attach the exact public train/test CSVs beside the notebook, in data/, or as a Kaggle Dataset.\n",
      "Only participant-notes may be edited. Training and artifact export run externally.\n",
      "The final cell creates results.zip automatically. On Kaggle, find it in the Output panel under /kaggle/working.\n",
      "Download results.zip and the executed .ipynb notebook, then submit both on the website.\n",
      "You do not need a manifest file, a local helper script, or to upload the notebook back into Kaggle.\n",
      "The server retrieves the signed manifest from the notebook's issuance ID. Reported CV is diagnostic; private-reference evaluation determines the score.\n"
    ];
    const exported = notebook.cells.find(cell => cell.id === "export-artifacts");
    exported.source = exported.source.join("").replace("Artifacts written. Save the executed notebook as submission.ipynb and retain manifest.json.",
      "Artifacts written. The next cell creates results.zip; download the executed notebook separately.").split("\n").map(line => `${line}\n`);
    notebook.cells.push({ id: "package-results", cell_type: "code", metadata: {}, execution_count: null, outputs: [],
      source: RESULTS_ZIP.split("\n").map(line => `${line}\n`) });
    return JSON.stringify(notebook, null, 2);
  }
});

const RESULTS_ZIP = `from pathlib import Path
import hashlib
import json
import os
import tempfile
import zipfile

specifications = [spec for spec in OUTPUT_CONTRACT['requiredFiles'] if spec['role'] in ('artifact', 'checksums')]
contents = {}
for spec in specifications:
    source = Path(spec['name'])
    if source.is_symlink() or not source.is_file() or not 0 < source.stat().st_size <= spec['maxBytes']:
        raise ValueError(f"Missing or invalid result file: {spec['name']}")
    contents[spec['name']] = source.read_bytes()
inventory = json.loads(contents['artifact_checksums.json'])['files']
artifacts = [spec for spec in specifications if spec['role'] == 'artifact']
if len(inventory) != len(artifacts) or len({entry['name'] for entry in inventory}) != len(inventory):
    raise ValueError('Invalid result checksum inventory.')
for spec in artifacts:
    entry = next((item for item in inventory if item['name'] == spec['name']), None)
    payload = contents[spec['name']]
    if not entry or entry['sha256'] != hashlib.sha256(payload).hexdigest() or entry['sizeBytes'] != len(payload):
        raise ValueError(f"Result checksum mismatch: {spec['name']}")
output_directory = Path('/kaggle/working') if Path('/kaggle/working').is_dir() else Path.cwd()
destination = output_directory / 'results.zip'
temporary = None
try:
    with tempfile.NamedTemporaryFile(dir=output_directory, prefix='.results-', suffix='.tmp', delete=False) as stream:
        temporary = Path(stream.name)
    with zipfile.ZipFile(temporary, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
        for name, payload in contents.items():
            archive.writestr(name, payload)
    os.replace(temporary, destination)
finally:
    if temporary is not None and temporary.exists():
        temporary.unlink()
print('Ready:', destination)
print('Submit results.zip and the executed notebook together. The server already stores your manifest.')
if destination.parent == Path.cwd():
    try:
        from IPython.display import display, FileLink
        display(FileLink('results.zip'))
    except ImportError:
        pass
`;
