import { describe, expect, it } from 'vitest';
import type { PersonalImportRecord } from '@campus/shared';
import type { TronClassCourseworkView } from './useTronClassCoursework';
import { TRONCLASS_SNAPSHOT_MAX_AGE_MS } from './tronClassSnapshotContinuity';
import { automaticSchoolCourseId, commonSchoolScheduleWindow, mergeConfirmedSchoolSources, mergeSchoolTimetableRecords, schoolTimetableRecords } from './schoolTimetableRecords';

const now = Date.parse('2026-12-14T00:00:00Z');
const revision = 'a'.repeat(32);
function view(): TronClassCourseworkView {
  return {
    phase: 'ready', message: '', reconnect: false, snapshot: null,
    connection: { schoolId: 'pu', connected: true, revision, account: 'synthetic', userName: '測試學生',
      expiresAt: new Date(now + 3_600_000).toISOString() },
    courseIndex: { kind: 'course-index', revision, fetchedAt: new Date(now).toISOString(), partial: false, errors: [],
      courses: [{ id: 12, name: '資料庫', code: 'DB', teachers: ['測試老師'], semester: '115-1', status: 'ongoing',
        courseRole: 'student', studentAuthorized: true,
        schedule: '週一 第3-4節（主顧 301）', href: 'https://tronclass.pu.edu.tw/course/12' }] },
  };
}

it('projects verified school meetings automatically without requiring an import', () => {
  const result = schoolTimetableRecords(view(), 'pu', now);
  expect(result).toMatchObject({ connected: true, loading: false, error: '', revision });
  expect(result.records).toHaveLength(1);
  expect(result.records[0]).toMatchObject({ title: '資料庫', schoolId: 'pu', academicYear: '115', semester: '1',
    dayOfWeek: 1, startPeriod: 3, endPeriod: 4, startTime: '10:10', endTime: '12:00', location: '主顧 301' });
  expect(automaticSchoolCourseId(result.records[0].id)).toBe(12);
});

it('uses the same verified full snapshot read by Today', () => {
  const source = view();
  source.snapshot = { ...source.courseIndex!, homework: [], announcements: [], materials: [] };
  delete source.courseIndex;
  expect(schoolTimetableRecords(source, 'pu', now).records).toHaveLength(1);
});

it.each(['checking', 'reading', 'disabled', 'disconnected', 'error'] as const)(
  'does not retain live records after the reader becomes %s', phase => {
    const source = { ...view(), phase };
    expect(schoolTimetableRecords(source, 'pu', now).records).toEqual([]);
  },
);

it.each(['revision', 'expired-source', 'expired-binding', 'different-school', 'invalid-clock'] as const)(
  'rejects an unverified school source: %s', boundary => {
    const source = view();
    if (boundary === 'revision') source.courseIndex!.revision = 'b'.repeat(32);
    if (boundary === 'expired-source') source.courseIndex!.fetchedAt = new Date(now - TRONCLASS_SNAPSHOT_MAX_AGE_MS).toISOString();
    if (boundary === 'expired-binding') source.connection!.expiresAt = new Date(now).toISOString();
    const result = schoolTimetableRecords(source, boundary === 'different-school' ? 'nthu' : 'pu', boundary === 'invalid-clock' ? NaN : now);
    expect(result.records).toEqual([]);
  },
);

it('keeps available meetings but exposes incomplete course coverage', () => {
  const source = view();
  source.courseIndex!.partial = true;
  source.courseIndex!.errors = [{ courseId: null, area: 'courses', message: '資料不完整' }];
  const result = schoolTimetableRecords(source, 'pu', now);
  expect(result.records).toHaveLength(1);
  expect(result.error).toBe('資料不完整');
});

it('keeps an unknown time visible without making up a weekday or period', () => {
  const source = view();
  source.courseIndex!.courses[0].schedule = '另行公告';
  const [record] = schoolTimetableRecords(source, 'pu', now).records;
  expect(record.title).toBe('資料庫');
  expect(record.dayOfWeek).toBeUndefined();
  expect(record.startTime).toBeUndefined();
});

