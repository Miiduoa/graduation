import AsyncStorage from '@react-native-async-storage/async-storage';
import { agentActivityEvent, type AgentActivityEvent } from '@campus/shared/src/agentActivity';
import type { AgentInsightRecord } from '@campus/shared/src/agentInsights';
import {
  AGENT_MIND_MAX_BYTES,
  claimAgentSources,
  createAgentMind,
  rememberInAgentMind,
  remindInAgentMind,
  serializeAgentMind,
  watchInAgentMind,
  type AgentMindState,
} from '@campus/shared/src/agentMind';
import { agentSignal, buildAgentWorld, type AgentSignal, type AgentWorld } from '@campus/shared/src/agentPerception';
import { createAgentWatch } from '@campus/shared/src/agentWatch';
import { agentMindIdentityFromScope, type AgentMindIdentity } from '../services/agentPerception/identity';
import {
  AGENT_NOTIFIED_KEEP_MS,
  AGENT_NOTIFIED_MAX,
  agentMindFingerprint,
  agentMindStorageKey,
  agentNotifiedStorageKey,
  flushAgentMindWrites,
  lighterAgentMind,
  readAgentMind,
  readAgentNotified,
  removeAgentMind,
  writeAgentMind,
  writeAgentNotified,
  type AgentNotifiedEntry,
} from '../services/agentPerception/store';

const NOW = new Date('2026-12-07T09:55:00+08:00').getTime();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function identity(owner: string, schoolId = 'pu'): AgentMindIdentity {
  const id = agentMindIdentityFromScope({ owner, schoolId });
  if (!id) throw new Error('fixture identity rejected');
  return id;
}

const me = identity('nuni:abc');
/** The key sanitizes ':' and '::' alike, so this other account shares my key. */
const twin = identity('nuni::abc');

function signal(key: string, title: string): AgentSignal {
  const made = agentSignal({ domain: 'coursework', key, kind: 'assignment', title, dueAt: NOW + 2 * DAY, state: 'open' });
  if (!made) throw new Error('fixture signal rejected');
  return made;
}

