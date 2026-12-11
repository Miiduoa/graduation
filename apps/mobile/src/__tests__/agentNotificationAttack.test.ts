import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { agentMindIdentityFromScope, agentMindScopeKey, type AgentMindIdentity } from '../services/agentPerception/identity';
import {
  AGENT_NOTIFICATION_TITLE,
  agentNotificationIdentifier,
  type AgentPlanItem,
} from '../services/agentPerception/notificationPlan';
import {
  cancelAgentNotifications,
  deliveredAgentNotifications,
  reconcileAgentNotifications,
} from '../services/agentPerception/notificationScheduler';

/**
 * Review of the scheduler: what the system already showed must stay known for as long as the
 * engine could call it missed, and what it showed for one person must leave the screen when
 * someone else is here. Every test here failed before its fix.
 */
type MockRequest = { identifier: string; content: { title?: string; body?: string; data?: Record<string, unknown> }; trigger?: unknown };
const mockPending = new Map<string, MockRequest>();
/** Shown in the notification centre, not yet opened or swiped away. */
const mockPresented = new Map<string, MockRequest>();

jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ status: 'granted', granted: true })),
  requestPermissionsAsync: jest.fn(async () => ({ status: 'granted', granted: true })),
  getAllScheduledNotificationsAsync: jest.fn(async () => [...mockPending.values()]),
  scheduleNotificationAsync: jest.fn(async (request: MockRequest) => {
    mockPending.set(request.identifier, { identifier: request.identifier, content: request.content, trigger: request.trigger });
    return request.identifier;
  }),
  cancelScheduledNotificationAsync: jest.fn(async (identifier: string) => {
    mockPending.delete(identifier);
  }),
  getPresentedNotificationsAsync: jest.fn(async () =>
    [...mockPresented.values()].map((request) => ({ date: 0, request })),
  ),
  dismissNotificationAsync: jest.fn(async (identifier: string) => {
    mockPresented.delete(identifier);
  }),
  setNotificationChannelAsync: jest.fn(async () => null),
  AndroidImportance: { DEFAULT: 3 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
  IosAuthorizationStatus: { PROVISIONAL: 3, EPHEMERAL: 4 },
}));

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-03-02T07:00:00+08:00');
const me = agentMindIdentityFromScope({ owner: 'nuni:A1', schoolId: 'pu' }) as AgentMindIdentity;
const meElsewhere = agentMindIdentityFromScope({ owner: 'nuni:A1', schoolId: 'nchu' }) as AgentMindIdentity;
const someoneElse = agentMindIdentityFromScope({ owner: 'guest:device', schoolId: 'pu' }) as AgentMindIdentity;

function item(who: AgentMindIdentity, insightId: string, fireAt: number, body = `內容 ${insightId}`): AgentPlanItem {
  const base = { fireAt, insightId, kind: 'reminder' as const, level: 'now', title: AGENT_NOTIFICATION_TITLE, body, href: null };
  return { identifier: agentNotificationIdentifier(agentMindScopeKey(who), base), ...base };
}

/** The OS shows everything due by `until`: it leaves the pending list and sits in the notification centre. */
function deliverUntil(until: number) {
  for (const [identifier, request] of mockPending) {
    if (Number(request.content.data?.fireAt) <= until) {
      mockPending.delete(identifier);
      mockPresented.set(identifier, request);
    }
  }
}

beforeEach(async () => {
  mockPending.clear();
  mockPresented.clear();
  await AsyncStorage.clear();
  jest.clearAllMocks();
});

describe('what the system showed while the app stayed closed', () => {
  test('a one-off reminder shown three days ago is still reported as delivered (else the engine calls it missed)', async () => {
    const reminder = item(me, 'reminder:r1:1', NOW + HOUR);
    await reconcileAgentNotifications(me, [reminder], { now: NOW });
    deliverUntil(NOW + HOUR);
    const delivered = await deliveredAgentNotifications(me, NOW + HOUR + 3 * DAY);
    expect(delivered.map((entry) => entry.identifier)).toEqual([reminder.identifier]);
  });

  test('and still after a week away, the longest a reminder is planned ahead', async () => {
    const reminder = item(me, 'reminder:r2:1', NOW + 6 * DAY);
    await reconcileAgentNotifications(me, [reminder], { now: NOW });
    deliverUntil(NOW + 6 * DAY);
    const delivered = await deliveredAgentNotifications(me, NOW + 14 * DAY);
    expect(delivered.map((entry) => entry.identifier)).toEqual([reminder.identifier]);
  });
});

describe("one person's shown notifications on another person's screen", () => {
  test('signing out takes ours out of the notification centre, and leaves other features alone', async () => {
    const reminder = item(me, 'reminder:r1:1', NOW + HOUR, '甲：回診');
    await reconcileAgentNotifications(me, [reminder], { now: NOW });
    deliverUntil(NOW + HOUR);
    mockPresented.set('class-reminder-1', { identifier: 'class-reminder-1', content: { data: { category: 'personal_class_occurrence' } } });
    await cancelAgentNotifications(null, { ledger: false, presented: true });
    expect([...mockPresented.keys()]).toEqual(['class-reminder-1']);
  });

  test("the next person's first plan takes the previous person's shown ones away, not the same person's other campus", async () => {
    const mine = item(me, 'reminder:r1:1', NOW + HOUR, '甲：回診');
    const mineElsewhere = item(meElsewhere, 'reminder:r9:1', NOW + HOUR, '甲：另一校');
    // Planning for one campus takes back the other campus's planned ones, so each is shown in turn.
    await reconcileAgentNotifications(me, [mine], { now: NOW });
    deliverUntil(NOW + HOUR);
    await reconcileAgentNotifications(meElsewhere, [mineElsewhere], { now: NOW });
    deliverUntil(NOW + HOUR);
    expect(mockPresented.size).toBe(2);
    // The same person on the other campus: their own notifications stay.
    await reconcileAgentNotifications(meElsewhere, [], { now: NOW + 2 * HOUR });
    expect(mockPresented.size).toBe(2);
    // Someone else on this phone now.
    await reconcileAgentNotifications(someoneElse, [], { now: NOW + 2 * HOUR });
    expect(mockPresented.size).toBe(0);
  });

  test('a plain cancel (cold start, no one signed in yet) leaves shown ones where they are (control)', async () => {
    const reminder = item(me, 'reminder:r1:1', NOW + HOUR);
    await reconcileAgentNotifications(me, [reminder], { now: NOW });
    deliverUntil(NOW + HOUR);
    await cancelAgentNotifications(null);
    expect(mockPresented.size).toBe(1);
    expect(jest.mocked(Notifications.dismissNotificationAsync)).not.toHaveBeenCalled();
  });
});
