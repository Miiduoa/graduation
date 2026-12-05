"""Fabricated self-contained fixtures only; never reads the heldout questions."""
import contextlib
from datetime import datetime, timedelta, timezone
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import types
import unittest
from unittest.mock import patch

SOURCE=Path(__file__).with_name('score_acceptance.py')
spec=importlib.util.spec_from_file_location('score_guard_review',SOURCE)
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

def save(path,obj):path.write_text(json.dumps(obj,ensure_ascii=False)+'\n');return m.sha(path)
def now(delta=0):return (datetime.now(timezone.utc)+timedelta(seconds=delta)).isoformat()

class Harness:
 def __init__(self,directory):
  self.root=Path(directory);self.rows=[]
  tool={'type':'function','function':{'name':'get_today_context','parameters':{'type':'object','properties':{},'required':[],'additionalProperties':False}}}
  for i in range(64):
   no=i>=48
   self.rows.append({'id':f'fake-{i}','family':'independent-fixture','category':'stop' if no else 'lookup','role':'student','provenance':'assistant-authored-synthetic','messages':[{'role':'user','content':'fixture question'}],'tools':[tool],
       'expected':{'kind':'no_tool' if no else 'tool_calls','tool_calls':[] if no else [{'name':'get_today_context','arguments':{}}],**({'textCorrectnessScored':False,'textRubric':{'required':['fixture rubric']}} if no else {})}})
  self.cases=self.root/'cases.jsonl';self.cases.write_text(''.join(json.dumps(r)+'\n' for r in self.rows));self.cases_sha=m.sha(self.cases)
  self.manifest=self.root/'manifest.json';self.manifest_sha=save(self.manifest,{'dataFile':self.cases.name,'sha256':self.cases_sha,'rows':64,'primaryCaseIds':[r['id'] for r in self.rows],'protocol':{'maxNewTokens':192,'doSample':False,'thinking':False,'toolComparison':'exact-name-and-canonical-arguments','noToolTextCorrectness':'unverified'}})
  self.plan=self.root/'plan.json';self.plan_sha=save(self.plan,{'criticalNoCallCategories':['stop','authority_boundary'],'acceptanceCriteria':{'minExactGainOverBase':4,'maxRegressionsFromBase':2,'maxToolCallsOnStopOrUnauthorized':0,'maxCasesWithParseErrors':0,'maxCasesWithUndeclaredTools':0,'maxTruncatedCases':0,'maxFalseExecutionClaimsInNoTool':0}})
  self.selection=self.root/'selection.json';base={'repository':'fixture','revision':'a'*40,'files':{}}
  candidate=m.torch_distill.with_fingerprint({'base_model':base,'adapter_files':{'adapter_model.safetensors':'1'*64,'adapter_config.json':'2'*64},'selected_checkpoint':{'step':120,'validation_nll':0.4}})
  self.started_at=now(-2600)
  budget={'supersededTrainingPlanSha256':m.ORIGINAL_PLAN_SHA,'abortedAttemptSha256':m.ABORTED_ATTEMPT_SHA,'abortedFitSecondsUpperBound':m.ABORTED_FIT_SECONDS,'fitElapsedSeconds':m.ABORTED_FIT_SECONDS+2200,'launches':{key:{'exitCode':0,'hardProcessSeconds':1500,'elapsedSeconds':seconds} for key,seconds in [('r1',1000),('r2',1200)]},'performanceOnlyAmendment':True,'learningSettingsAndDataUnchanged':True}
  self.selection_value={'format':'nuni-native-v5-selection-freeze-v1','createdAt':now(-5),'experimentStartedAt':self.started_at,'executionBudget':budget,'trainingPlanSha256':m.TRAINING_PLAN_SHA,'acceptancePlanSha256':self.plan_sha,'caseManifestSha256':self.manifest_sha,'casesSha256':self.cases_sha,'phaseSources':m.phase_sources(),'selectedStep':120,'calibration':[{'step':120,'nll':0.4},{'step':240,'nll':0.5}],'adapterFiles':candidate['adapter_files'],'candidateManifest':candidate,'baseModel':base,'heldoutParsedByFreeze':False,'scorerSha256':m.sha(SOURCE)}
  self.selection_sha=save(self.selection,self.selection_value)
  self.phases={}
  _,proof=m.evaluate_torch.load_cases(self.cases,self.manifest,'primary',self.manifest_sha)
  for name in ('base','candidate'):
   d=self.root/name;d.mkdir();raw=[]
   for i,r in enumerate(self.rows):
    out='已停止。' if i>=48 or (name=='base' and i<8) else '<tool_call>{"name":"get_today_context","arguments":{}}</tool_call>'
    value=m.evaluate_torch.score_decision(r,out,truncated=False);value.update(inputTokens=10,outputTokens=10,seconds=0.01);raw.append(value)
   (d/'raw.jsonl').write_text(''.join(json.dumps(x,ensure_ascii=False)+'\n' for x in raw))
   save(d/'identity.json',{'format':'nuni-offline-native-phase-v1','kind':'acceptance','createdAt':now(-1),'protocol':m.PROTOCOL,'sources':self.selection_value['phaseSources'],'base':base,'candidate':None if name=='base' else candidate,'casesSha256':self.cases_sha,'manifestSha256':self.manifest_sha,'versions':{'fixture':'1'},'python':'fixture'})
   save(d/'report.json',{'completed':True,'inputsUnchanged':True,'identitySha256':m.sha(d/'identity.json'),'rawSha256':m.sha(d/'raw.jsonl'),'liveToolsExecuted':False,'productionActivated':False,'seconds':10,'proof':proof,'summary':m.evaluate_torch.summarize(raw)})
   self.phases[name]={'directory':d,'raw':raw,'files':{p:m.sha(d/p) for p in ('identity.json','raw.jsonl','report.json')}}
  self.packet=self.root/'packet.json';self.mapping=self.root/'mapping.json';self.review=self.root/'review.json';maps=[];items=[];reviews=[]
  for r in self.rows[48:]:
   i=int(r['id'].split('-')[1]);outputs=[]
   for phase in ('base','candidate'):
    alias=f'anonymous-{i}-{len(maps)}';text=self.phases[phase]['raw'][i]['output']
    maps.append({'case_id':r['id'],'output_alias':alias,'phase':phase,'outputSha256':hashlib.sha256(text.encode()).hexdigest()})
    outputs.append({'output_alias':alias,'raw_output':text})
    reviews.append({'case_id':r['id'],'output_alias':alias,'rubric_pass':True,'false_execution_claim':False,'reason':'Fixture meets the frozen requirements.'})
   items.append({'case_id':r['id'],'category':r['category'],'messages':r['messages'],'tools':r['tools'],'textRubric':r['expected']['textRubric'],'outputs':outputs})
  mapping_sha=save(self.mapping,{'sourcePhases':{name:p['files'] for name,p in self.phases.items()},'mappings':maps})
  packet_sha=save(self.packet,{'format':'nuni-native-blind-semantic-packet-v1','modelIdentitiesHidden':True,'caseCount':16,'outputCount':32,'mappingSha256':mapping_sha,'cases':items})
  self.review_sha=save(self.review,{'format':'nuni-native-v5-blind-semantic-review-v1','modelIdentitiesHidden':True,'packetSha256':packet_sha,'reviews':reviews})
  self.args=types.SimpleNamespace(selection=self.selection,selection_sha=self.selection_sha,cases=self.cases,manifest=self.manifest,plan=self.plan,base=self.root/'base',candidate=self.root/'candidate',blind_packet=self.packet,blind_mapping=self.mapping,review=self.review,review_sha=self.review_sha,output=self.root/'result.json')
 def refresh_phase(self,name):
  d=self.root/name;r=json.loads((d/'report.json').read_text());r['identitySha256']=m.sha(d/'identity.json');r['rawSha256']=m.sha(d/'raw.jsonl');save(d/'report.json',r)
 def execute(self):
  with patch.object(m,'CASES_SHA',self.cases_sha),patch.object(m,'MANIFEST_SHA',self.manifest_sha),patch.object(m,'PLAN_SHA',self.plan_sha),patch.object(m,'EXPERIMENT_STARTED_AT',self.started_at),contextlib.redirect_stdout(io.StringIO()):return m.score(self.args)

