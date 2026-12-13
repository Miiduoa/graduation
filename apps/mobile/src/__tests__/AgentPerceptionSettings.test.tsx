import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { Alert, Linking } from 'react-native';
import { analyzeAgentUtterance, answerAgentAsk, parseAgentAsk } from '@campus/shared/src/agentAsk';
import { AGENT_INSIGHT_GROUPS, activeAgentInsights } from '@campus/shared/src/agentInsights';
import {
  agentCoverageLines,
  attendAgentMind,
  composeAgentBrief,
  createAgentMind,
  rememberInAgentMind,
  type AgentMindState,
} from '@campus/shared/src/agentMind';
import { agentSignal, buildAgentWorld, type AgentSignal } from '@campus/shared/src/agentPerception';
import {
  AGENT_SETTINGS_PRIVACY,
  AGENT_SETTINGS_TITLE,
  AgentPerceptionSettingsSection,
} from '../components/agentPerception/AgentPerceptionSettingsSection';
import { AgentPerceptionSettingsScreen } from '../screens/AgentPerceptionSettingsScreen';
import { AgentPerceptionContext, type AgentPerceptionValue } from '../state/agentPerceptionContext';
import { applyTheme } from '../ui/theme';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 80 }));
const mockRootNavigateNested = jest.fn((..._args: unknown[]) => true);
const mockSchoolReady = jest.fn(() => true);
jest.mock('../app/rootNavigation', () => ({
  rootNavigateNested: (...args: unknown[]) => mockRootNavigateNested(...args),
  isSchoolNavigationReady: () => mockSchoolReady(),
}));

const HOUR = 3_600_000;
/** Monday morning in Taipei. */
const NOW = new Date('2026-12-07T09:55:00+08:00').getTime();
const FORBIDDEN = /為你推薦|智慧|AI 幫你/;

/** A mind that has really looked at one class and one assignment, built with the engine itself. */
function noticedMind(patch: Partial<AgentMindState['settings']> = {}): AgentMindState {
  const signals = (list: (AgentSignal | null)[]) =>
    list.filter((signal): signal is AgentSignal => signal !== null);
  const world = buildAgentWorld({
    schoolId: 'pu',
    now: NOW,
    parts: [
      {
        domain: 'class',
        status: 'ready',
        checkedAt: NOW,
        signals: signals([
          agentSignal({
            domain: 'class',
            key: 'c1',
            kind: 'class',
            title: '微積分',
            place: 'E201',
            state: 'active',
            startsAt: NOW + 15 * 60_000,
            endsAt: NOW + 2 * HOUR,
          }),
        ]),
      },
      {
        domain: 'coursework',
        status: 'ready',
        checkedAt: NOW,
        signals: signals([
          agentSignal({
            domain: 'coursework',
            key: 'w1',
            kind: 'assignment',
            title: '線性代數作業三',
            context: '線性代數',
            state: 'open',
            dueAt: NOW + 20 * HOUR,
            href: '/classroom',
          }),
        ]),
      },
      { domain: 'notification', status: 'missing', note: 'needs_school_login', signals: [] },
      { domain: 'announcement', status: 'unavailable', signals: [] },
    ],
  });
  const mind = attendAgentMind(createAgentMind('pu', NOW), {
    world,
    now: NOW,
    foreground: true,
  }).state;
  return { ...mind, settings: { ...mind.settings, ...patch } };
}

/** A mind the user has already taught: one memory, one standing watch, one reminder. */
function taughtMind(patch: Partial<AgentMindState['settings']> = {}): AgentMindState {
  let mind = rememberInAgentMind(
    noticedMind(patch),
    analyzeAgentUtterance('我比較喜歡早上讀書').candidates[0],
    'learned',
    NOW,
  ).state;
  for (const sentence of ['幫我留意獎學金的公告', '明天早上八點提醒我帶報告']) {
    const intent = parseAgentAsk(sentence, NOW);
    if (!intent) throw new Error('The engine no longer understands: ' + sentence);
    mind = answerAgentAsk(mind, intent, NOW).state;
  }
  return mind;
}

