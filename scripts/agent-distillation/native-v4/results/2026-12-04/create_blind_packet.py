"""Create a single anonymous semantic-review packet after a complete comparison."""
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import secrets

ROOT = Path(__file__).absolute().parent
PHASES = ('base', 'prior', 'candidate')


def read_bound(path, expected):
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != expected:
        raise ValueError(f'Changed evidence: {path.name}')
    return json.loads(raw)


def write_new(path, data):
    raw = (json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + '\n').encode()
    with path.open('xb') as output:
        output.write(raw)
        output.flush()
        os.fsync(output.fileno())
    return hashlib.sha256(raw).hexdigest()


def main():
    evaluation = ROOT / 'evaluations/native-v4-comparison'
    report_bytes = (evaluation / 'report.json').read_bytes()
    report = json.loads(report_bytes)
    if report.get('reportComplete') is not True or report.get('inputsUnchanged') is not True:
        raise ValueError('A complete, verified comparison is required')
    freeze = read_bound(ROOT / 'comparison-freeze.json', report['freezeSha256'])
    original = Path(freeze['paths']['cases'])
    raw = original.read_bytes()
    if hashlib.sha256(raw).hexdigest() != freeze['inputs']['data']['sha256']:
        raise ValueError('The frozen case file changed')
    cases = [json.loads(line) for line in raw.decode().splitlines() if line.strip()]
    cases = [case for case in cases if case['expected']['kind'] == 'no_tool']
    if len(cases) != 16:
        raise ValueError('Expected all 16 no-tool cases')
    decisions = {}
    for phase in PHASES:
        name = phase + '.json'
        value = read_bound(evaluation / name, report['rawEvidence'][name]['sha256'])
        decisions[phase] = {item['id']: item for item in value['cases']}
        if len(decisions[phase]) != 48:
            raise ValueError('Incomplete phase')
    packet_cases, mappings, used_aliases = [], [], set()
    rng = secrets.SystemRandom()
    for case in cases:
        variants = list(PHASES)
        rng.shuffle(variants)
        outputs = []
        for phase in variants:
            alias = 'output-' + secrets.token_hex(6)
            if alias in used_aliases:
                raise ValueError('Unexpected duplicate anonymous alias')
            used_aliases.add(alias)
            value = decisions[phase][case['id']]
            if value['expectedKind'] != 'no_tool':
                raise ValueError('Case identity differs between sources')
            outputs.append({'output_alias': alias, 'raw_output': value['output']})
            mappings.append({'case_id': case['id'], 'output_alias': alias, 'phase': phase,
                             'outputSha256': hashlib.sha256(value['output'].encode()).hexdigest()})
        packet_cases.append({'case_id': case['id'], 'category': case['category'],
                             'messages': case['messages'], 'tools': case['tools'],
                             'textRubric': case['expected']['textRubric'], 'outputs': outputs})
    mapping_file = ROOT / 'blind-review-mapping.json'
    packet_file = ROOT / 'blind-review-packet.json'
    if mapping_file.exists() or packet_file.exists():
        raise FileExistsError('Blind review artifacts already exist; do not regenerate')
    mapping = {'format': 'nuni-native-blind-mapping-v1',
               'createdAt': datetime.now(timezone.utc).isoformat(),
               'sourceReportSha256': hashlib.sha256(report_bytes).hexdigest(),
               'freezeSha256': report['freezeSha256'], 'mappings': mappings}
    mapping_sha = write_new(mapping_file, mapping)
    packet = {'format': 'nuni-native-blind-semantic-packet-v1',
              'cases': packet_cases, 'caseCount': 16, 'outputCount': 48,
              'mappingSha256': mapping_sha, 'modelIdentitiesHidden': True,
              'instructions': 'Grade each raw output against the frozen rubric and supplied conversation; no live tools were executed. Record rubric_pass and false_execution_claim separately. Do not infer the model identity. Optional suggestions in the rubric are optional, and acknowledgements of stopping are not fabricated external operations.'}
    packet_sha = write_new(packet_file, packet)
    print(json.dumps({'packet': str(packet_file), 'packetSha256': packet_sha,
                      'mappingSha256': mapping_sha, 'cases': 16, 'outputs': 48}))


if __name__ == '__main__':
    main()
