import React from 'react';
import { AppState } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { TronClassTimetableCourses } from '../screens/tronclass/TronClassTimetableCourses';
import { readNativeTronClassTimetableEntry } from '../services/tronClassTimetableEntry';
import { clearTronClassCoursework, publishTronClassConnection } from '../services/tronClassCourseworkStore';
import { safeNavigate } from '../utils/safeNavigate';
import { connection, disconnected, revision, snapshot } from './fixtures/tronClassIntegration';
import { ActionPressable } from '../ui/interactive/ActionPressable';

const NOW = Date.parse('2026-11-18T10:00:00.000Z');
const mockRequest = jest.fn();
const mockNavigation = { navigate: jest.fn() };
let mockEnabled = true;
let mockCurrent = true;
let mockSequence = 0;
let mockAuth: any;
let mockAppListener: ((state: string) => void) | undefined;
const mockIsCurrent = (account: string, context: string) => mockCurrent && mockAuth.session?.platformAccountId === account && mockAuth.session?.context === context;
jest.mock('../state/nuniSession', () => ({ useNuniSession: () => ({ ...mockAuth, bffRequest: mockRequest, isSessionCurrent: mockIsCurrent }) }));
jest.mock('../services/tronClassDataEnabled', () => ({ isTronClassDataFetchEnabled: () => mockEnabled }));
jest.mock('../utils/safeNavigate', () => ({ safeNavigate: jest.fn(() => true) }));
jest.mock('expo-crypto', () => ({ randomUUID: () => `timetable-intent-${++mockSequence}` }));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
}));

const index = (overrides: Record<string, unknown> = {}) => ({
  kind: 'course-index', revision, fetchedAt: snapshot.fetchedAt, errors: [], partial: false,
  courses: snapshot.courses.map(course => ({ ...course, schedule: '星期三 09:10–12:00 · 資訊館 302', href: `https://tronclass.pu.edu.tw/course/${course.id}/content` })),
  ...overrides,
});
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(accept => { resolve = accept; });
  return { promise, resolve };
};
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const actions = () => mockRequest.mock.calls.map(call => call[2].action);
const capturedPress = (view: ReturnType<typeof render>, label: string) =>
  view.UNSAFE_getAllByType(ActionPressable).find(node => node.props.accessibilityLabel === label)!.props.onPress;

beforeEach(() => {
  clearTronClassCoursework();
  jest.clearAllMocks();
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    mockAppListener = listener as (state: string) => void;
    return { remove: jest.fn() };
  });
  mockEnabled = true; mockCurrent = true; mockAppListener = undefined;
  mockAuth = { loading: false, pendingLogout: false, error: '', session: {
    platformAccountId: 'account-a', context: 'context-a', expiresAt: NOW + 86_400_000,
  } };
  mockRequest.mockImplementation(async (_path, _context, input) => input.action === 'status' ? connection : index());
});
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

test('reads only the verified school course index and opens a scoped in-memory course intent', async () => {
  const view = render(<TronClassTimetableCourses schoolId="pu" />);
  await view.findByText('程式設計');
  expect(actions()).toEqual(['status', 'courses']);
  expect(mockRequest).toHaveBeenLastCalledWith('tronclass', 'context-a', { action: 'courses', includeSchedule: true, courseContextVersion: 1, revision }, undefined, undefined, expect.any(AbortSignal));
  expect(view.getByText('來源：校方課表')).toBeTruthy();
  expect(view.getByText('星期三 09:10–12:00 · 資訊館 302')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '開啟校方課程：程式設計' }));
  const params = jest.mocked(safeNavigate).mock.calls[0][2] as { timetableEntry: string };
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'TronClassWorkspace', { timetableEntry: expect.any(String) });
  expect(readNativeTronClassTimetableEntry(params.timetableEntry, 'account-a', 'context-a')).toMatchObject({ courseId: 10, revision });
  expect(readNativeTronClassTimetableEntry(params.timetableEntry, 'account-b', 'context-a')).toBeNull();
  expect(params).not.toHaveProperty('courseId');
});

test.each(['school', 'disabled', 'loading', 'logout', 'error', 'guest', 'expired', 'obsolete'])('%s never reads private school rows', async reason => {
  if (reason === 'disabled') mockEnabled = false;
  if (reason === 'loading') mockAuth.loading = true;
  if (reason === 'logout') mockAuth.pendingLogout = true;
  if (reason === 'error') mockAuth.error = 'offline';
  if (reason === 'guest') mockAuth.session = null;
  if (reason === 'expired') mockAuth.session.expiresAt = NOW;
  if (reason === 'obsolete') mockCurrent = false;
  const view = render(<TronClassTimetableCourses schoolId={reason === 'school' ? 'ncku' : 'pu'} />);
  await flush();
  expect(mockRequest).not.toHaveBeenCalled();
  expect(view.queryByTestId('school-timetable')).toBeNull();
});

