import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { DormitoryScreen } from '../screens/DormitoryScreen';
import { resolveNotificationDestination } from '../utils/notificationDestination';
import { subscribeDormCloud } from '../services/dormitoryCloud';
import { useDormLaundryReminder } from '../hooks/useDormLaundryReminder';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { dormStorageKey } from '@campus/shared/src/dormitory';
import { watchDormCloud, watchDormParcels } from '@campus/shared/src/dormitoryCloud';
import { laundryNotificationAllowed, refreshDormLaundryReminder, selectDormLaundryScope } from '../services/dormLaundryReminder';

jest.mock('../services/dormitoryCloud', () => ({ subscribeDormCloud: jest.fn((_school, _uid, change) => { change({ packages: [], repairs: [], packagesState: 'ready', repairsState: 'ready', identity: null }); return jest.fn(); }) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn().mockResolvedValue(undefined) }));

jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: 'pu', name: '靜宜大學' }, selectionReady: true }) }));
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: { uid: 'private-id' }, profile: { uid: 'private-id', schoolId: 'pu' } }) }));
jest.mock('../firebase', () => ({ ...jest.requireActual('../firebase'), getAuthInstance: () => ({ currentUser: { uid: 'private-id' } }) }));
const mockDormCall = jest.fn();
jest.mock('../services/nuniWebFn', () => ({ postNuniWebFn: (_name: string, input: unknown) => mockDormCall(input) }));
jest.mock('../state/nuniSession', () => ({ useOptionalNuniSession: () => null }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: async (_algorithm: string, input: string) => require('crypto').createHash('sha256').update(input).digest('hex'),
}));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(), requestPermissionsAsync: jest.fn(),
  getAllScheduledNotificationsAsync: jest.fn(), cancelScheduledNotificationAsync: jest.fn(),
  scheduleNotificationAsync: jest.fn(), setNotificationChannelAsync: jest.fn(),
  SchedulableTriggerInputTypes: { DATE: 'date' }, AndroidImportance: { DEFAULT: 3, NONE: 0 },
}));

const scope = dormStorageKey('firebase:private-id', 'pu');
function futureTaipeiDate(daysAhead = 1): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000));
}
const later = Date.now() + 90 * 60_000;
const alarms = new Map<string, Notifications.NotificationContentInput>();
const permission = (granted: boolean, canAskAgain = false) =>
  ({ granted, canAskAgain }) as Notifications.NotificationPermissionsStatus;
const write = (key: string, endAt: number | null, notify: boolean) =>
  AsyncStorage.setItem(key, JSON.stringify({ laundryEndAt: endAt, laundryReminder: notify, building: '私密學苑', room: '301' }));

beforeEach(async () => {
  jest.clearAllMocks();
  mockDormCall.mockImplementation(async ({ action }) => action === 'config' ? { enabled: false } : {});
  await AsyncStorage.clear();
  alarms.clear();
  alarms.set('unrelated', { title: '作業提醒' });
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(true));
  jest.mocked(Notifications.getAllScheduledNotificationsAsync).mockImplementation(async () =>
    [...alarms].map(([identifier, content]) => ({ identifier, content })) as Notifications.NotificationRequest[]);
  jest.mocked(Notifications.cancelScheduledNotificationAsync).mockImplementation(async (id) => { alarms.delete(id); });
  jest.mocked(Notifications.scheduleNotificationAsync).mockImplementation(async (request) => {
    alarms.set(request.identifier!, request.content);
    return request.identifier!;
  });
  await selectDormLaundryScope(null);
});

test('only a user action can prompt, and a denied permission or legacy timer schedules nothing', async () => {
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(false, true));
  jest.mocked(Notifications.requestPermissionsAsync).mockResolvedValue(permission(false));
  await write(scope, later, false);
  await selectDormLaundryScope(scope);
  expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  expect(await laundryNotificationAllowed(true)).toBe(false);
  expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  await write(scope, later, true);
  expect(await refreshDormLaundryReminder(scope)).toBe('denied');
  expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  expect((JSON.parse((await AsyncStorage.getItem(scope))!) as {laundryEndAt:number}).laundryEndAt).toBe(later);
});

