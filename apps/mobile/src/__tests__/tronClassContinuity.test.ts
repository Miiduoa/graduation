import { NuniError } from '@campus/shared/src/nuni';
import { Platform } from 'react-native';
import type { NativeTronClassClient } from '../services/tronClassIntegration';
import type {
  TronClassAnnouncementDigest,
  TronClassConnection,
  TronClassSnapshot,
} from '../services/tronClassIntegrationTypes';
import {
  claimTronClassAutoAnnouncements,
  claimTronClassAutoSync,
  clearTronClassCoursework,
  onTronClassReconnected,
  publishTronClassAnnouncements,
  publishTronClassConnection,
  publishTronClassSnapshot,
  readTronClassAnnouncements,
  readTronClassCoursework,
  shareTronClassAnnouncements,
  shareTronClassSync,
  TRONCLASS_ANNOUNCEMENTS_MAX_AGE_MS,
  TRONCLASS_AUTO_ANNOUNCEMENTS_INTERVAL_MS,
  TRONCLASS_AUTO_SYNC_INTERVAL_MS,
  TRONCLASS_SNAPSHOT_MAX_AGE_MS,
} from '../services/tronClassCourseworkStore';
import {
  forgetTronClassLogin,
  hasRememberedTronClassLogin,
  isTronClassLoginMemoryAvailable,
  readRememberedTronClassLogin,
  rememberTronClassLogin,
  setTronClassRememberChoice,
  TRONCLASS_REMEMBERED_LOGIN_KEY,
  TRONCLASS_REMEMBERED_LOGIN_MAX_AGE_MS,
} from '../services/tronClassRememberedLogin';
import {
  resetTronClassAutoReconnect,
  TRONCLASS_AUTO_RECONNECT_INTERVAL_MS,
  withTronClassContinuity,
} from '../services/tronClassContinuity';

const mockKeychain = new Map<string, { value: string; options?: unknown }>();
const mockSecure = { available: true };
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'when-unlocked-this-device-only',
  isAvailableAsync: jest.fn(async () => mockSecure.available),
  getItemAsync: jest.fn(async (key: string) => mockKeychain.get(key)?.value ?? null),
  setItemAsync: jest.fn(async (key: string, value: string, options?: unknown) => {
    mockKeychain.set(key, { value, options });
  }),
  deleteItemAsync: jest.fn(async (key: string) => { mockKeychain.delete(key); }),
}));

const OWNER = 'firebase:student-a';
const OLD = 'a'.repeat(32);
const NEW = 'c'.repeat(32);
const NOW = Date.parse('2026-12-07T08:00:00.000Z');
const connected = (revision = OLD): TronClassConnection => ({
  schoolId: 'pu', connected: true, revision, account: '410123456', userName: '王同學',
  expiresAt: new Date(NOW + 3 * 24 * 3600_000).toISOString(), studentKey: 'b'.repeat(64),
});
const expired = (): TronClassConnection => ({ ...connected(), connected: false, studentKey: null });
const unlinked = (): TronClassConnection => ({ ...expired(), account: null, userName: null });
const snapshot = (revision = OLD, fetchedAt = new Date(NOW).toISOString()): TronClassSnapshot => ({
  kind: 'snapshot', revision, fetchedAt, courses: [], homework: [], announcements: [], materials: [],
  errors: [], partial: false,
} as unknown as TronClassSnapshot);

const digest = (revision = OLD, fetchedAt = new Date(NOW).toISOString(), partial = false): TronClassAnnouncementDigest => ({
  kind: 'announcements', revision, fetchedAt, partial, errors: [],
  announcements: [{ id: 'course:7:1', courseId: 7, courseName: '資料結構', title: '期中考範圍', content: '第一到五章',
    publishedAt: new Date(NOW - 3600_000).toISOString(), href: 'https://tronclass.pu.edu.tw/course/7/content', source: 'course' }],
});

