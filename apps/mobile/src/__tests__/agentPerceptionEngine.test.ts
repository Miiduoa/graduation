import AsyncStorage from '@react-native-async-storage/async-storage';
import { AGENT_ASKED_WINDOW_MS, agentAskHeard, answerAgentAsk, parseAgentAsk } from '@campus/shared/src/agentAsk';
import type { AgentInsightRecord } from '@campus/shared/src/agentInsights';
import {
  createAgentMind,
  nextAgentMindPassAt,
  remindInAgentMind,
  updateAgentMindSettings,
  watchInAgentMind,
  type AgentMindState,
} from '@campus/shared/src/agentMind';
import { agentSignal, buildAgentWorld, type AgentSignal } from '@campus/shared/src/agentPerception';
import { agentReminderInsightId } from '@campus/shared/src/agentReminders';
import { createAgentWatch } from '@campus/shared/src/agentWatch';
import type { InboxTask } from '../data/types';
import {
  AGENT_FIRST_READ_DELAY_MS,
  AGENT_MAX_TIMER_MS,
  AGENT_SETTLE_MS,
  createAgentMindEngine,
  type AgentEngineDeps,
  type AgentMindEngine,
} from '../services/agentPerception/engine';
import { agentIdentityReader, agentMindIdentityFromScope, type AgentMindIdentity } from '../services/agentPerception/identity';
import { publishAgentCourseworkReading, resetAgentReadings } from '../services/agentPerception/readings';
import { agentMindFingerprint, agentMindStorageKey, flushAgentMindWrites, readAgentMind, writeAgentMind } from '../services/agentPerception/store';
import type { AgentCourseworkReading } from '../services/agentPerception/readings';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.parse('2026-11-02T10:00:00+08:00');

const identity = (owner: string, schoolId = 'pu') => agentMindIdentityFromScope({ owner, schoolId }) as AgentMindIdentity;
const firebase = identity('firebase:U1');
const nuni = identity('nuni:A1');

let t = T0;
const clock = () => t;

const noDevice: AgentEngineDeps['collect'] = {
  loadImports: async () => ({ records: [], batches: [], version: 1 }) as never,
  loadOfflineTimetable: async () => null,
  readDorm: async () => null,
};

function engineFor(id: AgentMindIdentity, extra: Partial<AgentEngineDeps> = {}) {
  return createAgentMindEngine({
    identity: id,
    firebaseUid: id.firebaseUid,
    clock,
    isOnline: async () => true,
    collect: noDevice,
    loadCoursework: jest.fn(async () => {
      throw new Error('not in this test');
    }),
    loadAnnouncements: jest.fn(async () => null),
    ...extra,
  });
}

async function askEngine(engine: AgentMindEngine, question: string) {
  return engine.decide((state, now) => {
    const intent = parseAgentAsk(question, now, state);
    if (!intent) throw new Error(`Unrecognized test question: ${question}`);
    const answer = answerAgentAsk(state, intent, now);
    return { state: answer.state, result: answer.reply };
  });
}

function courseworkSignal(key: string, dueAt: number): AgentSignal {
  return agentSignal({ domain: 'coursework', key, kind: 'assignment', title: `作業 ${key}`, dueAt, state: 'open', href: '/classroom' })!;
}

const task = (id: string, dueAt: number): InboxTask => ({
  id,
  assignmentId: id,
  kind: 'assignment',
  groupId: 'g',
  groupName: '合成課',
  title: `作業 ${id}`,
  subtitle: '',
  priority: 1,
  dueAt: new Date(dueAt),
});

