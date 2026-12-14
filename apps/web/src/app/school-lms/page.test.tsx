import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import SchoolLmsPage from './LmsPageClient';
import { AcademicConnectionError } from '@/lib/academicClient';
import { loadTronClassLms, type LmsReadonlySnapshot } from '@/lib/tronClassLms';

const context = vi.hoisted(() => ({
  uid: 'one' as string | null,
  schoolId: 'pu',
  loading: false,
  studentId: true,
  replace: vi.fn(),
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: context.uid ? { uid: context.uid } : null, loading: context.loading, error: null }),
}));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => ({
    status: 'ready', schoolId: context.schoolId,
    schoolName: context.schoolId === 'pu' ? '靜宜大學' : '國立清華大學',
    schoolSearch: `?schoolId=${context.schoolId}&campus=${context.schoolId}`,
  }),
}));
vi.mock('@/lib/signInOptions', () => ({ useSignInOptions: () => ({ studentId: context.studentId, loading: false }) }));
vi.mock('@/components/AppHeader', () => ({ AppHeader: () => null }));
vi.mock('@/components/OfflineBanner', () => ({ OfflineBanner: () => null }));
vi.mock('@/components/PWAInstallBanner', () => ({ PWAInstallBanner: () => null }));
vi.mock('@/components/UpdateBanner', () => ({ UpdateBanner: () => null }));
vi.mock('@/components/SiteFooter', () => ({ SiteFooter: () => null }));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => ({
    selectedSchool: { id: context.schoolId }, loading: false, catalogStatus: 'ready',
  }),
}));
vi.mock('@/components/SchoolAccountRequired', () => ({ SchoolAccountRequired: ({ returnUrl }: { returnUrl: string }) => <a href={returnUrl}>需要 TronClass 帳號</a> }));
vi.mock('next/navigation', async () => {
  const { useSyncExternalStore } = await vi.importActual<typeof import('react')>('react');
  const subscribe = (listener: () => void) => {
    window.addEventListener('popstate', listener);
    return () => window.removeEventListener('popstate', listener);
  };
  return {
    usePathname: () => '/school-lms',
    useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)),
    useRouter: () => ({ replace: context.replace }),
  };
});
vi.mock('@/lib/tronClassLms', async () => {
  const actual = await vi.importActual<typeof import('@/lib/tronClassLms')>('@/lib/tronClassLms');
  return { ...actual, loadTronClassLms: vi.fn() };
});
vi.mock('@/lib/academicClient', () => ({
  AcademicConnectionError: class extends Error {
    constructor(public readonly reason: string) { super(reason); }
  },
}));

function snapshot(): LmsReadonlySnapshot {
  return {
    schemaVersion: 2, success: true, ownerUid: context.uid ?? 'one', schoolId: 'pu', source: 'pu-tronclass',
    fetchedAt: '2026-05-29T04:00:00.000Z',
    cache: { hit: false, expiresAt: '2026-05-29T04:10:00.000Z' },
    courses: [{ id: 10001, name: '資料庫系統' }], contentsLoadedFor: [10001],
    homework: [{
      id: 20001, courseId: 10001, courseName: '資料庫系統', title: '期末專題提案',
      deadline: '2026-05-29T15:59:00Z', deadlineLabel: '2026/5/29 下午11:59', submitted: false,
      description: '請上傳提案 PDF', href: 'https://tronclass.pu.edu.tw/course/10001/content#/activity/20001',
    }, {
      id: 20004, courseId: 10001, courseName: '資料庫系統', title: '補交實驗報告',
      deadline: '2026-05-28T15:59:00Z', deadlineLabel: '2026/5/28 下午11:59', submitted: false,
      description: '昨天已截止', href: 'https://tronclass.pu.edu.tw/course/10001/content#/activity/20004',
    }, {
      id: 20002, courseId: 10001, courseName: '資料庫系統', title: '週次練習',
      deadline: '2026-05-29T15:59:00Z', deadlineLabel: '2026/5/29 下午11:59', submitted: true,
      description: '已交', href: 'https://tronclass.pu.edu.tw/course/10001/content#/activity/20002',
    }],
    announcements: [], materials: [{
      id: 30001, courseId: 10001, courseName: '資料庫系統', title: '簡樸生活講義', type: 'material',
      href: 'https://tronclass.pu.edu.tw/course/10001/content#/activity/30001',
      files: [{ name: 'restricted.pdf', allowDownload: false, downloadHref: null }],
    }],
    courseErrors: [], siteAnnouncementError: null, upcomingCoursesError: null,
  };
}