function world(at: number, options: { classCheckedAt?: number; courseworkCheckedAt?: number; dormCheckedAt?: number } = {}): AgentWorld {
  return buildAgentWorld({
    schoolId: 'pu',
    now: at,
    parts: [
      { domain: 'class', status: 'ready', checkedAt: options.classCheckedAt ?? at, signals: [] },
      { domain: 'calendar', status: 'ready', checkedAt: options.classCheckedAt ?? at, signals: [] },
      { domain: 'dormitory', status: 'ready', checkedAt: options.dormCheckedAt ?? at, signals: [] },
      { domain: 'coursework', status: 'ready', checkedAt: options.courseworkCheckedAt ?? NOW - 10 * MINUTE, signals: [signal('hw-1', '資料結構作業三')] },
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
  } as AgentInsightRecord;
}

function visit(at: number, pathname: string, label: string): AgentActivityEvent {
  const event = agentActivityEvent({ at, pathname, label });
  if (!event) throw new Error('fixture visit rejected');
  return event;
}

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

function envelope(owner: string, schoolId: string, mind: unknown): string {
  return JSON.stringify({ version: 1, owner, schoolId, savedAt: NOW - HOUR, mind });
}

/**
 * The AsyncStorage jest mock's methods are already jest.fn, so jest.spyOn hands back the same mock
 * and restoreAllMocks cannot undo an override: every override here is a *Once.
 */
const setItemMock = AsyncStorage.setItem as jest.Mock;
const getItemMock = AsyncStorage.getItem as jest.Mock;

beforeEach(async () => {
  await AsyncStorage.clear();
  setItemMock.mockClear();
  getItemMock.mockClear();
});

describe('keys', () => {
  it('uses the scoped key per owner and campus', () => {
    expect(agentMindStorageKey(me)).toBe('campus.scope.agent-mind-v1.u:nuni-abc.s:pu');
    expect(agentNotifiedStorageKey(me)).toBe('campus.scope.agent-mind-notified-v1.u:nuni-abc.s:pu');
    expect(agentMindStorageKey(identity('nuni:abc', 'nchu'))).not.toBe(agentMindStorageKey(me));
  });

  it('can collide for two owners, which is why the value names its owner', () => {
    expect(twin.owner).not.toBe(me.owner);
    expect(agentMindStorageKey(twin)).toBe(agentMindStorageKey(me));
  });
});

describe('readAgentMind and writeAgentMind', () => {
  it('reports empty when nothing is stored', async () => {
    await expect(readAgentMind(me)).resolves.toEqual({ status: 'empty' });
  });

  it('reads back what it wrote, envelope and all', async () => {
    const state = richMind();
    await expect(writeAgentMind(me, state)).resolves.toBe('saved');
    const stored = JSON.parse((await AsyncStorage.getItem(agentMindStorageKey(me))) as string);
    expect(stored).toMatchObject({ version: 1, owner: 'nuni:abc', schoolId: 'pu', savedAt: NOW });
    const result = await readAgentMind(me);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.savedAt).toBe(NOW);
    expect(result.state.memories.map((memory) => memory.text)).toEqual(['我早上比較有空讀書']);
    expect(result.state.watches).toHaveLength(1);
    expect(result.state.reminders).toHaveLength(1);
    expect(result.state.insights.map((record) => record.id)).toEqual(['deadline:coursework:hw-1']);
  });

  it('keeps the reader of the account sources across a restart', async () => {
    const reader = JSON.stringify(['abc', null]);
    const claimed = claimAgentSources(richMind(), { reader, domains: ['coursework', 'feedback', 'notification'], now: NOW });
    await writeAgentMind(me, claimed);
    const result = await readAgentMind(me);
    expect(result.status === 'ok' && result.state.reader).toBe(reader);
  });

  it('reports a copy of another owner under the same key as foreign, never returns it and never overwrites it', async () => {
    await expect(readAgentMind(twin)).resolves.toEqual({ status: 'empty' });
    const theirs = envelope(twin.owner, 'pu', { ...richMind(), memories: [] });
    await AsyncStorage.setItem(agentMindStorageKey(me), theirs);
    await expect(readAgentMind(me)).resolves.toEqual({ status: 'foreign' });
    const setItem = setItemMock;
    setItem.mockClear();
    await expect(writeAgentMind(me, richMind())).resolves.toBe('failed');
    expect(setItem).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(agentMindStorageKey(me))).toBe(theirs);
  });

  it('reports a copy filed for another campus as foreign', async () => {
    await AsyncStorage.setItem(agentMindStorageKey(me), envelope('nuni:abc', 'nchu', createAgentMind('nchu', NOW)));
    await expect(readAgentMind(me)).resolves.toEqual({ status: 'foreign' });
    // Our envelope wrapping another campus's mind is not ours either.
    await AsyncStorage.setItem(agentMindStorageKey(me), envelope('nuni:abc', 'pu', createAgentMind('nchu', NOW)));
    await expect(readAgentMind(me)).resolves.toEqual({ status: 'foreign' });
    await expect(writeAgentMind(me, richMind())).resolves.toBe('failed');
  });

  it.each([
    ['text that is not JSON', '{not json'],
    ['a bare mind without an envelope', serializeAgentMind(createAgentMind('pu', NOW))],
    ['an envelope of another version', JSON.stringify({ version: 2, owner: 'nuni:abc', schoolId: 'pu', mind: createAgentMind('pu', NOW) })],
    ['our envelope around a mind that does not parse', envelope('nuni:abc', 'pu', { version: 9 })],
  ])('reports %s as corrupt, never returns it and never overwrites it', async (_label, raw) => {
    await AsyncStorage.setItem(agentMindStorageKey(me), raw);
    await expect(readAgentMind(me)).resolves.toEqual({ status: 'corrupt' });
    await expect(writeAgentMind(me, richMind())).resolves.toBe('failed');
    expect(await AsyncStorage.getItem(agentMindStorageKey(me))).toBe(raw);
  });

  it('reports a storage that refuses the read as corrupt, so a fresh mind never replaces a copy it could not see', async () => {
    await writeAgentMind(me, richMind());
    getItemMock.mockRejectedValueOnce(new Error('io')).mockRejectedValueOnce(new Error('io'));
    await expect(readAgentMind(me)).resolves.toEqual({ status: 'corrupt' });
    await expect(writeAgentMind(me, createAgentMind('pu', NOW))).resolves.toBe('failed');
  });

  it('refuses a state of another campus', async () => {
    await expect(writeAgentMind(me, createAgentMind('nchu', NOW))).resolves.toBe('failed');
    expect(await AsyncStorage.getItem(agentMindStorageKey(me))).toBeNull();
  });

  it('stores the lighter copy when the full one is over the size cap', async () => {
    const filler = 'x'.repeat(AGENT_MIND_MAX_BYTES);
    const closed = insight({ id: 'deadline:coursework:old', state: 'dismissed', closedAt: NOW - HOUR, body: filler });
    const many = Array.from({ length: 100 }, (_, i) => visit(NOW - (100 - i) * 3 * MINUTE, i % 2 ? '/classroom' : '/announcements', '頁面'));
    const state: AgentMindState = { ...richMind(), insights: [insight(), closed], activity: many };
    expect(serializeAgentMind(state).length).toBeGreaterThan(AGENT_MIND_MAX_BYTES);
    const setItem = setItemMock;
    setItem.mockClear();

    await expect(writeAgentMind(me, state)).resolves.toBe('lighter');

    expect(setItem).toHaveBeenCalledTimes(1);
    const result = await readAgentMind(me);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.state.insights.map((record) => record.id)).toEqual(['deadline:coursework:hw-1']);
    expect(result.state.activity).toHaveLength(60);
    expect(lighterAgentMind(state, NOW).activity).toEqual(many.slice(-60));
  });

  it('fails without writing when even the lighter copy is over the cap, leaving the previous copy', async () => {
    await writeAgentMind(me, createAgentMind('pu', NOW - DAY));
    const before = await AsyncStorage.getItem(agentMindStorageKey(me));
    const big = { ...richMind(), memories: richMind().memories.map((memory) => ({ ...memory, topic: 'x'.repeat(AGENT_MIND_MAX_BYTES) })) };
    const setItem = setItemMock;
    setItem.mockClear();
    await expect(writeAgentMind(me, big)).resolves.toBe('failed');
    expect(setItem).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(agentMindStorageKey(me))).toBe(before);
  });

  it('fails and never throws when storage refuses the write', async () => {
    setItemMock.mockRejectedValueOnce(new Error('full')).mockRejectedValueOnce(new Error('full'));
    await expect(writeAgentMind(me, richMind())).resolves.toBe('failed');
    // One normal attempt and one lighter retry, never more.
    expect(setItemMock).toHaveBeenCalledTimes(2);
    expect(await AsyncStorage.getItem(agentMindStorageKey(me))).toBeNull();
  });

  it('applies queued writes in order, so the last decision is the one stored', async () => {
    const a = { ...richMind(), pausedUntil: NOW + HOUR };
    const b = { ...richMind(), pausedUntil: null };
    void writeAgentMind(me, a);
    void writeAgentMind(me, b);
    await flushAgentMindWrites();
    const result = await readAgentMind(me);
    expect(result.status === 'ok' && result.state.pausedUntil).toBeNull();
  });
});

