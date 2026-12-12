import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { LtiToolsWorkspace, validateLtiDraft } from './LtiToolsWorkspace';

const mocks = vi.hoisted(() => ({
  list: { data: [] as unknown[] | null, error: null as { message: string } | null },
  insert: vi.fn(),
}));

vi.mock('@/lib/supabase-browser', () => ({
  getBrowserSupabase: () => ({
    from: () => ({
      select: () => ({ order: () => Promise.resolve(mocks.list) }),
      insert: (row: unknown) => ({
        select: () => ({ single: () => mocks.insert(row) }),
      }),
    }),
  }),
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));

beforeEach(() => {
  mocks.list = { data: [], error: null };
  mocks.insert.mockReset();
});

function fillRequired() {
  fireEvent.change(screen.getByLabelText('工具名稱 *'), { target: { value: '線上教材工具' } });
  fireEvent.change(screen.getByLabelText('Issuer URL *'), { target: { value: 'https://lms.example.edu.tw' } });
  fireEvent.change(screen.getByLabelText('Client ID *'), { target: { value: 'client-example' } });
}

it('validates required fields and https URLs', () => {
  const errors = validateLtiDraft({
    name: '',
    issuer: 'http://x',
    client_id: 'c',
    jwks_url: '',
    auth_login_url: '',
    auth_token_url: '',
    deployment_id: '',
  });
  expect(errors.name).toBe('請輸入工具名稱');
  expect(errors.issuer).toBe('請輸入 https:// 開頭的網址');
  expect(errors.client_id).toBeUndefined();
});

it('shows the empty state and a failed read distinctly', async () => {
  const { unmount } = render(<LtiToolsWorkspace />);
  expect(await screen.findByText('尚未登記外部教學工具')).toBeTruthy();
  unmount();
  mocks.list = { data: null, error: { message: 'permission denied' } };
  render(<LtiToolsWorkspace />);
  expect(await screen.findByText('外部教學工具暫時無法讀取')).toBeTruthy();
});

it('registers a tool only after review and shows the receipt', async () => {
  mocks.insert.mockResolvedValue({ data: { id: 'tool-1' }, error: null });
  render(<LtiToolsWorkspace />);
  fireEvent.click((await screen.findAllByRole('button', { name: '登記 LTI 工具' }))[0]);
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  expect(screen.getByText('請輸入工具名稱')).toBeTruthy();
  fillRequired();
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  expect(screen.getByRole('heading', { name: '確認登記外部教學工具', level: 1 })).toBeTruthy();
  const submit = screen.getByRole('button', { name: '登記工具' }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(submit);
  expect(await screen.findByRole('status', { name: '教學工具已登記' })).toBeTruthy();
  expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({ name: '線上教材工具', client_id: 'client-example' }));
});

it('keeps the draft when the server does not confirm the registration', async () => {
  mocks.insert.mockResolvedValue({ data: null, error: { message: 'duplicate key value' } });
  render(<LtiToolsWorkspace />);
  fireEvent.click((await screen.findAllByRole('button', { name: '登記 LTI 工具' }))[0]);
  fillRequired();
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '登記工具' }));
  const alert = await screen.findByRole('alert', { name: '登記外部教學工具未完成' });
  expect(alert.textContent).toContain('duplicate key value');
  expect(screen.queryByText('教學工具已登記')).toBeNull();
  expect((screen.getByLabelText('工具名稱 *') as HTMLInputElement).value).toBe('線上教材工具');
});
