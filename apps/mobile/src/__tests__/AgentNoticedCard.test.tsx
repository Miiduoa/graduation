import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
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
import { AgentNoticedCard } from '../components/agentPerception/AgentNoticedCard';
import { AgentPerceptionContext, type AgentPerceptionValue } from '../state/agentPerceptionContext';
import { rootNavigateNested, rootNavigateNested2 } from '../app/rootNavigation';
import { applyTheme } from '../ui/theme';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 80 }));
jest.mock('../app/rootNavigation', () => ({
  rootNavigateNested: jest.fn(() => true),
  rootNavigateNested2: jest.fn(() => true),
  isSchoolNavigationReady: jest.fn(() => true),
}));

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Monday morning in Taipei, between two classes. */
const NOW = new Date('2026-12-07T09:55:00+08:00').getTime();
const FORBIDDEN = /為你推薦|智慧|AI 幫你/;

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
  lines: [
    '今天 3 堂課；10:10 微積分、13:10 英文、15:10 程式設計。',
    '今天截止 1 項：「線代作業 5」 23:59。',
  ],
  away: '你上次看過之後：新公告 2 項。',
  suggestions: ['接下來有什麼課', '最近要交什麼'],
  ...patch,
});

const coverage: AgentCoverageLine[] = [
  { domain: 'class', label: '課表', status: 'ready', count: 3, checkedAt: NOW, note: '' },
  {
    domain: 'coursework',
    label: '作業與測驗',
    status: 'partial',
    count: 2,
    checkedAt: NOW,
    note: '',
  },
  {
    domain: 'announcement',
    label: '公告',
    status: 'unavailable',
    count: 0,
    checkedAt: null,
    note: '',
  },
  {
    domain: 'notification',
    label: '通知',
    status: 'missing',
    count: 0,
    checkedAt: null,
    note: 'needs_school_login',
  },
  {
    domain: 'order',
    label: '訂單',
    status: 'missing',
    count: 0,
    checkedAt: null,
    note: 'no_source_on_phone',
  },
];

function mind(): AgentMindState {
  let state = createAgentMind('pu', NOW - DAY);
  state = watchInAgentMind(
    state,
    createAgentWatch(
      { text: '獎學金的公告', terms: ['獎學金'], domains: ['announcement'] },
      NOW - HOUR,
    ),
    NOW - HOUR,
  ).state;
  state = remindInAgentMind(
    state,
    { text: '帶報告', at: NOW + 2 * HOUR, repeat: 'daily' },
    NOW - HOUR,
  ).state;
  return state;
}

function perception(patch: Partial<AgentPerceptionValue> = {}): AgentPerceptionValue {
  const state = patch.state === undefined ? mind() : patch.state;
  const active = patch.active ?? [];
  return {
    ready: true,
    identity: {
      owner: 'firebase:u1',
      schoolId: 'pu',
      kind: 'firebase',
      firebaseUid: 'u1',
      platformAccountId: null,
    },
    state,
    now: NOW,
    enabled: true,
    brief: brief(),
    active,
    newCount: active.filter((record) => record.state === 'new').length,
    badgeCount: 0,
    nudge: null,
    coverage,
    canAnswer: jest.fn(() => true),
    grounded: jest.fn(() => true),
    ask: jest.fn(async () => null),
    heard: jest.fn(),
    learn: jest.fn(() => []),
    act: jest.fn(),
    open: jest.fn(),
    markSeen: jest.fn(),
    forget: jest.fn(),
    unwatch: jest.fn(),
    cancelReminders: jest.fn(),
    updateSettings: jest.fn(),
    pause: jest.fn(),
    situation: jest.fn(() => ''),
    refresh: jest.fn(async () => undefined),
    erase: jest.fn(async () => undefined),
    dismissNudge: jest.fn(),
    notificationPermission: 'undetermined',
    requestSystemNotifications: jest.fn(async () => 'undetermined' as const),
    ...patch,
  };
}

type Props = Partial<React.ComponentProps<typeof AgentNoticedCard>>;

function show(value: AgentPerceptionValue | null, props: Props = {}) {
  const onOpenSettings = props.onOpenSettings ?? jest.fn();
  const node = (next: AgentPerceptionValue | null, nextProps: Props) => (
    <AgentPerceptionContext.Provider value={next}>
      <AgentNoticedCard
        placement="today"
        {...props}
        {...nextProps}
        onOpenSettings={onOpenSettings}
      />
    </AgentPerceptionContext.Provider>
  );
  const view = render(node(value, {}));
  return {
    ...view,
    onOpenSettings,
    update(next: AgentPerceptionValue | null, nextProps: Props = {}) {
      view.rerender(node(next, nextProps));
    },
  };
}

const reply = (patch: Partial<AgentAskReply> = {}): AgentAskReply => ({
  text: '接下來是 10:10 的微積分，在理學院 201。',
  links: [{ label: '查看課表', href: '/timetable' }],
  suggestions: ['我什麼時候有空'],
  basis: '根據這支手機上的課表',
  saved: [],
  ...patch,
});

async function settle() {
  await act(async () => {
    await Promise.resolve();
  });
}

