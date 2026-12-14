import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { answerAgentAsk, parseAgentAsk } from '@campus/shared/src/agentAsk';
import type { AgentInsightRecord } from '@campus/shared/src/agentInsights';
import {
  cancelAgentReminders,
  createAgentMind,
  rememberInAgentMind,
  remindInAgentMind,
  updateAgentMindSettings,
  watchInAgentMind,
  type AgentMindState,
} from '@campus/shared/src/agentMind';
import { agentSignalsFromTasks, buildAgentWorld } from '@campus/shared/src/agentPerception';
import { createAgentWatch } from '@campus/shared/src/agentWatch';
import type { CanonicalTask } from '@campus/shared/src/todaySnapshot';

// Never touch a real Firebase app; the timetable store that collect.ts reads imports it at module level.
vi.mock('@/lib/firebase', () => ({
  getAuth: () => null,
  getDb: () => ({}),
  getFunctionsInstance: () => ({}),
  getCloudFunctionUrl: (name: string) => `/api/fn/${name}`,
  isFirebaseConfigured: () => false,
}));
// Device collection stays real (so a format drift between collect.ts and the engine shows up here);
// only the two network loaders are replaced.
const net = vi.hoisted(() => ({ today: vi.fn(), announcements: vi.fn() }));
vi.mock('./collect', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./collect')>();
  return { ...actual, loadAgentTodayReading: net.today, loadAgentAnnouncementReading: net.announcements };
});
const presence = vi.hoisted(() => ({
  another: vi.fn(),
  show: vi.fn(),
  answer: vi.fn(),
  stopAnswering: vi.fn(),
}));
vi.mock('./notify', () => ({
  anotherAgentTabIsVisible: presence.another,
  showAgentNotification: presence.show,
  answerAgentPresence: presence.answer,
}));

import { PERSONAL_IMPORT_CHANGE, personalImportsStorageKey } from '@/lib/personalImports';
import { defaultNotificationPreferences } from '@campus/shared/src/notifications';
import { rememberNotificationPopupPrefs } from '../notificationCenterStore';
import type { AgentPerceptionIdentity } from './collect';
import {
  AGENT_ANNOUNCEMENTS_EVERY_MS,
  AGENT_TODAY_EVERY_MS,
  createAgentPerceptionEngine,
  type AgentPerceptionEngine,
  type AgentPerceptionEngineOptions,
} from './engine';
import {
  publishAgentAnnouncements,
  publishAgentTodayReading,
  resetAgentReadings,
  type AgentAnnouncementReading,
  type AgentTodayReading,
} from './readings';
import { agentMindStorageKey, readAgentMind, writeAgentMind } from './store';

// Monday morning in Taipei, outside quiet hours.
const NOW = new Date('2026-12-07T09:55:00+08:00').getTime();
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const SCHOOL = 'pu';
const SCOPE = { owner: 'platform:acc-1', schoolId: SCHOOL };
const KEY = agentMindStorageKey(SCOPE);
/** Signed in to the platform account; its home-snapshot key is 'nuni:ctx-1:acc-1:school:'. */
const IDENTITY: AgentPerceptionIdentity = { scope: SCOPE, uid: null, accountId: 'acc-1', context: 'ctx-1' };
const OWNER_KEY = 'nuni:ctx-1:acc-1:school:';

/** The setup file may swap jsdom's Storage for a plain object: spy on whichever owns the methods. */
function storageOwner(): Storage {
  return Object.getPrototypeOf(window.localStorage) === Storage.prototype ? Storage.prototype : window.localStorage;
}

function quotaError(): Error {
  return Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' });
}

/** A 'storage' event as another tab causes it (jsdom does not fire one for writes in the same window). */
function storageEvent(key: string | null, newValue: string | null): Event {
  const event = new Event('storage');
  Object.defineProperties(event, {
    key: { value: key },
    newValue: { value: newValue },
    oldValue: { value: null },
    storageArea: { value: window.localStorage },
  });
  return event;
}

let visibility: DocumentVisibilityState = 'visible';
let online = true;

function setVisibility(value: DocumentVisibilityState, dispatch = false) {
  visibility = value;
  if (dispatch) document.dispatchEvent(new Event('visibilitychange'));
}

function task(id: string, title: string, dueMs: number): CanonicalTask {
  return {
    canonicalId: `nuni:${id}`,
    source: 'nuni',
    sourceId: id,
    courseId: 'c-1',
    courseName: '資料結構',
    kind: 'assignment',
    title,
    dueAt: new Date(dueMs).toISOString(),
    dueMs,
    urgency: 'upcoming',
    acceptsLate: false,
    href: '/classroom',
  };
}

/** A home-snapshot reading as the page (or our own read) produces it; `failed` = every source errored. */
function todayReading(at: number, options: { ownerKey?: string; failed?: boolean; tasks?: CanonicalTask[] } = {}): AgentTodayReading {
  return {
    ownerKey: options.ownerKey ?? OWNER_KEY,
    snapshot: {
      tasks: options.failed ? [] : (options.tasks ?? [task('t-1', '資料結構作業三', NOW + 3 * DAY)]),
      recentFeedback: [],
      unreadCount: 0,
      sources: [
        options.failed
          ? { source: 'nuni', loading: false, error: 'unavailable', partialError: null, updatedAt: null }
          : { source: 'nuni', loading: false, error: null, partialError: null, updatedAt: new Date(at).toISOString() },
      ],
    },
  };
}

function announcementReading(at: number, schoolId = SCHOOL): AgentAnnouncementReading {
  return {
    schoolId,
    at,
    rows: [{ id: 'a-1', title: '115學年度獎學金申請開始', publishedAt: new Date(at - HOUR).toISOString() }],
  };
}

const engines: AgentPerceptionEngine[] = [];

function makeEngine(patch: Partial<AgentPerceptionEngineOptions> = {}) {
  const onChange = vi.fn<AgentPerceptionEngineOptions['onChange']>();
  const onRaised = vi.fn<NonNullable<AgentPerceptionEngineOptions['onRaised']>>();
  const engine = createAgentPerceptionEngine({ identity: IDENTITY, onChange, onRaised, clock: () => Date.now(), ...patch });
  engines.push(engine);
  return { engine, onChange, onRaised };
}

function stored(): AgentMindState | null {
  return readAgentMind(SCOPE);
}

/** What another tab does: save a copy, then the browser tells this tab. */
function storeFromAnotherTab(state: AgentMindState, announce = false) {
  const text = JSON.stringify(state);
  window.localStorage.setItem(KEY, text);
  if (announce) window.dispatchEvent(storageEvent(KEY, text));
}

function remember(state: AgentMindState, text: string, at: number): AgentMindState {
  return rememberInAgentMind(state, { kind: 'preference', text, topic: text }, 'told', at).state;
}

function addReminder(engine: AgentPerceptionEngine, at: number, text = '交資料結構作業') {
  return engine.mutate((state, now) => {
    const made = remindInAgentMind(state, { text, at }, now);
    return { state: made.state, result: made.reminder };
  });
}

function askEngine(engine: AgentPerceptionEngine, question: string) {
  return engine.mutate((state, now) => {
    const intent = parseAgentAsk(question, now, state);
    if (!intent) throw new Error(`Unrecognized test question: ${question}`);
    const answer = answerAgentAsk(state, intent, now);
    return { state: answer.state, result: answer.reply };
  });
}

function addAnnouncementWatch(engine: AgentPerceptionEngine) {
  return engine.mutate((state, now) => {
    const made = watchInAgentMind(state, createAgentWatch({ text: '獎學金有消息跟我說', terms: ['獎學金'], domains: ['announcement'] }, now), now);
    return { state: made.state, result: made.watch };
  });
}

function setSettings(engine: AgentPerceptionEngine, patch: Parameters<typeof updateAgentMindSettings>[1]) {
  engine.mutate((state, now) => ({ state: updateAgentMindSettings(state, patch, now), result: null }));
}

const raisedKinds = (onRaised: ReturnType<typeof makeEngine>['onRaised']) =>
  onRaised.mock.calls.flatMap(([raised]) => raised.map((record: AgentInsightRecord) => record.kind));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  window.localStorage.clear();
  resetAgentReadings();
  visibility = 'visible';
  online = true;
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
  net.today.mockReset().mockResolvedValue(null);
  net.announcements.mockReset().mockResolvedValue(null);
  presence.another.mockReset().mockResolvedValue(false);
  presence.show.mockReset().mockResolvedValue(true);
  presence.stopAnswering.mockReset();
  presence.answer.mockReset().mockReturnValue(presence.stopAnswering);
});