beforeEach(() => {
  context.uid = 'one'; context.schoolId = 'pu'; context.loading = false; context.studentId = true;
  window.history.replaceState(null, '', '/school-lms?campus=pu');
  context.replace.mockReset().mockImplementation((href: string) => {
    window.history.replaceState(null, '', href);
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  vi.useFakeTimers({ now: new Date('2026-05-29T04:00:00Z'), toFake: ['Date'] });
  vi.mocked(loadTronClassLms).mockReset().mockResolvedValue(snapshot());
});
afterEach(() => { vi.useRealTimers(); });

it('lists today homework and reaches the description in one click', async () => {
  render(<SchoolLmsPage />);
  expect(await screen.findByRole('heading', { name: '期末專題提案' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '週次練習' })).toBeNull();
  const today = screen.getByRole('heading', { name: '今天截止' }).closest('section');
  expect(today).toBeTruthy();
  expect(within(today as HTMLElement).getByRole('link', { name: '查看說明' }).getAttribute('href')).toBe('/school-lms/homework/10001/20001?campus=pu');
  expect(within(today as HTMLElement).getByRole('link', { name: '玩課雲同一筆（另開分頁）' }).getAttribute('href')).toBe(
    'https://tronclass.pu.edu.tw/course/10001/content#/activity/20001',
  );
});

it('keeps overdue homework out of today and in its own section', async () => {
  render(<SchoolLmsPage />);
  expect(await screen.findByRole('heading', { name: '已逾期' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '補交實驗報告' })).toBeTruthy();
  const today = screen.getByRole('heading', { name: '今天截止' }).closest('section');
  expect(today?.textContent).toContain('期末專題提案');
  expect(today?.textContent).not.toContain('補交實驗報告');
});

it('shows submitted work in the full list and never as a todo', async () => {
  render(<SchoolLmsPage />);
  await screen.findByRole('heading', { name: '期末專題提案' });
  fireEvent.click(screen.getByRole('tab', { name: '全部作業' }));
  expect(screen.getByRole('heading', { name: '週次練習' })).toBeTruthy();
  expect(screen.getByText('已交')).toBeTruthy();
});

it('keeps unconfirmed submissions off the todo axis and labels them in the full list', async () => {
  const data = snapshot();
  data.homework[0].submitted = null;
  vi.mocked(loadTronClassLms).mockResolvedValueOnce(data);
  render(<SchoolLmsPage />);
  await screen.findByText(/有 1 筆作業的繳交狀態待確認/);
  expect(screen.queryByRole('heading', { name: '期末專題提案' })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '全部作業' }));
  const row = screen.getByRole('heading', { name: '期末專題提案' }).closest('li')!;
  expect(within(row).getByText('繳交狀態待確認')).toBeTruthy();
});

it('does not load course materials until the user opens a course', async () => {
  vi.mocked(loadTronClassLms).mockResolvedValueOnce({
    ...snapshot(),
    contentsLoadedFor: [],
    announcements: [],
    materials: [],
  });
  render(<SchoolLmsPage />);
  await screen.findByRole('heading', { name: '期末專題提案' });
  fireEvent.click(screen.getByRole('tab', { name: '教材' }));
  expect(screen.getByRole('heading', { name: '進入課程後才讀取教材' })).toBeTruthy();
  const destination = new URL(screen.getByRole('link', { name: '讀取此課教材' }).getAttribute('href')!, window.location.origin);
  expect(destination.pathname).toBe('/school-lms');
  expect(Object.fromEntries(destination.searchParams)).toMatchObject({ course: '10001', campus: 'pu', view: 'materials' });
});

