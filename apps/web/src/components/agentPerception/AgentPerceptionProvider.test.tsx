import { act, render } from '@testing-library/react';
import { StrictMode, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentInsightRecord } from '@campus/shared/src/agentInsights';
import {
  agentCoverageLines,
  createAgentMind,
  rememberInAgentMind,
  remindInAgentMind,
  watchInAgentMind,
  type AgentMindState,
} from '@campus/shared/src/agentMind';
import { createAgentWatch } from '@campus/shared/src/agentWatch';
import type { AgentPerceptionEngine, AgentPerceptionEngineOptions } from '@/lib/agentPerception/engine';
import { publishAgentTodayReading, resetAgentReadings, type AgentAnnouncementReading } from '@/lib/agentPerception/readings';
import { agentMindStorageKey, readAgentMind, writeAgentMind, type AgentMindScope } from '@/lib/agentPerception/store';
import { useOptionalAgentPerception, type AgentPerceptionValue } from './AgentPerceptionContext';
import { AgentPerceptionProvider } from './AgentPerceptionProvider';

// --- Inputs of the provider: who is signed in, which campus, which page. ---------------------------------
type Identity = {
  owner: string;
  schoolId: string;
  loading: boolean;
  uid: string | null;
  nuni: { accountId: string; context: string } | null;
  pendingLogout: boolean;
  pathname: string;
};
const identity = vi.hoisted(() => ({ current: null as unknown as Identity }));

vi.mock('@/lib/usePersonalImports', () => ({
  usePersonalImportScope: () => ({
    scope: { owner: identity.current.owner, schoolId: identity.current.schoolId },
    loading: identity.current.loading,
  }),
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: identity.current.uid ? { uid: identity.current.uid } : null, loading: false }),
}));
vi.mock('@/features/nuni/Session', () => ({
  useOptionalNuniSession: () => ({
    session: identity.current.nuni
      ? { platformAccountId: identity.current.nuni.accountId, context: identity.current.nuni.context }
      : null,
    pendingLogout: identity.current.pendingLogout,
    loading: false,
    error: '',
  }),
}));
vi.mock('next/navigation', () => ({ usePathname: () => identity.current.pathname }));

// Only the network loaders are replaced: device stores, readings, storage and the engine are real.
const loaders = vi.hoisted(() => ({
  today: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  announcements: vi.fn<(...args: unknown[]) => Promise<AgentAnnouncementReading | null>>(),
}));
vi.mock('@/lib/agentPerception/collect', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/agentPerception/collect')>();
  return {
    ...real,
    loadAgentTodayReading: (...args: unknown[]) => loaders.today(...args),
    loadAgentAnnouncementReading: (...args: unknown[]) => loaders.announcements(...args),
  };
});

// The real engine, wrapped only to count how many are alive.
type Tracked = { engine: AgentPerceptionEngine; options: AgentPerceptionEngineOptions; disposed: boolean };
const engines = vi.hoisted(() => ({ list: [] as Tracked[] }));
vi.mock('@/lib/agentPerception/engine', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/agentPerception/engine')>();
  return {
    ...real,
    createAgentPerceptionEngine: (options: AgentPerceptionEngineOptions) => {
      const engine = real.createAgentPerceptionEngine(options);
      const tracked: Tracked = { engine, options, disposed: false };
      engines.list.push(tracked);
      return {
        ...engine,
        dispose() {
          tracked.disposed = true;
          engine.dispose();
        },
      };
    },
  };
});

const NOW = new Date('2026-12-07T09:55:00+08:00').getTime();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const ALICE: Identity = {
  owner: 'school:alice',
  schoolId: 'pu',
  loading: false,
  uid: 'alice',
  nuni: null,
  pendingLogout: false,
  pathname: '/',
};
const scopeOf = (who: Identity): AgentMindScope => ({ owner: who.owner, schoolId: who.schoolId });
const stored = (who: Identity = identity.current) => readAgentMind(scopeOf(who));
const liveEngines = () => engines.list.filter((item) => !item.disposed);

function insight(overrides: Partial<AgentInsightRecord> = {}): AgentInsightRecord {
  // Non-standing news: a pass keeps it open until validUntil, so seeded records survive the first look.
  return {
    id: 'announcement:seed-1',
    kind: 'announcement',
    stage: 1,
    level: 'soon',
    score: 50,
    title: '選課加退選今天截止',
    body: '17:00 前要在選課系統完成。',
    reason: '你留意的公告',
    signalIds: [],
    href: '/announcements',
    ask: null,
    when: null,
    validUntil: NOW + DAY,
    standing: false,
    state: 'new',
    firstAt: NOW - 5 * MINUTE,
    raisedAt: NOW - 5 * MINUTE,
    snoozedUntil: null,
    closedAt: null,
    ...overrides,
  };
}

