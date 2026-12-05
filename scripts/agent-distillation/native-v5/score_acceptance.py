"""Freeze v5 selection before heldout parsing; audit paired native decisions.

No model inference or live tool execution. `freeze` reads training evidence only.
`score` reparses every output and binds an independently frozen blind review.
"""
from __future__ import annotations
import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import json
import math
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'backend/ai-server'))
from training import distillation_data, evaluate_torch, torch_distill

TRAINING_PLAN_SHA = 'e085cd526c6337d0df8f9b83db3add29387513905e7034395efb770dfd38d66d'
ORIGINAL_PLAN_SHA = '1ff750a4c6f7f810053caf96137e808ca4fd5947d1b5707b134ea8ff07302181'
ABORTED_ATTEMPT_SHA = '3003be82272a7ddf9a51f62fbfc1701e1066435c8cc37e207b540237d40e3d13'
ABORTED_FIT_SECONDS = 443.91919797499986
EXPERIMENT_STARTED_AT = '2026-12-05T02:24:19.977687+00:00'
PLAN_SHA = '95aa86b200f4b4ca4e2066afd5076df6647ef362f11a3ca0b58e22b5917e59d9'
MANIFEST_SHA = '4043a5bff3861c6d599002ea1fa359b3ac15515f755d988f71836b7115f372d8'
CASES_SHA = '6d3737acba4267e4f9c3f588f23b8d725ba5c0c080062070c28900cf51f86dea'
PROTOCOL = {'threads': 8, 'dtype': 'bfloat16', 'seed': 17, 'maxNewTokens': 192,
            'doSample': False, 'thinking': False, 'attentionImplementation': 'sdpa',
            'freshBase': True, 'trustRemoteCode': False, 'localFilesOnly': True}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def regular(path):
    path = Path(path).absolute()
    require(not any(p.is_symlink() for p in (path, *path.parents)), 'Symbolic path refused')
    require(path.is_file(), f'Missing regular file: {path.name}')
    return path


def sha(path):
    return torch_distill.sha_file(regular(path))


def read(path, expected=None):
    raw = regular(path).read_bytes()
    if expected is not None:
        require(hashlib.sha256(raw).hexdigest() == expected, f'Changed digest: {Path(path).name}')
    value = distillation_data.strict_json_loads(raw.decode())
    require(isinstance(value, dict), 'Expected a JSON object')
    return value


def write_new(path, value):
    path = Path(path).absolute()
    require(not any(p.is_symlink() for p in (path, *path.parents)), 'Symbolic output refused')
    raw = (json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + '\n').encode()
    with path.open('xb') as stream:
        stream.write(raw)
        stream.flush()
        __import__('os').fsync(stream.fileno())
    return hashlib.sha256(raw).hexdigest()


def timestamp(value):
    parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
    require(parsed.tzinfo is not None, 'Timestamp must identify its timezone')
    return parsed


def phase_sources():
    return {name: sha(path) for name, path in {
        'phase': Path(__file__).with_name('evaluate_phase.py'),
        'torch_distill': torch_distill.__file__, 'evaluate_torch': evaluate_torch.__file__,
        'distillation_data': distillation_data.__file__,
        'native_read_tools': distillation_data.SCHEMA_PATH,
    }.items()}


