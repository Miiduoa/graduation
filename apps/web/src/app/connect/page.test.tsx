import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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

it('交流首頁（Figma M31）：校園／社團／訊息、校園貼文、發布貼文與社群服務', () => {
  state.auth.user = { uid: 'student-a' };
  render(<ConnectPage />);
  expect(screen.getByRole('heading', { name: '交流', level: 1 })).toBeTruthy();
  const sections = screen.getByRole('navigation', { name: '社群分類' });
  const links = within(sections).getAllByRole('link');
  expect(links.map((link) => link.textContent)).toEqual(['校園', '社團', '訊息']);
  expect(links[0].getAttribute('aria-current')).toBe('page');
  const paths = links.map((link) => new URL(link.getAttribute('href')!, 'https://x'));
  expect(paths.map((url) => url.pathname)).toEqual(['/connect', '/clubs', '/dms']);
  for (const url of paths) {
    expect(url.searchParams.get('schoolId')).toBe('nthu');
    expect(url.searchParams.get('campus')).toBe('nthu');
  }
  expect(screen.queryByRole('tablist')).toBeNull();
  expect(screen.getByText('feed:campus')).toBeTruthy();
  const compose = new URL(screen.getByRole('link', { name: '發布貼文' }).getAttribute('href')!, 'https://x');
  expect(compose.pathname).toBe('/community/post/new');
  expect(compose.searchParams.get('schoolId')).toBe('nthu');
  expect(compose.searchParams.get('campus')).toBe('nthu');
  const services = new URL(
    screen.getByRole('link', { name: '限時動態與社群服務' }).getAttribute('href')!,
    'https://x',
  );
  expect(services.pathname).toBe('/connect/services');
  expect(services.searchParams.get('campus')).toBe('nthu');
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

it('舊連結 ?tab=following 仍讀取追蹤動態，並可回到校園貼文', () => {
  state.auth.user = { uid: 'student-a' };
  state.query = 'campus=nthu&tab=following';
  render(<ConnectPage />);
  expect(screen.getByRole('heading', { name: '追蹤的動態' })).toBeTruthy();
  expect(screen.getByText('feed:following')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '追蹤的動態，校園貼文' }));
  expect(state.replace).toHaveBeenCalledWith('/connect?campus=nthu', { scroll: false });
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

it('未登入 TronClass 時不讀取校內貼文，顯示 TronClass 登入入口', () => {
  render(<ConnectPage />);
  expect(screen.getByText('登入 TronClass 查看校園貼文')).toBeTruthy();
  expect(screen.queryByText(/學校帳號|登入學校/)).toBeNull();
  const login = new URL(screen.getByRole('link', { name: '登入 TronClass' }).getAttribute('href')!, 'https://x');
  expect(login.pathname).toBe('/login');
  expect(login.searchParams.get('returnUrl')).toBe('/connect');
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
  expect(screen.queryByRole('link', { name: '發布貼文' })).toBeNull();
});

it('發布貼文與訊息不轉送網址上的 token／returnUrl，切換使用者時重新讀取動態', () => {
  state.auth.user = { uid: 'first' };
  state.query = 'token=hidden&returnUrl=/admin';
  const page = render(<ConnectPage />);
  for (const label of ['發布貼文', '訊息', '限時動態與社群服務']) {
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
