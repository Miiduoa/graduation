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
// The week grid is tested on its own; this stand-in exposes its callbacks to the page.
jest.mock('../components/LearnWeekSchedule', () => {
  const { Pressable, Text: MockText } = require('react-native');
  return {
    LearnWeekSchedule: ({ onOpenClass }: { onOpenClass: (event: { title: string }) => void }) => (
      <>
        <Pressable accessibilityRole="button" accessibilityLabel="課表中的資料結構" onPress={() => onOpenClass({ title: '資料結構' })}><MockText>資料結構課</MockText></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="課表中的未知課程" onPress={() => onOpenClass({ title: '沒有對應的課' })}><MockText>未知課</MockText></Pressable>
      </>
    ),
  };
});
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
  const view = render(<LearnAiFirstScreen initialSegment="work" />);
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

test('a course card opens the course with one status pill and no count caption', async () => {
  const view = render(<LearnAiFirstScreen initialSegment="courses" />);
  fireEvent.press(await view.findByRole('button', { name: '資料結構，作業待繳，開啟課程' }));
  expect(mockNavigate).toHaveBeenCalledWith('學習', {
    initial: false,
    screen: 'CourseHub',
    params: { groupId: 'course-a', groupName: '資料結構' },
  });
  expect(view.getByText('作業待繳')).toBeTruthy();
  // No per-row count caption and no per-row grades button.
  expect(view.queryByText(/份作業/)).toBeNull();
  expect(view.queryByText('課程成績')).toBeNull();
});

test('offers the Providence coursework destination only when enabled', async () => {
  mockAuth.profile.schoolId = 'pu';
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(false);
  const view = render(<LearnAiFirstScreen initialSegment="courses" />);
  await view.findByText('資料結構');
  expect(view.queryByText(/^靜宜玩課雲課程/)).toBeNull();
  // Only the student-workspace scope opens the coursework destination.
  jest.mocked(isTronClassDataFetchEnabled).mockImplementation(scope => scope === 'student-workspace');
  view.rerender(<LearnAiFirstScreen initialSegment="courses" />);
  expect(view.queryByText('本校教學平台')).toBeNull();
  fireEvent.press(view.getByText(/^靜宜玩課雲課程/));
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
  mockAuth.profile.schoolId = 'pu';
  try {
    const view = render(<LearnAiFirstScreen initialSegment="courses" />);
    await view.findByText('資料結構');
    fireEvent.press(view.getByText(/^靜宜玩課雲課程/));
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
  const view = render(<LearnAiFirstScreen initialSegment="work" />);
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
  expect(view.getByText('目前沒有符合的課務')).toBeTruthy();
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
  const view = render(<LearnAiFirstScreen initialSegment="work" />);
  await view.findByText('額外作業 0');
  // No item count while nothing is being searched or filtered.
  expect(view.queryByText(/26 項/)).toBeNull();
  expect(view.queryByText('額外作業 25')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '顯示更多，尚有 6 項' }));
  expect(view.getByText('額外作業 25')).toBeTruthy();
});

test('課務 is one page with 課程／待辦／課表 segments in the Figma order; switching keeps the work search', async () => {
  const view = render(<LearnAiFirstScreen initialSegment="work" />);
  await view.findByText('迴歸分析作業');
  fireEvent.changeText(view.getByLabelText('搜尋課務'), '迴歸');
  expect(view.getByRole('tab', { name: '待辦' })).toHaveAccessibilityState({ selected: true });
  expect(view.getAllByRole('tab')).toHaveLength(3);
  // The old summary caption and section pill row are gone.
  expect(view.queryByText(/門課程 ·/)).toBeNull();
  expect(view.queryByText('一週、單日、匯入與空堂')).toBeNull();

  fireEvent.press(view.getByRole('tab', { name: '課程' }));
  expect(view.queryByLabelText('搜尋課務')).toBeNull();
  // Figma M05: 成績與學分 sits under the course list.
  const grades = view.getByRole('button', { name: '成績與學分' });
  expect(grades.props.accessibilityHint).toBe('學期成績、課程回饋與畢業學分');
  fireEvent.press(grades);
  expect(mockNavigate).toHaveBeenLastCalledWith('學習', {
    initial: false,
    screen: 'Grades',
    params: undefined,
  });
  fireEvent.press(view.getByRole('tab', { name: '課表' }));
  // A class opens its own course when it matches one; otherwise the full timetable.
  fireEvent.press(view.getByRole('button', { name: '課表中的資料結構' }));
  expect(mockNavigate).toHaveBeenLastCalledWith('學習', {
    initial: false,
    screen: 'CourseHub',
    params: { groupId: 'course-a', groupName: '資料結構' },
  });
  fireEvent.press(view.getByRole('button', { name: '課表中的未知課程' }));
  expect(mockNavigate).toHaveBeenLastCalledWith('學習', {
    initial: false,
    screen: 'PersonalTimetable',
    params: undefined,
  });
  // The entry opens the personal calendar, whose scope switch also reaches 校園行事曆 and 課表.
  const calendar = view.getByRole('button', { name: '行事曆' });
  expect(calendar.props.accessibilityHint).toBe('開啟個人行事曆，上方可切換校園行事曆與我的課表');
  fireEvent.press(calendar);
  expect(mockNavigate).toHaveBeenLastCalledWith('學習', {
    initial: false,
    screen: 'PersonalCalendar',
    params: undefined,
  });
  expect(view.queryByRole('button', { name: '成績與學分' })).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '匯入課表' }));
  expect(mockNavigate).toHaveBeenLastCalledWith('學習', {
    initial: false,
    screen: 'PersonalImport',
    params: { kind: 'timetable' },
  });

  fireEvent.press(view.getByRole('tab', { name: '待辦' }));
  expect(view.getByLabelText('搜尋課務').props.value).toBe('迴歸');
});