function perception(
  state: AgentMindState,
  patch: Partial<AgentPerceptionValue> = {},
): AgentPerceptionValue {
  return {
    ready: true,
    identity: {
      owner: 'guest:device',
      schoolId: 'pu',
      kind: 'guest',
      firebaseUid: null,
      platformAccountId: null,
    },
    state,
    now: NOW,
    enabled: state.settings.enabled,
    brief: null,
    active: [],
    newCount: 0,
    badgeCount: 0,
    nudge: null,
    coverage: state.settings.enabled ? agentCoverageLines(state.world) : [],
    canAnswer: jest.fn(() => false),
    grounded: jest.fn(() => false),
    ask: jest.fn(async () => null),
    heard: jest.fn(),
    learn: jest.fn(() => []),
    act: jest.fn(),
    open: jest.fn(),
    markSeen: jest.fn(),
    forget: jest.fn(),
    unwatch: jest.fn(),
    cancelReminders: jest.fn(),
    updateSettings: jest.fn(),
    pause: jest.fn(),
    situation: jest.fn(() => ''),
    refresh: jest.fn(async () => undefined),
    erase: jest.fn(async () => undefined),
    dismissNudge: jest.fn(),
    notificationPermission: 'undetermined',
    requestSystemNotifications: jest.fn(async () => 'undetermined' as const),
    ...patch,
  };
}

function settingsFor(value: AgentPerceptionValue | null) {
  return (
    <AgentPerceptionContext.Provider value={value}>
      <AgentPerceptionSettingsSection />
    </AgentPerceptionContext.Provider>
  );
}

function show(value: AgentPerceptionValue | null) {
  return render(settingsFor(value));
}

const toggle = (name: string | RegExp) => screen.getByRole('switch', { name });
const checked = (name: string | RegExp) => !!toggle(name).props.accessibilityState?.checked;
const locked = (name: string | RegExp) => !!toggle(name).props.accessibilityState?.disabled;
const openGroup = (title: string) =>
  fireEvent.press(screen.getByRole('button', { name: new RegExp('^' + title) }));

