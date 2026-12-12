import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { emptyPersonalEventDraft, type PersonalImportRecord } from '@campus/shared';
import StudyPlanScreen, {
  formatStudyDuration,
  taipeiWeekRange,
} from '../screens/StudyPlanScreen';
import { safeNavigate } from '../utils/safeNavigate';

const mockNavigation = { navigate: jest.fn() };
const mockScope = { owner: 'nuni:pa_1', schoolId: 'pu' };
let mockRecords: PersonalImportRecord[] = [];
let mockCoursework: unknown = { status: 'loading' };
const mockReload = jest.fn();

jest.mock('../utils/safeNavigate', () => ({ safeNavigate: jest.fn() }));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 80 }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
}));
jest.mock('../state/personalImportScope', () => ({ usePersonalImportScope: () => mockScope }));
jest.mock('../services/personalImports', () => ({
  personalImportStorageKey: (scope: { owner: string; schoolId: string }) => `${scope.owner}:${scope.schoolId}`,
  loadPersonalImports: jest.fn(async () => ({ records: mockRecords })),
}));
jest.mock('../screens/assignments/useNuniCoursework', () => ({
  useNuniCoursework: () => ({ state: mockCoursework, reload: mockReload, accountId: 'pa_1' }),
}));

const today = emptyPersonalEventDraft().date;

function event(patch: Partial<PersonalImportRecord>): PersonalImportRecord {
  return {
    id: 'e1',
    kind: 'events',
    title: '準備：期末報告',
    schoolId: 'pu',
    academicYear: '',
    semester: '',
    date: today,
    startTime: '15:00',
    endTime: '16:00',
    allDay: false,
    batchId: 'b',
    importedAt: '2026-01-01T00:00:00Z',
    source: { type: 'paste', line: 1, rawText: '' },
    ...patch,
  } as PersonalImportRecord;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockRecords = [];
  mockCoursework = { status: 'ready', agenda: { tasks: [], workspaces: [], studiedCourseCount: 0, failedCourseIds: [], limitedCourseIds: [] } };
});

it('formats durations and weeks', () => {
  expect(formatStudyDuration(195)).toBe('3 小時 15 分鐘');
  expect(formatStudyDuration(120)).toBe('2 小時');
  expect(formatStudyDuration(45)).toBe('45 分鐘');
  expect(taipeiWeekRange('2026-12-11')).toEqual({ start: '2026-12-07', end: '2026-12-13' });
});

it('shows the empty state without inventing a schedule', async () => {
  const view = render(<StudyPlanScreen />);
  await view.findByText('本週還沒有讀書安排');
  expect(view.queryByText('本週安排')).toBeNull();
  fireEvent.press(view.getByText('安排讀書時間'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'PersonalCalendar');
});

it('sums this week, links a study event to its task and lists unscheduled deadlines', async () => {
  mockRecords = [event({}), event({ id: 'other', title: '社團聚餐' })];
  mockCoursework = {
    status: 'ready',
    agenda: {
      tasks: [
        { id: 'a1', kind: 'assignment', courseId: 'c1', courseTitle: '資料庫系統', title: '期末報告', dueAt: '2099-01-01T15:59:00Z', state: 'open', submittedAt: null, feedback: null, reviewedAt: null },
        { id: 'a2', kind: 'assignment', courseId: 'c2', courseTitle: '行動應用開發', title: '原型', dueAt: null, state: 'open', submittedAt: null, feedback: null, reviewedAt: null },
      ],
      workspaces: [],
      studiedCourseCount: 2,
      failedCourseIds: [],
      limitedCourseIds: [],
    },
  };
  const view = render(<StudyPlanScreen />);
  await view.findByText('本週安排');
  expect(view.getByText('1 小時')).toBeTruthy();
  expect(view.getByText('今天先完成期末報告')).toBeTruthy();
  expect(view.getByText('資料庫系統・期末報告')).toBeTruthy();
  expect(view.getByText('已排程')).toBeTruthy();
  expect(view.getByText('今天 15:00・60 分鐘')).toBeTruthy();
  expect(view.queryByText('社團聚餐')).toBeNull();
  fireEvent.press(view.getByText('資料庫系統・期末報告'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'PersonalCalendar', {
    eventId: 'e1',
    eventScope: JSON.stringify(mockScope),
  });
});

it('keeps scheduled study rows when coursework deadlines cannot be read', async () => {
  mockRecords = [event({})];
  mockCoursework = { status: 'error', message: '請檢查網路後重新讀取' };
  const view = render(<StudyPlanScreen />);
  await view.findByText('作業期限暫時讀不到');
  expect(view.getByText('期末報告')).toBeTruthy();
  fireEvent.press(view.getByText('重試'));
  expect(mockReload).toHaveBeenCalled();
});
