import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  createAgentMind,
  markAgentMindSeen,
  remindInAgentMind,
  updateAgentMindSettings,
} from '@campus/shared/src/agentMind';
import { agentReminderInsightId } from '@campus/shared/src/agentReminders';
import { createAgentMindEngine, type AgentEngineDeps } from '../services/agentPerception/engine';
import { agentMindIdentityFromScope, type AgentMindIdentity } from '../services/agentPerception/identity';
import { resetAgentReadings } from '../services/agentPerception/readings';
import { agentMindStorageKey, flushAgentMindWrites, writeAgentMind } from '../services/agentPerception/store';

/**
 * Review of the engine: decisions made before the host's replay, a stored copy that cannot be read,
 * and a clock put back. Every test here failed before its fix.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const T0 = Date.parse('2026-11-02T10:00:00+08:00');

const me = agentMindIdentityFromScope({ owner: 'nuni:A1', schoolId: 'pu' }) as AgentMindIdentity;

let t = T0;
const clock = () => t;

function engineFor(extra: Partial<AgentEngineDeps> = {}) {
  return createAgentMindEngine({
    identity: me,
    firebaseUid: null,
    clock,
    isOnline: async () => false,
    collect: {
      loadImports: async () => ({ records: [], batches: [], version: 1 }) as never,
      loadOfflineTimetable: async () => null,
      readDorm: async () => null,
    },
    ...extra,
  });
}

/** A stored mind last looked at T0, with a one-off reminder at `at`. */
async function seedReminder(at: number) {
  const made = remindInAgentMind(createAgentMind('pu', T0), { text: '交報告', at }, T0);
  await writeAgentMind(me, made.state);
  await flushAgentMindWrites();
  return { reminderId: made.reminder!.id, insightId: agentReminderInsightId(made.reminder!) };
}

beforeEach(async () => {
  t = T0;
  jest.restoreAllMocks();
  resetAgentReadings({ listeners: true });
  await flushAgentMindWrites();
  await AsyncStorage.clear();
});

describe('a decision made before the replay', () => {
  test('marking the list seen (the card, 1.2 s after it shows) does not turn a delivered reminder into a missed one', async () => {
    const { reminderId, insightId } = await seedReminder(T0 + HOUR);
    t = T0 + 20 * HOUR;
    const engine = engineFor();
    await engine.start();
    // The card was on screen before the scheduler answered which alarms the system had shown.
    await engine.mutate((state, now) => markAgentMindSeen(state, now));
    await engine.replay([T0 + HOUR]);
    await engine.refresh('foreground');
    const insights = engine.getState()!.insights;
    expect(insights.some((item) => item.id === `missed:${reminderId}`)).toBe(false);
    expect(insights.find((item) => item.id === insightId)?.raisedAt).toBe(T0 + HOUR);
    await engine.dispose();
  });

  test('a settings change before the replay does not either', async () => {
    const { reminderId } = await seedReminder(T0 + HOUR);
    t = T0 + 20 * HOUR;
    const engine = engineFor();
    await engine.start();
    await engine.mutate((state, now) => updateAgentMindSettings(state, { leadMinutes: 20 }, now));
    await engine.replay([T0 + HOUR]);
    await engine.refresh('foreground');
    expect(engine.getState()!.insights.some((item) => item.id === `missed:${reminderId}`)).toBe(false);
    await engine.dispose();
  });

  test('an instant the engine already passed is still not replayed (control)', async () => {
    await seedReminder(T0 + HOUR);
    t = T0 + 2 * HOUR;
    const engine = engineFor();
    await engine.start();
    await engine.refresh('foreground');
    const after = engine.getState()!;
    await engine.replay([T0 + HOUR]);
    expect(engine.getState()).toBe(after);
    await engine.dispose();
  });

  test('a stored stamp from a clock since put back does not hide what the system showed', async () => {
    // Stored at T0 + 3 days by a clock that was wrong; the phone's clock now reads T0 + 20 h.
    const made = remindInAgentMind(createAgentMind('pu', T0), { text: '交報告', at: T0 + HOUR }, T0);
    await writeAgentMind(me, { ...made.state, updatedAt: T0 + 72 * HOUR });
    await flushAgentMindWrites();
    t = T0 + 20 * HOUR;
    const engine = engineFor();
    await engine.start();
    await engine.replay([T0 + HOUR]);
    await engine.refresh('foreground');
    const insights = engine.getState()!.insights;
    expect(insights.some((item) => item.id === `missed:${made.reminder!.id}`)).toBe(false);
    expect(insights.some((item) => item.id === agentReminderInsightId(made.reminder!))).toBe(true);
    await engine.dispose();
  });
});

describe('a stored copy that could not be read', () => {
  test('storage refusing the read: nothing is planned from the fresh in-memory mind, so the stored alarms are not taken back', async () => {
    await seedReminder(T0 + 3 * HOUR);
    const key = agentMindStorageKey(me);
    const getItem = AsyncStorage.getItem.bind(AsyncStorage);
    const refused = jest.spyOn(AsyncStorage, 'getItem').mockImplementation(async (asked: string) => {
      if (asked === key) throw new Error('storage busy');
      return getItem(asked);
    });
    const onPlanNeeded = jest.fn();
    const engine = engineFor({ onPlanNeeded });
    await engine.start();
    await engine.refresh('foreground');
    await engine.mutate((state, now) => updateAgentMindSettings(state, { leadMinutes: 25 }, now));
    expect(engine.isReady()).toBe(true);
    expect(engine.isStored()).toBe(false);
    expect(onPlanNeeded).not.toHaveBeenCalled();
    refused.mockRestore();
    await engine.dispose();
  });

  test('a readable copy is planned from (control)', async () => {
    await seedReminder(T0 + 3 * HOUR);
    const onPlanNeeded = jest.fn();
    const engine = engineFor({ onPlanNeeded });
    await engine.start();
    expect(engine.isStored()).toBe(true);
    expect(onPlanNeeded).toHaveBeenCalled();
    await engine.dispose();
  });
});