beforeEach(() => {
  jest.useFakeTimers({
    doNotFake: [
      'nextTick',
      'setImmediate',
      'clearImmediate',
      'queueMicrotask',
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'performance',
      'hrtime',
    ],
  });
  jest.setSystemTime(NOW);
  jest.clearAllMocks();
  applyTheme('light');
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('renders nothing where the provider is not mounted or has not looked yet', () => {
  expect(show(null).toJSON()).toBeNull();
  expect(show({ ...perception(noticedMind()), ready: false, state: null }).toJSON()).toBeNull();
});

test('says what is true on a phone: data stays here and goes with the school sign-out; scheduled notifications arrive while closed, new changes wait', () => {
  const view = show(perception(noticedMind()));
  expect(screen.getByText(AGENT_SETTINGS_TITLE)).toBeTruthy();
  expect(AGENT_SETTINGS_TITLE).toBe('留意與通知設定');
  expect(screen.queryByText(AGENT_SETTINGS_PRIVACY)).toBeNull();
  // The one sign-out that wipes it, and the control that wipes it at any other time (a nuni
  // account's sign-out leaves that account's copy on the phone).
  const privacy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  fireEvent.press(screen.getByRole('button', { name: '資料與隱私' }));
  expect(privacy).toHaveBeenCalledWith('資料與隱私', AGENT_SETTINGS_PRIVACY);
  expect(AGENT_SETTINGS_PRIVACY).toBe(
    '資料只保存在這支手機本機。登出學校帳號時會一併清除；其他時候可以用最下方的「清除這台裝置的留意紀錄」。',
  );
  expect(screen.getByRole('button', { name: '清除這台裝置的留意紀錄' })).toBeTruthy();
  expect(screen.queryByText(/App 關著時不會留意新的變化，下次打開才會看到/)).toBeNull();
  expect(toggle('使用系統通知').props.accessibilityHint).toMatch(/已經知道的事/);
  expect(screen.getByText('持續留意中')).toBeTruthy();
  expect(screen.queryByText('正在留意 2 種資料')).toBeNull();
  const text = JSON.stringify(view.toJSON());
  expect(text).not.toMatch(FORBIDDEN);
  expect(text).not.toMatch(/瀏覽器|分頁/);
  // Nothing claims it watches while closed, or reads mail, other apps or files.
  expect(text).not.toMatch(/關著.{0,6}(也|仍)會?留意|郵件|信件|其他 App|檔案/);
});

test('turns the whole thing, and each way of being told, on and off', () => {
  const value = perception(noticedMind());
  show(value);
  fireEvent.press(toggle('持續留意'));
  expect(value.updateSettings).toHaveBeenLastCalledWith({ enabled: false });
  fireEvent.press(toggle('在畫面上先告訴我'));
  expect(value.updateSettings).toHaveBeenLastCalledWith({ nudge: false });
  openGroup('學習與紀錄');
  fireEvent.press(toggle('從對話記住我說的事'));
  expect(value.updateSettings).toHaveBeenLastCalledWith({ learn: false });
  fireEvent.press(toggle('記錄我常用的功能'));
  expect(value.updateSettings).toHaveBeenLastCalledWith({ activity: false });
});

test('offers the lead times as chips, keeps an unusual current value, and sets the one tapped', () => {
  const value = perception(noticedMind({ leadMinutes: 25 }));
  show(value);
  fireEvent.press(screen.getByRole('button', { name: '提前提醒，25 分鐘' }));
  const options = within(screen.getByLabelText('上課或活動前幾分鐘提醒'));
  for (const minutes of [5, 10, 15, 20, 25, 30, 45, 60])
    expect(options.getByRole('button', { name: `${minutes} 分鐘` })).toBeTruthy();
  expect(options.getByRole('button', { name: '25 分鐘' }).props.accessibilityState).toMatchObject({
    selected: true,
  });
  fireEvent.press(options.getByRole('button', { name: '30 分鐘' }));
  expect(value.updateSettings).toHaveBeenLastCalledWith({ leadMinutes: 30 });
  expect(screen.queryByLabelText('上課或活動前幾分鐘提醒')).toBeNull();
});

test('keeps the quiet hours whole when one end changes, ignores a half-typed time, and flags one that is not a time', () => {
  const value = perception(noticedMind({ quiet: { enabled: true, start: '23:00', end: '07:00' } }));
  show(value);
  fireEvent.changeText(screen.getByLabelText('勿擾開始時間'), '22:30');
  expect(value.updateSettings).toHaveBeenLastCalledWith({
    quiet: { enabled: true, start: '22:30', end: '07:00' },
  });
  jest.mocked(value.updateSettings).mockClear();
  fireEvent.changeText(screen.getByLabelText('勿擾結束時間'), '7:');
  expect(value.updateSettings).not.toHaveBeenCalled();
  expect(screen.queryByText(/請輸入完整的結束時間/)).toBeNull();
  expect(screen.getByLabelText('勿擾結束時間').props.value).toBe('7:');
  fireEvent.changeText(screen.getByLabelText('勿擾結束時間'), '25:00');
  expect(value.updateSettings).not.toHaveBeenCalled();
  expect(screen.getByText('請輸入完整的結束時間（24 小時制），例如 07:00。')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('勿擾結束時間'), '6:3');
  fireEvent(screen.getByLabelText('勿擾結束時間'), 'blur');
  expect(screen.getByText('請輸入完整的結束時間（24 小時制），例如 07:00。')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('勿擾結束時間'), '06:30');
  expect(value.updateSettings).toHaveBeenLastCalledWith({
    quiet: { enabled: true, start: '23:00', end: '06:30' },
  });
  expect(screen.queryByText(/請輸入完整的結束時間/)).toBeNull();
});

test('quiet-hour fields cannot be edited while quiet hours are off', () => {
  show(perception(noticedMind({ quiet: { enabled: false, start: '23:00', end: '07:00' } })));
  expect(screen.getByLabelText('勿擾開始時間').props.editable).toBe(false);
});

test('lists every kind of proactive note exactly once and mutes a whole group together', () => {
  const value = perception(noticedMind());
  show(value);
  openGroup('提醒內容');
  for (const group of AGENT_INSIGHT_GROUPS) {
    expect(screen.getAllByRole('switch', { name: group.label })).toHaveLength(1);
    expect(checked(group.label)).toBe(true);
  }
  const coursework = AGENT_INSIGHT_GROUPS.find((group) => group.id === 'coursework')!;
  fireEvent.press(toggle(coursework.label));
  expect(value.updateSettings).toHaveBeenLastCalledWith({ mutedKinds: [...coursework.kinds] });
});

test('un-mutes only the kinds of the group that was switched back on', () => {
  const [first, second] = AGENT_INSIGHT_GROUPS;
  const value = perception(noticedMind({ mutedKinds: [...first.kinds, ...second.kinds] }));
  show(value);
  openGroup('提醒內容');
  expect(checked(first.label)).toBe(false);
  fireEvent.press(toggle(first.label));
  expect(value.updateSettings).toHaveBeenLastCalledWith({ mutedKinds: [...second.kinds] });
});

test('asks the phone before turning system notifications on, and explains a refusal', async () => {
  const request = jest.fn(async () => 'denied' as const);
  const value = perception(noticedMind(), { requestSystemNotifications: request });
  show(value);
  expect(checked('使用系統通知')).toBe(false);
  await act(async () => {
    fireEvent.press(toggle('使用系統通知'));
  });
  expect(request).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/手機沒有允許 nuni 發通知，所以系統通知維持關閉/)).toBeTruthy();
  expect(value.updateSettings).not.toHaveBeenCalled();
});

