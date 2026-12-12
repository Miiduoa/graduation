import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PlatformInbox } from './PlatformInbox';

const language = vi.hoisted(() => ({ english: false }));
vi.mock('@/lib/useWebLanguage', () => {
  const chinese = (zh: string) => zh;
  const english = (_zh: string, en: string) => en;
  return { useWebLanguage: () => (language.english ? english : chinese) };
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
  await waitFor(() =>
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'GET')).toHaveLength(2),
  );
  expect(screen.getByRole('alert').textContent).toContain(copy.error);
  expect(field.value).toBe('Student');
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
});

it('retains both invitation fields after 429 and never treats the response as an invitation', async () => {
  language.english = false;
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) =>
    init?.method === 'POST'
      ? new Response(JSON.stringify({ error: 'TRY_LATER' }), { status: 429 })
      : new Response(JSON.stringify({ threads: [] })),
  );
  vi.stubGlobal('fetch', fetcher);
  render(<PlatformInbox context="one" notifications={false} />);
  await screen.findByText('使用邀請碼建立第一段對話。');
  fireEvent.click(screen.getByRole('button', { name: '建立對話' }));
  fireEvent.change(screen.getByLabelText('對方看到的名字'), { target: { value: '同學甲' } });
  fireEvent.change(screen.getByLabelText('收到的邀請碼'), { target: { value: 'a'.repeat(32) } });
  fireEvent.click(screen.getByRole('button', { name: '接受邀請' }));
  await screen.findByRole('alert');
  expect((screen.getByLabelText('對方看到的名字') as HTMLInputElement).value).toBe('同學甲');
  expect((screen.getByLabelText('收到的邀請碼') as HTMLInputElement).value).toBe('a'.repeat(32));
  expect(screen.queryByRole('heading', { name: '單次邀請碼' })).toBeNull();
});

it('shows only the returned invitation and expiry, and keeps the previous code if regeneration fails', async () => {
  language.english = false;
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-11T06:30:00Z'));
  let invites = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        invites += 1;
        return invites === 1
          ? new Response(
              JSON.stringify({
                code: 'b'.repeat(32),
                expiresAt: Date.parse('2026-12-12T06:00:00Z'),
              }),
            )
          : new Response('{}', { status: 429 });
      }
      return new Response(JSON.stringify({ threads: [] }));
    }),
  );
  render(<PlatformInbox context="one" notifications={false} />);
  await screen.findByText('使用邀請碼建立第一段對話。');
  fireEvent.click(screen.getByRole('button', { name: '建立對話' }));
  fireEvent.change(screen.getByLabelText('對方看到的名字'), { target: { value: '本人' } });
  fireEvent.click(screen.getByRole('button', { name: '產生一天有效的單次邀請碼' }));
  await screen.findByText('b'.repeat(32));
  expect(screen.getByText('有效期限').nextElementSibling?.textContent).toContain('14:00');
  expect(screen.queryByText('NU-EXAMPLE')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: '單次邀請碼' }));
  fireEvent.click(screen.getByRole('button', { name: '重新產生邀請碼' }));
  expect(invites).toBe(1);
  expect(screen.getByLabelText('對方看到的名字')).toHaveProperty('value', '本人');
  fireEvent.click(screen.getByRole('button', { name: '產生一天有效的單次邀請碼' }));
  await screen.findByRole('alert');
  expect(screen.getByText('b'.repeat(32))).toBeTruthy();
});

it('retries an uncertain delivery with the same message id, keeps the draft, and acknowledges only the displayed message', async () => {
  language.english = false;
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const sends: Record<string, unknown>[] = [];
  const reads: Record<string, unknown>[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        if (body.action === 'read') {
          reads.push(body);
          return new Response('{}');
        }
        if (body.action === 'send') {
          sends.push(body);
          return sends.length === 1
            ? Promise.reject(new Error('network lost after write'))
            : new Response('{"ok":true}');
        }
      }
      return url.includes('?thread=')
        ? new Response(
            JSON.stringify({
              messages: [
                { id: 'peer-message', mine: false, text: '收到真實訊息', time: 1797012000000 },
              ],
            }),
          )
        : new Response(
            JSON.stringify({ threads: [{ id: 'thread-a', name: '另一位同學', unread: true }] }),
          );
    }),
  );
  render(<PlatformInbox context="one" notifications={false} />);
  fireEvent.click(await screen.findByRole('button', { name: /另一位同學/ }));
  await screen.findByText('收到真實訊息');
  expect(reads[0]).toEqual({ action: 'read', lastMessage: 'peer-message' });
  fireEvent.change(screen.getByLabelText('輸入訊息'), { target: { value: '請保留這則訊息' } });
  fireEvent.click(screen.getByRole('button', { name: '傳送' }));
  await screen.findByText('無法確認訊息是否傳送成功，請再次按下傳送。');
  expect((screen.getByLabelText('輸入訊息') as HTMLTextAreaElement).value).toBe('請保留這則訊息');
  fireEvent.click(screen.getByRole('button', { name: '傳送' }));
  await waitFor(() =>
    expect((screen.getByLabelText('輸入訊息') as HTMLTextAreaElement).value).toBe(''),
  );
  expect(sends).toHaveLength(2);
  expect(sends[0].id).toBeTruthy();
  expect(sends[1].id).toBe(sends[0].id);
  expect(sends[1].text).toBe('請保留這則訊息');
});

