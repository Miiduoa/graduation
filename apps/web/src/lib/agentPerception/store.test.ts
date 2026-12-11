import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AGENT_ACTIVITY_MAX, agentActivityEvent, type AgentActivityEvent } from '@campus/shared/src/agentActivity';
import type { AgentInsightRecord } from '@campus/shared/src/agentInsights';
import {
  AGENT_MIND_MAX_BYTES,
  createAgentMind,
  rememberInAgentMind,
  remindInAgentMind,
  serializeAgentMind,
  updateAgentMindSettings,
  watchInAgentMind,
  type AgentMindState,
} from '@campus/shared/src/agentMind';
import { agentSignal, buildAgentWorld, type AgentSignal, type AgentWorld } from '@campus/shared/src/agentPerception';
import { createAgentWatch } from '@campus/shared/src/agentWatch';
import {
  agentMindFingerprint,
  agentMindStorageKey,
  readAgentMind,
  removeAgentMind,
  subscribeAgentMind,
  writeAgentMind,
  type AgentMindScope,
} from './store';

const NOW = new Date('2026-12-07T09:55:00+08:00').getTime();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const scope: AgentMindScope = { owner: 'nuni:ctx-1:acct-1:school:uid-1', schoolId: 'pu' };
const keyOf = (value: AgentMindScope = scope) => agentMindStorageKey(value);

/**
 * The setup file may swap jsdom's Storage for a plain in-memory object, so spy
 * on whichever object actually owns setItem/getItem/removeItem.
 */
function storageOwner(): Storage {
  return Object.getPrototypeOf(window.localStorage) === Storage.prototype ? Storage.prototype : window.localStorage;
}

function quotaError(): Error {
  return Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' });
}

/** A 'storage' event as another tab would cause it; built by hand so a non-Storage area can be described too. */
function storageEvent(init: { key: string | null; newValue?: string | null; storageArea?: unknown }): Event {
  const event = new Event('storage');
  Object.defineProperties(event, {
    key: { value: init.key },
    newValue: { value: init.newValue ?? null },
    oldValue: { value: null },
    storageArea: { value: init.storageArea === undefined ? window.localStorage : init.storageArea },
  });
  return event;
}

function signal(key: string, title: string, extra: Partial<Parameters<typeof agentSignal>[0]> = {}): AgentSignal {
  const made = agentSignal({ domain: 'coursework', key, kind: 'assignment', title, dueAt: NOW + 2 * DAY, state: 'open', ...extra });
  if (!made) throw new Error('fixture signal rejected');
  return made;
}

function world(at: number, options: { signals?: AgentSignal[]; classCheckedAt?: number; courseworkCheckedAt?: number } = {}): AgentWorld {
  return buildAgentWorld({
    schoolId: 'pu',
    now: at,
    parts: [
      { domain: 'class', status: 'ready', checkedAt: options.classCheckedAt ?? at, signals: [] },
      { domain: 'calendar', status: 'ready', checkedAt: options.classCheckedAt ?? at, signals: [] },
      {
        domain: 'coursework',
        status: 'ready',
        checkedAt: options.courseworkCheckedAt ?? NOW - 10 * MINUTE,
        signals: options.signals ?? [signal('hw-1', '資料結構作業三')],
      },
    ],
  });
}

function insight(overrides: Partial<AgentInsightRecord> = {}): AgentInsightRecord {
  return {
    id: 'deadline:coursework:hw-1',
    kind: 'deadline',
    stage: 1,
    level: 'soon',
    score: 50,
    title: '資料結構作業三後天截止',
    body: '12/9 23:59 前要交。',
    reason: '截止前兩天',
    signalIds: ['coursework:hw-1'],
    href: '/classroom',
    ask: null,
    when: NOW + 2 * DAY,
    validUntil: NOW + 2 * DAY,
    standing: true,
    state: 'new',
    firstAt: NOW - HOUR,
    raisedAt: NOW - HOUR,
    snoozedUntil: null,
    closedAt: null,
    ...overrides,
  };
}

function visit(at: number, pathname: string, label: string): AgentActivityEvent {
  const event = agentActivityEvent({ at, pathname, label });
  if (!event) throw new Error('fixture visit rejected');
  return event;
}