test('shows the switch off and locked while the phone blocks notifications, with a way to its settings', () => {
  const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
  show(perception(noticedMind({ systemNotify: true }), { notificationPermission: 'denied' }));
  expect(checked('使用系統通知')).toBe(false);
  expect(locked('使用系統通知')).toBe(true);
  expect(toggle('使用系統通知').props.accessibilityHint).toMatch(/手機目前不允許 nuni 發通知/);
  fireEvent.press(screen.getByRole('button', { name: '開啟手機設定' }));
  expect(openSettings).toHaveBeenCalledTimes(1);
});

test('turns system notifications off without asking the phone again', () => {
  const request = jest.fn(async () => 'granted' as const);
  const value = perception(noticedMind({ systemNotify: true }), {
    notificationPermission: 'granted',
    requestSystemNotifications: request,
  });
  show(value);
  expect(checked('使用系統通知')).toBe(true);
  fireEvent.press(toggle('使用系統通知'));
  expect(request).not.toHaveBeenCalled();
  expect(value.updateSettings).toHaveBeenLastCalledWith({ systemNotify: false });
});

test('shows what it remembers, watches and will remind, each with its own way out', () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const state = taughtMind();
  const value = perception(state);
  show(value);
  const [memory] = state.memories;
  const [watch] = state.watches;
  const [reminder] = state.reminders;
  openGroup('記得的事');
  openGroup('交代的留意與提醒');
  fireEvent.press(screen.getByRole('button', { name: `忘記：${memory.text}` }));
  expect(value.forget).toHaveBeenLastCalledWith([memory.id]);
  fireEvent.press(screen.getByRole('button', { name: `不再留意：${watch.text}` }));
  expect(value.unwatch).toHaveBeenLastCalledWith([watch.id]);
  // The name of the control says when as well: tomorrow at eight, as the reminder was asked for.
  fireEvent.press(screen.getByRole('button', { name: new RegExp(`^取消提醒：${reminder.text}，.+ 08:00$`) }));
  expect(value.cancelReminders).toHaveBeenLastCalledWith([reminder.id]);
  expect(screen.queryByText('1 個留意・1 個提醒')).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: '全部忘記' }));
  expect(value.forget).toHaveBeenLastCalledWith([memory.id]);
  expect(alert.mock.calls[0][0]).toBe('忘記所有記得的事？');
});

test('forgets all device memories only after confirmation, once, without clearing watches or reminders', () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const value = perception(taughtMind());
  show(value);
  openGroup('記得的事');
  fireEvent.press(screen.getByRole('button', { name: '全部忘記' }));
  expect(value.forget).not.toHaveBeenCalled();
  expect(alert.mock.calls[0][0]).toBe('忘記所有記得的事？');
  expect(alert.mock.calls[0][1]).toBe('將清除這台裝置記得的事。提醒與留意項目會保留。');
  const confirm = alert.mock.calls[0][2]!.find(button => button.text === '全部忘記')!;
  expect(confirm.style).toBe('destructive');
  confirm.onPress?.();
  confirm.onPress?.();
  expect(value.forget).toHaveBeenCalledTimes(1);
  expect(value.forget).toHaveBeenCalledWith('all');
  expect(value.unwatch).not.toHaveBeenCalled();
  expect(value.cancelReminders).not.toHaveBeenCalled();
  expect(value.erase).not.toHaveBeenCalled();
  expect(value.updateSettings).not.toHaveBeenCalled();
});

