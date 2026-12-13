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
import { devicePerception, noticedMind } from './perception.testSupport';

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
  headline: '下一件事是 10:10 的「微積分」，在理學院 201，還有 15 分鐘。',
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
    heard: vi.fn(),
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

function show(
  value: AgentPerceptionValue | null,
  props: { visible?: boolean; onAsk?: (q: string) => boolean | void; withField?: boolean } = {},
) {
  const node = (visible: boolean) => <AgentNoticed visible={visible} onAsk={props.onAsk} withField={props.withField} />;
  const result = render(wrap(value, node(props.visible ?? true)));
  return {
    ...result,
    update(next: AgentPerceptionValue | null, nextProps: { visible?: boolean } = {}) {
      result.rerender(wrap(next, node(nextProps.visible ?? props.visible ?? true)));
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
  it('shows the headline only when no item says it, without a greeting, then what happened while away and each line', () => {
    const { update } = show(perception());
    expect(screen.queryByText(/早安，小安/)).toBeNull();
    expect(screen.getByText('下一件事是 10:10 的「微積分」，在理學院 201，還有 15 分鐘。')).toBeTruthy();
    update(perception({ active: [insight('a')] }));
    expect(screen.queryByText(/下一件事是 10:10/)).toBeNull();
    update(perception());
    expect(screen.getByText('你上次看過之後：新公告 2 項。')).toBeTruthy();
    const lines = screen.getByText(/今天 3 堂課/).closest('ul')!;
    expect(within(lines).getAllByRole('listitem').map((li) => li.textContent)).toEqual(brief().lines);
  });

  it('leaves out the away line and the line list when there is nothing for them', () => {
    const { container } = show(perception({ brief: brief({ away: null, lines: [] }) }));
    expect(screen.queryByText(/你上次看過之後/)).toBeNull();
    expect(container.querySelectorAll('ul')).toHaveLength(container.querySelectorAll('details ul').length);
  });

  it('shows no item count beside the heading', () => {
    const { update } = show(perception({ active: [insight('a', { state: 'new' }), insight('b')] }), { visible: false });
    for (const count of ['1 件新的事', '2 件事', '目前沒有新的事']) expect(screen.queryByText(count)).toBeNull();
    update(perception({ active: [] }));
    expect(screen.queryByText('目前沒有新的事')).toBeNull();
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

describe('AgentNoticed: finding time goes to a conversation first, and to the device when there is none', () => {
  const PLAN = '幫我安排時間完成「期末報告」';
  const planned = () =>
    perception({
      active: [insight('ins_due', { title: '期末報告明天截止', ask: PLAN })],
      ask: vi.fn(async () => reply({ text: '截止前的空檔（08:00–22:00）：', links: [], suggestions: [] })),
    });
  const tap = (name: string) =>
    fireEvent.click(within(screen.getByRole('list', { name: '需要留意的事' })).getByRole('button', { name }));

  it('hands the sentence to the conversation, which can also put the block on the calendar', async () => {
    const onAsk = vi.fn();
    const value = planned();
    show(value, { onAsk });
    tap(PLAN);
    await settle();
    expect(onAsk).toHaveBeenCalledExactlyOnceWith(PLAN);
    expect(value.ask).not.toHaveBeenCalled();
    expect(screen.queryByText(/這句話我在這台裝置上還處理不了/)).toBeNull();
  });

  it('answers on the device for a guest, whose panel has no conversation', async () => {
    const onAsk = vi.fn();
    const value = planned();
    show(value, { onAsk, withField: true });
    tap(PLAN);
    await settle();
    expect(value.ask).toHaveBeenCalledExactlyOnceWith(PLAN);
    expect(onAsk).not.toHaveBeenCalled();
    expect(screen.getByText('截止前的空檔（08:00–22:00）：')).toBeTruthy();
  });

  it('answers on the device when the conversation does not take the sentence', async () => {
    const onAsk = vi.fn(() => false);
    const value = planned();
    show(value, { onAsk });
    tap(PLAN);
    await settle();
    expect(onAsk).toHaveBeenCalledExactlyOnceWith(PLAN);
    expect(value.ask).toHaveBeenCalledExactlyOnceWith(PLAN);
    expect(screen.getByText('截止前的空檔（08:00–22:00）：')).toBeTruthy();
    expect(screen.queryByText(/這句話我在這台裝置上還處理不了/)).toBeNull();
  });

  it('answers on the device when no conversation was given at all', async () => {
    const value = planned();
    show(value);
    tap(PLAN);
    await settle();
    expect(value.ask).toHaveBeenCalledExactlyOnceWith(PLAN);
  });

  it('applies to the other ways of asking for time, and to nothing else', async () => {
    const onAsk = vi.fn();
    const value = perception({
      active: [
        insight('a', { title: '接下來 48 小時有 3 項要交', ask: '幫我排這幾項作業的先後順序' }),
        insight('b', { title: '這週要推進「多益」嗎？', ask: '幫我在這週找時間：考過多益 800' }),
        insight('c', { title: '線代作業 5 今天截止', ask: '最近要交什麼' }),
      ],
      ask: vi.fn(async () => reply({ text: '今天要交線代作業 5。', links: [], suggestions: [] })),
    });
    show(value, { onAsk });
    tap('幫我排這幾項作業的先後順序');
    tap('幫我在這週找時間：考過多益 800');
    expect(onAsk.mock.calls.map(([question]) => question)).toEqual(['幫我排這幾項作業的先後順序', '幫我在這週找時間：考過多益 800']);
    // A question about what is due is the device's own to answer, conversation or not.
    tap('最近要交什麼');
    await settle();
    expect(value.ask).toHaveBeenCalledExactlyOnceWith('最近要交什麼');
    expect(onAsk).toHaveBeenCalledTimes(2);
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

describe('AgentNoticed: saying something to it where there is no conversation field', () => {
  const FIELD = '交代或詢問 nuni';
  const field = () => screen.getByRole('textbox', { name: FIELD }) as HTMLInputElement;
  const send = () => screen.getByRole('button', { name: '送出' }) as HTMLButtonElement;
  const say = (text: string) => {
    fireEvent.change(field(), { target: { value: text } });
    fireEvent.submit(field().closest('form')!);
  };

  it('has no text field of its own by default: the conversation below is where people type', () => {
    show(perception());
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: '送出' })).toBeNull();
  });

  it('offers one labelled field with an example, and a send button that waits for something to send', () => {
    show(perception(), { withField: true });
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    expect(field().getAttribute('placeholder')).toContain('提醒我');
    expect(field().maxLength).toBe(200);
    expect(send().disabled).toBe(true);
    fireEvent.change(field(), { target: { value: '   ' } });
    expect(send().disabled).toBe(true);
    fireEvent.change(field(), { target: { value: '你注意到什麼' } });
    expect(send().disabled).toBe(false);
  });

  it('answers a sentence the device understands right there, and empties the field', async () => {
    const ask = vi.fn(async () => reply({ text: '好，明天 08:00 提醒你「帶報告」。', links: [], suggestions: [] }));
    const onAsk = vi.fn();
    show(perception({ ask }), { onAsk, withField: true });
    say('  明天早上八點提醒我帶報告  ');
    await settle();
    expect(ask).toHaveBeenCalledExactlyOnceWith('明天早上八點提醒我帶報告');
    expect(screen.getByText('好，明天 08:00 提醒你「帶報告」。')).toBeTruthy();
    expect(field().value).toBe('');
    expect(onAsk).not.toHaveBeenCalled();
  });

  it('hands any other sentence to the conversation, and empties the field', () => {
    const onAsk = vi.fn();
    const value = perception({ canAnswer: vi.fn(() => false) });
    show(value, { onAsk, withField: true });
    say('學生證掉了怎麼辦');
    expect(onAsk).toHaveBeenCalledExactlyOnceWith('學生證掉了怎麼辦');
    expect(value.ask).not.toHaveBeenCalled();
    expect(field().value).toBe('');
  });

  it('tells the device every sentence before anything takes it, so a question it left open can be closed', async () => {
    const order: string[] = [];
    const onAsk = vi.fn((sentence: string) => void order.push(`conversation:${sentence}`));
    const canAnswer = vi.fn((sentence: string) => sentence !== '學生證掉了怎麼辦');
    const value = perception({
      canAnswer,
      heard: vi.fn((sentence: string) => void order.push(`heard:${sentence}`)),
      ask: vi.fn(async (sentence: string) => {
        order.push(`ask:${sentence}`);
        return reply({ suggestions: ['我什麼時候有空'] });
      }),
    });
    show(value, { onAsk, withField: true });
    say('你注意到什麼');
    await settle();
    say('學生證掉了怎麼辦');
    // A follow-up that is tapped is a sentence as well.
    fireEvent.click(screen.getByRole('button', { name: '我什麼時候有空' }));
    await settle();
    expect(order).toEqual([
      'heard:你注意到什麼',
      'ask:你注意到什麼',
      'heard:學生證掉了怎麼辦',
      'conversation:學生證掉了怎麼辦',
      'heard:我什麼時候有空',
      'ask:我什麼時候有空',
    ]);
  });

  it('takes a time typed by itself as the answer to what the device just asked', async () => {
    const device = devicePerception(noticedMind({}, NOW));
    const onAsk = vi.fn();
    show(device.value, { onAsk, withField: true });
    say('提醒我交作業');
    await settle();
    expect(screen.getByText('好，「交作業」要什麼時候提醒你？')).toBeTruthy();
    say('明天九點');
    await settle();
    expect(screen.getByText('好，明天 09:00 提醒你「交作業」。')).toBeTruthy();
    expect(device.current().reminders.map((reminder) => reminder.text)).toEqual(['交作業']);
    expect(device.current().asked).toBeUndefined();
    expect(onAsk).not.toHaveBeenCalled();
  });

  it('gives a time typed after something else to the conversation, not to the question that was open', async () => {
    const device = devicePerception(noticedMind({}, NOW));
    const onAsk = vi.fn();
    show(device.value, { onAsk, withField: true });
    say('提醒我交作業');
    await settle();
    say('學生證掉了怎麼辦');
    expect(device.current().asked).toBeUndefined();
    say('明天九點');
    await settle();
    expect(onAsk.mock.calls.map((call) => call[0])).toEqual(['學生證掉了怎麼辦', '明天九點']);
    expect(device.current().reminders).toEqual([]);
  });

  it('ignores an empty or blank sentence', () => {
    const onAsk = vi.fn();
    const value = perception();
    show(value, { onAsk, withField: true });
    say('');
    say('   ');
    expect(value.ask).not.toHaveBeenCalled();
    expect(onAsk).not.toHaveBeenCalled();
  });

  it('does not send a second sentence while the first is being answered, and keeps what was typed meanwhile', async () => {
    let resolve!: (value: AgentAskReply | null) => void;
    const value = perception({ ask: vi.fn(() => new Promise<AgentAskReply | null>((done) => (resolve = done))) });
    show(value, { withField: true });
    say('你注意到什麼');
    expect(send().disabled).toBe(true);
    say('今天有什麼事');
    expect(value.ask).toHaveBeenCalledTimes(1);
    expect(field().value).toBe('今天有什麼事');
    await act(async () => resolve(reply()));
    expect(send().disabled).toBe(false);
  });

  it('with no conversation to hand a sentence to, says so and keeps the sentence in the field', () => {
    const value = perception({ canAnswer: vi.fn(() => false) });
    show(value, { withField: true });
    say('學生證掉了怎麼辦');
    expect(field().value).toBe('學生證掉了怎麼辦');
    expect(screen.getByText(/這句話我在這台裝置上還處理不了/)).toBeTruthy();
  });

  it('keeps the sentence and says so when the conversation does not take it', () => {
    // No campus chosen yet, say: the workspace refuses the question.
    const onAsk = vi.fn(() => false);
    show(perception({ canAnswer: vi.fn(() => false) }), { onAsk, withField: true });
    say('學生證掉了怎麼辦');
    expect(onAsk).toHaveBeenCalledExactlyOnceWith('學生證掉了怎麼辦');
    expect(field().value).toBe('學生證掉了怎麼辦');
    expect(screen.getByText(/這句話我在這台裝置上還處理不了/)).toBeTruthy();
  });

  it('keeps the sentence when the device could not answer after all and nothing else takes it', async () => {
    const onAsk = vi.fn(() => false);
    show(perception({ ask: vi.fn(async () => null) }), { onAsk, withField: true });
    say('你注意到什麼');
    await settle();
    expect(onAsk).toHaveBeenCalledExactlyOnceWith('你注意到什麼');
    expect(field().value).toBe('你注意到什麼');
    expect(screen.getByText(/這句話我在這台裝置上還處理不了/)).toBeTruthy();
  });

  it('keeps the sentence in the field until it has been answered', async () => {
    let resolve!: (value: AgentAskReply | null) => void;
    const value = perception({ ask: vi.fn(() => new Promise<AgentAskReply | null>((done) => (resolve = done))) });
    show(value, { withField: true });
    say('你注意到什麼');
    expect(field().value).toBe('你注意到什麼');
    await act(async () => resolve(reply()));
    expect(field().value).toBe('');
  });

  it('clears the note about an unhandled sentence once another one is answered', async () => {
    const canAnswer = vi.fn((text: string) => text === '你注意到什麼');
    show(perception({ canAnswer, ask: vi.fn(async () => reply()) }), { withField: true });
    say('學生證掉了怎麼辦');
    expect(screen.getByText(/這句話我在這台裝置上還處理不了/)).toBeTruthy();
    say('你注意到什麼');
    await settle();
    expect(screen.queryByText(/這句話我在這台裝置上還處理不了/)).toBeNull();
  });

  it('a suggested question nothing can take says so instead of doing nothing', () => {
    const onAsk = vi.fn(() => false);
    show(perception({ canAnswer: vi.fn(() => false) }), { onAsk });
    fireEvent.click(within(screen.getByRole('group', { name: '可以直接問' })).getAllByRole('button')[0]);
    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/這句話我在這台裝置上還處理不了/)).toBeTruthy();
  });

  it('is not offered while noticing is switched off', () => {
    const state = updateAgentMindSettings(mind(), { enabled: false }, NOW);
    show(perception({ state, enabled: false }), { withField: true });
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('drops what was typed when the account changes', () => {
    const view = show(perception(), { withField: true });
    fireEvent.change(field(), { target: { value: '記住我不吃牛肉' } });
    view.update(perception({ ready: false }));
    view.update(perception());
    expect(field().value).toBe('');
  });
});

describe('AgentNoticed: what the user asked it to do, and what it can see', () => {
  it('lists watches and reminders, each with a control that names it', () => {
    const value = perception();
    show(value);
    expect(screen.queryByText(/個留意・/)).toBeNull();
    const [watchList, reminderList] = screen
      .getAllByRole('list')
      .filter((list) => list.closest('details'));
    expect(within(watchList).getByText('獎學金的公告')).toBeTruthy();
    expect(within(watchList).getByText('公告裡提到「獎學金」的新項目')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '不再留意：獎學金的公告' }));
    expect(value.unwatch).toHaveBeenCalledExactlyOnceWith([value.state!.watches[0].id]);

    expect(within(reminderList).getByText('帶報告')).toBeTruthy();
    expect(within(reminderList).getByText(/今天 11:55・每天重複/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '取消提醒：帶報告，每天，下次今天 11:55' }));
    expect(value.cancelReminders).toHaveBeenCalledExactlyOnceWith([value.state!.reminders[0].id]);
  });

  it('words a reminder put off past midnight for the day it is read on', () => {
    // Said on Monday evening and put off for an hour late that night: by Tuesday "明天的考試" is that day's exam.
    const later = new Date('2026-12-08T00:05:00+08:00').getTime();
    const state: AgentMindState = {
      ...mind(),
      reminders: [
        { id: 'rem_00000000000000a1', text: '準備明天的考試', at: later + 25 * MINUTE, repeat: null, createdAt: later - 3 * HOUR, doneAt: null },
        { id: 'rem_00000000000000a2', text: '明天要早起', at: later + 22 * HOUR, repeat: 'daily', createdAt: later - 3 * HOUR, doneAt: null },
      ],
    };
    const value = perception({ state, now: later });
    show(value);
    expect(screen.getByText('準備12/8的考試')).toBeTruthy();
    expect(screen.queryByText('準備明天的考試')).toBeNull();
    // One that repeats is worded for every day it comes on, and keeps its words.
    expect(screen.getByText('明天要早起')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '取消提醒：準備12/8的考試，今天 00:30' }));
    expect(value.cancelReminders).toHaveBeenCalledExactlyOnceWith(['rem_00000000000000a1']);
  });

  it('names the control of each reminder with its time, so two that read the same are told apart', () => {
    // Both set on Monday evening, one with the date and one with 明天: by Tuesday morning they read the same.
    const set = new Date('2026-12-07T21:30:00+08:00').getTime();
    const morning = new Date('2026-12-08T06:00:00+08:00').getTime();
    const state: AgentMindState = {
      ...mind(),
      reminders: [
        { id: 'rem_00000000000000b1', text: '準備12/8的考試', at: set + 10 * HOUR, repeat: null, createdAt: set, doneAt: null },
        { id: 'rem_00000000000000b2', text: '準備明天的考試', at: set + 11 * HOUR, repeat: null, createdAt: set, doneAt: null },
      ],
    };
    const value = perception({ state, now: morning });
    show(value);
    expect(screen.getAllByText('準備12/8的考試')).toHaveLength(2);
    expect(screen.getByRole('button', { name: '取消提醒：準備12/8的考試，今天 07:30' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '取消提醒：準備12/8的考試，今天 08:30' }));
    expect(value.cancelReminders).toHaveBeenCalledExactlyOnceWith(['rem_00000000000000b2']);
  });

  it('names the control of a reminder that repeats with its repeat, so it is told apart from one that comes once', () => {
    // The same task at the same time, once and every day: the time alone would name both controls alike.
    const at = new Date('2026-12-07T18:00:00+08:00').getTime();
    const state: AgentMindState = {
      ...mind(),
      reminders: [
        { id: 'rem_00000000000000c1', text: '吃藥', at, repeat: null, createdAt: NOW - HOUR, doneAt: null },
        { id: 'rem_00000000000000c2', text: '吃藥', at, repeat: 'daily', createdAt: NOW - HOUR, doneAt: null },
      ],
    };
    const value = perception({ state });
    show(value);
    expect(screen.getAllByText('吃藥')).toHaveLength(2);
    expect(screen.getByRole('button', { name: '取消提醒：吃藥，今天 18:00' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '取消提醒：吃藥，每天，下次今天 18:00' }));
    expect(value.cancelReminders).toHaveBeenCalledExactlyOnceWith(['rem_00000000000000c2']);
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
    expect(screen.getByText('只在這個瀏覽器開著時留意，內容只保存在這個瀏覽器本機。')).toBeTruthy();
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
    expect(css).toMatch(/\.sayRow input\s*\{[\s\S]*?min-height:\s*44px/);
    expect(css).toMatch(/\.sayRow input:focus-visible/);
    expect(css).toMatch(/:focus-visible[\s\S]*?outline:[^;]*var\(--focus-ring/);
  });
});

describe('attack: identity changes, focus, and what counts as seen', () => {
  const three = [insight('a', { href: '/a' }), insight('b'), insight('c')];
  const mem = [
    { id: 'mem_name', kind: 'preference', text: '稱呼：小安', topic: 'name', source: 'told', createdAt: NOW, updatedAt: NOW },
  ] as AgentAskReply['saved'];
  const signedOut = (value: AgentPerceptionValue) => perception({ ...value, ready: false, state: null, brief: null, active: [] });

  it("an answer shown to one account is gone after signing out and in as someone else", async () => {
    const alice = perception({ ask: vi.fn(async () => reply({ text: '我記得：稱呼小安。', saved: mem })) });
    const view = show(alice);
    fireEvent.click(screen.getByRole('button', { name: '接下來有什麼課' }));
    await settle();
    expect(screen.getByText('我記得：稱呼小安。')).toBeTruthy();
    view.update(signedOut(alice));
    view.update(perception());
    expect(screen.queryByText('我記得：稱呼小安。')).toBeNull();
    expect(screen.queryByRole('button', { name: /不要記這個/ })).toBeNull();
  });

  it('an answer that arrives after the account changed is dropped, not shown to the next account', async () => {
    let resolve: (value: AgentAskReply) => void = () => {};
    const onAsk = vi.fn();
    const alice = perception({ ask: vi.fn(() => new Promise<AgentAskReply>((done) => (resolve = done))) });
    const view = show(alice, { onAsk });
    fireEvent.click(screen.getByRole('button', { name: '接下來有什麼課' }));
    view.update(signedOut(alice));
    view.update(perception());
    // The next account's buttons are usable straight away.
    expect(screen.getByRole('button', { name: '接下來有什麼課' }).hasAttribute('disabled')).toBe(false);
    resolve(reply({ text: '小安的回答' }));
    await settle();
    expect(screen.queryByText('小安的回答')).toBeNull();
    expect(onAsk).not.toHaveBeenCalled();
  });

  it('two taps before React re-renders send only one question', async () => {
    const value = perception({ ask: vi.fn(async () => reply()) });
    show(value);
    const chip = screen.getByRole('button', { name: '接下來有什麼課' });
    const other = screen.getByRole('button', { name: '最近要交什麼' });
    act(() => {
      chip.click();
      other.click();
    });
    await settle();
    expect(value.ask).toHaveBeenCalledExactlyOnceWith('接下來有什麼課');
  });

  it('after 「知道了」 removes an item, focus lands on the item that took its place, not on the page body', () => {
    const value = perception({ active: three });
    const view = show(value);
    const button = screen.getByRole('button', { name: '知道了：標題 a' });
    button.focus();
    fireEvent.click(button);
    view.update(perception({ ...value, active: three.slice(1) }));
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.closest('li')?.textContent).toContain('標題 b');
  });

  it('after the last item is snoozed, focus lands on the one before it; with none left, on the heading', () => {
    const value = perception({ active: three });
    const view = show(value);
    const last = screen.getByRole('button', { name: '一小時後再說：標題 c' });
    last.focus();
    fireEvent.click(last);
    view.update(perception({ ...value, active: three.slice(0, 2) }));
    expect(document.activeElement?.closest('li')?.textContent).toContain('標題 b');
    const only = screen.getByRole('button', { name: '不再提醒這件事：標題 b' });
    only.focus();
    fireEvent.click(only);
    view.update(perception({ ...value, active: [] }));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'nuni 注意到' }));
  });

  it('does not move focus when the pressed control is still there, or when focus already went elsewhere', () => {
    const value = perception({ active: three });
    const view = show(value);
    const button = screen.getByRole('button', { name: '知道了：標題 a' });
    button.focus();
    fireEvent.click(button);
    // The engine has not dropped it (a pass will); focus stays where the user put it.
    view.update(perception({ ...value, active: [...three] }));
    expect(document.activeElement).toBe(button);
  });

  it('pausing swaps the buttons and keeps focus on the control that replaced them, and back again', () => {
    const value = perception();
    const view = show(value);
    const pause = screen.getByRole('button', { name: '暫停一小時' });
    pause.focus();
    fireEvent.click(pause);
    const paused = pauseAgentMind(mind(), NOW + HOUR, NOW);
    view.update(perception({ ...value, state: paused }));
    const resume = screen.getByRole('button', { name: '恢復主動提醒' });
    expect(document.activeElement).toBe(resume);
    fireEvent.click(resume);
    view.update(perception({ ...value, state: mind() }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '暫停一小時' }));
  });

  it('turning noticing back on lands focus on the section heading instead of losing it', () => {
    const base = updateAgentMindSettings(mind(), { enabled: false }, NOW);
    const off = perception({ state: base, enabled: false, brief: composeAgentBrief(base, NOW) });
    const view = show(off);
    const on = screen.getByRole('button', { name: '打開持續留意' });
    on.focus();
    fireEvent.click(on);
    view.update(perception());
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'nuni 注意到' }));
  });

  it('「不要記這個」 confirms what was dropped in the live region and keeps focus inside the section', async () => {
    const value = perception({ ask: vi.fn(async () => reply({ text: '好，我記住了。', saved: mem })) });
    const { container } = show(value);
    fireEvent.click(screen.getByRole('button', { name: '接下來有什麼課' }));
    await settle();
    const forget = screen.getByRole('button', { name: /^不要記這個/ });
    forget.focus();
    fireEvent.click(forget);
    const live = container.querySelector('[aria-live]')!;
    expect(live.textContent).toBe('好，不記了：稱呼：小安。');
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'nuni 注意到' }));
  });

  it('removing a watch keeps focus in the same disclosure', () => {
    const value = perception();
    const view = show(value);
    const unwatch = screen.getByRole('button', { name: '不再留意：獎學金的公告' });
    unwatch.focus();
    fireEvent.click(unwatch);
    expect(value.unwatch).toHaveBeenCalledOnce();
    let state = createAgentMind('pu', NOW - DAY_MS);
    state = remindInAgentMind(state, { text: '帶報告', at: NOW + 2 * HOUR, repeat: 'daily' }, NOW - HOUR).state;
    view.update(perception({ ...value, state }));
    expect(document.activeElement?.tagName).toBe('SUMMARY');
  });

  it('with twelve new items, only the three on screen are marked seen; the rest once 「顯示全部」 shows them', () => {
    const twelve = Array.from({ length: 12 }, (_, i) => insight(`n${i}`, { state: 'new' }));
    const value = perception({ active: twelve });
    show(value);
    act(() => vi.advanceTimersByTime(1200));
    expect(value.markSeen).toHaveBeenCalledExactlyOnceWith(['n0', 'n1', 'n2']);
    fireEvent.click(screen.getByRole('button', { name: '顯示全部 12 件' }));
    act(() => vi.advanceTimersByTime(1200));
    expect(value.markSeen).toHaveBeenLastCalledWith(twelve.map((record) => record.id));
  });

  it('says plainly that a pause does not hold back the reminders the user set, and promises nothing while the browser is closed', () => {
    const { container } = show(perception());
    const text = container.textContent ?? '';
    expect(text).toContain('你自己設的提醒仍會照時間出現');
    expect(text).toContain('只在這個瀏覽器開著時留意');
    expect(text).not.toMatch(/關閉瀏覽器(也|仍)|即使.*關閉/);
  });

  it('two mounted sections each have their own heading id, so each region keeps its own name', () => {
    render(
      wrap(
        perception(),
        <>
          <AgentNoticed visible={false} />
          <AgentNoticed visible={false} />
        </>,
      ),
    );
    const regions = screen.getAllByRole('region', { name: 'nuni 注意到' });
    expect(regions).toHaveLength(2);
    expect(regions[0].getAttribute('aria-labelledby')).not.toBe(regions[1].getAttribute('aria-labelledby'));
  });

  it('the heading is a focus landing place only, never a tab stop', () => {
    show(perception());
    expect(screen.getByRole('heading', { name: 'nuni 注意到' }).getAttribute('tabindex')).toBe('-1');
  });
});
