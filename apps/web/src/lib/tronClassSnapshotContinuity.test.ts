import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TronClassAnnouncementDigest } from '@campus/shared/src/tronClassAnnouncementDigest';
import type { TronClassConnection, TronClassSnapshot } from './tronClassIntegrationTypes';
import {
  captureTronClassSnapshotGuard,
  claimTronClassAnnouncementRead,
  claimTronClassAutoSync,
  clearTronClassSnapshotContinuity,
  getTronClassAnnouncementsRemainingMs,
  isTronClassAnnouncementReadInFlight,
  publishTronClassAnnouncements,
  readTronClassAnnouncements,
  shareTronClassAnnouncementRead,
  TRONCLASS_ANNOUNCEMENT_INTERVAL_MS,
  invalidateTronClassSnapshot,
  getTronClassSnapshotRemainingMs,
  isCurrentTronClassSnapshot,
  notifyTronClassConnectionSettled,
  publishTronClassSnapshot,
  readTronClassSnapshot,
  subscribeTronClassSnapshotInvalidation,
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
  ])('rejects an unverified read without evicting a current snapshot: %j', result => {
    publishTronClassSnapshot(scope, revision, snapshot(), 'all');
    expect(readTronClassSnapshot(scope, result as TronClassConnection | null)).toBeNull();
    expect(readTronClassSnapshot(scope, connection)).toEqual(snapshot());
    // A caller with current revocation evidence explicitly invalidates the scope.
    invalidateTronClassSnapshot(scope);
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

  it.each([-30_000, 30_000])('bounds the remaining display lifetime by both clocks (%i ms source skew)', skew => {
    const value = snapshot({ fetchedAt: new Date(now + skew).toISOString() });
    const lifetime = TRONCLASS_SNAPSHOT_MAX_AGE_MS + Math.min(0, skew);
    expect(publishTronClassSnapshot(scope, revision, value, 'all')).toBe(true);
    vi.setSystemTime(now + 15_000);
    expect(getTronClassSnapshotRemainingMs(scope, value)).toBe(lifetime - 15_000);
    vi.setSystemTime(now + lifetime - 1);
    expect(getTronClassSnapshotRemainingMs(scope, value)).toBe(1);
    vi.setSystemTime(now + lifetime);
    expect(getTronClassSnapshotRemainingMs(scope, value)).toBeNull();
    expect(readTronClassSnapshot(scope, connection)).toBeNull();
  });

  it('discards private data after a backwards local clock adjustment even if source time remains plausible', () => {
    expect(publishTronClassSnapshot(scope, revision, snapshot(), 'all')).toBe(true);
    vi.setSystemTime(now - 1_000);
    expect(readTronClassSnapshot(scope, connection)).toBeNull();
    vi.setSystemTime(now);
    expect(readTronClassSnapshot(scope, connection)).toBeNull();
  });

  it.each([-1_000, TRONCLASS_SNAPSHOT_MAX_AGE_MS])(
    'does not resurrect a snapshot rejected by a passive check after clock adjustment %i', offset => {
      const value = snapshot();
      const guard = captureTronClassSnapshotGuard(scope);
      expect(publishTronClassSnapshot(scope, revision, value, 'all')).toBe(true);
      vi.setSystemTime(now + offset);
      expect(isCurrentTronClassSnapshot(scope, value)).toBe(false);
      vi.setSystemTime(now);
      expect(isCurrentTronClassSnapshot(scope, value)).toBe(false);
      expect(readTronClassSnapshot(scope, connection)).toBeNull();
      expect(guard()).toBe(true);
    },
  );

  it('does not evict a fresh replacement or another scope during a passive check', () => {
    const old = snapshot();
    const replacement = snapshot({ revision: 'b'.repeat(32), fetchedAt: new Date(now + 1).toISOString() });
    const other = { ...scope, accountId: 'account-b' };
    publishTronClassSnapshot(scope, replacement.revision, replacement, 'all');
    publishTronClassSnapshot(other, revision, old, 'all');
    expect(isCurrentTronClassSnapshot(scope, old)).toBe(false);
    expect(isCurrentTronClassSnapshot(scope, replacement)).toBe(true);
    vi.setSystemTime(now - 1_000);
    expect(isCurrentTronClassSnapshot(scope, replacement)).toBe(false);
    vi.setSystemTime(now);
    expect(isCurrentTronClassSnapshot(other, old)).toBe(true);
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

  it('does not let an older binding read evict the replacement snapshot', () => {
    const replacementRevision = 'b'.repeat(32);
    const replacement = snapshot({ revision: replacementRevision });
    publishTronClassSnapshot(scope, replacementRevision, replacement, 'all');

    expect(readTronClassSnapshot(scope, connection)).toBeNull();
    expect(readTronClassSnapshot(scope, { ...connection, revision: replacementRevision })).toEqual(replacement);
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

  it.each(['scope invalidation', 'logout clear'])(
    'never revives an old request guard after %s and recapturing the same scope', reason => {
      const oldRequest = captureTronClassSnapshotGuard(scope);
      expect(oldRequest()).toBe(true);

      if (reason === 'logout clear') clearTronClassSnapshotContinuity();
      else invalidateTronClassSnapshot(scope);
      expect(oldRequest()).toBe(false);

      const newRequest = captureTronClassSnapshotGuard({ ...scope });
      expect(newRequest()).toBe(true);
      expect(oldRequest()).toBe(false);
      invalidateTronClassSnapshot({ ...scope });
      expect(newRequest()).toBe(false);
      expect(oldRequest()).toBe(false);
    },
  );

  it('retires guards for equivalent scopes while preserving another login context', () => {
    const original = captureTronClassSnapshotGuard(scope);
    const equivalent = captureTronClassSnapshotGuard({ ...scope });
    const other = captureTronClassSnapshotGuard({ ...scope, context: 'another-login' });

    invalidateTronClassSnapshot({ ...scope });

    expect(original()).toBe(false);
    expect(equivalent()).toBe(false);
    expect(other()).toBe(true);
  });

  it('notifies external same-scope consumers synchronously and stops after unsubscribe', () => {
    const origin = vi.fn();
    const external = vi.fn();
    const unrelated = vi.fn();
    const stopOrigin = subscribeTronClassSnapshotInvalidation(scope, origin);
    const stopExternal = subscribeTronClassSnapshotInvalidation({ ...scope }, external);
    const stopUnrelated = subscribeTronClassSnapshotInvalidation({ ...scope, context: 'another-login' }, unrelated);
    try {
      invalidateTronClassSnapshot(scope);
      expect(origin).not.toHaveBeenCalled();
      expect(external).toHaveBeenCalledTimes(1);
      expect(unrelated).not.toHaveBeenCalled();
      stopExternal();
      invalidateTronClassSnapshot(scope);
      expect(external).toHaveBeenCalledTimes(1);

      clearTronClassSnapshotContinuity();
      expect(origin).toHaveBeenCalledTimes(1);
      expect(unrelated).toHaveBeenCalledTimes(1);
      expect(external).toHaveBeenCalledTimes(1);
    } finally {
      stopOrigin();
      stopExternal();
      stopUnrelated();
    }
  });

  it('keeps notifying other views when one subscriber throws on local invalidation or logout', () => {
    const broken = vi.fn(() => { throw new Error('view failed'); });
    const healthy = vi.fn();
    const stopBroken = subscribeTronClassSnapshotInvalidation({ ...scope }, broken);
    const stopHealthy = subscribeTronClassSnapshotInvalidation({ ...scope }, healthy);
    try {
      const guard = captureTronClassSnapshotGuard(scope);
      publishTronClassSnapshot(scope, revision, snapshot(), 'all');
      expect(() => invalidateTronClassSnapshot(scope)).not.toThrow();
      expect(guard()).toBe(false);
      expect(healthy).toHaveBeenCalledExactlyOnceWith('local');
      const nextGuard = captureTronClassSnapshotGuard(scope);
      expect(() => clearTronClassSnapshotContinuity()).not.toThrow();
      expect(nextGuard()).toBe(false);
      expect(healthy).toHaveBeenCalledTimes(2);
    } finally {
      stopBroken();
      stopHealthy();
    }
  });

  it.each(['local', 'logout', 'owner'] as const)(
    'does not deliver an old %s invalidation to a newly mounted view',
    mode => {
      vi.stubGlobal('BroadcastChannel', undefined);
      const target = { ...scope, context: 'target-context' };
      const dispatchScope = mode === 'owner' ? target : scope;
      const laterScope = mode === 'local' ? dispatchScope : { ...scope, context: 'later-context' };
      const newcomer = vi.fn();
      const removed = vi.fn();
      const remaining = vi.fn();
      let stopNew = () => {};
      let stopRemoved = () => {};
      const first = vi.fn(() => {
        stopRemoved();
        stopNew = subscribeTronClassSnapshotInvalidation({ ...laterScope }, newcomer);
      });
      const stopFirst = subscribeTronClassSnapshotInvalidation({ ...dispatchScope }, first);
      stopRemoved = subscribeTronClassSnapshotInvalidation({ ...laterScope }, removed);
      const stopRemaining = subscribeTronClassSnapshotInvalidation({ ...laterScope }, remaining);
      try {
        publishTronClassSnapshot(dispatchScope, revision, snapshot(), 'all');
        publishTronClassSnapshot(laterScope, revision, snapshot(), 'all');
        const oldGuard = captureTronClassSnapshotGuard(laterScope);
        if (mode === 'logout') clearTronClassSnapshotContinuity();
        else if (mode === 'owner') notifyTronClassConnectionSettled(scope);
        else invalidateTronClassSnapshot(scope);
        expect(first).toHaveBeenCalledExactlyOnceWith(mode === 'owner' ? 'remote' : 'local');
        expect(removed).not.toHaveBeenCalled();
        expect(remaining).toHaveBeenCalledTimes(1);
        expect(newcomer).not.toHaveBeenCalled();
        expect(oldGuard()).toBe(false);
        expect(readTronClassSnapshot(laterScope, connection)).toBeNull();
      } finally {
        stopFirst();
        stopRemoved();
        stopRemaining();
        stopNew();
      }
    },
  );

  it('sends only invalidation hints across tabs, scopes them to the owner, and closes unused channels', () => {
    const peers: TestChannel[] = [];
    class TestChannel {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      closed = false;
      constructor(readonly name: string) { peers.push(this); }
      postMessage = vi.fn((data: unknown) => {
        for (const peer of peers) {
          if (peer !== this && peer.name === this.name && !peer.closed) peer.onmessage?.({ data });
        }
      });
      close = vi.fn(() => { this.closed = true; });
    }
    vi.stubGlobal('BroadcastChannel', TestChannel);
    const nextContext = { ...scope, context: 'other-secret-session-context' };
    const otherOwner = { ...scope, accountId: 'different-platform-owner' };
    const otherProvider: TronClassSnapshotScope = { kind: 'firebase', uid: scope.accountId, schoolId: 'pu' };
    const duringNotification = vi.fn();
    const current = vi.fn(() => {
      duringNotification(readTronClassSnapshot(dormant, connection), dormantGuard());
      throw new Error('view failed');
    });
    const sameOwner = vi.fn();
    const unrelated = vi.fn();
    const stopCurrent = subscribeTronClassSnapshotInvalidation(scope, current);
    const stopSameOwner = subscribeTronClassSnapshotInvalidation(nextContext, sameOwner);
    const stopUnrelated = subscribeTronClassSnapshotInvalidation(otherOwner, unrelated);
    const channel = peers[0];
    const remoteTab = new TestChannel(channel.name);
    const guard = captureTronClassSnapshotGuard(scope);
    const unrelatedGuard = captureTronClassSnapshotGuard(otherOwner);
    const otherProviderGuard = captureTronClassSnapshotGuard(otherProvider);
    publishTronClassSnapshot(otherProvider, revision, snapshot(), 'all');
    // An earlier view can unmount while its cache and requests remain in memory.
    const dormant = { ...scope, context: 'dormant-context' };
    const guardOnly = { ...scope, context: 'guard-only-context' };
    const dormantListener = vi.fn();
    const stopDormant = subscribeTronClassSnapshotInvalidation(dormant, dormantListener);
    const dormantGuard = captureTronClassSnapshotGuard(dormant);
    const pendingGuard = captureTronClassSnapshotGuard(guardOnly);
    publishTronClassSnapshot(dormant, revision, snapshot(), 'all');
    stopDormant();
    expect(readTronClassSnapshot(dormant, connection)).toEqual(snapshot());
    expect(dormantGuard()).toBe(true);
    expect(pendingGuard()).toBe(true);
    publishTronClassSnapshot(scope, revision, snapshot(), 'all');
    publishTronClassSnapshot(nextContext, revision, snapshot(), 'all');
    publishTronClassSnapshot(otherOwner, revision, snapshot(), 'all');

    expect(channel.name).not.toContain(scope.context);
    expect(channel.name).not.toContain(nextContext.context);
    expect(guard()).toBe(true);
    remoteTab.postMessage({ revision, snapshot: snapshot() });
    expect(current).not.toHaveBeenCalled();

    remoteTab.postMessage('connection-settled');
    expect(current).toHaveBeenCalledExactlyOnceWith('remote');
    expect(duringNotification).toHaveBeenCalledExactlyOnceWith(null, false);
    expect(sameOwner).toHaveBeenCalledExactlyOnceWith('remote');
    expect(unrelated).not.toHaveBeenCalled();
    expect(guard()).toBe(false);
    expect(unrelatedGuard()).toBe(true);
    expect(dormantGuard()).toBe(false);
    expect(pendingGuard()).toBe(false);
    expect(dormantListener).not.toHaveBeenCalled();
    expect(readTronClassSnapshot(dormant, connection)).toBeNull();
    expect(readTronClassSnapshot(scope, connection)).toBeNull();
    expect(readTronClassSnapshot(nextContext, connection)).toBeNull();
    expect(readTronClassSnapshot(otherOwner, connection)).toEqual(snapshot());
    expect(otherProviderGuard()).toBe(true);
    expect(readTronClassSnapshot(otherProvider, connection)).toEqual(snapshot());
    const replacementGuard = captureTronClassSnapshotGuard(scope);
    expect(replacementGuard()).toBe(true);
    expect(guard()).toBe(false);

    stopCurrent();
    expect(channel.close).not.toHaveBeenCalled();
    stopSameOwner();
    expect(channel.close).toHaveBeenCalledTimes(1);
    stopUnrelated();
    publishTronClassSnapshot(scope, revision, snapshot(), 'all');
    remoteTab.postMessage('connection-settled');
    expect(readTronClassSnapshot(scope, connection)).toEqual(snapshot());

    // An aborted connect may settle after its view and subscription unmount.
    const receiveAfterUnmount = vi.fn();
    remoteTab.onmessage = receiveAfterUnmount;
    notifyTronClassConnectionSettled(scope);
    expect(receiveAfterUnmount).toHaveBeenCalledExactlyOnceWith({ data: 'connection-settled' });
    const temporary = peers.at(-1)!;
    expect(temporary.name).toBe(channel.name);
    expect(temporary.postMessage).toHaveBeenCalledExactlyOnceWith('connection-settled');
    expect(temporary.close).toHaveBeenCalledTimes(1);
    remoteTab.close();

    vi.stubGlobal('BroadcastChannel', undefined);
    expect(() => notifyTronClassConnectionSettled(scope)).not.toThrow();
    vi.stubGlobal('BroadcastChannel', class {
      constructor() { throw new Error('messaging blocked'); }
    });
    expect(() => notifyTronClassConnectionSettled(scope)).not.toThrow();
    const stopBlocked = subscribeTronClassSnapshotInvalidation(scope, vi.fn());
    expect(() => stopBlocked()).not.toThrow();
  });

  it('retires other local login contexts when a binding settles even without BroadcastChannel', () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const sibling = { ...scope, context: 'other-context' };
    const dormant = { ...scope, context: 'dormant-context' };
    const other = { ...scope, accountId: 'account-b' };
    const provider: TronClassSnapshotScope = { kind: 'firebase', uid: scope.accountId, schoolId: 'pu' };
    const guards = [scope, sibling, dormant, other, provider].map(item => {
      publishTronClassSnapshot(item, revision, snapshot(), 'all');
      return captureTronClassSnapshotGuard(item);
    });
    const duringNotification = vi.fn();
    const listener = vi.fn(() => {
      duringNotification(readTronClassSnapshot(dormant, connection), guards[2]());
    });
    const stop = subscribeTronClassSnapshotInvalidation(sibling, listener);
    try {
      notifyTronClassConnectionSettled(scope);
      expect(listener).toHaveBeenCalledExactlyOnceWith('remote');
      expect(duringNotification).toHaveBeenCalledExactlyOnceWith(null, false);
      expect(guards.map(guard => guard())).toEqual([true, false, false, true, true]);
      expect(readTronClassSnapshot(scope, connection)).toEqual(snapshot());
      expect(readTronClassSnapshot(sibling, connection)).toBeNull();
      expect(readTronClassSnapshot(dormant, connection)).toBeNull();
      expect(readTronClassSnapshot(other, connection)).toEqual(snapshot());
      expect(readTronClassSnapshot(provider, connection)).toEqual(snapshot());
    } finally {
      stop();
    }
  });

  it('does not retain private data in server rendering', () => {
    vi.stubGlobal('window', undefined);
    expect(publishTronClassSnapshot(scope, revision, snapshot(), 'all')).toBe(false);
    expect(readTronClassSnapshot(scope, connection)).toBeNull();
    vi.unstubAllGlobals();
    expect(readTronClassSnapshot(scope, connection)).toBeNull();
  });
});

describe('TronClass all-course announcement continuity', () => {
  function digest(overrides: Partial<TronClassAnnouncementDigest> = {}): TronClassAnnouncementDigest {
    return { kind: 'announcements', revision, fetchedAt: new Date(now).toISOString(), errors: [], partial: false,
      announcements: [{ id: 'course:10:30', courseId: 10, courseName: '資訊管理', title: '公告', content: '內容',
        publishedAt: null, href: 'https://tronclass.pu.edu.tw/course/10/content', source: 'course' }], ...overrides };
  }

  it('keeps a digest per scope and binding for the interval, detached from callers', () => {
    const value = digest();
    expect(publishTronClassAnnouncements(scope, revision, value)).toBe(true);
    const read = readTronClassAnnouncements(scope, connection)!;
    expect(read).toEqual(value);
    read.announcements[0].title = '已修改';
    expect(readTronClassAnnouncements(scope, connection)!.announcements[0].title).toBe('公告');
    expect(readTronClassAnnouncements(scope, { ...connection, revision: 'b'.repeat(32) })).toBeNull();
    expect(readTronClassAnnouncements(scope, { ...connection, connected: false })).toBeNull();
    expect(readTronClassAnnouncements({ ...scope, context: 'context-b' }, connection)).toBeNull();
    expect(getTronClassAnnouncementsRemainingMs(scope, value)).toBe(TRONCLASS_ANNOUNCEMENT_INTERVAL_MS);
    vi.setSystemTime(now + TRONCLASS_ANNOUNCEMENT_INTERVAL_MS);
    expect(readTronClassAnnouncements(scope, connection)).toBeNull();
    expect(getTronClassAnnouncementsRemainingMs(scope, value)).toBeNull();
  });

  it('refuses another binding, a stale digest and an older replacement', () => {
    expect(publishTronClassAnnouncements(scope, revision, digest({ revision: 'b'.repeat(32) }))).toBe(false);
    expect(publishTronClassAnnouncements(scope, revision,
      digest({ fetchedAt: new Date(now - TRONCLASS_ANNOUNCEMENT_INTERVAL_MS).toISOString() }))).toBe(false);
    expect(publishTronClassAnnouncements(scope, revision, digest())).toBe(true);
    expect(publishTronClassAnnouncements(scope, revision, digest({ fetchedAt: new Date(now - 1).toISOString(),
      announcements: [] }))).toBe(false);
    expect(readTronClassAnnouncements(scope, connection)!.announcements).toHaveLength(1);
    // A late digest of an older binding does not evict the current one.
    expect(publishTronClassAnnouncements(scope, 'b'.repeat(32), digest({ revision: 'b'.repeat(32),
      fetchedAt: new Date(now - 1).toISOString() }))).toBe(false);
    expect(readTronClassAnnouncements(scope, connection)).not.toBeNull();
  });

  it('claims one automatic read per binding and interval, independent of coursework', () => {
    expect(claimTronClassAnnouncementRead(scope, revision)).toBe(true);
    expect(claimTronClassAnnouncementRead(scope, revision)).toBe(false);
    expect(claimTronClassAutoSync(scope, revision)).toBe(true);
    expect(claimTronClassAnnouncementRead({ ...scope, context: 'context-b' }, revision)).toBe(true);
    vi.setSystemTime(now + TRONCLASS_ANNOUNCEMENT_INTERVAL_MS - 1);
    expect(claimTronClassAnnouncementRead(scope, revision)).toBe(false);
    // A replaced binding may read at once.
    expect(claimTronClassAnnouncementRead(scope, 'b'.repeat(32))).toBe(true);
    vi.setSystemTime(now + 3 * TRONCLASS_ANNOUNCEMENT_INTERVAL_MS);
    expect(claimTronClassAnnouncementRead(scope, revision)).toBe(true);
  });

  it('shares one read between views and stops it once every view has left', async () => {
    let signal!: AbortSignal;
    let finish!: (value: TronClassAnnouncementDigest) => void;
    const start = vi.fn((value: AbortSignal) => { signal = value; return new Promise<TronClassAnnouncementDigest>(resolve => { finish = resolve; }); });
    const first = new AbortController();
    const second = new AbortController();
    const a = shareTronClassAnnouncementRead(scope, revision, start, first.signal);
    const b = shareTronClassAnnouncementRead(scope, revision, start, second.signal);
    expect(start).toHaveBeenCalledOnce();
    expect(isTronClassAnnouncementReadInFlight(scope, revision)).toBe(true);
    first.abort();
    await expect(a).rejects.toBeDefined();
    expect(signal.aborted).toBe(false);
    finish(digest());
    await expect(b).resolves.toEqual(digest());
    expect(isTronClassAnnouncementReadInFlight(scope, revision)).toBe(false);

    const third = new AbortController();
    const c = shareTronClassAnnouncementRead(scope, revision, start, third.signal);
    third.abort();
    await expect(c).rejects.toBeDefined();
    expect(signal.aborted).toBe(true);
  });

  it.each(['invalidation', 'logout'] as const)('drops notices, claims and reads on %s', async (boundary) => {
    let signal!: AbortSignal;
    const pending = shareTronClassAnnouncementRead(scope, revision, value => { signal = value; return new Promise(() => {}); },
      new AbortController().signal);
    pending.catch(() => {});
    publishTronClassAnnouncements(scope, revision, digest());
    claimTronClassAnnouncementRead(scope, revision);
    if (boundary === 'invalidation') invalidateTronClassSnapshot(scope);
    else clearTronClassSnapshotContinuity();
    expect(signal.aborted).toBe(true);
    expect(readTronClassAnnouncements(scope, connection)).toBeNull();
    expect(isTronClassAnnouncementReadInFlight(scope, revision)).toBe(false);
    expect(claimTronClassAnnouncementRead(scope, revision)).toBe(true);
  });

  it('does not keep notices in server rendering', () => {
    vi.stubGlobal('window', undefined);
    expect(publishTronClassAnnouncements(scope, revision, digest())).toBe(false);
    expect(claimTronClassAnnouncementRead(scope, revision)).toBe(false);
    vi.unstubAllGlobals();
    expect(readTronClassAnnouncements(scope, connection)).toBeNull();
  });
});