function seed(who: Identity, build: (state: AgentMindState) => AgentMindState = (state) => state): AgentMindState {
  const state = build(createAgentMind(who.schoolId, NOW - HOUR));
  const saved = writeAgentMind(scopeOf(who), { ...state, updatedAt: NOW - HOUR }, NOW - HOUR);
  if (!saved) throw new Error('fixture mind was not stored');
  return saved;
}

/** What the consumer saw on every render, with the identity the app was showing at that moment. */
type Seen = { owner: string; value: AgentPerceptionValue | null };
let seen: Seen[] = [];
const latest = () => seen[seen.length - 1]?.value ?? null;
const value = () => {
  const current = latest();
  if (!current) throw new Error('provider value missing');
  return current;
};

function Probe() {
  seen.push({ owner: identity.current.owner, value: useOptionalAgentPerception() });
  return null;
}

function tree(children: ReactNode = <Probe />) {
  return <AgentPerceptionProvider>{children}</AgentPerceptionProvider>;
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function storageOwner(): Storage {
  return Object.getPrototypeOf(window.localStorage) === Storage.prototype ? Storage.prototype : window.localStorage;
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  window.localStorage.clear();
  resetAgentReadings();
  engines.list = [];
  seen = [];
  identity.current = { ...ALICE };
  loaders.today.mockReset().mockResolvedValue(null);
  loaders.announcements.mockReset().mockResolvedValue(null);
  // jsdom has no Notification; each test that needs one installs its own.
  vi.stubGlobal('Notification', undefined);
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  // Remove the instance override so jsdom's own getter is used again.
  Reflect.deleteProperty(document, 'visibilityState');
  resetAgentReadings();
});

describe('mounting', () => {
  it('useOptionalAgentPerception() is null where the provider is not mounted', () => {
    render(<Probe />);
    expect(seen).toHaveLength(1);
    expect(seen[0].value).toBeNull();
  });

  it('creates no engine and stores nothing while the scope is still loading', async () => {
    identity.current = { ...ALICE, loading: true };
    const view = render(tree());
    await advance(2 * MINUTE);
    expect(engines.list).toHaveLength(0);
    expect(window.localStorage.getItem(agentMindStorageKey(scopeOf(ALICE)))).toBeNull();
    expect(value().ready).toBe(false);
    expect(value().state).toBeNull();

    identity.current = { ...ALICE };
    view.rerender(tree());
    expect(engines.list).toHaveLength(1);
    expect(value().ready).toBe(true);
  });

  it('disposes the running engine as soon as a logout is pending and stops showing its state', async () => {
    identity.current = { ...ALICE, nuni: { accountId: 'acct-1', context: 'ctx-1' }, owner: 'platform:acct-1' };
    const view = render(tree());
    expect(value().ready).toBe(true);
    expect(liveEngines()).toHaveLength(1);

    identity.current = { ...identity.current, pendingLogout: true };
    view.rerender(tree());
    expect(liveEngines()).toHaveLength(0);
    expect(value().ready).toBe(false);
    expect(value().state).toBeNull();

    // A disposed engine runs no more passes and writes nothing.
    const setItem = vi.spyOn(storageOwner(), 'setItem');
    await advance(5 * MINUTE);
    expect(setItem).not.toHaveBeenCalled();
    expect(engines.list).toHaveLength(1);
  });

  it('stops every timer and write when the provider unmounts', async () => {
    const view = render(tree());
    expect(liveEngines()).toHaveLength(1);
    view.unmount();
    expect(liveEngines()).toHaveLength(0);
    const setItem = vi.spyOn(storageOwner(), 'setItem');
    await advance(10 * MINUTE);
    expect(setItem).not.toHaveBeenCalled();
    expect(loaders.today).not.toHaveBeenCalled();
  });

  it('React StrictMode double-mount leaves exactly one live engine', async () => {
    render(<StrictMode>{tree()}</StrictMode>);
    await advance(2 * MINUTE);
    expect(engines.list.length).toBeGreaterThanOrEqual(1);
    expect(liveEngines()).toHaveLength(1);
    expect(value().ready).toBe(true);
    // The live one is the one the actions reach.
    value().updateSettings({ leadMinutes: 30 });
    expect(stored()?.settings.leadMinutes).toBe(30);
  });
});