test.each(['cancel', 'dismiss'])('retains memories after %s and ignores a late confirmation from the closed dialog', action => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const value = perception(taughtMind());
  show(value);
  openGroup('記得的事');
  fireEvent.press(screen.getByRole('button', { name: '全部忘記' }));
  const [, , buttons, options] = alert.mock.calls[0];
  if (action === 'cancel') buttons!.find(button => button.text === '保留記憶')!.onPress?.();
  else options?.onDismiss?.();
  buttons!.find(button => button.text === '全部忘記')!.onPress?.();
  expect(value.forget).not.toHaveBeenCalled();
  expect(screen.getByText(value.state!.memories[0].text)).toBeTruthy();
});

test.each(['account', 'campus', 'logout', 'away-and-back'])('ignores an old forget dialog after a %s transition', change => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const value = perception(taughtMind());
  const view = show(value);
  openGroup('記得的事');
  fireEvent.press(screen.getByRole('button', { name: '全部忘記' }));
  const confirm = alert.mock.calls[0][2]!.find(button => button.text === '全部忘記')!;
  const next = perception(taughtMind(), change === 'logout'
    ? { ready: false, state: null, identity: null }
    : { identity: change === 'campus'
      ? { ...value.identity!, schoolId: 'nthu' }
      : { ...value.identity!, owner: 'firebase:student-b', kind: 'firebase', firebaseUid: 'student-b' } });
  view.rerender(settingsFor(next));
  if (change === 'away-and-back') view.rerender(settingsFor(value));
  confirm.onPress?.();
  expect(value.forget).not.toHaveBeenCalled();
  expect(next.forget).not.toHaveBeenCalled();
});

test('an unmounted settings screen cannot clear memories through a remaining native dialog', () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const value = perception(taughtMind());
  const view = show(value);
  openGroup('記得的事');
  fireEvent.press(screen.getByRole('button', { name: '全部忘記' }));
  const confirm = alert.mock.calls[0][2]!.find(button => button.text === '全部忘記')!;
  view.unmount();
  confirm.onPress?.();
  expect(value.forget).not.toHaveBeenCalled();
});

test('words a reminder put off past midnight for the day it is read on', () => {
  // Said on Monday evening and put off for an hour late that night: by Tuesday "明天的考試" is that day's exam.
  const later = new Date('2026-12-08T00:05:00+08:00').getTime();
  const state: AgentMindState = {
    ...noticedMind(),
    reminders: [
      {
        id: 'rem_00000000000000a1',
        text: '準備明天的考試',
        at: later + 25 * 60_000,
        repeat: null,
        createdAt: later - 3 * 3_600_000,
        doneAt: null,
      },
      {
        id: 'rem_00000000000000a2',
        text: '明天要早起',
        at: later + 22 * 3_600_000,
        repeat: 'daily',
        createdAt: later - 3 * 3_600_000,
        doneAt: null,
      },
    ],
  };
  const value = perception(state, { now: later });
  show(value);
  openGroup('交代的留意與提醒');
  expect(screen.getByText('準備12/8的考試')).toBeTruthy();
  expect(screen.queryByText('準備明天的考試')).toBeNull();
  // One that repeats is worded for every day it comes on, and keeps its words.
  expect(screen.getByText('明天要早起')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: '取消提醒：準備12/8的考試，今天 00:30' }));
  expect(value.cancelReminders).toHaveBeenLastCalledWith(['rem_00000000000000a1']);
});

test('names the control of each reminder with its time, so two that read the same are told apart', () => {
  // Both set on Monday evening, one with the date and one with 明天: by Tuesday morning they read the same.
  const set = new Date('2026-12-07T21:30:00+08:00').getTime();
  const morning = new Date('2026-12-08T06:00:00+08:00').getTime();
  const state: AgentMindState = {
    ...noticedMind(),
    reminders: [
      { id: 'rem_00000000000000b1', text: '準備12/8的考試', at: set + 10 * 3_600_000, repeat: null, createdAt: set, doneAt: null },
      { id: 'rem_00000000000000b2', text: '準備明天的考試', at: set + 11 * 3_600_000, repeat: null, createdAt: set, doneAt: null },
    ],
  };
  const value = perception(state, { now: morning });
  show(value);
  openGroup('交代的留意與提醒');
  expect(screen.getAllByText('準備12/8的考試')).toHaveLength(2);
  expect(screen.getByRole('button', { name: '取消提醒：準備12/8的考試，今天 07:30' })).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: '取消提醒：準備12/8的考試，今天 08:30' }));
  expect(value.cancelReminders).toHaveBeenLastCalledWith(['rem_00000000000000b2']);
});

