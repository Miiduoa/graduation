import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { attendAgentMind, createAgentMind, updateAgentMindSettings, type AgentMindState } from '@campus/shared/src/agentMind';
import { agentSignal, buildAgentWorld } from '@campus/shared/src/agentPerception';
import { agentMindIdentityFromScope, agentMindScopeKey, type AgentMindIdentity } from '../services/agentPerception/identity';
import {
  AGENT_NOTIFICATION_TITLE,
  agentNotificationIdentifier,
  isAgentNotificationData,
  type AgentPlanItem,
} from '../services/agentPerception/notificationPlan';
import {
  AGENT_ANDROID_CHANNEL,
  agentNotificationBudget,
  cancelAgentNotifications,
  deliveredAgentNotifications,
  reconcileAgentNotifications,
  syncAgentNotifications,
} from '../services/agentPerception/notificationScheduler';
import { readAgentNotified } from '../services/agentPerception/store';

type MockRequest = { identifier: string; content: { title?: string; body?: string; data?: Record<string, unknown> }; trigger?: unknown };
const mockPending = new Map<string, MockRequest>();
const mockPermission = { status: 'granted' };

jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ status: mockPermission.status, granted: mockPermission.status === 'granted' })),
  requestPermissionsAsync: jest.fn(async () => ({ status: 'granted', granted: true })),
  getAllScheduledNotificationsAsync: jest.fn(async () => [...mockPending.values()]),
  scheduleNotificationAsync: jest.fn(async (request: MockRequest & { identifier?: string }) => {
    const identifier = request.identifier ?? `os-${mockPending.size + 1}`;
    mockPending.set(identifier, { identifier, content: request.content, trigger: request.trigger });
    return identifier;
  }),
  cancelScheduledNotificationAsync: jest.fn(async (identifier: string) => {
    mockPending.delete(identifier);
  }),
  setNotificationChannelAsync: jest.fn(async () => null),
  AndroidImportance: { DEFAULT: 3 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
  IosAuthorizationStatus: { PROVISIONAL: 3, EPHEMERAL: 4 },
}));

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW = Date.parse('2026-03-02T07:00:00+08:00');
const me = agentMindIdentityFromScope({ owner: 'firebase:U1', schoolId: 'pu' }) as AgentMindIdentity;
const other = agentMindIdentityFromScope({ owner: 'nuni:A9', schoolId: 'pu' }) as AgentMindIdentity;
const SCOPE = agentMindScopeKey(me);

function item(insightId: string, fireAt: number, body = `內容 ${insightId}`, scope = SCOPE): AgentPlanItem {
  const base = { fireAt, insightId, kind: 'class_soon' as const, level: 'now', title: AGENT_NOTIFICATION_TITLE, body, href: '/timetable' };
  return { identifier: agentNotificationIdentifier(scope, base), ...base };
}

/** The OS shows (and drops from its pending list) everything due by `until`. */
function deliverUntil(until: number) {
  for (const [identifier, request] of mockPending) {
    const fireAt = Number(request.content.data?.fireAt ?? (request.trigger as { date?: Date })?.date?.getTime?.());
    if (fireAt <= until) mockPending.delete(identifier);
  }
}

const calls = () => ({
  scheduled: jest.mocked(Notifications.scheduleNotificationAsync).mock.calls.length,
  cancelled: jest.mocked(Notifications.cancelScheduledNotificationAsync).mock.calls.length,
});

beforeEach(async () => {
  mockPending.clear();
  mockPermission.status = 'granted';
  await AsyncStorage.clear();
  jest.clearAllMocks();
});

test('reconcile schedules the plan, and a second reconcile with the same plan makes no OS calls', async () => {
  const plan = [item('class:a', NOW + HOUR), item('class:b', NOW + 2 * HOUR)];
  const first = await reconcileAgentNotifications(me, plan, { now: NOW });
  expect(first).toMatchObject({ status: 'done', scheduled: 2, cancelled: 0 });
  expect([...mockPending.keys()].sort()).toEqual(plan.map((entry) => entry.identifier).sort());
  jest.clearAllMocks();
  const second = await reconcileAgentNotifications(me, plan, { now: NOW + MINUTE });
  expect(second).toMatchObject({ scheduled: 0, cancelled: 0, kept: 2 });
  expect(calls()).toEqual({ scheduled: 0, cancelled: 0 });
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
});

test('the trigger is a date with our Android channel, and the payload names the owner and insight', async () => {
  const planned = item('deadline:x', NOW + 3 * HOUR);
  await reconcileAgentNotifications(me, [planned], { now: NOW });
  const request = jest.mocked(Notifications.scheduleNotificationAsync).mock.calls[0][0] as unknown as {
    identifier: string;
    content: { title: string; body: string; data: unknown };
    trigger: { type: string; date: Date; channelId: string };
  };
  expect(request.identifier).toBe(planned.identifier);
  expect(request.trigger.type).toBe('date');
  expect(request.trigger.date.getTime()).toBe(planned.fireAt);
  expect(request.trigger.channelId).toBe(AGENT_ANDROID_CHANNEL);
  expect(request.content.title).toBe('nuni 注意到');
  expect(request.content.body).toBe(planned.body);
  expect(isAgentNotificationData(request.content.data)).toBe(true);
  expect(request.content.data).toMatchObject({ scope: SCOPE, insightId: 'deadline:x', href: '/timetable', fireAt: planned.fireAt });
});

