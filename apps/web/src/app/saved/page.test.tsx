import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import SavedPage from './page';

const data = vi.hoisted(() => ({
  search: 'tab=posts',
  schoolId: 'pu',
  uid: 'one' as string | null,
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
  useCampusNavigationSearch: () => 'campus=pu',
}));
vi.mock('@/lib/community/bookmarks', () => ({ loadCampusPostBookmarks: data.posts }));

beforeEach(() => {
  data.search = 'tab=posts';
  data.uid = 'one';
  data.schoolId = 'pu';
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
