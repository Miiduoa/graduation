import { classMeetingKey } from '@campus/shared';
import React from 'react';
import { fireEvent, render, waitFor, within } from '@testing-library/react-native';
import type { PersonalImportRecord } from '@campus/shared';
import PersonalTimetableScreen, { PublicPersonalTimetable, StackTitledPersonalTimetable } from '../screens/PersonalTimetableScreen';
import type { PreAuthStackParamList } from '../screens/preAuthTypes';
import { loadPersonalTimetable, loadPersonalTimetableDraft, savePersonalTimetable } from '../services/personalTimetable';
import { loadPersonalImports } from '../services/personalImports';
import { safeNavigate } from '../utils/safeNavigate';

let mockUser: { uid: string } | null = null;
let mockSchool = { id: 'ncku', name: '國立成功大學' };
let mockRoute: { params?: PreAuthStackParamList['PersonalTimetable'] } = {};
let mockScope: { owner: string; schoolId: string } | null = {
  owner: 'nuni:account-a',
  schoolId: 'ncku',
};
const mockNavigation = { navigate: jest.fn(), goBack: jest.fn(), canGoBack: () => false };
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: mockSchool }) }));
jest.mock('../state/personalImportScope', () => ({ usePersonalImportScope: () => mockScope }));
jest.mock('../services/personalImports', () => ({
  ...jest.requireActual('../services/personalImports'),
  loadPersonalImports: jest.fn(),
}));
jest.mock('../firebase', () => ({ getDb: jest.fn(), getFunctionsInstance: jest.fn() }));
jest.mock('../services/personalTimetable', () => ({
  ...jest.requireActual('../services/personalTimetable'),
  loadPersonalTimetable: jest.fn(),
  loadPersonalTimetableDraft: jest.fn(),
  savePersonalTimetable: jest.fn(),
}));
jest.mock('../components/PersonalImportSummary', () => ({ PersonalImportSummary: () => null }));
jest.mock('../services/friends', () => ({
  listAcceptedFriends: jest.fn(async () => []),
  opponentUidFromFriendship: jest.fn(),
}));
jest.mock('../utils/safeNavigate', () => ({ safeNavigate: jest.fn(() => true) }));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => mockRoute,
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
}));