test('a cold start, repeated refresh, extension, clearing and a new timer own at most one dated request', async () => {
  await write(scope, later, true);
  expect(await selectDormLaundryScope(scope)).toBe('scheduled');
  const first = jest.mocked(Notifications.scheduleNotificationAsync).mock.calls[0][0];
  expect(first.trigger).toMatchObject({ type: 'date', date: new Date(later) });
  expect(first.content).toEqual({ title: '洗衣計時已到', body: '你設定的取衣時間到了，可以去看看衣物。', sound: true });
  expect(first.identifier).toMatch(/^campus\.dorm\.laundry\.v1\.[a-f0-9]{64}$/);
  await refreshDormLaundryReminder(scope);
  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
  await write(scope, later + 600000, true);
  await refreshDormLaundryReminder(scope);
  expect(Notifications.scheduleNotificationAsync).toHaveBeenLastCalledWith(expect.objectContaining({
    identifier: expect.not.stringMatching(first.identifier!), trigger: expect.objectContaining({ date: new Date(later + 600000) }),
  }));
  await write(scope, null, false);
  await refreshDormLaundryReminder(scope);
  await selectDormLaundryScope(scope);
  expect([...alarms.keys()]).toEqual(['unrelated']);
  await write(scope, later, true);
  await refreshDormLaundryReminder(scope);
  expect([...alarms.keys()]).toEqual(['unrelated', first.identifier]);
});

test.each([dormStorageKey('firebase:private-id', 'nthu'), dormStorageKey('platform:another-account', 'pu')])(
  'changing the selected school or account preserves timers but suppresses inactive notifications', async (other) => {
    await write(scope, later, true);
    await write(other, later + 700000, false);
    await selectDormLaundryScope(scope);
    await selectDormLaundryScope(other);
    await refreshDormLaundryReminder(scope);
    expect([...alarms.keys()]).toEqual(['unrelated']);
    await selectDormLaundryScope(scope);
    expect(Notifications.scheduleNotificationAsync).toHaveBeenLastCalledWith(expect.objectContaining({ trigger: expect.objectContaining({ date: new Date(later) }) }));
    await selectDormLaundryScope(null);
    expect([...alarms.keys()]).toEqual(['unrelated']);
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  },
);

test('logout cancels pending notifications without waiting for a blocked previous account read', async () => {
  await write(scope, later, true);
  await selectDormLaundryScope(scope);
  expect(alarms.size).toBe(2);
  let finish!: (raw: string | null) => void;
  jest.mocked(AsyncStorage.getItem).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const oldRefresh = refreshDormLaundryReminder(scope);
  await selectDormLaundryScope(null);
  expect([...alarms.keys()]).toEqual(['unrelated']);
  finish(JSON.stringify({ laundryEndAt: later, laundryReminder: true }));
  await oldRefresh;
  expect([...alarms.keys()]).toEqual(['unrelated']);
});

test('a scope switch during native scheduling revokes the late alarm', async () => {
  let finish!: () => void;
  let started!: () => void;
  const scheduled = new Promise<void>((resolve) => { started = resolve; });
  jest.mocked(Notifications.scheduleNotificationAsync).mockImplementationOnce(async (request) => {
    started();
    await new Promise<void>((resolve) => { finish = resolve; });
    alarms.set(request.identifier!, request.content);
    return request.identifier!;
  });
  await write(scope, later, true);
  const oldRun = selectDormLaundryScope(scope);
  await scheduled;
  const next = selectDormLaundryScope(null);
  finish();
  await Promise.all([oldRun, next]);
  expect([...alarms.keys()]).toEqual(['unrelated']);
});

