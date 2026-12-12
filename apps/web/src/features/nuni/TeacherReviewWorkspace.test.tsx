import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import {
  NuniError,
  type NuniAssignment,
  type NuniQuiz,
  type NuniWorkspace,
} from '@campus/shared/src/nuni';
import { TeacherReviewWorkspace } from './TeacherReviewWorkspace';

const state = vi.hoisted(() => ({
  session: { platformAccountId: 'teacher-a', context: 'context-a' } as {
    platformAccountId: string;
    context: string;
  } | null,
  loading: false,
  error: '',
  pendingLogout: false,
  refresh: vi.fn(),
  logout: vi.fn(),
  api: {
    list: vi.fn(),
    get: vi.fn(),
    assignments: vi.fn(),
    quizzes: vi.fn(),
    submissions: vi.fn(),
    quizResponses: vi.fn(),
  },
}));
vi.mock('./Session', () => ({ useNuniSession: () => state }));
vi.mock('./CourseUI', () => ({ useClasses: () => state.api }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams('campus=pu') }));
vi.mock('@/lib/campusNavigation', async () => ({
  ...await import('@/lib/campusNavigationLinks'),
  useCampusNavigationSearch: () => 'campus=pu',
}));
vi.mock('@/components/AppHeader', () => ({ AppHeader: () => null }));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/components/LoginLink', () => ({
  LoginLink: ({ children, returnPath }: { children: ReactNode; returnPath: string }) => (
    <a href={`/login?returnUrl=${encodeURIComponent(returnPath)}`}>{children}</a>
  ),
}));

const studentId = 'pa_22222222-2222-4222-8222-222222222222';
const workspace = (
  index: number,
  memberRole: NuniWorkspace['memberRole'] = 'owner-teacher',
): NuniWorkspace => ({
  id: `cw_${index}`,
  title: `課程${index}`,
  state: 'active',
  memberRole,
});
const assignment = (id: string): NuniAssignment => ({
  id: `assignment-${id}`,
  title: `作業${id}`,
  workspaceId: id,
  instructions: '',
  state: 'open',
  createdAt: '2026-12-01T00:00:00Z',
  closedAt: null,
  dueAt: null,
  unitId: null,
  unitTitle: null,
  mySubmission: null,
  submissionCount: 1,
});
const quiz = (id: string): NuniQuiz => ({
  id: `quiz-${id}`,
  title: `測驗${id}`,
  workspaceId: id,
  prompt: '',
  state: 'open',
  createdAt: '2026-12-01T00:00:00Z',
  closedAt: null,
  dueAt: null,
  unitId: null,
  unitTitle: null,
  myResponse: null,
  responseCount: 1,
});
const receipt = {
  platformAccountId: studentId,
  displayName: '林同學',
  submittedAt: '2026-12-11T08:00:00Z',
  state: 'submitted',
  teacherFeedback: null,
  reviewedAt: null,
};
function seed(courses: NuniWorkspace[]) {
  state.api.list.mockResolvedValue(courses);
  state.api.get.mockImplementation(async (id: string) =>
    courses.find((course) => course.id === id),
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  Object.values(state.api).forEach((mock) => mock.mockReset());
  state.session = { platformAccountId: 'teacher-a', context: 'context-a' };
  state.loading = false;
  state.error = '';
  state.pendingLogout = false;
  seed([workspace(1), workspace(2, 'co-teacher')]);
  state.api.assignments.mockImplementation(async (id: string) => [assignment(id)]);
  state.api.quizzes.mockImplementation(async (id: string) => [quiz(id)]);
  state.api.submissions.mockImplementation(async (_id, assignmentId) => [
    { ...receipt, assignmentId, body: '' },
  ]);
  state.api.quizResponses.mockImplementation(async (_id, quizId) => [
    {
      ...receipt,
      quizId,
      answer: '',
      teacherFeedback: '已確認',
      reviewedAt: '2026-12-12T08:00:00Z',
    },
  ]);
});

it('reads only the first four teaching courses, filters feedback and links to the exact receipt', async () => {
  seed([
    ...Array.from({ length: 6 }, (_, index) => workspace(index + 1)),
    workspace(7, 'student'),
    { ...workspace(8), state: 'archived' },
  ]);
  render(<TeacherReviewWorkspace />);
  const first = await screen.findByRole('link', { name: /課程1 · 作業cw_1 · 林同學/ });
  await waitFor(() => expect(state.api.get).toHaveBeenCalledTimes(4));
  expect(screen.getByText('尚有未讀取或讀取失敗的項目，總數待確認。')).toBeTruthy();
  expect(within(screen.getByRole('region', { name: '批閱狀態' })).getAllByText('—')).toHaveLength(
    2,
  );
  const url = new URL(first.getAttribute('href')!, 'https://campus.local');
  expect(url.searchParams.get('review')).toBe(studentId);
  expect(url.searchParams.get('campus')).toBe('pu');
  expect(url.hash).toBe('#assignment-assignment-cw_1');
  expect(screen.queryByRole('link', { name: /課程1 · 測驗/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '已回饋' }));
  expect(
    screen.getByRole('link', { name: /課程1 · 測驗cw_1 · 林同學/ }).getAttribute('href'),
  ).toContain('#quiz-quiz-cw_1');
  expect(screen.queryByRole('link', { name: /課程1 · 作業/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '讀取更多授課課程' }));
  await waitFor(() => expect(state.api.get).toHaveBeenCalledTimes(6));
  await waitFor(() =>
    expect(screen.queryByText('尚有未讀取或讀取失敗的項目，總數待確認。')).toBeNull(),
  );
  expect(state.api.get).not.toHaveBeenCalledWith('cw_7');
  expect(state.api.get).not.toHaveBeenCalledWith('cw_8');
});

