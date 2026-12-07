import { expect, it } from 'vitest';
import { parseOpsCapabilities } from './opsCapabilities';

it('keeps only the operations this page knows how to offer', () => {
  expect(
    parseOpsCapabilities({ capabilities: ['merchant-onboarding', 'made-up', 'school-reopen', 7] }),
  ).toEqual(['school-reopen', 'merchant-onboarding']);
});

it.each([undefined, null, 'school-reopen', [], {}, { capabilities: 'school-reopen' }])(
  'offers nothing new when the answer is %j',
  (value) => {
    expect(parseOpsCapabilities(value)).toEqual([]);
  },
);
