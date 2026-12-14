import { expect, it } from 'vitest';
import { isCourseCredit, readCourseCredit } from '@campus/shared/src/courseCredits';

it.each([[0, 0], ['0', 0], [' 3.0 ', 3], ['３．５', 3.5], ['3.2500', 3.25], [40, 40]])(
  'preserves explicit course credit %j as %j', (value, expected) => {
    expect(readCourseCredit(value)).toBe(expected);
    expect(isCourseCredit(expected)).toBe(true);
  });
it.each([undefined, null, '', ' ', false, true, [], {}, -1, 41, NaN, Infinity,
  '1e1', '3/4', '3 學分', '-1', '40.00000000000000000001', '3.141', 3.141])(
  'keeps invalid or absent course credit %j unknown instead of converting it to zero', value => {
    expect(readCourseCredit(value)).toBeNull();
  });