test("another owner's alarms are cancelled, other features' alarms are left alone", async () => {
  const theirs = item('class:theirs', NOW + HOUR, '別人的課', agentMindScopeKey(other));
  mockPending.set(theirs.identifier, {
    identifier: theirs.identifier,
    content: { data: { category: 'agent_perception_v1', scope: agentMindScopeKey(other), insightId: theirs.insightId, href: null, fireAt: theirs.fireAt } },
  });
  mockPending.set('class-reminder-1', { identifier: 'class-reminder-1', content: { data: { category: 'personal_class_occurrence', scope: SCOPE } } });
  const mine = item('class:mine', NOW + HOUR);
  const result = await reconcileAgentNotifications(me, [mine], { now: NOW });
  expect(result.cancelled).toBe(1);
  expect([...mockPending.keys()].sort()).toEqual(['class-reminder-1', mine.identifier].sort());
});

test('a changed text gets a new identifier: the old one is cancelled and leaves the ledger', async () => {
  const before = item('class:a', NOW + HOUR, '快上課了：微積分');
  const after = item('class:a', NOW + HOUR, '快上課了：微積分（一）');
  expect(after.identifier).not.toBe(before.identifier);
  await reconcileAgentNotifications(me, [before], { now: NOW });
  await reconcileAgentNotifications(me, [after], { now: NOW });
  expect([...mockPending.keys()]).toEqual([after.identifier]);
  expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith(before.identifier);
  expect((await readAgentNotified(me, NOW)).map((entry) => entry.identifier)).toEqual([after.identifier]);
});

test('delivered: due ledger entries the system no longer holds', async () => {
  const early = item('class:a', NOW + HOUR);
  const late = item('class:b', NOW + 5 * HOUR);
  await reconcileAgentNotifications(me, [early, late], { now: NOW });
  // Still pending, or not yet due: not delivered.
  expect(await deliveredAgentNotifications(me, NOW + HOUR)).toEqual([]);
  deliverUntil(NOW + HOUR);
  const delivered = await deliveredAgentNotifications(me, NOW + 2 * HOUR);
  expect(delivered.map((entry) => [entry.identifier, entry.insightId, entry.fireAt])).toEqual([[early.identifier, 'class:a', early.fireAt]]);
  // A reconcile after delivery keeps its trace.
  await reconcileAgentNotifications(me, [late], { now: NOW + 2 * HOUR });
  expect((await deliveredAgentNotifications(me, NOW + 2 * HOUR)).map((entry) => entry.identifier)).toEqual([early.identifier]);
  // Another owner's ledger is another owner's.
  expect(await deliveredAgentNotifications(other, NOW + 2 * HOUR)).toEqual([]);
});

test('alarms we cancelled ourselves are never reported as delivered', async () => {
  const a = item('class:a', NOW + HOUR);
  const b = item('class:b', NOW + 2 * HOUR);
  const c = item('class:c', NOW + 3 * HOUR);
  await reconcileAgentNotifications(me, [a, b, c], { now: NOW });
  // Planned again without b (the person acted on it): b is taken back.
  await reconcileAgentNotifications(me, [a, c], { now: NOW + 10 * MINUTE });
  // Then the owner's alarms are all taken back (identity gone, or erase).
  await cancelAgentNotifications(SCOPE, { now: NOW + 20 * MINUTE });
  expect(mockPending.size).toBe(0);
  const delivered = await deliveredAgentNotifications(me, NOW + 4 * HOUR);
  expect(delivered).toEqual([]);
});

test('cancelling everything also clears every owner’s pending ledger entries', async () => {
  const mine = item('class:a', NOW + HOUR);
  const theirs = item('class:t', NOW + HOUR, '別人的', agentMindScopeKey(other));
  await reconcileAgentNotifications(me, [mine], { now: NOW });
  await reconcileAgentNotifications(other, [theirs], { now: NOW });
  // Reconciling `other` took my alarm away as foreign; reschedule mine to have both pending.
  await reconcileAgentNotifications(me, [mine], { now: NOW });
  expect(mockPending.size).toBe(1);
  expect(await cancelAgentNotifications(null, { now: NOW })).toBe(1);
  expect(await deliveredAgentNotifications(me, NOW + 2 * HOUR)).toEqual([]);
  expect(await deliveredAgentNotifications(other, NOW + 2 * HOUR)).toEqual([]);
});

