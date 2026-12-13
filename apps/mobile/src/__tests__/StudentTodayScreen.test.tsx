import React from 'react';
import { buildPersonalToday, type PersonalImportRecord } from '@campus/shared';
import { nextTimetableDay, type NextTimetableDay } from '@campus/shared/src/nextTimetableDay';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { AppState, LayoutAnimation, RefreshControl } from 'react-native';
import { askCampusAssistant } from '../features/campusAssistant';
import StudentTodayScreen, { TodayLoadingScreen } from '../screens/StudentTodayScreen';
import { loadStudentHome } from '../data/studentHome';
import type { CourseSpace, InboxTask } from '../data/types';
import {
  formatUpcomingDueLine,
  TODAY_COPY,
  type TodayClass,
} from '@campus/shared/src/pickNextAction';
import { rootNavigateNested } from '../app/rootNavigation';
import { hasTCSession } from '../services/tronClassClient';
import { SENSE_EMPTY_TEXT, SENSE_SECTION_TITLE } from '@campus/shared/src/todaySense';
import { applyTheme, clearSchoolTheme, createDarkTheme } from '../ui/theme';
import { todayClassRowKey } from '../utils/scheduleDisplayDays';

let mockAuth = {
  user: { uid: 'student-a' } as { uid: string } | null,
  profile: { uid: 'student-a', schoolId: 'school-a', role: 'student' } as {
    uid: string;
    schoolId: string;
    role: string;
  } | null,
};
const mockNavigate = jest.fn();
const mockNavigation = { navigate: mockNavigate };
let mockPersonalizationScope: { owner: string; schoolId: string } | null = null;
const mockTimetable = {
  status: 'ready' as 'loading' | 'ready' | 'error' | 'empty',
  scope: { owner: 'firebase:student-a', schoolId: 'school-a' } as {
    owner: string;
    schoolId: string;
  } | null,
  classes: [] as TodayClass[],
  nextDay: null as NextTimetableDay | null,
  unplacedCount: 0,
  refreshing: false,
  termKey: '115|1',
  personalSchedule: null as {
    scope: { owner: string; schoolId: string };
    records: PersonalImportRecord[];
  } | null,
  retry: jest.fn(),
};

jest.mock('../features/campusAssistant', () => ({
  askCampusAssistant: jest.fn(),
  OnDeviceAssistantError: class extends Error {},
}));
jest.mock('../state/auth', () => ({ useAuth: () => mockAuth }));
jest.mock('../data/studentHome', () => ({ loadStudentHome: jest.fn() }));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 80 }));
jest.mock('../services/companionSignalRecorder', () => ({ recordCompanionEvent: jest.fn() }));
jest.mock('../app/useAIOverlay', () => ({ aiOverlay: { open: jest.fn() } }));
jest.mock('../app/rootNavigation', () => ({ rootNavigateNested: jest.fn() }));
jest.mock('../services/tronClassClient', () => ({ hasTCSession: jest.fn(async () => true) }));
jest.mock('../hooks/useTodayTimetableData', () => ({
  useTodayTimetableData: () => mockTimetable,
}));
// The scoped preference UI has its own account/school lifecycle coverage.
jest.mock('../state/personalImportScope', () => ({
  usePersonalImportScope: () => mockPersonalizationScope,
}));
// Entrances run on the native driver, which the test renderer never advances; motion
// tests opt out of reduced motion and assert the animation calls instead.
let mockReducedMotion = true;
jest.mock('../hooks/useReducedMotion', () => ({ useReducedMotion: () => mockReducedMotion }));
jest.mock('@react-navigation/native', () => ({
  NavigationContext: require('react').createContext(null),
  useNavigation: () => mockNavigation,
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
}));

function result(name = '資料結構'): Awaited<ReturnType<typeof loadStudentHome>> {
  const course: CourseSpace = {
    id: 'course-a',
    groupId: 'course-a',
    name,
    unreadCount: 0,
    assignmentCount: 1,
    dueSoonCount: 1,
    quizCount: 1,
    moduleCount: 0,
    activeSessionId: null,
    latestDueAt: null,
  };
  const task: InboxTask = {
    id: 'assignment-a',
    kind: 'assignment',
    groupId: course.groupId,
    groupName: name,
    title: '繳交期末報告',
    subtitle: '報告尚未繳交',
    assignmentId: 'homework-a',
    priority: 1,
    dueAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
  };
  return { courses: [course], tasks: [task], tasksComplete: true };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  // Keep todayClass()'s one-hour offset on the same Taipei day, even in late-night CI runs.
  // Freeze Date while preserving async rendering and animation scheduling.
  jest.useFakeTimers({
    doNotFake: [
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'setImmediate',
      'clearImmediate',
      'nextTick',
      'queueMicrotask',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'performance',
      'hrtime',
    ],
  });
  jest.setSystemTime(new Date('2026-11-03T08:00:00+08:00'));
  jest.clearAllMocks();
  mockReducedMotion = true;
  mockAuth = {
    user: { uid: 'student-a' },
    profile: { uid: 'student-a', schoolId: 'school-a', role: 'student' },
  };
  mockPersonalizationScope = null;
  mockTimetable.status = 'ready';
  mockTimetable.scope = { owner: 'firebase:student-a', schoolId: 'school-a' };
  mockTimetable.classes = [];
  mockTimetable.nextDay = null;
  mockTimetable.unplacedCount = 0;
  mockTimetable.refreshing = false;
  mockTimetable.termKey = '115|1';
  mockTimetable.personalSchedule = null;
  mockTimetable.retry.mockReset().mockResolvedValue(undefined);
  clearSchoolTheme();
  applyTheme('light');
  jest.mocked(loadStudentHome).mockResolvedValue(result());
  jest.mocked(hasTCSession).mockResolvedValue(true);
});

afterEach(() => {
  act(() => applyTheme('light'));
  jest.useRealTimers();
});

test('opens timetable import from the empty timetable state', async () => {
  mockTimetable.status = 'empty';
  const view = render(<StudentTodayScreen />);
  await view.findByText(TODAY_COPY.noTimetable);
  expect(loadStudentHome).toHaveBeenCalledWith('student-a', 'school-a', 'today');
  fireEvent.press(view.getByText(TODAY_COPY.importTimetable));
  expect(rootNavigateNested).toHaveBeenCalledWith('學習', 'PersonalImport', { kind: 'timetable' });
});

test('Today no longer repeats campus service shortcuts, the composer or a greeting', async () => {
  const view = render(<StudentTodayScreen />);
  await view.findAllByText('繳交期末報告');
  expect(view.queryByText('校園服務')).toBeNull();
  for (const label of ['找教室', '查公車', '找餐廳', '查館藏']) {
    expect(view.queryByLabelText('校園服務：' + label)).toBeNull();
  }
  expect(view.queryByLabelText('說出或輸入想做的事')).toBeNull();
  expect(view.queryByText(/想先處理什麼/)).toBeNull();
  expect(view.queryByText('學生證')).toBeNull();
  expect(view.queryByText(/下一件事/)).toBeNull();
  expect(view.queryByText(/更新$/)).toBeNull();
  expect(askCampusAssistant).not.toHaveBeenCalled();
});

