import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import CourseNotesPage from './page';
import { watchCourseAccess } from '@/lib/courseDiscussion';
import { listCourseNotes } from '@/lib/courseNotes';

const session = vi.hoisted(() => ({
  uid: null as string | null,
  school: 'pu' as string | null,
  stop: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  lock: vi.fn(async (_key: string, work: () => unknown) => await work()),
}));

vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: session.push, replace: session.replace }),
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: session.uid ? { uid: session.uid } : null, loading: false }),
}));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => ({
    status: session.school ? 'ready' : 'unselected',
    schoolId: session.school,
    schoolSearch: session.school ? '?campus=' + session.school : '?campus=all',
  }),
}));
vi.mock('@/lib/courseDiscussion', () => ({ watchCourseAccess: vi.fn(() => session.stop) }));
vi.mock('@/lib/campusEventShortlistLock', () => ({ withCampusEventShortlistLock: session.lock }));

async function mount() {
  const params = Promise.resolve({ courseId: 'db' });
  const element = () => <CourseNotesPage params={params} />;
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(element());
  });
  return () => view.rerender(element());
}

beforeEach(() => {
  vi.clearAllMocks();
  session.uid = null;
  session.school = 'pu';
  localStorage.clear();
  sessionStorage.clear();
});

it('opens only after verified membership, routes back in school scope and rechecks after denial', async () => {
  const rerender = await mount();
  expect(screen.getByRole('link', { name: '登入後查看課程筆記' }).getAttribute('href')).toContain(
    'returnUrl=',
  );
  expect(watchCourseAccess).not.toHaveBeenCalled();
  session.uid = 'alice';
  rerender();
  const [scope, publish] = vi.mocked(watchCourseAccess).mock.calls[0];
  expect(scope).toEqual({ uid: 'alice', schoolId: 'pu', courseId: 'db' });
  expect(screen.queryByRole('button', { name: '新增第一則筆記' })).toBeNull();
  act(() => {
    publish({ status: 'ready', name: '資料庫' });
  });
  await screen.findByRole('button', { name: '新增第一則筆記' });
  fireEvent.click(screen.getByRole('button', { name: '返回課程' }));
  expect(session.replace).toHaveBeenCalledWith('/course/db?campus=pu');
  expect(session.push).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: '新增第一則筆記' }));
  fireEvent.change(screen.getByLabelText('筆記內容'), { target: { value: '自己的草稿' } });
  act(() => {
    publish({ status: 'denied' });
  });
  expect(screen.queryByDisplayValue('自己的草稿')).toBeNull();
  expect(screen.getByRole('alert').textContent).toContain('無法開啟');
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' }));
  expect(session.stop).toHaveBeenCalled();
  act(() => {
    publish({ status: 'ready', name: '已取消的監聽' });
  });
  expect(screen.queryByDisplayValue('自己的草稿')).toBeNull();
  act(() => {
    vi.mocked(watchCourseAccess).mock.calls[1][1]({ status: 'ready', name: '資料庫' });
  });
  expect(await screen.findByDisplayValue('自己的草稿')).toBeTruthy();
});

it.each(['owner', 'school'])(
  'cancels a queued write when its verified %s changes',
  async (change) => {
    session.uid = 'alice';
    const rerender = await mount();
    const [, publish] = vi.mocked(watchCourseAccess).mock.calls[0];
    act(() => {
      publish({ status: 'ready', name: '資料庫' });
    });
    fireEvent.click(await screen.findByRole('button', { name: '新增第一則筆記' }));
    fireEvent.change(screen.getByLabelText('筆記內容'), { target: { value: '不得跨身分寫入' } });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    session.lock.mockImplementationOnce(async (_key, work) => {
      await gate;
      return work();
    });
    fireEvent.click(screen.getByRole('button', { name: '儲存筆記' }));
    expect(session.lock).toHaveBeenCalled();
    if (change === 'owner') session.uid = 'bob';
    else session.school = 'next';
    rerender();
    expect(screen.queryByDisplayValue('不得跨身分寫入')).toBeNull();
    act(() => {
      publish({ status: 'ready', name: '舊回應' });
    });
    expect(screen.queryByText('舊回應筆記')).toBeNull();
    await act(async () => {
      release();
      await gate;
    });
    const scope = {
      source: 'school-group' as const,
      courseId: 'db',
      ownerId: 'alice',
      schoolId: 'pu',
    };
    expect(await listCourseNotes(scope)).toEqual([]);
    expect(
      await listCourseNotes({ ...scope, ownerId: session.uid!, schoolId: session.school! }),
    ).toEqual([]);
    const [, next] = vi.mocked(watchCourseAccess).mock.calls[1];
    act(() => {
      next({ status: 'ready', name: '新課程' });
    });
    expect(await screen.findByRole('button', { name: '新增第一則筆記' })).toBeTruthy();
  },
);
