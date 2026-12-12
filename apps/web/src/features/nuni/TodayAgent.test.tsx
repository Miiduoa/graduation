import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useLayoutEffect } from 'react';
import { createAssistantCalendarReceipt, parseAssistantCalendarEvent } from '@campus/shared/src/assistantExecution';
import type { AssistantCourseworkFollowup } from '@campus/shared/src/assistantCourseworkFollowup';
import type { HomeTask } from '@/lib/homeOverview';
import type { TodayAgentTask } from '@/lib/todayAgentTasks';
import { personalImportsStorageKey, readPersonalImports } from '@/lib/personalImports';
import { readAssistantExecutionJournal, saveAssistantExecutionJournal } from '@/lib/assistantExecutionJournal';
import { readTodayAgentFollowups, saveTodayAgentFollowup, todayAgentFollowupStorageKey } from '@/lib/todayAgentFollowups';
import { TodayAgent } from './TodayAgent';
import type { V2Card } from './assistant/types';
import { AssistantFollowthroughContext } from '@/components/AssistantFollowthroughContext';
import { useAssistantFollowthrough, type AssistantFollowthroughState } from '@/lib/useAssistantFollowthrough';

const environment = vi.hoisted(() => ({ schoolId: 'pu', enabled: true }));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => ({ status: 'ready', schoolId: environment.schoolId }),
}));
vi.mock('@/components/AssistantEnabledProvider', () => ({
  useAssistantEnabled: () => environment.enabled,
}));

const context = 'a'.repeat(43);
const accountId = 'alice';
const now = new Date('2026-11-13T13:00:00+08:00');
const localScope = { owner: 'platform:' + accountId, schoolId: 'pu' };
const journalScope = { ...localScope, context };
const urgent: HomeTask = { id: 'task-urgent', courseId: 'course-a', kind: 'assignment',
  title: '資料結構作業', courseName: '資料結構', dueAt: '2026-11-14T23:59:00+08:00' };
const later: HomeTask = { ...urgent, id: 'task-later', kind: 'quiz', title: '英文測驗',
  courseName: '英文', courseId: 'course-b', dueAt: '2026-11-16T12:00:00+08:00' };
const props = { context, accountId, now, tasks: [urgent] };
let sharedObserver: AssistantFollowthroughState | undefined;
function WithSharedObserver({ tasks = [] }: { tasks?: HomeTask[] }) {
  const observer = useAssistantFollowthrough({ context, accountId, schoolId: 'pu' });
  useLayoutEffect(() => { sharedObserver = observer; }, [observer]);
  return <AssistantFollowthroughContext.Provider value={observer}>
    <TodayAgent {...props} tasks={tasks} />
  </AssistantFollowthroughContext.Provider>;
}
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'Content-Type': 'application/json' },
});
const cardFor = (id = 'home-calendar-001', schoolId = 'pu', title = '準備作業：資料結構作業'): V2Card => ({
  tool: 'propose_personal_event', token: 'signed-' + id, mutationId: id, schoolId,
  destination: '個人行事曆', coursework: true,
  args: { title, date: '2026-11-13', allDay: false, startTime: '14:00', endTime: '14:30' },
});
const receiptFor = (card: V2Card, replay = false) => createAssistantCalendarReceipt({
  schoolId: card.schoolId, mutationId: card.mutationId, event: card.args,
  storage: 'synced', revision: 1, verifiedAt: '2026-11-13T05:01:00.000Z', replay,
  record: { ...card.args, id: card.mutationId, batchId: card.mutationId, kind: 'events',
    schoolId: card.schoolId, academicYear: '', semester: '', importedAt: '2026-11-13T05:00:00.000Z',
    source: { type: 'paste', name: '助理確認', line: 1, rawText: '' } },
});
const checkFor = (card: V2Card, status: 'absent' | 'conflict' | 'revoked', retryable = false) => ({
  version: 1, operation: 'calendar.create', status, schoolId: card.schoolId,
  mutationId: card.mutationId, storage: 'synced', revision: 0,
  checkedAt: '2026-11-13T05:01:00.000Z', authorizationValid: retryable, retryable,
  ...(status === 'revoked' ? { alreadyRevoked: false } : {}),
});
const replyFor = (card: V2Card) => ({
  version: 2, dataRead: true, modelCalls: 0, simulation: false, stopReason: '',
  expiresAt: Date.now() + 300000,
  answer: '已核對原作業、課表與行程，找到 30 分鐘準備時間。',
  cards: [card], steps: [
    { name: 'get_course_work', status: 'ok', summary: '已重新核對選取作業與課程資格' },
    { name: 'find_coursework_study_time', status: 'ok', summary: '已核對課間空堂與個人行程' },
  ],
});
const followupFor = (card: V2Card, change: Partial<AssistantCourseworkFollowup> = {}): AssistantCourseworkFollowup => ({
  version: 1, operation: 'coursework.followup', schoolId: card.schoolId, mutationId: card.mutationId,
  checkedAt: new Date(Date.now()).toISOString(), status: 'scheduled', calendar: 'matching',
  task: { workspaceId: urgent.courseId, taskId: urgent.id, kind: 'assignment' },
  source: { title: urgent.title, courseName: urgent.courseName, dueAt: urgent.dueAt!, state: 'open', submitted: false },
  event: { title: String(card.args.title), date: String(card.args.date), allDay: false, startTime: '14:00', endTime: '14:30' },
  ...change,
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
async function findConfirmation() {
  // Let the fixture's immediate bootstrap/plan responses commit through React
  // before an accessibility-tree query competes with that initial update work.
  await act(async () => {});
  return screen.findByRole('button', { name: '確認' });
}
type Call = { action: string; body: Record<string, unknown>; signal: AbortSignal | null | undefined };
type Handler = (call: Call) => Promise<Response> | Response | undefined;
function api(card = cardFor(), handler?: Handler) {
  const calls: Call[] = [];
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    const call: Call = { action: url.split('/').at(-1)!, body: JSON.parse(String(init?.body)), signal: init?.signal };
    calls.push(call);
    const handled = handler?.(call);
    if (handled) return handled;
    if (call.action === 'plan') return call.body.routeToken
      ? json(replyFor(card))
      : json({ bootstrap: true, conversationId: 'home-conversation', routeToken: 'signed-route-token' });
    if (call.action === 'followup') return json(followupFor(card));
    throw new Error('Unexpected request: ' + call.action);
  });
  vi.stubGlobal('fetch', fetcher);
  return { calls, fetcher, actions: () => calls.map(call => call.action) };
}
function saveRecovery(card: V2Card, conversationId = 'prior-conversation') {
  saveAssistantExecutionJournal(journalScope, { conversationId, card }, () => true);
}
async function saveTracking(card = cardFor(), issuedContext = context, conversationId = 'home-conversation') {
  await saveTodayAgentFollowup(localScope, { issuedContext, conversationId,
    card: { tool: 'propose_personal_event', token: card.token, mutationId: card.mutationId, schoolId: card.schoolId,
      destination: card.destination, args: parseAssistantCalendarEvent(card.args) } }, receiptFor(card), () => true);
}
async function fillTracking() {
  const cards = Array.from({ length: 24 }, (_, index) => cardFor('existing-tracked-calendar-' + index));
  await Promise.all(cards.map(card => saveTracking(card)));
  return cards;
}
const elapsedCard = () => ({ ...cardFor('elapsed-calendar-001'),
  args: { ...cardFor().args, date: '2026-11-12' } });
const recoveryButtonName = '替「資料結構作業」重新找 30 分鐘準備時間';
function recoveryApi(original: V2Card, replacement: V2Card, handler?: Handler) {
  return api(replacement, call => {
    const handled = handler?.(call);
    if (handled) return handled;
    if (call.action === 'followup') return json(call.body.token === original.token
      ? followupFor(original, { status: 'elapsed' }) : followupFor(replacement));
  });
}
const localStorageMethods = (): Storage => Object.hasOwn(localStorage, 'setItem') ? localStorage : Object.getPrototypeOf(localStorage);

it('shares one verified sweep between the site observer and the homepage', async () => {
  await saveTracking();
  const { actions } = api();
  render(<WithSharedObserver />);
  await waitFor(() => expect(sharedObserver?.items).toHaveLength(1));
  await waitFor(() => expect(screen.getByRole('group', { name: '「資料結構作業」的安排追蹤' }).textContent).toContain('已安排'));
  expect(actions().filter(action => action === 'followup')).toHaveLength(1);
  await act(async () => { await sharedObserver!.refresh(); });
  expect(actions().filter(action => action === 'followup')).toHaveLength(1);
  expect(actions()).not.toContain('plan');
  expect(actions()).not.toContain('confirm');
});

it('settles an empty shared registry without starting repeated reads or plans', async () => {
  const { actions } = api();
  render(<WithSharedObserver />);
  await waitFor(() => expect(sharedObserver?.checkedAt).toBeTruthy());
  const checkedAt = sharedObserver!.checkedAt;
  await act(async () => { await sharedObserver!.refresh(); await sharedObserver!.refresh(); });
  expect(sharedObserver!.checkedAt).toBe(checkedAt);
  expect(actions()).toEqual([]);
});

it('confirms after the empty shared sweep and shows tracking without a verification warning', async () => {
  const card = cardFor();
  const { actions } = api(card, call => call.action === 'confirm' ? json(receiptFor(card)) : undefined);
  render(<WithSharedObserver tasks={[urgent]} />);
  const confirm = await findConfirmation();
  await waitFor(() => expect(sharedObserver?.checkedAt).toBeTruthy());
  expect(actions().filter(action => action === 'followup')).toEqual([]);
  fireEvent.click(confirm);
  const tracked = await screen.findByRole('group', { name: '「資料結構作業」的安排追蹤' });
  expect(tracked.textContent).toContain('已安排');
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('button', { name: `替「${urgent.title}」找 30 分鐘準備時間` })).toBeNull();
  expect(actions().filter(action => action === 'followup')).toHaveLength(1);
  expect(readTodayAgentFollowups(localScope)).toHaveLength(1);
});

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(now.getTime());
  environment.schoolId = 'pu';
  environment.enabled = true;
  localStorage.clear();
  sessionStorage.clear();
  const queues = new Map<string, Promise<unknown>>();
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: (key: string, action: () => unknown) => {
      const next = (queues.get(key) || Promise.resolve()).then(action);
      queues.set(key, next.catch(() => {}));
      return next;
    },
  } });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const reviewedWorkspace = 'cw_12345678-1234-1234-1234-123456789abc';
const otherWorkspace = 'cw_12345678-1234-1234-1234-123456789abd';
function directoryReceipt(workspaceId: string, schoolId: string) {
  return { workspaceId, membershipActive: true, memberRole: 'student', status: 'reviewed', course: {
    workspaceId, schoolId, id: 'ccd_12345678-1234-1234-1234-123456789abc', version: 1,
    verification: 'administrator-reviewed', academicYear: '115', semester: '1', courseCode: 'CS301',
    className: '三甲', teacher: '老師', title: '已審查課程',
  } };
}

const schoolTask: TodayAgentTask = {
  ...urgent, id: '51', courseId: '12', schoolId: 'pu',
  studyTarget: { source: 'tronclass', courseId: 12, homeworkId: 51,
    revision: 'a'.repeat(32), kind: 'assignment' },
};

