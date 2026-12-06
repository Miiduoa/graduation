import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, cleanup, render } from '@testing-library/react-native/pure';
import { AppState, type AppStateStatus } from 'react-native';
import { attendAgentMind, createAgentMind, remindInAgentMind } from '@campus/shared/src/agentMind';
import { buildAgentWorld } from '@campus/shared/src/agentPerception';
import { agentReminderInsightId } from '@campus/shared/src/agentReminders';
import { AGENT_PLAN_DEBOUNCE_MS, AgentPerceptionProvider } from '../state/agentPerception';
import { useOptionalAgentPerception, type AgentPerceptionValue } from '../state/agentPerceptionContext';
import { agentMindIdentityFromScope, type AgentMindIdentity } from '../services/agentPerception/identity';
import { resetAgentReadings } from '../services/agentPerception/readings';
import { agentMindStorageKey, flushAgentMindWrites, writeAgentMind, type AgentNotifiedEntry } from '../services/agentPerception/store';
import {
  cancelAgentNotifications,
  deliveredAgentNotifications,
  syncAgentNotifications,
} from '../services/agentPerception/notificationScheduler';

/**
 * Review of the provider: what a person does in the first moments after the app opens (a tap on
 * the notification, the card marking the list seen) must not undo the replay of what the system
 * showed, and a stored copy that could not be read must not take back the alarms planned from it.
 * Every test here failed before its fix.
 */
let mockScope: { owner: string; schoolId: string } | null = null;

jest.mock('../state/personalImportScope', () => ({ usePersonalImportScope: () => mockScope }));
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: null }) }));
jest.mock('../state/notifications', () => ({ useOptionalNotifications: () => null }));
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
const A = agentMindIdentityFromScope({ owner: 'nuni:A1', schoolId: 'pu' }) as AgentMindIdentity;

let seen: (AgentPerceptionValue | null)[] = [];
let appStateHandlers: ((status: AppStateStatus) => void)[] = [];
function Probe() {
  seen.push(useOptionalAgentPerception());
  return null;
}
const latest = () => seen[seen.length - 1]!;

async function settle(ms = 0) {
  for (let index = 0; index < 12; index += 1) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(index === 0 ? ms : 0);
    });
  }
}

const mount = () =>
  render(
    <AgentPerceptionProvider>
      <Probe />
    </AgentPerceptionProvider>,
  );

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/**
 * A stored mind with a deadline-like item already on the list (an earlier reminder raised at T0 + 2 min)
 * and a second one-off reminder at T0 + 1 h that the system showed while the app was closed.
 */
async function seed() {
  const first = remindInAgentMind(createAgentMind('pu', T0), { text: '繳費', at: T0 + MINUTE }, T0);
  const second = remindInAgentMind(first.state, { text: '交報告', at: T0 + HOUR }, T0);
  const looked = attendAgentMind(second.state, {
    world: buildAgentWorld({ schoolId: 'pu', now: T0 + 2 * MINUTE, parts: [] }),
    now: T0 + 2 * MINUTE,
  }).state;
  await writeAgentMind(A, looked);
  await flushAgentMindWrites();
  const shown = agentReminderInsightId(second.reminder!);
  const entry: AgentNotifiedEntry = { identifier: 'nuni-agent.00000000000000aa', insightId: shown, level: 'now', fireAt: T0 + HOUR };
  return { earlier: agentReminderInsightId(first.reminder!), shown, shownReminderId: second.reminder!.id, entry };
}

beforeEach(async () => {
  jest.useFakeTimers({ now: T0, doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'queueMicrotask'] });
  seen = [];
  mockScope = null;
  AppState.currentState = 'active';
  appStateHandlers = [];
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
  jest.restoreAllMocks();
});

