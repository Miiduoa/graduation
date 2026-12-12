import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import type { NuniStudyTask } from '@campus/shared/src/nuniStudyAgenda';
import {
  assignmentDeadlineLabel,
  assignmentFromNuniTask,
  assignmentPill,
  assignmentTab,
  dueBucket,
  groupAssignmentsByDue,
} from '@campus/shared/src/assignmentsOverview';
import AssignmentsScreen from '../screens/AssignmentsScreen';
import GradeFeedbackScreen from '../screens/GradeFeedbackScreen';
import { useNuniCoursework } from '../screens/assignments/useNuniCoursework';
import { safeNavigate } from '../utils/safeNavigate';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../screens/assignments/useNuniCoursework', () => ({ useNuniCoursework: jest.fn() }));
jest.mock('../utils/safeNavigate', () => ({ safeNavigate: jest.fn() }));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 80 }));
jest.mock('../services/tronClassDataEnabled', () => ({ isTronClassDataFetchEnabled: () => false }));

const NOW = Date.parse('2026-12-14T10:00:00+08:00'); // Monday

function task(overrides: Partial<NuniStudyTask>): NuniStudyTask {
  return {
    id: 'a1',
    kind: 'assignment',
    courseId: 'c1',
    courseTitle: '資料庫系統',
    title: '正規化練習',
    dueAt: '2026-12-14T23:59:00+08:00',
    state: 'open',
    submittedAt: null,
    feedback: null,
    reviewedAt: null,
    ...overrides,
  };
}

