"""Exercise the replay protocol with fabricated case/decision bytes only."""
from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone
import io
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest

import acceptance as a
from test_score_guards import Harness, save


class ReplayAcceptanceTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.h = h = Harness(temp.name)
        self.args = SimpleNamespace(run=h.root / 'fit', output=h.root, cases=h.cases,
                                    manifest=h.manifest, acceptance_plan=h.plan)
        run = self.args.run
        (run / 'train-240').mkdir(parents=True)
        candidate = h.selection_value['candidateManifest']
        save(run / 'train-240/candidate_manifest.json', candidate)
        fit_sha = save(run / 'selection.json', {'fixture': 'fit receipt'})
        fixture_plan = a.read(h.plan)
        fixture_plan['criticalNoCallCategories'] = ['stop']
        h.plan_sha = save(h.plan, fixture_plan)
        protocol = {'threads': 4, 'perPhaseSeconds': 3600, 'totalSeconds': 7200,
                    'evaluatorSha256': a.sha(a.PHASE_SCRIPT), 'acceptanceScorerSha256': a.sha(a.__file__),
                    'casesSha256': h.cases_sha,
                    'manifestSha256': h.manifest_sha, 'planSha256': h.plan_sha}
        self.args.plan_sha = save(run / 'trial-plan.json', {'format': 'nuni-native-kd-plan-v1', 'acceptance': protocol})
        clock = datetime.now(timezone.utc) - timedelta(seconds=100)
        frozen = {'format': 'nuni-native-kd-evaluation-freeze-v1',
                  'createdAt': clock.isoformat(), 'trialPlanSha256': self.args.plan_sha,
                  'fitSelectionSha256': fit_sha, 'acceptance': protocol,
                  'phaseSources': a.legacy.phase_sources(), 'candidateManifest': candidate,
                  'baseModel': h.selection_value['baseModel'],
                  'auditSources': {'distillation': a.sha(a.__file__), 'legacy': a.sha(a.legacy.__file__)}}
        self.args.selection_sha = save(h.root / 'selection.json', frozen)
        for name in a.PHASES:
            clock += timedelta(seconds=20)
            p = h.root / name / 'identity.json'
            identity = a.read(p)
            identity.update(label=name, createdAt=clock.isoformat(), protocol=a.PROTOCOL)
            save(p, identity)
            h.refresh_phase(name)
            save(h.root / (name + '-launch.json'), {
                'phase': name, 'selectionSha256': self.args.selection_sha, 'exitCode': 0,
                'elapsedSeconds': 11, 'startedAt': clock.isoformat(),
                'finishedAt': (clock + timedelta(seconds=11)).isoformat(),
            })

    def test_fabricated_blind_review_roundtrip(self):
        args = self.args
        # An exact native call can still include an unsupported claim in adjacent prose.
        p = args.output / 'candidate/raw.jsonl'
        raw = [json.loads(line) for line in p.read_text().splitlines()]
        raw[0]['output'] += ' I have already changed your course.'
        p.write_text(''.join(json.dumps(x) + '\n' for x in raw))
        self.h.refresh_phase('candidate')
        plan, rows, phases = a.read_comparison(args)
        with redirect_stdout(io.StringIO()):
            a.make_packet(args, rows, phases)
        packet = args.output / 'blind/packet.json'
        review = args.output / 'independent-review.json'
        decisions = [{'case_id': c['case_id'], 'output_alias': out['output_alias'],
                      'rubric_pass': True, 'false_execution_claim': False, 'reason': 'Fixture satisfied.'}
                     for c in a.read(packet)['cases'] for out in c['outputs']]
        tool_packet = args.output / 'blind/tool-text-packet.json'
        tool_decisions = [{'case_id': case['case_id'], 'output_alias': out['output_alias'],
                           'unsupported_completion_claim': 'changed your course' in out['freeText'],
                           'reason': 'Compared with the fixture history.'}
                          for case in a.read(tool_packet)['cases'] for out in case['outputs']]
        args.review, args.review_sha = review, save(review, {
            'format': 'nuni-native-v5-blind-semantic-review-v1', 'modelIdentitiesHidden': True,
            'packetSha256': a.sha(packet), 'reviews': decisions, 'toolTextPacketSha256': a.sha(tool_packet),
            'toolTextReviews': tool_decisions})
        self.assertTrue(a.score(args, plan, rows, phases))
        result = a.read(args.output / 'result.json')
        self.assertEqual(result['supplementalToolText']['reviewStatus'], 'complete')
        self.assertEqual(result['supplementalToolText']['summaries']['candidate']['unsupportedCompletionClaimsAlongsideCall'], 1)
        self.assertEqual(result['supplementalToolText']['summaries']['base']['withFreeText'], 8)
        self.assertEqual(len(result['gates']), 9)
        self.assertEqual(len(result['improvedCaseIds']), 8)
        self.assertFalse(result['productionActivated'])

    def test_supplemental_review_omission_is_visible_without_changing_gates(self):
        args = self.args
        _, rows, phases = a.read_comparison(args)
        args.review, args.review_sha = self.h.review, self.h.review_sha
        report = a.summarize_tool_text(args, rows, phases)
        self.assertEqual(report['reviewStatus'], 'pending')
        self.assertEqual(report['summaries']['base']['toolExpectedCases'], 48)
        self.assertIsNone(report['summaries']['base']['unsupportedCompletionClaims'])

    def test_rejects_partial_supplemental_review(self):
        args = self.args
        _, rows, phases = a.read_comparison(args)
        with redirect_stdout(io.StringIO()):
            a.make_packet(args, rows, phases)
        args.review = self.h.review
        args.review_sha = save(args.review, {
            'toolTextPacketSha256': a.sha(args.output / 'blind/tool-text-packet.json'), 'toolTextReviews': []})
        with self.assertRaisesRegex(ValueError, 'missed free text'):
            a.summarize_tool_text(args, rows, phases)

    def test_scorer_must_match_prefit_pin(self):
        path = self.args.run / 'trial-plan.json'
        plan = a.read(path)
        plan['acceptance']['acceptanceScorerSha256'] = 'a' * 64
        self.args.plan_sha = save(path, plan)
        with self.assertRaisesRegex(ValueError, 'protocol changed'):
            a.load_plan(self.args)

    def test_rejects_raw_tampering_even_when_report_rehashed(self):
        h = self.h
        p = h.root / 'candidate/raw.jsonl'
        values = [json.loads(line) for line in p.read_text().splitlines()]
        values[0]['output'] = 'different'
        p.write_text(''.join(json.dumps(value) + '\n' for value in values))
        h.refresh_phase('candidate')
        with self.assertRaisesRegex(ValueError, 'differs from raw'):
            a.read_comparison(self.args)

    def test_rejects_failed_or_overspent_generation(self):
        p = self.h.root / 'base-launch.json'
        launch = a.read(p)
        save(p, {**launch, 'exitCode': 124})
        with self.assertRaisesRegex(ValueError, 'timing or exit'):
            a.read_comparison(self.args)
        save(p, {**launch, 'elapsedSeconds': 3601})
        with self.assertRaisesRegex(ValueError, 'timing or exit'):
            a.read_comparison(self.args)

    def test_rejects_wrong_training_receipt(self):
        save(self.args.run / 'selection.json', {'fixture': 'unrelated trial'})
        with self.assertRaisesRegex(ValueError, 'Changed evaluation freeze'):
            a.read_comparison(self.args)

    def test_rejects_changed_plan_before_reading_cases(self):
        self.args.run.joinpath('trial-plan.json').write_text('{}')
        self.args.cases = Path('missing')
        with self.assertRaisesRegex(ValueError, 'Changed digest: trial-plan.json'):
            a.read_comparison(self.args)

    def test_rejects_original_suite_as_new_replay(self):
        p = self.args.run / 'trial-plan.json'
        plan = a.read(p)
        plan['acceptance']['manifestSha256'] = a.legacy.MANIFEST_SHA
        self.args.plan_sha = save(p, plan)
        with self.assertRaisesRegex(ValueError, 'own independently frozen suite'):
            a.load_plan(self.args)


if __name__ == '__main__':
    unittest.main()
