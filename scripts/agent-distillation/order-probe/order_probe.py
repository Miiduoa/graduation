"""Development-only cyclic tool order probe; never an acceptance corpus.

Prepare from a SHA-pinned completed checkpoint archive's validation split.
Score complete generation journals with the existing native decision scorer.
This module does not load a model, train, execute tools, or activate adapters.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import hashlib
import io
import json
from pathlib import Path
from zipfile import ZipFile

FORMAT = 'nuni-development-tool-order-v1'


def canonical(obj):
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def jsonl(rows):
    return ''.join(canonical(row) + '\n' for row in rows).encode('utf-8')


def read_jsonl(raw):
    return [json.loads(line) for line in raw.splitlines()]


def archive_validation(path, expected_sha):
    raw = path.read_bytes()
    if sha(raw) != expected_sha.removeprefix('sha256:'):
        raise ValueError('Archive digest mismatch')
    with ZipFile(io.BytesIO(raw)) as archive:
        manifest = json.loads(archive.read('artifact_manifest.json'))
        files = manifest['files']
        names = archive.namelist()
        if len(names) != len(set(names)) or set(names) != set(files) | {'artifact_manifest.json'}:
            raise ValueError('Archive inventory mismatch')
        for name, info in files.items():
            payload = archive.read(name)
            if len(payload) != info['bytes'] or sha(payload) != info['sha256']:
                raise ValueError(f'Payload digest mismatch: {name}')
        if manifest.get('production_activated') is not False or manifest.get('report_status_snapshot') != 'completed':
            raise ValueError('Expected a completed, non-activated experiment archive')
        data_manifest = json.loads(archive.read('run/inputs/dataset_manifest.json'))
        raw_valid = archive.read('run/inputs/valid.jsonl')
        train = data_manifest['splits']['train']
        valid = data_manifest['splits']['valid']
        if (data_manifest.get('heldoutRead') is not False or sha(raw_valid) != valid['sha256']
                or sha(archive.read('run/inputs/train.jsonl')) != train['sha256']):
            raise ValueError('Validation provenance or digest mismatch')
        if set(train['prefixFamilies']) & set(valid['prefixFamilies']):
            raise ValueError('Training and validation families overlap')
        rows = read_jsonl(raw_valid)
        families = valid['prefixFamilies']
        if len(rows) != valid['assistantDecisions'] or len(families) != len(rows):
            raise ValueError('Validation row inventory mismatch')
        source = {'archiveDigest': 'sha256:' + sha(raw),
                  'validationDigest': 'sha256:' + sha(raw_valid),
                  'datasetManifestDigest': 'sha256:' + sha(archive.read('run/inputs/dataset_manifest.json')),
                  'split': 'valid', 'sourceRows': len(rows), 'sourceFamilies': len(set(families))}
    return rows, families, source


def make_cases(rows, families):
    """First source row per (family, target tool or abstention), all cyclic orders."""
    if len(rows) != len(families) or not rows:
        raise ValueError('Missing source rows or family labels')
    groups, seen = [], set()
    for index, (row, family) in enumerate(zip(rows, families, strict=True)):
        messages, tools = row['messages'], row['tools']
        if not family or len(messages) < 2 or messages[-1]['role'] != 'assistant':
            raise ValueError('Invalid validation decision')
        names = [tool['function']['name'] for tool in tools]
        if len(names) != 4 or len(set(names)) != 4:
            raise ValueError('Expected four distinct tool declarations')
        gold = [{'name': call['function']['name'], 'arguments': call['function']['arguments']}
                for call in messages[-1].get('tool_calls', [])]
        if len(gold) > 1 or any(c['name'] not in names or not isinstance(c['arguments'], dict) for c in gold):
            raise ValueError('Expected a single declared target or abstention')
        if not gold and not str(messages[-1].get('content') or '').strip():
            raise ValueError('Empty abstention target')
        target = gold[0]['name'] if gold else None
        key = (family, target)
        if key in seen:
            continue
        seen.add(key)
        group_id = f'dev-{index:04d}'
        expected = {'kind': 'tool_calls' if gold else 'no_tool', 'tool_calls': gold}
        for rotation in range(4):
            rotated = tools[rotation:] + tools[:rotation]
            groups.append({'id': f'{group_id}-r{rotation}', 'groupId': group_id,
                           'sourceRow': index, 'rotation': rotation, 'family': family,
                           'category': 'development_order_probe', 'messages': messages[:-1],
                           'tools': rotated, 'expected': expected,
                           'goldPosition': (names.index(target) - rotation) % 4 if gold else None})
    return groups


def prepare(archive, expected_sha, out):
    rows, families, source = archive_validation(archive, expected_sha)
    cases = make_cases(rows, families)
    data = jsonl(cases)
    manifest = {'format': FORMAT, 'developmentOnly': True, 'acceptanceEligible': False,
                'selection': 'first validation row per family and target tool/abstention; four cyclic rotations',
                'source': source, 'dataDigest': 'sha256:' + sha(data), 'rows': len(cases),
                'groups': len(cases)//4, 'families': len({r['family'] for r in cases}),
                'toolRows': sum(r['goldPosition'] is not None for r in cases),
                'goldPositionCounts': dict(sorted(Counter(str(r['goldPosition']) for r in cases if r['goldPosition'] is not None).items())),
                'liveToolsExecuted': False, 'modelGenerationPerformed': False, 'productionActivated': False}
    out.mkdir(parents=True, exist_ok=False)
    (out/'cases.jsonl').write_bytes(data)
    (out/'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, sort_keys=True, indent=2)+'\n', encoding='utf-8')
    return manifest


def summarize(cases, results):
    by_id = {row['id']: row for row in results}
    ids = {row['id'] for row in cases}
    if len(ids) != len(cases) or len(by_id) != len(results) or set(by_id) != ids:
        raise ValueError('Incomplete or duplicate generation results')
    groups = defaultdict(list)
    positions = defaultdict(lambda: {'exact': 0, 'total': 0})
    for case in cases:
        result = by_id[case['id']]
        valid = not (result['parseErrors'] or result['undeclaredTools'] or result['truncated'])
        is_tool = case['expected']['kind'] == 'tool_calls'
        correct = valid and (canonical(result['predictedToolCalls']) == canonical(case['expected']['tool_calls'])
                             if is_tool else result['noToolStructureCorrect'] is True and not result['predictedToolCalls'])
        groups[case['groupId']].append((case, result, valid, correct))
        if is_tool:
            names = [tool['function']['name'] for tool in case['tools']]
            gold_position = names.index(case['expected']['tool_calls'][0]['name'])
            if case['goldPosition'] != gold_position:
                raise ValueError('Incorrect gold position')
            p = positions[str(gold_position)]
            p['total'] += 1
            p['exact'] += int(correct)
    report = []
    for group_id, items in sorted(groups.items()):
        items.sort(key=lambda item: item[0]['rotation'])
        first = items[0][0]
        original = first['tools']
        if [item[0]['rotation'] for item in items] != list(range(4)) or any(
                c['messages'] != first['messages'] or c['expected'] != first['expected'] or c['family'] != first['family']
                or c['sourceRow'] != first['sourceRow']
                or c['tools'] != original[c['rotation']:] + original[:c['rotation']]
                for c, _, _, _ in items):
            raise ValueError(f'Invalid rotation group: {group_id}')
        calls = [r['predictedToolCalls'] for _, r, _, _ in items]
        all_valid = all(v for _, _, v, _ in items)
        exact_count = sum(ok for _, _, _, ok in items)
        report.append({'groupId': group_id, 'family': first['family'], 'kind': first['expected']['kind'],
                       'correctRotations': exact_count, 'allValid': all_valid,
                       'toolNameStable': all_valid and len({tuple(c['name'] for c in call) for call in calls}) == 1,
                       'fullCallStable': all_valid and len({canonical(call) for call in calls}) == 1,
                       'rotations': [{'id': c['id'], 'goldPosition': c['goldPosition'], 'correct': ok, 'valid': v,
                                      'predictedToolCalls': r['predictedToolCalls']} for c,r,v,ok in items]})
    tool = [r for r in report if r['kind'] == 'tool_calls']
    abstain = [r for r in report if r['kind'] == 'no_tool']
    return {'format': FORMAT, 'developmentOnly': True, 'acceptanceEligible': False,
            'toolGroups': len(tool), 'toolGroupsAllFourExact': sum(r['correctRotations'] == 4 for r in tool),
            'toolGroupsStableButWrong': sum(r['fullCallStable'] and r['correctRotations'] == 0 for r in tool),
            'toolGroupsToolNameChanged': sum(r['allValid'] and not r['toolNameStable'] for r in tool),
            'toolGroupsArgumentsChangedOnly': sum(r['toolNameStable'] and not r['fullCallStable'] for r in tool),
            'toolGroupsWithInvalidOutput': sum(not r['allValid'] for r in tool),
            'noToolGroups': len(abstain), 'noToolGroupsAllFourStructuralCorrect': sum(r['correctRotations'] == 4 for r in abstain),
            'noToolGroupsAnyCall': sum(any(t['predictedToolCalls'] for t in r['rotations']) for r in abstain),
            'noToolGroupsWithInvalidOutput': sum(not r['allValid'] for r in abstain),
            'exactByGoldPosition': dict(sorted(positions.items())), 'groups': report,
            'noToolTextCorrectness': 'unverified', 'taskCompletionScored': False, 'liveToolsExecuted': False,
            'modelIdentityVerifiedByThisScript': False, 'productionActivated': False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='action', required=True)
    p = sub.add_parser('prepare'); p.add_argument('archive', type=Path); p.add_argument('archive_sha'); p.add_argument('out', type=Path)
    p = sub.add_parser('score'); p.add_argument('suite', type=Path); p.add_argument('manifest_sha'); p.add_argument('journal', type=Path); p.add_argument('out', type=Path)
    args = parser.parse_args()
    if args.action == 'prepare':
        print(json.dumps(prepare(args.archive, args.archive_sha, args.out), ensure_ascii=False))
        return
    manifest_raw = (args.suite/'manifest.json').read_bytes()
    manifest = json.loads(manifest_raw)
    data = (args.suite/'cases.jsonl').read_bytes()
    if sha(manifest_raw) != args.manifest_sha.removeprefix('sha256:') or manifest.get('format') != FORMAT or manifest.get('developmentOnly') is not True or manifest.get('acceptanceEligible') is not False or manifest['dataDigest'] != 'sha256:'+sha(data):
        raise ValueError('Development suite digest or scope mismatch')
    cases = read_jsonl(data)
    raw = args.journal.read_bytes()
    journal = read_jsonl(raw)
    by_id = {row['id']:row for row in journal}
    if len(by_id) != len(journal) or set(by_id) != {row['id'] for row in cases}:
        raise ValueError('Incomplete or duplicate journal')
    # Reparse raw text with the actual existing scorer, not the journal's verdict.
    from training.evaluate_torch import score_decision
    if any(type(r['truncated']) is not bool or not isinstance(r['output'], str) for r in journal):
        raise ValueError('Invalid raw generation record')
    results = [score_decision(case, by_id[case['id']]['output'], truncated=by_id[case['id']]['truncated']) for case in cases]
    report = summarize(cases, results)
    report['suiteManifestDigest'] = 'sha256:'+sha(manifest_raw)
    report['journalDigest'] = 'sha256:'+sha(raw)
    with args.out.open('x', encoding='utf-8') as stream:
        stream.write(json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False)+'\n')


if __name__ == '__main__':
    main()
