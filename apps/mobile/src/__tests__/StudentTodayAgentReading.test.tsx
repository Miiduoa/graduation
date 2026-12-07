import React from 'react';
import { act, render, waitFor } from '@testing-library/react-native';
import type { NextTimetableDay } from '@campus/shared/src/nextTimetableDay';
import type { TodayClass } from '@campus/shared/src/pickNextAction';
import StudentTodayScreen from '../screens/StudentTodayScreen';
import { loadStudentHome } from '../data/studentHome';
import type { InboxTask } from '../data/types';
import { readAgentReadings, resetAgentReadings } from '../services/agentPerception/readings';
import { applyTheme } from '../ui/theme';

let mockAuth = {
  user: { uid: 'student-a' } as { uid: string } | null,
  profile: { uid: 'student-a', schoolId: 'school-a', role: 'student' } as {
    uid: string;
    schoolId: string;
    role: string;
  } | null,
};
const mockNavigation = { navigate: jest.fn() };
let mockScope: { owner: string; schoolId: string } | null = null;
const mockTimetable = {
  status: 'ready' as const,
  scope: { owner: 'firebase:student-a', schoolId: 'school-a' },
  classes: [] as TodayClass[],
  nextDay: null as NextTimetableDay | null,
  unplacedCount: 0,
  refreshing: false,
  termKey: '115|1',
  personalSchedule: null,
  retry: jest.fn(async () => undefined),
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
jest.mock('../app/rootNavigation', () => ({
  rootNavigateNested: jest.fn(),
  isSchoolNavigationReady: () => true,
}));
jest.mock('../services/tronClassClient', () => ({ hasTCSession: jest.fn(async () => true) }));
// 靜宜玩課雲 coursework on Today has its own coverage; here it is simply not connected.
jest.mock('../hooks/useTronClassCoursework', () => ({
  useTronClassCoursework: () => ({
    phase: 'unavailable', owner: null, connection: null, snapshot: null, reconnect: false, error: '',
    refresh: async () => undefined, ensure: async () => null,
  }),
}));
jest.mock('../hooks/useTronClassAnnouncements', () => ({
  useTronClassAnnouncements: () => ({ owner: null, digest: null, reading: false, error: '' }),
}));
jest.mock('../hooks/useTodayTimetableData', () => ({ useTodayTimetableData: () => mockTimetable }));
jest.mock('../state/personalImportScope', () => ({ usePersonalImportScope: () => mockScope }));
jest.mock('@react-navigation/native', () => ({
  NavigationContext: require('react').createContext(null),
  useNavigation: () => mockNavigation,
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
}));

const NOW = new Date('2026-11-03T08:00:00+08:00').getTime();

function task(id: string): InboxTask {
  return {
    id,
    kind: 'assignment',
    groupId: 'course-a',
    groupName: '資料結構',
    title: `作業 ${id}`,
    subtitle: '',
    assignmentId: `hw-${id}`,
    priority: 1,
    dueAt: new Date(NOW + 2 * 86_400_000),
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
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
  jest.setSystemTime(NOW);
  jest.clearAllMocks();
  applyTheme('light');
  resetAgentReadings();
  mockAuth = {
    user: { uid: 'student-a' },
    profile: { uid: 'student-a', schoolId: 'school-a', role: 'student' },
  };
  mockScope = null;
});

afterEach(() => {
  jest.useRealTimers();
});

test('after a successful load, the coursework is handed to "nuni 注意到" under the signed-in uid', async () => {
  jest
    .mocked(loadStudentHome)
    .mockResolvedValue({ courses: [], tasks: [task('a'), task('b')], tasksComplete: true });
  render(<StudentTodayScreen />);
  await waitFor(() =>
    expect(readAgentReadings('firebase:student-a', 'school-a').coursework).toBeTruthy(),
  );
  const reading = readAgentReadings('firebase:student-a', 'school-a').coursework!;
  expect(reading).toMatchObject({
    ownerKey: 'firebase:student-a',
    schoolId: 'school-a',
    checkedAt: NOW,
    complete: true,
  });
  expect(reading.value.tasks.map((item) => item.id)).toEqual(['a', 'b']);
  // Nobody else gets it.
  expect(readAgentReadings('firebase:student-b', 'school-a').coursework).toBeUndefined();
});

test('a partial list is handed on as partial, never as complete', async () => {
  jest
    .mocked(loadStudentHome)
    .mockResolvedValue({ courses: [], tasks: [task('a')], tasksComplete: false });
  render(<StudentTodayScreen />);
  await waitFor(() =>
    expect(readAgentReadings('firebase:student-a', 'school-a').coursework).toBeTruthy(),
  );
  expect(readAgentReadings('firebase:student-a', 'school-a').coursework!.complete).toBe(false);
});

test('a failed load hands nothing on: an unread list is not an empty one', async () => {
  jest.mocked(loadStudentHome).mockRejectedValue(new Error('offline'));
  const view = render(<StudentTodayScreen />);
  await view.findByText(/無法讀取校務課程/);
  expect(readAgentReadings('firebase:student-a', 'school-a').coursework).toBeUndefined();
});

test('a load that finishes after the account changed is not handed on for either account', async () => {
  const first = deferred<Awaited<ReturnType<typeof loadStudentHome>>>();
  jest
    .mocked(loadStudentHome)
    .mockReturnValueOnce(first.promise)
    .mockReturnValue(new Promise(() => undefined));
  const view = render(<StudentTodayScreen />);
  await waitFor(() =>
    expect(loadStudentHome).toHaveBeenCalledWith('student-a', 'school-a', 'today'),
  );
  mockAuth = {
    user: { uid: 'student-b' },
    profile: { uid: 'student-b', schoolId: 'school-a', role: 'student' },
  };
  view.rerender(<StudentTodayScreen />);
  await act(async () => first.resolve({ courses: [], tasks: [task('a')], tasksComplete: true }));
  expect(readAgentReadings('firebase:student-a', 'school-a').coursework).toBeUndefined();
  expect(readAgentReadings('firebase:student-b', 'school-a').coursework).toBeUndefined();
});

test('the reading is filed under the campus id of the signed-in scope when the profile names the same campus by an alias', async () => {
  // 'tw-pu' is the internal alias of 'pu'; the engine looks readings up under the scope's id.
  mockAuth = {
    user: { uid: 'student-a' },
    profile: { uid: 'student-a', schoolId: 'tw-pu', role: 'student' },
  };
  mockScope = { owner: 'firebase:student-a', schoolId: 'pu' };
  jest
    .mocked(loadStudentHome)
    .mockResolvedValue({ courses: [], tasks: [task('a')], tasksComplete: true });
  render(<StudentTodayScreen />);
  await waitFor(() =>
    expect(readAgentReadings('firebase:student-a', 'pu').coursework).toBeTruthy(),
  );
  expect(readAgentReadings('firebase:student-a', 'pu').coursework?.schoolId).toBe('pu');
  // Readings are matched by campus, so the other alias finds the same one.
  expect(readAgentReadings('firebase:student-a', 'tw-pu').coursework?.schoolId).toBe('pu');
});

test('a scope of another campus does not move the reading: it stays under the profile campus', async () => {
  mockScope = { owner: 'firebase:student-a', schoolId: 'nthu' };
  jest
    .mocked(loadStudentHome)
    .mockResolvedValue({ courses: [], tasks: [task('a')], tasksComplete: true });
  render(<StudentTodayScreen />);
  await waitFor(() =>
    expect(readAgentReadings('firebase:student-a', 'school-a').coursework).toBeTruthy(),
  );
  expect(readAgentReadings('firebase:student-a', 'nthu').coursework).toBeUndefined();
});
