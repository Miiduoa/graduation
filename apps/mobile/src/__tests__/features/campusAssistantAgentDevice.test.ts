import type { AgentAskReply } from '@campus/shared/src/agentAsk';
import type { AgentMindMemory } from '@campus/shared/src/agentLearning';
import { httpsCallable } from 'firebase/functions';
import type { NativeAgentAwarenessClient } from '../../services/agentAwareness';
import type { AgentDevicePort } from '../../services/agentPerception/types';
import { routeAgentDeviceAsk } from '../../services/agentPerception/chatRoute';
import { awarenessAccount, awarenessSnapshot } from '../agentAwarenessFixtures';
import {
  agentLearnsFromTurn,
  askCampusAssistant,
  type CampusAssistantMessage,
} from '../../features/campusAssistant';

let mockUid: string | null = 'A';
const mockCallable = jest.fn();
jest.mock('firebase/functions', () => ({ httpsCallable: jest.fn(() => mockCallable) }));
jest.mock('../../firebase', () => ({
  getAuthInstance: () => ({ currentUser: mockUid ? { uid: mockUid } : null }),
  getFunctionsInstance: () => ({}),
  isFirebaseMockMode: () => false,
}));
jest.mock('../../services/nuniAssignmentReminders', () => ({
  cancelNuniAssignmentReminder: jest.fn(), confirmNuniAssignmentReminder: jest.fn(),
}));
jest.mock('../../services/localLLMInference', () => ({
  localLLM: {
    getRuntimeAvailability: jest.fn(() => ({ available: true })),
    getSavedModelId: jest.fn(async () => null),
    isModelDownloaded: jest.fn(async () => true),
    getDownloadedModels: jest.fn(async () => ['qwen2.5-0.5b']),
    getState: jest.fn(() => ({ status: 'ready', modelId: 'qwen2.5-0.5b' })),
    loadModel: jest.fn(async () => true),
    generate: jest.fn(async () => ({ content: '本機模型的回答', tokensGenerated: 5 })),
  },
  getDefaultLocalLlmModelId: () => 'qwen2.5-0.5b',
}));
jest.mock('../../services/localCampusSemanticReads', () => ({
  resolveLocalCampusSemanticReads: jest.fn(async () => null),
}));
jest.mock('../../services/onDeviceSchoolContext', () => ({
  collectOnDeviceSchoolContext: jest.fn(async ({ schoolId, uid }: { schoolId: string; uid: string }) => ({
    ownerUid: uid,
    checkedAt: new Date('2026-12-07T09:00:00+08:00').toISOString(),
    schoolId, schoolName: '靜宜大學',
    timetable: { source: 'not-available', updatedAt: null, courses: [] },
  })),
  formatOnDeviceSchoolPrompt: jest.fn(() => '裝置端有限制的系統上下文'),
}));
const { localLLM } = require('../../services/localLLMInference');

const NOW = Date.parse('2026-12-07T09:00:00+08:00');

/** A reply the engine could give; the text echoes the sentence so a test can tell what was asked. */
function deviceAnswer(text: string, over: Partial<AgentAskReply> = {}): AgentAskReply {
  return {
    text: `這支手機的回答：${text}`,
    links: [{ label: '查看課表', href: '/timetable' }],
    suggestions: ['今天有什麼事'],
    basis: '根據這支手機上的課表',
    saved: [],
    ...over,
  };
}

/** A port routed by the real engine router; what it answers and whether it is grounded are set per test. */
function port(over: Partial<AgentDevicePort> & { learnOn?: boolean } = {}) {
  const { learnOn = false, ...rest } = over;
  const ask = jest.fn(async (text: string) => deviceAnswer(text));
  const grounded = jest.fn((_text: string) => true);
  const value = {
    ready: true,
    enabled: true,
    learn: learnOn,
    route: (text: string) => routeAgentDeviceAsk(text, { ready: true, learn: learnOn, now: NOW }),
    grounded,
    ask,
    heard: jest.fn((_text: string) => undefined),
    memoriesText: jest.fn(() => null as string | null),
    forgetAll: jest.fn(() => false),
    forgetMatching: jest.fn((_text: string) => ({ forgot: [] as string[], unsure: [] as string[] })),
    situation: jest.fn(() => null as string | null),
    ...rest,
  };
  return value as typeof value & AgentDevicePort;
}

