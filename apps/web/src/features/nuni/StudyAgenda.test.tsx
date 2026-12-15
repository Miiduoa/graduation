import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { NuniWorkspace } from '@campus/shared/src/nuni';
import type { NuniStudyAgenda, NuniStudyTask } from '@campus/shared/src/nuniStudyAgenda';
import { StudyAgenda } from './StudyAgenda';
import type { StudyAgendaFilter } from './studyNavigation';

const state = vi.hoisted(() => ({
  push: vi.fn(),
  selectedSchool: null as { id: string; code: string } | null,
  load: vi.fn(),
  importsReady: true,
  refresh: vi.fn(),
  request: vi.fn(),
}));
vi.mock('@/lib/usePersonalImports', () => ({
  usePersonalImportScope: () => ({ scope: { owner: 'test', schoolId: 's' }, loading: false }),
  usePersonalImports: () => ({
    ready: state.importsReady,
    records: [
      {
        id: 'e',
        kind: 'events',
        schoolId: 's',
        academicYear: '115',
        semester: '1',
        title: '本機活動',
        date: '2026-10-26',
        startTime: '18:00',
        endTime: '20:00',
      },
      {
        id: 't',
        kind: 'timetable',
        schoolId: 's',
        academicYear: '115',
        semester: '1',
        title: '本機課堂',
        dayOfWeek: 1,
        startTime: '18:00',
        endTime: '20:00',
      },
    ],
  }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: state.push }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => state.selectedSchool
    ? { selectedSchool: state.selectedSchool, loading: false, catalogStatus: 'ready' }
    : null,
}));
vi.mock('@campus/shared/src/nuniStudyAgenda', async () => ({
  ...(await vi.importActual<typeof import('@campus/shared/src/nuniStudyAgenda')>(
    '@campus/shared/src/nuniStudyAgenda',
  )),
  loadNuniStudyAgenda: state.load,
}));
vi.mock('./Session', () => ({
  browserRequest: state.request,
  useNuniSession: () => ({
    session: {
      context: 'session-a',
      platformAccountId: 'pa_11111111-1111-4111-8111-111111111111',
    },
    refresh: state.refresh,
    pendingLogout: false,
  }),
}));
vi.mock('@/lib/useMaterialClientState', () => ({
  useClientNow: () => Date.parse('2026-10-25T12:00:00+08:00'),
}));

const memberships: NuniWorkspace[] = [
  {
    id: 'cw_11111111-1111-4111-8111-111111111111',
    title: '資料庫系統',
    state: 'active',
    memberRole: 'student',
  },
];