const disabled = (element: { props: { accessibilityState?: { disabled?: boolean } } }) =>
  !!element.props.accessibilityState?.disabled;
const openMore = () =>
  fireEvent.press(screen.getByRole('button', { name: /^交代給我的事與資料來源/ }));
const itemTitles = () =>
  within(screen.getByTestId('agent-noticed-items'))
    .queryAllByText(/^標題 /)
    .map((node) => node.props.children);

let appStateListener: ((state: AppStateStatus) => void) | null = null;
const originalAppState = AppState.currentState;

let clock = NOW;

beforeEach(() => {
  clock = NOW;
  jest.clearAllMocks();
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  applyTheme('light');
  AppState.currentState = 'active';
  appStateListener = null;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    appStateListener = listener as (state: AppStateStatus) => void;
    return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  AppState.currentState = originalAppState;
});

/** Fake only the timers the 1.2 s seen delay uses; the clock above stays where the test put it. */
function fakeDelay() {
  jest.useFakeTimers({
    doNotFake: [
      'Date',
      'nextTick',
      'setImmediate',
      'clearImmediate',
      'queueMicrotask',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'performance',
      'hrtime',
      'setInterval',
      'clearInterval',
    ],
  });
}

describe('AgentNoticedCard: when there is nothing to show', () => {
  test('renders nothing where the provider is not mounted, before the first look, or without a state or brief', () => {
    expect(show(null).toJSON()).toBeNull();
    expect(show(perception({ ready: false })).toJSON()).toBeNull();
    expect(show(perception({ state: null })).toJSON()).toBeNull();
    expect(show(perception({ brief: null })).toJSON()).toBeNull();
  });
});

describe('AgentNoticedCard: switched off', () => {
  test('says it is off and turns noticing back on with one tap, offering nothing gathered', () => {
    const base = updateAgentMindSettings(mind(), { enabled: false }, NOW);
    const value = perception({
      state: base,
      enabled: false,
      brief: composeAgentBrief(base, NOW),
      active: [],
    });
    show(value);
    expect(screen.getByText('已關閉')).toBeTruthy();
    expect(screen.getByText(/持續留意已關閉/)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: '打開持續留意' }));
    expect(value.updateSettings).toHaveBeenCalledTimes(1);
    expect(value.updateSettings).toHaveBeenCalledWith({ enabled: true });
    expect(screen.queryByTestId('agent-noticed-items')).toBeNull();
    expect(screen.queryByRole('button', { name: /^交代給我的事與資料來源/ })).toBeNull();
  });
});

describe('AgentNoticedCard: the brief', () => {
  test('shows the greeting with the headline, what happened while away, and each line', () => {
    show(perception());
    expect(
      screen.getByText('早安，小安。下一件事是 10:10 的「微積分」，在理學院 201，還有 15 分鐘。'),
    ).toBeTruthy();
    expect(screen.getByText('你上次看過之後：新公告 2 項。')).toBeTruthy();
    expect(
      screen.getByText('・今天 3 堂課；10:10 微積分、13:10 英文、15:10 程式設計。'),
    ).toBeTruthy();
  });

  test('states how many new things there are, or that there are none', () => {
    const { update } = show(perception());
    expect(screen.getByText('目前沒有新的事')).toBeTruthy();
    update(perception({ active: [insight('a'), insight('b', { state: 'new' })] }));
    expect(screen.getByText('1 件新的事')).toBeTruthy();
    update(perception({ active: [insight('a')] }));
    expect(screen.getByText('1 件事')).toBeTruthy();
  });
});

