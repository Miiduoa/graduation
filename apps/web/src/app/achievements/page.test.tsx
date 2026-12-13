import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import AchievementsPage from './page';
import { loadMyAchievements, normalizeAchievements } from '@/lib/achievements';

const auth = vi.hoisted(() => ({ uid: 'user-a' as string | null, loading: false }));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: auth.uid ? { uid: auth.uid } : null, loading: auth.loading }),
}));
vi.mock('@/lib/achievements', async (original) => ({
  ...(await original<typeof import('@/lib/achievements')>()),
  loadMyAchievements: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  auth.uid = 'user-a';
  auth.loading = false;
});

test('signed-out visitors see the sign-in state and nothing is read', async () => {
  auth.uid = null;
  render(<AchievementsPage />);
  expect(screen.getByRole('heading', { name: '登入後查看個人成就' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '登入 nuni' }).getAttribute('href')).toContain('achievements');
  expect(loadMyAchievements).not.toHaveBeenCalled();
});

test('records show after loading, completed only when the record says so', async () => {
  vi.mocked(loadMyAchievements).mockResolvedValue({
    status: 'ready',
    schoolId: 'school-a',
    rows: [
      { id: 'a', name: '完成第一份課程作業', completed: true },
      { id: 'b', name: '持續學習', completed: false },
    ],
  });
  render(<AchievementsPage />);
  expect(screen.getByRole('heading', { name: '正在讀取成就紀錄' })).toBeTruthy();
  expect(await screen.findByText('完成第一份課程作業')).toBeTruthy();
  expect(screen.getByText('已完成')).toBeTruthy();
  expect(screen.getByText('已記錄')).toBeTruthy();
});

test('empty, failed and no-school states stay distinct', async () => {
  vi.mocked(loadMyAchievements).mockResolvedValueOnce({ status: 'ready', schoolId: 's', rows: [] });
  const empty = render(<AchievementsPage />);
  expect(await screen.findByRole('heading', { name: '目前沒有可顯示的成就紀錄' })).toBeTruthy();
  empty.unmount();

  vi.mocked(loadMyAchievements).mockRejectedValueOnce(new Error('permission-denied'));
  render(<AchievementsPage />);
  expect(await screen.findByRole('heading', { name: '成就紀錄暫時無法讀取' })).toBeTruthy();
  expect(screen.queryByText('目前沒有可顯示的成就紀錄')).toBeNull();
  vi.mocked(loadMyAchievements).mockResolvedValueOnce({ status: 'no-school' });
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' }));
  expect(await screen.findByText('尚未確認學校')).toBeTruthy();
  expect(screen.getByRole('heading', { name: '確認學校後查看個人成就' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '登入後查看個人成就' })).toBeNull();
});

test('normalization drops other accounts, other schools and catalog-only badges', () => {
  const rows = normalizeAchievements(
    [
      { id: 'mine', schoolId: 'school-a', achievementId: 'catalog-1' },
      { id: 'other-user', userId: 'user-b', schoolId: 'school-a', name: '別人成就' },
      { id: 'other-school', schoolId: 'school-b', name: '其他學校成就' },
      { id: 'progress', schoolId: 'school-a', name: '進度', progress: 9999 },
    ],
    [
      { id: 'catalog-1', name: '真正的徽章名稱' },
      { id: 'unearned', name: '未取得的徽章' },
    ],
    'user-a',
    'school-a',
  );
  expect(rows.map((row) => [row.name, row.completed])).toEqual([
    ['真正的徽章名稱', false],
    ['進度', false],
  ]);
});
