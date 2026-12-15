import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { currentAcademicTermTaipei } from '@campus/shared/src/tronClassCourseTerm';
import type { PersonalImportRecord } from '@campus/shared';
import type { TronClassCourseworkView } from '@/lib/useTronClassCoursework';
import { WorkspaceList } from './WorkspaceList';
import { UnifiedWorkspaceList } from './UnifiedWorkspaceList';

const state = vi.hoisted(() => ({
  list: vi.fn(), refresh: vi.fn(), load: vi.fn(), hook: vi.fn(),
  school: 'pu', owner: 'platform:pa_one', view: null as unknown as TronClassCourseworkView,
  records: [] as PersonalImportRecord[],
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock('@/lib/usePersonalImports', () => ({
  usePersonalImportScope: () => ({ scope: { owner: state.owner, schoolId: state.school }, loading: false }),
  usePersonalImports: () => ({ records: state.records }),
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({ useOptionalSelectedSchool: () => ({ selectedSchoolId: state.school, loading: false, catalogStatus: 'ready' }) }));
vi.mock('./Session', () => ({ useNuniSession: () => ({ refresh: state.refresh }) }));
vi.mock('./CourseUI', () => ({
  useClasses: () => ({ list: state.list }),
  MutationForm: ({ children }: { children: React.ReactNode }) => <form>{children}</form>,
}));
vi.mock('./CourseMaterialSearch', () => ({ CourseMaterialSearch: () => null }));
vi.mock('./StudyAgenda', () => ({ StudyAgenda: () => <section aria-label="共同課業待辦" /> }));
vi.mock('@/lib/useTronClassCoursework', () => ({
  useTronClassCoursework: (options: unknown) => { state.hook(options); return { view: state.view, load: state.load }; },
}));
vi.mock('@/lib/useSchoolTimetable', () => ({
  useSchoolTimetable: () => ({ records: [], connected: false, source: 'tronclass' }),
}));
const revision = 'a'.repeat(32);
const session = { platformAccountId: 'pa_one', context: 'context_one' };
const boundSession = { ...session, courseworkRevision: revision };
const term = currentAcademicTermTaipei();
const currentSemester = `${term.academicYear}-${term.semester}`;
const earlierSemester = `${term.academicYear - 1}-${term.semester}`;

beforeEach(() => {
  window.history.replaceState({}, '', '/classroom');
  state.school = 'pu';
  state.owner = 'platform:pa_one';
  state.records = [];
  localStorage.clear();
  sessionStorage.clear();
  state.list.mockReset().mockResolvedValue([{ id: 'cw_11111111-1111-4111-8111-111111111111', title: '平台程式設計', state: 'active', memberRole: 'student' }]);
  state.load.mockReset().mockResolvedValue(undefined);
  state.hook.mockReset();
  state.view = {
    phase: 'ready', message: '', reconnect: false,
    connection: { schoolId: 'pu', connected: true, revision, account: 'student', userName: 'Student', expiresAt: null },
    snapshot: { revision, fetchedAt: new Date().toISOString(), partial: false, errors: [], homework: [], announcements: [], materials: [],
      courses: [
        { id: 41, name: '學校資料庫', code: 'DB41', teachers: [], semester: currentSemester, status: 'ongoing', href: '', courseRole: 'student' },
        { id: 42, name: '角色待確認課程', code: 'DB42', teachers: [], semester: currentSemester, status: 'ongoing', href: '' },
      ],
    },
  };
});

it('places school and nuni courses in one list and searches both without a second workspace', async () => {
  render(<UnifiedWorkspaceList session={boundSession} paused={false} refreshSession={state.refresh} />);
  await screen.findByRole('link', { name: /平台程式設計/ });
  expect(screen.getAllByRole('heading', { name: '課程列表' })).toHaveLength(1);
  expect(screen.getByRole('link', { name: /學校資料庫/ }).getAttribute('href'))
    .toBe(`/classroom/school/41?campus=pu&revision=${revision}`);
  expect(screen.queryByRole('heading', { name: /TronClass/ })).toBeNull();
  expect(state.hook).toHaveBeenCalledWith(expect.objectContaining({
    session: { accountId: 'pa_one', context: 'context_one' }, loginRevision: revision, paused: false,
  }));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ｄｂ４１' } });
  expect(screen.getByRole('link', { name: /學校資料庫/ })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /平台程式設計/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '清除搜尋' }));
  fireEvent.click(within(screen.getByRole('group', { name: '篩選課程' })).getByRole('button', { name: '我教的課' }));
  expect(screen.queryByRole('link', { name: /角色待確認課程/ })).toBeNull();
});

it('folds courses from other terms that TronClass still lists as ongoing, and searches them too', async () => {
  const courses = state.view.snapshot!.courses;
  courses.push(
    { id: 43, name: '109(1)營養代謝', code: 'N43', teachers: [], semester: null, status: 'ongoing', href: '', courseRole: 'student' },
    { id: 44, name: '去年程式設計', code: 'P44', teachers: [], semester: earlierSemester, status: 'ongoing', href: '', courseRole: 'student' },
  );
  render(<WorkspaceList schoolCoursework={{ view: state.view, load: state.load }} />);
  await screen.findByRole('link', { name: /平台程式設計/ });
  const folded = screen.getByText('其他學期的課程').closest('details')!;
  expect(folded.open).toBe(false);
  expect(within(folded).getByRole('link', { name: /109\(1\)營養代謝/ })).toBeTruthy();
  expect(within(folded).getByRole('link', { name: /去年程式設計/ })).toBeTruthy();
  expect(within(folded).queryByRole('link', { name: /學校資料庫/ })).toBeNull();
  expect(within(folded).queryByRole('link', { name: /平台程式設計/ })).toBeNull();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '營養' } });
  expect(screen.getByRole('link', { name: /109\(1\)營養代謝/ }).closest('details')).toBeNull();
  expect(screen.queryByText('其他學期的課程')).toBeNull();
});