it('keeps a good course available while another fails and retries that course independently', async () => {
  state.api.get.mockImplementation(async (id) => {
    if (id === 'cw_2') throw new NuniError(503, 'FAILED');
    return workspace(1);
  });
  render(<TeacherReviewWorkspace />);
  expect(await screen.findByRole('link', { name: /課程1 · 作業cw_1/ })).toBeTruthy();
  const retry = await screen.findByRole('button', { name: '重試課程2' });
  expect(screen.queryByText('目前沒有等待回饋的項目。')).toBeNull();
  state.api.get.mockResolvedValue(workspace(2));
  fireEvent.click(retry);
  expect(await screen.findByRole('link', { name: /課程2 · 作業cw_2/ })).toBeTruthy();
  expect(state.api.get.mock.calls.filter(([id]) => id === 'cw_1')).toHaveLength(1);
});

it('can read a selected later course without eagerly fetching every unread course', async () => {
  seed(Array.from({ length: 8 }, (_, index) => workspace(index + 1)));
  render(<TeacherReviewWorkspace />);
  await screen.findByText('尚有未讀取或讀取失敗的項目，總數待確認。');
  fireEvent.change(screen.getByRole('combobox', { name: '授課課程' }), {
    target: { value: 'cw_8' },
  });
  fireEvent.click(screen.getByRole('button', { name: '讀取所選課程' }));
  expect(await screen.findByRole('link', { name: /課程8 · 作業cw_8/ })).toBeTruthy();
  expect(state.api.get).toHaveBeenCalledTimes(5);
  expect(state.api.get).not.toHaveBeenCalledWith('cw_5');
});

it('combines search with activity type while the teaching directory keeps its role filter', async () => {
  render(<TeacherReviewWorkspace />);
  await screen.findByRole('link', { name: /課程2 · 作業cw_2/ });
  expect(screen.getByRole('link', { name: /授課課程/ }).getAttribute('href')).toBe(
    '/classroom?campus=pu&courses=teaching',
  );
  expect(screen.getByRole('link', { name: '課務申訴審核' }).getAttribute('href')).toBe(
    '/teacher/appeals?campus=pu',
  );
  fireEvent.click(screen.getByRole('button', { name: '全部' }));
  fireEvent.change(screen.getByRole('combobox', { name: '項目類型' }), {
    target: { value: 'quiz' },
  });
  fireEvent.change(screen.getByRole('textbox', { name: '搜尋批閱項目' }), {
    target: { value: '課程2' },
  });
  expect(screen.getByRole('link', { name: /課程2 · 測驗cw_2/ })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /課程1 · 測驗/ })).toBeNull();
  expect(screen.queryByRole('link', { name: /課程2 · 作業/ })).toBeNull();
  expect(screen.getByText('1 筆符合搜尋')).toBeTruthy();
});

it('clears private rows when access is revoked during refresh', async () => {
  seed([workspace(1)]);
  render(<TeacherReviewWorkspace />);
  expect(await screen.findByRole('link', { name: /林同學/ })).toBeTruthy();
  state.api.get.mockRejectedValue(new NuniError(403, 'ACCESS_DENIED'));
  fireEvent.click(screen.getByRole('button', { name: '更新工作台' }));
  expect(await screen.findByRole('button', { name: '重試課程1' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /林同學/ })).toBeNull();
  expect(screen.queryByText('目前沒有等待回饋的項目。')).toBeNull();
});

it('does not show late results after switching accounts or while session verification is pending', async () => {
  let resolve!: (value: NuniWorkspace[]) => void;
  state.api.list.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const view = render(<TeacherReviewWorkspace />);
  await waitFor(() => expect(state.api.list).toHaveBeenCalledTimes(1));
  state.session = { platformAccountId: 'teacher-b', context: 'context-b' };
  seed([]);
  view.rerender(<TeacherReviewWorkspace />);
  expect(await screen.findByText('目前沒有可批閱的授課課程')).toBeTruthy();
  await act(async () => resolve([workspace(1)]));
  expect(state.api.get).not.toHaveBeenCalled();
  state.loading = true;
  view.rerender(<TeacherReviewWorkspace />);
  expect(screen.queryByText('目前沒有可批閱的授課課程')).toBeNull();
});

it('clears all course results and stops offering incomplete totals when a session expires', async () => {
  state.api.get.mockRejectedValue(new NuniError(401, 'SIGN_IN_REQUIRED'));
  render(<TeacherReviewWorkspace />);
  expect(await screen.findByRole('link', { name: '重新登入' })).toBeTruthy();
  expect(screen.queryByRole('region', { name: '批閱狀態' })).toBeNull();
  expect(screen.queryByText('目前沒有等待回饋的項目。')).toBeNull();
});

it('shows a confirmed empty queue only after every authorized course has been read', async () => {
  state.api.assignments.mockResolvedValue([]);
  state.api.quizzes.mockResolvedValue([]);
  render(<TeacherReviewWorkspace />);
  expect(await screen.findByText('目前沒有等待回饋的項目。')).toBeTruthy();
  const metrics = screen.getByRole('region', { name: '批閱狀態' });
  expect(within(metrics).getAllByText('0')).toHaveLength(2);
});
