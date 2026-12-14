import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import SignInMethodsPage from './page';

const auth = vi.hoisted(() => ({
  user: null as null | { email: string | null },
  loading: false,
}));
const nuni = vi.hoisted(() => ({
  value: null as null | { session: unknown; loading: boolean; error: string; pendingLogout: boolean },
}));

vi.mock('@/components/AuthGuard', () => ({ useAuth: () => auth }));
vi.mock('@/features/nuni/Session', () => ({ useOptionalNuniSession: () => nuni.value }));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children, title }: { children: React.ReactNode; title?: string }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

beforeEach(() => {
  auth.user = null;
  auth.loading = false;
  nuni.value = null;
});
afterEach(cleanup);

it('shows an unlinked school account with a link action and no captions', () => {
  render(<SignInMethodsPage />);
  expect(screen.getByRole('heading', { name: '登入方式' })).toBeTruthy();
  expect(screen.getByText('尚未連結')).toBeTruthy();
  expect(screen.getByRole('link', { name: '連結 TronClass' }).getAttribute('href')).toBe('/login');
  expect(screen.getByRole('link', { name: '選擇 Google 帳號' }).getAttribute('href')).toBe(
    '/auth/account?method=google',
  );
  expect(screen.queryByText('主要登入方式')).toBeNull();
  expect(screen.queryByRole('link', { name: '重新確認 TronClass 帳號' })).toBeNull();
});

it('marks the school account as primary and masks the account', () => {
  auth.user = { email: '411012345@pu.edu.tw' };
  nuni.value = { session: { platformAccountId: 'p1' }, loading: false, error: '', pendingLogout: false };
  render(<SignInMethodsPage />);
  expect(screen.getByText('主要登入方式')).toBeTruthy();
  expect(screen.getByText('•••• 2345')).toBeTruthy();
  expect(screen.queryByText(/411012345/)).toBeNull();
  expect(screen.getByRole('link', { name: '選擇 Google 帳號' }).getAttribute('href')).toBe(
    '/auth/platform/link/google',
  );
  expect(screen.getByRole('link', { name: '重新確認 TronClass 帳號' }).getAttribute('href')).toBe(
    '/login?reconnect=school',
  );
  // 登出在帳號設定裡；舊的校方帳號頁不認得 TronClass 登入，會顯示尚未登入。
  expect(screen.getByRole('link', { name: /登出或切換帳號/ }).getAttribute('href')).toBe(
    '/settings?section=account',
  );
  expect(screen.queryByRole('link', { name: /校方帳號/ })).toBeNull();
});

it('does not claim a platform state while the session is unresolved', () => {
  nuni.value = { session: null, loading: false, error: 'failed', pendingLogout: false };
  render(<SignInMethodsPage />);
  expect(screen.getByText('待確認')).toBeTruthy();
  expect(screen.queryByText('已登入')).toBeNull();
});