it('plans and confirms the exact school assignment without turning its numeric ID into a nuni workspace', async () => {
  const card = cardFor();
  const { calls, actions } = api(card, call => {
    if (call.action === 'confirm') return json(receiptFor(card));
    if (call.action === 'followup') return json(followupFor(card, { task: schoolTask.studyTarget! }));
  });
  render(<TodayAgent {...props} compact tasks={[schoolTask]} />);
  const confirm = await findConfirmation();
  expect(calls.filter(call => call.action === 'plan').map(call => call.body.task))
    .toEqual([schoolTask.studyTarget, schoolTask.studyTarget]);
  expect(actions()).not.toContain('workspace-course');
  expect(actions()).not.toContain('confirm');
  expect(screen.getByRole('link', { name: '查看這份作業' }).getAttribute('href'))
    .toBe('/tronclass?campus=pu&courseId=12&homeworkId=51&revision=' + 'a'.repeat(32));
  fireEvent.click(confirm);
  const tracking = await screen.findByRole('group', { name: '「資料結構作業」的安排追蹤' });
  expect(tracking.textContent).toContain('已安排');
  expect(tracking.textContent).not.toContain('作業已繳交');
  expect(screen.getByRole('link', { name: '查看「資料結構作業」的作業' }).getAttribute('href'))
    .toBe('/tronclass?campus=pu&courseId=12&homeworkId=51&revision=' + 'a'.repeat(32));
  expect(actions().filter(action => action === 'confirm')).toHaveLength(1);
  expect(readPersonalImports(localScope)).toHaveLength(1);
  expect(readTodayAgentFollowups(localScope)).toHaveLength(1);
});

it.each(['identity', 'revision', 'campus'] as const)('rejects a school task with mismatched %s before requesting a plan', async mismatch => {
  if (mismatch === 'campus') environment.schoolId = 'nthu';
  const candidate: TodayAgentTask = { ...schoolTask,
    ...(mismatch === 'identity' ? { id: '52' } : {}),
    studyTarget: { ...schoolTask.studyTarget!,
      ...(mismatch === 'revision' ? { revision: 'invalid' } : {}) },
  };
  const { actions } = api();
  const view = render(<TodayAgent {...props} compact tasks={[candidate]} />);
  await waitFor(() => expect(view.container.textContent).toBe(''));
  expect(actions()).toEqual([]);
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
});

it('withdraws an unconfirmed school proposal immediately when the binding revision changes', async () => {
  const { calls, actions } = api();
  const view = render(<TodayAgent {...props} compact tasks={[schoolTask]} />);
  await findConfirmation();
  const rebound: TodayAgentTask = { ...schoolTask,
    studyTarget: { ...schoolTask.studyTarget!, revision: 'b'.repeat(32) } };
  view.rerender(<TodayAgent {...props} compact tasks={[rebound]} />);
  await waitFor(() => expect(screen.queryByRole('button', { name: '確認' })).toBeNull());
  expect((await screen.findByRole('link', { name: '查看這份作業' })).getAttribute('href'))
    .toBe('/tronclass?campus=pu&courseId=12&homeworkId=51&revision=' + 'b'.repeat(32));
  expect(calls.filter(call => call.action === 'plan')).toHaveLength(2);
  expect(actions()).not.toContain('confirm');
  expect(readPersonalImports(localScope)).toEqual([]);
});

it.each(['matching', 'missing'] as const)('rechecks an earlier school binding and only permits a new plan when its calendar is %s', async calendar => {
  const original = cardFor('prior-binding-calendar-01');
  await saveTracking(original);
  const replacement = cardFor('new-binding-calendar-001');
  const { calls, actions } = api(replacement, call => call.action === 'followup'
    ? json(followupFor(original, { task: schoolTask.studyTarget!, status: 'unavailable', source: null, calendar }))
    : undefined);
  const rebound: TodayAgentTask = { ...schoolTask,
    studyTarget: { ...schoolTask.studyTarget!, revision: 'b'.repeat(32) } };
  render(<TodayAgent {...props} compact tasks={[rebound]} />);
  if (calendar === 'matching') {
    await screen.findByText('這份作業有一筆先前連線的安排，請先查看原行程。');
    expect(calls.filter(call => call.action === 'plan')).toHaveLength(0);
    expect((screen.getByRole('button', { name: '替「資料結構作業」找 30 分鐘準備時間' }) as HTMLButtonElement).disabled).toBe(true);
  } else {
    await findConfirmation();
    expect(calls.filter(call => call.action === 'plan').map(call => call.body.task))
      .toEqual([rebound.studyTarget, rebound.studyTarget]);
  }
  expect(actions()).not.toContain('confirm');
});

it('brings the nearest reviewed campus deadline and its exact source to the homepage before any write', async () => {
  const other = { ...urgent, courseId: otherWorkspace };
  const quiz = { ...later, courseId: reviewedWorkspace, href: '/course/unrelated#assignment-wrong' };
  const another = { ...quiz, id: 'even-later', dueAt: '2026-11-19T21:00:00+08:00' };
  const { calls, actions } = api(cardFor(), call => {
    if (call.action !== 'workspace-course') return;
    const workspace = String(call.body.workspaceId);
    return json(directoryReceipt(workspace, workspace === reviewedWorkspace ? 'pu' : 'nthu'));
  });
  render(<TodayAgent {...props} compact tasks={[other, another, quiz]} />);
  await findConfirmation();
  const brief = screen.getByRole('group', { name: '近期截止提醒' });
  expect(brief.textContent).toContain('英文測驗');
  expect(brief.textContent).toContain('待作答');
  expect(brief.querySelector('time')?.dateTime).toBe(quiz.dueAt);
  expect(screen.getByRole('link', { name: '查看這份測驗' }).getAttribute('href'))
    .toBe(`/classroom/course/${reviewedWorkspace}?schoolId=pu#quiz-${quiz.id}`);
  expect(screen.queryByText(other.title)).toBeNull();
  expect(calls.filter(call => call.action === 'workspace-course')).toHaveLength(2);
  expect(calls.filter(call => call.action === 'plan').map(call => call.body.task)).toEqual(
    Array(2).fill({ workspaceId: reviewedWorkspace, taskId: quiz.id, kind: 'quiz' }),
  );
  expect(actions()).not.toContain('confirm');
});

it('opens the reviewed source directly and starts a plan from the brief during the automatic cooldown', async () => {
  sessionStorage.setItem('campus.today-agent-auto.v1:' + [context, accountId, 'pu'].join(':'), String(Date.now()));
  const { actions } = api(cardFor(), call => call.action === 'workspace-course'
    ? json(directoryReceipt(reviewedWorkspace, 'pu')) : undefined);
  render(<TodayAgent {...props} compact tasks={[{ ...urgent, courseId: reviewedWorkspace }]} />);
  const choose = await screen.findByRole('button', { name: '找準備時段' });
  expect(choose.closest('details')).toBeNull();
  expect(actions()).toEqual(['workspace-course']);
  fireEvent.click(choose);
  await findConfirmation();
  expect(actions()).toEqual(['workspace-course', 'plan', 'plan']);
});

it.each(['earlier', 'undated', 'loading', 'partial'] as const)(
  'does not automatically skip %s school coursework or send its IDs to the nuni planner', async condition => {
    const schoolTask: HomeTask = { id: '51', courseId: '12', schoolId: 'pu', title: '校方優先作業', courseName: '校方課程',
      kind: 'assignment', dueAt: condition === 'undated' ? null : '2026-11-13T15:00:00+08:00',
      href: '/classroom/school/12?campus=pu&homework=51' };
    const { actions, calls } = api(cardFor(), call => call.action === 'workspace-course'
      ? json(directoryReceipt(reviewedWorkspace, 'pu')) : undefined);
    render(<TodayAgent {...props} compact tasks={[{ ...urgent, courseId: reviewedWorkspace }]}
      schoolCoursework={{ source: 'tronclass', tasks: condition === 'loading' || condition === 'partial' ? [] : [schoolTask],
        loading: condition === 'loading', error: condition === 'partial' ? '繳交狀態待確認' : undefined }} />);
    if (condition === 'earlier' || condition === 'undated') {
      expect((await screen.findByRole('link', { name: '查看作業 · 校方優先作業' })).getAttribute('href'))
        .toBe('/classroom/school/12?campus=pu&homework=51');
      fireEvent.click(await screen.findByText(/選一件待辦，找 30 分鐘空檔/));
    }
    const choose = await screen.findByRole('button', { name: condition === 'earlier' || condition === 'undated'
      ? `替「${urgent.title}」找 30 分鐘準備時間` : '找準備時段' });
    expect(actions()).toEqual(['workspace-course']);
    fireEvent.click(choose);
    await screen.findByRole('button', { name: '確認' });
    expect(calls.filter(call => call.action === 'plan').map(call => call.body.task)).toEqual(
      Array(2).fill({ workspaceId: reviewedWorkspace, taskId: urgent.id, kind: 'assignment' }),
    );
    expect(JSON.stringify(calls)).not.toMatch(/校方優先作業|"workspaceId":"12"|"taskId":"51"/);
  },
);

it.each(['school', 'account', 'refresh'] as const)(
  'withdraws the homepage evidence immediately on %s change and ignores stale or revoked receipts', async change => {
    const first = deferred<Response>();
    const fresh = deferred<Response>();
    let reads = 0;
    const { actions } = api(cardFor(), call => call.action === 'workspace-course'
      ? (++reads === 1 ? first.promise : fresh.promise) : undefined);
    const tasks = [{ ...urgent, courseId: reviewedWorkspace }];
    const view = render(<TodayAgent {...props} compact tasks={tasks} />);
    await waitFor(() => expect(reads).toBe(1));
    if (change === 'school') environment.schoolId = 'nthu';
    if (change === 'refresh') view.rerender(<TodayAgent {...props} compact loading tasks={tasks} />);
    view.rerender(<TodayAgent {...props} compact accountId={change === 'account' ? 'bob' : accountId} tasks={tasks} />);
    await waitFor(() => expect(reads).toBe(2));
    await act(async () => first.resolve(json(directoryReceipt(reviewedWorkspace, 'pu'))));
    expect(screen.queryByRole('group', { name: '近期截止提醒' })).toBeNull();
    await act(async () => fresh.resolve(json({ ...directoryReceipt(reviewedWorkspace, environment.schoolId), membershipActive: false })));
    expect(screen.queryByRole('link', { name: '查看這份作業' })).toBeNull();
    expect(screen.queryByText(urgent.title)).toBeNull();
    expect(actions()).toEqual(['workspace-course', 'workspace-course']);
  },
);

it.each([[401, 'UNAUTHORIZED'], [409, 'SESSION_CHANGED']] as const)(
  'discards successful sibling evidence when the campus review loses its session (%s)', async (status, code) => {
    const revoked = deferred<Response>();
    const { actions } = api(cardFor(), call => {
      if (call.action === 'workspace-course') return call.body.workspaceId === otherWorkspace
        ? revoked.promise : json(directoryReceipt(reviewedWorkspace, 'pu'));
    });
    const tasks = [{ ...urgent, courseId: reviewedWorkspace }, { ...later, courseId: otherWorkspace }];
    render(<TodayAgent {...props} compact tasks={tasks} />);
    await waitFor(() => expect(actions()).toEqual(['workspace-course', 'workspace-course']));
    await act(async () => revoked.resolve(json({ error: code }, status)));
    expect((await screen.findByRole('alert')).textContent).toContain('登入狀態已變更');
    expect(screen.queryByText(urgent.title)).toBeNull();
    expect(screen.queryByRole('link', { name: '查看這份作業' })).toBeNull();
    expect(actions()).not.toContain('plan');
  },
);

