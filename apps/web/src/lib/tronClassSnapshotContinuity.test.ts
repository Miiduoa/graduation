import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TronClassConnection, TronClassSnapshot } from './tronClassIntegrationTypes';
import {
  clearTronClassSnapshotContinuity,
  invalidateTronClassSnapshot,
  publishTronClassSnapshot,
  readTronClassSnapshot,
  TRONCLASS_SNAPSHOT_MAX_AGE_MS,
  type TronClassSnapshotScope,
} from './tronClassSnapshotContinuity';

const now = Date.parse('2026-12-02T08:00:00.000Z');
const revision = 'a'.repeat(32);
const scope: TronClassSnapshotScope = {
  kind: 'platform', accountId: 'account-a', context: 'context-a', schoolId: 'pu',
};
const connection: TronClassConnection = {
  schoolId: 'pu', connected: true, revision, account: 'student-a', userName: '同學',
  expiresAt: new Date(now + 3_600_000).toISOString(),
};

function snapshot(overrides: Partial<TronClassSnapshot> = {}): TronClassSnapshot {
  return {
    revision,
    fetchedAt: new Date(now).toISOString(),
    courses: [{ id: 10, name: '資訊管理', code: 'IM', teachers: ['王老師'], semester: '115-1',
      status: 'ongoing', href: 'https://tronclass.pu.edu.tw/course/10/content' }],
    homework: [{ id: 20, courseId: 10, courseName: '資訊管理', title: '期末作業',
      deadline: null, deadlineLabel: '', submitted: false, description: '作業內容',
      href: 'https://tronclass.pu.edu.tw/course/10/learning-activity/full-screen#/20' }],
    announcements: [{ id: 30, courseId: 10, courseName: '資訊管理', title: '公告',
      content: '公告內容', publishedAt: null, href: 'https://tronclass.pu.edu.tw/course/10', source: 'course' }],
    materials: [{ id: 40, courseId: 10, courseName: '資訊管理', title: '教材', type: 'file',
      href: 'https://tronclass.pu.edu.tw/course/10',
      files: [{ name: '教材.pdf', allowDownload: false, downloadHref: null }] }],
    errors: [],
    partial: false,
    ...overrides,
  };
}

