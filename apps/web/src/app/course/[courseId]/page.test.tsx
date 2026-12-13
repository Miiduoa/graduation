import * as privateFileService from '@/lib/privateFiles';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import CoursePage from './page';
import { loadCourseWork, submitCourseText, type CourseAssignment, type CourseWork } from '@/lib/courseWork';
import {
  COURSE_WORK_LANDING_ATTR,
  COURSE_WORK_MISSING_ASSIGNMENT,
  COURSE_WORK_MISSING_MATERIAL,
  COURSE_WORK_MISSING_QUIZ,
} from '@/lib/courseWorkLanding';
import { isMaterialUnread } from '@/lib/courseMaterials';
import {
  gradeReadOwner,
  isPublishedGradeUnread,
} from '@/lib/lmsStudentGrades';

const auth = vi.hoisted(() => ({
  user: { uid: 'alice' } as { uid: string } | null,
  loading: false,
}));
const school = vi.hoisted(() => ({ selectedSchoolId: 'school-a', loading: false }));
vi.mock('next/navigation', async (original) => ({
  ...await original<typeof import('next/navigation')>(),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => auth }));
vi.mock('@/components/SelectedSchoolProvider', () => ({ useOptionalSelectedSchool: () => school }));
vi.mock('@/components/AppHeader', () => ({ AppHeader: () => <header>nuni</header> }));
vi.mock('@/components/PWAInstallBanner', () => ({ PWAInstallBanner: () => null }));
vi.mock('@/lib/courseWork', () => ({ loadCourseWork: vi.fn(), submitCourseText: vi.fn() }));