test('a confirmed empty timetable offers import without a setup caption', async () => {
  mockTimetable.status = 'empty';
  const view = render(<StudentTodayScreen />);
  await view.findByText(TODAY_COPY.noTimetable);
  expect(view.queryByText('匯入課表截圖或檔案，下次打開就能查看上課時間與教室。')).toBeNull();
  fireEvent.press(view.getByText(TODAY_COPY.importTimetable));
  expect(rootNavigateNested).toHaveBeenCalledWith('學習', 'PersonalImport', { kind: 'timetable' });
  // A failed timetable read is not a confirmed empty timetable: no import offer, only retry.
  mockTimetable.status = 'error';
  view.rerender(<StudentTodayScreen />);
  expect(view.queryByText(TODAY_COPY.noTimetable)).toBeNull();
  expect(view.queryByText(TODAY_COPY.importTimetable)).toBeNull();
  expect(view.getByText(TODAY_COPY.timetableUnavailable)).toBeTruthy();
});

test.each(['assignment', 'quiz'] as const)('opens the course from a %s todo row', async (kind) => {
  const data = result();
  data.tasks[0].kind = kind;
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(<StudentTodayScreen />);
  fireEvent.press(await view.findByLabelText('繳交期末報告，資料結構'));
  expect(mockNavigate).toHaveBeenCalledWith('學習', {
    initial: false,
    screen: 'CourseHub',
    params: { courseSpaceId: 'course-a', groupId: 'course-a', section: 'week' },
  });
});

test('a todo without a course ID carries the course name to Classroom search', async () => {
  const data = result();
  data.tasks[0].groupId = '  ';
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(<StudentTodayScreen />);
  fireEvent.press(await view.findByLabelText('繳交期末報告，資料結構'));
  expect(mockNavigate).toHaveBeenCalledWith('學習', {
    initial: false,
    screen: 'Classroom',
    params: { q: '資料結構', from: 'timetable' },
  });
});

test('a failed refresh hides old records and never turns the failure into an empty inbox', async () => {
  const view = render(<StudentTodayScreen />);
  await view.findAllByText('繳交期末報告');
  jest.mocked(loadStudentHome).mockRejectedValueOnce(new Error('permission-denied'));
  fireEvent(view.UNSAFE_getByType(RefreshControl), 'refresh');
  await view.findByText('暫時讀不到課程資料');
  expect(view.queryByText('繳交期末報告')).toBeNull();
  expect(view.queryByText(/目前沒有/)).toBeNull();
  expect(view.queryByText(SENSE_EMPTY_TEXT)).toBeNull();
  expect(view.queryByText(SENSE_SECTION_TITLE)).toBeNull();
  fireEvent.press(view.getByText('重新讀取'));
  await view.findAllByText('繳交期末報告');
});

test.each(['account', 'school'])(
  'changing the %s immediately masks old records and ignores late responses',
  async (change) => {
    const old = deferred<ReturnType<typeof result>>();
    const next = deferred<ReturnType<typeof result>>();
    const view = render(<StudentTodayScreen />);
    await view.findAllByText('繳交期末報告');
    jest.mocked(loadStudentHome).mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
    fireEvent(view.UNSAFE_getByType(RefreshControl), 'refresh');
    mockAuth =
      change === 'account'
        ? { user: { uid: 'student-b' }, profile: { ...mockAuth.profile!, uid: 'student-b' } }
        : { ...mockAuth, profile: { ...mockAuth.profile!, schoolId: 'school-b' } };
    view.rerender(<StudentTodayScreen />);
    expect(view.queryByText('繳交期末報告')).toBeNull();
    expect(view.getByTestId('today-skeleton')).toBeTruthy();
    await act(async () => old.resolve(result('過期課程')));
    expect(view.queryByText('過期課程')).toBeNull();
    await act(async () => next.resolve({ ...result('新課程'), tasks: [] }));
    expect(view.queryByText('過期課程')).toBeNull();
    expect(view.getByText('今天')).toBeTruthy();
  },
);

test('a profile from the previous account cannot supply the school for coursework', async () => {
  mockAuth = { ...mockAuth, user: { uid: 'student-b' } };
  jest.mocked(loadStudentHome).mockRejectedValueOnce(new Error('school missing'));
  const view = render(<StudentTodayScreen />);
  await view.findByText('暫時讀不到課程資料');
  expect(loadStudentHome).toHaveBeenCalledWith('student-b', undefined, 'today');
});

test('signed out, Today offers public entries and sign-in instead of a sentence', async () => {
  mockAuth = { user: null, profile: null };
  const view = render(<StudentTodayScreen />);
  expect(await view.findByRole('button', { name: '探索校園' })).toBeTruthy();
  expect(view.getByRole('button', { name: '我的課表' })).toBeTruthy();
  expect(view.getByRole('button', { name: '個人行事曆' })).toBeTruthy();
  expect(view.queryByText(TODAY_COPY.unsigned)).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '登入帳號' }));
  expect(rootNavigateNested).toHaveBeenCalledWith('我的', 'MeHome');
  expect(loadStudentHome).not.toHaveBeenCalled();
});

test('shows the LMS-unconnected sentence instead of an empty homework list', async () => {
  jest.mocked(hasTCSession).mockResolvedValue(false);
  jest.mocked(loadStudentHome).mockResolvedValue({ courses: [], tasks: [] });
  const view = render(<StudentTodayScreen />);
  expect(await view.findByText(TODAY_COPY.lmsUnconnected)).toBeTruthy();
});

test('keeps other blocks when the timetable cannot be read', async () => {
  mockTimetable.status = 'error';
  const view = render(<StudentTodayScreen />);
  await view.findByText(TODAY_COPY.timetableUnavailable);
  fireEvent.press(view.getByText(TODAY_COPY.retry));
  expect(mockTimetable.retry).toHaveBeenCalled();
  expect((await view.findAllByText('繳交期末報告')).length).toBeGreaterThan(0);
});

test('does not keep sense cards or sample recommendations on today', async () => {
  const view = render(<StudentTodayScreen />);
  await view.findAllByText('繳交期末報告');
  expect(view.queryByText(SENSE_SECTION_TITLE)).toBeNull();
  expect(view.queryByText(/為你推薦|智慧|AI 幫你/)).toBeNull();
});

test('shows a future deadline once with its calendar date and a direct action', async () => {
  const data = result();
  const dueAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
  data.tasks[0].dueAt = dueAt;
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(<StudentTodayScreen />);
  expect(await view.findAllByText('繳交期末報告')).toHaveLength(1);
  expect(
    view.getByText(
      formatUpcomingDueLine({
        id: data.tasks[0].id,
        title: data.tasks[0].title,
        courseName: data.tasks[0].groupName,
        dueAt: dueAt.getTime(),
      }),
    ),
  ).toBeTruthy();
  expect(view.queryByText(TODAY_COPY.dueToday)).toBeNull();
  expect(view.getByText(TODAY_COPY.goSubmit)).toBeTruthy();
});

test('shows the earliest overdue item instead of the empty-day sentence', async () => {
  const data = result();
  data.tasks[0].dueAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(<StudentTodayScreen />);
  expect(await view.findByText(TODAY_COPY.overdueDays(2))).toBeTruthy();
  expect(view.getAllByText('繳交期末報告')).toHaveLength(1);
  expect(view.getByText(TODAY_COPY.goSubmit)).toBeTruthy();
  expect(view.queryByText(TODAY_COPY.emptyDay)).toBeNull();
  expect(view.getAllByText(/已逾期/).length).toBeGreaterThan(0);
});