const ask = (content: string, extra: Record<string, unknown> = {}, history: CampusAssistantMessage[] = []) =>
  askCampusAssistant({
    scope: { uid: 'A', schoolId: 'pu' },
    messages: [...history, { role: 'user', content }],
    isCurrent: () => true,
    mode: 'device',
    ...extra,
  });

beforeEach(() => {
  jest.clearAllMocks();
  mockUid = 'A';
  jest.mocked(localLLM.getState).mockReturnValue({ status: 'ready', modelId: 'qwen2.5-0.5b' });
  jest.mocked(localLLM.generate).mockResolvedValue({ content: '本機模型的回答', tokensGenerated: 5 });
  mockCallable.mockResolvedValue({ data: { content: '雲端回答', run: { status: 'completed' }, actions: [] } });
});

describe('instructions to the phone come first', () => {
  test.each(['device', 'campus'] as const)('a reminder is carried out on the phone in %s mode', async (mode) => {
    const perception = port();
    const result = await ask('提醒我明天早上八點交報告', { mode, perception });
    expect(perception.ask).toHaveBeenCalledWith('提醒我明天早上八點交報告');
    expect(result).toMatchObject({ source: 'device', tool: 'agent-device', hasActions: false,
      content: '這支手機的回答：提醒我明天早上八點交報告' });
    expect(result.agentReply).toEqual({ links: [{ label: '查看課表', href: '/timetable' }],
      suggestions: ['今天有什麼事'], basis: '根據這支手機上的課表', saved: [] });
    expect(mockCallable).not.toHaveBeenCalled();
    expect(localLLM.generate).not.toHaveBeenCalled();
  });

  test('without a port the same sentence follows the existing chain', async () => {
    const campus = await ask('提醒我明天早上八點交報告', { mode: 'campus' });
    expect(campus).toEqual({ content: '雲端回答', hasActions: false, source: 'campus' });
    // Main already treats 「幫我留意…公告」 as the account announcement-watch service.
    // Device perception only pre-empts that path when a port is ready.
    const device = await ask('幫我留意宿舍停水的公告');
    expect(device.tool).not.toBe('agent-device');
    expect(device).toMatchObject({
      source: 'device',
      tool: 'open-service',
      serviceSelection: {
        kind: 'open',
        serviceIds: ['announcement-watch'],
        announcementTopic: '宿舍停水',
      },
    });
    expect(localLLM.generate).not.toHaveBeenCalled();
  });

  test('a port that is not ready is the same as no port', async () => {
    const perception = port({ ready: false });
    const result = await ask('提醒我明天早上八點交報告', { mode: 'campus', perception });
    expect(result.source).toBe('campus');
    expect(perception.ask).not.toHaveBeenCalled();
  });

  test('an instruction is carried out even while the feature is off, so 恢復 and 提醒 still work', async () => {
    const perception = port({ enabled: false });
    const result = await ask('幫我留意宿舍停水的公告', { perception });
    expect(result.tool).toBe('agent-device');
  });

  test('an instruction wins over a platform data route', async () => {
    const perception = port();
    const result = await ask('提醒我明天早上八點交報告', {
      scope: { uid: '', schoolId: 'pu' },
      platformTimetable: { accountId: 'student', isCurrent: () => true }, perception,
    });
    expect(result.tool).toBe('agent-device');
  });

  test('a follow-up chosen with a coursework button never goes to the phone', async () => {
    const perception = port();
    await ask('提醒我明天早上八點交報告', {
      scope: { uid: '', schoolId: 'pu' },
      platformTimetable: { accountId: 'student', isCurrent: () => true },
      courseworkChoice: { reminder: 'remove', assignmentId: 'x' }, perception,
    }).catch(() => undefined);
    expect(perception.ask).not.toHaveBeenCalled();
  });

  test('a plain statement about oneself is an instruction only while learning is on', async () => {
    const off = port();
    await ask('我住在宿舍', { perception: off });
    expect(off.ask).not.toHaveBeenCalled();
    const on = port({ learnOn: true });
    const result = await ask('我住在宿舍', { perception: on });
    expect(on.ask).toHaveBeenCalledTimes(1);
    expect(result.tool).toBe('agent-device');
  });

  test('when the phone fails to carry out an instruction it says so and nothing else runs', async () => {
    const perception = port({ ask: jest.fn(async () => { throw new Error('storage'); }) });
    const result = await ask('提醒我明天早上八點交報告', { mode: 'campus', perception });
    expect(result).toMatchObject({ tool: 'agent-device', content: '這句交代這次沒有在這支手機上完成，請再說一次。' });
    expect(mockCallable).not.toHaveBeenCalled();
  });

  test('a phone answer that arrives after the account changed is dropped', async () => {
    let current = true;
    const perception = port({ ask: jest.fn(async (text: string) => {
      current = false;
      return deviceAnswer(text);
    }) });
    await expect(askCampusAssistant({ scope: { uid: 'A', schoolId: 'pu' }, mode: 'device', perception,
      isCurrent: () => current, messages: [{ role: 'user', content: '提醒我明天早上八點交報告' }] }))
      .rejects.toMatchObject({ code: 'session-changed' });
  });
});

