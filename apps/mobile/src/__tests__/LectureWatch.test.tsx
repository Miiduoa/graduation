import React from 'react';
import { AppState } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { type PersonalImportRecord } from '@campus/shared';
import { lectureFitsAvailability, type StoredLectureWatch } from '@campus/shared/src/lectureWatch';
import { changeLectureWatch, refreshLectureWatch } from '../features/lectureWatches';
import { LectureWatchSyncBridge } from '../components/LectureWatchSyncBridge';
import { askCampusAssistant } from '../features/campusAssistant';
import { AssistantServiceReply } from '../screens/AssistantServiceReply';
import { LectureWatchEditor } from '../screens/LectureWatchEditor';
import {
  personalImportStorageKey,
  snapshotPersonalImports,
  mutatePersonalImportLedger,
} from '../services/personalImports';
import { notifyTimetableChanged } from '../widgets/timetableChanges';

const mockState = { uid: 'alice', owner: 'firebase:alice', schoolId: 'tw-pu' };
const mockSnapshot = jest.fn();
const mockRead = jest.fn();
const mockBeforeGet = jest.fn();
const mockSet = jest.fn();
const mockUpdate = jest.fn();
const mockDelete = jest.fn();
const mockTimetable = jest.fn();
const mockScope = () => ({ schoolId: mockState.schoolId, owner: mockState.owner });
const scope = { uid: 'alice', schoolId: 'tw-pu', isCurrent: () => true };
const ref = 'users/alice/lectureWatches/pu';
const window = { weekday: 3, startMinute: 720, endMinute: 1080 };
let cloud: StoredLectureWatch | null;
let deliver: ((snapshot: unknown) => void) | undefined;
let appChange: ((status: string) => void) | undefined;
const topicSnapshot = () => ({
  exists: () => true,
  data: () => ({ topics: ['AI Lab'] }),
  metadata: { fromCache: false, hasPendingWrites: false },
});
const snapshot = (cached = false, pending = false) => ({
  exists: () => cloud !== null,
  data: () => cloud,
  metadata: { fromCache: cached, hasPendingWrites: pending },
});
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: { uid: mockState.uid } }) }));
jest.mock('../state/personalImportScope', () => ({ usePersonalImportScope: () => mockScope() }));
jest.mock('../firebase', () => ({
  getDb: () => ({}),
  isFirebaseMockMode: () => false,
  getAuthInstance: () => ({ currentUser: { uid: mockState.uid } }),
}));
jest.mock('../services/privateFileNonce', () => ({ privateFileNonce: () => 'phone-a' }));
jest.mock('../services/personalTimetable', () => ({
  ...jest.requireActual('../services/personalTimetable'),
  loadOfflinePersonalTimetable: (...args: unknown[]) => mockTimetable(...args),
}));
jest.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...parts: string[]) => parts.join('/'),
  onSnapshot: (...args: unknown[]) => mockSnapshot(...args),
  getDocFromServer: (...args: unknown[]) => mockRead(...args),
  runTransaction: async (_db: unknown, run: (transaction: unknown) => Promise<void>) =>
    run({
      get: async (key: string) => mockBeforeGet(key),
      set: (...args: unknown[]) => mockSet(...args),
      update: (...args: unknown[]) => mockUpdate(...args),
      delete: (...args: unknown[]) => mockDelete(...args),
    }),
  serverTimestamp: () => 'server-time',
}));
const course: PersonalImportRecord = {
  id: 'c1',
  batchId: 'b',
  importedAt: '2026-12-01T00:00:00Z',
  kind: 'timetable',
  schoolId: 'tw-pu',
  title: 'private course',
  academicYear: '115',
  semester: '1',
  dayOfWeek: 1,
  startPeriod: 1,
  endPeriod: 1,
  source: { type: 'paste', rawText: '', line: 1 },
};
const meeting: PersonalImportRecord = {
  id: 'e1',
  batchId: 'b',
  importedAt: '2026-12-01T00:00:00Z',
  kind: 'events',
  schoolId: 'tw-pu',
  title: 'private appointment',
  academicYear: '',
  semester: '',
  date: '2026-12-09',
  startTime: '13:00',
  endTime: '15:00',
  source: { type: 'paste', rawText: '', line: 1 },
};
const putRecords = (records: PersonalImportRecord[]) =>
  mutatePersonalImportLedger(
    mockScope(),
    () => true,
    (ledger) => ({
      ledger: {
        ...ledger,
        records,
        batches: records.length
          ? [{ id: 'b', createdAt: '2026-12-01T00:00:00Z', count: records.length }]
          : [],
      },
      result: undefined,
    }),
    'local',
    { allowNativePrimaryOnly: true },
  );
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 150; i++) await Promise.resolve();
  });
};
const match = () =>
  lectureFitsAvailability(
    cloud,
    Date.parse('2026-12-09T13:15:00+08:00'),
    Date.parse('2026-12-09T14:45:00+08:00'),
  );