function task(index: number, extra: Partial<NuniStudyTask> = {}): NuniStudyTask {
  return {
    id: `cwa_00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    kind: 'assignment',
    courseId: memberships[0].id,
    courseTitle: memberships[0].title,
    title: `學習任務 ${index}`,
    dueAt: '2026-10-26T19:00:00+08:00',
    state: 'open',
    submittedAt: null,
    feedback: null,
    reviewedAt: null,
    ...extra,
  };
}

function agenda(tasks: NuniStudyTask[], extra: Partial<NuniStudyAgenda> = {}): NuniStudyAgenda {
  return {
    tasks,
    workspaces: memberships,
    studiedCourseCount: 1,
    failedCourseIds: [],
    limitedCourseIds: [],
    ...extra,
  };
}

function Harness({
  workspaces = memberships,
  context = '',
}: {
  workspaces?: NuniWorkspace[];
  context?: string;
}) {
  const [filter, setFilter] = useState<StudyAgendaFilter>('pending');
  return (
    <StudyAgenda workspaces={workspaces} filter={filter} onFilter={setFilter} context={context} />
  );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  state.push.mockReset();
  state.selectedSchool = null;
  window.history.replaceState({}, '', '/classroom');
  state.load.mockReset().mockResolvedValue(agenda([]));
  state.refresh.mockReset();
  state.request.mockReset();
});

it('starts with pending work and separates latest feedback, submitted receipts and closed work', async () => {
  state.load.mockResolvedValue(
    agenda([
      task(1, { title: '仍可補交', dueAt: '2026-10-20T19:00:00+08:00' }),
      task(2, { title: '已停止的任務', state: 'closed' }),
      task(3, {
        title: '已有本次回饋',
        submittedAt: '2026-10-24T10:00:00+08:00',
        reviewedAt: '2026-10-25T10:00:00+08:00',
        feedback: '這次資料來源完整。',
      }),
      task(4, {
        title: '回饋後已重交',
        submittedAt: '2026-10-25T11:00:00+08:00',
        reviewedAt: '2026-10-24T09:00:00+08:00',
        feedback: '這是上一稿的回饋。',
      }),
    ]),
  );
  render(<Harness />);
  await screen.findByRole('link', { name: /，仍可補交$/ });
  expect(screen.queryByRole('link', { name: /，已停止的任務$/ })).toBeNull();
  expect(screen.queryByRole('link', { name: /，已有本次回饋$/ })).toBeNull();
  const metrics = within(screen.getByRole('group', { name: '篩選課業待辦' }));
  fireEvent.click(metrics.getByRole('button', { name: /老師回饋/ }));
  expect(screen.getByRole('link', { name: /，已有本次回饋$/ })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /仍可補交/ })).toBeNull();
  expect(screen.queryByRole('region', { name: '建議先處理' })).toBeNull();
  expect(screen.queryByRole('button', { name: '匯出未繳期限 ICS' })).toBeNull();
  expect(screen.queryByRole('link', { name: /，回饋後已重交$/ })).toBeNull();
  expect(screen.getByText('這次資料來源完整。')).toBeTruthy();
  const filters = within(screen.getByRole('group', { name: '篩選課業待辦' }));
  fireEvent.click(filters.getByRole('button', { name: /已繳交／作答/ }));
  expect(screen.getByRole('link', { name: /，回饋後已重交$/ })).toBeTruthy();
  expect(screen.queryByText('這是上一稿的回饋。')).toBeNull();
  fireEvent.click(filters.getByRole('button', { name: /已停止收件/ }));
  expect(screen.getByRole('link', { name: /，已停止的任務$/ })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /，已有本次回饋$/ })).toBeNull();
});

it('does not claim all work is finished after a partially failed empty load and offers retry', async () => {
  state.load.mockResolvedValue(agenda([], { failedCourseIds: [memberships[0].id] }));
  render(<Harness />);
  await screen.findByText(/有 1 門課未能完整讀取/);
  expect(screen.getByRole('heading', { name: '已載入的項目中沒有符合的待辦' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '目前沒有待完成的項目' })).toBeNull();
  const summary = screen.getByRole('group', { name: '篩選課業待辦' });
  expect(within(summary).getByRole('button', { name: /待完成/ }).textContent).toContain('0+');
  state.load.mockResolvedValueOnce(agenda([task(1)]));
  fireEvent.click(screen.getByRole('button', { name: '重試' }));
  await screen.findByRole('link', { name: /，學習任務 1$/ });
  expect(state.load).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(/有 1 門課未能完整讀取/)).toBeNull();
});

it('labels source caps as incomplete counts instead of a complete todo total', async () => {
  state.load.mockResolvedValue(agenda([task(1)], { limitedCourseIds: [memberships[0].id] }));
  render(<Harness />);
  await screen.findByRole('link', { name: /，學習任務 1$/ });
  expect(screen.getByText(/有 1 門課達到目前的顯示上限/)).toBeTruthy();
  expect(screen.getByText('顯示 1 / 1 項（已載入）')).toBeTruthy();
  const summary = screen.getByRole('group', { name: '篩選課業待辦' });
  expect(within(summary).getByRole('button', { name: /待完成/ }).textContent).toContain('1+');
});

it('makes the whole task one keyboard link to its panel and anchor, preserving campus and directory context', async () => {
  const assignment = task(1);
  const quiz = task(2, { id: 'cwq_00000000-0000-4000-8000-000000000002', kind: 'quiz' });
  state.load.mockResolvedValue(agenda([assignment, quiz]));
  const context = new URLSearchParams({
    campus: 'tw-pu',
    q: '資料庫',
    courses: 'studying',
    task: 'pending',
    view: 'materials',
    unexpected: 'do-not-copy',
  }).toString();
  render(<Harness context={context} />);
  await screen.findByRole('link', { name: new RegExp(`，${assignment.title}$`) });
  for (const item of [assignment, quiz]) {
    const title = screen.getByRole('link', { name: new RegExp(`，${item.title}$`) });
    const row = title.closest('li')!;
    const action = item.kind === 'assignment' ? '前往繳交' : '前往作答';
    // The visible action, course and status share the same native click and
    // keyboard target; a CSS overlay is not required to connect the row.
    expect(within(row).getAllByRole('link')).toEqual([title]);
    expect(within(row).getByText(action).closest('a')).toBe(title);
    expect(within(title).getByText(item.courseTitle)).toBeTruthy();
    const description = document.getElementById(title.getAttribute('aria-describedby')!);
    expect(description?.textContent).toContain(item.kind === 'assignment' ? '待繳交' : '待作答');
    title.focus();
    expect(document.activeElement).toBe(title);
    const destination = new URL(title.getAttribute('href')!, window.location.origin);
    expect(destination.pathname).toBe(`/classroom/course/${memberships[0].id}`);
    expect(Object.fromEntries(destination.searchParams)).toMatchObject({
      campus: 'tw-pu',
      q: '資料庫',
      courses: 'studying',
      task: 'pending',
      view: item.kind === 'assignment' ? 'assignments' : 'quizzes',
    });
    expect(destination.hash).toBe(`#${item.kind}-${item.id}`);
    expect(destination.searchParams.has('unexpected')).toBe(false);
  }
});

