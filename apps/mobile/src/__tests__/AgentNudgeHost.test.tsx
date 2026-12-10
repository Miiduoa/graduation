import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native/pure';
import type { AgentInsightRecord } from '@campus/shared/src/agentInsights';
import { createAgentMind, updateAgentMindSettings, type AgentMindState } from '@campus/shared/src/agentMind';
import { AGENT_NUDGE_SHOW_MS, AgentNudgeHost } from '../components/agentPerception/AgentNudgeHost';
import { AgentPerceptionVisitContext } from '../state/agentPerception';
import { AgentPerceptionContext, type AgentPerceptionValue } from '../state/agentPerceptionContext';
import { agentMindIdentityFromScope } from '../services/agentPerception/identity';
import { rootNavigateNested, rootNavigateNested2 } from '../app/rootNavigation';

jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 80 }));
jest.mock('../app/rootNavigation', () => ({
  rootNavigateNested: jest.fn(() => true),
  rootNavigateNested2: jest.fn(() => true),
}));
// The provider module is only needed here for its visit context.
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: null }) }));
jest.mock('../state/personalImportScope', () => ({ usePersonalImportScope: () => null }));
jest.mock('../state/notifications', () => ({ useOptionalNotifications: () => null }));

const NOW = Date.parse('2026-12-07T09:55:00+08:00');
const FORBIDDEN = /為你推薦|智慧|AI 幫你/;

function insight(patch: Partial<AgentInsightRecord> = {}): AgentInsightRecord {
  return {
    id: 'deadline:a',
    kind: 'deadline',
    stage: 1,
    level: 'now',
    score: 80,
    title: '「線代作業 5」再 1 小時截止',
    body: '23:59 前要交',
    reason: '',
    signalIds: [],
    href: '/classroom',
    ask: null,
    when: null,
    validUntil: NOW + 6 * 3_600_000,
    standing: false,
    state: 'new',
    firstAt: NOW,
    raisedAt: NOW,
    snoozedUntil: null,
    closedAt: null,
    ...patch,
  } as AgentInsightRecord;
}

function value(patch: Partial<AgentPerceptionValue> = {}, state: AgentMindState = createAgentMind('pu', NOW)): AgentPerceptionValue {
  return {
    ready: true,
    identity: agentMindIdentityFromScope({ owner: 'nuni:A1', schoolId: 'pu' }),
    state,
    now: NOW,
    enabled: true,
    brief: null,
    active: [],
    newCount: 0,
    badgeCount: 0,
    nudge: insight(),
    coverage: [],
    canAnswer: () => false,
    grounded: () => false,
    ask: async () => null,
    heard: () => undefined,
    learn: () => [],
    act: jest.fn(),
    open: jest.fn(),
    markSeen: jest.fn(),
    forget: jest.fn(),
    unwatch: jest.fn(),
    cancelReminders: jest.fn(),
    updateSettings: jest.fn(),
    pause: jest.fn(),
    situation: () => '',
    refresh: async () => undefined,
    erase: async () => undefined,
    dismissNudge: jest.fn(),
    notificationPermission: 'granted',
    requestSystemNotifications: async () => 'granted',
    ...patch,
  };
}