it('opens the other-term fold when no course belongs to this term', async () => {
  state.list.mockResolvedValue([]);
  state.view.snapshot!.courses.forEach(course => { course.semester = earlierSemester; });
  render(<WorkspaceList schoolCoursework={{ view: state.view, load: state.load }} />);
  const course = await screen.findByRole('link', { name: /學校資料庫/ });
  expect(course.closest('details')?.open).toBe(true);
  expect(screen.queryByText('這個分類目前沒有課程')).toBeNull();
});

const classRow = (title: string, dayOfWeek: number, startTime: string, endTime: string, location?: string, academicYear = String(term.academicYear)): PersonalImportRecord => ({
  id: `import:${title}`, kind: 'timetable', title, schoolId: 'pu', academicYear, semester: String(term.semester),
  dayOfWeek, startTime, endTime, ...(location ? { location } : {}),
  source: { type: 'paste', line: 1, rawText: title }, batchId: 'b1', importedAt: '2026-09-01T00:00:00.000Z',
});

it('shows class times from the timetable the user imported, only on this term\'s courses', async () => {
  const courses = state.view.snapshot!.courses;
  courses.push(
    { id: 45, name: `${term.academicYear}-${term.semester} 旅遊英語`, code: '_uuid45', teachers: [], semester: null, status: 'ongoing', href: '', courseRole: 'student' },
    { id: 46, name: `${term.academicYear - 1}-${term.semester} 體育`, code: '_uuid46', teachers: [], semester: null, status: 'ongoing', href: '', courseRole: 'student' },
  );
  state.records = [
    classRow('學校資料庫', 5, '10:10', '12:00', '主顧樓 306'),
    classRow('旅遊英語', 2, '08:10', '10:00'),
    classRow('體育', 3, '13:10', '15:00'),
    classRow('角色待確認課程', 1, '08:10', '09:00', undefined, String(term.academicYear - 1)),
  ];
  render(<UnifiedWorkspaceList session={boundSession} paused={false} refreshSession={state.refresh} />);
  expect(await screen.findByRole('link', { name: '學校資料庫 五 10:10–12:00・主顧樓 306' })).toBeTruthy();
  expect(screen.getByText('五 10:10–12:00・主顧樓 306')).toBeTruthy();
  expect(screen.getByRole('link', { name: `${term.academicYear}-${term.semester} 旅遊英語 二 08:10–10:00` })).toBeTruthy();
  expect(screen.getByRole('link', { name: `${term.academicYear - 1}-${term.semester} 體育` }).closest('details')).toBeTruthy();
  expect(screen.getByRole('link', { name: '角色待確認課程' })).toBeTruthy();
});

it('shows no imported times to another platform account', async () => {
  state.owner = 'platform:pa_other';
  state.records = [classRow('學校資料庫', 5, '10:10', '12:00')];
  render(<UnifiedWorkspaceList session={boundSession} paused={false} refreshSession={state.refresh} />);
  await screen.findByRole('link', { name: /平台程式設計/ });
  expect(screen.queryByText(/10:10–12:00/)).toBeNull();
});

