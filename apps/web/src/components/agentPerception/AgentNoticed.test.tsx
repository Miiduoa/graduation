import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentAskReply } from '@campus/shared/src/agentAsk';
import type { AgentInsightRecord } from '@campus/shared/src/agentInsights';
import {
  composeAgentBrief,
  createAgentMind,
  pauseAgentMind,
  remindInAgentMind,
  updateAgentMindSettings,
  watchInAgentMind,
  type AgentBrief,
  type AgentCoverageLine,
  type AgentMindState,
} from '@campus/shared/src/agentMind';
import { createAgentWatch } from '@campus/shared/src/agentWatch';
import { AgentPerceptionContext, type AgentPerceptionValue } from './AgentPerceptionContext';
import { AgentNoticed } from './AgentNoticed';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Monday morning in Taipei, between two classes. */
const NOW = new Date('2026-12-07T09:55:00+08:00').getTime();
const FORBIDDEN = ['為你推薦', '智慧', 'AI 幫你'];

function insight(id: string, patch: Partial<AgentInsightRecord> = {}): AgentInsightRecord {
  return {
    id,
    kind: 'deadline',
    stage: 1,
    level: 'soon',
    score: 50,
    title: `標題 ${id}`,
    body: `內容 ${id}`,
    reason: `原因 ${id}`,
    signalIds: [],
    href: null,
    ask: null,
    when: null,
    validUntil: NOW + 6 * HOUR,
    standing: false,
    state: 'seen',
    firstAt: NOW - HOUR,
    raisedAt: NOW - HOUR,
    snoozedUntil: null,
    closedAt: null,
    ...patch,
  } as AgentInsightRecord;
}

const brief = (patch: Partial<AgentBrief> = {}): AgentBrief => ({
  greeting: '早安，小安',
  headline: '下一件事是 10:10 的「微積分」，在 理學院 201，還有 15 分鐘。',
  lines: ['今天 3 堂課；10:10 微積分、13:10 英文、15:10 程式設計。', '今天截止 1 項：「線代作業 5」 23:59。'],
  away: '你上次看過之後：新公告 2 項。',
  suggestions: ['接下來有什麼課', '最近要交什麼'],
  ...patch,
});

const coverage: AgentCoverageLine[] = [
  { domain: 'class', label: '課表', status: 'ready', count: 3, checkedAt: NOW, note: '' },
  { domain: 'coursework', label: '作業與測驗', status: 'partial', count: 2, checkedAt: NOW, note: '' },
  { domain: 'announcement', label: '公告', status: 'unavailable', count: 0, checkedAt: null, note: '' },
  { domain: 'order', label: '訂單', status: 'missing', count: 0, checkedAt: null, note: '' },
];

function mind(): AgentMindState {
  let state = createAgentMind('pu', NOW - DAY_MS);
  state = watchInAgentMind(
    state,
    createAgentWatch({ text: '獎學金的公告', terms: ['獎學金'], domains: ['announcement'] }, NOW - HOUR),
    NOW - HOUR,
  ).state;
  state = remindInAgentMind(state, { text: '帶報告', at: NOW + 2 * HOUR, repeat: 'daily' }, NOW - HOUR).state;
  return state;
}
const DAY_MS = 24 * HOUR;

function perception(patch: Partial<AgentPerceptionValue> = {}): AgentPerceptionValue {
  const state = patch.state === undefined ? mind() : patch.state;
  const active = patch.active ?? [];
  return {
    ready: true,
    state,
    now: NOW,
    enabled: true,
    brief: brief(),
    active,
    newCount: active.filter((record) => record.state === 'new').length,
    badgeCount: 0,
    nudge: null,
    coverage,
    canAnswer: vi.fn(() => true),
    grounded: vi.fn(() => true),
    ask: vi.fn(async () => null),
    learn: vi.fn(() => []),
    act: vi.fn(),
    open: vi.fn(),
    markSeen: vi.fn(),
    forget: vi.fn(),
    unwatch: vi.fn(),
    cancelReminders: vi.fn(),
    updateSettings: vi.fn(),
    pause: vi.fn(),
    situation: vi.fn(() => ''),
    refresh: vi.fn(),
    erase: vi.fn(),
    dismissNudge: vi.fn(),
    notificationPermission: 'default',
    requestSystemNotifications: vi.fn(async () => 'default' as const),
    ...patch,
  };
}

