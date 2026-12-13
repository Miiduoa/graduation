import { describe, expect, it } from 'vitest';
import type { TronClassSnapshot } from './tronClassIntegrationTypes';
import type { TronClassCourseworkView } from './useTronClassCoursework';
import { tronClassHomeData, tronClassTodaySource } from './tronClassTodaySnapshot';
import { TRONCLASS_SNAPSHOT_MAX_AGE_MS } from './tronClassSnapshotContinuity';

const now = Date.parse('2026-12-11T01:00:00Z');
const revision = 'a'.repeat(32);
const course = { id: 12, name: '資料庫', code: 'DB', teachers: [], semester: '115-1',
  status: 'ongoing', href: 'https://tronclass.pu.edu.tw/course/12/content', courseRole: 'student' as const,
  studentAuthorized: true };
function snapshot(overrides: Partial<TronClassSnapshot> = {}): TronClassSnapshot {
  return {
    revision, fetchedAt: new Date(now).toISOString(), courses: [course],
    homework: [{ id: 51, courseId: 12, courseName: '資料庫', title: '期末報告',
      deadline: '2026-12-12T12:00:00Z', deadlineLabel: '', submitted: false,
      description: '', href: 'https://untrusted.example/' }],
    announcements: [], materials: [], errors: [], partial: false, ...overrides,
  };
}
function view(overrides: Partial<TronClassCourseworkView> = {}): TronClassCourseworkView {
  return { phase: 'ready', connection: { schoolId: 'pu', connected: true, revision,
    account: 'student', userName: '學生', expiresAt: new Date(now + 60_000).toISOString() },
  snapshot: snapshot(), message: '', reconnect: false, ...overrides };
}

describe('school coursework on Today', () => {
  it('preserves original IDs and gives school work the exact revision-bound destination', () => {
    const data = tronClassHomeData(snapshot());
    expect(data.courses[0]).toMatchObject({ id: '12', schoolId: 'pu', role: 'student',
      href: `/classroom/school/12?campus=pu&revision=${revision}` });
    expect(data.tasks).toEqual([{ id: '51', schoolId: 'pu', courseId: '12', courseName: '資料庫',
      kind: 'assignment', title: '期末報告', dueAt: '2026-12-12T12:00:00Z',
      href: `/classroom/school/12?campus=pu&homework=51&revision=${revision}` }]);
    expect(data.tasksError).toBeUndefined();
  });

  it('keeps submitted, unknown and teaching assignments out of pending student work', () => {
    const original = snapshot();
    const data = tronClassHomeData(snapshot({
      courses: [course, { ...course, id: 13, name: '授課', courseRole: 'teacher', studentAuthorized: undefined }],
      homework: [original.homework[0], { ...original.homework[0], id: 52, submitted: true },
        { ...original.homework[0], id: 53, submitted: null },
        { ...original.homework[0], id: 54, courseId: 13 }],
    }));
    expect(data.tasks.map(item => item.id)).toEqual(['51']);
    expect(data.tasksError).toContain('繳交狀態尚未確認');
    expect(data.courses.map(item => item.role)).toEqual(['student', 'instructor']);
  });

  it.each([undefined, 'unknown'] as const)('keeps a %s course role visible without declaring personal work resolved', courseRole => {
    const data = tronClassHomeData(snapshot({ courses: [{ ...course, courseRole, studentAuthorized: undefined }] }));
    expect(data.courses[0]).toMatchObject({ id: '12', role: 'unknown', href: `/classroom/school/12?campus=pu&revision=${revision}` });
    expect(data.tasks).toEqual([]);
    expect(data.tasksError).toContain('修課身分尚未確認');
  });

  it('treats a complete non-instructor list without an explicit role as personal work', () => {
    const data = tronClassHomeData(snapshot({
      courses: [{ ...course, courseRole: 'student', studentAuthorized: true }],
    }));
    expect(data.tasks.map(item => item.id)).toEqual(['51']);
    expect(data.tasksError).toBeUndefined();
  });

  it('does not treat a missing instructor list as personal work', () => {
    const { studentAuthorized: _grant, ...listed } = course;
    const data = tronClassHomeData(snapshot({ courses: [listed] }));
    expect(data.tasks).toEqual([]);
  });

  it('does not treat the bound user teaching as personal work', () => {
    const data = tronClassHomeData(snapshot({
      courses: [{ ...course, courseRole: 'teacher', studentAuthorized: undefined }],
    }));
    expect(data.tasks).toEqual([]);
    expect(data.courses[0].role).toBe('instructor');
  });

  it.each(['teacher', 'unknown'] as const)(
    'does not treat leftover homework grant on a %s display role as personal work', courseRole => {
      const data = tronClassHomeData(snapshot({
        courses: [{ ...course, courseRole, studentAuthorized: true }],
      }));
      expect(data.tasks).toEqual([]);
    },
  );

  it('does not describe partial or unknown-only reads as empty complete work', () => {
    const original = snapshot();
    const data = tronClassHomeData(snapshot({ partial: true, homework: [{ ...original.homework[0], submitted: null }] }));
    expect(data.tasks).toEqual([]);
    expect(data.tasksError).toContain('部分學校課程資料尚未取得');
    expect(data.tasksError).toContain('繳交狀態尚未確認');
  });

  it.each([
    ['checking', { phase: 'checking' }],
    ['disconnected', { phase: 'disconnected' }],
    ['rebound', { snapshot: snapshot({ revision: 'b'.repeat(32) }) }],
    ['expired snapshot', { snapshot: snapshot({ fetchedAt: new Date(now - TRONCLASS_SNAPSHOT_MAX_AGE_MS).toISOString() }) }],
    ['future snapshot', { snapshot: snapshot({ fetchedAt: new Date(now + 61_000).toISOString() }) }],
    ['expired connection', { connection: { ...view().connection!, expiresAt: new Date(now).toISOString() } }],
  ] as const)('does not publish private rows for a %s view', (_name, overrides) => {
    const source = tronClassTodaySource(view(overrides), now);
    expect(source?.data).toBeUndefined();
    expect(source?.updatedAt).toBeNull();
  });

  it('keeps a verified cached snapshot during retry while surfacing the read failure', () => {
    const source = tronClassTodaySource(view({ message: '校方暫時無法連線。' }), now);
    expect(source?.data?.tasks).toHaveLength(1);
    expect(source?.error).toBe('校方暫時無法連線。');
    expect(tronClassTodaySource(view({ message: '顯示上次讀取的課務，可重新讀取以更新。' }), now)?.error).toBeNull();
  });

  it('keeps disabled and disconnected sources distinct from successful empty reads', () => {
    expect(tronClassTodaySource(view({ phase: 'disabled' }), now)).toBeNull();
    expect(tronClassTodaySource(view({ phase: 'disconnected', snapshot: null }), now))
      .toMatchObject({ requiresConnection: true, updatedAt: null });
    expect(tronClassTodaySource(view({ snapshot: snapshot({ courses: [], homework: [] }) }), now))
      .toMatchObject({ data: { courses: [], tasks: [] }, error: null, loading: false });
  });
});