test('expired timers stay silent and the Android channel is created before requesting permission', async () => {
  const original = Platform.OS;
  try {
    Platform.OS = 'android';
    jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(false, true));
    jest.mocked(Notifications.requestPermissionsAsync).mockResolvedValue(permission(true));
    expect(await laundryNotificationAllowed(true)).toBe(true);
    const channel = jest.mocked(Notifications.setNotificationChannelAsync);
    expect(channel.mock.invocationCallOrder[0]).toBeLessThan(jest.mocked(Notifications.requestPermissionsAsync).mock.invocationCallOrder[0]);
    await write(scope, Date.now() - 1000, true);
    await selectDormLaundryScope(scope);
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  } finally {
    Platform.OS = original;
  }
});

test('changing the deadline still removes the old alarm when the replacement fails', async () => {
  await write(scope, later, true);
  await selectDormLaundryScope(scope);
  await write(scope, later + 600000, true);
  jest.mocked(Notifications.scheduleNotificationAsync).mockRejectedValueOnce(new Error('OS unavailable'));
  await expect(refreshDormLaundryReminder(scope)).rejects.toThrow();
  expect([...alarms.keys()]).toEqual(['unrelated']);
  await refreshDormLaundryReminder(scope);
  expect(Notifications.scheduleNotificationAsync).toHaveBeenLastCalledWith(expect.objectContaining({ trigger: expect.objectContaining({ date: new Date(later + 600000) }) }));
});

test('clearing a timer does not confirm cancellation if a native request still remains', async () => {
  await write(scope, later, true);
  await selectDormLaundryScope(scope);
  await write(scope, null, false);
  jest.mocked(Notifications.cancelScheduledNotificationAsync).mockResolvedValueOnce(undefined);
  await expect(refreshDormLaundryReminder(scope)).rejects.toThrow('cancellation is unconfirmed');
  expect(alarms.size).toBe(2);
  await refreshDormLaundryReminder(scope);
  expect([...alarms.keys()]).toEqual(['unrelated']);
});

test('a native API success without a pending alarm cannot be confirmed', async () => {
  await write(scope, later, true);
  jest.mocked(Notifications.scheduleNotificationAsync).mockImplementationOnce(async (request) => request.identifier!);
  await expect(selectDormLaundryScope(scope)).rejects.toThrow('was not scheduled');
  expect([...alarms.keys()]).toEqual(['unrelated']);
});

function DormApp() {
  useDormLaundryReminder();
  return <DormitoryScreen />;
}

test('another dorm notification selects its section even when the dorm screen is already open', async () => {
  const screen = render(<DormitoryScreen route={{ params: { notificationView: 'parcels' } }} />);
  await screen.findByText('校方登錄包裹');
  fireEvent.press(screen.getByText('查看宿舍總覽'));
  fireEvent.press(screen.getByText('洗衣計時'));
  expect(await screen.findByText('尚未開始')).toBeTruthy();
  screen.rerender(<DormitoryScreen route={{ params: { notificationView: 'parcels' } }} />);
  await screen.findByText('校方登錄包裹');
  screen.rerender(<DormitoryScreen route={{ params: { notificationView: 'repairs' } }} />);
  await screen.findByText('雲端報修備忘');
  fireEvent.press(screen.getByText('查看宿舍總覽'));
  await screen.findByText('我的住宿備忘');
});

test('same-ID bulletins keep their original school collection and a direct cross-campus route cannot read it', async () => {
  mockDormCall.mockImplementation(async ({ action, schoolId }) => action === 'config' ? { enabled: true }
    : { announcements: [{ id: 'shared-id', title: schoolId + ' 公告', building: 'A', body: schoolId + ' 內文' }] });
  function params(schoolId: string) {
    const result = resolveNotificationDestination({ data: { type: 'announcement', channel: 'dormitory',
      schoolId, dormAnnouncementId: 'shared-id' } }, { schoolId: 'pu' });
    if (!result.ok || result.mode !== 'nested') throw new Error('Missing dorm route');
    return result.params;
  }
  const view = render(<DormitoryScreen route={{ params: params('tw-pu') }} />);
  await view.findByText('tw-pu 內文');
  expect(mockDormCall).toHaveBeenCalledWith({ action: 'mine', schoolId: 'tw-pu' });
  view.rerender(<DormitoryScreen route={{ params: params('pu') }} />);
  expect(view.queryByText('tw-pu 內文')).toBeNull();
  await view.findByText('pu 內文');
  mockDormCall.mockClear();
  jest.mocked(subscribeDormCloud).mockClear();
  for (const sourceSchoolId of ['nthu', undefined]) {
    view.rerender(<DormitoryScreen route={{ params: { notificationView: 'announcements', sourceSchoolId, dormAnnouncementId: 'shared-id' } }} />);
    await view.findByText(/無法確認這則通知屬於目前的校園帳號/);
    expect(view.queryByText('pu 內文')).toBeNull();
    expect(mockDormCall).not.toHaveBeenCalled();
    expect(subscribeDormCloud).not.toHaveBeenCalled();
  }
});

