import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConnectFeed, formatPostAge } from './ConnectFeed';

const data = vi.hoisted(() => ({
  posts: [] as Record<string, unknown>[],
  saved: [] as string[],
  save: vi.fn(async () => {}),
  remove: vi.fn(async () => {}),
}));

vi.mock('@/lib/community/firestore', () => ({
  fetchRecentCampusPosts: async () => data.posts,
  fetchSchoolDirectoryProfiles: async (_school: string, uids: string[]) =>
    uids.map((uid) => ({ uid, displayName: uid === 'u1' ? '庭安' : '攝影社' })),
}));
vi.mock('@/lib/community/follows', () => ({ listFollowingIds: async () => ['u1'] }));
vi.mock('@/lib/community/bookmarks', () => ({
  listCampusPostBookmarkIds: async () => data.saved,
  saveCampusPostBookmark: data.save,
  removeCampusPostBookmark: data.remove,
}));

afterEach(() => {
  cleanup();
  data.posts = [];
  data.saved = [];
  data.save.mockClear();
  data.remove.mockClear();
});

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);

it('貼文卡片（Figma M31）：作者、發文時間、內容、回覆數與收藏', async () => {
  data.posts = [
    { id: 'p1', anonymous: false, authorUid: 'u1', title: '圖書館讀書會', content: '明天下午整理資料庫筆記', commentCount: 8, createdAt: minutesAgo(20) },
    { id: 'p2', anonymous: false, authorUid: 'u2', title: '校園傍晚', content: '週三下課後一起拍照', commentCount: 0, createdAt: minutesAgo(90) },
  ];
  data.saved = ['p2'];
  render(<ConnectFeed mode="campus" uid="me" schoolId="pu" composeHref="/compose" onExploreCampus={() => {}} />);
  expect(await screen.findByText('庭安')).toBeTruthy();
  expect(screen.getByText('20 分鐘前')).toBeTruthy();
  expect(screen.getByText('1 小時前')).toBeTruthy();
  const replies = screen.getByRole('link', { name: '8 則回覆：圖書館讀書會' });
  expect(replies.getAttribute('href')).toBe('/community/post/p1?schoolId=pu#reply');
  expect(screen.getByRole('link', { name: '回覆：校園傍晚' })).toBeTruthy();
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '已收藏：校園傍晚' }).getAttribute('aria-pressed')).toBe('true'),
  );
  fireEvent.click(screen.getByRole('button', { name: '收藏：圖書館讀書會' }));
  await waitFor(() => expect(data.save).toHaveBeenCalledWith('me', 'pu', 'p1'));
  expect(await screen.findByRole('button', { name: '已收藏：圖書館讀書會' })).toBeTruthy();
});

it('追蹤模式只顯示追蹤作者的貼文，沒有時引導回校園貼文', async () => {
  data.posts = [{ id: 'p2', anonymous: false, authorUid: 'u2', title: '校園傍晚', content: '', createdAt: minutesAgo(5) }];
  const explore = vi.fn();
  render(<ConnectFeed mode="following" uid="me" schoolId="pu" composeHref="/compose" onExploreCampus={explore} />);
  fireEvent.click(await screen.findByRole('button', { name: '探索校園貼文' }));
  expect(explore).toHaveBeenCalled();
});

it('發文時間：剛剛、分鐘、小時，超過一天顯示日期', () => {
  const now = new Date('2026-12-14T08:00:00+08:00').getTime();
  expect(formatPostAge(new Date(now - 10_000), now)).toBe('剛剛');
  expect(formatPostAge(new Date(now - 20 * 60_000), now)).toBe('20 分鐘前');
  expect(formatPostAge(new Date(now - 3 * 3_600_000), now)).toBe('3 小時前');
  expect(formatPostAge(new Date(now - 2 * 86_400_000), now)).toMatch(/^12\/12 \d{2}:\d{2}$/);
  expect(formatPostAge(null, now)).toBe('');
});
