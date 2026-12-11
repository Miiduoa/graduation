import { describe, expect, it } from 'vitest';
import {
  schoolCourseHref, parseSchoolCourseDestination, parseSchoolCourseQuery, schoolCourseLandingHref,
} from './schoolCourseRoutes';
import { buildTronClassWorkHref, parseTronClassWorkLanding } from './tronClassWorkLanding';

const revision = 'a'.repeat(32);
const query = () => new URLSearchParams({ campus: 'pu', courseId: '12', revision, tab: 'materials' });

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

describe('one source-bound school coursework destination', () => {
  it('preserves the existing homework destination across entry points', () => {
    const target = { campus: 'pu' as const, courseId: 12, homeworkId: 51, revision };
    expect(schoolCourseHref(12, { homeworkId: 51, revision }))
      .toBe(`/classroom/school/12?campus=pu&homework=51&revision=${revision}`);
    expect(schoolCourseLandingHref(target)).toBe(buildTronClassWorkHref(target));
  });

  it.each(['homework', 'announcements', 'materials'] as const)('opens the exact %s tab with its binding revision', tab => {
    const href = schoolCourseHref(12, { tab, revision });
    const parsed = new URL(href, 'https://nuni.tw');
    const landing = parseSchoolCourseDestination(parsed.pathname.split('/').pop()!, Object.fromEntries(parsed.searchParams));
    expect(landing).toEqual({ courseId: 12, revision, tab });
    expect(schoolCourseLandingHref({ campus: 'pu', ...landing! })).toBe(href);
  });

  it.each(['campus', 'courseId', 'revision', 'tab'])('rejects missing or duplicate course selector %s', key => {
    const missing = query(); missing.delete(key);
    expect(parseSchoolCourseQuery(missing)).toBeNull();
    const duplicate = query(); duplicate.append(key, duplicate.get(key)!);
    expect(parseSchoolCourseQuery(duplicate)).toBeNull();
  });

  it.each([
    ['courseId', '0012'], ['courseId', '9007199254740992'], ['courseId', '../12'],
    ['tab', 'constructor'], ['campus', 'nthu'], ['revision', 'A'.repeat(32)],
    ['homeworkId', '51'], ['homework', '51'], ['school', 'nthu'], ['schoolId', 'ntu'],
  ])('rejects ambiguous course navigation %s=%s', (key, value) => {
    const search = query(); search.set(key, value);
    expect(parseSchoolCourseQuery(search)).toBeNull();
  });

  it.each([
    ['tab', 'materials'], ['school', 'nthu'], ['schoolId', 'ntu'], ['homework', '51'],
  ])('does not let the legacy homework parser override conflicting %s', (key, value) => {
    const search = new URLSearchParams({ campus: 'pu', courseId: '12', homeworkId: '51', revision });
    search.set(key, value);
    expect(parseTronClassWorkLanding(search)).toBeNull();
  });

  it.each([
    [12, {}], [0, { revision }], [12, { revision: 'invalid' }],
    [12, { revision, homeworkId: -1 }], [12, { revision, homeworkId: 51, tab: 'materials' }],
  ])('returns to course selection without a valid private target: %j %j', (id, options) => {
    const href = schoolCourseHref(id as number, options as never);
    if (id === 12 && Object.keys(options as object).length === 0) {
      expect(href).toBe('/classroom/school/12?campus=pu');
      return;
    }
    expect(href).toBe('/classroom?campus=pu');
  });

  it('keeps a revision-bound classroom address when the source is current', () => {
    expect(parseSchoolCourseDestination('12', { campus: 'pu', revision, tab: 'homework' }))
      .toEqual({ courseId: 12, revision, tab: 'homework' });
    expect(parseSchoolCourseQuery(query())).toEqual({ campus: 'pu', courseId: 12, revision, tab: 'materials' });
  });
});
