import { notificationCategory } from '@campus/shared/src/notificationListFilter';
import { isDormAnnouncementData } from '../utils/dormAnnouncementPush';
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import NetInfo from '@react-native-community/netinfo';
import { Platform, Linking, Alert } from 'react-native';
import {
  doc,
  setDoc,
  deleteDoc,
  serverTimestamp,
  getDoc,
  getDocFromServer,
} from 'firebase/firestore';
import {
  defaultNotificationPreferences,
  notificationPreferencePatch,
  isValidNotificationTime as isNotificationTime,
  type NotificationPreferences,
} from '@campus/shared/src/notifications';
import { getDb, getAuthInstance, isFirebaseMockMode } from '../firebase';
import { withRetry, withTimeout } from '../utils/retry';
import { trackEvent } from './analytics';
import { linkingOpenWithPuTronClassGate } from './tronClassWebUiGate';
import { personalReminderCategory } from './personalReminderPayload';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export type PushTokenInfo = {
  token: string;
  type: 'expo' | 'fcm' | 'apns';
  platform: 'ios' | 'android' | 'web';
  deviceName?: string;
  createdAt: any;
};

export type PermissionResult = {
  granted: boolean;
  canAskAgain: boolean;
  status: Notifications.PermissionStatus;
};

const PUSH_TOKEN_STORAGE_KEY = '@notifications.pushToken';
const NOTIFICATION_PREFS_STORAGE_PREFIX = '@notifications.preferences';

function getExpoProjectId(): string | undefined {
  const expoConfig = (Constants.expoConfig as any) ?? {};
  const manifest = (Constants as any)?.manifest ?? {};
  const easConfig = (Constants as any)?.easConfig ?? {};

  const projectId =
    easConfig.projectId ?? expoConfig?.extra?.eas?.projectId ?? manifest?.extra?.eas?.projectId;

  return typeof projectId === 'string' && projectId.trim().length > 0
    ? projectId.trim()
    : undefined;
}

async function cachePushToken(token: string): Promise<void> {
  try {
    await AsyncStorage.setItem(PUSH_TOKEN_STORAGE_KEY, token);
  } catch (error) {
    console.warn('[Notifications] Failed to cache push token:', error);
  }
}

export async function getCachedPushToken(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(PUSH_TOKEN_STORAGE_KEY);
  } catch (error) {
    console.warn('[Notifications] Failed to read cached push token:', error);
    return null;
  }
}

export async function clearCachedPushToken(): Promise<void> {
  try {
    await AsyncStorage.removeItem(PUSH_TOKEN_STORAGE_KEY);
  } catch (error) {
    console.warn('[Notifications] Failed to clear cached push token:', error);
  }
}

/**
 * 檢查當前推播權限狀態
 */
export async function checkPushPermission(): Promise<PermissionResult> {
  const { status, canAskAgain } = await Notifications.getPermissionsAsync();
  return {
    granted: status === 'granted',
    canAskAgain,
    status,
  };
}

/**
 * 引導用戶到設定開啟推播權限
 */
export function openNotificationSettings(): void {
  if (Platform.OS === 'ios') {
    void linkingOpenWithPuTronClassGate('app-settings:');
    return;
  }
  Linking.openSettings().catch(() => undefined);
}

/**
 * 顯示權限被拒絕時的提示
 */
export function showPermissionDeniedAlert(): void {
  Alert.alert('推播通知已關閉', '您已關閉推播通知權限。如需接收重要通知，請前往設定開啟。', [
    { text: '稍後再說', style: 'cancel' },
    { text: '前往設定', onPress: openNotificationSettings },
  ]);
}

export type PushRegistrationResult =
  | { status: 'enabled'; token: string }
  | { status: 'unsupported' | 'denied' | 'unconfigured' | 'unavailable' };

function assertNotificationOwner(uid: string, isCurrent: () => boolean = () => true): void {
  if (!isCurrent() || isFirebaseMockMode() || getAuthInstance().currentUser?.uid !== uid) {
    throw new Error('Notification account changed');
  }
}