describe('the account memory and the phone', () => {
  test('"what needs attention" is answered from the phone when it is on', async () => {
    const perception = port();
    const awareness = { scope: { accountId: awarenessAccount, schoolId: 'pu' },
      read: jest.fn().mockResolvedValue(awarenessSnapshot()), mutate: jest.fn() } satisfies NativeAgentAwarenessClient;
    const result = await ask('目前需要注意的事', { scope: { uid: '', schoolId: 'pu' },
      platformTimetable: { accountId: awarenessAccount, isCurrent: () => true }, awareness, perception });
    expect(result.tool).toBe('agent-device');
    expect(awareness.read).not.toHaveBeenCalled();
  });

  test('with the phone off, the account brief answers as before', async () => {
    const perception = port({ enabled: false });
    const awareness = { scope: { accountId: awarenessAccount, schoolId: 'pu' },
      read: jest.fn().mockResolvedValue(awarenessSnapshot()), mutate: jest.fn() } satisfies NativeAgentAwarenessClient;
    const result = await ask('目前需要注意的事', { scope: { uid: '', schoolId: 'pu' },
      platformTimetable: { accountId: awarenessAccount, isCurrent: () => true }, awareness, perception });
    expect(result.tool).toBe('agent-awareness');
    expect(perception.ask).not.toHaveBeenCalled();
  });

  test('without an account memory, 記住 is kept on the phone instead of asking to sign in', async () => {
    const without = await ask('記住：我是資工系');
    expect(without.content).toContain('請先登入');
    const perception = port();
    const result = await ask('記住：我是資工系', { perception });
    expect(result.tool).toBe('agent-device');
    expect(perception.ask).toHaveBeenCalledWith('記住：我是資工系');
  });

  test('with an account memory, 記住 goes to the account, and the memory list adds what the phone keeps', async () => {
    const now = new Date().toISOString();
    const snapshot = awarenessSnapshot({ memories: [{ id: 'mem_a', kind: 'goal', text: '完成專題',
      expiresAt: null, createdAt: now, updatedAt: now }] });
    const awareness = { scope: { accountId: awarenessAccount, schoolId: 'pu' },
      read: jest.fn().mockResolvedValue(snapshot), mutate: jest.fn().mockResolvedValue(snapshot) } satisfies NativeAgentAwarenessClient;
    const perception = port({ memoriesText: jest.fn(() => '住在宿舍') });
    const platform = { scope: { uid: '', schoolId: 'pu' },
      platformTimetable: { accountId: awarenessAccount, isCurrent: () => true }, awareness, perception };
    const listed = await ask('你記得我什麼', platform);
    expect(listed.tool).toBe('agent-awareness');
    expect(listed.content).toContain('完成專題');
    expect(listed.content).toContain('這支手機上另外記得（不會同步到其他裝置）：住在宿舍');
    await ask('記住：我是資工系', platform);
    expect(awareness.mutate).toHaveBeenCalledTimes(1);
    expect(perception.ask).not.toHaveBeenCalled();
  });

  test('clearing all memory on the account also clears what this phone remembers, once the account did', async () => {
    const now = new Date().toISOString();
    const full = awarenessSnapshot({ memories: [{ id: 'mem_a', kind: 'goal', text: '完成專題',
      expiresAt: null, createdAt: now, updatedAt: now }] });
    const account = (mutate: jest.Mock) => ({ scope: { accountId: awarenessAccount, schoolId: 'pu' },
      read: jest.fn().mockResolvedValue(full), mutate }) satisfies NativeAgentAwarenessClient;
    const route = (awareness: NativeAgentAwarenessClient, perception: AgentDevicePort) => ({ scope: { uid: '', schoolId: 'pu' },
      platformTimetable: { accountId: awarenessAccount, isCurrent: () => true }, awareness, perception });

    const cleared = jest.fn().mockResolvedValue(awarenessSnapshot({ revision: 2 }));
    const perception = port({ forgetAll: jest.fn(() => true) });
    const result = await ask('清除全部記憶', route(account(cleared), perception));
    expect(cleared).toHaveBeenCalledWith(full, { type: 'memory.clear' }, undefined);
    expect(perception.forgetAll).toHaveBeenCalledTimes(1);
    expect(result.tool).toBe('agent-awareness');
    expect(result.content).toBe('已清除這個帳號在目前校園保存的全部記憶。\n這支手機上記下的也一併清除了。');
    // The phone's own answer is not used: the account's is, with one line added.
    expect(perception.ask).not.toHaveBeenCalled();

    // Nothing was kept on the phone: nothing more is said.
    const empty = port();
    const plain = await ask('清除全部記憶', route(account(jest.fn().mockResolvedValue(awarenessSnapshot({ revision: 2 }))), empty));
    expect(empty.forgetAll).toHaveBeenCalledTimes(1);
    expect(plain.content).toBe('已清除這個帳號在目前校園保存的全部記憶。');

    // The account refused or the write was not confirmed: the phone's memory stays as it is.
    const failing = port({ forgetAll: jest.fn(() => true) });
    const failed = await ask('清除全部記憶', route(account(jest.fn().mockRejectedValue(new Error('offline'))), failing));
    expect(failing.forgetAll).not.toHaveBeenCalled();
    expect(failed.content).toContain('尚未確認這次記憶變更已完成');

    // Another memory command never clears the phone.
    const other = port({ forgetAll: jest.fn(() => true) });
    await ask('記住：我是資工系', route(account(jest.fn().mockResolvedValue(full)), other));
    expect(other.forgetAll).not.toHaveBeenCalled();
  });

  test('忘記 on the account also forgets the matching memory on this phone, and says so only when it had one', async () => {
    const snapshot = awarenessSnapshot();
    const account = () => ({ scope: { accountId: awarenessAccount, schoolId: 'pu' },
      read: jest.fn().mockResolvedValue(snapshot), mutate: jest.fn().mockResolvedValue(snapshot) }) satisfies NativeAgentAwarenessClient;
    const route = (awareness: NativeAgentAwarenessClient, perception: AgentDevicePort) => ({ scope: { uid: '', schoolId: 'pu' },
      platformTimetable: { accountId: awarenessAccount, isCurrent: () => true }, awareness, perception });

    const without = await ask('忘記：住在宿舍A棟', route(account(), port()));
    const perception = port({ forgetMatching: jest.fn(() => ({ forgot: ['住在宿舍A棟'], unsure: [] })) });
    const result = await ask('忘記：住在宿舍A棟', route(account(), perception));
    expect(perception.forgetMatching).toHaveBeenCalledWith('忘記：住在宿舍A棟');
    expect(result.tool).toBe('agent-awareness');
    expect(result.content).toBe(`${without.content}\n這支手機上記下的「住在宿舍A棟」已經忘掉了。`);
    expect(perception.ask).not.toHaveBeenCalled();
    expect(perception.forgetAll).not.toHaveBeenCalled();

    // Nothing matching on the phone: the reply is the account's alone.
    const empty = port();
    const plain = await ask('忘記：住在宿舍A棟', route(account(), empty));
    expect(empty.forgetMatching).toHaveBeenCalledTimes(1);
    expect(plain.content).toBe(without.content);

    // The account's other ways of saying it reach the phone too, in the phone's own words.
    for (const sentence of ['請幫我忘記：住在宿舍A棟', '刪除記憶：住在宿舍A棟']) {
      const polite = port({ forgetMatching: jest.fn(() => ({ forgot: ['住在宿舍A棟'], unsure: [] })) });
      const answer = await ask(sentence, route(account(), polite));
      expect(polite.forgetMatching).toHaveBeenCalledWith('忘記：住在宿舍A棟');
      expect(answer.content).toBe(`${without.content}\n這支手機上記下的「住在宿舍A棟」已經忘掉了。`);
    }

    // Several phone notes only hold the words: none was deleted, and the reply names them instead.
    const unsure = port({ forgetMatching: jest.fn(() => ({ forgot: [], unsure: ['不吃牛肉', '喜歡吃牛肉麵'] })) });
    const listed = await ask('忘記：牛肉', route(account(), unsure));
    expect(unsure.forgetMatching).toHaveBeenCalledWith('忘記：牛肉');
    expect(listed.content).toMatch(/\n這支手機上記下的內容有 2 筆相近（「不吃牛肉」、「喜歡吃牛肉麵」），沒有刪除；要刪的話，請說出其中一筆的完整內容。$/);
    expect(listed.content).not.toContain('已經忘掉了');
    // More than five are not all read out.
    const many = port({ forgetMatching: jest.fn(() => ({ forgot: [], unsure: ['甲一', '甲二', '甲三', '甲四', '甲五', '甲六'] })) });
    expect((await ask('忘記：甲', route(account(), many))).content)
      .toMatch(/\n這支手機上記下的內容有 6 筆相近（「甲一」、「甲二」、「甲三」、「甲四」、「甲五」等），沒有刪除；/);

    // Another memory command, or an account that could not be read, never forgets on the phone this way.
    const other = port({ forgetMatching: jest.fn(() => ({ forgot: ['住在宿舍A棟'], unsure: [] })) });
    await ask('把記憶「住在宿舍A棟」改成「住在宿舍B棟」', route(account(), other));
    await ask('清除全部記憶', route(account(), other));
    await ask('記住：我是資工系', route(account(), other));
    const offline = { ...account(), read: jest.fn().mockRejectedValue(new Error('offline')) };
    await ask('忘記：住在宿舍A棟', route(offline, other));
    expect(other.forgetMatching).not.toHaveBeenCalled();
  });

  test('when the account cannot be read, the phone does what it can and says the account did not change', async () => {
    const awareness = { scope: { accountId: awarenessAccount, schoolId: 'pu' },
      read: jest.fn().mockRejectedValue(new Error('offline')), mutate: jest.fn() } satisfies NativeAgentAwarenessClient;
    const perception = port();
    const result = await ask('記住：我是資工系', { scope: { uid: '', schoolId: 'pu' },
      platformTimetable: { accountId: awarenessAccount, isCurrent: () => true }, awareness, perception });
    expect(result.tool).toBe('agent-device');
    expect(result.content.startsWith('帳號端目前連不上，帳號記憶沒有變動；以下是這支手機上的結果。\n')).toBe(true);
    expect(awareness.mutate).not.toHaveBeenCalled();
  });
});