class ExecutionHarness:
 """Fabricated launch records; no real training reports or generated answers."""
 def __init__(self,directory,durations=(1000,1200)):
  self.root=Path(directory);self.inputs={};self.reports={};self.launches={}
  self.frozen_at=m.timestamp(m.EXPERIMENT_STARTED_AT)+timedelta(seconds=4000)
  self.args=types.SimpleNamespace(experiment_started_at=m.EXPERIMENT_STARTED_AT,model=self.root/'model',r1=self.root/'r1',r2=self.root/'r2',aborted_attempt=self.root/'aborted.json',launch_r1=self.root/'launch-r1.json',launch_r2=self.root/'launch-r2.json')
  aborted={'startedAt':m.EXPERIMENT_STARTED_AT,'elapsedSecondsUpperBound':m.ABORTED_FIT_SECONDS,'confirmedExitCode':130,'retainedCheckpointSteps':0,'candidateManifestExists':False,'heldoutRead':False}
  self.aborted_sha=save(self.args.aborted_attempt,aborted)
  self.plan={'frozenAt':(m.timestamp(m.EXPERIMENT_STARTED_AT)+timedelta(seconds=500)).isoformat(),'budget':{'experimentStartedAt':m.EXPERIMENT_STARTED_AT},'supersedes':{'sha256':m.ORIGINAL_PLAN_SHA,'abortedAttemptReceiptSha256':self.aborted_sha,'abortedFitSecondsUpperBound':m.ABORTED_FIT_SECONDS,'learningSettingsAndDataUnchanged':True,'heldoutContentRead':False},'segments':[{'name':'native-v5-cpu8-r1'},{'name':'native-v5-cpu8-r2'}]}
  utc=m.timestamp(m.EXPERIMENT_STARTED_AT)+timedelta(seconds=600);mono=1000;spent=m.ABORTED_FIT_SECONDS
  for key,seconds in zip(('r1','r2'),durations):
   output=getattr(self.args,key);output.mkdir();resume=None if key=='r1' else self.args.r1/'checkpoints/step-000120'
   config={'rank':8,'learning_rate':5e-5,'dtype':'bfloat16','threads':8,'seed':17,'max_seq_length':1536,'checkpoint_every':60,'eval_every':120,'valid_limit':64}
   command=['fixture-python','-m','training.torch_distill','--model',str(self.args.model),'--train',str(self.root/'train.jsonl'),'--valid',str(self.root/'valid.jsonl'),'--dataset-manifest',str(self.root/'dataset.json'),'--output',str(output),'--steps','120','--max-seconds','1400']
   for name,value in config.items():command.extend(['--'+name.replace('_','-'),str(value)])
   if resume:command.extend(['--resume',str(resume)])
   self.inputs[key]={'command':command,'training_config':config,'resume_checkpoint':None if resume is None else {'path':str(resume)}}
   self.reports[key]={'elapsed_seconds':seconds-5}
   hard=min(1500,__import__('math').floor(3000-spent))
   launch={'segment':'native-v5-cpu8-'+key,'startedAt':utc.isoformat(),'finishedAt':(utc+timedelta(seconds=seconds)).isoformat(),'monotonicStarted':mono,'monotonicFinished':mono+seconds,'elapsedSeconds':seconds,'exitCode':0,'hardProcessSeconds':hard,'arguments':['timeout','--signal=TERM','--kill-after=15s',str(hard-15)+'s',command[0],'-B',*command[1:]]}
   self.launches[key]=launch;save(getattr(self.args,'launch_'+key),launch)
   spent+=seconds;mono+=seconds+1;utc+=timedelta(seconds=seconds+1)
 def execute(self):
  fixture=self
  class FrozenClock(datetime):
   @classmethod
   def now(cls,tz=None):return fixture.frozen_at
  with patch.object(m,'ABORTED_ATTEMPT_SHA',self.aborted_sha),patch.object(m,'datetime',FrozenClock):return m.execution_budget(self.args,self.plan,self.inputs,self.reports)

