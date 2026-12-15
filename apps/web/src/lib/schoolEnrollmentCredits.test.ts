import { expect, it } from 'vitest';
import type { PersonalImportRecord } from '@campus/shared/src/imports/types';
import type { SavedTronClassTimetable } from './tronClassTimetableSnapshot';
import { schoolEnrollmentCredits } from './schoolEnrollmentCredits';

const row = (patch: Partial<PersonalImportRecord> = {}): PersonalImportRecord => ({
  id: 'meeting-a', kind: 'timetable', schoolId: 'pu', academicYear: '115', semester: '1',
  title: '資料庫', courseCode: 'DB101', credits: 3,
  source: { type: 'file', name: 'E 校園', line: 1, rawText: '' }, batchId: 'pu-ecampus', importedAt: '', ...patch,
});
const course = (patch: Partial<SavedTronClassTimetable['courses'][number]> = {}): SavedTronClassTimetable['courses'][number] => ({
  id: 1, name: '資料庫', code: 'DB101', semester: '115-1', teachers: [], status: 'ongoing',
  href: 'https://tronclass.pu.edu.tw/course/1/content', credit: 3, ...patch,
});

it('counts each E-campus selected course once across several meetings and includes explicit zero', () => {
  const result = schoolEnrollmentCredits({ semester: '1151', ecampus: { semester: '1151', partial: false,
    records: [row(), row({ id: 'meeting-b', dayOfWeek: 4 }), row({ id: 'zero', courseCode: 'SL101', title: '服務學習', credits: 0 })] } });
  expect(result).toMatchObject({ knownCredits: 3, complete: true });
  expect(result.courses.map(value => value.credit)).toEqual([3, 0]);
});
it('keeps a missing or contradictory credit unknown and labels the amount as incomplete', () => {
  const result = schoolEnrollmentCredits({ semester: '1151', ecampus: { semester: '1151', partial: false,
    records: [row(), row({ id: 'conflict', credits: 4 }), row({ courseCode: 'DB102', credits: undefined })] } });
  expect(result).toMatchObject({ knownCredits: null, complete: false });
  expect(result.courses.map(value => value.credit)).toEqual([null, null]);
});
it.each([
  { values: [undefined, 3], expected: 3 },
  { values: [3, undefined], expected: 3 },
  { values: [3, 4, 3], expected: null },
])('merges repeated meeting credit values $values without erasing known weights or reviving a conflict', ({ values, expected }) => {
  const result = schoolEnrollmentCredits({ semester: '1151', ecampus: { semester: '1151', partial: true,
    records: values.map((credits, index) => row({ id: String(index), credits })) } });
  expect(result.courses[0].credit).toBe(expected);
  expect(result.knownCredits).toBe(expected);
});
it('does not add past, future or unknown-term ongoing TronClass courses to the current semester', () => {
  const result = schoolEnrollmentCredits({ semester: '1151', tronclass: { partial: false, courses: [
    course({ datedMeetings: [] }), course({ id: 2, semester: '112-2', credit: 20 }),
    course({ id: 3, semester: '116-1', credit: 30 }), course({ id: 4, semester: null, credit: 8 }),
  ] } });
  expect(result).toMatchObject({ knownCredits: 3, complete: false });
  expect(result.courses.map(value => value.key)).toEqual(['tronclass:1']);
});
it('keeps courses without a scheduled meeting in the credit list and sums exact fractional amounts', () => {
  const result = schoolEnrollmentCredits({ semester: '1151', tronclass: { partial: true, courses: [
    course({ id: 1, credit: 0.1, datedMeetings: [] }), course({ id: 2, credit: 0.2, schedule: '' }),
  ] } });
  expect(result.knownCredits).toBe(0.3);
  expect(result.courses).toHaveLength(2);
});
it('uses a current complete E-campus enrollment including confirmed empty before the LMS directory', () => {
  const result = schoolEnrollmentCredits({ semester: '1151', ecampus: { semester: '1151', partial: false, records: [] },
    tronclass: { partial: false, courses: [course()] } });
  expect(result).toMatchObject({ courses: [], knownCredits: 0, complete: true });
});
it.each(['1142', '1152', null])('does not relabel the E-campus semester %s as current', semester => {
  const result = schoolEnrollmentCredits({ semester: '1151', ecampus: { semester, partial: false, records: [row({ credits: 40 })] },
    tronclass: { partial: false, courses: [course()] } });
  expect(result).toMatchObject({ knownCredits: 3, complete: false });
});
it('supplements partial current enrollment without double counting a course or collapsing distinct codes', () => {
  const result = schoolEnrollmentCredits({ semester: '1151', ecampus: { semester: '1151', partial: true, records: [row()] },
    tronclass: { partial: false, courses: [course(), course({ id: 2, code: 'DB102', credit: 2 })] } });
  expect(result).toMatchObject({ knownCredits: 5, complete: false });
  expect(result.courses.map(value => value.code)).toEqual(['DB101', 'DB102']);
});
it('does not count grades or another school as current enrollment', () => {
  const result = schoolEnrollmentCredits({ semester: '1151', ecampus: { semester: '1151', partial: true,
    records: [row(), row({ kind: 'grades', credits: 30 }), row({ schoolId: 'other', credits: 40 })] } });
  expect(result.knownCredits).toBe(3);
  expect(result.courses).toHaveLength(1);
});