const storeEcampusTimes = (owner: string, academicYear = term.academicYear) => localStorage.setItem(
  `campus.ecampus-course-times.v1:${encodeURIComponent(owner)}`,
  JSON.stringify({ academicYear, semester: term.semester, courses: [
    { name: '學校資料庫', code: '1234', slots: [{ dayOfWeek: 1, startTime: '08:10', endTime: '10:00', location: '主顧樓 101' }] },
    { name: '角色待確認課程', slots: [{ dayOfWeek: 4, startTime: '13:10', endTime: '15:00' }] },
  ] }),
);

it('ignores the obsolete owner-only E campus cache and keeps the personal timetable', async () => {
  storeEcampusTimes('platform:pa_one');
  state.records = [classRow('學校資料庫', 5, '10:10', '12:00', '主顧樓 306')];
  render(<UnifiedWorkspaceList session={boundSession} paused={false} refreshSession={state.refresh} />);
  expect(await screen.findByRole('link', { name: '學校資料庫 五 10:10–12:00・主顧樓 306' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '角色待確認課程' })).toBeTruthy();
  expect(screen.queryByText(/主顧樓 101/)).toBeNull();
});

it('uses no e-campus times from another account or another term', async () => {
  storeEcampusTimes('platform:pa_other');
  const { unmount } = render(<UnifiedWorkspaceList session={boundSession} paused={false} refreshSession={state.refresh} />);
  await screen.findByRole('link', { name: /平台程式設計/ });
  expect(screen.getByRole('link', { name: '角色待確認課程' })).toBeTruthy();
  unmount();
  localStorage.clear();
  storeEcampusTimes('platform:pa_one', term.academicYear - 1);
  render(<UnifiedWorkspaceList session={boundSession} paused={false} refreshSession={state.refresh} />);
  await screen.findByRole('link', { name: /平台程式設計/ });
  expect(screen.getByRole('link', { name: '角色待確認課程' })).toBeTruthy();
  expect(screen.queryByText(/13:10–15:00/)).toBeNull();
});

it('keeps school courses available when the nuni directory fails', async () => {
  state.list.mockRejectedValue(new Error('unavailable'));
  render(<WorkspaceList schoolCoursework={{ view: state.view, load: state.load }} />);
  await screen.findByRole('alert');
  expect(screen.getByRole('link', { name: /學校資料庫/ })).toBeTruthy();
  expect(screen.getByRole('searchbox')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '找教材' }));
  expect(screen.getByRole('heading', { name: '找教材' })).toBeTruthy();
});

it('offers the shared material search for an account with school courses and no nuni courses', async () => {
  state.list.mockResolvedValue([]);
  render(<WorkspaceList schoolCoursework={{ view: state.view, load: state.load }} />);
  await screen.findByRole('link', { name: /學校資料庫/ });
  fireEvent.click(screen.getByRole('button', { name: '找教材' }));
  expect(screen.getByRole('heading', { name: '找教材' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '先加入你的第一門課' })).toBeNull();
});

it('removes invalidated school data immediately while retaining the independent nuni directory', async () => {
  const result = render(<WorkspaceList schoolCoursework={{ view: state.view, load: state.load }} />);
  await screen.findByRole('link', { name: /平台程式設計/ });
  const cleared: TronClassCourseworkView = { phase: 'disconnected', connection: null, snapshot: null, reconnect: true, message: '學校連線已失效' };
  result.rerender(<WorkspaceList schoolCoursework={{ view: cleared, load: state.load }} />);
  expect(screen.queryByRole('link', { name: /學校資料庫/ })).toBeNull();
  expect(screen.getByRole('link', { name: /平台程式設計/ })).toBeTruthy();
  expect(screen.getByRole('link', { name: '重新登入 TronClass' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '重新連接 TronClass' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '先加入你的第一門課' })).toBeNull();
});

it('updates both sources from the shared refresh action', async () => {
  render(<WorkspaceList schoolCoursework={{ view: state.view, load: state.load }} />);
  await screen.findByRole('link', { name: /平台程式設計/ });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '更新課程' })));
  await waitFor(() => expect(state.list).toHaveBeenCalledTimes(2));
  expect(state.load).toHaveBeenCalledWith(true);
});

it('disables school reads when browsing another campus', async () => {
  state.school = 'tw-ntu';
  render(<UnifiedWorkspaceList session={session} paused={false} refreshSession={state.refresh} />);
  await screen.findByRole('link', { name: /平台程式設計/ });
  expect(state.hook).toHaveBeenCalledWith(expect.objectContaining({ schoolId: null }));
  expect(screen.queryByRole('link', { name: /學校資料庫/ })).toBeNull();
});