function ready(tasks: NuniStudyTask[], extra: { failedCourseIds?: string[]; studiedCourseCount?: number } = {}) {
  jest.mocked(useNuniCoursework).mockReturnValue({
    state: {
      status: 'ready',
      agenda: {
        tasks,
        workspaces: [],
        studiedCourseCount: extra.studiedCourseCount ?? 1,
        failedCourseIds: extra.failedCourseIds ?? [],
        limitedCourseIds: [],
      },
    },
    reload: jest.fn(async () => undefined),
    accountId: 'acc-1',
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('assignmentsOverview model', () => {
  test('buckets real deadlines and never invents a due date', () => {
    expect(dueBucket('2026-12-14T23:59:00+08:00', NOW)).toBe('today');
    expect(dueBucket('2026-12-15T09:00:00+08:00', NOW)).toBe('tomorrow');
    expect(dueBucket('2026-12-18T09:00:00+08:00', NOW)).toBe('week');
    expect(dueBucket('2026-12-22T09:00:00+08:00', NOW)).toBe('nextWeek');
    expect(dueBucket('2027-01-22T09:00:00+08:00', NOW)).toBe('later');
    expect(dueBucket('2026-12-13T09:00:00+08:00', NOW)).toBe('overdue');
    expect(dueBucket(null, NOW)).toBe('undated');
    expect(assignmentDeadlineLabel('2026-12-14T23:59:00+08:00', NOW)).toBe('23:59 截止');
    expect(assignmentDeadlineLabel('2026-12-22T09:05:00+08:00', NOW)).toBe('12/22 09:05');
    expect(assignmentDeadlineLabel(null, NOW)).toBe('未設定截止');
  });

  test('maps nuni state to tabs and pills; quizzes are not assignments', () => {
    const due = assignmentFromNuniTask(task({}))!;
    expect(assignmentTab(due)).toBe('todo');
    expect(assignmentPill(due, NOW)).toEqual({ label: '待繳交', tone: 'warning' });
    const submitted = assignmentFromNuniTask(task({ submittedAt: '2026-12-13T10:00:00+08:00' }))!;
    expect(assignmentTab(submitted)).toBe('submitted');
    expect(assignmentPill(submitted, NOW)?.label).toBe('已繳交');
    const closed = assignmentFromNuniTask(task({ state: 'closed' }))!;
    expect(assignmentTab(closed)).toBeNull();
    expect(assignmentFromNuniTask(task({ kind: 'quiz' }))).toBeNull();
  });

  test('handed-in work past its deadline is 已截止, not 已過期', () => {
    const past = { dueAt: '2026-12-13T09:00:00+08:00' };
    const handedIn = assignmentFromNuniTask(task({ ...past, submittedAt: '2026-12-12T10:00:00+08:00' }))!;
    const late = assignmentFromNuniTask(task({ ...past, id: 'a2' }))!;
    expect(groupAssignmentsByDue([handedIn], NOW).map((group) => group.label)).toEqual(['已截止']);
    expect(groupAssignmentsByDue([late], NOW).map((group) => group.label)).toEqual(['已過期']);
  });
});

describe('AssignmentsScreen (M08)', () => {
  test('groups 待完成 by deadline with name, pill and one course・deadline line', () => {
    ready([
      task({}),
      task({ id: 'a2', title: '介面原型', dueAt: '2026-12-22T09:00:00+08:00' }),
      task({ id: 'a3', title: '已交報告', submittedAt: '2026-12-13T10:00:00+08:00' }),
      task({ id: 'q1', kind: 'quiz', title: '小考' }),
    ]);
    const view = render(<AssignmentsScreen navigation={{ navigate: jest.fn() }} />);
    expect(view.getByRole('header', { name: '作業' })).toBeTruthy();
    expect(view.getByText('今天')).toBeTruthy();
    expect(view.getByText('下週')).toBeTruthy();
    expect(view.getByText('資料庫系統・23:59 截止')).toBeTruthy();
    expect(view.getByText('待繳交')).toBeTruthy();
    expect(view.queryByText('已交報告')).toBeNull();
    expect(view.queryByText('小考')).toBeNull();
    // No intros, standing disclaimers or counts without a search.
    expect(view.queryByText(/參考期限|為準|不代表|共 \d+ 項/)).toBeNull();

    fireEvent.press(view.getByRole('tab', { name: '已繳交' }));
    expect(view.getByText('已交報告')).toBeTruthy();
    expect(view.queryByText('正規化練習')).toBeNull();
  });

  test('opens the assignment in its course and searches by title or course', () => {
    ready([task({}), task({ id: 'a2', title: '介面原型', courseTitle: '人機互動' })]);
    const view = render(<AssignmentsScreen navigation={{ navigate: jest.fn() }} />);
    fireEvent.changeText(view.getByLabelText('搜尋作業'), '人機');
    expect(view.getByText('找到 1 項')).toBeTruthy();
    expect(view.queryByText('正規化練習')).toBeNull();
    fireEvent.press(view.getByTestId('assignment-a2'));
    expect(safeNavigate).toHaveBeenCalledWith(expect.anything(), 'NuniWorkspace', {
      tab: 'courses',
      workspaceId: 'c1',
      assignmentId: 'a2',
      assistantAccountId: 'acc-1',
    });
  });

  test('filter sheet applies a status across tabs and clears', () => {
    ready([task({}), task({ id: 'a3', title: '已交報告', submittedAt: '2026-12-13T10:00:00+08:00' })]);
    const view = render(<AssignmentsScreen />);
    fireEvent.press(view.getByRole('button', { name: '篩選' }));
    fireEvent.press(view.getByRole('button', { name: '已繳交' }));
    fireEvent.press(view.getByRole('button', { name: '套用' }));
    expect(view.getByText('已交報告')).toBeTruthy();
    expect(view.queryByText('正規化練習')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: '清除篩選' }));
    expect(view.getByText('正規化練習')).toBeTruthy();
  });

  test('empty, partial, error and signed-out states are distinct', () => {
    ready([]);
    const empty = render(<AssignmentsScreen />);
    expect(empty.getByText('目前沒有待完成的作業')).toBeTruthy();
    expect(empty.queryByRole('button', { name: '安排讀書時間' })).toBeNull();
    fireEvent.press(empty.getByRole('tab', { name: '已繳交' }));
    expect(empty.getByText('還沒有繳交紀錄')).toBeTruthy();
    empty.unmount();

    ready([task({})], { failedCourseIds: ['c2'], studiedCourseCount: 2 });
    const partial = render(<AssignmentsScreen />);
    expect(partial.getByText('部分課程未讀取')).toBeTruthy();
    expect(partial.getByText('正規化練習')).toBeTruthy();
    partial.unmount();

    ready([], { studiedCourseCount: 0 });
    const none = render(<AssignmentsScreen />);
    expect(none.getByText('還沒有加入課程')).toBeTruthy();
    expect(none.getByRole('button', { name: '加入課程' })).toBeTruthy();
    none.unmount();

    const reload = jest.fn(async () => undefined);
    jest.mocked(useNuniCoursework).mockReturnValue({
      state: { status: 'error', message: '請檢查網路後重新讀取' },
      reload,
      accountId: 'acc-1',
    });
    const failed = render(<AssignmentsScreen />);
    expect(failed.getByText('無法讀取作業')).toBeTruthy();
    expect(failed.queryByText('目前沒有待完成的作業')).toBeNull();
    fireEvent.press(failed.getByRole('button', { name: '重新讀取' }));
    expect(reload).toHaveBeenCalled();
    failed.unmount();

    jest.mocked(useNuniCoursework).mockReturnValue({ state: { status: 'signed-out' }, reload, accountId: '' });
    const signedOut = render(<AssignmentsScreen />);
    expect(signedOut.getByText('登入後查看作業')).toBeTruthy();
  });
});

describe('GradeFeedbackScreen (M59)', () => {
  const graded = task({
    id: 'a3',
    title: '期中報告',
    submittedAt: '2026-12-10T10:00:00+08:00',
    feedback: '分析完整',
    reviewedAt: '2026-12-11T10:32:00+08:00',
  });

  test('list filters by state and opens one item', () => {
    ready([graded, task({ id: 'a4', title: '待評作業', submittedAt: '2026-12-10T10:00:00+08:00' })]);
    const view = render(<GradeFeedbackScreen />);
    expect(view.getByText('期中報告')).toBeTruthy();
    expect(view.getByText('待評作業')).toBeTruthy();
    fireEvent.press(view.getByRole('tab', { name: '等待公布' }));
    expect(view.queryByText('期中報告')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: /待評作業/ }));
    expect(safeNavigate).toHaveBeenCalledWith(undefined, 'GradeFeedback', {
      source: 'nuni',
      courseId: 'c1',
      itemId: 'a4',
      kind: 'assignment',
    });
  });

  test('detail shows the state pill and real feedback, never a made-up score', () => {
    ready([graded]);
    const view = render(
      <GradeFeedbackScreen route={{ params: { source: 'nuni', courseId: 'c1', itemId: 'a3', kind: 'assignment' } }} />,
    );
    expect(view.getByText('已評分')).toBeTruthy();
    expect(view.getByText('12/11 10:32 更新')).toBeTruthy();
    expect(view.getByText('分析完整')).toBeTruthy();
    expect(view.queryByText(/／100|\d+ 分/)).toBeNull();
    fireEvent.press(view.getByRole('button', { name: '返回課程' }));
    expect(safeNavigate).toHaveBeenCalledWith(undefined, 'NuniWorkspace', expect.objectContaining({ workspaceId: 'c1' }));
  });

  test('stale feedback warns; waiting hides the feedback card; missing item is not found', () => {
    ready([
      { ...graded, submittedAt: '2026-12-12T10:00:00+08:00' },
      task({ id: 'a4', title: '待評作業', submittedAt: '2026-12-10T10:00:00+08:00' }),
    ]);
    const stale = render(
      <GradeFeedbackScreen route={{ params: { courseId: 'c1', itemId: 'a3', kind: 'assignment' } }} />,
    );
    expect(stale.getByText('回饋早於最新繳交')).toBeTruthy();
    expect(stale.getByText('最新版本等待老師確認')).toBeTruthy();
    stale.unmount();
    const waiting = render(
      <GradeFeedbackScreen route={{ params: { courseId: 'c1', itemId: 'a4', kind: 'assignment' } }} />,
    );
    expect(waiting.getByText('等待公布')).toBeTruthy();
    expect(waiting.queryByText('老師回饋')).toBeNull();
    waiting.unmount();
    const missing = render(
      <GradeFeedbackScreen route={{ params: { courseId: 'c1', itemId: 'nope', kind: 'assignment' } }} />,
    );
    expect(missing.getByText('找不到這份評分')).toBeTruthy();
  });
});
