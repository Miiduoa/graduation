import { createAgentMind, rememberInAgentMind, updateAgentMindSettings, type AgentMindState } from '@campus/shared/src/agentMind';
import {
  AGENT_DEVICE_INSTRUCTIONS,
  agentChatRoute,
  agentDevicePort,
  agentMemoriesText,
  routeAgentDeviceAsk,
} from '../services/agentPerception/chatRoute';
import type { AgentPerceptionValue } from '../services/agentPerception/types';

const NOW = new Date('2026-12-07T09:55:00+08:00').getTime();

function mind(learn = true): AgentMindState {
  const state = createAgentMind('pu', NOW);
  return learn ? state : updateAgentMindSettings(state, { learn: false }, NOW);
}

function value(state: AgentMindState | null, overrides: Partial<AgentPerceptionValue> = {}): AgentPerceptionValue {
  return {
    ready: !!state,
    identity: null,
    state,
    now: NOW,
    enabled: !!state?.settings.enabled,
    brief: null,
    active: [],
    newCount: 0,
    badgeCount: 0,
    nudge: null,
    coverage: [],
    canAnswer: () => true,
    grounded: () => true,
    ask: async () => null,
    learn: () => [],
    act: () => undefined,
    open: () => undefined,
    markSeen: () => undefined,
    forget: () => undefined,
    unwatch: () => undefined,
    cancelReminders: () => undefined,
    updateSettings: () => undefined,
    pause: () => undefined,
    situation: () => '現在 09:55',
    refresh: async () => undefined,
    erase: async () => undefined,
    dismissNudge: () => undefined,
    notificationPermission: 'undetermined',
    requestSystemNotifications: async () => 'denied',
    ...overrides,
  };
}

describe('routeAgentDeviceAsk', () => {
  it.each([
    ['提醒我明天早上八點交報告', 'instruction'],
    ['有獎學金的公告跟我說', 'instruction'],
    ['先別吵我一小時', 'instruction'],
    ['記住我早上比較有空', 'instruction'],
    ['今天有什麼課', 'read'],
    ['你注意到什麼', 'read'],
  ])('%s -> %s', (text, kind) => {
    expect(routeAgentDeviceAsk(text, { ready: true, learn: true, now: NOW })?.kind).toBe(kind);
  });

  it('leaves sentences that are not for the phone to the chat', () => {
    expect(routeAgentDeviceAsk('幫我寫一首關於秋天的詩', { ready: true, learn: true, now: NOW })).toBeNull();
  });

  it('routes nothing before the mind is loaded', () => {
    expect(routeAgentDeviceAsk('提醒我明天早上八點交報告', { ready: false, learn: true, now: NOW })).toBeNull();
  });

  it('treats a statement about oneself as an instruction only while learning is on', () => {
    const text = '我是資工系大三的學生';
    const on = routeAgentDeviceAsk(text, { ready: true, learn: true, now: NOW });
    expect(on).toEqual({ kind: 'instruction', intent: 'learned' });
    expect(routeAgentDeviceAsk(text, { ready: true, learn: false, now: NOW })).toBeNull();
  });

  it('knows the same instructions as the web chat route', () => {
    expect([...AGENT_DEVICE_INSTRUCTIONS].sort()).toEqual(
      ['pause', 'resume', 'watch_add', 'watch_remove', 'remind_add', 'remind_remove', 'remember', 'forget', 'forget_all'].sort(),
    );
  });
});

describe('agentChatRoute', () => {
  it('answers like the web helper', () => {
    expect(agentChatRoute(null, '今天有什麼課', NOW)).toBeNull();
    expect(agentChatRoute(value(null), '今天有什麼課', NOW)).toBeNull();
    expect(agentChatRoute(value(mind()), '今天有什麼課', NOW)).toBe('read');
    expect(agentChatRoute(value(mind()), '我是資工系大三的學生', NOW)).toBe('instruction');
    expect(agentChatRoute(value(mind(false)), '我是資工系大三的學生', NOW)).toBeNull();
  });
});

describe('agentDevicePort', () => {
  it('is null without a provider', () => {
    expect(agentDevicePort(null)).toBeNull();
  });

  it('hands the chat the situation only with learning on (consent) and the mind enabled', () => {
    expect(agentDevicePort(value(mind()))?.situation()).toBe('現在 09:55');
    expect(agentDevicePort(value(mind(false)))?.situation()).toBeNull();
    expect(agentDevicePort(value(mind(), { enabled: false }))?.situation()).toBeNull();
    expect(agentDevicePort(value(mind(), { situation: () => '' }))?.situation()).toBeNull();
  });

  it('passes ask and grounded through to the provider', async () => {
    const ask = jest.fn(async () => ({ text: '好', links: [], suggestions: [], basis: '', saved: [] }));
    const port = agentDevicePort(value(mind(), { ask, grounded: () => false }));
    await expect(port?.ask('今天有什麼課')).resolves.toMatchObject({ text: '好' });
    expect(ask).toHaveBeenCalledWith('今天有什麼課');
    expect(port?.grounded('今天有什麼課')).toBe(false);
    expect(port?.route('今天有什麼課')?.kind).toBe('read');
  });

  it('lists what the phone remembers, or null', () => {
    expect(agentMemoriesText(value(mind()))).toBeNull();
    const state = rememberInAgentMind(mind(), { kind: 'preference', text: '我早上比較有空讀書', topic: 'study-time' }, 'told', NOW).state;
    expect(agentMemoriesText(value(state))).toBe('我早上比較有空讀書');
    expect(agentDevicePort(value(state))?.memoriesText()).toBe('我早上比較有空讀書');
  });

  it('forgets everything the phone remembers, and says whether there was anything to forget', () => {
    const forget = jest.fn();
    // Nothing remembered: nothing is touched, and the chat adds no line about the phone.
    expect(agentDevicePort(value(mind(), { forget }))?.forgetAll()).toBe(false);
    expect(forget).not.toHaveBeenCalled();
    const state = rememberInAgentMind(mind(), { kind: 'preference', text: '我早上比較有空讀書', topic: 'study-time' }, 'told', NOW).state;
    expect(agentDevicePort(value(state, { forget }))?.forgetAll()).toBe(true);
    expect(forget).toHaveBeenCalledTimes(1);
    expect(forget).toHaveBeenCalledWith('all');
    // Not before the mind of this identity is loaded: there is nothing of theirs to clear yet.
    forget.mockClear();
    expect(agentDevicePort(value(state, { forget, ready: false }))?.forgetAll()).toBe(false);
    expect(forget).not.toHaveBeenCalled();
  });
});