describe('AgentNoticedCard: the list of things worth attention', () => {
  const five = ['a', 'b', 'c', 'd', 'e'].map((id) => insight(id));

  test('lists only the top three, with a control that names how many there are in all', () => {
    show(perception({ active: five }));
    expect(itemTitles()).toEqual(['標題 a', '標題 b', '標題 c']);
    const toggle = screen.getByRole('button', { name: '顯示全部 5 件' });
    expect(toggle.props.accessibilityState).toEqual({ expanded: false });
    fireEvent.press(toggle);
    expect(itemTitles()).toEqual(five.map((record) => record.title));
    fireEvent.press(screen.getByRole('button', { name: '只看最重要的' }));
    expect(itemTitles()).toHaveLength(3);
  });

  test('offers no "show all" control when three or fewer are active', () => {
    show(perception({ active: five.slice(0, 3) }));
    expect(screen.queryByRole('button', { name: /顯示全部/ })).toBeNull();
  });

  test('wires each action of an item to that item only, and opens its link in the school navigation', () => {
    const records = [
      insight('ins_due', { title: '線代作業 5 今天截止', href: '/timetable', ask: '最近要交什麼' }),
      insight('ins_fyi', { title: '圖書館延長開放' }),
    ];
    const value = perception({ active: records });
    show(value);

    fireEvent.press(screen.getByRole('button', { name: '開啟：線代作業 5 今天截止' }));
    expect(value.open).toHaveBeenCalledTimes(1);
    expect(value.open).toHaveBeenCalledWith('ins_due');
    expect(rootNavigateNested).toHaveBeenCalledWith('學習', 'PersonalTimetable', undefined);
    expect(rootNavigateNested2).not.toHaveBeenCalled();

    fireEvent.press(screen.getByRole('button', { name: '知道了：圖書館延長開放' }));
    expect(value.act).toHaveBeenLastCalledWith({ type: 'dismiss', id: 'ins_fyi' });
    fireEvent.press(screen.getByRole('button', { name: '一小時後再說：線代作業 5 今天截止' }));
    expect(value.act).toHaveBeenLastCalledWith({
      type: 'snooze',
      id: 'ins_due',
      until: NOW + HOUR,
    });
    fireEvent.press(screen.getByRole('button', { name: '不再提醒這件事：線代作業 5 今天截止' }));
    expect(value.act).toHaveBeenLastCalledWith({ type: 'mute', id: 'ins_due' });
    expect(value.act).toHaveBeenCalledTimes(3);

    // An item without a link offers no 開啟, and one without a question offers no question.
    const second = screen.getByTestId('agent-noticed-item-ins_fyi');
    expect(within(second).queryByRole('button', { name: /^開啟/ })).toBeNull();
    expect(within(second).getAllByRole('button')).toHaveLength(3);
  });

  test('an item with a null link (a reminder) offers no 開啟', () => {
    show(
      perception({ active: [insight('rem', { kind: 'reminder', href: null, title: '帶報告' })] }),
    );
    expect(screen.queryByRole('button', { name: '開啟：帶報告' })).toBeNull();
  });

  test('opens a campus link through 助理 then 校園, and a messages link through 我的 then 訊息', () => {
    const records = [
      insight('ins_dorm', { title: '洗衣機好了', href: '/dormitory' }),
      insight('ins_inbox', { title: '未讀通知', href: '/messages' }),
    ];
    const value = perception({ active: records });
    show(value);

    fireEvent.press(screen.getByRole('button', { name: '開啟：洗衣機好了' }));
    expect(rootNavigateNested2).toHaveBeenCalledWith('助理', '校園', 'Dormitory', undefined);
    fireEvent.press(screen.getByRole('button', { name: '開啟：未讀通知' }));
    expect(rootNavigateNested2).toHaveBeenCalledWith('我的', '訊息', 'Notifications', undefined);
    expect(rootNavigateNested).not.toHaveBeenCalled();
  });

  test('in the public navigation, a link opens the public screen through the navigator around the card', () => {
    const navigate = jest.fn();
    const value = perception({
      active: [insight('ann', { title: '新公告', href: '/announcements/a1' })],
    });
    render(
      <NavigationContext.Provider value={{ navigate } as never}>
        <AgentPerceptionContext.Provider value={value}>
          <AgentNoticedCard placement="assistant" nav="public" onOpenSettings={jest.fn()} />
        </AgentPerceptionContext.Provider>
      </NavigationContext.Provider>,
    );
    fireEvent.press(screen.getByRole('button', { name: '開啟：新公告' }));
    expect(navigate).toHaveBeenCalledWith('公告詳情', { id: 'a1', schoolId: 'pu' });
    expect(rootNavigateNested).not.toHaveBeenCalled();
  });

  test('a page this navigation does not have gets no 開啟, on an item or under an answer', async () => {
    const navigate = jest.fn();
    const value = perception({
      // '/classroom' and '/' (「回今日頁面」) are school pages; the public navigation has neither.
      active: [insight('due', { title: '線代作業 5 今天截止', href: '/classroom', ask: '這份作業怎麼排' })],
      ask: jest.fn(async () =>
        reply({
          links: [
            { label: '查看課表', href: '/timetable' },
            { label: '回今日頁面', href: '/' },
          ],
        }),
      ),
    });
    render(
      <NavigationContext.Provider value={{ navigate } as never}>
        <AgentPerceptionContext.Provider value={value}>
          <AgentNoticedCard placement="assistant" nav="public" onOpenSettings={jest.fn()} />
        </AgentPerceptionContext.Provider>
      </NavigationContext.Provider>,
    );
    expect(screen.queryByRole('button', { name: '開啟：線代作業 5 今天截止' })).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: '這份作業怎麼排' }));
    await settle();
    expect(screen.getByRole('button', { name: '查看課表' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '回今日頁面' })).toBeNull();
  });

  test('in the school navigation the same links are all offered, and 「回今日頁面」 opens Today', async () => {
    const value = perception({
      active: [insight('due', { title: '線代作業 5 今天截止', href: '/classroom', ask: '這份作業怎麼排' })],
      ask: jest.fn(async () => reply({ links: [{ label: '回今日頁面', href: '/' }] })),
    });
    show(value);
    expect(screen.getByRole('button', { name: '開啟：線代作業 5 今天截止' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: '這份作業怎麼排' }));
    await settle();
    fireEvent.press(screen.getByRole('button', { name: '回今日頁面' }));
    expect(rootNavigateNested).toHaveBeenLastCalledWith('Today', 'TodayHome', undefined);
  });

  test("an item's question is shown as a button that asks the phone and shows the reply inline", async () => {
    const value = perception({
      active: [insight('ins_due', { ask: '最近要交什麼' })],
      ask: jest.fn(async () => reply({ text: '今天要交線代作業 5。', links: [], suggestions: [] })),
    });
    show(value);
    fireEvent.press(
      within(screen.getByTestId('agent-noticed-item-ins_due')).getByRole('button', {
        name: '最近要交什麼',
      }),
    );
    await settle();
    expect(value.ask).toHaveBeenCalledTimes(1);
    expect(value.ask).toHaveBeenCalledWith('最近要交什麼');
    expect(screen.getByText('今天要交線代作業 5。')).toBeTruthy();
  });
});

