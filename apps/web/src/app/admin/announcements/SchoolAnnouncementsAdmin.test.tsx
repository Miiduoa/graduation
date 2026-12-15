import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { SchoolAnnouncementsAdmin } from './SchoolAnnouncementsAdmin';
import type { Announcement } from '@/lib/firebase';
import { FirebaseError } from 'firebase/app';
import {
  bulkUpdateSchoolAnnouncements,
  deleteSchoolAnnouncement,
  listSchoolAnnouncementsForAdmin,
  upsertSchoolAnnouncement,
} from '@/lib/schoolAnnouncementsAdmin';
import { listOperatorAnnouncements } from '@/lib/platformOversightClient';

const mocks = vi.hoisted(() => ({
  user: null as null | { uid: string },
  loading: false,
  operator: false,
  role: null as string | null,
  roleStatus: 'ready' as 'loading' | 'ready' | 'error',
  retry: vi.fn(),
  campus: {
    status: 'ready' as 'ready' | 'loading' | 'error' | 'unselected',
    schoolId: 'pu' as string | null,
    schoolName: '靜宜大學',
    schoolSearch: '?schoolId=pu&campus=pu',
  },
}));

vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: mocks.user, loading: mocks.loading }),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => mocks.campus,
}));
vi.mock('@/lib/useSchoolRole', () => ({
  useSchoolRoleState: () => ({ status: mocks.roleStatus, role: mocks.role, retry: mocks.retry }),
}));
vi.mock('@/features/nuni/Session', () => ({
  useNuniSession: () => ({
    session: mocks.operator
      ? {
          isPlatformOperator: true,
          platformAccountId: 'pa_1',
          context: 'c'.repeat(43),
        }
      : null,
    loading: false,
    error: '',
    pendingLogout: false,
    refresh: vi.fn(),
    logout: vi.fn(),
  }),
}));
vi.mock('@/lib/platformOversightClient', () => ({
  listOperatorAnnouncements: vi.fn(),
  upsertOperatorAnnouncement: vi.fn(),
  hideOperatorAnnouncement: vi.fn(),
}));
vi.mock('@/lib/schoolAnnouncementsAdmin', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/schoolAnnouncementsAdmin')>();
  return {
    ...actual,
    listSchoolAnnouncementsForAdmin: vi.fn(),
    upsertSchoolAnnouncement: vi.fn(),
    deleteSchoolAnnouncement: vi.fn(),
    bulkUpdateSchoolAnnouncements: vi.fn(),
  };
});
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function announcement(id: string, title: string, schoolId = 'pu'): Announcement {
  return { id, title, body: '內容', publishedAt: '2026-11-01T08:00:00.000Z', schoolId };
}

function selectSchool(schoolId: string) {
  mocks.campus = {
    status: 'ready',
    schoolId,
    schoolName: schoolId === 'pu' ? '靜宜大學' : '清華大學',
    schoolSearch: `?schoolId=${schoolId}&campus=${schoolId}`,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user = { uid: 'admin-1' };
  mocks.loading = false;
  mocks.operator = false;
  mocks.role = 'admin';
  mocks.roleStatus = 'ready';
  mocks.retry.mockReset();
  mocks.campus = {
    status: 'ready',
    schoolId: 'pu',
    schoolName: '靜宜大學',
    schoolSearch: '?schoolId=pu&campus=pu',
  };
  vi.mocked(upsertSchoolAnnouncement).mockReset();
  vi.mocked(listSchoolAnnouncementsForAdmin)
    .mockReset()
    .mockResolvedValue([
      {
        id: 'ann-1',
        title: '既有公告',
        body: '內容',
        publishedAt: '2026-11-01T08:00:00.000Z',
        source: '教務處',
        pinned: true,
        schoolId: 'pu',
      },
    ]);
});

it('lists school announcements for an admin and allows editing', async () => {
  render(<SchoolAnnouncementsAdmin />);
  expect(screen.getByRole('heading', { name: '校園公告' })).toBeTruthy();
  await waitFor(() => expect(listSchoolAnnouncementsForAdmin).toHaveBeenCalledWith('pu'));
  expect(await screen.findByText('置頂 · 既有公告')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '編輯' }));
  expect(screen.getByRole('heading', { name: '修改校園公告' })).toBeTruthy();
  expect(screen.getByDisplayValue('既有公告')).toBeTruthy();
});