it('distinguishes a confirmed empty date-range read from a missing timetable', () => {
  const source = view();
  source.courseIndex!.courses[0].datedMeetings = [];
  expect(schoolTimetableRecords(source, 'pu', now)).toMatchObject({
    connected: true, records: [], emptySchedule: true, error: '',
  });
  source.courseIndex!.partial = true;
  source.courseIndex!.errors = [{ courseId: null, area: 'courses', message: 'not complete' }];
  expect(schoolTimetableRecords(source, 'pu', now).emptySchedule).toBe(false);
});

it('only labels a schedule window shared by every authorized student course', () => {
  const source = view();
  const range = { startDate: '2026-12-14', endDate: '2026-12-27' };
  source.courseIndex!.courses[0].scheduleWindow = range;
  expect(schoolTimetableRecords(source, 'pu', now).window).toEqual(range);
  source.courseIndex!.courses.push({ ...source.courseIndex!.courses[0], id: 14,
    scheduleWindow: undefined });
  expect(commonSchoolScheduleWindow(source.courseIndex!.courses)).toBeUndefined();
  source.courseIndex!.courses[1].scheduleWindow = { startDate: '2026-12-13', endDate: '2026-12-26' };
  expect(commonSchoolScheduleWindow(source.courseIndex!.courses)).toBeUndefined();
  source.courseIndex!.courses[1].courseRole = 'teacher';
  delete source.courseIndex!.courses[1].studentAuthorized;
  expect(commonSchoolScheduleWindow(source.courseIndex!.courses)).toEqual(range);
});

it('does not call a fresh response empty for today when its declared date range excludes today', () => {
  const source = view();
  source.courseIndex!.courses[0].datedMeetings = [];
  source.courseIndex!.courses[0].scheduleWindow = { startDate: '2026-12-01', endDate: '2026-12-13' };
  expect(schoolTimetableRecords(source, 'pu', now)).toMatchObject({
    emptySchedule: false, error: '校方課表尚未涵蓋今天，請重新讀取。',
    window: { startDate: '2026-12-01', endDate: '2026-12-13' },
  });
});

it.each(['teacher', 'unknown', 'missing-grant'] as const)('does not add %s courses to a student timetable', role => {
  const source = view();
  if (role === 'missing-grant') delete source.courseIndex!.courses[0].studentAuthorized;
  else source.courseIndex!.courses[0].courseRole = role;
  expect(schoolTimetableRecords(source, 'pu', now).records).toEqual([]);
});

describe('mergeSchoolTimetableRecords', () => {
  it('is idempotent across refreshes and never mutates saved records', () => {
    const school = schoolTimetableRecords(view(), 'pu', now).records;
    const personal: PersonalImportRecord[] = [{ ...school[0], id: 'manual:one', title: '自己新增', location: '另一間教室' }];
    const original = structuredClone(personal);
    const first = mergeSchoolTimetableRecords(personal, school);
    expect(mergeSchoolTimetableRecords(first, school)).toEqual(first);
    expect(first.map(row => row.title)).toEqual(['自己新增', '資料庫']);
    expect(personal).toEqual(original);
  });

  it('suppresses an exact saved duplicate while retaining differing teachers and places', () => {
    const [course] = schoolTimetableRecords(view(), 'pu', now).records;
    const saved = { ...course, id: 'imported-copy' };
    expect(mergeSchoolTimetableRecords([saved], [course])).toEqual([saved]);
    const differentRoom = { ...saved, location: '另一間教室' };
    expect(mergeSchoolTimetableRecords([differentRoom], [course])).toHaveLength(2);
  });

  it('drops a dated TronClass meeting that matches an E campus weekly slot of the same course', () => {
    const [weekly] = schoolTimetableRecords(view(), 'pu', now).records;
    const dated = {
      ...weekly,
      id: 'auto-tronclass-12-dated',
      dayOfWeek: undefined,
      date: '2026-12-14',
    };
    expect(mergeConfirmedSchoolSources([weekly], [dated])).toEqual([weekly]);
    const other = { ...dated, id: 'auto-tronclass-14-dated', courseCode: 'OTHER', title: '另一門' };
    expect(mergeConfirmedSchoolSources([weekly], [other]).map(row => row.id)).toEqual([weekly.id, other.id]);
  });
});