/** A mind with something in every user-owned list, as it looks after a few days of use. */
function richMind(): AgentMindState {
  let state = createAgentMind('pu', NOW - DAY);
  state = rememberInAgentMind(state, { kind: 'preference', text: '我早上比較有空讀書', topic: 'study-time' }, 'told', NOW - DAY).state;
  state = watchInAgentMind(
    state,
    createAgentWatch({ text: '獎學金有消息跟我說', terms: ['獎學金'], domains: ['announcement'] }, NOW - DAY),
    NOW - DAY,
  ).state;
  state = remindInAgentMind(state, { text: '交資料結構作業', at: NOW + 3 * HOUR }, NOW - DAY).state;
  return {
    ...state,
    world: world(NOW),
    insights: [insight()],
    activity: [visit(NOW - 2 * HOUR, '/announcements', '公告'), visit(NOW - HOUR, '/classroom', '課程')],
    stats: { deadline: { raised: 1, opened: 0, dismissed: 0 } },
    lastSeenAt: NOW - 3 * HOUR,
    lastActiveAt: NOW - MINUTE,
    updatedAt: NOW,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  window.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  window.localStorage.clear();
});

describe('agentMindStorageKey', () => {
  it('uses one versioned key per owner and campus', () => {
    expect(agentMindStorageKey({ owner: 'school:uid-1', schoolId: 'pu' })).toBe('campus.agent-mind.v1:school%3Auid-1:pu');
  });

  it('encodes both parts so a separator inside an owner or campus cannot make two scopes share a key', () => {
    const a = agentMindStorageKey({ owner: 'a:b', schoolId: 'c' });
    const b = agentMindStorageKey({ owner: 'a', schoolId: 'b:c' });
    expect(a).toBe('campus.agent-mind.v1:a%3Ab:c');
    expect(b).toBe('campus.agent-mind.v1:a:b%3Ac');
    expect(agentMindStorageKey({ owner: '王小明 / 1', schoolId: 'n t%u' })).toBe(
      `campus.agent-mind.v1:${encodeURIComponent('王小明 / 1')}:${encodeURIComponent('n t%u')}`,
    );
  });
});

