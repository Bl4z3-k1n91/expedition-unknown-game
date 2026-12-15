// Standalone standard-library helper, emitted into the participant's working directory.
// Offline checks are convenience checks. The website must authenticate the signed manifest.
export const SUBMISSION_PACKAGER = String.raw`"""Package saved notebook outputs for upload. No network access or code execution."""
import base64
import csv
import hashlib
import io
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import zipfile


def canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':'))


def digest(contents):
    return hashlib.sha256(contents).hexdigest()


def check_notebook(notebook, manifest):
    identity = notebook.get('metadata', {}).get('competition', {})
    for key in ['notebookId', 'templateId', 'templateVersion']:
        if identity.get(key) != manifest.get(key):
            raise ValueError('Saved notebook does not match this manifest.')
    if notebook.get('nbformat') != 4 or not isinstance(notebook.get('cells'), list):
        raise ValueError('Invalid saved notebook.')
    expected = {cell['id']: cell for cell in manifest['cells']}
    actual = {}
    for cell in notebook['cells']:
        cell_id = cell.get('id')
        if not isinstance(cell_id, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,64}', cell_id) or cell_id in actual:
            raise ValueError('Saved notebook has missing or duplicate cell IDs.')
        actual[cell_id] = cell
    policy = manifest['editingPolicy']
    for cell_id, spec in expected.items():
        cell = actual.get(cell_id)
        if cell is None:
            if not policy['allowDeletions'] or not spec['editable']:
                raise ValueError('Issued notebook cell deleted: ' + cell_id)
            continue
        if cell.get('cell_type') != spec['cellType']:
            raise ValueError('Notebook cell type changed: ' + cell_id)
        source = cell.get('source', '')
        source = ''.join(source) if isinstance(source, list) else source
        if not isinstance(source, str):
            raise ValueError('Invalid cell source: ' + cell_id)
        source = source.replace('\r\n', '\n').replace('\r', '\n')
        fingerprint = digest(canonical({'id': cell_id, 'type': cell['cell_type'], 'source': source}).encode('utf-8'))
        if not spec['editable'] and fingerprint != spec['sourceHash']:
            raise ValueError('Protected notebook cell changed: ' + cell_id)
    if not policy['allowAdditions'] and any(cell_id not in expected for cell_id in actual):
        raise ValueError('Additional notebook cells are not allowed.')
    if not policy['allowReordering'] and [cell_id for cell_id in actual if cell_id in expected] != [cell_id for cell_id in expected if cell_id in actual]:
        raise ValueError('Notebook cells reordered.')
    protected = sorted((spec for spec in manifest['cells'] if not spec['editable']), key=lambda spec: spec['id'])
    if digest(canonical(protected).encode('utf-8')) != manifest['sourceHash']:
        raise ValueError('Manifest source contract is inconsistent.')
    for cell in notebook['cells']:
        if cell.get('cell_type') == 'code' and ''.join(cell.get('source', '')).strip():
            count = cell.get('execution_count')
            if type(count) is not int or count < 1 or any(output.get('output_type') == 'error' for output in cell.get('outputs', [])):
                raise ValueError('Save the executed notebook as submission.ipynb first; a code cell is unexecuted or failed.')


def package_submission(directory='.'):
    directory = Path(directory).resolve()
    manifest_path = directory / 'manifest.json'
    if not manifest_path.is_file():
        raise FileNotFoundError('Place the website-issued manifest.json beside the saved notebook.')
    if manifest_path.is_symlink() or manifest_path.stat().st_size > 1024 * 1024:
        raise ValueError('Invalid manifest file.')
    token = json.loads(manifest_path.read_text(encoding='utf-8'))['token']
    parts = token.split('.')
    if len(parts) != 2 or not all(parts):
        raise ValueError('Invalid manifest token.')
    manifest = json.loads(base64.urlsafe_b64decode(parts[0] + '=' * (-len(parts[0]) % 4)))
    specifications = manifest['outputContract']['requiredFiles']
    if not 1 <= len(specifications) <= 64:
        raise ValueError('Invalid package file count.')
    contents = {}
    for spec in specifications:
        name = spec['name']
        if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,127}', name) or '..' in name or name in contents or name == 'submission.zip':
            raise ValueError('Invalid package filename.')
        source = directory / name
        if not source.is_file():
            raise FileNotFoundError('Missing required submission file: ' + name)
        if source.is_symlink() or not 0 < source.stat().st_size <= min(spec['maxBytes'], 50 * 1024 * 1024):
            raise ValueError('Invalid submission file size or link: ' + name)
        contents[name] = source.read_bytes()
    if any(name not in contents for name in ['submission.ipynb', 'manifest.json', 'artifact_checksums.json']):
        raise ValueError('Notebook, manifest and checksums are required.')
    if sum(map(len, contents.values())) > 256 * 1024 * 1024:
        raise ValueError('Submission package is too large.')
    check_notebook(json.loads(contents['submission.ipynb']), manifest)
    inventory = json.loads(contents['artifact_checksums.json'])['files']
    artifacts = [spec for spec in specifications if spec['role'] == 'artifact']
    if len(inventory) != len(artifacts) or len({entry['name'] for entry in inventory}) != len(inventory):
        raise ValueError('Invalid checksum inventory.')
    for spec in artifacts:
        name, payload = spec['name'], contents[spec['name']]
        entry = next((item for item in inventory if item['name'] == name), None)
        if not entry or entry['sha256'] != digest(payload) or entry['sizeBytes'] != len(payload):
            raise ValueError('Artifact checksum mismatch: ' + name)
        if spec['format'] == 'json':
            json.loads(payload)
        elif spec['format'] == 'csv':
            reader = csv.DictReader(io.StringIO(payload.decode('utf-8-sig'), newline=''))
            rows = list(reader)
            columns = reader.fieldnames or []
            required = spec.get('schema', {}).get('requiredColumns', [])
            if not rows or len(columns) != len(set(columns)) or any(column not in columns for column in required):
                raise ValueError('Invalid CSV columns: ' + name)
            if any(None in row or any(value is None for value in row.values()) or any(row[column] == '' for column in required) for row in rows):
                raise ValueError('Invalid CSV rows: ' + name)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=directory, prefix='.submission-', suffix='.tmp', delete=False) as stream:
            temporary = Path(stream.name)
        with zipfile.ZipFile(temporary, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
            for name, payload in contents.items():
                archive.writestr(name, payload)
        destination = directory / 'submission.zip'
        os.replace(temporary, destination)
        return destination
    finally:
        if temporary is not None and temporary.exists():
            temporary.unlink()


if __name__ == '__main__':
    try:
        result = package_submission(sys.argv[1] if len(sys.argv) > 1 else '.')
        print('Ready to upload: ' + str(result))
    except (OSError, ValueError, KeyError, TypeError) as error:
        print('ZIP not created or updated: ' + str(error), file=sys.stderr)
        raise SystemExit(1)
`;
