import React from 'react';
import { Text } from 'react-native';
import Constants from 'expo-constants';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import LearnAiFirstScreen, { LearnLoadingScreen } from '../screens/LearnAiFirstScreen';
import { loadStudentHome } from '../data/studentHome';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import type { CourseSpace, InboxTask } from '../data/types';

let mockAuth = {
  user: { uid: 'student-a' },
  profile: { uid: 'student-a', schoolId: 'school-a', role: 'student' },
};
const mockNavigate = jest.fn();
const mockNavigation = { navigate: mockNavigate };
jest.mock('../state/auth', () => ({ useAuth: () => mockAuth }));
jest.mock('../data/studentHome', () => ({ loadStudentHome: jest.fn() }));
jest.mock('../services/tronClassDataEnabled', () => ({ isTronClassDataFetchEnabled: jest.fn() }));
jest.mock('../components/StudyTimetable', () => ({ StudyTimetable: () => null }));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
}));

function result(): Awaited<ReturnType<typeof loadStudentHome>> {
  const course: CourseSpace = {
    id: 'course-a',
    groupId: 'course-a',
    name: '資料結構',
    unreadCount: 0,
    assignmentCount: 1,
    dueSoonCount: 1,
    quizCount: 0,
    moduleCount: 0,
    activeSessionId: null,
    latestDueAt: null,
  };
  const task: InboxTask = {
    id: 'assignment-a',
    kind: 'assignment',
    groupId: course.groupId,
    groupName: course.name,
    title: '迴歸分析作業',
    subtitle: '報告尚未繳交',
    assignmentId: 'homework-a',
    priority: 1,
    dueAt: new Date('2026-10-20T16:00:00.000Z'),
  };
  return { courses: [course], tasks: [task] };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth = {
    user: { uid: 'student-a' },
    profile: { uid: 'student-a', schoolId: 'school-a', role: 'student' },
  };
  jest.mocked(loadStudentHome).mockResolvedValue(result());
});

test('a course task opens that assignment instead of the class feed', async () => {
  const view = render(<LearnAiFirstScreen />);
  fireEvent.press(view.getByRole('tab', { name: '作業' }));
  fireEvent.press(await view.findByText('迴歸分析作業'));
  expect(mockNavigate).toHaveBeenCalledWith('學習', {
    initial: false,
    screen: 'HomeworkSubmit',
    params: {
      courseId: 'course-a',
      hwId: 'homework-a',
      hwTitle: '迴歸分析作業',
      dueAt: '2026-10-20T16:00:00.000Z',
    },
  });
  expect(mockNavigate).not.toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ screen: 'GroupDetail' }),
  );
});

test('a course card opens the materials cabinet instead of the class feed', async () => {
  const view = render(<LearnAiFirstScreen />);
  fireEvent.press(view.getByRole('tab', { name: '課程' }));
  fireEvent.press(await view.findByRole('button', { name: '資料結構，1 份作業，開啟課程' }));
  expect(mockNavigate).toHaveBeenCalledWith('學習', {
    initial: false,
    screen: 'CourseHub',
    params: { groupId: 'course-a', groupName: '資料結構' },
  });
});

test('offers the Providence coursework destination only when enabled', async () => {
  mockAuth.profile.schoolId = 'pu';
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(false);
  const view = render(<LearnAiFirstScreen />);
  fireEvent.press(view.getByRole('tab', { name: '作業' }));
  await view.findByText('迴歸分析作業');
  expect(view.queryByText('靜宜玩課雲課程與作業')).toBeNull();
  mockAuth.profile.schoolId = 'pu';
  jest.mocked(isTronClassDataFetchEnabled).mockImplementation(scope => scope === 'student-workspace');
  view.rerender(<LearnAiFirstScreen />);
  expect(view.queryByText('本校教學平台')).toBeNull();
  fireEvent.press(view.getByText('靜宜玩課雲課程與作業'));
  expect(mockNavigate).toHaveBeenLastCalledWith('學習', {
    initial: false,
    screen: 'TronClassWorkspace',
    params: undefined,
  });
});

