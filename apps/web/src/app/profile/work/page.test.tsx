import type { ReactNode } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import WorkPage from './page';

const state = vi.hoisted(() => ({
  session: null as null | {
    platformAccountId: string;
    context: string;
    isPlatformOperator?: boolean;
  },
  role: null as string | null,
  roleStatus: 'ready',
  retry: vi.fn(),
  read: vi.fn(),
  loading: false,
  assigned: false,
  uid: '',
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: state.uid ? { uid: state.uid } : null }),
}));
vi.mock('@/features/nuni/Session', () => ({ useNuniSession: () => state }));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => ({
    schoolId: 'tw-pu',
    schoolName: '靜宜大學',
    schoolSearch: '?campus=tw-pu',
    status: 'ready',
  }),
}));
vi.mock('@/lib/useSchoolRole', () => ({
  useSchoolRoleState: () => ({ status: state.roleStatus, role: state.role, retry: state.retry }),
  useAppealReviewAssignmentState: () => ({ assigned: state.assigned, pending: false }),
}));
vi.mock('@/lib/accountIdentity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/accountIdentity')>()),
  loadAccountIdentity: state.read,
}));
beforeEach(() => {
  state.roleStatus = 'ready';
  state.uid = '';
  state.role = null;
  state.assigned = false;
  state.loading = false;
  state.session = null;
  const empty = { status: 'ok', items: [] };
  state.read.mockReset().mockResolvedValue({ teaching: empty, stores: empty, applications: empty });
});

it('不接受網址指定工作身分，校方資格不足時仍能回個人空間', () => {
  window.history.replaceState({}, '', '/profile/work?role=admin');
  render(<WorkPage />);
  expect(screen.queryByRole('link', { name: /開啟平台管理/ })).toBeNull();
  // 老師／店家／平台管理入口只留在登入頁，已登入的工作頁不列。
  expect(screen.queryByRole('link', { name: '平台管理員登入' })).toBeNull();
  expect(screen.queryByRole('link', { name: '第一次申請店家進駐' })).toBeNull();
  expect(screen.queryByRole('link', { name: '學生與教師進入課程' })).toBeNull();
  expect(screen.queryByRole('link', { name: /課務申訴審核/ })).toBeNull();
  expect(screen.getByRole('link', { name: /個人空間/ }).getAttribute('href')).toBe(
    '/?campus=tw-pu',
  );
  expect(state.read).not.toHaveBeenCalled();
});

it('只有 TronClass 帳號也能進入獲指派的課務，保留校園並撤下已失效的權限', () => {
  state.uid = 'u';
  state.assigned = true;
  state.role = 'teacher';
  const view = render(<WorkPage />);
  expect(screen.getByRole('link', { name: /課務申訴審核/ }).getAttribute('href')).toBe(
    '/teacher/appeals?campus=tw-pu',
  );
  expect(screen.getByRole('link', { name: '今天的教學' }).getAttribute('href')).toBe(
    '/teacher?campus=tw-pu',
  );
  state.roleStatus = 'error';
  state.role = null;
  state.assigned = false;
  view.rerender(<WorkPage />);
  expect(screen.queryByRole('link', { name: /課務申訴審核/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新確認校方身分' }));
  expect(state.retry).toHaveBeenCalledOnce();
  expect(screen.queryByText(/目前沒有其他/)).toBeNull();
});

it('平台操作員換成一般帳號後重新確認，查核中不顯示舊的工作區', async () => {
  state.session = { platformAccountId: 'one', context: 'a', isPlatformOperator: true };
  const view = render(<WorkPage />);
  expect(await screen.findByRole('link', { name: /開啟平台管理/ })).toBeTruthy();
  state.loading = true;
  view.rerender(<WorkPage />);
  expect(screen.queryByRole('link', { name: /開啟平台管理/ })).toBeNull();
  state.loading = false;
  state.session = { platformAccountId: 'two', context: 'b' };
  view.rerender(<WorkPage />);
  expect(await screen.findByText(/目前沒有其他可切換/)).toBeTruthy();
  expect(state.read.mock.calls.map((call) => call[1])).toEqual(['one', 'two']);
});
