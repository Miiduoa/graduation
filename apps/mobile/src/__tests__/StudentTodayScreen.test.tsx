import React from 'react';
import { buildPersonalToday, type PersonalImportRecord } from '@campus/shared';
import { nextTimetableDay, type NextTimetableDay } from '@campus/shared/src/nextTimetableDay';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { AppState, LayoutAnimation, RefreshControl } from 'react-native';
import { askCampusAssistant } from '../features/campusAssistant';
import StudentTodayScreen, {
  TodayLoadingScreen,
  todayGreeting,
} from '../screens/StudentTodayScreen';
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
type MockTronClassView = Omit<import('../hooks/useTronClassCoursework').TronClassCourseworkView, 'refresh' | 'ensure'> & {
  refresh: jest.Mock; ensure: jest.Mock;
};
const unavailableTronClass = (): MockTronClassView => ({
  phase: 'unavailable', owner: null, connection: null, snapshot: null, reconnect: false, error: '',
  refresh: jest.fn(async () => undefined), ensure: jest.fn(async () => null),
});
let mockTronClass = unavailableTronClass();
const mockTronClassOptions: unknown[] = [];
jest.mock('../hooks/useTronClassCoursework', () => ({
  useTronClassCoursework: (options: unknown) => {
    mockTronClassOptions.push(options);
    return mockTronClass;
  },
}));
type MockTronClassAnnouncements = import('../hooks/useTronClassAnnouncements').TronClassAnnouncementsView;
const noTronClassAnnouncements = (): MockTronClassAnnouncements => ({ owner: null, digest: null, reading: false, error: '' });
let mockTronClassAnnouncements = noTronClassAnnouncements();
const mockTronClassAnnouncementOptions: unknown[] = [];
jest.mock('../hooks/useTronClassAnnouncements', () => ({
  useTronClassAnnouncements: (options: unknown) => {
    mockTronClassAnnouncementOptions.push(options);
    return mockTronClassAnnouncements;
  },
}));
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
  mockTronClass = unavailableTronClass();
  mockTronClassOptions.length = 0;
  mockTronClassAnnouncements = noTronClassAnnouncements();
  mockTronClassAnnouncementOptions.length = 0;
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

test('keeps the four public campus services available while coursework loads and after it resolves', async () => {
  const first = deferred<ReturnType<typeof result>>();
  jest.mocked(loadStudentHome).mockReturnValueOnce(first.promise);
  const view = render(<StudentTodayScreen />);
  const labels = ['找教室', '查公車', '找餐廳', '查館藏'];
  for (const label of labels) {
    expect(view.getByLabelText('校園服務：' + label)).toBeTruthy();
  }
  fireEvent.press(view.getByLabelText('校園服務：找教室'));
  expect(mockNavigate).toHaveBeenCalledWith('校園', {
    initial: false,
    screen: 'MapV2',
    params: undefined,
  });
  await act(async () => first.resolve(result()));
  for (const label of labels) {
    expect(view.getByLabelText('校園服務：' + label)).toBeTruthy();
  }
});

test('offers timetable setup guidance only for a confirmed empty timetable', async () => {
  mockTimetable.status = 'empty';
  const view = render(<StudentTodayScreen />);
  const guidance = '匯入課表截圖或檔案，下次打開就能查看上課時間與教室。';
  expect(await view.findByText(guidance)).toBeTruthy();
  fireEvent.press(view.getByText(TODAY_COPY.importTimetable));
  expect(rootNavigateNested).toHaveBeenCalledWith('學習', 'PersonalImport', { kind: 'timetable' });
  mockTimetable.status = 'error';
  view.rerender(<StudentTodayScreen />);
  expect(view.queryByText(guidance)).toBeNull();
});

test('keeps one inline workspace with supported examples and a separate exploration entry', async () => {
  const view = render(<StudentTodayScreen />);
  await view.findAllByText('繳交期末報告');
  expect(view.getAllByLabelText('說出或輸入想做的事')).toHaveLength(1);
  expect(view.queryByLabelText('想交給 nuni 的事')).toBeNull();
  // Starters sit next to the composer, no disclosure needed.
  expect(view.getAllByRole('button', { name: /^填入需求：/ })).toHaveLength(3);
  fireEvent.press(view.getByRole('button', { name: '填入需求：這禮拜有哪些待交作業' }));
  expect(view.getByDisplayValue('這禮拜有哪些待交作業')).toBeTruthy();
  expect(askCampusAssistant).not.toHaveBeenCalled();
  fireEvent.press(view.getByRole('button', { name: '探索更多 nuni 用法' }));
  expect(mockNavigate).toHaveBeenCalledWith('校園', {
    screen: 'Explore',
    params: { workContext: 'student' },
    initial: false,
  });
  expect(askCampusAssistant).not.toHaveBeenCalled();
});