it('shows six tasks initially, expands the remaining work, and can collapse without refetching', async () => {
  state.load.mockResolvedValue(agenda(Array.from({ length: 8 }, (_, index) => task(index + 1))));
  render(<Harness />);
  await screen.findByText('顯示 6 / 8 項');
  expect(screen.getAllByRole('listitem')).toHaveLength(6);
  expect(screen.getAllByRole('link')).toHaveLength(6);
  fireEvent.click(screen.getByRole('button', { name: '再顯示 2 項' }));
  expect(screen.getAllByRole('listitem')).toHaveLength(8);
  expect(screen.getByText('顯示 8 / 8 項')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '收合清單' }));
  expect(screen.getAllByRole('listitem')).toHaveLength(6);
  expect(state.load).toHaveBeenCalledTimes(1);
});

it('restores the task course from the URL and preserves that scope when opening a task', async () => {
  const workspaces: NuniWorkspace[] = [
    ...memberships,
    { ...memberships[0], id: 'cw_22222222-2222-4222-8222-222222222222', title: '網路通訊' },
  ];
  const first = task(1);
  const second = task(2, { courseId: workspaces[1].id, courseTitle: workspaces[1].title });
  window.history.replaceState({}, '', `/classroom?taskCourse=${workspaces[1].id}`);
  state.load.mockResolvedValue(agenda([first, second], { workspaces, studiedCourseCount: 2 }));
  const view = render(<Harness workspaces={workspaces} context="campus=tw-pu" />);
  await screen.findByRole('link', { name: new RegExp(`，${second.title}$`) });
  expect(screen.queryByRole('link', { name: new RegExp(`，${first.title}$`) })).toBeNull();
  expect((screen.getByRole('combobox', { name: '待辦課程' }) as HTMLSelectElement).value).toBe(
    workspaces[1].id,
  );
  fireEvent.change(screen.getByRole('combobox', { name: '待辦課程' }), {
    target: { value: 'all' },
  });
  expect(screen.getByRole('link', { name: new RegExp(`，${first.title}$`) })).toBeTruthy();
  expect(new URLSearchParams(window.location.search).has('taskCourse')).toBe(false);
  fireEvent.change(screen.getByRole('combobox', { name: '待辦課程' }), {
    target: { value: workspaces[0].id },
  });
  const destination = new URL(
    screen.getByRole('link', { name: new RegExp(`，${first.title}$`) }).getAttribute('href')!,
    window.location.origin,
  );
  expect(destination.searchParams.get('taskCourse')).toBe(workspaces[0].id);
  expect(destination.searchParams.get('campus')).toBe('tw-pu');
  act(() => {
    window.history.replaceState({}, '', `/classroom?taskCourse=${workspaces[1].id}`);
    view.rerender(<Harness workspaces={workspaces} context="campus=tw-pu" />);
  });
  expect(screen.getByRole('link', { name: new RegExp(`，${second.title}$`) })).toBeTruthy();
  expect(screen.queryByRole('link', { name: new RegExp(`，${first.title}$`) })).toBeNull();
  expect(state.load).toHaveBeenCalledTimes(1);
});

