import { act, renderHook } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import * as Notifications from 'expo-notifications';
import { defaultNotificationPreferences } from '@campus/shared/src/notifications';
import { useAssistantReplyNotice } from '../hooks/useAssistantReplyNotice';
import {
  ASSISTANT_REPLY_POPUP_BODY,
  ASSISTANT_REPLY_POPUP_TITLE,
  isAssistantReplyNotificationData,
  readAssistantReplyNotices,
  resetAssistantReplyNoticesForTests,
} from '../services/assistantReplyNotices';
import { agentNotificationPermission, ensureAgentNotificationChannel } from '../services/agentPerception/notificationScheduler';
import { cachedNotificationPreferences } from '../services/notifications';

jest.mock('expo-notifications', () => ({
  scheduleNotificationAsync: jest.fn(async () => 'popup-1'),
  dismissNotificationAsync: jest.fn(async () => undefined),
}));
jest.mock('../services/agentPerception/notificationScheduler', () => ({
  AGENT_ANDROID_CHANNEL: 'nuni-agent',
  agentNotificationPermission: jest.fn(async () => 'granted'),
  ensureAgentNotificationChannel: jest.fn(async () => undefined),
}));
jest.mock('../services/notifications', () => ({
  defaultNotificationPreferences: jest.requireActual('@campus/shared/src/notifications').defaultNotificationPreferences,
  cachedNotificationPreferences: jest.fn(async () => null),
}));

type Message = { role: string; content: string };
const QUESTION: Message = { role: 'user', content: '下週有哪些考試？' };
const ANSWER: Message = { role: 'assistant', content: '下週二有資料庫期中考，在 B302。' };
const NOON = Date.parse('2026-12-13T04:00:00.000Z'); // 12:00 Taipei

let clock = 0;
let appStateHandlers: ((status: AppStateStatus) => void)[] = [];
const originalAppState = AppState.currentState;
let focused = true;
let focusHandlers: (() => void)[] = [];
const navigation = {
  isFocused: () => focused,
  addListener: (_event: 'focus', callback: () => void) => {
    focusHandlers.push(callback);
    return () => {
      focusHandlers = focusHandlers.filter((item) => item !== callback);
    };
  },
};

function setAppState(status: AppStateStatus) {
  AppState.currentState = status;
  for (const handler of [...appStateHandlers]) handler(status);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

async function flush() {
  for (let index = 0; index < 6; index += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function mount(initial: { owner?: string; uid?: string; scope?: () => boolean } = {}) {
  const props = {
    owner: initial.owner ?? 'firebase:alice',
    uid: initial.uid ?? 'alice',
    schoolId: 'pu',
    messages: [] as Message[],
    isScopeCurrent: initial.scope ?? (() => true),
    navigation,
  };
  const view = renderHook((current: typeof props) => useAssistantReplyNotice(current), {
    initialProps: props,
  });
  return {
    ...view,
    props,
    reply(extra: Partial<typeof props> = {}) {
      Object.assign(props, extra, { messages: [...props.messages, QUESTION, ANSWER] });
      view.rerender({ ...props });
    },
    change(extra: Partial<typeof props>) {
      Object.assign(props, extra);
      view.rerender({ ...props });
    },
  };
}

beforeEach(() => {
  clock = NOON;
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  resetAssistantReplyNoticesForTests();
  appStateHandlers = [];
  focusHandlers = [];
  focused = true;
  AppState.currentState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, handler: (status: AppStateStatus) => void) => {
    appStateHandlers.push(handler);
    return {
      remove: () => {
        appStateHandlers = appStateHandlers.filter((item) => item !== handler);
      },
    };
  }) as never);
  jest.mocked(Notifications.scheduleNotificationAsync).mockClear().mockResolvedValue('popup-1');
  jest.mocked(Notifications.dismissNotificationAsync).mockClear();
  jest.mocked(agentNotificationPermission).mockReset().mockResolvedValue('granted');
  jest.mocked(ensureAgentNotificationChannel).mockReset().mockResolvedValue(undefined);
  jest.mocked(cachedNotificationPreferences).mockReset().mockResolvedValue(null);
});

afterEach(() => {
  jest.mocked(Date.now).mockRestore();
  AppState.currentState = originalAppState;
  jest.mocked(AppState.addEventListener).mockRestore();
});

test('a reply read on screen leaves no notice and no pop-up', async () => {
  const view = mount();
  view.reply();
  await flush();
  expect(readAssistantReplyNotices('firebase:alice')).toEqual([]);
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
});

