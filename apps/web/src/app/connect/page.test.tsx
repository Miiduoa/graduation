import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ConnectPage from './page';

const state = vi.hoisted(() => ({
  auth: { user: null as { uid: string } | null, loading: false, error: null as unknown },
  platform: {
    session: null as { platformAccountId: string } | null,
    loading: false,
    error: '',
    pendingLogout: false,
  },
  school: { selectedSchool: { id: 'nthu' }, loading: false, catalogStatus: 'ready' },
  hydrated: true,
  query: '',
}));

vi.mock('@/features/social/SocialWorkspace', () => ({
  SocialWorkspace: ({
    boardHome,
    children,
  }: {
    boardHome?: boolean;
    children?: ReactNode;
  }) => (
    <>
      {boardHome ? <h1>Campus board</h1> : null}
      {children}
    </>
  ),
}));
vi.mock('../community/_components/FeedTab', () => ({
  FeedTab: ({ schoolId, preview }: { schoolId: string; preview: { view: string; showAll: () => void } }) => (
    <button onClick={preview.showAll}>動態 {schoolId} {preview.view}</button>
  ),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => state.auth }));
vi.mock('@/features/nuni/Session', () => ({ useOptionalNuniSession: () => state.platform }));
vi.mock('@/lib/useClientHydrated', () => ({ useClientHydrated: () => state.hydrated }));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => state.school,
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(state.query) }));

beforeEach(() => {
  window.history.replaceState({}, '', '/connect');
});
afterEach(() => {
  cleanup();
  state.auth = { user: null, loading: false, error: null };
  state.platform = { session: null, loading: false, error: '', pendingLogout: false };
  state.school = { selectedSchool: { id: 'nthu' }, loading: false, catalogStatus: 'ready' };
  state.hydrated = true;
  state.query = '';
});

it('opens the shared discussion board directly from the Community tab', () => {
  render(<ConnectPage />);
  expect(screen.getByRole('heading', { name: 'Campus board' })).toBeTruthy();
});

it('把私人對話與服務通知分開，保留同一個已選校園', () => {
  render(<ConnectPage />);
  for (const [name, pathname] of [
    ['校內私訊', '/dms'],
    ['校內通知', '/messages'],
    ['公告', '/announcements'],
  ]) {
    const href = new URL(
      screen.getByRole('link', { name }).getAttribute('href')!,
      'https://campus.example',
    );
    expect(href.pathname).toBe(pathname);
    expect(href.searchParams.get('schoolId')).toBe('nthu');
    expect(href.searchParams.get('campus')).toBe('nthu');
  }
  expect(screen.getByRole('heading', { name: '服務目錄', level: 2 })).toBeTruthy();
  const idleCount = screen.getByRole('status');
  expect(idleCount.textContent).toBe('共 7 項服務');
  expect(idleCount.className).toMatch(/srOnly/);
});

it('服務列只顯示名稱，不在每列附帳號小字或頁首導語', () => {
  render(<ConnectPage />);
  for (const name of ['公告', '跨校公開交流', '校園交流']) {
    const link = screen.getByRole('link', { name });
    expect(link.querySelector('h3, h4')?.textContent).toBe(name);
  }
  const described = (name: string) =>
    document.getElementById(screen.getByRole('link', { name }).getAttribute('aria-describedby')!);
  expect(described('公告')?.textContent).toContain('可直接瀏覽');
  expect(described('跨校公開交流')?.textContent).toContain('nuni 帳號');
  expect(described('校園交流')?.textContent).toContain('學校帳號');
  for (const caption of ['可直接瀏覽', 'nuni 帳號', '學校帳號']) {
    for (const node of screen.queryAllByText(caption, { exact: false })) {
      expect(node.className).toMatch(/srOnly/);
    }
  }
  expect(screen.queryByText('從這裡開始', { exact: false })).toBeNull();
  expect(screen.queryByText('公告可直接閱讀', { exact: false })).toBeNull();
});

