import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  courseworkWorkloadIdentity,
  type CourseworkWorkloadRequest,
} from '@campus/shared/src/courseworkWorkload';
import type { NuniStudyTask } from '@campus/shared/src/nuniStudyAgenda';
import { createAssistantCalendarReceipt } from '@campus/shared/src/assistantExecution';
import type { V2ActionStates, V2Card } from './assistant/types';
import type { StudyWorkloadPreview, StudyWorkloadScope } from './studyWorkloadClient';
import { StudyWorkloadPlanner, StudyWorkloadPlannerContent } from './StudyWorkloadPlanner';
import { useNuniSession } from './Session';
import { usePersonalImportScope } from '@/lib/usePersonalImports';
import {
  readStudyWorkloadPreferences,
  saveStudyWorkloadPreferences,
  studyWorkloadPreferencesKey,
} from './studyWorkloadPreferences';
import type { TronClassCourseworkView } from '@/lib/useTronClassCoursework';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  hook: vi.fn(),
  confirm: vi.fn(),
  cancel: vi.fn(),
  reconcile: vi.fn(),
  retry: vi.fn(),
  checkBeforePreview: vi.fn(),
  resetCompleted: vi.fn(),
  schoolReader: vi.fn(),
}));
vi.mock('./studyWorkloadClient', () => ({ requestStudyWorkload: mocks.request }));
vi.mock('./useStudyWorkloadExecution', () => ({ useStudyWorkloadExecution: mocks.hook }));
vi.mock('./Session', () => ({ useNuniSession: vi.fn() }));
vi.mock('@/lib/usePersonalImports', () => ({ usePersonalImportScope: vi.fn() }));
vi.mock('@/lib/usePersonalTodayRecords', () => ({
  usePersonalTodayRecords: () => ({
    context: usePersonalImportScope(),
    schoolId: scope.schoolId,
    imported: { ready: true, records: [] },
    loaded: true,
  }),
}));
vi.mock('@/lib/useTronClassCoursework', () => ({ useTronClassCoursework: mocks.schoolReader }));

const NOW = Date.parse('2026-12-11T08:00:00+08:00');
const scope: StudyWorkloadScope = {
  context: 'a'.repeat(43),
  accountId: 'pa_alice',
  schoolId: 'pu',
};
const task = (overrides: Partial<NuniStudyTask> = {}): NuniStudyTask => ({
  id: 'cwa_report',
  courseId: 'cw_database',
  courseTitle: '資料庫',
  title: '期末報告',
  kind: 'assignment',
  dueAt: '2026-12-13T20:00:00+08:00',
  state: 'open',
  submittedAt: null,
  feedback: null,
  reviewedAt: null,
  ...overrides,
});
const TASKS = [
  task(),
  task({
    id: 'cwq_test',
    courseId: 'cw_programming',
    courseTitle: '程式設計',
    title: '課堂測驗',
    kind: 'quiz',
  }),
];
const label = (value: NuniStudyTask) => `${value.courseTitle}・${value.title}`;
const schoolRevision = 'b'.repeat(32);
const schoolLabel = '玩課雲・校方資料庫・校方報告';
function schoolCoursework(revision = schoolRevision) {
  const view: TronClassCourseworkView = {
    phase: 'ready',
    message: '',
    reconnect: false,
    connection: {
      schoolId: 'pu',
      connected: true,
      revision,
      account: 'student',
      userName: '同學',
      expiresAt: null,
    },
    snapshot: {
      revision,
      fetchedAt: new Date(NOW).toISOString(),
      partial: false,
      errors: [],
      courses: [
        {
          id: 101,
          name: '校方資料庫',
          code: 'DB',
          teachers: [],
          semester: null,
          status: 'ongoing',
          courseRole: 'student',
          studentAuthorized: true,
          href: 'https://tronclass.pu.edu.tw/course/101/content',
        },
      ],
      homework: [
        {
          id: 501,
          courseId: 101,
          courseName: '校方資料庫',
          title: '校方報告',
          deadline: '2026-12-13T20:00:00+08:00',
          deadlineLabel: '',
          submitted: false,
          description: '報告內容',
          href: 'https://tronclass.pu.edu.tw/course/101/content#/learning-activity/501',
        },
      ],
      announcements: [],
      materials: [],
    },
  };
  return { view, load: vi.fn().mockResolvedValue(undefined) };
}
let hookState: {
  states: V2ActionStates;
  recoveryCards: V2Card[];
  ready: boolean;
  pending: 'confirm' | 'reconcile' | 'cancel' | null;
  error: string;
  hasUnresolved: boolean;
  canPrepare: boolean;
  canConfirm: boolean;
};

