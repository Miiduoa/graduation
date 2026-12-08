"""Development-only matched-decision coverage; never reads acceptance data."""
import argparse
import collections
import hashlib
import json
import zipfile


def key(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':'))


def analyze(rows, families):
    if len(rows) != len(families) or not rows:
        raise ValueError('family alignment')
    groups = collections.defaultdict(list)
    for row, family in zip(rows, families):
        tools = row['tools']
        names = [t['function']['name'] for t in tools]
        if not family or not tools or len(set(names)) != len(names):
            raise ValueError('invalid declarations or family')
        last = row['messages'][-1]
        calls = last.get('tool_calls', [])
        if last['role'] != 'assistant' or len(calls) > 1:
            raise ValueError('not a single decision')
        name, args = None, None
        if calls:
            f = calls[0]['function']
            name, args = f['name'], f['arguments']
            if name not in names or not isinstance(args, dict):
                raise ValueError('invalid gold call')
        elif not isinstance(last.get('content'), str) or not last['content'].strip():
            raise ValueError('missing text decision')
        groups[family].append((key(tools), key(sorted(tools, key=lambda t:t['function']['name'])), key(row['messages'][:-1]), name, key(args)))
    metrics = ('ordered_any', 'unordered_any', 'ordered_call_boundary', 'unordered_call_boundary', 'ordered_tool_choice', 'unordered_tool_choice', 'ordered_same_tool_args', 'unordered_same_tool_args')
    results = {}
    for family, values in sorted(groups.items()):
        stats = dict.fromkeys(metrics, 0)
        for i, a in enumerate(values):
            for order, idx in [('ordered', 0), ('unordered', 1)]:
                peers = [b for j,b in enumerate(values) if j != i and a[idx] == b[idx] and a[2] != b[2]]
                stats[order+'_any'] += any(a[3:] != b[3:] for b in peers)
                stats[order+'_call_boundary'] += any((a[3] is None) != (b[3] is None) for b in peers)
                stats[order+'_tool_choice'] += any(a[3] is not None and b[3] is not None and a[3] != b[3] for b in peers)
                stats[order+'_same_tool_args'] += any(a[3] is not None and a[3] == b[3] and a[4] != b[4] for b in peers)
        results[family] = {'rows':len(values), **stats}
    return {'rows':len(rows), 'families':len(groups), 'totals':{m:sum(r[m] for r in results.values()) for m in metrics}, 'by_family':results}


def from_archive(path, expected):
    with open(path, 'rb') as f:
        if hashlib.file_digest(f, 'sha256').hexdigest() != expected:
            raise ValueError('archive SHA mismatch')
    with zipfile.ZipFile(path) as z:
        if z.testzip() is not None:
            raise ValueError('archive CRC mismatch')
        manifest = json.loads(z.read('artifact_manifest.json'))
        if len(z.namelist()) != len(set(z.namelist())) or set(z.namelist()) != set(manifest['files']) | {'artifact_manifest.json'}:
            raise ValueError('archive inventory mismatch')
        for n, entry in manifest['files'].items():
            data = z.read(n)
            if len(data) != entry['bytes'] or hashlib.sha256(data).hexdigest() != entry['sha256']:
                raise ValueError('payload mismatch: '+n)
        data = json.loads(z.read('run/inputs/dataset_manifest.json'))
        splits = {}
        for split, filename in [('train','train.jsonl'), ('valid','valid.jsonl')]:
            meta = data['splits'][split]
            raw = z.read('run/inputs/'+filename)
            rows = [json.loads(line) for line in raw.splitlines()]
            splits[split] = analyze(rows, meta['prefixFamilies'])
        if set(splits['train']['by_family']) & set(splits['valid']['by_family']):
            raise ValueError('family leakage across splits')
        return {'archive_sha256':expected, 'verified_payloads':len(manifest['files']), 'splits':splits}


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('archive')
    p.add_argument('sha256')
    a = p.parse_args()
    print(json.dumps(from_archive(a.archive,a.sha256),ensure_ascii=False,indent=2,sort_keys=True))