describe('before the replay has finished', () => {
  test('the card marking the list seen does not turn the reminder the system showed into a missed one', async () => {
    const { shown, shownReminderId, entry } = await seed();
    jest.setSystemTime(T0 + 20 * HOUR);
    const answer = deferred<AgentNotifiedEntry[]>();
    jest.mocked(deliveredAgentNotifications).mockReturnValue(answer.promise);
    mockScope = { owner: A.owner, schoolId: 'pu' };
    const view = mount();
    await settle();
    expect(latest().ready).toBe(true);
    await act(async () => latest().markSeen());
    await settle();
    answer.resolve([entry]);
    await settle();
    const insights = latest().state!.insights;
    expect(insights.some((item) => item.id === `missed:${shownReminderId}`)).toBe(false);
    expect(insights.find((item) => item.id === shown)?.raisedAt).toBe(T0 + HOUR);
    view.unmount();
  });

  test('tapping the notification opens that item once it is on the list, and still does not make anything missed', async () => {
    const { earlier, shown, shownReminderId, entry } = await seed();
    jest.setSystemTime(T0 + 20 * HOUR);
    const answer = deferred<AgentNotifiedEntry[]>();
    jest.mocked(deliveredAgentNotifications).mockReturnValue(answer.promise);
    mockScope = { owner: A.owner, schoolId: 'pu' };
    const view = mount();
    await settle();
    // The tap bridge acts as soon as the mind is ready: both the tapped one and an older one.
    await act(async () => {
      latest().open(earlier);
      latest().open(shown);
    });
    await settle();
    answer.resolve([entry]);
    await settle();
    const insights = latest().state!.insights;
    expect(insights.some((item) => item.id === `missed:${shownReminderId}`)).toBe(false);
    expect(insights.find((item) => item.id === shown)?.raisedAt).toBe(T0 + HOUR);
    // Both taps count as opened, the one replayed at its own time included.
    expect(latest().state!.stats.reminder?.opened).toBe(2);
    view.unmount();
  });
});

test('leaving the app before the replay finished: the last pass waits for it, so nothing is called missed', async () => {
  const { shown, shownReminderId, entry } = await seed();
  jest.setSystemTime(T0 + 20 * HOUR);
  const answer = deferred<AgentNotifiedEntry[]>();
  jest.mocked(deliveredAgentNotifications).mockReturnValue(answer.promise);
  mockScope = { owner: A.owner, schoolId: 'pu' };
  const view = mount();
  await settle();
  expect(latest().ready).toBe(true);
  AppState.currentState = 'background';
  await act(async () => {
    for (const handler of [...appStateHandlers]) handler('background');
  });
  await settle();
  answer.resolve([entry]);
  await settle();
  await flushAgentMindWrites();
  const insights = latest().state!.insights;
  expect(insights.some((item) => item.id === `missed:${shownReminderId}`)).toBe(false);
  expect(insights.find((item) => item.id === shown)?.raisedAt).toBe(T0 + HOUR);
  view.unmount();
});

test('leaving the app before anyone was known: the alarms the cold start took back are planned again on the way out', async () => {
  await seed();
  jest.setSystemTime(T0 + 3 * MINUTE);
  // Cold start: the scope is still loading, so ours are cancelled (design A.3).
  const view = mount();
  await settle();
  expect(cancelAgentNotifications).toHaveBeenCalledWith(null);
  // The person leaves at once; the scope resolves while the app is in the background.
  AppState.currentState = 'background';
  await act(async () => {
    for (const handler of [...appStateHandlers]) handler('background');
  });
  mockScope = { owner: A.owner, schoolId: 'pu' };
  view.rerender(
    <AgentPerceptionProvider>
      <Probe />
    </AgentPerceptionProvider>,
  );
  await settle(AGENT_PLAN_DEBOUNCE_MS * 2);
  expect(syncAgentNotifications).toHaveBeenCalled();
  expect(jest.mocked(syncAgentNotifications).mock.calls[0][0]).toEqual(A);
  view.unmount();
});

test('a stored copy storage refused to read: no plan is made from the fresh mind, even when permission changes', async () => {
  await seed();
  const key = agentMindStorageKey(A);
  const getItem = AsyncStorage.getItem.bind(AsyncStorage);
  const refused = jest.spyOn(AsyncStorage, 'getItem').mockImplementation(async (asked: string) => {
    if (asked === key) throw new Error('storage busy');
    return getItem(asked);
  });
  mockScope = { owner: A.owner, schoolId: 'pu' };
  const view = mount();
  await settle(AGENT_PLAN_DEBOUNCE_MS * 2);
  expect(latest().ready).toBe(true);
  await act(async () => {
    await latest().requestSystemNotifications();
  });
  await settle(AGENT_PLAN_DEBOUNCE_MS * 2);
  expect(syncAgentNotifications).not.toHaveBeenCalled();
  refused.mockRestore();
  view.unmount();
});

test('a readable copy is planned from (control)', async () => {
  await seed();
  mockScope = { owner: A.owner, schoolId: 'pu' };
  const view = mount();
  await settle(AGENT_PLAN_DEBOUNCE_MS * 2);
  expect(syncAgentNotifications).toHaveBeenCalled();
  view.unmount();
});
