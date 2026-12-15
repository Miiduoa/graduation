import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { NuniAssignment, NuniQuiz, NuniWorkspace } from '@campus/shared/src/nuni';
import { UnifiedWorkspaceList } from './UnifiedWorkspaceList';
import { WorkspaceList } from './WorkspaceList';

const boundary = vi.hoisted(() => ({
  request: vi.fn(),
  refresh: vi.fn(async () => {}),
  push: vi.fn(),
  session: {
    context: 'session-a',
    platformAccountId: 'pa_55555555-5555-4555-8555-555555555555',
  },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: boundary.push }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('./Session', () => ({
  browserRequest: boundary.request,
  browserUpload: vi.fn(),
  useOptionalNuniSession: () => ({
    session: boundary.session,
    refresh: boundary.refresh,
    pendingLogout: false,
    loading: false,
    error: '',
  }),
  useNuniSession: () => ({
    session: boundary.session,
    refresh: boundary.refresh,
    pendingLogout: false,
    loading: false,
    error: '',
  }),
}));
vi.mock('@/lib/usePersonalImports', () => ({
  usePersonalImportScope: () => ({
    scope: { owner: `platform:${boundary.session.platformAccountId}`, schoolId: 'personal' },
    loading: false,
    canPrepareSchoolDraft: false,
  }),
  usePersonalImports: () => ({ ready: true, records: [] }),
}));
vi.mock('@/lib/useTronClassCoursework', () => ({
  useTronClassCoursework: () => ({
    view: { phase: 'disabled', snapshot: null, message: '', reconnect: false },
    load: vi.fn(async () => {}),
  }),
}));
vi.mock('@/lib/useMaterialClientState', async () => ({
  ...(await vi.importActual<typeof import('@/lib/useMaterialClientState')>(
    '@/lib/useMaterialClientState',
  )),
  useClientNow: () => Date.parse('2026-12-14T08:00:00+08:00'),
}));

// Keep WorkspaceList, StudyAgenda, useClasses and the agenda loader real.
// Only the transport and account/device boundaries are replaced below.
const memberships: NuniWorkspace[] = [
  {
    id: 'cw_11111111-1111-4111-8111-111111111111',
    title: '資料庫系統',
    state: 'active',
    memberRole: 'student',
  },
  {
    id: 'cw_22222222-2222-4222-8222-222222222222',
    title: '軟體工程',
    state: 'active',
    memberRole: 'student',
  },
  {
    id: 'cw_33333333-3333-4333-8333-333333333333',
    title: '專題教學',
    state: 'active',
    memberRole: 'owner-teacher',
  },
  {
    id: 'cw_44444444-4444-4444-8444-444444444444',
    title: '已封存的課程',
    state: 'archived',
    memberRole: 'student',
  },
];

function assignment(index: number): NuniAssignment {
  return {
    id: `cwa_00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    workspaceId: memberships[index].id,
    title: `${memberships[index].title}練習`,
    instructions: '完成課堂練習後繳交。',
    state: 'open',
    createdAt: '2026-12-12T00:00:00.000Z',
    closedAt: null,
    dueAt: '2026-12-15T04:00:00.000Z',
    unitId: null,
    unitTitle: null,
    submissionCount: 0,
    mySubmission: null,
  };
}

function quiz(index: number): NuniQuiz {
  return {
    id: `cwq_00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    workspaceId: memberships[index].id,
    title: `${memberships[index].title}測驗`,
    prompt: '請回答本週課程問題。',
    state: 'open',
    createdAt: '2026-12-12T00:00:00.000Z',
    closedAt: null,
    dueAt: '2026-12-16T04:00:00.000Z',
    unitId: null,
    unitTitle: null,
    responseCount: 0,
    myResponse: null,
  };
}

function responseFor(path: string) {
  if (path === 'class-workspaces') return { workspaces: memberships };
  for (const index of [0, 1]) {
    const course = `class-workspaces/${memberships[index].id}`;
    if (path === `${course}/assignments`) return { assignments: [assignment(index)] };
    if (path === `${course}/quizzes`) return { quizzes: [quiz(index)] };
  }
  throw new Error(`Unexpected coursework read: ${path}`);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function readPaths() {
  return boundary.request.mock.calls.map(([path]) => path as string);
}

const expectedAgendaPaths = memberships.slice(0, 2).flatMap((course) => [
  `class-workspaces/${course.id}/assignments`,
  `class-workspaces/${course.id}/quizzes`,
]);

function workspaceTab(label: '課程' | '待辦') {
  return within(screen.getByRole('navigation', { name: '課務工作區' })).getByRole('button', {
    name: new RegExp(`^${label}$`),
  });
}

async function expectLoadedAgenda() {
  await screen.findByRole('link', { name: /，資料庫系統練習$/ });
  await screen.findByRole('link', { name: /，軟體工程測驗$/ });
  await waitFor(() => {
    expect(screen.getByRole('region', { name: '課業待辦' }).getAttribute('aria-busy')).toBe('false');
  });
}

function expectVisibleStatus(message: string) {
  const status = screen.getByText(message);
  expect(screen.getAllByRole('status')).toContain(status);
}

beforeEach(() => {
  window.history.replaceState({}, '', '/classroom?campus=tw-pu');
  boundary.session = {
    context: 'session-a',
    platformAccountId: 'pa_55555555-5555-4555-8555-555555555555',
  };
  boundary.push.mockReset();
  boundary.refresh.mockClear();
  boundary.request.mockReset().mockImplementation(async (path: string) => responseFor(path));
});

it('reads only memberships on the initial course view, without hidden assignment or quiz requests', async () => {
  render(<WorkspaceList />);
  await screen.findByRole('link', { name: /資料庫系統，nuni 課程/ });
  await screen.findByRole('link', { name: /軟體工程，nuni 課程/ });
  expect(readPaths()).toEqual(['class-workspaces']);
  expect(screen.queryByRole('region', { name: '課業待辦', hidden: true })).toBeNull();
  expect(boundary.request.mock.calls.every(([, context]) => context === 'session-a')).toBe(true);
});

it('reads each active student course assignment and quiz endpoint once when tasks are first opened', async () => {
  render(<WorkspaceList />);
  await screen.findByRole('link', { name: /資料庫系統，nuni 課程/ });
  expect(readPaths()).toEqual(['class-workspaces']);
  fireEvent.click(workspaceTab('待辦'));
  await expectLoadedAgenda();
  expect(readPaths().toSorted()).toEqual(['class-workspaces', ...expectedAgendaPaths].toSorted());
  expect(boundary.request.mock.calls.every(([, context]) => context === 'session-a')).toBe(true);
  expect(new URLSearchParams(window.location.search).get('campus')).toBe('tw-pu');
});

it('keeps loaded task data and both filters across a course/task round trip without refetching', async () => {
  window.history.replaceState({}, '', '/classroom?campus=tw-pu&courses=studying&q=資料庫');
  render(<WorkspaceList />);
  await screen.findByRole('link', { name: /資料庫系統，nuni 課程/ });
  fireEvent.click(workspaceTab('待辦'));
  await expectLoadedAgenda();
  const agenda = screen.getByRole('region', { name: '課業待辦' });
  const filters = within(screen.getByRole('group', { name: '篩選課業待辦' }));
  fireEvent.click(filters.getByRole('button', { name: /未來七天/ }));
  fireEvent.change(screen.getByRole('combobox', { name: '待辦課程' }), {
    target: { value: memberships[1].id },
  });
  expect(screen.queryByRole('link', { name: /，資料庫系統練習$/ })).toBeNull();
  expect(screen.getByRole('link', { name: /，軟體工程練習$/ })).toBeTruthy();
  const completedReads = readPaths();

  fireEvent.click(workspaceTab('課程'));
  expect(screen.queryByRole('region', { name: '課業待辦' })).toBeNull();
  expect(screen.getByRole('searchbox', { name: '搜尋課程名稱' }).getAttribute('value')).toBe('資料庫');
  fireEvent.click(workspaceTab('待辦'));

  expect(screen.getByRole('region', { name: '課業待辦' })).toBe(agenda);
  expect((screen.getByRole('combobox', { name: '待辦課程' }) as HTMLSelectElement).value).toBe(memberships[1].id);
  expect(filters.getByRole('button', { name: /未來七天/ }).getAttribute('aria-pressed')).toBe('true');
  const task = screen.getByRole('link', { name: /，軟體工程練習$/ });
  const destination = new URL(task.getAttribute('href')!, window.location.origin);
  expect(Object.fromEntries(destination.searchParams)).toMatchObject({
    campus: 'tw-pu',
    courses: 'studying',
    q: '資料庫',
    workspace: 'tasks',
    task: 'soon',
    taskCourse: memberships[1].id,
    view: 'assignments',
  });
  await act(async () => {});
  expect(readPaths()).toEqual(completedReads);
  expect(readPaths()).toHaveLength(5);
});

it('shows visible progress for a direct task URL while memberships and then task reads are pending', async () => {
  const directory = deferred<{ workspaces: NuniWorkspace[] }>();
  const tasks = deferred<void>();
  window.history.replaceState({}, '', '/classroom?campus=tw-pu&workspace=tasks');
  boundary.request.mockImplementation(async (path: string) => {
    if (path === 'class-workspaces') return directory.promise;
    await tasks.promise;
    return responseFor(path);
  });
  render(<WorkspaceList />);
  expect(workspaceTab('待辦').getAttribute('aria-pressed')).toBe('true');
  expectVisibleStatus('正在讀取課程與待辦…');
  expect(readPaths()).toEqual(['class-workspaces']);
  await act(async () => directory.resolve({ workspaces: memberships }));
  const agenda = await screen.findByRole('region', { name: '課業待辦' });
  expect(agenda.getAttribute('aria-busy')).toBe('true');
  expectVisibleStatus('正在整理各門課的作業與測驗…');
  expect(screen.queryByRole('link', { name: /，資料庫系統練習$/ })).toBeNull();
  await act(async () => tasks.resolve());
  await expectLoadedAgenda();
  expect(readPaths().toSorted()).toEqual(['class-workspaces', ...expectedAgendaPaths].toSorted());
});

it('retires retained tasks when the existing unified workspace owner key changes', async () => {
  window.history.replaceState({}, '', '/classroom?campus=tw-pu&workspace=tasks');
  const view = render(
    <UnifiedWorkspaceList session={boundary.session} paused={false} refreshSession={boundary.refresh} />,
  );
  await expectLoadedAgenda();
  const previousAgenda = screen.getByRole('region', { name: '課業待辦' });
  const nextDirectory = deferred<{ workspaces: NuniWorkspace[] }>();
  boundary.request.mockImplementation(async (path: string, context: string) => {
    if (context === 'session-b' && path === 'class-workspaces') return nextDirectory.promise;
    throw new Error(`Unexpected read after owner change: ${context}/${path}`);
  });
  boundary.session = {
    context: 'session-b',
    platformAccountId: 'pa_66666666-6666-4666-8666-666666666666',
  };
  view.rerender(
    <UnifiedWorkspaceList session={boundary.session} paused={false} refreshSession={boundary.refresh} />,
  );
  expect(document.body.contains(previousAgenda)).toBe(false);
  expect(screen.queryByRole('link', { name: /，資料庫系統練習$/, hidden: true })).toBeNull();
  expect(screen.queryByRole('link', { name: /，軟體工程測驗$/, hidden: true })).toBeNull();
  expectVisibleStatus('正在讀取課程與待辦…');
  await act(async () => nextDirectory.resolve({ workspaces: [] }));
  await screen.findByRole('heading', { name: '尚未取得修課待辦' });
  expect(boundary.request.mock.calls.filter(([, context]) => context === 'session-b').map(([path]) => path)).toEqual(['class-workspaces']);
});
