import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const result: { data: unknown[] | null; error: { message: string } | null } = { data: [], error: null };
vi.mock('@/components/RequireAdmin', () => ({
  RequireAdmin: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/lib/supabase-browser', () => ({
  getBrowserSupabase: () => ({
    from: () => ({
      select: () => ({ order: () => ({ limit: async () => result }) }),
    }),
  }),
}));
import AuditLogsPage from './page';

const row = {
  id: 'a1',
  actor_id: 'admin-uid',
  action: 'school_staff.add',
  entity_type: 'school',
  entity_id: 'staff-uid',
  payload: { result: 'ok' },
  created_at: '2026-12-11T01:42:00Z',
};

beforeEach(() => {
  result.data = [row];
  result.error = null;
});

it('lists loaded audit rows and opens one detail pane (R307D / R308D)', async () => {
  render(<AuditLogsPage />);
  expect(await screen.findByText('school_staff.add')).toBeTruthy();
  expect(screen.getByRole('heading', { name: '操作紀錄' })).toBeTruthy();
  fireEvent.click(screen.getByText('school_staff.add'));
  expect(screen.getByRole('heading', { name: '操作紀錄詳情' })).toBeTruthy();
  expect(screen.getByText('staff-uid')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回紀錄' }));
  expect(screen.getByRole('heading', { name: '操作紀錄' })).toBeTruthy();
});

it('keeps a failed read distinct from an empty log', async () => {
  result.data = null;
  result.error = { message: 'permission denied' };
  render(<AuditLogsPage />);
  expect(await screen.findByText('操作紀錄讀取失敗')).toBeTruthy();
  expect(screen.queryByText('目前沒有操作紀錄')).toBeNull();
  expect(screen.queryByText('permission denied')).toBeNull();
});

it('shows a search count and a no-match state only while searching', async () => {
  render(<AuditLogsPage />);
  await screen.findByText('school_staff.add');
  fireEvent.change(screen.getByLabelText('搜尋已載入紀錄'), { target: { value: '不存在' } });
  expect(screen.getByText('已載入紀錄沒有符合項目')).toBeTruthy();
  expect(screen.getByText('符合 0 筆')).toBeTruthy();
});