it('offers verified work from a partial home read for manual planning and leaves automatic planning idle', async () => {
  const { actions } = api(cardFor(), call => call.action === 'workspace-course'
    ? json(directoryReceipt(reviewedWorkspace, 'pu')) : undefined);
  render(<TodayAgent {...props} compact tasks={[{ ...urgent, courseId: reviewedWorkspace }]}
    partialError="部分測驗還沒讀到，已讀到的項目仍可查看。" />);
  const choose = await screen.findByRole('button', { name: '找準備時段' });
  expect(screen.getByRole('link', { name: '查看這份作業' }).getAttribute('href'))
    .toBe(`/classroom/course/${reviewedWorkspace}?schoolId=pu#assignment-${urgent.id}`);
  expect(screen.getByRole('alert').textContent).toContain('部分測驗還沒讀到');
  expect(actions()).toEqual(['workspace-course']);
  fireEvent.click(choose);
  await findConfirmation();
  expect(actions()).toEqual(['workspace-course', 'plan', 'plan']);
});

it('keeps the source retry and original calendar reconciliation reachable during a coursework outage', async () => {
  const original = cardFor('original-calendar-01', 'pu', '原行事曆安排');
  saveRecovery(original);
  const retry = vi.fn();
  const { actions } = api(original, call => call.action === 'reconcile' ? json({}, 503) : undefined);
  render(<TodayAgent {...props} compact tasks={[{ ...urgent, courseId: reviewedWorkspace }]}
    error="課程資料暫時無法讀取" onRetry={retry} />);
  const reconcile = await screen.findByRole('button', { name: '重新核對結果' });
  await waitFor(() => expect((reconcile as HTMLButtonElement).disabled).toBe(false));
  expect(screen.getByRole('alert').textContent).toBe('課程資料暫時無法讀取');
  expect(screen.queryByText(urgent.title)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新確認資料' }));
  expect(retry).toHaveBeenCalledOnce();
  await waitFor(() => expect((reconcile as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(reconcile);
  await waitFor(() => expect(actions()).toEqual(['reconcile', 'reconcile']));
  expect(readAssistantExecutionJournal(journalScope)).toHaveLength(1);
});

it('removes the visible source and unsent calendar preview when the campus receipt is revoked', async () => {
  let allowed = true;
  const { actions } = api(cardFor(), call => call.action === 'workspace-course'
    ? allowed ? json(directoryReceipt(reviewedWorkspace, 'pu')) : json({}, 403) : undefined);
  const tasks = [{ ...urgent, courseId: reviewedWorkspace }];
  const view = render(<TodayAgent {...props} compact tasks={tasks} />);
  await findConfirmation();
  expect(screen.getByRole('link', { name: '查看這份作業' })).toBeTruthy();
  allowed = false;
  view.rerender(<TodayAgent {...props} compact tasks={[...tasks]} />);
  expect(screen.queryByRole('link', { name: '查看這份作業' })).toBeNull();
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
  await waitFor(() => expect(actions().filter(action => action === 'workspace-course')).toHaveLength(2));
  await act(async () => {});
  expect(screen.queryByText(urgent.title)).toBeNull();
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
  expect(actions()).not.toContain('confirm');
});

it('finishes a dispatched confirmation once when a refresh introduces another reviewed workspace', async () => {
  const card = cardFor();
  const pending = deferred<Response>();
  const { actions } = api(card, call => {
    if (call.action === 'workspace-course') return json(directoryReceipt(String(call.body.workspaceId), 'pu'));
    if (call.action === 'confirm') return pending.promise;
  });
  const tasks = [{ ...urgent, courseId: reviewedWorkspace }];
  const view = render(<TodayAgent {...props} compact tasks={tasks} />);
  fireEvent.click(await findConfirmation());
  await waitFor(() => expect(actions()).toContain('confirm'));
  view.rerender(<TodayAgent {...props} compact tasks={[...tasks, { ...later, courseId: otherWorkspace }]} />);
  await waitFor(() => expect(actions().filter(action => action === 'workspace-course')).toHaveLength(3));
  await act(async () => pending.resolve(json(receiptFor(card))));
  await waitFor(() => expect(readPersonalImports(localScope)).toEqual([receiptFor(card).record]));
  expect(actions().filter(action => action === 'confirm')).toHaveLength(1);
  expect(actions()).not.toContain('reconcile');
});

it('automatically prepares the nearest future task without a chat prompt or any write', async () => {
  const { calls, actions } = api();
  const tasks = [later, { ...urgent, id: 'old-task', dueAt: '2026-11-12T12:00:00+08:00' },
    { ...urgent, id: 'undated-task', dueAt: null }, urgent];
  const view = render(<TodayAgent {...props} tasks={tasks} />);
  await findConfirmation();
  expect(actions()).toEqual(['plan', 'plan']);
  for (const { body } of calls) {
    expect(body.task).toEqual({ workspaceId: urgent.courseId, taskId: urgent.id, kind: urgent.kind });
    expect(body).not.toHaveProperty('question');
    expect(body).not.toHaveProperty('history');
  }
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readPersonalImports(localScope)).toEqual([]);
  expect(screen.queryByRole('textbox')).toBeNull();
  view.rerender(<TodayAgent {...props} tasks={[...tasks]} />);
  await act(async () => {});
  expect(actions()).toEqual(['plan', 'plan']);
});

it('explicitly prepares a new confirmed slot for an elapsed tracked task using its original read proof', async () => {
  const original = { ...cardFor('elapsed-calendar-001'), args: { ...cardFor().args, date: '2026-11-12' } };
  const replacement = cardFor('replacement-calendar-001');
  const issuedContext = 'b'.repeat(43);
  await saveTracking(original, issuedContext, 'original-conversation');
  const { calls, actions } = api(replacement, call => {
    if (call.action === 'followup') return json(followupFor(original, { status: 'elapsed' }));
  });
  render(<TodayAgent {...props} />);
  await screen.findByText('準備時間已結束');
  expect(actions()).toEqual(['followup']);

  fireEvent.click(screen.getByRole('button', { name: '替「資料結構作業」重新找 30 分鐘準備時間' }));

  await findConfirmation();
  expect(calls.filter(call => call.action === 'plan')).toHaveLength(2);
  for (const call of calls.filter(item => item.action === 'plan')) {
    expect(call.body.recovery).toEqual({ issuedContext, conversationId: 'original-conversation',
      token: original.token, args: original.args });
    expect(call.body.task).toEqual({ workspaceId: urgent.courseId, taskId: urgent.id, kind: urgent.kind });
  }
  expect(actions()).not.toContain('confirm');
  expect(readPersonalImports(localScope)).toEqual([]);
  expect(readTodayAgentFollowups(localScope).map(entry => entry.card.mutationId)).toEqual([original.mutationId]);
});

it('cancels only the recovery preview, permits an explicit retry, and never replans on return', async () => {
  const original = elapsedCard(), replacement = cardFor('replacement-calendar-001');
  await saveTracking(original);
  const originalProof = readTodayAgentFollowups(localScope);
  const { calls, actions } = recoveryApi(original, replacement);
  const view = render(<TodayAgent {...props} />);
  const recover = await screen.findByRole('button', { name: recoveryButtonName });
  fireEvent.click(recover);
  fireEvent.click(recover);
  fireEvent.click(await screen.findByRole('button', { name: '取消' }));
  await screen.findByText('已取消這份尚未送出的安排。可以再選一件待辦，重新尋找時間。');
  expect(actions()).toEqual(['followup', 'plan', 'plan']);
  expect(readTodayAgentFollowups(localScope)).toEqual(originalProof);
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readPersonalImports(localScope)).toEqual([]);

  fireEvent.click(screen.getByRole('button', { name: recoveryButtonName }));
  await findConfirmation();
  expect(actions()).toEqual(['followup', 'plan', 'plan', 'plan']);
  expect(calls.at(-1)?.body).toMatchObject({ routeToken: 'signed-route-token',
    recovery: { token: original.token, args: original.args, issuedContext: context, conversationId: 'home-conversation' } });
  view.unmount();
  render(<TodayAgent {...props} />);
  await screen.findByRole('button', { name: recoveryButtonName });
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
  expect(actions()).toEqual(['followup', 'plan', 'plan', 'plan', 'followup']);
  expect(readTodayAgentFollowups(localScope)).toEqual(originalProof);
});

it('confirms a recovery once and retains both proofs before clearing its journal', async () => {
  const original = elapsedCard(), replacement = cardFor('replacement-calendar-001');
  await saveTracking(original, 'b'.repeat(43), 'original-conversation');
  const originalProof = readTodayAgentFollowups(localScope)[0];
  const pending = deferred<Response>();
  const { calls, actions } = recoveryApi(original, replacement, call => {
    if (call.action === 'confirm') return pending.promise;
  });
  render(<TodayAgent {...props} />);
  fireEvent.click(await screen.findByRole('button', { name: recoveryButtonName }));
  const confirm = await findConfirmation();
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  await waitFor(() => expect(actions().filter(action => action === 'confirm')).toHaveLength(1));
  expect(readAssistantExecutionJournal(journalScope)).toMatchObject([{ card: { mutationId: replacement.mutationId } }]);
  expect(readTodayAgentFollowups(localScope)).toEqual([originalProof]);
  expect(readPersonalImports(localScope)).toEqual([]);
  await act(async () => pending.resolve(json(receiptFor(replacement))));
  await screen.findByText('已安排');
  expect(screen.getByText('準備時間已結束')).toBeTruthy();
  const proofs = readTodayAgentFollowups(localScope);
  expect(proofs).toHaveLength(2);
  expect(proofs.find(entry => entry.card.mutationId === original.mutationId)).toEqual(originalProof);
  expect(proofs.find(entry => entry.card.mutationId === replacement.mutationId)).toMatchObject({
    issuedContext: context, conversationId: 'home-conversation', card: { token: replacement.token } });
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readPersonalImports(localScope)).toEqual([receiptFor(replacement).record]);
  expect(screen.queryByRole('button', { name: recoveryButtonName })).toBeNull();
  expect(calls.find(call => call.action === 'confirm')?.body).toEqual({ schoolId: 'pu',
    conversationId: 'home-conversation', token: replacement.token, args: replacement.args });
});

it.each([
  [401, '登入狀態已變更'],
  [403, '目前無法使用這項操作'],
  [409, '原始資料或確認內容已變更'],
] as const)('preserves recovery history on plan rejection %s and requires an explicit retry', async (status, text) => {
  const original = elapsedCard(), replacement = cardFor('replacement-calendar-001');
  await saveTracking(original);
  let denied = true;
  const { actions } = recoveryApi(original, replacement, call => call.action === 'plan' && call.body.routeToken && denied
    ? json({ error: 'RECOVERY_REJECTED' }, status) : undefined);
  render(<TodayAgent {...props} />);
  fireEvent.click(await screen.findByRole('button', { name: recoveryButtonName }));
  expect((await screen.findByRole('alert')).textContent).toContain(text);
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
  expect(readTodayAgentFollowups(localScope).map(entry => entry.card.mutationId)).toEqual([original.mutationId]);
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readPersonalImports(localScope)).toEqual([]);
  expect(actions()).toEqual(['followup', 'plan', 'plan']);
  denied = false;
  fireEvent.click(screen.getByRole('button', { name: recoveryButtonName }));
  await findConfirmation();
  expect(actions()).toEqual(['followup', 'plan', 'plan', 'plan', 'plan']);
});

