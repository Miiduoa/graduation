import React from 'react';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import CourseHub from '../screens/CourseHubAiFirstScreen';
import { loadCourseHub, type CourseHubData } from '../features/courseHub';
import { safeNavigate } from '../utils/safeNavigate';
import { webBrowserOpenWithPuTronClassGate } from '../services/tronClassWebUiGate';
import { revealAssignmentSubmitArea } from '../screens/nuni/scrollAssignment';
let mockUser: { uid: string } | null = { uid: 'alice' };
let mockSchool = { id: 'pu' };
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: mockSchool, selectionReady: true, selection: { schoolId: mockSchool.id } }) }));
jest.mock('../state/theme', () => ({ useTheme: () => require('../ui/theme').theme }));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 80 }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../screens/TronClassWorkspaceScreen', () => ({
  TronClassWorkspaceScreen: ({ initialCourse }: { initialCourse: number }) => (
    require('react').createElement(require('react-native').Text, null, '校方課程 ' + initialCourse)
  ),
}));
jest.mock('../features/courseHub', () => ({ loadCourseHub: jest.fn() }));
jest.mock('../utils/safeNavigate', () => ({ safeNavigate: jest.fn() }));
jest.mock('../services/tronClassWebUiGate', () => ({
  webBrowserOpenWithPuTronClassGate: jest.fn(),
}));
jest.mock('../screens/nuni/scrollAssignment', () => ({
  revealAssignmentSubmitArea: jest.fn(),
}));
// Assignment and material rows are single buttons: the accessible name starts with the
// action and title, then reads the deadline, receipt and notes shown beneath.
const action = (name: string) =>
  new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(，|$)`);
const data: CourseHubData = {
  name: '資訊倫理',
  description: '課程說明',
  details: [],
  materials: { status: 'ready', items: [] },
  assignments: { status: 'ready', items: [] },
};
const route = { params: { groupId: 'course-a', groupName: '過時的課名' } };
const workRoute = { params: { ...route.params, tab: 'work' } };
const materialsRoute = { params: { ...route.params, tab: 'materials' } };
// Keep weekly actions inside the current Taipei week instead of expiring with a fixed fixture date.
function currentTaipeiWeekDeadline(): string {
  const local = new Date(Date.now() + 8 * 60 * 60 * 1000);
  const day = local.getUTCDay() || 7;
  return new Date(Date.UTC(
    local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + (7 - day),
    15, 59, 59, 999,
  )).toISOString();
}
beforeEach(() => {
  // Keep weekly tasks before the fixed Oct 29 deadline, regardless of the run date or timezone.
  jest.useFakeTimers({
    now: new Date('2026-10-27T04:00:00Z'),
    // Leave async rendering and navigation scheduling on real timers.
    doNotFake: [
      'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
      'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask',
      'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'hrtime',
    ],
  });
  jest.clearAllMocks();
  mockUser = { uid: 'alice' };
  mockSchool = { id: 'pu' };
  jest.mocked(loadCourseHub).mockResolvedValue(data);
  jest.mocked(webBrowserOpenWithPuTronClassGate).mockResolvedValue(true);
});
afterEach(() => {
  jest.useRealTimers();
});
test('uses real course name with scoped useful actions and no invented outcomes', async () => {
  const navigation = { navigate: jest.fn() };
  const view = render(<CourseHub route={route} navigation={navigation} />);
  await view.findByText('資訊倫理');
  expect(
    view.queryByText(/過時的課名|CS302|13\/15|6\/7|88|A-|摘要已開啟|繳交作業|開始測驗/),
  ).toBeNull();
  // The source is not a visible eyebrow; it stays in the title's accessible name.
  expect(view.queryByText('nuni 課程')).toBeNull();
  expect(view.getByRole('header', { name: '資訊倫理，nuni 課程' })).toBeTruthy();
  expect(view.getByText('目前沒有待處理的作業')).toBeTruthy();
  // No read timestamp or course advisor; the 課程資訊 card keeps the course description.
  expect(view.queryByText(/本次讀取/)).toBeNull();
  expect(view.queryByText('課程顧問')).toBeNull();
  expect(view.getByRole('header', { name: '課程資訊' })).toBeTruthy();
  expect(view.getByText('課程說明')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '測驗與結果' }));
  expect(safeNavigate).toHaveBeenLastCalledWith(navigation, 'QuizCenter', {
    groupId: 'course-a',
    groupName: '資訊倫理',
  });
  fireEvent.press(view.getByRole('button', { name: '課程公告' }));
  expect(safeNavigate).toHaveBeenLastCalledWith(navigation, 'CourseAnnouncements', {
    groupId: 'course-a',
    groupName: '資訊倫理',
  });
  // The course group (posts and discussion) stays one press away from the course page.
  fireEvent.press(view.getByRole('button', { name: '課程群組' }));
  expect(safeNavigate).toHaveBeenLastCalledWith(navigation, 'GroupDetail', {
    groupId: 'course-a',
    groupName: '資訊倫理',
  });
  fireEvent.press(view.getByRole('button', { name: '成績與回饋' }));
  expect(safeNavigate).toHaveBeenLastCalledWith(navigation, 'CourseGradebook', {
    groupId: 'course-a',
    groupName: '資訊倫理',
    sourceSystem: 'workspace',
  });
  fireEvent.press(view.getByRole('tab', { name: '作業' }));
  expect(view.getByText('尚未發布作業')).toBeTruthy();
  fireEvent.press(view.getByRole('tab', { name: '教材' }));
  expect(view.getByText('尚未發布教材')).toBeTruthy();
});
test('unidentified courses and signed-out accounts never acquire default course content', () => {
  const view = render(<CourseHub route={{ params: { courseId: 'CS302' } }} />);
  expect(view.getByText('請先選擇課程')).toBeTruthy();
  expect(view.queryByText('nuni 課程')).toBeNull();
  expect(loadCourseHub).not.toHaveBeenCalled();
  mockUser = null;
  view.rerender(<CourseHub route={route} />);
  expect(view.getByText('登入後查看課程')).toBeTruthy();
  // No source eyebrow on the page (DEVELOPMENT.md: name only).
  expect(view.queryByText('nuni 課程')).toBeNull();
  expect(loadCourseHub).not.toHaveBeenCalled();
});
test('read failures offer retry and are not described as empty coursework', async () => {
  jest.mocked(loadCourseHub).mockRejectedValueOnce(new Error('無法連線'));
  const view = render(<CourseHub route={route} />);
  await view.findByText('無法讀取課程');
  expect(view.getByText('請確認連線與課程成員資格')).toBeTruthy();
  expect(view.queryByText('目前沒有待處理的作業')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '重試' }));
  await view.findByText('資訊倫理');
});
test('partial read failures stay distinct and published files open in the existing viewer', async () => {
  const navigation = { navigate: jest.fn() };
  jest.mocked(loadCourseHub).mockResolvedValue({
    ...data,
    assignments: { status: 'error', items: [] },
    materials: {
      status: 'ready',
      items: [
        {
          id: 'm1',
          title: '課堂閱讀',
          description: '',
          url: 'https://school.test/reading',
          order: 1,
        },
      ],
    },
  });
  const view = render(<CourseHub route={materialsRoute} navigation={navigation} />);
  await view.findByText('課堂閱讀');
  fireEvent.press(view.getByRole('tab', { name: '作業' }));
  expect(view.getByText('作業讀取失敗，請更新課程資料後重試。')).toBeTruthy();
  fireEvent.press(view.getByRole('tab', { name: '教材' }));
  expect(view.queryByRole('button', { name: /上傳/ })).toBeNull();
  fireEvent.press(view.getByRole('button', { name: action('開啟教材：課堂閱讀') }));
  expect(safeNavigate).toHaveBeenCalledWith(navigation, 'CourseMaterialViewer', {
    url: 'https://school.test/reading',
    title: '課堂閱讀',
    kind: 'material',
    courseName: '資訊倫理',
  });
  expect(webBrowserOpenWithPuTronClassGate).not.toHaveBeenCalled();
  // The failed assignment read has its own retry button (not only pull-to-refresh).
  jest.mocked(loadCourseHub).mockResolvedValueOnce(data);
  fireEvent.press(view.getByRole('tab', { name: '作業' }));
  await act(async () => fireEvent.press(view.getByText('重新載入作業')));
  expect(await view.findByText('尚未發布作業')).toBeTruthy();
  expect(view.queryByText('作業讀取失敗，請更新課程資料後重試。')).toBeNull();
  expect(loadCourseHub).toHaveBeenCalledTimes(2);
});

test('a partial material list keeps its working links and can be reloaded', async () => {
  const navigation = { navigate: jest.fn() };
  const material = {
    id: 'chapter-1', title: '第一章', description: '', url: 'https://school.test/1', order: 1,
  };
  const recovered = { ...material, id: 'chapter-2', title: '第二章', url: 'https://school.test/2' };
  jest.mocked(loadCourseHub)
    .mockResolvedValueOnce({ ...data, materials: { status: 'partial', items: [material] } })
    .mockResolvedValueOnce({ ...data, materials: { status: 'ready', items: [material, recovered] } });
  const view = render(<CourseHub route={materialsRoute} navigation={navigation} />);
  expect(await view.findByText('部分教材未能載入')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: action('開啟教材：第一章') }));
  expect(safeNavigate).toHaveBeenCalledWith(navigation, 'CourseMaterialViewer', {
    url: material.url, title: '第一章', kind: 'material', courseName: data.name,
  });
  fireEvent.press(view.getByText('重新載入教材'));
  expect(await view.findByText('第二章')).toBeTruthy();
  expect(view.queryByText('部分教材未能載入')).toBeNull();
});

test.each<[string, CourseHubData['materials'], string]>([
  ['missing modules', { status: 'error', items: [] }, '教材讀取失敗'],
  ['no recovered materials', { status: 'partial', items: [] }, '部分教材未能載入'],
  ['a module without a loaded link', {
    status: 'partial', items: [{ id: 'm1', title: '補充教材', description: '', url: null, order: 1 }],
  }, '部分教材未能載入'],
])('%s does not appear as an empty material list', async (_case, materials, warning) => {
  jest.mocked(loadCourseHub).mockResolvedValueOnce({ ...data, materials });
  const view = render(<CourseHub route={materialsRoute} />);
  expect(await view.findByText(warning)).toBeTruthy();
  expect(view.getByText('重新載入教材')).toBeTruthy();
  expect(view.queryByText('尚未發布教材')).toBeNull();
  expect(view.queryByText('這個單元未附教材連結。')).toBeNull();
  expect(view.queryByRole('button', { name: /^開啟教材：/ })).toBeNull();
});

test('TronClass course links use the bound in-app course and never report an unread week as empty', () => {
  const params = { source: 'tronclass', courseId: 321 };
  const view = render(<CourseHub route={{ params }} />);
  expect(view.getByText('校方課程 321')).toBeTruthy();
  expect(view.queryByText('本週沒有待繳交的作業。')).toBeNull();
  expect(loadCourseHub).not.toHaveBeenCalled();
  expect(webBrowserOpenWithPuTronClassGate).not.toHaveBeenCalled();
  mockSchool = { id: 'nthu' };
  view.rerender(<CourseHub route={{ params }} />);
  expect(view.queryByText('校方課程 321')).toBeNull();
  expect(loadCourseHub).not.toHaveBeenCalled();
});
test('課程資訊 lists course code, semester, teachers and credits as name/value rows', async () => {
  jest.mocked(loadCourseHub).mockResolvedValue({
    ...data,
    description: '',
    details: [
      { label: '課程代碼', value: 'ETH1' },
      { label: '學期', value: '115-1' },
      { label: '授課教師', value: '王老師、李老師' },
      { label: '學分', value: '3 學分' },
    ],
  });
  const view = render(<CourseHub route={route} />);
  await view.findByText('資訊倫理');
  const card = view.getByTestId('course-info');
  expect(within(card).getByRole('header', { name: '課程資訊' })).toBeTruthy();
  expect(within(card).getByLabelText('課程代碼：ETH1')).toBeTruthy();
  expect(within(card).getByLabelText('學期：115-1')).toBeTruthy();
  expect(within(card).getByLabelText('授課教師：王老師、李老師')).toBeTruthy();
  expect(within(card).getByLabelText('學分：3 學分')).toBeTruthy();
});
test('課程資訊 is omitted when the course has no details or description', async () => {
  jest.mocked(loadCourseHub).mockResolvedValue({ ...data, description: '' });
  const view = render(<CourseHub route={route} />);
  await view.findByText('資訊倫理');
  expect(view.queryByText('課程資訊')).toBeNull();
});
test('section week scrolls to the week block', async () => {
  const view = render(
    <CourseHub route={{ params: { groupId: 'course-a', groupName: '資訊倫理', section: 'week' } }} />,
  );
  expect(await view.findByTestId('course-week')).toBeTruthy();
  await waitFor(() => expect(revealAssignmentSubmitArea).toHaveBeenCalled());
});

test.each(['account', 'school', 'course'])(
  'changing %s excludes a pending old response and invalidates its request guard',
  async (kind) => {
    let finish!: (value: CourseHubData) => void;
    jest.mocked(loadCourseHub).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = render(<CourseHub route={route} />);
    const oldGuard = jest.mocked(loadCourseHub).mock.calls[0][1]!;
    if (kind === 'account') mockUser = { uid: 'bob' };
    if (kind === 'school') mockSchool = { id: 'school-b' };
    view.rerender(
      <CourseHub route={kind === 'course' ? { params: { groupId: 'course-b' } } : route} />,
    );
    await view.findByText('資訊倫理');
    expect(oldGuard()).toBe(false);
    await act(async () => {
      finish({ ...data, name: '前一個身分的課程' });
    });
    expect(view.queryByText('前一個身分的課程')).toBeNull();
  },
);

test('a published assignment opens its real submission detail with the scoped course and due date', async () => {
  const navigation = { navigate: jest.fn() };
  jest.mocked(loadCourseHub).mockResolvedValue({
    ...data,
    assignments: {
      status: 'ready',
      items: [{
        id: 'work-23',
        title: '閱讀回應',
        description: '完成心得',
        dueAt: '2026-10-29T23:59:00+08:00',
        closed: false,
      }],
    },
  });

  const view = render(<CourseHub route={workRoute} navigation={navigation} />);
  fireEvent.press(await view.findByRole('button', { name: action('查看作業：閱讀回應') }));
  expect(safeNavigate).toHaveBeenCalledWith(navigation, 'HomeworkSubmit', {
    courseId: 'course-a',
    hwId: 'work-23',
    hwTitle: '閱讀回應',
    dueAt: '2026-10-29T23:59:00+08:00',
  });
});

test('closed assignments remain viewable but never appear among actionable weekly deadlines', async () => {
  jest.mocked(loadCourseHub).mockResolvedValue({
    ...data,
    assignments: {
      status: 'ready',
      items: [{
        id: 'closed-1',
        title: '已結束測驗回顧',
        description: '',
        dueAt: '2026-10-29T23:59:00+08:00',
        closed: true,
      }],
    },
  });
  const view = render(<CourseHub route={workRoute} />);
  expect(await view.findByRole('button', { name: action('查看已關閉作業：已結束測驗回顧') })).toBeTruthy();
  expect(view.queryByRole('button', { name: action('查看待處理作業：已結束測驗回顧') })).toBeNull();
});

test('confirmed submission and published feedback never remain a pending weekly task', async () => {
  const currentDeadline = currentTaipeiWeekDeadline();
  const navigation = { navigate: jest.fn() };
  jest.mocked(loadCourseHub).mockResolvedValue({
    ...data,
    assignments: {
      status: 'ready',
      items: [{
        id: 'done-1',
        title: '已完成閱讀心得',
        description: '',
        dueAt: currentDeadline,
        closed: false,
        submission: {
          kind: 'submitted',
          submittedAt: '2026-10-26T09:00:00.000Z',
          grade: { score: 92, feedback: '引用寫得很好', publishedAt: '2026-10-26T10:00:00.000Z', revisionCount: 0 },
        },
      }, {
        id: 'todo-1',
        title: '還未交的作業',
        description: '',
        dueAt: currentDeadline,
        closed: false,
        submission: { kind: 'not_submitted' },
      }],
    },
  });
  const view = render(<CourseHub route={workRoute} navigation={navigation} />);
  expect(await view.findByText('已繳交 · 已發布評分 92 分')).toBeTruthy();
  expect(view.getByText('教師回饋：引用寫得很好')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: action('查看繳交紀錄：已完成閱讀心得') }));
  expect(safeNavigate).toHaveBeenCalledWith(navigation, 'HomeworkSubmit', {
    courseId: 'course-a',
    hwId: 'done-1',
    hwTitle: '已完成閱讀心得',
    dueAt: currentDeadline,
  });
  fireEvent.press(view.getByRole('tab', { name: '總覽' }));
  expect(view.queryByRole('button', { name: action('查看待處理作業：已完成閱讀心得') })).toBeNull();
  expect(view.getByRole('button', { name: action('查看待處理作業：還未交的作業') })).toBeTruthy();
});

test('unknown personal receipt status cannot be mistaken for pending coursework', async () => {
  jest.mocked(loadCourseHub).mockResolvedValue({
    ...data,
    assignments: {
      status: 'ready',
      items: [{
        id: 'unknown-1',
        title: '無法確認繳交的作業',
        description: '',
        dueAt: '2026-10-29T15:59:00Z',
        closed: false,
        submission: { kind: 'unavailable' },
      }],
    },
  });
  const view = render(<CourseHub route={workRoute} />);
  expect(await view.findByText('繳交狀態暫時讀不到，請重新整理')).toBeTruthy();
  fireEvent.press(view.getByRole('tab', { name: '總覽' }));
  expect(view.queryByRole('button', { name: action('查看待處理作業：無法確認繳交的作業') })).toBeNull();
  expect(view.getByText(/部分繳交狀態暫時無法確認/)).toBeTruthy();
});

test('returning to the course refreshes receipts instead of keeping a stale pending badge', async () => {
  const listeners: Array<() => void> = [];
  const navigation = {
    navigate: jest.fn(),
    addListener: jest.fn((_event: string, callback: () => void) => {
      listeners.push(callback);
      return jest.fn();
    }),
  };
  const withReceipt = (kind: 'not_submitted' | 'submitted'): CourseHubData => ({
    ...data,
    assignments: {
      status: 'ready',
      items: [{
        id: 'r1',
        title: '期中作業',
        description: '',
        dueAt: '2026-10-29T15:59:00Z',
        closed: false,
        submission: kind === 'submitted'
          ? { kind: 'submitted', submittedAt: '2026-10-26T10:30:00Z', grade: null }
          : { kind: 'not_submitted' },
      }],
    },
  });
  jest.mocked(loadCourseHub)
    .mockResolvedValueOnce(withReceipt('not_submitted'))
    .mockResolvedValueOnce(withReceipt('submitted'));
  const view = render(<CourseHub route={workRoute} navigation={navigation} />);
  expect(await view.findByText('尚未繳交')).toBeTruthy();
  expect(listeners).toHaveLength(1);
  await act(async () => listeners[0]());
  expect(await view.findByText(/已繳交 ·/)).toBeTruthy();
  fireEvent.press(view.getByRole('tab', { name: '總覽' }));
  expect(view.queryByRole('button', { name: action('查看待處理作業：期中作業') })).toBeNull();
  expect(loadCourseHub).toHaveBeenCalledTimes(2);
});

test('student filters distinguish confirmed submissions, unfinished work and unknown states', async () => {
  jest.mocked(loadCourseHub).mockResolvedValue({
    ...data,
    assignments: { status: 'ready', items: [{
      id: 'done',
      title: '已送出的報告',
      description: '',
      dueAt: '2026-10-29T15:59:00Z',
      closed: false,
      submission: { kind: 'submitted', submittedAt: '2026-10-26T10:00:00Z', grade: null },
    }, {
      id: 'pending',
      title: '待繳作業',
      description: '',
      dueAt: '2026-10-29T15:59:00Z',
      closed: false,
      submission: { kind: 'not_submitted' },
    }, {
      id: 'unverified',
      title: '未確認的作業',
      description: '',
      dueAt: '2026-10-29T15:59:00Z',
      closed: false,
      submission: { kind: 'unavailable' },
    }] },
  });

  const view = render(<CourseHub route={workRoute} />);
  expect(await view.findByRole('button', { name: action('查看作業：待繳作業') })).toBeTruthy();
  // Receipt counts are not a caption above the list.
  expect(view.queryByText(/已發布評分 0 · 未繳交/)).toBeNull();
  fireEvent.press(view.getByText('已繳交'));
  expect(view.getByRole('button', { name: action('查看繳交紀錄：已送出的報告') })).toBeTruthy();
  expect(view.queryByRole('button', { name: action('查看作業：待繳作業') })).toBeNull();
  fireEvent.press(view.getByText('未繳交'));
  expect(view.getByRole('button', { name: action('查看作業：待繳作業') })).toBeTruthy();
  expect(view.queryByRole('button', { name: action('查看繳交紀錄：已送出的報告') })).toBeNull();
  expect(view.queryByRole('button', { name: action('查看作業：未確認的作業') })).toBeNull();
  fireEvent.press(view.getByText('全部'));
  expect(view.getByRole('button', { name: action('查看作業：未確認的作業') })).toBeTruthy();
});

test('weekly actionable work still surfaces receipt warnings and never claims empty success for unknown receipts', async () => {
  const currentDeadline = currentTaipeiWeekDeadline();
  jest.mocked(loadCourseHub).mockResolvedValue({
    ...data,
    assignments: {
      status: 'ready',
      items: [{
        id: 'week-open',
        title: '本週待繳報告',
        description: '',
        dueAt: currentDeadline,
        closed: false,
        submission: { kind: 'not_submitted' },
      }, {
        id: 'unknown-receipt',
        title: '狀態不明的作業',
        description: '',
        dueAt: '2026-11-10T15:59:00Z',
        closed: false,
        submission: { kind: 'unavailable' },
      }],
    },
  });

  const mixed = render(<CourseHub route={route} />);
  expect(await mixed.findByRole('button', { name: action('查看待處理作業：本週待繳報告') })).toBeTruthy();
  expect(mixed.getByText(/部分繳交狀態暫時無法確認/)).toBeTruthy();
  expect(mixed.queryByText('目前沒有待處理的作業')).toBeNull();

  jest.mocked(loadCourseHub).mockResolvedValue({
    ...data,
    assignments: {
      status: 'ready',
      items: [{
        id: 'only-unconfirmed',
        title: '僅有未確認收據',
        description: '',
        dueAt: currentDeadline,
        closed: false,
        submission: { kind: 'unconfirmed' },
      }],
    },
  });
  const unknownOnly = render(<CourseHub route={{ params: { groupId: 'course-b' } }} />);
  expect(await unknownOnly.findByText(/部分繳交狀態暫時無法確認/)).toBeTruthy();
  expect(unknownOnly.queryByText('目前沒有待處理的作業')).toBeNull();
  expect(unknownOnly.queryByRole('button', { name: action('查看待處理作業：僅有未確認收據') })).toBeNull();
});

test('closed overdue work with late flag does not tell students the teacher still accepts submissions', async () => {
  jest.mocked(loadCourseHub).mockResolvedValue({
    ...data,
    assignments: {
      status: 'ready',
      items: [{
        id: 'closed-late',
        title: '已關閉但仍標補交',
        description: '',
        dueAt: '2026-10-20T15:59:00+08:00',
        closed: true,
        allowLateSubmission: true,
        submission: { kind: 'not_submitted' },
      }, {
        id: 'open-late',
        title: '仍可補交的作業',
        description: '',
        dueAt: '2026-10-20T15:59:00+08:00',
        closed: false,
        allowLateSubmission: true,
        submission: { kind: 'not_submitted' },
      }, {
        id: 'bad-deadline',
        title: '截止無法判讀',
        description: '',
        dueAt: 'totally-not-a-date',
        closed: false,
        allowLateSubmission: true,
        submission: { kind: 'not_submitted' },
      }],
    },
  });

  const view = render(<CourseHub route={workRoute} />);
  expect(await view.findByRole('button', { name: action('查看已關閉作業：已關閉但仍標補交') })).toBeTruthy();
  expect(view.getByText('已過截止時間 · 請洽授課教師')).toBeTruthy();
  expect(view.getByText('已過截止時間 · 教師允許補交')).toBeTruthy();
  expect(view.getByText('截止時間無法確認')).toBeTruthy();
  fireEvent.press(view.getByRole('tab', { name: '總覽' }));
  expect(view.queryByRole('button', { name: action('查看待處理作業：已關閉但仍標補交') })).toBeNull();
  expect(view.queryByRole('button', { name: action('查看待處理作業：截止無法判讀') })).toBeNull();
  expect(view.getByRole('button', { name: action('查看待處理作業：仍可補交的作業') })).toBeTruthy();
  expect(view.getByText('逾期可補交')).toBeTruthy();
});


test('teachers open the scoped web grading workflow instead of student submission', async () => {
  jest.mocked(loadCourseHub).mockResolvedValue({
    ...data, canTeach: true,
    assignments: { status: 'ready', items: [{
      id: 'work', title: '閱讀報告', description: '', dueAt: null, closed: false,
      submission: { kind: 'instructor' },
    }] },
  });
  const navigation = { navigate: jest.fn() };
  const view = render(<CourseHub route={workRoute} navigation={navigation} />);
  await view.findByRole('button', { name: action('開啟網頁批改：閱讀報告') });
  await act(async () => fireEvent.press(view.getByRole('button', { name: action('開啟網頁批改：閱讀報告') })));
  expect(webBrowserOpenWithPuTronClassGate).toHaveBeenCalledWith('https://nuni.tw/teacher/course/course-a?school=pu');
  expect(safeNavigate).not.toHaveBeenCalledWith(navigation, 'HomeworkSubmit', expect.anything());
  expect(view.queryByText('未繳交')).toBeNull();
});

test('the first read shows the course skeleton, never an empty course', async () => {
  let finish!: (value: CourseHubData) => void;
  jest.mocked(loadCourseHub).mockImplementationOnce(
    () => new Promise((resolve) => { finish = resolve; }),
  );
  const view = render(<CourseHub route={route} />);
  expect(view.getByTestId('course-skeleton')).toBeTruthy();
  expect(view.getByLabelText('讀取課程資料')).toBeTruthy();
  expect(view.queryByText('目前沒有待處理的作業')).toBeNull();
  await act(async () => finish(data));
  expect(view.queryByTestId('course-skeleton')).toBeNull();
  expect(view.getByText('目前沒有待處理的作業')).toBeTruthy();
});

test('a refresh keeps the course on screen and a failed refresh says which read is shown', async () => {
  const listeners: Array<() => void> = [];
  const navigation = {
    navigate: jest.fn(),
    addListener: jest.fn((_event: string, callback: () => void) => {
      listeners.push(callback);
      return jest.fn();
    }),
  };
  jest.mocked(loadCourseHub).mockResolvedValueOnce({
    ...data,
    assignments: { status: 'ready', items: [{
      id: 'r1', title: '期中作業', description: '', dueAt: '2026-10-29T15:59:00Z', closed: false,
      submission: { kind: 'not_submitted' },
    }] },
  });
  const view = render(
    <CourseHub
      route={{ params: { ...route.params, section: 'week' } }}
      navigation={navigation}
    />,
  );
  expect(await view.findByRole('button', { name: action('查看待處理作業：期中作業') })).toBeTruthy();
  await waitFor(() => expect(revealAssignmentSubmitArea).toHaveBeenCalledTimes(1));
  let fail!: (reason: Error) => void;
  jest.mocked(loadCourseHub).mockImplementationOnce(
    () => new Promise((_resolve, reject) => { fail = reject; }),
  );
  await act(async () => listeners[0]());
  // While refreshing, the loaded course stays and says it is updating.
  expect(view.getByRole('button', { name: action('查看待處理作業：期中作業') })).toBeTruthy();
  // One status line says the course is updating; no per-card badges.
  expect(view.getAllByText('正在更新…')).toHaveLength(1);
  expect(view.queryByTestId('course-skeleton')).toBeNull();
  await act(async () => fail(new Error('無法連線')));
  expect(view.getByText(/^暫時無法更新課程資料，以下是 \d{2}:\d{2} 讀取的內容。$/)).toBeTruthy();
  expect(view.getByRole('button', { name: action('查看待處理作業：期中作業') })).toBeTruthy();
  expect(view.queryByText('無法讀取課程')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '重新讀取課程' }));
  await waitFor(() => expect(view.queryByText(/^暫時無法更新課程資料/)).toBeNull());
  expect(loadCourseHub).toHaveBeenCalledTimes(3);
  // Returning to the course does not jump the reader back to this week's block.
  await new Promise((resolve) => setTimeout(resolve, 80));
  expect(revealAssignmentSubmitArea).toHaveBeenCalledTimes(1);
});

test('student work filters switch in place as a segmented control', async () => {
  jest.mocked(loadCourseHub).mockResolvedValue({
    ...data,
    assignments: { status: 'ready', items: [{
      id: 'a', title: '待繳作業', description: '', dueAt: null, closed: false,
      submission: { kind: 'not_submitted' },
    }] },
  });
  const view = render(<CourseHub route={workRoute} />);
  const all = await view.findByRole('tab', { name: '全部' });
  expect(all.props.accessibilityState).toMatchObject({ selected: true });
  fireEvent.press(view.getByRole('tab', { name: '已繳交' }));
  expect(view.getByRole('tab', { name: '已繳交' }).props.accessibilityState).toMatchObject({ selected: true });
  expect(view.getByText('這個分類目前沒有作業。')).toBeTruthy();
});

test('the first focus during the opening read does not start a second read', async () => {
  const listeners: Array<() => void> = [];
  const navigation = {
    navigate: jest.fn(),
    addListener: jest.fn((_event: string, callback: () => void) => {
      listeners.push(callback);
      return jest.fn();
    }),
  };
  let finish!: (value: CourseHubData) => void;
  jest.mocked(loadCourseHub).mockImplementationOnce(
    () => new Promise((resolve) => { finish = resolve; }),
  );
  const view = render(<CourseHub route={route} navigation={navigation} />);
  act(() => listeners[0]());
  expect(loadCourseHub).toHaveBeenCalledTimes(1);
  await act(async () => finish(data));
  expect(view.getByText('目前沒有待處理的作業')).toBeTruthy();
  // Coming back later always re-reads.
  await act(async () => listeners[0]());
  expect(loadCourseHub).toHaveBeenCalledTimes(2);
});