test('release coursework remains reachable when the legacy LMS client is disabled', async () => {
  const originalExtra = Constants.expoConfig?.extra;
  Object.assign(Constants.expoConfig!, { extra: { ...originalExtra,
    tronClassDataEnabled: false, tronClassWorkspaceEnabled: true } });
  const actual = jest.requireActual<typeof import('../services/tronClassDataEnabled')>('../services/tronClassDataEnabled');
  actual.setTronClassWorkspaceServerEnabled(true);
  jest.mocked(isTronClassDataFetchEnabled).mockImplementation(actual.isTronClassDataFetchEnabled);
  try {
    const view = render(<LearnAiFirstScreen />);
  fireEvent.press(view.getByRole('tab', { name: '作業' }));
    await view.findByText('迴歸分析作業');
    fireEvent.press(view.getByRole('button', { name: '靜宜玩課雲課程與作業' }));
    expect(mockNavigate).toHaveBeenLastCalledWith('學習', {
      initial: false, screen: 'TronClassWorkspace', params: undefined,
    });
    expect(jest.mocked(isTronClassDataFetchEnabled).mock.calls.every(([scope]) => scope === 'student-workspace')).toBe(true);
    expect(actual.isTronClassDataFetchEnabled()).toBe(false);
  } finally {
    Object.assign(Constants.expoConfig!, { extra: originalExtra });
    actual.setTronClassWorkspaceServerEnabled(null);
    jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(false);
  }
});

test('filters real tasks by course and search term without changing the course membership list', async () => {
  const data = result();
  data.courses.push({ ...data.courses[0], id: 'course-b', groupId: 'course-b', name: '資料庫' });
  data.tasks = [
    { ...data.tasks[0], id: 'task-a', title: '資料結構作業', dueAt: new Date(Date.now() + 3600000) },
    { ...data.tasks[0], id: 'task-b', groupId: 'course-b', groupName: '資料庫', title: '資料庫期中報告', dueAt: new Date(Date.now() + 3600000) },
  ];
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(<LearnAiFirstScreen />);
  fireEvent.press(view.getByRole('tab', { name: '作業' }));
  await view.findByText('資料結構作業');
  expect(view.getByText('資料庫期中報告')).toBeTruthy();

  // Courses and kinds of work share one filter row; the course pill opens the course choices.
  const coursePicker = view.getByRole('button', { name: '依課程篩選：所有課程' });
  expect(coursePicker.props.accessibilityState).toMatchObject({ selected: false, expanded: false });
  fireEvent.press(coursePicker);
  fireEvent.press(view.getByRole('button', { name: '只看：資料結構' }));
  expect(view.queryByText('資料庫期中報告')).toBeNull();
  expect(view.getByText('資料結構作業')).toBeTruthy();
  // The choice closes and the pill now names the selected course.
  expect(view.queryByRole('button', { name: '只看：資料庫' })).toBeNull();
  const selected = view.getByRole('button', { name: '依課程篩選：資料結構' });
  expect(selected.props.accessibilityState).toMatchObject({ selected: true, expanded: false });
  fireEvent.press(view.getByRole('button', { name: '專注計時' }));
  expect(mockNavigate).toHaveBeenLastCalledWith('學習', {
    initial: false, screen: 'PomodoroSession',
    params: { owner: 'student-a', schoolId: 'school-a', courseName: '資料結構' },
  });

  fireEvent.press(selected);
  fireEvent.press(view.getByRole('button', { name: '所有課程' }));
  expect(view.getByText('資料庫期中報告')).toBeTruthy();
  fireEvent.changeText(view.getByLabelText('搜尋課務'), '資料庫');
  expect(view.getByText('資料庫期中報告')).toBeTruthy();
  expect(view.queryByText('資料結構作業')).toBeNull();

  fireEvent.changeText(view.getByLabelText('搜尋課務'), '不存在的作業');
  expect(view.getByText('目前沒有符合條件的課務，請調整搜尋或篩選。')).toBeTruthy();
});

