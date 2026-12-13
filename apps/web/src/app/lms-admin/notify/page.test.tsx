import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import AdminNotifyPage from './page';

const rpc = vi.fn();
const insert = vi.fn();
vi.mock('@/components/RequireAdmin', () => ({
  RequireAdmin: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/RichTextEditor', () => ({
  RichTextEditor: ({ value, onChange }: { value: string; onChange(v: string): void }) => (
    <textarea aria-label="公告內容" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));
vi.mock('@/lib/supabase-browser', () => ({
  getBrowserSupabase: () => ({
    rpc,
    from: () => ({ insert }),
    auth: { getUser: async () => ({ data: { user: { id: 'teacher' } } }) },
  }),
}));

beforeEach(() => {
  rpc.mockReset();
  insert.mockReset();
});

function fillNotification() {
  fireEvent.change(screen.getByRole('textbox', { name: '課程' }), { target: { value: 'course-1' } });
  fireEvent.change(screen.getByRole('textbox', { name: '標題' }), { target: { value: '下週教室異動' } });
  fireEvent.change(screen.getByLabelText('內文'), { target: { value: '改至 203' } });
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
}

test('通知需先核對內容，收到伺服器回覆後才顯示已建立', async () => {
  rpc.mockResolvedValue({ data: 12, error: null });
  render(<AdminNotifyPage />);
  fillNotification();
  expect(screen.getByRole('heading', { name: '確認發送課程通知' })).toBeTruthy();
  const send = screen.getByRole('button', { name: '發送通知' }) as HTMLButtonElement;
  expect(send.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  expect(send.disabled).toBe(false);
  expect(screen.queryByText('通知已建立')).toBeNull();
  fireEvent.click(send);
  await screen.findByRole('heading', { name: '通知已建立' });
  expect(screen.getByText('12 人')).toBeTruthy();
  expect(rpc).toHaveBeenCalledWith('notify_course_members', {
    p_course_id: 'course-1',
    p_title: '下週教室異動',
    p_body: '改至 203',
  });
});

test('伺服器拒絕時顯示未完成並保留填寫內容', async () => {
  rpc.mockResolvedValue({ data: null, error: { message: '沒有發送權限' } });
  render(<AdminNotifyPage />);
  fillNotification();
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '發送通知' }));
  await screen.findByRole('heading', { name: '發送課程通知未完成' });
  expect(screen.getByText('沒有發送權限')).toBeTruthy();
  expect(screen.getByRole('link', { name: '查詢目前狀態' })).toBeTruthy();
  expect(screen.queryByText('通知已建立')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '返回修改' }));
  expect((screen.getByRole('textbox', { name: '標題' }) as HTMLInputElement).value).toBe('下週教室異動');
});

test('沒有回覆時顯示待確認，不自動重送', async () => {
  rpc.mockRejectedValue(new TypeError('Failed to fetch'));
  render(<AdminNotifyPage />);
  fillNotification();
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '發送通知' }));
  await screen.findByRole('heading', { name: '課程通知結果待確認' });
  expect(rpc).toHaveBeenCalledTimes(1);
});

test('排程公告顯示已排程；指定角色發布尚未開放且不能送出', async () => {
  insert.mockResolvedValue({ error: null });
  render(<AdminNotifyPage />);
  fireEvent.click(screen.getByRole('button', { name: '課程公告' }));
  fireEvent.change(screen.getByRole('textbox', { name: '課程' }), { target: { value: 'course-1' } });
  fireEvent.change(screen.getByRole('textbox', { name: '標題' }), { target: { value: '期末報告繳交方式' } });
  fireEvent.change(screen.getByLabelText('對象範圍'), { target: { value: 'role' } });
  expect(screen.getByRole('heading', { name: '指定角色發布尚未開放' })).toBeTruthy();
  expect((screen.getByRole('button', { name: '確認內容' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '改為全課程' }));
  fireEvent.change(screen.getByLabelText('排程發布'), { target: { value: '2026-12-14T09:00' } });
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '確認發布公告' }));
  await screen.findByRole('heading', { name: '公告已排程' });
  expect(screen.getByText('2026/12/14 09:00')).toBeTruthy();
  await waitFor(() =>
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({ course_id: 'course-1', visibility_scope: 'course', author_id: 'teacher' }),
    ),
  );
});