test('a refresh keeps the loaded coursework on screen and a failed refresh says what is shown', async () => {
  const view = render(<LearnAiFirstScreen initialSegment="work" />);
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
  expect(view.queryByText('目前沒有待處理的課務')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '重新讀取課務' }));
  await waitFor(() => expect(view.queryByText(/^暫時無法更新/)).toBeNull());
});

test('the first read shows the coursework skeleton instead of an empty list', async () => {
  let finish!: (value: Awaited<ReturnType<typeof loadStudentHome>>) => void;
  jest.mocked(loadStudentHome).mockImplementationOnce(
    () => new Promise((resolve) => { finish = resolve; }),
  );
  const view = render(<LearnAiFirstScreen initialSegment="work" />);
  expect(view.getByLabelText('正在讀取課程與待辦')).toHaveAccessibilityState({ busy: true });
  expect(view.queryByText('目前沒有待處理的課務')).toBeNull();
  await act(async () => finish(result()));
  expect(view.queryByTestId('learn-skeleton')).toBeNull();
  expect(view.getByText('迴歸分析作業')).toBeTruthy();
});

test('the header has no count summary line', async () => {
  const view = render(<LearnAiFirstScreen initialSegment="work" />);
  await view.findByText('迴歸分析作業');
  expect(view.queryByText(/門課程/)).toBeNull();
  expect(view.queryByText(/項 7 天內到期/)).toBeNull();
});

test('retrying after a failed refresh keeps the notice busy until the new result arrives', async () => {
  const view = render(<LearnAiFirstScreen initialSegment="work" />);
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
  expect(view.queryAllByRole('tab')).toHaveLength(0);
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
    <LearnAiFirstScreen courseScope="enrolled" initialSegment="work" modeSwitch={<Text>授課修課切換</Text>} />,
  );
  await view.findByText('迴歸分析作業');
  expect(view.getByText('授課修課切換')).toBeTruthy();
  expect(view.queryByText('待批改的程式作業')).toBeNull();
  expect(view.queryByText('程式設計（授課）')).toBeNull();
  expect(view.queryByText('只看：程式設計（授課）')).toBeNull();
  fireEvent.press(view.getByRole('tab', { name: '課程' }));
  expect(view.getByRole('button', { name: '資料結構，作業待繳，開啟課程' })).toBeTruthy();
  expect(view.queryByText('程式設計（授課）')).toBeNull();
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
  const view = render(<LearnAiFirstScreen initialSegment="work" />);
  await view.findByText('迴歸分析作業');
  fireEvent.press(view.getByRole('button', { name: '依課程篩選：所有課程' }));
  expect(view.getByRole('button', { name: '只看：專題討論' })).toBeTruthy();
});

test('授課者沒有修課課程時只顯示簡短空狀態，不加說明句', async () => {
  const data = result();
  data.courses[0] = { ...data.courses[0], role: 'owner' };
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(<LearnAiFirstScreen courseScope="enrolled" initialSegment="courses" />);
  await view.findByText('目前沒有修習中的課程');
  expect(view.queryByText(/授課課程請切換/)).toBeNull();
  expect(view.queryByText('迴歸分析作業')).toBeNull();
  expect(view.queryByText(/若已選課/)).toBeNull();
});

test('a failed first read is an error with retry, never an empty course list', async () => {
  jest.mocked(loadStudentHome).mockRejectedValueOnce(new Error('offline'));
  const view = render(<LearnAiFirstScreen initialSegment="courses" />);
  expect(await view.findByText('無法讀取課程')).toBeTruthy();
  expect(view.queryByText('尚未加入課程')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '重新讀取' }));
  expect(await view.findByText('資料結構')).toBeTruthy();
});

test('no courses shows 尚未加入課程 with one primary action and no explanation sentence', async () => {
  jest.mocked(loadStudentHome).mockResolvedValue({ courses: [], tasks: [] });
  const view = render(<LearnAiFirstScreen initialSegment="courses" />);
  expect(await view.findByText('尚未加入課程')).toBeTruthy();
  expect(view.queryByText(/若已選課/)).toBeNull();
  expect(view.getAllByRole('button', { name: '加入課程' }).length).toBeGreaterThan(0);
});

test('course search appears only for long lists and counts only while searching', async () => {
  const data = result();
  data.courses = Array.from({ length: 7 }, (_, i) => ({
    ...data.courses[0],
    id: 'c' + i,
    groupId: 'c' + i,
    name: i === 6 ? '統計學' : '課程 ' + i,
  }));
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(<LearnAiFirstScreen initialSegment="courses" />);
  await view.findByText('統計學');
  expect(view.queryByText(/找到/)).toBeNull();
  fireEvent.changeText(view.getByLabelText('搜尋課程'), '統計');
  expect(view.getByText('找到 1 門課程')).toBeTruthy();
  expect(view.queryByText('課程 0')).toBeNull();
});