afterEach(() => {
  for (const engine of engines.splice(0)) engine.dispose();
  resetAgentReadings();
  // Drop the instance overrides so the prototype getters are back.
  delete (document as unknown as Record<string, unknown>).visibilityState;
  delete (navigator as unknown as Record<string, unknown>).onLine;
  vi.restoreAllMocks();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('start and dispose', () => {
  it('the first pass builds a world, stores the mind under the scope key and reports it', () => {
    const { engine, onChange } = makeEngine();
    engine.start();

    expect(onChange).toHaveBeenCalledTimes(1);
    const [state, now] = onChange.mock.calls[0];
    expect(now).toBe(NOW);
    expect(state.world?.schoolId).toBe(SCHOOL);
    expect(engine.getState()).toBe(state);
    expect(window.localStorage.getItem(KEY)).not.toBeNull();
    expect(stored()?.world).not.toBeNull();
  });

  it('a second start does not add a second pass, listener or presence answerer', () => {
    const { engine, onChange } = makeEngine();
    engine.start();
    engine.start();

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(presence.answer).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event(PERSONAL_IMPORT_CHANGE));
    vi.advanceTimersByTime(200);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('dispose removes every listener and timer; afterwards storage is neither read nor written', () => {
    const added: Array<[EventTarget, string, unknown]> = [];
    const removed: Array<[EventTarget, string, unknown]> = [];
    for (const target of [window, document] as EventTarget[]) {
      const add = target.addEventListener.bind(target);
      const remove = target.removeEventListener.bind(target);
      vi.spyOn(target, 'addEventListener').mockImplementation((type, handler, options) => {
        added.push([target, type, handler]);
        add(type, handler, options);
      });
      vi.spyOn(target, 'removeEventListener').mockImplementation((type, handler, options) => {
        removed.push([target, type, handler]);
        remove(type, handler, options);
      });
    }
    const { engine, onChange, onRaised } = makeEngine();
    engine.start();
    addReminder(engine, NOW + 10 * MINUTE);
    addAnnouncementWatch(engine);
    vi.advanceTimersByTime(100);
    engine.dispose();

    expect(added.length).toBeGreaterThan(0);
    for (const entry of added) expect(removed).toContainEqual(entry);
    expect(presence.stopAnswering).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);

    const getItem = vi.spyOn(storageOwner(), 'getItem');
    const setItem = vi.spyOn(storageOwner(), 'setItem');
    onChange.mockClear();
    onRaised.mockClear();
    window.dispatchEvent(new Event(PERSONAL_IMPORT_CHANGE));
    window.dispatchEvent(storageEvent(KEY, null));
    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('online'));
    setVisibility('hidden', true);
    setVisibility('visible', true);
    engine.visit('/announcements');
    engine.refresh({ network: true });
    vi.advanceTimersByTime(DAY);

    expect(getItem).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    expect(onRaised).not.toHaveBeenCalled();
    expect(net.today).not.toHaveBeenCalled();
    expect(net.announcements).not.toHaveBeenCalled();
  });

  it('a page visit kept in memory is the one thing dispose still saves', () => {
    const { engine } = makeEngine();
    engine.start();
    vi.advanceTimersByTime(SECOND);
    engine.visit('/announcements');
    expect(stored()?.activity).toHaveLength(0);

    engine.dispose();
    expect(stored()?.activity.map((event) => event.href)).toEqual(['/announcements']);
  });

  it('an empty dispose (nothing pending) writes nothing', () => {
    const { engine } = makeEngine();
    engine.start();
    const setItem = vi.spyOn(storageOwner(), 'setItem');
    engine.dispose();
    expect(setItem).not.toHaveBeenCalled();
  });
});

describe('writes', () => {
  it('a background pass that changes nothing that must survive a reload does not touch storage', () => {
    const { engine, onChange } = makeEngine();
    engine.start();
    const setItem = vi.spyOn(storageOwner(), 'setItem');
    const before = onChange.mock.calls.length;

    vi.advanceTimersByTime(15 * MINUTE);

    expect(onChange.mock.calls.length).toBeGreaterThan(before);
    expect(setItem).not.toHaveBeenCalled();
  });

  it('mutate writes at once and returns what the reducer returned', () => {
    const { engine, onChange } = makeEngine();
    engine.start();
    const setItem = vi.spyOn(storageOwner(), 'setItem');

    const result = engine.mutate((state, now) => {
      const made = rememberInAgentMind(state, { kind: 'preference', text: '我早上比較有空', topic: 'study-time' }, 'told', now);
      return { state: made.state, result: made.memory?.text };
    });

    expect(result).toBe('我早上比較有空');
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(stored()?.memories.map((memory) => memory.text)).toEqual(['我早上比較有空']);
    expect(onChange.mock.lastCall?.[0].memories).toHaveLength(1);
  });

  it('a mutate that returns the same state writes nothing', () => {
    const { engine } = makeEngine();
    engine.start();
    const setItem = vi.spyOn(storageOwner(), 'setItem');
    expect(engine.mutate((state) => ({ state, result: 7 }))).toBe(7);
    vi.advanceTimersByTime(200);
    expect(setItem).not.toHaveBeenCalled();
  });

  it('a mutate whose write is refused keeps the decision in memory', () => {
    const { engine } = makeEngine();
    engine.start();
    vi.spyOn(storageOwner(), 'setItem').mockImplementation(() => {
      throw quotaError();
    });
    engine.mutate((state, now) => ({ state: remember(state, '我住宿舍', now), result: null }));
    expect(engine.getState()?.memories.map((memory) => memory.text)).toEqual(['我住宿舍']);
  });

  it('a visit is not written by itself but is saved by the next pass', () => {
    const { engine, onChange } = makeEngine();
    engine.start();
    vi.advanceTimersByTime(SECOND);
    const setItem = vi.spyOn(storageOwner(), 'setItem');

    engine.visit('/announcements');
    expect(setItem).not.toHaveBeenCalled();
    expect(onChange.mock.lastCall?.[0].activity).toHaveLength(1);

    vi.advanceTimersByTime(200);
    expect(setItem).toHaveBeenCalled();
    expect(stored()?.activity.map((event) => event.href)).toEqual(['/announcements']);
  });

  it('a visit is saved when the tab is hidden', () => {
    const { engine } = makeEngine();
    engine.start();
    vi.advanceTimersByTime(SECOND);
    engine.visit('/announcements');
    setVisibility('hidden', true);
    expect(stored()?.activity).toHaveLength(1);
  });

  it('a visit is saved on pagehide', () => {
    const { engine } = makeEngine();
    engine.start();
    vi.advanceTimersByTime(SECOND);
    engine.visit('/announcements');
    window.dispatchEvent(new Event('pagehide'));
    expect(stored()?.activity).toHaveLength(1);
  });

  it('a visit in the same millisecond as the last save is still saved', () => {
    const { engine } = makeEngine();
    engine.start();
    engine.visit('/announcements');
    window.dispatchEvent(new Event('pagehide'));
    expect(stored()?.activity.map((event) => event.href)).toEqual(['/announcements']);
  });

  it('a visit before start is ignored', () => {
    const { engine } = makeEngine();
    engine.visit('/announcements');
    expect(engine.getState()).toBeNull();
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it('uses the injected clock, not Date.now, for what it stores', () => {
    const { engine } = makeEngine({ clock: () => Date.now() + DAY });
    engine.start();
    engine.mutate((state, now) => ({ state: remember(state, '我住宿舍', now), result: null }));
    expect(stored()?.updatedAt).toBe(NOW + DAY);
    expect(stored()?.memories[0].createdAt ?? NOW + DAY).toBe(NOW + DAY);
  });
});

describe('newest copy wins', () => {
  it('after another tab stored a newer copy, the next pass and mutate continue from it', () => {
    const { engine } = makeEngine();
    engine.start();
    vi.advanceTimersByTime(MINUTE);
    const theirs = remember({ ...stored()!, updatedAt: Date.now() }, '我早上比較有空', Date.now());
    storeFromAnotherTab(theirs);
    const setItem = vi.spyOn(storageOwner(), 'setItem');

    engine.refresh();
    expect(engine.getState()?.memories.map((memory) => memory.text)).toEqual(['我早上比較有空']);

    vi.advanceTimersByTime(SECOND);
    addAnnouncementWatch(engine);
    expect(stored()?.memories).toHaveLength(1);
    expect(stored()?.watches).toHaveLength(1);
    // Nothing this tab wrote lacked the other tab's memory.
    for (const [key, value] of setItem.mock.calls) {
      if (key === KEY) expect(JSON.parse(value).memories).toHaveLength(1);
    }
  });

  it('a visit starts from a newer stored copy instead of writing stale memory back', () => {
    const { engine } = makeEngine();
    engine.start();
    vi.advanceTimersByTime(MINUTE);
    storeFromAnotherTab(remember({ ...stored()!, updatedAt: Date.now() }, '我住宿舍', Date.now()));
    vi.advanceTimersByTime(SECOND);

    engine.visit('/announcements');
    window.dispatchEvent(new Event('pagehide'));

    expect(stored()?.memories.map((memory) => memory.text)).toEqual(['我住宿舍']);
    expect(stored()?.activity).toHaveLength(1);
  });

  it("this tab's older unsaved visit is dropped when another tab stored a newer copy", () => {
    const { engine } = makeEngine();
    engine.start();
    const base = stored()!;
    vi.advanceTimersByTime(10 * SECOND);
    engine.visit('/announcements');
    vi.advanceTimersByTime(100);
    // Another tab saves before our settle pass runs, with a later stamp.
    storeFromAnotherTab(remember({ ...base, updatedAt: Date.now() }, '我住宿舍', Date.now()));
    vi.advanceTimersByTime(200);

    expect(stored()?.memories).toHaveLength(1);
    expect(stored()?.activity).toHaveLength(0);
    expect(engine.getState()?.activity).toHaveLength(0);
  });

  it('a never-stored blank mind never outranks a stored copy, even with a newer stamp', () => {
    const setItem = vi.spyOn(storageOwner(), 'setItem').mockImplementation(() => {
      throw quotaError();
    });
    const { engine } = makeEngine();
    engine.start();
    expect(window.localStorage.getItem(KEY)).toBeNull();
    expect(engine.getState()).not.toBeNull();
    setItem.mockRestore();

    // Older than what this tab holds in memory.
    storeFromAnotherTab(remember(createAgentMind(SCHOOL, NOW - HOUR), '我早上比較有空', NOW - HOUR));
    engine.refresh();

    expect(engine.getState()?.memories.map((memory) => memory.text)).toEqual(['我早上比較有空']);
  });

  it("a 'storage' event for the key reloads the stored copy and reports it", () => {
    const { engine, onChange } = makeEngine();
    engine.start();
    vi.advanceTimersByTime(MINUTE);
    onChange.mockClear();

    storeFromAnotherTab(remember({ ...stored()!, updatedAt: Date.now() }, '我早上比較有空', Date.now()), true);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].memories).toHaveLength(1);
    expect(engine.getState()?.memories).toHaveLength(1);
  });

  it("'storage' events for other keys or sessionStorage do not reload the mind", () => {
    const { engine, onChange } = makeEngine();
    engine.start();
    onChange.mockClear();
    window.dispatchEvent(storageEvent('campus.agent-mind.v1:someone-else:pu', '{}'));
    window.dispatchEvent(storageEvent('unrelated', 'x'));
    vi.advanceTimersByTime(500);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('an erase in another tab drops memory first, so this tab cannot bring the data back', () => {
    const { engine } = makeEngine();
    engine.start();
    vi.advanceTimersByTime(SECOND);
    engine.mutate((state, now) => ({ state: remember(state, '我住宿舍', now), result: null }));
    vi.advanceTimersByTime(SECOND);
    engine.visit('/announcements');

    window.localStorage.removeItem(KEY);
    window.dispatchEvent(storageEvent(KEY, null));

    expect(engine.getState()?.memories).toEqual([]);
    expect(engine.getState()?.activity).toEqual([]);
    vi.advanceTimersByTime(5 * SECOND);
    window.dispatchEvent(new Event('pagehide'));
    expect(stored()?.memories ?? []).toEqual([]);
    expect(stored()?.activity ?? []).toEqual([]);
  });
});

describe('erase', () => {
  it('forgets insights, memories, watches, reminders and activity but keeps the settings', () => {
    const { engine } = makeEngine();
    engine.start();
    setSettings(engine, { systemNotify: true, leadMinutes: 35 });
    engine.mutate((state, now) => ({ state: remember(state, '我住宿舍', now), result: null }));
    addAnnouncementWatch(engine);
    addReminder(engine, NOW + 2 * MINUTE);
    vi.advanceTimersByTime(3 * MINUTE);
    engine.visit('/announcements');
    expect(engine.getState()?.insights.length).toBeGreaterThan(0);

    engine.erase();

    const after = stored()!;
    expect(after.insights).toEqual([]);
    expect(after.memories).toEqual([]);
    expect(after.watches).toEqual([]);
    expect(after.reminders).toEqual([]);
    expect(after.activity).toEqual([]);
    expect(after.settings.systemNotify).toBe(true);
    expect(after.settings.leadMinutes).toBe(35);
    expect(engine.getState()?.memories).toEqual([]);
  });
});

describe('timers', () => {
  it('schedules the next pass for when something may change, not on every tick', () => {
    const { engine, onChange } = makeEngine();
    engine.start();
    vi.advanceTimersByTime(59 * SECOND);
    expect(onChange).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10 * MINUTE);
    // Idle passes come every few minutes, never as a busy loop.
    expect(onChange.mock.calls.length).toBeGreaterThan(1);
    expect(onChange.mock.calls.length).toBeLessThanOrEqual(6);
  });

  it('a reminder set through mutate fires at its own time, not at a later routine tick', () => {
    const { engine, onRaised } = makeEngine();
    engine.start();
    // 09:58:30, between two routine boundaries.
    const at = NOW + 3.5 * MINUTE;
    addReminder(engine, at);

    vi.advanceTimersByTime(at - Date.now() - 1);
    expect(raisedKinds(onRaised)).not.toContain('reminder');
    onRaised.mockClear();

    vi.advanceTimersByTime(SECOND + 100);
    expect(raisedKinds(onRaised)).toEqual(['reminder']);
    const [raised, state, now] = onRaised.mock.calls[0];
    expect(raised[0].title).toContain('交資料結構作業');
    expect(state).toBe(engine.getState());
    expect(now).toBeGreaterThanOrEqual(at);
  });

  it('several triggers within the settle window lead to one pass', () => {
    const { engine, onChange } = makeEngine();
    engine.start();
    onChange.mockClear();

    window.dispatchEvent(new Event(PERSONAL_IMPORT_CHANGE));
    vi.advanceTimersByTime(50);
    window.dispatchEvent(storageEvent('campus.personal-imports.v1:platform%3Aacc-1', '[]'));
    publishAgentAnnouncements(announcementReading(NOW, 'other-school'));
    window.dispatchEvent(new Event(PERSONAL_IMPORT_CHANGE));
    vi.advanceTimersByTime(300);

    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('a hidden tab delays its scheduled pass by 1.5-3 s', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const { engine, onRaised } = makeEngine();
    engine.start();
    setVisibility('hidden');
    const at = NOW + 3.5 * MINUTE;
    addReminder(engine, at);
    // The settle pass itself waits too in a hidden tab.
    vi.advanceTimersByTime(4 * SECOND);

    vi.advanceTimersByTime(at - Date.now() + 1400);
    expect(raisedKinds(onRaised)).not.toContain('reminder');
    vi.advanceTimersByTime(1700);
    expect(raisedKinds(onRaised)).toContain('reminder');
  });

  it('a hidden tab also lets the tab in front go first after a device-store change', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { engine, onChange } = makeEngine();
    engine.start();
    setVisibility('hidden');
    onChange.mockClear();

    window.dispatchEvent(new Event(PERSONAL_IMPORT_CHANGE));
    vi.advanceTimersByTime(1400);
    expect(onChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('coming back to the tab looks again at once', () => {
    const { engine, onChange } = makeEngine();
    engine.start();
    setVisibility('hidden', true);
    onChange.mockClear();
    setVisibility('visible', true);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('no timer runs while the assistant is switched off', () => {
    const { engine, onChange } = makeEngine();
    engine.start();
    setSettings(engine, { enabled: false });
    vi.advanceTimersByTime(200);
    onChange.mockClear();
    vi.advanceTimersByTime(DAY);
    expect(onChange).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('system notifications', () => {
  async function raiseReminderWhileHidden(options: { systemNotify: boolean }) {
    const { engine, onRaised } = makeEngine();
    engine.start();
    if (options.systemNotify) setSettings(engine, { systemNotify: true });
    setVisibility('hidden', true);
    const at = NOW + 2 * MINUTE;
    addReminder(engine, at);
    await vi.advanceTimersByTimeAsync(at - Date.now() + 4 * SECOND);
    expect(raisedKinds(onRaised)).toContain('reminder');
    return { engine, onRaised };
  }

  it('a hidden tab shows the nudge it just raised when no other tab is visible', async () => {
    await raiseReminderWhileHidden({ systemNotify: true });
    expect(presence.another).toHaveBeenCalledTimes(1);
    expect(presence.show).toHaveBeenCalledTimes(1);
    expect(presence.show.mock.calls[0][0]).toMatchObject({ title: expect.stringContaining('交資料結構作業') });
    expect(presence.show.mock.calls[0][0].id).toMatch(/rem_/);
  });

  it('nothing is shown when system notifications are off', async () => {
    await raiseReminderWhileHidden({ systemNotify: false });
    expect(presence.show).not.toHaveBeenCalled();
  });

  it('nothing is shown when another tab answers that it is visible', async () => {
    presence.another.mockResolvedValue(true);
    await raiseReminderWhileHidden({ systemNotify: true });
    expect(presence.show).not.toHaveBeenCalled();
  });

  it('a visible tab never raises a system notification', async () => {
    const { engine, onRaised } = makeEngine();
    engine.start();
    setSettings(engine, { systemNotify: true });
    const at = NOW + 2 * MINUTE;
    addReminder(engine, at);
    await vi.advanceTimersByTimeAsync(at - Date.now() + 4 * SECOND);
    expect(raisedKinds(onRaised)).toContain('reminder');
    expect(presence.another).not.toHaveBeenCalled();
    expect(presence.show).not.toHaveBeenCalled();
  });

  it('a nudge raised in an earlier pass is not shown again when the tab is hidden later', async () => {
    const { engine } = makeEngine();
    engine.start();
    setSettings(engine, { systemNotify: true });
    const at = NOW + 2 * MINUTE;
    addReminder(engine, at);
    await vi.advanceTimersByTimeAsync(at - Date.now() + 4 * SECOND);
    setVisibility('hidden', true);
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(presence.show).not.toHaveBeenCalled();
  });

  it('a notice is not shown once the engine was disposed while asking the other tabs', async () => {
    let answer: (seen: boolean) => void = () => {};
    presence.another.mockReturnValue(new Promise<boolean>((resolve) => (answer = resolve)));
    const { engine } = makeEngine();
    engine.start();
    setSettings(engine, { systemNotify: true });
    setVisibility('hidden', true);
    const at = NOW + 2 * MINUTE;
    addReminder(engine, at);
    await vi.advanceTimersByTimeAsync(at - Date.now() + 4 * SECOND);
    expect(presence.another).toHaveBeenCalledTimes(1);
    engine.dispose();
    answer(false);
    await vi.advanceTimersByTimeAsync(10);
    expect(presence.show).not.toHaveBeenCalled();
  });

  it('a second reminder is notified even while an earlier one is still unread', async () => {
    const { engine, onRaised } = await raiseReminderWhileHidden({ systemNotify: true });
    expect(presence.show).toHaveBeenCalledTimes(1);
    const at = Date.now() + 3 * MINUTE;
    addReminder(engine, at, '去宿舍拿包裹');
    await vi.advanceTimersByTimeAsync(at - Date.now() + 4 * SECOND);
    expect(raisedKinds(onRaised).filter((kind) => kind === 'reminder')).toHaveLength(2);
    expect(presence.show).toHaveBeenCalledTimes(2);
    expect(presence.show.mock.lastCall?.[0].title).toContain('去宿舍拿包裹');
  });

  /** A class on today's imported timetable that starts in 15 minutes, as the import center stores it. */
  function storeClassSoon() {
    window.localStorage.setItem(
      personalImportsStorageKey({ owner: SCOPE.owner, schoolId: SCHOOL }),
      JSON.stringify({
        version: 1,
        records: [
          {
            id: 'r-class',
            batchId: 'b-1',
            importedAt: '2026-11-01T00:00:00.000Z',
            kind: 'timetable',
            schoolId: SCHOOL,
            academicYear: '115',
            semester: '1',
            title: '演算法',
            teacher: '李老師',
            location: '主顧101',
            dayOfWeek: 1,
            startTime: '10:10',
            endTime: '12:00',
            source: { type: 'paste', line: 1, rawText: '' },
          },
        ],
      }),
    );
  }

  /** Raises the class reminder in a hidden tab while the other tabs have not answered yet. */
  async function raiseClassReminderWhileAsking() {
    let answer: (seen: boolean) => void = () => {};
    presence.another.mockReturnValue(new Promise<boolean>((resolve) => (answer = resolve)));
    const { engine, onRaised } = makeEngine();
    engine.start();
    setSettings(engine, { systemNotify: true });
    setVisibility('hidden', true);
    storeClassSoon();
    window.dispatchEvent(new Event(PERSONAL_IMPORT_CHANGE));
    await vi.advanceTimersByTimeAsync(4 * SECOND);
    expect(raisedKinds(onRaised)).toContain('class_soon');
    expect(presence.another).toHaveBeenCalledTimes(1);
    return { answer };
  }

  it('a class reminder is shown when 上課提醒 stays on while the other tabs are asked', async () => {
    const { answer } = await raiseClassReminderWhileAsking();
    answer(false);
    await vi.advanceTimersByTimeAsync(10);
    expect(presence.show).toHaveBeenCalledTimes(1);
    expect(presence.show.mock.calls[0][0].title).toContain('演算法');
    // The switch is asked again right before the notice goes up, after the service worker lookup.
    const stillWanted = presence.show.mock.calls[0][1] as () => boolean;
    expect(stillWanted()).toBe(true);
    rememberNotificationPopupPrefs(SCOPE.owner, { ...defaultNotificationPreferences, classReminders: false });
    expect(stillWanted()).toBe(false);
  });

  it.each([
    ['上課提醒 is turned off', { classReminders: false }],
    ['all notifications are turned off', { enabled: false }],
    ['quiet hours now cover the class', { quietHoursEnabled: true, quietHoursStart: '09:00', quietHoursEnd: '11:00' }],
  ])('a class reminder is not shown when %s while the other tabs are asked', async (_label, patch) => {
    const { answer } = await raiseClassReminderWhileAsking();
    rememberNotificationPopupPrefs(SCOPE.owner, { ...defaultNotificationPreferences, ...patch });
    answer(false);
    await vi.advanceTimersByTimeAsync(10);
    expect(presence.show).not.toHaveBeenCalled();
  });

  async function expectNoUnhandledRejection(run: () => Promise<void>) {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      await run();
      // Node reports an unhandled rejection after the microtask queue drains.
      await new Promise((resolve) => process.nextTick(resolve));
      await new Promise((resolve) => process.nextTick(resolve));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  }

  it('a rejected presence check leaves no unhandled rejection, shows nothing, and the loop goes on', async () => {
    presence.another.mockRejectedValue(new Error('channel closed'));
    await expectNoUnhandledRejection(async () => {
      const { engine, onRaised } = await raiseReminderWhileHidden({ systemNotify: true });
      expect(presence.show).not.toHaveBeenCalled();
      const at = Date.now() + 3 * MINUTE;
      addReminder(engine, at, '去宿舍拿包裹');
      await vi.advanceTimersByTimeAsync(at - Date.now() + 4 * SECOND);
      expect(raisedKinds(onRaised).filter((kind) => kind === 'reminder')).toHaveLength(2);
    });
  });

  it('a rejected notification leaves no unhandled rejection', async () => {
    presence.show.mockRejectedValue(new Error('blocked'));
    await expectNoUnhandledRejection(async () => {
      await raiseReminderWhileHidden({ systemNotify: true });
      expect(presence.show).toHaveBeenCalledTimes(1);
    });
  });
});

describe('listeners that throw', () => {
  it('an exception in onChange does not stop start or the loop', () => {
    const onChange = vi.fn(() => {
      throw new Error('render failed');
    });
    const { engine, onRaised } = makeEngine({ onChange });
    expect(() => engine.start()).not.toThrow();
    const at = NOW + 3 * MINUTE;
    expect(() => addReminder(engine, at)).not.toThrow();
    vi.advanceTimersByTime(at - Date.now() + 2 * SECOND);
    expect(raisedKinds(onRaised)).toContain('reminder');
    // The first network read is still scheduled.
    vi.advanceTimersByTime(10 * SECOND);
  });

  it('an exception in onRaised does not stop the next pass', () => {
    const { engine, onChange, onRaised } = makeEngine();
    onRaised.mockImplementation(() => {
      throw new Error('toast failed');
    });
    engine.start();
    const at = NOW + 2 * MINUTE;
    addReminder(engine, at);
    vi.advanceTimersByTime(at - Date.now() + 2 * SECOND);
    expect(raisedKinds(onRaised)).toContain('reminder');
    const passes = onChange.mock.calls.length;
    vi.advanceTimersByTime(10 * MINUTE);
    expect(onChange.mock.calls.length).toBeGreaterThan(passes);
  });

  it('a pass asked for from inside onChange does not run inside the current one', () => {
    let engine: AgentPerceptionEngine | null = null;
    let depth = 0;
    let deepest = 0;
    const onChange = vi.fn(() => {
      depth += 1;
      deepest = Math.max(deepest, depth);
      try {
        engine?.refresh();
      } finally {
        depth -= 1;
      }
    });
    engine = makeEngine({ onChange }).engine;
    expect(() => engine?.start()).not.toThrow();
    expect(deepest).toBe(1);
  });
});

describe('network cadence: coursework, feedback, unread', () => {
  it('the first own read comes about 8 s after start', () => {
    const { engine } = makeEngine();
    engine.start();
    vi.advanceTimersByTime(7_999);
    expect(net.today).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(net.today).toHaveBeenCalledTimes(1);
    expect(net.today).toHaveBeenCalledWith(IDENTITY);
  });

  it('coming back to the tab within the first 8 s does not read early', () => {
    const { engine } = makeEngine();
    engine.start();
    vi.advanceTimersByTime(2 * SECOND);
    setVisibility('hidden', true);
    setVisibility('visible', true);
    window.dispatchEvent(new Event('online'));
    expect(net.today).not.toHaveBeenCalled();
    vi.advanceTimersByTime(6 * SECOND);
    expect(net.today).toHaveBeenCalledTimes(1);
  });

  it('then reads at most every 30 minutes', async () => {
    net.today.mockImplementation(async () => todayReading(Date.now()));
    const { engine } = makeEngine();
    engine.start();
    await vi.advanceTimersByTimeAsync(8 * SECOND);
    expect(net.today).toHaveBeenCalledTimes(1);
    expect(engine.getState()?.world?.signals.some((signal) => signal.title === '資料結構作業三')).toBe(true);

    await vi.advanceTimersByTimeAsync(AGENT_TODAY_EVERY_MS - 10 * SECOND);
    expect(net.today).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(6 * MINUTE);
    expect(net.today).toHaveBeenCalledTimes(2);
  });

  it('a rejected read is retried after about 5 minutes', async () => {
    net.today.mockRejectedValueOnce(new Error('offline')).mockImplementation(async () => todayReading(Date.now()));
    const { engine } = makeEngine();
    engine.start();
    await vi.advanceTimersByTimeAsync(8 * SECOND);
    expect(net.today).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4 * MINUTE);
    expect(net.today).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(6 * MINUTE);
    expect(net.today).toHaveBeenCalledTimes(2);
  });

  it('a read where every source failed is retried soon and never recorded as "nothing due"', async () => {
    net.today
      .mockImplementationOnce(async () => todayReading(Date.now()))
      .mockImplementation(async () => todayReading(Date.now(), { failed: true }));
    const { engine } = makeEngine();
    engine.start();
    await vi.advanceTimersByTimeAsync(8 * SECOND);
    const firstChecked = engine.getState()?.world?.coverage.coursework?.checkedAt;
    expect(engine.getState()?.world?.coverage.coursework?.status).toBe('ready');

    await vi.advanceTimersByTimeAsync(AGENT_TODAY_EVERY_MS + 3 * MINUTE);
    expect(net.today).toHaveBeenCalledTimes(2);
    const world = engine.getState()?.world;
    expect(world?.coverage.coursework?.status).toBe('ready');
    expect(world?.coverage.coursework?.checkedAt).toBe(firstChecked);
    expect(world?.signals.some((signal) => signal.title === '資料結構作業三')).toBe(true);

    await vi.advanceTimersByTimeAsync(7 * MINUTE);
    expect(net.today).toHaveBeenCalledTimes(3);
  });

  it('a fresher reading published by a page makes the own read unnecessary', () => {
    publishAgentTodayReading(todayReading(NOW - MINUTE));
    const { engine } = makeEngine();
    engine.start();
    expect(engine.getState()?.world?.signals.some((signal) => signal.title === '資料結構作業三')).toBe(true);
    vi.advanceTimersByTime(20 * MINUTE);
    expect(net.today).not.toHaveBeenCalled();
  });

  it('a reading published later by a page is picked up after the settle window', () => {
    const { engine } = makeEngine();
    engine.start();
    publishAgentTodayReading(todayReading(NOW));
    vi.advanceTimersByTime(200);
    expect(engine.getState()?.world?.coverage.coursework?.status).toBe('ready');
  });

  it("a reading of another identity is ignored and does not replace the own read", () => {
    publishAgentTodayReading(todayReading(NOW, { ownerKey: 'school:someone-else', tasks: [task('x', '別人的作業', NOW + DAY)] }));
    const { engine } = makeEngine();
    engine.start();
    vi.advanceTimersByTime(8 * SECOND);
    expect(engine.getState()?.world?.signals.some((signal) => signal.title === '別人的作業')).toBe(false);
    expect(net.today).toHaveBeenCalledTimes(1);
  });

  it('no read while hidden', () => {
    setVisibility('hidden');
    makeEngine().engine.start();
    vi.advanceTimersByTime(HOUR);
    expect(net.today).not.toHaveBeenCalled();
  });

  it('no read while offline; going online reads', () => {
    online = false;
    makeEngine().engine.start();
    vi.advanceTimersByTime(HOUR);
    expect(net.today).not.toHaveBeenCalled();
    online = true;
    window.dispatchEvent(new Event('online'));
    expect(net.today).toHaveBeenCalledTimes(1);
  });

  it('no coursework read when signed out', () => {
    const { engine } = makeEngine({ identity: { scope: { owner: 'guest', schoolId: SCHOOL }, uid: null, accountId: null, context: null } });
    engine.start();
    vi.advanceTimersByTime(HOUR);
    expect(net.today).not.toHaveBeenCalled();
  });

  it('no network read of any kind when the assistant is switched off', async () => {
    writeAgentMind(SCOPE, updateAgentMindSettings(createAgentMind(SCHOOL, NOW - HOUR), { enabled: false }, NOW - HOUR), NOW - HOUR);
    const { engine } = makeEngine();
    engine.start();
    engine.refresh({ network: true });
    await engine.readAnnouncements(0);
    await vi.advanceTimersByTimeAsync(3 * HOUR);
    expect(net.today).not.toHaveBeenCalled();
    expect(net.announcements).not.toHaveBeenCalled();
  });

  it('refresh with network reads at once when due', () => {
    const { engine } = makeEngine();
    engine.start();
    engine.refresh({ network: true });
    expect(net.today).toHaveBeenCalledTimes(1);
  });
});

describe('network cadence: announcements', () => {
  function storeWatchedMind(announcementsCheckedAt: number | null) {
    let mind = createAgentMind(SCHOOL, NOW - 2 * DAY);
    if (announcementsCheckedAt !== null) {
      mind = {
        ...mind,
        world: buildAgentWorld({
          schoolId: SCHOOL,
          now: announcementsCheckedAt,
          parts: [{ domain: 'announcement', status: 'ready', checkedAt: announcementsCheckedAt, signals: [] }],
        }),
      };
    }
    mind = watchInAgentMind(mind, createAgentWatch({ text: '獎學金', terms: ['獎學金'], domains: ['announcement'] }, NOW - 2 * DAY), NOW - 2 * DAY).state;
    writeAgentMind(SCOPE, mind, NOW - HOUR);
  }

  it('are not read while no watch could match them', () => {
    makeEngine().engine.start();
    vi.advanceTimersByTime(5 * HOUR);
    expect(net.announcements).not.toHaveBeenCalled();
  });

  it('a watch on coursework only does not cause announcement reads', () => {
    const { engine } = makeEngine();
    engine.start();
    engine.mutate((state, now) => ({
      state: watchInAgentMind(state, createAgentWatch({ text: '作業', terms: ['作業'], domains: ['coursework'] }, now), now).state,
      result: null,
    }));
    vi.advanceTimersByTime(5 * HOUR);
    expect(net.announcements).not.toHaveBeenCalled();
  });

  it('with a watch: read about 8 s after start, then every 2 hours with 30 rows', async () => {
    net.announcements.mockImplementation(async (schoolId: string) => announcementReading(Date.now(), schoolId));
    storeWatchedMind(NOW - 3 * HOUR);
    const { engine } = makeEngine();
    engine.start();
    await vi.advanceTimersByTimeAsync(8 * SECOND);
    expect(net.announcements).toHaveBeenCalledTimes(1);
    expect(net.announcements).toHaveBeenLastCalledWith(SCHOOL, false);
    expect(engine.getState()?.world?.coverage.announcement?.checkedAt).toBe(NOW + 8 * SECOND);

    await vi.advanceTimersByTimeAsync(AGENT_ANNOUNCEMENTS_EVERY_MS - 10 * SECOND);
    expect(net.announcements).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(6 * MINUTE);
    expect(net.announcements).toHaveBeenCalledTimes(2);
    expect(net.announcements).toHaveBeenLastCalledWith(SCHOOL, false);
  });

  it('catches up (wide read) after 24 h without a look', () => {
    storeWatchedMind(NOW - 25 * HOUR);
    makeEngine().engine.start();
    vi.advanceTimersByTime(8 * SECOND);
    expect(net.announcements).toHaveBeenCalledWith(SCHOOL, true);
  });

  it('readAnnouncements reuses a fresh reading', async () => {
    net.announcements.mockImplementation(async (schoolId: string) => announcementReading(Date.now(), schoolId));
    const { engine } = makeEngine();
    engine.start();
    await engine.readAnnouncements();
    expect(net.announcements).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    await engine.readAnnouncements(10 * MINUTE);
    expect(net.announcements).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(6 * MINUTE);
    await engine.readAnnouncements(10 * MINUTE);
    expect(net.announcements).toHaveBeenCalledTimes(2);
  });

  it('readAnnouncements coalesces concurrent calls and resolves once folded in', async () => {
    let deliver: (reading: AgentAnnouncementReading) => void = () => {};
    net.announcements.mockReturnValue(new Promise<AgentAnnouncementReading>((resolve) => (deliver = resolve)));
    const { engine } = makeEngine();
    engine.start();
    const first = engine.readAnnouncements();
    const second = engine.readAnnouncements();
    expect(net.announcements).toHaveBeenCalledTimes(1);
    deliver(announcementReading(NOW));
    await Promise.all([first, second]);
    expect(engine.getState()?.world?.coverage.announcement?.status).toBe('ready');
  });

  it('a rejected announcement read resolves anyway and is retried after about 5 minutes', async () => {
    net.announcements.mockRejectedValueOnce(new Error('503')).mockImplementation(async () => announcementReading(Date.now()));
    const { engine } = makeEngine();
    engine.start();
    await expect(engine.readAnnouncements()).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(4 * MINUTE);
    await engine.readAnnouncements();
    expect(net.announcements).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(MINUTE + SECOND);
    await engine.readAnnouncements();
    expect(net.announcements).toHaveBeenCalledTimes(2);
  });

  it('a personal (no campus) scope never reads announcements', async () => {
    const { engine } = makeEngine({ identity: { ...IDENTITY, scope: { owner: 'platform:acc-1', schoolId: 'personal' } } });
    engine.start();
    await engine.readAnnouncements(0);
    expect(net.announcements).not.toHaveBeenCalled();
  });

  it('announcements published for another campus are ignored', () => {
    const { engine } = makeEngine();
    engine.start();
    publishAgentAnnouncements(announcementReading(NOW, 'other-school'));
    vi.advanceTimersByTime(200);
    expect(engine.getState()?.world?.coverage.announcement).toBeUndefined();
    publishAgentAnnouncements(announcementReading(NOW));
    vi.advanceTimersByTime(200);
    expect(engine.getState()?.world?.coverage.announcement?.status).toBe('ready');
  });
});

describe('device-store changes', () => {
  it('PERSONAL_IMPORT_CHANGE and storage events for device keys trigger a pass; other keys do not', () => {
    const { engine, onChange } = makeEngine();
    engine.start();
    onChange.mockClear();

    window.dispatchEvent(new Event(PERSONAL_IMPORT_CHANGE));
    vi.advanceTimersByTime(200);
    expect(onChange).toHaveBeenCalledTimes(1);

    for (const key of ['campus.personal-imports.v1:platform%3Aacc-1:pu', 'campus-one-personal-timetable:x:pu', 'campus.dormitory.v1:x']) {
      onChange.mockClear();
      window.dispatchEvent(storageEvent(key, 'x'));
      vi.advanceTimersByTime(200);
      expect(onChange).toHaveBeenCalledTimes(1);
    }

    onChange.mockClear();
    window.dispatchEvent(storageEvent('campus.theme', 'dark'));
    vi.advanceTimersByTime(200);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('an unreadable device store is seen as unavailable, never as empty', () => {
    const owner = storageOwner();
    const original = owner.getItem;
    vi.spyOn(owner, 'getItem').mockImplementation(function (this: Storage, key: string) {
      if (key.startsWith('campus.personal-imports.v1:')) throw new Error('SecurityError');
      return original.call(this, key);
    });
    const { engine } = makeEngine();
    engine.start();
    const coverage = engine.getState()?.world?.coverage;
    expect(coverage?.class?.status).toBe('unavailable');
  });
});

describe('corrupt storage', () => {
  it('a corrupt stored copy is replaced by a working mind instead of breaking start', () => {
    window.localStorage.setItem(KEY, '{not json');
    const { engine, onChange } = makeEngine();
    expect(() => engine.start()).not.toThrow();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(stored()?.world).not.toBeNull();
  });
});


// Attacks on the runtime: several tabs on one store, a hostile browser, a clock that jumps, and the
// cost of a whole day. Two engines in one jsdom window stand in for two tabs: they share localStorage
// (jsdom fires no 'storage' event in the writing window, so each tab only sees the other through the
// re-read every transition starts with) and one visibility state.
describe('adversarial: several tabs on one stored copy', () => {
  function cancelReminder(engine: AgentPerceptionEngine, id: string) {
    engine.mutate((state, now) => ({ state: cancelAgentReminders(state, [id], now), result: null }));
  }

  it.each(['open', 'cancel'] as const)('does not let a pending visit undo another tab %s follow-up at the same time', (change) => {
    const a = makeEngine().engine;
    const b = makeEngine().engine;
    a.start();
    b.start();
    if (change === 'cancel') {
      askEngine(a, '提醒我交作業');
      b.refresh();
    }
    b.visit('/announcements');
    askEngine(a, change === 'open' ? '提醒我交作業' : '算了');
    b.refresh();
    window.dispatchEvent(new Event('pagehide'));
    const expected = change === 'open' ? { text: '交作業', repeat: null, at: NOW } : undefined;
    expect(stored()?.asked).toEqual(expected);
    expect(b.getState()?.asked).toEqual(expected);
    const resumed = makeEngine().engine;
    resumed.start();
    expect(resumed.getState()?.asked).toEqual(expected);
  });

  it.each([0, -90 * SECOND])('does not let a pending visit undo another tab cancellation (clock delta %s)', (delta) => {
    const a = makeEngine().engine;
    const b = makeEngine().engine;
    a.start();
    b.start();
    const reminder = addReminder(a, NOW + 10 * MINUTE)!;
    b.refresh();
    b.visit('/announcements');
    vi.setSystemTime(Date.now() + delta);
    cancelReminder(a, reminder.id);
    b.refresh();
    window.dispatchEvent(new Event('pagehide'));
    expect(stored()?.reminders).toEqual([]);
    expect(b.getState()?.reminders).toEqual([]);
  });


  it('a decision another tab stores after the clock was set back is not undone by this tab', () => {
    const a = makeEngine().engine;
    const b = makeEngine().engine;
    a.start();
    b.start();
    // Both tabs have passed (each pass stamps its own memory with the time of the pass).
    vi.advanceTimersByTime(2 * MINUTE);
    // NTP or the user sets the clock back by 90 s; tab A records a decision.
    vi.setSystemTime(Date.now() - 90 * SECOND);
    a.mutate((state, now) => ({ state: remember(state, '我住宿舍', now), result: null }));

    b.refresh();
    vi.advanceTimersByTime(10 * MINUTE);
    window.dispatchEvent(new Event('pagehide'));

    expect(stored()?.memories.map((memory) => memory.text)).toEqual(['我住宿舍']);
    expect(b.getState()?.memories.map((memory) => memory.text)).toEqual(['我住宿舍']);
  });

  it('a reminder cancelled in another tab after the clock was set back is neither restored nor raised', () => {
    const a = makeEngine();
    const b = makeEngine();
    a.engine.start();
    b.engine.start();
    const at = NOW + 10 * MINUTE;
    const reminder = addReminder(a.engine, at);
    expect(reminder).not.toBeNull();
    vi.advanceTimersByTime(2 * MINUTE);
    expect(b.engine.getState()?.reminders).toHaveLength(1);

    vi.setSystemTime(Date.now() - 90 * SECOND);
    cancelReminder(a.engine, reminder!.id);
    b.engine.refresh();
    vi.advanceTimersByTime(at - Date.now() + 5 * SECOND);

    expect(stored()?.reminders).toEqual([]);
    expect(raisedKinds(a.onRaised)).not.toContain('reminder');
    expect(raisedKinds(b.onRaised)).not.toContain('reminder');
  });

  it('a reminder cancelled in one tab while the other awaits its network read stays cancelled', async () => {
    let deliver: (reading: AgentTodayReading) => void = () => {};
    net.today.mockReturnValue(new Promise<AgentTodayReading>((resolve) => (deliver = resolve)));
    const a = makeEngine();
    const b = makeEngine();
    a.engine.start();
    b.engine.start();
    const at = NOW + 10 * MINUTE;
    const reminder = addReminder(a.engine, at)!;
    b.engine.refresh();
    // Both tabs' first own read starts and hangs.
    await vi.advanceTimersByTimeAsync(8 * SECOND);
    expect(net.today).toHaveBeenCalled();

    cancelReminder(a.engine, reminder.id);
    deliver(todayReading(Date.now()));
    await vi.advanceTimersByTimeAsync(at - Date.now() + 5 * SECOND);

    expect(stored()?.reminders).toEqual([]);
    expect(b.engine.getState()?.reminders).toEqual([]);
    expect(raisedKinds(b.onRaised)).not.toContain('reminder');
    // The late reading itself was used: it is data, not a decision.
    expect(stored()?.world?.coverage.coursework?.status).toBe('ready');
  });

  it('two hidden tabs and no visible one: the reminder is raised once and notified exactly once', async () => {
    const a = makeEngine();
    const b = makeEngine();
    a.engine.start();
    b.engine.start();
    setSettings(a.engine, { systemNotify: true });
    setVisibility('hidden', true);
    const at = NOW + 3 * MINUTE;
    addReminder(a.engine, at);
    b.engine.refresh();

    await vi.advanceTimersByTimeAsync(at - Date.now() + 5 * SECOND);

    const raised = [...raisedKinds(a.onRaised), ...raisedKinds(b.onRaised)].filter((kind) => kind === 'reminder');
    expect(raised).toHaveLength(1);
    expect(presence.show).toHaveBeenCalledTimes(1);
  });

  it('a pass timed while the tab was in front still waits 1.5-3 s once the tab is hidden', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const { engine, onRaised } = makeEngine();
    engine.start();
    const at = NOW + 3.5 * MINUTE;
    addReminder(engine, at);
    // The pass that will raise the reminder is already scheduled, with the 40 ms lag of a visible tab.
    vi.advanceTimersByTime(at - Date.now() - 5 * SECOND);
    setVisibility('hidden', true);

    vi.advanceTimersByTime(at - Date.now() + 1400);
    expect(raisedKinds(onRaised)).not.toContain('reminder');
    vi.advanceTimersByTime(1700);
    expect(raisedKinds(onRaised)).toContain('reminder');
  });
});

describe('adversarial: a hostile browser', () => {
  const writesTo = (setItem: { mock: { calls: unknown[][] } }) => setItem.mock.calls.filter(([key]) => key === KEY).length;

  it('saves a follow-up refused by storage before the page leaves once storage recovers', () => {
    const { engine } = makeEngine();
    engine.start();
    vi.advanceTimersByTime(SECOND);
    const setItem = vi.spyOn(storageOwner(), 'setItem').mockImplementation(() => {
      throw quotaError();
    });
    expect(askEngine(engine, '提醒我交作業').text).toContain('要什麼時候提醒你');
    expect(stored()?.asked).toBeUndefined();
    setItem.mockRestore();
    window.dispatchEvent(new Event('pagehide'));
    engine.dispose();

    const resumed = makeEngine().engine;
    resumed.start();
    expect(resumed.getState()?.asked).toEqual({ text: '交作業', repeat: null, at: NOW + SECOND });
    askEngine(resumed, '明天早上九點');
    expect(stored()?.asked).toBeUndefined();
    expect(stored()?.reminders).toEqual([
      expect.objectContaining({ text: '交作業', at: Date.parse('2026-12-08T09:00:00+08:00') }),
    ]);
  });

  it('quota exceeded on every write: a background pass does not retry the same refused state all day', () => {
    const setItem = vi.spyOn(storageOwner(), 'setItem').mockImplementation(() => {
      throw quotaError();
    });
    const { engine } = makeEngine();
    engine.start();
    engine.mutate((state, now) => ({ state: remember(state, '我住宿舍', now), result: null }));
    vi.advanceTimersByTime(SECOND);
    setItem.mockClear();

    vi.advanceTimersByTime(DAY);
    // Before the fix: two serialisations of the whole mind on every pass, about 1,440 a day.
    expect(writesTo(setItem)).toBe(0);

    // A new decision by the user is always tried at once.
    engine.mutate((state, now) => ({ state: remember(state, '我早上比較有空', now), result: null }));
    expect(writesTo(setItem)).toBeGreaterThan(0);
    expect(engine.getState()?.memories).toHaveLength(2);
  });

  it('a decision refused by a full storage is saved when the tab goes away, once there is room again', () => {
    const setItem = vi.spyOn(storageOwner(), 'setItem').mockImplementation(() => {
      throw quotaError();
    });
    const { engine } = makeEngine();
    engine.start();
    vi.advanceTimersByTime(SECOND);
    engine.mutate((state, now) => ({ state: remember(state, '我住宿舍', now), result: null }));
    vi.advanceTimersByTime(10 * MINUTE);
    setItem.mockRestore();

    window.dispatchEvent(new Event('pagehide'));
    expect(stored()?.memories.map((memory) => memory.text)).toEqual(['我住宿舍']);
  });

  it('storage blocked for reads and writes: nothing throws, decisions and visits live in memory, the store reads as unavailable', () => {
    vi.spyOn(storageOwner(), 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    const setItem = vi.spyOn(storageOwner(), 'setItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    const { engine } = makeEngine();
    expect(() => engine.start()).not.toThrow();
    expect(() => engine.mutate((state, now) => ({ state: remember(state, '我住宿舍', now), result: null }))).not.toThrow();
    vi.advanceTimersByTime(SECOND);
    expect(() => engine.visit('/announcements')).not.toThrow();
    vi.advanceTimersByTime(SECOND);
    setItem.mockClear();
    vi.advanceTimersByTime(HOUR);

    expect(engine.getState()?.memories.map((memory) => memory.text)).toEqual(['我住宿舍']);
    expect(engine.getState()?.activity.map((event) => event.href)).toEqual(['/announcements']);
    expect(engine.getState()?.world?.coverage.class?.status).toBe('unavailable');
    expect(writesTo(setItem)).toBe(0);
  });

  it('a record written by an older app version does not break start and is replaced by a working mind', () => {
    window.localStorage.setItem(KEY, JSON.stringify({ version: 0, schoolId: SCHOOL, insights: 'x', updatedAt: NOW + DAY }));
    const { engine, onChange } = makeEngine();
    expect(() => engine.start()).not.toThrow();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(stored()?.version).toBe(1);
  });
});

describe('adversarial: lifecycle and clock', () => {
  it('dispose during an awaited read: the late reading is neither applied, stored nor reported', async () => {
    let deliver: (reading: AgentAnnouncementReading) => void = () => {};
    net.announcements.mockReturnValue(new Promise<AgentAnnouncementReading>((resolve) => (deliver = resolve)));
    const { engine, onChange } = makeEngine();
    engine.start();
    const reading = engine.readAnnouncements();
    engine.dispose();
    const setItem = vi.spyOn(storageOwner(), 'setItem');
    onChange.mockClear();

    deliver(announcementReading(NOW));
    await expect(reading).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(HOUR);

    expect(setItem).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    expect(stored()?.world?.coverage.announcement).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('start after dispose does nothing: no pass, no presence answerer, no timer', () => {
    const { engine, onChange } = makeEngine();
    engine.dispose();
    engine.start();
    expect(onChange).not.toHaveBeenCalled();
    expect(presence.answer).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it("a campus switched while a read is in flight: the old campus's late result reaches neither scope", async () => {
    let deliver: (reading: AgentAnnouncementReading) => void = () => {};
    net.announcements.mockReturnValueOnce(new Promise<AgentAnnouncementReading>((resolve) => (deliver = resolve)));
    const old = makeEngine();
    old.engine.start();
    const pending = old.engine.readAnnouncements();
    old.engine.dispose();
    const ntuScope = { owner: SCOPE.owner, schoolId: 'ntu' };
    const next = makeEngine({ identity: { ...IDENTITY, scope: ntuScope } });
    next.engine.start();

    deliver(announcementReading(NOW, SCHOOL));
    await pending;
    await vi.advanceTimersByTimeAsync(MINUTE);

    expect(stored()?.world?.coverage.announcement).toBeUndefined();
    expect(readAgentMind(ntuScope)?.world?.coverage.announcement).toBeUndefined();
    expect(next.engine.getState()?.world?.coverage.announcement).toBeUndefined();
  });

  it('after signing out, a coursework reading published for the previous user is not used', () => {
    publishAgentTodayReading(todayReading(NOW));
    const guest = { scope: { owner: 'guest', schoolId: SCHOOL }, uid: null, accountId: null, context: null };
    const { engine } = makeEngine({ identity: guest });
    engine.start();
    publishAgentTodayReading(todayReading(NOW + SECOND));
    vi.advanceTimersByTime(MINUTE);

    const world = engine.getState()?.world;
    expect(world?.signals.some((signal) => signal.title === '資料結構作業三')).toBe(false);
    expect(world?.coverage.coursework?.status).not.toBe('ready');
  });

  it('a laptop that slept for hours: the late tick raises each reminder once and sends at most one notification', async () => {
    const { engine, onRaised } = makeEngine();
    engine.start();
    setSettings(engine, { systemNotify: true });
    addReminder(engine, NOW + 10 * MINUTE, '交資料結構作業');
    addReminder(engine, NOW + 20 * MINUTE, '去宿舍拿包裹');
    setVisibility('hidden', true);
    await vi.advanceTimersByTimeAsync(5 * SECOND);
    // Asleep: the wall clock moves five hours, the pending timer only fires afterwards.
    vi.setSystemTime(Date.now() + 5 * HOUR);
    await vi.advanceTimersByTimeAsync(10 * MINUTE);

    const ids = onRaised.mock.calls.flatMap(([raised]) => raised.filter((record) => record.kind === 'reminder').map((record) => record.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(presence.show.mock.calls.length).toBeLessThanOrEqual(1);
  });
});

describe('a clock that was fast and is then put right', () => {
  // A laptop that boots another system which keeps the hardware clock in local time comes back
  // eight hours ahead in Taipei until the time is synchronised again.
  const AHEAD = 8 * HOUR;
  const titles = (engine: AgentPerceptionEngine) => engine.getState()?.world?.signals.map((signal) => signal.title) ?? [];

  it('a stored reading dated in the future does not hold back the next real one', async () => {
    vi.setSystemTime(NOW + AHEAD);
    publishAgentTodayReading(todayReading(NOW + AHEAD, { tasks: [task('t-old', '舊的作業', NOW + 2 * DAY)] }));
    const before = makeEngine();
    before.engine.start();
    expect(stored()?.world?.coverage.coursework?.checkedAt).toBe(NOW + AHEAD);
    before.engine.dispose();
    resetAgentReadings();

    vi.setSystemTime(NOW);
    net.today.mockImplementation(async () => todayReading(Date.now(), { tasks: [task('t-new', '新的作業', NOW + 3 * DAY)] }));
    const { engine } = makeEngine();
    engine.start();
    await vi.advanceTimersByTimeAsync(8 * SECOND);

    expect(net.today).toHaveBeenCalledTimes(1);
    expect(titles(engine)).toContain('新的作業');
    expect(titles(engine)).not.toContain('舊的作業');
    expect(engine.getState()?.world?.coverage.coursework?.checkedAt).toBeLessThanOrEqual(Date.now());
  });

  it('the first own read is not put off until the old time comes round again', async () => {
    vi.setSystemTime(NOW + AHEAD);
    const { engine } = makeEngine();
    engine.start();
    await vi.advanceTimersByTimeAsync(2 * SECOND);
    vi.setSystemTime(NOW);
    await vi.advanceTimersByTimeAsync(6 * SECOND);
    expect(net.today).toHaveBeenCalledTimes(1);
  });

  it('own reads keep their 30-minute rhythm instead of waiting eight hours', async () => {
    vi.setSystemTime(NOW + AHEAD);
    net.today.mockImplementation(async () => todayReading(Date.now()));
    const { engine } = makeEngine();
    engine.start();
    await vi.advanceTimersByTimeAsync(8 * SECOND);
    expect(net.today).toHaveBeenCalledTimes(1);

    vi.setSystemTime(NOW);
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    // The reading held from before cannot be dated any more, so a new one is taken straight away…
    expect(net.today).toHaveBeenCalledTimes(2);
    expect(engine.getState()?.world?.coverage.coursework?.checkedAt).toBeLessThanOrEqual(Date.now());
    // …and from there on the usual interval applies.
    await vi.advanceTimersByTimeAsync(20 * MINUTE);
    expect(net.today).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(15 * MINUTE);
    expect(net.today).toHaveBeenCalledTimes(3);
  });

  it('a reading kept from before is not taken for the freshest one', async () => {
    vi.setSystemTime(NOW + AHEAD);
    net.today.mockImplementationOnce(async () => todayReading(Date.now(), { tasks: [task('t-old', '舊的作業', NOW + 2 * DAY)] }));
    const { engine } = makeEngine();
    engine.start();
    await vi.advanceTimersByTimeAsync(8 * SECOND);
    expect(titles(engine)).toContain('舊的作業');

    vi.setSystemTime(NOW);
    // The page reads properly dated coursework after the correction: it is the one to believe.
    publishAgentTodayReading(todayReading(NOW, { tasks: [task('t-new', '新的作業', NOW + 3 * DAY)] }));
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(titles(engine)).toContain('新的作業');
    expect(titles(engine)).not.toContain('舊的作業');
  });

  it('announcements are read again as well', async () => {
    vi.setSystemTime(NOW + AHEAD);
    net.announcements.mockImplementation(async () => announcementReading(Date.now()));
    const { engine } = makeEngine();
    engine.start();
    addAnnouncementWatch(engine);
    await vi.advanceTimersByTimeAsync(8 * SECOND);
    expect(net.announcements).toHaveBeenCalledTimes(1);

    vi.setSystemTime(NOW);
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(net.announcements).toHaveBeenCalledTimes(2);
    expect(engine.getState()?.world?.coverage.announcement?.checkedAt).toBeLessThanOrEqual(Date.now());
  });

  it('two tabs a moment apart still keep the fresher reading', () => {
    // Not a clock change: another tab stamped its reading just after this pass read the time.
    publishAgentTodayReading(todayReading(NOW - MINUTE, { tasks: [task('t-old', '舊的作業', NOW + 2 * DAY)] }));
    const { engine } = makeEngine();
    engine.start();
    const other = buildAgentWorld({
      schoolId: SCHOOL,
      now: NOW + 500,
      parts: [{ domain: 'coursework', status: 'ready', checkedAt: NOW + 500, signals: agentSignalsFromTasks([task('t-new', '新的作業', NOW + 3 * DAY)]) }],
    });
    storeFromAnotherTab({ ...engine.getState()!, world: other, updatedAt: NOW + 500 }, true);
    vi.advanceTimersByTime(2 * SECOND);
    expect(titles(engine)).toContain('新的作業');
    expect(stored()?.world?.coverage.coursework?.checkedAt).toBe(NOW + 500);
  });
});

describe('adversarial: cost over a simulated day', () => {
  const writesTo = (setItem: { mock: { calls: unknown[][] } }) => setItem.mock.calls.filter(([key]) => key === KEY).length;

  it('a visible tab with a watch reads coursework at most every 30 min and announcements at most every 2 h', async () => {
    net.today.mockImplementation(async () => todayReading(Date.now()));
    net.announcements.mockImplementation(async (schoolId: string) => announcementReading(Date.now(), schoolId));
    const { engine } = makeEngine();
    engine.start();
    addAnnouncementWatch(engine);
    const setItem = vi.spyOn(storageOwner(), 'setItem');

    await vi.advanceTimersByTimeAsync(DAY);

    expect(net.today.mock.calls.length).toBeLessThanOrEqual(DAY / AGENT_TODAY_EVERY_MS + 1);
    expect(net.announcements.mock.calls.length).toBeLessThanOrEqual(DAY / AGENT_ANNOUNCEMENTS_EVERY_MS + 1);
    // One write per fresh network reading, none for idle passes.
    expect(writesTo(setItem)).toBeLessThanOrEqual(net.today.mock.calls.length + net.announcements.mock.calls.length + 2);
  });

  it('a hidden idle tab reads nothing and writes nothing all day', async () => {
    net.today.mockImplementation(async () => todayReading(Date.now()));
    const { engine } = makeEngine();
    engine.start();
    addAnnouncementWatch(engine);
    setVisibility('hidden', true);
    const setItem = vi.spyOn(storageOwner(), 'setItem');

    await vi.advanceTimersByTimeAsync(DAY);

    expect(net.today).not.toHaveBeenCalled();
    expect(net.announcements).not.toHaveBeenCalled();
    expect(writesTo(setItem)).toBe(0);
  });

  it('a dormitory notebook on the device does not make an idle tab rewrite storage on every pass', () => {
    // Before the fix the notebook's per-pass checkedAt counted as a change: 720 writes a day, each one
    // waking every other open tab.
    window.localStorage.setItem('campus.dormitory.v1:platform%3Aacc-1:pu', '{}');
    setVisibility('hidden');
    const { engine } = makeEngine();
    engine.start();
    expect(engine.getState()?.world?.coverage.dormitory?.status).toBe('ready');
    const setItem = vi.spyOn(storageOwner(), 'setItem');

    vi.advanceTimersByTime(DAY);

    expect(writesTo(setItem)).toBe(0);
  });
});

describe('another login under the same account', () => {
  // The platform account (and with it the scope) stays; only the school login comes and goes.
  const WITH_SCHOOL: AgentPerceptionIdentity = { ...IDENTITY, uid: 'u-1' };
  const SCHOOL_OWNER_KEY = 'nuni:ctx-1:acc-1:school:u-1';
  const schoolReading = (at: number) =>
    todayReading(at, { ownerKey: SCHOOL_OWNER_KEY, tasks: [task('s-1', 'TronClass 帳號的作業', NOW + 2 * DAY)] });
  const titles = (engine: AgentPerceptionEngine) => engine.getState()?.world?.signals.map((signal) => signal.title) ?? [];
  const kinds = (engine: AgentPerceptionEngine) => engine.getState()?.insights.map((record) => record.kind) ?? [];

  /** A first visit with the school login signed in, which leaves its coursework stored. */
  function visitWithSchoolLogin() {
    publishAgentTodayReading(schoolReading(NOW));
    const { engine } = makeEngine({ identity: WITH_SCHOOL });
    engine.start();
    vi.advanceTimersByTime(SECOND);
    expect(titles(engine)).toContain('TronClass 帳號的作業');
    engine.dispose();
    resetAgentReadings();
  }

  it('coursework read with a school login is forgotten once that login is gone, and is not called done', () => {
    visitWithSchoolLogin();

    const { engine, onRaised } = makeEngine();
    engine.start();
    vi.advanceTimersByTime(SECOND);

    expect(titles(engine)).not.toContain('TronClass 帳號的作業');
    expect(stored()?.world?.signals.some((signal) => signal.title === 'TronClass 帳號的作業')).toBe(false);
    expect(kinds(engine)).not.toContain('work_done');
    expect(raisedKinds(onRaised)).not.toContain('work_done');
  });

  it("the login now signed in is read at the first opportunity, not after the previous login's interval", async () => {
    visitWithSchoolLogin();
    net.today.mockImplementation(async () => todayReading(Date.now()));

    const { engine } = makeEngine();
    engine.start();
    await vi.advanceTimersByTimeAsync(8 * SECOND + 500);

    expect(net.today).toHaveBeenCalledTimes(1);
    expect(titles(engine)).toContain('資料結構作業三');
    expect(titles(engine)).not.toContain('TronClass 帳號的作業');
  });

  it("a reading the page already has for the new login replaces the old login's without news about either", () => {
    visitWithSchoolLogin();
    publishAgentTodayReading(todayReading(NOW + SECOND));

    const { engine, onRaised } = makeEngine();
    engine.start();
    vi.advanceTimersByTime(2 * SECOND);

    expect(titles(engine)).toContain('資料結構作業三');
    expect(titles(engine)).not.toContain('TronClass 帳號的作業');
    expect(engine.getState()?.world?.coverage.coursework?.status).toBe('ready');
    for (const kind of ['work_done', 'new_work']) {
      expect(kinds(engine)).not.toContain(kind);
      expect(raisedKinds(onRaised)).not.toContain(kind);
    }
  });

  it('the same login coming back keeps what is known and does not read early', async () => {
    visitWithSchoolLogin();
    net.today.mockImplementation(async () => schoolReading(Date.now()));

    const { engine } = makeEngine({ identity: WITH_SCHOOL });
    engine.start();
    await vi.advanceTimersByTimeAsync(MINUTE);

    expect(titles(engine)).toContain('TronClass 帳號的作業');
    expect(net.today).not.toHaveBeenCalled();
  });

  it('with storage refusing the record of whose login was read, coursework is still kept between passes', async () => {
    const setItem = vi.spyOn(storageOwner(), 'setItem').mockImplementation(() => {
      throw quotaError();
    });
    net.today.mockImplementation(async () => todayReading(Date.now()));
    const { engine } = makeEngine();
    engine.start();
    await vi.advanceTimersByTimeAsync(9 * SECOND);
    expect(titles(engine)).toContain('資料結構作業三');

    await vi.advanceTimersByTimeAsync(10 * MINUTE);

    expect(titles(engine)).toContain('資料結構作業三');
    expect(net.today).toHaveBeenCalledTimes(1);
    setItem.mockRestore();
  });

  it('signing in again with the same accounts (a new session) keeps what is known', async () => {
    visitWithSchoolLogin();
    net.today.mockImplementation(async () => schoolReading(Date.now()));

    const { engine, onRaised } = makeEngine({ identity: { ...WITH_SCHOOL, context: 'ctx-2' } });
    engine.start();
    await vi.advanceTimersByTimeAsync(MINUTE);

    expect(titles(engine)).toContain('TronClass 帳號的作業');
    expect(net.today).not.toHaveBeenCalled();
    expect(raisedKinds(onRaised)).not.toContain('deadline');
  });

  it('a copy that does not say who read it is not trusted', () => {
    visitWithSchoolLogin();
    const copy = stored()!;
    window.localStorage.setItem(agentMindStorageKey(IDENTITY.scope), JSON.stringify({ ...copy, reader: undefined }));
    expect(stored()?.reader).toBeNull();

    const { engine } = makeEngine({ identity: WITH_SCHOOL });
    engine.start();
    vi.advanceTimersByTime(SECOND);

    expect(titles(engine)).not.toContain('TronClass 帳號的作業');
    expect(stored()?.reader).toBe(JSON.stringify(['acc-1', 'u-1']));
  });

  it('switched off, what another login read is still forgotten', () => {
    visitWithSchoolLogin();
    const copy = stored()!;
    window.localStorage.setItem(
      agentMindStorageKey(IDENTITY.scope),
      JSON.stringify({ ...copy, settings: { ...copy.settings, enabled: false } }),
    );

    const { engine } = makeEngine();
    engine.start();
    vi.advanceTimersByTime(SECOND);

    expect(engine.getState()?.settings.enabled).toBe(false);
    expect(titles(engine)).not.toContain('TronClass 帳號的作業');
    expect(stored()?.world?.signals.some((signal) => signal.title === 'TronClass 帳號的作業')).toBe(false);
  });

  it("another tab's copy that a different login read is not shown here, and is put right at once", () => {
    const { engine } = makeEngine();
    engine.start();
    vi.advanceTimersByTime(SECOND);
    const mine = stored()!;
    const world = buildAgentWorld({
      schoolId: 'pu',
      now: Date.now(),
      parts: [
        {
          domain: 'coursework',
          status: 'ready',
          checkedAt: Date.now(),
          signals: agentSignalsFromTasks([task('s-1', 'TronClass 帳號的作業', NOW + 2 * DAY)]),
        },
      ],
    });
    storeFromAnotherTab({ ...mine, world, reader: JSON.stringify(['acc-1', 'u-1']), updatedAt: Date.now() + 1 }, true);

    expect(titles(engine)).not.toContain('TronClass 帳號的作業');
    vi.advanceTimersByTime(SECOND);
    expect(stored()?.world?.signals.some((signal) => signal.title === 'TronClass 帳號的作業')).toBe(false);
    expect(stored()?.reader).toBe(JSON.stringify(['acc-1', null]));
  });

  it('clearing the device record keeps recording who reads from then on', () => {
    visitWithSchoolLogin();
    const { engine } = makeEngine({ identity: WITH_SCHOOL });
    engine.start();
    engine.erase();

    expect(stored()?.reader).toBe(JSON.stringify(['acc-1', 'u-1']));
    expect(titles(engine)).toEqual([]);
  });
});