test('names the control of a reminder that repeats with its repeat, so it is told apart from one that comes once', () => {
  // The same task at the same time, once and every day: the time alone would name both controls alike.
  const at = new Date('2026-12-07T18:00:00+08:00').getTime();
  const state: AgentMindState = {
    ...noticedMind(),
    reminders: [
      { id: 'rem_00000000000000c1', text: '吃藥', at, repeat: null, createdAt: NOW - HOUR, doneAt: null },
      { id: 'rem_00000000000000c2', text: '吃藥', at, repeat: 'daily', createdAt: NOW - HOUR, doneAt: null },
    ],
  };
  const value = perception(state);
  show(value);
  openGroup('交代的留意與提醒');
  expect(screen.getAllByText('吃藥')).toHaveLength(2);
  expect(screen.getByRole('button', { name: '取消提醒：吃藥，今天 18:00' })).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: '取消提醒：吃藥，每天，下次今天 18:00' }));
  expect(value.cancelReminders).toHaveBeenLastCalledWith(['rem_00000000000000c2']);
});

test('reports a source it cannot read as unavailable and one it has no access to as not connected, never as empty', () => {
  show(perception(noticedMind()));
  openGroup('資料來源');
  expect(screen.getAllByText(/^已更新・今天 09:55 讀取$/)).toHaveLength(2);
  expect(screen.getByText('暫時讀不到')).toBeTruthy();
  expect(screen.getByText('沒有接上，需要以學校帳號登入')).toBeTruthy();
  expect(screen.queryByText(/^0 項/)).toBeNull();
});

test('erases only after an explicit confirmation', () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const value = perception(taughtMind());
  show(value);
  fireEvent.press(screen.getByRole('button', { name: '清除這台裝置的留意紀錄' }));
  expect(value.erase).not.toHaveBeenCalled();
  expect(alert).toHaveBeenCalledTimes(1);
  const [, message, buttons] = alert.mock.calls[0];
  expect(message).toMatch(/上面的開關設定會保留。無法復原。/);
  const cancel = buttons!.find((button) => button.text === '先不要')!;
  cancel.onPress?.();
  expect(value.erase).not.toHaveBeenCalled();
  const confirm = buttons!.find((button) => button.text === '確定清除')!;
  expect(confirm.style).toBe('destructive');
  confirm.onPress?.();
  expect(value.erase).toHaveBeenCalledTimes(1);
});

test('keeps the taught things reachable, and reads nothing, while noticing is off', () => {
  show(perception(taughtMind({ enabled: false })));
  expect(screen.getByText('已關閉')).toBeTruthy();
  openGroup('資料來源');
  expect(screen.getByText('持續留意關閉時不讀取任何資料。')).toBeTruthy();
  expect(locked('在畫面上先告訴我')).toBe(true);
  openGroup('學習與紀錄');
  // Learning from conversation is its own choice and stays adjustable.
  expect(locked('從對話記住我說的事')).toBe(false);
  openGroup('記得的事');
  expect(screen.getAllByRole('button', { name: /^忘記：/ }).length).toBeGreaterThan(0);
});

test('every control has a role, a name, and a touch target of at least 44 points', () => {
  show(perception(taughtMind(), { notificationPermission: 'denied' }));
  for (const title of [
    '提醒內容',
    '學習與紀錄',
    '記得的事',
    '交代的留意與提醒',
    '資料來源',
  ])
    openGroup(title);
  const controls = [...screen.getAllByRole('button'), ...screen.getAllByRole('switch')];
  expect(controls.length).toBeGreaterThan(20);
  for (const control of controls) {
    expect(control.props.accessibilityLabel).toBeTruthy();
    const style = Object.assign({}, ...[control.props.style].flat(Infinity).filter(Boolean));
    expect(style.minHeight).toBeGreaterThanOrEqual(44);
  }
});