test('initially renders a manageable number of tasks and reveals remaining items on demand', async () => {
  const data = result();
  data.tasks = Array.from({ length: 26 }, (_, i) => ({
    ...data.tasks[0],
    id: 'task-' + i,
    assignmentId: 'assignment-' + i,
    title: '額外作業 ' + i,
    dueAt: new Date(Date.now() + (i + 1) * 60000),
  }));
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(<LearnAiFirstScreen />);
  fireEvent.press(view.getByRole('tab', { name: '作業' }));
  await view.findByText('額外作業 0');
  expect(view.getByText('26 項')).toBeTruthy();
  expect(view.queryByText('額外作業 25')).toBeNull();
  fireEvent.press(view.getByText('顯示更多（尚有 6 項）'));
  expect(view.getByText('額外作業 25')).toBeTruthy();
});

test('課務分區是前往其他頁面的按鈕，不假裝成同頁分頁，也不會清掉作業搜尋', async () => {
  const view = render(<LearnAiFirstScreen />);
  fireEvent.press(view.getByRole('tab', { name: '作業' }));
  await view.findByText('迴歸分析作業');
  fireEvent.changeText(view.getByLabelText('搜尋課務'), '迴歸');
  // Navigating links are not tabs; this page does not link to itself.
  expect(view.getAllByRole('tab')).toHaveLength(3);
  fireEvent.press(view.getByRole('tab', { name: '課程' }));
  expect(view.queryByLabelText('搜尋課務')).toBeNull();
  fireEvent.press(view.getByRole('tab', { name: '作業' }));
  expect(view.queryByRole('button', { name: '課程與作業' })).toBeNull();
  const timetable = view.getByRole('button', { name: '課表' });
  expect(timetable.props.accessibilityHint).toBe('一週、單日、匯入與空堂');
  fireEvent.press(timetable);
  expect(mockNavigate).toHaveBeenLastCalledWith('學習', {
    initial: false,
    screen: 'PersonalTimetable',
    params: undefined,
  });
  fireEvent.press(view.getByRole('button', { name: '成績' }));
  expect(mockNavigate).toHaveBeenLastCalledWith('學習', {
    initial: false,
    screen: 'Grades',
    params: undefined,
  });
  expect(view.getByLabelText('搜尋課務').props.value).toBe('迴歸');
});

test('a refresh keeps the loaded coursework on screen and a failed refresh says what is shown', async () => {
  const view = render(<LearnAiFirstScreen />);
  fireEvent.press(view.getByRole('tab', { name: '作業' }));
  await view.findByText('迴歸分析作業');
  expect(view.queryByTestId('learn-skeleton')).toBeNull();
  let finish!: (value: Awaited<ReturnType<typeof loadStudentHome>>) => void;
  jest.mocked(loadStudentHome).mockImplementationOnce(
    () => new Promise((resolve) => { finish = resolve; }),
  );
  const scroll = view.getByTestId('learn-home');
  await act(async () => {
    scroll.props.refreshControl.props.onRefresh();
  });
  // While the reload runs, the previous list stays and no skeleton replaces it.
  expect(view.getByText('迴歸分析作業')).toBeTruthy();
  expect(view.queryByTestId('learn-skeleton')).toBeNull();
  expect(view.getByTestId('learn-home').props.refreshControl.props.refreshing).toBe(true);
  const next = result();
  next.tasks[0] = { ...next.tasks[0], title: '更新後的作業' };
  await act(async () => finish(next));
  expect(view.getByText('更新後的作業')).toBeTruthy();
  expect(view.getByTestId('learn-home').props.refreshControl.props.refreshing).toBe(false);

  jest.mocked(loadStudentHome).mockRejectedValueOnce(new Error('offline'));
  await act(async () => {
    view.getByTestId('learn-home').props.refreshControl.props.onRefresh();
  });
  // A failed refresh is not an empty list: the earlier result stays, labelled as earlier.
  expect(view.getByText('更新後的作業')).toBeTruthy();
  expect(view.getByText(/^暫時無法更新，以下是 \d\d:\d\d 讀取的課務。$/)).toBeTruthy();
  expect(view.queryByText('已載入的課程目前沒有待處理的事項。')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '重新讀取課務' }));
  await waitFor(() => expect(view.queryByText(/^暫時無法更新/)).toBeNull());
});