beforeEach(() => {
  clearTronClassSnapshotContinuity();
  vi.useFakeTimers();
  vi.setSystemTime(now);
});
afterEach(() => {
  clearTronClassSnapshotContinuity();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('TronClass display snapshot continuity', () => {
  it('lets another page reuse an all-course read after verifying the same session and binding', () => {
    const value = snapshot();
    expect(publishTronClassSnapshot(scope, revision, value, 'all')).toBe(true);
    expect(readTronClassSnapshot({ ...scope }, { ...connection })).toEqual(value);
  });

  it.each([
    { ...scope, accountId: 'account-b' },
    { ...scope, context: 'new-login-context' },
    { kind: 'firebase', uid: 'account-a', schoolId: 'pu' },
    { ...scope, schoolId: 'nthu' },
  ])('never exposes one session through a different scope: %j', otherScope => {
    publishTronClassSnapshot(scope, revision, snapshot(), 'all');
    expect(readTronClassSnapshot(otherScope as TronClassSnapshotScope, connection)).toBeNull();
    expect(readTronClassSnapshot(scope, connection)?.homework[0].title).toBe('期末作業');
  });

  it('keeps delimiter-bearing identity fields separate', () => {
    const first: TronClassSnapshotScope = { ...scope, accountId: 'one:two', context: 'three' };
    const second: TronClassSnapshotScope = { ...scope, accountId: 'one', context: 'two:three' };
    publishTronClassSnapshot(first, revision, snapshot(), 'all');
    expect(readTronClassSnapshot(second, connection)).toBeNull();
  });

  it('supports a verified Firebase scope without aliasing platform data', () => {
    const firebase: TronClassSnapshotScope = { kind: 'firebase', uid: 'account-a', schoolId: 'pu' };
    expect(publishTronClassSnapshot(firebase, revision, snapshot(), 'all')).toBe(true);
    expect(readTronClassSnapshot(firebase, connection)?.revision).toBe(revision);
    expect(readTronClassSnapshot(scope, connection)).toBeNull();
  });

  it.each([
    null,
    { ...connection, connected: false },
    { ...connection, revision: null },
    { ...connection, revision: 'invalid-revision' },
    { ...connection, revision: 'b'.repeat(32) },
    { ...connection, expiresAt: new Date(now).toISOString() },
    { ...connection, expiresAt: 'unconfirmed' },
    { ...connection, schoolId: 'nthu' },
  ])('discards cached work when fresh connection evidence is unacceptable: %j', result => {
    publishTronClassSnapshot(scope, revision, snapshot(), 'all');
    expect(readTronClassSnapshot(scope, result as TronClassConnection | null)).toBeNull();
    // A later stale status result cannot resurrect the discarded snapshot.
    expect(readTronClassSnapshot(scope, connection)).toBeNull();
  });

  it('accepts a connected binding whose authoritative contract has no expiry', () => {
    publishTronClassSnapshot(scope, revision, snapshot(), 'all');
    expect(readTronClassSnapshot(scope, { ...connection, expiresAt: null })).not.toBeNull();
  });

  it('never substitutes a single-course response for the all-course dashboard', () => {
    expect(publishTronClassSnapshot(scope, revision, snapshot(), 'course')).toBe(false);
    expect(readTronClassSnapshot(scope, connection)).toBeNull();
    const full = snapshot();
    publishTronClassSnapshot(scope, revision, full, 'all');
    publishTronClassSnapshot(scope, revision, snapshot({ courses: [], homework: [] }), 'course');
    expect(readTronClassSnapshot(scope, connection)).toEqual(full);
  });

  it('refuses a successful response from a different requested binding', () => {
    expect(publishTronClassSnapshot(scope, revision, snapshot({ revision: 'b'.repeat(32) }), 'all')).toBe(false);
    expect(publishTronClassSnapshot(scope, 'invalid', snapshot(), 'all')).toBe(false);
    expect(readTronClassSnapshot(scope, connection)).toBeNull();
  });

  it('preserves incomplete-read warnings instead of turning partial data into a completed workload', () => {
    const partial = snapshot({ partial: true, errors: [{ courseId: 10, area: 'homework', message: '作業尚未完整取得' }] });
    publishTronClassSnapshot(scope, revision, partial, 'all');
    expect(readTronClassSnapshot(scope, connection)).toEqual(partial);
  });

  it('expires data by its source timestamp, including a snapshot already old when published', () => {
    const old = snapshot({ fetchedAt: new Date(now - TRONCLASS_SNAPSHOT_MAX_AGE_MS + 1_000).toISOString() });
    expect(publishTronClassSnapshot(scope, revision, old, 'all')).toBe(true);
    vi.setSystemTime(now + 999);
    expect(readTronClassSnapshot(scope, connection)).not.toBeNull();
    vi.setSystemTime(now + 1_000);
    expect(readTronClassSnapshot(scope, connection)).toBeNull();
  });

  it.each(['invalid-time', new Date(now - TRONCLASS_SNAPSHOT_MAX_AGE_MS).toISOString(), new Date(now + 60_001).toISOString()])(
    'does not cache an outdated or implausible source timestamp: %s', fetchedAt => {
      expect(publishTronClassSnapshot(scope, revision, snapshot({ fetchedAt }), 'all')).toBe(false);
      expect(readTronClassSnapshot(scope, connection)).toBeNull();
    },
  );

  it('tolerates one minute of server clock skew without extending memory retention', () => {
    expect(publishTronClassSnapshot(scope, revision, snapshot({ fetchedAt: new Date(now + 60_000).toISOString() }), 'all')).toBe(true);
    vi.setSystemTime(now + TRONCLASS_SNAPSHOT_MAX_AGE_MS - 1);
    expect(readTronClassSnapshot(scope, connection)).not.toBeNull();
    vi.setSystemTime(now + TRONCLASS_SNAPSHOT_MAX_AGE_MS);
    expect(readTronClassSnapshot(scope, connection)).toBeNull();
  });

  it('discards private data after a backwards local clock adjustment even if source time remains plausible', () => {
    expect(publishTronClassSnapshot(scope, revision, snapshot(), 'all')).toBe(true);
    vi.setSystemTime(now - 1_000);
    expect(readTronClassSnapshot(scope, connection)).toBeNull();
    vi.setSystemTime(now);
    expect(readTronClassSnapshot(scope, connection)).toBeNull();
  });

  it('allows a freshly validated response after discarding a cache entry from before a clock rollback', () => {
    expect(publishTronClassSnapshot(scope, revision, snapshot(), 'all')).toBe(true);
    vi.setSystemTime(now - 1_000);
    const fresh = snapshot({ fetchedAt: new Date(now - 1_000).toISOString(), homework: [] });
    expect(publishTronClassSnapshot(scope, revision, fresh, 'all')).toBe(true);
    expect(readTronClassSnapshot(scope, connection)).toEqual(fresh);
  });

  it('does not allow a late older response or equal-time conflicting result to overwrite newer work', () => {
    const newest = snapshot();
    publishTronClassSnapshot(scope, revision, newest, 'all');
    expect(publishTronClassSnapshot(scope, revision, snapshot({ fetchedAt: new Date(now - 1_000).toISOString(), homework: [] }), 'all')).toBe(false);
    expect(publishTronClassSnapshot(scope, revision, snapshot({ homework: [] }), 'all')).toBe(false);
    expect(readTronClassSnapshot(scope, connection)).toEqual(newest);
  });

  it('detaches input and output records, including teacher, file and error lists', () => {
    const value = snapshot({ partial: true, errors: [{ courseId: 10, area: 'materials', message: '原始錯誤' }] });
    const expected = snapshot({ partial: true, errors: [{ courseId: 10, area: 'materials', message: '原始錯誤' }] });
    publishTronClassSnapshot(scope, revision, value, 'all');
    value.courses[0].teachers.push('外來教師');
    value.homework[0].submitted = true;
    value.announcements[0].content = '已變更';
    value.materials[0].files[0].allowDownload = true;
    value.errors[0].message = '已變更';
    const firstRead = readTronClassSnapshot(scope, connection)!;
    expect(firstRead).toEqual(expected);
    firstRead.courses[0].teachers.length = 0;
    firstRead.homework.length = 0;
    firstRead.materials[0].files[0].name = '其他.pdf';
    firstRead.errors.length = 0;
    expect(readTronClassSnapshot(scope, connection)).toEqual(expected);
  });

  it('forgets the oldest scope after the bounded number of retained sessions', () => {
    for (let index = 0; index < 9; index++) {
      publishTronClassSnapshot({ ...scope, context: `context-${index}` }, revision, snapshot(), 'all');
    }
    expect(readTronClassSnapshot({ ...scope, context: 'context-0' }, connection)).toBeNull();
    expect(readTronClassSnapshot({ ...scope, context: 'context-1' }, connection)).not.toBeNull();
    expect(readTronClassSnapshot({ ...scope, context: 'context-8' }, connection)).not.toBeNull();
  });

  it('invalidates one session without exposing or modifying another', () => {
    const other = { ...scope, context: 'context-b' };
    publishTronClassSnapshot(scope, revision, snapshot(), 'all');
    publishTronClassSnapshot(other, revision, snapshot(), 'all');
    invalidateTronClassSnapshot(scope);
    expect(readTronClassSnapshot(scope, connection)).toBeNull();
    expect(readTronClassSnapshot(other, connection)).not.toBeNull();
    clearTronClassSnapshotContinuity();
    expect(readTronClassSnapshot(other, connection)).toBeNull();
  });

  it('does not retain private data in server rendering', () => {
    vi.stubGlobal('window', undefined);
    expect(publishTronClassSnapshot(scope, revision, snapshot(), 'all')).toBe(false);
    expect(readTronClassSnapshot(scope, connection)).toBeNull();
    vi.unstubAllGlobals();
    expect(readTronClassSnapshot(scope, connection)).toBeNull();
  });
});
