import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import ConnectServicesPage from './page';

const state = vi.hoisted(() => ({ query: '' }));

vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children, title }: { children: ReactNode; title?: string }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));
vi.mock('@/lib/campusNavigation', async () => ({
  useCampusNavigationSearch: () => 'schoolId=nthu&campus=nthu',
  campusServiceHref: (await import('@/lib/campusNavigationLinks')).campusServiceHref,
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(state.query),
}));

afterEach(() => {
  cleanup();
  state.query = '';
});

it('社群服務收齊交流頁放不下的入口，保留目前校園', () => {
  render(<ConnectServicesPage />);
  expect(screen.getByRole('heading', { name: '社群服務', level: 1 })).toBeTruthy();
  const expected: [string, string, string | null][] = [
    ['限時與打卡', '/community', 'realtime'],
    ['追蹤的動態', '/connect', 'following'],
    ['校園看板', '/community', 'boards'],
    ['學習夥伴', '/community', 'buddy'],
    ['跨校公開交流', '/social', null],
    ['朋友', '/friends', null],
    ['我的社團', '/clubs', null],
    ['私訊', '/dms', null],
  ];
  for (const [name, pathname, tab] of expected) {
    const url = new URL(screen.getByRole('link', { name }).getAttribute('href')!, 'https://x');
    expect(url.pathname, name).toBe(pathname);
    expect(url.searchParams.get('tab'), name).toBe(tab);
    expect(url.searchParams.get('campus'), name).toBe('nthu');
  }
});

it('不顯示說明小字或項目數', () => {
  render(<ConnectServicesPage />);
  expect(screen.queryByText(/共 \d+ 項/)).toBeNull();
  for (const node of screen.queryAllByText('使用 nuni 帳號', { exact: false })) {
    expect(node.className).toMatch(/srOnly/);
  }
});
