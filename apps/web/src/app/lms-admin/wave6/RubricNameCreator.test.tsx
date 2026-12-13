import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { RubricContentUnavailable, RubricNameCreator } from './RubricNameCreator';

const insert = vi.fn();
vi.mock('@/lib/supabase-browser', () => ({
  getBrowserSupabase: () => ({ from: () => ({ insert: (...args: unknown[]) => insert(...args) }) }),
}));

const courses = [{ id: 'c1', title: '資料庫系統' }];

beforeEach(() => insert.mockReset());

test('建立規準名稱：伺服器確認後才顯示已建立', async () => {
  const onClose = vi.fn();
  render(<RubricNameCreator courses={courses} initialCourseId="c1" onClose={onClose} />);
  const submit = screen.getByRole('button', { name: '建立規準' });
  expect(submit).toHaveProperty('disabled', true);
  fireEvent.change(screen.getByLabelText('規準名稱 *'), { target: { value: '期末報告規準' } });
  insert.mockResolvedValueOnce({ error: null });
  fireEvent.click(submit);
  expect(await screen.findByRole('heading', { name: '評分規準名稱已建立' })).toBeTruthy();
  expect(insert).toHaveBeenCalledWith({ course_id: 'c1', title: '期末報告規準' });
  fireEvent.click(screen.getByRole('button', { name: '返回規準列表' }));
  expect(onClose).toHaveBeenCalledWith(true);
});

test('建立失敗時保留填寫內容並顯示未完成', async () => {
  render(<RubricNameCreator courses={courses} initialCourseId="c1" onClose={vi.fn()} />);
  fireEvent.change(screen.getByLabelText('規準名稱 *'), { target: { value: '期末報告規準' } });
  insert.mockResolvedValueOnce({ error: { message: 'x' } });
  fireEvent.click(screen.getByRole('button', { name: '建立規準' }));
  expect(await screen.findAllByRole('heading', { name: '建立評分規準名稱未完成' })).not.toHaveLength(0);
  expect(screen.getByText('這次變更未完成，請核對內容與目前狀態。')).toBeTruthy();
  expect(screen.getByLabelText('規準名稱 *')).toHaveProperty('value', '期末報告規準');
  expect(screen.queryByText('評分規準名稱已建立')).toBeNull();
});

test('規準內容尚未開放時只顯示狀態，不提供假編輯器', () => {
  render(<RubricContentUnavailable title="期末報告規準" onBack={vi.fn()} />);
  expect(screen.getByText('評分規準內容尚未開放')).toBeTruthy();
  expect(screen.getByText('尚未開放')).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();
});
