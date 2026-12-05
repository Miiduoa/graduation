"""Frozen-corpus regressions; standard library only, never opens heldout data."""
from collections import Counter, defaultdict
from datetime import date, timedelta
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import random
import re
import sys
import unittest

HERE = Path(os.environ.get('NUNI_V5_REVIEW_ROOT', str(Path(__file__).resolve().parent)))
spec = importlib.util.spec_from_file_location('reviewed_native_v5_builder', HERE/'build_data.py')
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)
DATA = HERE/'data'


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def canon(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


def histories(row):
    pending={}
    for message in row['messages'][:-1]:
        for call in message.get('tool_calls',[]):
            pending[call['id']]=call['function']
        if message['role']=='tool':
            source=pending[message['tool_call_id']]
            yield source['name'],source['arguments'],json.loads(message['content'])


class NativeV5DataContracts(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.manifest=json.loads((DATA/'manifest.json').read_text())
        cls.metadata=json.loads((DATA/'metadata.json').read_text())
        cls.rows={split:[json.loads(x) for x in (DATA/f'{split}.jsonl').read_text().splitlines()] for split in ('train','valid')}

    def test_sources_and_files_are_bound_by_manifest(self):
        self.assertEqual(self.manifest['builderSha256'],digest(HERE/'build_data.py'))
        self.assertEqual(self.manifest['schemaSha256'],digest(builder.ROOT/'backend/ai-server/training/native_read_tools.json'))
        self.assertFalse(self.manifest['heldoutRead'])
        for split,rows in self.rows.items():
            self.assertEqual(self.manifest['splits'][split]['sha256'],digest(DATA/f'{split}.jsonl'))
            self.assertEqual(self.manifest['splits'][split]['assistantDecisions'],len(rows))
            self.assertEqual(len(rows),len(self.metadata[split]))

    def test_real_native_normalizer_accepts_every_training_prefix(self):
        builder.read_frozen_inputs(DATA/'train.jsonl',DATA/'valid.jsonl',DATA/'manifest.json')
        for split,rows in self.rows.items():
            for index,row in enumerate(rows):
                with self.subTest(split=split,index=index):
                    self.assertEqual(builder.normalize_prefix(row),row)
                    self.assertEqual(row['messages'][-1]['role'],'assistant')
                    self.assertIn(row['messages'][-2]['role'],('user','tool'))
                    self.assertEqual(len({x['function']['name'] for x in row['tools']}),4)

    def test_family_partition_and_metadata_match(self):
        self.assertFalse(set(builder.TRAIN_FAMILIES)&set(builder.VALID_FAMILIES))
        for split,rows in self.rows.items():
            families=[m['family'] for m in self.metadata[split]]
            self.assertEqual(families,self.manifest['splits'][split]['prefixFamilies'])
            self.assertEqual(sorted(set(families)),self.manifest['splits'][split]['scenarioFamilies'])
            for row,meta in zip(rows,self.metadata[split],strict=True):
                calls=row['messages'][-1].get('tool_calls',[])
                tool=calls[0]['function']['name'] if calls else None
                self.assertEqual(tool,meta['targetTool'])
                names=[t['function']['name'] for t in row['tools']]
                self.assertEqual(names.index(tool) if tool else None,meta['goldPosition'])

    def test_no_exact_row_duplicates_or_cross_split_prompt_overlap(self):
        for split,rows in self.rows.items():
            self.assertEqual(len(rows),len({canon(row) for row in rows}),split)
        train={canon(row['messages'][:-1]) for row in self.rows['train']}
        valid={canon(row['messages'][:-1]) for row in self.rows['valid']}
        self.assertFalse(train&valid)

    def test_trainer_shuffle_covers_every_family_each_twenty_updates(self):
        rows=self.rows['train'];meta=self.metadata['train']
        order=list(range(len(rows)));random.Random(17).shuffle(order)
        self.assertEqual(len(order),240)
        self.assertEqual([meta[index]['plannedStep'] for index in order],list(range(1,241)))
        expected={f'nv5_train_{f}' for f in builder.TRAIN_FAMILIES}
        for start in range(0,240,20):
            self.assertEqual({meta[i]['family'] for i in order[start:start+20]},expected)
        for count,per_family in ((120,6),(240,12)):
            selected=order[:count]
            self.assertEqual(len(set(selected)),count)
            self.assertEqual(set(Counter(meta[i]['family'] for i in selected).values()),{per_family})
            self.assertEqual({meta[i]['targetTool'] for i in selected if meta[i]['targetTool']},set(builder.SCHEMAS))

    def test_per_tool_positions_are_balanced_in_full_epoch(self):
        for split in ('train','valid'):
            positions=defaultdict(Counter)
            for meta in self.metadata[split]:
                if meta['targetTool']:positions[meta['targetTool']][meta['goldPosition']]+=1
            for name,counts in positions.items():
                with self.subTest(split=split,tool=name):
                    values=[counts.get(i,0) for i in range(4)]
                    self.assertLessEqual(max(values)-min(values),1)

    def test_optional_argument_and_negative_decision_coverage(self):
        grouped=defaultdict(list)
        for row,meta in zip(self.rows['train'],self.metadata['train'],strict=True):
            grouped[meta['family']].append(row)
        due=[r['messages'][-1]['tool_calls'][0]['function']['arguments'] for r in grouped['nv5_train_coursework_optional_bounds']]
        self.assertEqual({frozenset(a) for a in due},{frozenset(),frozenset({'from'}),frozenset({'to'}),frozenset({'from','to'})})
        free=[r['messages'][-1]['tool_calls'][0]['function']['arguments'] for r in grouped['nv5_train_availability_optional_constraints']]
        self.assertEqual({frozenset(a) for a in free},{frozenset({'date'}),frozenset({'date','minMinutes'}),frozenset({'date','from','to'}),frozenset({'date','from','to','minMinutes'})})
        self.assertTrue({'stop','missing_information','capability_gap','authority_boundary','known_result'}<=set(self.manifest['splits']['train']['decisionCounts']))

    def test_cursors_preserve_observed_value_and_original_filters(self):
        for split,rows in self.rows.items():
            for index,row in enumerate(rows):
                calls=row['messages'][-1].get('tool_calls',[])
                for call in calls:
                    args=call['function']['arguments']
                    if 'cursor' not in args:continue
                    with self.subTest(split=split,index=index):
                        self.assertRegex(args['cursor'],r'^[A-Za-z0-9_-]{1,500}$')
                        matches=[(a,r) for n,a,r in histories(row) if n=='list_food_orders' and r.get('nextCursor')==args['cursor']]
                        self.assertEqual(len(matches),1)
                        original=matches[0][0]
                        self.assertEqual({k:v for k,v in args.items() if k!='cursor'},original)

    def test_observed_scope_and_resource_identifiers_support_targets(self):
        for split,rows in self.rows.items():
            for index,row in enumerate(rows):
                events=list(histories(row))
                for name,args,result in events:
                    if name=='get_today_context':
                        self.assertTrue(all(r.get('schoolId')==result['school'] for r in result['realms']))
                calls=row['messages'][-1].get('tool_calls',[])
                for call in calls:
                    name,args=call['function']['name'],call['function']['arguments']
                    with self.subTest(split=split,index=index,tool=name):
                        if 'tenantId' in builder.SCHEMAS[name]['function']['parameters']['properties']:
                            contexts=[r for n,a,r in events if n=='get_today_context']
                            if contexts and contexts[-1]['realms']==[]:
                                self.fail('Known empty realm cannot authorize a tenant-backed target')
                        if name=='get_food_order':
                            sources=[r for n,a,r in events if n=='list_food_orders' and a.get('tenantId')==args['tenantId']]
                            self.assertTrue(any(any(o['id']==args['orderId'] for o in r['orders']) for r in sources))
                        if name=='get_food_menu':
                            self.assertTrue(any((n=='get_food_locations' and any(l['id']==args['locationId'] and l['tenantId']==args['tenantId'] for l in r['locations'])) or (n=='list_food_orders' and a.get('tenantId')==args['tenantId'] and any(o.get('locationId')==args['locationId'] for o in r['orders'])) for n,a,r in events))

    def test_synthetic_results_use_runtime_projected_fields(self):
        allowed_task={'id','courseId','kind','title','dueAt','submitted','state','courseTitle'}
        allowed_calendar={'title','date','endDate','startTime','endTime','allDay'}
        for split,rows in self.rows.items():
            for index,row in enumerate(rows):
                for name,args,result in histories(row):
                    with self.subTest(split=split,index=index,tool=name):
                        if name=='get_calendar':
                            self.assertIn('events',result)
                            self.assertTrue(all(set(event)<=allowed_calendar for event in result['events']))
                        if name=='get_due_work':
                            for task in result.get('pending',[]):
                                self.assertTrue(set(task)<=allowed_task)
                                self.assertTrue({'id','courseId','title','dueAt','state','submitted'}<=set(task))
                                self.assertIsInstance(task['dueAt'],str)
                        if name=='get_transit':
                            self.assertNotIn('error',result)
                            for stop in result.get('stops',[]):
                                self.assertTrue({'id','city','name'}<=set(stop))
                                self.assertNotIn('stopId',stop)
                        if name=='list_food_orders':
                            if args.get('state'):
                                self.assertTrue(all(o.get('state')==args['state'] for o in result['orders']))
                            self.assertNotEqual(result.get('nextCursor','absent'),None)

    def test_due_work_observed_bounds_match_actual_defaults(self):
        for split,rows in self.rows.items():
            for index,row in enumerate(rows):
                now=re.search(r'目前時間是 (\d{4}-\d{2}-\d{2})T',row['messages'][0]['content'])
                self.assertIsNotNone(now)
                for name,args,result in histories(row):
                    if name!='get_due_work':continue
                    start=args.get('from',now.group(1))
                    end=args.get('to',(date.fromisoformat(start)+timedelta(days=6)).isoformat())
                    with self.subTest(split=split,index=index):
                        self.assertEqual((result['from'],result['to']),(start,end))


if __name__=='__main__':unittest.main(verbosity=2)
