import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { BrowserPushUnsubscribe } from './BrowserPushUnsubscribe';
import {
  unsubscribeBrowserPush,
  type BrowserPushUnsubscribeResult,
} from '@/lib/browserPushSubscription';

vi.mock('@/lib/browserPushSubscription', () => ({ unsubscribeBrowserPush: vi.fn() }));
beforeEach(() => {
  vi.mocked(unsubscribeBrowserPush).mockReset();
});

it.each([
  ['unsubscribed', '已取消這個瀏覽器的 nuni 推播訂閱。'],
  ['not-subscribed', '這個瀏覽器目前沒有 nuni 推播訂閱，不需要取消。'],
  ['failed', '目前無法確認推播已取消。'],
  ['timeout', '這次等候已超時，還無法確認是否已取消。'],
  ['unsupported', '這個瀏覽器無法使用網站推播管理。'],
] as const)('reports the actual %s result and allows another attempt', async (status, message) => {
  vi.mocked(unsubscribeBrowserPush).mockResolvedValue({ status });
  render(<BrowserPushUnsubscribe />);
  expect(unsubscribeBrowserPush).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '取消此瀏覽器推播' }));
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain(message));
  expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(false);
});

it('shows a pending state without claiming success before the browser responds', async () => {
  let finish!: (value: BrowserPushUnsubscribeResult) => void;
  vi.mocked(unsubscribeBrowserPush).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(<BrowserPushUnsubscribe />);
  fireEvent.click(screen.getByRole('button', { name: '取消此瀏覽器推播' }));
  expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole('status').textContent).toBe('正在確認，請稍候。');
  await act(async () => finish({ status: 'failed' }));
  expect(screen.getByRole('status').textContent).toContain('目前無法確認');
});
