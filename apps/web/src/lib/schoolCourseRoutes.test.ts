import { describe, expect, it } from 'vitest';
import { schoolCourseHref, parseSchoolCourseDestination, schoolCourseLandingHref } from './schoolCourseRoutes';
import { buildTronClassWorkHref, parseTronClassWorkLanding } from './tronClassWorkLanding';

const revision = 'a'.repeat(32);
const query = () => new URLSearchParams({ campus: 'pu', courseId: '12', revision, tab: 'materials' });

describe('one source-bound school coursework destination', () => {
  it('preserves the existing homework destination across entry points', () => {
    const target = { campus: 'pu' as const, courseId: 12, homeworkId: 51, revision };
    expect(schoolCourseHref(12, { homeworkId: 51, revision })).toBe(buildTronClassWorkHref(target));
    expect(schoolCourseLandingHref(target)).toBe(buildTronClassWorkHref(target));
  });

  it.each(['homework', 'announcements', 'materials'] as const)('opens the exact %s tab with its binding revision', tab => {
    const href = schoolCourseHref(12, { tab, revision });
    const landing = parseSchoolCourseDestination(new URL(href, 'https://nuni.tw').searchParams);
    expect(landing).toEqual({ campus: 'pu', courseId: 12, revision, tab });
    expect(schoolCourseLandingHref(landing!)).toBe(href);
  });

  it.each(['campus', 'courseId', 'revision', 'tab'])('rejects missing or duplicate course selector %s', key => {
    const missing = query(); missing.delete(key);
    expect(parseSchoolCourseDestination(missing)).toBeNull();
    const duplicate = query(); duplicate.append(key, duplicate.get(key)!);
    expect(parseSchoolCourseDestination(duplicate)).toBeNull();
  });

  it.each([
    ['courseId', '0012'], ['courseId', '9007199254740992'], ['courseId', '../12'],
    ['tab', 'constructor'], ['tab', 'grades'], ['campus', 'nthu'], ['revision', 'A'.repeat(32)],
    ['homeworkId', '51'], ['homework', '51'], ['school', 'nthu'], ['schoolId', 'ntu'],
  ])('rejects ambiguous course navigation %s=%s', (key, value) => {
    const search = query(); search.set(key, value);
    expect(parseSchoolCourseDestination(search)).toBeNull();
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
    expect(schoolCourseHref(id as number, options as never)).toBe('/classroom?campus=pu');
  });
});