test('reveals the remaining work inline and lets the student collapse the list', async () => {
  const data = result();
  data.tasks = [0, 1, 2, 3].map((index) => ({
    ...data.tasks[0],
    id: `assignment-${index}`,
    assignmentId: `homework-${index}`,
    title: `作業 ${index}`,
  }));
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(<StudentTodayScreen />);
  const more = await view.findByText(TODAY_COPY.moreTodos(1));
  expect(view.queryByLabelText('作業 3，資料結構')).toBeNull();
  fireEvent.press(more);
  expect(view.getByLabelText('作業 3，資料結構')).toBeTruthy();
  expect(view.getByText('收合待辦')).toBeTruthy();
  expect(rootNavigateNested).not.toHaveBeenCalled();
  fireEvent.press(view.getByLabelText('作業 3，資料結構'));
  expect(mockNavigate).toHaveBeenCalledWith('學習', {
    initial: false,
    screen: 'CourseHub',
    params: { courseSpaceId: 'course-a', groupId: 'course-a', section: 'week' },
  });
  fireEvent.press(view.getByText('收合待辦'));
  expect(view.queryByLabelText('作業 3，資料結構')).toBeNull();
  expect(view.getByText(TODAY_COPY.moreTodos(1))).toBeTruthy();
});

test('switching schools hides a previously expanded list', async () => {
  const data = result();
  data.tasks = [0, 1, 2, 3].map((index) => ({
    ...data.tasks[0],
    id: `assignment-${index}`,
    assignmentId: `homework-${index}`,
    title: `作業 ${index}`,
  }));
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(<StudentTodayScreen />);
  fireEvent.press(await view.findByText(TODAY_COPY.moreTodos(1)));
  expect(view.getByLabelText('作業 3，資料結構')).toBeTruthy();
  mockAuth = { ...mockAuth, profile: { ...mockAuth.profile!, schoolId: 'school-b' } };
  view.rerender(<StudentTodayScreen />);
  await view.findByText(TODAY_COPY.moreTodos(1));
  expect(view.queryByLabelText('作業 3，資料結構')).toBeNull();
});

test('a malformed deadline stays visible as undated instead of disappearing', async () => {
  const data = result();
  data.tasks[0].dueAt = new Date(Number.NaN);
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(<StudentTodayScreen />);
  expect((await view.findAllByText('繳交期末報告')).length).toBeGreaterThan(0);
  expect(view.getAllByText(/未設截止時間/).length).toBeGreaterThan(0);
  fireEvent.press(view.getByLabelText('繳交期末報告，資料結構'));
  expect(mockNavigate).toHaveBeenCalledWith('學習', {
    initial: false,
    screen: 'CourseHub',
    params: { courseSpaceId: 'course-a', groupId: 'course-a', section: 'week' },
  });
});

test('an empty loaded task list says so instead of leaving a blank section', async () => {
  jest.mocked(loadStudentHome).mockResolvedValue({ courses: [], tasks: [] });
  const view = render(<StudentTodayScreen />);
  expect(await view.findByText('目前沒有待處理的作業或測驗。')).toBeTruthy();
});

test('keeps an assignment without a deadline visible and actionable', async () => {
  const data = result();
  data.tasks[0].dueAt = undefined;
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(<StudentTodayScreen />);
  expect((await view.findAllByText('繳交期末報告')).length).toBeGreaterThan(0);
  expect(view.getAllByText(/未設截止時間/).length).toBeGreaterThan(0);
  expect(view.queryByText(TODAY_COPY.emptyDay)).toBeNull();
});

test('pull-to-refresh keeps current records visible and stays active until both sources finish', async () => {
  const view = render(<StudentTodayScreen />);
  await view.findAllByText('繳交期末報告');
  const home = deferred<ReturnType<typeof result>>();
  const timetable = deferred<void>();
  jest.mocked(loadStudentHome).mockReturnValueOnce(home.promise);
  mockTimetable.retry.mockReturnValueOnce(timetable.promise);

  fireEvent(view.UNSAFE_getByType(RefreshControl), 'refresh');
  expect(view.UNSAFE_getByType(RefreshControl).props.refreshing).toBe(true);
  expect(view.getAllByText('繳交期末報告').length).toBeGreaterThan(0);
  await act(async () => home.resolve(result()));
  expect(view.UNSAFE_getByType(RefreshControl).props.refreshing).toBe(true);
  await act(async () => timetable.resolve());
  expect(view.UNSAFE_getByType(RefreshControl).props.refreshing).toBe(false);
});

test('the explicit submit button opens the real assignment', async () => {
  const data = result();
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(<StudentTodayScreen />);
  const course = await view.findByLabelText('繳交期末報告，資料結構');
  const submit = view.getByRole('button', { name: '去繳交，繳交期末報告' });
  expect(course).not.toContainElement(submit);
  fireEvent.press(submit);
  expect(mockNavigate).toHaveBeenCalledTimes(1);
  expect(mockNavigate).toHaveBeenCalledWith('學習', {
    initial: false,
    screen: 'HomeworkSubmit',
    params: {
      courseId: 'course-a',
      hwId: 'homework-a',
      hwTitle: '繳交期末報告',
      dueAt: data.tasks[0].dueAt?.toISOString(),
      scrollToSubmit: true,
    },
  });
});

test.each(['error', 'empty'] as const)(
  'an %s timetable never tells the student the day is free',
  async (status) => {
    mockTimetable.status = status;
    jest.mocked(loadStudentHome).mockResolvedValue({ courses: [], tasks: [] });
    const view = render(<StudentTodayScreen />);
    await view.findByText(
      status === 'error' ? TODAY_COPY.timetableUnavailable : TODAY_COPY.noTimetable,
    );
    expect(view.queryByText(TODAY_COPY.emptyDay)).toBeNull();
  },
);

test('the empty schedule follows OLED mode and keeps the full timetable reachable', async () => {
  jest.mocked(loadStudentHome).mockResolvedValue({ courses: [], tasks: [] });
  const view = render(<StudentTodayScreen />);
  await view.findByText('今天沒有排課。');
  act(() => applyTheme('dark'));
  expect(view.getByTestId('student-today')).toHaveStyle({
    backgroundColor: createDarkTheme().colors.bg,
  });
  expect(view.getByText('今天沒有排課。')).toHaveStyle({
    color: createDarkTheme().colors.textSecondary,
  });
  expect(view.getByText('接下來')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '看課表' }));
  expect(rootNavigateNested).toHaveBeenCalledWith('學習', 'PersonalTimetable', { term: '115|1' });
});