test('the first read shows the coursework skeleton instead of an empty list', async () => {
  let finish!: (value: Awaited<ReturnType<typeof loadStudentHome>>) => void;
  jest.mocked(loadStudentHome).mockImplementationOnce(
    () => new Promise((resolve) => { finish = resolve; }),
  );
  const view = render(<LearnAiFirstScreen />);
  fireEvent.press(view.getByRole('tab', { name: '作業' }));
  expect(view.getByLabelText('正在讀取課程與待辦')).toHaveAccessibilityState({ busy: true });
  expect(view.queryByText('已載入的課程目前沒有待處理的事項。')).toBeNull();
  await act(async () => finish(result()));
  expect(view.queryByTestId('learn-skeleton')).toBeNull();
  expect(view.getByText('迴歸分析作業')).toBeTruthy();
});

test('the summary line reads its own counts and leaves out a zero overdue count', async () => {
  const view = render(<LearnAiFirstScreen />);
  fireEvent.press(view.getByRole('tab', { name: '作業' }));
  const summary = await view.findByText(/^1 門課程 · \d+ 項 7 天內到期/);
  expect(summary.props.accessibilityLabel).toBeUndefined();
  expect(view.queryByText(/0 項逾期可補交/)).toBeNull();
});

test('retrying after a failed refresh keeps the notice busy until the new result arrives', async () => {
  const view = render(<LearnAiFirstScreen />);
  fireEvent.press(view.getByRole('tab', { name: '作業' }));
  await view.findByText('迴歸分析作業');
  jest.mocked(loadStudentHome).mockRejectedValueOnce(new Error('offline'));
  await act(async () => {
    view.getByTestId('learn-home').props.refreshControl.props.onRefresh();
  });
  expect(view.getByText(/^暫時無法更新/)).toBeTruthy();

  // Pulling again: the notice and the list stay, and the retry cannot start a second read.
  let failPull!: (reason: Error) => void;
  jest.mocked(loadStudentHome).mockImplementationOnce(
    () => new Promise((_resolve, reject) => { failPull = reject; }),
  );
  await act(async () => {
    view.getByTestId('learn-home').props.refreshControl.props.onRefresh();
  });
  expect(view.getByRole('button', { name: '重新讀取課務' }))
    .toHaveAccessibilityState({ disabled: true, busy: true });
  expect(view.getByText('讀取中…')).toBeTruthy();
  expect(view.getByText(/^暫時無法更新/)).toBeTruthy();
  expect(view.getByText('迴歸分析作業')).toBeTruthy();
  await act(async () => failPull(new Error('offline')));
  expect(view.getByText(/^暫時無法更新/)).toBeTruthy();
  expect(view.getByTestId('learn-home').props.refreshControl.props.refreshing).toBe(false);

  // Retrying from the notice: it stays, busy, until the read succeeds.
  let finishRetry!: (value: Awaited<ReturnType<typeof loadStudentHome>>) => void;
  jest.mocked(loadStudentHome).mockImplementationOnce(
    () => new Promise((resolve) => { finishRetry = resolve; }),
  );
  fireEvent.press(view.getByRole('button', { name: '重新讀取課務' }));
  expect(view.getByRole('button', { name: '重新讀取課務' }))
    .toHaveAccessibilityState({ disabled: true, busy: true });
  expect(view.getByText(/^暫時無法更新/)).toBeTruthy();
  await act(async () => finishRetry(result()));
  expect(view.queryByText(/^暫時無法更新/)).toBeNull();
  expect(view.getByText('迴歸分析作業')).toBeTruthy();
});