it('announces a separate tab for a download allowed by the school', async () => {
  const downloadHref = 'https://tronclass.pu.edu.tw/api/uploads/123/blob';
  const material = { ...snapshot().materials[0], files: [{ name: 'notes.pdf', allowDownload: true, downloadHref }] };
  vi.mocked(loadTronClassLms).mockResolvedValueOnce({ ...snapshot(), materials: [material] });
  render(<SchoolLmsPage />);
  await screen.findByRole('heading', { name: '期末專題提案' });
  fireEvent.click(screen.getByRole('tab', { name: '教材' }));
  const link = screen.getByRole('link', { name: 'notes.pdf（從校方下載）（另開分頁）' });
  expect(link.getAttribute('href')).toBe(downloadHref);
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
});

it('does not offer a download for files the school locked', async () => {
  render(<SchoolLmsPage />);
  await screen.findByRole('heading', { name: '期末專題提案' });
  fireEvent.click(screen.getByRole('tab', { name: '教材' }));
  expect(screen.getByText(/學校未開放下載/)).toBeTruthy();
  expect(screen.queryByRole('link', { name: /下載/ })).toBeNull();
});

it('shows 正在連線玩課雲 and retries instead of jumping to an error', async () => {
  vi.useFakeTimers({ now: new Date('2026-05-29T04:00:00Z') });
  let calls = 0;
  vi.mocked(loadTronClassLms).mockImplementation(async () => {
    calls += 1;
    if (calls === 1) throw new AcademicConnectionError('connecting');
    return snapshot();
  });
  render(<SchoolLmsPage />);
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.getByRole('heading', { name: '正在連線玩課雲' })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('heading', { name: '暫時無法讀取玩課雲資料' })).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
  expect(screen.getByRole('heading', { name: '期末專題提案' })).toBeTruthy();
  expect(loadTronClassLms).toHaveBeenCalledTimes(2);
});

it('backs off connecting retries and never uses an error alert', async () => {
  vi.useRealTimers();
  vi.useFakeTimers();
  vi.mocked(loadTronClassLms).mockRejectedValue(new AcademicConnectionError('connecting'));
  render(<SchoolLmsPage />);
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.getByText(/會自動再讀取/)).toBeTruthy();
  for (const delay of [2_000, 4_000, 8_000, 16_000, 16_000]) {
    await act(async () => { await vi.advanceTimersByTimeAsync(delay); });
  }
  expect(loadTronClassLms).toHaveBeenCalledTimes(6);
  expect(screen.getByRole('heading', { name: '正在連線玩課雲' })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText(/還沒連上玩課雲，請稍後按重新讀取/)).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(16_000); });
  expect(loadTronClassLms).toHaveBeenCalledTimes(6);
  vi.useRealTimers();
});

it('does not auto-retry a generic 503 when the school session is already ready', async () => {
  vi.useRealTimers();
  vi.useFakeTimers();
  vi.mocked(loadTronClassLms).mockRejectedValue(new AcademicConnectionError('unavailable'));
  render(<SchoolLmsPage />);
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.getByRole('heading', { name: '暫時無法讀取玩課雲資料' })).toBeTruthy();
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '正在連線玩課雲' })).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(16_000); });
  expect(loadTronClassLms).toHaveBeenCalledTimes(1);
  vi.useRealTimers();
});

it('offers reconnect without inventing homework rows', async () => {
  vi.mocked(loadTronClassLms).mockRejectedValueOnce(new AcademicConnectionError('reconnect'));
  render(<SchoolLmsPage />);
  expect(await screen.findByRole('heading', { name: '請重新連線 WOW Class' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '重新連線 TronClass' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '期末專題提案' })).toBeNull();
});