/** Only transport and execution are controlled; the real form, parser and confirmation cards render. */
function previewFor(request: CourseworkWorkloadRequest, sourceTasks = TASKS): StudyWorkloadPreview {
  let cursor = Date.parse('2026-12-11T' + request.fromTime + ':00+08:00');
  const rows = request.tasks.map((target) => {
    const source =
      target.source === 'tronclass'
        ? { title: '校方報告', courseTitle: '校方資料庫', dueAt: '2026-12-13T20:00:00+08:00' }
        : sourceTasks.find(
            (item) =>
              item.courseId === target.workspaceId &&
              item.id === target.taskId &&
              item.kind === target.kind,
          )!;
    const plannedMinutes = Math.min(request.sessionMinutes, target.estimatedMinutes);
    const unplannedMinutes = target.estimatedMinutes - plannedMinutes;
    return {
      ...target,
      title: source.title,
      courseTitle: source.courseTitle,
      dueAt: source.dueAt,
      plannedMinutes,
      unplannedMinutes,
      reasons: unplannedMinutes ? ['capacity' as const] : [],
    };
  });
  const sessions = rows.map((row, index) => {
    const start = cursor;
    const end = start + row.plannedMinutes * 60000;
    cursor = end + 5 * 60000;
    return {
      ...courseworkWorkloadIdentity(row),
      startAt: new Date(start).toISOString(),
      endAt: new Date(end).toISOString(),
      minutes: row.plannedMinutes,
      cardIndex: index,
    };
  });
  const cards: V2Card[] = sessions.map((session, index) => ({
    tool: 'propose_personal_event',
    token: `signed-workload-${index}`,
    mutationId: `av2_${String(index + 1).padStart(32, '0')}`,
    schoolId: scope.schoolId,
    destination: '個人行事曆',
    coursework: true,
    conversationId: 'workload-conversation',
    args: {
      title: `${rows[index].kind === 'quiz' ? '複習測驗' : '準備作業'}：${rows[index].title}`,
      date: '2026-12-11',
      allDay: false,
      startTime: new Date(Date.parse(session.startAt) + 28800000).toISOString().slice(11, 16),
      endTime: new Date(Date.parse(session.endAt) + 28800000).toISOString().slice(11, 16),
    },
  }));
  return {
    cards,
    expiresAt: NOW + 300000,
    answer: '',
    workload: {
      ...request,
      version: 1,
      schoolId: scope.schoolId,
      fromDate: '2026-12-11',
      toDate: '2026-12-17',
      sourceCoverage: 'complete',
      tasks: rows,
      sessions,
      plannedMinutes: rows.reduce((sum, row) => sum + row.plannedMinutes, 0),
      unplannedMinutes: rows.reduce((sum, row) => sum + row.unplannedMinutes, 0),
    },
  };
}
function verified(card: V2Card): NonNullable<V2ActionStates[string]> {
  const receipt = createAssistantCalendarReceipt({
    schoolId: scope.schoolId,
    mutationId: card.mutationId,
    event: card.args,
    storage: 'synced',
    revision: 1,
    verifiedAt: '2026-12-11T00:01:00.000Z',
    replay: false,
    record: {
      ...card.args,
      id: card.mutationId,
      batchId: card.mutationId,
      kind: 'events',
      schoolId: scope.schoolId,
      academicYear: '',
      semester: '',
      importedAt: '2026-12-11T00:00:00.000Z',
      source: { type: 'paste', name: '助理確認', line: 1, rawText: '' },
    },
  });
  return { status: 'verified', receipt, local: 'ready' };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function open() {
  const button = screen.getByRole('button', { name: '安排讀書時間' });
  if (button.getAttribute('aria-expanded') !== 'true') fireEvent.click(button);
}
function select(value = TASKS[0]) {
  if (
    !screen.queryByRole('checkbox', { name: `安排${label(value)}` }) &&
    screen.queryByRole('button', { name: '修改剩餘時間' })
  )
    fireEvent.click(screen.getByRole('button', { name: '修改剩餘時間' }));
  fireEvent.click(screen.getByRole('checkbox', { name: `安排${label(value)}` }));
}
function submit() {
  const form = screen.getByRole('button', { name: '預覽安排' }).closest('form');
  if (!form) throw new Error('Missing workload form');
  fireEvent.submit(form);
}
async function prepared(values = [TASKS[0]]) {
  open();
  values.forEach(select);
  submit();
  await screen.findByRole('region', { name: '工作量預覽' });
}
function noEnabledConfirm() {
  const buttons = screen.queryAllByRole('button', {
    name: /^(確認|重試原確認|依序確認 \d+ 筆個人行程)$/,
  });
  expect(buttons.every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: vi.fn(async (_key: string, action: () => unknown) => action()),
    },
  });
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
  hookState = {
    states: {},
    recoveryCards: [],
    ready: true,
    pending: null,
    error: '',
    hasUnresolved: false,
    canPrepare: true,
    canConfirm: true,
  };
  mocks.checkBeforePreview.mockReturnValue(true);
  mocks.resetCompleted.mockReturnValue(true);
  mocks.confirm.mockResolvedValue(undefined);
  mocks.cancel.mockResolvedValue(undefined);
  mocks.reconcile.mockResolvedValue(undefined);
  mocks.retry.mockResolvedValue(undefined);
  mocks.hook.mockImplementation(
    (
      _scope: StudyWorkloadScope,
      cards: V2Card[],
      _expiresAt: number | null,
      sourceCurrent: boolean,
    ) => ({
      ...hookState,
      canConfirm: hookState.canConfirm && sourceCurrent && !hookState.recoveryCards.length,
      displayCards: hookState.recoveryCards.length ? hookState.recoveryCards : cards,
      confirm: mocks.confirm,
      cancel: mocks.cancel,
      reconcile: mocks.reconcile,
      retry: mocks.retry,
      checkBeforePreview: mocks.checkBeforePreview,
      resetCompleted: mocks.resetCompleted,
    }),
  );
  mocks.request.mockImplementation(
    async (_scope: StudyWorkloadScope, request: CourseworkWorkloadRequest) => previewFor(request),
  );
});
afterEach(() => vi.restoreAllMocks());