describe('AgentNoticedCard: questions are answered inline', () => {
  test('shows the answer with its links, basis and follow-ups, and a follow-up asks again', async () => {
    const ask = jest
      .fn<Promise<AgentAskReply | null>, [string]>()
      .mockResolvedValueOnce(reply())
      .mockResolvedValueOnce(reply({ text: '12:00–13:10 有空。', links: [], suggestions: [] }));
    const onAsk = jest.fn();
    show(perception({ ask }), { onAsk });
    fireEvent.press(
      within(screen.getByTestId('agent-noticed-suggestions')).getByRole('button', {
        name: '接下來有什麼課',
      }),
    );
    await settle();
    expect(screen.getByText('接下來是 10:10 的微積分，在理學院 201。')).toBeTruthy();
    expect(screen.getByText('根據這支手機上的課表')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: '查看課表' }));
    expect(rootNavigateNested).toHaveBeenCalledWith('學習', 'PersonalTimetable', undefined);
    fireEvent.press(
      within(screen.getByTestId('agent-noticed-follow-ups')).getByRole('button', {
        name: '我什麼時候有空',
      }),
    );
    await settle();
    expect(ask).toHaveBeenLastCalledWith('我什麼時候有空');
    expect(screen.getByText('12:00–13:10 有空。')).toBeTruthy();
    expect(screen.queryByText('接下來是 10:10 的微積分，在理學院 201。')).toBeNull();
    expect(onAsk).not.toHaveBeenCalled();
  });

  test('keeps every question button disabled while one answer is pending, and sends only one', async () => {
    let resolve!: (value: AgentAskReply | null) => void;
    const value = perception({
      ask: jest.fn(() => new Promise<AgentAskReply | null>((done) => (resolve = done))),
    });
    show(value);
    const chips = () =>
      within(screen.getByTestId('agent-noticed-suggestions')).getAllByRole('button');
    fireEvent.press(chips()[0]);
    fireEvent.press(chips()[1]);
    expect(value.ask).toHaveBeenCalledTimes(1);
    for (const chip of chips()) expect(disabled(chip)).toBe(true);
    await act(async () => resolve(reply()));
    for (const chip of chips()) expect(disabled(chip)).toBe(false);
  });

  test('hands a sentence the phone cannot parse to the conversation without asking the phone', () => {
    const onAsk = jest.fn();
    const value = perception({ canAnswer: jest.fn(() => false) });
    show(value, { onAsk });
    fireEvent.press(screen.getByRole('button', { name: '最近要交什麼' }));
    expect(onAsk).toHaveBeenCalledWith('最近要交什麼');
    expect(value.ask).not.toHaveBeenCalled();
  });

  test('falls back to the conversation when the phone has no answer, or its answer fails', async () => {
    const onAsk = jest.fn();
    show(perception({ ask: jest.fn(async () => null) }), { onAsk });
    fireEvent.press(screen.getByRole('button', { name: '接下來有什麼課' }));
    await settle();
    expect(onAsk).toHaveBeenCalledWith('接下來有什麼課');
    screen.unmount();
    const failing = jest.fn();
    show(perception({ ask: jest.fn(async () => Promise.reject(new Error('storage refused'))) }), {
      onAsk: failing,
    });
    fireEvent.press(screen.getByRole('button', { name: '接下來有什麼課' }));
    await settle();
    expect(failing).toHaveBeenCalledWith('接下來有什麼課');
    expect(disabled(screen.getByRole('button', { name: '最近要交什麼' }))).toBe(false);
  });

  test('with nothing to hand a sentence to, says so instead of doing nothing', async () => {
    show(perception({ ask: jest.fn(async () => null) }));
    fireEvent.press(screen.getByRole('button', { name: '接下來有什麼課' }));
    await settle();
    expect(screen.getByText(/這句話我在這支手機上還處理不了/)).toBeTruthy();
  });

  test('「不要記這個」 forgets exactly what that answer saved, and removes the answer', async () => {
    const saved = [
      {
        id: 'mem_name',
        kind: 'preference',
        text: '稱呼：小安',
        topic: 'name',
        source: 'told',
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'mem_morning',
        kind: 'preference',
        text: '喜歡早上讀書',
        topic: 'study_time',
        source: 'told',
        createdAt: NOW,
        updatedAt: NOW,
      },
    ] as AgentAskReply['saved'];
    const value = perception({
      ask: jest.fn(async () => reply({ text: '好，我記住了。', saved })),
    });
    show(value);
    fireEvent.press(screen.getByRole('button', { name: '接下來有什麼課' }));
    await settle();
    fireEvent.press(screen.getByRole('button', { name: /^不要記這個/ }));
    expect(value.forget).toHaveBeenCalledWith(['mem_name', 'mem_morning']);
    expect(screen.queryByText('好，我記住了。')).toBeNull();
    expect(screen.getByText('好，不記了：稱呼：小安、喜歡早上讀書。')).toBeTruthy();
  });

  test('an answer that arrives after the account changed is dropped, not shown to the next account', async () => {
    let resolve!: (value: AgentAskReply | null) => void;
    const first = perception({
      ask: jest.fn(() => new Promise<AgentAskReply | null>((done) => (resolve = done))),
    });
    const { update } = show(first);
    fireEvent.press(screen.getByRole('button', { name: '接下來有什麼課' }));
    update(perception({ ready: false }));
    const next = perception({ brief: brief({ greeting: '午安' }) });
    update(next);
    await act(async () => resolve(reply({ text: '前一位的答案' })));
    expect(screen.queryByText('前一位的答案')).toBeNull();
    // The buttons are free for the next person.
    expect(disabled(screen.getByRole('button', { name: '接下來有什麼課' }))).toBe(false);
  });

  test('an answer shown to one account is gone after signing out and in as someone else', async () => {
    const { update } = show(
      perception({ ask: jest.fn(async () => reply({ text: '你記得的事' })) }),
    );
    fireEvent.press(screen.getByRole('button', { name: '接下來有什麼課' }));
    await settle();
    expect(screen.getByText('你記得的事')).toBeTruthy();
    update(perception({ ready: false }));
    update(perception());
    expect(screen.queryByText('你記得的事')).toBeNull();
  });
});