function client(overrides: Partial<Record<'status' | 'connect' | 'disconnect' | 'courses' | 'sync' | 'announcements', jest.Mock>> = {}) {
  const base = {
    owner: OWNER,
    isCurrent: jest.fn(() => true),
    status: jest.fn(async () => connected()),
    connect: jest.fn(async () => connected(NEW)),
    disconnect: jest.fn(async () => unlinked()),
    courses: jest.fn(async () => ({ kind: 'course-index', revision: OLD })),
    sync: jest.fn(async (revision: string) => snapshot(revision)),
    announcements: jest.fn(async (revision: string) => digest(revision)),
    ...overrides,
  };
  return { base, wrapped: withTronClassContinuity(base as unknown as NativeTronClassClient) };
}

beforeEach(async () => {
  jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'nextTick', 'queueMicrotask'] });
  jest.setSystemTime(NOW);
  Platform.OS = 'ios';
  mockSecure.available = true;
  mockKeychain.clear();
  clearTronClassCoursework();
  resetTronClassAutoReconnect();
  await forgetTronClassLogin();
});
afterEach(() => jest.useRealTimers());

describe('shared coursework store', () => {
  test('shares one connection and all-course read across views, scoped to the owner', () => {
    publishTronClassConnection(OWNER, connected());
    publishTronClassSnapshot(OWNER, snapshot());
    expect(readTronClassCoursework(OWNER).snapshot?.revision).toBe(OLD);
    expect(readTronClassCoursework('firebase:other')).toEqual({ connection: null, snapshot: null });
    publishTronClassConnection('firebase:other', connected());
    expect(readTronClassCoursework(OWNER)).toEqual({ connection: null, snapshot: null });
  });

  test('drops coursework on a new revision, an expired connection, age or sign-out', () => {
    publishTronClassConnection(OWNER, connected());
    publishTronClassSnapshot(OWNER, snapshot());
    publishTronClassConnection(OWNER, connected(NEW));
    expect(readTronClassCoursework(OWNER).snapshot).toBeNull();
    publishTronClassSnapshot(OWNER, snapshot(OLD));
    expect(readTronClassCoursework(OWNER).snapshot).toBeNull();
    publishTronClassSnapshot(OWNER, snapshot(NEW));
    expect(readTronClassCoursework(OWNER, NOW + TRONCLASS_SNAPSHOT_MAX_AGE_MS + 1).snapshot).toBeNull();
    publishTronClassConnection(OWNER, expired());
    expect(readTronClassCoursework(OWNER).snapshot).toBeNull();
    publishTronClassConnection(OWNER, connected(NEW));
    publishTronClassSnapshot(OWNER, snapshot(NEW));
    clearTronClassCoursework();
    expect(readTronClassCoursework(OWNER)).toEqual({ connection: null, snapshot: null });
  });

  test('does not let an older read replace a newer one', () => {
    publishTronClassConnection(OWNER, connected());
    publishTronClassSnapshot(OWNER, snapshot(OLD, new Date(NOW).toISOString()));
    publishTronClassSnapshot(OWNER, { ...snapshot(OLD, new Date(NOW - 60_000).toISOString()), partial: true });
    expect(readTronClassCoursework(OWNER).snapshot?.partial).toBe(false);
  });

  test('runs one read per binding and throttles automatic reads', async () => {
    let resolve!: (value: TronClassSnapshot) => void;
    const start = jest.fn(() => new Promise<TronClassSnapshot>((done) => { resolve = done; }));
    const first = shareTronClassSync(OWNER, OLD, start);
    const second = shareTronClassSync(OWNER, OLD, start);
    resolve(snapshot());
    await expect(Promise.all([first, second])).resolves.toHaveLength(2);
    expect(start).toHaveBeenCalledTimes(1);
    expect(claimTronClassAutoSync(OWNER, OLD)).toBe(true);
    expect(claimTronClassAutoSync(OWNER, OLD)).toBe(false);
    expect(claimTronClassAutoSync(OWNER, NEW)).toBe(true);
    expect(claimTronClassAutoSync(OWNER, NEW, NOW + TRONCLASS_AUTO_SYNC_INTERVAL_MS)).toBe(true);
  });
});