beforeEach(async () => {
  jest.useFakeTimers({
    now: new Date('2026-12-05T00:00:00Z'),
    doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'clearImmediate'],
  });
  await AsyncStorage.clear();
  Object.assign(mockState, { uid: 'alice', owner: 'firebase:alice', schoolId: 'tw-pu' });
  cloud = null;
  deliver = undefined;
  jest.clearAllMocks();
  mockTimetable.mockReset().mockResolvedValue(null);
  mockSnapshot.mockImplementation((_key, _options, receive) => {
    if (_key.includes('/settings/')) {
      receive(topicSnapshot());
      return () => {};
    }
    deliver = receive;
    receive(snapshot());
    return () => {
      deliver = undefined;
    };
  });
  mockRead.mockImplementation(async (key: string) =>
    key.includes('/settings/') ? topicSnapshot() : snapshot(),
  );
  mockBeforeGet.mockImplementation(async (key: string) =>
    key.includes('/settings/') ? topicSnapshot() : snapshot(),
  );
  mockSet.mockImplementation((_key, value) => {
    cloud = value;
  });
  mockDelete.mockImplementation(() => {
    cloud = null;
  });
  mockUpdate.mockImplementation((_key, value) => {
    cloud = { ...cloud!, ...value };
  });
  Object.defineProperty(AppState, 'currentState', {
    configurable: true,
    writable: true,
    value: 'active',
  });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_name, listener) => {
    appChange = listener;
    return { remove: jest.fn() };
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('opening a proposed rule does not enroll; explicit save can confirm an empty local calendar without inventing free time', async () => {
  await expect(snapshotPersonalImports(mockScope(), () => true, true)).rejects.toThrow();
  const answer = await askCampusAssistant({
    scope: { uid: 'alice', schoolId: 'tw-pu' },
    isCurrent: () => true,
    mode: 'campus',
    messages: [{ role: 'user', content: '週三下午我有空，又有我關注的講座就提醒我' }],
  });
  if (!answer.serviceSelection) throw new Error('missing lecture draft');
  const props = {
    selection: answer.serviceSelection,
    schoolId: 'tw-pu',
    navigation: { navigate: jest.fn(), getState: () => ({ routeNames: ['NotificationSettings'] }) },
    disabled: false,
    isCurrent: () => true,
  };
  const view = render(<AssistantServiceReply {...props} audience="platform" />);
  expect(view.queryByText('確認啟用講座提醒')).toBeNull();
  view.rerender(<AssistantServiceReply {...props} audience="campus" />);
  await flush();
  expect(view.getByText('確認啟用講座提醒')).toBeTruthy();
  expect(view.getByText('開啟通知設定')).toBeTruthy();
  expect(mockSet).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(view.getByText('確認啟用講座提醒')));
  expect(mockSet).toHaveBeenCalledWith(
    ref,
    expect.objectContaining({
      schoolId: 'pu',
      sourceId: 'phone-a',
      availability: expect.objectContaining({ days: {} }),
    }),
  );
  expect(view.getByText(/目前沒有可核對的空檔/)).toBeTruthy();
  expect(view.getByText(/關閉 App 後.*通知總開關.*公告通知.*啟用推播通知/)).toBeTruthy();
  await expect(snapshotPersonalImports(mockScope(), () => true, true)).resolves.toMatchObject({
    records: [],
  });
  await act(async () => fireEvent.press(view.getByText('停止講座提醒')));
  expect(cloud).toBeNull();
  expect(view.getByText('尚未啟用講座提醒。')).toBeTruthy();
  await refreshLectureWatch(scope);
  expect(mockSet).toHaveBeenCalledTimes(1);
});

