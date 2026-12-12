import type { ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import UnsubscribePage from './page';
import MarketingPage from './marketing/page';

vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));

it('separates browser cancellation from the reviewable marketing draft and carries only deletion intent', () => {
  const view = render(<UnsubscribePage />);
  expect(screen.getByRole('button', { name: '取消此瀏覽器推播' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '準備行銷退訂信' }).getAttribute('href')).toBe(
    '/unsubscribe/marketing',
  );
  expect(screen.getByRole('link', { name: '個人資料申請' }).getAttribute('href')).toBe(
    '/privacy/requests?right=delete',
  );
  view.unmount();
  render(<MarketingPage />);
  expect(screen.getByRole('textbox', { name: '可複製的行銷退訂信' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '複製退訂信' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '返回' }).getAttribute('href')).toBe('/unsubscribe');
});

it('separates browser cancellation from the reviewable marketing draft and carries only deletion intent', () => {
  const view = render(<UnsubscribePage />);
  expect(screen.getByRole('button', { name: '取消此瀏覽器推播' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '準備行銷退訂信' }).getAttribute('href')).toBe(
    '/unsubscribe/marketing',
  );
  expect(screen.getByRole('link', { name: '個人資料申請' }).getAttribute('href')).toBe(
    '/privacy/requests?right=delete',
  );
  view.unmount();
  render(<MarketingPage />);
  expect(screen.getByRole('textbox', { name: '可複製的行銷退訂信' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '複製退訂信' })).toBeTruthy();
  expect(screen.getByRole('link', { name: SUPPORT_EMAIL }).getAttribute('href')).toBe(
    `mailto:${SUPPORT_EMAIL}`,
  );
  expect(screen.getByRole('link', { name: '個人資料申請' }).getAttribute('href')).toBe(
    '/privacy/requests?right=delete',
  );
});