describe('AgentNoticedCard: a field of its own', () => {
  test('is not there by default; when asked for, answers what the phone understands and hands on the rest', async () => {
    const onAsk = jest.fn(() => true);
    const canAnswer = jest.fn((sentence: string) => sentence.includes('提醒'));
    const value = perception({
      canAnswer,
      ask: jest.fn(async () => reply({ text: '好，明天 08:00 提醒你。' })),
    });
    show(value);
    expect(screen.queryByLabelText('交代或詢問 nuni')).toBeNull();
    screen.unmount();
    show(value, { withField: true, onAsk });
    const field = screen.getByLabelText('交代或詢問 nuni');
    expect(disabled(screen.getByRole('button', { name: '送出' }))).toBe(true);
    fireEvent.changeText(field, '明天早上八點提醒我帶報告');
    fireEvent.press(screen.getByRole('button', { name: '送出' }));
    await settle();
    expect(value.ask).toHaveBeenCalledWith('明天早上八點提醒我帶報告');
    expect(screen.getByText('好，明天 08:00 提醒你。')).toBeTruthy();
    expect(screen.getByLabelText('交代或詢問 nuni').props.value).toBe('');
    fireEvent.changeText(screen.getByLabelText('交代或詢問 nuni'), '幫我寫一封信');
    fireEvent.press(screen.getByRole('button', { name: '送出' }));
    expect(onAsk).toHaveBeenCalledWith('幫我寫一封信');
    expect(screen.getByLabelText('交代或詢問 nuni').props.value).toBe('');
  });
});

describe('AgentNoticedCard: a question the phone left open', () => {
  test('every sentence, typed or tapped, is told to the phone before anything takes it', async () => {
    const order: string[] = [];
    const onAsk = jest.fn((sentence: string) => {
      order.push(`conversation:${sentence}`);
      return true;
    });
    const value = perception({
      canAnswer: jest.fn((sentence: string) => sentence !== '幫我寫一封信'),
      heard: jest.fn((sentence: string) => void order.push(`heard:${sentence}`)),
      ask: jest.fn(async (sentence: string) => {
        order.push(`ask:${sentence}`);
        return reply({ text: '好。', suggestions: ['我有哪些提醒'] });
      }),
    });
    show(value, { withField: true, onAsk });
    fireEvent.changeText(screen.getByLabelText('交代或詢問 nuni'), '提醒我交作業');
    fireEvent.press(screen.getByRole('button', { name: '送出' }));
    await settle();
    fireEvent.changeText(screen.getByLabelText('交代或詢問 nuni'), '幫我寫一封信');
    fireEvent.press(screen.getByRole('button', { name: '送出' }));
    fireEvent.press(screen.getByRole('button', { name: '我有哪些提醒' }));
    await settle();
    expect(order).toEqual([
      'heard:提醒我交作業',
      'ask:提醒我交作業',
      'heard:幫我寫一封信',
      'conversation:幫我寫一封信',
      'heard:我有哪些提醒',
      'ask:我有哪些提醒',
    ]);
  });
});

