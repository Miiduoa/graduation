import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import HomeworkDetailPage from './LmsPageClient';
import { AcademicConnectionError } from '@/lib/academicClient';
import { loadTronClassLms } from '@/lib/tronClassLms';
import type { LmsReadonlySnapshot } from '@/lib/tronClassLmsTypes';

const context = vi.hoisted(() => ({ uid: 'one' as string | null, schoolId: 'pu', authLoading: false }));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: context.uid ? { uid: context.uid } : null, loading: context.authLoading, error: null }),
}));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => ({
    status: 'ready', schoolId: context.schoolId, schoolName: context.schoolId === 'pu' ? '靜宜大學' : '國立清華大學', schoolSearch: '?campus=' + context.schoolId,
  }),
}));
vi.mock('@/lib/signInOptions', () => ({ useSignInOptions: () => ({ studentId: true, loading: false }) }));
vi.mock('@/components/AppHeader', () => ({ AppHeader: () => null }));
vi.mock('@/components/OfflineBanner', () => ({ OfflineBanner: () => null }));
vi.mock('@/components/PWAInstallBanner', () => ({ PWAInstallBanner: () => null }));
vi.mock('@/components/UpdateBanner', () => ({ UpdateBanner: () => null }));
vi.mock('@/components/SiteFooter', () => ({ SiteFooter: () => null }));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => ({ selectedSchool: { id: 'pu' }, loading: false, catalogStatus: 'ready' }),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/school-lms/homework/10001/20001',
  useSearchParams: () => new URLSearchParams(window.location.search),
  useParams: () => ({ courseId: '10001', homeworkId: '20001' }),
}));
vi.mock('@/lib/tronClassLms', () => ({
  loadTronClassLms: vi.fn(),
  findLmsHomework: (snapshot: LmsReadonlySnapshot, courseId: number, homeworkId: number) =>
    snapshot.homework.find((item) => item.courseId === courseId && item.id === homeworkId),
}));
vi.mock('@/lib/academicClient', () => ({
  AcademicConnectionError: class extends Error {
    constructor(public readonly reason: string) { super(reason); }
  },
}));

function snapshot(): LmsReadonlySnapshot {
  return {
    schemaVersion: 2, success: true, ownerUid: 'one', schoolId: 'pu', source: 'pu-tronclass',
    fetchedAt: '2026-05-29T04:00:00.000Z', cache: { hit: true, expiresAt: '2026-05-29T04:10:00.000Z' },
    courses: [{ id: 10001, name: '資料庫系統' }], contentsLoadedFor: [],
    homework: [{
      id: 20001, courseId: 10001, courseName: '資料庫系統', title: '期末專題提案',
      deadline: '2026-05-29T15:59:00Z', deadlineLabel: '2026/5/29 下午11:59', submitted: false,
      description: '請上傳提案 PDF', href: 'https://tronclass.pu.edu.tw/course/10001/content#/activity/20001',
    }],
    announcements: [], materials: [], courseErrors: [], siteAnnouncementError: null, upcomingCoursesError: null,
  };
}

beforeEach(() => {
  context.uid = 'one'; context.schoolId = 'pu'; context.authLoading = false;
  window.history.replaceState(null, '', '/school-lms/homework/10001/20001?campus=pu');
  vi.mocked(loadTronClassLms).mockReset().mockResolvedValue(snapshot());
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

it('shows an unconfirmed submission with the school deadline and detail', async () => {
  const data = snapshot();
  data.homework[0].submitted = null;
  vi.mocked(loadTronClassLms).mockResolvedValueOnce(data);
  render(<HomeworkDetailPage />);
  expect(await screen.findByText(/繳交狀態待確認/)).toBeTruthy();
  expect(screen.getByText(/繳交狀態待確認/).textContent).toContain('2026/5/29');
  expect(screen.getByText('請上傳提案 PDF')).toBeTruthy();
});

it('shows 正在連線玩課雲 instead of an error while the LMS session is still hanging', async () => {
  vi.useFakeTimers();
  vi.mocked(loadTronClassLms).mockRejectedValue(new AcademicConnectionError('connecting'));
  render(<HomeworkDetailPage />);
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.getByRole('heading', { name: '正在連線玩課雲' })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('heading', { name: '暫時無法讀取作業說明' })).toBeNull();
});

it('does not auto-retry a generic 503 when the school session is already ready', async () => {
  vi.useFakeTimers();
  vi.mocked(loadTronClassLms).mockRejectedValue(new AcademicConnectionError('unavailable'));
  render(<HomeworkDetailPage />);
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.getByRole('heading', { name: '暫時無法讀取作業說明' })).toBeTruthy();
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '正在連線玩課雲' })).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(16_000); });
  expect(loadTronClassLms).toHaveBeenCalledTimes(1);
});

