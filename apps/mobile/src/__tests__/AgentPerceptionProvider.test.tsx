import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, cleanup, render } from '@testing-library/react-native/pure';
import { AppState, type AppStateStatus } from 'react-native';
import { createAgentMind, remindInAgentMind, type AgentMindState } from '@campus/shared/src/agentMind';
import { agentReminderInsightId } from '@campus/shared/src/agentReminders';
import {
  AGENT_PLAN_DEBOUNCE_MS,
  AGENT_WATCH_READ_WAIT_MS,
  AgentPerceptionProvider,
  useAgentPerceptionVisit,
} from '../state/agentPerception';
import { useOptionalAgentPerception, type AgentPerceptionValue } from '../state/agentPerceptionContext';
import { agentMindIdentityFromScope, agentMindScopeKey, type AgentMindIdentity } from '../services/agentPerception/identity';
import { readAgentReadings, resetAgentReadings } from '../services/agentPerception/readings';
import {
  flushAgentMindWrites,
  readAgentMind,
  writeAgentMind,
  writeAgentNotified,
  type AgentNotifiedEntry,
} from '../services/agentPerception/store';
import {
  cancelAgentNotifications,
  deliveredAgentNotifications,
  syncAgentNotifications,
} from '../services/agentPerception/notificationScheduler';

let mockScope: { owner: string; schoolId: string } | null = null;
let mockUser: { uid: string } | null = null;
let mockNotifications: Record<string, unknown> | null = null;

jest.mock('../state/personalImportScope', () => ({ usePersonalImportScope: () => mockScope }));
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('../state/notifications', () => ({ useOptionalNotifications: () => mockNotifications }));
// The campus feed never answers: an answer that waits for it is still waiting when the identity changes.
jest.mock('../services/publicCampusContent', () => ({
  ...jest.requireActual('../services/publicCampusContent'),
  loadCampusAnnouncementFeed: jest.fn(() => new Promise(() => undefined)),
}));
jest.mock('../services/agentPerception/notificationScheduler', () => ({
  agentNotificationPermission: jest.fn(async () => 'granted'),
  requestAgentNotificationPermission: jest.fn(async () => 'granted'),
  cancelAgentNotifications: jest.fn(async () => 0),
  deliveredAgentNotifications: jest.fn(async () => []),
  syncAgentNotifications: jest.fn(async () => ({ status: 'done', scheduled: 0, cancelled: 0, kept: 0 })),
}));

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const T0 = Date.parse('2026-11-02T10:00:00+08:00');

const identityOf = (owner: string, schoolId = 'pu') => agentMindIdentityFromScope({ owner, schoolId }) as AgentMindIdentity;
const A = identityOf('nuni:A1');
const B = identityOf('nuni:B1');

let seen: (AgentPerceptionValue | null)[] = [];
let visit: ((path: string, label?: string | null) => void) | null = null;
function Probe() {
  const value = useOptionalAgentPerception();
  visit = useAgentPerceptionVisit();
  seen.push(value);
  return null;
}
const latest = () => seen[seen.length - 1]!;

let appStateHandlers: ((status: AppStateStatus) => void)[] = [];
const originalAppState = AppState.currentState;

async function settle(ms = 0) {
  for (let index = 0; index < 12; index += 1) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(index === 0 ? ms : 0);
    });
  }
}

function mount() {
  return render(
    <AgentPerceptionProvider>
      <Probe />
    </AgentPerceptionProvider>,
  );
}

async function changeAppState(status: AppStateStatus) {
  AppState.currentState = status;
  await act(async () => {
    for (const handler of [...appStateHandlers]) handler(status);
  });
  await settle();
}

/** A stored mind for `who`, last looked at T0, with a one-off reminder at `at`. */
async function seedReminder(who: AgentMindIdentity, at: number, text = '交報告') {
  const made = remindInAgentMind(createAgentMind(who.schoolId, T0), { text, at }, T0);
  await writeAgentMind(who, made.state);
  await flushAgentMindWrites();
  return { state: made.state as AgentMindState, insightId: agentReminderInsightId(made.reminder!), reminderId: made.reminder!.id };
}

