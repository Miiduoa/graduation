import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LmsCreateFlow, lmsCreateMissingField, taipeiLocalToIso } from './LmsCreateFlow';

afterEach(cleanup);

const copy = {
  title: '新增線上會議',
  doneTitle: '線上會議已建立',
  failedTitle: '新增線上會議未完成',
  submitLabel: '新增會議',
};
const fields = [
  { key: 'title', label: '會議標題', required: true },
  { key: 'url', label: '會議網址', type: 'url' as const, required: true },
  { key: 'startsAt', label: '開始時間', type: 'datetime-local' as const, required: true },
];

function fill() {
  fireEvent.change(screen.getByLabelText('會議標題 *'), { target: { value: '期末討論' } });
  fireEvent.change(screen.getByLabelText('會議網址 *'), { target: { value: 'https://meet.example/abc' } });
  fireEvent.change(screen.getByLabelText('開始時間 *'), { target: { value: '2026-12-18T14:00' } });
}

it('converts Taipei local time and validates required and https fields', () => {
  expect(taipeiLocalToIso('2026-12-18T14:00')).toBe('2026-12-18T14:00:00+08:00');
  expect(taipeiLocalToIso('tomorrow')).toBe('');
  expect(lmsCreateMissingField(fields, { title: '', url: '', startsAt: '' })).toBe('請填寫會議標題。');
  expect(lmsCreateMissingField(fields, { title: 'a', url: 'http://x', startsAt: '2026-12-18T14:00' })).toBe(
    '會議網址需要以 https:// 開頭。',
  );
});

it('shows the created state only after the server accepts the row', async () => {
  const submit = vi.fn(async () => null);
  const onClose = vi.fn();
  render(<LmsCreateFlow copy={copy} courseTitle="資料庫系統" fields={fields} submit={submit} onClose={onClose} />);
  fireEvent.click(screen.getByRole('button', { name: '新增會議' }));
  expect(submit).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toBe('請填寫會議標題。');
  fill();
  fireEvent.click(screen.getByRole('button', { name: '新增會議' }));
  expect(await screen.findByRole('heading', { name: '線上會議已建立' })).toBeTruthy();
  expect(submit).toHaveBeenCalledWith({ title: '期末討論', url: 'https://meet.example/abc', startsAt: '2026-12-18T14:00' });
  expect(screen.getByText('2026/12/18 14:00')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回列表' }));
  expect(onClose).toHaveBeenCalled();
});

it('keeps every field when the write is not confirmed and offers a status check', async () => {
  const submit = vi.fn(async () => 'permission denied for table course_meetings');
  const onClose = vi.fn();
  render(<LmsCreateFlow copy={copy} courseTitle="資料庫系統" fields={fields} submit={submit} onClose={onClose} />);
  fill();
  fireEvent.click(screen.getByRole('button', { name: '新增會議' }));
  expect(await screen.findByText('資料未確認儲存，已保留本次填寫內容。')).toBeTruthy();
  expect(screen.getByText('permission denied for table course_meetings')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '線上會議已建立' })).toBeNull();
  expect((screen.getByLabelText('會議標題 *') as HTMLInputElement).value).toBe('期末討論');
  fireEvent.click(screen.getByRole('button', { name: '查詢目前狀態' }));
  expect(onClose).toHaveBeenCalled();
});
