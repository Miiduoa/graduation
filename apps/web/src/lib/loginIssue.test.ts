import { expect, it } from 'vitest';
import { getLoginIssueCopy, readLoginIssue, type LoginIssue } from './loginIssue';

it.each(['consent', 'cancelled', 'expired', 'unavailable', 'session_changed'])(
  'recognizes the display-only login reason %s',
  (issue) => {
    expect(readLoginIssue(new URLSearchParams({ issue }))).toBe(issue);
  },
);

it.each([
  '',
  'issue=',
  'issue=unknown',
  'issue=__proto__',
  'issue=constructor',
  'issue=%3Cscript%3Ealert(1)%3C%2Fscript%3E',
  'issue=cancelled&issue=cancelled',
  'issue=cancelled&issue=consent',
])('ignores unknown or ambiguous reasons without reflecting them: %s', (query) => {
  expect(readLoginIssue(new URLSearchParams(query))).toBeUndefined();
});

it('does not render an unchecked runtime value as a message', () => {
  expect(getLoginIssueCopy('__proto__' as LoginIssue)).toBeUndefined();
  expect(getLoginIssueCopy('<script>alert(1)</script>' as LoginIssue)).toBeUndefined();
});