function wrap(value: AgentPerceptionValue | null, node: ReactNode) {
  // Links inside the panel must not make jsdom try to navigate.
  return (
    <div onClick={(event) => event.preventDefault()}>
      <AgentPerceptionContext.Provider value={value}>{node}</AgentPerceptionContext.Provider>
    </div>
  );
}

function show(value: AgentPerceptionValue | null, props: { visible?: boolean; onAsk?: (q: string) => void } = {}) {
  const result = render(wrap(value, <AgentNoticed visible={props.visible ?? true} onAsk={props.onAsk} />));
  return {
    ...result,
    update(next: AgentPerceptionValue | null, nextProps: { visible?: boolean } = {}) {
      result.rerender(wrap(next, <AgentNoticed visible={nextProps.visible ?? props.visible ?? true} onAsk={props.onAsk} />));
    },
  };
}

const reply = (patch: Partial<AgentAskReply> = {}): AgentAskReply => ({
  text: '接下來是 10:10 的微積分，在理學院 201。',
  links: [{ label: '查看課表', href: '/timetable' }],
  suggestions: ['我什麼時候有空'],
  basis: '根據這台裝置上的課表',
  saved: [],
  ...patch,
});

/** Let a resolved promise reach React. */
async function settle() {
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  window.localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('AgentNoticed: when there is nothing to show', () => {
  it('renders nothing where the perception provider is not mounted', () => {
    const { container } = show(null);
    expect(container.querySelector('section')).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('renders nothing until the first look has finished', () => {
    expect(show(perception({ ready: false })).container.textContent).toBe('');
  });

  it('renders nothing without a state or a brief', () => {
    expect(show(perception({ state: null })).container.textContent).toBe('');
    expect(show(perception({ brief: null })).container.textContent).toBe('');
  });
});

describe('AgentNoticed: switched off', () => {
  it('says it is off and turns noticing back on with one tap', () => {
    const base = updateAgentMindSettings(mind(), { enabled: false }, NOW);
    const value = perception({ state: base, enabled: false, brief: composeAgentBrief(base, NOW), active: [] });
    show(value);
    expect(screen.getByText('已關閉')).toBeTruthy();
    expect(screen.getByText(/持續留意已關閉/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '打開持續留意' }));
    expect(value.updateSettings).toHaveBeenCalledExactlyOnceWith({ enabled: true });
    // Nothing gathered is offered while off: no list, no chips, no details.
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.queryByText('交代給我的事與資料來源')).toBeNull();
  });
});

describe('AgentNoticed: the brief', () => {
  it('shows the greeting with the headline, what happened while away, and each line as a list item', () => {
    show(perception());
    expect(screen.getByText('早安，小安。下一件事是 10:10 的「微積分」，在 理學院 201，還有 15 分鐘。')).toBeTruthy();
    expect(screen.getByText('你上次看過之後：新公告 2 項。')).toBeTruthy();
    const lines = screen.getByText(/今天 3 堂課/).closest('ul')!;
    expect(within(lines).getAllByRole('listitem').map((li) => li.textContent)).toEqual(brief().lines);
  });

  it('leaves out the away line and the line list when there is nothing for them', () => {
    const { container } = show(perception({ brief: brief({ away: null, lines: [] }) }));
    expect(screen.queryByText(/你上次看過之後/)).toBeNull();
    expect(container.querySelectorAll('ul')).toHaveLength(container.querySelectorAll('details ul').length);
  });

  it('states how many new things there are, or that there are none', () => {
    const { update } = show(perception({ active: [insight('a', { state: 'new' }), insight('b')] }), { visible: false });
    expect(screen.getByText('1 件新的事')).toBeTruthy();
    update(perception({ active: [insight('a'), insight('b')] }));
    expect(screen.getByText('2 件事')).toBeTruthy();
    update(perception({ active: [] }));
    expect(screen.getByText('目前沒有新的事')).toBeTruthy();
  });
});

describe('AgentNoticed: the list of things worth attention', () => {
  const five = ['a', 'b', 'c', 'd', 'e'].map((id) => insight(id));

  it('lists only the top three, with a control that names how many there are in all', () => {
    show(perception({ active: five }));
    const list = screen.getByRole('list', { name: '需要留意的事' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    expect(within(list).queryByText('標題 d')).toBeNull();
    const toggle = screen.getByRole('button', { name: '顯示全部 5 件' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(within(list).getAllByRole('listitem').map((li) => li.querySelector('strong')!.textContent)).toEqual(
      five.map((record) => record.title),
    );
    const back = screen.getByRole('button', { name: '只看最重要的' });
    expect(back.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(back);
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
  });

  it('offers no "show all" control when three or fewer are active', () => {
    show(perception({ active: five.slice(0, 3) }));
    expect(screen.queryByRole('button', { name: /顯示全部/ })).toBeNull();
  });

  it('wires each action of an item to that item only', () => {
    const records = [
      insight('ins_due', { title: '線代作業 5 今天截止', href: '/coursework/42', ask: '最近要交什麼' }),
      insight('ins_fyi', { title: '圖書館延長開放' }),
    ];
    const value = perception({ active: records });
    show(value);

    const link = screen.getByRole('link', { name: '開啟：線代作業 5 今天截止' });
    expect(link.getAttribute('href')).toBe('/coursework/42');
    fireEvent.click(link);
    expect(value.open).toHaveBeenCalledExactlyOnceWith('ins_due');

    fireEvent.click(screen.getByRole('button', { name: '知道了：圖書館延長開放' }));
    expect(value.act).toHaveBeenLastCalledWith({ type: 'dismiss', id: 'ins_fyi' });
    fireEvent.click(screen.getByRole('button', { name: '一小時後再說：線代作業 5 今天截止' }));
    expect(value.act).toHaveBeenLastCalledWith({ type: 'snooze', id: 'ins_due', until: NOW + HOUR });
    fireEvent.click(screen.getByRole('button', { name: '不再提醒這件事：線代作業 5 今天截止' }));
    expect(value.act).toHaveBeenLastCalledWith({ type: 'mute', id: 'ins_due' });
    expect(value.act).toHaveBeenCalledTimes(3);

    // An item without a link offers none, and an item without a question offers none.
    const second = screen.getByText('圖書館延長開放').closest('li')!;
    expect(within(second).queryByRole('link')).toBeNull();
    expect(within(second).getAllByRole('button')).toHaveLength(3);
  });

  it("asks the item's own question on the device", async () => {
    const value = perception({
      active: [insight('ins_due', { ask: '最近要交什麼' })],
      ask: vi.fn(async () => reply({ text: '今天要交線代作業 5。', links: [], suggestions: [] })),
    });
    show(value);
    const item = screen.getByRole('list', { name: '需要留意的事' });
    fireEvent.click(within(item).getByRole('button', { name: '最近要交什麼' }));
    await settle();
    expect(value.ask).toHaveBeenCalledExactlyOnceWith('最近要交什麼');
    expect(screen.getByText('今天要交線代作業 5。')).toBeTruthy();
  });
});

describe('AgentNoticed: suggestion chips are answered inline', () => {
  it('shows the answer with its links, basis and follow-ups, and a follow-up asks again', async () => {
    const ask = vi
      .fn<(question: string) => Promise<AgentAskReply | null>>()
      .mockResolvedValueOnce(reply())
      .mockResolvedValueOnce(reply({ text: '12:00–13:10 有空。', links: [], suggestions: [] }));
    const onAsk = vi.fn();
    const value = perception({ ask });
    show(value, { onAsk });
    const chips = screen.getByRole('group', { name: '可以直接問' });
    fireEvent.click(within(chips).getByRole('button', { name: '接下來有什麼課' }));
    await settle();
    expect(screen.getByText('接下來是 10:10 的微積分，在理學院 201。')).toBeTruthy();
    expect(screen.getByRole('link', { name: '查看課表' }).getAttribute('href')).toBe('/timetable');
    expect(screen.getByText('根據這台裝置上的課表')).toBeTruthy();
    const followUps = screen.getByRole('group', { name: '接著可以問' });
    fireEvent.click(within(followUps).getByRole('button', { name: '我什麼時候有空' }));
    await settle();
    expect(ask).toHaveBeenLastCalledWith('我什麼時候有空');
    expect(screen.getByText('12:00–13:10 有空。')).toBeTruthy();
    expect(screen.queryByText('接下來是 10:10 的微積分，在理學院 201。')).toBeNull();
    expect(onAsk).not.toHaveBeenCalled();
  });

  it('keeps every question button disabled while one answer is pending, then frees them', async () => {
    let resolve!: (value: AgentAskReply | null) => void;
    const value = perception({ ask: vi.fn(() => new Promise<AgentAskReply | null>((done) => (resolve = done))) });
    show(value);
    const chips = screen.getByRole('group', { name: '可以直接問' });
    fireEvent.click(within(chips).getByRole('button', { name: '接下來有什麼課' }));
    for (const button of within(chips).getAllByRole('button')) expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(chips).getByRole('button', { name: '最近要交什麼' }));
    expect(value.ask).toHaveBeenCalledTimes(1);
    await act(async () => resolve(reply()));
    for (const button of within(chips).getAllByRole('button')) expect((button as HTMLButtonElement).disabled).toBe(false);
  });

  it('hands a sentence the device cannot parse to the conversation without asking the device', () => {
    const onAsk = vi.fn();
    const value = perception({ canAnswer: vi.fn(() => false) });
    show(value, { onAsk });
    fireEvent.click(screen.getByRole('button', { name: '最近要交什麼' }));
    expect(onAsk).toHaveBeenCalledExactlyOnceWith('最近要交什麼');
    expect(value.ask).not.toHaveBeenCalled();
  });

  it('falls back to the conversation when the device has no answer after all', async () => {
    const onAsk = vi.fn();
    const value = perception({ ask: vi.fn(async () => null) });
    show(value, { onAsk });
    fireEvent.click(screen.getByRole('button', { name: '接下來有什麼課' }));
    await settle();
    expect(onAsk).toHaveBeenCalledExactlyOnceWith('接下來有什麼課');
  });

  it('falls back to the conversation, and frees the buttons, when the device answer fails', async () => {
    const onAsk = vi.fn();
    const value = perception({ ask: vi.fn(async () => Promise.reject(new Error('quota exceeded'))) });
    show(value, { onAsk });
    fireEvent.click(screen.getByRole('button', { name: '接下來有什麼課' }));
    await settle();
    expect(onAsk).toHaveBeenCalledExactlyOnceWith('接下來有什麼課');
    expect((screen.getByRole('button', { name: '最近要交什麼' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('works without an onAsk prop when the device cannot answer', async () => {
    show(perception({ ask: vi.fn(async () => null) }));
    fireEvent.click(screen.getByRole('button', { name: '接下來有什麼課' }));
    await settle();
    expect(screen.getByRole('region', { name: 'nuni 注意到' })).toBeTruthy();
  });

  it('「不要記這個」 forgets exactly what that answer saved, and removes the answer', async () => {
    const saved = [
      { id: 'mem_name', kind: 'preference', text: '稱呼：小安', topic: 'name', source: 'told', createdAt: NOW, updatedAt: NOW },
      { id: 'mem_morning', kind: 'preference', text: '喜歡早上讀書', topic: 'study_time', source: 'told', createdAt: NOW, updatedAt: NOW },
    ] as AgentAskReply['saved'];
    const value = perception({ ask: vi.fn(async () => reply({ text: '好，我記住了。', saved })) });
    show(value);
    fireEvent.click(screen.getByRole('button', { name: '接下來有什麼課' }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /^不要記這個/ }));
    expect(value.forget).toHaveBeenCalledExactlyOnceWith(['mem_name', 'mem_morning']);
    expect(screen.queryByText('好，我記住了。')).toBeNull();
  });

  it('offers no undo for an answer that saved nothing', async () => {
    show(perception({ ask: vi.fn(async () => reply()) }));
    fireEvent.click(screen.getByRole('button', { name: '接下來有什麼課' }));
    await settle();
    expect(screen.queryByRole('button', { name: /不要記這個/ })).toBeNull();
  });
});

describe('AgentNoticed: what the user asked it to do, and what it can see', () => {
  it('lists watches and reminders, each with a control that names it', () => {
    const value = perception();
    show(value);
    expect(screen.getByText('1 個留意・1 個提醒・記得 0 件事')).toBeTruthy();
    const [watchList, reminderList] = screen
      .getAllByRole('list')
      .filter((list) => list.closest('details'));
    expect(within(watchList).getByText('獎學金的公告')).toBeTruthy();
    expect(within(watchList).getByText('公告裡提到「獎學金」的新項目')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '不再留意：獎學金的公告' }));
    expect(value.unwatch).toHaveBeenCalledExactlyOnceWith([value.state!.watches[0].id]);

    expect(within(reminderList).getByText('帶報告')).toBeTruthy();
    expect(within(reminderList).getByText(/今天 11:55・每天重複/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '取消提醒：帶報告' }));
    expect(value.cancelReminders).toHaveBeenCalledExactlyOnceWith([value.state!.reminders[0].id]);
  });

  it('explains how to give it something to do when it has nothing', () => {
    show(perception({ state: createAgentMind('pu', NOW) }));
    expect(screen.getByText(/還沒有交代的事/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /不再留意/ })).toBeNull();
  });

  it('names what it can see, what is partial, and why the rest is out of sight', () => {
    show(perception());
    expect(screen.getByText(/這台裝置上的課表、作業與測驗（部分）。/)).toBeTruthy();
    expect(screen.getByText(/還看不到：公告（暫時讀不到）、訂單（尚未連結）。/)).toBeTruthy();
    expect(screen.getByText('只在這個瀏覽器開著時留意，內容只存在這台裝置。')).toBeTruthy();
  });

  it('says plainly when it has read nothing yet', () => {
    show(perception({ coverage: [] }));
    expect(screen.getByText('目前還沒有讀到任何資料。')).toBeTruthy();
  });

  it('pauses for an hour or until tomorrow 08:00 Taipei, refreshes, and links to the settings', () => {
    const value = perception();
    show(value);
    fireEvent.click(screen.getByRole('button', { name: '暫停一小時' }));
    expect(value.pause).toHaveBeenLastCalledWith(NOW + HOUR);
    fireEvent.click(screen.getByRole('button', { name: '暫停到明天早上' }));
    expect(value.pause).toHaveBeenLastCalledWith(new Date('2026-12-08T08:00:00+08:00').getTime());
    fireEvent.click(screen.getByRole('button', { name: '重新看一次' }));
    expect(value.refresh).toHaveBeenCalledOnce();
    expect(screen.getByRole('link', { name: '留意與通知設定' }).getAttribute('href')).toBe('/settings?section=assistant');
  });

  it('after midnight, "until tomorrow morning" means the coming 08:00, not the one a day later', () => {
    const late = new Date('2026-12-08T00:40:00+08:00').getTime();
    vi.setSystemTime(late);
    const value = perception({ now: late });
    show(value);
    fireEvent.click(screen.getByRole('button', { name: '暫停到明天早上' }));
    expect(value.pause).toHaveBeenLastCalledWith(new Date('2026-12-08T08:00:00+08:00').getTime());
  });

  it('while paused, says until when and offers to resume instead of pausing again', () => {
    const paused = pauseAgentMind(mind(), NOW + 2 * HOUR, NOW);
    const value = perception({ state: paused });
    show(value);
    expect(screen.getByText('暫停到 今天 11:55')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '暫停一小時' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '恢復主動提醒' }));
    expect(value.pause).toHaveBeenCalledExactlyOnceWith(null);
  });

  it('treats a pause that has already ended as not paused', () => {
    show(perception({ state: pauseAgentMind(mind(), NOW - MINUTE, NOW - HOUR) }));
    expect(screen.queryByRole('button', { name: '恢復主動提醒' })).toBeNull();
    expect(screen.getByRole('button', { name: '暫停一小時' })).toBeTruthy();
  });
});

describe('AgentNoticed: marking things seen', () => {
  const fresh = [insight('n1', { state: 'new' }), insight('n2', { state: 'new' }), insight('old')];

  it('marks the new items seen about 1.2 s after the section becomes visible, and only those', () => {
    const value = perception({ active: fresh });
    show(value);
    act(() => vi.advanceTimersByTime(1100));
    expect(value.markSeen).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(200));
    expect(value.markSeen).toHaveBeenCalledExactlyOnceWith(['n1', 'n2']);
  });

  it('marks nothing while the panel is closed, and starts counting only once it opens', () => {
    const value = perception({ active: fresh });
    const { update } = show(value, { visible: false });
    act(() => vi.advanceTimersByTime(10_000));
    expect(value.markSeen).not.toHaveBeenCalled();
    update(value, { visible: true });
    act(() => vi.advanceTimersByTime(1199));
    expect(value.markSeen).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(value.markSeen).toHaveBeenCalledExactlyOnceWith(['n1', 'n2']);
  });

  it('does not mark anything when the panel closes before the delay is over', () => {
    const value = perception({ active: fresh });
    const { update } = show(value);
    act(() => vi.advanceTimersByTime(800));
    update(value, { visible: false });
    act(() => vi.advanceTimersByTime(5000));
    expect(value.markSeen).not.toHaveBeenCalled();
  });

  it('does not call markSeen when nothing is new', () => {
    const value = perception({ active: [insight('old')] });
    show(value);
    act(() => vi.advanceTimersByTime(5000));
    expect(value.markSeen).not.toHaveBeenCalled();
  });

  it('keeps the 「新」 mark for the rest of this viewing, and drops it once the panel was closed', () => {
    const value = perception({ active: fresh });
    const { update } = show(value);
    const marks = () => screen.queryAllByText('新').map((mark) => mark.closest('li')!.querySelector('strong')!.textContent);
    expect(marks()).toEqual(['標題 n1', '標題 n2']);
    act(() => vi.advanceTimersByTime(1200));
    // The engine reports them seen now; this viewing still shows which ones were new.
    const seen = perception({ ...value, active: fresh.map((record) => ({ ...record, state: 'seen' as const })) });
    update(seen);
    expect(marks()).toEqual(['標題 n1', '標題 n2']);
    update(seen, { visible: false });
    update(seen, { visible: true });
    expect(marks()).toEqual([]);
  });

  it('neither moves focus nor announces anything on its own', () => {
    const value = perception({ active: fresh });
    const { container, update } = show(value);
    act(() => vi.advanceTimersByTime(1200));
    update(perception({ ...value, active: [...fresh, insight('n3', { state: 'new' })] }));
    act(() => vi.advanceTimersByTime(1200));
    expect(document.activeElement).toBe(document.body);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    const live = container.querySelectorAll('[aria-live]');
    expect(live).toHaveLength(1);
    expect(live[0].getAttribute('aria-live')).toBe('polite');
    expect(live[0].textContent).toBe('');
  });
});

describe('AgentNoticed: accessibility and wording', () => {
  const records = [
    insight('a', { title: '微積分 10:10 在理學院 201', href: '/timetable', ask: '接下來有什麼課' }),
    insight('b', { title: '線代作業 5 今天截止', href: '/coursework/5' }),
    insight('c', { title: '新公告：獎學金申請' }),
    insight('d'),
  ];

  it('is one region labelled by its single heading', () => {
    show(perception({ active: records }));
    const region = screen.getByRole('region', { name: 'nuni 注意到' });
    expect(within(region).getAllByRole('heading', { level: 3 })).toHaveLength(1);
    expect(screen.getAllByRole('region')).toHaveLength(1);
  });

  it('gives every control a distinct name that says what it acts on, and uses no positive tabindex', async () => {
    const value = perception({
      active: records,
      ask: vi.fn(async () =>
        reply({
          saved: [{ id: 'm', kind: 'preference', text: '喜歡早上讀書', topic: 't', source: 'told', createdAt: NOW, updatedAt: NOW }],
        }),
      ),
    });
    const { container } = show(value);
    fireEvent.click(screen.getByRole('button', { name: '最近要交什麼' }));
    await settle();
    const controls = [...screen.getAllByRole('button'), ...screen.getAllByRole('link')];
    for (const control of controls) {
      const name = control.getAttribute('aria-label') ?? control.textContent ?? '';
      expect(name.trim()).not.toBe('');
    }
    // Repeated per-item actions must be told apart by a screen reader.
    for (const verb of ['知道了', '一小時後再說', '不再提醒這件事']) {
      const names = screen.getAllByRole('button', { name: new RegExp(`^${verb}`) }).map((b) => b.getAttribute('aria-label'));
      expect(new Set(names).size).toBe(names.length);
    }
    expect(screen.getByRole('button', { name: '不要記這個：喜歡早上讀書' })).toBeTruthy();
    for (const element of container.querySelectorAll('[tabindex]')) {
      expect(Number(element.getAttribute('tabindex'))).toBeLessThanOrEqual(0);
    }
  });

  it('uses none of the forbidden phrases, on or off', async () => {
    const on = show(perception({ active: records, ask: vi.fn(async () => reply()) }));
    fireEvent.click(screen.getByRole('button', { name: '最近要交什麼' }));
    await settle();
    const labels = (root: HTMLElement) =>
      [root.textContent ?? '', ...[...root.querySelectorAll('[aria-label]')].map((el) => el.getAttribute('aria-label'))].join('\n');
    const text = labels(on.container);
    on.unmount();
    const base = updateAgentMindSettings(mind(), { enabled: false }, NOW);
    const off = show(perception({ state: base, enabled: false, brief: composeAgentBrief(base, NOW) }));
    for (const word of FORBIDDEN) {
      expect(text).not.toContain(word);
      expect(labels(off.container)).not.toContain(word);
    }
  });
});

describe('AgentNoticed.module.css follows the design rules', () => {
  const css = readFileSync(resolve(__dirname, 'AgentNoticed.module.css'), 'utf8');
  const globals = readFileSync(resolve(__dirname, '../../app/globals.css'), 'utf8');

  it('has no gradients, animations or "transition: all"', () => {
    expect(css).not.toMatch(/gradient\(/);
    expect(css).not.toMatch(/animation|@keyframes/);
    expect(css).not.toMatch(/transition\s*:\s*all/);
  });

  it('uses only colour and size tokens that exist, or carry a fallback', () => {
    const used = [...css.matchAll(/var\((--[\w-]+)\s*(,)?/g)];
    expect(used.length).toBeGreaterThan(0);
    for (const [, token, fallback] of used) {
      if (fallback) continue;
      expect(globals, token).toMatch(new RegExp(`${token}\\s*:`));
    }
    // Raw colours would bypass the light and dark themes.
    expect(css.replace(/var\([^)]*\)/g, '')).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
  });

  it('keeps tap targets at 44px and draws focus with the focus-ring token', () => {
    expect(css).toMatch(/\.actions button,[\s\S]*?min-height:\s*44px/);
    expect(css).toMatch(/\.chips button,\s*\.primary\s*\{[\s\S]*?min-height:\s*44px/);
    expect(css).toMatch(/\.more summary\s*\{[\s\S]*?min-height:\s*44px/);
    expect(css).toMatch(/:focus-visible[\s\S]*?outline:[^;]*var\(--focus-ring/);
  });
});