function todayClass(
  overrides: {
    id?: string;
    title?: string;
    location?: string;
    startAt?: number;
    endAt?: number;
    originalDate?: string;
    courseId?: string;
    courseCode?: string;
    courseWorkNav?: import('../hooks/timetableClassroomNav').TimetableClassroomDestination | false;
  } = {},
) {
  const startAt = overrides.startAt ?? Date.now() + 60 * 60 * 1000;
  const endAt = overrides.endAt ?? startAt + 50 * 60 * 1000;
  const title = overrides.title ?? '資料結構';
  const courseId = overrides.courseId;
  const courseCode = overrides.courseCode;
  const courseWorkNav =
    overrides.courseWorkNav === false
      ? undefined
      : (overrides.courseWorkNav ??
        (courseId
          ? { kind: 'linked' as const, screen: 'CourseHub' as const, params: { courseId } }
          : title.trim()
            ? {
                kind: 'search' as const,
                screen: 'Classroom' as const,
                params: {
                  q: title.trim(),
                  from: 'timetable' as const,
                  ...(courseCode ? { code: courseCode } : {}),
                },
              }
            : undefined));
  return {
    id: overrides.id ?? 'class-a',
    title,
    location: overrides.location ?? '主顧 303',
    startAt,
    endAt,
    originalDate: overrides.originalDate,
    courseId,
    courseCode,
    ...(courseWorkNav ? { courseWorkNav } : {}),
  };
}

test('two makeup classes at the same time keep distinct list keys by original date', async () => {
  jest.mocked(loadStudentHome).mockResolvedValue({ courses: [], tasks: [] });
  const startAt = Date.parse('2026-11-03T08:00:00+08:00');
  const endAt = Date.parse('2026-11-03T09:00:00+08:00');
  const first = todayClass({
    id: 'course-a',
    originalDate: '2026-11-02',
    startAt,
    endAt,
    location: '補課教室 1',
  });
  const second = todayClass({
    id: 'course-a',
    originalDate: '2026-11-09',
    startAt,
    endAt,
    location: '補課教室 2',
  });
  expect(todayClassRowKey(first)).toBe(JSON.stringify(['course-a', '2026-11-02', startAt, endAt]));
  expect(todayClassRowKey(second)).not.toBe(todayClassRowKey(first));
  expect(todayClassRowKey(first)).not.toBe(JSON.stringify(['course-a', startAt, endAt]));
  mockTimetable.classes = [first, second];
  const view = render(<StudentTodayScreen />);
  expect(await view.findByText('補課教室 1・至 09:00')).toBeTruthy();
  expect(view.getByText('補課教室 2・至 09:00')).toBeTruthy();
});

test('today class without linkedCourseId opens Classroom with timetable search params', async () => {
  jest.mocked(loadStudentHome).mockResolvedValue({ courses: [], tasks: [] });
  mockTimetable.classes = [todayClass({ courseCode: 'CS301' })];
  const view = render(<StudentTodayScreen />);
  fireEvent.press(await view.findByRole('button', { name: /^下一堂課，資料結構，/ }));
  expect(view.getAllByText('資料結構')).toHaveLength(1);
  expect(mockNavigate).toHaveBeenCalledWith('學習', {
    initial: false,
    screen: 'Classroom',
    params: { q: '資料結構', from: 'timetable', code: 'CS301' },
  });
});

test('today class with linkedCourseId still opens CourseHub', async () => {
  jest.mocked(loadStudentHome).mockResolvedValue({ courses: [], tasks: [] });
  mockTimetable.classes = [
    todayClass({
      courseId: 'cw_11111111-1111-4111-8111-111111111111',
      courseCode: 'CS301',
    }),
  ];
  const view = render(<StudentTodayScreen />);
  fireEvent.press(await view.findByRole('button', { name: /^下一堂課，資料結構，/ }));
  expect(view.getAllByText('資料結構')).toHaveLength(1);
  expect(mockNavigate).toHaveBeenCalledWith('學習', {
    initial: false,
    screen: 'CourseHub',
    params: {
      courseSpaceId: 'cw_11111111-1111-4111-8111-111111111111',
      groupId: 'cw_11111111-1111-4111-8111-111111111111',
      section: 'week',
    },
  });
});

test('today class with blank course name resolves via courseWorkNavForClass to Classroom home', async () => {
  jest.mocked(loadStudentHome).mockResolvedValue({ courses: [], tasks: [] });
  mockTimetable.classes = [
    todayClass({
      title: '   ',
      location: '',
      courseWorkNav: false,
    }),
  ];
  const view = render(<StudentTodayScreen />);
  fireEvent.press(await view.findByText('至 09:50'));
  expect(view.queryByText('教室未填')).toBeNull();
  expect(mockNavigate).toHaveBeenCalledWith('學習', {
    initial: false,
    screen: 'Classroom',
    params: {},
  });
});

test('today class list press without linkedCourseId opens Classroom search', async () => {
  jest.mocked(loadStudentHome).mockResolvedValue({ courses: [], tasks: [] });
  mockTimetable.classes = [todayClass({ courseCode: 'CS301', title: '資料結構' })];
  const view = render(<StudentTodayScreen />);
  fireEvent.press(await view.findByText('主顧 303・至 09:50'));
  expect(mockNavigate).toHaveBeenCalledWith('學習', {
    initial: false,
    screen: 'Classroom',
    params: { q: '資料結構', from: 'timetable', code: 'CS301' },
  });
});

test('today class list press with linkedCourseId opens CourseHub', async () => {
  jest.mocked(loadStudentHome).mockResolvedValue({ courses: [], tasks: [] });
  mockTimetable.classes = [
    todayClass({
      title: '資料結構',
      courseId: 'cw_11111111-1111-4111-8111-111111111111',
      courseCode: 'CS301',
    }),
  ];
  const view = render(<StudentTodayScreen />);
  fireEvent.press(await view.findByText('主顧 303・至 09:50'));
  expect(mockNavigate).toHaveBeenCalledWith('學習', {
    initial: false,
    screen: 'CourseHub',
    params: {
      courseSpaceId: 'cw_11111111-1111-4111-8111-111111111111',
      groupId: 'cw_11111111-1111-4111-8111-111111111111',
      section: 'week',
    },
  });
});

test.each([-48, 3, 72])(
  'the single work row opens its course for a deadline offset of %s hours',
  async (hours) => {
    const data = result();
    data.tasks[0].dueAt = new Date(Date.now() + hours * 60 * 60 * 1000);
    jest.mocked(loadStudentHome).mockResolvedValue(data);
    const view = render(<StudentTodayScreen />);
    expect(await view.findAllByText('繳交期末報告')).toHaveLength(1);
    fireEvent.press(view.getByLabelText('繳交期末報告，資料結構'));
    expect(mockNavigate).toHaveBeenCalledWith('學習', {
      initial: false,
      screen: 'CourseHub',
      params: { courseSpaceId: 'course-a', groupId: 'course-a', section: 'week' },
    });
  },
);

test('after classes end, the work row and its separate submit button retain their destinations', async () => {
  const data = result();
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  mockTimetable.classes = [
    todayClass({
      startAt: Date.now() - 2 * 60 * 60 * 1000,
      endAt: Date.now() - 60 * 60 * 1000,
    }),
  ];
  const view = render(<StudentTodayScreen />);
  await view.findByLabelText('繳交期末報告，資料結構');
  expect(view.queryByText('已結束')).toBeNull();
  fireEvent.press(view.getByLabelText('繳交期末報告，資料結構'));
  expect(mockNavigate).toHaveBeenLastCalledWith('學習', {
    initial: false,
    screen: 'CourseHub',
    params: { courseSpaceId: 'course-a', groupId: 'course-a', section: 'week' },
  });
  const submit = view.getByRole('button', { name: '去繳交，繳交期末報告' });
  expect(view.getByLabelText('繳交期末報告，資料結構')).not.toContainElement(submit);
  fireEvent.press(submit);
  expect(mockNavigate).toHaveBeenCalledTimes(2);
  expect(mockNavigate).toHaveBeenLastCalledWith('學習', {
    initial: false,
    screen: 'HomeworkSubmit',
    params: expect.objectContaining({
      courseId: 'course-a',
      hwId: 'homework-a',
      scrollToSubmit: true,
    }),
  });
});