const courseworkReading = (tasks: InboxTask[], checkedAt: number, uid = 'U1'): AgentCourseworkReading => ({
  ownerKey: `firebase:${uid}`,
  schoolId: 'pu',
  checkedAt,
  complete: true,
  value: { tasks },
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const settle = async () => {
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
};

beforeEach(async () => {
  jest.useRealTimers();
  t = T0;
  resetAgentReadings({ listeners: true });
  await flushAgentMindWrites();
  await AsyncStorage.clear();
  jest.restoreAllMocks();
});

describe('whose sign-in read the account sources', () => {
  async function seed(reader: string | null) {
    const at = T0 - HOUR;
    const world = buildAgentWorld({
      schoolId: 'pu',
      now: at,
      parts: [
        {
          domain: 'coursework',
          status: 'ready',
          checkedAt: at,
          signals: [courseworkSignal('a', T0 + 2 * DAY), courseworkSignal('b', T0 + 2 * DAY)],
        },
      ],
    });
    const state: AgentMindState = { ...createAgentMind('pu', at), world, reader };
    expect(await writeAgentMind(firebase, state)).toBe('saved');
  }

  async function passWithNewList(): Promise<AgentInsightRecord[]> {
    const raised: AgentInsightRecord[] = [];
    const engine = engineFor(firebase, { onRaised: (records) => raised.push(...records) });
    await engine.start();
    publishAgentCourseworkReading(courseworkReading([task('c', T0 + 2 * DAY)], T0 - 1000), T0);
    await engine.refresh('foreground');
    const kinds = [...raised.map((record) => record.kind), ...engine.getState()!.insights.map((record) => record.kind)];
    await engine.dispose();
    return kinds as never;
  }

  test('a stored copy read by another sign-in forgets coursework and unread and reports neither new work nor work done', async () => {
    await seed(null);
    const engine = engineFor(firebase);
    await engine.start();
    const state = engine.getState()!;
    expect(state.reader).toBe(agentIdentityReader(firebase, 'U1'));
    expect(state.world?.coverage.coursework).toBeUndefined();
    expect(state.world?.signals.filter((signal) => signal.domain === 'coursework')).toEqual([]);
    await engine.dispose();
    // The claim is stored at once.
    const stored = await readAgentMind(firebase);
    expect(stored.status === 'ok' && stored.state.reader).toBe(agentIdentityReader(firebase, 'U1'));

    const kinds = await passWithNewList();
    expect(kinds).not.toContain('new_work');
    expect(kinds).not.toContain('work_done');
  });

  test('the same reader keeps what it read, so a changed list is news (control)', async () => {
    await seed(agentIdentityReader(firebase, 'U1'));
    const kinds = await passWithNewList();
    expect(kinds).toContain('new_work');
    expect(kinds).toContain('work_done');
  });

  test('a fresh mind and an erased mind are claimed by the current reader', async () => {
    const engine = engineFor(nuni);
    await engine.start();
    expect(engine.getState()!.reader).toBe(JSON.stringify(['A1', null]));
    await engine.refresh('foreground');
    const cancel = jest.fn(async () => undefined);
    const erasing = createAgentMindEngine({ identity: nuni, firebaseUid: null, clock, collect: noDevice, cancelNotifications: cancel });
    await erasing.start();
    await erasing.mutate((state, now) => updateAgentMindSettings(state, { leadMinutes: 45 }, now));
    await erasing.erase();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(erasing.getState()!.reader).toBe(JSON.stringify(['A1', null]));
    expect(erasing.getState()!.settings.leadMinutes).toBe(45);
    await engine.dispose();
    await erasing.dispose();
  });
});

describe('reminders that came due while the app was closed', () => {
  let reminderId = '';
  let insightId = '';

  async function seed() {
    const fresh = createAgentMind('pu', T0);
    const { state, reminder } = remindInAgentMind(fresh, { text: '交報告', at: T0 + HOUR }, T0);
    reminderId = reminder!.id;
    insightId = agentReminderInsightId(reminder!);
    await writeAgentMind(firebase, state);
  }

  test('a delivered system notification is replayed at its own instant and never called missed', async () => {
    await seed();
    t = T0 + 20 * HOUR;
    const raised: AgentInsightRecord[] = [];
    const engine = engineFor(firebase, { onRaised: (records) => raised.push(...records) });
    await engine.start();
    await engine.replay([T0 + HOUR]);
    await engine.refresh('foreground');
    const insights = engine.getState()!.insights;
    const record = insights.find((item) => item.id === insightId);
    expect(record).toBeDefined();
    expect(record!.raisedAt).toBe(T0 + HOUR);
    expect(insights.some((item) => item.id.startsWith('missed:'))).toBe(false);
    // The system already said it: nothing is announced in-app for the replay.
    expect(raised.some((item) => item.id === insightId)).toBe(false);
    await engine.dispose();
  });

  test('without a delivered notification the missed reminder is reported as missed', async () => {
    await seed();
    t = T0 + 20 * HOUR;
    const engine = engineFor(firebase);
    await engine.start();
    await engine.replay([]);
    await engine.refresh('foreground');
    const insights = engine.getState()!.insights;
    expect(insights.some((item) => item.id === `missed:${reminderId}`)).toBe(true);
    expect(insights.some((item) => item.id === insightId)).toBe(false);
    await engine.dispose();
  });

  test('instants not after the last pass, or in the future, are not replayed', async () => {
    await seed();
    t = T0 + 20 * HOUR;
    const engine = engineFor(firebase);
    await engine.start();
    await engine.replay([T0 - HOUR, T0 + 30 * HOUR]);
    expect(engine.getState()!.updatedAt).toBe(T0);
    await engine.dispose();
  });

  test('no routine pass runs before the host replays and makes its foreground pass', async () => {
    await seed();
    t = T0 + 20 * HOUR;
    const engine = engineFor(firebase);
    await engine.start();
    await engine.refresh('source');
    await engine.refresh('timer');
    expect(engine.getState()!.updatedAt).toBe(T0);
    await engine.replay([T0 + HOUR]);
    await engine.refresh('foreground');
    expect(engine.getState()!.insights.some((item) => item.id.startsWith('missed:'))).toBe(false);
    await engine.dispose();
  });
});

describe('announcing', () => {
  test('onRaised receives only what the pass itself raised', async () => {
    const calls: string[][] = [];
    const engine = engineFor(firebase, { onRaised: (records) => calls.push(records.map((record) => record.id)) });
    await engine.start();
    const first = await engine.decide((state, now) => {
      const made = remindInAgentMind(state, { text: '第一個', at: now + MINUTE }, now);
      return { state: made.state, result: made.reminder! };
    });
    await engine.refresh('foreground');
    calls.length = 0;
    t += 2 * MINUTE;
    await engine.refresh('user');
    expect(calls).toEqual([[agentReminderInsightId(first!)]]);
    const second = await engine.decide((state, now) => {
      const made = remindInAgentMind(state, { text: '第二個', at: now + MINUTE }, now);
      return { state: made.state, result: made.reminder! };
    });
    t += 2 * MINUTE;
    await engine.refresh('user');
    // The first reminder is still new (unseen), yet only the second is handed over.
    expect(calls).toEqual([[agentReminderInsightId(first!)], [agentReminderInsightId(second!)]]);
    expect(engine.getState()!.insights.find((record) => record.id === agentReminderInsightId(first!))?.state).toBe('new');
    await engine.dispose();
  });
});

describe('reminder follow-up across restarts', () => {
  async function openQuestion() {
    const engine = engineFor(nuni);
    await engine.start();
    await engine.refresh('foreground');
    const reply = await askEngine(engine, '提醒我交作業');
    expect(reply?.text).toContain('要什麼時候提醒你');
    expect(engine.getState()!.reminders).toHaveLength(0);
    return engine;
  }

  test('saves the open question immediately and completes it after a restart', async () => {
    const engine = await openQuestion();
    const stored = await readAgentMind(nuni);
    expect(stored.status === 'ok' && stored.state.asked).toEqual({ text: '交作業', repeat: null, at: T0 });
    // No final flush: a phone killed after the reply must already have saved the question.
    await engine.dispose();
    t += MINUTE;
    const resumed = engineFor(nuni);
    await resumed.start();
    await askEngine(resumed, '明天早上九點');
    expect(resumed.getState()!.asked).toBeUndefined();
    expect(resumed.getState()!.reminders).toEqual([
      expect.objectContaining({ text: '交作業', at: Date.parse('2026-11-03T09:00:00+08:00') }),
    ]);
    await resumed.dispose();
  });

  test('persists a renewed question clock without extending it again on restart', async () => {
    const engine = await openQuestion();
    t += 4 * MINUTE;
    await askEngine(engine, '提醒我交作業');
    const askedAt = t;
    await engine.dispose();
    t += 2 * MINUTE;
    const resumed = engineFor(nuni);
    await resumed.start();
    expect(resumed.getState()!.asked?.at).toBe(askedAt);
    expect(parseAgentAsk('明天早上九點', t, resumed.getState())?.type).toBe('remind_add');
    await resumed.dispose();

    t = askedAt + AGENT_ASKED_WINDOW_MS + 1;
    const expired = engineFor(nuni);
    await expired.start();
    expect(expired.getState()!.asked?.at).toBe(askedAt);
    expect(parseAgentAsk('明天早上九點', t, expired.getState())).toBeNull();
    expect(expired.getState()!.reminders).toHaveLength(0);
    await expired.dispose();
  });

  test.each(['cancel', 'unrelated'] as const)('does not reopen a %s question after a restart', async (action) => {
    const engine = await openQuestion();
    await engine.dispose();
    t += MINUTE;
    const current = engineFor(nuni);
    await current.start();
    expect(current.getState()!.asked?.text).toBe('交作業');
    if (action === 'cancel') await askEngine(current, '算了');
    else await current.mutate((state, now) => agentAskHeard(state, '今天有什麼公告', now));
    expect(current.getState()!.asked).toBeUndefined();
    await current.dispose();

    const resumed = engineFor(nuni);
    await resumed.start();
    expect(resumed.getState()!.asked).toBeUndefined();
    expect(parseAgentAsk('明天早上九點', t, resumed.getState())).toBeNull();
    expect(resumed.getState()!.reminders).toHaveLength(0);
    await resumed.dispose();
  });

  test('keeps the question within its owner and campus, including after switching back', async () => {
    const engine = await openQuestion();
    await engine.dispose();
    for (const other of [identity('nuni:A2'), identity('nuni:A1', 'nchu')]) {
      const foreign = engineFor(other);
      await foreign.start();
      expect(foreign.getState()!.asked).toBeUndefined();
      expect(parseAgentAsk('明天早上九點', t, foreign.getState())).toBeNull();
      await foreign.dispose();
    }
    const resumed = engineFor(nuni);
    await resumed.start();
    expect(resumed.getState()!.asked?.text).toBe('交作業');
    expect(parseAgentAsk('明天早上九點', t, resumed.getState())?.type).toBe('remind_add');
    await resumed.dispose();
  });

  test('does not use a stored question when the clock moved backwards', async () => {
    const engine = await openQuestion();
    await engine.dispose();
    t -= 1;
    const resumed = engineFor(nuni);
    await resumed.start();
    expect(resumed.getState()!.asked?.at).toBe(T0);
    expect(parseAgentAsk('明天早上九點', t, resumed.getState())).toBeNull();
    expect(resumed.getState()!.reminders).toHaveLength(0);
    await resumed.dispose();
  });
});

describe('writes', () => {
  test('a routine pass writes only when the fingerprint changes; a user decision is written at once', async () => {
    const engine = engineFor(firebase);
    await engine.start();
    const setItem = jest.mocked(AsyncStorage.setItem);
    setItem.mockClear();
    await engine.refresh('foreground');
    expect(setItem).toHaveBeenCalledTimes(1);
    t += 2 * MINUTE;
    await engine.refresh('user');
    t += 2 * MINUTE;
    await engine.refresh('user');
    expect(setItem).toHaveBeenCalledTimes(1);
    await engine.mutate((state, now) => updateAgentMindSettings(state, { leadMinutes: 30 }, now));
    expect(setItem).toHaveBeenCalledTimes(2);
    const stored = await readAgentMind(firebase);
    expect(stored.status === 'ok' && stored.state.settings.leadMinutes).toBe(30);
    await engine.dispose();
  });

  test('an unchanged mind is planned again once 12 hours have moved on, and not within them', async () => {
    const onPlanNeeded = jest.fn();
    // Kept alive for days: going to the background and back never restarts the engine.
    const engine = engineFor(nuni, { onPlanNeeded });
    await engine.start();
    await engine.refresh('background');
    const print = agentMindFingerprint(engine.getState()!);
    const planned = onPlanNeeded.mock.calls.length;
    expect(planned).toBeGreaterThan(0);
    // The 12-hour steps are counted from the epoch, so the test does not depend on the time zone.
    const bucket = 12 * HOUR;
    const start = Math.floor(t / bucket) * bucket;
    t = start + bucket - MINUTE;
    await engine.refresh('background');
    expect(agentMindFingerprint(engine.getState()!)).toBe(print);
    expect(onPlanNeeded).toHaveBeenCalledTimes(planned);
    t = start + bucket + MINUTE;
    await engine.refresh('background');
    expect(agentMindFingerprint(engine.getState()!)).toBe(print);
    expect(onPlanNeeded).toHaveBeenCalledTimes(planned + 1);
    await engine.dispose();
  });

  test('going to the background makes a final background pass and flushes what only memory held', async () => {
    const engine = engineFor(firebase);
    await engine.start();
    await engine.refresh('foreground');
    const activeAt = engine.getState()!.lastActiveAt;
    t += MINUTE;
    engine.visit('/timetable');
    engine.setForeground(false);
    t += MINUTE;
    await engine.refresh('background');
    await engine.flush();
    expect(engine.getState()!.lastActiveAt).toBe(activeAt);
    const stored = await readAgentMind(firebase);
    expect(stored.status === 'ok' && stored.state.activity.map((event) => event.href)).toEqual(['/timetable']);
    await engine.dispose();
  });

  test('a pass still reading when the engine is disposed writes nothing', async () => {
    const gate = deferred<void>();
    const engine = engineFor(firebase, {
      collect: {
        ...noDevice,
        loadImports: async () => {
          await gate.promise;
          return { records: [], batches: [], version: 1 } as never;
        },
      },
    });
    await engine.start();
    const setItem = jest.mocked(AsyncStorage.setItem);
    setItem.mockClear();
    const pass = engine.refresh('foreground');
    await settle();
    await engine.dispose();
    gate.resolve();
    await pass;
    await flushAgentMindWrites();
    expect(setItem).not.toHaveBeenCalled();
    expect(engine.getState()!.world).toBeNull();
  });

  test('a late network read after dispose writes nothing and is never used', async () => {
    const answer = deferred<AgentCourseworkReading>();
    const loadCoursework = jest.fn(() => answer.promise);
    const engine = engineFor(firebase, { loadCoursework });
    await engine.start();
    await engine.refresh('user');
    await settle();
    expect(loadCoursework).toHaveBeenCalledTimes(1);
    await flushAgentMindWrites();
    const setItem = jest.mocked(AsyncStorage.setItem);
    setItem.mockClear();
    await engine.dispose();
    answer.resolve(courseworkReading([task('late', T0 + DAY)], T0));
    await settle();
    await flushAgentMindWrites();
    expect(setItem).not.toHaveBeenCalled();
    expect(engine.getState()!.world?.signals.some((signal) => signal.domain === 'coursework')).toBe(false);
  });

  test('a read of another sign-in is never folded in', async () => {
    const loadCoursework = jest.fn(async () => courseworkReading([task('x', T0 + DAY)], T0, 'OTHER'));
    const engine = engineFor(firebase, { loadCoursework });
    await engine.start();
    await engine.refresh('user');
    await settle();
    await engine.refresh('user');
    expect(loadCoursework).toHaveBeenCalled();
    expect(engine.getState()!.world?.signals.some((signal) => signal.domain === 'coursework')).toBe(false);
    await engine.dispose();
  });
});

describe('passes and timers', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  test('two quick source changes make one pass', async () => {
    const loadImports = jest.fn(async () => ({ records: [], batches: [], version: 1 }) as never);
    const engine = engineFor(firebase, { collect: { ...noDevice, loadImports } });
    await engine.start();
    await engine.refresh('foreground');
    expect(loadImports).toHaveBeenCalledTimes(1);
    jest.useFakeTimers();
    const first = engine.refresh('source');
    const second = engine.refresh('source');
    jest.advanceTimersByTime(AGENT_SETTLE_MS);
    jest.useRealTimers();
    await Promise.all([first, second]);
    expect(loadImports).toHaveBeenCalledTimes(2);
    await engine.dispose();
  });

  test('the timer is armed from nextAgentMindPassAt, clamped, and only in the foreground', async () => {
    const engine = engineFor(firebase);
    await engine.start();
    const timeout = jest.spyOn(global, 'setTimeout');
    await engine.refresh('foreground');
    const delays = timeout.mock.calls.map((call) => call[1] as number);
    const expected = Math.min(AGENT_MAX_TIMER_MS, Math.max(1_000, nextAgentMindPassAt(engine.getState()!, t) - t));
    expect(delays).toContain(expected);
    expect(Math.max(...delays.filter((delay) => delay !== AGENT_FIRST_READ_DELAY_MS))).toBeLessThanOrEqual(AGENT_MAX_TIMER_MS);
    // A reminder due in 90 seconds: the timer follows it, not the 5-minute idle step.
    await engine.decide((state, now) => remindInAgentMind(state, { text: '提醒', at: now + 90_000 }, now));
    timeout.mockClear();
    await engine.refresh('user');
    expect(timeout.mock.calls.map((call) => call[1])).toContain(Math.max(1_000, nextAgentMindPassAt(engine.getState()!, t) - t));
    // In the background nothing is armed.
    engine.setForeground(false);
    timeout.mockClear();
    await engine.refresh('background');
    expect(timeout.mock.calls.filter((call) => (call[1] as number) >= 1_000)).toEqual([]);
    await engine.dispose();
  });

  test('a timer that fires runs a pass in the foreground', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    const loadImports = jest.fn(async () => ({ records: [], batches: [], version: 1 }) as never);
    const engine = engineFor(firebase, { collect: { ...noDevice, loadImports } });
    await engine.start();
    await engine.refresh('foreground');
    expect(loadImports).toHaveBeenCalledTimes(1);
    t += AGENT_MAX_TIMER_MS;
    jest.advanceTimersByTime(AGENT_MAX_TIMER_MS);
    jest.useRealTimers();
    await settle();
    await flushAgentMindWrites();
    await settle();
    expect(loadImports).toHaveBeenCalledTimes(2);
    await engine.dispose();
  });
});