describe('readAgentMind', () => {
  it('returns null when nothing was stored for the scope', () => {
    window.localStorage.setItem(keyOf({ owner: 'someone-else', schoolId: 'pu' }), serializeAgentMind(richMind()));
    expect(readAgentMind(scope)).toBeNull();
  });

  it.each([
    ['corrupt JSON', '{"version":1,'],
    ['an empty string', ''],
    ['JSON null', 'null'],
    ['an array', '[]'],
    ['a string', '"mind"'],
    ['an object without the mind shape', '{"hello":"world"}'],
    ['a future format version', JSON.stringify({ ...createAgentMind('pu', NOW), version: 2 })],
  ])('returns null for %s instead of throwing', (_label, raw) => {
    window.localStorage.setItem(keyOf(), raw);
    expect(readAgentMind(scope)).toBeNull();
  });

  it('returns null for a mind that belongs to another campus even under this key', () => {
    window.localStorage.setItem(keyOf(), serializeAgentMind(createAgentMind('nthu', NOW)));
    expect(readAgentMind(scope)).toBeNull();
  });

  it('returns null when the browser blocks storage access', () => {
    vi.spyOn(storageOwner(), 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    expect(readAgentMind(scope)).toBeNull();
  });

  it('reads back a stored mind for the same campus', () => {
    const state = richMind();
    window.localStorage.setItem(keyOf(), serializeAgentMind(state));
    expect(readAgentMind(scope)).toEqual(state);
  });
});

describe('writeAgentMind', () => {
  it('returns exactly the state that ended up in storage', () => {
    const state = richMind();
    const written = writeAgentMind(scope, state, NOW);
    expect(written).toEqual(state);
    expect(readAgentMind(scope)).toEqual(written);
    expect(window.localStorage.getItem(keyOf())).toBe(serializeAgentMind(state));
  });

  it('retries once with history trimmed when the browser reports the quota is full, and returns the trimmed state', () => {
    const closed = insight({ id: 'deadline:coursework:old', state: 'dismissed', closedAt: NOW - HOUR, validUntil: NOW - MINUTE });
    const open = insight();
    const activity = Array.from({ length: 100 }, (_, i) => visit(NOW - (100 - i) * 3 * MINUTE, i % 2 ? '/classroom' : '/announcements', '頁面'));
    const state: AgentMindState = { ...richMind(), insights: [open, closed], activity };
    const setItem = vi.spyOn(storageOwner(), 'setItem');
    setItem.mockImplementationOnce(() => {
      throw quotaError();
    });

    const written = writeAgentMind(scope, state, NOW);

    expect(setItem).toHaveBeenCalledTimes(2);
    expect(written).not.toBeNull();
    expect(written?.insights.map((record) => record.id)).toEqual([open.id]);
    expect(written?.activity).toEqual(activity.slice(-60));
    // What the caller is told was saved is what a reload will find.
    expect(readAgentMind(scope)).toEqual(written);
    // The user's own lists are never what gets dropped to make room.
    expect(written?.memories).toEqual(state.memories);
    expect(written?.watches).toEqual(state.watches);
    expect(written?.reminders).toEqual(state.reminders);
  });

  it('keeps open, snoozed and muted insights when trimming, dropping only closed history', () => {
    const snoozed = insight({ id: 'deadline:coursework:snoozed', state: 'snoozed', snoozedUntil: NOW + HOUR });
    const muted = insight({ id: 'deadline:coursework:muted', state: 'muted', closedAt: NOW - HOUR });
    const resolved = insight({ id: 'deadline:coursework:done', state: 'resolved', closedAt: NOW - HOUR });
    const state: AgentMindState = { ...richMind(), insights: [insight(), snoozed, muted, resolved] };
    vi.spyOn(storageOwner(), 'setItem').mockImplementationOnce(() => {
      throw quotaError();
    });
    const written = writeAgentMind(scope, state, NOW);
    expect(written?.insights.map((record) => record.id)).toEqual([insight().id, snoozed.id, muted.id]);
  });

  it('does not even try to store a state over the size cap, and stores the lighter one instead', () => {
    // Closed history alone pushes the record over the cap; the lighter copy fits.
    const filler = 'x'.repeat(AGENT_MIND_MAX_BYTES);
    const closed = insight({ id: 'deadline:coursework:old', state: 'dismissed', closedAt: NOW - HOUR, body: filler });
    const state: AgentMindState = { ...richMind(), insights: [insight(), closed] };
    expect(serializeAgentMind(state).length).toBeGreaterThan(AGENT_MIND_MAX_BYTES);
    const setItem = vi.spyOn(storageOwner(), 'setItem');

    const written = writeAgentMind(scope, state, NOW);

    expect(setItem).toHaveBeenCalledTimes(1);
    expect(written?.insights.map((record) => record.id)).toEqual([insight().id]);
    expect(window.localStorage.getItem(keyOf())).toBe(serializeAgentMind(written as AgentMindState));
  });

  it('returns null and never throws when nothing could be stored, leaving the previous copy in place', () => {
    const previous = createAgentMind('pu', NOW - DAY);
    window.localStorage.setItem(keyOf(), serializeAgentMind(previous));
    const setItem = vi.spyOn(storageOwner(), 'setItem').mockImplementation(() => {
      throw quotaError();
    });

    expect(() => writeAgentMind(scope, richMind(), NOW)).not.toThrow();
    expect(writeAgentMind(scope, richMind(), NOW)).toBeNull();
    // One normal attempt and one lighter retry per write, never more.
    expect(setItem).toHaveBeenCalledTimes(4);
    setItem.mockRestore();
    expect(readAgentMind(scope)).toEqual(previous);
  });

  it('returns null when even the lighter state is over the size cap', () => {
    const big = { ...richMind(), memories: richMind().memories.map((memory) => ({ ...memory, topic: 'x'.repeat(AGENT_MIND_MAX_BYTES) })) };
    const setItem = vi.spyOn(storageOwner(), 'setItem');
    expect(writeAgentMind(scope, big, NOW)).toBeNull();
    expect(setItem).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(keyOf())).toBeNull();
  });

  it('returns null when localStorage itself cannot be reached', () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    expect(writeAgentMind(scope, richMind(), NOW)).toBeNull();
  });
});