async function ensureAndroidPushChannels(): Promise<void> {
  const { DEFAULT, HIGH, MAX } = Notifications.AndroidImportance;
  const channels: Record<string, Notifications.NotificationChannelInput> = {
    default: { name: '預設', importance: MAX, vibrationPattern: [0, 250, 250, 250], lightColor: '#164C40' },
    announcements: { name: '公告通知', description: '學校公告、系所公告', importance: HIGH },
    events: { name: '活動通知', description: '活動提醒、報名通知', importance: DEFAULT },
    groups: { name: '群組通知', description: '群組貼文、作業、成績', importance: HIGH },
    messages: { name: '訊息通知', description: '私人訊息', importance: MAX },
    'ai-agent': { name: '校園提醒', description: '課表、作業與重要校園事件提醒', importance: HIGH },
    assignments: { name: '作業通知', importance: DEFAULT },
    grades: { name: '成績與課業回饋', importance: DEFAULT },
    orders: { name: '訂單與取餐', importance: HIGH },
    print: { name: '列印通知', importance: DEFAULT },
    bus: { name: '公車到站提醒', importance: HIGH },
    dormitory: { name: '宿舍通知', description: '本棟公告、包裹與住宿紀錄更新', importance: DEFAULT },
  };
  const installed = new Set((await Notifications.getNotificationChannelsAsync()).map((channel) => channel.id));
  await Promise.all(Object.entries(channels)
    .filter(([id]) => !installed.has(id))
    .map(([id, options]) => Notifications.setNotificationChannelAsync(id, options)));
}

async function requestPushToken(
  isCurrent: () => boolean = () => true,
): Promise<PushRegistrationResult> {
  if (!Device.isDevice || Platform.OS === 'web') return { status: 'unsupported' };
  const projectId = getExpoProjectId();
  if (!projectId) return { status: 'unconfigured' };
  try {
    // Android 13 needs a channel before the system permission prompt.
    if (Platform.OS === 'android') await ensureAndroidPushChannels();

    if (!isCurrent()) throw new Error('Notification account changed');
    const permission = await checkPushPermission();
    if (!isCurrent()) throw new Error('Notification account changed');
    let finalStatus = permission.status;
    if (!permission.granted && permission.canAskAgain) {
      finalStatus = (await Notifications.requestPermissionsAsync()).status;
      if (!isCurrent()) throw new Error('Notification account changed');
    }
    if (finalStatus !== 'granted')
      return { status: finalStatus === 'denied' ? 'denied' : 'unavailable' };
    if (!isCurrent()) throw new Error('Notification account changed');
    const tokenData = await withTimeout(Notifications.getExpoPushTokenAsync({ projectId }), 12000);
    if (!isCurrent()) throw new Error('Notification account changed');
    if (!tokenData.data) return { status: 'unavailable' };
    return { status: 'enabled', token: tokenData.data };
  } catch {
    return { status: 'unavailable' };
  }
}

export async function registerForPushNotificationsAsync(): Promise<string | null> {
  const result = await requestPushToken();
  return result.status === 'enabled' ? result.token : null;
}

export async function enablePushNotificationsForUser(
  uid: string,
  isCurrent: () => boolean = () => true,
): Promise<PushRegistrationResult> {
  assertNotificationOwner(uid, isCurrent);
  const result = await requestPushToken(
    () => isCurrent() && getAuthInstance().currentUser?.uid === uid,
  );
  assertNotificationOwner(uid, isCurrent);
  if (result.status !== 'enabled') return result;
  await savePushTokenToFirestore(uid, result.token, isCurrent);
  assertNotificationOwner(uid, isCurrent);
  return result;
}

/**
 * 儲存推播 Token 到 Firestore（帶重試機制）
 */