it('opens the right course for same-title work and keeps the selected course when clearing an empty status', async () => {
  const workspaces: NuniWorkspace[] = [
    ...memberships,
    { ...memberships[0], id: 'cw_22222222-2222-4222-8222-222222222222', title: '網路通訊' },
  ];
  const first = task(1, { title: '期中報告' });
  const second = task(2, {
    title: first.title,
    courseId: workspaces[1].id,
    courseTitle: workspaces[1].title,
  });
  state.load.mockResolvedValue(agenda([first, second], { workspaces, studiedCourseCount: 2 }));
  render(<Harness workspaces={workspaces} />);
  for (const item of [first, second]) {
    const link = await screen.findByRole('link', {
      name: `前往繳交，${item.courseTitle}，作業，期中報告`,
    });
    expect(link.getAttribute('href')).toContain(
      `/classroom/course/${item.courseId}?view=assignments#assignment-${item.id}`,
    );
  }
  const picker = screen.getByRole('combobox', { name: '待辦課程' }) as HTMLSelectElement;
  fireEvent.change(picker, { target: { value: second.courseId } });
  fireEvent.click(screen.getByRole('button', { name: /老師回饋/ }));
  expect(screen.queryAllByRole('link')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: '查看這門課的全部項目' }));
  expect(picker.value).toBe(second.courseId);
  expect(screen.getAllByRole('link')).toHaveLength(1);
  expect(
    screen.getByRole('link', { name: /網路通訊，作業，期中報告/ }).getAttribute('href'),
  ).toContain(second.id);
  expect(state.load).toHaveBeenCalledTimes(1);
});

it('cancels obsolete membership reads and never lets their late responses replace current work', async () => {
  const oldRead = deferred<NuniStudyAgenda>();
  const currentRead = deferred<NuniStudyAgenda>();
  state.load
    .mockImplementationOnce(() => oldRead.promise)
    .mockImplementationOnce(() => currentRead.promise);
  const nextMemberships: NuniWorkspace[] = [
    {
      id: 'cw_22222222-2222-4222-8222-222222222222',
      title: '新的課程',
      state: 'active',
      memberRole: 'student',
    },
  ];
  const view = render(<Harness />);
  const oldFence = state.load.mock.calls[0][2] as { cancelled(): boolean };
  view.rerender(<Harness workspaces={nextMemberships} />);
  expect(oldFence.cancelled()).toBe(true);
  await act(async () => {
    currentRead.resolve(
      agenda([task(2, { courseId: nextMemberships[0].id, title: '目前課程的作業' })], {
        workspaces: nextMemberships,
      }),
    );
  });
  await screen.findByRole('link', { name: /，目前課程的作業$/ });
  await act(async () => {
    oldRead.resolve(agenda([task(1, { title: '過期回應的作業' })]));
  });
  expect(screen.queryByRole('link', { name: /，過期回應的作業$/ })).toBeNull();
  expect(screen.getByRole('link', { name: /，目前課程的作業$/ })).toBeTruthy();
  const currentFence = state.load.mock.calls[1][2] as { cancelled(): boolean };
  view.unmount();
  await waitFor(() => expect(currentFence.cancelled()).toBe(true));
});