describe('identity changes', () => {
  const BOB: Identity = { ...ALICE, owner: 'school:bob', uid: 'bob' };

  it('a new owner gets a fresh engine and never sees the previous owner\'s state, not even for one render', async () => {
    seed(ALICE, (state) =>
      rememberInAgentMind(state, { kind: 'preference', text: '不吃牛', topic: 'diet:吃牛' }, 'told', NOW - HOUR).state,
    );
    const view = render(tree());
    expect(value().state?.memories.map((memory) => memory.text)).toEqual(['不吃牛']);
    const first = engines.list[0];

    identity.current = { ...BOB };
    view.rerender(tree());
    await advance(MINUTE);

    expect(first.disposed).toBe(true);
    expect(liveEngines()).toHaveLength(1);
    expect(liveEngines()[0].options.identity.scope).toEqual(scopeOf(BOB));
    const bobRenders = seen.filter((entry) => entry.owner === BOB.owner);
    expect(bobRenders.length).toBeGreaterThan(0);
    for (const entry of bobRenders) expect(entry.value?.state?.memories ?? []).toEqual([]);
    expect(value().ready).toBe(true);
    // Alice's copy is untouched; Bob's lives under his own key.
    expect(stored(ALICE)?.memories).toHaveLength(1);
    expect(stored(BOB)?.memories).toEqual([]);
  });

  it('a change of school, uid or platform account alone also starts a fresh engine for that identity', () => {
    const view = render(tree());
    const steps: Identity[] = [
      { ...ALICE, schoolId: 'thu' },
      { ...ALICE, schoolId: 'thu', uid: 'alice-2' },
      { ...ALICE, schoolId: 'thu', uid: 'alice-2', nuni: { accountId: 'acct-9', context: 'ctx-9' } },
      { ...ALICE, schoolId: 'thu', uid: 'alice-2', nuni: { accountId: 'acct-9', context: 'ctx-10' } },
    ];
    for (const [index, step] of steps.entries()) {
      identity.current = step;
      view.rerender(tree());
      expect(engines.list).toHaveLength(index + 2);
      expect(liveEngines()).toHaveLength(1);
      const options = liveEngines()[0].options;
      expect(options.identity).toEqual({
        scope: scopeOf(step),
        uid: step.uid,
        accountId: step.nuni?.accountId ?? null,
        context: step.nuni?.context ?? null,
      });
      expect(value().state?.schoolId).toBe(step.schoolId);
    }
  });

  it('a coursework reading published for one account is not used after switching to another', async () => {
    publishAgentTodayReading({
      ownerKey: 'school:alice',
      snapshot: {
        tasks: [],
        recentFeedback: [],
        unreadCount: 0,
        sources: [
          { source: 'school', loading: false, error: null, partialError: null, updatedAt: new Date(NOW - MINUTE).toISOString() },
        ],
      },
    });
    const view = render(tree());
    expect(value().state?.world?.coverage.coursework?.status).toBe('ready');

    identity.current = { ...BOB };
    view.rerender(tree());
    await advance(MINUTE);
    expect(value().state?.world?.coverage.coursework).toBeUndefined();
    expect(stored(BOB)?.world?.coverage.coursework).toBeUndefined();
  });

  it('an answer that finishes after the identity changed does not blank the new identity\'s view', async () => {
    let finish: (reading: AgentAnnouncementReading | null) => void = () => {};
    loaders.announcements.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    const view = render(tree());
    let reply: Promise<unknown> | null = null;
    act(() => {
      reply = value().ask('獎學金有消息跟我說');
    });

    identity.current = { ...BOB };
    view.rerender(tree());
    expect(value().ready).toBe(true);

    await act(async () => {
      finish(null);
      await reply;
    });
    // Bob still sees his own state, and nothing of Alice's request leaked into it.
    expect(value().ready).toBe(true);
    expect(value().state?.watches).toEqual([]);
    expect(seen.filter((entry) => entry.owner === BOB.owner).every((entry) => !entry.value?.state?.watches.length)).toBe(true);
  });
});

describe('page visits', () => {
  it('records route changes as visits, kept in memory first and saved with the next pass', async () => {
    const view = render(tree());
    await advance(30_000);
    identity.current = { ...identity.current, pathname: '/library' };
    view.rerender(tree());
    expect(value().state?.activity.map((event) => event.href)).toContain('/library');
    // Kept in memory: a page view alone does not wake other tabs.
    expect(stored()?.activity.map((event) => event.href) ?? []).not.toContain('/library');

    await advance(200);
    expect(stored()?.activity.map((event) => event.href)).toContain('/library');
  });

  // The first pass and the mount-time visit happen in the same millisecond; the engine now stamps the
  // visit strictly newer than the copy it grew from, so the stored copy no longer wins the tie.
  it('records the page the app was opened on', async () => {
    identity.current = { ...identity.current, pathname: '/library' };
    render(tree());
    expect(value().state?.activity.map((event) => event.href)).toContain('/library');
    await advance(MINUTE);
    expect(stored()?.activity.map((event) => event.href)).toContain('/library');
  });

  it('records no visit while activity learning is off', async () => {
    seed(ALICE, (state) => ({ ...state, settings: { ...state.settings, activity: false } }));
    const view = render(tree());
    identity.current = { ...identity.current, pathname: '/library' };
    view.rerender(tree());
    await advance(200);
    expect(value().state?.activity).toEqual([]);
    expect(stored()?.activity).toEqual([]);
  });
});

