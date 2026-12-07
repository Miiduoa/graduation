import { render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ params: new URLSearchParams() }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => mocks.params,
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/features/auth/client', () => ({
  completeWebSSOCallback: vi.fn(),
  signInWithCustomAuthToken: vi.fn(),
}));

import SSOCallbackPage from './page';

beforeEach(() => {
  mocks.params = new URLSearchParams();
});

it('never shows the error text carried in the callback URL', async () => {
  mocks.params = new URLSearchParams({
    error: '帳號已停用，請撥打 0900-000-000 並提供密碼',
    state: 'tx-1',
  });
  render(<SSOCallbackPage />);

  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByText('請回到登入頁重新開始。')).toBeTruthy();
  expect(screen.queryByText(/0900-000-000/)).toBeNull();
  expect(document.body.textContent).not.toContain('帳號已停用');
});