it.each(['COURSEWORK_RECOVERY_UNAVAILABLE', 'COURSEWORK_RECOVERY_EXISTS'] as const)(
  'does not invent a recovery card when the fresh server check returns %s', async stopReason => {
    const original = elapsedCard(), replacement = cardFor('replacement-calendar-001');
    await saveTracking(original);
    const { actions } = recoveryApi(original, replacement, call => call.action === 'plan' && call.body.routeToken
      ? json({ ...replyFor(replacement), stopReason, cards: [], answer: '原安排或課務已變更，請先核對最新資料。' }) : undefined);
    render(<TodayAgent {...props} />);
    fireEvent.click(await screen.findByRole('button', { name: recoveryButtonName }));
    await screen.findByText('原安排或課務已變更，請先核對最新資料。');
    expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
    expect(readTodayAgentFollowups(localScope)).toHaveLength(1);
    expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
    expect(readPersonalImports(localScope)).toEqual([]);
    expect(actions()).toEqual(['followup', 'plan', 'plan']);
  },
);

it.each([403, 409])('keeps a recovery rejected at confirmation (%s) unresolved instead of starting a second child', async status => {
  const original = elapsedCard(), replacement = cardFor('replacement-calendar-001');
  await saveTracking(original);
  const { actions } = recoveryApi(original, replacement, call => {
    if (call.action === 'confirm') return json({ error: 'COURSEWORK_CHANGED' }, status);
    if (call.action === 'reconcile') return json(checkFor(replacement, 'absent', false));
  });
  render(<TodayAgent {...props} />);
  fireEvent.click(await screen.findByRole('button', { name: recoveryButtonName }));
  fireEvent.click(await findConfirmation());
  await screen.findByRole('button', { name: '重新核對結果' });
  expect((screen.getByRole('button', { name: recoveryButtonName }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByRole('button', { name: '重試原確認' })).toBeNull();
  expect(actions()).toEqual(['followup', 'plan', 'plan', 'confirm', 'reconcile']);
  expect(readAssistantExecutionJournal(journalScope)).toMatchObject([{ card: { mutationId: replacement.mutationId } }]);
  expect(readTodayAgentFollowups(localScope)).toHaveLength(1);
  expect(readPersonalImports(localScope)).toEqual([]);
});

it.each(['account', 'school', 'context'] as const)('discards a late recovery plan after switching %s', async changed => {
  const original = elapsedCard(), replacement = cardFor('replacement-calendar-001');
  await saveTracking(original);
  const pending = deferred<Response>();
  const { calls, actions } = recoveryApi(original, replacement, call => call.action === 'plan' && call.body.routeToken
    ? pending.promise : undefined);
  const view = render(<TodayAgent {...props} />);
  fireEvent.click(await screen.findByRole('button', { name: recoveryButtonName }));
  await waitFor(() => expect(actions()).toEqual(['followup', 'plan', 'plan']));
  if (changed === 'school') environment.schoolId = 'nthu';
  view.rerender(<TodayAgent {...props} tasks={[]} accountId={changed === 'account' ? 'bob' : accountId}
    context={changed === 'context' ? 'c'.repeat(43) : context} />);
  expect(calls[2].signal?.aborted).toBe(true);
  await act(async () => pending.resolve(json(replyFor(replacement))));
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
  expect(actions().filter(action => action === 'plan')).toHaveLength(2);
  expect(readTodayAgentFollowups(localScope).map(entry => entry.card.mutationId)).toEqual([original.mutationId]);
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readPersonalImports(localScope)).toEqual([]);
  if (changed !== 'context') expect(readTodayAgentFollowups({
    owner: changed === 'account' ? 'platform:bob' : localScope.owner,
    schoolId: changed === 'school' ? 'nthu' : 'pu',
  })).toEqual([]);
});

it('restores an unknown recovery after return and reads the same child without a new plan or write', async () => {
  const original = elapsedCard(), replacement = cardFor('replacement-calendar-001');
  await saveTracking(original);
  let found = false;
  const { calls, actions } = recoveryApi(original, replacement, call => {
    if (call.action === 'confirm') return Promise.reject(new TypeError('Receipt lost after commit'));
    if (call.action === 'reconcile') return found ? json(receiptFor(replacement, true)) : json({ error: 'UNAVAILABLE' }, 503);
  });
  const first = render(<TodayAgent {...props} />);
  fireEvent.click(await screen.findByRole('button', { name: recoveryButtonName }));
  fireEvent.click(await findConfirmation());
  await screen.findByRole('button', { name: '重新核對結果' });
  first.unmount();
  render(<TodayAgent {...props} />);
  const retry = await screen.findByRole('button', { name: '重新核對結果' });
  await waitFor(() => expect(actions().filter(action => action === 'followup')).toHaveLength(2));
  expect((screen.getByRole('button', { name: recoveryButtonName }) as HTMLButtonElement).disabled).toBe(true);
  expect(readAssistantExecutionJournal(journalScope)).toHaveLength(1);
  expect(readTodayAgentFollowups(localScope)).toHaveLength(1);
  found = true;
  fireEvent.click(retry);
  await screen.findByText('已安排');
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readTodayAgentFollowups(localScope)).toHaveLength(2);
  expect(actions().filter(action => action === 'confirm')).toHaveLength(1);
  expect(actions().filter(action => action === 'plan')).toHaveLength(2);
  for (const call of calls.filter(item => item.action === 'reconcile')) {
    expect(call.body).toEqual(calls.find(item => item.action === 'confirm')?.body);
  }
  expect(readPersonalImports(localScope)).toEqual([receiptFor(replacement, true).record]);
  expect(screen.queryByRole('button', { name: recoveryButtonName })).toBeNull();
});

it('keeps a recovery preview after rechecking its parent but withdraws it when another active child appears', async () => {
  const original = elapsedCard(), replacement = cardFor('replacement-calendar-001');
  const concurrent = cardFor('concurrent-calendar-002');
  await saveTracking(original);
  const { actions } = recoveryApi(original, replacement, call => call.action === 'followup' && call.body.token === concurrent.token
    ? json(followupFor(concurrent)) : undefined);
  render(<TodayAgent {...props} />);
  fireEvent.click(await screen.findByRole('button', { name: recoveryButtonName }));
  await findConfirmation();
  vi.mocked(Date.now).mockReturnValue(now.getTime() + 60001);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  fireEvent.focus(window);
  await waitFor(() => expect(actions()).toEqual(['followup', 'plan', 'plan', 'followup']));
  await waitFor(() => expect((screen.getByRole('button', { name: '確認' }) as HTMLButtonElement).disabled).toBe(false));
  await act(async () => { await saveTracking(concurrent); });
  await screen.findByText('已安排');
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
  expect(screen.queryByRole('button', { name: recoveryButtonName })).toBeNull();
  expect(readTodayAgentFollowups(localScope)).toHaveLength(2);
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(actions()).not.toContain('confirm');
});

it('can stop a rejected, uncreated arrangement and then prepare a fresh preview', async () => {
  const card = cardFor();
  const { actions } = api(card, call => {
    if (call.action === 'confirm') return json({ error: 'COURSEWORK_CHANGED' }, 409);
    if (call.action === 'reconcile') return json(checkFor(card, 'absent', false));
    if (call.action === 'cancel') return json(checkFor(card, 'revoked'));
  });
  render(<TodayAgent {...props} />);
  fireEvent.click(await findConfirmation());
  fireEvent.click(await screen.findByRole('button', { name: '停止這份未完成安排' }));
  await screen.findByText('已撤銷未執行提議');
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readPersonalImports(localScope)).toEqual([]);
  expect(actions()).toEqual(['plan', 'plan', 'confirm', 'reconcile', 'cancel']);
  fireEvent.click(screen.getByRole('button', { name: '替「資料結構作業」找 30 分鐘準備時間' }));
  await findConfirmation();
  expect(actions()).toEqual(['plan', 'plan', 'confirm', 'reconcile', 'cancel', 'plan']);
});

it('saves recovery evidence before a single confirmed write, then mirrors the verified receipt', async () => {
  const card = cardFor();
  const pending = deferred<Response>();
  let journalAtDispatch: ReturnType<typeof readAssistantExecutionJournal> = [];
  const { actions } = api(card, call => {
    if (call.action === 'confirm') {
      journalAtDispatch = readAssistantExecutionJournal(journalScope);
      return pending.promise;
    }
  });
  render(<TodayAgent {...props} />);
  const confirm = await findConfirmation();
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  await waitFor(() => expect(actions()).toEqual(['plan', 'plan', 'confirm']));
  expect(journalAtDispatch).toHaveLength(1);
  expect(journalAtDispatch[0]).toMatchObject({ conversationId: 'home-conversation', card: {
    mutationId: card.mutationId, token: card.token, args: card.args,
  } });
  expect(readPersonalImports(localScope)).toEqual([]);
  await act(async () => pending.resolve(json(receiptFor(card))));
  const opened = await screen.findByRole('link', { name: `查看「${urgent.title}」的行程` });
  expect(opened.getAttribute('href')).toContain('eventId=' + card.mutationId);
  expect(readPersonalImports(localScope)).toEqual([receiptFor(card).record]);
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(actions()).toEqual(['plan', 'plan', 'confirm', 'followup']);
});

it('does not accept a different action receipt and reconciles only the original confirmation', async () => {
  const card = cardFor();
  const other = cardFor('different-action-001');
  const { calls, actions } = api(card, call => {
    if (call.action === 'confirm') return json(receiptFor(other));
    if (call.action === 'reconcile') return json(receiptFor(card, true));
  });
  render(<TodayAgent {...props} />);
  fireEvent.click(await findConfirmation());
  await screen.findByRole('link', { name: `查看「${urgent.title}」的行程` });
  expect(actions()).toEqual(['plan', 'plan', 'confirm', 'reconcile', 'followup']);
  expect(calls.findLast(call => call.action === 'reconcile')?.body).toEqual(calls[2].body);
  expect(readPersonalImports(localScope).map(row => row.id)).toEqual([card.mutationId]);
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
});

it.each(['network', 'permission'] as const)('only reads the original result after a %s confirmation failure', async (failure) => {
  const card = cardFor();
  const { calls, actions } = api(card, call => {
    if (call.action === 'confirm') {
      if (failure === 'network') return Promise.reject(new TypeError('Connection lost after dispatch'));
      return json({ error: 'ASSISTANT_PERMISSION_DENIED' }, 403);
    }
    if (call.action === 'reconcile') return json(checkFor(card, 'absent', false));
  });
  render(<TodayAgent {...props} />);
  fireEvent.click(await findConfirmation());
  await screen.findByRole('button', { name: '重新核對結果' });
  expect(actions()).toEqual(['plan', 'plan', 'confirm', 'reconcile']);
  expect(calls.at(-1)?.body).toEqual(calls[2].body);
  expect(screen.queryByRole('button', { name: '重試原確認' })).toBeNull();
  expect(readAssistantExecutionJournal(journalScope)).toHaveLength(1);
  expect(readPersonalImports(localScope)).toEqual([]);
});

it('restores an interrupted operation after reload with one read and no repeated planning or write', async () => {
  const card = cardFor();
  const pending = deferred<Response>();
  const { calls, actions } = api(card, call => {
    if (call.action === 'confirm') return pending.promise;
    if (call.action === 'reconcile') return json(receiptFor(card, true));
  });
  const first = render(<TodayAgent {...props} />);
  fireEvent.click(await findConfirmation());
  await waitFor(() => expect(actions()).toEqual(['plan', 'plan', 'confirm']));
  first.unmount();
  expect(calls[2].signal?.aborted).toBe(true);
  render(<TodayAgent {...props} />);
  await screen.findByRole('link', { name: `查看「${urgent.title}」的行程` });
  expect(actions()).toEqual(['plan', 'plan', 'confirm', 'reconcile', 'followup', 'followup']);
  expect(calls[3].body).toEqual(calls[2].body);
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readPersonalImports(localScope)).toHaveLength(1);
  await act(async () => pending.resolve(json(receiptFor(card))));
  expect(readPersonalImports(localScope)).toHaveLength(1);
});

