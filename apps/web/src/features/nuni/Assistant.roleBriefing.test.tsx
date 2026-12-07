import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { resolveAssistantRoleBriefing } from '@campus/shared/src/assistantRoleBriefing';
import type { AssistantRoleProfileId } from '@campus/shared/src/assistantRoleProfiles';
import { Assistant } from './Assistant';
import { browserRequest } from './Session';
import type { V2Card } from './assistant/types';

const state = vi.hoisted(() => ({ account: 'alice', context: 'a'.repeat(43), school: 'pu' }));
vi.mock('@/lib/useAssistantWorkContexts', () => import('@/test/assistantWorkContexts'));
vi.mock('./Session', () => ({
  browserRequest: vi.fn(),
  useNuniSession: () => ({ loading: false, error: '', pendingLogout: false,
    session: { context: state.context, platformAccountId: state.account } }),
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => ({ status: 'ready', schoolId: state.school }),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));

const question = '整理今天的工作';
const profiles: AssistantRoleProfileId[] = ['student', 'teacher', 'merchant', 'club', 'school', 'platform'];
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
const result = (profileId: AssistantRoleProfileId) => ({
  version: 2, answer: '已核對本人資料，沒有新增行程。', dataRead: true, modelCalls: 0,
  roleBriefing: { version: 1, profileId, date: '2026-12-03' }, cards: [],
  steps: [{ name: 'get_calendar', status: 'ok', summary: '已讀取個人行程' }],
  taskPlan: { version: 1, steps: [{ id: 'calendar', label: '核對個人行程', serviceId: 'calendar',
    dependsOn: [], status: 'completed', summary: '本人今日行程摘要' }] },
});
const calendarCard = (): V2Card => ({
  tool: 'propose_personal_event', token: 'original-signed-card', mutationId: 'original-event',
  schoolId: 'pu', destination: '個人行事曆',
  args: { title: '原本的備課時間', date: '2030-11-04', allDay: false, startTime: '19:00', endTime: '20:00' },
});
async function mount(profileId: AssistantRoleProfileId = 'student') {
  let view!: ReturnType<typeof render>;
  await act(async () => { view = render(<Assistant />); });
  fireEvent.change(await screen.findByLabelText('目前要處理'), { target: { value: profileId } });
  return view;
}
function submit(text = question) {
  fireEvent.change(screen.getByLabelText('問題'), { target: { value: text } });
  const button = screen.getByRole('button', { name: '送出' }) as HTMLButtonElement;
  expect(button.disabled).toBe(false);
  fireEvent.click(button);
}
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  vi.mocked(browserRequest).mockReset().mockRejectedValue(new Error('Unexpected student/Firebase reader'));
  let lock = Promise.resolve<unknown>(undefined);
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: (_key: string, action: () => unknown) => {
      const next = lock.then(action); lock = next.then(() => undefined, () => undefined); return next;
    },
  } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  state.account = 'alice'; state.context = 'a'.repeat(43); state.school = 'pu';
});

it('keeps the original briefing date visible when a read is retried after midnight', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-02T23:59:50+08:00'));
  const requests: { url: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/capability')) return json({ enabled: true, ready: false, version: 2 });
    requests.push({ url, body: JSON.parse(String(init?.body)) });
    const reply = result('teacher');
    reply.roleBriefing.date = '2026-12-02';
    if (url.endsWith('/retry')) return json(reply);
    reply.taskPlan.steps[0].status = 'blocked';
    reply.taskPlan.steps[0].summary = '本人行程來源暫時無法讀取';
    return json({ ...reply, taskRetry: { version: 1, token: 'task_read_retry.' + 'A'.repeat(43),
      stepIds: ['calendar'], expiresAt: Date.now() + 60_000 } });
  }));
  await mount('teacher');
  submit();
  await screen.findByText('本人行程來源暫時無法讀取');
  vi.setSystemTime(new Date('2026-12-03T00:00:05+08:00'));
  fireEvent.click(screen.getByRole('button', { name: '重查未完成項目' }));
  await screen.findByText('本人今日行程摘要');
  expect(screen.getAllByText('教學工作 · 2026-12-02')).toHaveLength(2);
  expect(screen.queryByText('教學工作 · 2026-12-03')).toBeNull();
  expect(requests[1]).toMatchObject({ url: '/api/nuni/assistant/retry', body: { stepIds: ['calendar'] } });
  expect(requests[1].body).not.toHaveProperty('taskProfile');
});

it('rejects a different valid briefing date on retry and keeps the original step retryable', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-02T23:59:50+08:00'));
  let retries = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/capability')) return json({ enabled: true, ready: false, version: 2 });
    const reply = result('teacher');
    reply.roleBriefing.date = '2026-12-02';
    if (url.endsWith('/retry')) {
      if (++retries === 1) reply.roleBriefing.date = '2026-12-03';
      return json(reply);
    }
    reply.taskPlan.steps[0].status = 'blocked';
    reply.taskPlan.steps[0].summary = '本人行程來源暫時無法讀取';
    return json({ ...reply, taskRetry: { version: 1, token: 'task_read_retry.' + 'A'.repeat(43),
      stepIds: ['calendar'], expiresAt: Date.now() + 60_000 } });
  }));
  await mount('teacher');
  submit();
  await screen.findByText('本人行程來源暫時無法讀取');
  vi.setSystemTime(new Date('2026-12-03T00:00:05+08:00'));
  fireEvent.click(screen.getByRole('button', { name: '重查未完成項目' }));
  await screen.findByText('這次工作整理的情境或日期尚未通過核對，原本的結果仍保留。');
  expect(screen.getByText('本人行程來源暫時無法讀取')).toBeTruthy();
  expect(screen.queryByText('本人今日行程摘要')).toBeNull();
  expect(screen.queryByText('教學工作 · 2026-12-03')).toBeNull();
  await waitFor(() => expect((screen.getByRole('button', { name: '重查未完成項目' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: '重查未完成項目' }));
  await screen.findByText('本人今日行程摘要');
  expect(screen.getAllByText('教學工作 · 2026-12-02')).toHaveLength(2);
  expect(retries).toBe(2);
});