it('hides the editor when the existing role flag is not admin or editor', async () => {
  mocks.role = 'student';
  render(<SchoolAnnouncementsAdmin />);
  expect(await screen.findByText('目前帳號無法管理公告')).toBeTruthy();
  expect(listSchoolAnnouncementsForAdmin).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: '確認內容' })).toBeNull();
});

it('asks guests to sign in before managing announcements', () => {
  mocks.user = null;
  render(<SchoolAnnouncementsAdmin />);
  expect(screen.getByRole('heading', { name: '請先登入' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '前往登入' }).getAttribute('href')).toBe(
    '/login?returnUrl=%2Fadmin%2Fannouncements%3FschoolId%3Dpu%26campus%3Dpu',
  );
});

it.each(['pu', 'nthu'])(
  'opens the public list and announcement in the managed school %s',
  async (schoolId) => {
    selectSchool(schoolId);
    render(<SchoolAnnouncementsAdmin />);
    expect(await screen.findByText('置頂 · 既有公告')).toBeTruthy();
    expect(screen.getByRole('link', { name: '查看公開公告列表' }).getAttribute('href')).toBe(
      `/announcements?schoolId=${schoolId}&campus=${schoolId}`,
    );
    expect(screen.getByRole('link', { name: '查看公開頁' }).getAttribute('href')).toBe(
      `/announcements/ann-1?schoolId=${schoolId}&campus=${schoolId}`,
    );
  },
);

it('keeps the public list reachable before the first announcement is published', async () => {
  vi.mocked(listSchoolAnnouncementsForAdmin).mockResolvedValue([]);
  render(<SchoolAnnouncementsAdmin />);
  expect(await screen.findByText('尚無本校公告')).toBeTruthy();
  expect(screen.queryByText(/可在左側表單發布第一則/)).toBeNull();
  expect(screen.queryByRole('group', { name: '處理目前篩選的公告' })).toBeNull();
  expect(screen.getByRole('link', { name: '查看公開公告列表' })).toBeTruthy();
});

it('shows a confirmed missing membership as no access with recovery and a same-school public exit', () => {
  mocks.role = null;
  render(<SchoolAnnouncementsAdmin />);
  expect(screen.getByRole('heading', { name: '目前帳號無法管理公告' })).toBeTruthy();
  expect(screen.queryByText('正在確認校管權限…')).toBeNull();
  expect(screen.getByRole('link', { name: '查看公開公告' }).getAttribute('href')).toBe(
    '/announcements?schoolId=pu&campus=pu',
  );
  fireEvent.click(screen.getByRole('button', { name: '重新確認權限' }));
  expect(mocks.retry).toHaveBeenCalledOnce();
  expect(listSchoolAnnouncementsForAdmin).not.toHaveBeenCalled();
});

it('keeps a public exit and retry available while only unconfirmed membership is available', () => {
  mocks.roleStatus = 'loading';
  selectSchool('nthu');
  render(<SchoolAnnouncementsAdmin />);
  expect(screen.getByRole('status').textContent).toContain('正在確認校管權限');
  expect(screen.getByRole('link', { name: '查看公開公告' }).getAttribute('href')).toBe(
    '/announcements?schoolId=nthu&campus=nthu',
  );
  fireEvent.click(screen.getByRole('button', { name: '重新確認權限' }));
  expect(mocks.retry).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: '確認內容' })).toBeNull();
  expect(listSchoolAnnouncementsForAdmin).not.toHaveBeenCalled();
});