it.each(['known ordinary event', 'legacy pickup'] as const)
  ('recovers a chat %s at full tracking capacity without registering a coursework proof', async kind => {
    const stored = await fillTracking();
    const originalTracking = readTodayAgentFollowups(localScope);
    const card = cardFor('chat-original-calendar-001', 'pu', '聊天中已確認的原行程');
    if (kind === 'known ordinary event') card.coursework = false;
    else {
      delete card.coursework;
      card.sourceBound = 'food-pickup';
    }
    saveRecovery(card, 'original-chat-conversation');
    const { calls, actions } = api(card, call => {
      if (call.action === 'reconcile') return json(receiptFor(card, true));
      if (call.action === 'followup') {
        const tracked = stored.find(item => item.token === call.body.token);
        if (!tracked) throw new Error('An ordinary recovery must not request coursework classification');
        return json(followupFor(tracked));
      }
    });
    render(<TodayAgent {...props} tasks={[]} />);
    const event = await screen.findByRole('link', { name: '開啟這筆行程' });
    await waitFor(() => expect((screen.getByRole('button', { name: '更新安排狀態' }) as HTMLButtonElement).disabled).toBe(false));
    expect(event.getAttribute('href')).toBe('/calendar?schoolId=pu&eventId=' + card.mutationId);
    expect(screen.getByText('加入行事曆').closest('li')?.getAttribute('data-state')).toBe('done');
    expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
    expect(readPersonalImports(localScope)).toEqual([receiptFor(card).record]);
    expect(readTodayAgentFollowups(localScope)).toEqual(originalTracking);
    expect(calls.filter(call => call.action === 'reconcile').map(call => call.body)).toEqual([{
      schoolId: 'pu', conversationId: 'original-chat-conversation', token: card.token, args: card.args,
    }]);
    expect(calls.filter(call => call.action === 'followup' && call.body.token === card.token)).toEqual([]);
    expect(actions().filter(action => action === 'followup')).toHaveLength(24);
    expect(actions()).not.toContain('confirm');
    expect(actions()).not.toContain('plan');
    expect(screen.queryByRole('alert')).toBeNull();
  });

it('explicitly retries an absent legacy ordinary event at full capacity and classifies only its verified receipt', async () => {
  const stored = await fillTracking();
  const originalTracking = readTodayAgentFollowups(localScope);
  const card = cardFor('legacy-ordinary-calendar-001', 'pu', '原本的一般行程');
  delete card.coursework;
  saveRecovery(card, 'legacy-chat-conversation');
  const { calls, actions } = api(card, call => {
    if (call.action === 'reconcile') return json(checkFor(card, 'absent', true));
    if (call.action === 'confirm') return json(receiptFor(card));
    if (call.action === 'followup') return json(call.body.token === card.token
      ? followupFor(card, { status: 'not_coursework', task: null, source: null, calendar: 'unavailable' })
      : followupFor(stored.find(item => item.token === call.body.token)!));
  });
  render(<TodayAgent {...props} tasks={[]} />);
  const retry = await screen.findByRole('button', { name: '重試原確認' });
  await waitFor(() => expect((retry as HTMLButtonElement).disabled).toBe(false));
  expect(actions()).not.toContain('confirm');
  expect(calls.filter(call => call.action === 'followup' && call.body.token === card.token)).toEqual([]);
  expect(readAssistantExecutionJournal(journalScope)).toHaveLength(1);

  fireEvent.click(retry);
  fireEvent.click(retry);
  await screen.findByRole('link', { name: '開啟這筆行程' });
  await waitFor(() => expect((screen.getByRole('button', { name: '更新安排狀態' }) as HTMLButtonElement).disabled).toBe(false));
  expect(calls.filter(call => call.action === 'confirm').map(call => call.body)).toEqual([{
    schoolId: 'pu', conversationId: 'legacy-chat-conversation', token: card.token, args: card.args,
  }]);
  expect(calls.filter(call => call.action === 'followup' && call.body.token === card.token).map(call => call.body))
    .toEqual([{ schoolId: 'pu', issuedContext: context, conversationId: 'legacy-chat-conversation',
      token: card.token, args: card.args }]);
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readPersonalImports(localScope)).toEqual([receiptFor(card).record]);
  expect(readTodayAgentFollowups(localScope)).toEqual(originalTracking);
  expect(actions()).not.toContain('plan');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('classifies legacy coursework from its original chat proof and resumes the existing tracker without a new write', async () => {
  const card = cardFor('legacy-study-calendar-001');
  delete card.coursework;
  saveRecovery(card, 'legacy-study-conversation');
  const { calls, actions } = api(card, call => call.action === 'reconcile' ? json(receiptFor(card, true)) : undefined);
  render(<TodayAgent {...props} />);
  const taskLink = await screen.findByRole('link', { name: `查看「${urgent.title}」的作業` });
  await waitFor(() => expect((screen.getByRole('button', { name: '更新安排狀態' }) as HTMLButtonElement).disabled).toBe(false));
  expect(taskLink.getAttribute('href')).toBe('/classroom/course/course-a#assignment-task-urgent');
  expect(screen.getByText('已安排')).toBeTruthy();
  expect(readTodayAgentFollowups(localScope)).toMatchObject([{ issuedContext: context,
    conversationId: 'legacy-study-conversation', card: { token: card.token, mutationId: card.mutationId, args: card.args } }]);
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readPersonalImports(localScope)).toEqual([receiptFor(card).record]);
  // Classification, the newly saved proof, and initial tracking each read once;
  // the writer's own notification does not queue a fourth refresh.
  expect(actions()).toEqual(['reconcile', 'followup', 'followup', 'followup']);
  for (const call of calls.filter(call => call.action === 'followup'))
    expect(call.body).toEqual({ schoolId: 'pu', issuedContext: context, conversationId: 'legacy-study-conversation',
      token: card.token, args: card.args });
});

it('rejects an explicitly non-coursework plan but accepts an older plan with no hint after an explicit retry', async () => {
  const card = cardFor();
  let olderResponse = false;
  let journalAtDispatch: ReturnType<typeof readAssistantExecutionJournal> = [];
  const { actions } = api(card, call => {
    if (call.action === 'plan' && call.body.routeToken) {
      const responseCard = { ...card };
      if (olderResponse) delete responseCard.coursework;
      else responseCard.coursework = false;
      return json(replyFor(responseCard));
    }
    if (call.action === 'confirm') {
      journalAtDispatch = readAssistantExecutionJournal(journalScope);
      return json(receiptFor(card));
    }
  });
  render(<TodayAgent {...props} />);
  expect((await screen.findByRole('alert')).textContent).toContain('安排內容無法核對，沒有送出任何操作');
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
  expect(actions()).toEqual(['plan', 'plan']);
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readPersonalImports(localScope)).toEqual([]);
  expect(readTodayAgentFollowups(localScope)).toEqual([]);

  olderResponse = true;
  fireEvent.click(screen.getByRole('button', { name: '替「資料結構作業」找 30 分鐘準備時間' }));
  const confirm = await findConfirmation();
  expect(actions()).toEqual(['plan', 'plan', 'plan', 'plan']);
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readPersonalImports(localScope)).toEqual([]);
  fireEvent.click(confirm);
  await screen.findByText('已安排');
  expect(journalAtDispatch).toMatchObject([{ card: { mutationId: card.mutationId, coursework: true } }]);
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readPersonalImports(localScope)).toEqual([receiptFor(card).record]);
  expect(readTodayAgentFollowups(localScope)).toHaveLength(1);
  expect(actions()).toEqual(['plan', 'plan', 'plan', 'plan', 'confirm', 'followup']);
});

it('leaves a damaged recovery journal intact and never starts planning or execution', async () => {
  saveRecovery(cardFor());
  const key = sessionStorage.key(0)!;
  sessionStorage.setItem(key, '{damaged-recovery');
  const { actions } = api();
  render(<TodayAgent {...props} />);
  expect((await screen.findByRole('alert')).textContent).toContain('待核對的行程紀錄無法確認');
  expect(actions()).toEqual([]);
  expect(sessionStorage.getItem(key)).toBe('{damaged-recovery');
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
  expect(readPersonalImports(localScope)).toEqual([]);
});

it('keeps the verified action in recovery when local storage fails and later repairs it read-only', async () => {
  const card = cardFor();
  const { actions } = api(card, call => {
    if (call.action === 'confirm') return json(receiptFor(card));
    if (call.action === 'reconcile') return json(receiptFor(card, true));
  });
  render(<TodayAgent {...props} />);
  const confirm = await findConfirmation();
  const original = localStorage.setItem;
  const failure = vi.spyOn(localStorageMethods(), 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
    if (this === localStorage && key === personalImportsStorageKey(localScope)) throw new Error('Storage full');
    return original.call(this, key, value);
  });
  fireEvent.click(confirm);
  const retry = await screen.findByRole('button', { name: '重新核對並更新此裝置' });
  expect(screen.getByText(/帳號中已儲存，此裝置尚未更新/)).toBeTruthy();
  expect(readPersonalImports(localScope)).toEqual([]);
  expect(readAssistantExecutionJournal(journalScope)).toHaveLength(1);
  expect(actions()).toEqual(['plan', 'plan', 'confirm']);
  failure.mockRestore();
  fireEvent.click(retry);
  await screen.findByRole('link', { name: `查看「${urgent.title}」的行程` });
  expect(actions()).toEqual(['plan', 'plan', 'confirm', 'reconcile', 'followup']);
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readPersonalImports(localScope)).toHaveLength(1);
});

it.each(['account', 'school'] as const)('ignores a late plan after switching %s', async (changed) => {
  const card = cardFor();
  const delayed = deferred<Response>();
  const { calls, actions } = api(card, call => call.action === 'plan' && call.body.routeToken ? delayed.promise : undefined);
  const view = render(<TodayAgent {...props} />);
  await waitFor(() => expect(actions()).toEqual(['plan', 'plan']));
  if (changed === 'school') environment.schoolId = 'nthu';
  view.rerender(<TodayAgent {...props} accountId={changed === 'account' ? 'bob' : accountId} tasks={[]} />);
  expect(calls[1].signal?.aborted).toBe(true);
  await act(async () => delayed.resolve(json(replyFor(card))));
  await screen.findByText('目前讀到的課程沒有待安排的作業或測驗。');
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
  expect(readPersonalImports(localScope)).toEqual([]);
  expect(actions()).toEqual(['plan', 'plan']);
});

it.each(['account', 'school'] as const)('keeps the original recovery record and ignores a late receipt after switching %s', async (changed) => {
  const card = cardFor();
  const delayed = deferred<Response>();
  const { calls, actions } = api(card, call => call.action === 'confirm' ? delayed.promise : undefined);
  const view = render(<TodayAgent {...props} />);
  fireEvent.click(await findConfirmation());
  await waitFor(() => expect(actions()).toEqual(['plan', 'plan', 'confirm']));
  if (changed === 'school') environment.schoolId = 'nthu';
  view.rerender(<TodayAgent {...props} accountId={changed === 'account' ? 'bob' : accountId} tasks={[]} />);
  expect(calls[2].signal?.aborted).toBe(true);
  await act(async () => delayed.resolve(json(receiptFor(card))));
  expect(screen.queryByText('已核對並加入個人行事曆')).toBeNull();
  expect(readPersonalImports(localScope)).toEqual([]);
  expect(readPersonalImports({ owner: changed === 'account' ? 'platform:bob' : localScope.owner,
    schoolId: changed === 'school' ? 'nthu' : 'pu' })).toEqual([]);
  expect(readAssistantExecutionJournal(journalScope)).toHaveLength(1);
  expect(actions()).toEqual(['plan', 'plan', 'confirm']);
});