it('shows the homework description and the matching WOW Class link', async () => {
  render(<HomeworkDetailPage />);
  expect(await screen.findByRole('heading', { name: '期末專題提案' })).toBeTruthy();
  expect(await screen.findByText('請上傳提案 PDF')).toBeTruthy();
  expect(screen.getByRole('link', { name: '玩課雲同一筆（另開分頁）' }).getAttribute('href')).toBe(
    'https://tronclass.pu.edu.tw/course/10001/content#/activity/20001',
  );
});

it('removes private homework immediately on an account change and a round trip between campuses', async () => {
  context.authLoading = true;
  const view = render(<HomeworkDetailPage />);
  expect(loadTronClassLms).not.toHaveBeenCalled();
  context.authLoading = false;
  view.rerender(<HomeworkDetailPage />);
  await screen.findByRole('heading', { name: '期末專題提案' });
  expect(screen.getByRole('link', { name: '回到作業清單' }).getAttribute('href')).toBe('/school-lms?campus=pu');
  vi.mocked(loadTronClassLms).mockImplementation(() => new Promise(() => {}));
  context.uid = 'two';
  view.rerender(<HomeworkDetailPage />);
  expect(screen.queryByText('請上傳提案 PDF')).toBeNull();
  context.schoolId = 'nthu';
  view.rerender(<HomeworkDetailPage />);
  expect(screen.getByRole('link', { name: '清大 eLearn（另開分頁）' })).toBeTruthy();
  expect(loadTronClassLms).toHaveBeenCalledTimes(2);
  context.schoolId = 'pu';
  view.rerender(<HomeworkDetailPage />);
  expect(screen.queryByText('請上傳提案 PDF')).toBeNull();
  expect(screen.getByText('正在讀取作業說明…')).toBeTruthy();
});

it('returns to the original filtered homework tab from a copied detail link', async () => {
  window.history.replaceState(null, '', '/school-lms/homework/10001/20001?campus=pu&course=10001&view=homework&token=private');
  render(<HomeworkDetailPage />);
  await screen.findByRole('heading', { name: '期末專題提案' });
  const destination = new URL(screen.getByRole('link', { name: '回到作業清單' }).getAttribute('href')!, window.location.origin);
  expect(destination.pathname).toBe('/school-lms');
  expect(Object.fromEntries(destination.searchParams)).toEqual({ campus: 'pu', course: '10001', view: 'homework' });
});

it('reconnects to the same homework and keeps its list origin without copying unrelated URL values', async () => {
  window.history.replaceState(null, '', '/school-lms/homework/10001/20001?campus=pu&course=10001&view=homework&action=submit&token=private');
  vi.mocked(loadTronClassLms).mockRejectedValueOnce(new AcademicConnectionError('reconnect'));
  render(<HomeworkDetailPage />);
  const login = new URL((await screen.findByRole('link', { name: '重新連線 TronClass' })).getAttribute('href')!, window.location.origin);
  expect(login.searchParams.get('campus')).toBe('pu');
  const destination = new URL(login.searchParams.get('returnUrl')!, window.location.origin);
  expect(destination.pathname).toBe('/school-lms/homework/10001/20001');
  expect(Object.fromEntries(destination.searchParams)).toEqual({ campus: 'pu', course: '10001', view: 'homework' });
});

