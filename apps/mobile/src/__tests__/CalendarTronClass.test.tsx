import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { CalendarPanel } from '../screens/unifiedCalendar/CalendarPanel';
import { navigateFromInboxTask } from '../services/inboxActions';
import type { TronClassCourseworkView } from '../hooks/useTronClassCoursework';
import type { TronClassHomework, TronClassSnapshot } from '../services/tronClassIntegrationTypes';

const mockSource = {
  listEvents: jest.fn(),
  listGroups: jest.fn(),
  listAssignments: jest.fn(),
};
const mockNavigation = { navigate: jest.fn() };
let mockSchoolId = 'pu';
let mockProfile: { role: string; schoolId?: string | null } | null = { role: 'student' };
let mockView: TronClassCourseworkView;
const mockUseTronClassCoursework = jest.fn((_options?: { autoRead?: boolean }) => mockView);

jest.mock('../hooks/useDataSource', () => ({ useDataSource: () => mockSource }));
jest.mock('../state/auth', () => ({
  useAuth: () => ({ user: { uid: 'student-one' }, profile: mockProfile }),
}));
jest.mock('../state/school', () => ({
  useSchool: () => ({ school: { id: mockSchoolId, code: mockSchoolId, name: '測試學校' } }),
}));
jest.mock('../hooks/useTronClassCoursework', () => ({
  useTronClassCoursework: (options?: { autoRead?: boolean }) => mockUseTronClassCoursework(options),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../services/inboxActions', () => ({ navigateFromInboxTask: jest.fn() }));
jest.mock('../services/tronClassWebUiGate', () => ({
  linkingOpenWithPuTronClassGate: jest.fn(),
}));
jest.mock('../services/ical', () => ({
  pickAndParseICalFile: jest.fn(),
  exportAndShareICalFile: jest.fn(),
  convertAppEventsToICalEvents: jest.fn(() => []),
  convertAssignmentsToICalEvents: jest.fn(() => []),
  generateSubscriptionUrl: jest.fn(() => 'https://example.invalid/calendar.ics'),
}));

const pad = (value: number) => String(value).padStart(2, '0');
const target = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 15);
const targetYear = target.getFullYear();
const targetMonth = target.getMonth() + 1;
/** A Taiwan wall-clock time on the given day of next month. */
const taipeiTime = (day: number, time: string) =>
  `${targetYear}-${pad(targetMonth)}-${pad(day)}T${time}+08:00`;
const dayLabel = (day: number) => `${targetYear} 年 ${targetMonth} 月 ${day} 日`;
const EMPTY_DAY = '這天沒有校園活動或作業截止。';
const WORKSPACE_NAVIGATION = [
  '學習',
  { screen: 'TronClassWorkspace', params: undefined, initial: true },
] as const;
/** The tapped homework itself: the workspace selects its course and opens it. */
const homeworkNavigation = (courseId: number, homeworkId: number) =>
  [
    '學習',
    { screen: 'TronClassWorkspace', params: { courseId, homeworkId }, initial: true },
  ] as const;

function homework(overrides: Partial<TronClassHomework>): TronClassHomework {
  return {
    id: 1,
    courseId: 10,
    courseName: '資料結構',
    title: '期末報告',
    deadline: taipeiTime(15, '00:30:00'),
    deadlineLabel: '',
    submitted: false,
    description: '',
    href: '',
    ...overrides,
  };
}

function snapshot(
  items: TronClassHomework[],
  extra: Partial<TronClassSnapshot> = {},
): TronClassSnapshot {
  return {
    revision: 'rev-1',
    fetchedAt: new Date().toISOString(),
    courses: [],
    homework: items,
    announcements: [],
    materials: [],
    errors: [],
    partial: false,
    ...extra,
  };
}

function view(overrides: Partial<TronClassCourseworkView> = {}): TronClassCourseworkView {
  return {
    phase: 'ready',
    owner: 'student-one',
    connection: null,
    snapshot: null,
    reconnect: false,
    error: '',
    refresh: jest.fn(async () => {}),
    ensure: jest.fn(async () => null),
    ...overrides,
  };
}

async function renderNextMonthDay() {
  const screen = render(<CalendarPanel navigation={mockNavigation} />);
  await screen.findByText(EMPTY_DAY);
  fireEvent.press(screen.getByRole('button', { name: '下一個月' }));
  return screen;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSchoolId = 'pu';
  mockProfile = { role: 'student' };
  mockView = view();
  mockSource.listEvents.mockReset().mockResolvedValue([]);
  mockSource.listGroups.mockReset().mockResolvedValue([]);
  mockSource.listAssignments.mockReset().mockResolvedValue([]);
});

test('待交的玩課雲作業依台灣時間放在截止當天，標示課程名稱與來源', async () => {
  mockView = view({ snapshot: snapshot([homework({})]) });
  const screen = await renderNextMonthDay();
  expect(mockUseTronClassCoursework).toHaveBeenCalledWith({ autoRead: true });

  // 00:30 in Taipei is still the previous day in UTC; the calendar uses the Taipei day.
  expect(screen.getByRole('button', { name: dayLabel(14) })).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: `${dayLabel(15)}，有作業截止` }));
  expect(screen.getByText('共 1 個事件')).toBeTruthy();
  expect(screen.getByText('期末報告')).toBeTruthy();
  expect(screen.getByText(/資料結構/)).toBeTruthy();
  expect(screen.getByText('玩課雲')).toBeTruthy();
  expect(screen.queryByText(EMPTY_DAY)).toBeNull();
});