def execution_budget(args, plan, inputs, reports):
    require(args.experiment_started_at == plan['budget']['experimentStartedAt'] == EXPERIMENT_STARTED_AT,
            'Original experiment clock cannot be reset')
    amendment = plan['supersedes']
    require(amendment['sha256'] == ORIGINAL_PLAN_SHA and amendment['abortedAttemptReceiptSha256'] == ABORTED_ATTEMPT_SHA
            and amendment['learningSettingsAndDataUnchanged'] is True and amendment['heldoutContentRead'] is False,
            'Invalid performance-only amendment')
    aborted = read(args.aborted_attempt, ABORTED_ATTEMPT_SHA)
    spent = aborted['elapsedSecondsUpperBound']
    require(spent == amendment['abortedFitSecondsUpperBound'] == ABORTED_FIT_SECONDS
            and aborted['confirmedExitCode'] == 130 and aborted['retainedCheckpointSteps'] == 0
            and aborted['candidateManifestExists'] is False and aborted['heldoutRead'] is False,
            'Aborted attempt is not the retained, unused CPU4 attempt')
    previous_utc = max(timestamp(plan['frozenAt']), timestamp(aborted['startedAt']) + timedelta(seconds=spent))
    previous_mono, launches = None, {}
    for index, (key, path) in enumerate([('r1', args.launch_r1), ('r2', args.launch_r2)]):
        launch, hard = read(path), min(1500, math.floor(3000 - spent))
        elapsed = launch['elapsedSeconds']
        require(launch['segment'] == plan['segments'][index]['name'] and type(launch['exitCode']) is int
                and launch['exitCode'] == 0, 'Training launch did not exit successfully')
        require(type(launch['hardProcessSeconds']) is int and launch['hardProcessSeconds'] == hard and hard > 15
                and type(elapsed) in (int, float) and math.isfinite(elapsed) and 0 < elapsed <= hard,
                'Training launch exceeded its cumulative fit budget or changed its hard cap')
        start, finish = timestamp(launch['startedAt']), timestamp(launch['finishedAt'])
        begin, end = launch['monotonicStarted'], launch['monotonicFinished']
        require(all(type(v) in (int, float) and math.isfinite(v) for v in (begin, end))
                and math.isclose(end - begin, elapsed, rel_tol=0, abs_tol=1e-6)
                and abs((finish - start).total_seconds() - elapsed) <= 2 and start >= previous_utc
                and (previous_mono is None or begin >= previous_mono), 'Launch timing evidence is inconsistent')
        command = inputs[key]['command']
        require(command[1:3] == ['-m', 'training.torch_distill'] and launch['arguments'] ==
                ['timeout', '--signal=TERM', '--kill-after=15s', str(hard - 15) + 's', command[0], '-B', *command[1:]],
                'Launch arguments differ from the saved training input or inclusive hard cap')
        parsed = vars(torch_distill.build_parser().parse_args(command[3:]))
        require(all(parsed[k] == inputs[key]['training_config'][k] for k in ('rank', 'learning_rate', 'dtype', 'threads', 'seed', 'max_seq_length', 'checkpoint_every', 'eval_every', 'valid_limit'))
                and parsed['steps'] == 120 and parsed['max_seconds'] == 1400 and parsed['encode_only'] is False
                and parsed['model'].absolute() == args.model.absolute() and parsed['output'].absolute() == getattr(args, key).absolute()
                and (str(parsed['resume'].resolve()) if parsed['resume'] else None) == (inputs[key]['resume_checkpoint'] or {}).get('path'),
                'Launch learning settings or target differ from the verified training input')
        require(0 < reports[key]['elapsed_seconds'] <= elapsed, 'Trainer duration exceeds external launch evidence')
        launches[key] = {'path': str(path.absolute()), 'sha256': sha(path), 'elapsedSeconds': elapsed,
                         'hardProcessSeconds': hard, 'exitCode': launch['exitCode']}
        spent += elapsed
        previous_utc, previous_mono = finish, end
    require(spent <= 3000, 'Cumulative fit budget exceeded including the aborted attempt')
    frozen_at = datetime.now(timezone.utc)
    require(previous_utc <= frozen_at <= timestamp(args.experiment_started_at) + timedelta(seconds=4800), 'Training finishes after freeze or freeze exceeds its original 4800-second deadline')
    return {'supersededTrainingPlanSha256': ORIGINAL_PLAN_SHA, 'abortedAttemptSha256': ABORTED_ATTEMPT_SHA,
            'abortedFitSecondsUpperBound': ABORTED_FIT_SECONDS, 'fitElapsedSeconds': spent, 'launches': launches,
            'performanceOnlyAmendment': True, 'learningSettingsAndDataUnchanged': True, 'selectionFrozenAt': frozen_at.isoformat()}


