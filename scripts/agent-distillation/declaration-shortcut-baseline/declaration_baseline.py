"""Development-only declaration shortcut audit; never reads acceptance data."""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import zipfile

ARCHIVES = {
    'v3': '916161f6663669a97689a193aaec47f734e5db7f32b09fdccd1a13a60e47a539',
    'v5': '03ff5bce2d4e93e651e0541993dbd4cccae8521689e38a513f8a99e9afcf79d5',
}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def load(path, expected):
    if sha(Path(path).read_bytes()) != expected:
        raise ValueError('archive SHA mismatch')
    with zipfile.ZipFile(path) as z:
        manifest = json.loads(z.read('artifact_manifest.json'))
        files = manifest['files']
        if len(z.namelist()) != len(set(z.namelist())) or set(z.namelist()) != set(files) | {'artifact_manifest.json'}:
            raise ValueError('archive members mismatch')
        for name, proof in files.items():
            raw = z.read(name)
            if len(raw) != proof['bytes'] or sha(raw) != proof['sha256']:
                raise ValueError('payload mismatch: ' + name)
        data = json.loads(z.read('run/inputs/dataset_manifest.json'))
        splits = {}
        for split in ('train', 'valid'):
            raw = z.read(f'run/inputs/{split}.jsonl')
            meta = data['splits'][split]
            if sha(raw) != meta['sha256']:
                raise ValueError('split SHA mismatch')
            rows = [json.loads(line) for line in raw.splitlines()]
            families = meta['prefixFamilies']
            if len(rows) != len(families) or len(rows) != meta['assistantDecisions'] or set(families) != set(meta['scenarioFamilies']):
                raise ValueError('family alignment mismatch')
            splits[split] = [decision(row, family) for row, family in zip(rows, families)]
        if {x[2] for x in splits['train']} & {x[2] for x in splits['valid']}:
            raise ValueError('family overlap')
        return splits, len(files), {k: data['splits'][k]['sha256'] for k in splits}


def decision(row, family):
    names = tuple(t['function']['name'] for t in row['tools'])
    last = row['messages'][-1]
    calls = last.get('tool_calls') or []
    if last['role'] != 'assistant' or len(calls) > 1 or not names or len(set(names)) != len(names):
        raise ValueError('invalid declaration or target')
    gold = calls[0]['function']['name'] if calls else None
    if gold is not None and gold not in names:
        raise ValueError('gold absent')
    return names, gold, family


def audit(train, valid):
    # A deliberately weak baseline: no user text, arguments, tool results or family labels as features.
    counts = defaultdict(Counter)
    for names, gold, _ in train:
        counts[tuple(sorted(names))][gold] += 1
    # Ties and unseen sets are unresolved, not classified as no-tool.
    pred = {k: c.most_common(1)[0][0] for k, c in counts.items()
            if len(c) == 1 or c.most_common(2)[0][1] > c.most_common(2)[1][1]}
    def evaluate(rows):
        n = known = correct = first = tools = first_tool = ambiguous = 0
        by_family = defaultdict(lambda: [0, 0, 0])
        for names, gold, family in rows:
            key = tuple(sorted(names))
            found = key in pred
            hit = found and pred[key] == gold
            n += 1
            known += found
            correct += hit
            ambiguous += key in counts and key not in pred
            first += names[0] == gold
            tools += gold is not None
            first_tool += gold is not None and names[0] == gold
            by_family[family][0] += 1
            by_family[family][1] += found
            by_family[family][2] += hit
        return {'rows': n, 'families': len(by_family), 'classified': known, 'correct': correct,
                'unseen_sets_rows': n-known-ambiguous, 'tied_sets_rows': ambiguous,
                'first_tool_correct_all': first, 'tool_rows': tools, 'first_tool_correct_tool_rows': first_tool,
                'family_macro_correct_fraction': sum(x[2]/x[0] for x in by_family.values())/len(by_family)}
    return {'train_distinct_sets': len(counts), 'train_ambiguous_label_sets': sum(len(c)>1 for c in counts.values()),
            'train_rows_in_ambiguous_sets': sum(sum(c.values()) for c in counts.values() if len(c)>1),
            'train_membership_oracle_correct': sum(max(c.values()) for c in counts.values()),
            'train_resubstitution': evaluate(train), 'whole_family_development': evaluate(valid)}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('v3'); p.add_argument('v5')
    args = p.parse_args()
    result = {'scope': 'development only; name/no-call only; no parameters, inference, acceptance or training'}
    for version in ARCHIVES:
        splits, verified, fingerprints = load(getattr(args, version), ARCHIVES[version])
        result[version] = {'archive_sha256': ARCHIVES[version], 'verified_payloads': verified,
                           'split_sha256': fingerprints, **audit(splits['train'], splits['valid'])}
    print(json.dumps(result, indent=2, sort_keys=True))


if __name__ == '__main__':
    main()