beforeEach(async () => {
  jest.useFakeTimers({ now: T0, doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'queueMicrotask'] });
  seen = [];
  visit = null;
  mockScope = null;
  mockUser = null;
  mockNotifications = null;
  appStateHandlers = [];
  AppState.currentState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, handler: (status: AppStateStatus) => void) => {
    appStateHandlers.push(handler);
    return {
      remove: () => {
        appStateHandlers = appStateHandlers.filter((item) => item !== handler);
      },
    };
  }) as never);
  jest.mocked(cancelAgentNotifications).mockClear();
  jest.mocked(syncAgentNotifications).mockClear();
  jest.mocked(deliveredAgentNotifications).mockReset();
  jest.mocked(deliveredAgentNotifications).mockResolvedValue([]);
  resetAgentReadings();
  await flushAgentMindWrites();
  await AsyncStorage.clear();
});

afterEach(async () => {
  jest.useRealTimers();
  await cleanup();
  AppState.currentState = originalAppState;
  jest.mocked(AppState.addEventListener).mockRestore();
});

describe('app state', () => {
  test('returning to the foreground makes a pass: a reminder that came due meanwhile shows', async () => {
    const { insightId } = await seedReminder(A, T0 + 30 * MINUTE);
    mockScope = { owner: A.owner, schoolId: 'pu' };
    const view = mount();
    await settle();
    expect(latest()?.ready).toBe(true);
    expect(latest()!.active.some((record) => record.id === insightId)).toBe(false);

    await changeAppState('background');
    jest.setSystemTime(T0 + 40 * MINUTE);
    await settle();
    // Nothing is looked at while in the background.
    expect(latest()!.active.some((record) => record.id === insightId)).toBe(false);

    await changeAppState('active');
    expect(latest()!.active.some((record) => record.id === insightId)).toBe(true);
    view.unmount();
  });

  test('a quick inactive and back (Control Center, a permission dialog) makes no extra look', async () => {
    mockScope = { owner: A.owner, schoolId: 'pu' };
    const view = mount();
    await settle();
    const calls = jest.mocked(deliveredAgentNotifications).mock.calls.length;
    await changeAppState('inactive');
    await changeAppState('active');
    expect(jest.mocked(deliveredAgentNotifications).mock.calls.length).toBe(calls);
    view.unmount();
  });

  test('going to the background writes what only memory held and plans the system notifications once', async () => {
    mockScope = { owner: A.owner, schoolId: 'pu' };
    const view = mount();
    await settle();
    await act(async () => {
      latest()!.updateSettings({ activity: true });
    });
    await settle(AGENT_PLAN_DEBOUNCE_MS);
    jest.mocked(syncAgentNotifications).mockClear();
    await act(async () => {
      visit!('/timetable');
    });
    await flushAgentMindWrites();
    const before = await readAgentMind(A);
    expect(before.status === 'ok' && before.state.activity.length).toBe(0);

    await changeAppState('background');
    await flushAgentMindWrites();
    const after = await readAgentMind(A);
    expect(after.status).toBe('ok');
    expect(after.status === 'ok' && after.state.activity.length).toBeGreaterThan(0);
    expect(jest.mocked(syncAgentNotifications)).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test('system notifications are planned after a change, debounced, and not while in the background', async () => {
    mockScope = { owner: A.owner, schoolId: 'pu' };
    const view = mount();
    await settle(AGENT_PLAN_DEBOUNCE_MS);
    jest.mocked(syncAgentNotifications).mockClear();
    await act(async () => {
      latest()!.updateSettings({ leadMinutes: 20 });
      latest()!.updateSettings({ leadMinutes: 25 });
    });
    await settle(AGENT_PLAN_DEBOUNCE_MS - 100);
    expect(syncAgentNotifications).not.toHaveBeenCalled();
    await settle(200);
    expect(syncAgentNotifications).toHaveBeenCalledTimes(1);
    expect(jest.mocked(syncAgentNotifications).mock.calls[0][0]).toEqual(A);

    await changeAppState('background');
    jest.mocked(syncAgentNotifications).mockClear();
    jest.setSystemTime(T0 + HOUR);
    await settle(10 * AGENT_PLAN_DEBOUNCE_MS);
    expect(syncAgentNotifications).not.toHaveBeenCalled();
    view.unmount();
  });
});

describe('identity', () => {
  test('no identity cancels every planned notification of ours and drops what was shown', async () => {
    await seedReminder(A, T0 + MINUTE);
    jest.setSystemTime(T0 + 2 * MINUTE);
    mockScope = { owner: A.owner, schoolId: 'pu' };
    const view = mount();
    await settle();
    expect(latest()!.ready).toBe(true);
    expect(latest()!.state).not.toBeNull();
    jest.mocked(cancelAgentNotifications).mockClear();

    mockScope = null;
    view.rerender(
      <AgentPerceptionProvider>
        <Probe />
      </AgentPerceptionProvider>,
    );
    await settle();
    expect(cancelAgentNotifications).toHaveBeenCalledWith(null);
    expect(latest()!.ready).toBe(false);
    expect(latest()!.state).toBeNull();
    expect(latest()!.active).toEqual([]);
    expect(latest()!.identity).toBeNull();
    view.unmount();
  });

  test('a new identity never sees the previous one\'s items, not for one render, and the previous alarms are cancelled', async () => {
    const a = await seedReminder(A, T0 + MINUTE, '甲的私事');
    jest.setSystemTime(T0 + 2 * MINUTE);
    mockScope = { owner: A.owner, schoolId: 'pu' };
    const view = mount();
    await settle();
    expect(latest()!.active.some((record) => record.id === a.insightId)).toBe(true);
    // An answer of A still waiting for the announcements when the identity changes.
    let late: Promise<unknown> | null = null;
    await act(async () => {
      late = latest()!.ask('有新公告就告訴我');
    });
    jest.mocked(cancelAgentNotifications).mockClear();
    const from = seen.length;

    mockScope = { owner: B.owner, schoolId: 'pu' };
    view.rerender(
      <AgentPerceptionProvider>
        <Probe />
      </AgentPerceptionProvider>,
    );
    await settle(AGENT_WATCH_READ_WAIT_MS + 100);
    const after = seen.slice(from);
    expect(after.length).toBeGreaterThan(0);
    expect(after[0]!.ready).toBe(false);
    for (const value of after) {
      expect(value!.state?.insights.some((record) => record.title.includes('甲的私事')) ?? false).toBe(false);
      expect(value!.active.some((record) => record.id === a.insightId)).toBe(false);
      expect(value!.nudge?.id).not.toBe(a.insightId);
    }
    expect(latest()!.ready).toBe(true);
    expect(latest()!.identity?.owner).toBe(B.owner);
    expect(cancelAgentNotifications).toHaveBeenCalledWith(agentMindScopeKey(A));
    // The late answer belongs to no one on screen.
    await expect(late).resolves.toBeNull();
    expect(latest()!.state!.watches).toEqual([]);
    const stored = await readAgentMind(B);
    expect(stored.status === 'ok' ? stored.state.watches : []).toEqual([]);
    view.unmount();
  });
});

describe('what the system already announced', () => {
  test('is replayed before the first pass: the reminder shows at its own time, unseen, never as missed, with no in-app note', async () => {
    const seeded = await seedReminder(A, T0 + HOUR);
    jest.setSystemTime(T0 + 20 * HOUR);
    const entry: AgentNotifiedEntry = { identifier: 'nuni-agent.0000000000000001', insightId: seeded.insightId, level: 'now', fireAt: T0 + HOUR };
    jest.mocked(deliveredAgentNotifications).mockResolvedValue([entry]);
    mockScope = { owner: A.owner, schoolId: 'pu' };
    const view = mount();
    await settle();
    const state = latest()!.state!;
    const record = state.insights.find((item) => item.id === seeded.insightId);
    expect(record?.raisedAt).toBe(T0 + HOUR);
    expect(state.insights.some((item) => item.id.startsWith('missed:'))).toBe(false);
    expect(latest()!.nudge).toBeNull();
    expect(jest.mocked(deliveredAgentNotifications).mock.calls[0][0]).toEqual(A);
    view.unmount();
  });

  test('without a delivered entry the lapsed reminder is reported as missed (control)', async () => {
    const seeded = await seedReminder(A, T0 + HOUR);
    jest.setSystemTime(T0 + 20 * HOUR);
    mockScope = { owner: A.owner, schoolId: 'pu' };
    const view = mount();
    await settle();
    expect(latest()!.state!.insights.some((item) => item.id === `missed:${seeded.reminderId}`)).toBe(true);
    view.unmount();
  });

  test('is replayed again before the pass on each return to the foreground', async () => {
    const seeded = await seedReminder(A, T0 + 2 * HOUR);
    mockScope = { owner: A.owner, schoolId: 'pu' };
    const view = mount();
    await settle();
    await changeAppState('background');
    jest.setSystemTime(T0 + 20 * HOUR);
    jest.mocked(deliveredAgentNotifications).mockResolvedValue([
      { identifier: 'nuni-agent.0000000000000002', insightId: seeded.insightId, level: 'now', fireAt: T0 + 2 * HOUR },
    ]);
    await changeAppState('active');
    const record = latest()!.state!.insights.find((item) => item.id === seeded.insightId);
    expect(record?.raisedAt).toBe(T0 + 2 * HOUR);
    expect(latest()!.state!.insights.some((item) => item.id.startsWith('missed:'))).toBe(false);
    view.unmount();
  });
});

describe('in-app note', () => {
  async function raiseReminder(ledger: boolean) {
    const seeded = await seedReminder(A, T0 + MINUTE);
    if (ledger) {
      // The system showed it at its time (the alarm is still listed, so it is not replayed).
      await writeAgentNotified(
        A,
        (['now', 'soon', 'fyi'] as const).map((level, index) => ({
          identifier: `nuni-agent.000000000000000${index}`,
          insightId: seeded.insightId,
          level,
          fireAt: T0 + MINUTE,
        })),
        T0,
      );
    }
    jest.setSystemTime(T0 + 2 * MINUTE);
    mockScope = { owner: A.owner, schoolId: 'pu' };
    const view = mount();
    await settle();
    return { view, insightId: seeded.insightId };
  }

  test('the pass that raised a reminder offers it as the note', async () => {
    const { view, insightId } = await raiseReminder(false);
    expect(latest()!.nudge?.id).toBe(insightId);
    await act(async () => latest()!.dismissNudge());
    expect(latest()!.nudge).toBeNull();
    // Closing the note leaves the item as it was.
    expect(latest()!.active.find((record) => record.id === insightId)?.state).toBe('new');
    view.unmount();
  });

  test('an item the system notification already showed is not shown again in the app', async () => {
    const { view, insightId } = await raiseReminder(true);
    expect(latest()!.active.some((record) => record.id === insightId)).toBe(true);
    expect(latest()!.nudge).toBeNull();
    view.unmount();
  });
});

test('the unread count is handed over under the account that loaded it, partial while more pages exist', async () => {
  mockUser = { uid: 'U1' };
  mockScope = { owner: 'firebase:U1', schoolId: 'pu' };
  mockNotifications = { unreadCount: 3, loading: false, error: null, hasMore: true };
  const view = mount();
  await settle();
  const reading = readAgentReadings('firebase:U1', 'pu').unread;
  expect(reading?.value.count).toBe(3);
  expect(reading?.complete).toBe(false);
  expect(readAgentReadings('firebase:U2', 'pu').unread).toBeUndefined();
  view.unmount();
});

test('learn saves what a message says only while learning is on', async () => {
  mockScope = { owner: A.owner, schoolId: 'pu' };
  const view = mount();
  await settle();
  let saved: unknown[] = [];
  await act(async () => {
    saved = latest()!.learn('我比較喜歡早上讀書');
  });
  const learnOn = latest()!.state!.settings.learn;
  if (learnOn) {
    expect(saved.length).toBeGreaterThan(0);
    await act(async () => latest()!.updateSettings({ learn: false }));
  }
  await act(async () => {
    saved = latest()!.learn('我比較喜歡晚上讀書');
  });
  expect(saved).toEqual([]);
  view.unmount();
});

test('requestSystemNotifications turns system notifications on when the phone allows them', async () => {
  mockScope = { owner: A.owner, schoolId: 'pu' };
  const view = mount();
  await settle();
  await act(async () => latest()!.updateSettings({ systemNotify: false }));
  let answer: string | null = null;
  await act(async () => {
    answer = await latest()!.requestSystemNotifications();
  });
  expect(answer).toBe('granted');
  expect(latest()!.notificationPermission).toBe('granted');
  expect(latest()!.state!.settings.systemNotify).toBe(true);
  view.unmount();
});

test('the question the phone asked stays open for its answer, and heard() closes it for anything else', async () => {
  mockScope = { owner: A.owner, schoolId: 'pu' };
  const view = mount();
  await settle();
  expect(latest()!.canAnswer('明天九點')).toBe(false);
  // Nothing was asked: nothing to close.
  await act(async () => latest()!.heard('今天天氣如何'));
  await settle();
  expect(latest()!.state!.asked).toBeUndefined();

  await act(async () => {
    await latest()!.ask('提醒我交作業');
  });
  await settle();
  expect(latest()!.state!.asked).toEqual({ text: '交作業', repeat: null, at: expect.any(Number) });
  expect(latest()!.state!.reminders).toEqual([]);
  // The bare time is now a sentence for the phone. Hearing it leaves the question for ask() to complete.
  expect(latest()!.canAnswer('明天九點')).toBe(true);
  expect(latest()!.grounded('明天九點')).toBe(true);
  await act(async () => latest()!.heard('明天九點'));
  await settle();
  expect(latest()!.state!.asked?.text).toBe('交作業');
  let reply: Awaited<ReturnType<AgentPerceptionValue['ask']>> = null;
  await act(async () => {
    reply = await latest()!.ask('明天九點');
  });
  await settle();
  expect(reply!.text).toContain('提醒你「交作業」');
  expect(latest()!.state!.reminders.map((reminder) => reminder.text)).toEqual(['交作業']);
  expect(latest()!.state!.asked).toBeUndefined();

  // Asked again, and then something else is said: the question is over, in memory and in storage.
  await act(async () => {
    await latest()!.ask('提醒我去郵局');
  });
  await settle();
  expect(latest()!.state!.asked?.text).toBe('去郵局');
  await act(async () => latest()!.heard('今天天氣如何'));
  await settle();
  expect(latest()!.state!.asked).toBeUndefined();
  expect(latest()!.canAnswer('明天九點')).toBe(false);
  let late: Awaited<ReturnType<AgentPerceptionValue['ask']>> = null;
  await act(async () => {
    late = await latest()!.ask('明天九點');
  });
  expect(late).toBeNull();
  expect(latest()!.state!.reminders.map((reminder) => reminder.text)).toEqual(['交作業']);
  await flushAgentMindWrites();
  const stored = await readAgentMind(A);
  expect(stored.status).toBe('ok');
  if (stored.status === 'ok') expect(stored.state.asked).toBeUndefined();
  view.unmount();
});