test('點玩課雲截止項目直接開啟那份作業，不走站內作業詳情', async () => {
  mockView = view({
    snapshot: snapshot([
      homework({ id: 31, courseId: 12, title: '期末報告' }),
      homework({ id: 32, courseId: 13, courseName: '演算法', title: '另一份作業' }),
    ]),
  });
  const screen = await renderNextMonthDay();
  fireEvent.press(screen.getByRole('button', { name: `${dayLabel(15)}，有作業截止` }));
  fireEvent.press(screen.getByRole('button', { name: '查看玩課雲作業：期末報告，資料結構' }));
  expect(mockNavigation.navigate).toHaveBeenCalledTimes(1);
  expect(mockNavigation.navigate).toHaveBeenCalledWith(...homeworkNavigation(12, 31));
  fireEvent.press(screen.getByRole('button', { name: '查看玩課雲作業：另一份作業，演算法' }));
  expect(mockNavigation.navigate).toHaveBeenLastCalledWith(...homeworkNavigation(13, 32));
  expect(navigateFromInboxTask).not.toHaveBeenCalled();
});

test('已繳交、沒有截止時間或時間無法解析的作業不放進日期', async () => {
  mockView = view({
    snapshot: snapshot([
      homework({ id: 1, title: '仍需繳交' }),
      homework({ id: 2, title: '已經交了', submitted: true }),
      homework({ id: 3, title: '沒有截止作業', deadline: null, deadlineLabel: '未設定' }),
      homework({ id: 4, title: '時間格式錯誤', deadline: 'not-a-date' }),
    ]),
  });
  const screen = await renderNextMonthDay();
  fireEvent.press(screen.getByRole('button', { name: `${dayLabel(15)}，有作業截止` }));
  expect(screen.getByText('共 1 個事件')).toBeTruthy();
  expect(screen.getByText('仍需繳交')).toBeTruthy();
  for (const title of ['已經交了', '沒有截止作業', '時間格式錯誤']) {
    expect(screen.queryByText(title)).toBeNull();
  }
  // No other day of the month gets a deadline marker.
  const marked = screen
    .getAllByRole('button')
    .filter((button) => String(button.props.accessibilityLabel ?? '').includes('有作業截止'));
  expect(marked).toHaveLength(1);
});

test('繳交狀態未確認與已過截止的作業仍顯示並說明狀態', async () => {
  const previous = new Date(new Date().getFullYear(), new Date().getMonth() - 1, 10);
  const previousLabel = `${previous.getFullYear()} 年 ${previous.getMonth() + 1} 月 10 日`;
  const past = `${previous.getFullYear()}-${pad(previous.getMonth() + 1)}-10T12:00:00+08:00`;
  mockView = view({
    snapshot: snapshot([
      homework({ id: 1, title: '狀態未確認', submitted: null }),
      homework({ id: 2, title: '已過截止作業', deadline: past }),
    ]),
  });
  const screen = render(<CalendarPanel navigation={mockNavigation} />);
  await screen.findByText(EMPTY_DAY);
  fireEvent.press(screen.getByRole('button', { name: '上一個月' }));
  fireEvent.press(screen.getByRole('button', { name: `${previousLabel}，有作業截止` }));
  expect(screen.getByText('已過截止作業')).toBeTruthy();
  expect(screen.getByText('已過截止，尚未繳交')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: '下一個月' }));
  fireEvent.press(screen.getByRole('button', { name: '下一個月' }));
  fireEvent.press(screen.getByRole('button', { name: `${dayLabel(15)}，有作業截止` }));
  expect(screen.getByText('狀態未確認')).toBeTruthy();
  expect(screen.getByText('繳交狀態待確認')).toBeTruthy();
});

test('未來 7 天列表合併玩課雲截止，點擊同樣開啟那份作業', async () => {
  const soon = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
  mockView = view({ snapshot: snapshot([homework({ id: 7, title: '小考準備', deadline: soon })]) });
  const screen = render(<CalendarPanel navigation={mockNavigation} />);
  await screen.findByText(EMPTY_DAY);
  expect(screen.getByText('小考準備')).toBeTruthy();
  expect(screen.getByText('玩課雲 · 資料結構')).toBeTruthy();
  expect(screen.queryByText('未來 7 天沒有校園活動或作業截止。')).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: '查看玩課雲作業：小考準備，資料結構' }));
  expect(mockNavigation.navigate).toHaveBeenCalledWith(...homeworkNavigation(10, 7));
});

