import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import SavedPage from './page';

const data = vi.hoisted(() => ({
  search: 'tab=posts',
  schoolId: 'pu',
  uid: 'one' as string | null,
  account: '',
  favorites: vi.fn(),
  locations: vi.fn(),
  device: vi.fn(),
  posts: vi.fn(),
  replace: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: data.replace }),
  useSearchParams: () => new URLSearchParams(data.search),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: data.uid ? { uid: data.uid } : null, loading: false }),
}));
vi.mock('@/lib/useBrowsingSchoolPageContext', () => ({
  useBrowsingSchoolPageContext: () => ({
    schoolId: data.schoolId,
    schoolName: '靜宜大學',
    ready: true,
  }),
}));
vi.mock('@/lib/campusNavigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/campusNavigation')>()),
  useCampusNavigationSearch: () => 'campus=' + data.schoolId,
}));
vi.mock('@/features/nuni/Session', () => ({
  useNuniSession: () => ({ session: data.account ? { platformAccountId: data.account } : null }),
}));
vi.mock('../map/mapService', () => ({
  loadMapFavorites: data.favorites,
  loadMapLocations: data.locations,
}));
vi.mock('../map/deviceMapFavorites', () => ({ readDeviceMapFavorites: data.device }));
vi.mock('@/lib/community/bookmarks', () => ({ loadCampusPostBookmarks: data.posts }));

beforeEach(() => {
  data.search = 'tab=posts';
  data.uid = 'one';
  data.schoolId = 'pu';
  data.account = '';
  data.favorites.mockReset().mockResolvedValue(['east']);
  data.locations.mockReset().mockResolvedValue([{ id: 'east', name: '東館' }]);
  data.device.mockReset().mockReturnValue(['east']);
  data.posts.mockReset().mockResolvedValue({ ids: [], posts: [] });
});

it('sends an empty post collection straight to the 交流 校園 feed', async () => {
  render(<SavedPage />);
  const link = await screen.findByRole('link', { name: '前往交流' });
  expect(link.getAttribute('href')).toBe('/connect?tab=campus&campus=pu');
  expect(data.posts).toHaveBeenCalledWith('one', 'pu');
});

it('lists the same private post bookmarks as the community collection', async () => {
  data.posts.mockResolvedValue({
    ids: ['p1'],
    posts: [{ id: 'p1', title: '期末互評', content: '' }],
  });
  render(<SavedPage />);
  expect((await screen.findByRole('link', { name: '期末互評' })).getAttribute('href')).toBe(
    '/community/post/p1?schoolId=pu',
  );
});

it('keeps campus context when opening saved materials and places without a school account', () => {
  data.uid = null;
  data.search = 'campus=pu&tab=materials';
  const page = render(<SavedPage />);
  expect(screen.getByRole('link', { name: '收藏的教材' }).getAttribute('href')).toBe(
    '/classroom/material-bookmarks?campus=pu',
  );
  data.search = 'campus=pu&tab=places';
  page.rerender(<SavedPage />);
  expect(screen.getByRole('link', { name: '前往地圖' }).getAttribute('href')).toBe(
    '/map?campus=pu',
  );
  const login = new URL(
    screen.getByRole('link', { name: '登入' }).getAttribute('href')!,
    location.origin,
  );
  expect(login.searchParams.get('returnUrl')).toBe('/saved?tab=places&campus=pu');
  expect(data.favorites).not.toHaveBeenCalled();
  expect(data.device).not.toHaveBeenCalled();
  expect(data.posts).not.toHaveBeenCalled();
});

it('discards late posts after a campus switch and retries the current campus only', async () => {
  let finish!: (value: unknown) => void;
  data.posts
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockRejectedValueOnce(new Error('offline'));
  const page = render(<SavedPage />);
  data.schoolId = 'nthu';
  page.rerender(<SavedPage />);
  const retry = await screen.findByRole('button', { name: '重新讀取' });
  await act(async () => finish({ ids: ['old'], posts: [{ id: 'old', title: '前一校區' }] }));
  expect(screen.queryByText('前一校區')).toBeNull();
  fireEvent.click(retry);
  expect(await screen.findByRole('link', { name: '前往交流' })).toBeTruthy();
  expect(data.posts.mock.calls).toEqual([
    ['one', 'pu'],
    ['one', 'nthu'],
    ['one', 'nthu'],
  ]);
});

