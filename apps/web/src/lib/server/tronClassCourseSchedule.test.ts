// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { decodeTronClassCourseIndex, tronClassCourseScheduleText } from '@campus/shared/src/tronClassCourseIndex';
import { buildRealWeekTimetable } from '@campus/shared/src/timetable/realWeekTimetable';
import { createTronClassCourseIndexReader } from './tronClassIntegrationSource';
import type { LmsReadonlySource } from './tronClassLmsSource';

vi.mock('./tronClassLmsSource', () => ({ tronClassLmsReadonlySource: {} }));
vi.mock('server-only', () => ({}));

const revision = 'a'.repeat(32);

it.each([
  [['星期二 10:10–12:00（主顧203）', '星期四 13:10–15:00（靜安201）'],
    '星期二 10:10–12:00（主顧203）、星期四 13:10–15:00（靜安201）', 2],
  ['星期二 10:10–12:00（主顧203）', '星期二 10:10–12:00（主顧203）', 1],
  [null, '', 0],
  [[], '', 0],
])('keeps school schedule text from the source through the validated index: %j', async (raw, expected, meetings) => {
  const binding = {
    schoolId: 'pu' as const,
    revision,
    account: 'fixture',
    userId: 12,
    userName: '測試學生',
    cookies: { session: 'synthetic-session' },
    expiresAt: '2026-12-15T00:00:00.000Z',
  };
  const source: LmsReadonlySource = {
    fetchCourses: vi.fn(async (_cookies, options) => options.status === 'ongoing' ? [{
      id: 101, name: '資料庫管理', teachers: [], role: 'student',
      semester: { name: '115-1' }, status: 'ongoing', classroom_schedule: raw,
    }] : []),
    fetchHomeworkPage: vi.fn(),
    fetchActivities: vi.fn(),
    fetchCourseAnnouncements: vi.fn(),
    fetchSiteAnnouncements: vi.fn(),
  };
  const read = createTronClassCourseIndexReader({
    bindings: { requireBinding: vi.fn().mockResolvedValue(binding), assertCurrent: vi.fn().mockResolvedValue(undefined) },
    source,
    now: () => Date.parse('2026-12-14T09:00:00.000Z'),
  });
  const result = await read('platform:fixture', undefined, revision, true);
  const index = decodeTronClassCourseIndex(result);
  expect(index).not.toBeNull();
  expect(tronClassCourseScheduleText(index!.courses[0])).toBe(expected);
  const week = buildRealWeekTimetable(index!.courses);
  expect(week.rows).toHaveLength(meetings);
  expect(week.unscheduled).toHaveLength(meetings ? 0 : 1);
  expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
});
