import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TronClassConnection, TronClassSnapshot } from './tronClassIntegrationTypes';
import {
  canRetainTronClassSnapshotAfterCourseRead, clearTronClassSnapshotContinuity,
  getTronClassSnapshotRemainingMs, invalidateTronClassSnapshot, publishTronClassSnapshot,
  readTronClassSnapshot, type TronClassSnapshotScope,
} from './tronClassSnapshotContinuity';

const revision = 'a'.repeat(32);
const scope: TronClassSnapshotScope = { kind: 'platform', accountId: 'pa_fixture', context: 'fixture-context', schoolId: 'pu' };
const start = Date.parse('2026-12-11T00:00:00.000Z');
const connection: TronClassConnection = { schoolId: 'pu', revision, connected: true,
  account: 'synthetic-student', userName: '合成學生', expiresAt: null };
const course = (id: number) => ({ id, name: `課程 ${id}`, code: `C${id}`, teachers: ['合成教師'],
  semester: '115-1', status: 'ongoing', courseRole: 'student' as const, schedule: '每週三下午',
  href: `https://tronclass.pu.edu.tw/course/${id}/content` });
const homework = (courseId: number) => ({ id: 51, courseId, courseName: `課程 ${courseId}`,
  title: `作業 ${courseId}`, deadline: '2026-12-12T15:59:00.000Z', deadlineLabel: '明天截止',
  submitted: false, description: '合成內容', href: `https://tronclass.pu.edu.tw/course/${courseId}/learning-activity#/51` });
const overview = (): TronClassSnapshot => ({ revision, fetchedAt: new Date(start).toISOString(),
  courses: [course(12), course(13)], homework: [homework(12), homework(13)],
  announcements: [], materials: [], errors: [], partial: false });
const detail = (): TronClassSnapshot => ({ ...overview(), homework: [homework(12)] });

beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(start); clearTronClassSnapshotContinuity(); });
afterEach(() => { clearTronClassSnapshotContinuity(); vi.restoreAllMocks(); });

describe('unchanged course reads retain only the original overview lifetime', () => {
  it('keeps other courses and the original timestamp and TTL without publishing the detail', () => {
    const original = overview();
    expect(publishTronClassSnapshot(scope, revision, original, 'all')).toBe(true);
    vi.mocked(Date.now).mockReturnValue(start + 60_000);
    const before = getTronClassSnapshotRemainingMs(scope, original);
    const incoming = { ...detail(), fetchedAt: new Date(start + 60_000).toISOString() };
    expect(canRetainTronClassSnapshotAfterCourseRead(scope, connection, 12, incoming)).toBe(true);
    expect(readTronClassSnapshot(scope, connection)).toEqual(original);
    expect(getTronClassSnapshotRemainingMs(scope, original)).toBe(before);
    expect(readTronClassSnapshot(scope, connection)?.homework).toHaveLength(2);
  });

  it('allows a confirmed empty course without treating a course-only result as an overview', () => {
    const original = { ...overview(), homework: [homework(13)] };
    publishTronClassSnapshot(scope, revision, original, 'all');
    expect(canRetainTronClassSnapshotAfterCourseRead(scope, connection, 12, { ...detail(), homework: [] })).toBe(true);
    clearTronClassSnapshotContinuity();
    expect(publishTronClassSnapshot(scope, revision, detail(), 'course')).toBe(false);
    expect(canRetainTronClassSnapshotAfterCourseRead(scope, connection, 12, detail())).toBe(false);
    expect(readTronClassSnapshot(scope, connection)).toBeNull();
  });

  it.each([
    { submitted: true }, { submitted: null }, { title: '更新作業' }, { description: '老師更新要求' },
    { deadline: '2026-12-12T12:00:00.000Z' }, { deadlineLabel: '期限更新' },
  ])('requires a new overview after a task changes: %j', patch => {
    publishTronClassSnapshot(scope, revision, overview(), 'all');
    expect(canRetainTronClassSnapshotAfterCourseRead(scope, connection, 12, {
      ...detail(), homework: [{ ...homework(12), ...patch }],
    })).toBe(false);
  });

  it.each(['added', 'removed', 'duplicate', 'cross-course'])('rejects %s homework coverage', change => {
    publishTronClassSnapshot(scope, revision, overview(), 'all');
    const rows = change === 'added' ? [homework(12), { ...homework(12), id: 52 }]
      : change === 'removed' ? [] : change === 'duplicate' ? [homework(12), homework(12)] : [homework(12), homework(13)];
    expect(canRetainTronClassSnapshotAfterCourseRead(scope, connection, 12, { ...detail(), homework: rows })).toBe(false);
  });

  it.each([
    { courseRole: 'teacher' }, { courseRole: 'unknown' }, { courseRole: undefined },
    { schedule: '每週四上午' }, { teachers: ['另一位老師'] }, { name: '課名更新' },
  ])('rejects changed or unknown course context: %j', patch => {
    publishTronClassSnapshot(scope, revision, overview(), 'all');
    expect(canRetainTronClassSnapshotAfterCourseRead(scope, connection, 12, {
      ...detail(), courses: [{ ...course(12), ...patch } as ReturnType<typeof course>, course(13)],
    })).toBe(false);
  });

  it.each([[course(12)], [course(12), course(13), course(14)], [course(12), course(12)]])(
    'requires the same complete course directory: %j', (...courses) => {
      publishTronClassSnapshot(scope, revision, overview(), 'all');
      expect(canRetainTronClassSnapshotAfterCourseRead(scope, connection, 12, { ...detail(), courses })).toBe(false);
    },
  );

  it.each(['cached', 'incoming'])('does not reuse incomplete %s coverage', target => {
    const error = { courseId: 12, area: 'homework' as const, message: '尚未完整取得' };
    const cached = target === 'cached' ? { ...overview(), partial: true, errors: [error] } : overview();
    const incoming = target === 'incoming' ? { ...detail(), partial: true, errors: [error] } : detail();
    publishTronClassSnapshot(scope, revision, cached, 'all');
    expect(canRetainTronClassSnapshotAfterCourseRead(scope, connection, 12, incoming)).toBe(false);
  });

  it('does not revive an invalidated or expired snapshot', () => {
    publishTronClassSnapshot(scope, revision, overview(), 'all');
    invalidateTronClassSnapshot(scope);
    expect(canRetainTronClassSnapshotAfterCourseRead(scope, connection, 12, detail())).toBe(false);
    publishTronClassSnapshot(scope, revision, overview(), 'all');
    vi.mocked(Date.now).mockReturnValue(start + 300_000);
    expect(canRetainTronClassSnapshotAfterCourseRead(scope, connection, 12, {
      ...detail(), fetchedAt: new Date(start + 300_000).toISOString(),
    })).toBe(false);
    expect(readTronClassSnapshot(scope, connection)).toBeNull();
  });

  it('does not cross account, session, campus or binding boundaries', () => {
    publishTronClassSnapshot(scope, revision, overview(), 'all');
    for (const other of [{ ...scope, accountId: 'pa_other' }, { ...scope, context: 'new-context' },
      { ...scope, schoolId: 'nthu' }]) {
      expect(canRetainTronClassSnapshotAfterCourseRead(other as TronClassSnapshotScope, connection, 12, detail())).toBe(false);
    }
    expect(canRetainTronClassSnapshotAfterCourseRead(scope, { ...connection, revision: 'b'.repeat(32) }, 12, detail())).toBe(false);
  });
});