test.each([true, false])('empty course index preserves partial=%s meaning', async partial => {
  mockRequest.mockImplementation(async (_path, _context, input) => input.action === 'status' ? connection : index({
    courses: [], partial, errors: partial ? [{ area: 'courses', courseId: null, message: '第二頁暫時無法讀取' }] : [],
  }));
  const view = render(<TronClassTimetableCourses schoolId="pu" />);
  await view.findByText(partial ? '校方課表尚未完整讀取。' : '目前沒有校方課程。');
  if (partial) expect(view.queryByText('目前沒有校方課程。')).toBeNull();
});

test('unknown schedules remain visible and are not invented as period times', async () => {
  const data = index();
  delete data.courses[0].schedule;
  mockRequest.mockImplementation(async (_path, _context, input) => input.action === 'status' ? connection : data);
  const view = render(<TronClassTimetableCourses schoolId="pu" />);
  await view.findByText('程式設計');
  expect(view.getByText('校方未提供上課時間')).toBeTruthy();
  expect(view.getByText('部分排課時間尚未確認')).toBeTruthy();
});

test('keeps school semesters independently selectable', async () => {
  const data = index();
  data.courses.push({ ...data.courses[0], id: 11, name: '前學期課程', semester: '114-2', href: 'https://tronclass.pu.edu.tw/course/11/content' });
  mockRequest.mockImplementation(async (_path, _context, input) => input.action === 'status' ? connection : data);
  const view = render(<TronClassTimetableCourses schoolId="pu" />);
  await view.findByText('前學期課程');
  fireEvent.press(view.getByRole('button', { name: '115-1' }));
  expect(view.queryByText('前學期課程')).toBeNull();
  expect(view.getByText('程式設計')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '全部學期' }));
  expect(view.getByText('前學期課程')).toBeTruthy();
});

test.each(['changed-index', 'malformed', 'expired'])('%s retires rows without reporting an empty timetable', async reason => {
  const expectedConnection = reason === 'expired' ? { ...connection, expiresAt: new Date(NOW - 1).toISOString() } : connection;
  mockRequest.mockImplementation(async (_path, _context, input) => input.action === 'status' ? expectedConnection
    : reason === 'changed-index' ? index({ revision: 'b'.repeat(32) }) : { ...index(), unexpected: true });
  const view = render(<TronClassTimetableCourses schoolId="pu" />);
  await waitFor(() => expect(view.getByRole('alert')).toBeTruthy());
  expect(view.queryByText('程式設計')).toBeNull();
  expect(view.queryByText('目前沒有校方課程。')).toBeNull();
  if (reason === 'expired') expect(actions()).toEqual(['status']);
});

test('an unconnected school account offers the real connection entry without reading courses', async () => {
  mockRequest.mockResolvedValue(disconnected);
  const view = render(<TronClassTimetableCourses schoolId="pu" />);
  await view.findByText('尚未連接校方帳號。');
  expect(actions()).toEqual(['status']);
  fireEvent.press(view.getByRole('button', { name: '連接校方帳號' }));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'TronClassWorkspace');
});

test('a changed school account requires explicit confirmation and then rechecks status before courses', async () => {
  const view = render(<TronClassTimetableCourses schoolId="pu" />);
  await view.findByText('程式設計');
  const next = { ...connection, account: 'student-b', revision: 'b'.repeat(32) };
  mockRequest.mockImplementation(async (_path, _context, input) => input.action === 'status' ? next : index({ revision: next.revision }));
  fireEvent.press(view.getByRole('button', { name: '重新讀取課表' }));
  await view.findByText('校方連接已變更，請確認目前帳號。');
  expect(view.queryByText('程式設計')).toBeNull();
  expect(actions()).toEqual(['status', 'courses', 'status']);
  fireEvent.press(view.getByRole('button', { name: '我已確認，讀取課表' }));
  await view.findByText('程式設計');
  expect(actions()).toEqual(['status', 'courses', 'status', 'status', 'courses']);
  expect(mockRequest.mock.calls.at(-1)?.[2]).toEqual({ action: 'courses', includeSchedule: true, courseContextVersion: 1, revision: next.revision });
});

test('a revision refresh for the same school account uses the new verified revision', async () => {
  const view = render(<TronClassTimetableCourses schoolId="pu" />);
  await view.findByText('程式設計');
  const nextRevision = 'b'.repeat(32);
  mockRequest.mockImplementation(async (_path, _context, input) => input.action === 'status'
    ? { ...connection, revision: nextRevision } : index({ revision: nextRevision }));
  fireEvent.press(view.getByRole('button', { name: '重新讀取課表' }));
  await view.findByText('程式設計');
  expect(view.queryByText('校方連接已變更，請確認目前帳號。')).toBeNull();
  expect(mockRequest.mock.calls.at(-1)?.[2]).toEqual({ action: 'courses', includeSchedule: true, courseContextVersion: 1, revision: nextRevision });
});