type Route = { key: string; name: string; params?: unknown };
function navigation(initial: Route) {
  let route = initial;
  const listeners = new Set<() => void>();
  return {
    isReady: () => true,
    getCurrentRoute: () => route,
    addListener: jest.fn((_event: 'state', listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
    navigate: jest.fn(),
    go(next: Route) {
      route = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

function host(perception: AgentPerceptionValue | null, nav: ReturnType<typeof navigation>, kind: 'school' | 'public' = 'school', visit = jest.fn()) {
  const tree = (current: AgentPerceptionValue | null) => (
    <AgentPerceptionContext.Provider value={current}>
      <AgentPerceptionVisitContext.Provider value={visit}>
        <AgentNudgeHost navigationRef={nav} nav={kind} hasTabBar={kind === 'school'} />
      </AgentPerceptionVisitContext.Provider>
    </AgentPerceptionContext.Provider>
  );
  const view = render(tree(perception));
  return { ...view, visit, update: (next: AgentPerceptionValue | null) => view.rerender(tree(next)) };
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'queueMicrotask'] });
  jest.mocked(rootNavigateNested).mockClear();
  jest.mocked(rootNavigateNested2).mockClear();
});

afterEach(async () => {
  jest.useRealTimers();
  await cleanup();
});

describe('shown', () => {
  test('shows 「nuni 注意到」, the title, the body and the actions', () => {
    host(value(), navigation({ key: 'r1', name: 'TodayHome' }));
    expect(screen.getByText('nuni 注意到')).toBeTruthy();
    expect(screen.getByText('「線代作業 5」再 1 小時截止')).toBeTruthy();
    expect(screen.getByText('23:59 前要交')).toBeTruthy();
    expect(screen.getByText('看看')).toBeTruthy();
    expect(screen.getByText('開啟')).toBeTruthy();
    expect(screen.getByText('知道了')).toBeTruthy();
    expect(screen.getByLabelText('關閉這則提醒')).toBeTruthy();
    expect(JSON.stringify(screen.toJSON())).not.toMatch(FORBIDDEN);
  });

  test('nothing without a note, or without the provider', () => {
    const nav = navigation({ key: 'r1', name: 'TodayHome' });
    const view = host(value({ nudge: null }), nav);
    expect(screen.queryByTestId('agent-nudge')).toBeNull();
    view.update(null);
    expect(screen.queryByTestId('agent-nudge')).toBeNull();
  });

  test('a note with no link has no 開啟', () => {
    host(value({ nudge: insight({ kind: 'reminder', href: null, body: '' }) }), navigation({ key: 'r1', name: 'TodayHome' }));
    expect(screen.queryByText('開啟')).toBeNull();
    expect(screen.getByText('看看')).toBeTruthy();
  });

  test('a note whose page this navigation does not have has no 開啟 either', () => {
    // '/classroom' (the default link here) is a school page; the public navigation has none for it.
    host(value(), navigation({ key: 'p1', name: 'AIChat' }), 'public');
    expect(screen.queryByText('開啟')).toBeNull();
    expect(screen.getByText('看看')).toBeTruthy();
    expect(screen.getByText('知道了')).toBeTruthy();
  });
});

describe('actions', () => {
  test('看看 closes the note and goes where the list lives, without handling the item', () => {
    const perception = value();
    host(perception, navigation({ key: 'r1', name: 'Dms' }));
    fireEvent.press(screen.getByText('看看'));
    expect(perception.dismissNudge).toHaveBeenCalled();
    expect(rootNavigateNested).toHaveBeenCalledWith('我的', 'AgentPerceptionSettings', undefined);
    expect(perception.act).not.toHaveBeenCalled();
    expect(perception.open).not.toHaveBeenCalled();
  });

  test('看看 in the public navigation opens the screen that holds the list there', () => {
    const perception = value();
    const nav = navigation({ key: 'p1', name: 'Library' });
    host(perception, nav, 'public');
    fireEvent.press(screen.getByText('看看'));
    expect(perception.dismissNudge).toHaveBeenCalled();
    expect(nav.navigate).toHaveBeenCalledWith('AgentPerceptionSettings', undefined);
    expect(rootNavigateNested).not.toHaveBeenCalled();
    expect(perception.act).not.toHaveBeenCalled();
  });

  test('開啟 follows the link in the school navigation, records the opening and closes the note', () => {
    const perception = value();
    host(perception, navigation({ key: 'r1', name: 'TodayHome' }));
    fireEvent.press(screen.getByText('開啟'));
    expect(perception.open).toHaveBeenCalledWith('deadline:a');
    expect(perception.dismissNudge).toHaveBeenCalled();
    expect(rootNavigateNested).toHaveBeenCalledWith('學習', 'CoursesHome', undefined);
    expect(rootNavigateNested2).not.toHaveBeenCalled();
  });

  test('開啟 a campus link goes through 助理 then 校園', () => {
    host(value({ nudge: insight({ href: '/dormitory' }) }), navigation({ key: 'r1', name: 'TodayHome' }));
    fireEvent.press(screen.getByText('開啟'));
    expect(rootNavigateNested2).toHaveBeenCalledWith('助理', '校園', 'Dormitory', undefined);
    expect(rootNavigateNested).not.toHaveBeenCalled();
  });

  test('開啟 a messages link goes through 我的 then 訊息', () => {
    host(value({ nudge: insight({ href: '/messages' }) }), navigation({ key: 'r2', name: 'TodayHome' }));
    fireEvent.press(screen.getByText('開啟'));
    expect(rootNavigateNested2).toHaveBeenCalledWith('我的', '訊息', 'Notifications', undefined);
    expect(rootNavigateNested).not.toHaveBeenCalled();
  });

  test('開啟 in the public navigation navigates in that tree', () => {
    const perception = value({ nudge: insight({ href: '/timetable' }) });
    const nav = navigation({ key: 'p1', name: 'AIChat' });
    host(perception, nav, 'public');
    fireEvent.press(screen.getByText('開啟'));
    expect(nav.navigate).toHaveBeenCalledWith('PersonalTimetable', undefined);
    expect(rootNavigateNested).not.toHaveBeenCalled();
  });

  test('知道了 dismisses the item itself', () => {
    const perception = value();
    host(perception, navigation({ key: 'r1', name: 'TodayHome' }));
    fireEvent.press(screen.getByText('知道了'));
    expect(perception.act).toHaveBeenCalledWith({ type: 'dismiss', id: 'deadline:a' });
  });

  test('the close button only closes the note', () => {
    const perception = value();
    host(perception, navigation({ key: 'r1', name: 'TodayHome' }));
    fireEvent.press(screen.getByLabelText('關閉這則提醒'));
    expect(perception.dismissNudge).toHaveBeenCalledTimes(1);
    expect(perception.act).not.toHaveBeenCalled();
    expect(perception.open).not.toHaveBeenCalled();
  });
});

describe('timing', () => {
  test('goes away after 20 s by closing the note, never by handling the item', () => {
    const perception = value();
    host(perception, navigation({ key: 'r1', name: 'TodayHome' }));
    act(() => {
      jest.advanceTimersByTime(AGENT_NUDGE_SHOW_MS - 1);
    });
    expect(perception.dismissNudge).not.toHaveBeenCalled();
    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(perception.dismissNudge).toHaveBeenCalledTimes(1);
    expect(perception.act).not.toHaveBeenCalled();
  });

  test('a raised stage of the same item gets its own 20 s', () => {
    const first = value();
    const view = host(first, navigation({ key: 'r1', name: 'TodayHome' }));
    act(() => {
      jest.advanceTimersByTime(AGENT_NUDGE_SHOW_MS - 1000);
    });
    const second = value({ nudge: insight({ stage: 2 }) });
    view.update(second);
    act(() => {
      jest.advanceTimersByTime(AGENT_NUDGE_SHOW_MS - 1);
    });
    expect(second.dismissNudge).not.toHaveBeenCalled();
    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(second.dismissNudge).toHaveBeenCalledTimes(1);
  });

  test('its timer stops on unmount', () => {
    const perception = value();
    const view = host(perception, navigation({ key: 'r1', name: 'TodayHome' }));
    view.unmount();
    act(() => {
      jest.advanceTimersByTime(AGENT_NUDGE_SHOW_MS * 2);
    });
    expect(perception.dismissNudge).not.toHaveBeenCalled();
  });
});

describe('activity', () => {
  const on = updateAgentMindSettings(createAgentMind('pu', NOW), { activity: true }, NOW);
  const off = updateAgentMindSettings(createAgentMind('pu', NOW), { activity: false }, NOW);

  test('records the screen opened, once per route, while the activity setting is on', () => {
    const nav = navigation({ key: 'r1', name: 'PersonalTimetable' });
    const { visit } = host(value({ nudge: null }, on), nav);
    expect(visit).toHaveBeenCalledWith('/timetable', null);
    act(() => nav.go({ key: 'r1', name: 'PersonalTimetable' }));
    expect(visit).toHaveBeenCalledTimes(1);
    act(() => nav.go({ key: 'r2', name: 'Dormitory' }));
    expect(visit).toHaveBeenLastCalledWith('/dormitory', null);
  });

  test('records nothing while the activity setting is off', () => {
    const nav = navigation({ key: 'r1', name: 'PersonalTimetable' });
    const { visit } = host(value({ nudge: null }, off), nav);
    act(() => nav.go({ key: 'r2', name: 'Dormitory' }));
    expect(visit).not.toHaveBeenCalled();
  });

  test('stops recording as soon as the setting is turned off', () => {
    const nav = navigation({ key: 'r1', name: 'PersonalTimetable' });
    const view = host(value({ nudge: null }, on), nav);
    view.visit.mockClear();
    view.update(value({ nudge: null }, off));
    act(() => nav.go({ key: 'r2', name: 'Dormitory' }));
    expect(view.visit).not.toHaveBeenCalled();
  });
});

describe('with a screen reader on', () => {
  // The web note holds its timer while focus is inside it. A phone has no such focus to watch, so
  // for someone using VoiceOver or TalkBack the note stays until they close or handle it.
  const { AccessibilityInfo } = require('react-native') as typeof import('react-native');
  let reader: jest.SpyInstance;
  let changed: jest.SpyInstance;
  let announce: ((on: boolean) => void) | null = null;
  beforeEach(() => {
    reader = jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
    changed = jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((event: string, listener: (on: boolean) => void) => {
      if (event === 'screenReaderChanged') announce = listener;
      return { remove: () => { announce = null; } };
    }) as never);
  });
  afterEach(() => {
    reader.mockRestore();
    changed.mockRestore();
    announce = null;
  });

  test('the note does not go away on its own', async () => {
    const perception = value();
    host(perception, navigation({ key: 'r1', name: 'TodayHome' }));
    await act(async () => {
      await Promise.resolve();
    });
    act(() => {
      jest.advanceTimersByTime(AGENT_NUDGE_SHOW_MS * 3);
    });
    expect(perception.dismissNudge).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText('關閉這則提醒'));
    expect(perception.dismissNudge).toHaveBeenCalledTimes(1);
  });

  test('turning the screen reader off gives the note its 20 s again', async () => {
    const perception = value();
    host(perception, navigation({ key: 'r1', name: 'TodayHome' }));
    await act(async () => {
      await Promise.resolve();
    });
    act(() => announce?.(false));
    act(() => {
      jest.advanceTimersByTime(AGENT_NUDGE_SHOW_MS);
    });
    expect(perception.dismissNudge).toHaveBeenCalledTimes(1);
  });
});