describe('questions the phone can answer from what it read', () => {
  test('a more specific branch wins over a read', async () => {
    const perception = port();
    const result = await ask('今天有哪些空堂？', { perception });
    expect(routeAgentDeviceAsk('今天有哪些空堂？', { ready: true, learn: false, now: NOW })?.kind).toBe('read');
    expect(result.tool).toBe('saved-timetable');
    expect(perception.ask).not.toHaveBeenCalled();
  });

  test('a grounded read is answered on the phone before the local model', async () => {
    const perception = port();
    const result = await ask('我今天有什麼事', { perception });
    expect(perception.ask).toHaveBeenCalledWith('我今天有什麼事');
    expect(result.tool).toBe('agent-device');
    expect(localLLM.generate).not.toHaveBeenCalled();
  });

  test('without a port the same question goes to the local model', async () => {
    const result = await ask('我今天有什麼事');
    expect(result).toEqual({ content: '本機模型的回答', hasActions: false, source: 'device' });
  });

  // With only the local model left, the phone answers even what it could not read: it says which
  // source is missing and how to connect it, which a model that has not seen it either cannot do.
  test('a read that is not grounded is still answered by the phone when only the local model is left', async () => {
    const perception = port({ grounded: jest.fn(() => false) });
    const result = await ask('我今天有什麼事', { perception });
    expect(perception.ask).toHaveBeenCalledWith('我今天有什麼事');
    expect(result.tool).toBe('agent-device');
    expect(localLLM.generate).not.toHaveBeenCalled();
  });

  test('a sentence the phone has no reading for goes to the local model as before', async () => {
    const perception = port({ grounded: jest.fn(() => false) });
    expect(routeAgentDeviceAsk('幫我寫一段自我介紹', { ready: true, learn: false, now: NOW })).toBeNull();
    const result = await ask('幫我寫一段自我介紹', { perception });
    expect(perception.ask).not.toHaveBeenCalled();
    expect(result.content).toBe('本機模型的回答');
  });

  test('a read is not answered while the feature is off', async () => {
    const perception = port({ enabled: false });
    const result = await ask('我今天有什麼事', { perception });
    expect(perception.ask).not.toHaveBeenCalled();
    expect(result.content).toBe('本機模型的回答');
  });

  test('a read that fails on the phone falls through', async () => {
    const perception = port({ ask: jest.fn(async () => { throw new Error('x'); }) });
    const result = await ask('我今天有什麼事', { perception });
    expect(result.content).toBe('本機模型的回答');
  });

  // Changed in review: the web LegacyAssistant answers a grounded read on the device before the
  // campus assistant, so the phone does too; a read that is not grounded still goes to the cloud.
  test('in campus mode only a grounded read pre-empts the campus assistant', async () => {
    const perception = port();
    const result = await ask('我今天有什麼事', { mode: 'campus', perception });
    expect(result.tool).toBe('agent-device');
    expect(mockCallable).not.toHaveBeenCalled();
    const unread = port({ grounded: jest.fn(() => false) });
    const cloud = await ask('我今天有什麼事', { mode: 'campus', perception: unread });
    expect(cloud.source).toBe('campus');
    expect(unread.grounded).toHaveBeenCalledWith('我今天有什麼事');
    expect(unread.ask).not.toHaveBeenCalled();
  });

  test('in campus mode a question about events or announcements goes to the campus assistant', async () => {
    for (const question of ['今天有什麼活動', '最近有什麼新公告']) {
      // The phone would read these as questions about the day; listing events and announcements is the
      // campus assistant's (the phone only checks announcements against what it was asked to watch).
      expect(routeAgentDeviceAsk(question, { ready: true, learn: false, now: NOW })?.kind).toBe('read');
      const perception = port();
      const result = await ask(question, { mode: 'campus', perception });
      expect(result).toEqual({ content: '雲端回答', hasActions: false, source: 'campus' });
      expect(perception.ask).not.toHaveBeenCalled();
    }
    expect(mockCallable).toHaveBeenCalledTimes(2);
    // A greeting and a question about the week are still the phone's to answer.
    for (const question of ['你好', '我這週忙嗎']) {
      const perception = port();
      const result = await ask(question, { mode: 'campus', perception });
      expect(result.tool).toBe('agent-device');
    }
    // Standing instructions that name them are still carried out on the phone.
    for (const instruction of ['幫我留意獎學金公告', '不用再留意活動了']) {
      expect(routeAgentDeviceAsk(instruction, { ready: true, learn: false, now: NOW })?.kind).toBe('instruction');
      const perception = port();
      const result = await ask(instruction, { mode: 'campus', perception });
      expect(perception.ask).toHaveBeenCalledWith(instruction);
      expect(result.tool).toBe('agent-device');
    }
    expect(mockCallable).toHaveBeenCalledTimes(2);
  });

  test('on the platform route a grounded read comes before the usage hint', async () => {
    const perception = port();
    const route = { scope: { uid: '', schoolId: 'pu' }, platformTimetable: { accountId: 'student', isCurrent: () => true } };
    const before = await ask('我今天有什麼事', route);
    expect(before.content).toContain('可以問');
    const result = await ask('我今天有什麼事', { ...route, perception });
    expect(result.tool).toBe('agent-device');
    // Not grounded either: the phone still says what it cannot see, instead of the usage hint.
    const unread = port({ grounded: jest.fn(() => false) });
    expect((await ask('我今天有什麼事', { ...route, perception: unread })).tool).toBe('agent-device');
    expect(unread.ask).toHaveBeenCalledTimes(1);
  });
});