export async function savePushTokenToFirestore(
  uid: string,
  token: string,
  isCurrent: () => boolean = () => true,
): Promise<void> {
  assertNotificationOwner(uid, isCurrent);
  const db = getDb();
  const tokenId = token.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 100);

  const tokenDoc: PushTokenInfo = {
    token,
    type:
      token.startsWith('ExponentPushToken') || token.startsWith('ExpoPushToken') ? 'expo' : 'fcm',
    platform: Platform.OS as 'ios' | 'android' | 'web',
    ...(Device.deviceName ? { deviceName: Device.deviceName } : {}),
    createdAt: serverTimestamp(),
  };

  await withTimeout(
    withRetry(
      () => {
        assertNotificationOwner(uid, isCurrent);
        return setDoc(doc(db, 'users', uid, 'pushTokens', tokenId), tokenDoc);
      },
      {
        maxRetries: 3,
        baseDelayMs: 1000,
        onRetry: (error, attempt) => {
          console.warn(`[Notifications] Retrying token save (attempt ${attempt}):`, error.message);
        },
      },
    ),
    12000,
  );

  assertNotificationOwner(uid, isCurrent);
  await cachePushToken(token);

  trackEvent('push_token_saved', { platform: Platform.OS });
}

/**
 * 從 Firestore 移除推播 Token（帶重試機制）
 */
export async function removePushTokenFromFirestore(uid: string, token: string): Promise<void> {
  const db = getDb();
  const tokenId = token.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 100);

  await withRetry(() => deleteDoc(doc(db, 'users', uid, 'pushTokens', tokenId)), {
    maxRetries: 2,
    baseDelayMs: 500,
  });

  const cachedToken = await getCachedPushToken();
  if (cachedToken === token) {
    await clearCachedPushToken();
  }
}

/**
 * 檢查 Token 是否仍然有效並更新
 */
export async function refreshPushTokenIfNeeded(uid: string): Promise<void> {
  try {
    assertNotificationOwner(uid);
    const currentToken = await registerForPushNotificationsAsync();
    if (!currentToken) return;
    assertNotificationOwner(uid);

    const db = getDb();
    const tokenId = currentToken.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 100);
    const tokenRef = doc(db, 'users', uid, 'pushTokens', tokenId);

    const existing = await getDoc(tokenRef);
    assertNotificationOwner(uid);

    if (!existing.exists()) {
      // Token 不存在，儲存新的
      await savePushTokenToFirestore(uid, currentToken);
    } else {
      // 更新最後活動時間
      await setDoc(tokenRef, { lastActiveAt: serverTimestamp() }, { merge: true });
    }
  } catch (error) {
    console.error('[Notifications] Failed to refresh token:', error);
  }
}

export { defaultNotificationPreferences, isNotificationTime, type NotificationPreferences };

export type NotificationPreferenceScope = { schoolId: string; isCurrent?: () => boolean };
export type NotificationPreferenceState = {
  preferences: NotificationPreferences;
  source: 'server' | 'local' | 'cache' | 'unavailable';
  pendingWatchEdit?: true;
};

function normalizePreferences(value: unknown): NotificationPreferences {
  const input = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const result = { ...defaultNotificationPreferences };
  for (const key of Object.keys(result) as Array<keyof NotificationPreferences>) {
    if (key === 'quietHoursStart' || key === 'quietHoursEnd') {
      if (typeof input[key] === 'string' && isNotificationTime(input[key] as string))
        result[key] = input[key] as string;
    } else if (typeof input[key] === 'boolean') result[key] = input[key] as boolean;
  }
  return result;
}