const record = (overrides: Partial<PersonalImportRecord> = {}): PersonalImportRecord => ({
  id: 'course-a',
  batchId: 'batch-a',
  importedAt: '2026-10-18T00:00:00Z',
  kind: 'timetable',
  schoolId: 'ncku',
  academicYear: '115',
  semester: '1',
  title: '成大課程',
  dayOfWeek: 1,
  startPeriod: 2,
  endPeriod: 3,
  location: '教室 303',
  source: { type: 'paste', line: 1, rawText: '' },
  ...overrides,
});
beforeEach(() => {
  // Pin to a Sunday so ClassExceptions "today" does not also list Monday fixtures.
  jest.useFakeTimers({
    now: new Date('2026-10-25T04:00:00.000Z'),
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
  jest.clearAllMocks();
  mockUser = null;
  mockSchool = { id: 'ncku', name: '國立成功大學' };
  mockScope = { owner: 'nuni:account-a', schoolId: 'ncku' };
  mockRoute = {};
  jest
    .mocked(loadPersonalTimetable)
    .mockReset()
    .mockResolvedValue({
      courses: [],
      schoolId: 'ncku',
      shareWithFriends: false,
      updatedAt: '2026-10-18T00:00:00Z',
      meta: { year: '', semester: '', school: '', className: '', credits: 0, title: '' },
    });
  jest
    .mocked(loadPersonalImports)
    .mockReset()
    .mockResolvedValue({ version: 1, records: [record()], batches: [] });
});
afterEach(() => {
  jest.useRealTimers();
});

test('the full timetable and editor use NCKU period labels and times, without inheriting a guest timetable', async () => {
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('成大課程');
  fireEvent.changeText(view.getByLabelText('匯出開始日期'), '2026-11-02');
  fireEvent.changeText(view.getByLabelText('匯出結束日期'), '2026-11-08');
  expect(view.getByText('將匯出 1 堂課；略過 0 門時間未確認的課程。')).toBeTruthy();
  expect(view.getByRole('header', { name: '星期一' })).toBeTruthy();
  expect(view.getByText('08:00–09:50')).toBeTruthy();
  expect(view.queryByText(/09:10–11:00/)).toBeNull();
  expect(loadPersonalTimetable).toHaveBeenCalledWith(null, 'ncku', 'nuni:account-a');
  fireEvent.press(view.getByText('新增'));
  fireEvent.press(view.getByText('開始 N'));
  fireEvent.press(view.getByText('結束 5'));
  expect(view.getByText('12:10–14:00')).toBeTruthy();
  fireEvent.press(view.getByText('開始 0'));
  fireEvent.press(view.getByText('結束 0'));
  expect(view.getByText('07:00–07:50')).toBeTruthy();
  fireEvent.press(view.getByText('開始 A'));
  fireEvent.press(view.getByText('結束 D'));
  expect(view.getByText('18:20–21:55')).toBeTruthy();
});

test('the term selected on Today remains selected in the complete timetable', async () => {
  mockRoute = { params: { term: '114|1' } };
  jest
    .mocked(loadPersonalImports)
    .mockResolvedValue({
      version: 1,
      records: [record(), record({ id: 'old', academicYear: '114', title: '前學期課程' })],
      batches: [],
    });
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('前學期課程');
  expect(view.queryByText('成大課程')).toBeNull();
});

test.each(['1|密集', '1|密集|夜間'])(
  'preserves literal separators in the selected semester %s',
  async (semester) => {
    mockRoute = { params: { term: `115|${semester}` } };
    jest.mocked(loadPersonalImports).mockResolvedValue({
      version: 1,
      records: [record(), record({ id: 'special-term', semester, title: '特殊學期課程' })],
      batches: [],
    });
    const view = render(<PersonalTimetableScreen />);
    await view.findByText('特殊學期課程');
    expect(view.queryByText('成大課程')).toBeNull();

    fireEvent.press(view.getByText('115／1'));
    await view.findByText('成大課程');
    expect(view.queryByText('特殊學期課程')).toBeNull();

    fireEvent.press(view.getByText(`115／${semester}`));
    await view.findByText('特殊學期課程');
    expect(view.queryByText('成大課程')).toBeNull();
  },
);

test.each([
  { startTime: '09:00', endTime: '10:00', periodLabel: 'ab', expected: '09:00–10:00' },
  { startTime: undefined, endTime: undefined, periodLabel: 'cd', expected: '校方節次 cd' },
  { startTime: undefined, endTime: undefined, periodLabel: '', expected: '時間未確認' },
])('unknown school imports preserve their schedule $expected', async ({ expected, ...schedule }) => {
  mockSchool = { id: 'unknown', name: '其他學校' };
  mockScope = { owner: 'guest:device', schoolId: 'unknown' };
  jest
    .mocked(loadPersonalImports)
    .mockResolvedValue({
      version: 1,
      records: [
        record({
          schoolId: 'unknown',
          title: '週末課程',
          dayOfWeek: 6,
          startPeriod: undefined,
          endPeriod: undefined,
          ...schedule,
        }),
      ],
      batches: [],
    });
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('週末課程');
  expect(view.queryByText('開啟課前提醒')).toBeNull();
  expect(view.getByRole('header', { name: '星期六' })).toBeTruthy();
  expect(view.getByText(expected)).toBeTruthy();
  expect(view.getByText('原始匯入，未放入節次')).toBeTruthy();
  // The original import keeps its tap action and never invents a period time.
  fireEvent.press(view.getByText('週末課程'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'PersonalImport', { kind: 'timetable' });
  expect(view.getByRole('button', { name: '格子' })).toBeDisabled();
  expect(view.getByRole('button', { name: '今天空堂' })).toBeDisabled();
});

test('verified weekend imports appear in week, day and scrollable grid without changing weekday planning', async () => {
  // Use local calendar noon so Sunday is stable across CI runner timezones.
  jest.setSystemTime(new Date(2026, 9, 25, 12));
  jest.mocked(loadPersonalImports).mockResolvedValue({
    version: 1,
    records: [
      record({ id: 'sat', title: '週六實驗課', dayOfWeek: 6 }),
      record({ id: 'sun', title: '週日實作課', dayOfWeek: 7 }),
    ],
    batches: [],
  });
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('週六實驗課');
  expect(view.getByRole('header', { name: '星期六' })).toBeTruthy();
  expect(view.getByRole('header', { name: '星期日' })).toBeTruthy();
  expect(view.getByRole('button', { name: '排讀書時間' })).not.toBeDisabled();
  // The clock is pinned to Sunday. The day view must not jump to Monday.
  fireEvent.press(view.getByText('單日'));
  expect(view.getByRole('button', { name: '星期日' }).props.accessibilityState.selected).toBe(true);
  expect(view.getByRole('header', { name: '星期日' })).toBeTruthy();
  const body = () => within(view.getByTestId('timetable-body'));
  expect(body().getByText('週日實作課')).toBeTruthy();
  expect(body().queryByText('週六實驗課')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '星期六' }));
  expect(view.getByRole('button', { name: '星期六' }).props.accessibilityState.selected).toBe(true);
  expect(view.getByRole('header', { name: '星期六' })).toBeTruthy();
  expect(body().getByText('週六實驗課')).toBeTruthy();
  expect(body().queryByText('週日實作課')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '星期日' }));
  expect(view.getByRole('header', { name: '星期日' })).toBeTruthy();
  fireEvent.press(view.getByText('格子'));
  expect(view.getAllByText('週日實作課').length).toBeGreaterThan(1);
  expect(view.getByText('六')).toBeTruthy();
  expect(view.getByText('日')).toBeTruthy();
});