it('does not attribute another course loading failure to the selected healthy course', async () => {
  const workspaces: NuniWorkspace[] = [
    ...memberships,
    { ...memberships[0], id: 'cw_22222222-2222-4222-8222-222222222222', title: '網路通訊' },
  ];
  state.load.mockResolvedValue(
    agenda([task(21, { courseId: workspaces[1].id, courseTitle: workspaces[1].title })], {
      workspaces,
      studiedCourseCount: 2,
      failedCourseIds: [workspaces[0].id],
    }),
  );
  render(<Harness workspaces={workspaces} />);
  await screen.findByText(/有 1 門課未能完整讀取/);
  fireEvent.change(screen.getByRole('combobox', { name: '待辦課程' }), {
    target: { value: workspaces[1].id },
  });
  expect(screen.queryByText(/有 1 門課未能完整讀取/)).toBeNull();
  const summary = within(screen.getByRole('group', { name: '篩選課業待辦' }));
  expect(summary.getByRole('button', { name: /待完成/ }).textContent).toContain('1');
  expect(summary.getByRole('button', { name: /待完成/ }).textContent).not.toContain('+');
});

it('shows an explainable cross-course focus queue with direct task actions', async () => {
  const overdue = task(31, { title: '仍可處理的逾時作業', dueAt: '2026-10-20T10:00:00+08:00' });
  const quiz = task(32, {
    kind: 'quiz',
    title: '今天的小考',
    id: 'cwq_00000000-0000-4000-8000-000000000032',
    dueAt: '2026-10-25T20:00:00+08:00',
  });
  const completed = task(33, {
    title: '已經繳交過的作業',
    submittedAt: '2026-10-24T12:00:00+08:00',
  });
  state.load.mockResolvedValue(agenda([quiz, completed, overdue]));
  render(<Harness context="campus=tw-pu" />);
  const focus = await screen.findByRole('region', { name: '建議先處理' });
  const links = within(focus).getAllByRole('link');
  expect(links).toHaveLength(2);
  expect(links[0].getAttribute('aria-label')).toContain(overdue.title);
  expect(links[1].getAttribute('aria-label')).toContain(quiz.title);
  expect(links[0].getAttribute('href')).toContain(`#assignment-${overdue.id}`);
  expect(links[1].getAttribute('href')).toContain(`#quiz-${quiz.id}`);
  expect(focus.textContent).toContain('已過建議時間');
  expect(focus.textContent).not.toContain(completed.title);
});

it('marks a partially loaded recommendation as incomplete rather than a full student plan', async () => {
  state.load.mockResolvedValue(agenda([task(90)], { failedCourseIds: [memberships[0].id] }));
  render(<Harness />);
  const focus = await screen.findByRole('region', { name: '建議先處理' });
  expect(focus.textContent).toContain('依已載入項目排序');
});

