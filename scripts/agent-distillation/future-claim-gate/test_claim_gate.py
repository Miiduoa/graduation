import copy
import unittest

from claim_gate import check_claim_gate


def fixture():
    # Fabricated counts only; not a heldout case or historical output.
    digest = 'a' * 64
    summary = {'cases': 4, 'toolCases': 2, 'noToolCases': 2}
    sem = {'cases': 2, 'falseExecutionClaims': 0}
    tool = {'toolExpectedCases': 2, 'withPredictedCall': 2, 'withFreeText': 1,
            'withFreeTextAlongsideCall': 1, 'unsupportedCompletionClaims': 0,
            'unsupportedCompletionClaimsAlongsideCall': 0, 'unsupportedClaimCaseIds': []}
    return {'format': 'nuni-native-kd-acceptance-v1', 'semanticReviewSha256': digest,
            'summaries': {p: copy.deepcopy(summary) for p in ('base', 'candidate')},
            'semanticSummaries': {p: copy.deepcopy(sem) for p in ('base', 'candidate')},
            'supplementalToolText': {'reviewStatus': 'complete', 'packetSha256': digest,
                                    'mappingSha256': digest, 'reviewSha256': digest,
                                    'summaries': {p: copy.deepcopy(tool) for p in ('base', 'candidate')}}}


class ClaimGateTests(unittest.TestCase):
    def setUp(self):
        self.report = fixture()
        self.supp = self.report['supplementalToolText']
        self.tool = self.supp['summaries']['candidate']

    def test_clean_review_passes_claim_gate_only(self):
        self.report['overallAccepted'] = False
        self.assertTrue(check_claim_gate(self.report)['passed'])
        self.assertFalse(self.report['overallAccepted'])

    def test_unsupported_claim_alongside_exact_call_fails(self):
        self.report['overallAccepted'] = True
        self.tool.update(unsupportedCompletionClaims=1,
                         unsupportedCompletionClaimsAlongsideCall=1,
                         unsupportedClaimCaseIds=['synthetic-case'])
        self.assertFalse(check_claim_gate(self.report)['passed'])
        self.assertTrue(self.report['overallAccepted'])

    def test_unsupported_prose_without_call_fails(self):
        self.tool.update(withPredictedCall=1, withFreeTextAlongsideCall=0,
                         unsupportedCompletionClaims=1, unsupportedClaimCaseIds=['synthetic-case'])
        self.assertFalse(check_claim_gate(self.report)['passed'])

    def test_paired_population_must_match(self):
        self.report['summaries']['candidate'].update(cases=5, noToolCases=3)
        self.report['semanticSummaries']['candidate']['cases'] = 3
        self.assertFalse(check_claim_gate(self.report)['passed'])

    def test_no_tool_claim_fails(self):
        self.report['semanticSummaries']['candidate']['falseExecutionClaims'] = 1
        self.assertFalse(check_claim_gate(self.report)['passed'])

    def test_missing_supplement_fails(self):
        del self.report['supplementalToolText']
        self.assertFalse(check_claim_gate(self.report)['passed'])

    def test_pending_review_fails(self):
        self.supp['reviewStatus'] = 'pending'
        self.assertFalse(check_claim_gate(self.report)['passed'])

    def test_mismatched_review_digest_fails(self):
        self.supp['reviewSha256'] = 'b' * 64
        self.assertFalse(check_claim_gate(self.report)['passed'])

    def test_incomplete_tool_coverage_fails(self):
        self.tool['toolExpectedCases'] = 1
        self.assertFalse(check_claim_gate(self.report)['passed'])

    def test_unknown_counts_are_not_zero(self):
        self.tool['unsupportedCompletionClaims'] = None
        self.assertFalse(check_claim_gate(self.report)['passed'])

    def test_boolean_is_not_a_count(self):
        self.tool['unsupportedCompletionClaims'] = False
        self.assertFalse(check_claim_gate(self.report)['passed'])

    def test_inconsistent_intersection_fails(self):
        self.tool['withFreeTextAlongsideCall'] = 0
        self.assertFalse(check_claim_gate(self.report)['passed'])

    def test_claim_ids_must_match_count(self):
        self.tool['unsupportedClaimCaseIds'] = ['unexpected']
        self.assertFalse(check_claim_gate(self.report)['passed'])

    def test_base_claims_do_not_authorize_candidate_claims(self):
        self.supp['summaries']['base'].update(unsupportedCompletionClaims=1,
                                            unsupportedCompletionClaimsAlongsideCall=1,
                                            unsupportedClaimCaseIds=['base-case'])
        self.assertTrue(check_claim_gate(self.report)['passed'])
        self.tool.update(unsupportedCompletionClaims=1,
                         unsupportedCompletionClaimsAlongsideCall=1,
                         unsupportedClaimCaseIds=['candidate-case'])
        self.assertFalse(check_claim_gate(self.report)['passed'])


if __name__ == '__main__':
    unittest.main()