test('a reply that lands on another tab waits on the notification page without a pop-up', async () => {
  const view = mount();
  focused = false;
  view.reply();
  await flush();
  expect(readAssistantReplyNotices('firebase:alice')).toEqual([
    expect.objectContaining({ title: '下週有哪些考試？', body: '下週二有資料庫期中考，在 B302。', read: false }),
  ]);
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  // Coming back to the conversation reads it.
  focused = true;
  act(() => {
    for (const handler of focusHandlers) handler();
  });
  expect(readAssistantReplyNotices('firebase:alice')[0]?.read).toBe(true);
});

test('in the background the pop-up says only that nuni replied', async () => {
  const view = mount();
  AppState.currentState = 'background';
  view.reply();
  await flush();
  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
  const request = jest.mocked(Notifications.scheduleNotificationAsync).mock.calls[0]![0];
  expect(request.content).toEqual(
    expect.objectContaining({ title: ASSISTANT_REPLY_POPUP_TITLE, body: ASSISTANT_REPLY_POPUP_BODY }),
  );
  expect(JSON.stringify(request)).not.toMatch(/考試|資料庫|B302/);
  expect(isAssistantReplyNotificationData(request.content.data)).toBe(true);
  expect(request.trigger).toBeNull();
  expect(cachedNotificationPreferences).toHaveBeenCalledWith('alice', 'pu');
  // Returning to the app reads the notice.
  act(() => setAppState('active'));
  expect(readAssistantReplyNotices('firebase:alice')[0]?.read).toBe(true);
});

test('the 助理回覆 switch, quiet hours and the permission each stop the pop-up, not the notice', async () => {
  const view = mount();
  AppState.currentState = 'background';
  jest.mocked(cachedNotificationPreferences).mockResolvedValue({
    ...defaultNotificationPreferences,
    assistantReplies: false,
  });
  view.reply();
  await flush();
  jest.mocked(cachedNotificationPreferences).mockResolvedValue({
    ...defaultNotificationPreferences,
    quietHoursEnabled: true,
    quietHoursStart: '11:00',
    quietHoursEnd: '13:00',
  });
  view.reply();
  await flush();
  jest.mocked(cachedNotificationPreferences).mockResolvedValue(null);
  jest.mocked(agentNotificationPermission).mockResolvedValue('denied');
  view.reply();
  await flush();
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  expect(readAssistantReplyNotices('firebase:alice')).toHaveLength(1);
  expect(readAssistantReplyNotices('firebase:alice')[0]?.read).toBe(false);
});

test('a nuni account pops up on the default switches without reading school preferences', async () => {
  const view = mount({ owner: 'nuni:acc-1', uid: '' });
  AppState.currentState = 'background';
  view.reply();
  await flush();
  expect(cachedNotificationPreferences).not.toHaveBeenCalled();
  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
  expect(readAssistantReplyNotices('nuni:acc-1')).toHaveLength(1);
});

test('a guest gets neither a notice nor a pop-up', async () => {
  const view = mount({ owner: '', uid: '' });
  AppState.currentState = 'background';
  view.reply();
  await flush();
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  expect(readAssistantReplyNotices('')).toEqual([]);
});