it('passes the owner-scoped readers to the directory without an automatic homework sync', async () => {
  render(<UnifiedWorkspaceList session={session} paused={false} refreshSession={state.refresh} />);
  await screen.findByRole('link', { name: /學校資料庫/ });
  for (const [options] of state.hook.mock.calls) {
    expect(options).not.toHaveProperty('loginRevision');
    expect(options.session).toEqual({ accountId: 'pa_one', context: 'context_one' });
  }
  expect(state.load).not.toHaveBeenCalled();
});

it('does not use the previous personal owner as the new platform school identity', async () => {
  state.owner = 'platform:previous';
  state.view = { phase: 'disabled', connection: null, snapshot: null, message: '', reconnect: false };
  render(<UnifiedWorkspaceList session={session} paused={false} refreshSession={state.refresh} />);
  await screen.findByRole('link', { name: /平台程式設計/ });
  expect(state.hook).toHaveBeenCalledWith(expect.objectContaining({ session: null }));
  expect(screen.queryByRole('link', { name: /學校資料庫/ })).toBeNull();
});

it('hides the school coursework notice when every enabled TronClass source succeeded', async () => {
  render(<WorkspaceList schoolCoursework={{ view: state.view, load: state.load }} />);
  await screen.findByRole('link', { name: /學校資料庫/ });
  expect(screen.queryByText('部分學校課務尚未取得。')).toBeNull();
  expect(screen.queryByRole('button', { name: '重試學校課務' })).toBeNull();
});

it('summarises many current-term homework misses in one line', async () => {
  const snapshot = state.view.snapshot!;
  state.view = {
    ...state.view,
    snapshot: {
      ...snapshot,
      partial: true,
      errors: Array.from({ length: 12 }, (_, index) => ({
        courseId: 100 + index,
        area: 'homework' as const,
        message: `課程${index + 1}的作業尚未完整讀取，請重新整理。`,
        kind: 'transient' as const,
        courseScope: 'current' as const,
        courseName: `課程${index + 1}`,
      })),
    },
  };
  render(<WorkspaceList schoolCoursework={{ view: state.view, load: state.load }} />);
  expect(screen.getByText('有 12 門課的作業暫時讀不到，請重試。')).toBeTruthy();
  expect(screen.queryByText(/尚未完整讀取，請重新整理/)).toBeNull();
  expect(screen.getByText('查看哪幾門')).toBeTruthy();
  expect(screen.getByRole('button', { name: '重試學校課務' })).toBeTruthy();
});

it('hides the school coursework notice when only old spaces failed', async () => {
  const snapshot = state.view.snapshot!;
  state.view = {
    ...state.view,
    snapshot: {
      ...snapshot,
      partial: true,
      errors: [
        {
          courseId: 9,
          area: 'homework',
          message: '112-2 英文(二)重要通知的作業尚未完整讀取，請重新整理。',
          kind: 'transient',
          courseScope: 'non_course',
          courseName: '112-2 英文(二)重要通知',
        },
        {
          courseId: 8,
          area: 'homework',
          message: '109(1)營養代謝的作業尚未完整讀取，請重新整理。',
          kind: 'transient',
          courseScope: 'past',
          courseName: '109(1)營養代謝',
        },
      ],
    },
  };
  render(<WorkspaceList schoolCoursework={{ view: state.view, load: state.load }} />);
  expect(screen.queryByText(/作業暫時讀不到/)).toBeNull();
  expect(screen.queryByRole('button', { name: '重試學校課務' })).toBeNull();
});

it('names the failed school source instead of a generic partial banner', async () => {
  const snapshot = state.view.snapshot!;
  state.view = {
    ...state.view,
    snapshot: {
      ...snapshot,
      partial: true,
      errors: [{ courseId: null, area: 'announcements', message: '全校公告暫時無法讀取。' }],
    },
  };
  render(<WorkspaceList schoolCoursework={{ view: state.view, load: state.load }} />);
  expect(screen.getByText(/全校公告暫時無法讀取/)).toBeTruthy();
  expect(screen.queryByText('部分學校課務尚未取得。')).toBeNull();
  expect(screen.getByRole('button', { name: '重試學校課務' })).toBeTruthy();
});

it('removes retained school courses during status verification without hiding nuni courses', async () => {
  const view = render(<WorkspaceList schoolCoursework={{ view: state.view, load: state.load }} />);
  await screen.findByRole('link', { name: /平台程式設計/ });
  view.rerender(<WorkspaceList schoolCoursework={{ view: { ...state.view, phase: 'checking' }, load: state.load }} />);
  expect(screen.queryByRole('link', { name: /學校資料庫/ })).toBeNull();
  expect(screen.getByRole('link', { name: /平台程式設計/ })).toBeTruthy();
});
