import type { AgentAskReply } from '@campus/shared/src/agentAsk';
import type { AgentDevicePort } from '../../services/agentPerception/types';
import type { CourseworkRead } from '../../features/nuniCourseworkFollowUp';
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

/**
 * Two flows that were here before the phone had reminders of its own take a reminder sentence typed
 * right after a list of assignments: that assignment's reminder follows its deadline and whether the
 * work was handed in. A sentence about the list stays theirs; one that names something else, or
 * comes with no list in front, is the phone's.
 */
describe('a reminder asked right after a list of assignments', () => {
  const stamp = '2026-11-05T01:45:00Z';
  const row = { id: 'a', title: '設計報告', state: 'open' as const, submittedAt: null, dueAt: '2026-11-07T12:00:00+08:00' };
  const listed: CourseworkRead = {
    checkedAt: stamp,
    anchor: { uid: '', owner: 'nuni:student', schoolId: 'pu', updatedAt: null, classes: [{
      courseId: 'manual:db', name: '資料庫', room: '任垣 210', date: '2026-11-05', term: '115|1',
      startTime: '10:10', endTime: '12:00',
    }] },
    result: { kind: 'assignments', workspace: { id: 'linked', title: '資料庫' }, limited: true,
      assignments: [row, { ...row, id: 'b', title: '讀書心得' }] },
  };
  const afterList = (content: string, perception: AgentDevicePort) => ask(content, { ...platformRoute, perception },
    [{ role: 'assistant', content: '課程作業', courseworkRead: listed }]);

  describe('a class\'s coursework', () => {
    beforeEach(() => jest.spyOn(Date, 'now').mockReturnValue(Date.parse(stamp)));
    afterEach(() => jest.restoreAllMocks());

    test.each([
      ['提醒我交第二份', { action: 'set', step: 'review', ids: ['b'] }],
      ['提醒我交設計報告', { action: 'set', step: 'review', ids: ['a'] }],
      ['提醒我交這份作業', { action: 'set', step: 'choose', ids: ['a', 'b'] }],
      ['請幫我提醒我要交作業', { action: 'set', step: 'choose', ids: ['a', 'b'] }],
      ['取消這份作業的提醒', { action: 'remove', step: 'choose', ids: ['a', 'b'] }],
      ['取消提醒', { action: 'remove', step: 'choose', ids: ['a', 'b'] }],
      ['取消讀書心得的提醒', { action: 'remove', step: 'cancel-review', ids: ['b'] }],
      // Said with 提醒 as a noun, it is the same request.
      ['設定提醒', { action: 'set', step: 'choose', ids: ['a', 'b'] }],
      ['幫我設提醒', { action: 'set', step: 'choose', ids: ['a', 'b'] }],
      ['幫我設定作業提醒', { action: 'set', step: 'choose', ids: ['a', 'b'] }],
      ['設一個作業截止提醒', { action: 'set', step: 'choose', ids: ['a', 'b'] }],
    ])('「%s」 is about the list, and the list answers it', async (sentence, view) => {
      const perception = port();
      const result = await afterList(sentence, perception);
      expect(result.courseworkRead?.view).toMatchObject({ kind: 'reminder', ...view });
      expect(result.tool).toBeUndefined();
      expect(perception.ask).not.toHaveBeenCalled();
      expect(localLLM.generate).not.toHaveBeenCalled();
    });

    test.each([
      '提醒我交報告，明天早上八點',
      '提醒我交第二份，明天早上八點',
      '明天早上八點提醒我交第二份',
      '取消吃藥的提醒',
      '取消所有提醒',
    ])('「%s」 names what is not on the list, so the phone carries it out', async (sentence) => {
      const perception = port();
      const result = await afterList(sentence, perception);
      expect(perception.ask).toHaveBeenCalledWith(sentence);
      expect(result).toMatchObject({ source: 'device', tool: 'agent-device', content: `這支手機的回答：${sentence}` });
      expect(result.courseworkRead).toBeUndefined();
    });

    test('with no list in front the same words are the phone\'s', async () => {
      const perception = port();
      for (const sentence of ['提醒我交第二份', '取消提醒', '取消這份作業的提醒']) {
        expect((await ask(sentence, { ...platformRoute, perception })).tool).toBe('agent-device');
        // A reply that listed nothing is no list either.
        expect((await ask(sentence, { ...platformRoute, perception },
          [{ role: 'assistant', content: '好，明天 08:00 提醒你。' }])).tool).toBe('agent-device');
      }
      expect(perception.ask).toHaveBeenCalledTimes(6);
    });

    test.each([
      { kind: 'unlinked' as const },
      { kind: 'unavailable' as const },
      { kind: 'changed' as const },
    ])('a coursework reply that listed nothing ($kind) is no list: the words are the phone\'s', async (result) => {
      const perception = port();
      const empty: CourseworkRead = { ...listed, result };
      for (const sentence of ['提醒我交作業', '提醒我交這份作業', '取消提醒', '設定提醒']) {
        const answered = await ask(sentence, { ...platformRoute, perception }, [{ role: 'assistant', content: '課程作業', courseworkRead: empty }]);
        expect(answered).toMatchObject({ tool: 'agent-device', content: `這支手機的回答：${sentence}` });
      }
      expect(perception.ask).toHaveBeenCalledTimes(4);
    });

    test.each([
      // Nothing is still open: the reply showed no row, though the class has work that was handed in.
      ['nothing still open', { ...listed,
        result: { ...listed.result, assignments: [{ ...row, submittedAt: '2026-11-04T03:00:00Z' }] },
        view: { kind: 'priority' as const, ids: [], message: '這次查到的作業裡，沒有仍收件的待繳作業。' } }],
      ['no assignment at all', { ...listed, result: { ...listed.result, assignments: [] } }],
    ] satisfies [string, CourseworkRead][])('a coursework reply that showed no row (%s) is no list: the words are the phone\'s', async (_name, empty) => {
      const perception = port();
      for (const sentence of ['提醒我交作業', '提醒我交這份作業', '提醒我交第二份', '取消提醒', '取消這份作業的提醒', '設定提醒']) {
        const answered = await ask(sentence, { ...platformRoute, perception }, [{ role: 'assistant', content: '課程作業', courseworkRead: empty }]);
        expect(answered).toMatchObject({ tool: 'agent-device', content: `這支手機的回答：${sentence}` });
        expect(answered.courseworkRead).toBeUndefined();
      }
      expect(perception.ask).toHaveBeenCalledTimes(6);
    });

    test('a title on the list is still the list\'s, whichever rows the reply showed', async () => {
      const perception = port();
      // Only the second row was shown; the first is named by its title.
      const shown: CourseworkRead = { ...listed, view: { kind: 'priority', ids: ['b'], message: '先交這一份。' } };
      const result = await ask('提醒我交設計報告', { ...platformRoute, perception }, [{ role: 'assistant', content: '課程作業', courseworkRead: shown }]);
      expect(result.courseworkRead?.view).toMatchObject({ kind: 'reminder', action: 'set', step: 'review', ids: ['a'] });
      // "This one" is the row that was shown.
      const one = await ask('提醒我交這份作業', { ...platformRoute, perception }, [{ role: 'assistant', content: '課程作業', courseworkRead: shown }]);
      expect(one.courseworkRead?.view).toMatchObject({ kind: 'reminder', action: 'set', step: 'review', ids: ['b'] });
      expect(perception.ask).not.toHaveBeenCalled();
    });

    test('「先不用提醒」 while a reminder is being reviewed turns that reminder down, and is the phone\'s anywhere else', async () => {
      const perception = port();
      const review = await afterList('提醒我交第二份', perception);
      expect(review.courseworkRead?.view).toMatchObject({ kind: 'reminder', action: 'set', step: 'review', ids: ['b'] });
      const reviewing: CampusAssistantMessage[] = [{ role: 'assistant', content: review.content, courseworkRead: review.courseworkRead }];
      for (const sentence of ['先不用提醒', '不要提醒', '不用提醒我了', '先不用設定提醒', '放棄設定', '先不用了']) {
        const declined = await ask(sentence, { ...platformRoute, perception }, reviewing);
        expect(declined.courseworkRead?.view).toMatchObject({ kind: 'reminder', step: 'result', message: '已放棄這次設定。' });
        expect(declined.tool).toBeUndefined();
      }
      expect(perception.ask).not.toHaveBeenCalled();
      // With only the list in front nothing was proposed: the same words ask the phone for quiet.
      expect(await afterList('先不用提醒', perception)).toMatchObject({ tool: 'agent-device', content: '這支手機的回答：先不用提醒' });
      // A span of quiet is never about one reminder.
      expect(await ask('先不要提醒我兩小時', { ...platformRoute, perception }, reviewing)).toMatchObject({ tool: 'agent-device' });
      // Where a cancellation is being confirmed the words could mean either, so they stay with the phone.
      const cancelling = await afterList('取消讀書心得的提醒', perception);
      expect(cancelling.courseworkRead?.view).toMatchObject({ step: 'cancel-review' });
      expect(await ask('不要提醒', { ...platformRoute, perception },
        [{ role: 'assistant', content: cancelling.content, courseworkRead: cancelling.courseworkRead }])).toMatchObject({ tool: 'agent-device' });
    });

    test('a list read for another account is not this conversation\'s list to continue', async () => {
      const perception = port();
      // Without the platform account the coursework flow does not exist, so the phone answers.
      const result = await ask('提醒我交第二份', { perception },
        [{ role: 'assistant', content: '課程作業', courseworkRead: listed }]);
      expect(result.tool).toBe('agent-device');
    });
  });

  describe('deadlines read from the campus', () => {
    const source = (groupId: string) => ({ kind: 'group-assignment' as const, groupId, assignmentId: 'midterm' });
    const items = [
      { groupName: '資料庫管理', title: '期中報告', dueAt: '2026-12-10T05:30:00Z', source: source('management') },
      { groupName: '資料庫設計', title: '期中報告', dueAt: '2026-12-09T04:00:00Z', source: source('design') },
    ];
    const snapshot = () => ({ userId: 'A', schoolId: 'pu', checkedAt: new Date().toISOString(),
      assignments: { status: 'available' as const, count: items.length, items },
      announcements: { status: 'available' as const, items: [] }, schedule: { status: 'unavailable' as const, count: null } });

    test('「設定提醒」 continues the list, and a reminder with a time of its own is the phone\'s', async () => {
      jest.useFakeTimers({ now: new Date(NOW) });
      try {
        jest.mocked(localLLM.getRuntimeAvailability).mockReturnValue({ available: false });
        const perception = port();
        const senseSnapshot = snapshot();
        const opening = '資料庫的期中報告什麼時候交？';
        const first = await ask(opening, { senseSnapshot, perception });
        expect(first.assignmentRead?.items).toEqual([items[1], items[0]]);
        const history: CampusAssistantMessage[] = [{ role: 'user', content: opening },
          { role: 'assistant', content: first.content, assignmentRead: first.assignmentRead }];
        for (const sentence of ['幫我設提醒', '設定提醒', '提醒我交這份作業', '提醒我', '設定作業提醒', '幫我設定作業提醒', '幫我設作業截止提醒', '設定截止提醒', '設一個提醒']) {
          const result = await ask(sentence, { senseSnapshot, perception }, history);
          expect(result.content).toContain('要為哪一份作業設定提醒');
          expect(result.assignmentRead?.reviewReminder).toBe(true);
        }
        expect(perception.ask).not.toHaveBeenCalled();
        const own = await ask('提醒我明天早上八點交報告', { senseSnapshot, perception }, history);
        expect(own).toMatchObject({ tool: 'agent-device', content: '這支手機的回答：提醒我明天早上八點交報告' });
        // With no list in front, 「設定提醒」 asks the phone for one of its own.
        expect((await ask('設定提醒', { senseSnapshot, perception })).tool).toBe('agent-device');
        expect(localLLM.generate).not.toHaveBeenCalled();
      } finally {
        jest.mocked(localLLM.getRuntimeAvailability).mockReturnValue({ available: true });
        jest.useRealTimers();
      }
    });

    test('a place on the list names the assignment, and a list that showed nothing is no list', async () => {
      jest.useFakeTimers({ now: new Date(NOW) });
      try {
        jest.mocked(localLLM.getRuntimeAvailability).mockReturnValue({ available: false });
        const perception = port();
        const senseSnapshot = snapshot();
        const opening = '資料庫的期中報告什麼時候交？';
        const first = await ask(opening, { senseSnapshot, perception });
        expect(first.assignmentRead?.items).toEqual([items[1], items[0]]);
        const history: CampusAssistantMessage[] = [{ role: 'user', content: opening },
          { role: 'assistant', content: first.content, assignmentRead: first.assignmentRead }];
        // The second on the list, with the reminder asked for in the same breath.
        for (const sentence of ['提醒我交第二份', '提醒我交第二份作業', '請幫我提醒我要交第2份']) {
          const result = await ask(sentence, { senseSnapshot, perception }, history);
          expect(result.assignmentRead).toMatchObject({ items: [items[0]], reviewReminder: true });
          expect(result.content).toContain('資料庫管理｜期中報告');
          expect(result.tool).not.toBe('agent-device');
        }
        // A place the list does not have is said so; the phone is not asked to remind of "交第五份".
        const beyond = await ask('提醒我交第五份', { senseSnapshot, perception }, history);
        expect(beyond.content).toBe('上次只列出 2 筆作業，請選擇清單內的編號。');
        expect(perception.ask).not.toHaveBeenCalled();
        // With a time of its own the sentence is the phone's.
        const timed = await ask('提醒我交第二份，明天早上八點', { senseSnapshot, perception }, history);
        expect(timed).toMatchObject({ tool: 'agent-device', content: '這支手機的回答：提醒我交第二份，明天早上八點' });
        // A reply that listed nothing leaves nothing "this one" could be: the phone asks when.
        const nothing: CampusAssistantMessage[] = [{ role: 'user', content: opening },
          { role: 'assistant', content: '沒有符合的待交作業。', assignmentRead: { ...first.assignmentRead!, items: [] } }];
        for (const sentence of ['提醒我交作業', '提醒我交這份作業', '設定提醒', '提醒我交第二份']) {
          const result = await ask(sentence, { senseSnapshot, perception }, nothing);
          expect(result).toMatchObject({ tool: 'agent-device', content: `這支手機的回答：${sentence}` });
        }
        expect(localLLM.generate).not.toHaveBeenCalled();
      } finally {
        jest.mocked(localLLM.getRuntimeAvailability).mockReturnValue({ available: true });
        jest.useRealTimers();
      }
    });

    test('a reminder "for assignments" or "for class" is never a phone alarm named after the kind', async () => {
      jest.useFakeTimers({ now: new Date(NOW) });
      try {
        const perception = port();
        const senseSnapshot = snapshot();
        for (const sentence of ['幫我設定作業提醒', '設定作業提醒', '幫我設作業截止提醒', '設定截止提醒', '幫我設定截止提醒', '幫我設定上課提醒']) {
          expect(perception.route(sentence)).toBeNull();
          // With no list in front the chain that was there before answers, on the phone or in the cloud.
          expect((await ask(sentence, { senseSnapshot, perception })).tool).not.toBe('agent-device');
          expect(await ask(sentence, { senseSnapshot, perception, mode: 'campus' })).toMatchObject({ source: 'campus', content: '雲端回答' });
        }
        expect((await ask('設定作業提醒', { senseSnapshot, perception })).content).toBe('請先查詢待交作業，選定要提醒的那一份，再確認提醒時間。');
        expect(perception.ask).not.toHaveBeenCalled();
        // Said with a task of its own, it is the phone's as before.
        expect((await ask('幫我設定吃藥提醒', { senseSnapshot, perception })).tool).toBe('agent-device');
      } finally {
        jest.useRealTimers();
      }
    });
  });
});