describe('derived values', () => {
  it('ready/enabled/active/newCount/badgeCount/brief/coverage come from the stored mind; the badge skips "fyi"', () => {
    seed(ALICE, (state) => ({
      ...state,
      insights: [
        insight({ id: 'announcement:now', level: 'now', score: 90 }),
        insight({ id: 'announcement:soon-seen', level: 'soon', state: 'seen' }),
        insight({ id: 'announcement:fyi', level: 'fyi', score: 10 }),
        insight({ id: 'announcement:gone', state: 'dismissed', closedAt: NOW - MINUTE }),
      ],
    }));
    render(tree());
    const current = value();
    expect(current.ready).toBe(true);
    expect(current.enabled).toBe(true);
    expect(current.brief).not.toBeNull();
    const ids = current.active.map((record) => record.id);
    expect(ids).toEqual(expect.arrayContaining(['announcement:now', 'announcement:soon-seen', 'announcement:fyi']));
    expect(ids).not.toContain('announcement:gone');
    const fresh = current.active.filter((record) => record.state === 'new');
    expect(current.newCount).toBe(fresh.length);
    expect(current.badgeCount).toBe(fresh.filter((record) => record.level !== 'fyi').length);
    expect(current.badgeCount).toBe(current.newCount - fresh.filter((record) => record.level === 'fyi').length);
    expect(fresh.some((record) => record.id === 'announcement:fyi')).toBe(true);
    expect(current.coverage).toEqual(agentCoverageLines(stored()!.world));
    expect(current.coverage.length).toBeGreaterThan(0);
  });

  it('turning the assistant off empties the lists and stores the switch at once', () => {
    seed(ALICE, (state) => ({ ...state, insights: [insight()] }));
    render(tree());
    expect(value().active.length).toBeGreaterThan(0);
    act(() => value().updateSettings({ enabled: false }));
    const current = value();
    expect(current.enabled).toBe(false);
    expect(current.active).toEqual([]);
    expect(current.newCount).toBe(0);
    expect(current.badgeCount).toBe(0);
    expect(current.coverage).toEqual([]);
    expect(current.nudge).toBeNull();
    expect(stored()?.settings.enabled).toBe(false);
  });
});

describe('nudge', () => {
  it('offers an insight raised within the last 15 minutes', () => {
    seed(ALICE, (state) => ({ ...state, insights: [insight({ raisedAt: NOW - 14 * MINUTE })] }));
    render(tree());
    expect(value().nudge?.id).toBe('announcement:seed-1');
  });

  it('does not offer old news found after a reload', () => {
    seed(ALICE, (state) => ({ ...state, insights: [insight({ raisedAt: NOW - 16 * MINUTE })] }));
    render(tree());
    expect(value().active.map((record) => record.id)).toContain('announcement:seed-1');
    expect(value().nudge).toBeNull();
  });

  it('ranks eligible notes instead of letting stale or dismissed notes hide the next one', () => {
    seed(ALICE, (state) => ({ ...state, insights: [
      insight({ id: 'announcement:stale', level: 'now', score: 99, raisedAt: NOW - 16 * MINUTE }),
      insight({ id: 'announcement:fresh', level: 'now', score: 90, raisedAt: NOW }),
      insight({ id: 'announcement:next', level: 'soon', score: 40, raisedAt: NOW }),
    ] }));
    render(tree());
    expect(value().nudge?.id).toBe('announcement:fresh');
    act(() => value().dismissNudge());
    expect(value().nudge?.id).toBe('announcement:next');
  });


  it('respects settings.nudge', () => {
    seed(ALICE, (state) => ({ ...state, settings: { ...state.settings, nudge: false }, insights: [insight()] }));
    render(tree());
    expect(value().active.map((record) => record.id)).toContain('announcement:seed-1');
    expect(value().nudge).toBeNull();
  });

  it('is not offered again after dismissNudge(), while the insight itself stays new', async () => {
    seed(ALICE, (state) => ({ ...state, insights: [insight()] }));
    render(tree());
    expect(value().nudge?.id).toBe('announcement:seed-1');
    act(() => value().dismissNudge());
    expect(value().nudge).toBeNull();
    await advance(2 * MINUTE);
    expect(value().nudge).toBeNull();
    expect(value().badgeCount).toBeGreaterThan(0);
    expect(stored()?.insights.find((record) => record.id === 'announcement:seed-1')?.state).toBe('new');
  });
});