it('recovers from a membership read failure only after retry confirms the current role', async () => {
  mocks.roleStatus = 'error';
  mocks.role = null;
  mocks.retry.mockImplementation(() => {
    mocks.roleStatus = 'loading';
  });
  const { rerender } = render(<SchoolAnnouncementsAdmin />);
  expect(screen.getByRole('heading', { name: '暫時無法確認校管權限' })).toBeTruthy();
  expect(screen.getByRole('alert')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重新確認權限' }));
  expect(mocks.retry).toHaveBeenCalledOnce();
  rerender(<SchoolAnnouncementsAdmin />);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('status').textContent).toContain('正在確認校管權限');
  expect(listSchoolAnnouncementsForAdmin).not.toHaveBeenCalled();
  mocks.roleStatus = 'ready';
  mocks.role = 'admin';
  rerender(<SchoolAnnouncementsAdmin />);
  expect(await screen.findByText('置頂 · 既有公告')).toBeTruthy();
  expect(screen.getByRole('button', { name: '確認內容' })).toBeTruthy();
  expect(listSchoolAnnouncementsForAdmin).toHaveBeenCalledExactlyOnceWith('pu');
});

it.each(['school', 'account'] as const)(
  'clears the previous draft and list on %s changes and ignores its pending save completion',
  async (change) => {
    const save = deferred<{ success: true; announcementId: string }>();
    vi.mocked(upsertSchoolAnnouncement).mockReturnValueOnce(save.promise);
    const { rerender } = render(<SchoolAnnouncementsAdmin />);
    await screen.findByText('置頂 · 既有公告');
    fireEvent.click(screen.getByRole('button', { name: '編輯' }));
    fireEvent.change(screen.getByLabelText('標題 *'), { target: { value: '前一範圍的草稿' } });
    fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
    fireEvent.click(screen.getByLabelText('我已核對內容'));
    fireEvent.click(screen.getByRole('button', { name: '儲存變更' }));
    await waitFor(() => expect(upsertSchoolAnnouncement).toHaveBeenCalledOnce());
    expect(upsertSchoolAnnouncement).toHaveBeenCalledWith(
      expect.objectContaining({ schoolId: 'pu', announcementId: 'ann-1', title: '前一範圍的草稿' }),
    );

    const nextList = deferred<Announcement[]>();
    vi.mocked(listSchoolAnnouncementsForAdmin).mockReturnValueOnce(nextList.promise);
    if (change === 'school') selectSchool('nthu');
    else mocks.user = { uid: 'admin-2' };
    rerender(<SchoolAnnouncementsAdmin />);
    expect((screen.getByLabelText('標題 *') as HTMLInputElement).value).toBe('');
    expect(screen.queryByText('置頂 · 既有公告')).toBeNull();
    await waitFor(() => expect(listSchoolAnnouncementsForAdmin).toHaveBeenCalledTimes(2));
    await act(async () =>
      nextList.resolve([announcement('ann-2', '目前範圍的公告', mocks.campus.schoolId!)]),
    );
    fireEvent.click(screen.getByRole('button', { name: '編輯' }));
    fireEvent.change(screen.getByLabelText('標題 *'), { target: { value: '目前範圍的新草稿' } });

    await act(async () => save.resolve({ success: true, announcementId: 'ann-1' }));
    expect(screen.getByRole('heading', { name: '修改校園公告' })).toBeTruthy();
    expect((screen.getByLabelText('標題 *') as HTMLInputElement).value).toBe('目前範圍的新草稿');
    expect(screen.getByText('目前範圍的公告')).toBeTruthy();
    expect(listSchoolAnnouncementsForAdmin).toHaveBeenCalledTimes(2);
    expect(upsertSchoolAnnouncement).toHaveBeenCalledOnce();
  },
);