describe('removeAgentMind', () => {
  it('removes the mind and the ledger of this identity only', async () => {
    const other = identity('nuni:zzz');
    await writeAgentMind(me, richMind());
    await writeAgentNotified(me, [{ identifier: 'nuni-agent.1', insightId: 'x', level: 'now', fireAt: NOW + HOUR }], NOW);
    await writeAgentMind(other, richMind());
    await removeAgentMind(me);
    expect(await AsyncStorage.getItem(agentMindStorageKey(me))).toBeNull();
    expect(await AsyncStorage.getItem(agentNotifiedStorageKey(me))).toBeNull();
    await expect(readAgentMind(other)).resolves.toMatchObject({ status: 'ok' });
  });

  it('leaves another owner\'s copy under a colliding key alone', async () => {
    const theirs = envelope(twin.owner, 'pu', richMind());
    await AsyncStorage.setItem(agentMindStorageKey(me), theirs);
    await removeAgentMind(me);
    expect(await AsyncStorage.getItem(agentMindStorageKey(me))).toBe(theirs);
  });

  it('removes an unreadable copy at its own key, which is what erasing asks for', async () => {
    await AsyncStorage.setItem(agentMindStorageKey(me), '{broken');
    await removeAgentMind(me);
    await expect(readAgentMind(me)).resolves.toEqual({ status: 'empty' });
  });
});

