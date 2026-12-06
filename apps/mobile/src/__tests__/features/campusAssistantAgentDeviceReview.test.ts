import type { AgentAskReply } from '@campus/shared/src/agentAsk';
import type { AgentDevicePort } from '../../services/agentPerception/types';
import { routeAgentDeviceAsk } from '../../services/agentPerception/chatRoute';
import {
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
    memoriesText: jest.fn(() => null as string | null),
    forgetAll: jest.fn(() => false),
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

/**
 * Review of where a sentence goes once "nuni 注意到" is on the phone, against the web host
 * (apps/web LegacyAssistant.tsx and features/nuni/Assistant.tsx) and against what the existing
 * chain already answers.
 */
const platformRoute = { scope: { uid: '', schoolId: 'pu' }, platformTimetable: { accountId: 'student', isCurrent: () => true } };

describe('sentences that must go to the phone', () => {
  test.each([
    '幫我留意獎學金公告',
    '明天早上八點提醒我帶學生證',
    '記住我不吃牛肉',
    '先不要提醒我兩小時',
  ])('the instruction %s is carried out on the phone in both modes and on both routes', async (sentence) => {
    for (const extra of [{ mode: 'device' }, { mode: 'campus' }, platformRoute]) {
      const perception = port();
      const result = await ask(sentence, { ...extra, perception });
      expect({ sentence, extra, tool: result.tool }).toEqual({ sentence, extra, tool: 'agent-device' });
      expect(perception.ask).toHaveBeenCalledWith(sentence);
    }
    expect(mockCallable).not.toHaveBeenCalled();
    expect(localLLM.generate).not.toHaveBeenCalled();
  });

  test.each(['你在留意什麼', '我有哪些提醒'])('%s is answered by the phone in device mode', async (sentence) => {
    const perception = port();
    const result = await ask(sentence, { perception });
    expect(result.tool).toBe('agent-device');
  });

  // The web LegacyAssistant answers a grounded read on the device before calling the campus
  // assistant; only the device knows its own reminders, watches and what it read.
  test.each(['你在留意什麼', '我有哪些提醒'])('%s is answered by the phone in campus mode too, without calling the cloud', async (sentence) => {
    const perception = port();
    const result = await ask(sentence, { mode: 'campus', perception });
    expect(result.tool).toBe('agent-device');
    expect(mockCallable).not.toHaveBeenCalled();
  });

  test('in campus mode a read the phone has not really read still goes to the campus assistant', async () => {
    const perception = port({ grounded: jest.fn(() => false) });
    const result = await ask('我今天有什麼事', { mode: 'campus', perception });
    expect(result.source).toBe('campus');
    expect(perception.ask).not.toHaveBeenCalled();
  });

  test('in campus mode a read is not answered on the phone while the feature is off', async () => {
    const perception = port({ enabled: false });
    const result = await ask('我有哪些提醒', { mode: 'campus', perception });
    expect(result.source).toBe('campus');
    expect(perception.ask).not.toHaveBeenCalled();
  });
});

describe('sentences the phone must leave to the existing chain', () => {
  // Each answer must be exactly what the chain gives without the phone.
  test.each([
    '圖書館幾點開？',
    '圖書館今天開到幾點',
    '王老師的研究室在哪',
    '怎麼匯入課表',
    '把明天的行程改到下午三點',
    '幫我把週五的讀書會改到七點',
    '今天天氣如何',
    '講個笑話',
    '學校的提醒事項在哪裡看？',
    '學校會寄繳費提醒嗎？',
    '提醒功能怎麼用？',
    '選課提醒是什麼時候？',
    '提醒我',
    '繳費期限是什麼時候',
    '查今天有沒有行程撞課',
    '你能做什麼？',
    '我有幾則未讀',
  ])('%s', async (sentence) => {
    for (const mode of ['device', 'campus'] as const) {
      jest.clearAllMocks();
      const without = await ask(sentence, { mode }).catch((error: unknown) => ({ error: String(error) }));
      const perception = port({ learnOn: false });
      const withPort = await ask(sentence, { mode, perception }).catch((error: unknown) => ({ error: String(error) }));
      expect(perception.ask).not.toHaveBeenCalled();
      expect({ sentence, mode, withPort }).toEqual({ sentence, mode, withPort: without });
    }
  });

  test('a more specific branch keeps a sentence that the phone would also read', async () => {
    const perception = port();
    const result = await ask('今天有哪些空堂？', { mode: 'device', perception });
    expect(result.tool).toBe('saved-timetable');
    expect(perception.ask).not.toHaveBeenCalled();
  });
});

describe('finding time for something', () => {
  // The engine never calls these "grounded": on the web a conversation that can put the block on
  // the calendar takes them first. The phone's local model can do neither, so the phone answers.
  test.each(['幫我安排時間完成「期末報告」', '幫我在這週找時間：考過多益 800'])(
    '%s is answered by the phone, not made up by the local model',
    async (sentence) => {
      const perception = port({ grounded: jest.fn(() => false) });
      const result = await ask(sentence, { perception });
      expect(result.tool).toBe('agent-device');
      expect(localLLM.generate).not.toHaveBeenCalled();
    },
  );

  test('not while the feature is off', async () => {
    const perception = port({ enabled: false, grounded: jest.fn(() => false) });
    const result = await ask('幫我安排時間完成「期末報告」', { perception });
    expect(result.content).toBe('本機模型的回答');
    expect(perception.ask).not.toHaveBeenCalled();
  });

  test('on the platform route the plan branch keeps it', async () => {
    const perception = port({ grounded: jest.fn(() => false) });
    const result = await ask('幫我安排時間完成「期末報告」', { ...platformRoute, perception });
    expect(result.tool).toBe('campus-plan');
    expect(perception.ask).not.toHaveBeenCalled();
  });

  test('in campus mode it still goes to the campus assistant', async () => {
    const perception = port({ grounded: jest.fn(() => false) });
    const result = await ask('幫我安排時間完成「期末報告」', { mode: 'campus', perception });
    expect(result.source).toBe('campus');
    expect(perception.ask).not.toHaveBeenCalled();
  });
});