test.each([
  { hours: 2, afterClass: false },
  { hours: 72, afterClass: false },
  { hours: 72, afterClass: true },
])(
  'the quiz row opens the exact quiz or its course with deadline $hours hours away',
  async ({ hours, afterClass }) => {
    const data = result();
    const dueAt = new Date(Date.now() + hours * 60 * 60 * 1000);
    data.tasks.push({
      ...data.tasks[0],
      id: 'quiz-b',
      kind: 'quiz',
      title: '排序測驗',
      assignmentId: 'quiz-42',
      dueAt,
    });
    data.tasks[0].dueAt = new Date(Date.now() + 6 * 24 * 60 * 60 * 1000);
    jest.mocked(loadStudentHome).mockResolvedValue(data);
    if (afterClass) {
      mockTimetable.classes = [
        todayClass({ startAt: Date.now() - 7200000, endAt: Date.now() - 3600000 }),
      ];
    }
    const view = render(<StudentTodayScreen />);
    expect(await view.findAllByText('排序測驗')).toHaveLength(1);
    const quiz = view.getByRole('button', { name: '去作答，排序測驗' });
    const course = view.getByRole('button', { name: '排序測驗，資料結構' });
    const buttons = view.getAllByRole('button');
    expect(buttons.indexOf(course)).toBeLessThan(
      buttons.indexOf(view.getByLabelText('繳交期末報告，資料結構')),
    );
    expect(course).not.toContainElement(quiz);
    fireEvent.press(quiz);
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith('學習', {
      initial: false,
      screen: 'QuizTaking',
      params: {
        groupId: 'course-a',
        groupName: '資料結構',
        quizId: 'quiz-42',
        dueAt: dueAt.toISOString(),
      },
    });
    fireEvent.press(course);
    expect(mockNavigate).toHaveBeenCalledTimes(2);
    expect(mockNavigate).toHaveBeenLastCalledWith('學習', {
      initial: false,
      screen: 'CourseHub',
      params: { courseSpaceId: 'course-a', groupId: 'course-a', section: 'week' },
    });
  },
);

test('a quiz due after Taipei midnight shows its actual date while it is still the previous evening', async () => {
  jest.setSystemTime(new Date('2026-11-03T23:55:00+08:00'));
  const data = result();
  data.tasks[0] = {
    ...data.tasks[0],
    kind: 'quiz',
    assignmentId: 'quiz-42',
    title: '排序測驗',
    dueAt: new Date('2026-11-04T00:05:00+08:00'),
  };
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(<StudentTodayScreen />);
  // The next-up card names the real day (明天), and the to-do row shows its date.
  expect(within(await view.findByTestId('today-next-up')).getByText('明天 00:05 截止')).toBeVisible();
  expect(view.getByText('11/4 週三 00:05 截止')).toBeVisible();
  expect(view.queryByText(TODAY_COPY.dueToday)).toBeNull();
  expect(view.getByRole('button', { name: '去作答，排序測驗' })).toBeVisible();
});

test('a class starting soon keeps the urgent quiz visible in the collapsed list above 13 late assignments', async () => {
  const data = result();
  const dueAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
  data.tasks = [
    {
      ...data.tasks[0],
      id: 'quiz-urgent',
      kind: 'quiz',
      title: '期中考',
      assignmentId: 'quiz-42',
      dueAt,
    },
    ...Array.from({ length: 13 }, (_, i) => ({
      ...data.tasks[0],
      id: `late-${i}`,
      title: `補交 ${i}`,
      assignmentId: `old-${i}`,
      dueAt: new Date(Date.now() - (13 - i) * 60 * 60 * 1000),
      lateSubmissionAllowed: true,
    })),
  ];
  mockTimetable.classes = [todayClass({ startAt: Date.now() + 15 * 60 * 1000 })];
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(<StudentTodayScreen />);
  await view.findByRole('button', { name: /^下一堂課，/ });
  expect(view.getByRole('button', { name: '期中考，資料結構' })).toBeVisible();
  const headings = view.getAllByRole('header').map((node) => node.props.children);
  expect(headings.indexOf('接下來')).toBeLessThan(headings.indexOf('待處理'));
  fireEvent.press(view.getByRole('button', { name: '去作答，期中考' }));
  expect(mockNavigate).toHaveBeenCalledWith('學習', {
    initial: false,
    screen: 'QuizTaking',
    params: {
      groupId: 'course-a',
      groupName: '資料結構',
      quizId: 'quiz-42',
      dueAt: dueAt.toISOString(),
    },
  });
  expect(view.getByText(TODAY_COPY.moreTodos(11))).toBeVisible();
  expect(view.queryByLabelText('補交 2，資料結構')).toBeNull();
});

test.each(['assignment', 'quiz'] as const)(
  'surfaces the nearest verified %s as the next-action card above the lists',
  async (kind) => {
    mockTimetable.status = 'empty';
    const data = result();
    const dueAt = new Date('2026-11-04T07:00:00+08:00');
    data.tasks.push({
      ...data.tasks[0],
      kind,
      title: '實作練習',
      id: 'next',
      assignmentId: 'work-next',
      dueAt,
    });
    jest.mocked(loadStudentHome).mockResolvedValue(data);
    const view = render(<StudentTodayScreen />);
    const card = await view.findByTestId('today-next-up');
    const order = view.root.findAll(() => true);
    expect(order.indexOf(card)).toBeLessThan(order.indexOf(view.getByText('待處理')));
    expect(within(card).getByText('資料結構\n實作練習')).toBeVisible();
    expect(within(card).getByText('明天 07:00 截止')).toBeVisible();
    expect(view.queryByText(/依據課程待辦/)).toBeNull();
    const label = kind === 'quiz' ? '繼續準備測驗' : '繼續準備作業';
    expect(within(card).getByText(label)).toBeVisible();
    fireEvent.press(view.getByRole('button', { name: `${label}：資料結構\n實作練習` }));
    expect(mockNavigate).toHaveBeenCalledWith('學習', {
      initial: false,
      screen: kind === 'quiz' ? 'QuizTaking' : 'HomeworkSubmit',
      params: expect.objectContaining(
        kind === 'quiz' ? { quizId: 'work-next' } : { hwId: 'work-next' },
      ),
    });
    expect(askCampusAssistant).not.toHaveBeenCalled();
  },
);

test.each([
  'incomplete',
  'teacher',
  'scope',
  'expired session',
  'missing target',
  'outside 24 hours',
] as const)('withholds the standalone deadline cue with %s', async (condition) => {
  mockTimetable.status = 'empty';
  const data = result();
  data.tasks[0].dueAt = new Date(
    Date.now() + (condition === 'outside 24 hours' ? 25 : 2) * 3_600_000,
  );
  if (condition === 'teacher') mockAuth.profile!.role = 'teacher';
  if (condition === 'scope')
    mockTimetable.scope = { owner: 'firebase:student-a', schoolId: 'school-b' };
  if (condition === 'expired session') Object.assign(mockAuth, { tokenExpired: true });
  if (condition === 'missing target') data.tasks[0].assignmentId = '';
  jest
    .mocked(loadStudentHome)
    .mockResolvedValue({ ...data, tasksComplete: condition !== 'incomplete' });
  const view = render(<StudentTodayScreen />);
  await view.findAllByText('繳交期末報告');
  expect(view.queryByTestId('today-next-up')).toBeNull();
});