it.each(['all', 'places'])(
  'lists unique school favorites in %s with focused campus links',
  async (tab) => {
    data.search = 'tab=' + tab;
    data.account = 'account';
    data.favorites.mockResolvedValue(['east&west', 'east&west']);
    data.locations.mockResolvedValue([
      { id: 'east&west', name: '東西館' },
      { id: 'other', name: '北館' },
    ]);
    render(<SavedPage />);
    expect((await screen.findByRole('link', { name: '東西館' })).getAttribute('href')).toBe(
      '/map?focus=east%26west&campus=pu',
    );
    expect(screen.queryByText('北館')).toBeNull();
    expect(screen.queryByText('地點收藏尚未開放')).toBeNull();
    expect(screen.queryByRole('button', { name: '重新讀取地點' })).toBeNull();
    expect(data.favorites).toHaveBeenCalledWith('one', 'pu');
    expect(data.locations).toHaveBeenCalledWith('pu');
    expect(data.device).not.toHaveBeenCalled();
  },
);

it('uses account-scoped device favorites only for a platform-only user', async () => {
  data.search = 'tab=places';
  data.uid = null;
  data.account = 'account';
  render(<SavedPage />);
  expect(await screen.findByRole('link', { name: '東館' })).toBeTruthy();
  expect(data.device).toHaveBeenCalledWith('account', 'pu');
  expect(data.favorites).not.toHaveBeenCalled();
  expect(data.posts).not.toHaveBeenCalled();
});

it('retries school favorites without switching identities and excludes ambiguous and missing places', async () => {
  data.search = 'tab=places';
  data.account = 'account';
  data.favorites
    .mockRejectedValueOnce(new Error('denied'))
    .mockResolvedValue(['east', 'west', 'missing']);
  data.locations.mockResolvedValue([
    { id: 'east', name: '東館' },
    { id: 'east', name: '東側' },
    { id: 'west', name: '西館' },
  ]);
  render(<SavedPage />);
  fireEvent.click(await screen.findByRole('button', { name: '重新讀取地點' }));
  expect(await screen.findByRole('link', { name: '西館' })).toBeTruthy();
  expect(screen.getByText('部分地點暫時無法核對')).toBeTruthy();
  expect(screen.queryByText('東館')).toBeNull();
  expect(screen.queryByText('東側')).toBeNull();
  expect(data.device).not.toHaveBeenCalled();
});

it('keeps bundled Providence favorites available when the location catalog fails', async () => {
  data.search = 'tab=places';
  data.schoolId = 'tw-pu';
  data.favorites.mockResolvedValue(['pu-zhugu']);
  data.locations.mockRejectedValue(new Error('offline'));
  render(<SavedPage />);
  expect((await screen.findByRole('link', { name: '主顧樓' })).getAttribute('href')).toBe(
    '/map?focus=pu-zhugu&campus=tw-pu',
  );
  expect(screen.getByRole('button', { name: '重新讀取地點' })).toBeTruthy();
});

it('discards late results after a campus switch and clears places on logout', async () => {
  data.search = 'tab=places';
  let finish!: (value: unknown) => void;
  data.locations.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const page = render(<SavedPage />);
  await waitFor(() => expect(data.locations).toHaveBeenCalledWith('pu'));
  data.schoolId = 'nthu';
  page.rerender(<SavedPage />);
  expect((await screen.findByRole('link', { name: '東館' })).getAttribute('href')).toBe(
    '/map?focus=east&campus=nthu',
  );
  await act(async () => finish([{ id: 'east', name: '前一校區' }]));
  expect(screen.queryByText('前一校區')).toBeNull();
  data.uid = null;
  page.rerender(<SavedPage />);
  expect(screen.queryByText('東館')).toBeNull();
  expect(screen.getByRole('link', { name: '登入' })).toBeTruthy();
});

it('offers the map without loading the catalog for an empty collection', async () => {
  data.search = 'tab=places';
  data.favorites.mockResolvedValue([]);
  render(<SavedPage />);
  expect(await screen.findByText('還沒有收藏的地點')).toBeTruthy();
  expect(screen.getByRole('link', { name: '前往地圖' }).getAttribute('href')).toBe(
    '/map?campus=pu',
  );
  expect(data.locations).not.toHaveBeenCalled();
});