// In-flight network responses and local cache mutations share an account version.
// A prior screen's completion must not erase a newer unsynced draft.
const preferenceVersions = new Map<string, symbol>();
const preferenceCacheWrites = new Map<string, Promise<void>>();
function beginPreferenceOperation(uid: string, scope: NotificationPreferenceScope): () => void {
  assertNotificationOwner(uid, scope.isCurrent);
  const version = Symbol(uid);
  preferenceVersions.set(uid, version);
  return () => {
    assertNotificationOwner(uid, scope.isCurrent);
    if (preferenceVersions.get(uid) !== version) throw new Error('Notification request superseded');
  };
}
async function updatePreferenceCache(
  uid: string,
  check: () => void,
  write: () => Promise<void>,
): Promise<void> {
  const previous = preferenceCacheWrites.get(uid) ?? Promise.resolve();
  const next = previous
    .catch(() => undefined)
    .then(async () => {
      check();
      await write();
      check();
    });
  preferenceCacheWrites.set(uid, next);
  try {
    await next;
  } finally {
    if (preferenceCacheWrites.get(uid) === next) preferenceCacheWrites.delete(uid);
  }
}

function preferencesKey(uid: string): string {
  return `${NOTIFICATION_PREFS_STORAGE_PREFIX}:${uid}`;
}
function pendingKey(uid: string, scope: NotificationPreferenceScope): string {
  return `${preferencesKey(uid)}:pending:${encodeURIComponent(scope.schoolId)}`;
}
function isOfflineFirestoreError(error: unknown): boolean {
  const code = String((error as { code?: unknown })?.code ?? '').toLowerCase();
  const message =
    error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    message.includes('offline') ||
    message.includes('timed out')
  );
}
type StoredPreferences = NotificationPreferences & { pendingWatchEdit?: true };

async function readPreferences(key: string): Promise<StoredPreferences | null> {
  const raw = await AsyncStorage.getItem(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    const preferences = normalizePreferences(parsed);
    return parsed?.pendingWatchEdit === true ? { ...preferences, pendingWatchEdit: true } : preferences;
  } catch {
    return null;
  }
}

/**
 * The account's notification switches as this phone last knew them (an unsynced draft first),
 * without the network; null when this phone has never loaded them.
 */
export async function cachedNotificationPreferences(
  uid: string,
  schoolId: string,
): Promise<NotificationPreferences | null> {
  const [pending, cached] = await Promise.all([
    readPreferences(pendingKey(uid, { schoolId })),
    readPreferences(preferencesKey(uid)),
  ]);
  const stored = pending ?? cached;
  if (!stored) return null;
  return normalizePreferences(stored);
}

export async function syncPushTokenForUser(uid: string): Promise<string | null> {
  const result = await enablePushNotificationsForUser(uid);
  return result.status === 'enabled' ? result.token : null;
}

export async function loadNotificationPreferencesState(
  uid: string,
  scope: NotificationPreferenceScope,
): Promise<NotificationPreferenceState> {
  const check = beginPreferenceOperation(uid, scope);
  await preferenceCacheWrites.get(uid)?.catch(() => undefined);
  check();
  const [cached, pending] = await Promise.all([
    readPreferences(preferencesKey(uid)),
    readPreferences(pendingKey(uid, scope)),
  ]);
  check();
  function withPending(preferences: NotificationPreferences, source: NotificationPreferenceState['source']): NotificationPreferenceState {
    if (!pending) return { preferences, source };
    const { pendingWatchEdit, ...draft } = pending;
    if (pendingWatchEdit) return { source: 'local', preferences: draft, pendingWatchEdit: true };
    return { source: 'local', preferences: { ...draft, libraryDueWatch: preferences.libraryDueWatch } };
  }
  try {
    const snap = await withTimeout(
      getDocFromServer(doc(getDb(), 'users', uid, 'settings', 'notifications')),
      12000,
    );
    check();
    const preferences = normalizePreferences(snap.exists() ? snap.data() : null);
    await updatePreferenceCache(uid, check, () =>
      AsyncStorage.setItem(preferencesKey(uid), JSON.stringify(preferences)),
    );
    check();
    return withPending(preferences, 'server');
  } catch (error) {
    check();
    if (!isOfflineFirestoreError(error)) throw error;
    return withPending(cached ?? defaultNotificationPreferences, cached ? 'cache' : 'unavailable');
  }
}

export async function loadNotificationPreferences(uid: string): Promise<NotificationPreferences> {
  return (await loadNotificationPreferencesState(uid, { schoolId: '' })).preferences;
}

