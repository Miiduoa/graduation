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
    heard: () => undefined,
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

  it('forgets only the memory a 忘記 sentence names, and returns what it forgot', () => {
    const forget = jest.fn();
    let state = rememberInAgentMind(mind(), { kind: 'note', text: '住在宿舍A棟', topic: 'dorm' }, 'told', NOW).state;
    state = rememberInAgentMind(state, { kind: 'preference', text: '我早上比較有空讀書', topic: 'study-time' }, 'told', NOW).state;
    const ids = Object.fromEntries(state.memories.map((memory) => [memory.text, memory.id]));
    const none = { forgot: [], unsure: [] };
    expect(agentDevicePort(value(state, { forget }))?.forgetMatching('忘記：住在宿舍A棟')).toEqual({ forgot: ['住在宿舍A棟'], unsure: [] });
    expect(forget).toHaveBeenCalledWith([ids['住在宿舍A棟']]);
    // The only note that holds the words is the one meant.
    forget.mockClear();
    expect(agentDevicePort(value(state, { forget }))?.forgetMatching('忘記：宿舍')).toEqual({ forgot: ['住在宿舍A棟'], unsure: [] });
    expect(forget).toHaveBeenCalledWith([ids['住在宿舍A棟']]);
    // Nothing on the phone matches, or the sentence is not a forget: nothing is touched.
    forget.mockClear();
    expect(agentDevicePort(value(state, { forget }))?.forgetMatching('忘記：我是資工系')).toEqual(none);
    expect(agentDevicePort(value(state, { forget }))?.forgetMatching('記住：住在宿舍A棟')).toEqual(none);
    // What the phone would never look up as a memory stays untouched here too.
    expect(agentDevicePort(value(state, { forget }))?.forgetMatching('忘記：我的密碼')).toEqual(none);
    expect(agentDevicePort(value(mind(), { forget }))?.forgetMatching('忘記：住在宿舍A棟')).toEqual(none);
    expect(agentDevicePort(value(state, { forget, ready: false }))?.forgetMatching('忘記：住在宿舍A棟')).toEqual(none);
    expect(forget).not.toHaveBeenCalled();
  });

  it('leaves several notes that only hold the words alone and returns them, and forgets the one said in full', () => {
    const forget = jest.fn();
    let state = rememberInAgentMind(mind(), { kind: 'preference', text: '不吃牛肉', topic: 'dislike:吃牛肉' }, 'told', NOW).state;
    state = rememberInAgentMind(state, { kind: 'preference', text: '喜歡吃牛肉麵', topic: 'like:吃牛肉麵' }, 'told', NOW).state;
    state = rememberInAgentMind(state, { kind: 'note', text: '住在宿舍A棟', topic: 'dorm' }, 'told', NOW).state;
    const ids = Object.fromEntries(state.memories.map((memory) => [memory.text, memory.id]));
    // The account goes by the whole text; a word two notes share names neither of them.
    expect(agentDevicePort(value(state, { forget }))?.forgetMatching('忘記：牛肉')).toEqual({ forgot: [], unsure: ['不吃牛肉', '喜歡吃牛肉麵'] });
    expect(forget).not.toHaveBeenCalled();
    // Said in full, that one goes and the other stays.
    expect(agentDevicePort(value(state, { forget }))?.forgetMatching('忘記：喜歡吃牛肉麵')).toEqual({ forgot: ['喜歡吃牛肉麵'], unsure: [] });
    expect(forget).toHaveBeenCalledTimes(1);
    expect(forget).toHaveBeenCalledWith([ids['喜歡吃牛肉麵']]);
  });
});

describe('an answer to what the phone just asked', () => {
  const asked = (at = NOW): AgentMindState => ({ ...mind(), asked: { text: '交作業', repeat: null, at } });
  afterEach(() => jest.restoreAllMocks());

  it('is an instruction while the question is open, and nothing for the phone otherwise', () => {
    const open = { ready: true, learn: true, now: NOW + 60_000, state: asked() };
    expect(routeAgentDeviceAsk('明天九點', open)).toEqual({ kind: 'instruction', intent: 'remind_add' });
    expect(routeAgentDeviceAsk('明天九點吧', open)).toEqual({ kind: 'instruction', intent: 'remind_add' });
    // No state, nothing asked, asked too long ago, or the mind not loaded.
    expect(routeAgentDeviceAsk('明天九點', { ready: true, learn: true, now: NOW })).toBeNull();
    expect(routeAgentDeviceAsk('明天九點', { ...open, state: mind() })).toBeNull();
    expect(routeAgentDeviceAsk('明天九點', { ...open, state: null })).toBeNull();
    expect(routeAgentDeviceAsk('明天九點', { ...open, now: NOW + 6 * 60_000 })).toBeNull();
    expect(routeAgentDeviceAsk('明天九點', { ...open, ready: false })).toBeNull();
    // A sentence that is not an answer is read as it always was.
    expect(routeAgentDeviceAsk('今天有什麼課', open)).toEqual({ kind: 'read', intent: 'today' });
    expect(routeAgentDeviceAsk('幫我寫一首關於秋天的詩', open)).toBeNull();
  });

  it('is read with the state the provider holds, by the helper and by the port', () => {
    expect(agentChatRoute(value(asked()), '明天九點', NOW + 60_000)).toBe('instruction');
    expect(agentChatRoute(value(mind()), '明天九點', NOW + 60_000)).toBeNull();
    jest.spyOn(Date, 'now').mockReturnValue(NOW + 60_000);
    expect(agentDevicePort(value(asked()))?.route('明天九點')).toEqual({ kind: 'instruction', intent: 'remind_add' });
    expect(agentDevicePort(value(mind()))?.route('明天九點')).toBeNull();
  });

  it('passes what was heard on to the provider', () => {
    const heard = jest.fn();
    agentDevicePort(value(mind(), { heard }))?.heard('今天天氣如何');
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledWith('今天天氣如何');
  });
});
