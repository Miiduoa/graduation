import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const result: { data: unknown[] | null; error: { message: string } | null } = { data: [], error: null };
vi.mock('@/components/RequireAdmin', () => ({
  RequireAdmin: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('../LmsAdminTabs', () => ({ LmsAdminTabs: () => null }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/supabase-browser', () => {
  const chain = {
    eq: () => chain,
    limit: () => ({ order: async () => result }),
  };
  return { getBrowserSupabase: () => ({ from: () => ({ select: () => chain }) }) };
});
import AdminMembersPage from './page';

beforeEach(() => {
  result.data = [
    { course_id: 'c1', user_id: 'usr-101', role: 'student', profiles: { display_name: '真實姓名' }, courses: { title: '資料庫系統' } },
  ];
  result.error = null;
});

it('shows the member snapshot with role labels and a search (R359D)', async () => {
  render(<AdminMembersPage />);
  expect(await screen.findByText('真實姓名')).toBeTruthy();
  expect(screen.getByText('學生')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('搜尋成員'), { target: { value: 'usr-999' } });
  expect(screen.getByText('已載入成員沒有符合項目')).toBeTruthy();
});

it('separates a read failure from an empty course', async () => {
  result.data = null;
  result.error = { message: 'rls' };
  render(<AdminMembersPage />);
  expect(await screen.findByText('課程成員讀取失敗')).toBeTruthy();
  expect(screen.queryByText('目前沒有課程成員')).toBeNull();
});