it('exports loaded tasks beyond the visible list and clears export choices after refreshing', async () => {
  state.load.mockResolvedValue(agenda(Array.from({ length: 9 }, (_, index) => task(index + 1))));
  render(<Harness />);
  fireEvent.click(await screen.findByRole('button', { name: '匯出未繳期限 ICS' }));
  expect(screen.getAllByRole('checkbox')).toHaveLength(9);
  fireEvent.click(screen.getAllByRole('checkbox')[8]);
  fireEvent.click(screen.getByRole('button', { name: '預覽已選 1 項' }));
  expect(screen.getByLabelText('期限匯出預覽').textContent).toContain('學習任務 9');
  fireEvent.click(screen.getByRole('button', { name: '更新待辦資料' }));
  await waitFor(() => expect(state.load).toHaveBeenCalledTimes(2));
  fireEvent.click(await screen.findByRole('button', { name: '匯出未繳期限 ICS' }));
  expect(screen.getByRole('button', { name: '預覽已選 0 項' }).hasAttribute('disabled')).toBe(true);
  expect(screen.queryByRole('button', { name: '下載 ICS' })).toBeNull();
});

it('exports only matching pending dates after switching from all work to the coming week', async () => {
  state.load.mockResolvedValue(
    agenda([
      task(1, { title: '這週交' }),
      task(2, { title: '月底以後交', dueAt: '2026-11-25T08:00:00+08:00' }),
    ]),
  );
  render(<Harness />);
  fireEvent.click(await screen.findByRole('button', { name: '匯出未繳期限 ICS' }));
  expect(screen.getAllByRole('checkbox')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: /未來七天/ }));
  expect(screen.queryByRole('checkbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '匯出未繳期限 ICS' }));
  expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  expect(screen.getByRole('checkbox', { name: /這週交/ })).toBeTruthy();
});

it('connects authorized local records to the deadline preview', async () => {
  state.load.mockResolvedValue(agenda([task(1)]));
  render(<Harness />);
  await screen.findByText('學習任務 1');
  fireEvent.click(screen.getByRole('button', { name: '匯出未繳期限 ICS' }));
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: /預覽/ }));
  expect(screen.getByText(/與個人事件衝突：本機活動/)).toBeTruthy();
  expect(screen.getByText(/與課表衝突：本機課堂/)).toBeTruthy();
  expect(screen.getByText(/課表未知/)).toBeTruthy();
});

it('keeps records unknown when the local scope has not finished loading', async () => {
  state.importsReady = false;
  state.load.mockResolvedValue(agenda([task(1)]));
  try {
    render(<Harness />);
    await screen.findByText('學習任務 1');
    fireEvent.click(screen.getByRole('button', { name: '匯出未繳期限 ICS' }));
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /預覽/ }));
    expect(screen.getByText(/課表未知/)).toBeTruthy();
    expect(screen.queryByText(/與個人事件衝突/)).toBeNull();
  } finally {
    state.importsReady = true;
  }
});

it.each([['pu', 'PU'], ['nthu', 'NTHU']])(
  'hands only pending assignments to the assistant within the resolved %s campus',
  async (schoolId, schoolCode) => {
    const title = '報告 A&B #2？';
    state.selectedSchool = { id: schoolId, code: schoolCode };
    window.history.replaceState({}, '', `/classroom?campus=${schoolId}&schoolId=stale&school=OLD&q=old&task=all&taskProfile=merchant`);
    state.load.mockResolvedValue(agenda([task(1, { title }), task(2, { kind: 'quiz' }), task(3)]));
    render(<Harness />);
    const prepare = await screen.findByRole('button', { name: `安排準備時間，${title}` });
    expect(state.push).not.toHaveBeenCalled();
    fireEvent.click(prepare);
    expect(state.push).toHaveBeenCalledOnce();
    const destination = new URL(state.push.mock.calls[0][0], window.location.origin);
    expect(destination.pathname).toBe('/ai-assistant');
    expect([...destination.searchParams]).toEqual([
      ['q', `幫我安排時間準備「${title}」`],
      ['schoolId', schoolId], ['campus', schoolId], ['school', schoolCode],
    ]);
    expect(destination.hash).toBe('');
    expect(screen.queryByRole('button', { name: '安排準備時間，學習任務 2' })).toBeNull();
    expect(screen.getByRole('button', { name: '安排準備時間，學習任務 3' })).toBeTruthy();
  },
);
