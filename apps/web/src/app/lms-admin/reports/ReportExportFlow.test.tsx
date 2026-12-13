import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ReportExportFlow } from './ReportExportFlow';

function setup(enqueue: (format: 'csv' | 'xlsx') => Promise<void>) {
  render(<ReportExportFlow courseTitle="資料庫系統" reportLabel="成績項目明細" enqueue={enqueue} />);
  fireEvent.click(screen.getByRole('button', { name: '背景匯出 XLSX' }));
}

it('requires review before queueing and confirms only after the server accepts', async () => {
  let accept!: () => void;
  const enqueue = vi.fn(() => new Promise<void>((resolve) => { accept = resolve; }));
  setup(enqueue);
  expect(screen.getByRole('heading', { name: '確認建立背景匯出' })).toBeTruthy();
  expect(screen.getByText('XLSX')).toBeTruthy();
  const queue = screen.getByRole('button', { name: '加入匯出佇列' }) as HTMLButtonElement;
  expect(queue.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(queue);
  fireEvent.click(queue);
  expect(enqueue).toHaveBeenCalledTimes(1);
  expect(enqueue).toHaveBeenCalledWith('xlsx');
  expect(screen.queryByText('匯出工作已排入')).toBeNull();
  await act(async () => accept());
  expect(screen.getByRole('heading', { name: '匯出工作已排入' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '查看匯出進度' }).getAttribute('href')).toBe('/lms-admin/export-jobs');
});

it('keeps the choice and offers a status check when queueing fails', async () => {
  setup(vi.fn().mockRejectedValue(new Error('permission denied')));
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '加入匯出佇列' })));
  expect(screen.getByRole('heading', { name: '建立背景匯出未完成' })).toBeTruthy();
  expect(screen.getByText('permission denied')).toBeTruthy();
  expect(screen.queryByText('匯出工作已排入')).toBeNull();
  expect(screen.getByRole('link', { name: '查詢目前狀態' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回修改' }));
  expect(screen.getByRole('heading', { name: '確認建立背景匯出' })).toBeTruthy();
});