describe('network reads', () => {
  test('coursework is read only for the identity own Firebase sign-in, online, in the foreground', async () => {
    const reading = jest.fn(async () => courseworkReading([task('a', T0 + DAY)], t));
    const offline = engineFor(firebase, { loadCoursework: reading, isOnline: async () => false });
    await offline.start();
    await offline.refresh('user');
    await settle();
    expect(reading).not.toHaveBeenCalled();
    await offline.dispose();

    const other = engineFor(nuni, { loadCoursework: reading });
    await other.start();
    await other.refresh('user');
    await settle();
    expect(reading).not.toHaveBeenCalled();
    await other.dispose();

    const background = engineFor(firebase, { loadCoursework: reading, foreground: false });
    await background.start();
    await background.refresh('user');
    await settle();
    expect(reading).not.toHaveBeenCalled();
    await background.dispose();

    const mine = engineFor(firebase, { loadCoursework: reading });
    await mine.start();
    await mine.refresh('user');
    await settle();
    expect(reading).toHaveBeenCalledTimes(1);
    await settle();
    await mine.refresh('user');
    expect(mine.getState()!.world?.coverage.coursework?.status).toBe('ready');
    await mine.dispose();
  });

  test('the first own read waits for the screens, but never longer than the delay when the clock is put back', async () => {
    const reading = jest.fn(async () => courseworkReading([], t));
    const engine = engineFor(firebase, { loadCoursework: reading });
    await engine.start();
    await engine.refresh('foreground');
    await settle();
    expect(reading).not.toHaveBeenCalled();
    t -= HOUR;
    await engine.refresh('foreground');
    await settle();
    expect(reading).toHaveBeenCalledTimes(1);
    await engine.dispose();
  });

  test('a stored reading dated in the future is no reason to wait before reading again', async () => {
    const at = T0 - MINUTE;
    const future = buildAgentWorld({
      schoolId: 'pu',
      now: at,
      parts: [{ domain: 'coursework', status: 'ready', checkedAt: T0 + 2 * HOUR, signals: [] }],
    });
    await writeAgentMind(firebase, { ...createAgentMind('pu', at), world: future, reader: agentIdentityReader(firebase, 'U1') });
    const reading = jest.fn(async () => courseworkReading([], t));
    const engine = engineFor(firebase, { loadCoursework: reading });
    await engine.start();
    t += AGENT_FIRST_READ_DELAY_MS + 1;
    await engine.refresh('foreground');
    await settle();
    expect(reading).toHaveBeenCalledTimes(1);
    await engine.dispose();
  });

  test('a recent reading means no read of our own', async () => {
    const reading = jest.fn(async () => courseworkReading([], t));
    publishAgentCourseworkReading(courseworkReading([], T0 - 10 * MINUTE), T0);
    const engine = engineFor(firebase, { loadCoursework: reading });
    await engine.start();
    await engine.refresh('user');
    await settle();
    expect(reading).not.toHaveBeenCalled();
    await engine.dispose();
  });

  test('announcements are read only while a watch needs them', async () => {
    const loadAnnouncements = jest.fn(async () => ({
      ownerKey: '*',
      schoolId: 'pu',
      checkedAt: t,
      complete: true,
      value: { rows: [{ id: 'n1', title: '停水通知', publishedAt: '2026-11-02' }] },
    }));
    const engine = engineFor(nuni, { loadAnnouncements });
    await engine.start();
    await engine.refresh('user');
    await settle();
    expect(loadAnnouncements).not.toHaveBeenCalled();
    const watch = createAgentWatch({ text: '停水', terms: ['停水'], domains: ['announcement'] } as never, t);
    await engine.mutate((state, now) => watchInAgentMind(state, watch, now).state);
    await engine.readAnnouncements();
    expect(loadAnnouncements).toHaveBeenCalledTimes(1);
    expect(engine.getState()!.world?.coverage.announcement?.status).toBe('ready');
    await engine.dispose();
  });
});

test('the stored key is the identity own scoped key', async () => {
  const engine = engineFor(firebase);
  await engine.start();
  await engine.refresh('foreground');
  expect(await AsyncStorage.getItem(agentMindStorageKey(firebase))).not.toBeNull();
  expect(await AsyncStorage.getItem(agentMindStorageKey(nuni))).toBeNull();
  await engine.dispose();
});