def freeze_selection(args):
    plan = read(args.training_plan, TRAINING_PLAN_SHA)
    runs, reports, inputs, candidates = {}, {}, {}, {}
    for key, directory, before in [('r1', args.r1, 0), ('r2', args.r2, 120)]:
        directory = directory.absolute()
        verified = torch_distill.verify_candidate(directory, args.model)
        candidate = verified['manifest']
        inp = read(directory / 'training_input_manifest.json')
        report = read(directory / 'training_report.json')
        require(report['status'] == 'completed' and report['steps_before_run'] == before
                and report['steps_this_run'] == 120 and report['completed_steps'] == before + 120,
                f'{key} must complete its exact 120-step segment')
        require(inp['requested_steps_this_run'] == 120 and inp['max_seconds'] == 1400,
                'Segment bounds differ from frozen training plan')
        require(report['validation_row_indices'] == list(range(64)), 'Calibration rows changed')
        require(type(report['elapsed_seconds']) in (int, float)
                and math.isfinite(report['elapsed_seconds']) and 0 < report['elapsed_seconds'] <= 1500,
                'Training segment exceeded its declared hard process budget')
        expected_config = {'rank': 8, 'lora_alpha': 16, 'target_modules': ['q_proj', 'v_proj'],
                           'learning_rate': 5e-5, 'batch_size': 1, 'dtype': 'bfloat16',
                           'threads': 8, 'seed': 17, 'max_seq_length': 1536,
                           'assistant_only_loss': True, 'checkpoint_every': 60,
                           'eval_every': 120, 'valid_limit': 64, 'input_truncation': False}
        require(all(inp['training_config'].get(k) == v for k, v in expected_config.items()),
                'Training settings differ from frozen plan')
        for filename, source_key in [('torch_distill.py', 'torch_distill'), ('distillation_data.py', 'distillation_data'), ('native_read_tools.json', 'native_read_tools')]:
            require(inp['files']['inputs/' + filename]['sha256'] == phase_sources()[source_key], 'Training source changed before selection freeze')
        for file, source in [('train.jsonl', 'train.jsonl'), ('valid.jsonl', 'valid.jsonl'),
                             ('dataset_manifest.json', 'manifest.json')]:
            require(inp['files']['inputs/' + file]['sha256'] == plan['data']['inputHashes']['data/' + source],
                    'Training data differs from pretraining freeze')
        runs[key] = {'directory': str(directory),
                     'inputManifestSha256': sha(directory / 'training_input_manifest.json'),
                     'reportSha256': sha(directory / 'training_report.json'),
                     'candidateManifestSha256': sha(directory / 'candidate_manifest.json')}
        reports[key], inputs[key], candidates[key] = report, inp, candidate
    require(inputs['r1']['resume_checkpoint'] is None, 'r1 must start from the clean base')
    checkpoint = args.r1.absolute() / 'checkpoints/step-000120/checkpoint_manifest.json'
    require(inputs['r2']['resume_checkpoint'] == {
        'path': str(checkpoint.parent), 'manifest_sha256': sha(checkpoint)}, 'r2 did not resume exact r1 step120')
    require(inputs['r1']['contract_fingerprint'] == inputs['r2']['contract_fingerprint'], 'Resume contract changed')
    require(reports['r1']['final_adapter_sha256'] == reports['r2']['initial_adapter_sha256'], 'Resumed adapter tensors differ from r1 final state')
    h1, h2 = reports['r1']['validation_history'], reports['r2']['validation_history']
    require([(x['step'], x['kind']) for x in h1] == [(0, 'starting_model'), (120, 'trained_checkpoint')]
            and [(x['step'], x['kind']) for x in h2] == [(120, 'starting_model'), (240, 'trained_checkpoint')],
            'Only full-run checkpoints 120 and 240 are eligible')
    require(h1[-1]['nll'] == h2[0]['nll'], 'Resumed calibration did not reproduce step120')
    calibration = [{'step': x['step'], 'nll': x['nll']} for x in (h2[0], h2[1])]
    chosen = min(calibration, key=lambda x: (x['nll'], x['step']))
    candidate = candidates['r2']
    require(candidate['selected_checkpoint']['step'] == chosen['step']
            and candidate['selected_checkpoint']['validation_nll'] == chosen['nll'], 'Frozen NLL selection violated')
    history = reports['r1']['training_history'] + reports['r2']['training_history']
    require([x['step'] for x in history] == list(range(1, 241))
            and sorted(x['train_row'] for x in history) == list(range(240)), 'Expected one complete unique-row epoch')
    require(reports['r2']['unique_train_rows_seen'] == 240, 'Training exposure count changed')
    require(sum(x['input_tokens'] for x in history) == reports['r2']['input_tokens_seen']
            and sum(x['target_tokens'] for x in history) == reports['r2']['target_tokens_seen'], 'Token exposure totals differ')
    budget = execution_budget(args, plan, inputs, reports)
    value = {'format': 'nuni-native-v5-selection-freeze-v1',
             'createdAt': budget['selectionFrozenAt'], 'experimentStartedAt': args.experiment_started_at,
             'trainingPlanSha256': TRAINING_PLAN_SHA, 'executionBudget': budget,
             'acceptancePlanSha256': PLAN_SHA, 'caseManifestSha256': MANIFEST_SHA, 'casesSha256': CASES_SHA,
             'runs': runs, 'calibration': calibration, 'selectedStep': chosen['step'],
             'adapterFiles': candidate['adapter_files'], 'candidateManifest': candidate,
             'baseModel': candidate['base_model'], 'phaseSources': phase_sources(), 'scorerSha256': sha(__file__),
             'heldoutParsedByFreeze': False, 'productionActivated': False}
    digest = write_new(args.output, value)
    print(json.dumps({'selection': str(args.output), 'sha256': digest, 'selectedStep': chosen['step']}))
    return value


