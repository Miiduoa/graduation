import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AssistantCourseworkFollowup } from '@campus/shared/src/assistantCourseworkFollowup';
import { AssistantFollowthroughContext } from '@/components/AssistantFollowthroughContext';
import type { AssistantFollowthroughResult, AssistantFollowthroughState } from '@/lib/useAssistantFollowthrough';
import { Conversation } from './Assistant';

vi.mock('@/lib/useAssistantWorkContexts', () => import('@/test/assistantWorkContexts'));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
const context = 'a'.repeat(43);
const scope = { context, accountId: 'alice', schoolId: 'pu' };
const source = (): AssistantCourseworkFollowup => ({
  version: 1, operation: 'coursework.followup', schoolId: 'pu', mutationId: 'tracked-calendar-001',
  checkedAt: new Date().toISOString(), status: 'source_changed', calendar: 'matching',
  task: { workspaceId: 'course-a', taskId: 'task-a', kind: 'assignment' },
  source: { title: '專題資料庫報告', courseName: '資料庫', dueAt: '2099-12-06T15:59:00Z', state: 'open', submitted: false },
  event: { title: '準備專題報告', date: '2099-12-05', allDay: false, startTime: '18:00', endTime: '18:30' },
});
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
let observer: AssistantFollowthroughState;

function View({ cloud = false, value = observer }: { cloud?: boolean; value?: AssistantFollowthroughState }) {
  return <AssistantFollowthroughContext.Provider value={value}>
    <Conversation {...scope} cloudEnabled={cloud} />
  </AssistantFollowthroughContext.Provider>;
}
async function ask(question: string) {
  const input = await screen.findByLabelText('問題');
  fireEvent.change(input, { target: { value: question } });
  const button = screen.getByRole('button', { name: '送出' });
  expect(button.hasAttribute('disabled')).toBe(false);
  fireEvent.click(button);
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  const items = [source()];
  const checkedAt = items[0].checkedAt;
  observer = { scopeKey: JSON.stringify([context, 'alice', 'pu']), items, checkedAt, loading: false, error: '', paused: false,
    refresh: vi.fn(async () => ({ items, checkedAt, error: '' })), setPaused: vi.fn() };
});
afterEach(() => { vi.unstubAllGlobals(); });

it('answers from the verified task memory without model readiness or external-data consent', async () => {
  const fetcher = vi.fn(async () => { throw new Error('No network call expected'); });
  vi.stubGlobal('fetch', fetcher);
  render(<View />);
  await ask('之前安排的進度');
  await screen.findByText(/專題資料庫報告：原作業內容或截止時間有變動/);
  expect(observer.refresh).toHaveBeenCalledTimes(1);
  expect(fetcher).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
});

it('rejects another account or school observer instead of reusing its result', async () => {
  render(<View value={{ ...observer, scopeKey: JSON.stringify([context, 'bob', 'nthu']) }} />);
  await ask('查看追蹤進度');
  await screen.findByText(/尚未啟用這個帳號與校園的持續追蹤/);
  expect(observer.refresh).not.toHaveBeenCalled();
  expect(screen.queryByText(/專題資料庫報告/)).toBeNull();
});

it('does not send previous task observations in a later model conversation', async () => {
  const requests: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('capability')) return json({ version: 2, enabled: true, ready: true });
    requests.push(JSON.parse(String(init?.body)));
    return json({ answer: '你好，今天想聊什麼？', cards: [], steps: [] });
  }));
  render(<View cloud />);
  await ask('追蹤進度');
  await screen.findByText(/專題資料庫報告：/);
  fireEvent.click(screen.getByRole('checkbox'));
  await ask('你好');
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0].history).toEqual([]);
  expect(JSON.stringify(requests)).not.toContain('專題資料庫報告');
});

it('does not turn a paused observation into a completion claim', async () => {
  observer = { ...observer, paused: true, refresh: vi.fn(async () => ({ items: [], checkedAt: null, error: '自動追蹤目前已暫停。' })) };
  render(<View />);
  await ask('追蹤進度');
  await screen.findByText('自動追蹤目前已暫停。');
  expect(screen.queryByText(/已確認繳交/)).toBeNull();
});

it('ignores a late followthrough answer after the conversation unmounts', async () => {
  let resolve!: (value: Awaited<ReturnType<AssistantFollowthroughState['refresh']>>) => void;
  observer = { ...observer, refresh: vi.fn(() => new Promise<AssistantFollowthroughResult>(done => { resolve = done; })) };
  const view = render(<View />);
  await ask('追蹤進度');
  view.unmount();
  await act(async () => { resolve({ items: [source()], checkedAt: new Date().toISOString(), error: '' }); });
  expect(screen.queryByText(/專題資料庫報告/)).toBeNull();
});
