import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { classifyBulkResult, classifyPurgeResult, pushLogStatus } from './pushOps';
import { PushLogsWorkspace } from './PushLogsWorkspace';

const mocks = vi.hoisted(() => ({
  tables: {} as Record<string, { data: unknown; error: { message: string } | null }>,
  rpc: vi.fn(),
}));

function builder(table: string) {
  const result = () => Promise.resolve(mocks.tables[table] ?? { data: [], error: null });
  const chain: Record<string, unknown> = {};
  for (const method of ['select', 'order', 'limit', 'eq', 'is', 'gte', 'not']) {
    chain[method] = () => chain;
  }
  chain.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
    result().then(resolve, reject);
  return chain;
}

vi.mock('@/lib/supabase-browser', () => ({
  getBrowserSupabase: () => ({ from: (table: string) => builder(table), rpc: mocks.rpc }),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const queueRows = [
  { id: 'n1', title: '期末公告', push_dispatch_attempts: 3, push_dispatch_error: null, push_dispatch_abandoned_at: null, created_at: '2026-12-11T01:43:00Z' },
  { id: 'n2', title: '課程提醒', push_dispatch_attempts: 5, push_dispatch_error: null, push_dispatch_abandoned_at: null, created_at: '2026-12-11T01:44:00Z' },
];

beforeEach(() => {
  mocks.rpc.mockReset();
  mocks.rpc.mockImplementation((name: string) =>
    Promise.resolve(name === 'admin_dlq_summary' ? { data: { stuck_ge3: 2 }, error: null } : { data: null, error: null }),
  );
  mocks.tables = {
    notification_push_logs: {
      data: [{ id: 'l1', notification_id: 'abc', status: 'failed', http_status: 503, error_detail: '服務暫時無法回應', created_at: '2026-12-11T01:43:00Z' }],
      error: null,
    },
    notifications: { data: queueRows, error: null },
  };
});

async function selectBothAndStart(action: '重試已選通知' | '停止已選通知') {
  render(<PushLogsWorkspace />);
  fireEvent.click(screen.getByRole('button', { name: '處理失敗通知' }));
  await screen.findByText('期末公告');
  fireEvent.click(screen.getByLabelText('選取：期末公告'));
  fireEvent.click(screen.getByLabelText('選取：課程提醒'));
  fireEvent.click(screen.getByRole('button', { name: action }));
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  fireEvent.click(screen.getByLabelText('我已核對內容'));
}

it('maps statuses and bulk counts honestly', () => {
  expect(pushLogStatus('weird')).toEqual({ status: 'unknown', label: '待確認' });
  expect(classifyBulkResult(2, 2)).toEqual({ kind: 'done', updated: 2 });
  expect(classifyBulkResult(2, 1)).toEqual({ kind: 'partial', updated: 1, skipped: 1 });
  expect(classifyBulkResult(2, null)).toEqual({ kind: 'unconfirmed' });
  expect(classifyPurgeResult(0)).toEqual({ kind: 'done', updated: 0 });
  expect(classifyPurgeResult('x')).toEqual({ kind: 'unconfirmed' });
});

it('lists dispatch logs with a status pill and shows a failed read distinctly', async () => {
  render(<PushLogsWorkspace />);
  expect(screen.getByRole('heading', { name: '推播發送紀錄' })).toBeTruthy();
  expect(await screen.findByText('服務暫時無法回應')).toBeTruthy();
  expect(screen.getAllByText('派發失敗').length).toBeGreaterThan(1);
});

it('shows a failed read as an error with retry, not as an empty list', async () => {
  mocks.tables.notification_push_logs = { data: null, error: { message: 'permission denied' } };
  render(<PushLogsWorkspace />);
  expect(await screen.findByText('推播紀錄暫時無法讀取')).toBeTruthy();
  expect(screen.queryByText('目前沒有推播紀錄')).toBeNull();
});

it('retries selected notifications only after review and shows the receipt', async () => {
  mocks.rpc.mockImplementation((name: string) =>
    Promise.resolve(name === 'admin_bulk_retry_notification_dispatch' ? { data: 2, error: null } : { data: null, error: null }),
  );
  await selectBothAndStart('重試已選通知');
  expect(screen.getByText('期末公告、課程提醒')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '確認重試' }));
  expect(await screen.findByRole('status', { name: '通知已重新排入派發' })).toBeTruthy();
  expect(mocks.rpc).toHaveBeenCalledWith('admin_bulk_retry_notification_dispatch', { p_ids: ['n1', 'n2'] });
});

it('reports a partial result when the server changed fewer rows than selected', async () => {
  mocks.rpc.mockImplementation((name: string) =>
    Promise.resolve(name === 'admin_bulk_cancel_notification_dispatch' ? { data: 1, error: null } : { data: null, error: null }),
  );
  await selectBothAndStart('停止已選通知');
  fireEvent.click(screen.getByRole('button', { name: '確認停止派發' }));
  const alert = await screen.findByRole('alert', { name: '部分推播處理未完成' });
  expect(alert.textContent).toContain('1 筆');
  expect(screen.queryByText('通知已停止派發')).toBeNull();
});

it('keeps the selection and never claims success when the write fails', async () => {
  mocks.rpc.mockImplementation((name: string) =>
    Promise.resolve(name === 'admin_bulk_retry_notification_dispatch' ? { data: null, error: { message: 'forbidden' } } : { data: null, error: null }),
  );
  await selectBothAndStart('重試已選通知');
  fireEvent.click(screen.getByRole('button', { name: '確認重試' }));
  const alert = await screen.findByRole('alert', { name: '重試通知派發未完成' });
  expect(alert.textContent).toContain('forbidden');
  expect(alert.textContent).toContain('資料未確認儲存，已保留本次填寫內容。');
  expect(screen.queryByText('通知已重新排入派發')).toBeNull();
});

it('requires the irreversible acknowledgement before reviewing a purge', async () => {
  mocks.rpc.mockImplementation((name: string) =>
    Promise.resolve(name === 'admin_purge_expired_dlq' ? { data: 4, error: null } : { data: null, error: null }),
  );
  render(<PushLogsWorkspace />);
  fireEvent.click(screen.getByRole('button', { name: '清理過期紀錄' }));
  const next = screen.getByRole('button', { name: '確認內容' }) as HTMLButtonElement;
  expect(next.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('我了解清理後無法還原'));
  fireEvent.click(next);
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '確認清理紀錄' }));
  expect(await screen.findByRole('status', { name: '過期推播紀錄已清理' })).toBeTruthy();
  await waitFor(() => expect(screen.getByText('4 筆')).toBeTruthy());
});
