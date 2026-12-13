import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CourseGroupsPanel, type CourseGroupsApi } from './CourseGroupsPanel';

afterEach(cleanup);

function setup(api: Partial<CourseGroupsApi> = {}) {
  const full: CourseGroupsApi = {
    list: vi.fn().mockResolvedValue([
      { id: 'g1', name: '第 1 組', max_members: null, is_self_signup: false },
    ]),
    autoAssign: vi.fn().mockResolvedValue(12),
    ...api,
  };
  render(<CourseGroupsPanel courseId="course-1" courseTitle="合成課程" api={full} />);
  return full;
}

async function reachReview(count = '6') {
  fireEvent.click(await screen.findByRole('button', { name: '自動隨機分組' }));
  fireEvent.change(screen.getByLabelText(/目標組數/), { target: { value: count } });
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
}

it('lists real groups, and shows loading, empty and failed states distinctly', async () => {
  setup();
  expect(screen.getByRole('status').textContent).toContain('正在讀取小組');
  expect(await screen.findByText('第 1 組')).toBeTruthy();
  expect(screen.getByText('成員上限未設定')).toBeTruthy();
  cleanup();
  setup({ list: vi.fn().mockResolvedValue([]) });
  expect(await screen.findByText('這門課還沒有小組')).toBeTruthy();
  cleanup();
  setup({ list: vi.fn().mockRejectedValue(new Error('x')) });
  expect(await screen.findByText('無法讀取課程小組')).toBeTruthy();
});

it('validates the group count and requires the review check before one write', async () => {
  const api = setup();
  await reachReview('0');
  expect(screen.getByRole('alert').textContent).toContain('1 到 200');
  fireEvent.change(screen.getByLabelText(/目標組數/), { target: { value: '6' } });
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  expect(screen.getByRole('heading', { name: '確認自動隨機分組' })).toBeTruthy();
  const confirm = screen.getByRole('button', { name: '確認分組' });
  expect(confirm).toHaveProperty('disabled', true);
  fireEvent.click(screen.getByRole('checkbox', { name: '我已核對內容' }));
  await act(async () => {
    fireEvent.click(confirm);
    fireEvent.click(confirm);
  });
  expect(api.autoAssign).toHaveBeenCalledTimes(1);
  expect(api.autoAssign).toHaveBeenCalledWith('course-1', 6);
  expect(await screen.findByRole('heading', { name: '課程成員已分組' })).toBeTruthy();
  expect(screen.getByText('12')).toBeTruthy();
});

it('keeps the draft and never claims success when the write fails', async () => {
  setup({ autoAssign: vi.fn().mockRejectedValue(new Error('denied')) });
  await reachReview('4');
  fireEvent.click(screen.getByRole('checkbox', { name: '我已核對內容' }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '確認分組' }));
  });
  expect(await screen.findByRole('heading', { name: '自動隨機分組未完成' })).toBeTruthy();
  expect(screen.queryByText('課程成員已分組')).toBeNull();
  expect((screen.getByLabelText(/目標組數/) as HTMLInputElement).value).toBe('4');
  expect(screen.getByRole('button', { name: '查詢目前狀態' })).toBeTruthy();
});