describe('a question the phone left open', () => {
  /** A port that reads sentences the way the provider does once it has asked "要什麼時候提醒你？". */
  const asking = () => port({
    route: (text: string) => routeAgentDeviceAsk(text, {
      ready: true, learn: false, now: NOW + 60_000, state: { asked: { text: '交作業', repeat: null, at: NOW } },
    }),
  });

  test('a time said by itself is the phone\'s to carry out, in either mode', async () => {
    for (const extra of [{}, { mode: 'campus' as const }, platformRoute]) {
      const perception = asking();
      const result = await ask('明天九點', { ...extra, perception });
      expect(result).toMatchObject({ source: 'device', tool: 'agent-device', content: '這支手機的回答：明天九點' });
      expect(mockCallable).not.toHaveBeenCalled();
      expect(localLLM.generate).not.toHaveBeenCalled();
    }
    // With nothing asked the same words are not for the phone.
    const idle = port();
    expect(idle.route('明天九點')).toBeNull();
    expect((await ask('明天九點', { perception: idle })).tool).not.toBe('agent-device');
    expect(idle.ask).not.toHaveBeenCalled();
  });

  test('every sentence is told to the phone first, as it was typed, so that it can close its question', async () => {
    for (const sentence of ['明天九點', '幫我寫一首關於秋天的詩', '今天有什麼課', '提醒我明天早上八點交報告']) {
      const perception = asking();
      await ask(sentence, { perception });
      expect(perception.heard).toHaveBeenCalledTimes(1);
      expect(perception.heard).toHaveBeenCalledWith(sentence);
      if (perception.ask.mock.calls.length)
        expect(perception.heard.mock.invocationCallOrder[0]).toBeLessThan(perception.ask.mock.invocationCallOrder[0]);
    }
    // In campus mode as well: what goes to the cloud is not an answer to the phone.
    const perception = asking();
    await ask('幫我寫一首關於秋天的詩', { mode: 'campus', perception });
    expect(perception.heard).toHaveBeenCalledWith('幫我寫一首關於秋天的詩');
  });
});