describe('workload selection and preview', () => {
  it('offers the local focus timer without requiring school calendar draft access', () => {
    render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} showWeek={false} />);
    open();
    fireEvent.click(screen.getByText('專注計時', { selector: 'summary' }));
    fireEvent.click(screen.getByRole('button', { name: '開始 25 分鐘' }));
    expect(screen.getByRole('heading', { name: '專注中' })).toBeTruthy();
    expect(mocks.request).not.toHaveBeenCalled();
    expect(mocks.confirm).not.toHaveBeenCalled();
  });
  it('starts collapsed with no selected work, no read request and no write', () => {
    render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(mocks.request).not.toHaveBeenCalled();
    open();
    expect(screen.getAllByRole('checkbox').every((box) => !(box as HTMLInputElement).checked)).toBe(
      true,
    );
    expect((screen.getByRole('button', { name: '預覽安排' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.cancel).not.toHaveBeenCalled();
  });

  it('sends exactly the explicitly selected source IDs, estimates and available-time settings', async () => {
    render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
    open();
    select(TASKS[0]);
    select(TASKS[1]);
    fireEvent.change(screen.getByRole('spinbutton', { name: `${label(TASKS[0])}還需要幾分鐘` }), {
      target: { value: '90' },
    });
    fireEvent.change(screen.getByRole('spinbutton', { name: `${label(TASKS[1])}還需要幾分鐘` }), {
      target: { value: '45' },
    });
    fireEvent.change(screen.getByLabelText('每天開始時間'), { target: { value: '17:30' } });
    fireEvent.change(screen.getByLabelText('每天結束時間'), { target: { value: '21:00' } });
    fireEvent.change(screen.getByLabelText('每日上限（含休息，分鐘）'), {
      target: { value: '100' },
    });
    fireEvent.change(screen.getByLabelText('每段最長（分鐘）'), { target: { value: '25' } });
    submit();
    await screen.findByRole('region', { name: '工作量預覽' });
    expect(mocks.request).toHaveBeenCalledTimes(1);
    expect(mocks.checkBeforePreview.mock.calls).toEqual([[], ['finish']]);
    expect(mocks.request.mock.calls[0][0]).toEqual(scope);
    expect(mocks.request.mock.calls[0][1]).toEqual({
      tasks: [
        {
          workspaceId: TASKS[0].courseId,
          taskId: TASKS[0].id,
          kind: 'assignment',
          estimatedMinutes: 90,
        },
        { workspaceId: TASKS[1].courseId, taskId: TASKS[1].id, kind: 'quiz', estimatedMinutes: 45 },
      ],
      fromTime: '17:30',
      toTime: '21:00',
      dailyBudgetMinutes: 100,
      sessionMinutes: 25,
      existingPlans: [],
    });
    expect(mocks.request.mock.calls[0][2]).toBeInstanceOf(AbortSignal);
    expect(screen.getByText('還有 85 分鐘尚未安排。')).toBeTruthy();
    expect(mocks.confirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '依序確認 2 筆個人行程' }));
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(mocks.confirm.mock.calls[0][0]).toHaveLength(2);
  });

  it('keeps equal task IDs in different courses as separate selections', async () => {
    const tasks = [TASKS[0], task({ courseId: 'cw_statistics', courseTitle: '統計學' })];
    mocks.request.mockImplementation(
      async (_scope: StudyWorkloadScope, request: CourseworkWorkloadRequest) =>
        previewFor(request, tasks),
    );
    render(<StudyWorkloadPlannerContent scope={scope} tasks={tasks} />);
    await prepared(tasks);
    expect(
      mocks.request.mock.calls[0][1].tasks.map((item: { workspaceId: string }) => item.workspaceId),
    ).toEqual(['cw_database', 'cw_statistics']);
  });

  it('excludes submitted and closed work from the selectable list', () => {
    render(
      <StudyWorkloadPlannerContent
        scope={scope}
        tasks={[
          TASKS[0],
          task({ id: 'sent', title: '已交報告', submittedAt: '2026-12-10T12:00:00+08:00' }),
          task({ id: 'closed', title: '已關閉作業', state: 'closed' }),
        ]}
      />,
    );
    open();
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    expect(screen.queryByRole('checkbox', { name: /已交報告|已關閉作業/ })).toBeNull();
  });

  it('retains a usable empty state and an explicit refresh action when coverage is partial', () => {
    const onRefresh = vi.fn();
    render(<StudyWorkloadPlannerContent scope={scope} tasks={[]} partial onRefresh={onRefresh} />);
    open();
    expect(screen.getByText('目前沒有可安排的課務。')).toBeTruthy();
    expect(screen.getByText('部分課務尚未讀取，請更新課務後補齊。')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '更新課務' }));
    expect(onRefresh).toHaveBeenCalledOnce();
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('does not dispatch a second read when submit is repeated while one preview is pending', async () => {
    const pending = deferred<StudyWorkloadPreview>();
    mocks.request.mockReturnValue(pending.promise);
    render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
    open();
    select();
    submit();
    const form = screen.getByRole('button', { name: '正在核對時間…' }).closest('form')!;
    fireEvent.submit(form);
    expect(mocks.request).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve(previewFor(mocks.request.mock.calls[0][1]));
      await pending.promise;
    });
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it('keeps the selected estimate available after a read error so the user can retry', async () => {
    mocks.request.mockRejectedValueOnce(new Error('課務來源暫時無法核對'));
    render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
    open();
    select();
    fireEvent.change(screen.getByRole('spinbutton', { name: `${label(TASKS[0])}還需要幾分鐘` }), {
      target: { value: '90' },
    });
    submit();
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', '課務來源暫時無法核對');
    expect(
      (
        screen.getByRole('spinbutton', {
          name: `${label(TASKS[0])}還需要幾分鐘`,
        }) as HTMLInputElement
      ).value,
    ).toBe('90');
    submit();
    await screen.findByRole('region', { name: '工作量預覽' });
    expect(mocks.request).toHaveBeenCalledTimes(2);
    expect(mocks.confirm).not.toHaveBeenCalled();
  });
});

