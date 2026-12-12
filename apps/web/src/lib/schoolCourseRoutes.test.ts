import { describe, expect, it } from 'vitest';
import { parseSchoolCourseDestination, schoolCourseHref } from './schoolCourseRoutes';

describe('school course destinations', () => {
  it('keeps course, homework, and materials inside the same classroom', () => {
    expect(schoolCourseHref(12)).toBe('/classroom/school/12?campus=pu');
    expect(schoolCourseHref(12, { homeworkId: 51 })).toBe('/classroom/school/12?campus=pu&homework=51');
    expect(schoolCourseHref(12, { tab: 'materials' })).toBe('/classroom/school/12?campus=pu&tab=materials');
    expect(parseSchoolCourseDestination('12', { campus: 'pu', homework: '51' }))
      .toEqual({ courseId: 12, homeworkId: 51, tab: 'homework' });
  });

  it.each(['0', '-1', '1.5', '12x', '01', '1e2', '9007199254740992', '../12'])('rejects invalid course %s', value => {
    expect(parseSchoolCourseDestination(value, {})).toBeNull();
  });

  it.each([
    { homework: '0' }, { homework: ['51', '52'] }, { tab: ['homework', 'materials'] },
    { tab: 'constructor' }, { tab: 'materials', homework: '51' },
    { campus: 'nthu' }, { campus: ['pu', 'pu'] }, { campus: 'pu', schoolId: 'nthu' },
  ])('rejects ambiguous or cross-school addresses %j', params => {
    expect(parseSchoolCourseDestination('12', params)).toBeNull();
  });

  it('does not turn invalid data into an external destination', () => {
    expect(schoolCourseHref(NaN)).toBe('/classroom?campus=pu');
    expect(schoolCourseHref(12, { homeworkId: -1 })).toBe('/classroom?campus=pu');
  });
});


it('keeps attendance scoped to the verified school course', () => {
  expect(schoolCourseHref(12, { tab: 'attendance' })).toBe('/classroom/school/12?campus=pu&tab=attendance');
  expect(parseSchoolCourseDestination('12', { campus: 'pu', tab: 'attendance' })).toEqual({ courseId: 12, tab: 'attendance' });
  expect(parseSchoolCourseDestination('12', { campus: 'nthu', tab: 'attendance' })).toBeNull();
});