describe('shared announcement digest', () => {
  test('is kept for one owner beside the coursework, for its own display window', () => {
    publishTronClassConnection(OWNER, connected());
    publishTronClassSnapshot(OWNER, snapshot());
    publishTronClassAnnouncements(OWNER, digest());
    expect(readTronClassAnnouncements(OWNER)?.revision).toBe(OLD);
    expect(readTronClassAnnouncements(null)).toBeNull();
    expect(readTronClassAnnouncements('firebase:other')).toBeNull();
    // Announcements outlive the coursework window but not their own.
    const later = NOW + TRONCLASS_SNAPSHOT_MAX_AGE_MS + 1;
    expect(readTronClassCoursework(OWNER, later).snapshot).toBeNull();
    expect(readTronClassAnnouncements(OWNER, later)).not.toBeNull();
    expect(readTronClassAnnouncements(OWNER, NOW + TRONCLASS_ANNOUNCEMENTS_MAX_AGE_MS)).not.toBeNull();
    expect(readTronClassAnnouncements(OWNER, NOW + TRONCLASS_ANNOUNCEMENTS_MAX_AGE_MS + 1)).toBeNull();
    // Another owner replaces the whole entry.
    publishTronClassConnection('firebase:other', connected());
    expect(readTronClassAnnouncements('firebase:other')).toBeNull();
    publishTronClassConnection(OWNER, connected());
    expect(readTronClassAnnouncements(OWNER)).toBeNull();
  });

  test('is dropped on a new revision, an expired or unlinked connection, and sign-out', () => {
    publishTronClassConnection(OWNER, connected());
    publishTronClassAnnouncements(OWNER, digest());
    publishTronClassConnection(OWNER, connected(NEW));
    expect(readTronClassAnnouncements(OWNER)).toBeNull();
    // A late digest of the replaced binding is never accepted.
    publishTronClassAnnouncements(OWNER, digest(OLD));
    expect(readTronClassAnnouncements(OWNER)).toBeNull();
    publishTronClassAnnouncements(OWNER, digest(NEW));
    expect(readTronClassAnnouncements(OWNER)?.revision).toBe(NEW);
    publishTronClassConnection(OWNER, expired());
    expect(readTronClassAnnouncements(OWNER)).toBeNull();
    publishTronClassConnection(OWNER, connected(NEW));
    expect(readTronClassAnnouncements(OWNER)).toBeNull();
    publishTronClassAnnouncements(OWNER, digest(NEW));
    publishTronClassConnection(OWNER, unlinked());
    expect(readTronClassAnnouncements(OWNER)).toBeNull();
    publishTronClassConnection(OWNER, connected(NEW));
    publishTronClassAnnouncements(OWNER, digest(NEW));
    clearTronClassCoursework();
    expect(readTronClassAnnouncements(OWNER)).toBeNull();
  });

  test('a digest read before any status check shows only once the same live binding is known', () => {
    publishTronClassAnnouncements(OWNER, digest());
    expect(readTronClassAnnouncements(OWNER)).toBeNull();
    publishTronClassConnection(OWNER, connected());
    expect(readTronClassAnnouncements(OWNER)?.revision).toBe(OLD);
  });

  test('does not let an older read replace a newer one', () => {
    publishTronClassConnection(OWNER, connected());
    publishTronClassAnnouncements(OWNER, digest(OLD, new Date(NOW).toISOString()));
    publishTronClassAnnouncements(OWNER, digest(OLD, new Date(NOW - 60_000).toISOString(), true));
    expect(readTronClassAnnouncements(OWNER)?.partial).toBe(false);
    publishTronClassAnnouncements(OWNER, digest(OLD, new Date(NOW + 60_000).toISOString(), true));
    expect(readTronClassAnnouncements(OWNER)?.partial).toBe(true);
  });

  test('runs one read per binding, apart from the coursework read', async () => {
    let resolve!: (value: TronClassAnnouncementDigest) => void;
    const start = jest.fn(() => new Promise<TronClassAnnouncementDigest>((done) => { resolve = done; }));
    const first = shareTronClassAnnouncements(OWNER, OLD, start);
    const second = shareTronClassAnnouncements(OWNER, OLD, start);
    const sync = jest.fn(async () => snapshot());
    await shareTronClassSync(OWNER, OLD, sync);
    expect(sync).toHaveBeenCalledTimes(1);
    resolve(digest());
    const [one, two] = await Promise.all([first, second]);
    expect(two).toBe(one);
    expect(start).toHaveBeenCalledTimes(1);
    // A settled read is not reused; the next caller starts a new one.
    await shareTronClassAnnouncements(OWNER, OLD, async () => digest());
    expect(start).toHaveBeenCalledTimes(1);
    const failing = jest.fn(async () => { throw new NuniError(429, 'TRONCLASS_RATE_LIMITED'); });
    await expect(shareTronClassAnnouncements(OWNER, NEW, failing)).rejects.toMatchObject({ code: 'TRONCLASS_RATE_LIMITED' });
    await expect(shareTronClassAnnouncements(OWNER, NEW, async () => digest(NEW))).resolves.toMatchObject({ revision: NEW });
  });

  test('limits automatic reads to one per binding every 10 minutes', () => {
    expect(claimTronClassAutoAnnouncements(OWNER, OLD)).toBe(true);
    expect(claimTronClassAutoAnnouncements(OWNER, OLD)).toBe(false);
    // Separate from the coursework throttle.
    expect(claimTronClassAutoSync(OWNER, OLD)).toBe(true);
    expect(claimTronClassAutoAnnouncements(OWNER, OLD, NOW + TRONCLASS_AUTO_SYNC_INTERVAL_MS)).toBe(false);
    expect(claimTronClassAutoAnnouncements(OWNER, OLD, NOW + TRONCLASS_AUTO_ANNOUNCEMENTS_INTERVAL_MS - 1)).toBe(false);
    expect(claimTronClassAutoAnnouncements(OWNER, OLD, NOW + TRONCLASS_AUTO_ANNOUNCEMENTS_INTERVAL_MS)).toBe(true);
    expect(claimTronClassAutoAnnouncements(OWNER, NEW)).toBe(true);
    clearTronClassCoursework();
    expect(claimTronClassAutoAnnouncements(OWNER, NEW)).toBe(true);
    publishTronClassConnection('firebase:other', connected());
    expect(claimTronClassAutoAnnouncements(OWNER, NEW)).toBe(true);
  });
});