describe('removeAgentMind', () => {
  it('erases only this scope', () => {
    const other = { owner: 'school:uid-2', schoolId: 'pu' };
    window.localStorage.setItem(keyOf(), serializeAgentMind(richMind()));
    window.localStorage.setItem(keyOf(other), serializeAgentMind(richMind()));
    removeAgentMind(scope);
    expect(window.localStorage.getItem(keyOf())).toBeNull();
    expect(readAgentMind(other)).not.toBeNull();
  });

  it('never throws when storage is blocked', () => {
    vi.spyOn(storageOwner(), 'removeItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    expect(() => removeAgentMind(scope)).not.toThrow();
  });
});

describe('subscribeAgentMind', () => {
  it('reports a save of its own key from another tab as not erased', () => {
    const onChange = vi.fn();
    const stop = subscribeAgentMind(scope, onChange);
    window.dispatchEvent(storageEvent({ key: keyOf(), newValue: serializeAgentMind(richMind()) }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(false);
    stop();
  });

  it('reports its own key being removed as erased', () => {
    const onChange = vi.fn();
    const stop = subscribeAgentMind(scope, onChange);
    window.dispatchEvent(storageEvent({ key: keyOf(), newValue: null }));
    expect(onChange).toHaveBeenCalledWith(true);
    stop();
  });

  it('reports the whole storage being cleared as erased', () => {
    const onChange = vi.fn();
    const stop = subscribeAgentMind(scope, onChange);
    window.dispatchEvent(storageEvent({ key: null }));
    expect(onChange).toHaveBeenCalledWith(true);
    stop();
  });

  it('ignores other keys, including another owner or campus of the same mind', () => {
    const onChange = vi.fn();
    const stop = subscribeAgentMind(scope, onChange);
    window.dispatchEvent(storageEvent({ key: 'campus.theme', newValue: 'dark' }));
    window.dispatchEvent(storageEvent({ key: keyOf({ owner: scope.owner, schoolId: 'nthu' }), newValue: '{}' }));
    window.dispatchEvent(storageEvent({ key: keyOf({ owner: 'school:uid-2', schoolId: 'pu' }), newValue: null }));
    expect(onChange).not.toHaveBeenCalled();
    stop();
  });

  it('ignores events from another storage area, even for the same key or a clear', () => {
    const onChange = vi.fn();
    const stop = subscribeAgentMind(scope, onChange);
    const sessionArea = { getItem: () => null };
    window.dispatchEvent(storageEvent({ key: keyOf(), newValue: null, storageArea: sessionArea }));
    window.dispatchEvent(storageEvent({ key: null, storageArea: sessionArea }));
    expect(onChange).not.toHaveBeenCalled();
    stop();
  });

  it('stops listening after unsubscribe', () => {
    const onChange = vi.fn();
    const stop = subscribeAgentMind(scope, onChange);
    stop();
    window.dispatchEvent(storageEvent({ key: keyOf(), newValue: null }));
    window.dispatchEvent(storageEvent({ key: null }));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('agentMindFingerprint', () => {
  const base = richMind();
  const print = agentMindFingerprint(base);

  it('is unchanged by a pass that only re-read class and calendar and moved the clocks', () => {
    const later = NOW + 2 * MINUTE;
    const refreshed: AgentMindState = {
      ...base,
      world: { ...world(later, { classCheckedAt: later }), capturedAt: later },
      lastActiveAt: later,
      updatedAt: later,
    };
    expect(refreshed.world?.coverage.class?.checkedAt).toBe(later);
    expect(agentMindFingerprint(refreshed)).toBe(print);
  });

  it('is unchanged by pure timestamp bumps and by an equal copy', () => {
    expect(agentMindFingerprint({ ...base, updatedAt: NOW + HOUR, lastActiveAt: NOW + HOUR })).toBe(print);
    expect(agentMindFingerprint(JSON.parse(serializeAgentMind(base)) as AgentMindState)).toBe(print);
  });

  it('changes when the reader of the account sources changes, so that is stored at once', () => {
    expect(agentMindFingerprint({ ...base, reader: 'someone else' })).not.toBe(print);
  });

  it('changes when a network read refreshed its age, so other tabs keep their cadence', () => {
    const changed = { ...base, world: world(NOW, { courseworkCheckedAt: NOW }) };
    expect(agentMindFingerprint(changed)).not.toBe(print);
  });

  it.each<[string, (state: AgentMindState) => AgentMindState]>([
    ['settings', (state) => updateAgentMindSettings(state, { leadMinutes: 30 }, NOW)],
    ['quiet hours', (state) => ({ ...state, settings: { ...state.settings, quiet: { ...state.settings.quiet, start: '23:00' } } })],
    ['a forgotten memory', (state) => ({ ...state, memories: [] })],
    ['a new memory', (state) => rememberInAgentMind(state, { kind: 'goal', text: '這學期想拿書卷獎', topic: 'goal-award' }, 'told', NOW).state],
    ['a removed watch', (state) => ({ ...state, watches: [] })],
    ['a new reminder', (state) => remindInAgentMind(state, { text: '去圖書館還書', at: NOW + 5 * HOUR }, NOW).state],
    ['a reminder marked done', (state) => ({ ...state, reminders: state.reminders.map((item) => ({ ...item, doneAt: NOW })) })],
    ['an insight state', (state) => ({ ...state, insights: [insight({ state: 'seen' })] })],
    ['an insight level', (state) => ({ ...state, insights: [insight({ level: 'now' })] })],
    ['an insight stage', (state) => ({ ...state, insights: [insight({ stage: 2 })] })],
    ['an insight snooze', (state) => ({ ...state, insights: [insight({ state: 'snoozed', snoozedUntil: NOW + HOUR })] })],
    ['an insight closing', (state) => ({ ...state, insights: [insight({ state: 'resolved', closedAt: NOW })] })],
    ['a new insight', (state) => ({ ...state, insights: [...state.insights, insight({ id: 'deadline:coursework:hw-2' })] })],
    ['a new signal', (state) => ({ ...state, world: world(NOW, { signals: [signal('hw-1', '資料結構作業三'), signal('hw-2', '演算法作業一')] }) })],
    ['a new signal version', (state) => ({ ...state, world: world(NOW, { signals: [signal('hw-1', '資料結構作業三（延期）')] }) })],
    ['coverage status', (state) => ({
      ...state,
      world: state.world && {
        ...state.world,
        coverage: { ...state.world.coverage, coursework: { status: 'unavailable', checkedAt: NOW - 10 * MINUTE, note: '' } },
      },
    })],
    ['the world being dropped', (state) => ({ ...state, world: null })],
    ['a new visit', (state) => ({ ...state, activity: [...state.activity, visit(NOW, '/library', '圖書館')] })],
    ['cleared activity', (state) => ({ ...state, activity: [] })],
    ['stats', (state) => ({ ...state, stats: { deadline: { raised: 1, opened: 1, dismissed: 0 } } })],
    ['the last time the list was seen', (state) => ({ ...state, lastSeenAt: NOW })],
    ['a pause', (state) => ({ ...state, pausedUntil: NOW + HOUR })],
  ])('changes for a user-visible difference: %s', (_label, change) => {
    const changed = change(base);
    expect(changed).not.toBe(base);
    expect(agentMindFingerprint(changed)).not.toBe(print);
  });

  it('changes when a late visit fills a full activity log without moving the newest visit', () => {
    const full = Array.from({ length: AGENT_ACTIVITY_MAX }, (_, i) =>
      visit(NOW - (AGENT_ACTIVITY_MAX - i) * 5 * MINUTE, i % 2 ? '/classroom' : '/announcements', '頁面'),
    );
    const before: AgentMindState = { ...base, activity: full };
    // The oldest visit falls off and a late one is put in its place in time; the count and the newest visit stay.
    const late = visit(full[10].at + MINUTE, '/library', '圖書館');
    const after: AgentMindState = { ...base, activity: [...full.slice(1, 11), late, ...full.slice(11)] };
    expect(after.activity).toHaveLength(before.activity.length);
    expect(after.activity.at(-1)).toBe(before.activity.at(-1));
    expect(agentMindFingerprint(after)).not.toBe(agentMindFingerprint(before));
  });

  it('changes when a visit only gains its page title', () => {
    const before: AgentMindState = { ...base, activity: [visit(NOW - HOUR, '/announcements', ''), visit(NOW - MINUTE, '/classroom', '課程')] };
    const after: AgentMindState = { ...before, activity: [{ ...before.activity[0], label: '公告' }, before.activity[1]] };
    expect(agentMindFingerprint(after)).not.toBe(agentMindFingerprint(before));
  });
});

describe('adversarial: agentMindFingerprint and device-local sources', () => {
  function withDormitory(at: number, status: 'ready' | 'unavailable' = 'ready'): AgentMindState {
    const mind = richMind();
    return {
      ...mind,
      world: buildAgentWorld({
        schoolId: 'pu',
        now: at,
        parts: [
          { domain: 'class', status: 'ready', checkedAt: at, signals: [] },
          { domain: 'coursework', status: 'ready', checkedAt: NOW - 10 * MINUTE, signals: [] },
          status === 'ready' ? { domain: 'dormitory', status, checkedAt: at, signals: [] } : { domain: 'dormitory', status, signals: [] },
        ],
      }),
      updatedAt: at,
    };
  }

  it('is unchanged by a pass that only re-read the dormitory notebook (each pass stamps it with its own clock)', () => {
    const first = withDormitory(NOW);
    const next = withDormitory(NOW + 2 * MINUTE);
    expect(next.world?.coverage.dormitory?.checkedAt).toBe(NOW + 2 * MINUTE);
    expect(agentMindFingerprint(next)).toBe(agentMindFingerprint(first));
  });

  it('still changes when the dormitory notebook becomes unreadable', () => {
    expect(agentMindFingerprint(withDormitory(NOW, 'unavailable'))).not.toBe(agentMindFingerprint(withDormitory(NOW)));
  });
});