test('keeps the assistant usable during the first course load without dropping the draft', async () => {
  const first = deferred<ReturnType<typeof result>>();
  jest.mocked(loadStudentHome).mockReturnValueOnce(first.promise);
  const view = render(<StudentTodayScreen />);
  expect(view.getByTestId('today-skeleton')).toBeTruthy();
  // The task entry is first in both the visual and assistive reading order,
  // even while coursework is still loading.
  const loadingOrder = view.root.findAll(() => true);
  expect(loadingOrder.indexOf(view.getByTestId('today-task-workspace'))).toBeLessThan(
    loadingOrder.indexOf(view.getByTestId('today-skeleton')),
  );
  const input = view.getByLabelText('說出或輸入想做的事');
  fireEvent.changeText(input, '想找等一下的教室');
  await act(async () => first.resolve(result()));
  expect(view.queryByTestId('today-skeleton')).toBeNull();
  expect(view.getByLabelText('說出或輸入想做的事')).toBe(input);
  expect(view.getByDisplayValue('想找等一下的教室')).toBeTruthy();
  const readyOrder = view.root.findAll(() => true);
  expect(readyOrder.indexOf(view.getByTestId('today-task-workspace'))).toBeLessThan(
    readyOrder.indexOf(view.getByText('今天課表')),
  );
  expect(askCampusAssistant).not.toHaveBeenCalled();
});