test('Saturday classes are the default single-day view on Saturday', async () => {
  jest.setSystemTime(new Date(2026, 9, 24, 12));
  jest.mocked(loadPersonalImports).mockResolvedValue({
    version: 1,
    records: [
      record({ id: 'sat', title: '週六實驗課', dayOfWeek: 6 }),
      record({ id: 'sun', title: '週日實作課', dayOfWeek: 7 }),
    ],
    batches: [],
  });
  const view = render(<PersonalTimetableScreen />);
  await view.findAllByText('週六實驗課');
  fireEvent.press(view.getByText('單日'));
  const body = within(view.getByTestId('timetable-body'));
  expect(body.getByRole('header', { name: '星期六' })).toBeTruthy();
  expect(body.getByText('週六實驗課')).toBeTruthy();
  expect(body.queryByText('週日實作課')).toBeNull();
});

test('unresolved logout never loads a guest or account timetable', () => {
  mockScope = null;
  const view = render(<PersonalTimetableScreen />);
  expect(view.getByText(/正在確認帳號/)).toBeTruthy();
  expect(loadPersonalTimetable).not.toHaveBeenCalled();
  expect(loadPersonalImports).not.toHaveBeenCalled();
});

test('a manual course without a semester opens the same manual timetable from Today', async () => {
  mockRoute = { params: { term: '未填|未填' } };
  jest.mocked(loadPersonalTimetable).mockResolvedValue({
    courses: [{ id: 'manual-a', name: '手排課程', day: 1, start: 2, end: 3, teacher: '', room: '', color: 'blue' }],
    schoolId: 'ncku', shareWithFriends: false, updatedAt: '2026-10-18T00:00:00Z',
    meta: { year: '', semester: '', school: '', className: '', credits: 0, title: '' },
  });
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('手排課程');
  expect(view.queryByText('成大課程')).toBeNull();
  expect(view.getByRole('header', { name: '星期一' })).toBeTruthy();
  expect(view.getByText('08:00–09:50')).toBeTruthy();
});

test('a failed import read cannot be treated as free time and can be retried in place', async () => {
  jest.mocked(loadPersonalImports).mockRejectedValueOnce(new Error('storage unavailable'));
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('匯入課表暫時讀不到，目前不能確認空堂，請重新讀取。');
  expect(view.getByRole('button', { name: '今天空堂' })).toBeDisabled();
  expect(view.getByRole('button', { name: '排讀書時間' })).toBeDisabled();
  fireEvent.press(view.getByRole('button', { name: '單日' }));
  expect(view.getByText('課表尚未完整讀取。')).toBeTruthy();
  expect(view.queryByText('這天沒有排課。')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '一週' }));
  fireEvent.press(view.getByRole('button', { name: '重試匯入課表' }));
  await view.findByText('成大課程');
  expect(view.getByRole('button', { name: '今天空堂' })).not.toBeDisabled();
  expect(view.queryByText('匯入課表暫時讀不到，目前不能確認空堂，請重新讀取。')).toBeNull();
});

test('a matching manual and imported class appears once and does not disable free-time planning', async () => {
  jest.mocked(loadPersonalTimetable).mockResolvedValue({
    courses: [{ id: 'manual-a', name: '成大課程', day: 1, start: 2, end: 3, teacher: '', room: '教室 303', color: 'blue' }],
    schoolId: 'ncku', shareWithFriends: false, updatedAt: '2026-10-18T00:00:00Z',
    meta: { year: '115', semester: '1', school: '', className: '', credits: 0, title: '' },
  });
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('成大課程');
  expect(view.getAllByText('成大課程')).toHaveLength(1);
  expect(view.getByRole('button', { name: '今天空堂' })).not.toBeDisabled();
  expect(view.queryByText(/部分課程無法對應節次/)).toBeNull();
});

test('a later manual timetable read failure keeps its prior data but blocks free-time calculations', async () => {
  jest.mocked(loadPersonalImports).mockRejectedValueOnce(new Error('storage unavailable'));
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('匯入課表暫時讀不到，目前不能確認空堂，請重新讀取。');
  jest.mocked(loadPersonalTimetable).mockRejectedValueOnce(new Error('manual unavailable'));
  fireEvent.press(view.getByRole('button', { name: '重試匯入課表' }));
  await view.findByText('手動課表暫時讀不到，先保留上次讀取的內容；目前不能確認空堂。');
  expect(view.getByRole('button', { name: '今天空堂' })).toBeDisabled();
  fireEvent.press(view.getByRole('button', { name: '重試課表' }));
  await waitFor(() => expect(view.getByRole('button', { name: '今天空堂' })).not.toBeDisabled());
});


test('widget links locate the saved course and room, while removed courses fall back safely', async () => {
  mockRoute = { params: { term: '115|1', courseId: 'course-a', schoolId: 'ncku' } };
  const view = render(<PersonalTimetableScreen />);
  await waitFor(() => expect(view.getAllByText('成大課程').length).toBeGreaterThan(1));
  expect(view.getByText('教室 303')).toBeTruthy();
  mockRoute = { params: { term: '115|1', courseId: 'removed', schoolId: 'ncku' } };
  view.rerender(<PersonalTimetableScreen />);
  await view.findByText('這堂課已變更，請核對目前課表');
});