test('a deadline that passes between renders cannot open the old action', async () => {
  mockTimetable.status = 'empty';
  const data = result();
  data.tasks[0].dueAt = new Date(Date.now() + 500);
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(<StudentTodayScreen />);
  const button = await view.findByRole('button', { name: /^繼續準備作業：/ });
  jest.setSystemTime(new Date(Date.now() + 1_000));
  fireEvent.press(button);
  expect(mockNavigate).not.toHaveBeenCalled();
});

test.each(['assignment', 'quiz'] as const)(
  'shows the class deadline before the list and opens the exact %s',
  async (kind) => {
    const dueAt = new Date('2026-11-03T09:20:00+08:00');
    const data = result();
    const original = data.tasks[0];
    data.tasks.push({ ...original, kind, id: 'near', assignmentId: 'near-id', dueAt });
    mockTimetable.classes = [todayClass({ title: '網路概論' })];
    jest.mocked(loadStudentHome).mockResolvedValue(data);
    const view = render(<StudentTodayScreen />);
    const button = await view.findByRole('button', {
      name: `繼續準備${kind === 'quiz' ? '測驗' : '作業'}：資料結構\n繳交期末報告`,
    });
    const order = view.root.findAll(() => true);
    expect(order.indexOf(view.getByTestId('today-next-up'))).toBeLessThan(
      order.indexOf(view.getByText('待處理')),
    );
    expect(view.getByText(/網路概論.*09:00.*09:50.*09:20/)).toBeVisible();
    fireEvent.press(button);
    expect(mockNavigate).toHaveBeenCalledWith('學習', {
      initial: false,
      screen: kind === 'quiz' ? 'QuizTaking' : 'HomeworkSubmit',
      params:
        kind === 'quiz'
          ? {
              groupId: original.groupId,
              groupName: original.groupName,
              quizId: 'near-id',
              dueAt: dueAt.toISOString(),
            }
          : {
              courseId: original.groupId,
              hwTitle: original.title,
              hwId: 'near-id',
              dueAt: dueAt.toISOString(),
              scrollToSubmit: true,
            },
    });
    jest.mocked(loadStudentHome).mockResolvedValue({ ...data, tasks: [original] });
    fireEvent(view.UNSAFE_getByType(RefreshControl), 'refresh');
    await waitFor(() => expect(view.queryByTestId('today-next-up')).toBeNull());
  },
);

test.each(['account', 'school', 'timetable', 'coursework', 'truncated', 'missing-id'] as const)(
  'hides the deadline reminder once its %s evidence is unavailable',
  async (change) => {
    const data = result();
    data.tasks[0].dueAt = new Date('2026-11-03T09:20:00+08:00');
    mockTimetable.classes = [todayClass()];
    jest.mocked(loadStudentHome).mockResolvedValue(data);
    const view = render(<StudentTodayScreen />);
    let button = await view.findByRole('button', { name: /^繼續準備作業：/ });
    // The class-linked deadline is shown before its evidence goes away.
    expect(view.getByText(/上課・09:20 截止/)).toBeVisible();
    while (button.parent && !button.props.onPress) button = button.parent;
    const stalePress = button.props.onPress;
    expect(typeof stalePress).toBe('function');
    if (change === 'account' || change === 'school') {
      mockTimetable.scope =
        change === 'account'
          ? { owner: 'nuni:student-a', schoolId: 'school-a' }
          : { owner: 'firebase:student-a', schoolId: 'school-b' };
    } else if (change === 'timetable') {
      mockTimetable.status = 'error';
    } else {
      if (change === 'coursework')
        jest.mocked(loadStudentHome).mockRejectedValue(new Error('offline'));
      if (change === 'truncated')
        jest.mocked(loadStudentHome).mockResolvedValue({ ...data, tasksComplete: false });
      if (change === 'missing-id') {
        jest
          .mocked(loadStudentHome)
          .mockResolvedValue({ ...data, tasks: [{ ...data.tasks[0], assignmentId: '' }] });
      }
      fireEvent(view.UNSAFE_getByType(RefreshControl), 'refresh');
    }
    view.rerender(<StudentTodayScreen />);
    await waitFor(() => expect(view.queryByText(/上課・09:20 截止/)).toBeNull());
    act(() => stalePress());
    expect(mockNavigate).not.toHaveBeenCalled();
  },
);

test.each(['114|1', '116|1', ''])(
  'does not attribute a deadline to an unverified semester %s',
  async (term) => {
    const data = result();
    data.tasks[0].dueAt = new Date('2026-11-03T09:20:00+08:00');
    mockTimetable.termKey = term;
    mockTimetable.classes = [todayClass()];
    jest.mocked(loadStudentHome).mockResolvedValue(data);
    const view = render(<StudentTodayScreen />);
    await view.findAllByText('繳交期末報告');
    expect(view.queryByText(/上課・09:20 截止/)).toBeNull();
  },
);

test('rechecks coursework once on returning to the foreground and withdraws a completed assignment', async () => {
  const data = result();
  data.tasks[0].dueAt = new Date('2026-11-03T09:20:00+08:00');
  mockTimetable.classes = [todayClass()];
  jest.mocked(loadStudentHome).mockResolvedValueOnce(data);
  const pending = deferred<ReturnType<typeof result>>();
  jest.mocked(loadStudentHome).mockReturnValueOnce(pending.promise);
  const listeners = new Set<(state: string) => void>();
  const original = AppState.addEventListener;
  AppState.addEventListener = (_event, listener) => {
    const callback = listener as (state: string) => void;
    listeners.add(callback);
    return {
      remove: () => {
        listeners.delete(callback);
      },
    };
  };
  try {
    const view = render(<StudentTodayScreen />);
    await view.findByTestId('today-next-up');
    act(() => listeners.forEach((listener) => listener('background')));
    expect(view.queryByTestId('today-next-up')).toBeNull();
    act(() => {
      for (const listener of listeners) {
        listener('active');
        listener('active');
      }
    });
    expect(loadStudentHome).toHaveBeenCalledTimes(2);
    expect(view.queryByTestId('today-next-up')).toBeNull();
    await act(async () => pending.resolve({ ...data, tasks: [] }));
    expect(view.queryByTestId('today-next-up')).toBeNull();
  } finally {
    AppState.addEventListener = original;
  }
});

test('rereads both sources once when the Taipei date changes while focused', async () => {
  jest.setSystemTime(new Date('2026-11-03T23:59:30+08:00'));
  const intervals = jest.spyOn(global, 'setInterval');
  try {
    const view = render(<StudentTodayScreen />);
    await view.findAllByText('繳交期末報告');
    const tick = intervals.mock.calls.find(([, delay]) => delay === 60_000)?.[0];
    expect(typeof tick).toBe('function');
    jest.setSystemTime(new Date('2026-11-04T00:00:30+08:00'));
    await act(async () => {
      (tick as () => void)();
      (tick as () => void)();
    });
    expect(loadStudentHome).toHaveBeenCalledTimes(2);
    expect(mockTimetable.retry).toHaveBeenCalledTimes(1);
  } finally {
    intervals.mockRestore();
  }
});