it.each(profiles)('%s briefings reach the authenticated task graph without a model or consent', async profileId => {
  const requests: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/capability')) return json({ enabled: true, ready: false, version: 2 });
    expect(url).toBe('/api/nuni/assistant/ask');
    requests.push(JSON.parse(String(init?.body)));
    if (requests.length === 1) return json({ bootstrap: true, conversationId: 'briefing-conversation', routeToken: 'signed-route' });
    return json(result(profileId));
  }));
  await mount(profileId);
  submit();
  await screen.findByText('本人今日行程摘要');
  const briefing = resolveAssistantRoleBriefing(profileId, question)!;
  expect(screen.getByText(briefing.scopeNote)).toBeTruthy();
  expect(requests).toHaveLength(2);
  for (const request of requests) expect(request).toMatchObject({ question, taskProfile: profileId,
    schoolId: 'pu', history: [], consent: false });
  expect(requests[1]).toMatchObject({ conversationId: 'briefing-conversation', routeToken: 'signed-route' });
  expect(browserRequest).not.toHaveBeenCalled();
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
});

it.each([
  { modelCalls: 1 }, { dataRead: false }, { cards: [calendarCard()] },
  { roleBriefing: { version: 1, profileId: 'merchant', date: '2026-12-03' } },
  { roleBriefing: { version: 1, profileId: 'teacher', date: '2026-02-30' } },
  { taskPlan: { version: 1, steps: [] } }, { steps: [null] },
])('rejects an unexpected briefing response before presenting or replacing actions: %j', async changes => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/capability')
    ? json({ enabled: true, ready: false, version: 2 }) : json({ ...result('teacher'), ...changes })));
  await mount('teacher');
  submit();
  await screen.findByText('這次工作整理的來源或情境尚未通過核對，請重新查詢。');
  expect(screen.queryByText('本人今日行程摘要')).toBeNull();
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
});

it.each(['整理今天的工作並退款', '整理今天的工作，幫我全部完成', '不要整理今天的工作', '翻譯「整理今天的工作」'])(
  'does not turn an extra operation, negation or quotation into the model-free briefing: %s', async text => {
    const requests: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      requests.push(url); return json({ enabled: true, ready: false, version: 2 });
    }));
    await mount('merchant');
    fireEvent.change(screen.getByLabelText('問題'), { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: '送出' }));
    await act(async () => {});
    expect(requests).toEqual(['/api/nuni/assistant/capability']);
    expect(browserRequest).not.toHaveBeenCalled();
  },
);

it('keeps the private briefing out of the next model request history', async () => {
  const requests: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/capability')) return json({ enabled: true, ready: true, version: 2 });
    requests.push(JSON.parse(String(init?.body)));
    return json(requests.length === 1 ? result('teacher')
      : { version: 2, answer: '一般回答', steps: [], cards: [], modelCalls: 1 });
  }));
  await mount('teacher');
  submit();
  await screen.findByText('本人今日行程摘要');
  fireEvent.click(screen.getByRole('checkbox'));
  submit('請說一個笑話');
  await screen.findByText('一般回答');
  expect(requests[1]).toMatchObject({ history: [], consent: true, taskProfile: 'teacher' });
});

it('a read-only briefing preserves an earlier signed calendar proposal', async () => {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push(url);
    if (url.endsWith('/capability')) return json({ enabled: true, ready: true, version: 2 });
    const input = JSON.parse(String(init?.body));
    return json(input.question === question ? result('teacher')
      : { version: 2, answer: '請核對原本的行程', steps: [], cards: [calendarCard()] });
  }));
  await mount('teacher');
  fireEvent.click(screen.getByRole('checkbox'));
  submit('幫我新增行程2030-11-04 19:00到20:00備課');
  const original = await screen.findByRole('button', { name: '確認' }) as HTMLButtonElement;
  expect(original.disabled).toBe(false);
  fireEvent.click(screen.getByRole('checkbox'));
  submit();
  await screen.findByText('本人今日行程摘要');
  expect(original.disabled).toBe(false);
  expect((screen.getByLabelText('目前要處理') as HTMLSelectElement).disabled).toBe(true);
  expect((screen.getByLabelText('目前處理的工作') as HTMLSelectElement).disabled).toBe(true);
  expect(calls.filter(url => !url.endsWith('/capability'))).toEqual([
    '/api/nuni/assistant/ask', '/api/nuni/assistant/ask',
  ]);
});

it('discards a late briefing after the account and school change', async () => {
  let complete!: (value: Response) => void;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/capability')
    ? json({ enabled: true, ready: false, version: 2 })
    : new Promise<Response>(resolve => { complete = resolve; })));
  const view = await mount('teacher');
  submit();
  await waitFor(() => expect(complete).toBeTypeOf('function'));
  state.account = 'bob'; state.context = 'b'.repeat(43); state.school = 'nthu';
  await act(async () => { view.rerender(<Assistant />); });
  await act(async () => { complete(json(result('teacher'))); });
  expect(screen.queryByText('本人今日行程摘要')).toBeNull();
  expect(screen.getByRole('log').querySelectorAll('article')).toHaveLength(0);
  expect((screen.getByLabelText('目前要處理') as HTMLSelectElement).value).toBe('student');
});