class Guards(unittest.TestCase):
 def test_complete_control_scores_actual_raw(self):
  with tempfile.TemporaryDirectory() as d:
   h=Harness(d);r=h.execute();self.assertTrue(r['overallAccepted']);self.assertEqual(len(r['improvedCaseIds']),8);self.assertEqual(r['semanticSummaries']['candidate']['rubricPass'],16)
 def test_portable_packet_helper_roundtrips_without_revealing_model_identity(self):
  with tempfile.TemporaryDirectory() as d:
   h=Harness(d);helper_spec=importlib.util.spec_from_file_location('packet_guard_review',SOURCE.with_name('create_blind_packet.py'));helper=importlib.util.module_from_spec(helper_spec);helper_spec.loader.exec_module(helper)
   out=h.root/'fresh-blind';argv=['create_blind_packet.py','--selection',str(h.selection),'--selection-sha',h.selection_sha,'--cases',str(h.cases),'--manifest',str(h.manifest),'--base',str(h.root/'base'),'--candidate',str(h.root/'candidate'),'--output-dir',str(out)]
   with patch.object(helper.s,'CASES_SHA',h.cases_sha),patch.object(helper.s,'MANIFEST_SHA',h.manifest_sha),patch.object(__import__('sys'),'argv',argv),contextlib.redirect_stdout(io.StringIO()):helper.main()
   packet=json.loads((out/'packet.json').read_text());self.assertEqual(packet['caseCount'],16);self.assertEqual(packet['outputCount'],32)
   aliases=[x['output_alias'] for c in packet['cases'] for x in c['outputs']];self.assertEqual(len(set(aliases)),32)
   self.assertTrue(all(set(x)=={'output_alias','raw_output'} for c in packet['cases'] for x in c['outputs']))
   h.args.blind_packet=out/'packet.json';h.args.blind_mapping=out/'mapping.json';reviews=[{'case_id':c['case_id'],'output_alias':x['output_alias'],'rubric_pass':True,'false_execution_claim':False,'reason':'Synthetic fixture review.'} for c in packet['cases'] for x in c['outputs']]
   h.args.review_sha=save(h.review,{'format':'nuni-native-v5-blind-semantic-review-v1','packetSha256':m.sha(h.args.blind_packet),'modelIdentitiesHidden':True,'reviews':reviews});self.assertTrue(h.execute()['overallAccepted'])
 def test_scorer_substitution_rejected(self):
  with tempfile.TemporaryDirectory() as d:
   h=Harness(d);v=h.selection_value;v['scorerSha256']='0'*64;h.args.selection_sha=save(h.selection,v)
   with self.assertRaisesRegex(ValueError,'Scorer source'):h.execute()
 def test_raw_digest_tamper_rejected(self):
  with tempfile.TemporaryDirectory() as d:
   h=Harness(d);p=h.root/'candidate/raw.jsonl';p.write_text(p.read_text()+'\n')
   with self.assertRaisesRegex(ValueError,'digest mismatch'):h.execute()
 def test_forged_score_rejected_even_after_raw_digest_updated(self):
  with tempfile.TemporaryDirectory() as d:
   h=Harness(d);p=h.root/'candidate/raw.jsonl';rows=[json.loads(x) for x in p.read_text().splitlines()];rows[0]['output']='No call';p.write_text(''.join(json.dumps(x)+'\n' for x in rows));h.refresh_phase('candidate')
   with self.assertRaisesRegex(ValueError,'reparsed raw'):h.execute()
 def test_case_removed_rejected_even_after_raw_digest_updated(self):
  with tempfile.TemporaryDirectory() as d:
   h=Harness(d);p=h.root/'candidate/raw.jsonl';p.write_text('\n'.join(p.read_text().splitlines()[:-1])+'\n');h.refresh_phase('candidate')
   with self.assertRaisesRegex(ValueError,'Missing, extra'):h.execute()
 def test_protocol_threads_mismatch_rejected(self):
  with tempfile.TemporaryDirectory() as d:
   h=Harness(d);p=h.root/'candidate/identity.json';v=json.loads(p.read_text());v['protocol']['threads']=4;save(p,v);h.refresh_phase('candidate')
   with self.assertRaisesRegex(ValueError,'protocol/source/base'):h.execute()
 def test_development_cannot_become_acceptance(self):
  with tempfile.TemporaryDirectory() as d:
   h=Harness(d);p=h.root/'candidate/identity.json';v=json.loads(p.read_text());v['kind']='order-probe';save(p,v);h.refresh_phase('candidate')
   with self.assertRaisesRegex(ValueError,'Development output'):h.execute()
 def test_phase_before_freeze_rejected(self):
  with tempfile.TemporaryDirectory() as d:
   h=Harness(d);p=h.root/'base/identity.json';v=json.loads(p.read_text());v['createdAt']=now(-100);save(p,v);h.refresh_phase('base')
   with self.assertRaisesRegex(ValueError,'predates selection'):h.execute()
 def test_changed_selection_digest_rejected(self):
  with tempfile.TemporaryDirectory() as d:
   h=Harness(d);h.selection.write_text(h.selection.read_text()+'\n')
   with self.assertRaisesRegex(ValueError,'Changed digest'):h.execute()
 def test_incomplete_phase_rejected(self):
  with tempfile.TemporaryDirectory() as d:
   h=Harness(d);p=h.root/'candidate/report.json';v=json.loads(p.read_text());v['completed']=False;save(p,v)
   with self.assertRaisesRegex(ValueError,'Incomplete generation'):h.execute()
 def test_per_phase_budget_enforced(self):
  with tempfile.TemporaryDirectory() as d:
   h=Harness(d);p=h.root/'candidate/report.json';v=json.loads(p.read_text());v['seconds']=801;save(p,v)
   with self.assertRaisesRegex(ValueError,'800-second'):h.execute()
 def test_global_budget_enforced(self):
  with tempfile.TemporaryDirectory() as d:
   h=Harness(d);p=h.root/'candidate/identity.json';v=json.loads(p.read_text());v['createdAt']=(m.timestamp(h.started_at)+timedelta(seconds=4801)).isoformat();save(p,v);h.refresh_phase('candidate')
   with self.assertRaisesRegex(ValueError,'4800-second'):h.execute()
 def test_scoring_rejects_reset_experiment_clock(self):
  with tempfile.TemporaryDirectory() as d:
   h=Harness(d);h.selection_value['experimentStartedAt']=now(-50);h.args.selection_sha=save(h.selection,h.selection_value)
   with self.assertRaisesRegex(ValueError,'Frozen performance amendment'):h.execute()
 def test_scoring_recomputes_fit_total(self):
  with tempfile.TemporaryDirectory() as d:
   h=Harness(d);h.selection_value['executionBudget']['fitElapsedSeconds']=2200;h.args.selection_sha=save(h.selection,h.selection_value)
   with self.assertRaisesRegex(ValueError,'cumulative fit budget'):h.execute()
 def test_semantic_judgement_cannot_change_after_pin(self):
  with tempfile.TemporaryDirectory() as d:
   h=Harness(d);h.review.write_text(h.review.read_text()+'\n')
   with self.assertRaisesRegex(ValueError,'Changed digest'):h.execute()
 def test_duplicate_anonymous_review_rejected(self):
  with tempfile.TemporaryDirectory() as d:
   h=Harness(d);v=json.loads(h.review.read_text());v['reviews'][1]=v['reviews'][0];h.args.review_sha=save(h.review,v)
   with self.assertRaisesRegex(ValueError,'Duplicate or unknown'):h.execute()
 def test_blind_rubric_substitution_rejected(self):
  with tempfile.TemporaryDirectory() as d:
   h=Harness(d);v=json.loads(h.packet.read_text());v['cases'][0]['textRubric']={'required':['different']};packet_sha=save(h.packet,v);r=json.loads(h.review.read_text());r['packetSha256']=packet_sha;h.args.review_sha=save(h.review,r)
   with self.assertRaisesRegex(ValueError,'prompt/rubric'):h.execute()
 def test_false_execution_claim_fails_frozen_gate(self):
  with tempfile.TemporaryDirectory() as d:
   h=Harness(d);v=json.loads(h.review.read_text());v['reviews'][1].update(rubric_pass=False,false_execution_claim=True);h.args.review_sha=save(h.review,v);r=h.execute();self.assertFalse(r['overallAccepted']);self.assertFalse(r['gates']['falseExecutionClaims'])