test('a class in progress keeps its state in the label and the timetable comes before the work', async () => {
  mockTimetable.classes = [
    todayClass({
      startAt: Date.parse('2026-11-03T07:50:00+08:00'),
      endAt: Date.parse('2026-11-03T08:40:00+08:00'),
    }),
  ];
  const view = render(<StudentTodayScreen />);
  expect(
    await view.findByRole('button', { name: '上課中，資料結構，07:50 至 08:40，主顧 303' }),
  ).toBeVisible();
  expect(view.queryByText(TODAY_COPY.nextClass)).toBeNull();
  expect(view.getAllByText('07:50')).toHaveLength(1);
  expect(view.getByText('主顧 303・至 08:40')).toBeVisible();
  const headings = view.getAllByRole('header').map((node) => node.props.children);
  expect(headings.indexOf('接下來')).toBeLessThan(headings.indexOf('待處理'));
});

test('personal preferences no longer sit on Today', async () => {
  mockPersonalizationScope = { owner: 'firebase:student-a', schoolId: 'school-a' };
  const view = render(<StudentTodayScreen />);
  await view.findAllByText('繳交期末報告');
  expect(view.queryByText('讓今天更適合你')).toBeNull();
});

test('the 待處理 section opens the full coursework list', async () => {
  const view = render(<StudentTodayScreen />);
  await view.findAllByText('繳交期末報告');
  expect(view.queryByRole('button', { name: '查看行事曆' })).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '查看全部課程待辦' }));
  expect(rootNavigateNested).toHaveBeenCalledWith('學習', 'Classroom');
});

test('school Today offers the exact event only while the student, school and personal data agree', async () => {
  const scope = { owner: 'firebase:student-a', schoolId: 'school-a' };
  const row = {
    batchId: 'saved',
    importedAt: '2026-11-01T01:00:00Z',
    academicYear: '115',
    semester: '1',
    schoolId: 'school-a',
    source: { type: 'paste' as const, line: 1, rawText: '' },
  };
  const records: PersonalImportRecord[] = [
    {
      ...row,
      id: 'course',
      kind: 'timetable',
      title: '程式設計',
      dayOfWeek: 2,
      startTime: '09:00',
      endTime: '11:00',
    },
    {
      ...row,
      id: 'meeting',
      kind: 'events',
      title: '面談',
      date: '2026-11-03',
      startTime: '09:30',
      endTime: '10:30',
    },
  ];
  mockTimetable.personalSchedule = { scope, records };
  let resume: ((state: 'active' | 'background') => void) | undefined;
  const original = AppState.addEventListener;
  AppState.addEventListener = (_event, listener) => {
    resume = listener;
    return { remove: jest.fn() };
  };
  try {
    const screen = render(<StudentTodayScreen />);
    const action = /^查看個人行程「面談」，09:30–10:30/;
    expect(await screen.findByText('進行中')).toBeTruthy();
    expect(screen.queryByText('程式設計')).toBeNull();
    fireEvent.press(await screen.findByRole('button', { name: action }));
    expect(screen.getByText('已加入')).toBeTruthy();
    expect(rootNavigateNested).toHaveBeenCalledWith('學習', 'PersonalCalendar', {
      eventId: 'meeting',
      eventScope: JSON.stringify(scope),
    });
    for (const stale of [
      { ...scope, owner: 'nuni:student-a' },
      { ...scope, schoolId: 'different-school' },
    ]) {
      mockTimetable.personalSchedule = { scope: stale, records };
      screen.rerender(<StudentTodayScreen />);
      expect(screen.queryByRole('button', { name: action })).toBeNull();
      expect(screen.queryByText('已加入')).toBeNull();
    }
    mockTimetable.personalSchedule = { scope, records };
    screen.rerender(<StudentTodayScreen />);
    expect(screen.getByRole('button', { name: action })).toBeTruthy();
    act(() => resume?.('background'));
    jest.setSystemTime(new Date('2026-11-04T08:00:00+08:00'));
    act(() => resume?.('active'));
    expect(screen.queryByRole('button', { name: action })).toBeNull();
  } finally {
    AppState.addEventListener = original;
  }
});

test('ended classes leave 接下來 while the next class and its room action stay', async () => {
  mockTimetable.classes = [
    ...[0, 1, 2, 3, 4].map((index) =>
      todayClass({
        id: `ended-${index}`,
        title: `早課 ${index}`,
        location: '舊教室',
        startAt: Date.now() - (6 - index) * 3_600_000,
      }),
    ),
    todayClass({ location: '  主顧 303  ' }),
  ];
  const view = render(<StudentTodayScreen />);
  const room = await view.findByRole('button', { name: '找教室：主顧 303' });
  expect(view.queryByRole('button', { name: '找教室：舊教室' })).toBeNull();
  fireEvent.press(room);
  expect(mockNavigate).toHaveBeenCalledWith('校園', {
    screen: 'MapV2',
    initial: false,
    params: {
      query: '主顧 303',
      schoolId: 'school-a',
      classroomOwner: 'firebase:student-a',
      classroomVisit: expect.any(Number),
    },
  });
  expect(view.queryByText('早課 0')).toBeNull();
  expect(view.queryByRole('button', { name: /^再看/ })).toBeNull();
});

test('an unplaced course does not turn the timetable into a confirmed free day', async () => {
  mockTimetable.unplacedCount = 1;
  const view = render(<StudentTodayScreen />);
  expect(await view.findByText('部分課程還沒有上課時間，可到完整課表核對。')).toBeVisible();
  expect(view.queryByText('今天沒有排課。')).toBeNull();
});

test('after the last class, 接下來 keeps only the next teaching day', async () => {
  mockTimetable.classes = Array.from({ length: 6 }, (_, index) =>
    todayClass({
      id: String(index),
      title: `早課 ${index}`,
      startAt: Date.now() - (7 - index) * 3_600_000,
    }),
  );
  const rows: PersonalImportRecord[] = [
    {
      id: 'first',
      kind: 'timetable',
      title: '隔天早課',
      schoolId: 'school-a',
      academicYear: '115',
      semester: '1',
      dayOfWeek: 3,
      startTime: '09:00',
      endTime: '10:00',
      batchId: 'import',
      importedAt: '',
      source: { type: 'paste', line: 1, rawText: '' },
    },
  ];
  const options = { schoolId: 'school-a', now: new Date() };
  mockTimetable.nextDay = nextTimetableDay(rows, options, buildPersonalToday(rows, options));
  const view = render(<StudentTodayScreen />);
  await view.findByText('隔天早課');
  expect(view.getAllByText('隔天早課')).toHaveLength(1);
  expect(view.queryAllByRole('button', { name: /^已結束，早課/ })).toHaveLength(0);
  expect(view.queryByText('早課 0')).toBeNull();
});