it.each([
  [
    'nuni 帳號',
    () => {
      state.platform.session = { platformAccountId: 'platform-a' };
    },
  ],
  [
    '學校帳號',
    () => {
      state.auth.user = { uid: 'student-a' };
    },
  ],
] as const)('%s 登入後列表維持相同順序，不另外插入推薦標籤', (_label, signIn) => {
  const guest = render(<ConnectPage />);
  const directory = () => within(screen.getByRole('region', { name: '服務搜尋結果' }));
  const guestOrder = directory().getAllByRole('link').map((link) => link.textContent);
  guest.unmount();
  signIn();
  render(<ConnectPage />);
  expect(directory().getAllByRole('link').map((link) => link.textContent)).toEqual(guestOrder);
  expect(screen.queryByText('從這裡開始')).toBeNull();
});

it('nuni 帳號登入後仍可前往跨校公開交流，不標示校內社群已可用', () => {
  state.platform.session = { platformAccountId: 'platform-a' };
  render(<ConnectPage />);
  const social = screen.getByRole('link', { name: '跨校公開交流' });
  expect(screen.queryByText('從這裡開始')).toBeNull();
  expect(
    screen.queryByText('從跨校公開交流開始。校內話題、訊息與好友會另外確認學校帳號。'),
  ).toBeNull();
  expect(new URL(social.getAttribute('href')!, 'https://campus.example').pathname).toBe('/social');
});

it('學校帳號可進入校內動態，公開交流仍保留', () => {
  state.auth.user = { uid: 'student-a' };
  render(<ConnectPage />);
  expect(screen.getByRole('link', { name: '校園交流' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '跨校公開交流' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '找人' })).toBeTruthy();
  expect(screen.queryByText('從這裡開始')).toBeNull();
});

it.each(['loading', 'error', 'pendingLogout'] as const)('平台 %s 狀態不沿用舊帳號推薦', (mode) => {
  state.platform.session = { platformAccountId: 'platform-a' };
  if (mode === 'error') state.platform.error = 'session expired';
  else state.platform[mode] = true;
  render(<ConnectPage />);
  expect(screen.queryByText('從這裡開始')).toBeNull();
  expect(screen.getByRole('link', { name: '公告' })).toBeTruthy();
});

it('尚未 hydration 或學校狀態未確認時，不推論舊的學校登入仍有效', () => {
  state.auth.user = { uid: 'old-user' };
  state.hydrated = false;
  const view = render(<ConnectPage />);
  expect(screen.queryByText('從這裡開始')).toBeNull();
  state.hydrated = true;
  state.auth.loading = true;
  view.rerender(<ConnectPage />);
  expect(screen.queryByText('從這裡開始')).toBeNull();
});

it('可依需求找到好友，清空分類後能搜尋 Google 公開話題', () => {
  render(<ConnectPage />);
  fireEvent.click(screen.getByRole('button', { name: '找人與聊天' }));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '好友' } });
  expect(screen.getAllByRole('link')).toHaveLength(1);
  expect(screen.getByRole('link', { name: '找人' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '全部' }));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Google' } });
  expect(screen.getAllByRole('link')).toHaveLength(1);
  expect(screen.getByRole('link', { name: '跨校公開交流' })).toBeTruthy();
});

it('校園、追蹤沿用學校身分，跨校與發表只帶選校參數，切換使用者重設動態', () => {
  state.auth.user = { uid: 'first' };
  state.query = 'token=hidden&returnUrl=/admin';
  const page = render(<ConnectPage />);
  expect(screen.getByRole('button', { name: '動態 nthu all' })).toBeTruthy();
  for (const [label, path] of [['跨校', '/social'], ['發表', '/community/post/new'], ['訊息', '/dms']]) {
    const url = new URL(screen.getByRole('link', { name: label }).getAttribute('href')!, location.href);
    expect(url.pathname).toBe(path);
    expect(url.searchParams.get('campus')).toBe('nthu');
    expect(url.searchParams.has('token')).toBe(false);
    expect(url.searchParams.has('returnUrl')).toBe(false);
  }
  fireEvent.click(screen.getByRole('button', { name: '追蹤' }));
  fireEvent.click(screen.getByRole('button', { name: '動態 nthu following' }));
  expect(screen.getByRole('button', { name: '校園' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: '追蹤' }));
  state.auth.user = { uid: 'next' };
  page.rerender(<ConnectPage />);
  expect(screen.getByRole('button', { name: '動態 nthu all' })).toBeTruthy();
  state.auth.loading = true;
  page.rerender(<ConnectPage />);
  expect(screen.queryByText(/動態 nthu/)).toBeNull();
});
