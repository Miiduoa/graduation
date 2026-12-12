import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { TronClassTimetableCourses } from '../components/TronClassTimetableCourses';
import {
  clearTronClassCoursework,
  publishTronClassConnection,
} from '../services/tronClassCourseworkStore';

const request = jest.fn();
const first = {
  platformAccountId: 'account-a',
  context: 'login-a',
  expiresAt: Date.now() + 1_000_000,
};
let mockAuth: {
  session: typeof first | null;
  pendingLogout: boolean;
  loading: boolean;
  bffRequest: jest.Mock;
  isSessionCurrent: (accountId: string, context: string) => boolean;
};

jest.mock('../state/nuniSession', () => ({ useNuniSession: () => mockAuth }));
jest.mock('../services/tronClassDataEnabled', () => ({ isTronClassDataFetchEnabled: () => true }));
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
}));

const connected = {
  schoolId: 'pu' as const,
  userName: '同學',
  account: 'test-user',
  revision: 'a'.repeat(32),
  expiresAt: null,
  connected: true,
};
const course = {
  id: 1,
  name: '資料結構',
  code: 'CS1',
  teachers: ['林老師'],
  semester: '115-1',
  scheduleText: '星期三 10:00–12:00 主顧樓 301',
  status: 'ongoing',
  href: 'https://tronclass.pu.edu.tw/course/1/content',
};
const index = {
  kind: 'course-index',
  fetchedAt: '2026-12-10T00:00:00.000Z',
  revision: connected.revision,
  courses: [course],
  errors: [],
  partial: false,
};

beforeEach(() => {
  clearTronClassCoursework();
  request.mockReset();
  mockAuth = {
    session: first,
    loading: false,
    pendingLogout: false,
    bffRequest: request,
    isSessionCurrent: (id, context) =>
      id === mockAuth.session?.platformAccountId && context === mockAuth.session.context,
  };
});

it('automatically displays session courses, confirmed schedule text and unscheduled courses', async () => {
  request.mockResolvedValueOnce(connected).mockResolvedValueOnce({
    ...index,
    courses: [
      course,
      {
        ...course,
        id: 2,
        name: '專題實作',
        teachers: [],
        semester: null,
        scheduleText: undefined,
        href: 'https://tronclass.pu.edu.tw/course/2/content',
      },
    ],
  });
  const page = render(<TronClassTimetableCourses schoolId="tw-pu" />);
  expect(await page.findByText(course.scheduleText)).toBeTruthy();
  expect(page.getByText(course.name)).toBeTruthy();
  expect(page.getByText('115-1 · 林老師')).toBeTruthy();
  expect(page.getByText('專題實作')).toBeTruthy();
  expect(page.getByText('上課時間待確認')).toBeTruthy();
  expect(request.mock.calls.map(([, context, input]) => [context, input])).toEqual([
    ['login-a', { action: 'status' }],
    ['login-a', { action: 'courses', revision: connected.revision, courseContextVersion: 1, includeSchedule: true }],
  ]);
});

it('hides the previous context immediately and drops late results from the previous login', async () => {
  let finish!: (value: typeof index) => void;
  request.mockResolvedValueOnce(connected).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const page = render(<TronClassTimetableCourses schoolId="pu" />);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  const signal = request.mock.calls[1][5] as AbortSignal;
  mockAuth.session = { ...first, context: 'login-b' };
  request.mockResolvedValueOnce({ ...connected, connected: false, revision: null });
  page.rerender(<TronClassTimetableCourses schoolId="pu" />);
  expect(signal.aborted).toBe(true);
  await act(async () => {
    finish(index);
  });
  expect(page.queryByText(course.name)).toBeNull();
  expect(page.queryByText('TronClass 課表')).toBeNull();
  expect(request).toHaveBeenCalledTimes(3);
});

it('discards a timetable after the binding is disconnected by another screen', async () => {
  request.mockResolvedValueOnce(connected).mockResolvedValueOnce(index);
  const page = render(<TronClassTimetableCourses schoolId="pu" />);
  expect(await page.findByText(course.name)).toBeTruthy();
  const disconnected = { ...connected, connected: false, revision: null };
  request.mockResolvedValueOnce(disconnected);
  await act(async () => {
    publishTronClassConnection('platform:account-a', disconnected);
  });
  expect(page.queryByText(course.name)).toBeNull();
  expect(request).toHaveBeenCalledTimes(3);
});

it('hides other campuses, guest sessions, logout and expired bindings', async () => {
  const page = render(<TronClassTimetableCourses schoolId="nthu" />);
  mockAuth.session = null;
  page.rerender(<TronClassTimetableCourses schoolId="pu" />);
  mockAuth.session = first;
  mockAuth.pendingLogout = true;
  page.rerender(<TronClassTimetableCourses schoolId="pu" />);
  expect(request).not.toHaveBeenCalled();
  mockAuth.pendingLogout = false;
  request.mockResolvedValueOnce({ ...connected, expiresAt: '2000-01-01T00:00:00.000Z' });
  await act(async () => {
    page.rerender(<TronClassTimetableCourses schoolId="pu" />);
  });
  expect(request).toHaveBeenCalledTimes(1);
  expect(page.queryByText('TronClass 課表')).toBeNull();
});

it('distinguishes a partial read from a confirmed empty timetable and retries errors', async () => {
  request
    .mockResolvedValueOnce(connected)
    .mockResolvedValueOnce({ ...index, revision: 'b'.repeat(32) });
  const page = render(<TronClassTimetableCourses schoolId="pu" />);
  expect(await page.findByText('暫時無法取得 TronClass 課表。')).toBeTruthy();
  expect(page.queryByText(course.name)).toBeNull();
  request.mockResolvedValueOnce(connected).mockResolvedValueOnce({
    ...index,
    partial: true,
    errors: [{ courseId: null, area: 'courses', message: '部分課程無法取得' }],
  });
  fireEvent.press(page.getByRole('button', { name: '重試 TronClass 課表' }));
  expect(await page.findByText(course.name)).toBeTruthy();
  expect(page.getByText('部分課程暫時無法取得。')).toBeTruthy();
  request.mockResolvedValueOnce(connected).mockResolvedValueOnce({ ...index, courses: [] });
  fireEvent.press(page.getByRole('button', { name: '重試 TronClass 課表' }));
  expect(await page.findByText('目前沒有進行中或即將開始的課程。')).toBeTruthy();
});

it('retires a displayed schedule at the connected account expiry', async () => {
  jest.useFakeTimers();
  try {
    const expiry = Date.now() + 2_000;
    request
      .mockResolvedValueOnce({ ...connected, expiresAt: new Date(expiry).toISOString() })
      .mockResolvedValueOnce(index);
    const page = render(<TronClassTimetableCourses schoolId="pu" />);
    await act(async () => {});
    expect(page.getByText(course.name)).toBeTruthy();
    act(() => {
      jest.advanceTimersByTime(2_000);
    });
    expect(page.queryByText(course.name)).toBeNull();
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    jest.useRealTimers();
  }
});