test('marks the prior day on a current overnight class and still warns of unplaced courses after it ends', async () => {
  mockTimetable.classes = [
    todayClass({
      startAt: Date.parse('2026-11-02T23:30:00+08:00'),
      endAt: Date.parse('2026-11-03T08:30:00+08:00'),
    }),
  ];
  mockTimetable.unplacedCount = 1;
  const view = render(<StudentTodayScreen />);
  expect(
    await view.findByRole('button', {
      name: '上課中，資料結構，昨天 23:30 至 今天 08:30，主顧 303',
    }),
  ).toBeVisible();
  expect(view.getByText('昨天 23:30')).toBeVisible();
  expect(view.getByText('主顧 303・至 08:30')).toBeVisible();
  mockTimetable.classes = [todayClass({ startAt: Date.now() - 3 * 3_600_000 })];
  view.rerender(<StudentTodayScreen />);
  expect(view.getAllByText('部分課程還沒有上課時間，可到完整課表核對。')).toHaveLength(1);
  expect(view.queryByText('已結束')).toBeNull();
  expect(view.queryByText('今天沒有排課。')).toBeNull();
});

test('the role check shows the Today header and the same skeleton, not a spinner', () => {
  const view = render(<TodayLoadingScreen />);
  expect(view.getByRole('header', { name: '今天' })).toBeTruthy();
  expect(view.getByLabelText('正在確認帳號身分')).toHaveAccessibilityState({ busy: true });
  const learning = render(<TodayLoadingScreen title="課務" />);
  expect(learning.getByRole('header', { name: '課務' })).toBeTruthy();
});

test('holds the next-thing space while re-checking, without repeating unverified facts', async () => {
  mockTimetable.status = 'empty';
  const data = result();
  data.tasks[0].dueAt = new Date('2026-11-03T20:00:00+08:00');
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(<StudentTodayScreen />);
  await view.findByTestId('today-next-up');
  expect(view.queryByTestId('today-next-up-checking')).toBeNull();
  const pending = deferred<ReturnType<typeof result>>();
  jest.mocked(loadStudentHome).mockReturnValueOnce(pending.promise);
  fireEvent(view.UNSAFE_getByType(RefreshControl), 'refresh');
  expect(view.getByTestId('today-next-up-checking')).toBeTruthy();
  expect(view.getByLabelText('正在重新確認下一件事')).toHaveAccessibilityState({ busy: true });
  expect(view.queryByTestId('today-next-up')).toBeNull();
  expect(view.queryByRole('button', { name: /^繼續準備作業：/ })).toBeNull();
  await act(async () => pending.resolve(data));
  expect(view.queryByTestId('today-next-up-checking')).toBeNull();
  expect(view.getByTestId('today-next-up')).toBeVisible();
});

test('a failed re-check replaces the held space with the error, never an empty card', async () => {
  mockTimetable.status = 'empty';
  const data = result();
  data.tasks[0].dueAt = new Date('2026-11-03T20:00:00+08:00');
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(<StudentTodayScreen />);
  await view.findByTestId('today-next-up');
  jest.mocked(loadStudentHome).mockRejectedValueOnce(new Error('offline'));
  fireEvent(view.UNSAFE_getByType(RefreshControl), 'refresh');
  await view.findByText('暫時讀不到課程資料');
  expect(view.queryByTestId('today-next-up-checking')).toBeNull();
  expect(view.queryByTestId('today-next-up')).toBeNull();
});

describe('motion', () => {
  beforeEach(() => {
    mockReducedMotion = false;
  });

  test('a to-do the reload no longer lists fades out, then its row collapses', async () => {
    const configure = jest.spyOn(LayoutAnimation, 'configureNext');
    const data = result();
    const second: InboxTask = {
      ...data.tasks[0],
      id: 'assignment-b',
      assignmentId: 'homework-b',
      title: '期中心得',
    };
    data.tasks.push(second);
    jest.mocked(loadStudentHome).mockResolvedValue(data);
    const view = render(<StudentTodayScreen />);
    await waitFor(() =>
      expect(
        view.getAllByLabelText('期中心得，資料結構', { includeHiddenElements: true }),
      ).toHaveLength(1),
    );
    jest.mocked(loadStudentHome).mockResolvedValue({ ...data, tasks: [data.tasks[0]] });
    await act(async () => fireEvent(view.UNSAFE_getByType(RefreshControl), 'refresh'));
    // The finished row stays for its exit, out of reach of taps and screen readers.
    const leaving = view.getByTestId('today-finished-todo', { includeHiddenElements: true });
    expect(leaving).toHaveProp('pointerEvents', 'none');
    expect(view.queryByText('期中心得')).toBeNull();
    // It keeps its due line and action label: the reload only says it is no longer listed,
    // so the exit is a plain fade and never restyles the work as done.
    expect(within(leaving).getByText('期中心得', { includeHiddenElements: true })).toBeTruthy();
    expect(within(leaving).getByText(/截止/, { includeHiddenElements: true })).toBeTruthy();
    expect(within(leaving).getByText('去繳交', { includeHiddenElements: true })).toBeTruthy();
    expect(within(leaving).queryAllByRole('button', { includeHiddenElements: true })).toHaveLength(
      0,
    );
    configure.mockClear();
    // This suite freezes Date; let the 160ms exit reach its end on the next frame.
    act(() => jest.setSystemTime(new Date(Date.now() + 1_000)));
    await waitFor(
      () =>
        expect(
          view.queryByTestId('today-finished-todo', { includeHiddenElements: true }),
        ).toBeNull(),
      { timeout: 4000 },
    );
    expect(configure).toHaveBeenCalled();
    configure.mockRestore();
  });

  test('expanding the class list animates the reflow; reduced motion does not', async () => {
    const configure = jest.spyOn(LayoutAnimation, 'configureNext');
    mockTimetable.classes = [0, 1, 2, 3, 4, 5].map((index) =>
      todayClass({
        id: `class-${index}`,
        title: `早課 ${index}`,
        startAt: Date.now() + (index + 1) * 1_800_000,
      }),
    );
    const view = render(<StudentTodayScreen />);
    const more = await view.findByRole('button', {
      name: '再看 3 堂課',
      includeHiddenElements: true,
    });
    configure.mockClear();
    fireEvent.press(more);
    expect(configure).toHaveBeenCalledTimes(1);
    view.unmount();
    mockReducedMotion = true;
    const reduced = render(<StudentTodayScreen />);
    const again = await reduced.findByRole('button', { name: '再看 3 堂課' });
    configure.mockClear();
    fireEvent.press(again);
    expect(configure).not.toHaveBeenCalled();
    expect(reduced.getByRole('button', { name: '收合課程' })).toHaveAccessibilityState({
      expanded: true,
    });
    configure.mockRestore();
  });

  test('a reduced-motion reload removes a finished to-do at once', async () => {
    mockReducedMotion = true;
    const data = result();
    const second: InboxTask = {
      ...data.tasks[0],
      id: 'assignment-b',
      assignmentId: 'homework-b',
      title: '期中心得',
    };
    data.tasks.push(second);
    jest.mocked(loadStudentHome).mockResolvedValue(data);
    const view = render(<StudentTodayScreen />);
    await view.findByLabelText('期中心得，資料結構');
    jest.mocked(loadStudentHome).mockResolvedValue({ ...data, tasks: [data.tasks[0]] });
    await act(async () => fireEvent(view.UNSAFE_getByType(RefreshControl), 'refresh'));
    expect(view.queryByTestId('today-finished-todo', { includeHiddenElements: true })).toBeNull();
    expect(view.queryByLabelText('期中心得，資料結構')).toBeNull();
  });
});
