import contextlib
import copy
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

SOURCE = Path(__file__).with_name('evaluate_phase.py')
spec = importlib.util.spec_from_file_location('native_phase_review', SOURCE)
phase = importlib.util.module_from_spec(spec)
spec.loader.exec_module(phase)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def row(case_id='review-1'):
    return {'id': case_id, 'family': 'review-orders', 'category': 'orders', 'role': 'student',
            'provenance': 'assistant-authored-synthetic',
            'messages': [{'role': 'user', 'content': '查這筆訂單'}],
            'tools': [{'type':'function','function':{'name':'get_food_order','parameters':{'type':'object'}}}],
            'expected': {'kind':'tool_calls','tool_calls':[{'name':'get_food_order','arguments':{'orderId':'GOLD_ONLY_SENTINEL'}}]}}


class TokenValue:
    def __init__(self, values): self.values = values
    def tolist(self): return list(self.values)


class Output:
    def __getitem__(self, key):
        assert key == (0, slice(10, None))
        return TokenValue([5, 6, 2])


class Tokenizer:
    pad_token_id = 0
    eos_token_id = 2
    def __init__(self): self.prompts = []
    def apply_chat_template(self, messages, **kwargs):
        self.prompts.append((copy.deepcopy(messages), copy.deepcopy(kwargs)))
        return json.dumps({'messages':messages, 'tools':kwargs['tools']})
    def __call__(self, text, **kwargs):
        assert 'GOLD_ONLY_SENTINEL' not in text
        return {'input_ids':types.SimpleNamespace(shape=(1,10))}
    def decode(self, tokens, **kwargs):
        return '<tool_call>{"name":"get_food_order","arguments":{"orderId":"GOLD_ONLY_SENTINEL"}}</tool_call>'


class Model:
    def __init__(self): self.config=types.SimpleNamespace(max_position_embeddings=2048)
    def eval(self): return self
    def generate(self, **kwargs): return Output()


class Harness:
    def __init__(self, root, rows=None, kind='acceptance'):
        root = Path(root)
        self.root = root
        self.tokenizer=Tokenizer()
        self.model=Model()
        self.rows = rows if rows is not None else [row(),row('review-2')]
        data = root/'cases.jsonl'
        data.write_text(''.join(json.dumps(r)+'\n' for r in self.rows))
        manifest=root/'manifest.json'
        if kind=='acceptance':
            value={'dataFile':data.name, 'sha256':digest(data), 'rows':len(self.rows),
                   'primaryCaseIds':[r['id'] for r in self.rows],
                   'protocol':{'maxNewTokens':192,'doSample':False,'thinking':False,
                               'toolComparison':'exact-name-and-canonical-arguments','noToolTextCorrectness':'unverified'}}
        else:
            value={'format':'nuni-development-tool-order-v1', 'developmentOnly':True,
                   'acceptanceEligible':False, 'dataDigest':'sha256:'+digest(data), 'rows':len(self.rows)}
        manifest.write_text(json.dumps(value))
        self.args=types.SimpleNamespace(model=root/'model',candidate_run=None,cases=data,manifest=manifest,
                                       manifest_sha=digest(manifest),output=root/'output',label='review',kind=kind,threads=1)
        self.args.model.mkdir()
        self.modules={
            'torch':types.SimpleNamespace(set_num_threads=lambda x:None,manual_seed=lambda x:None,bfloat16='bfloat16',inference_mode=contextlib.nullcontext),
            'transformers':types.SimpleNamespace(
                AutoTokenizer=types.SimpleNamespace(from_pretrained=lambda *a,**kw:self.tokenizer),
                AutoModelForCausalLM=types.SimpleNamespace(from_pretrained=lambda *a,**kw:self.model),
                GenerationConfig=types.SimpleNamespace(from_model_config=lambda config:types.SimpleNamespace())),
            'peft':types.SimpleNamespace(PeftModel=types.SimpleNamespace(from_pretrained=lambda *a,**kw:self.model)),
        }
        self.base={'repository':phase.REPOSITORY,'revision':phase.REVISION,'files':{}}
    def run(self, extra=None):
        with contextlib.ExitStack() as stack:
            stack.enter_context(patch.dict(sys.modules,self.modules))
            stack.enter_context(patch.object(phase.torch_distill,'identify_base',return_value=self.base))
            stack.enter_context(patch.object(phase,'sources',return_value=phase.IMPORTED_SOURCES))
            stack.enter_context(patch.object(phase.importlib.metadata,'version',return_value='review-fixture'))
            stack.enter_context(contextlib.redirect_stdout(io.StringIO()))
            if extra: extra(stack)
            return phase.run(self.args)