function assignment(id: string, changes: Partial<CourseAssignment> = {}): CourseAssignment {
  return {
    id, title: `作業 ${id}`, type: 'assignment', description: '', dueAt: null,
    allowLateSubmission: false, closed: false, submittedText: null, submittedAt: null,
    points: 100, grade: null, ...changes,
  };
}
function coursework(changes: Partial<CourseWork> = {}): CourseWork {
  return {
    id: 'course', name: '資料結構', description: '僅限修課者', canTeach: false,
    assignments: [assignment('A'), assignment('B')],
    modules: [{
      id: 'm1', title: '私人教材', description: '', order: 1,
      resourceUrl: null, resourceLabel: '教材',
    }],
    ...changes,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function mount() {
  const params = Promise.resolve({ courseId: 'course' });
  let view!: ReturnType<typeof render>;
  await act(async () => { view = render(<CoursePage params={params} />); });
  return { view, params };
}
function answer(id: string) {
  return within(screen.getByRole('region', { name: `作業 ${id}` }))
    .getByRole('textbox', { name: '文字作業內容' }) as HTMLTextAreaElement;
}
function write(id: string, value: string) {
  fireEvent.change(answer(id), { target: { value } });
}
function submit(id: string) {
  fireEvent.click(within(screen.getByRole('region', { name: `作業 ${id}` }))
    .getByRole('button', { name: '繳交作業' }));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(privateFileService, 'claimPrivateFile').mockResolvedValue(undefined);
  window.localStorage.clear();
  window.history.replaceState(null, '', '/course/course');
  auth.user = { uid: 'alice' };
  auth.loading = false;
  school.selectedSchoolId = 'school-a';
  school.loading = false;
  vi.mocked(loadCourseWork).mockResolvedValue(coursework());
  vi.mocked(submitCourseText).mockResolvedValue(undefined);
});

it('keeps guests outside coursework while showing its sign-in destination in the shared shell', async () => {
  auth.user = null;
  await mount();
  expect(screen.getByRole('heading', { level: 1, name: '課程內容' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '登入帳號' }).getAttribute('href')).toBe(
    '/login?returnUrl=%2Fcourse%2Fcourse',
  );
  expect(screen.getByRole('navigation', { name: '網站資訊' })).toBeTruthy();
  expect(loadCourseWork).not.toHaveBeenCalled();
});

it('keeps the original course content route usable by teachers', async () => {
  vi.mocked(loadCourseWork).mockResolvedValue(coursework({ canTeach: true }));
  await mount();
  expect(screen.getByRole('heading', { level: 1, name: '資料結構' })).toBeTruthy();
  expect(screen.getByText('私人教材')).toBeTruthy();
  expect(screen.getByRole('region', { name: '作業 A' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '管理課堂點名' }).getAttribute('href')).toBe(
    '/course/course/attendance',
  );
  expect(screen.getByRole('link', { name: '批改與成績' }).getAttribute('href')).toBe(
    '/teacher/course/course',
  );
});

it('does not offer grading to students', async () => {
  vi.mocked(loadCourseWork).mockResolvedValue(coursework({ canTeach: false }));
  await mount();
  expect(screen.getByRole('heading', { level: 1, name: '資料結構' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '批改與成績' })).toBeNull();
});

it('keeps sibling edits mounted through another assignment submission and its background refresh', async () => {
  const save = deferred<void>();
  const refresh = deferred<CourseWork>();
  vi.mocked(submitCourseText).mockReturnValueOnce(save.promise);
  vi.mocked(loadCourseWork).mockResolvedValueOnce(coursework()).mockReturnValueOnce(refresh.promise);
  await mount();
  write('A', '  A 的送出內容  ');
  write('B', 'B 的草稿');
  const sibling = answer('B');
  submit('A');
  expect(answer('A').disabled).toBe(true);
  write('B', 'A 送出期間繼續寫 B');
  await act(async () => { save.resolve(undefined); });
  expect(submitCourseText).toHaveBeenCalledWith('course', 'A', 'alice', 'A 的送出內容');
  expect(screen.getByText('更新課程中，未送出的內容會保留。')).toBeTruthy();
  expect(answer('B')).toBe(sibling);
  write('B', '重新讀取期間的最新 B 草稿');
  await act(async () => {
    refresh.resolve(coursework({ assignments: [
      assignment('A', { submittedText: 'A 的送出內容', submittedAt: '2026-10-18T00:00:00Z' }),
      assignment('B'),
    ] }));
  });
  expect(answer('B')).toBe(sibling);
  expect(answer('B').value).toBe('重新讀取期間的最新 B 草稿');
  expect(within(screen.getByRole('region', { name: '作業 A' })).getByText('A 的送出內容')).toBeTruthy();
  expect(loadCourseWork).toHaveBeenCalledTimes(2);
});

it('preserves both answers after a submission failure and only sends one pending request', async () => {
  const save = deferred<void>();
  vi.mocked(submitCourseText).mockReturnValueOnce(save.promise);
  await mount();
  write('A', '送出失敗仍需保留');
  write('B', '另一份作業草稿');
  const form = answer('A').closest('form')!;
  fireEvent.submit(form);
  fireEvent.submit(form);
  write('B', '等待期間修改的另一份草稿');
  await act(async () => { save.reject(new Error('network error')); });
  expect(screen.getByRole('alert').textContent).toContain('內容已保留');
  expect(answer('A').value).toBe('送出失敗仍需保留');
  expect(answer('A').disabled).toBe(false);
  expect(answer('B').value).toBe('等待期間修改的另一份草稿');
  expect(submitCourseText).toHaveBeenCalledTimes(1);
  expect(loadCourseWork).toHaveBeenCalledTimes(1);
});

it('retains drafts on a failed background refresh and through retry', async () => {
  vi.mocked(loadCourseWork)
    .mockResolvedValueOnce(coursework())
    .mockRejectedValueOnce(Object.assign(new Error('network error'), { code: 'unavailable' }))
    .mockResolvedValueOnce(coursework());
  await mount();
  write('B', '網路失敗時仍保留的內容');
  const sibling = answer('B');
  fireEvent.click(screen.getByRole('button', { name: '更新課程' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('無法讀取課程'));
  expect(answer('B')).toBe(sibling);
  expect(answer('B').value).toBe('網路失敗時仍保留的內容');
  fireEvent.click(screen.getByRole('button', { name: '重試' }));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(answer('B')).toBe(sibling);
  expect(answer('B').value).toBe('網路失敗時仍保留的內容');
});

it.each([
  new Error('permission-denied'),
  Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }),
  new Error('找不到課程，或你尚未加入這門課。'),
])('clears coursework and drafts when a server recheck rejects access: %s', async (rejection) => {
  vi.mocked(loadCourseWork).mockResolvedValueOnce(coursework()).mockRejectedValueOnce(rejection);
  await mount();
  write('B', '不得保留在失去權限的畫面');
  fireEvent.click(screen.getByRole('button', { name: '更新課程' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('無法讀取課程'));
  expect(screen.queryByText('私人教材')).toBeNull();
  expect(screen.queryByText('僅限修課者')).toBeNull();
  expect(screen.queryByDisplayValue('不得保留在失去權限的畫面')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重試' }));
  await screen.findByRole('region', { name: '作業 B' });
  expect(answer('B').value).toBe('');
});

it.each(['account', 'school', 'course'] as const)(
  'discards stale reads and saves after a %s switch and does not carry drafts across scopes',
  async (change) => {
    const save = deferred<void>();
    const oldRefresh = deferred<CourseWork>();
    const newLoad = deferred<CourseWork>();
    vi.mocked(submitCourseText).mockReturnValueOnce(save.promise);
    vi.mocked(loadCourseWork)
      .mockResolvedValueOnce(coursework())
      .mockReturnValueOnce(oldRefresh.promise)
      .mockReturnValueOnce(newLoad.promise);
    const { view, params } = await mount();
    write('A', '舊範圍送出內容');
    write('B', '舊範圍私人草稿');
    submit('A');
    fireEvent.click(screen.getByRole('button', { name: '更新課程' }));
    if (change === 'account') auth.user = { uid: 'bob' };
    if (change === 'school') school.selectedSchoolId = 'school-b';
    const nextParams = change === 'course' ? Promise.resolve({ courseId: 'course-b' }) : params;
    await act(async () => { view.rerender(<CoursePage params={nextParams} />); });
    expect(screen.queryByText('私人教材')).toBeNull();
    expect(screen.queryByDisplayValue('舊範圍私人草稿')).toBeNull();
    await act(async () => {
      newLoad.resolve(coursework({ id: change === 'course' ? 'course-b' : 'course', name: '新範圍課程' }));
    });
    expect(answer('B').value).toBe('');
    write('B', '新範圍草稿');
    await act(async () => {
      oldRefresh.resolve(coursework({ name: '過期的課程回應' }));
      save.resolve(undefined);
    });
    expect(screen.getByRole('heading', { level: 1, name: '新範圍課程' })).toBeTruthy();
    expect(screen.queryByText('過期的課程回應')).toBeNull();
    expect(screen.queryByText('舊範圍送出內容')).toBeNull();
    expect(answer('B').value).toBe('新範圍草稿');
    expect(loadCourseWork).toHaveBeenCalledTimes(3);
    expect(loadCourseWork).toHaveBeenLastCalledWith(
      change === 'course' ? 'course-b' : 'course', change === 'account' ? 'bob' : 'alice',
    );
  },
);

it('hides coursework during auth verification and rechecks access before restoring the same account', async () => {
  const recheck = deferred<CourseWork>();
  vi.mocked(loadCourseWork).mockResolvedValueOnce(coursework()).mockReturnValueOnce(recheck.promise);
  const { view, params } = await mount();
  write('B', '登入前的草稿');
  auth.loading = true;
  await act(async () => { view.rerender(<CoursePage params={params} />); });
  expect(screen.queryByText('私人教材')).toBeNull();
  expect(screen.queryByDisplayValue('登入前的草稿')).toBeNull();
  auth.loading = false;
  await act(async () => { view.rerender(<CoursePage params={params} />); });
  expect(screen.queryByText('私人教材')).toBeNull();
  await act(async () => { recheck.resolve(coursework()); });
  expect(answer('B').value).toBe('');
  expect(loadCourseWork).toHaveBeenCalledTimes(2);
});

it('keeps the assignment hash through sign-in so the student returns to the same work', async () => {
  auth.user = null;
  window.history.replaceState(null, '', '/course/course#assignment-A');
  await mount();
  expect(screen.getByRole('link', { name: '登入帳號' }).getAttribute('href')).toBe(
    '/login?returnUrl=%2Fcourse%2Fcourse%23assignment-A#',
  );
});

it('reads the live hash on click if the sign-in link was rendered before it arrived', async () => {
  auth.user = null;
  window.history.replaceState(null, '', '/course/course');
  await mount();
  const link = screen.getByRole('link', { name: '登入帳號' });
  expect(link.getAttribute('href')).toBe('/login?returnUrl=%2Fcourse%2Fcourse');
  window.history.replaceState(null, '', '/course/course#assignment-A');
  const assign = vi.fn();
  vi.stubGlobal('location', {
    ...window.location,
    hash: '#assignment-A',
    assign,
  });
  try {
    fireEvent.click(link);
    expect(link.getAttribute('href')).toBe(
      '/login?returnUrl=%2Fcourse%2Fcourse%23assignment-A#',
    );
    expect(assign).toHaveBeenCalledWith('/login?returnUrl=%2Fcourse%2Fcourse%23assignment-A#');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('does not stack the course hash onto login when the guest taps 登入帳號', async () => {
  auth.user = null;
  window.history.replaceState(null, '', '/course/course#assignment-A#assignment-A');
  await mount();
  const link = screen.getByRole('link', { name: '登入帳號' });
  expect(link.getAttribute('href')).toBe(
    '/login?returnUrl=%2Fcourse%2Fcourse%23assignment-A#',
  );
  const assign = vi.fn();
  vi.stubGlobal('location', {
    ...window.location,
    hash: '#assignment-A#assignment-A',
    assign,
  });
  try {
    fireEvent.click(link);
    expect(assign).toHaveBeenCalledOnce();
    expect(assign).toHaveBeenCalledWith('/login?returnUrl=%2Fcourse%2Fcourse%23assignment-A#');
    expect(String(assign.mock.calls[0][0]).includes('#assignment-A#assignment-A')).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('lands on the assignment even if the URL hash was stacked twice after sign-in', async () => {
  vi.mocked(loadCourseWork).mockResolvedValue(
    coursework({
      assignments: [assignment('A'), assignment('B')],
    }),
  );
  window.history.replaceState(null, '', '/course/course#assignment-B#assignment-B');
  await mount();
  const card = await screen.findByRole('region', { name: '作業 B' });
  await waitFor(() => expect(card.getAttribute(COURSE_WORK_LANDING_ATTR)).toBe('true'));
});

it('lands on the assignment submit area with top space and shows submitted work', async () => {
  vi.mocked(loadCourseWork).mockResolvedValue(
    coursework({
      assignments: [
        assignment('A'),
        assignment('B', {
          submittedAt: '2026-10-08T03:00:00.000Z',
          submittedText: '已繳的報告',
        }),
      ],
    }),
  );
  window.history.replaceState(null, '', '/course/course#assignment-B');
  await mount();
  const card = await screen.findByRole('region', { name: '作業 B' });
  card.scrollIntoView = vi.fn();
  await waitFor(() => expect(card.getAttribute(COURSE_WORK_LANDING_ATTR)).toBe('true'));
  expect(within(card).getByText(/已繳交/)).toBeTruthy();
  expect(within(card).getByText('已繳的報告')).toBeTruthy();
});

it('explains a missing assignment instead of a blank screen', async () => {
  window.history.replaceState(null, '', '/course/course#assignment-gone');
  await mount();
  expect(await screen.findByText(COURSE_WORK_MISSING_ASSIGNMENT)).toBeTruthy();
  expect(screen.getByRole('region', { name: '作業 A' })).toBeTruthy();
});

it('explains a missing quiz instead of a blank screen', async () => {
  window.history.replaceState(null, '', '/course/course#quiz-gone');
  await mount();
  expect(await screen.findByText(COURSE_WORK_MISSING_QUIZ)).toBeTruthy();
  expect(screen.getByRole('region', { name: '作業 A' })).toBeTruthy();
});

it('lands on a school-course material and explains a missing one', async () => {
  window.history.replaceState(null, '', '/course/course#material-m1');
  await mount();
  const card = await screen.findByRole('article', { name: '私人教材' });
  await waitFor(() => expect(card.getAttribute(COURSE_WORK_LANDING_ATTR)).toBe('true'));
  await act(async () => {
    window.history.replaceState(null, '', '/course/course#material-gone');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  expect(await screen.findByText(COURSE_WORK_MISSING_MATERIAL)).toBeTruthy();
});

it('lands on material and published assignment or quiz hashes and marks each as read', async () => {
  const published = {
    score: 88,
    feedback: '清楚',
    publishedAt: '2026-10-09T04:00:00.000Z',
    revisionCount: 0,
  };
  vi.mocked(loadCourseWork).mockResolvedValue(
    coursework({
      assignments: [
        assignment('hw-1', {
          submittedAt: '2026-10-08T03:00:00.000Z',
          submittedText: '作業稿',
          grade: published,
        }),
        assignment('quiz-1', {
          title: '小考 quiz-1',
          type: 'quiz',
          submittedAt: '2026-10-08T03:00:00.000Z',
          submittedText: '測驗作答',
          grade: published,
        }),
      ],
    }),
  );
  window.history.replaceState(null, '', '/course/course#material-m1');
  await mount();
  const material = await screen.findByRole('article', { name: '私人教材' });
  await waitFor(() => expect(material.getAttribute(COURSE_WORK_LANDING_ATTR)).toBe('true'));
  expect(isMaterialUnread('alice', 'm1', window.localStorage)).toBe(false);

  await act(async () => {
    window.history.replaceState(null, '', '/course/course#assignment-hw-1');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  const homework = await screen.findByRole('region', { name: '作業 hw-1' });
  await waitFor(() => expect(homework.getAttribute(COURSE_WORK_LANDING_ATTR)).toBe('true'));
  expect(
    isPublishedGradeUnread(gradeReadOwner('school', 'alice'), {
      source: 'school',
      courseId: 'course',
      kind: 'assignment',
      id: 'hw-1',
      status: 'graded',
      publishedAt: published.publishedAt,
    }),
  ).toBe(false);

  await act(async () => {
    window.history.replaceState(null, '', '/course/course#quiz-quiz-1');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  const quiz = await screen.findByRole('region', { name: '小考 quiz-1' });
  await waitFor(() => expect(quiz.getAttribute(COURSE_WORK_LANDING_ATTR)).toBe('true'));
  expect(
    isPublishedGradeUnread(gradeReadOwner('school', 'alice'), {
      source: 'school',
      courseId: 'course',
      kind: 'quiz',
      id: 'quiz-1',
      status: 'graded',
      publishedAt: published.publishedAt,
    }),
  ).toBe(false);
});

it('lands on the week section from the today page', async () => {
  window.history.replaceState(null, '', '/course/course#week');
  await mount();
  const week = await screen.findByRole('region', { name: '本週到期' });
  await waitFor(() => expect(week.getAttribute(COURSE_WORK_LANDING_ATTR)).toBe('true'));
});

it('offers accessible course shortcuts without item counts', async () => {
  await mount();
  const navigation = screen.getByRole('navigation', { name: '課程內容捷徑' });
  const week = within(navigation).getByRole('link', { name: /^本週到期$/ });
  const materials = within(navigation).getByRole('link', { name: /^課程教材$/ });
  const assignments = within(navigation).getByRole('link', { name: /^作業與評量$/ });
  expect(week.getAttribute('href')).toBe('#week');
  expect(materials.getAttribute('href')).toBe('#course-materials-title');
  expect(assignments.getAttribute('href')).toBe('#assignments');
  expect(navigation.textContent).not.toMatch(/\d+ 項/);
});

it.each([
  ['assignment', 'assignment'],
  ['quiz', 'quiz'],
  ['exam', 'quiz'],
] as const)('opens the actual %s card from this week and moves keyboard focus to it', async (type, kind) => {
  vi.mocked(loadCourseWork).mockResolvedValue(coursework({
    assignments: [assignment('work-1', { type, dueAt: new Date().toISOString() })],
  }));
  await mount();
  const week = screen.getByRole('region', { name: '本週到期' });
  const link = within(week).getByRole('link', { name: /作業 work-1/ });
  const card = screen.getByRole('region', { name: '作業 work-1' });
  expect(link.getAttribute('href')).toBe(`#${kind}-work-1`);
  fireEvent.click(link);
  await waitFor(() => expect(window.location.hash).toBe(`#${kind}-work-1`));
  await waitFor(() => expect(document.activeElement).toBe(card));
  expect(card.getAttribute(COURSE_WORK_LANDING_ATTR)).toBe('true');
  expect(loadCourseWork).toHaveBeenCalledOnce();
  expect(submitCourseText).not.toHaveBeenCalled();
});

it.each([
  ['課程教材', 'course-materials-title'],
  ['作業與評量', 'assignments'],
] as const)('focuses the %s shortcut and returns to the same weekly task', async (name, id) => {
  vi.mocked(loadCourseWork).mockResolvedValue(coursework({
    assignments: [assignment('A', { dueAt: new Date().toISOString(), allowLateSubmission: true })],
  }));
  window.history.replaceState(null, '', '/course/course#assignment-A');
  await mount();
  const card = screen.getByRole('region', { name: '作業 A' });
  await waitFor(() => expect(document.activeElement).toBe(card));
  write('A', '切換內容後仍保留這份草稿');
  const navigation = screen.getByRole('navigation', { name: '課程內容捷徑' });
  fireEvent.click(within(navigation).getByRole('link', { name: new RegExp(`^${name}`) }));
  const heading = document.getElementById(id);
  await waitFor(() => expect(document.activeElement).toBe(heading));
  expect(card.hasAttribute(COURSE_WORK_LANDING_ATTR)).toBe(false);
  fireEvent.click(within(screen.getByRole('region', { name: '本週到期' })).getByRole('link', { name: /作業 A/ }));
  await waitFor(() => expect(document.activeElement).toBe(card));
  expect(card.getAttribute(COURSE_WORK_LANDING_ATTR)).toBe('true');
  expect(answer('A').value).toBe('切換內容後仍保留這份草稿');
  expect(loadCourseWork).toHaveBeenCalledOnce();
});

it('revisits the current task without requiring another hashchange, while modified clicks keep focus', async () => {
  vi.mocked(loadCourseWork).mockResolvedValue(coursework({
    assignments: [assignment('A', { dueAt: new Date().toISOString(), allowLateSubmission: true })],
  }));
  window.history.replaceState(null, '', '/course/course#assignment-A');
  await mount();
  const card = screen.getByRole('region', { name: '作業 A' });
  await waitFor(() => expect(document.activeElement).toBe(card));
  const link = within(screen.getByRole('region', { name: '本週到期' })).getByRole('link', { name: /作業 A/ });
  const field = answer('A');
  field.focus();
  fireEvent.click(link, { ctrlKey: true });
  expect(document.activeElement).toBe(field);
  fireEvent.click(link, { metaKey: true });
  expect(document.activeElement).toBe(field);
  fireEvent.click(link);
  expect(document.activeElement).toBe(card);
  expect(window.location.hash).toBe('#assignment-A');
  expect(loadCourseWork).toHaveBeenCalledOnce();
});

it('can return to the same card after a missing task link without a background refresh stealing focus', async () => {
  window.history.replaceState(null, '', '/course/course#assignment-A');
  await mount();
  const card = screen.getByRole('region', { name: '作業 A' });
  await waitFor(() => expect(document.activeElement).toBe(card));
  await act(async () => {
    window.history.replaceState(null, '', '/course/course#assignment-gone');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  const refresh = screen.getByRole('button', { name: '更新課程' });
  refresh.focus();
  await act(async () => {
    window.history.replaceState(null, '', '/course/course#assignment-A');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  await waitFor(() => expect(document.activeElement).toBe(card));
  const field = answer('A');
  field.focus();
  fireEvent.click(refresh);
  await waitFor(() => expect(loadCourseWork).toHaveBeenCalledTimes(2));
  expect(document.activeElement).toBe(field);
});

it('uploads Supabase assignment attachments and submits their paths without requiring text', async () => {
  process.env.NEXT_PUBLIC_FILE_STORAGE_BACKEND = 'supabase';
  const privateFiles = await import('@/lib/privateFiles');
  const upload = vi.spyOn(privateFiles, 'uploadPrivateFile').mockResolvedValue({ path: 'ignored' });
  try {
    await mount();
    const region = within(screen.getByRole('region', { name: '作業 A' }));
    fireEvent.change(region.getByLabelText('作業附件'), { target: { files: [new File(['answer'], 'answer.pdf', { type: 'application/pdf' })] } });
    submit('A');
    await waitFor(() => expect(submitCourseText).toHaveBeenCalledWith('course', 'A', 'alice', '', [expect.stringMatching(/^groups\/course\/assignments\/A\/submissions\/alice\/[A-Za-z0-9_-]+\.pdf$/)]));
    expect(upload).toHaveBeenCalledWith(expect.objectContaining({ contentType: 'application/pdf', originalFilename: 'answer.pdf' }));
  } finally { delete process.env.NEXT_PUBLIC_FILE_STORAGE_BACKEND; upload.mockRestore(); }
});

it.each([429, 413])('preserves finalized attachments after upload failure %s and retries only remaining files', async (statusCode) => {
  process.env.NEXT_PUBLIC_FILE_STORAGE_BACKEND = 'supabase';
  const privateFiles = await import('@/lib/privateFiles');
  const upload = vi.spyOn(privateFiles, 'uploadPrivateFile')
    .mockResolvedValueOnce({ path: 'ignored' })
    .mockRejectedValueOnce(Object.assign(new Error('Upload or finalization failed'), { statusCode }))
    .mockResolvedValue({ path: 'ignored' });
  try {
    await mount();
    const region = within(screen.getByRole('region', { name: '作業 A' }));
    fireEvent.change(region.getByLabelText('作業附件'), { target: { files: ['one', 'two', 'three'].map(name => new File(['answer'], `${name}.pdf`, { type: 'application/pdf' })) } });
    submit('A');
    await region.findByText(statusCode === 429 ? '上傳太頻繁，請稍後再試' : '未能確認繳交結果。內容已保留；請重新整理確認紀錄，或稍後重試。');
    expect(upload).toHaveBeenCalledTimes(2);
    expect(submitCourseText).not.toHaveBeenCalled();
    submit('A');
    await waitFor(() => expect(submitCourseText).toHaveBeenCalled());
    expect(upload).toHaveBeenCalledTimes(4);
    expect(upload.mock.calls.map(([input]) => input.body instanceof File ? input.body.name : '')).toEqual(['one.pdf', 'two.pdf', 'two.pdf', 'three.pdf']);
    expect(vi.mocked(submitCourseText).mock.calls[0][4]).toHaveLength(3);
  } finally { delete process.env.NEXT_PUBLIC_FILE_STORAGE_BACKEND; upload.mockRestore(); }
});

it('rejects selection of more than six attachments', async () => {
  process.env.NEXT_PUBLIC_FILE_STORAGE_BACKEND = 'supabase';
  try {
    await mount();
    const region = within(screen.getByRole('region', { name: '作業 A' }));
    fireEvent.change(region.getByLabelText('作業附件'), { target: { files: Array.from({ length: 7 }, () => new File(['x'], 'answer.pdf')) } });
    expect(region.getByText('單次最多選取 6 個附件')).toBeTruthy();
    expect((region.getByRole('button', { name: '繳交作業' }) as HTMLButtonElement).disabled).toBe(true);
  } finally { delete process.env.NEXT_PUBLIC_FILE_STORAGE_BACKEND; }
});

it('labels generated files by their submission order and keeps the filename of a named attachment', async () => {
  vi.mocked(loadCourseWork).mockResolvedValue(coursework({ assignments: [
    assignment('A', { submittedAt: '2026-11-23T07:24:00Z', attachments: [
      'groups/course/assignments/A/submissions/alice/report.pdf',
      'groups/course/assignments/A/submissions/alice/1795488100000-1-0123456789abcdef0123456789abcdef.docx',
    ] }),
  ] }));
  await mount();
  const receipt = within(screen.getByRole('region', { name: '作業 A' }));
  expect(receipt.getByRole('button', { name: '下載 report.pdf' })).toBeTruthy();
  expect(receipt.getByRole('button', { name: '下載 附件 2.docx' })).toBeTruthy();
});

it('keeps the notification campus and assignment through school sign-in', async () => {
  auth.user = null;
  window.history.replaceState(null, '', '/course/course?campus=ntu&schoolId=ntu&unrelated=old#assignment-A');
  await mount();
  const link = screen.getByRole('link', { name: '登入帳號' });
  const href = link.getAttribute('href')!;
  const login = new URL(href, window.location.origin);
  expect(login.searchParams.get('campus')).toBe('ntu');
  expect(login.searchParams.get('returnUrl')).toBe('/course/course?schoolId=ntu&campus=ntu#assignment-A');
  const assign = vi.fn();
  vi.stubGlobal('location', { ...window.location, search: window.location.search, hash: window.location.hash, assign });
  try {
    fireEvent.click(link);
    expect(assign).toHaveBeenCalledWith(href);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('loads in the final course shape and then shows one shared header with its view, source and actions', async () => {
  const pending = deferred<CourseWork>();
  vi.mocked(loadCourseWork).mockReturnValueOnce(pending.promise);
  await mount();
  expect(screen.getAllByRole('status').some((node) => node.textContent === '正在讀取課程…')).toBe(true);
  expect(screen.queryByRole('region', { name: '作業 A' })).toBeNull();
  // No interim page title: the skeleton already has the header's shape, so nothing jumps.
  expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
  await act(async () => { pending.resolve(coursework()); });
  const heading = screen.getByRole('heading', { level: 1, name: '資料結構' });
  const header = heading.closest('header')!;
  expect(within(header).getByText('學生檢視')).toBeTruthy();
  expect(within(header).getByText('TronClass 帳號課程')).toBeTruthy();
  // The course description is not shown as an intro under the title.
  expect(within(header).queryByText('僅限修課者')).toBeNull();
  expect(within(header).getByRole('link', { name: '簽到與出席紀錄' })).toBeTruthy();
  expect(within(header).getByRole('button', { name: '更新課程' })).toBeTruthy();
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
});

it('reads deadlines from one shared minute clock instead of a timer per assignment', async () => {
  const intervals = vi.spyOn(globalThis, 'setInterval');
  vi.mocked(loadCourseWork).mockResolvedValue(coursework({
    assignments: Array.from({ length: 12 }, (_, index) =>
      assignment(`work-${index}`, { dueAt: '2099-01-01T00:00:00.000Z' })),
  }));
  try {
    await mount();
    expect(screen.getAllByRole('button', { name: '繳交作業' })).toHaveLength(12);
    expect(intervals).not.toHaveBeenCalled();
  } finally {
    intervals.mockRestore();
  }
});

it('closes a past-due assignment that does not accept late work', async () => {
  vi.mocked(loadCourseWork).mockResolvedValue(coursework({
    assignments: [
      assignment('late', { dueAt: '2020-01-01T00:00:00.000Z' }),
      assignment('open', { dueAt: '2099-01-01T00:00:00.000Z' }),
    ],
  }));
  await mount();
  expect(within(screen.getByRole('region', { name: '作業 late' })).getByText('作業已截止。如需補交，請聯絡授課教師。')).toBeTruthy();
  expect(within(screen.getByRole('region', { name: '作業 open' })).getByRole('button', { name: '繳交作業' })).toBeTruthy();
});

it('keeps text drafts while filtering, then reveals linked work and a confirmed receipt', async () => {
  vi.mocked(loadCourseWork).mockResolvedValue(coursework({
    assignments: [
      assignment('A'),
      assignment('B', { type: 'exam', closed: true }),
      assignment('C', { submittedAt: '2026-12-09T12:00:00Z' }),
    ],
  }));
  await mount();
  const filters = within(screen.getByRole('group', { name: '篩選作業與評量' }));
  write('A', '草稿還在');
  fireEvent.click(filters.getByRole('button', { name: '測驗' }));
  expect(screen.queryByRole('region', { name: '作業 A' })).toBeNull();
  expect(screen.getByText('測驗已結束。')).toBeTruthy();
  act(() => {
    window.history.replaceState({}, '', '/course/course#assignment-A');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('region', { name: '作業 A' })));
  expect(answer('A').value).toBe('草稿還在');
  fireEvent.click(filters.getByRole('button', { name: '待完成' }));
  expect(screen.queryByRole('region', { name: '作業 B' })).toBeNull();
  expect(screen.queryByRole('region', { name: '作業 C' })).toBeNull();
  submit('A');
  await screen.findByText('草稿還在');
  expect(filters.getByRole('button', { name: '已繳交' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('region', { name: '作業 C' })).toBeTruthy();
});

it('lists selected file sizes and uploads only attachments remaining after removal', async () => {
  vi.stubEnv('NEXT_PUBLIC_FILE_STORAGE_BACKEND', 'supabase');
  const upload = vi.spyOn(privateFileService, 'uploadPrivateFile').mockResolvedValue({ path: 'test' });
  try {
    await mount();
    const region = within(screen.getByRole('region', { name: '作業 A' }));
    const files = ['draft.pdf', 'final.pdf'].map((name) =>
      new File(['data'], name, { type: 'application/pdf' }),
    );
    fireEvent.change(region.getByLabelText('作業附件'), { target: { files } });
    expect(region.getAllByText('1 KB')).toHaveLength(2);
    fireEvent.click(region.getByRole('button', { name: '移除附件 draft.pdf' }));
    expect(region.queryByText('draft.pdf')).toBeNull();
    submit('A');
    await waitFor(() => expect(submitCourseText).toHaveBeenCalledOnce());
    expect(upload).toHaveBeenCalledOnce();
    expect(upload.mock.calls[0][0].originalFilename).toBe('final.pdf');
  } finally {
    upload.mockRestore();
    vi.unstubAllEnvs();
  }
});

it('opens the discussion for this exact course and selected campus', async () => {
  window.history.replaceState(null, '', '/course/course?schoolId=pu&campus=pu');
  await mount();
  const href = (await screen.findByRole('link', { name: '課程討論' })).getAttribute('href');
  expect(href).toBeTruthy();
  const link = new URL(href!, 'https://nuni.test');
  expect(link.pathname).toBe('/course/course/discussion');
  expect(link.searchParams.get('schoolId')).toBe('pu');
});

it('uses the authorized course school for discussion when a course was opened from all campuses', async () => {
  window.history.replaceState(null, '', '/course/course?campus=all');
  vi.mocked(loadCourseWork).mockResolvedValue(coursework({ schoolId: 'course-school' }));
  await mount();
  const href = (await screen.findByRole('link', { name: '課程討論' })).getAttribute('href')!;
  expect(new URL(href, 'https://nuni.test').searchParams.get('campus')).toBe('course-school');
});

it('opens the notebook in the verified course school from the actual group course', async () => {
  vi.mocked(loadCourseWork).mockResolvedValue(coursework({schoolId:'school-a'}));
  await mount();
  expect((await screen.findByRole('link',{name:'課程筆記'})).getAttribute('href')).toBe('/course/course/notes?schoolId=school-a&campus=school-a');
});