test('行事曆所在分頁已有玩課雲課務時，直接帶作業參數開啟', async () => {
  const stackNavigation = {
    navigate: jest.fn(),
    getState: () => ({ routeNames: ['Calendar', 'TronClassWorkspace'] }),
  };
  mockView = view({ snapshot: snapshot([homework({ id: 8, courseId: 11 })]) });
  const screen = render(<CalendarPanel navigation={stackNavigation} />);
  await screen.findByText(EMPTY_DAY);
  fireEvent.press(screen.getByRole('button', { name: '下一個月' }));
  fireEvent.press(screen.getByRole('button', { name: `${dayLabel(15)}，有作業截止` }));
  fireEvent.press(screen.getByRole('button', { name: '查看玩課雲作業：期末報告，資料結構' }));
  expect(stackNavigation.navigate).toHaveBeenCalledWith('TronClassWorkspace', {
    courseId: 11,
    homeworkId: 8,
  });
});

test.each([
  ['行事曆學校不是靜宜', 'nthu', { role: 'student' }],
  ['帳號學校不是靜宜', 'pu', { role: 'student', schoolId: 'nthu' }],
])('%s時不顯示玩課雲作業或提醒', async (_label, schoolId, profile) => {
  mockSchoolId = schoolId;
  mockProfile = profile;
  mockView = view({
    phase: 'disconnected',
    reconnect: true,
    snapshot: snapshot([homework({})], { partial: true }),
  });
  const screen = await renderNextMonthDay();
  expect(screen.getByRole('button', { name: dayLabel(15) })).toBeTruthy();
  expect(screen.queryByText('期末報告')).toBeNull();
  expect(screen.queryByText(/玩課雲/)).toBeNull();
});

test('靜宜的內部學校代碼同樣顯示玩課雲作業', async () => {
  mockSchoolId = 'tw-pu';
  mockProfile = { role: 'student', schoolId: 'pu' };
  mockView = view({ snapshot: snapshot([homework({})]) });
  const screen = await renderNextMonthDay();
  fireEvent.press(screen.getByRole('button', { name: `${dayLabel(15)}，有作業截止` }));
  expect(screen.getByText('期末報告')).toBeTruthy();
});

test('連接到期時顯示重新連接提示，按下前往玩課雲課務', async () => {
  mockView = view({ phase: 'disconnected', reconnect: true });
  const screen = render(<CalendarPanel navigation={mockNavigation} />);
  await screen.findByText(EMPTY_DAY);
  expect(screen.getByText('玩課雲連接已到期，重新連接後作業截止會自動出現在行事曆。')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: '重新連接玩課雲' }));
  expect(mockNavigation.navigate).toHaveBeenCalledWith(...WORKSPACE_NAVIGATION);
});

test.each([
  ['partial', { partial: true }],
  ['errors', { errors: [{ courseId: 10, area: 'homework' as const, message: '逾時' }] }],
])('玩課雲資料不完整（%s）時提示截止可能缺漏', async (_label, extra) => {
  mockView = view({ snapshot: snapshot([homework({})], extra) });
  const screen = render(<CalendarPanel navigation={mockNavigation} />);
  await screen.findByText(EMPTY_DAY);
  expect(
    screen.getByText('玩課雲這次只讀到部分課程資料，行事曆上的作業截止可能不完整。'),
  ).toBeTruthy();
});

test('讀取失敗時說明並可重新讀取', async () => {
  mockView = view({ phase: 'error', error: '玩課雲暫時無法連線' });
  const screen = render(<CalendarPanel navigation={mockNavigation} />);
  await screen.findByText(EMPTY_DAY);
  expect(screen.getByText('目前無法讀取玩課雲作業截止：玩課雲暫時無法連線')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: '重新讀取玩課雲作業' }));
  expect(mockView.refresh).toHaveBeenCalledTimes(1);
});

test.each([
  ['unavailable', view({ phase: 'unavailable', owner: null, snapshot: snapshot([homework({})]) })],
  ['never connected', view({ phase: 'disconnected' })],
  ['checking', view({ phase: 'checking' })],
])('%s 時行事曆不多顯示任何玩課雲內容', async (_label, current) => {
  mockView = current;
  const screen = await renderNextMonthDay();
  expect(screen.getByRole('button', { name: dayLabel(15) })).toBeTruthy();
  expect(screen.queryByText('期末報告')).toBeNull();
  expect(screen.queryByText(/玩課雲/)).toBeNull();
  expect(screen.queryByRole('button', { name: '重新連接玩課雲' })).toBeNull();
});