describe('remembered workload and already reserved time', () => {
  const localScope = { owner: 'platform:' + scope.accountId, schoolId: scope.schoolId };
  const key = JSON.stringify([TASKS[0].courseId, TASKS[0].kind, TASKS[0].id]);

  it('restores estimates and time settings after remount without selecting tasks or making requests', async () => {
    const first = render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
    open();
    select();
    fireEvent.change(screen.getByLabelText(`${label(TASKS[0])}還需要幾分鐘`), {
      target: { value: '90' },
    });
    fireEvent.change(screen.getByLabelText('每天開始時間'), { target: { value: '17:30' } });
    fireEvent.change(screen.getByLabelText('每日上限（含休息，分鐘）'), {
      target: { value: '100' },
    });
    await waitFor(() =>
      expect(readStudyWorkloadPreferences(localScope).value).toMatchObject({
        fromTime: '17:30',
        dailyBudgetMinutes: 100,
        estimates: { [key]: 90 },
      }),
    );
    first.unmount();
    render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
    open();
    expect(screen.getAllByRole('checkbox').every((box) => !(box as HTMLInputElement).checked)).toBe(
      true,
    );
    expect(screen.getByLabelText('每天開始時間')).toHaveProperty('value', '17:30');
    expect(screen.getByLabelText('每日上限（含休息，分鐘）')).toHaveProperty('value', '100');
    select();
    expect(screen.getByLabelText(`${label(TASKS[0])}還需要幾分鐘`)).toHaveProperty('value', '90');
    expect(mocks.request).not.toHaveBeenCalled();
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it.each([
    { ...scope, accountId: 'pa_bob' },
    { ...scope, schoolId: 'nthu' },
  ])('does not carry estimates or selections into another scope %j', async (other) => {
    await saveStudyWorkloadPreferences(
      localScope,
      null,
      { estimate: { key, minutes: 90 } },
      () => true,
    );
    const rendered = render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
    open();
    select();
    expect(screen.getByLabelText(`${label(TASKS[0])}還需要幾分鐘`)).toHaveProperty('value', '90');
    rendered.rerender(<StudyWorkloadPlannerContent scope={other} tasks={TASKS} />);
    expect(screen.getAllByRole('checkbox').every((box) => !(box as HTMLInputElement).checked)).toBe(
      true,
    );
    select();
    expect(screen.getByLabelText(`${label(TASKS[0])}還需要幾分鐘`)).toHaveProperty('value', '60');
  });

  it('invalidates a preview when another tab changes preferences, and preserves that newer record', async () => {
    render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
    await prepared();
    await act(async () => {
      await saveStudyWorkloadPreferences(
        localScope,
        null,
        { estimate: { key, minutes: 95 } },
        () => true,
        Symbol('other'),
      );
    });
    noEnabledConfirm();
    expect(screen.queryByRole('region', { name: '工作量預覽' })).toBeNull();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    fireEvent.change(screen.getByLabelText(`${label(TASKS[0])}還需要幾分鐘`), {
      target: { value: '80' },
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(readStudyWorkloadPreferences(localScope).value.estimates[key]).toBe(95);
    fireEvent.click(screen.getByRole('button', { name: '載入已保存設定' }));
    select();
    expect(screen.getByLabelText(`${label(TASKS[0])}還需要幾分鐘`)).toHaveProperty('value', '95');
  });

  it('allows manual planning while preserving a damaged preference record', async () => {
    window.localStorage.setItem(studyWorkloadPreferencesKey(localScope), '{broken');
    render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
    await prepared();
    expect(screen.getByRole('alert').textContent).toContain('原有設定仍保留');
    expect(mocks.request).toHaveBeenCalledOnce();
    expect(window.localStorage.getItem(studyWorkloadPreferencesKey(localScope))).toBe('{broken');
  });

  it('discards a pending preview when another tab changes the saved preferences', async () => {
    const pending = deferred<StudyWorkloadPreview>();
    mocks.request.mockReturnValueOnce(pending.promise);
    render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
    open();
    select();
    submit();
    await act(async () => {
      await saveStudyWorkloadPreferences(
        localScope,
        null,
        { estimate: { key, minutes: 95 } },
        () => true,
        Symbol('other'),
      );
      pending.resolve(previewFor(mocks.request.mock.calls[0][1]));
      await pending.promise;
    });
    expect(screen.queryByRole('region', { name: '工作量預覽' })).toBeNull();
    noEnabledConfirm();
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it.each(['removed', 'submitted'] as const)(
    'does not select a returned source after it was %s',
    async (state) => {
      const rendered = render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
      open();
      select();
      fireEvent.change(screen.getByLabelText(`${label(TASKS[0])}還需要幾分鐘`), {
        target: { value: '90' },
      });
      await waitFor(() =>
        expect(readStudyWorkloadPreferences(localScope).value.estimates[key]).toBe(90),
      );
      rendered.rerender(
        <StudyWorkloadPlannerContent
          scope={scope}
          tasks={
            state === 'removed'
              ? [TASKS[1]]
              : [{ ...TASKS[0], submittedAt: '2026-12-11T09:00:00+08:00' }, TASKS[1]]
          }
        />,
      );
      rendered.rerender(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
      expect(
        screen.getAllByRole('checkbox').every((box) => !(box as HTMLInputElement).checked),
      ).toBe(true);
      expect(screen.queryByLabelText(`${label(TASKS[0])}還需要幾分鐘`)).toBeNull();
      select();
      expect(screen.getByLabelText(`${label(TASKS[0])}還需要幾分鐘`)).toHaveProperty('value', '90');
      expect(mocks.request).not.toHaveBeenCalled();
    },
  );

  it('shows existing coverage separately and never claims the coursework is completed', async () => {
    mocks.request.mockImplementation(
      async (_scope: StudyWorkloadScope, request: CourseworkWorkloadRequest) => {
        const result = previewFor(request);
        result.cards = [];
        result.expiresAt = null;
        result.workload.sessions = [];
        result.workload.plannedMinutes = 0;
        result.workload.unplannedMinutes = 0;
        result.workload.reservedMinutes = 60;
        result.workload.tasks[0] = {
          ...result.workload.tasks[0],
          reservedMinutes: 60,
          plannedMinutes: 0,
          unplannedMinutes: 0,
          reasons: [],
        };
        return result;
      },
    );
    render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
    await prepared();
    expect(screen.getByText('已有安排涵蓋').nextElementSibling?.textContent).toBe('60 分鐘');
    expect(screen.getByText('這次新增').nextElementSibling?.textContent).toBe('0 分鐘');
    expect(screen.getByText('所需時間已由先前的安排涵蓋。')).toBeTruthy();
    expect(screen.queryByRole('article', { name: '行程確認卡' })).toBeNull();
    expect(screen.queryByText(/作業已完成|已完成作業/)).toBeNull();
    expect(mocks.confirm).not.toHaveBeenCalled();
  });
});

describe('one workload picker for platform and school coursework', () => {
  const chooseSchool = () =>
    fireEvent.click(screen.getByRole('checkbox', { name: `安排${schoolLabel}` }));

  it('mixes both sources without coercing a school ID into a nuni workspace', async () => {
    const school = schoolCoursework();
    render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} school={school} />);
    open();
    expect(screen.getAllByRole('checkbox').every((box) => !(box as HTMLInputElement).checked)).toBe(
      true,
    );
    select();
    chooseSchool();
    fireEvent.change(screen.getByLabelText(`${schoolLabel}還需要幾分鐘`), {
      target: { value: '90' },
    });
    submit();
    await screen.findByRole('region', { name: '工作量預覽' });
    expect(mocks.request.mock.calls[0][1].tasks).toEqual([
      {
        workspaceId: TASKS[0].courseId,
        taskId: TASKS[0].id,
        kind: 'assignment',
        estimatedMinutes: 60,
      },
      {
        source: 'tronclass',
        courseId: 101,
        homeworkId: 501,
        revision: schoolRevision,
        kind: 'assignment',
        estimatedMinutes: 90,
      },
    ]);
    const destination = screen
      .getAllByRole('link', { name: schoolLabel, hidden: true })[0]
      .getAttribute('href');
    expect(destination).toBe(
      `/tronclass?campus=pu&courseId=101&homeworkId=501&revision=${schoolRevision}`,
    );
    expect(school.load).not.toHaveBeenCalled();
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it('offers an explicit read when the current school binding has no snapshot', () => {
    const school = schoolCoursework();
    school.view.snapshot = null;
    render(<StudyWorkloadPlannerContent scope={scope} tasks={[]} school={school} />);
    open();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(school.load).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '讀取校方作業' }));
    expect(school.load).toHaveBeenCalledWith(true);
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('can arrange only school work while the platform list is unavailable or loading', async () => {
    render(
      <StudyWorkloadPlannerContent
        scope={scope}
        tasks={TASKS}
        school={schoolCoursework()}
        platformIncomplete
        loading
      />,
    );
    open();
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    chooseSchool();
    submit();
    await screen.findByRole('region', { name: '工作量預覽' });
    expect(mocks.request.mock.calls[0][1].tasks).toHaveLength(1);
    expect(mocks.request.mock.calls[0][1].tasks[0].source).toBe('tronclass');
    expect(screen.getByText('nuni 課務尚未完整讀取，可先安排已核對的校方作業。')).toBeTruthy();
  });

  it.each(['reading', 'disconnected', 'expired', 'rebound'] as const)(
    'withdraws school selection and its preview when that source is %s',
    async (changed) => {
      const school = schoolCoursework();
      const rendered = render(
        <StudyWorkloadPlannerContent scope={scope} tasks={TASKS} school={school} />,
      );
      open();
      chooseSchool();
      submit();
      await screen.findByRole('region', { name: '工作量預覽' });
      const next = schoolCoursework(changed === 'rebound' ? 'c'.repeat(32) : schoolRevision);
      if (changed === 'reading' || changed === 'disconnected') next.view.phase = changed;
      if (changed === 'expired')
        next.view.snapshot!.fetchedAt = new Date(NOW - 300_000).toISOString();
      rendered.rerender(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} school={next} />);
      noEnabledConfirm();
      expect(screen.queryByRole('region', { name: '工作量預覽' })).toBeNull();
      expect(
        screen.getAllByRole('checkbox').every((box) => !(box as HTMLInputElement).checked),
      ).toBe(true);
      rendered.rerender(
        <StudyWorkloadPlannerContent scope={scope} tasks={TASKS} school={school} />,
      );
      expect(screen.getByRole('checkbox', { name: `安排${schoolLabel}` })).toHaveProperty(
        'checked',
        false,
      );
      noEnabledConfirm();
    },
  );

  it('keeps a nuni-only preview when an unrelated school source begins refreshing', async () => {
    const school = schoolCoursework();
    const rendered = render(
      <StudyWorkloadPlannerContent scope={scope} tasks={TASKS} school={school} />,
    );
    await prepared();
    rendered.rerender(
      <StudyWorkloadPlannerContent
        scope={scope}
        tasks={TASKS}
        school={{ ...school, view: { ...school.view, phase: 'reading' } }}
      />,
    );
    expect(screen.getByRole('region', { name: '工作量預覽' })).toBeTruthy();
    expect(mocks.hook.mock.calls.at(-1)?.[3]).toBe(true);
  });

  it('keeps a school-only preview when an unrelated nuni source begins refreshing', async () => {
    const school = schoolCoursework();
    const rendered = render(
      <StudyWorkloadPlannerContent scope={scope} tasks={TASKS} school={school} />,
    );
    open();
    chooseSchool();
    submit();
    await screen.findByRole('region', { name: '工作量預覽' });
    rendered.rerender(
      <StudyWorkloadPlannerContent scope={scope} tasks={TASKS} school={school} loading />,
    );
    expect(screen.getByRole('region', { name: '工作量預覽' })).toBeTruthy();
    expect(mocks.hook.mock.calls.at(-1)?.[3]).toBe(true);
  });

  it('remembers a school estimate only for the same binding and never preselects it', async () => {
    const school = schoolCoursework();
    const key = JSON.stringify(['tronclass', schoolRevision, 101, 'assignment', 501]);
    const localScope = { owner: 'platform:' + scope.accountId, schoolId: scope.schoolId };
    const rendered = render(
      <StudyWorkloadPlannerContent scope={scope} tasks={TASKS} school={school} />,
    );
    open();
    chooseSchool();
    fireEvent.change(screen.getByLabelText(`${schoolLabel}還需要幾分鐘`), {
      target: { value: '95' },
    });
    await waitFor(() =>
      expect(readStudyWorkloadPreferences(localScope).value.estimates[key]).toBe(95),
    );
    rendered.unmount();
    const restored = render(
      <StudyWorkloadPlannerContent scope={scope} tasks={TASKS} school={school} />,
    );
    open();
    expect(screen.getByRole('checkbox', { name: `安排${schoolLabel}` })).toHaveProperty(
      'checked',
      false,
    );
    chooseSchool();
    expect(screen.getByLabelText(`${schoolLabel}還需要幾分鐘`)).toHaveProperty('value', '95');
    restored.rerender(
      <StudyWorkloadPlannerContent
        scope={scope}
        tasks={TASKS}
        school={schoolCoursework('c'.repeat(32))}
      />,
    );
    chooseSchool();
    expect(screen.getByLabelText(`${schoolLabel}還需要幾分鐘`)).toHaveProperty('value', '60');
    expect(mocks.request).not.toHaveBeenCalled();
  });
});

describe('changed sources and form values revoke an unconfirmed preview', () => {
  it('keeps an earlier preview invalid after a refresh returns identical source data', async () => {
    const rendered = render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
    await prepared();
    rendered.rerender(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} loading />);
    rendered.rerender(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
    noEnabledConfirm();
    expect(screen.queryByRole('region', { name: '工作量預覽' })).toBeNull();
    expect(mocks.hook.mock.calls.at(-1)?.[3]).toBe(false);
    expect(mocks.request).toHaveBeenCalledTimes(1);
  });

  it.each(['due', 'title', 'closed', 'submitted', 'removed', 'loading'] as const)(
    'does not expose an enabled confirmation after source %s changes',
    async (changed) => {
      const rendered = render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
      await prepared();
      const replacement =
        changed === 'removed'
          ? [TASKS[1]]
          : [
              {
                ...TASKS[0],
                ...(changed === 'due'
                  ? { dueAt: '2026-12-12T10:00:00+08:00' }
                  : changed === 'title'
                    ? { title: '更新報告' }
                    : changed === 'closed'
                      ? { state: 'closed' as const }
                      : changed === 'submitted'
                        ? { submittedAt: '2026-12-11T09:00:00+08:00' }
                        : {}),
              },
              TASKS[1],
            ];
      rendered.rerender(
        <StudyWorkloadPlannerContent
          scope={scope}
          tasks={replacement}
          loading={changed === 'loading'}
        />,
      );
      noEnabledConfirm();
      expect(mocks.hook.mock.calls.at(-1)?.[3]).toBe(false);
      expect(mocks.confirm).not.toHaveBeenCalled();
    },
  );

  it.each(['estimate', 'from', 'to', 'daily', 'session', 'selection'] as const)(
    'requires another preview after changing %s',
    async (changed) => {
      render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
      await prepared();
      const fields = {
        estimate: [`${label(TASKS[0])}還需要幾分鐘`, '90'],
        from: ['每天開始時間', '19:00'],
        to: ['每天結束時間', '21:00'],
        daily: ['每日上限（含休息，分鐘）', '90'],
        session: ['每段最長（分鐘）', '25'],
      };
      if (changed === 'selection') select(TASKS[1]);
      else {
        const [name, value] = fields[changed];
        fireEvent.change(screen.getByLabelText(name), { target: { value } });
      }
      noEnabledConfirm();
      expect(screen.queryByRole('region', { name: '工作量預覽' })).toBeNull();
      expect(screen.getByRole('alert').textContent).toContain('重新預覽');
      expect(mocks.hook.mock.calls.at(-1)?.[3]).toBe(false);
      expect(mocks.request).toHaveBeenCalledTimes(1);
      expect(mocks.confirm).not.toHaveBeenCalled();
    },
  );

  it('discards a late preview after the selected task changed during the source read', async () => {
    const pending = deferred<StudyWorkloadPreview>();
    mocks.request.mockReturnValueOnce(pending.promise);
    const rendered = render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
    open();
    select();
    submit();
    const result = previewFor(mocks.request.mock.calls[0][1]);
    rendered.rerender(
      <StudyWorkloadPlannerContent
        scope={scope}
        tasks={[{ ...TASKS[0], dueAt: '2026-12-12T08:00:00+08:00' }, TASKS[1]]}
      />,
    );
    await act(async () => {
      pending.resolve(result);
      await pending.promise;
    });
    expect(screen.queryByRole('region', { name: '工作量預覽' })).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('課務已變更');
    noEnabledConfirm();
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it('discards a late preview even when loading ends before its response arrives', async () => {
    const pending = deferred<StudyWorkloadPreview>();
    mocks.request.mockReturnValueOnce(pending.promise);
    const rendered = render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
    open();
    select();
    submit();
    rendered.rerender(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} loading />);
    rendered.rerender(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
    await act(async () => {
      pending.resolve(previewFor(mocks.request.mock.calls[0][1]));
      await pending.promise;
    });
    expect(screen.queryByRole('region', { name: '工作量預覽' })).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('課務已變更');
    noEnabledConfirm();
  });

  it('aborts its read when the account lifetime is unmounted', async () => {
    const pending = deferred<StudyWorkloadPreview>();
    mocks.request.mockReturnValueOnce(pending.promise);
    const rendered = render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
    open();
    select();
    submit();
    const signal = mocks.request.mock.calls[0][2] as AbortSignal;
    const response = previewFor(mocks.request.mock.calls[0][1]);
    rendered.unmount();
    expect(signal.aborted).toBe(true);
    await act(async () => {
      pending.resolve(response);
      await pending.promise;
    });
    expect(mocks.confirm).not.toHaveBeenCalled();
  });
});

describe('invalid and oversized selections', () => {
  it.each(['', 'not-a-number', '0', '-5', '1.5', '481', 'Infinity'])(
    'rejects invalid estimated minutes %s before the request',
    (value) => {
      render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
      open();
      select();
      fireEvent.change(screen.getByRole('spinbutton', { name: `${label(TASKS[0])}還需要幾分鐘` }), {
        target: { value },
      });
      submit();
      expect(screen.getByRole('alert').textContent).toContain('1–480');
      expect(mocks.request).not.toHaveBeenCalled();
      expect(mocks.confirm).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['每日上限（含休息，分鐘）', '0'],
    ['每日上限（含休息，分鐘）', '481'],
    ['每段最長（分鐘）', '4'],
    ['每段最長（分鐘）', '121'],
    ['每天結束時間', '17:00'],
    ['每天開始時間', '22:00'],
  ])('rejects %s=%s before reading school data', (name, value) => {
    render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
    open();
    select();
    fireEvent.change(screen.getByLabelText(name), { target: { value } });
    submit();
    expect(screen.getByRole('alert').textContent).toContain('結束時間需晚於開始時間');
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it.each(['tasks', 'courses'] as const)('rejects a selection exceeding the %s limit', (limit) => {
    const tasks = Array.from({ length: limit === 'tasks' ? 7 : 5 }, (_, index) =>
      task({
        id: `cwa_${index}`,
        title: `作業 ${index}`,
        ...(limit === 'courses' ? { courseId: `cw_${index}`, courseTitle: `課程 ${index}` } : {}),
      }),
    );
    render(<StudyWorkloadPlannerContent scope={scope} tasks={tasks} />);
    open();
    tasks.forEach(select);
    submit();
    expect(screen.getByRole('alert').textContent).toContain('一至六項、最多四門課');
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('cannot request a preview before the execution journal has been checked', () => {
    hookState.ready = false;
    hookState.canPrepare = false;
    mocks.checkBeforePreview.mockReturnValue(false);
    render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
    open();
    select();
    submit();
    expect(mocks.request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '重試行程核對' }));
    expect(mocks.retry).toHaveBeenCalledOnce();
  });
});

describe('recovery remains usable without authorizing new writes', () => {
  it.each([true, false])(
    'resets a fully verified recovered batch only when the journal allows it (%s)',
    (allowed) => {
      const request: CourseworkWorkloadRequest = {
        tasks: [
          {
            workspaceId: TASKS[0].courseId,
            taskId: TASKS[0].id,
            kind: 'assignment',
            estimatedMinutes: 60,
          },
        ],
        dailyBudgetMinutes: 120,
        sessionMinutes: 30,
        fromTime: '18:00',
        toTime: '22:00',
      };
      const card = previewFor(request).cards[0];
      hookState.recoveryCards = [card];
      hookState.states[card.mutationId] = verified(card);
      const onRefresh = vi.fn();
      mocks.resetCompleted.mockImplementation(() => {
        if (allowed) {
          hookState.recoveryCards = [];
          hookState.states = {};
        }
        return allowed;
      });
      render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} onRefresh={onRefresh} />);
      open();
      fireEvent.click(screen.getByRole('button', { name: '修改剩餘時間' }));
      expect(
        screen
          .getAllByRole('checkbox')
          .every((box) => (box as HTMLInputElement).matches(':disabled')),
      ).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: '安排其他課務' }));
      expect(mocks.resetCompleted).toHaveBeenCalledOnce();
      expect(onRefresh).toHaveBeenCalledTimes(allowed ? 1 : 0);
      expect(
        screen
          .getAllByRole('checkbox')
          .every((box) => (box as HTMLInputElement).matches(':disabled')),
      ).toBe(!allowed);
      expect(mocks.confirm).not.toHaveBeenCalled();
    },
  );

  it('shows a recovered uncertain action and allows only a readback', () => {
    const request: CourseworkWorkloadRequest = {
      tasks: [
        {
          workspaceId: TASKS[0].courseId,
          taskId: TASKS[0].id,
          kind: 'assignment',
          estimatedMinutes: 60,
        },
      ],
      dailyBudgetMinutes: 120,
      sessionMinutes: 30,
      fromTime: '18:00',
      toTime: '22:00',
    };
    const card = previewFor(request).cards[0];
    hookState.recoveryCards = [card];
    hookState.states[card.mutationId] = {
      status: 'unknown',
      message: '已找回上次操作，請核對原行程結果。',
    };
    hookState.hasUnresolved = true;
    hookState.canPrepare = false;
    render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
    open();
    expect(screen.getByRole('article', { name: '行程確認卡' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重新核對結果' }));
    expect(mocks.reconcile).toHaveBeenCalledWith(card);
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('does not hide an uncertain recovered action when the coursework preview becomes stale', async () => {
    const rendered = render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
    await prepared();
    const card = ((await mocks.request.mock.results[0].value) as StudyWorkloadPreview).cards[0];
    hookState.recoveryCards = [card];
    hookState.hasUnresolved = true;
    hookState.canPrepare = false;
    hookState.states[card.mutationId] = { status: 'unknown', message: '請核對原操作。' };
    rendered.rerender(
      <StudyWorkloadPlannerContent
        scope={scope}
        tasks={[{ ...TASKS[0], state: 'closed' }, TASKS[1]]}
      />,
    );
    noEnabledConfirm();
    const readback = screen.getByRole('button', { name: '重新核對結果' }) as HTMLButtonElement;
    expect(readback.disabled).toBe(false);
    fireEvent.click(readback);
    expect(mocks.reconcile).toHaveBeenCalledWith(card);
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it('keeps cancellation and verified readback usable after a partial save and source change', async () => {
    const rendered = render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
    await prepared(TASKS);
    const result = (await mocks.request.mock.results[0].value) as StudyWorkloadPreview;
    hookState.states[result.cards[0].mutationId] = verified(result.cards[0]);
    hookState.canPrepare = false;
    rendered.rerender(
      <StudyWorkloadPlannerContent
        scope={scope}
        tasks={[{ ...TASKS[0], title: '更新報告' }, TASKS[1]]}
      />,
    );
    noEnabledConfirm();
    const cards = screen.getAllByRole('article', { name: '行程確認卡' });
    const cancel = within(cards[1]).getByRole('button', { name: '取消' }) as HTMLButtonElement;
    expect(cancel.disabled).toBe(false);
    fireEvent.click(cancel);
    expect(mocks.cancel).toHaveBeenCalledWith(1);
    fireEvent.click(within(cards[0]).getByRole('button', { name: '重新核對結果' }));
    expect(mocks.reconcile).toHaveBeenCalledWith(result.cards[0]);
    expect(mocks.confirm).not.toHaveBeenCalled();
  });
});

it('uses the parent verified school reader without mounting another source lifecycle', async () => {
  vi.mocked(useNuniSession).mockReturnValue({
    session: { context: scope.context, platformAccountId: scope.accountId },
    loading: false,
    error: '',
    pendingLogout: false,
    refresh: vi.fn(),
  } as unknown as ReturnType<typeof useNuniSession>);
  vi.mocked(usePersonalImportScope).mockReturnValue({
    scope: { owner: `platform:${scope.accountId}`, schoolId: 'pu' },
    loading: false,
    scopeKey: 'verified-owner',
    schoolName: '靜宜大學',
    canPrepareSchoolDraft: true,
  });
  const school = schoolCoursework();
  render(<StudyWorkloadPlanner tasks={TASKS} school={school} />);
  await screen.findByRole('button', { name: '安排讀書時間' });
  open();
  expect(await screen.findByRole('region', { name: '讀書計畫' })).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: `安排${schoolLabel}` })).toBeTruthy();
  expect(mocks.schoolReader).not.toHaveBeenCalled();
});

it('honors the selected classroom course without transferring a previous school selection', async () => {
  const school = schoolCoursework();
  const view = render(<StudyWorkloadPlannerContent tasks={TASKS} scope={scope} school={school} />);
  open();
  fireEvent.click(screen.getByRole('checkbox', { name: `安排${schoolLabel}` }));
  view.rerender(
    <StudyWorkloadPlannerContent
      tasks={TASKS}
      scope={scope}
      school={school}
      schoolCourseId={null}
    />,
  );
  expect(screen.queryByRole('checkbox', { name: `安排${schoolLabel}` })).toBeNull();
  expect(screen.getByRole('checkbox', { name: `安排${label(TASKS[0])}` })).toBeTruthy();
  view.rerender(
    <StudyWorkloadPlannerContent tasks={[]} scope={scope} school={school} schoolCourseId={101} />,
  );
  expect(
    (screen.getByRole('checkbox', { name: `安排${schoolLabel}` }) as HTMLInputElement).checked,
  ).toBe(false);
  expect(screen.queryByRole('checkbox', { name: `安排${label(TASKS[0])}` })).toBeNull();
});

it('disables both one-card and batch confirmation immediately after an external arrangement invalidates the preview', async () => {
  const view = render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
  await prepared(TASKS);
  expect(
    (screen.getByRole('button', { name: '依序確認 2 筆個人行程' }) as HTMLButtonElement).disabled,
  ).toBe(false);
  hookState.canConfirm = false;
  hookState.error = '安排紀錄已變更，請先重新讀取課務與行程，再安排時段。';
  view.rerender(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
  noEnabledConfirm();
  fireEvent.click(screen.getByRole('button', { name: '依序確認 2 筆個人行程' }));
  screen.getAllByRole('button', { name: /^確認$/ }).forEach((button) => fireEvent.click(button));
  expect(mocks.confirm).not.toHaveBeenCalled();
});

it('opens recovered work once and preserves a deliberate collapse on ordinary rerender', () => {
  const card = previewFor({
    tasks: [
      {
        workspaceId: TASKS[0].courseId,
        taskId: TASKS[0].id,
        kind: 'assignment',
        estimatedMinutes: 60,
      },
    ],
    dailyBudgetMinutes: 120,
    sessionMinutes: 30,
    fromTime: '18:00',
    toTime: '22:00',
  }).cards[0];
  hookState.recoveryCards = [card];
  hookState.states[card.mutationId] = { status: 'unknown', message: '請核對原操作。' };
  hookState.hasUnresolved = true;
  hookState.canPrepare = false;
  const view = render(<StudyWorkloadPlannerContent scope={scope} tasks={TASKS} />);
  const toggle = screen.getByRole('button', { name: '安排讀書時間' });
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('button', { name: '重新核對結果' })).toBeTruthy();
  expect(
    (screen.getByRole('button', { name: '載入已保存設定' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  view.rerender(<StudyWorkloadPlannerContent scope={scope} tasks={[...TASKS]} />);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(mocks.request).not.toHaveBeenCalled();
  expect(mocks.confirm).not.toHaveBeenCalled();
});
