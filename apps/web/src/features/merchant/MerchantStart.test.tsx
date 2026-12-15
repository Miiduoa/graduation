import type { ReactNode } from 'react';
import { render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MerchantStart } from './MerchantStart';

vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children, title }: { children: ReactNode; title: string }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

afterEach(() => vi.unstubAllGlobals());

it('gives new and returning merchants their own destinations without requiring a session', () => {
  const request = vi.fn();
  vi.stubGlobal('fetch', request);

  render(<MerchantStart />);

  expect(screen.getByRole('heading', { level: 1, name: '在 nuni 開店' })).toBeTruthy();
  const entry = screen.getByRole('navigation', { name: '店家開店入口' });
  expect(within(entry).getByRole('link', { name: '開始申請' }).getAttribute('href')).toBe(
    '/merchant/apply',
  );
  expect(within(entry).getByRole('link', { name: '我的門市' }).getAttribute('href')).toBe(
    '/merchant/workspace?view=locations',
  );
  expect(within(entry).getByRole('link', { name: '申請進度' }).getAttribute('href')).toBe(
    '/merchant/workspace?view=applications#merchant-applications-title',
  );
  expect(request).not.toHaveBeenCalled();
});

it('separates application review from preparing and opening the store without promising unavailable services', () => {
  render(<MerchantStart />);

  const flow = screen.getByRole('region', { name: '開店流程' });
  expect(
    within(flow)
      .getAllByRole('listitem')
      .map((item) => item.textContent),
  ).toEqual(['填寫申請', '審核進度', '準備店面', '確認開店']);
  const fields = screen.getByRole('region', { name: '申請資料' });
  expect(within(fields).getByText('學校與校區')).toBeTruthy();
  expect(within(fields).getByText('門市名稱與地址')).toBeTruthy();
  expect(within(fields).getByText('營業型態與登記資料')).toBeTruthy();
  expect(within(fields).getByText('聯絡方式')).toBeTruthy();
  expect(screen.queryByText(/工作天|免手續費|免費開店|站內補件|設定營業時間/)).toBeNull();
});