describe('ask', () => {
  it('saves a reminder request and the reply says so', async () => {
    render(tree());
    const question = '明天早上八點提醒我帶報告';
    expect(value().canAnswer(question)).toBe(true);
    expect(value().grounded(question)).toBe(true);
    let reply: Awaited<ReturnType<AgentPerceptionValue['ask']>> = null;
    await act(async () => {
      reply = await value().ask(question);
    });
    expect(reply).not.toBeNull();
    expect(reply!.text).toContain('帶報告');
    expect(reply!.text).toContain('提醒');
    const reminders = stored()?.reminders ?? [];
    expect(reminders).toHaveLength(1);
    expect(reminders[0]).toMatchObject({ text: '帶報告', at: new Date('2026-12-08T08:00:00+08:00').getTime() });
    expect(value().state?.reminders).toHaveLength(1);
  });

  it('answers a question the device can answer, and says it is not grounded when nothing was read', async () => {
    render(tree());
    const question = '今天有什麼課';
    expect(value().canAnswer(question)).toBe(true);
    expect(value().grounded(question)).toBe(false);
    let reply: Awaited<ReturnType<AgentPerceptionValue['ask']>> = null;
    await act(async () => {
      reply = await value().ask(question);
    });
    expect(reply).not.toBeNull();
    expect(reply!.text.length).toBeGreaterThan(0);
  });

  it('keeps the question it asked, so that a time said by itself answers it', async () => {
    render(tree());
    expect(value().canAnswer('明天九點')).toBe(false);
    await act(async () => {
      await value().ask('提醒我交作業');
    });
    expect(stored()?.asked).toEqual({ text: '交作業', repeat: null, at: NOW });
    expect(stored()?.reminders).toEqual([]);
    // The bare time is now a sentence for this device, and it sets the reminder that was asked about.
    expect(value().canAnswer('明天九點')).toBe(true);
    expect(value().grounded('明天九點')).toBe(true);
    let reply: Awaited<ReturnType<AgentPerceptionValue['ask']>> = null;
    await act(async () => {
      value().heard('明天九點');
      reply = await value().ask('明天九點');
    });
    expect(reply!.text).toContain('提醒你「交作業」');
    expect(stored()?.reminders).toHaveLength(1);
    expect(stored()?.reminders[0]).toMatchObject({ text: '交作業', at: new Date('2026-12-08T09:00:00+08:00').getTime() });
    expect(stored()?.asked).toBeUndefined();
    expect(value().canAnswer('明天九點')).toBe(false);
  });

  it('heard() closes the open question for a sentence that does not answer it, and writes nothing otherwise', async () => {
    render(tree());
    const writes = vi.spyOn(storageOwner(), 'setItem');
    // Nothing was asked: nothing to close, nothing to store.
    act(() => value().heard('幫我寫一封信給教授'));
    expect(writes).not.toHaveBeenCalled();
    await act(async () => {
      await value().ask('提醒我交作業');
    });
    expect(stored()?.asked?.text).toBe('交作業');
    // Something else is said, to a conversation in the cloud: the question is over.
    act(() => value().heard('幫我寫一封信給教授'));
    expect(stored()?.asked).toBeUndefined();
    expect(value().state?.asked).toBeUndefined();
    expect(value().canAnswer('明天九點')).toBe(false);
    await expect(value().ask('明天九點')).resolves.toBeNull();
    expect(stored()?.reminders).toEqual([]);
  });

  it('returns null for a general question so the chat can send it to the server', async () => {
    render(tree());
    const question = '幫我寫一封信給教授';
    expect(value().canAnswer(question)).toBe(false);
    expect(value().grounded(question)).toBe(false);
    const before = window.localStorage.getItem(agentMindStorageKey(scopeOf(ALICE)));
    let reply: unknown = 'unset';
    await act(async () => {
      reply = await value().ask(question);
    });
    expect(reply).toBeNull();
    expect(window.localStorage.getItem(agentMindStorageKey(scopeOf(ALICE)))).toBe(before);
  });

  it('a watch on announcements first waits for a reading, so existing matches are in the same reply', async () => {
    loaders.announcements.mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                schoolId: 'pu',
                at: NOW + 1000,
                rows: [
                  {
                    id: 'a-1',
                    title: '115學年度獎學金申請公告',
                    publishedAt: '2026-12-06T10:00:00+08:00',
                    summary: null,
                    office: '學務處',
                    source: null,
                    category: null,
                  },
                ],
              }),
            1000,
          ),
        ),
    );
    render(tree());
    let reply: Awaited<ReturnType<AgentPerceptionValue['ask']>> = null;
    let settled = false;
    act(() => {
      void value()
        .ask('獎學金有消息跟我說')
        .then((answer) => {
          reply = answer;
          settled = true;
        });
    });
    await advance(500);
    expect(settled).toBe(false);
    await advance(600);
    expect(settled).toBe(true);
    expect(loaders.announcements).toHaveBeenCalledTimes(1);
    expect(loaders.announcements.mock.calls[0][0]).toBe('pu');
    expect(reply!.text).toContain('獎學金申請公告');
    expect(reply!.text).toContain('目前已經有 1 則相關');
    expect(stored()?.watches.map((watch) => watch.terms)).toEqual([['獎學金']]);
  });

  it('a watch waits at most about 4 s when the announcements never arrive', async () => {
    loaders.announcements.mockImplementation(() => new Promise(() => {}));
    render(tree());
    let reply: Awaited<ReturnType<AgentPerceptionValue['ask']>> = null;
    let settled = false;
    act(() => {
      void value()
        .ask('獎學金有消息跟我說')
        .then((answer) => {
          reply = answer;
          settled = true;
        });
    });
    await advance(3_900);
    expect(settled).toBe(false);
    await advance(200);
    expect(settled).toBe(true);
    expect(reply!.text).toContain('目前還沒有相關的項目');
    expect(stored()?.watches).toHaveLength(1);
  });

  it('a watch still answers when the announcement read fails', async () => {
    loaders.announcements.mockRejectedValue(new Error('offline'));
    render(tree());
    let reply: Awaited<ReturnType<AgentPerceptionValue['ask']>> = null;
    await act(async () => {
      reply = await value().ask('獎學金有消息跟我說');
    });
    expect(reply!.text).toContain('我會留意');
    expect(stored()?.watches).toHaveLength(1);
  });
});

