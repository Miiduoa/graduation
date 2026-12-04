"""Data invariants that matter before spending compute on this corpus."""
from copy import deepcopy
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('scale_corpus', HERE / 'generate.py')
corpus = importlib.util.module_from_spec(spec)
spec.loader.exec_module(corpus)


class CorpusContracts(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = HERE / 'data'
        cls.manifest = json.loads((cls.data / 'manifest.json').read_text())
        cls.rows = []
        for rel, proof in cls.manifest['shards'].items():
            payload = (cls.data / rel).read_bytes()
            if hashlib.sha256(payload).hexdigest() != proof['sha256']:
                raise AssertionError(f'Source manifest mismatch: {rel}')
            cls.rows.extend((proof['split'], json.loads(line)) for line in payload.decode().splitlines())

    def test_family_and_identity_separation(self):
        shard_paths = {p.relative_to(self.data).as_posix() for split in ('train', 'validation')
                       for p in (self.data / split).glob('*.jsonl')}
        self.assertEqual(shard_paths, set(self.manifest['shards']))
        by_split = {'train': set(), 'validation': set()}
        ids, requests = set(), {}
        for split, row in self.rows:
            self.assertNotIn(row['trajectory_id'], ids)
            ids.add(row['trajectory_id'])
            by_split[split].add(row['scenario_family'])
            question = corpus._request_key(next(m['content'] for m in row['messages'] if m['role'] == 'user'))
            self.assertEqual(requests.setdefault(question, row['scenario_family']), row['scenario_family'])
        self.assertFalse(by_split['train'] & by_split['validation'])
        self.assertEqual(len(ids), 2400)
        self.assertEqual(len(by_split['train']), 30)
        self.assertEqual(len(by_split['validation']), 8)

    def test_schema_distractors_and_profile_boundaries(self):
        for _, row in self.rows:
            corpus._normalize_trajectory(row, corpus.SCHEMAS)
            names = {tool['function']['name'] for tool in row['tools']}
            used = {c['function']['name'] for m in row['messages'] for c in m.get('tool_calls', [])}
            self.assertTrue(names - used, row['trajectory_id'])
            self.assertGreaterEqual(len(names), 2)
            self.assertLessEqual(len(names), 4)
            profile = row['messages'][0]['content'].split('任務情境')[1].split('不是')[0]
            if profile != 'student':
                self.assertTrue(names <= set(corpus.COMMON), row['trajectory_id'])

    def test_dependent_ids_are_observed_in_current_user_turn(self):
        for _, row in self.rows:
            orders, locations, stops = set(), set(), set()
            calls = {}
            for message in row['messages']:
                if message['role'] == 'user':
                    orders.clear(); locations.clear(); stops.clear()
                elif message['role'] == 'assistant':
                    for call in message.get('tool_calls', []):
                        name, args = call['function']['name'], call['function']['arguments']
                        if name == 'get_food_order':
                            self.assertIn((args['tenantId'], args['orderId']), orders, row['trajectory_id'])
                        if name == 'get_food_menu':
                            self.assertIn((args['tenantId'], args['locationId']), locations, row['trajectory_id'])
                        if name == 'get_transit' and args['action'] == 'arrivals':
                            self.assertIn((args['city'], args['stopId']), stops, row['trajectory_id'])
                        calls[call['id']] = (name, args)
                elif message['role'] == 'tool':
                    name, args = calls[message['tool_call_id']]
                    result = json.loads(message['content'])
                    if name == 'list_food_orders':
                        orders.update((args['tenantId'], item['id']) for item in result.get('orders', []))
                        locations.update((args['tenantId'], item['locationId']) for item in result.get('orders', []))
                    if name == 'get_food_order' and 'locationId' in result:
                        locations.add((args['tenantId'], result['locationId']))
                    if name == 'get_food_locations':
                        locations.update((item['tenantId'], item['id']) for item in result.get('locations', []))
                    if name == 'get_transit':
                        stops.update((item['city'], item['id']) for item in result.get('stops', []))

    def test_prefix_export_does_not_resplit_or_read_evaluation(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory)
            summary = corpus.export_prefixes(self.data, target)
            proof = json.loads((target / 'manifest.json').read_text())
            self.assertEqual(proof['format'], 'nuni-native-distillation-v1')
            self.assertFalse(proof['heldoutRead'])
            self.assertEqual(set(proof['splits']['train']['scenarioFamilies']), set(self.manifest['trainFamilies']))
            self.assertEqual(set(proof['splits']['valid']['scenarioFamilies']), set(self.manifest['validationFamilies']))
            for split in ('train', 'valid'):
                payload = (target / f'{split}.jsonl').read_bytes()
                self.assertEqual(hashlib.sha256(payload).hexdigest(), summary[split]['sha256'])
                records = [json.loads(line) for line in payload.decode().splitlines()]
                self.assertEqual(len(records), summary[split]['assistantDecisions'])
                self.assertEqual(len(records), len(summary[split]['prefixFamilies']))
                self.assertEqual(len(records), len(summary[split]['prefixTrajectoryIds']))
                self.assertTrue(all(row['messages'][-1]['role'] == 'assistant' for row in records))

    def test_changed_source_shard_is_rejected_before_export(self):
        with tempfile.TemporaryDirectory() as directory:
            data = Path(directory) / 'data'
            data.mkdir()
            proof = deepcopy(self.manifest)
            first, entry = next(iter(proof['shards'].items()))
            proof['shards'] = {first: entry}
            (data / 'manifest.json').write_text(json.dumps(proof))
            path = data / first
            path.parent.mkdir(parents=True)
            path.write_bytes(b'changed\n')
            with self.assertRaisesRegex(ValueError, 'Frozen source shard changed'):
                corpus.export_prefixes(data, Path(directory) / 'out')


if __name__ == '__main__':
    unittest.main()
