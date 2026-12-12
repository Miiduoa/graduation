const mockRelease = { appEnv: 'development', isReleaseLike: false };
jest.mock('../../services/release', () => ({
  getReleaseConfig: () => mockRelease,
}));

import { demoCoursesEnabled, isDemoCourseId } from '../../data/demoCoursesAdapter';

afterEach(() => {
  mockRelease.appEnv = 'development';
  mockRelease.isReleaseLike = false;
});

it('recognizes the sample courses only in a local development build', () => {
  expect(demoCoursesEnabled()).toBe(true);
  expect(isDemoCourseId(71378)).toBe(true);
  expect(isDemoCourseId('tc:71282')).toBe(true);
  expect(isDemoCourseId(12345)).toBe(false);
});

it.each([
  ['production', true],
  ['preview', true],
  ['development', true],
])('treats the same IDs as real courses in a %s release-like build', (appEnv, isReleaseLike) => {
  // The sample IDs come from a real term; a student enrolled in one must see the real course.
  mockRelease.appEnv = appEnv;
  mockRelease.isReleaseLike = isReleaseLike;
  expect(demoCoursesEnabled()).toBe(false);
  expect(isDemoCourseId(71378)).toBe(false);
  expect(isDemoCourseId('tc:77418')).toBe(false);
});

it('never serves sample courses to a production build even if it is not marked release-like', () => {
  mockRelease.appEnv = 'production';
  expect(isDemoCourseId(71378)).toBe(false);
});