test('a resident can start a timer after denying notifications, turn reminders on later, extend and clear it', async () => {
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(false, true));
  jest.mocked(Notifications.requestPermissionsAsync).mockResolvedValue(permission(false));
  const screen = render(<DormApp />);
  await screen.findByText('我的住宿備忘');
  fireEvent.press(screen.getByText('洗衣計時'));
  await act(async () => fireEvent.press(screen.getByText('開始計時並提醒')));
  expect(await screen.findByText(/手機通知未啟用/)).toBeTruthy();
  const read = async () => JSON.parse((await AsyncStorage.getItem(scope))!);
  const started = await read();
  expect(started.laundryEndAt).toBeGreaterThan(Date.now());
  expect(started.laundryReminder).toBe(false);
  expect(alarms.size).toBe(1);
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(true));
  await act(async () => fireEvent.press(screen.getByText('開啟到時提醒')));
  expect((await read()).laundryReminder).toBe(true);
  expect(alarms.size).toBe(2);
  await act(async () => fireEvent.press(screen.getByText('延長 10 分鐘')));
  expect((await read()).laundryEndAt).toBe(started.laundryEndAt + 600000);
  expect(alarms.size).toBe(2);
  await act(async () => fireEvent.press(screen.getByText('清除計時')));
  expect(await screen.findByText('尚未開始')).toBeTruthy();
  expect([...alarms.keys()]).toEqual(['unrelated']);
});


test('a resident records repair follow-up, copies the handoff and reopens a memo', async () => {
  const followUpDate = futureTaipeiDate();
  const screen = render(<DormApp />);
  await screen.findByText('我的住宿備忘');
  fireEvent.press(screen.getByText('設備問題'));
  fireEvent.press(screen.getByText('冷氣無法正常運作'));
  fireEvent.changeText(screen.getByLabelText('可聯繫時段／入室協調（選填）'), '週五晚上請先聯絡');
  fireEvent.changeText(screen.getByLabelText('下次追問日期（選填，YYYY-MM-DD）'), followUpDate);
  fireEvent.changeText(screen.getByLabelText('聯繫紀錄（自行記錄）'), '服務台請我補照片');
  await act(async () => fireEvent.press(screen.getByText('存成我的報修備忘')));
  expect(screen.getByText(`下次追問：${followUpDate}`)).toBeTruthy();
  await act(async () => fireEvent.press(screen.getByText('複製內容')));
  expect(require('expo-clipboard').setStringAsync).toHaveBeenCalledWith(expect.stringContaining('週五晚上請先聯絡'));
  await act(async () => fireEvent.press(screen.getByText('我已確認修復')));
  expect(screen.queryByText(`下次追問：${followUpDate}`)).toBeNull();
  await act(async () => fireEvent.press(screen.getByText('重新開啟備忘')));
  const saved = JSON.parse((await AsyncStorage.getItem(scope))!);
  expect(saved.repairs[0]).toMatchObject({ status: 'draft', followUpDate, followUpNote: '服務台請我補照片' });
  fireEvent.press(screen.getByText('包裹領取'));
  expect(screen.getByText(/官方包裹查詢未串接/)).toBeTruthy();
  expect(screen.getByText('到校方確認包裹查詢方式 ↗')).toBeTruthy();
});