describe('remembered school login', () => {
  test('is kept only in the device keychain, for one owner and account', async () => {
    expect(await rememberTronClassLogin(OWNER, '410123456', 'secret')).toBe(true);
    const stored = mockKeychain.get(TRONCLASS_REMEMBERED_LOGIN_KEY)!;
    expect(stored.options).toEqual({ keychainAccessible: 'when-unlocked-this-device-only' });
    expect(await readRememberedTronClassLogin(OWNER, '410123456')).toEqual({ account: '410123456', password: 'secret' });
    expect(await readRememberedTronClassLogin('firebase:other')).toBeNull();
    expect(await hasRememberedTronClassLogin(OWNER)).toBe(true);
    // A different bound school account means the saved login no longer applies.
    expect(await readRememberedTronClassLogin(OWNER, '410999999')).toBeNull();
    expect(mockKeychain.has(TRONCLASS_REMEMBERED_LOGIN_KEY)).toBe(false);
  });

  test('expires and has no fallback outside a native keychain', async () => {
    await rememberTronClassLogin(OWNER, '410123456', 'secret');
    jest.setSystemTime(NOW + TRONCLASS_REMEMBERED_LOGIN_MAX_AGE_MS);
    expect(await readRememberedTronClassLogin(OWNER)).toBeNull();
    mockSecure.available = false;
    expect(await isTronClassLoginMemoryAvailable()).toBe(false);
    expect(await rememberTronClassLogin(OWNER, '410123456', 'secret')).toBe(false);
    mockSecure.available = true;
    Platform.OS = 'web';
    expect(await rememberTronClassLogin(OWNER, '410123456', 'secret')).toBe(false);
    expect(mockKeychain.size).toBe(0);
  });

  test('forgetting for another owner keeps this owner\'s login; sign-out forgets any', async () => {
    await rememberTronClassLogin(OWNER, '410123456', 'secret');
    await forgetTronClassLogin('firebase:other');
    expect(await hasRememberedTronClassLogin(OWNER)).toBe(true);
    await forgetTronClassLogin();
    expect(mockKeychain.size).toBe(0);
  });
});

