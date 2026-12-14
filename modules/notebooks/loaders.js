export const pythonJSON = value => `json.loads(${JSON.stringify(JSON.stringify(value))})`;

// Generated code runs in the participant's notebook, never in the web server.
export function buildDatasetLoader(reference) {
  return `import csv
import hashlib
import json
from pathlib import Path

DATASET_REFERENCE = ${pythonJSON(reference)}
DATASET_FILES = {item['role']: item for item in (DATASET_REFERENCE or {}).get('files', [])}

def resolve_dataset_file(role):
    if role not in DATASET_FILES:
        raise ValueError(f'Unknown dataset role: {role}')
    spec = DATASET_FILES[role]
    filename = spec['name']
    local = [Path.cwd() / filename, Path.cwd() / 'data' / filename]
    candidates = [item for item in local if item.is_file()]
    if not candidates:
        hosted = Path('/kaggle/input')
        candidates = sorted(item for item in hosted.rglob(filename) if item.is_file()) if hosted.exists() else []
    if len(candidates) != 1:
        raise ValueError(f'Expected one copy of {filename}; found {len(candidates)}. Place the intended file beside this notebook.')
    selected = candidates[0]
    if selected.stat().st_size != spec['sizeBytes']:
        raise ValueError(f'Dataset size mismatch: {filename}')
    digest = hashlib.sha256()
    with selected.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    if digest.hexdigest() != spec['sha256']:
        raise ValueError(f'Dataset SHA-256 mismatch: {filename}')
    return selected

def load_csv(role):
    if DATASET_FILES.get(role, {}).get('format') != 'csv':
        raise ValueError(f'{role} is not a CSV input')
    with resolve_dataset_file(role).open('r', encoding='utf-8-sig', newline='') as stream:
        reader = csv.DictReader(stream)
        columns = reader.fieldnames or []
        if len(set(columns)) != len(columns):
            raise ValueError(f'Duplicate CSV columns for {role}')
        missing = set(DATASET_FILES[role]['requiredColumns']) - set(columns)
        if missing:
            raise ValueError(f'Missing CSV columns for {role}: {sorted(missing)}')
        rows = list(reader)
        if any(None in row or any(value is None for value in row.values()) for row in rows):
            raise ValueError(f'Malformed CSV row for {role}')
        return rows

def load_json(role):
    if DATASET_FILES.get(role, {}).get('format') != 'json':
        raise ValueError(f'{role} is not a JSON input')
    return json.loads(resolve_dataset_file(role).read_text(encoding='utf-8'))

def load_text(role):
    if DATASET_FILES.get(role, {}).get('format') != 'text':
        raise ValueError(f'{role} is not a text input')
    return resolve_dataset_file(role).read_text(encoding='utf-8')
`;
}
