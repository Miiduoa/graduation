import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PlatformInbox } from './PlatformInbox';

const language = vi.hoisted(() => ({ english: false }));
vi.mock('@/lib/useWebLanguage', () => {
  const chinese = (zh: string, _en: string) => zh;
  const english = (_zh: string, en: string) => en;
  return { useWebLanguage: () => language.english ? english : chinese };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([
  {
    english: false,
    empty: '使用邀請碼建立第一段對話。',
    disclosure: '建立對話',
    name: '對方看到的名字',
    invite: '產生一天有效的單次邀請碼',
    error: '邀請碼操作過於頻繁，請等候約 1 分鐘後再試。',
    retry: '重試',
  },
  {
    english: true,
    empty: 'Start a conversation with an invitation code.',
    disclosure: 'Start a conversation',
    name: 'Your name for this conversation',
    invite: 'Create a one-day invitation code',
    error: 'Too many invitation attempts. Wait about a minute and try again.',
    retry: 'Retry',
  },
])('preserves actionable invitation errors through background refresh ($english)', async (copy) => {
  language.english = copy.english;
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) =>
    init?.method === 'POST'
      ? new Response(JSON.stringify({ error: 'TRY_LATER' }), { status: 429 })
      : new Response(JSON.stringify({ threads: [] }), { status: 200 }),
  );
  vi.stubGlobal('fetch', fetcher);
  render(<PlatformInbox context="platform-test" notifications={false} />);
  await screen.findByText(copy.empty);
  fireEvent.click(screen.getByText(copy.disclosure));
  const field = screen.getByLabelText(copy.name) as HTMLInputElement;
  fireEvent.change(field, { target: { value: 'Student' } });
  const button = screen.getByRole('button', { name: copy.invite });
  fireEvent.click(button);
  await screen.findByText(copy.error);
  expect(field.value).toBe('Student');
  expect(screen.queryByRole('button', { name: copy.retry })).toBeNull();
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await waitFor(() => expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'GET')).toHaveLength(2));
  expect(screen.getByRole('alert').textContent).toContain(copy.error);
  expect(field.value).toBe('Student');
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
});