describe('continuity wrapper', () => {
  test('publishes the connection and all-course reads, not single-course reads', async () => {
    const { wrapped } = client();
    await wrapped.status();
    await wrapped.sync(OLD, 7);
    expect(readTronClassCoursework(OWNER).snapshot).toBeNull();
    await wrapped.sync(OLD);
    expect(readTronClassCoursework(OWNER).snapshot?.revision).toBe(OLD);
  });

  test('publishes announcement digests for the current owner only', async () => {
    const { wrapped, base } = client();
    await wrapped.status();
    await expect(wrapped.announcements(OLD)).resolves.toMatchObject({ kind: 'announcements' });
    expect(base.announcements).toHaveBeenCalledWith(OLD);
    expect(readTronClassAnnouncements(OWNER)?.revision).toBe(OLD);
    clearTronClassCoursework();
    const stale = client();
    await stale.wrapped.status();
    stale.base.isCurrent.mockReturnValue(false);
    await stale.wrapped.announcements(OLD);
    expect(readTronClassAnnouncements(OWNER)).toBeNull();
  });

  test('reconnects after the school rejects an announcement read, without replaying it', async () => {
    await rememberTronClassLogin(OWNER, '410123456', 'secret');
    const announcements = jest.fn(async () => { throw new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'); });
    const connect = jest.fn(async () => connected(NEW));
    const heard = jest.fn();
    const stop = onTronClassReconnected(OWNER, heard);
    const { wrapped } = client({ announcements, connect, status: jest.fn(async () => expired()) });
    await expect(wrapped.announcements(OLD)).rejects.toMatchObject({ code: 'TRONCLASS_RECONNECT_REQUIRED' });
    for (let turn = 0; turn < 10 && !heard.mock.calls.length; turn += 1) await Promise.resolve();
    expect(connect).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(announcements).toHaveBeenCalledTimes(1);
    stop();
  });

  test('other announcement failures neither reconnect nor publish', async () => {
    await rememberTronClassLogin(OWNER, '410123456', 'secret');
    const status = jest.fn(async () => connected());
    const announcements = jest.fn(async () => { throw new NuniError(429, 'TRONCLASS_RATE_LIMITED'); });
    const { wrapped } = client({ announcements, status });
    await expect(wrapped.announcements(OLD)).rejects.toMatchObject({ code: 'TRONCLASS_RATE_LIMITED' });
    await Promise.resolve();
    expect(status).not.toHaveBeenCalled();
    expect(readTronClassAnnouncements(OWNER)).toBeNull();
  });

  test('remembers a login only when chosen, and unlinking forgets it', async () => {
    const { wrapped } = client({ connect: jest.fn(async () => connected(NEW)) });
    await wrapped.connect('410123456', 'secret', OLD);
    expect(mockKeychain.size).toBe(0);
    setTronClassRememberChoice(OWNER, true);
    await wrapped.connect('410123456', 'secret', OLD);
    expect(await readRememberedTronClassLogin(OWNER)).toEqual({ account: '410123456', password: 'secret' });
    setTronClassRememberChoice(OWNER, false);
    await wrapped.connect('410123456', 'secret', NEW);
    expect(mockKeychain.size).toBe(0);
    setTronClassRememberChoice(OWNER, true);
    await wrapped.connect('410123456', 'secret', NEW);
    await wrapped.disconnect(NEW);
    expect(mockKeychain.size).toBe(0);
  });

  test('reconnects an expired connection from the remembered login once', async () => {
    await rememberTronClassLogin(OWNER, '410123456', 'secret');
    const connect = jest.fn(async () => connected(NEW));
    const { wrapped } = client({ status: jest.fn(async () => expired()), connect });
    const heard = jest.fn();
    const stop = onTronClassReconnected(OWNER, heard);
    await expect(wrapped.status()).resolves.toMatchObject({ connected: true, revision: NEW });
    expect(connect).toHaveBeenCalledWith('410123456', 'secret', OLD);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(readTronClassCoursework(OWNER).connection?.revision).toBe(NEW);
    stop();
  });

  test('never reconnects an unlinked connection or without a remembered login', async () => {
    const connect = jest.fn(async () => connected(NEW));
    const { wrapped } = client({ status: jest.fn(async () => expired()), connect });
    await expect(wrapped.status()).resolves.toMatchObject({ connected: false });
    await rememberTronClassLogin(OWNER, '410123456', 'secret');
    const unlinkedClient = client({ status: jest.fn(async () => unlinked()), connect });
    await expect(unlinkedClient.wrapped.status()).resolves.toMatchObject({ connected: false });
    expect(connect).not.toHaveBeenCalled();
  });

  test('forgets a rejected password and limits silent attempts', async () => {
    await rememberTronClassLogin(OWNER, '410123456', 'secret');
    const connect = jest.fn(async () => { throw new NuniError(401, 'TRONCLASS_INVALID_CREDENTIALS'); });
    const { wrapped } = client({ status: jest.fn(async () => expired()), connect });
    await expect(wrapped.status()).resolves.toMatchObject({ connected: false });
    expect(mockKeychain.size).toBe(0);

    await rememberTronClassLogin(OWNER, '410123456', 'secret');
    connect.mockImplementation(async () => { throw new NuniError(502, 'TRONCLASS_LOGIN_UNAVAILABLE'); });
    resetTronClassAutoReconnect();
    await wrapped.status();
    await wrapped.status();
    expect(connect).toHaveBeenCalledTimes(2);
    expect(mockKeychain.size).toBe(1);
    jest.setSystemTime(NOW + TRONCLASS_AUTO_RECONNECT_INTERVAL_MS);
    await wrapped.status();
    expect(connect).toHaveBeenCalledTimes(3);
  });

  test('reconnects after the school rejects a read, without replaying the read', async () => {
    await rememberTronClassLogin(OWNER, '410123456', 'secret');
    const sync = jest.fn(async () => { throw new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'); });
    const connect = jest.fn(async () => connected(NEW));
    const heard = jest.fn();
    const stop = onTronClassReconnected(OWNER, heard);
    const { wrapped } = client({ sync, connect, status: jest.fn(async () => expired()) });
    await expect(wrapped.sync(OLD)).rejects.toMatchObject({ code: 'TRONCLASS_RECONNECT_REQUIRED' });
    for (let turn = 0; turn < 10 && !heard.mock.calls.length; turn += 1) await Promise.resolve();
    expect(connect).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(sync).toHaveBeenCalledTimes(1);
    stop();
  });

  test('does nothing for a replaced owner session', async () => {
    await rememberTronClassLogin(OWNER, '410123456', 'secret');
    const connect = jest.fn(async () => connected(NEW));
    const { base, wrapped } = client({ status: jest.fn(async () => expired()), connect });
    base.isCurrent.mockReturnValue(false);
    await wrapped.status();
    expect(connect).not.toHaveBeenCalled();
    expect(readTronClassCoursework(OWNER).connection).toBeNull();
  });
});