describe('AgentPerceptionSettingsScreen', () => {
  const screenWith = (value: AgentPerceptionValue | null) =>
    render(
      <AgentPerceptionContext.Provider value={value}>
        <AgentPerceptionSettingsScreen navigation={{ goBack: jest.fn() }} />
      </AgentPerceptionContext.Provider>,
    );

  test('explains why there is nothing to set before the identity is known, and while loading', () => {
    screenWith({ ...perception(noticedMind()), ready: false, state: null, identity: null });
    expect(screen.getByText('先確認帳號與學校')).toBeTruthy();
    expect(screen.queryByText(/選好學校、確認登入狀態後/)).toBeNull();
    screen.unmount();
    screenWith({ ...perception(noticedMind()), ready: false, state: null });
    expect(screen.getByText('正在讀取這支裝置的設定')).toBeTruthy();
    screen.unmount();
    screenWith(null);
    expect(screen.getByText('這個版本尚未提供主動留意')).toBeTruthy();
  });

  test('shows the settings once ready', () => {
    screenWith(perception(noticedMind()));
    expect(screen.getByText(AGENT_SETTINGS_TITLE)).toBeTruthy();
  });

  /** A mind that has something to show: a brief and the items the engine raised for it. */
  const noticing = (patch: Partial<AgentPerceptionValue> = {}) => {
    const state = noticedMind();
    return perception(state, {
      brief: composeAgentBrief(state, NOW),
      active: activeAgentInsights(state.insights, NOW),
      ...patch,
    });
  };

  test('holds the list itself above the settings, so 「看看」 and a tapped reminder have somewhere to land in every role', () => {
    const value = noticing();
    expect(value.active.length).toBeGreaterThan(0);
    screenWith(value);
    const items = screen.getByTestId('agent-noticed-items');
    expect(within(items).getByText(value.active[0].title)).toBeTruthy();
    expect(screen.getByText(AGENT_SETTINGS_TITLE)).toBeTruthy();
    // The switches are right below: the card does not send the person to where they already are.
    fireEvent.press(screen.getByRole('button', { name: /^交代給我的事與資料來源/ }));
    expect(screen.queryByRole('button', { name: '留意與通知設定' })).toBeNull();
    expect(screen.getByLabelText('交代或詢問 nuni')).toBeTruthy();
  });

  test('while noticing is off the list is left out and the one switch turns it on', () => {
    const state = noticedMind({ enabled: false });
    screenWith(perception(state, { brief: composeAgentBrief(state, NOW) }));
    expect(screen.queryByTestId('agent-noticed-items')).toBeNull();
    expect(screen.queryByRole('button', { name: '打開持續留意' })).toBeNull();
    expect(screen.queryByLabelText('交代或詢問 nuni')).toBeNull();
    expect(screen.getByText(AGENT_SETTINGS_TITLE)).toBeTruthy();
  });

  test('a sentence the phone cannot answer becomes a draft in the conversation of the navigation it is in', () => {
    const navigate = jest.fn();
    const view = (value: AgentPerceptionValue) =>
      render(
        <AgentPerceptionContext.Provider value={value}>
          <AgentPerceptionSettingsScreen navigation={{ goBack: jest.fn(), navigate }} />
        </AgentPerceptionContext.Provider>,
      );
    const say = (sentence: string) => {
      fireEvent.changeText(screen.getByLabelText('交代或詢問 nuni'), sentence);
      fireEvent.press(screen.getByRole('button', { name: '送出' }));
    };
    // School navigation: the conversation lives in the Today tab.
    mockSchoolReady.mockReturnValue(true);
    view(noticing({ canAnswer: jest.fn(() => false) }));
    say('圖書館幾點開');
    expect(mockRootNavigateNested).toHaveBeenCalledWith('Today', 'AIChat', { prompt: '圖書館幾點開' });
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.getByLabelText('交代或詢問 nuni').props.value).toBe('');
    screen.unmount();
    // Public navigation: the same stack has it.
    mockSchoolReady.mockReturnValue(false);
    mockRootNavigateNested.mockClear();
    view(noticing({ canAnswer: jest.fn(() => false) }));
    say('圖書館幾點開');
    expect(navigate).toHaveBeenCalledWith('AIChat', { prompt: '圖書館幾點開' });
    expect(mockRootNavigateNested).not.toHaveBeenCalled();
  });
});