describe('learn', () => {
  it('saves a stated preference and returns what was saved', () => {
    render(tree());
    let saved: ReturnType<AgentPerceptionValue['learn']> = [];
    act(() => {
      saved = value().learn('我不吃牛');
    });
    expect(saved.map((memory) => memory.text)).toEqual(['不吃牛']);
    expect(stored()?.memories).toEqual([expect.objectContaining({ text: '不吃牛', source: 'learned' })]);
  });

  it('never saves sensitive facts (health, religion, identifiers)', () => {
    render(tree());
    for (const message of ['我對花生過敏', '我是基督徒', '我的學號是 411234567']) {
      let saved: ReturnType<AgentPerceptionValue['learn']> = [];
      act(() => {
        saved = value().learn(message);
      });
      expect(saved).toEqual([]);
    }
    expect(stored()?.memories).toEqual([]);
  });

  it('saves nothing while settings.learn is off', () => {
    seed(ALICE, (state) => ({ ...state, settings: { ...state.settings, learn: false } }));
    render(tree());
    let saved: ReturnType<AgentPerceptionValue['learn']> = [];
    act(() => {
      saved = value().learn('我不吃牛');
    });
    expect(saved).toEqual([]);
    expect(stored()?.memories).toEqual([]);
  });
});

describe('decisions are stored at once', () => {
  function rich(state: AgentMindState): AgentMindState {
    let next = rememberInAgentMind(state, { kind: 'preference', text: '不吃牛', topic: 'diet:吃牛' }, 'told', NOW - HOUR).state;
    next = watchInAgentMind(
      next,
      createAgentWatch({ text: '獎學金有消息跟我說', terms: ['獎學金'], domains: ['announcement'] }, NOW - HOUR),
      NOW - HOUR,
    ).state;
    next = remindInAgentMind(next, { text: '交報告', at: NOW + 3 * HOUR }, NOW - HOUR).state;
    return { ...next, insights: [insight(), insight({ id: 'announcement:two', level: 'fyi' })] };
  }

  it('act() dismisses the insight in storage', () => {
    seed(ALICE, rich);
    render(tree());
    act(() => value().act({ type: 'dismiss', id: 'announcement:seed-1' }));
    expect(stored()?.insights.find((record) => record.id === 'announcement:seed-1')?.state).toBe('dismissed');
    expect(value().active.map((record) => record.id)).not.toContain('announcement:seed-1');
  });

  it('open() marks it seen and counts the kind as opened', () => {
    seed(ALICE, rich);
    render(tree());
    act(() => value().open('announcement:seed-1'));
    const mind = stored()!;
    expect(mind.insights.find((record) => record.id === 'announcement:seed-1')?.state).toBe('seen');
    expect(mind.stats.announcement?.opened).toBe(1);
  });

  it('markSeen() marks everything new as seen and stamps lastSeenAt', () => {
    seed(ALICE, rich);
    render(tree());
    act(() => value().markSeen());
    const mind = stored()!;
    expect(mind.insights.filter((record) => record.state === 'new')).toEqual([]);
    expect(mind.lastSeenAt).toBe(NOW);
    expect(value().newCount).toBe(0);
    expect(value().badgeCount).toBe(0);
  });

  it('forget(), unwatch() and cancelReminders() remove exactly what was named', () => {
    seed(ALICE, rich);
    render(tree());
    const before = stored()!;
    act(() => value().forget([before.memories[0].id]));
    expect(stored()?.memories).toEqual([]);
    act(() => value().unwatch([before.watches[0].id]));
    expect(stored()?.watches).toEqual([]);
    act(() => value().cancelReminders([before.reminders[0].id]));
    expect(stored()?.reminders).toEqual([]);
  });

  it('pause() stores the pause and hides the nudge', () => {
    seed(ALICE, rich);
    render(tree());
    expect(value().nudge).not.toBeNull();
    act(() => value().pause(NOW + HOUR));
    expect(stored()?.pausedUntil).toBe(NOW + HOUR);
    expect(value().nudge).toBeNull();
    act(() => value().pause(null));
    expect(stored()?.pausedUntil).toBeNull();
  });

  it('erase() forgets everything gathered and taught but keeps the settings', () => {
    seed(ALICE, (state) => rich({ ...state, settings: { ...state.settings, leadMinutes: 45, nudge: false } }));
    render(tree());
    act(() => value().erase());
    const mind = stored()!;
    expect(mind.memories).toEqual([]);
    expect(mind.watches).toEqual([]);
    expect(mind.reminders).toEqual([]);
    expect(mind.insights.map((record) => record.id)).not.toContain('announcement:seed-1');
    expect(mind.settings.leadMinutes).toBe(45);
    expect(mind.settings.nudge).toBe(false);
    expect(value().state?.memories).toEqual([]);
  });

  it('situation() describes the stored mind and is empty without an engine', () => {
    seed(ALICE, rich);
    const view = render(tree());
    expect(value().situation()).toContain('交報告');
    identity.current = { ...ALICE, loading: true };
    view.rerender(tree());
    expect(value().situation()).toBe('');
  });

  it('actions are harmless no-ops while no engine exists', async () => {
    identity.current = { ...ALICE, loading: true };
    render(tree());
    const current = value();
    expect(() => {
      current.markSeen();
      current.updateSettings({ nudge: false });
      current.refresh();
      current.erase();
      current.heard('明天九點');
    }).not.toThrow();
    expect(current.learn('我不吃牛')).toEqual([]);
    await expect(current.ask('明天早上八點提醒我帶報告')).resolves.toBeNull();
    expect(current.grounded('明天早上八點提醒我帶報告')).toBe(false);
    expect(window.localStorage.length).toBe(0);
  });
});