it('ignores old list results and failures after an A to B to A campus change', async () => {
  const oldA = deferred<Announcement[]>();
  const oldB = deferred<Announcement[]>();
  const currentA = deferred<Announcement[]>();
  vi.mocked(listSchoolAnnouncementsForAdmin)
    .mockReturnValueOnce(oldA.promise)
    .mockReturnValueOnce(oldB.promise)
    .mockReturnValueOnce(currentA.promise);
  const { rerender } = render(<SchoolAnnouncementsAdmin />);
  await waitFor(() => expect(listSchoolAnnouncementsForAdmin).toHaveBeenCalledTimes(1));
  selectSchool('nthu');
  rerender(<SchoolAnnouncementsAdmin />);
  await waitFor(() => expect(listSchoolAnnouncementsForAdmin).toHaveBeenCalledTimes(2));
  selectSchool('pu');
  rerender(<SchoolAnnouncementsAdmin />);
  await waitFor(() => expect(listSchoolAnnouncementsForAdmin).toHaveBeenCalledTimes(3));
  await act(async () => currentA.resolve([announcement('current', '目前公告')]));
  expect(screen.getByText('目前公告')).toBeTruthy();
  await act(async () => {
    oldA.resolve([announcement('old', '過期公告')]);
    oldB.reject(new Error('另一校的過期查詢失敗'));
  });
  expect(screen.getByText('目前公告')).toBeTruthy();
  expect(screen.queryByText('過期公告')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('discards private editing state after access is revoked and starts fresh when it returns', async () => {
  const { rerender } = render(<SchoolAnnouncementsAdmin />);
  await screen.findByText('置頂 · 既有公告');
  fireEvent.click(screen.getByRole('button', { name: '編輯' }));
  fireEvent.change(screen.getByLabelText('標題 *'), { target: { value: '撤銷前的未存草稿' } });
  mocks.role = null;
  rerender(<SchoolAnnouncementsAdmin />);
  expect(screen.getByRole('heading', { name: '目前帳號無法管理公告' })).toBeTruthy();
  expect(screen.queryByRole('textbox', { name: '標題 *' })).toBeNull();
  expect(screen.queryByText('置頂 · 既有公告')).toBeNull();
  mocks.role = 'admin';
  rerender(<SchoolAnnouncementsAdmin />);
  await waitFor(() => expect(listSchoolAnnouncementsForAdmin).toHaveBeenCalledTimes(2));
  expect(screen.getByRole('heading', { name: '發布校園公告' })).toBeTruthy();
  expect((screen.getByLabelText('標題 *') as HTMLInputElement).value).toBe('');
});

const twoAnnouncements = (): Announcement[] => [
  { ...announcement('ann-1', '期末圖書館開放時間'), source: '圖書館', pinned: true },
  { ...announcement('ann-2', '校園交通調整'), source: '總務處' },
];

it('searches only loaded announcements and offers a clear action when nothing matches', async () => {
  vi.mocked(listSchoolAnnouncementsForAdmin).mockResolvedValue(twoAnnouncements());
  render(<SchoolAnnouncementsAdmin />);
  await screen.findByText('置頂 · 期末圖書館開放時間');
  const search = screen.getByRole('searchbox', { name: '搜尋已載入的標題、內容、來源' });
  fireEvent.change(search, { target: { value: '總務' } });
  expect(screen.queryByText('置頂 · 期末圖書館開放時間')).toBeNull();
  expect(screen.getByText('校園交通調整')).toBeTruthy();
  expect(screen.getByRole('button', { name: '刪除這 1 則' })).toBeTruthy();
  fireEvent.change(search, { target: { value: '不存在' } });
  expect(screen.getByText('已載入公告中找不到結果')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '清除搜尋' }));
  expect(screen.getByText('置頂 · 期末圖書館開放時間')).toBeTruthy();
});

it('deletes one announcement only after confirmation and reports the server receipt', async () => {
  vi.mocked(listSchoolAnnouncementsForAdmin).mockResolvedValue(twoAnnouncements());
  const removal = deferred<void>();
  vi.mocked(deleteSchoolAnnouncement).mockReturnValue(removal.promise);
  render(<SchoolAnnouncementsAdmin />);
  fireEvent.click(await screen.findByRole('button', { name: '刪除「校園交通調整」' }));
  expect(screen.getByText('刪除這則公告')).toBeTruthy();
  expect(deleteSchoolAnnouncement).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '確認刪除' }));
  expect(deleteSchoolAnnouncement).toHaveBeenCalledWith({ schoolId: 'pu', announcementId: 'ann-2' });
  expect(screen.queryByText('公告已刪除')).toBeNull();
  await act(async () => removal.resolve());
  expect(await screen.findByText('公告已刪除')).toBeTruthy();
  await waitFor(() => expect(listSchoolAnnouncementsForAdmin).toHaveBeenCalledTimes(2));
});