describe('AgentNoticedCard: on the 「nuni 注意到」 screen itself', () => {
  const onScreen = (value: AgentPerceptionValue) =>
    render(
      <AgentPerceptionContext.Provider value={value}>
        <AgentNoticedCard placement="settings" withField />
      </AgentPerceptionContext.Provider>,
    );

  test('offers no way to the screen it is already on: no settings button, no link that leads here', async () => {
    const value = perception({
      active: [insight('due', { title: '線代作業 5 今天截止', href: '/classroom' })],
      ask: jest.fn(async () =>
        reply({
          links: [
            { label: '開啟持續留意', href: '/settings?section=assistant' },
            { label: '查看課表', href: '/timetable' },
          ],
        }),
      ),
    });
    onScreen(value);
    openMore();
    expect(screen.queryByRole('button', { name: '留意與通知設定' })).toBeNull();
    // The rest of what is behind the disclosure is still there.
    expect(screen.getByRole('button', { name: '重新看一次' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: '接下來有什麼課' }));
    await settle();
    expect(screen.queryByRole('button', { name: '開啟持續留意' })).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: '查看課表' }));
    expect(rootNavigateNested).toHaveBeenLastCalledWith('學習', 'PersonalTimetable', undefined);
    fireEvent.press(screen.getByRole('button', { name: '開啟：線代作業 5 今天截止' }));
    expect(rootNavigateNested).toHaveBeenLastCalledWith('學習', 'CoursesHome', undefined);
  });

  test('has a field of its own, and says so when a sentence has nowhere to go', () => {
    const value = perception({ canAnswer: jest.fn(() => false) });
    onScreen(value);
    fireEvent.changeText(screen.getByLabelText('交代或詢問 nuni'), '幫我寫一封信');
    fireEvent.press(screen.getByRole('button', { name: '送出' }));
    expect(screen.getByText(/這句話我在這支手機上還處理不了/)).toBeTruthy();
    // Nothing took it, so it is still in the field.
    expect(screen.getByLabelText('交代或詢問 nuni').props.value).toBe('幫我寫一封信');
  });
});

