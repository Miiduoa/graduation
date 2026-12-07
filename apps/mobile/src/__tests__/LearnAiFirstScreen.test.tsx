import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import LearnAiFirstScreen from '../screens/LearnAiFirstScreen';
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
let mockTronClassView: Record<string, unknown> = { phase: 'unavailable', reconnect: false, snapshot: null };
jest.mock('../hooks/useTronClassCoursework', () => ({ useTronClassCoursework: () => mockTronClassView }));
jest.mock('../components/LearningNextClassCard', () => ({ LearningNextClassCard: () => null }));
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
  fireEvent.press(await view.findByRole('button', { name: '資料結構，1 份作業，開啟課程' }));
  expect(mockNavigate).toHaveBeenCalledWith('學習', {
    initial: false,
    screen: 'CourseHub',
    params: { groupId: 'course-a', groupName: '資料結構' },
  });
});

test.each([
  [{ phase: 'disconnected', reconnect: true, snapshot: null }, '連接已到期'],
  [{ phase: 'ready', reconnect: false, snapshot: { homework: [
    { submitted: false, deadline: '2099-01-01T00:00:00.000Z' },
    { submitted: true, deadline: '2099-01-01T00:00:00.000Z' },
  ] } }, '1 份待交作業'],
  [{ phase: 'disconnected', reconnect: false, snapshot: null }, '連接一次，作業就會自動出現在今天、行事曆與助理'],
])('labels the Providence coursework entry by its one connection %#', async (view, label) => {
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(true);
  mockTronClassView = view;
  const screen = render(<LearnAiFirstScreen />);
  expect(await screen.findByText(label)).toBeTruthy();
  mockTronClassView = { phase: 'unavailable', reconnect: false, snapshot: null };
});

test('offers the Providence coursework destination only when enabled', async () => {
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(false);
  const view = render(<LearnAiFirstScreen />);
  await view.findByText('迴歸分析作業');
  expect(view.queryByText('靜宜玩課雲課程與作業')).toBeNull();
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(true);
  view.rerender(<LearnAiFirstScreen />);
  fireEvent.press(view.getByText('靜宜玩課雲課程與作業'));
  expect(mockNavigate).toHaveBeenLastCalledWith('學習', {
    initial: false,
    screen: 'TronClassWorkspace',
    params: undefined,
  });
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
  await view.findByText('資料結構作業');
  expect(view.getByText('資料庫期中報告')).toBeTruthy();

  fireEvent.press(view.getByText('只看：資料結構'));
  expect(view.queryByText('資料庫期中報告')).toBeNull();
  expect(view.getByText('資料結構作業')).toBeTruthy();

  fireEvent.press(view.getByText('所有課程'));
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
  await view.findByText('額外作業 0');
  expect(view.getByText('26 項')).toBeTruthy();
  expect(view.queryByText('額外作業 25')).toBeNull();
  fireEvent.press(view.getByText('顯示更多（尚有 6 項）'));
  expect(view.getByText('額外作業 25')).toBeTruthy();
});

test('課務分區直接切換既有頁面，重按目前分區保留作業搜尋', async () => {
  const view = render(<LearnAiFirstScreen />);
  await view.findByText('迴歸分析作業');
  fireEvent.changeText(view.getByLabelText('搜尋課務'), '迴歸');
  const current = view.getByRole('tab', { name: '課程與作業' });
  expect(current.props.accessibilityState.selected).toBe(true);
  fireEvent.press(current);
  expect(view.getByLabelText('搜尋課務').props.value).toBe('迴歸');
  expect(mockNavigate).not.toHaveBeenCalled();
  fireEvent.press(view.getByRole('tab', { name: '課表' }));
  expect(mockNavigate).toHaveBeenLastCalledWith('學習', {
    initial: false,
    screen: 'PersonalTimetable',
    params: undefined,
  });
});