test('a dated widget link shows the makeup room and date rather than the weekly room', async () => {
  const original = record();
  const timetable = await jest.mocked(loadPersonalTimetable)(null, 'ncku', 'nuni:account-a');
  jest.mocked(loadPersonalTimetable).mockResolvedValue({ ...timetable, classExceptions: [{
    id: 'move', courseKey: classMeetingKey(original), originalDate: '2026-11-02', kind: 'move',
    date: '2026-11-03', endDate: '2026-11-04', startTime: '23:30', endTime: '01:00',
    location: '補課教室', createdAt: '', original,
  }] });
  mockRoute = { params: { term: '115|1', courseId: original.id, schoolId: 'ncku', date: '2026-11-03' } };
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('2026-11-03 · 23:30–01:00 · 補課教室');
  expect(view.getByLabelText('查看日期').props.value).toBe('2026-11-03');
});

test('a manual assistant link keeps its source when an identical imported class is displayed once', async () => {
  mockUser = { uid: 'student-a' };
  mockScope = { owner: 'firebase:student-a', schoolId: 'ncku' };
  const base = await jest.mocked(loadPersonalTimetable)(mockUser.uid, 'ncku');
  jest.mocked(loadPersonalTimetable).mockResolvedValue({
    ...base, meta: { ...base.meta, year: '115', semester: '1' },
    courses: [{ id: 'same', name: '成大課程', day: 1, start: 2, end: 3, teacher: '', room: '教室 303', color: 'blue' }],
  });
  mockRoute = { params: {
    term: '115|1', courseId: 'manual:same', schoolId: 'ncku', date: '2026-11-02',
    startAt: Date.parse('2026-11-02T08:00:00+08:00'), reminderScope: JSON.stringify(mockScope),
  } };
  const view = render(<PersonalTimetableScreen />);
  const focused = '2026-11-02 · 08:00–09:50 · 教室 303';
  await view.findByText(focused);
  mockScope = { owner: 'nuni:student-a', schoolId: 'ncku' };
  view.rerender(<PersonalTimetableScreen />);
  await view.findByText('成大課程');
  expect(view.queryByText(focused)).toBeNull();
});

test('an unavailable linked term cannot select the same course id in another term', async () => {
  mockRoute = { params: {
    term: '114|1', courseId: 'course-a', schoolId: 'ncku', date: '2026-11-02',
    startAt: Date.parse('2026-11-02T08:00:00+08:00'), reminderScope: JSON.stringify(mockScope),
  } };
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('目前課表的學期與原先選取的課程不同，請核對學期。');
  expect(view.queryByText('2026-11-02 · 08:00–09:50 · 教室 303')).toBeNull();
  expect(view.getAllByText('成大課程')).toHaveLength(1);
});

test('a pu session still lists imported rows stored under the tw-pu alias', async () => {
  mockSchool = { id: 'pu', name: '靜宜大學' };
  mockScope = { owner: 'nuni:account-a', schoolId: 'pu' };
  jest.mocked(loadPersonalImports).mockResolvedValue({
    version: 1, records: [record({ schoolId: 'tw-pu', title: '靜宜課程' })], batches: [],
  });
  const base = await jest.mocked(loadPersonalTimetable)(null, 'pu', 'nuni:account-a');
  jest.mocked(loadPersonalTimetable).mockResolvedValue({ ...base, schoolId: 'tw-pu' });
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('靜宜課程');
  expect(loadPersonalImports).toHaveBeenCalledWith(mockScope);
  expect(loadPersonalTimetable).toHaveBeenCalledWith(null, 'pu', 'nuni:account-a');
});

test('a Providence alias keeps the account scope while locating its canonical manual course', async () => {
  mockUser = { uid: 'student' };
  mockSchool = { id: 'tw-pu', name: '靜宜大學' };
  mockScope = { owner: 'firebase:student', schoolId: 'tw-pu' };
  const base = await jest.mocked(loadPersonalTimetable)(mockUser.uid, 'tw-pu');
  jest.mocked(loadPersonalTimetable).mockResolvedValue({
    ...base, schoolId: 'pu', meta: { ...base.meta, year: '115', semester: '1' },
    courses: [{ id: 'a', name: '靜宜課程', day: 1, start: 1, end: 1, teacher: '', room: '主顧 101', color: 'blue' }],
  });
  jest.mocked(loadPersonalImports).mockResolvedValue({ version: 1, records: [], batches: [] });
  mockRoute = { params: {
    term: '115|1', courseId: 'manual:a', schoolId: 'tw-pu', date: '2026-11-02',
    startAt: Date.parse('2026-11-02T08:10:00+08:00'), reminderScope: JSON.stringify(mockScope),
  } };
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('2026-11-02 · 08:10–09:00 · 主顧 101');
  expect(loadPersonalImports).toHaveBeenCalledWith(mockScope);
});