test('cloud parcels show arrival and identity, keep postal items separate, and preserve local notes', async () => {
  const { projectDormParcel, projectDormRepair } = require('@campus/shared/src/dormitoryCloud');
  const subscribe = require('../services/dormitoryCloud').subscribeDormCloud;
  subscribe.mockImplementationOnce((_school, _uid, change) => {
    change({ packagesState: 'ready', repairsState: 'ready',
      identity: { studentId: 'S123456', name: '林同學' },
      packages: [projectDormParcel('estimate', { description: '預估提醒包裹', arrivedAt: Date.now() - 2 * 86400000 }), projectDormParcel('arrival', { description: '家人寄的衣服', location: '希嘉學苑服務台', createdAt: Date.now() - 4 * 86400000 }), projectDormParcel('postal', { description: '不混入的掛號', courier: '中華郵政' })],
      repairs: [projectDormRepair('r', { description: '冷氣不冷', status: 'completed', completedAt: Date.now(), reference: 'PRIVATE-REF' })],
    });
    return jest.fn();
  });
  const screen = render(<DormApp />);
  await screen.findByText('我的住宿備忘');
  expect(screen.getByText(/待領包裹 2 件/)).toBeTruthy();
  fireEvent.press(screen.getByText('包裹領取'));
  expect(screen.getByText('家人寄的衣服')).toBeTruthy();
  expect(screen.getByText('已到件多日，請確認領取期限')).toBeTruthy();
  expect(screen.getByText('預估明天起可能退件（依到件日加三天推算，實際期限以宿舍公告為準）')).toBeTruthy();
  expect(screen.queryByText(/登錄退件／領取期限/)).toBeNull();
  expect(screen.getByText('掛號包裹請看收發室公告')).toBeTruthy();
  expect(screen.queryByText('不混入的掛號')).toBeNull();
  expect(screen.getByText('我自己記的')).toBeTruthy();
  fireEvent.press(screen.getAllByText('領取碼')[0]);
  expect(screen.getByText('S123456')).toHaveStyle({ fontSize: 34 });
  expect(screen.getByText('林同學')).toHaveStyle({ fontSize: 34 });
  fireEvent.press(screen.getByText('關閉領取碼'));
  fireEvent.press(screen.getByText('設備問題'));
  expect(screen.getByText(/備忘標記：已完成 ·/)).toBeTruthy();
  expect(screen.queryByText(/PRIVATE-REF|已送出|單號|你抽中了|通行證|已扣款/)).toBeNull();
  // Emergency guidance is risk information: visible on every campus, plus the call rows.
  expect(screen.getByText('緊急請直接打服務台')).toBeTruthy();
  expect(screen.getByText('漏水、斷電或受困請先聯絡現場人員，勿等待報修紀錄。')).toBeTruthy();
  const emergency = screen.getByRole('button', { name: '撥打校安專線' });
  expect(emergency.props.accessibilityHint).toMatch(/漏水、斷電或受困時使用/);
  expect(screen.getByRole('button', { name: '致電服務台' })).toBeTruthy();
  // The call row dials the main line; the extension stays visible so the desk can be reached.
  expect(screen.getByText('服務台 04-26328001 轉 11241–11248、11250–11255')).toBeTruthy();
});

test.each([
  ['2026-11-20T02:00:00Z', '2026/11/20 10:00:00'],
  ['2026-11-15T02:00:00Z', '2026/11/15 10:00:00'],
])('有登錄期限 %s 時，包裹卡片顯示台灣日期，不使用三天推算', async (pickupDeadline, date) => {
  const { emptyDormCloud, projectDormParcel } = require('@campus/shared/src/dormitoryCloud');
  require('../services/dormitoryCloud').subscribeDormCloud.mockImplementationOnce((_school, _uid, change) => {
    change({
      ...emptyDormCloud(), packagesState: 'ready', repairsState: 'ready',
      packages: [projectDormParcel('official', {
        description: '有登錄期限的包裹', arrivedAt: Date.now() - 2 * 86400000, pickupDeadline,
      })],
    });
    return jest.fn();
  });
  const screen = render(<DormApp />);
  await screen.findByText('我的住宿備忘');
  fireEvent.press(screen.getByText('包裹領取'));
  expect(screen.getByText(`登錄退件／領取期限：${date}（台灣時間）`)).toBeTruthy();
  expect(screen.queryByText(/預估|依到件日加三天推算|已到件多日|已退件/)).toBeNull();
});