describe('agentMindFingerprint', () => {
  const base = richMind();

  it('is unchanged by a pass that only re-read class, calendar and dormitory and moved the clocks', () => {
    const later = { ...base, world: world(NOW + 5 * MINUTE, { courseworkCheckedAt: NOW - 10 * MINUTE }), updatedAt: NOW + 5 * MINUTE, lastActiveAt: NOW + 5 * MINUTE };
    expect(agentMindFingerprint(later)).toBe(agentMindFingerprint(base));
  });

  it('changes when a network read refreshed its age', () => {
    const reread = { ...base, world: world(NOW, { courseworkCheckedAt: NOW }) };
    expect(agentMindFingerprint(reread)).not.toBe(agentMindFingerprint(base));
  });

  it('changes when the reader of the account sources changes', () => {
    expect(agentMindFingerprint({ ...base, reader: JSON.stringify([null, 'uid-2']) })).not.toBe(agentMindFingerprint(base));
  });

  it.each<[string, (state: AgentMindState) => AgentMindState]>([
    ['a setting', (state) => ({ ...state, settings: { ...state.settings, nudge: false } })],
    ['a pause', (state) => ({ ...state, pausedUntil: NOW + HOUR })],
    ['an insight decision', (state) => ({ ...state, insights: [insight({ state: 'dismissed', closedAt: NOW })] })],
    ['a visit', (state) => ({ ...state, activity: [...state.activity, visit(NOW, '/library', '圖書館')] })],
    ['a memory', (state) => ({ ...state, memories: [] })],
    ['the last look', (state) => ({ ...state, lastSeenAt: NOW })],
  ])('changes with %s', (_label, change) => {
    expect(agentMindFingerprint(change(base))).not.toBe(agentMindFingerprint(base));
  });
});

describe('notification ledger', () => {
  const entry = (n: number, fireAt: number): AgentNotifiedEntry => ({ identifier: `nuni-agent.${n}`, insightId: `class_soon:${n}`, level: 'now', fireAt });

  it('reads back what was written, sorted by fireAt', async () => {
    await writeAgentNotified(me, [entry(2, NOW + 2 * HOUR), entry(1, NOW + HOUR)], NOW);
    await expect(readAgentNotified(me, NOW)).resolves.toEqual([entry(1, NOW + HOUR), entry(2, NOW + 2 * HOUR)]);
  });

  it(`keeps at most ${AGENT_NOTIFIED_MAX} entries, the latest ones`, async () => {
    const entries = Array.from({ length: AGENT_NOTIFIED_MAX + 10 }, (_, i) => entry(i, NOW + i * MINUTE));
    await writeAgentNotified(me, entries, NOW);
    const read = await readAgentNotified(me, NOW);
    expect(read).toHaveLength(AGENT_NOTIFIED_MAX);
    expect(read[0].identifier).toBe('nuni-agent.10');
    expect(read[read.length - 1].identifier).toBe(`nuni-agent.${AGENT_NOTIFIED_MAX + 9}`);
  });

  it('drops entries AGENT_NOTIFIED_KEEP_MS (90 days) after they were due, both when writing and when reading', async () => {
    await writeAgentNotified(me, [entry(1, NOW - AGENT_NOTIFIED_KEEP_MS - MINUTE), entry(2, NOW - HOUR)], NOW);
    await expect(readAgentNotified(me, NOW)).resolves.toEqual([entry(2, NOW - HOUR)]);
    await expect(readAgentNotified(me, NOW + AGENT_NOTIFIED_KEEP_MS)).resolves.toEqual([]);
  });

  it('keeps one entry per identifier and drops malformed ones', async () => {
    const malformed = { identifier: '', insightId: 'x', level: 'now', fireAt: NOW } as AgentNotifiedEntry;
    await writeAgentNotified(me, [entry(1, NOW + HOUR), malformed, { ...entry(1, NOW + HOUR), cancelledAt: NOW }], NOW);
    await expect(readAgentNotified(me, NOW)).resolves.toEqual([{ ...entry(1, NOW + HOUR), cancelledAt: NOW }]);
  });

  it('never returns or overwrites another owner\'s or an unreadable ledger', async () => {
    const theirs = JSON.stringify({ version: 1, owner: twin.owner, schoolId: 'pu', entries: [entry(9, NOW + HOUR)] });
    await AsyncStorage.setItem(agentNotifiedStorageKey(me), theirs);
    await expect(readAgentNotified(me, NOW)).resolves.toEqual([]);
    await expect(writeAgentNotified(me, [entry(1, NOW + HOUR)], NOW)).resolves.toBe(false);
    expect(await AsyncStorage.getItem(agentNotifiedStorageKey(me))).toBe(theirs);

    await AsyncStorage.setItem(agentNotifiedStorageKey(me), 'nope');
    await expect(readAgentNotified(me, NOW)).resolves.toEqual([]);
    await expect(writeAgentNotified(me, [entry(1, NOW + HOUR)], NOW)).resolves.toBe(false);
    expect(await AsyncStorage.getItem(agentNotifiedStorageKey(me))).toBe('nope');
  });
});