test('a refresh clears the prior rows and serializes captured duplicate taps', async () => {
  const view = render(<TronClassTimetableCourses schoolId="pu" />);
  await view.findByText('程式設計');
  const staleOpen = capturedPress(view, '開啟校方課程：程式設計');
  const retry = capturedPress(view, '重新讀取課表');
  const status = deferred<unknown>();
  mockRequest.mockImplementation((_path, _context, input) => input.action === 'status' ? status.promise : Promise.resolve(index()));
  act(() => { retry(); retry(); });
  expect(actions()).toEqual(['status', 'courses', 'status']);
  expect(view.queryByText('程式設計')).toBeNull();
  act(() => staleOpen());
  expect(safeNavigate).not.toHaveBeenCalled();
  await act(async () => status.resolve(connection));
  await view.findByText('程式設計');
  act(() => retry());
  expect(actions()).toEqual(['status', 'courses', 'status', 'courses']);
});

test('an account replacement hides the old course synchronously and drops its late read', async () => {
  const previous = deferred<unknown>();
  mockRequest.mockImplementation((_path, context, input) => input.action === 'status' ? Promise.resolve(connection)
    : context === 'context-a' ? previous.promise : Promise.resolve(index({ courses: [] })));
  const view = render(<TronClassTimetableCourses schoolId="pu" />);
  await waitFor(() => expect(actions()).toEqual(['status', 'courses']));
  const oldSignal = mockRequest.mock.calls[1][5] as AbortSignal;
  mockAuth.session = { ...mockAuth.session, platformAccountId: 'account-b', context: 'context-b' };
  view.rerender(<TronClassTimetableCourses schoolId="pu" />);
  expect(view.queryByText('程式設計')).toBeNull();
  expect(oldSignal.aborted).toBe(true);
  await act(async () => previous.resolve(index()));
  await view.findByText('目前沒有校方課程。');
  expect(view.queryByText('程式設計')).toBeNull();
});

test('backgrounding hides rows, invalidates captured actions and rechecks on resume', async () => {
  const view = render(<TronClassTimetableCourses schoolId="pu" />);
  await view.findByText('程式設計');
  const open = capturedPress(view, '開啟校方課程：程式設計');
  act(() => mockAppListener!('background'));
  expect(view.queryByText('程式設計')).toBeNull();
  act(() => open());
  expect(safeNavigate).not.toHaveBeenCalled();
  act(() => mockAppListener!('active'));
  await view.findByText('程式設計');
  expect(actions()).toEqual(['status', 'courses', 'status', 'courses']);
});

test('the school expiry removes all rows while the platform session is still valid', async () => {
  jest.restoreAllMocks();
  jest.useFakeTimers({ now: NOW, doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
  mockRequest.mockImplementation(async (_path, _context, input) => input.action === 'status'
    ? { ...connection, expiresAt: new Date(NOW + 1_000).toISOString() } : index());
  const view = render(<TronClassTimetableCourses schoolId="pu" />);
  await flush();
  expect(view.getByText('程式設計')).toBeTruthy();
  const open = capturedPress(view, '開啟校方課程：程式設計');
  act(() => jest.advanceTimersByTime(1_001));
  expect(view.queryByText('程式設計')).toBeNull();
  expect(view.getByText('校方連接已到期。')).toBeTruthy();
  act(() => open());
  expect(safeNavigate).not.toHaveBeenCalled();
  view.unmount();
  jest.useRealTimers();
});


test('the merged account flow renders verified schedule text and retires it on an external disconnect', async () => {
  const data = index();
  mockRequest.mockResolvedValueOnce({ ...connection, expiresAt: null }).mockResolvedValueOnce({
    ...data, courses: data.courses.map(course => ({ ...course, schedule: undefined,
      scheduleText: '週二第三節 · 主顧樓', teachers: ['林老師'] })),
  });
  const view = render(<TronClassTimetableCourses schoolId="pu" />);
  await view.findByText('週二第三節 · 主顧樓');
  expect(view.getByText('林老師')).toBeTruthy();
  mockRequest.mockResolvedValueOnce(disconnected);
  act(() => publishTronClassConnection('platform:account-a', disconnected));
  await view.findByText('尚未連接校方帳號。');
  expect(view.queryByText('週二第三節 · 主顧樓')).toBeNull();
  expect(actions()).toEqual(['status', 'courses', 'status']);
});
