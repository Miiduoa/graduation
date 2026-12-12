import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AssistantTaskLog } from './AssistantTaskLog';

let session: Record<string, unknown> = {};
vi.mock('@/features/nuni/Session', () => ({ useNuniSession: () => session }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => ({ status: 'ready', schoolId: 'pu', schoolName: '靜宜', schoolSearch: '' }),
}));
const read = vi.fn();
vi.mock('@/lib/assistantExecutionJournal', () => ({ readAssistantExecutionJournal: (...args: unknown[]) => read(...args) }));

beforeEach(() => {
  session = { loading: false, error: null, pendingLogout: false, session: { platformAccountId: 'acct', context: 'ctx' } };
  read.mockReset();
});
afterEach(cleanup);

it('lists only this browser’s unverified operations as 待核對 and links back to the conversation', () => {
  read.mockReturnValue([
    { conversationId: 'c1', savedAt: '2026-12-11T10:00:00Z', card: { tool: 'propose_personal_event', token: 't', mutationId: 'mut_1', schoolId: 'pu', destination: 'd',
      args: { title: '英文讀書', date: '2026-12-11', allDay: false, startTime: '19:00', endTime: '20:00' } } },
  ]);
  render(<AssistantTaskLog />);
  expect(read).toHaveBeenCalledWith({ owner: 'platform:acct', schoolId: 'pu', context: 'ctx' });
  expect(screen.getByText('英文讀書')).toBeTruthy();
  expect(screen.getByText('12/11 19:00–20:00')).toBeTruthy();
  expect(screen.getByText('待核對')).toBeTruthy();
  // Never claimed as done without a read-back.
  expect(screen.queryByText('已核對')).toBeNull();
  expect(screen.getByRole('link', { name: /英文讀書/ }).getAttribute('href')).toBe('/ai-assistant?schoolId=pu');
});

it('keeps empty, failed and signed-out states distinct', () => {
  read.mockReturnValue([]);
  const view = render(<AssistantTaskLog />);
  expect(screen.getByText('目前沒有處理中的任務')).toBeTruthy();
  view.unmount();
  read.mockImplementation(() => { throw new Error('corrupt'); });
  render(<AssistantTaskLog />);
  expect(screen.getByText('無法讀取任務紀錄')).toBeTruthy();
  read.mockReturnValue([]);
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' }));
  expect(screen.getByText('目前沒有處理中的任務')).toBeTruthy();
  cleanup();
  session = { loading: false, error: null, pendingLogout: false, session: null };
  render(<AssistantTaskLog />);
  expect(screen.getByText('登入後才能查看任務紀錄')).toBeTruthy();
});