class PhaseReview(unittest.TestCase):
    def test_actual_shared_generator_receives_only_messages_and_tools(self):
        with tempfile.TemporaryDirectory() as root:
            h=Harness(root)
            h.run()
            self.assertEqual(len(h.tokenizer.prompts),2)
            for messages,options in h.tokenizer.prompts:
                self.assertNotIn('GOLD_ONLY_SENTINEL',json.dumps([messages,options]))
                self.assertEqual(set(options),{'tools','tokenize','add_generation_prompt','enable_thinking'})
            report=json.loads((h.args.output/'report.json').read_text())
            self.assertTrue(report['completed'])
            self.assertEqual(report['summary']['exactToolDecisions'],2)
            self.assertFalse(report['summary']['taskCompletionScored'])

    def test_first_case_is_durable_when_next_generation_raises(self):
        with tempfile.TemporaryDirectory() as root:
            h=Harness(root)
            original=phase.evaluate_torch.generate_phase
            calls=0
            def fail_second(*args,**kwargs):
                nonlocal calls
                calls+=1
                if calls==2: raise RuntimeError('interrupted-next-case')
                return original(*args,**kwargs)
            def extra(stack):stack.enter_context(patch.object(phase.evaluate_torch,'generate_phase',side_effect=fail_second))
            with self.assertRaisesRegex(RuntimeError,'interrupted-next-case'):h.run(extra)
            journal=[json.loads(x) for x in (h.args.output/'raw.jsonl').read_text().splitlines()]
            self.assertEqual([r['id'] for r in journal],['review-1'])
            self.assertFalse((h.args.output/'report.json').exists())
            self.assertTrue((h.args.output/'identity.json').exists())

    def test_changed_case_bytes_reject_completion_but_keep_raw(self):
        with tempfile.TemporaryDirectory() as root:
            h=Harness(root)
            original=phase.evaluate_torch.generate_phase
            def mutate(*args,**kwargs):
                result=original(*args,**kwargs)
                h.args.cases.write_text(h.args.cases.read_text()+'\n')
                return result
            def extra(stack):stack.enter_context(patch.object(phase.evaluate_torch,'generate_phase',side_effect=mutate))
            with self.assertRaisesRegex(ValueError,'changed during generation'):h.run(extra)
            self.assertEqual(len((h.args.output/'raw.jsonl').read_text().splitlines()),2)
            self.assertFalse((h.args.output/'report.json').exists())

    def test_manifest_hash_mismatch_rejected_before_output(self):
        with tempfile.TemporaryDirectory() as root:
            h=Harness(root)
            h.args.manifest.write_text(h.args.manifest.read_text()+'\n')
            with self.assertRaisesRegex(ValueError,'Input manifest'):h.run()
            self.assertFalse(h.args.output.exists())
            self.assertEqual(h.tokenizer.prompts,[])

    def test_source_drift_rejected_before_generation(self):
        with tempfile.TemporaryDirectory() as root:
            h=Harness(root)
            def extra(stack):stack.enter_context(patch.object(phase,'sources',return_value={'phase':'changed'}))
            with self.assertRaisesRegex(ValueError,'imported sources'):h.run(extra)
            self.assertEqual(h.tokenizer.prompts,[])

    def test_source_drift_rejected_after_generation(self):
        with tempfile.TemporaryDirectory() as root:
            h=Harness(root)
            def extra(stack):stack.enter_context(patch.object(phase,'sources',side_effect=[phase.IMPORTED_SOURCES,{'phase':'changed'}]))
            with self.assertRaisesRegex(ValueError,'changed during generation'):h.run(extra)
            self.assertFalse((h.args.output/'report.json').exists())

    def test_candidate_identity_changed_rejects_completion(self):
        with tempfile.TemporaryDirectory() as root:
            h=Harness(root)
            h.args.candidate_run=h.root/'candidate'
            h.args.candidate_run.mkdir()
            h.model.peft_config={'default':{}}
            h.model.active_adapters=['default']
            # Fresh-base checks must see no adapter until PeftModel wraps it.
            base_model=Model()
            h.modules['transformers'].AutoModelForCausalLM.from_pretrained=lambda *a,**kw:base_model
            def extra(stack):
                stack.enter_context(patch.object(phase.torch_distill,'verify_candidate',side_effect=[
                    {'manifest':{'base_model':h.base,'identity':'one'}}, {'manifest':{'base_model':h.base,'identity':'two'}}]))
            with self.assertRaisesRegex(ValueError,'Candidate changed'):h.run(extra)
            self.assertFalse((h.args.output/'report.json').exists())

    def test_base_with_existing_adapter_is_rejected(self):
        with tempfile.TemporaryDirectory() as root:
            h=Harness(root)
            h.model._hf_peft_config_loaded=True
            with self.assertRaisesRegex(ValueError,'Base already contains'):h.run()
            self.assertFalse((h.args.output/'raw.jsonl').exists())

    def test_existing_output_is_not_overwritten(self):
        with tempfile.TemporaryDirectory() as root:
            h=Harness(root)
            h.args.output.mkdir()
            keep=h.args.output/'original.txt';keep.write_text('keep')
            with self.assertRaises(FileExistsError):h.run()
            self.assertEqual(keep.read_text(),'keep')

    def test_acceptance_rejects_final_assistant_gold(self):
        with tempfile.TemporaryDirectory() as root:
            bad=row();bad['messages'].append({'role':'assistant','content':'GOLD_ONLY_SENTINEL'})
            h=Harness(root,[bad])
            with self.assertRaisesRegex(ValueError,'history must stop'):h.run()
            self.assertEqual(h.tokenizer.prompts,[])

    def test_probe_stops_before_assistant_gold(self):
        with tempfile.TemporaryDirectory() as root:
            bad=row();bad['messages'].append({'role':'assistant','content':'GOLD_ONLY_SENTINEL'})
            h=Harness(root,[bad],kind='order-probe')
            with self.assertRaisesRegex(ValueError,'history must stop|assistant decision'):phase.read_cases(h.args)

    def test_probe_rejects_zero_case_suite(self):
        with tempfile.TemporaryDirectory() as root:
            h=Harness(root,[],kind='order-probe')
            with self.assertRaises(ValueError):phase.read_cases(h.args)


if __name__=='__main__':unittest.main(verbosity=2)