export async function saveNotificationPreferences(
  uid: string,
  prefs: NotificationPreferences,
  scope: NotificationPreferenceScope = { schoolId: '' },
  watchEdited = false,
): Promise<{ status: 'server' | 'local'; libraryDueWatch?: boolean }> {
  const check = beginPreferenceOperation(uid, scope);
  check();
  if (!isNotificationTime(prefs.quietHoursStart) || !isNotificationTime(prefs.quietHoursEnd))
    throw new Error('Invalid quiet hours');
  const normalized = normalizePreferences(prefs);
  const saveLocal = async () => {
    check();
    await updatePreferenceCache(uid, check, () =>
      AsyncStorage.setItem(pendingKey(uid, scope), JSON.stringify(
        watchEdited ? { ...normalized, pendingWatchEdit: true } : normalized,
      )),
    );
    check();
    return { status: 'local' as const };
  };
  const network = await NetInfo.fetch();
  check();
  if (network.isConnected === false || network.isInternetReachable === false) return saveLocal();
  const ref = doc(getDb(), 'users', uid, 'settings', 'notifications');
  let currentWatch: boolean;
  try {
    await withTimeout(
      setDoc(ref, { ...notificationPreferencePatch(normalized, watchEdited), updatedAt: serverTimestamp() }, { merge: true }),
      12000,
    );
    check();
    // Another device may have paused its watch while this screen edited other categories.
    const snapshot = await withTimeout(getDocFromServer(ref), 12000);
    check();
    if (!snapshot.exists()) throw new Error('Notification settings could not be confirmed');
    const storedWatch = snapshot.data().libraryDueWatch;
    if (watchEdited && storedWatch !== normalized.libraryDueWatch)
      throw new Error('Library watch changed on another device');
    currentWatch = storedWatch === true;
  } catch (error) {
    check();
    if (isOfflineFirestoreError(error)) return saveLocal();
    throw error;
  }
  const confirmed = { ...normalized, libraryDueWatch: currentWatch };
  await updatePreferenceCache(uid, check, async () => {
    await AsyncStorage.setItem(preferencesKey(uid), JSON.stringify(confirmed));
    check();
    await AsyncStorage.removeItem(pendingKey(uid, scope));
  });
  return currentWatch === normalized.libraryDueWatch
    ? { status: 'server' }
    : { status: 'server', libraryDueWatch: currentWatch };
}

function notificationAnalyticsCategory(data: unknown) {
  const reminder = personalReminderCategory(data);
  if (reminder) return reminder;
  if (isDormAnnouncementData(data)) return 'dormitory';
  const type = data && typeof data === 'object' && 'type' in data ? data.type : undefined;
  return notificationCategory(typeof type === 'string' ? type : '');
}

/**
 * 監聽接收到的通知（前景）
 */
export function addNotificationReceivedListener(
  callback: (notification: Notifications.Notification) => void,
): Notifications.EventSubscription {
  return Notifications.addNotificationReceivedListener((notification) => {
    trackEvent('notification_received', {
      category: notificationAnalyticsCategory(notification.request.content.data),
    });
    callback(notification);
  });
}

/**
 * 監聽用戶點擊通知的回應
 */
export function addNotificationResponseReceivedListener(
  callback: (response: Notifications.NotificationResponse) => void,
): Notifications.EventSubscription {
  return Notifications.addNotificationResponseReceivedListener((response) => {
    trackEvent('notification_clicked', {
      category: notificationAnalyticsCategory(response.notification.request.content.data),
    });
    callback(response);
  });
}

export async function getLastNotificationResponseAsync(): Promise<Notifications.NotificationResponse | null> {
  return Notifications.getLastNotificationResponseAsync();
}

export async function clearLastNotificationResponseAsync(): Promise<void> {
  await Notifications.clearLastNotificationResponseAsync();
}

export async function getBadgeCountAsync(): Promise<number> {
  return Notifications.getBadgeCountAsync();
}

