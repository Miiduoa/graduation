import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { DataPolicyPanel, type DataPolicy, type DataPolicyClient } from './DataPolicyPanel';

const policy: DataPolicy = {
  id: 'default',
  enabled: true,
  daily_user_limit: 20,
  monthly_course_limit: 500,
  retention_days_transcript: 30,
  retention_days_segments: 90,
  pii_redaction_required: true,
  cross_border_storage_allowed: false,
  cross_border_region: 'TW',
  consent_text: '資料依本校設定處理。',
  data_processor_name: '校方指定處理者',
  updated_at: '2026-12-01T00:00:00Z',
};

let client: DataPolicyClient;
beforeEach(() => {
  client = {
    readPolicy: vi.fn().mockResolvedValue({ data: policy, error: null }),
    readUsage: vi.fn().mockResolvedValue({
      data: [
        { user_id: 'usr-101', usage_date: '2026-12-11', requests: 12, quota: 20, utilization: 0.6, over_limit: false },
      ],
      error: null,
    }),
    savePolicy: vi.fn().mockResolvedValue({ data: { updated_at: 'now' }, error: null }),
    purgeExpired: vi.fn().mockResolvedValue({ data: {}, error: null }),
  };
});

const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

it('saves the policy only after the content is checked and the server returns the row', async () => {
  render(<DataPolicyPanel client={client} />);
  await screen.findByRole('heading', { name: '資料處理設定' });
  expect(screen.queryByText(/AI/)).toBeNull();
  fireEvent.change(screen.getByLabelText(/使用者每日上限/), { target: { value: '25' } });
  fireEvent.click(button('確認內容'));
  expect(screen.getByRole('heading', { name: '確認資料處理設定' })).toBeTruthy();
  expect(screen.getByText('30 天 / 90 天')).toBeTruthy();
  expect(button('儲存資料處理設定').disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(button('儲存資料處理設定'));
  expect(await screen.findByRole('heading', { name: '資料處理設定已儲存' })).toBeTruthy();
  expect(client.savePolicy).toHaveBeenCalledWith(expect.objectContaining({ daily_user_limit: 25 }));
});

it('an update that returns no row is not saved and keeps the draft', async () => {
  client.savePolicy = vi.fn().mockResolvedValue({ data: null, error: null });
  render(<DataPolicyPanel client={client} />);
  await screen.findByRole('heading', { name: '資料處理設定' });
  fireEvent.change(screen.getByLabelText(/使用者每日上限/), { target: { value: '25' } });
  fireEvent.click(button('確認內容'));
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(button('儲存資料處理設定'));
  expect(await screen.findByRole('heading', { name: '資料處理設定未完成' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '資料處理設定已儲存' })).toBeNull();
  expect((screen.getByLabelText(/使用者每日上限/) as HTMLInputElement).value).toBe('25');
  expect(screen.getByText('資料未確認儲存，已保留本次填寫內容。')).toBeTruthy();
});

it('a failed re-read after a confirmed save keeps the saved state', async () => {
  client.readPolicy = vi
    .fn()
    .mockResolvedValueOnce({ data: policy, error: null })
    .mockRejectedValueOnce(new Error('offline'));
  render(<DataPolicyPanel client={client} />);
  await screen.findByRole('heading', { name: '資料處理設定' });
  fireEvent.click(button('確認內容'));
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(button('儲存資料處理設定'));
  expect(await screen.findByRole('heading', { name: '資料處理設定已儲存' })).toBeTruthy();
  await Promise.resolve();
  expect(screen.queryByRole('heading', { name: '資料處理設定未完成' })).toBeNull();
  expect(client.readPolicy).toHaveBeenCalledTimes(2);
});

it('purging needs the irreversible acknowledgement and a check before it runs', async () => {
  render(<DataPolicyPanel client={client} />);
  await screen.findByRole('heading', { name: '資料處理設定' });
  fireEvent.click(button('清理過期教學內容'));
  const reviews = screen.getAllByRole('button', { name: '確認內容' }) as HTMLButtonElement[];
  const purgeReview = reviews[reviews.length - 1];
  expect(purgeReview.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('了解內容清除後無法還原'));
  fireEvent.click(purgeReview);
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  client.purgeExpired = vi.fn().mockResolvedValue({ data: null, error: { message: 'denied' } });
  fireEvent.click(button('確認清理內容'));
  expect(await screen.findByRole('heading', { name: '清理過期教學內容未完成' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '過期教學內容已清理' })).toBeNull();
});

it('separates a failed read, a missing policy and empty usage', async () => {
  client.readPolicy = vi.fn().mockResolvedValue({ data: null, error: { message: 'x' } });
  const { unmount } = render(<DataPolicyPanel client={client} />);
  expect(await screen.findByText('資料處理設定讀取失敗')).toBeTruthy();
  unmount();
  client.readPolicy = vi.fn().mockResolvedValue({ data: null, error: null });
  const second = render(<DataPolicyPanel client={client} />);
  expect(await screen.findByText('資料處理設定尚未開放')).toBeTruthy();
  second.unmount();
  client.readPolicy = vi.fn().mockResolvedValue({ data: policy, error: null });
  client.readUsage = vi.fn().mockResolvedValue({ data: [], error: null });
  render(<DataPolicyPanel client={client} />);
  expect(await screen.findByText('目前沒有使用紀錄')).toBeTruthy();
});