describe('each wait is followed by a fresh look', () => {
  test('coming back to the app during the permission check drops the pop-up', async () => {
    const permission = deferred<'granted'>();
    jest.mocked(agentNotificationPermission).mockReturnValue(permission.promise);
    const view = mount();
    AppState.currentState = 'background';
    view.reply();
    act(() => setAppState('active'));
    permission.resolve('granted');
    await flush();
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  test('another account signing in during the preferences read drops the pop-up', async () => {
    const preferences = deferred<null>();
    jest.mocked(cachedNotificationPreferences).mockReturnValue(preferences.promise);
    const view = mount();
    AppState.currentState = 'background';
    view.reply();
    await flush();
    view.change({ owner: 'firebase:bob', uid: 'bob' });
    preferences.resolve(null);
    await flush();
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  test('a scope that is no longer current drops the pop-up', async () => {
    let current = true;
    const preferences = deferred<null>();
    jest.mocked(cachedNotificationPreferences).mockReturnValue(preferences.promise);
    const view = mount({ scope: () => current });
    AppState.currentState = 'background';
    view.reply();
    await flush();
    current = false;
    preferences.resolve(null);
    await flush();
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  test('quiet hours that begin during the last wait drop the pop-up', async () => {
    const channel = deferred<void>();
    jest.mocked(ensureAgentNotificationChannel).mockReturnValue(channel.promise);
    jest.mocked(cachedNotificationPreferences).mockResolvedValue({
      ...defaultNotificationPreferences,
      quietHoursEnabled: true,
      quietHoursStart: '13:00',
      quietHoursEnd: '14:00',
    });
    const view = mount();
    AppState.currentState = 'background';
    view.reply();
    await flush();
    clock = Date.parse('2026-12-13T05:30:00.000Z'); // 13:30 Taipei
    channel.resolve();
    await flush();
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  test.each([
    ['the 助理回覆 switch turned off', { assistantReplies: false }],
    ['all notifications turned off', { enabled: false }],
    ['quiet hours changed to cover now', { quietHoursEnabled: true, quietHoursStart: '11:00', quietHoursEnd: '13:00' }],
  ])('%s during the channel wait drops the pop-up and keeps the notice', async (_name, change) => {
    const channel = deferred<void>();
    jest.mocked(ensureAgentNotificationChannel).mockReturnValue(channel.promise);
    jest.mocked(cachedNotificationPreferences).mockResolvedValue({ ...defaultNotificationPreferences });
    const view = mount();
    AppState.currentState = 'background';
    view.reply();
    await flush();
    expect(ensureAgentNotificationChannel).toHaveBeenCalledTimes(1);
    jest.mocked(cachedNotificationPreferences).mockResolvedValue({ ...defaultNotificationPreferences, ...change });
    channel.resolve();
    await flush();
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(readAssistantReplyNotices('firebase:alice')).toEqual([expect.objectContaining({ read: false })]);
  });

  test('the switch turned off while the OS shows the pop-up takes it back and keeps the notice', async () => {
    const scheduled = deferred<string>();
    jest.mocked(Notifications.scheduleNotificationAsync).mockReturnValue(scheduled.promise);
    jest.mocked(cachedNotificationPreferences).mockResolvedValue({ ...defaultNotificationPreferences });
    const view = mount();
    AppState.currentState = 'background';
    view.reply();
    await flush();
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    jest.mocked(cachedNotificationPreferences).mockResolvedValue({ ...defaultNotificationPreferences, enabled: false });
    scheduled.resolve('popup-1');
    await flush();
    expect(Notifications.dismissNotificationAsync).toHaveBeenCalledWith('popup-1');
    expect(readAssistantReplyNotices('firebase:alice')).toEqual([expect.objectContaining({ read: false })]);
  });

  test('a switches read that fails after a wait counts as no', async () => {
    const channel = deferred<void>();
    jest.mocked(ensureAgentNotificationChannel).mockReturnValue(channel.promise);
    jest.mocked(cachedNotificationPreferences).mockResolvedValue({ ...defaultNotificationPreferences });
    const view = mount();
    AppState.currentState = 'background';
    view.reply();
    await flush();
    jest.mocked(cachedNotificationPreferences).mockRejectedValue(new Error('storage unavailable'));
    channel.resolve();
    await flush();
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  test('switches that stay on still pop up once, read again after each wait', async () => {
    jest.mocked(cachedNotificationPreferences).mockResolvedValue({ ...defaultNotificationPreferences });
    const view = mount();
    AppState.currentState = 'background';
    view.reply();
    await flush();
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    expect(Notifications.dismissNotificationAsync).not.toHaveBeenCalled();
    expect(cachedNotificationPreferences).toHaveBeenCalledTimes(3);
    expect(cachedNotificationPreferences).toHaveBeenCalledWith('alice', 'pu');
  });

  test('leaving the conversation screen drops a pop-up still waiting', async () => {
    const permission = deferred<'granted'>();
    jest.mocked(agentNotificationPermission).mockReturnValue(permission.promise);
    const view = mount();
    AppState.currentState = 'background';
    view.reply();
    view.unmount();
    permission.resolve('granted');
    await flush();
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  test('a pop-up shown just after the person came back is taken back', async () => {
    const scheduled = deferred<string>();
    jest.mocked(Notifications.scheduleNotificationAsync).mockReturnValue(scheduled.promise);
    const view = mount();
    AppState.currentState = 'background';
    view.reply();
    await flush();
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    act(() => setAppState('active'));
    scheduled.resolve('popup-1');
    await flush();
    expect(Notifications.dismissNotificationAsync).toHaveBeenCalledWith('popup-1');
  });
});
