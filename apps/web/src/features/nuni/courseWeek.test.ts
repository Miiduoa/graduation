import { expect, it } from 'vitest';
import { courseWeek } from './courseWeek';

it('starts a Taipei school week on Monday and handles the year boundary', () => {
  const inWeek = courseWeek(Date.parse('2026-12-31T04:00:00Z'));
  expect(inWeek('2026-12-27T15:59:59.999Z')).toBe(false);
  expect(inWeek('2026-12-27T16:00:00Z')).toBe(true);
  expect(inWeek('2027-01-03T23:59:59+08:00')).toBe(true);
  expect(inWeek('2027-01-04')).toBe(false);
  expect(inWeek('invalid')).toBe(false);
  expect(inWeek(null)).toBe(false);
  expect(courseWeek(null)('2026-12-31')).toBe(false);
});