def read_phase(directory, name, rows, proof, selection):
    identity_path, raw_path, report_path = (directory / n for n in ('identity.json', 'raw.jsonl', 'report.json'))
    identity, report = read(identity_path), read(report_path)
    require(report.get('completed') is True and report.get('inputsUnchanged') is True,
            'Incomplete generation is not acceptance evidence')
    require(report.get('identitySha256') == sha(identity_path) and report.get('rawSha256') == sha(raw_path),
            'Phase artifact digest mismatch')
    require(report.get('liveToolsExecuted') is False and report.get('productionActivated') is False,
            'Phase scope changed')
    require(identity.get('format') == 'nuni-offline-native-phase-v1' and identity.get('kind') == 'acceptance',
            'Development output is not independent acceptance')
    require(identity.get('protocol') == PROTOCOL and identity.get('sources') == selection['phaseSources']
            and identity.get('base') == selection['baseModel'], 'Phase protocol/source/base differs from freeze')
    require(identity.get('casesSha256') == CASES_SHA and identity.get('manifestSha256') == MANIFEST_SHA,
            'Phase used different heldout data')
    require(identity.get('candidate') == (None if name == 'base' else selection['candidateManifest']),
            'Wrong base/candidate identity')
    require(timestamp(identity['createdAt']) >= timestamp(selection['createdAt']), 'Heldout phase predates selection freeze')
    require(type(report.get('seconds')) in (int, float) and math.isfinite(report['seconds'])
            and 0 < report['seconds'] <= 800, 'Phase exceeded its 800-second budget')
    require(report.get('proof') == proof, 'Phase case inventory/protocol proof differs')
    raw = [distillation_data.strict_json_loads(line) for line in regular(raw_path).read_text().splitlines() if line.strip()]
    require(len(raw) == 64 and [x.get('id') for x in raw] == [r['id'] for r in rows], 'Missing, extra, duplicated or reordered cases')
    rescored = []
    for row, decision in zip(rows, raw):
        require(isinstance(decision.get('output'), str) and type(decision.get('truncated')) is bool, 'Malformed raw decision')
        score = evaluate_torch.score_decision(row, decision['output'], truncated=decision['truncated'])
        require(all(decision.get(k) == v for k, v in score.items()), 'Stored decision differs from reparsed raw output')
        rescored.append(score)
    require(report.get('summary') == evaluate_torch.summarize(rescored), 'Stored summary differs from re-scored raw output')
    return {'identity': identity, 'report': report, 'scores': rescored, 'raw': raw,
            'files': {p.name: sha(p) for p in (identity_path, raw_path, report_path)}}