it('keeps partial school errors visible instead of an empty success list', async () => {
  vi.mocked(loadTronClassLms).mockResolvedValueOnce({
    ...snapshot(),
    homework: [],
    courseErrors: [{ courseId: 10001, courseName: '資料庫系統', area: 'homework', status: 500 }],
  });
  render(<SchoolLmsPage />);
  expect(await screen.findByText(/資料庫系統的作業暫時無法讀取/)).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: '全部作業' }));
  expect(screen.getByRole('heading', { name: '目前沒有作業資料' })).toBeTruthy();
});

it('refreshes from the school instead of silently keeping stale rows', async () => {
  render(<SchoolLmsPage />);
  await screen.findByRole('heading', { name: '期末專題提案' });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '重新整理' })));
  expect(loadTronClassLms).toHaveBeenLastCalledWith('one', expect.objectContaining({ refresh: true, expectedSchool: 'pu' }));
});

it('opens a shared course-material link on the selected tab and returns there after reloading', async () => {
  window.history.replaceState(null, '', '/school-lms?campus=pu&course=10001&view=materials');
  const view = render(<SchoolLmsPage />);
  expect(await screen.findByRole('heading', { name: '簡樸生活講義' })).toBeTruthy();
  expect(screen.getByRole('tab', { name: '教材' }).getAttribute('aria-selected')).toBe('true');
  expect(loadTronClassLms).toHaveBeenLastCalledWith('one', expect.objectContaining({ courseId: 10001 }));
  view.unmount();
  render(<SchoolLmsPage />);
  expect(await screen.findByRole('heading', { name: '簡樸生活講義' })).toBeTruthy();
});