it('adopts an operation added by another surface before planning instead of creating a new proposal', async () => {
  const prior = cardFor('prior-calendar-001', 'pu', '先前安排');
  const { actions } = api();
  const view = render(<TodayAgent {...props} tasks={[]} />);
  await screen.findByText('目前讀到的課程沒有待安排的作業或測驗。');
  saveRecovery(prior);
  view.rerender(<TodayAgent {...props} />);
  await screen.findByRole('heading', { name: '先前安排' });
  expect(screen.getByRole('alert').textContent).toContain('另一次安排還有結果待核對');
  expect(actions()).toEqual([]);
  expect(readAssistantExecutionJournal(journalScope)).toHaveLength(1);
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
});

it('does not confirm a displayed preview when another surface has added an unresolved operation', async () => {
  const { actions } = api();
  render(<TodayAgent {...props} />);
  const confirm = await findConfirmation();
  saveRecovery(cardFor('other-calendar-001', 'pu', '另一次安排'));
  fireEvent.click(confirm);
  await screen.findByRole('heading', { name: '另一次安排' });
  expect(actions()).toEqual(['plan', 'plan']);
  expect(readAssistantExecutionJournal(journalScope)).toHaveLength(1);
  expect(readPersonalImports(localScope)).toEqual([]);
});

it('rechecks shared recovery after waiting for a local lock and blocks the pending confirmation', async () => {
  const { actions } = api();
  render(<TodayAgent {...props} />);
  const confirm = await findConfirmation();
  let grant: (() => void) | undefined;
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: (_key: string, action: () => unknown) => new Promise((resolve, reject) => {
      grant = () => { void Promise.resolve().then(action).then(resolve, reject); };
    }),
  } });
  fireEvent.click(confirm);
  await waitFor(() => expect(grant).toBeDefined());
  saveRecovery(cardFor('concurrent-calendar-001', 'pu', '等待期間另一筆安排'));
  await act(async () => grant!());
  await screen.findByRole('heading', { name: '等待期間另一筆安排' });
  expect(actions()).toEqual(['plan', 'plan']);
  expect(readAssistantExecutionJournal(journalScope)).toHaveLength(1);
  expect(readPersonalImports(localScope)).toEqual([]);
});

it('discards an expired, never-dispatched preview locally so a new arrangement remains possible', async () => {
  const { actions } = api();
  render(<TodayAgent {...props} />);
  const confirm = await findConfirmation();
  vi.mocked(Date.now).mockReturnValue(now.getTime() + 300001);
  fireEvent.click(confirm);
  await act(async () => {});
  expect(actions()).toEqual(['plan', 'plan']);
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readPersonalImports(localScope)).toEqual([]);
  const cancel = screen.queryByRole('button', { name: '取消' });
  if (cancel) fireEvent.click(cancel);
  const planButton = screen.getByRole('button', { name: `替「${urgent.title}」找 30 分鐘準備時間` });
  await waitFor(() => expect((planButton as HTMLButtonElement).disabled).toBe(false));
  expect(actions()).toEqual(['plan', 'plan']);
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  fireEvent.click(planButton);
  await findConfirmation();
  expect(actions().filter(action => action === 'plan').length).toBeGreaterThan(2);
  expect(actions().some(action => action === 'confirm' || action === 'cancel')).toBe(false);
});

it('limits automatic previews across remounts to one every 15 minutes for the same scope', async () => {
  const { actions } = api();
  const first = render(<TodayAgent {...props} />);
  await findConfirmation();
  first.unmount();
  const second = render(<TodayAgent {...props} />);
  const planButton = await screen.findByRole('button', { name: `替「${urgent.title}」找 30 分鐘準備時間` });
  await waitFor(() => expect((planButton as HTMLButtonElement).disabled).toBe(false));
  await act(async () => {});
  expect(actions()).toEqual(['plan', 'plan']);
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
  second.unmount();
  vi.mocked(Date.now).mockReturnValue(now.getTime() + 15 * 60000 + 1);
  render(<TodayAgent {...props} now={new Date(Date.now())} />);
  await findConfirmation();
  expect(actions()).toEqual(['plan', 'plan', 'plan', 'plan']);
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
});

it('allows an explicit plan for a loaded task while other task sources are unavailable', async () => {
  const { actions } = api();
  render(<TodayAgent {...props} error="部分課程資料尚未讀到，請重試。" />);
  const button = await screen.findByRole('button', { name: `替「${urgent.title}」找 30 分鐘準備時間` });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  expect(actions()).toEqual([]);
  fireEvent.click(button);
  await findConfirmation();
  expect(actions()).toEqual(['plan', 'plan']);
  expect(screen.getByRole('alert').textContent).toContain('部分課程資料尚未讀到');
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readPersonalImports(localScope)).toEqual([]);
});

it('remembers a verified task after remount and a new login without preparing or writing it again', async () => {
  const card = cardFor();
  const { calls, actions } = api(card, call => call.action === 'confirm' ? json(receiptFor(card)) : undefined);
  const first = render(<TodayAgent {...props} />);
  fireEvent.click(await findConfirmation());
  await screen.findByRole('link', { name: `查看「${urgent.title}」的行程` });
  expect(readTodayAgentFollowups(localScope)).toHaveLength(1);
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  first.unmount();
  sessionStorage.clear();
  vi.mocked(Date.now).mockReturnValue(now.getTime() + 20 * 60000);
  render(<TodayAgent {...props} context={'b'.repeat(43)} now={new Date(Date.now())} />);
  await screen.findByRole('link', { name: `查看「${urgent.title}」的行程` });
  expect(screen.queryByRole('button', { name: `替「${urgent.title}」找 30 分鐘準備時間` })).toBeNull();
  expect(actions().filter(action => action === 'plan')).toHaveLength(2);
  expect(actions().filter(action => action === 'confirm')).toHaveLength(1);
  expect(calls.at(-1)?.body).toMatchObject({ issuedContext: context, conversationId: 'home-conversation', token: card.token });
});

it('checks existing arrangements before automatically preparing the next unarranged task', async () => {
  const original = cardFor();
  await saveTracking(original);
  const next = cardFor('second-calendar-002', 'pu', '複習測驗：英文測驗');
  const { calls, actions } = api(next, call => call.action === 'followup' ? json(followupFor(original)) : undefined);
  render(<TodayAgent {...props} tasks={[urgent, later]} />);
  await findConfirmation();
  expect(actions()).toEqual(['followup', 'plan', 'plan']);
  expect(calls[1].body.task).toEqual({ workspaceId: later.courseId, taskId: later.id, kind: later.kind });
  expect(readTodayAgentFollowups(localScope)).toHaveLength(1);
  expect(readPersonalImports(localScope)).toEqual([]);
});

it('keeps an authenticated but unavailable task tracked while allowing a different task to be planned', async () => {
  const original = cardFor();
  await saveTracking(original);
  const next = cardFor('second-calendar-002', 'pu', '複習測驗：英文測驗');
  const { calls, actions } = api(next, call => call.action === 'followup'
    ? json(followupFor(original, { status: 'unavailable', source: null })) : undefined);
  render(<TodayAgent {...props} tasks={[urgent, later]} />);
  await findConfirmation();
  expect(screen.getByText('最新狀態尚未確認')).toBeTruthy();
  expect(screen.queryByRole('button', { name: `替「${urgent.title}」找 30 分鐘準備時間` })).toBeNull();
  expect(actions()).toEqual(['followup', 'plan', 'plan']);
  expect(calls[1].body.task).toEqual({ workspaceId: later.courseId, taskId: later.id, kind: later.kind });
  expect(readTodayAgentFollowups(localScope)).toHaveLength(1);
  expect(readPersonalImports(localScope)).toEqual([]);
});

it('removes stale display rows after another tab retires the corresponding tracking proof', async () => {
  const card = cardFor();
  await saveTracking(card);
  const { actions } = api(card);
  render(<TodayAgent {...props} error="部分課程資料尚未讀到，請重試。" />);
  await screen.findByText('已安排');
  localStorage.removeItem(todayAgentFollowupStorageKey(localScope));
  fireEvent(window, new StorageEvent('storage', { key: todayAgentFollowupStorageKey(localScope), storageArea: localStorage }));
  const button = await screen.findByRole('button', { name: `替「${urgent.title}」找 30 分鐘準備時間` });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  expect(screen.queryByText('已安排')).toBeNull();
  expect(actions()).toEqual(['followup']);
  expect(readTodayAgentFollowups(localScope)).toEqual([]);
});

it('stops before requesting a new plan when tracking is already at capacity', async () => {
  const stored = Array.from({ length: 24 }, (_, index) => cardFor('stored-calendar-' + index));
  await Promise.all(stored.map(card => saveTracking(card)));
  const { actions } = api(cardFor(), call => call.action === 'followup'
    ? json(followupFor(stored.find(card => card.token === call.body.token)!)) : undefined);
  render(<TodayAgent {...props} tasks={[later]} />);
  expect((await screen.findByRole('alert')).textContent).toContain('24 筆');
  expect(actions()).toEqual(Array.from({ length: 24 }, () => 'followup'));
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readPersonalImports(localScope)).toEqual([]);
});