test('keeps an in-flight question and draft while retrying coursework in the same scope', async () => {
  const answer = deferred<Awaited<ReturnType<typeof askCampusAssistant>>>();
  const retry = deferred<ReturnType<typeof result>>();
  jest.mocked(askCampusAssistant).mockReturnValueOnce(answer.promise);
  const view = render(<StudentTodayScreen />);
  await view.findAllByText('繳交期末報告');
  const input = view.getByLabelText('說出或輸入想做的事');
  fireEvent.changeText(input, '我的下一堂課在哪裡？');
  fireEvent.press(view.getByLabelText('詢問手機助理'));
  const request = jest.mocked(askCampusAssistant).mock.lastCall![0];
  jest.mocked(loadStudentHome).mockRejectedValueOnce(new Error('unavailable'));
  fireEvent(view.UNSAFE_getByType(RefreshControl), 'refresh');
  await view.findByText('無法讀取校務課程。請確認登入狀態與網路連線後重試。');
  jest.mocked(loadStudentHome).mockReturnValueOnce(retry.promise);
  fireEvent.press(view.getByText(TODAY_COPY.retry));
  expect(view.getByTestId('today-skeleton')).toBeTruthy();
  expect(view.getByLabelText('說出或輸入想做的事')).toBe(input);
  expect(view.getByDisplayValue('我的下一堂課在哪裡？')).toBeTruthy();
  expect(request.signal?.aborted).toBe(false);
  await act(async () =>
    answer.resolve({ content: '下一堂在主顧樓 302。', source: 'device', hasActions: false }),
  );
  expect(view.getByText('下一堂在主顧樓 302。')).toBeTruthy();
  await act(async () => retry.resolve(result()));
  expect(view.queryByTestId('today-skeleton')).toBeNull();
  expect(view.getByText('下一堂在主顧樓 302。')).toBeTruthy();
  expect(askCampusAssistant).toHaveBeenCalledTimes(1);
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
  await view.findByText('無法讀取校務課程。請確認登入狀態與網路連線後重試。');
  expect(view.queryByText('繳交期末報告')).toBeNull();
  expect(view.queryByText(/目前沒有校務待辦/)).toBeNull();
  expect(view.queryByText(SENSE_EMPTY_TEXT)).toBeNull();
  expect(view.queryByText(SENSE_SECTION_TITLE)).toBeNull();
  fireEvent.press(view.getByText(TODAY_COPY.retry));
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

test.each(['account', 'school'])(
  'drops assistant replies and in-flight dictation when the %s changes',
  async (change) => {
    const ask = jest.mocked(askCampusAssistant);
    const late = deferred<Awaited<ReturnType<typeof askCampusAssistant>>>();
    ask.mockResolvedValueOnce({ content: '上一個身分的課表', source: 'device', hasActions: false });
    ask.mockResolvedValueOnce({ content: '上一個身分的教室', source: 'device', hasActions: false });
    ask.mockReturnValueOnce(late.promise);
    const view = render(<StudentTodayScreen />);
    const input = await view.findByLabelText('說出或輸入想做的事');
    fireEvent.changeText(input, '下一堂是什麼？');
    await act(async () => fireEvent(input, 'submitEditing'));
    expect(view.getByText('上一個身分的課表')).toBeTruthy();
    fireEvent.changeText(input, '在哪裡？');
    await act(async () => fireEvent(input, 'submitEditing'));
    fireEvent.press(view.getByRole('button', { name: '查看前 1 組問答' }));
    expect(view.getByText('上一個身分的課表')).toBeTruthy();
    fireEvent.changeText(input, '幾點結束？');
    fireEvent.press(view.getByLabelText('詢問手機助理'));
    const request = ask.mock.lastCall![0];
    mockAuth =
      change === 'account'
        ? { user: { uid: 'student-b' }, profile: { ...mockAuth.profile!, uid: 'student-b' } }
        : { ...mockAuth, profile: { ...mockAuth.profile!, schoolId: 'school-b' } };
    view.rerender(<StudentTodayScreen />);
    await view.findByLabelText('說出或輸入想做的事');
    expect(request.signal?.aborted).toBe(true);
    expect(view.queryByText('上一個身分的課表')).toBeNull();
    expect(view.queryByText('上一個身分的教室')).toBeNull();
    expect(view.queryByRole('button', { name: '收合先前問答' })).toBeNull();
    await act(async () =>
      late.resolve({ content: '逾期的回答', source: 'device', hasActions: false }),
    );
    expect(view.queryByText('逾期的回答')).toBeNull();
    expect(mockNavigate).not.toHaveBeenCalled();
  },
);

test('a profile from the previous account cannot supply the school for coursework', async () => {
  mockAuth = { ...mockAuth, user: { uid: 'student-b' } };
  jest.mocked(loadStudentHome).mockRejectedValueOnce(new Error('school missing'));
  const view = render(<StudentTodayScreen />);
  await view.findByText('無法讀取校務課程。請確認登入狀態與網路連線後重試。');
  expect(loadStudentHome).toHaveBeenCalledWith('student-b', undefined, 'today');
});

test('shows the unsigned sentence when nobody is signed in', async () => {
  mockAuth = { user: null, profile: null };
  const view = render(<StudentTodayScreen />);
  expect((await view.findAllByText(TODAY_COPY.unsigned)).length).toBeGreaterThan(0);
  expect(loadStudentHome).not.toHaveBeenCalled();
});

test('shows the LMS-unconnected sentence instead of an empty homework list', async () => {
  jest.mocked(hasTCSession).mockResolvedValue(false);
  jest.mocked(loadStudentHome).mockResolvedValue({ courses: [], tasks: [] });
  const view = render(<StudentTodayScreen />);
  expect(await view.findByText(TODAY_COPY.lmsUnconnected)).toBeTruthy();
});

describe('Providence TronClass coursework', () => {
  const connection = {
    schoolId: 'pu' as const, connected: true, revision: 'a'.repeat(32), account: '410123456',
    userName: '王同學', expiresAt: '2026-11-06T08:00:00.000Z', studentKey: 'b'.repeat(64),
  };
  const homework = (id: number, title: string, deadline: string | null, submitted: boolean | null) => ({
    id, courseId: 7, courseName: '資料結構', title, deadline, deadlineLabel: null, submitted,
    description: null, startTime: null, url: null, attachments: [],
  });
  const snapshot = (rows: ReturnType<typeof homework>[], partial = false) => ({
    kind: 'snapshot', revision: connection.revision, fetchedAt: '2026-11-03T00:00:00.000Z',
    courses: [], homework: rows, announcements: [], materials: [], errors: [], partial,
  });
  beforeEach(() => {
    mockAuth = { user: { uid: 'student-a' }, profile: { uid: 'student-a', schoolId: 'pu', role: 'student' } };
  });
  const ready = (value: ReturnType<typeof snapshot> | null): MockTronClassView => ({
    ...unavailableTronClass(), phase: 'ready', owner: 'firebase:student-a', connection, snapshot: value as never,
  });

  test('reads automatically and lists confirmed pending homework from the one connection', async () => {
    mockTronClass = ready(snapshot([
      homework(1, '期中報告', '2026-11-05T15:59:00.000Z', false),
      homework(2, '已交作業', '2026-11-04T15:59:00.000Z', true),
      homework(3, '過期作業', '2026-11-01T15:59:00.000Z', false),
      homework(4, '狀態不明', '2026-11-06T15:59:00.000Z', null),
    ]));
    const view = render(<StudentTodayScreen />);
    expect(await view.findByText('玩課雲作業')).toBeTruthy();
    expect(mockTronClassOptions[0]).toEqual({ autoRead: true });
    expect(view.getByText('期中報告')).toBeTruthy();
    expect(view.queryByText('已交作業')).toBeNull();
    expect(view.queryByText('過期作業')).toBeNull();
    expect(view.getByText('另有 1 份未交作業已過截止。')).toBeTruthy();
    expect(view.getByText('1 份作業的繳交狀態待確認。')).toBeTruthy();
    fireEvent.press(view.getByLabelText('期中報告，資料結構'));
    expect(mockNavigate).toHaveBeenCalledWith('學習', expect.objectContaining({
      screen: 'TronClassWorkspace', params: { courseId: 7, homeworkId: 1 },
    }));
  });

  test('does not claim completion from a partial read', async () => {
    mockTronClass = ready(snapshot([], true));
    const view = render(<StudentTodayScreen />);
    expect(await view.findByText('這次只讀到部分課程資料，不能據此判定作業都已完成。')).toBeTruthy();
    expect(view.queryByText('目前沒有已確認待交的玩課雲作業。')).toBeNull();
  });

  test('offers reconnect for an expired connection instead of the legacy LMS sentence', async () => {
    jest.mocked(hasTCSession).mockResolvedValue(false);
    jest.mocked(loadStudentHome).mockResolvedValue({ courses: [], tasks: [] });
    mockTronClass = { ...unavailableTronClass(), phase: 'disconnected', owner: 'firebase:student-a',
      connection: { ...connection, connected: false }, reconnect: true };
    const view = render(<StudentTodayScreen />);
    fireEvent.press(await view.findByText('重新連接玩課雲'));
    expect(mockNavigate).toHaveBeenCalledWith('學習', expect.objectContaining({ screen: 'TronClassWorkspace' }));
    expect(mockNavigate.mock.calls.at(-1)?.[1]).not.toHaveProperty('params.courseId');
    expect(view.queryByText(TODAY_COPY.lmsUnconnected)).toBeNull();
  });

  test('lets the student read now when nothing has been read yet', async () => {
    mockTronClass = ready(null);
    const view = render(<StudentTodayScreen />);
    fireEvent.press(await view.findByText('立即讀取'));
    expect(mockTronClass.refresh).toHaveBeenCalledTimes(1);
  });

  const announcement = (id: number, title: string, publishedAt: string | null, courseName = '資料結構') => ({
    id: `course:7:${id}`, courseId: 7, courseName, title, content: `${title} 的內容`, publishedAt,
    href: 'https://tronclass.pu.edu.tw/course/7/content', source: 'course' as const,
  });
  const digest = (rows: ReturnType<typeof announcement>[], partial = false) => ({
    owner: 'firebase:student-a', reading: false, error: '',
    digest: { kind: 'announcements' as const, revision: connection.revision, fetchedAt: '2026-11-02T23:00:00.000Z',
      announcements: rows, errors: [], partial },
  });

  test('shows the latest three announcements from the last 14 days and opens the workspace', async () => {
    mockTronClass = ready(snapshot([]));
    mockTronClassAnnouncements = digest([
      announcement(1, '期中考範圍', '2026-11-01T04:00:00.000Z'),
      announcement(2, '下週停課', '2026-11-02T04:00:00.000Z', '線性代數'),
      announcement(3, '補課通知', '2026-10-25T04:00:00.000Z'),
      announcement(4, '分組名單', '2026-10-22T04:00:00.000Z'),
      announcement(5, '開學說明', '2026-10-01T04:00:00.000Z'),
      announcement(6, '沒有日期', null),
    ]);
    const view = render(<StudentTodayScreen />);
    expect(await view.findByText('玩課雲公告')).toBeTruthy();
    expect(mockTronClassAnnouncementOptions[0]).toEqual({ autoRead: true });
    expect(view.getByText('下週停課')).toBeTruthy();
    expect(view.getByText('線性代數 · 11/2')).toBeTruthy();
    expect(view.getByText('期中考範圍')).toBeTruthy();
    expect(view.getByText('補課通知')).toBeTruthy();
    expect(view.queryByText('分組名單')).toBeNull();
    expect(view.queryByText('開學說明')).toBeNull();
    expect(view.queryByText('沒有日期')).toBeNull();
    expect(view.queryByText('這次只讀到部分課程的公告。')).toBeNull();
    // The block never shows the announcement body.
    expect(view.queryByText(/的內容/)).toBeNull();
    fireEvent.press(view.getByLabelText('下週停課，線性代數，11/2'));
    expect(mockNavigate).toHaveBeenCalledWith('學習', expect.objectContaining({
      screen: 'TronClassWorkspace', params: { courseId: 7 },
    }));
    // The homework block is unchanged by the announcements.
    expect(view.getByText('目前沒有已確認待交的玩課雲作業。')).toBeTruthy();
  });

  test('notes a partial announcement read', async () => {
    mockTronClass = ready(snapshot([]));
    mockTronClassAnnouncements = digest([announcement(1, '期中考範圍', '2026-11-01T04:00:00.000Z')], true);
    const view = render(<StudentTodayScreen />);
    expect(await view.findByText('玩課雲公告')).toBeTruthy();
    expect(view.getByText('這次只讀到部分課程的公告。')).toBeTruthy();
  });

  test('shows no announcement block when none are recent, none were read, or the connection expired', async () => {
    mockTronClass = ready(snapshot([]));
    mockTronClassAnnouncements = digest([announcement(1, '開學說明', '2026-10-01T04:00:00.000Z')], true);
    const old = render(<StudentTodayScreen />);
    await old.findByText('玩課雲作業');
    expect(old.queryByText('玩課雲公告')).toBeNull();
    expect(old.queryByText('這次只讀到部分課程的公告。')).toBeNull();
    old.unmount();

    mockTronClassAnnouncements = { ...noTronClassAnnouncements(), error: '操作較頻繁，請稍候再試。' };
    const failed = render(<StudentTodayScreen />);
    await failed.findByText('玩課雲作業');
    expect(failed.queryByText('玩課雲公告')).toBeNull();
    expect(failed.queryByText('操作較頻繁，請稍候再試。')).toBeNull();
    expect(failed.getByText('目前沒有已確認待交的玩課雲作業。')).toBeTruthy();
    failed.unmount();

    mockTronClass = { ...unavailableTronClass(), phase: 'disconnected', owner: 'firebase:student-a',
      connection: { ...connection, connected: false }, reconnect: true };
    mockTronClassAnnouncements = digest([announcement(1, '期中考範圍', '2026-11-01T04:00:00.000Z')]);
    const expired = render(<StudentTodayScreen />);
    await expired.findByText('重新連接玩課雲');
    expect(expired.queryByText('玩課雲公告')).toBeNull();
  });

  test('stays hidden for other schools and when TronClass is unavailable', async () => {
    mockAuth = { user: { uid: 'student-a' }, profile: { uid: 'student-a', schoolId: 'school-a', role: 'student' } };
    mockTronClass = ready(snapshot([homework(1, '期中報告', '2026-11-05T15:59:00.000Z', false)]));
    const other = render(<StudentTodayScreen />);
    await other.findByText('待處理');
    expect(other.queryByText('玩課雲作業')).toBeNull();
    // Another school's student never reads TronClass announcements automatically.
    expect(mockTronClassAnnouncementOptions.at(-1)).toEqual({ autoRead: false });
    other.unmount();
    mockAuth = { user: { uid: 'student-a' }, profile: { uid: 'student-a', schoolId: 'pu', role: 'student' } };
    mockTronClass = unavailableTronClass();
    const hidden = render(<StudentTodayScreen />);
    await hidden.findByText('待處理');
    expect(hidden.queryByText('玩課雲作業')).toBeNull();
  });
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
  expect(await view.findByText('已載入的課程目前沒有待處理的作業或測驗。')).toBeTruthy();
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
  expect(view.getByText('今天沒有排課。')).toHaveStyle({ color: createDarkTheme().colors.muted });
  fireEvent.press(view.getByText(TODAY_COPY.viewFullTimetable));
  expect(rootNavigateNested).toHaveBeenCalledWith('學習', 'PersonalTimetable', { term: '115|1' });
});

test('a homework request uses the real current inbox task instead of a guessed target', async () => {
  const view = render(<StudentTodayScreen />);
  await view.findAllByText('繳交期末報告');
  fireEvent.changeText(view.getByLabelText('說出或輸入想做的事'), '我要交作業');
  fireEvent.press(view.getByRole('button', { name: /^前往課程與作業，/ }));
  expect(mockNavigate).toHaveBeenCalledWith('學習', {
    initial: false,
    screen: 'HomeworkSubmit',
    params: expect.objectContaining({ courseId: 'course-a', hwId: 'homework-a' }),
  });
});

test('a natural-language location query opens the registered campus map without any write', async () => {
  const view = render(<StudentTodayScreen />);
  fireEvent.changeText(await view.findByLabelText('說出或輸入想做的事'), '圖書館怎麼走');
  fireEvent.press(view.getByRole('button', { name: '前往校園地圖，找地點並開啟導航' }));
  expect(mockNavigate).toHaveBeenCalledWith('校園', {
    initial: false,
    screen: 'MapV2',
    params: undefined,
  });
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
  expect(await view.findByText('補課教室 1')).toBeTruthy();
  expect(view.getByText('補課教室 2')).toBeTruthy();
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
  fireEvent.press(await view.findByText('教室未填'));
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
  fireEvent.press(await view.findByText('主顧 303'));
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
  fireEvent.press(await view.findByText('主顧 303'));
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
  await view.findByText('已結束');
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
  expect(await view.findByText('11/4 週三 00:05 截止')).toBeVisible();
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
  // The class within 30 minutes is the 下一件事 card; the quiz stays in the list.
  await view.findByText('下一件事 · ' + TODAY_COPY.nextClass);
  expect(view.getByRole('button', { name: '期中考，資料結構' })).toBeVisible();
  const headings = view.getAllByRole('header').map((node) => node.props.children);
  expect(headings.indexOf('待處理')).toBeLessThan(headings.indexOf('今天課表'));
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

test('the header opens the student card before the timetable finishes loading', () => {
  mockTimetable.status = 'loading';
  const view = render(<StudentTodayScreen />);
  fireEvent.press(view.getByLabelText('開啟數位學生證'));
  expect(rootNavigateNested).toHaveBeenCalledWith('我的', 'StudentCard');
});

test.each(['assignment', 'quiz'] as const)(
  'surfaces the nearest verified %s right after the composer without a timetable',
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
    const cue = await view.findByText('下一件事 · 最近到期');
    const order = view.root.findAll(() => true);
    // Greeting and composer first, then the one next thing, then the lists.
    expect(order.indexOf(view.getByTestId('today-task-workspace'))).toBeLessThan(
      order.indexOf(cue),
    );
    expect(order.indexOf(cue)).toBeLessThan(order.indexOf(view.getByText('待處理')));
    expect(view.getByText('先看「實作練習」')).toBeVisible();
    expect(view.getByText(/資料結構.*11\/4.*07:00 截止/)).toBeVisible();
    expect(view.getByText('依據課程待辦')).toBeVisible();
    // One source-status line: the update time appears once, under the 今天 title.
    expect(view.getAllByText(/08:00 更新/)).toHaveLength(1);
    fireEvent.press(
      view.getByLabelText(`查看提醒的${kind === 'quiz' ? '測驗' : '作業'}，實作練習`),
    );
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
  expect(view.queryByText('下一件事 · 最近到期')).toBeNull();
});

test('a deadline that passes between renders cannot open the old action', async () => {
  mockTimetable.status = 'empty';
  const data = result();
  data.tasks[0].dueAt = new Date(Date.now() + 500);
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(<StudentTodayScreen />);
  const button = await view.findByLabelText('查看提醒的作業，繳交期末報告');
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
      name: `查看提醒的${kind === 'quiz' ? '測驗' : '作業'}，繳交期末報告`,
    });
    const headers = view.getAllByRole('header').map((node) => node.props.children);
    expect(headers).toContain('下一件事');
    expect(headers.indexOf('下一件事')).toBeLessThan(headers.indexOf('待處理'));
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
    await waitFor(() => expect(view.queryByText('下一件事')).toBeNull());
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
    let button = await view.findByRole('button', { name: '查看提醒的作業，繳交期末報告' });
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
    await waitFor(() => expect(view.queryByText('下一件事')).toBeNull());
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
    expect(view.queryByText('下一件事')).toBeNull();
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
    await view.findByText('下一件事');
    act(() => listeners.forEach((listener) => listener('background')));
    expect(view.queryByText('下一件事')).toBeNull();
    act(() => {
      for (const listener of listeners) {
        listener('active');
        listener('active');
      }
    });
    expect(loadStudentHome).toHaveBeenCalledTimes(2);
    expect(view.queryByText('下一件事')).toBeNull();
    await act(async () => pending.resolve({ ...data, tasks: [] }));
    expect(view.queryByText('下一件事')).toBeNull();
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

test('distinguishes a class in progress and shows the timetable before non-urgent work', async () => {
  mockTimetable.classes = [
    todayClass({
      startAt: Date.parse('2026-11-03T07:50:00+08:00'),
      endAt: Date.parse('2026-11-03T08:40:00+08:00'),
    }),
  ];
  const view = render(<StudentTodayScreen />);
  // The class in progress is the 下一件事 card (time, course, room, 找教室) and is not
  // repeated as a timetable row.
  expect(await view.findByText('下一件事 · 上課中')).toBeVisible();
  expect(view.queryByText('下一件事 · ' + TODAY_COPY.nextClass)).toBeNull();
  expect(
    view.getByRole('button', { name: '上課中，資料結構，07:50 至 08:40，主顧 303' }),
  ).toBeVisible();
  expect(view.getAllByRole('button', { name: /^上課中，資料結構/ })).toHaveLength(1);
  expect(view.getAllByText('07:50–08:40')).toHaveLength(1);
  expect(view.getByRole('button', { name: '找教室：主顧 303' })).toBeVisible();
  expect(view.getByText('今天沒有其他課。')).toBeVisible();
  const headings = view.getAllByRole('header').map((node) => node.props.children);
  expect(headings.indexOf('今天課表')).toBeLessThan(headings.indexOf('待處理'));

  // While the timetable re-reads, the card keeps the class but withholds 找教室 (as the
  // timetable rows do), keeping its space so nothing jumps.
  mockTimetable.refreshing = true;
  view.rerender(<StudentTodayScreen />);
  expect(view.getByText('下一件事 · 上課中')).toBeVisible();
  expect(view.queryByRole('button', { name: '找教室：主顧 303' })).toBeNull();
  mockTimetable.refreshing = false;
  view.rerender(<StudentTodayScreen />);
  expect(view.getByRole('button', { name: '找教室：主顧 303' })).toBeVisible();
});

test('the personalization entry stays after urgent work and the timetable', async () => {
  mockPersonalizationScope = { owner: 'firebase:student-a', schoolId: 'school-a' };
  mockTimetable.classes = [todayClass()];
  const data = result();
  data.tasks[0].dueAt = new Date(Date.now() + 60 * 60 * 1000);
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(<StudentTodayScreen />);
  await view.findByText('讓今天更適合你');
  const headings = view.getAllByRole('header').map((node) => node.props.children);
  expect(headings.indexOf('待處理')).toBeLessThan(headings.indexOf('今天課表'));
  expect(headings.indexOf('今天課表')).toBeLessThan(headings.indexOf('讓今天更適合你'));
});

test.each(['pending', 'empty', 'error'])('opens the calendar from %s coursework', async (state) => {
  if (state === 'empty') jest.mocked(loadStudentHome).mockResolvedValue({ courses: [], tasks: [] });
  if (state === 'error') jest.mocked(loadStudentHome).mockRejectedValue(new Error('offline'));
  const view = render(<StudentTodayScreen />);
  const calendar = await view.findByRole('button', { name: '查看行事曆' });
  fireEvent.press(calendar);
  expect(mockNavigate).toHaveBeenLastCalledWith('Today', {
    initial: false,
    screen: 'SmartCalendarScreen',
    params: undefined,
  });
  if (state === 'pending') expect(await view.findByText('繳交期末報告')).toBeTruthy();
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
    const action = '查看個人行程「面談」';
    fireEvent.press(await screen.findByRole('button', { name: action }));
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

test('keeps the next class and its room action reachable after a busy morning, with inline expansion', async () => {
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
  // The next class sits in the 下一件事 card, so only the five ended classes are listed.
  fireEvent.press(view.getByRole('button', { name: '再看 1 堂課' }));
  expect(view.getByText('早課 0')).toBeVisible();
  fireEvent.press(view.getByRole('button', { name: '收合課程' }));
  expect(view.queryByText('早課 0')).toBeNull();
});

test('an unplaced course does not turn the timetable into a confirmed free day', async () => {
  mockTimetable.unplacedCount = 1;
  const view = render(<StudentTodayScreen />);
  expect(await view.findByText('部分課程還沒有上課時間，可到完整課表核對。')).toBeVisible();
  expect(view.queryByText('今天沒有排課。')).toBeNull();
});

test('the next teaching day stays ahead of ended history when the student expands or collapses it', async () => {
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
  function expectPreviewFirst() {
    const buttons = view.getAllByRole('button');
    const preview = view.getByRole('button', { name: /隔天早課/ });
    const history = view.getAllByRole('button', { name: /^已結束，早課/ });
    expect(history.length).toBeGreaterThan(0);
    expect(buttons.indexOf(preview)).toBeLessThan(buttons.indexOf(history[0]));
    expect(view.getAllByText('隔天早課')).toHaveLength(1);
  }
  expectPreviewFirst();
  fireEvent.press(view.getByRole('button', { name: '再看 2 堂課' }));
  expect(view.getByText('早課 0')).toBeVisible();
  expectPreviewFirst();
  fireEvent.press(view.getByRole('button', { name: '收合課程' }));
  expectPreviewFirst();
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
  expect(view.getByText('昨天 23:30–今天 08:30')).toBeVisible();
  mockTimetable.classes = [todayClass({ startAt: Date.now() - 3 * 3_600_000 })];
  view.rerender(<StudentTodayScreen />);
  expect(view.getAllByText('部分課程還沒有上課時間，可到完整課表核對。')).toHaveLength(1);
  expect(view.getByText('已結束')).toBeVisible();
  expect(view.queryByText('今天沒有排課。')).toBeNull();
});

test('greets by Taipei time above the composer', async () => {
  expect(todayGreeting(new Date('2026-11-03T08:00:00+08:00'))).toBe('早安，想先處理什麼？');
  expect(todayGreeting(new Date('2026-11-03T12:30:00+08:00'))).toBe('午安，想先處理什麼？');
  expect(todayGreeting(new Date('2026-11-03T15:00:00+08:00'))).toBe('下午好，想先處理什麼？');
  expect(todayGreeting(new Date('2026-11-03T20:00:00+08:00'))).toBe('晚上好，想先處理什麼？');
  // Device clocks in other zones still greet by campus time.
  expect(todayGreeting(new Date('2026-11-02T17:30:00Z'))).toBe('夜深了，想先處理什麼？');
  const view = render(<StudentTodayScreen />);
  await view.findAllByText('繳交期末報告');
  const order = view.root.findAll(() => true);
  const greeting = view.getByText('早安，想先處理什麼？');
  expect(order.indexOf(greeting)).toBeLessThan(
    order.indexOf(view.getByLabelText('說出或輸入想做的事')),
  );
  expect(view.getByText('手機助理在裝置上回答。')).toBeTruthy();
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
  await view.findByText('下一件事 · 最近到期');
  expect(view.queryByTestId('today-next-up-checking')).toBeNull();
  const pending = deferred<ReturnType<typeof result>>();
  jest.mocked(loadStudentHome).mockReturnValueOnce(pending.promise);
  fireEvent(view.UNSAFE_getByType(RefreshControl), 'refresh');
  expect(view.getByTestId('today-next-up-checking')).toBeTruthy();
  expect(view.getByLabelText('正在重新確認下一件事')).toHaveAccessibilityState({ busy: true });
  expect(view.queryByText('下一件事 · 最近到期')).toBeNull();
  expect(view.queryByLabelText('查看提醒的作業，繳交期末報告')).toBeNull();
  await act(async () => pending.resolve(data));
  expect(view.queryByTestId('today-next-up-checking')).toBeNull();
  expect(view.getByText('下一件事 · 最近到期')).toBeVisible();
});

test('a failed re-check replaces the held space with the error, never an empty card', async () => {
  mockTimetable.status = 'empty';
  const data = result();
  data.tasks[0].dueAt = new Date('2026-11-03T20:00:00+08:00');
  jest.mocked(loadStudentHome).mockResolvedValue(data);
  const view = render(<StudentTodayScreen />);
  await view.findByText('下一件事 · 最近到期');
  jest.mocked(loadStudentHome).mockRejectedValueOnce(new Error('offline'));
  fireEvent(view.UNSAFE_getByType(RefreshControl), 'refresh');
  await view.findByText('無法讀取校務課程。請確認登入狀態與網路連線後重試。');
  expect(view.queryByTestId('today-next-up-checking')).toBeNull();
  expect(view.queryByText('下一件事 · 最近到期')).toBeNull();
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
    // The first class (in 30 minutes) is the 下一件事 card; five remain in the list.
    const more = await view.findByRole('button', {
      name: '再看 1 堂課',
      includeHiddenElements: true,
    });
    configure.mockClear();
    fireEvent.press(more);
    expect(configure).toHaveBeenCalledTimes(1);
    view.unmount();
    mockReducedMotion = true;
    const reduced = render(<StudentTodayScreen />);
    const again = await reduced.findByRole('button', { name: '再看 1 堂課' });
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