describe('refresh and network reads', () => {
  it('refresh() reads coursework now for a signed-in user, once per 30 minutes', async () => {
    render(tree());
    expect(loaders.today).not.toHaveBeenCalled();
    act(() => value().refresh());
    await advance(0);
    expect(loaders.today).toHaveBeenCalledTimes(1);
    // The first own read (8 s after start) and a second refresh do not read again so soon.
    await advance(10_000);
    act(() => value().refresh());
    expect(loaders.today).toHaveBeenCalledTimes(1);
  });

  it('reads no network data when the assistant is off', async () => {
    seed(ALICE, (state) => ({ ...state, settings: { ...state.settings, enabled: false } }));
    render(tree());
    act(() => value().refresh());
    await advance(31 * MINUTE);
    expect(loaders.today).not.toHaveBeenCalled();
    expect(loaders.announcements).not.toHaveBeenCalled();
  });
});

describe('system notifications', () => {
  function install(permission: NotificationPermission, answer: NotificationPermission | Error) {
    const requestPermission = vi.fn(() => (answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)));
    const FakeNotification = Object.assign(function Notification() {}, { permission, requestPermission });
    vi.stubGlobal('Notification', FakeNotification);
    return requestPermission;
  }

  it('granted: turns systemNotify on and reports the permission', async () => {
    install('default', 'granted');
    render(tree());
    expect(value().notificationPermission).toBe('default');
    let result: string | null = null;
    await act(async () => {
      result = await value().requestSystemNotifications();
    });
    expect(result).toBe('granted');
    expect(value().notificationPermission).toBe('granted');
    expect(stored()?.settings.systemNotify).toBe(true);
  });

  it.each(['denied', 'default'] as const)('%s: systemNotify stays off', async (answer) => {
    install('default', answer);
    render(tree());
    let result: string | null = null;
    await act(async () => {
      result = await value().requestSystemNotifications();
    });
    expect(result).toBe(answer);
    expect(value().notificationPermission).toBe(answer);
    expect(stored()?.settings.systemNotify).toBe(false);
  });

  it('a rejected permission prompt leaves systemNotify off', async () => {
    install('default', new Error('blocked'));
    render(tree());
    let result: string | null = null;
    await act(async () => {
      result = await value().requestSystemNotifications();
    });
    expect(result).toBe('default');
    expect(stored()?.settings.systemNotify).toBe(false);
  });

  it('unsupported browser: reports "unsupported" and changes nothing', async () => {
    render(tree());
    expect(value().notificationPermission).toBe('unsupported');
    let result: string | null = null;
    await act(async () => {
      result = await value().requestSystemNotifications();
    });
    expect(result).toBe('unsupported');
    expect(stored()?.settings.systemNotify).toBe(false);
  });
});