describe('AgentNoticedCard: what the user asked it to do, and what it can see', () => {
  test('lists watches and reminders behind a disclosure, each with a control that names it', () => {
    const value = perception();
    show(value);
    expect(screen.queryByText('獎學金的公告')).toBeNull();
    const summary = screen.getByRole('button', { name: /^交代給我的事與資料來源/ });
    expect(summary.props.accessibilityState).toEqual({ expanded: false });
    expect(screen.getByText('1 個留意・1 個提醒・記得 0 件事')).toBeTruthy();
    openMore();
    expect(screen.getByText('獎學金的公告')).toBeTruthy();
    expect(screen.getByText('公告裡提到「獎學金」的新項目')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: '不再留意：獎學金的公告' }));
    expect(value.unwatch).toHaveBeenCalledWith([value.state!.watches[0].id]);
    expect(screen.getByText('帶報告')).toBeTruthy();
    expect(screen.getByText(/今天 11:55・每天重複/)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: '取消提醒：帶報告，每天，下次今天 11:55' }));
    expect(value.cancelReminders).toHaveBeenCalledWith([value.state!.reminders[0].id]);
  });

  test('words a reminder put off past midnight for the day it is read on', () => {
    // Said on Monday evening and put off for an hour late that night: by Tuesday "明天的考試" is that day's exam.
    const later = new Date('2026-12-08T00:05:00+08:00').getTime();
    const state: AgentMindState = {
      ...mind(),
      reminders: [
        {
          id: 'rem_00000000000000a1',
          text: '準備明天的考試',
          at: later + 25 * MINUTE,
          repeat: null,
          createdAt: later - 3 * HOUR,
          doneAt: null,
        },
        {
          id: 'rem_00000000000000a2',
          text: '明天要早起',
          at: later + 22 * HOUR,
          repeat: 'daily',
          createdAt: later - 3 * HOUR,
          doneAt: null,
        },
      ],
    };
    const value = perception({ state, now: later });
    show(value);
    openMore();
    expect(screen.getByText('準備12/8的考試')).toBeTruthy();
    expect(screen.queryByText('準備明天的考試')).toBeNull();
    // One that repeats is worded for every day it comes on, and keeps its words.
    expect(screen.getByText('明天要早起')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: '取消提醒：準備12/8的考試，今天 00:30' }));
    expect(value.cancelReminders).toHaveBeenCalledTimes(1);
    expect(value.cancelReminders).toHaveBeenCalledWith(['rem_00000000000000a1']);
  });

  test('names the control of each reminder with its time, so two that read the same are told apart', () => {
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
    openMore();
    expect(screen.getAllByText('準備12/8的考試')).toHaveLength(2);
    expect(screen.getByRole('button', { name: '取消提醒：準備12/8的考試，今天 07:30' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: '取消提醒：準備12/8的考試，今天 08:30' }));
    expect(value.cancelReminders).toHaveBeenCalledTimes(1);
    expect(value.cancelReminders).toHaveBeenCalledWith(['rem_00000000000000b2']);
  });

  test('names the control of a reminder that repeats with its repeat, so it is told apart from one that comes once', () => {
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
    openMore();
    expect(screen.getAllByText('吃藥')).toHaveLength(2);
    expect(screen.getByRole('button', { name: '取消提醒：吃藥，今天 18:00' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: '取消提醒：吃藥，每天，下次今天 18:00' }));
    expect(value.cancelReminders).toHaveBeenCalledTimes(1);
    expect(value.cancelReminders).toHaveBeenCalledWith(['rem_00000000000000c2']);
  });

  test('explains how to give it something to do when it has nothing', () => {
    show(perception({ state: createAgentMind('pu', NOW) }));
    openMore();
    expect(screen.getByText(/還沒有交代的事/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /不再留意/ })).toBeNull();
  });

  test('names what it can see, what is partial, and why the rest is out of sight; a missing source is never "empty"', () => {
    show(perception());
    openMore();
    expect(
      screen.getByText(
        '這支手機上的課表、作業與測驗（部分）。還看不到：公告（暫時讀不到）、通知（沒有接上，需要以學校帳號登入）、訂單（沒有接上，這支手機上沒有這項資料）。',
      ),
    ).toBeTruthy();
  });

  test('says plainly when it has read nothing yet', () => {
    show(perception({ coverage: [] }));
    openMore();
    expect(screen.getByText('目前還沒有讀到任何資料。')).toBeTruthy();
  });

  test('says it notices only while the app is open, and promises closed-app delivery only for scheduled notifications', () => {
    const { update } = show(perception());
    openMore();
    expect(
      screen.getByText('只在 nuni 開著時留意新的變化，下次打開才會看到。內容只存在這支手機。'),
    ).toBeTruthy();
    expect(screen.queryByText(/App 關著也會/)).toBeNull();
    const on = updateAgentMindSettings(mind(), { systemNotify: true }, NOW);
    update(perception({ state: on, notificationPermission: 'granted' }));
    expect(screen.getByText(/已經排好的系統通知，App 關著也會照時間送達/)).toBeTruthy();
    update(perception({ state: on, notificationPermission: 'denied' }));
    expect(screen.queryByText(/App 關著也會/)).toBeNull();
    expect(
      screen.getByText('暫停只停下 nuni 主動提起的事；你自己設的提醒仍會照時間出現。'),
    ).toBeTruthy();
  });

  test('pauses for an hour or until tomorrow 08:00 Taipei, refreshes, and opens the settings', () => {
    const value = perception();
    const view = show(value);
    openMore();
    fireEvent.press(screen.getByRole('button', { name: '暫停一小時' }));
    expect(value.pause).toHaveBeenLastCalledWith(NOW + HOUR);
    fireEvent.press(screen.getByRole('button', { name: '暫停到明天早上' }));
    expect(value.pause).toHaveBeenLastCalledWith(new Date('2026-12-08T08:00:00+08:00').getTime());
    fireEvent.press(screen.getByRole('button', { name: '重新看一次' }));
    expect(value.refresh).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByRole('button', { name: '留意與通知設定' }));
    expect(view.onOpenSettings).toHaveBeenCalledTimes(1);
  });

  test('after midnight, "until tomorrow morning" means the coming 08:00', () => {
    const late = new Date('2026-12-08T00:40:00+08:00').getTime();
    clock = late;
    const value = perception({ now: late });
    show(value);
    openMore();
    fireEvent.press(screen.getByRole('button', { name: '暫停到明天早上' }));
    expect(value.pause).toHaveBeenLastCalledWith(new Date('2026-12-08T08:00:00+08:00').getTime());
  });

  test('while paused, says until when and offers to resume instead of pausing again', () => {
    const value = perception({ state: pauseAgentMind(mind(), NOW + 2 * HOUR, NOW) });
    show(value);
    expect(screen.getByText('暫停到 今天 11:55')).toBeTruthy();
    openMore();
    expect(screen.queryByRole('button', { name: '暫停一小時' })).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: '恢復主動提醒' }));
    expect(value.pause).toHaveBeenCalledWith(null);
  });

  test('treats a pause that has already ended as not paused', () => {
    show(perception({ state: pauseAgentMind(mind(), NOW - MINUTE, NOW - HOUR) }));
    openMore();
    expect(screen.queryByRole('button', { name: '恢復主動提醒' })).toBeNull();
    expect(screen.getByRole('button', { name: '暫停一小時' })).toBeTruthy();
  });
});