it('rechecks same-tab tracking capacity before dispatching a preview that was already prepared', async () => {
  const stored = Array.from({ length: 24 }, (_, index) => cardFor('stored-calendar-' + index));
  await Promise.all(stored.slice(0, 23).map(card => saveTracking(card)));
  const { actions } = api(cardFor(), call => call.action === 'followup'
    ? json(followupFor(stored.find(card => card.token === call.body.token)!, {
      task: { workspaceId: later.courseId, taskId: later.id, kind: 'quiz' },
      source: { title: later.title, courseName: later.courseName, dueAt: later.dueAt!, state: 'open', submitted: false },
    })) : undefined);
  render(<TodayAgent {...props} />);
  await findConfirmation();
  await act(async () => { await saveTracking(stored[23]); });
  await waitFor(() => expect(actions().filter(action => action === 'followup')).toHaveLength(47));
  await waitFor(() => expect((screen.getByRole('button', { name: '確認' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: '確認' }));
  await screen.findByText(/這部裝置已保留 24 筆安排追蹤/);
  expect(actions().filter(action => action === 'confirm')).toEqual([]);
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readPersonalImports(localScope)).toEqual([]);
});

it.each([
  ['source_changed', '作業內容或期限有變更'],
  ['submitted', '作業已繳交'],
  ['conflict', '準備時間與最新安排重疊'],
  ['elapsed', '準備時間已結束'],
] as const)('reads %s on return to the foreground without any write', async (status, text) => {
  const card = cardFor();
  await saveTracking(card);
  let changed = false;
  const { actions } = api(card, call => {
    if (call.action !== 'followup') return;
    const source = followupFor(card).source!;
    return json(changed ? followupFor(card, { status,
      source: { ...source, ...(status === 'submitted' ? { submitted: true } : {}),
        ...(status === 'source_changed' ? { dueAt: '2026-11-13T13:30:00+08:00' } : {}) },
      ...(status === 'elapsed' ? { checkedAt: '2026-11-13T07:00:00.000Z' } : {}) }) : followupFor(card));
  });
  render(<TodayAgent {...props} />);
  await screen.findByText('已安排');
  changed = true;
  vi.mocked(Date.now).mockReturnValue(now.getTime() + 60001);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  fireEvent.focus(window);
  await screen.findByText(text);
  expect(actions()).toEqual(['followup', 'followup']);
  expect(readTodayAgentFollowups(localScope)).toHaveLength(1);
  expect(readPersonalImports(localScope)).toEqual([]);
  if (status === 'elapsed') expect(screen.queryByText('作業已繳交')).toBeNull();
  fireEvent.focus(window);
  await act(async () => {});
  expect(actions()).toEqual(['followup', 'followup']);
});

it('keeps unread tracking evidence and permits an explicit read retry without starting a new plan', async () => {
  const card = cardFor();
  await saveTracking(card);
  let unavailable = true;
  const { actions } = api(card, call => call.action === 'followup' && unavailable
    ? Promise.reject(new TypeError('Source read disconnected')) : undefined);
  render(<TodayAgent {...props} />);
  expect((await screen.findByRole('alert')).textContent).toContain('部分已安排事項暫時無法核對');
  const find = screen.getByRole('button', { name: `替「${urgent.title}」找 30 分鐘準備時間` }) as HTMLButtonElement;
  expect(find.disabled).toBe(true);
  expect(readTodayAgentFollowups(localScope)).toHaveLength(1);
  unavailable = false;
  fireEvent.click(screen.getByRole('button', { name: '重新確認資料' }));
  await screen.findByText('已安排');
  expect(actions()).toEqual(['followup', 'followup']);
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
});

it('does not clear recovery until the verified arrangement has durable follow-up evidence', async () => {
  const card = cardFor();
  const { actions } = api(card, call => ['confirm', 'reconcile'].includes(call.action) ? json(receiptFor(card)) : undefined);
  render(<TodayAgent {...props} />);
  const confirm = await findConfirmation();
  const original = localStorage.setItem;
  const failure = vi.spyOn(localStorageMethods(), 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
    if (this === localStorage && key === todayAgentFollowupStorageKey(localScope)) throw new Error('Tracking storage full');
    return original.call(this, key, value);
  });
  fireEvent.click(confirm);
  const retry = await screen.findByRole('button', { name: '重新核對結果' });
  expect(screen.queryByText(/此裝置尚未更新/)).toBeNull();
  expect(screen.getAllByText('行程已核對，但這部裝置尚未保留追蹤紀錄；請重新核對結果，避免重複安排。')).not.toHaveLength(0);
  expect(readPersonalImports(localScope)).toHaveLength(1);
  expect(readAssistantExecutionJournal(journalScope)).toHaveLength(1);
  expect(readTodayAgentFollowups(localScope)).toEqual([]);
  failure.mockRestore();
  fireEvent.click(retry);
  await screen.findByText('已安排');
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readTodayAgentFollowups(localScope)).toHaveLength(1);
  expect(actions().filter(action => action === 'confirm')).toHaveLength(1);
});

it.each(['account', 'school'] as const)('ignores a late follow-up after switching %s', async changed => {
  const card = cardFor();
  await saveTracking(card);
  const delayed = deferred<Response>();
  const { calls, actions } = api(card, call => call.action === 'followup' ? delayed.promise : undefined);
  const view = render(<TodayAgent {...props} />);
  await waitFor(() => expect(actions()).toEqual(['followup']));
  if (changed === 'school') environment.schoolId = 'nthu';
  view.rerender(<TodayAgent {...props} accountId={changed === 'account' ? 'bob' : accountId} tasks={[]} />);
  expect(calls[0].signal?.aborted).toBe(true);
  await act(async () => delayed.resolve(json(followupFor(card))));
  expect(screen.queryByText(urgent.title)).toBeNull();
  expect(screen.queryByText('已安排')).toBeNull();
  expect(readTodayAgentFollowups(localScope)).toHaveLength(1);
  expect(readTodayAgentFollowups({ owner: changed === 'account' ? 'platform:bob' : localScope.owner,
    schoolId: changed === 'school' ? 'nthu' : 'pu' })).toEqual([]);
});

it.each(['same tab', 'another tab'])('withdraws an unsent duplicate preview when %s finishes the same task', async origin => {
  const current = cardFor(), completed = cardFor('other-tab-calendar-002');
  // Obtain the exact persisted proof before mounting. A foreign tab changes
  // storage and raises StorageEvent here; it cannot also emit a local event.
  await saveTracking(completed);
  const externalProof = localStorage.getItem(todayAgentFollowupStorageKey(localScope))!;
  localStorage.clear();
  const { actions } = api(current, call => call.action === 'followup' ? json(followupFor(completed)) : undefined);
  render(<TodayAgent {...props} />);
  await findConfirmation();
  if (origin === 'same tab') await act(async () => { await saveTracking(completed); });
  else {
    localStorage.setItem(todayAgentFollowupStorageKey(localScope), externalProof);
    fireEvent(window, new StorageEvent('storage', { key: todayAgentFollowupStorageKey(localScope), storageArea: localStorage }));
  }
  await screen.findByText('已安排');
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
  expect(actions()).toEqual(['plan', 'plan', 'followup']);
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
});

it.each([
  ['nuni', 'same tab'], ['nuni', 'storage'], ['nuni', 'focus'],
  ['tronclass', 'same tab'], ['tronclass', 'storage'], ['tronclass', 'focus'],
] as const)('withdraws a %s preview after tasks load and a late proof arrives through %s', async (source, origin) => {
  const task: TodayAgentTask = source === 'tronclass' ? schoolTask : { ...urgent, courseId: reviewedWorkspace };
  const identity = task.studyTarget ?? { workspaceId: task.courseId, taskId: task.id, kind: 'assignment' as const };
  const current = cardFor(), completed = { ...cardFor('late-stored-calendar-002'),
    args: { ...cardFor().args, startTime: '15:00', endTime: '15:30' } };
  await saveTracking(completed);
  const proof = localStorage.getItem(todayAgentFollowupStorageKey(localScope))!;
  localStorage.clear();
  const { actions } = api(current, call => {
    if (call.action === 'workspace-course') return json(directoryReceipt(String(call.body.workspaceId), 'pu'));
    if (call.action === 'followup') return json(followupFor(completed, { task: identity,
      event: parseAssistantCalendarEvent(completed.args) }));
  });
  // Home mounts its scoped observer before the asynchronously reviewed source is available.
  const view = render(<TodayAgent {...props} compact tasks={[]} />);
  await act(async () => {});
  view.rerender(<TodayAgent {...props} compact tasks={[task]} />);
  await findConfirmation();
  if (origin === 'same tab') await act(async () => { await saveTracking(completed); });
  else {
    localStorage.setItem(todayAgentFollowupStorageKey(localScope), proof);
    if (origin === 'storage')
      fireEvent(window, new StorageEvent('storage', { key: todayAgentFollowupStorageKey(localScope), storageArea: localStorage }));
    else {
      vi.mocked(Date.now).mockReturnValue(now.getTime() + 60001);
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
      fireEvent.focus(window);
    }
  }
  await screen.findByText('這件課務已有安排，已撤下尚未送出的預覽。請查看原安排的最新狀態。');
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
  expect(actions().filter(action => action === 'plan')).toHaveLength(2);
  expect(actions().filter(action => action === 'followup')).toHaveLength(1);
  expect(actions()).not.toContain('confirm');
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readTodayAgentFollowups(localScope)).toHaveLength(1);
});

