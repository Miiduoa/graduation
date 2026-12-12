import type { ReactNode } from 'react';
import { render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import PrivacyPage from './page';

vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children, title }: { children: ReactNode; title: string }) => (
    <main><h1>{title}</h1>{children}</main>
  ),
}));

it('provides direct privacy actions before the full policy without requiring a session', () => {
  render(<PrivacyPage />);
  const actions = screen.getByRole('region', { name: '管理資料與通知' });
  expect(within(actions).getByRole('link', { name: /隱私與資料管理/ }).getAttribute('href'))
    .toBe('/privacy/manage');
  expect(within(actions).getByRole('link', { name: /個人資料申請/ }).getAttribute('href'))
    .toBe('/privacy/requests');
  expect(within(actions).getByRole('link', { name: /Cookie 設定/ }).getAttribute('href'))
    .toBe('/cookies');
  expect(within(actions).getByRole('link', { name: /通知與退訂/ }).getAttribute('href'))
    .toBe('/unsubscribe');
  expect(actions.textContent).not.toMatch(/查詢、取得副本|查看必要儲存|依訊息來源選擇/);
  const policy = screen.getByRole('article', { name: '隱私權政策內容' });
  expect(actions.compareDocumentPosition(policy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