test('a provider follows scoped calendar/timetable changes and foreground without sharing source details or claiming an unreadable calendar is free', async () => {
  await putRecords([course]);
  const view = render(<LectureWatchSyncBridge />);
  await flush();
  expect(mockRead).not.toHaveBeenCalled();
  await changeLectureWatch(scope, null, window);
  expect(match()).toBe(true);
  expect(JSON.stringify(cloud)).not.toMatch(/private|appointment|course/);
  await act(async () => {
    await putRecords([course, meeting]);
  });
  await flush();
  expect(match()).toBe(false);
  expect(cloud!.availability.days['2026-12-09']).toEqual([720, 780, 900, 1080]);
  AppState.currentState = 'background';
  await act(async () => {
    appChange?.('background');
    await putRecords([course]);
  });
  await flush();
  expect(match()).toBe(false);
  AppState.currentState = 'active';
  await act(async () => appChange?.('active'));
  await flush();
  expect(match()).toBe(true);
  await AsyncStorage.removeItem(personalImportStorageKey(mockScope()));
  await act(async () => notifyTimetableChanged());
  await flush();
  expect(cloud!.availability.days).toEqual({});
  expect(mockTimetable).toHaveBeenCalledWith('alice', 'tw-pu');
  view.unmount();
});

test('old provider cannot overwrite or resurrect an active rule after a takeover or deletion during a refresh', async () => {
  await putRecords([course]);
  await changeLectureWatch(scope, null, window);
  await putRecords([course, meeting]);
  mockBeforeGet.mockImplementationOnce(async () => {
    cloud = { ...cloud!, sourceId: 'other' };
    return snapshot();
  });
  await refreshLectureWatch(scope);
  expect(mockUpdate).not.toHaveBeenCalled();
  const latest = cloud!;
  await expect(changeLectureWatch(scope, { ...latest, sourceId: 'phone-a' }, null)).rejects.toThrow(
    /其他裝置/,
  );
  expect(mockDelete).not.toHaveBeenCalled();
  cloud = { ...latest, sourceId: 'phone-a' };
  mockBeforeGet.mockImplementationOnce(async () => {
    cloud = null;
    return snapshot();
  });
  await refreshLectureWatch(scope);
  expect(cloud).toBeNull();
  expect(mockUpdate).not.toHaveBeenCalled();
});

test('takeover requires its own explicit action; cache-only, pending and platform-owner snapshots never act as confirmed account settings', async () => {
  await changeLectureWatch(scope, null, window);
  cloud = { ...cloud!, sourceId: 'other' };
  const view = render(<LectureWatchEditor schoolId="pu" />);
  await flush();
  const button = view.getByText('改由這台手機提供空檔並儲存');
  expect(cloud!.sourceId).toBe('other');
  fireEvent.press(view.getByText('週五'));
  await act(async () => fireEvent.press(button));
  expect(cloud).toMatchObject({ sourceId: 'phone-a', weekday: 5 });
  await act(async () => deliver?.(snapshot(true)));
  expect(view.queryByText('停止講座提醒')).toBeNull();
  await act(async () => deliver?.(snapshot(false, true)));
  expect(view.queryByText('確認更新講座提醒')).toBeNull();
  mockState.owner = 'nuni:platform-id';
  view.rerender(<LectureWatchEditor schoolId="pu" />);
  expect(view.getByText(/請登入學校帳號並選擇校園/)).toBeTruthy();
});

test('a revoked school account during a source read never writes empty slots into the prior account', async () => {
  await putRecords([course]);
  await changeLectureWatch(scope, null, window);
  mockTimetable.mockImplementationOnce(async () => {
    mockState.uid = 'bob';
    throw new Error('interrupted');
  });
  await expect(refreshLectureWatch(scope)).rejects.toThrow(/帳號/);
  expect(mockUpdate).not.toHaveBeenCalled();
});

test('selecting a school alias with a different local ledger cannot silently replace the enrolled provider', async () => {
  await putRecords([course]);
  await changeLectureWatch(scope, null, window);
  mockRead.mockClear();
  await refreshLectureWatch({ ...scope, schoolId: 'pu' });
  expect(mockRead).not.toHaveBeenCalled();
  expect(match()).toBe(true);
});

test('enrollment rechecks current topics and refuses an interest removed on another device without reviving the rule', async () => {
  mockBeforeGet.mockImplementation(async (key: string) =>
    key.includes('/settings/') ? { data: () => ({ topics: [] }) } : snapshot(),
  );
  await expect(changeLectureWatch(scope, null, window)).rejects.toThrow(/關鍵字/);
  expect(mockSet).not.toHaveBeenCalled();
});