describe('nothing from the phone reaches a model', () => {
  const history: CampusAssistantMessage[] = [
    { role: 'user', content: '先前的一般問題' },
    { role: 'assistant', content: '先前的一般回答' },
    { role: 'user', content: '我今天有什麼事 SECRET-Q' },
    { role: 'assistant', content: '手機上的私人內容 SECRET-A', tool: 'agent-device',
      agentReply: { links: [], suggestions: [], basis: '', saved: [] } },
  ];

  test.each(['device', 'campus'] as const)('a phone answer and its question are left out of %s model history', async (mode) => {
    await ask('接著說明一般安排', { mode }, history);
    const forwarded = mode === 'campus' ? mockCallable.mock.calls[0][0].messages
      : localLLM.generate.mock.calls[0][0].messages.slice(1);
    expect(JSON.stringify(forwarded)).not.toContain('SECRET');
    expect(forwarded).toEqual([
      { role: 'user', content: '先前的一般問題' },
      { role: 'assistant', content: '先前的一般回答' },
      { role: 'user', content: '接著說明一般安排' },
    ]);
  });

  test('the situation goes only into the local prompt, and only when the port offers one', async () => {
    const quiet = port();
    await ask('幫我想一下讀書計畫', { perception: quiet });
    expect(localLLM.generate.mock.calls[0][0].messages[0].content).toBe('裝置端有限制的系統上下文');
    const sharing = port({ situation: jest.fn(() => '今天 10:10 有資料庫課') });
    await ask('幫我想一下讀書計畫', { perception: sharing });
    expect(localLLM.generate.mock.calls[1][0].messages[0].content).toContain('今天 10:10 有資料庫課');
    await ask('幫我想一下讀書計畫', { mode: 'campus', perception: sharing });
    expect(JSON.stringify(mockCallable.mock.calls[0][0])).not.toContain('資料庫課');
    expect(httpsCallable).toHaveBeenCalledTimes(1);
  });
});