it('clears old-account drafts and ignores a late invitation response after a context change', async () => {
  language.english = false;
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  let resolve!: (response: Response) => void;
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) =>
    init?.method === 'POST'
      ? new Promise<Response>((done) => {
          resolve = done;
        })
      : new Response(JSON.stringify({ threads: [] })),
  );
  vi.stubGlobal('fetch', fetcher);
  const view = render(<PlatformInbox context="old" notifications={false} />);
  await screen.findByText('使用邀請碼建立第一段對話。');
  fireEvent.click(screen.getByRole('button', { name: '建立對話' }));
  fireEvent.change(screen.getByLabelText('對方看到的名字'), { target: { value: '舊帳號姓名' } });
  fireEvent.click(screen.getByRole('button', { name: '產生一天有效的單次邀請碼' }));
  await waitFor(() => expect(resolve).toBeTypeOf('function'));
  view.rerender(<PlatformInbox context="new" notifications={false} />);
  await act(async () =>
    resolve(new Response(JSON.stringify({ code: 'old-secret', expiresAt: Date.now() + 86400000 }))),
  );
  expect(screen.queryByText('old-secret')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '建立對話' }));
  expect((screen.getByLabelText('對方看到的名字') as HTMLInputElement).value).toBe('');
  expect(
    fetcher.mock.calls.some(
      ([, init]) => (init?.headers as Record<string, string>)['X-Campus-Session'] === 'new',
    ),
  ).toBe(true);
});


it.each([true, false])('keeps loaded messages visible while retrying a failed read receipt (mine=%s)', async (mine) => {
  language.english = true;
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const reads: Record<string, unknown>[] = [];
  let finishRead!: (response: Response) => void;
  let unread = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        reads.push(body);
        if (reads.length === 1) {
          return new Promise<Response>((resolve) => {
            finishRead = resolve;
          });
        }
        unread = false;
        return new Response('{}');
      }
      return new Response(JSON.stringify(url.includes('?thread=')
        ? { messages: [
            { id: 'incoming', text: 'Earlier incoming message', mine: false, time: 1 },
            { id: 'latest', text: 'Latest message', mine, time: 2 },
          ] }
        : { threads: [{ id: 'thread-a', name: 'Peer', unread }] }));
    }),
  );
  render(<PlatformInbox context="platform-test" notifications />);
  fireEvent.click(await screen.findByRole('button', { name: /Peer/ }));
  await screen.findByText('Earlier incoming message');
  expect(screen.getByText('Latest message')).toBeTruthy();
  await waitFor(() => expect(reads).toEqual([{ action: 'read', lastMessage: 'latest' }]));
  await act(async () => {
    finishRead(new Response('{}', { status: 503 }));
  });
  expect(screen.getByText('Latest message')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await waitFor(() => expect(reads).toHaveLength(2));
  expect(reads[1]).toEqual({ action: 'read', lastMessage: 'latest' });
  fireEvent.click(screen.getByRole('button', { name: 'Back to list' }));
  await screen.findByText('No unread messages');
});

it.each([true, false])('acknowledges the latest visible message regardless of sender (mine=%s)', async (mine) => {
  language.english = true;
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  let unread = true;
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const input = JSON.parse(String(init.body));
      if (input.action === 'read' && input.lastMessage === 'latest') unread = false;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response(JSON.stringify(url.endsWith('?thread=thread-1')
      ? { messages: [
          { id: 'incoming', text: 'Earlier incoming message', mine: false, time: 1 },
          { id: 'latest', text: 'Latest message', mine, time: 2 },
        ] }
      : { threads: [{ id: 'thread-1', name: 'Peer', unread }] }), { status: 200 });
  });
  vi.stubGlobal('fetch', fetcher);
  render(<PlatformInbox context="platform-test" notifications />);
  fireEvent.click(await screen.findByRole('button', { name: /Peer/ }));
  await screen.findByText('Earlier incoming message', { exact: false });
  await screen.findByText('Latest message', { exact: false });
  await waitFor(() => expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1));
  const [url, init] = fetcher.mock.calls.find(([, request]) => request?.method === 'POST')!;
  expect(url).toBe('/api/platform-inbox?thread=thread-1');
  expect(JSON.parse(String(init?.body))).toEqual({ action: 'read', lastMessage: 'latest' });
  fireEvent.click(screen.getByRole('button', { name: 'Back to list' }));
  await screen.findByText('No unread messages');
  expect(screen.queryByRole('button', { name: /Peer Unread/ })).toBeNull();
});