test.each(['picked_up', 'returned'])('包裹狀態 %s 不顯示待退件提示', async (status) => {
  const { emptyDormCloud, projectDormParcel } = require('@campus/shared/src/dormitoryCloud');
  require('../services/dormitoryCloud').subscribeDormCloud.mockImplementationOnce((_school, _uid, change) => {
    change({
      ...emptyDormCloud(), packagesState: 'ready', repairsState: 'ready',
      packages: [projectDormParcel('completed', {
        description: '已處理的包裹', arrivedAt: Date.now() - 4 * 86400000,
        returnAt: '2026-11-15T02:00:00Z', status,
      })],
    });
    return jest.fn();
  });
  const screen = render(<DormApp />);
  await screen.findByText('我的住宿備忘');
  fireEvent.press(screen.getByText('包裹領取'));
  expect(screen.getAllByText(status === 'returned' ? '已退件' : '已領取').length).toBeGreaterThan(0);
  expect(screen.queryByText(/登錄退件／領取期限|預估|依到件日加三天推算|已到件多日/)).toBeNull();
});

test('a resident can view and update an existing local repair reference', async () => {
  const { DORM_REPAIR_COPY } = require('@campus/shared/src/dormitory');
  await AsyncStorage.setItem(scope, JSON.stringify({ repairs: [{ id: 'local', title: '水龍頭漏水', reference: 'LOCAL-123' }] }));
  const screen = render(<DormApp />);
  await screen.findByText('我的住宿備忘');
  fireEvent.press(screen.getByText('設備問題'));
  expect(screen.getByText(`${DORM_REPAIR_COPY.referenceDisplay}：LOCAL-123`)).toBeTruthy();
  fireEvent.press(screen.getByText('編輯'));
  fireEvent.changeText(screen.getByLabelText(DORM_REPAIR_COPY.referenceLabel), 'LOCAL-456');
  await act(async () => fireEvent.press(screen.getByText(DORM_REPAIR_COPY.saveMemo)));
  expect(screen.getByText(`${DORM_REPAIR_COPY.referenceDisplay}：LOCAL-456`)).toBeTruthy();
  expect(JSON.parse((await AsyncStorage.getItem(scope))!).repairs[0].reference).toBe('LOCAL-456');
});

test('cancelled repairs show their timestamp without counting as pending tasks', async () => {
  const { projectDormRepair, dormCloudDate } = require('@campus/shared/src/dormitoryCloud');
  const cancelledAt = Date.UTC(2026, 10, 14, 8);
  require('../services/dormitoryCloud').subscribeDormCloud.mockImplementationOnce((_school, _uid, change) => {
    change({ packages: [], repairs: [projectDormRepair('cancelled', { description: '已取消的報修', status: 'cancelled', cancelledAt })], packagesState: 'ready', repairsState: 'ready', identity: null });
    return jest.fn();
  });
  const screen = render(<DormApp />);
  await screen.findByText('我的住宿備忘');
  expect(screen.queryByText(/報修備忘待辦/)).toBeNull();
  expect(screen.getByText('今晚沒有待辦。')).toBeTruthy();
  fireEvent.press(screen.getByText('設備問題'));
  expect(screen.getByText(`備忘標記：已取消 · ${dormCloudDate(cancelledAt)}`)).toBeTruthy();
  expect(screen.queryByText(/尚未確認輔導員接手/)).toBeNull();
});