describe('learning from what the person said', () => {
  const on = { ready: true, enabled: true, learn: true };

  test('only after a model answered the message that was really sent', () => {
    expect(agentLearnsFromTurn({}, on, '我住在宿舍')).toBe(true);
    expect(agentLearnsFromTurn(null, on, '我住在宿舍')).toBe(false);
    expect(agentLearnsFromTurn({ tool: 'agent-device' }, on, '我住在宿舍')).toBe(false);
    expect(agentLearnsFromTurn({ tool: 'saved-timetable' }, on, '我住在宿舍')).toBe(false);
  });

  test('only with consent and while the feature is on', () => {
    expect(agentLearnsFromTurn({}, { ...on, learn: false }, '我住在宿舍')).toBe(false);
    expect(agentLearnsFromTurn({}, { ...on, enabled: false }, '我住在宿舍')).toBe(false);
    expect(agentLearnsFromTurn({}, { ...on, ready: false }, '我住在宿舍')).toBe(false);
    expect(agentLearnsFromTurn({}, null, '我住在宿舍')).toBe(false);
  });

  test('never for a sensitive category, nor for a sentence that says nothing about the person', () => {
    expect(agentLearnsFromTurn({}, on, '我有憂鬱症')).toBe(false);
    expect(agentLearnsFromTurn({}, on, '今天天氣如何')).toBe(false);
  });

  test('a sensitive statement is handed to the phone, which decides with its own rules (記住 is required)', async () => {
    const perception = port({ learnOn: true,
      ask: jest.fn(async (text: string) => deviceAnswer(text, { saved: [] as AgentMindMemory[] })) });
    const result = await ask('我有憂鬱症', { perception });
    expect(result.tool).toBe('agent-device');
    expect(result.agentReply?.saved).toEqual([]);
  });

  test('askCampusAssistant itself never learns: it reports what a phone instruction saved, nothing more', async () => {
    const saved = [{ id: 'm1', text: '就讀資工系' }] as AgentMindMemory[];
    const perception = port({ ask: jest.fn(async (text: string) => deviceAnswer(text, { saved })) });
    const result = await ask('記住：我是資工系', { perception });
    expect(result.agentReply?.saved).toEqual([{ id: 'm1', text: '就讀資工系' }]);
  });
});
