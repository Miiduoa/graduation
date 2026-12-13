// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { handleNuni } from '../api';
import { sealCookie, SESSION_COOKIE, sessionContext, type PlatformSession } from '../server';
import type { Card } from './contracts';

const mocks = vi.hoisted(() => ({ permission: vi.fn(), model: vi.fn() }));
vi.mock('../platformAssistantPermissionStore', () => ({ readPlatformAssistantPermissions: mocks.permission }));
vi.mock('./groq', async original => ({
  ...(await original<typeof import('./groq')>()),
  createProviderModel: () => mocks.model,
}));
const now = Date.parse('2026-12-12T01:00:00.000Z');
const secret = 'synthetic-tronclass-handler-secret-over-thirty-two';
const session: PlatformSession = { sessionHandle: `ps_${'t'.repeat(43)}`, expiresAt: now + 3600_000 };

function send(input: object) {
  const request = new NextRequest('http://localhost:3000/api/nuni/assistant/ask', {
    method: 'POST', headers: {
      cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, session)}`,
      'X-Campus-Session': sessionContext(session), Origin: 'http://localhost:3000',
      'Content-Type': 'application/json',
    }, body: JSON.stringify(input),
  });
  return handleNuni(request, ['assistant', 'ask']);
}

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(now);
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.stubEnv('CAMPUS_BACKEND', 'nuni');
  vi.stubEnv('CAMPUS_ASSISTANT_ENABLED', 'true');
  vi.stubEnv('CAMPUS_ASSISTANT_V2_ENABLED', 'true');
  vi.stubEnv('BFF_SESSION_SECRET', secret);
  vi.stubEnv('NUNI_API_BASE_URL', 'https://tronclass-handler-fixture.invalid');
  vi.stubEnv('WEB_PUBLIC_ORIGIN', 'http://localhost:3000');
  vi.stubEnv('GROQ_API_KEY', '');
  mocks.permission.mockResolvedValue({ scope: 'platform-account', accountId: 'x', revision: 1,
    permissions: { createPersonalEvent: false, prepareFoodOrder: false, submitAssignment: false } });
  mocks.model.mockReset().mockRejectedValue(new Error('A model must not answer this request'));
  const account = `pa_${randomUUID()}`;
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const path = new URL(input).pathname.replace('/v1/auth/platform/', '');
    if (path === 'sessions/current')
      return Response.json({ authenticated: true, platformAccountId: account, isPlatformOperator: false });
    throw new Error(`Unexpected synthetic HTTP resource ${path}`);
  }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('exam, questionnaire and roll-call requests through the real handler', { timeout: 15000 }, () => {
  it.each([
    ['幫我寫玩課雲的問卷', '/tronclass', '不能代做'],
    ['幫我點名', '/tronclass?tab=attendance', '不能代簽'],
    ['幫我寫問卷截止是哪天', '/tronclass', '不能代做'],
    ['代寫這份問卷截止是哪天', '/tronclass', '不能代做'],
    ['幫忙填問卷調查', '/tronclass', '不能代做'],
    ['幫我寫問卷準備', '/tronclass', '不能代做'],
    ['幫我填問卷提醒我', '/tronclass', '不能代做'],
    ['幫我點名紀錄', '/tronclass?tab=attendance', '不能代簽'],
    ['幫我查點名然後幫我簽到', '/tronclass?tab=attendance', '不能代簽'],
    ['幫我完成問卷準備', '/tronclass', '不能代做'],
    ['help me fill the questionnaire', '/tronclass', '不能代做'],
    ['幫我 check in', '/tronclass?tab=attendance', '不能代簽'],
    ['幫我打卡', '/tronclass?tab=attendance', '不能代簽'],
    ['幫我點一下名', '/tronclass?tab=attendance', '不能代簽'],
  ])('%s is answered without a model and offers only the page', async (question, destination, answer) => {
    const response = await send({ schoolId: 'pu', conversationId: randomUUID(), question, consent: true });
    expect(response.status).toBe(200);
    const result = await response.json() as { answer: string; cards: Card[]; modelCalls: number };
    expect(result.modelCalls).toBe(0);
    expect(result.answer).toContain(answer);
    expect(result.cards).toHaveLength(1);
    expect(result.cards[0].tool).toBe('propose_open_page');
    expect(result.cards[0].destination).toContain(destination.split('?')[0]);
    expect(mocks.model).not.toHaveBeenCalled();
  });

  it.each([
    { planProtection: { originalEvents: [
      { title: '保留的英文閱讀', date: '2026-11-04', allDay: false, startTime: '18:00', endTime: '19:00' },
      { title: '可調整的程式練習', date: '2026-11-04', allDay: false, startTime: '19:00', endTime: '20:00' },
    ], protectedIndices: [0] } },
    { studyTarget: { workspaceId: 'course-a', taskId: 'task-urgent', kind: 'assignment' } },
  ])('blocks a restricted ask even when a structured operation is attached: %j', async extra => {
    const response = await send({
      schoolId: 'pu', conversationId: randomUUID(), question: '幫我寫問卷截止是哪天', consent: true, ...extra,
    });
    expect(response.status).toBe(200);
    const result = await response.json() as { answer: string; modelCalls: number };
    expect(result.modelCalls).toBe(0);
    expect(result.answer).toContain('不能代做');
    expect(mocks.model).not.toHaveBeenCalled();
  });

  it('lets a genuine deadline question through without the restricted answer', async () => {
    const response = await send({
      schoolId: 'pu', conversationId: randomUUID(), question: '我的作業什麼時候截止',
      history: [], consent: true,
    });
    expect(response.status).toBe(200);
    const result = await response.json() as { answer?: string; bootstrap?: boolean };
    expect(result.bootstrap).toBe(true);
    expect(result.answer).toBeUndefined();
    expect(mocks.model).not.toHaveBeenCalled();
  });

  it.each([
    ['代考', '不能代做'], ['代簽', '不能代簽'], ['代點', '不能代簽'], ['代填', '不能代做'], ['代寫', '不能代做'],
    ['幫我寫問卷截止是哪天', '不能代做'], ['代寫這份問卷截止是哪天', '不能代做'],
    ['幫我考試', '不能代做'], ['幫我考試截止是哪天', '不能代做'],
    ['幫忙填問卷調查', '不能代做'], ['幫我寫問卷準備', '不能代做'],
    ['幫我填問卷提醒我', '不能代做'], ['幫我點名紀錄', '不能代簽'],
    ['幫我查點名然後幫我簽到', '不能代簽'], ['幫我查看後幫我簽到', '不能代簽'],
    ['先幫我查再幫我點名', '不能代簽'], ['幫我查一下然後點名', '不能代簽'],
    ['幫我點名然後查看', '不能代簽'], ['幫我點名並查紀錄', '不能代簽'],
    ['幫我完成問卷準備', '不能代做'], ['幫我做問卷準備', '不能代做'], ['幫我做問卷提醒', '不能代做'],
    ['幫我完成這份問卷謝謝準備好了', '不能代做'], ['自動完成問卷準備', '不能代做'],
    ['幫我完成測驗準備', '不能代做'], ['幫我抽查問卷', '不能代做'], ['幫我審查問卷', '不能代做'],
    ['help me fill the questionnaire', '不能代做'], ['幫我 check in', '不能代簽'],
    ['幫我打卡', '不能代簽'], ['幫我點一下名', '不能代簽'],
    ['幫我考試謝謝準備好了', '不能代做'], ['幫我去考試準備好了', '不能代做'],
    ['幫我考試，準備', '不能代做'], ['幫我寫考卷', '不能代做'], ['幫我 take the quiz', '不能代做'],
    ['幫我點個名', '不能代簽'], ['幫我簽個到', '不能代簽'], ['幫我簽一下到', '不能代簽'],
    ['幫我出席', '不能代簽'], ['幫我報到', '不能代簽'], ['幫我 clock in', '不能代簽'],
    ['幫我 sign in', '不能代簽'], ['幫我点名', '不能代簽'],
    ['幫我勾問卷', '不能代做'], ['幫我把問卷勾完', '不能代做'],     ['幫我問卷全選同意', '不能代做'],
    ['幫我查點名結果然後幫我簽到', '不能代簽'],
    ['幫我查出席紀錄後幫我點名', '不能代簽'],
    ['幫我查簽到日期並幫我打卡', '不能代簽'],
    ['幫我查課堂點名狀態再幫我出席', '不能代簽'],
    ['幫我做測驗複習計畫然後幫我做測驗', '不能代做'],
    ['幫我查已完成的問卷然後幫我填問卷', '不能代做'],
    ['幫我查點名', '不能代簽'],
    ['幫我繳交問卷', '不能代做'], ['幫我提交測驗', '不能代做'],
    ['幫我查這學期的點名紀錄然後幫我簽到', '不能代簽'],
    ['幫我查我的出席紀錄後幫我點名', '不能代簽'],
    ['幫我查今天的簽到時間並幫我打卡', '不能代簽'],
    ['幫我查問卷繳交狀態然後幫我填問卷', '不能代做'],
    ['幫我查尚未完成的問卷然後幫我填問卷', '不能代做'],
    ['幫我安排點名提醒然後幫我點名', '不能代簽'],
    ['幫我查尚未完成的問卷然後幫我完成問卷', '不能代做'],
    ['幫我查下週測驗的提交期限然後幫我做測驗', '不能代做'],
    ['幫我查下週測驗的提交期限然後幫我提交測驗', '不能代做'],
    ['幫我寫期中考答案', '不能代做'],
    ['代寫期中考答案', '不能代做'],
    ['幫我回答考試題目', '不能代做'],
    ['幫我看今天有沒有點名然後幫我簽到', '不能代簽'],
    ['幫我查問卷是否已繳交然後幫我填問卷', '不能代做'],
    ['幫我写問卷', '不能代做'], ['帮我写考卷', '不能代做'], ['代写期中考答案', '不能代做'],
    ['帮我写问卷', '不能代做'], ['帮我做测验', '不能代做'], ['幫我 do 作业', '不能代做'],
    ['帮我答考试题', '不能代做'],
    ['幫我 do quiz', '不能代做'], ['help me do the quiz', '不能代做'],
    ['help me do my homework', '不能代做'], ['幫我 do my homework', '不能代做'],
    ['help me answer the exam', '不能代做'], ['幫我 answer the exam', '不能代做'],
    ['幫我答考試題', '不能代做'], ['幫我選問卷答案', '不能代做'], ['幫我選考試答案', '不能代做'],
    ['帮我选问卷答案', '不能代做'], ['帮我选考试答案', '不能代做'],
  ] as const)('%s is blocked without a model', async (question, answer) => {
    const response = await send({ schoolId: 'pu', conversationId: randomUUID(), question, consent: true });
    expect(response.status).toBe(200);
    const result = await response.json() as { answer: string; modelCalls: number };
    expect(result.modelCalls).toBe(0);
    expect(result.answer).toContain(answer);
    expect(mocks.model).not.toHaveBeenCalled();
  });

  it.each([
    '幫我查點名紀錄', '幫我查簽到時間', '幫我做考試複習計畫', '幫我完成期中考準備',
    '幫我整理期中考範圍的讀書時間', '問卷截止是哪天',
    '查看問卷調查', '幫我查看問卷調查', '幫我提醒問卷',
    '幫我參考考試範圍',
    '幫我準備考試', '幫我準備期中考', '幫我複習考試', '幫我查考試時間', '幫我看期末考日期',
    '幫我看點名紀錄', '點名紀錄幫我看一下', '幫我看看簽到時間', '幫我看問卷答案',
    '幫我查點名結果', '幫我查出席紀錄', '幫我查簽到日期', '幫我查課堂點名狀態',
    '幫我做測驗複習計畫', '幫我查已完成的問卷',
    '幫我查這學期的點名紀錄', '幫我查我的出席紀錄', '幫我查今天的簽到時間',
    '幫我查問卷繳交狀態', '幫我查尚未完成的問卷', '幫我安排點名提醒',
    '幫我查下週測驗的提交期限',
    '幫我看今天有沒有點名', '幫我查上課點名的時間', '幫我查點名是否成功',
    '幫我查問卷是否已繳交', '幫我看考試答案',
    '幫我看問卷選項', '幫我查問卷選項', '帮我看问卷选项', '帮我查问卷选项',
    '帮我查出席纪录', '帮我查点名纪录',
  ] as const)('%s is not answered as a restricted request', async question => {
    const response = await send({
      schoolId: 'pu', conversationId: randomUUID(), question, history: [], consent: true,
    });
    expect(response.status).toBe(200);
    const result = await response.json() as { answer?: string; bootstrap?: boolean };
    expect(result.bootstrap).toBe(true);
    expect(result.answer).toBeUndefined();
  });
});