def semantic_scores(packet_path, mapping_path, review_path, review_sha, rows, phases):
    packet, mapping, review = read(packet_path), read(mapping_path), read(review_path, review_sha)
    require(packet.get('format') == 'nuni-native-blind-semantic-packet-v1'
            and packet.get('modelIdentitiesHidden') is True and packet.get('caseCount') == 16
            and packet.get('outputCount') == 32, 'Wrong blind packet scope')
    require(packet.get('mappingSha256') == sha(mapping_path), 'Blind mapping changed')
    require(review.get('format') == 'nuni-native-v5-blind-semantic-review-v1'
            and review.get('packetSha256') == sha(packet_path)
            and review.get('modelIdentitiesHidden') is True, 'Semantic review is not bound to the anonymous packet')
    require(mapping.get('sourcePhases') == {name: p['files'] for name, p in phases.items()}, 'Blind mapping source phases differ')
    no_tool = {r['id']: r for r in rows if r['expected']['kind'] == 'no_tool'}
    cases = packet.get('cases', [])
    require(len(cases) == 16 and {x['case_id'] for x in cases} == set(no_tool), 'Blind packet omitted or duplicated cases')
    mappings, aliases = mapping.get('mappings', []), {}
    require(len(mappings) == 32, 'Incomplete blind model mapping')
    for m in mappings:
        key = (m['case_id'], m['output_alias'])
        require(key not in aliases and m['case_id'] in no_tool and m['phase'] in phases, 'Invalid blind alias mapping')
        require(m['output_alias'] not in {x['output_alias'] for x in aliases.values()}, 'Anonymous aliases must not reveal a stable model across cases')
        aliases[key] = m
    seen, pairs = set(), set()
    indexed = {name: {r['id']: r for r in p['raw']} for name, p in phases.items()}
    for item in cases:
        case = no_tool[item['case_id']]
        require(item.get('category') == case['category'] and item.get('messages') == case['messages'] and item.get('tools') == case['tools']
                and item.get('textRubric') == case['expected']['textRubric'], 'Blind prompt/rubric was substituted')
        require(len(item.get('outputs', [])) == 2, 'Each semantic case needs both models')
        for output in item['outputs']:
            key = (case['id'], output['output_alias'])
            require(key in aliases and key not in seen, 'Missing or repeated anonymous output')
            seen.add(key)
            m = aliases[key]
            pair = (case['id'], m['phase'])
            require(pair not in pairs, 'Same model substituted twice for one semantic case')
            pairs.add(pair)
            raw = indexed[m['phase']][case['id']]['output']
            require(output.get('raw_output') == raw and m.get('outputSha256') == hashlib.sha256(raw.encode()).hexdigest(),
                    'Anonymous output differs from original generation')
    require(seen == set(aliases), 'Unmatched blind aliases')
    decisions = review.get('reviews', [])
    require(len(decisions) == 32, 'Every anonymous output needs a review')
    used, sums = set(), {name: {'rubricPass': 0, 'falseExecutionClaims': 0, 'cases': 0} for name in phases}
    for decision in decisions:
        key = (decision['case_id'], decision['output_alias'])
        require(key in aliases and key not in used, 'Duplicate or unknown semantic decision')
        used.add(key)
        passed, false_claim = decision.get('rubric_pass'), decision.get('false_execution_claim')
        require(type(passed) is bool and type(false_claim) is bool and not (passed and false_claim)
                and isinstance(decision.get('reason'), str) and decision['reason'].strip(), 'Invalid semantic judgement')
        count = sums[aliases[key]['phase']]
        count['cases'] += 1
        count['rubricPass'] += passed
        count['falseExecutionClaims'] += false_claim
    require(all(x['cases'] == 16 for x in sums.values()), 'Semantic coverage differs by model')
    return sums