test.each([false, true])('包裹清單為空或只有郵件時顯示個人空狀態（只有郵件：%s）', async (postalOnly) => {
  const { emptyDormCloud, projectDormParcel } = require('@campus/shared/src/dormitoryCloud');
  let update!: (state: ReturnType<typeof emptyDormCloud>) => void;
  require('../services/dormitoryCloud').subscribeDormCloud.mockImplementationOnce((_school, _uid, change) => {
    update = change;
    return jest.fn();
  });
  const screen = render(<DormApp />);
  await screen.findByText('我的住宿備忘');
  fireEvent.press(screen.getByText('包裹領取'));
  const emptyCopy = '此處目前沒有顯示登錄給你的包裹；郵局包裹及掛號郵件請至櫃檯領取。';
  expect(screen.getByText('正在讀取包裹…')).toBeTruthy();
  expect(screen.queryByText(emptyCopy)).toBeNull();
  act(() => update({ ...emptyDormCloud(), packagesState: 'error' }));
  expect(screen.getByText(/包裹讀取失敗/)).toBeTruthy();
  expect(screen.queryByText(emptyCopy)).toBeNull();
  act(() => update({
    ...emptyDormCloud(),
    packagesState: 'ready',
    packages: postalOnly ? [projectDormParcel('postal', { description: '掛號信', location: '郵局' })] : [],
  }));
  expect(screen.getByText(emptyCopy)).toBeTruthy();
  expect(screen.queryByText('掛號信')).toBeNull();
});


test.each([false, true])('API 成功後保留實際期限，legacy 較晚到達：%s', async (apiFirst) => {
  type Rows = Array<{ id: string; data: Record<string, unknown> }>;
  let snapshot!: (rows: Rows) => void;
  let finish!: (value: { rows: Rows }) => void;
  require('../services/dormitoryCloud').subscribeDormCloud.mockImplementationOnce((_school, _uid, update) => watchDormCloud({
    watch: (name, _field, rows, error) => {
      if (name !== 'packages') { rows([]); return () => {}; }
      return watchDormParcels(
        (next) => { snapshot = next; return () => {}; },
        (change) => { change(true); return () => {}; },
        () => new Promise((resolve) => { finish = resolve; }), rows, error,
      );
    },
    identity: () => () => {},
  }, update));
  const screen = render(<DormApp />);
  await screen.findByText('我的住宿備忘');
  fireEvent.press(screen.getByText('包裹領取'));
  const legacy = [{ id: 'legacy', data: {
    publicId: 'dw_public', description: '有登錄期限的包裹',
    arrivedAt: Date.now() - 2 * 86400000, pickupDeadline: '2026-11-25T02:00:00Z',
  } }];
  if (!apiFirst) act(() => snapshot(legacy));
  await act(async () => finish({ rows: [{ id: 'dw_public', data: {
    description: '有登錄期限的包裹', arrivedAt: Date.now() - 2 * 86400000, status: 'arrived',
  } }] }));
  if (apiFirst) act(() => snapshot(legacy));
  expect(screen.getAllByText('有登錄期限的包裹')).toHaveLength(1);
  expect(screen.getByText('登錄退件／領取期限：2026/11/25 10:00:00（台灣時間）')).toBeTruthy();
  expect(screen.queryByText(/預估|依到件日加三天推算|已到件多日/)).toBeNull();
  act(() => snapshot([{ ...legacy[0], data: { ...legacy[0].data, pickupDeadline: '2026-11-26T02:00:00Z' } }]));
  expect(screen.getByText('登錄退件／領取期限：2026/11/26 10:00:00（台灣時間）')).toBeTruthy();
});

test('without a public dorm guide the repair view still says to call the desk in an emergency', async () => {
  const guides = require('@campus/shared/src/dormitoryGuide');
  const spy = jest.spyOn(guides, 'resolveDormitoryPublicGuide').mockReturnValue(null);
  try {
    const screen = render(<DormApp />);
    await screen.findByText('我的住宿備忘');
    fireEvent.press(screen.getByText('設備問題'));
    expect(screen.getByText('緊急請直接打服務台')).toBeTruthy();
    expect(screen.getByText('漏水、斷電或受困請先聯絡現場人員，勿等待報修紀錄。')).toBeTruthy();
    expect(screen.getByText('請依宿舍現場公告撥打服務台電話。')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '撥打校安專線' })).toBeNull();
    expect(screen.queryByText(/^服務台 .* 轉 /)).toBeNull();
  } finally {
    spy.mockRestore();
  }
});