test('an imported room moved under pu is found on its new date when opened in tw-pu', async () => {
  mockSchool = { id: 'tw-pu', name: '靜宜大學' };
  mockScope = { owner: 'nuni:account-a', schoolId: 'tw-pu' };
  const original = record({ schoolId: 'pu' });
  const imported = { ...original, schoolId: 'tw-pu' };
  jest.mocked(loadPersonalImports).mockResolvedValue({ version: 1, records: [imported], batches: [] });
  const base = await jest.mocked(loadPersonalTimetable)(null, 'tw-pu', 'nuni:account-a');
  jest.mocked(loadPersonalTimetable).mockResolvedValue({ ...base, schoolId: 'pu', classExceptions: [{
    id: 'moved', courseKey: classMeetingKey(original), originalDate: '2026-11-02', kind: 'move',
    date: '2026-11-03', startTime: '15:00', endTime: '16:00', location: '主顧 301', createdAt: '', original,
  }] });
  mockRoute = { params: {
    term: '115|1', courseId: imported.id, schoolId: 'tw-pu', date: '2026-11-03', originalDate: '2026-11-02',
    startAt: Date.parse('2026-11-03T15:00:00+08:00'), reminderScope: JSON.stringify(mockScope),
  } };
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('2026-11-03 · 15:00–16:00 · 主顧 301');
  expect(loadPersonalImports).toHaveBeenCalledWith(mockScope);
  expect(savePersonalTimetable).not.toHaveBeenCalled();
});

test('two makeups with the same start use their original meeting date to open the selected room', async () => {
  const original = record();
  const base = await jest.mocked(loadPersonalTimetable)(null, 'ncku', 'nuni:account-a');
  const dates = ['2026-11-02', '2026-11-09'];
  jest.mocked(loadPersonalTimetable).mockResolvedValue({ ...base, classExceptions: dates.map((originalDate, index) => ({
    id: `move-${index}`, courseKey: classMeetingKey(original), originalDate, kind: 'move' as const,
    date: '2026-11-03', startTime: '08:00', endTime: '09:00', location: `補課教室 ${index + 1}`, createdAt: '', original,
  })) });
  const target = {
    term: '115|1', schoolId: 'ncku', date: '2026-11-03', courseId: original.id,
    startAt: Date.parse('2026-11-03T08:00:00+08:00'), reminderScope: JSON.stringify(mockScope),
  };
  mockRoute = { params: { ...target, originalDate: dates[0] } };
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('2026-11-03 · 08:00–09:00 · 補課教室 1');
  mockRoute = { params: { ...target, originalDate: dates[1] } };
  view.rerender(<PersonalTimetableScreen />);
  await view.findByText('2026-11-03 · 08:00–09:00 · 補課教室 2');
  mockRoute = { params: { ...target, originalDate: '2026-11-16' } };
  view.rerender(<PersonalTimetableScreen />);
  await view.findByText('這個時段目前沒有排這堂課，請查看調整紀錄。');
});

test('two occurrences of the same row starting together cannot select a room', async () => {
  const original = record();
  const base = await jest.mocked(loadPersonalTimetable)(null, 'ncku', 'nuni:account-a');
  jest.mocked(loadPersonalTimetable).mockResolvedValue({ ...base, classExceptions: [{
    id: 'same-start', courseKey: classMeetingKey(original), originalDate: '2026-11-09', kind: 'move',
    date: '2026-11-02', startTime: '08:00', endTime: '09:00', location: '補課教室', createdAt: '', original,
  }] });
  mockRoute = { params: {
    term: '115|1', courseId: original.id, schoolId: 'ncku', date: '2026-11-02',
    startAt: Date.parse('2026-11-02T08:00:00+08:00'), reminderScope: JSON.stringify(mockScope),
  } };
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('這一天有多筆符合的上課紀錄，請核對課表時段。');
  expect(view.queryByText(/^2026-11-02 · 08:00/)).toBeNull();
});

