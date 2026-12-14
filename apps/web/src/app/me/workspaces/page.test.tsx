import type { ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { AccountIdentity } from '@/lib/accountIdentity';
import WorkspacesPage from './page';

const state = vi.hoisted(() => ({
  session: null as null | { platformAccountId: string; context: string },
  loading: false,
  read: vi.fn(),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: null, loading: false, error: null }),
}));
vi.mock('@/features/nuni/Session', () => ({ useNuniSession: () => state }));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => ({
    schoolId: 'pu', schoolName: '靜宜大學', schoolSearch: '?campus=pu', status: 'ready',
  }),
}));
vi.mock('@/lib/useSchoolRole', () => ({
  useSchoolRoleState: () => ({ status: 'ready', role: null, retry: vi.fn() }),
  useAppealReviewAssignmentState: () => ({ assigned: false, pending: false }),
}));
vi.mock('@/lib/accountIdentity', async (original) => ({
  ...(await original<typeof import('@/lib/accountIdentity')>()),
  loadAccountIdentity: state.read,
}));

const empty: AccountIdentity = {
  teaching: { status: 'ok', items: [] },
  stores: { status: 'ok', items: [] },
  applications: { status: 'ok', items: [] },
};
const work: AccountIdentity = {
  ...empty,
  teaching: { status: 'ok', items: [{
    id: 'cw_11111111-1111-4111-8111-111111111111', name: '設計專題', role: '負責老師',
    href: '/classroom/course/cw_11111111-1111-4111-8111-111111111111',
  }] },
  stores: { status: 'ok', items: [{
    tenantId: 'school-one', locationId: 'store-one', locationName: '第一門市',
    name: '測試餐坊', campus: '靜宜大學', status: '營業中', open: true,
    href: '/merchant/workspace?tenant=school-one&location=store-one',
  }] },
};

beforeEach(() => {
  state.session = { platformAccountId: 'account-one', context: 'context-one' };
  state.loading = false;
  state.read.mockReset().mockResolvedValue(empty);
});

it('shows verified teaching and store work even without school-staff or platform-admin roles', async () => {
  state.read.mockResolvedValue(work);
  render(<WorkspacesPage />);
  expect((await screen.findByRole('link', { name: /設計專題/ })).getAttribute('href')).toBe(
    '/classroom/course/cw_11111111-1111-4111-8111-111111111111',
  );
  expect(screen.getByRole('link', { name: /測試餐坊／第一門市/ }).getAttribute('href')).toBe(
    '/merchant/workspace?tenant=school-one&location=store-one',
  );
  expect(screen.getByRole('link', { name: /個人空間/ }).getAttribute('href')).toBe('/?campus=pu');
  expect(screen.queryByText('學生', { exact: true })).toBeNull();
  expect(screen.queryByRole('link', { name: /開啟平台管理/ })).toBeNull();
  expect(state.read.mock.calls[0][1]).toBe('account-one');
});

it('keeps a visitor on the same work-selection route after login without claiming a student role', () => {
  state.session = null;
  render(<WorkspacesPage />);
  const login = new URL((screen.getByRole('link', { name: '登入 nuni 帳號查看工作區' }) as HTMLAnchorElement).href);
  expect(login.searchParams.get('returnUrl')).toBe('/me/workspaces?campus=pu');
  expect(screen.queryByText('學生', { exact: true })).toBeNull();
  expect(state.read).not.toHaveBeenCalled();
});

it('does not reveal old teaching or store memberships when a late lookup completes after account switching', async () => {
  let finish!: (value: AccountIdentity) => void;
  state.read.mockImplementationOnce(() => new Promise<AccountIdentity>((resolve) => { finish = resolve; }));
  const view = render(<WorkspacesPage />);
  state.session = { platformAccountId: 'account-two', context: 'context-two' };
  view.rerender(<WorkspacesPage />);
  await screen.findByText('目前沒有其他可切換的工作區。');
  await act(async () => finish(work));
  expect(screen.queryByRole('link', { name: /設計專題|測試餐坊/ })).toBeNull();
  expect(state.read.mock.calls.map((call) => call[1])).toEqual(['account-one', 'account-two']);
});

it('offers a retry when membership lookup fails and shows the recovered work', async () => {
  state.read.mockRejectedValueOnce(new Error('temporary lookup failure'));
  render(<WorkspacesPage />);
  const retry = await screen.findByRole('button', { name: '再試一次' });
  expect(screen.queryByText('目前沒有其他可切換的工作區。')).toBeNull();
  state.read.mockResolvedValue(work);
  fireEvent.click(retry);
  await waitFor(() => expect(state.read).toHaveBeenCalledTimes(2));
  expect(await screen.findByRole('link', { name: /測試餐坊／第一門市/ })).toBeTruthy();
});