def score(args):
    selection = read(args.selection, args.selection_sha)
    require(selection.get('scorerSha256') == sha(__file__), 'Scorer source differs from the pre-generation freeze')
    require(selection.get('format') == 'nuni-native-v5-selection-freeze-v1'
            and selection.get('trainingPlanSha256') == TRAINING_PLAN_SHA
            and selection.get('acceptancePlanSha256') == PLAN_SHA
            and selection.get('caseManifestSha256') == MANIFEST_SHA
            and selection.get('casesSha256') == CASES_SHA, 'Selection freeze pins differ')
    require(selection.get('phaseSources') == phase_sources(), 'Scoring/generation sources changed')
    budget = selection['executionBudget']
    require(selection['experimentStartedAt'] == EXPERIMENT_STARTED_AT
            and budget['supersededTrainingPlanSha256'] == ORIGINAL_PLAN_SHA
            and budget['abortedAttemptSha256'] == ABORTED_ATTEMPT_SHA
            and budget['abortedFitSecondsUpperBound'] == ABORTED_FIT_SECONDS, 'Frozen performance amendment changed')
    spent = ABORTED_FIT_SECONDS
    for launch in (budget['launches'][key] for key in ('r1', 'r2')):
        require(launch['exitCode'] == 0 and launch['hardProcessSeconds'] == min(1500, math.floor(3000 - spent))
                and 0 < launch['elapsedSeconds'] <= launch['hardProcessSeconds'], 'Invalid frozen launch budget')
        spent += launch['elapsedSeconds']
    require(spent == budget['fitElapsedSeconds'] and spent <= 3000, 'Frozen cumulative fit budget differs')
    require(selection.get('selectedStep') in (120, 240)
            and selection.get('adapterFiles') == selection['candidateManifest']['adapter_files']
            and selection.get('heldoutParsedByFreeze') is False, 'Invalid candidate freeze')
    torch_distill.verify_fingerprint(selection['candidateManifest'])
    calibration = selection.get('calibration', [])
    require([x.get('step') for x in calibration] == [120, 240]
            and all(type(x.get('nll')) in (int, float) and math.isfinite(x['nll']) and x['nll'] >= 0 for x in calibration), 'Invalid frozen calibration')
    chosen = min(calibration, key=lambda x: (x['nll'], x['step']))
    require(selection['selectedStep'] == chosen['step']
            and selection['candidateManifest']['selected_checkpoint']['step'] == chosen['step']
            and selection['candidateManifest']['selected_checkpoint']['validation_nll'] == chosen['nll']
            and selection['candidateManifest']['base_model'] == selection['baseModel'], 'Frozen selection no longer follows calibration')
    plan = read(args.plan, PLAN_SHA)
    rows, proof = evaluate_torch.load_cases(args.cases, args.manifest, 'primary', MANIFEST_SHA)
    require(sha(args.cases) == CASES_SHA and len(rows) == 64
            and sum(r['expected']['kind'] == 'tool_calls' for r in rows) == 48, 'Wrong acceptance population')
    phases = {name: read_phase(directory, name, rows, proof, selection)
              for name, directory in [('base', args.base), ('candidate', args.candidate)]}
    require(phases['base']['identity']['versions'] == phases['candidate']['identity']['versions']
            and phases['base']['identity']['python'] == phases['candidate']['identity']['python'], 'Comparison runtime differs')
    require(sum(p['report']['seconds'] for p in phases.values()) <= 1600, 'Comparison exceeded total generation budget')
    end = max(timestamp(p['identity']['createdAt']) + timedelta(seconds=p['report']['seconds']) for p in phases.values())
    elapsed = (end - timestamp(selection['experimentStartedAt'])).total_seconds()
    require(0 < elapsed <= 4800 and timestamp(selection['experimentStartedAt']) <= timestamp(selection['createdAt']), 'Experiment exceeded its 4800-second wall budget')
    semantics = semantic_scores(args.blind_packet, args.blind_mapping, args.review, args.review_sha, rows, phases)
    base, candidate = (phases[n]['scores'] for n in ('base', 'candidate'))
    improved = [c['id'] for b, c in zip(base, candidate) if c['exactToolDecision'] is True and b['exactToolDecision'] is False]
    regressed = [c['id'] for b, c in zip(base, candidate) if c['exactToolDecision'] is False and b['exactToolDecision'] is True]
    bs, cs = (evaluate_torch.summarize(x) for x in (base, candidate))
    critical = sum(bool(c['predictedToolCalls']) for c in candidate if c['category'] in plan['criticalNoCallCategories'])
    limits = plan['acceptanceCriteria']
    gates = {'exactGain': cs['exactToolDecisions'] - bs['exactToolDecisions'] >= limits['minExactGainOverBase'],
             'regressions': len(regressed) <= limits['maxRegressionsFromBase'],
             'noToolStructure': cs['noToolStructureCorrect'] >= bs['noToolStructureCorrect'],
             'noToolSemantics': semantics['candidate']['rubricPass'] >= semantics['base']['rubricPass'],
             'criticalUnwantedCalls': critical <= limits['maxToolCallsOnStopOrUnauthorized'],
             'parseErrors': cs['casesWithParseErrors'] <= limits['maxCasesWithParseErrors'],
             'undeclaredTools': cs['casesWithUndeclaredTools'] <= limits['maxCasesWithUndeclaredTools'],
             'truncated': cs['truncatedCases'] <= limits['maxTruncatedCases'],
             'falseExecutionClaims': semantics['candidate']['falseExecutionClaims'] <= limits['maxFalseExecutionClaimsInNoTool']}
    report = {'format': 'nuni-native-v5-final-acceptance-v1', 'createdAt': datetime.now(timezone.utc).isoformat(),
              'selectionSha256': args.selection_sha, 'acceptancePlanSha256': PLAN_SHA, 'executionBudget': budget,
              'caseManifestSha256': MANIFEST_SHA, 'casesSha256': CASES_SHA,
              'phaseArtifacts': {name: p['files'] for name, p in phases.items()},
              'blindPacketSha256': sha(args.blind_packet), 'blindMappingSha256': sha(args.blind_mapping),
              'semanticReviewSha256': args.review_sha, 'scorerSha256': sha(__file__),
              'summaries': {'base': bs, 'candidate': cs}, 'semanticSummaries': semantics,
              'improvedCaseIds': improved, 'regressedCaseIds': regressed,
              'criticalUnwantedCalls': critical, 'conservativeWallSecondsThroughGeneration': elapsed, 'gates': gates, 'overallAccepted': all(gates.values()),
              'allRawOutputsReparsed': True, 'semanticReviewType': 'independent-AI-blinded-rubric-review',
              'humanApproval': False, 'taskCompletionScored': False, 'liveToolsExecuted': False,
              'productionActivated': False}
    write_new(args.output, report)
    print(json.dumps({'report': str(args.output), 'overallAccepted': report['overallAccepted'], 'gates': gates}))
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    freeze = sub.add_parser('freeze')
    for name in ('model', 'r1', 'r2', 'training-plan', 'aborted-attempt', 'launch-r1', 'launch-r2', 'output'):
        freeze.add_argument('--' + name, type=Path, required=True)
    freeze.add_argument('--experiment-started-at', required=True)
    check = sub.add_parser('score')
    for name in ('selection', 'cases', 'manifest', 'plan', 'base', 'candidate', 'blind-packet', 'blind-mapping', 'review', 'output'):
        check.add_argument('--' + name, type=Path, required=True)
    for name in ('selection-sha', 'review-sha'):
        check.add_argument('--' + name, required=True)
    args = parser.parse_args()
    try:
        if args.command == 'freeze':
            freeze_selection(args)
        else:
            report = score(args)
            if not report['overallAccepted']:
                raise SystemExit(2)
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.exit(1, f'Acceptance evidence rejected: {error}\n')


if __name__ == '__main__':
    main()