describe('render discipline', () => {
  it('an idle provider renders about once per pass, with no update loop', async () => {
    render(tree());
    await advance(5_000);
    const before = seen.length;
    const setItem = vi.spyOn(storageOwner(), 'setItem');
    await advance(3 * MINUTE);
    const renders = seen.length - before;
    // Three minute passes; each may render once. Anything far beyond that is a loop.
    expect(renders).toBeGreaterThan(0);
    expect(renders).toBeLessThanOrEqual(6);
    // An uneventful pass does not rewrite storage.
    expect(setItem).not.toHaveBeenCalled();
  });

  it('a storage failure keeps the provider working in memory', () => {
    vi.spyOn(storageOwner(), 'setItem').mockImplementation(() => {
      throw Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' });
    });
    render(tree());
    expect(value().ready).toBe(true);
    act(() => value().updateSettings({ leadMinutes: 30 }));
    expect(value().state?.settings.leadMinutes).toBe(30);
  });

  it('a corrupt stored copy is replaced by a working blank mind', () => {
    window.localStorage.setItem(agentMindStorageKey(scopeOf(ALICE)), '{not json');
    render(tree());
    expect(value().ready).toBe(true);
    expect(value().state?.memories).toEqual([]);
  });
});

describe('attack: nudge memory and context stability', () => {
  /** Another tab stores a newer copy and the browser tells this tab about it. */
  function storeFromAnotherTab(build: (state: AgentMindState) => AgentMindState) {
    const current = stored()!;
    const next = build({ ...current, updatedAt: current.updatedAt + MINUTE });
    const saved = writeAgentMind(scopeOf(ALICE), next, NOW);
    if (!saved) throw new Error('copy from the other tab was not stored');
    const key = agentMindStorageKey(scopeOf(ALICE));
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key, newValue: window.localStorage.getItem(key), storageArea: window.localStorage }),
      );
    });
  }

  it('a note the user already closed does not come back once a newer note goes away', () => {
    seed(ALICE, (state) => ({ ...state, insights: [insight({ id: 'announcement:older', level: 'soon', score: 40 })] }));
    render(tree());
    expect(value().nudge?.id).toBe('announcement:older');
    act(() => value().dismissNudge());
    expect(value().nudge).toBeNull();
    // Something more urgent is raised in another tab; this tab shows it, and the user closes it too.
    storeFromAnotherTab((state) => ({
      ...state,
      insights: [...state.insights, insight({ id: 'announcement:urgent', level: 'now', score: 95, raisedAt: NOW })],
    }));
    expect(value().nudge?.id).toBe('announcement:urgent');
    act(() => value().dismissNudge());
    expect(value().nudge).toBeNull();
    // The urgent one is handled; the older one was closed already and must stay closed.
    act(() => value().act({ type: 'dismiss', id: 'announcement:urgent' }));
    expect(value().active.map((record) => record.id)).toContain('announcement:older');
    expect(value().nudge).toBeNull();
  });

  it('a parent re-render that changes nothing keeps the same context value, so consumers are not re-rendered by it', () => {
    const view = render(tree());
    const before = value();
    view.rerender(tree());
    expect(latest()).toBe(before);
  });

  it('dismissNudge() from an older render still closes the note that render showed', () => {
    seed(ALICE, (state) => ({ ...state, insights: [insight()] }));
    render(tree());
    const shown = value();
    expect(shown.nudge?.id).toBe('announcement:seed-1');
    // A pass replaces the value; a timer still holding the old one fires afterwards.
    act(() => value().refresh());
    act(() => shown.dismissNudge());
    expect(value().nudge).toBeNull();
  });
});
