import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import SavedPage from './page';

const data = vi.hoisted(() => ({
  schoolId: 'pu',
  uid: 'one',
  map: vi.fn(),
  device: vi.fn(),
  posts: vi.fn(),
  places: vi.fn(),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: data.uid ? { uid: data.uid } : null }),
}));
vi.mock('@/features/nuni/Session', () => ({
  useNuniSession: () => ({ session: { platformAccountId: 'account', context: 'a' } }),
}));
vi.mock('@/features/nuni/MaterialBookmarks', () => ({ MaterialBookmarks: () => <h2>教材</h2> }));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => ({
    schoolId: data.schoolId,
    schoolSearch: '?campus=' + data.schoolId,
    status: 'ready',
  }),
}));
vi.mock('../../map/mapService', () => ({
  loadMapLocations: data.places,
  loadMapFavorites: data.map,
}));
vi.mock('../../map/deviceMapFavorites', () => ({ readDeviceMapFavorites: data.device }));
vi.mock('../../map/providenceCampus', () => ({
  withProvidenceCampusPlaces: (_id: string, items: unknown[]) => items,
}));
vi.mock('@/lib/community/bookmarks', () => ({ loadCampusPostBookmarks: data.posts }));

beforeEach(() => {
  vi.resetAllMocks();
  data.uid = 'one';
  data.schoolId = 'pu';
  data.map.mockResolvedValue(['east']);
  data.places.mockResolvedValue([{ id: 'east', name: '東館' }]);
  data.posts.mockResolvedValue({
    ids: ['p1'],
    posts: [{ id: 'p1', schoolId: 'pu', title: '期末互評' }],
  });
});

it('整合多個來源，地點和貼文開啟原始紀錄，切換分類保留可見範圍', async () => {
  render(<SavedPage />);
  expect(screen.getByRole('heading', { name: '教材' })).toBeTruthy();
  expect((await screen.findByRole('link', { name: '東館' })).getAttribute('href')).toBe(
    '/map?focus=east&campus=pu',
  );
  expect((await screen.findByRole('link', { name: '期末互評' })).getAttribute('href')).toBe(
    '/community/post/p1?campus=pu',
  );
  fireEvent.click(screen.getByRole('button', { name: '地點' }));
  expect(screen.queryByRole('link', { name: '期末互評' })).toBeNull();
  expect(data.map).toHaveBeenCalledWith('one', 'pu');
  expect(data.device).not.toHaveBeenCalled();
});

it('校園改變時丟棄晚到的貼文，拒絕其他學校的資料', async () => {
  let finish!: (value: unknown) => void;
  data.posts.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const page = render(<SavedPage />);
  data.schoolId = 'nthu';
  page.rerender(<SavedPage />);
  finish({ ids: ['old'], posts: [{ id: 'old', schoolId: 'pu', title: '前一校區' }] });
  expect(await screen.findByRole('button', { name: '重新讀取貼文' })).toBeTruthy();
  expect(screen.queryByText('前一校區')).toBeNull();
  expect(screen.queryByText('期末互評')).toBeNull();
});

it('學校讀取失敗不改用裝置資料，重新讀取會排除無法唯一定位的地點', async () => {
  data.map.mockRejectedValueOnce(new Error('denied'));
  data.places.mockResolvedValue([
    { id: 'east', name: '東館' },
    { id: 'east', name: '東側' },
  ]);
  render(<SavedPage />);
  fireEvent.click(await screen.findByRole('button', { name: '重新讀取地點' }));
  expect(await screen.findByText(/部分內容暫時無法核對/)).toBeTruthy();
  expect(screen.queryByText('東館')).toBeNull();
  expect(data.device).not.toHaveBeenCalled();
});

it('只有平台身分時使用該帳號的地點，不讀校內貼文', async () => {
  data.uid = '';
  data.device.mockReturnValue(['east']);
  render(<SavedPage />);
  expect(await screen.findByText('東館')).toBeTruthy();
  expect(data.device).toHaveBeenCalledWith('account', 'pu');
  expect(data.map).not.toHaveBeenCalled();
  expect(data.posts).not.toHaveBeenCalled();
});
