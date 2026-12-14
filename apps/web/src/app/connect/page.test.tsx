import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import ConnectPage from './page';

const state = vi.hoisted(() => ({
  auth: { user: null as { uid: string } | null, loading: false, error: null as unknown },
  ready: true,
  query: '',
  replace: vi.fn(),
  feed: vi.fn(),
}));

vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children, title }: { children: ReactNode; title?: string }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => state.auth }));
vi.mock('@/components/SchoolScopePlaceholder', () => ({
  SchoolScopePlaceholder: () => <p>選擇學校清單</p>,
}));
vi.mock('@/lib/campusNavigation', async () => ({
  useCampusNavigationSearch: () => (state.ready ? 'schoolId=nthu&campus=nthu' : ''),
  campusServiceHref: (await import('@/lib/campusNavigationLinks')).campusServiceHref,
}));
vi.mock('@/lib/useBrowsingSchoolPageContext', () => ({
  useBrowsingSchoolPageContext: () => ({ schoolId: 'nthu', ready: state.ready }),
}));
vi.mock('@/features/connect/ConnectFeed', () => ({
  ConnectFeed: (props: { mode: string; schoolId: string; uid: string }) => {
    state.feed(props);
    return <p>feed:{props.mode}</p>;
  },
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(state.query),
  useRouter: () => ({ replace: state.replace }),
}));

afterEach(() => {
  cleanup();
  state.auth = { user: null, loading: false, error: null };
  state.ready = true;
  state.query = '';
  state.replace.mockReset();
  state.feed.mockReset();
});

it('交流首頁：發表、訊息、三個分類與我的社團／朋友入口', () => {
  state.auth.user = { uid: 'student-a' };
  render(<ConnectPage />);
  expect(screen.getByRole('heading', { name: '交流', level: 1 })).toBeTruthy();
  const compose = new URL(screen.getByRole('link', { name: '發表' }).getAttribute('href')!, 'https://x');
  expect(compose.pathname).toBe('/community/post/new');
  expect(compose.searchParams.get('schoolId')).toBe('nthu');
  expect(compose.searchParams.get('campus')).toBe('nthu');
  const dms = new URL(screen.getByRole('link', { name: '訊息' }).getAttribute('href')!, 'https://x');
  expect(dms.pathname).toBe('/dms');
  expect(dms.searchParams.get('schoolId')).toBe('nthu');
  expect(dms.searchParams.get('campus')).toBe('nthu');
  expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['校園', '跨校', '追蹤']);
  expect(screen.getByRole('tab', { name: '校園' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByText('feed:campus')).toBeTruthy();
  expect(new URL(screen.getByRole('link', { name: '我的課程' }).getAttribute('href')!, 'https://x').pathname).toBe('/school-courses');
  expect(new URL(screen.getByRole('link', { name: '課程公告' }).getAttribute('href')!, 'https://x').pathname).toBe('/announcements');
  expect(new URL(screen.getByRole('link', { name: '我的社團' }).getAttribute('href')!, 'https://x').pathname).toBe('/clubs');
  expect(new URL(screen.getByRole('link', { name: '朋友' }).getAttribute('href')!, 'https://x').pathname).toBe('/friends');
});

it('通知改由頂部鈴鐺開啟，列表不再顯示服務目錄、項目數或說明小字', () => {
  render(<ConnectPage />);
  expect(screen.queryByRole('link', { name: '通知' })).toBeNull();
  expect(screen.queryByRole('heading', { name: '服務目錄' })).toBeNull();
  expect(screen.queryByText(/共 \d+ 項服務/)).toBeNull();
  for (const caption of ['可直接瀏覽', 'Google 帳號', '儲存在此裝置']) {
    for (const node of screen.queryAllByText(caption, { exact: false })) {
      expect(node.className).toMatch(/srOnly/);
    }
  }
});

it('分類切換寫入 ?tab=，追蹤分頁讀取追蹤動態', () => {
  state.auth.user = { uid: 'student-a' };
  state.query = 'campus=nthu&tab=following';
  render(<ConnectPage />);
  expect(screen.getByText('feed:following')).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: '跨校' }));
  expect(state.replace).toHaveBeenCalledWith('/connect?campus=nthu&tab=public', { scroll: false });
});

it('跨校分頁連到公開交流，不讀取校內貼文', () => {
  state.auth.user = { uid: 'student-a' };
  state.query = 'tab=public';
  render(<ConnectPage />);
  const social = new URL(screen.getByRole('link', { name: '跨校公開交流' }).getAttribute('href')!, 'https://x');
  expect(social.pathname).toBe('/social');
  expect(social.searchParams.get('campus')).toBe('nthu');
  expect(state.feed).not.toHaveBeenCalled();
});

it('未登入 TronClass 時不讀取校內貼文，顯示登入入口', () => {
  render(<ConnectPage />);
  expect(screen.getByText('登入學校以查看校園貼文')).toBeTruthy();
  expect(state.feed).not.toHaveBeenCalled();
});

it('尚未選擇學校時顯示公開入口、登入後開啟訊息與選擇學校', () => {
  state.ready = false;
  render(<ConnectPage />);
  expect(screen.getByRole('link', { name: '校園活動' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '公告' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '登入後開啟訊息' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '選擇學校' })).toBeTruthy();
  expect(screen.getByText('選擇學校清單')).toBeTruthy();
  expect(screen.queryByRole('link', { name: '發表' })).toBeNull();
});

it('發表與訊息不轉送網址上的 token／returnUrl，切換使用者時重新讀取動態', () => {
  state.auth.user = { uid: 'first' };
  state.query = 'token=hidden&returnUrl=/admin';
  const page = render(<ConnectPage />);
  for (const label of ['發表', '訊息']) {
    const url = new URL(screen.getByRole('link', { name: label }).getAttribute('href')!, 'https://x');
    expect(url.searchParams.get('campus')).toBe('nthu');
    expect(url.searchParams.has('token')).toBe(false);
    expect(url.searchParams.has('returnUrl')).toBe(false);
  }
  expect(state.feed).toHaveBeenLastCalledWith(expect.objectContaining({ uid: 'first' }));
  state.auth.user = { uid: 'next' };
  page.rerender(<ConnectPage />);
  expect(state.feed).toHaveBeenLastCalledWith(expect.objectContaining({ uid: 'next' }));
  state.feed.mockReset();
  state.auth.loading = true;
  page.rerender(<ConnectPage />);
  expect(state.feed).not.toHaveBeenCalled();
});