describe('AgentNoticedCard: marking things seen', () => {
  beforeEach(() => fakeDelay());
  afterEach(() => {
    screen.unmount();
    jest.useRealTimers();
  });
  const fresh = [insight('n1', { state: 'new' }), insight('n2', { state: 'new' }), insight('old')];

  test('marks the new items seen 1.2 s after the card is on screen, and only those', () => {
    const value = perception({ active: fresh });
    show(value);
    act(() => jest.advanceTimersByTime(1100));
    expect(value.markSeen).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(100));
    expect(value.markSeen).toHaveBeenCalledTimes(1);
    expect(value.markSeen).toHaveBeenCalledWith(['n1', 'n2']);
  });

  test('marks nothing while the surface holding it is closed, and counts only once it opens', () => {
    const value = perception({ active: fresh });
    const { update } = show(value, { visible: false });
    act(() => jest.advanceTimersByTime(10_000));
    expect(value.markSeen).not.toHaveBeenCalled();
    update(value, { visible: true });
    act(() => jest.advanceTimersByTime(1199));
    expect(value.markSeen).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(1));
    expect(value.markSeen).toHaveBeenCalledWith(['n1', 'n2']);
  });

  test('marks nothing while the app is in the background, and nothing if it leaves before the delay is over', () => {
    const value = perception({ active: fresh });
    show(value);
    act(() => jest.advanceTimersByTime(800));
    act(() => appStateListener?.('background'));
    act(() => jest.advanceTimersByTime(5000));
    expect(value.markSeen).not.toHaveBeenCalled();
    // iOS passes through 'inactive' (app switcher); that alone neither hides nor shows the card.
    act(() => appStateListener?.('inactive'));
    act(() => jest.advanceTimersByTime(5000));
    expect(value.markSeen).not.toHaveBeenCalled();
    act(() => appStateListener?.('active'));
    act(() => jest.advanceTimersByTime(1200));
    expect(value.markSeen).toHaveBeenCalledWith(['n1', 'n2']);
  });

  test('marks nothing while its screen is not focused, and counts from when it is', () => {
    const listeners: Record<string, () => void> = {};
    let focused = false;
    const navigation = {
      navigate: jest.fn(),
      isFocused: () => focused,
      addListener: (event: string, listener: () => void) => {
        listeners[event] = listener;
        return () => delete listeners[event];
      },
    };
    const value = perception({ active: fresh });
    render(
      <NavigationContext.Provider value={navigation as never}>
        <AgentPerceptionContext.Provider value={value}>
          <AgentNoticedCard placement="today" onOpenSettings={jest.fn()} />
        </AgentPerceptionContext.Provider>
      </NavigationContext.Provider>,
    );
    act(() => jest.advanceTimersByTime(5000));
    expect(value.markSeen).not.toHaveBeenCalled();
    focused = true;
    act(() => listeners.focus());
    act(() => jest.advanceTimersByTime(1200));
    expect(value.markSeen).toHaveBeenCalledWith(['n1', 'n2']);
  });

  test('does not call markSeen when nothing is new', () => {
    const value = perception({ active: [insight('old')] });
    show(value);
    act(() => jest.advanceTimersByTime(5000));
    expect(value.markSeen).not.toHaveBeenCalled();
  });

  test('keeps the 「新」 mark for the rest of this viewing, and drops it once the card left the screen', () => {
    const value = perception({ active: fresh });
    const { update } = show(value);
    const marks = () => screen.queryAllByText('新').length;
    expect(marks()).toBe(2);
    act(() => jest.advanceTimersByTime(1200));
    const seen = perception({
      active: fresh.map((record) => ({ ...record, state: 'seen' as const })),
    });
    update(seen);
    expect(marks()).toBe(2);
    update(seen, { visible: false });
    update(seen, { visible: true });
    expect(marks()).toBe(0);
  });

  test('with twelve new items, only the three on screen are marked seen; the rest once 「顯示全部」 shows them', () => {
    const twelve = Array.from({ length: 12 }, (_, index) => insight(`n${index}`, { state: 'new' }));
    const value = perception({ active: twelve });
    show(value);
    act(() => jest.advanceTimersByTime(1200));
    expect(value.markSeen).toHaveBeenCalledWith(['n0', 'n1', 'n2']);
    fireEvent.press(screen.getByRole('button', { name: '顯示全部 12 件' }));
    act(() => jest.advanceTimersByTime(1200));
    expect(value.markSeen).toHaveBeenLastCalledWith(twelve.map((record) => record.id));
  });
});

describe('AgentNoticedCard: accessibility and wording', () => {
  function everyControl() {
    return [...screen.queryAllByRole('button'), ...screen.queryAllByRole('switch')];
  }

  test('every control has a role, a name, and a touch target of at least 44 points', async () => {
    const value = perception({
      active: [
        insight('a', { href: '/timetable', ask: '最近要交什麼' }),
        insight('b'),
        insight('c'),
        insight('d'),
      ],
      ask: jest.fn(async () =>
        reply({
          saved: [
            {
              id: 'm',
              kind: 'note',
              text: '記',
              topic: 't',
              source: 'told',
              createdAt: NOW,
              updatedAt: NOW,
            },
          ],
        }),
      ),
    });
    show(value, { withField: true });
    openMore();
    fireEvent.press(screen.getByRole('button', { name: '接下來有什麼課' }));
    await settle();
    const controls = everyControl();
    expect(controls.length).toBeGreaterThan(15);
    for (const control of controls) {
      expect(typeof control.props.accessibilityLabel).toBe('string');
      expect(control.props.accessibilityLabel.length).toBeGreaterThan(0);
      const style = Object.assign({}, ...[control.props.style].flat(Infinity).filter(Boolean));
      expect(style.minHeight).toBeGreaterThanOrEqual(44);
    }
    // Repeated verbs name the item they act on.
    const names = controls.map((control) => control.props.accessibilityLabel);
    expect(names.filter((name: string) => name.startsWith('知道了：'))).toHaveLength(3);
  });

  test('uses none of the forbidden phrases, on or off', async () => {
    const view = show(perception({ active: [insight('a')] }));
    openMore();
    expect(JSON.stringify(view.toJSON())).not.toMatch(FORBIDDEN);
    view.unmount();
    const base = updateAgentMindSettings(mind(), { enabled: false }, NOW);
    const off = show(
      perception({ state: base, enabled: false, brief: composeAgentBrief(base, NOW) }),
    );
    expect(JSON.stringify(off.toJSON())).not.toMatch(FORBIDDEN);
  });
});