it('confirms a batch pin over the filtered set and keeps an unconfirmed result pending', async () => {
  vi.mocked(listSchoolAnnouncementsForAdmin).mockResolvedValue(twoAnnouncements());
  vi.mocked(bulkUpdateSchoolAnnouncements)
    .mockRejectedValueOnce(new Error('network'))
    .mockRejectedValueOnce(new FirebaseError('functions/permission-denied', 'denied'))
    .mockResolvedValueOnce(undefined);
  render(<SchoolAnnouncementsAdmin />);
  fireEvent.click(await screen.findByRole('button', { name: '全部設為置頂' }));
  expect(screen.getByText('確認批次置頂')).toBeTruthy();
  expect(screen.getByText('2 則')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '確認設為置頂' }));
  expect(await screen.findByText('公告更新結果待確認')).toBeTruthy();
  expect(screen.queryByText('批次公告操作已完成')).toBeNull();
  expect(screen.getByRole('button', { name: '重新讀取公告' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回公告管理' }));
  fireEvent.click(screen.getByRole('button', { name: '全部取消置頂' }));
  fireEvent.click(screen.getByRole('button', { name: '確認取消置頂' }));
  expect(await screen.findByText('公告更新未完成')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回公告管理' }));
  fireEvent.click(screen.getByRole('button', { name: '全部設為置頂' }));
  fireEvent.click(screen.getByRole('button', { name: '確認設為置頂' }));
  expect(await screen.findByText('批次公告操作已完成')).toBeTruthy();
  expect(bulkUpdateSchoolAnnouncements).toHaveBeenLastCalledWith({
    schoolId: 'pu',
    announcementIds: ['ann-1', 'ann-2'],
    action: 'pin',
  });
});

it('prepares a CSV of the filtered loaded announcements', async () => {
  vi.mocked(listSchoolAnnouncementsForAdmin).mockResolvedValue(twoAnnouncements());
  const createObjectURL = vi.fn(() => 'blob:csv');
  Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  render(<SchoolAnnouncementsAdmin />);
  fireEvent.click(await screen.findByRole('button', { name: '匯出目前篩選結果' }));
  expect(await screen.findByText('公告 CSV 已準備')).toBeTruthy();
  expect(screen.getByText('2 則公告')).toBeTruthy();
  expect(createObjectURL).toHaveBeenCalledOnce();
  click.mockRestore();
});

it('shows an unreadable list as its own state with a retry', async () => {
  vi.mocked(listSchoolAnnouncementsForAdmin)
    .mockRejectedValueOnce(new Error('連線逾時'))
    .mockResolvedValueOnce(twoAnnouncements());
  render(<SchoolAnnouncementsAdmin />);
  expect(await screen.findByText('無法讀取本校公告')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' }));
  expect(await screen.findByText('校園交通調整')).toBeTruthy();
});

it('a list reload during a delete keeps the delete receipt', async () => {
  vi.mocked(listSchoolAnnouncementsForAdmin).mockResolvedValue(twoAnnouncements());
  const removal = deferred<void>();
  vi.mocked(deleteSchoolAnnouncement).mockReturnValue(removal.promise);
  render(<SchoolAnnouncementsAdmin />);
  fireEvent.click(await screen.findByRole('button', { name: '刪除「校園交通調整」' }));
  fireEvent.click(screen.getByRole('button', { name: '確認刪除' }));
  fireEvent.click(screen.getByRole('button', { name: '重新整理' }));
  await act(async () => removal.resolve());
  expect(await screen.findByText('公告已刪除')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '確認刪除' })).toBeNull();
});

it('lets a platform operator open campus announcements without a school-admin role', async () => {
  mocks.operator = true;
  mocks.user = null;
  mocks.role = 'student';
  vi.mocked(listOperatorAnnouncements).mockResolvedValue([
    {
      id: 'ann-op',
      title: '平台公告',
      body: '內容',
      publishedAt: '2026-11-01T08:00:00.000Z',
      schoolId: 'pu',
    },
  ]);
  render(<SchoolAnnouncementsAdmin />);
  expect(await screen.findByText('平台公告')).toBeTruthy();
  expect(listSchoolAnnouncementsForAdmin).not.toHaveBeenCalled();
  expect(screen.queryByText('目前帳號無法管理公告')).toBeNull();
});