export async function setBadgeCountAsync(count: number): Promise<boolean> {
  return Notifications.setBadgeCountAsync(count);
}

export async function scheduleLocalNotification(
  title: string,
  body: string,
  data?: Record<string, any>,
  trigger?: Notifications.NotificationTriggerInput,
  channelId?: string,
): Promise<string> {
  const content: any = {
    title,
    body,
    data,
    sound: true,
  };
  if (Platform.OS === 'android') {
    content.channelId = channelId ?? 'default';
  }

  return Notifications.scheduleNotificationAsync({
    content,
    trigger: trigger ?? null,
  });
}

export async function cancelAllScheduledNotifications(): Promise<void> {
  await Notifications.cancelAllScheduledNotificationsAsync();
}

export async function dismissAllNotifications(): Promise<void> {
  await Notifications.dismissAllNotificationsAsync();
}

/**
 * 取消特定排程通知
 */
export async function cancelNotification(notificationId: string): Promise<void> {
  await Notifications.cancelScheduledNotificationAsync(notificationId);
}

/**
 * 取得所有排程的通知
 */
export async function getAllScheduledNotifications(): Promise<Notifications.NotificationRequest[]> {
  return Notifications.getAllScheduledNotificationsAsync();
}

export type ScheduledNotificationConfig = {
  title: string;
  body: string;
  data?: Record<string, any>;
  trigger: {
    weekday?: number;
    hour: number;
    minute: number;
    repeats?: boolean;
    seconds?: number;
  };
  channelId?: string;
};

/**
 * 排程推播通知（支援週期性推播）
 */
export async function schedulePushNotification(
  config: ScheduledNotificationConfig,
): Promise<string> {
  const { title, body, data, trigger, channelId } = config;

  const types = Notifications.SchedulableTriggerInputTypes;
  const channel = Platform.OS === 'android' ? { channelId: channelId ?? 'default' } : {};
  let triggerInput: Notifications.SchedulableNotificationTriggerInput;

  if (trigger.weekday === undefined && trigger.seconds !== undefined) {
    triggerInput = {
      type: types.TIME_INTERVAL,
      seconds: trigger.seconds,
      repeats: trigger.repeats ?? false,
      ...channel,
    };
  } else {
    const clock = { hour: trigger.hour, minute: trigger.minute, ...channel };
    triggerInput =
      trigger.weekday === undefined
        ? { type: types.DAILY, ...clock }
        : { type: types.WEEKLY, weekday: trigger.weekday, ...clock };
    if (!trigger.repeats) {
      // DAILY and WEEKLY always recur in Expo. Preserve one-shot clock requests.
      const date = await Notifications.getNextTriggerDateAsync(triggerInput);
      if (date === null) throw new Error('找不到下一個提醒時間');
      triggerInput = { type: types.DATE, date, ...channel };
    }
  }

  const notificationId = await Notifications.scheduleNotificationAsync({
    content: { title, body, data, sound: true },
    trigger: triggerInput,
  });

  trackEvent('notification_scheduled', { triggerType: triggerInput.type });

  return notificationId;
}

/**
 * 立即發送本地通知
 */
export async function sendImmediateNotification(
  title: string,
  body: string,
  data?: Record<string, any>,
  channelId?: string,
): Promise<string> {
  const content: any = {
    title,
    body,
    data,
    sound: true,
  };
  if (Platform.OS === 'android') {
    content.channelId = channelId ?? 'default';
  }

  return Notifications.scheduleNotificationAsync({
    content,
    trigger: null,
  });
}

/**
 * 顯示即將到來的通知（用於測試和調試）
 */
export async function getUpcomingNotifications(): Promise<
  {
    id: string;
    title: string;
    body: string;
    trigger: any;
  }[]
> {
  const scheduled = await getAllScheduledNotifications();
  return scheduled.map((n) => ({
    id: n.identifier,
    title: n.content.title ?? '',
    body: n.content.body ?? '',
    trigger: n.trigger,
  }));
}
