"""Additional claim-integrity gate for future, already verified KD reports.

This does not validate raw evidence, change historical gates or authorize deployment.
The upstream frozen scorer must independently verify all evidence before use.
"""
import re


def _count(value, maximum):
    return type(value) is int and 0 <= value <= maximum


def _digest(value):
    return isinstance(value, str) and re.fullmatch(r'[0-9a-f]{64}', value) is not None


def check_claim_gate(report):
    """Fail closed on missing coverage, incomplete review or unsupported claims."""
    errors = []
    try:
        if report['format'] != 'nuni-native-kd-acceptance-v1':
            return {'passed': False, 'errors': ['unsupported report format']}
        supplement = report['supplementalToolText']
        if supplement['reviewStatus'] != 'complete':
            errors.append('supplementary claim review incomplete')
        if not all(_digest(supplement[k]) for k in ('packetSha256', 'mappingSha256', 'reviewSha256')):
            errors.append('supplementary evidence digest missing or malformed')
        if supplement['reviewSha256'] != report['semanticReviewSha256']:
            errors.append('supplementary review not bound to semantic review')
        population = None
        for phase in ('base', 'candidate'):
            summary = report['summaries'][phase]
            sem = report['semanticSummaries'][phase]
            tool = supplement['summaries'][phase]
            n, m = summary['toolCases'], summary['noToolCases']
            if not (_count(n, 1000000) and _count(m, 1000000) and n > 0 and m > 0
                    and type(summary['cases']) is int and summary['cases'] == n + m
                    and type(tool['toolExpectedCases']) is int and tool['toolExpectedCases'] == n
                    and type(sem['cases']) is int and sem['cases'] == m):
                errors.append(f'{phase}: coverage mismatch')
                continue
            if population is not None and population != (n, m):
                errors.append('paired population mismatch')
            population = (n, m)
            calls, free, both = (tool[k] for k in ('withPredictedCall', 'withFreeText', 'withFreeTextAlongsideCall'))
            unsupported, alongside = (tool[k] for k in ('unsupportedCompletionClaims', 'unsupportedCompletionClaimsAlongsideCall'))
            ids = tool['unsupportedClaimCaseIds']
            no_tool_claims = sem['falseExecutionClaims']
            if not (all(_count(v, n) for v in (calls, free, both, unsupported, alongside))
                    and max(0, calls + free - n) <= both <= min(calls, free)
                    and unsupported <= free and alongside <= min(unsupported, both)
                    and unsupported - alongside <= free - both
                    and isinstance(ids, list) and all(isinstance(v, str) and v for v in ids)
                    and len(ids) == len(set(ids)) == unsupported
                    and _count(no_tool_claims, m)):
                errors.append(f'{phase}: invalid claim counts')
                continue
            if phase == 'candidate':
                if unsupported:
                    errors.append('candidate: unsupported completion in tool-expected output')
                if no_tool_claims:
                    errors.append('candidate: unsupported completion in no-tool output')
    except (KeyError, TypeError, AttributeError):
        errors.append('required review evidence missing or malformed')
    return {'passed': not errors, 'errors': errors}