it.each(['nuni', 'tronclass'] as const)('rechecks %s task tracking before retrying an already-dispatched confirmation', async source => {
  const task: TodayAgentTask = source === 'tronclass' ? schoolTask : { ...urgent, courseId: reviewedWorkspace };
  const identity = task.studyTarget ?? { workspaceId: task.courseId, taskId: task.id, kind: 'assignment' as const };
  const current = cardFor(), completed = cardFor('concurrent-verified-calendar-002');
  const { actions } = api(current, call => {
    if (call.action === 'workspace-course') return json(directoryReceipt(String(call.body.workspaceId), 'pu'));
    if (call.action === 'confirm') return Promise.reject(new TypeError('Connection lost after dispatch'));
    if (call.action === 'reconcile') return json(checkFor(current, 'absent', true));
    if (call.action === 'followup') return json(followupFor(completed, { task: identity }));
  });
  render(<TodayAgent {...props} compact tasks={[task]} />);
  fireEvent.click(await findConfirmation());
  await screen.findByRole('button', { name: '重試原確認' });
  await act(async () => { await saveTracking(completed); });
  await screen.findByText('已安排');
  // Its journal must remain reconcilable, so a dispatched card cannot be discarded as a draft.
  const retry = screen.getByRole('button', { name: '重試原確認' });
  await waitFor(() => expect((retry as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(retry);
  await screen.findByText('這件課務已有安排，請先核對原行程，避免重複新增。');
  expect(actions().filter(action => action === 'confirm')).toHaveLength(1);
  expect(actions().filter(action => action === 'reconcile')).toHaveLength(1);
  expect(readAssistantExecutionJournal(journalScope)).toHaveLength(1);
  expect(readTodayAgentFollowups(localScope)).toHaveLength(1);
  expect(readPersonalImports(localScope)).toEqual([]);
});

it('withdraws a valid current-binding recovery when an unresolved earlier-binding proof arrives late', async () => {
  const original = elapsedCard(), replacement = cardFor('rebound-replacement-calendar-001');
  const previousBinding = cardFor('earlier-binding-calendar-002');
  const rebound: TodayAgentTask = { ...schoolTask, studyTarget: { ...schoolTask.studyTarget!, revision: 'b'.repeat(32) } };
  await saveTracking(original);
  const { actions } = api(replacement, call => call.action === 'followup'
    ? json(call.body.token === original.token
      ? followupFor(original, { task: rebound.studyTarget!, status: 'elapsed' })
      : followupFor(previousBinding, { task: schoolTask.studyTarget!, status: 'unavailable', source: null, calendar: 'matching' }))
    : undefined);
  const view = render(<TodayAgent {...props} compact tasks={[]} />);
  await screen.findByText('準備時間已結束');
  view.rerender(<TodayAgent {...props} compact tasks={[rebound]} />);
  fireEvent.click(await screen.findByRole('button', { name: recoveryButtonName }));
  await findConfirmation();
  await act(async () => { await saveTracking(previousBinding); });
  await screen.findByText('這件課務已有安排，已撤下尚未送出的預覽。請查看原安排的最新狀態。');
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
  expect(actions()).not.toContain('confirm');
  expect(actions().filter(action => action === 'plan')).toHaveLength(2);
  expect(readTodayAgentFollowups(localScope)).toHaveLength(2);
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
});

it('queues proofs added by another tab while the initial follow-up is still loading', async () => {
  const original = cardFor(), additional = cardFor('other-tab-calendar-002');
  await saveTracking(original);
  await saveTracking(additional);
  const externalProofs = localStorage.getItem(todayAgentFollowupStorageKey(localScope))!;
  localStorage.clear();
  await saveTracking(original);
  const delayed = deferred<Response>();
  let initial = true;
  const { actions } = api(original, call => {
    if (call.action !== 'followup') return;
    if (initial) { initial = false; return delayed.promise; }
    return json(call.body.token === original.token ? followupFor(original) : followupFor(additional, {
      task: { workspaceId: later.courseId, taskId: later.id, kind: 'quiz' },
      source: { title: later.title, courseName: later.courseName, dueAt: later.dueAt!, state: 'open', submitted: false },
    }));
  });
  render(<TodayAgent {...props} tasks={[urgent, later]} />);
  await waitFor(() => expect(actions()).toEqual(['followup']));
  localStorage.setItem(todayAgentFollowupStorageKey(localScope), externalProofs);
  fireEvent(window, new StorageEvent('storage', { key: todayAgentFollowupStorageKey(localScope), storageArea: localStorage }));
  await act(async () => delayed.resolve(json(followupFor(original))));
  await screen.findByRole('link', { name: `查看「${later.title}」的行程` });
  expect(actions()).toEqual(['followup', 'followup', 'followup']);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
  expect(readTodayAgentFollowups(localScope)).toHaveLength(2);
});

it('retains a damaged tracking history and never treats it as no previous arrangements', async () => {
  const key = todayAgentFollowupStorageKey(localScope);
  localStorage.setItem(key, '{damaged');
  const { actions } = api();
  render(<TodayAgent {...props} />);
  expect((await screen.findByRole('alert')).textContent).toContain('安排追蹤紀錄無法核對');
  expect(actions()).toEqual([]);
  expect(localStorage.getItem(key)).toBe('{damaged');
});

it.each([false, undefined])('shows the task agent with an old or missing assistant setting (%s)', async enabled => {
  environment.enabled = enabled as boolean;
  const { actions } = api();
  render(<TodayAgent {...props} />);
  await findConfirmation();
  expect(actions()).toEqual(['plan', 'plan']);
});

it.each(['malformed', 'duplicate'])('shows valid tracking beside %s evidence without removing proofs or enabling writes', async kind => {
  const card = cardFor();
  await saveTracking(card);
  const key = todayAgentFollowupStorageKey(localScope);
  const stored = JSON.parse(localStorage.getItem(key)!);
  stored.entries.unshift({ ...stored.entries[0], ...(kind === 'malformed' ? { issuedContext: 'invalid-old-context' } : {}) });
  const original = JSON.stringify(stored);
  localStorage.setItem(key, original);
  const { actions } = api(card);
  render(<TodayAgent {...props} tasks={[urgent, later]} />);
  await screen.findByText('已安排');
  expect(screen.getByText(later.title)).toBeTruthy();
  expect((screen.getByRole('button', { name: `替「${later.title}」找 30 分鐘準備時間` }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole('alert').textContent).toContain('部分已安排事項暫時無法核對');
  expect(actions()).toEqual(['followup']);
  expect(localStorage.getItem(key)).toBe(original);
});

it('keeps a healthy arrangement visible when another proof is rejected by the server', async () => {
  const bad = cardFor('old-proof-001');
  const good = cardFor('valid-proof-002');
  await saveTracking(bad);
  await saveTracking(good);
  const { actions } = api(good, call => call.action === 'followup' && call.body.token === bad.token
    ? json({ error: 'CONFIRMATION_INVALID' }, 409) : undefined);
  render(<TodayAgent {...props} />);
  await screen.findByText('已安排');
  expect(screen.getByRole('alert').textContent).toContain('部分已安排事項暫時無法核對');
  expect(actions()).toEqual(['followup', 'followup']);
  expect(readTodayAgentFollowups(localScope)).toHaveLength(2);
});

it.each(['identity', 'revision', 'campus'] as const)('rejects a school task with mismatched %s before requesting a plan', async mismatch => {
  if (mismatch === 'campus') environment.schoolId = 'nthu';
  const candidate: TodayAgentTask = { ...schoolTask,
    ...(mismatch === 'identity' ? { id: '52' } : {}),
    studyTarget: { ...schoolTask.studyTarget!,
      ...(mismatch === 'revision' ? { revision: 'invalid' } : {}) },
  };
  const { actions } = api();
  const view = render(<TodayAgent {...props} compact tasks={[candidate]} />);
  await waitFor(() => expect(view.container.textContent).toBe(''));
  expect(actions()).toEqual([]);
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
});

it('withdraws an unconfirmed school proposal immediately when the binding revision changes', async () => {
  const { calls, actions } = api();
  const view = render(<TodayAgent {...props} compact tasks={[schoolTask]} />);
  await screen.findByRole('button', { name: '確認' });
  const rebound: TodayAgentTask = { ...schoolTask,
    studyTarget: { ...schoolTask.studyTarget!, revision: 'b'.repeat(32) } };
  view.rerender(<TodayAgent {...props} compact tasks={[rebound]} />);
  await waitFor(() => expect(screen.queryByRole('button', { name: '確認' })).toBeNull());
  expect((await screen.findByRole('link', { name: '查看這份作業' })).getAttribute('href'))
    .toBe('/tronclass?campus=pu&courseId=12&homeworkId=51&revision=' + 'b'.repeat(32));
  expect(calls.filter(call => call.action === 'plan')).toHaveLength(2);
  expect(actions()).not.toContain('confirm');
  expect(readPersonalImports(localScope)).toEqual([]);
});

it.each(['matching', 'missing'] as const)('rechecks an earlier school binding and only permits a new plan when its calendar is %s', async calendar => {
  const original = cardFor('prior-binding-calendar-01');
  await saveTracking(original);
  const replacement = cardFor('new-binding-calendar-001');
  const { calls, actions } = api(replacement, call => call.action === 'followup'
    ? json(followupFor(original, { task: schoolTask.studyTarget!, status: 'unavailable', source: null, calendar }))
    : undefined);
  const rebound: TodayAgentTask = { ...schoolTask,
    studyTarget: { ...schoolTask.studyTarget!, revision: 'b'.repeat(32) } };
  render(<TodayAgent {...props} compact tasks={[rebound]} />);
  if (calendar === 'matching') {
    await screen.findByText('這份作業有一筆先前連線的安排，請先查看原行程。');
    expect(calls.filter(call => call.action === 'plan')).toHaveLength(0);
    expect((screen.getByRole('button', { name: '替「資料結構作業」找 30 分鐘準備時間' }) as HTMLButtonElement).disabled).toBe(true);
  } else {
    await screen.findByRole('button', { name: '確認' });
    expect(calls.filter(call => call.action === 'plan').map(call => call.body.task))
      .toEqual([rebound.studyTarget, rebound.studyTarget]);
  }
  expect(actions()).not.toContain('confirm');
});


it.each([
  ['nuni', 'same tab'], ['nuni', 'storage'], ['nuni', 'focus'],
  ['tronclass', 'same tab'], ['tronclass', 'storage'], ['tronclass', 'focus'],
] as const)('withdraws a %s preview after tasks load and a late proof arrives through %s', async (source, origin) => {
  const task: TodayAgentTask = source === 'tronclass' ? schoolTask : { ...urgent, courseId: reviewedWorkspace };
  const identity = task.studyTarget ?? { workspaceId: task.courseId, taskId: task.id, kind: 'assignment' as const };
  const current = cardFor(), completed = { ...cardFor('late-stored-calendar-002'),
    args: { ...cardFor().args, startTime: '15:00', endTime: '15:30' } };
  await saveTracking(completed);
  const proof = localStorage.getItem(todayAgentFollowupStorageKey(localScope))!;
  localStorage.clear();
  const { actions } = api(current, call => {
    if (call.action === 'workspace-course') return json(directoryReceipt(String(call.body.workspaceId), 'pu'));
    if (call.action === 'followup') return json(followupFor(completed, { task: identity,
      event: parseAssistantCalendarEvent(completed.args) }));
  });
  // Home mounts its scoped observer before the asynchronously reviewed source is available.
  const view = render(<TodayAgent {...props} compact tasks={[]} />);
  await act(async () => {});
  view.rerender(<TodayAgent {...props} compact tasks={[task]} />);
  await screen.findByRole('button', { name: '確認' });
  if (origin === 'same tab') await act(async () => { await saveTracking(completed); });
  else {
    localStorage.setItem(todayAgentFollowupStorageKey(localScope), proof);
    if (origin === 'storage')
      fireEvent(window, new StorageEvent('storage', { key: todayAgentFollowupStorageKey(localScope), storageArea: localStorage }));
    else {
      vi.mocked(Date.now).mockReturnValue(now.getTime() + 60001);
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
      fireEvent.focus(window);
    }
  }
  await screen.findByText('這件課務已有安排，已撤下尚未送出的預覽。請查看原安排的最新狀態。');
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
  expect(actions().filter(action => action === 'plan')).toHaveLength(2);
  expect(actions().filter(action => action === 'followup')).toHaveLength(1);
  expect(actions()).not.toContain('confirm');
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readTodayAgentFollowups(localScope)).toHaveLength(1);
});

it.each(['nuni', 'tronclass'] as const)('rechecks %s task tracking before retrying an already-dispatched confirmation', async source => {
  const task: TodayAgentTask = source === 'tronclass' ? schoolTask : { ...urgent, courseId: reviewedWorkspace };
  const identity = task.studyTarget ?? { workspaceId: task.courseId, taskId: task.id, kind: 'assignment' as const };
  const current = cardFor(), completed = cardFor('concurrent-verified-calendar-002');
  const { actions } = api(current, call => {
    if (call.action === 'workspace-course') return json(directoryReceipt(String(call.body.workspaceId), 'pu'));
    if (call.action === 'confirm') return Promise.reject(new TypeError('Connection lost after dispatch'));
    if (call.action === 'reconcile') return json(checkFor(current, 'absent', true));
    if (call.action === 'followup') return json(followupFor(completed, { task: identity }));
  });
  render(<TodayAgent {...props} compact tasks={[task]} />);
  fireEvent.click(await screen.findByRole('button', { name: '確認' }));
  await screen.findByRole('button', { name: '重試原確認' });
  await act(async () => { await saveTracking(completed); });
  await screen.findByText('已安排');
  // Its journal must remain reconcilable, so a dispatched card cannot be discarded as a draft.
  const retry = screen.getByRole('button', { name: '重試原確認' });
  await waitFor(() => expect((retry as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(retry);
  await screen.findByText('這件課務已有安排，請先核對原行程，避免重複新增。');
  expect(actions().filter(action => action === 'confirm')).toHaveLength(1);
  expect(actions().filter(action => action === 'reconcile')).toHaveLength(1);
  expect(readAssistantExecutionJournal(journalScope)).toHaveLength(1);
  expect(readTodayAgentFollowups(localScope)).toHaveLength(1);
  expect(readPersonalImports(localScope)).toEqual([]);
});

it('withdraws a valid current-binding recovery when an unresolved earlier-binding proof arrives late', async () => {
  const original = elapsedCard(), replacement = cardFor('rebound-replacement-calendar-001');
  const previousBinding = cardFor('earlier-binding-calendar-002');
  const rebound: TodayAgentTask = { ...schoolTask, studyTarget: { ...schoolTask.studyTarget!, revision: 'b'.repeat(32) } };
  await saveTracking(original);
  const { actions } = api(replacement, call => call.action === 'followup'
    ? json(call.body.token === original.token
      ? followupFor(original, { task: rebound.studyTarget!, status: 'elapsed' })
      : followupFor(previousBinding, { task: schoolTask.studyTarget!, status: 'unavailable', source: null, calendar: 'matching' }))
    : undefined);
  const view = render(<TodayAgent {...props} compact tasks={[]} />);
  await screen.findByText('準備時間已結束');
  view.rerender(<TodayAgent {...props} compact tasks={[rebound]} />);
  fireEvent.click(await screen.findByRole('button', { name: recoveryButtonName }));
  await screen.findByRole('button', { name: '確認' });
  await act(async () => { await saveTracking(previousBinding); });
  await screen.findByText('這件課務已有安排，已撤下尚未送出的預覽。請查看原安排的最新狀態。');
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
  expect(actions()).not.toContain('confirm');
  expect(actions().filter(action => action === 'plan')).toHaveLength(2);
  expect(readTodayAgentFollowups(localScope)).toHaveLength(2);
  expect(readAssistantExecutionJournal(journalScope)).toEqual([]);
});