it('retries a transient failure in place and bypasses cache only after the user asks', async () => {
  vi.mocked(loadTronClassLms).mockRejectedValueOnce(new AcademicConnectionError('unavailable'));
  render(<HomeworkDetailPage />);
  await screen.findByRole('heading', { name: '暫時無法讀取作業說明' });
  expect(loadTronClassLms).toHaveBeenCalledTimes(1);
  expect(loadTronClassLms).toHaveBeenLastCalledWith('one', expect.not.objectContaining({ refresh: true }));
  expect(screen.getByRole('link', { name: '玩課雲同一筆（另開分頁）' }).getAttribute('href')).toBe('https://tronclass.pu.edu.tw/course/10001/content#/activity/20001');
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' }));
  expect(await screen.findByRole('heading', { name: '期末專題提案' })).toBeTruthy();
  expect(loadTronClassLms).toHaveBeenLastCalledWith('one', expect.objectContaining({ refresh: true }));
  expect(loadTronClassLms).toHaveBeenCalledTimes(2);
});

it('lets the user retry a missing homework snapshot without declaring that the homework is gone', async () => {
  vi.mocked(loadTronClassLms).mockResolvedValueOnce({ ...snapshot(), homework: [] });
  render(<HomeworkDetailPage />);
  await screen.findByRole('heading', { name: '這次讀取裡沒有這份作業' });
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' }));
  expect(await screen.findByRole('heading', { name: '期末專題提案' })).toBeTruthy();
  expect(loadTronClassLms).toHaveBeenLastCalledWith('one', expect.objectContaining({ refresh: true }));
});

it('cancels the old detail read on an account switch and ignores its delayed completion', async () => {
  let finishOld!: (data: LmsReadonlySnapshot) => void;
  vi.mocked(loadTronClassLms).mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }));
  const view = render(<HomeworkDetailPage />);
  const oldSignal = vi.mocked(loadTronClassLms).mock.calls[0][1]?.signal;
  expect(oldSignal?.aborted).toBe(false);
  vi.mocked(loadTronClassLms).mockImplementation(() => new Promise(() => {}));
  context.uid = 'two';
  view.rerender(<HomeworkDetailPage />);
  expect(oldSignal?.aborted).toBe(true);
  await act(async () => finishOld(snapshot()));
  expect(screen.queryByText('請上傳提案 PDF')).toBeNull();
  expect(screen.getByText('正在讀取作業說明…')).toBeTruthy();
  const newSignal = vi.mocked(loadTronClassLms).mock.calls[1][1]?.signal;
  view.unmount();
  expect(newSignal?.aborted).toBe(true);
});

it('opens the exact assignment in nuni for a signed-out student only when their campus supports it', async () => {
  context.uid = null;
  const view = render(<HomeworkDetailPage integrationEnabled />);
  const entry = screen.getByRole('link', { name: '在 nuni 開啟作業' });
  expect(entry.getAttribute('href')).toBe('/tronclass?campus=pu&courseId=10001&homeworkId=20001');
  expect(entry.hasAttribute('target')).toBe(false);
  expect(loadTronClassLms).not.toHaveBeenCalled();
  context.schoolId = 'nthu';
  view.rerender(<HomeworkDetailPage integrationEnabled />);
  expect(screen.queryByRole('link', { name: '在 nuni 開啟作業' })).toBeNull();
  context.schoolId = 'pu';
  view.rerender(<HomeworkDetailPage />);
  expect(screen.queryByRole('link', { name: '在 nuni 開啟作業' })).toBeNull();
});

it.each(['ready', 'missing', 'connecting', 'unavailable', 'reconnect'] as const)(
  'keeps the exact in-app action accessible with a %s legacy response', async (state) => {
    if (state === 'missing') vi.mocked(loadTronClassLms).mockResolvedValueOnce({ ...snapshot(), homework: [] });
    if (state !== 'ready' && state !== 'missing') {
      vi.mocked(loadTronClassLms).mockRejectedValueOnce(new AcademicConnectionError(state));
    }
    render(<HomeworkDetailPage integrationEnabled />);
    await screen.findByRole('link', { name: '回到作業清單' });
    expect(screen.getByRole('link', { name: '在 nuni 開啟作業' }).getAttribute('href'))
      .toBe('/tronclass?campus=pu&courseId=10001&homeworkId=20001');
    expect(screen.queryByRole('link', { name: '玩課雲同一筆（另開分頁）' })).toBeNull();
  },
);