test('while the role is confirmed, 課務 shows its own placeholders, not another page or an empty list', () => {
  const view = render(<LearnLoadingScreen />);
  expect(view.getByRole('header', { name: '課務' })).toBeTruthy();
  expect(view.getByLabelText('正在確認帳號身分')).toHaveAccessibilityState({ busy: true });
  // Placeholders only: no page links to press, no coursework, no empty-state claims.
  expect(view.queryAllByRole('button')).toHaveLength(0);
  expect(view.queryByText(/沒有待處理|尚未加入課程/)).toBeNull();
  expect(view.queryByRole('header', { name: '今天' })).toBeNull();
  expect(loadStudentHome).not.toHaveBeenCalled();
});

test('授課者切到修課時只列修課身分的課程與待辦，授課課程留在授課', async () => {
  mockAuth = {
    user: { uid: 'teacher-a' },
    profile: { uid: 'teacher-a', schoolId: 'school-a', role: 'teacher' },
  };
  const data = result();
  data.courses[0] = { ...data.courses[0], role: 'member' };
  data.courses.push({
    ...data.courses[0],
    id: 'course-taught',
    groupId: 'course-taught',
    name: '程式設計（授課）',
    role: 'instructor',
  });
  data.tasks.push({
    ...data.tasks[0],
    id: 'task-taught',
    groupId: 'course-taught',
    groupName: '程式設計（授課）',
    title: '待批改的程式作業',
  });
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(
    <LearnAiFirstScreen courseScope="enrolled" modeSwitch={<Text>授課修課切換</Text>} />,
  );
  fireEvent.press(view.getByRole('tab', { name: '作業' }));
  await view.findByText('迴歸分析作業');
  fireEvent.press(view.getByRole('tab', { name: '課程' }));
  expect(view.getByText('授課修課切換')).toBeTruthy();
  expect(view.getByRole('button', { name: '資料結構，1 份作業，開啟課程' })).toBeTruthy();
  expect(view.queryByText('待批改的程式作業')).toBeNull();
  expect(view.queryByText('程式設計（授課）')).toBeNull();
  expect(view.queryByText('只看：程式設計（授課）')).toBeNull();
  expect(view.getByText(/^1 門課程/)).toBeTruthy();
});

test('未指定修課範圍時維持列出所有課程成員資格', async () => {
  const data = result();
  data.courses.push({
    ...data.courses[0],
    id: 'course-moderated',
    groupId: 'course-moderated',
    name: '專題討論',
    role: 'moderator',
  });
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(<LearnAiFirstScreen />);
  fireEvent.press(view.getByRole('tab', { name: '作業' }));
  await view.findByText('迴歸分析作業');
  fireEvent.press(view.getByRole('button', { name: '依課程篩選：所有課程' }));
  expect(view.getByRole('button', { name: '只看：專題討論' })).toBeTruthy();
});

test('授課者沒有修課課程時說明授課課程在授課分頁', async () => {
  const data = result();
  data.courses[0] = { ...data.courses[0], role: 'owner' };
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(<LearnAiFirstScreen courseScope="enrolled" />);
  fireEvent.press(view.getByRole('tab', { name: '課程' }));
  await view.findByText('目前沒有以修課身分加入的課程。授課課程請切換到「授課」查看。');
  expect(view.queryByText('迴歸分析作業')).toBeNull();
  expect(view.queryByText('尚未加入課程。若已選課，請向授課教師確認成員名單。')).toBeNull();
});