test('作業與教材 opens Classroom search when the imported course has no linkedCourseId', async () => {
  jest.mocked(loadPersonalImports).mockResolvedValue({
    version: 1,
    records: [record({ courseCode: 'CS301' })],
    batches: [],
  });
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('成大課程');
  fireEvent.press(view.getByText('作業與教材'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'Classroom', {
    q: '成大課程',
    from: 'timetable',
    code: 'CS301',
  });
});

test('作業與教材 opens CourseHub when the imported course has linkedCourseId', async () => {
  jest.mocked(loadPersonalImports).mockResolvedValue({
    version: 1,
    records: [
      record({
        linkedCourseId: 'cw_11111111-1111-4111-8111-111111111111',
        courseCode: 'CS301',
      }),
    ],
    batches: [],
  });
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('成大課程');
  fireEvent.press(view.getByText('作業與教材'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'CourseHub', {
    courseId: 'cw_11111111-1111-4111-8111-111111111111',
  });
});

test('cloud reload and draft preview are explicit and sharing does not edit exceptions', async () => {
  mockUser = { uid: 'synthetic' };
  mockScope = { owner: 'firebase:synthetic', schoolId: 'ncku' };
  const base = await jest.mocked(loadPersonalTimetable)(null, 'ncku');
  jest.mocked(loadPersonalTimetable).mockResolvedValue({ ...base, classExceptions: [], classExceptionsRevision: 2 });
  jest.mocked(loadPersonalTimetableDraft).mockResolvedValue({ ...base, courses: [{ id: 'offline', name: '離線新增課', teacher: '', room: '', day: 1, start: 1, end: 2, color: 'blue' }], meta: { ...base.meta, title: '離線標題' }, shareWithFriends: true, pendingBase: true, pendingExceptions: false, classExceptions: [], classExceptionsRevision: 1 });
  jest.mocked(savePersonalTimetable).mockResolvedValue({ stored: 'cloud', timetable: { ...base, classExceptionsRevision: 2 } });
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('成大課程');
  fireEvent.press(view.getByText('檢視這台裝置未同步草稿'));
  await view.findByText('目前預覽未同步課表；請核對每週基準與單次安排，分別儲存。重新讀取可回到雲端版本。');
  expect(loadPersonalTimetableDraft).toHaveBeenCalledWith('synthetic', 'ncku');
  await view.findByText('離線新增課');
  fireEvent.press(view.getByText('儲存每週基準課表'));
  await waitFor(() => expect(savePersonalTimetable).toHaveBeenCalledWith('synthetic', expect.objectContaining({ courses: [expect.objectContaining({ id: 'offline' })], meta: expect.objectContaining({ title: '離線標題' }), shareWithFriends: true, classExceptionsRevision: 2 }), undefined, false));
  fireEvent.press(view.getByText('重新讀取雲端課表'));
  await waitFor(() => expect(loadPersonalTimetable).toHaveBeenLastCalledWith('synthetic', 'ncku', undefined));
  fireEvent.press(view.getByText('目前好友看不到這份課表（點一下開放）'));
  await waitFor(() => expect(savePersonalTimetable).toHaveBeenCalledWith('synthetic', expect.objectContaining({ shareWithFriends: true, classExceptionsRevision: 2 }), undefined, false));
});

test('a class reminder selects the correct occurrence when a makeup and regular class share a date', async () => {
  const original = record();
  const timetable = await jest.mocked(loadPersonalTimetable)(null, 'ncku', 'nuni:account-a');
  jest.mocked(loadPersonalTimetable).mockResolvedValue({ ...timetable, classExceptions: [{
    id: 'makeup', courseKey: classMeetingKey(original), originalDate: '2026-11-09', kind: 'move',
    date: '2026-11-02', startTime: '16:00', endTime: '18:00', location: '下午補課教室', createdAt: '', original,
  }] });
  mockRoute = { params: {
    courseId: original.id, schoolId: 'ncku', date: '2026-11-02',
    startAt: Date.parse('2026-11-02T16:00:00+08:00'), reminderScope: JSON.stringify(mockScope),
  } };
  const view = render(<PersonalTimetableScreen />);
  const focused = '2026-11-02 · 16:00–18:00 · 下午補課教室';
  await view.findByText(focused);

  mockScope = { owner: 'nuni:account-b', schoolId: 'ncku' };
  view.rerender(<PersonalTimetableScreen />);
  await view.findByText('成大課程');
  expect(view.queryByText(focused)).toBeNull();
});

test('an old notification does not show the regular class after its afternoon makeup is removed', async () => {
  mockRoute = { params: {
    courseId: 'course-a', schoolId: 'ncku', date: '2026-11-02',
    startAt: Date.parse('2026-11-02T16:00:00+08:00'), reminderScope: JSON.stringify(mockScope),
  } };
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('這個時段目前沒有排這堂課，請查看調整紀錄。');
  expect(view.queryByText('2026-11-02 · 08:00–09:50 · 教室 303')).toBeNull();
});

test('a failed import read does not report a class cancellation from a notification', async () => {
  jest.mocked(loadPersonalImports).mockRejectedValueOnce(new Error('storage unavailable'));
  mockRoute = { params: {
    courseId: 'course-a', schoolId: 'ncku', date: '2026-11-02',
    startAt: Date.parse('2026-11-02T08:00:00+08:00'), reminderScope: JSON.stringify(mockScope),
  } };
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('課表暫時讀不到，請重新讀取後核對上課時間。');
  expect(view.queryByText('這個時段目前沒有排這堂課，請查看調整紀錄。')).toBeNull();
  fireEvent.press(view.getByText('重新核對這堂課'));
  await view.findByText('2026-11-02 · 08:00–09:50 · 教室 303');
  expect(loadPersonalTimetable).toHaveBeenLastCalledWith(null, 'ncku', 'nuni:account-a');
});

test.each([
  ['ncnu', '國立暨南國際大學', '暨大資料庫', '13:30', '16:20'],
  ['nthu', '國立清華大學', '清大資料庫', '10:10', '12:00'],
])('%s retains reviewed public course times in the personal timetable', async (schoolId, name, title, startTime, endTime) => {
  mockSchool = { id: schoolId, name };
  mockScope = { owner: 'guest:device', schoolId };
  jest.mocked(loadPersonalTimetable).mockResolvedValue({
    courses: [], schoolId, shareWithFriends: false, updatedAt: null,
    meta: { year: '', semester: '', school: '', className: '', credits: 0, title: '' },
  });
  jest.mocked(loadPersonalImports).mockResolvedValue({
    version: 1, records: [record({ schoolId, title, startPeriod: undefined, endPeriod: undefined, startTime, endTime })], batches: [],
  });
  const view = render(<PersonalTimetableScreen />);
  await view.findByText(title);
  expect(view.getByRole('header', { name: '星期一' })).toBeTruthy();
  expect(view.getByText(`${startTime}–${endTime}`)).toBeTruthy();
  expect(loadPersonalTimetable).toHaveBeenCalledWith(null, schoolId, undefined);
});

// Flattens the rendered tree into text and testID tokens so section order can be asserted.
function renderedTokens(node: unknown, out: string[] = []): string[] {
  if (node == null) return out;
  if (typeof node === 'string') { out.push(node); return out; }
  if (Array.isArray(node)) { node.forEach((child) => renderedTokens(child, out)); return out; }
  const element = node as { props?: Record<string, unknown>; children?: unknown };
  if (typeof element.props?.testID === 'string') out.push(`#${element.props.testID}`);
  renderedTokens(element.children, out);
  return out;
}

const scopedRecords = () => [
  record(),
  record({ id: 'mon-late', title: '週一午後課', startPeriod: 6, endPeriod: 7 }),
  record({ id: 'mon-unresolved', title: '週一待確認課', startPeriod: undefined, endPeriod: undefined, periodLabel: '未知節', location: '' }),
  record({ id: 'tue', title: '週二課', dayOfWeek: 2, startPeriod: 1, endPeriod: 1 }),
  record({ id: 'no-day', title: '尚未指定星期課', dayOfWeek: undefined, startPeriod: undefined, endPeriod: undefined }),
];

test('the selected timetable renders before management, which keeps reminders, export, exceptions, import summary and save in order', async () => {
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('成大課程');
  const tokens = renderedTokens(view.toJSON());
  const at = (token: string) => tokens.indexOf(token);
  expect(at('#timetable-body')).toBeGreaterThan(-1);
  expect(at('#timetable-body')).toBeLessThan(at('指定日期課程安排'));
  expect(at('指定日期課程安排')).toBeLessThan(at('儲存每週基準課表'));
  expect(at('#timetable-body')).toBeLessThan(at('儲存每週基準課表'));
  expect(at('#timetable-body')).toBeLessThan(at('幫我安排'));
});

test('a dated link keeps its occurrence and dated adjustments ahead of the timetable', async () => {
  mockRoute = { params: { term: '115|1', courseId: 'course-a', schoolId: 'ncku', date: '2026-11-02' } };
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('2026-11-02 · 08:00–09:50 · 教室 303');
  const tokens = renderedTokens(view.toJSON());
  expect(tokens.indexOf('指定日期課程安排')).toBeGreaterThan(-1);
  expect(tokens.indexOf('指定日期課程安排')).toBeLessThan(tokens.indexOf('#timetable-body'));
  expect(view.getByLabelText('查看日期').props.value).toBe('2026-11-02');
});

test('weekly view groups rows by weekday, orders them, and keeps unresolved and day-less imports visible without invented times', async () => {
  jest.mocked(loadPersonalImports).mockResolvedValue({ version: 1, records: scopedRecords(), batches: [] });
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('週一午後課');
  const body = within(view.getByTestId('timetable-body'));
  const all = renderedTokens(view.toJSON());
  const tokens = all.slice(all.indexOf('#timetable-body'));
  const at = (token: string) => tokens.indexOf(token);
  expect(at('星期一')).toBeLessThan(at('成大課程'));
  expect(at('成大課程')).toBeLessThan(at('週一午後課'));
  expect(at('週一午後課')).toBeLessThan(at('週一待確認課'));
  expect(at('週一待確認課')).toBeLessThan(at('星期二'));
  expect(at('星期二')).toBeLessThan(at('週二課'));
  expect(at('週二課')).toBeLessThan(at('未排定星期'));
  expect(at('未排定星期')).toBeLessThan(at('尚未指定星期課'));
  expect(body.getAllByTestId('timetable-row')).toHaveLength(5);
  // Placed rows use verified school periods; unresolved originals keep their own label.
  expect(body.getByText('08:00–09:50')).toBeTruthy();
  expect(body.getByText('校方節次 未知節')).toBeTruthy();
  expect(body.getAllByText('原始匯入，未放入節次')).toHaveLength(2);
  // Only placed courses offer 作業與教材, and original imports keep their import action.
  expect(body.getAllByText('作業與教材')).toHaveLength(3);
  fireEvent.press(body.getByText('週一待確認課'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'PersonalImport', { kind: 'timetable' });
});

test('day filter shows only the selected weekday, including its unresolved imports, with selected state on day and mode', async () => {
  jest.mocked(loadPersonalImports).mockResolvedValue({ version: 1, records: scopedRecords(), batches: [] });
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('週一午後課');
  expect(view.getByRole('button', { name: '一週' }).props.accessibilityState.selected).toBe(true);
  fireEvent.press(view.getByRole('button', { name: '單日' }));
  expect(view.getByRole('button', { name: '單日' }).props.accessibilityState.selected).toBe(true);
  expect(view.getByRole('button', { name: '一週' }).props.accessibilityState.selected).toBe(false);
  fireEvent.press(view.getByRole('button', { name: '星期一' }));
  const body = () => within(view.getByTestId('timetable-body'));
  expect(view.getByRole('button', { name: '星期一' }).props.accessibilityState.selected).toBe(true);
  expect(body().getAllByTestId('timetable-row').map((row) => within(row).getAllByText(/課/)[0].props.children))
    .toEqual(['成大課程', '週一午後課', '週一待確認課']);
  expect(body().queryByText('週二課')).toBeNull();
  expect(body().queryByText('尚未指定星期課')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '星期三' }));
  expect(body().getByText('這天沒有已排定的課程，另有課程的星期待確認。')).toBeTruthy();
  expect(body().queryAllByTestId('timetable-row')).toHaveLength(0);
});

test('a linked course is the only selected row and keeps its import action', async () => {
  jest.mocked(loadPersonalImports).mockResolvedValue({ version: 1, records: scopedRecords(), batches: [] });
  mockRoute = { params: { term: '115|1', courseId: 'course-a', schoolId: 'ncku' } };
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('週一午後課');
  const body = within(view.getByTestId('timetable-body'));
  const selected = body.getAllByRole('button').filter((node) => node.props.accessibilityState?.selected === true);
  expect(selected).toHaveLength(1);
  expect(selected[0].props.accessibilityLabel).toContain('成大課程');
  fireEvent.press(body.getByText('成大課程'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'PersonalImport', { kind: 'timetable' });
});

test('the grid keeps unresolved and day-less original imports listed beneath it', async () => {
  jest.mocked(loadPersonalImports).mockResolvedValue({ version: 1, records: scopedRecords(), batches: [] });
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('週一午後課');
  fireEvent.press(view.getByRole('button', { name: '格子' }));
  expect(view.getByRole('button', { name: '格子' }).props.accessibilityState.selected).toBe(true);
  const body = within(view.getByTestId('timetable-body'));
  expect(body.getByText('以下原始匯入保留原始時間，未放入節次格子。')).toBeTruthy();
  expect(body.getByText('週一待確認課')).toBeTruthy();
  expect(body.getByText('尚未指定星期課')).toBeTruthy();
  expect(body.getAllByTestId('timetable-row')).toHaveLength(2);
});

test('opening a manual course from the agenda scrolls and focuses its editor only on request', async () => {
  const { AccessibilityInfo, ScrollView } = require('react-native');
  const current = await jest.mocked(loadPersonalTimetable)(null, 'ncku', 'nuni:account-a');
  jest.mocked(loadPersonalTimetable).mockResolvedValue({
    ...current, meta: { ...current.meta, year: '115', semester: '1' },
    courses: [{ id: 'manual', name: '星期五專題', teacher: '', room: '工學院', day: 5, start: 2, end: 3, color: 'gray' }],
  });
  const view = render(<PersonalTimetableScreen />);
  await view.findByText('星期五專題');
  const scrollTo = jest.spyOn(view.UNSAFE_getByType(ScrollView).instance, 'scrollTo');
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
  try {
    fireEvent.press(view.getByRole('button', { name: /^星期五專題/ }));
    const heading = view.getByRole('header', { name: '編輯課程' });
    fireEvent(heading, 'layout', { nativeEvent: { layout: { y: 160 } } });
    expect(scrollTo).toHaveBeenCalledWith({ y: 160, animated: false });
    expect(focus).toHaveBeenCalledWith(expect.anything(), 'focus');
    fireEvent(heading, 'layout', { nativeEvent: { layout: { y: 164 } } });
    expect(focus).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledTimes(1);
  } finally {
    focus.mockRestore();
    scrollTo.mockRestore();
  }
});

test('the native stack owns the title in guest and account routes; standalone screens supply their title', async () => {
  const view = render(<StackTitledPersonalTimetable />);
  expect(view.queryByText('我的課表')).toBeNull();
  await view.findByText('成大課程');
  expect(view.queryByText('我的課表')).toBeNull();
  view.unmount();
  const standalone = render(<PersonalTimetableScreen />);
  await standalone.findByText('成大課程');
  expect(standalone.getByText('我的課表')).toBeTruthy();
});

test('the public stack keeps editable courses and leaves out unavailable classroom destinations', async () => {
  const view = render(<PublicPersonalTimetable />);
  const course = await view.findByText('成大課程');
  expect(view.queryByRole('button', { name: /作業與教材/ })).toBeNull();
  fireEvent.press(course);
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'PersonalImport', { kind: 'timetable' });
  fireEvent.press(view.getByRole('button', { name: '新增' }));
  fireEvent.changeText(view.getByLabelText('課名'), '公開課表課程');
  expect(view.queryByRole('button', { name: /作業與教材/ })).toBeNull();
  expect(view.getByRole('button', { name: '儲存' })).toBeTruthy();
});