it('keeps tab selection in the URL and restores a history arrival without fetching the same course again', async () => {
  render(<SchoolLmsPage />);
  await screen.findByRole('heading', { name: '期末專題提案' });
  fireEvent.click(screen.getByRole('tab', { name: '教材' }));
  expect(new URLSearchParams(window.location.search).get('view')).toBe('materials');
  expect(screen.getByRole('heading', { name: '簡樸生活講義' })).toBeTruthy();
  act(() => {
    window.history.replaceState(null, '', '/school-lms?campus=pu&view=homework');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(screen.getByRole('heading', { name: '週次練習' })).toBeTruthy();
  expect(screen.getByRole('tab', { name: '全部作業' }).getAttribute('aria-selected')).toBe('true');
  expect(loadTronClassLms).toHaveBeenCalledTimes(1);
});

it('preserves the course and tab through school sign-in without forwarding unrelated query parameters', () => {
  context.uid = null;
  window.history.replaceState(null, '', '/school-lms?campus=pu&course=10001&view=materials&token=secret&returnUrl=https%3A%2F%2Foutside.example');
  render(<SchoolLmsPage />);
  const destination = new URL(screen.getByRole('link', { name: '需要 TronClass 帳號' }).getAttribute('href')!, window.location.origin);
  expect(destination.pathname).toBe('/school-lms');
  expect(Object.fromEntries(destination.searchParams)).toEqual({ schoolId: 'pu', campus: 'pu', course: '10001', view: 'materials' });
});

it('preserves the exact filtered list when opening a homework detail', async () => {
  window.history.replaceState(null, '', '/school-lms?campus=pu&course=10001&view=homework');
  render(<SchoolLmsPage />);
  const row = (await screen.findByRole('heading', { name: '期末專題提案' })).closest('li')!;
  const destination = new URL(within(row).getByRole('link', { name: '查看說明' }).getAttribute('href')!, window.location.origin);
  expect(destination.pathname).toBe('/school-lms/homework/10001/20001');
  expect(Object.fromEntries(destination.searchParams)).toEqual({ campus: 'pu', course: '10001', view: 'homework' });
});

it('reconnects to the same filtered course after the school session expires', async () => {
  window.history.replaceState(null, '', '/school-lms?campus=pu&course=10001&view=materials&action=submit');
  vi.mocked(loadTronClassLms).mockRejectedValueOnce(new AcademicConnectionError('reconnect'));
  render(<SchoolLmsPage />);
  const login = new URL((await screen.findByRole('link', { name: '重新連線 TronClass' })).getAttribute('href')!, window.location.origin);
  expect(login.searchParams.get('campus')).toBe('pu');
  const destination = new URL(login.searchParams.get('returnUrl')!, window.location.origin);
  expect(Object.fromEntries(destination.searchParams)).toEqual({ schoolId: 'pu', campus: 'pu', course: '10001', view: 'materials' });
});

it('aborts a previous course read and never restores it after navigating to another course', async () => {
  let finishOld!: (data: LmsReadonlySnapshot) => void;
  vi.mocked(loadTronClassLms).mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }));
  window.history.replaceState(null, '', '/school-lms?campus=pu&course=10001&view=materials');
  const view = render(<SchoolLmsPage />);
  const oldSignal = vi.mocked(loadTronClassLms).mock.calls[0][1]?.signal;
  expect(oldSignal?.aborted).toBe(false);
  vi.mocked(loadTronClassLms).mockImplementation(() => new Promise(() => {}));
  act(() => {
    window.history.replaceState(null, '', '/school-lms?campus=pu&course=10002&view=materials');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(oldSignal?.aborted).toBe(true);
  await act(async () => finishOld(snapshot()));
  expect(screen.queryByRole('heading', { name: '簡樸生活講義' })).toBeNull();
  expect(screen.getByText('正在讀取玩課雲作業與教材…')).toBeTruthy();
  expect(loadTronClassLms).toHaveBeenLastCalledWith('one', expect.objectContaining({ courseId: 10002 }));
  view.unmount();
  expect(vi.mocked(loadTronClassLms).mock.calls[1][1]?.signal?.aborted).toBe(true);
});

it.each(['-1', '1.5', '9007199254740993', '1e4'])('rejects an invalid course filter %s and an unknown tab', async (course) => {
  window.history.replaceState(null, '', `/school-lms?campus=pu&course=${course}&view=unknown`);
  render(<SchoolLmsPage />);
  await screen.findByRole('heading', { name: '期末專題提案' });
  expect(screen.getByRole('tab', { name: '今天／七天內' }).getAttribute('aria-selected')).toBe('true');
  expect(loadTronClassLms).toHaveBeenCalledWith('one', expect.not.objectContaining({ courseId: expect.any(Number) }));
});

it('opens the selected school’s public LMS even while account state is pending', () => {
  context.schoolId = 'nthu';
  context.uid = null;
  context.loading = true;
  render(<SchoolLmsPage />);
  expect(screen.getByRole('link', { name: '清大 eLearn（另開分頁）' }).getAttribute('href')).toBe('https://elearn.nthu.edu.tw/');
  expect(screen.getByRole('link', { name: '清大 eeclass（另開分頁）' }).getAttribute('href')).toBe('https://eeclass.nthu.edu.tw/');
  expect(loadTronClassLms).not.toHaveBeenCalled();
});

it('offers the nuni workspace only for the enabled Providence integration, without asserting a legacy login is shared', async () => {
  context.uid = null;
  const view = render(<SchoolLmsPage integrationEnabled />);
  const entry = screen.getByRole('link', { name: '開啟 TronClass 工作區' });
  expect(entry.getAttribute('href')).toBe('/tronclass');
  expect(screen.getByText(/不代表 nuni 工作區的連接已失效/)).toBeTruthy();
  expect(loadTronClassLms).not.toHaveBeenCalled();
  context.schoolId = 'nthu';
  view.rerender(<SchoolLmsPage integrationEnabled />);
  expect(screen.queryByRole('link', { name: '開啟 TronClass 工作區' })).toBeNull();
  context.schoolId = 'pu';
  view.rerender(<SchoolLmsPage />);
  expect(screen.queryByRole('link', { name: '開啟 TronClass 工作區' })).toBeNull();
});

it('does not offer the nuni workspace for a listed school that is not enabled for TronClass login', () => {
  context.uid = null;
  context.schoolId = 'thu';
  render(<SchoolLmsPage integrationEnabled />);
  expect(screen.queryByRole('link', { name: '開啟 TronClass 工作區' })).toBeNull();
});

it('offers the nuni workspace for another listed school once TronClass login is enabled there', () => {
  context.uid = null;
  context.schoolId = 'thu';
  render(<SchoolLmsPage integrationEnabled tronClassLoginSchoolIds={['pu', 'thu']} />);
  expect(screen.getByRole('link', { name: '開啟 TronClass 工作區' }).getAttribute('href')).toBe('/tronclass');
});

it('opens the selected assignment in nuni from both the deadline and homework lists', async () => {
  render(<SchoolLmsPage integrationEnabled />);
  await screen.findByRole('heading', { name: '期末專題提案' });
  const checkAssignment = () => {
    const row = screen.getByRole('heading', { name: '期末專題提案' }).closest('li')!;
    const link = within(row).getByRole('link', { name: '在 nuni 開啟作業' });
    expect(link.getAttribute('href')).toBe('/tronclass?campus=pu&courseId=10001&homeworkId=20001');
    expect(link.hasAttribute('target')).toBe(false);
    expect(within(row).getByRole('link', { name: '查看說明' })).toBeTruthy();
    expect(row.querySelector('a[target="_blank"]')).toBeNull();
    expect(within(row).queryByRole('link', { name: /↗|另開分頁/ })).toBeNull();
  };
  checkAssignment();
  fireEvent.click(screen.getByRole('tab', { name: '全部作業' }));
  checkAssignment();
});

it('opens a material course inside nuni and keeps restricted files unavailable', async () => {
  vi.mocked(loadTronClassLms).mockResolvedValueOnce({
    ...snapshot(), materials: [{ ...snapshot().materials[0], content: '本週課堂講義文字' }],
  });
  render(<SchoolLmsPage integrationEnabled />);
  await screen.findByRole('heading', { name: '期末專題提案' });
  fireEvent.click(screen.getByRole('tab', { name: '教材' }));
  expect(screen.getByText('本週課堂講義文字')).toBeTruthy();
  expect(screen.getByRole('link', { name: '開啟這門課的教材' }).getAttribute('href'))
    .toBe('/tronclass?campus=pu&courseId=10001&view=materials');
  expect(screen.getByText(/學校未開放下載/)).toBeTruthy();
  const source = screen.getByText('校方來源與檔案（1）');
  expect(source.closest('details')?.open).toBe(false);
  fireEvent.click(source);
  expect(source.closest('details')?.open).toBe(true);
  expect(screen.queryByRole('link', { name: /下載/ })).toBeNull();
  expect(screen.getByRole('link', { name: '查看校方原始教材（另開分頁）' }).getAttribute('href'))
    .toBe('https://tronclass.pu.edu.tw/course/10001/content#/activity/30001');
});

it('opens the same course and section for a partial legacy read', async () => {
  vi.mocked(loadTronClassLms).mockResolvedValueOnce({
    ...snapshot(), courseErrors: [{ courseId: 10001, courseName: '資料庫系統', area: 'announcements', status: 503 }],
  });
  render(<SchoolLmsPage integrationEnabled />);
  const link = await screen.findByRole('link', { name: '在 nuni 查看這門課' });
  expect(link.getAttribute('href')).toBe('/tronclass?campus=pu&courseId=10001&view=announcements');
  expect(link.hasAttribute('target')).toBe(false);
});

it('reads announcement text beyond the old 160-character excerpt on the page', async () => {
  const content = '校內公告'.repeat(41) + '最後一行';
  vi.mocked(loadTronClassLms).mockResolvedValueOnce({
    ...snapshot(), announcements: [{ id: 'site:site:1', courseId: null, courseName: null,
      source: 'site', title: '校內通知', content, publishedAt: null, href: 'https://tronclass.pu.edu.tw/' }],
  });
  render(<SchoolLmsPage integrationEnabled />);
  await screen.findByRole('heading', { name: '期末專題提案' });
  fireEvent.click(screen.getByRole('tab', { name: '公告' }));
  fireEvent.click(screen.getByText('閱讀公告'));
  expect(screen.getByText(content).closest('details')?.open).toBe(true);
});