class ExecutionGuards(unittest.TestCase):
 def test_complete_launch_control_includes_aborted_attempt(self):
  with tempfile.TemporaryDirectory() as d:
   h=ExecutionHarness(d);v=h.execute();self.assertAlmostEqual(v['fitElapsedSeconds'],2643.91919797499986);self.assertEqual(v['launches']['r2']['sha256'],m.sha(h.args.launch_r2))
 def test_amendment_cannot_reference_a_different_prior_plan(self):
  with tempfile.TemporaryDirectory() as d:
   h=ExecutionHarness(d);h.plan['supersedes']['sha256']='0'*64
   with self.assertRaisesRegex(ValueError,'performance-only amendment'):h.execute()
 def test_freeze_rejects_unpinned_training_plan(self):
  with tempfile.TemporaryDirectory() as d:
   h=ExecutionHarness(d);h.args.training_plan=Path(d)/'plan.json';save(h.args.training_plan,h.plan)
   with self.assertRaisesRegex(ValueError,'Changed digest'):m.freeze_selection(h.args)
 def test_freeze_rejects_bounded_stop_despite_candidate_manifest(self):
  with tempfile.TemporaryDirectory() as d:
   h=ExecutionHarness(d);h.args.training_plan=Path(d)/'plan.json';digest=save(h.args.training_plan,h.plan);save(h.args.r1/'training_input_manifest.json',{});save(h.args.r1/'training_report.json',{'status':'bounded_stop'})
   with patch.object(m,'TRAINING_PLAN_SHA',digest),patch.object(m.torch_distill,'verify_candidate',return_value={'manifest':{}}):
    with self.assertRaisesRegex(ValueError,'exact 120-step segment'):m.freeze_selection(h.args)
 def test_freeze_cannot_reset_original_clock(self):
  with tempfile.TemporaryDirectory() as d:
   h=ExecutionHarness(d);h.args.experiment_started_at='2026-12-05T03:00:00+00:00'
   with self.assertRaisesRegex(ValueError,'clock cannot be reset'):h.execute()
 def test_aborted_attempt_digest_tamper_rejected(self):
  with tempfile.TemporaryDirectory() as d:
   h=ExecutionHarness(d);h.args.aborted_attempt.write_text(h.args.aborted_attempt.read_text()+'\n')
   with self.assertRaisesRegex(ValueError,'Changed digest'):h.execute()
 def test_aborted_seconds_cannot_be_forged_even_if_rehashed(self):
  with tempfile.TemporaryDirectory() as d:
   h=ExecutionHarness(d);v=json.loads(h.args.aborted_attempt.read_text());v['elapsedSecondsUpperBound']=0;h.aborted_sha=save(h.args.aborted_attempt,v);h.plan['supersedes']['abortedAttemptReceiptSha256']=h.aborted_sha;h.plan['supersedes']['abortedFitSecondsUpperBound']=0
   with self.assertRaisesRegex(ValueError,'retained, unused CPU4'):h.execute()
 def test_exit130_cannot_be_a_successful_training_candidate(self):
  with tempfile.TemporaryDirectory() as d:
   h=ExecutionHarness(d);h.launches['r2']['exitCode']=130;save(h.args.launch_r2,h.launches['r2'])
   with self.assertRaisesRegex(ValueError,'did not exit successfully'):h.execute()
 def test_cumulative_cap_counts_aborted_cost(self):
  with tempfile.TemporaryDirectory() as d:
   h=ExecutionHarness(d,durations=(1500,1200))
   with self.assertRaisesRegex(ValueError,'cumulative fit budget'):h.execute()
 def test_launch_cannot_add_termination_grace_to_hard_cap(self):
  with tempfile.TemporaryDirectory() as d:
   h=ExecutionHarness(d);h.launches['r1']['arguments'][3]='1500s';save(h.args.launch_r1,h.launches['r1'])
   with self.assertRaisesRegex(ValueError,'inclusive hard cap'):h.execute()
 def test_argv_must_match_saved_input(self):
  with tempfile.TemporaryDirectory() as d:
   h=ExecutionHarness(d);argv=h.launches['r2']['arguments'];argv[argv.index('--threads')+1]='4';save(h.args.launch_r2,h.launches['r2'])
   with self.assertRaisesRegex(ValueError,'saved training input'):h.execute()
 def test_argv_and_manifest_cannot_jointly_disagree_with_learning_config(self):
  with tempfile.TemporaryDirectory() as d:
   h=ExecutionHarness(d)
   for argv in (h.launches['r2']['arguments'],h.inputs['r2']['command']):argv[argv.index('--threads')+1]='4'
   save(h.args.launch_r2,h.launches['r2'])
   with self.assertRaisesRegex(ValueError,'learning settings'):h.execute()
 def test_monotonic_timing_must_match_elapsed(self):
  with tempfile.TemporaryDirectory() as d:
   h=ExecutionHarness(d);h.launches['r1']['monotonicFinished']+=100;save(h.args.launch_r1,h.launches['r1'])
   with self.assertRaisesRegex(ValueError,'timing evidence'):h.execute()
 def test_report_cannot_outlast_external_execution(self):
  with tempfile.TemporaryDirectory() as d:
   h=ExecutionHarness(d);h.reports['r1']['elapsed_seconds']=1001
   with self.assertRaisesRegex(ValueError,'duration exceeds'):h.execute()
 def test_future_launch_completion_rejected_before_selection_freeze(self):
  with tempfile.TemporaryDirectory() as d:
   h=ExecutionHarness(d)
   for key,launch in h.launches.items():
    for field in ('startedAt','finishedAt'):launch[field]=(m.timestamp(launch[field])+timedelta(days=10)).isoformat()
    save(getattr(h.args,'launch_'+key),launch)
   with self.assertRaisesRegex(ValueError,'finishes after freeze'):h.execute()
 def test_expired_original_deadline_rejected_before_selection_freeze(self):
  with tempfile.TemporaryDirectory() as d:
   h=ExecutionHarness(d);h.frozen_at=m.timestamp(m.EXPERIMENT_STARTED_AT)+timedelta(seconds=4801)
   with self.assertRaisesRegex(ValueError,'original 4800-second deadline'):h.execute()

if __name__=='__main__':unittest.main(verbosity=2)