test('no permission: the plan counts as empty, ours are cancelled, permission is never requested', async () => {
  await reconcileAgentNotifications(me, [item('class:a', NOW + HOUR)], { now: NOW });
  mockPending.set('other-feature', { identifier: 'other-feature', content: { data: { category: 'dorm' } } });
  mockPermission.status = 'denied';
  const state = plannableState();
  const result = await syncAgentNotifications(me, state, { now: NOW });
  expect(result.scheduled).toBe(0);
  expect([...mockPending.keys()]).toEqual(['other-feature']);
  expect(await deliveredAgentNotifications(me, NOW + 2 * HOUR)).toEqual([]);
  mockPermission.status = 'undetermined';
  await reconcileAgentNotifications(me, [item('class:z', NOW + HOUR)], { now: NOW });
  expect([...mockPending.keys()]).toEqual(['other-feature']);
  expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
});

function plannableState(patch: Parameters<typeof updateAgentMindSettings>[1] = {}): AgentMindState {
  const at = (text: string) => Date.parse(`${text}+08:00`);
  const signals = [
    agentSignal({ domain: 'class', key: 'calc', kind: 'class', title: '微積分', startsAt: at('2026-03-02T09:10:00'), endsAt: at('2026-03-02T11:00:00'), state: 'open' })!,
    agentSignal({ domain: 'class', key: 'phys', kind: 'class', title: '普通物理', startsAt: at('2026-03-02T13:10:00'), endsAt: at('2026-03-02T15:00:00'), state: 'open' })!,
    agentSignal({ domain: 'coursework', key: 'hw', kind: 'assignment', title: '作業一', dueAt: at('2026-03-02T14:00:00'), state: 'open' })!,
  ];
  const world = buildAgentWorld({
    schoolId: 'pu',
    now: NOW,
    parts: [
      { domain: 'class', status: 'ready', checkedAt: NOW, signals: signals.slice(0, 2) },
      { domain: 'coursework', status: 'ready', checkedAt: NOW, signals: signals.slice(2) },
    ],
  });
  const state = updateAgentMindSettings(createAgentMind('pu', NOW - HOUR), { systemNotify: true, leadMinutes: 20, ...patch }, NOW - HOUR);
  return attendAgentMind(state, { world, now: NOW, foreground: true }).state;
}

test('sync plans from the state: class reminders (on unless turned off) take the class alarms, the budget leaves room for others', async () => {
  const state = plannableState();
  await AsyncStorage.setItem(`class-reminders:${SCOPE}`, 'false');
  await syncAgentNotifications(me, state, { now: NOW });
  const kinds = () => [...mockPending.values()].map((request) => String(request.content.data?.insightId));
  expect(kinds().sort()).toEqual(['class:class:calc', 'class:class:phys', 'deadline:coursework:hw']);

  await AsyncStorage.removeItem(`class-reminders:${SCOPE}`);
  await syncAgentNotifications(me, state, { now: NOW });
  expect(kinds()).toEqual(['deadline:coursework:hw']);

  // 59 alarms of other features: room for one of ours.
  await AsyncStorage.setItem(`class-reminders:${SCOPE}`, 'false');
  for (let index = 0; index < 59; index += 1) mockPending.set(`x${index}`, { identifier: `x${index}`, content: { data: {} } });
  expect(agentNotificationBudget(59)).toBe(1);
  await syncAgentNotifications(me, state, { now: NOW });
  expect(kinds().filter((id) => id !== 'undefined')).toEqual(['class:class:calc']);

  // Off: everything of ours goes.
  await syncAgentNotifications(me, updateAgentMindSettings(state, { systemNotify: false }, NOW), { now: NOW });
  expect(kinds().filter((id) => id !== 'undefined')).toEqual([]);
});

test('a plan asked for before a cancel, or for an identity no longer current, schedules nothing', async () => {
  const pending = reconcileAgentNotifications(me, [item('class:a', NOW + HOUR)], { now: NOW });
  const cancelled = cancelAgentNotifications(null, { ledger: false });
  await Promise.all([pending, cancelled]);
  expect(await pending).toMatchObject({ status: 'stale', scheduled: 0 });
  expect(mockPending.size).toBe(0);
  expect(await readAgentNotified(me, NOW)).toEqual([]);

  const late = await syncAgentNotifications(me, plannableState(), { now: NOW, isCurrent: () => false });
  expect(late.status).toBe('stale');
  expect(mockPending.size).toBe(0);
  // A plan asked for after the cancel works again.
  await reconcileAgentNotifications(me, [item('class:b', NOW + HOUR)], { now: NOW });
  expect(mockPending.size).toBe(1);
});

test('sign-out cancel leaves storage alone (scoped storage is cleared at the same time)', async () => {
  await reconcileAgentNotifications(me, [item('class:a', NOW + HOUR)], { now: NOW });
  jest.mocked(AsyncStorage.setItem).mockClear();
  expect(await cancelAgentNotifications(null, { ledger: false })).toBe(1);
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  expect(AsyncStorage.removeItem).not.toHaveBeenCalled();
});
