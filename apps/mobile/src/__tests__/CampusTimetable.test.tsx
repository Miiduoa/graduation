import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { CampusTimetable } from '../screens/tronclass/CampusTimetable';
import { connection, nextRevision, revision, snapshot } from './fixtures/tronClassIntegration';

const mockBff = jest.fn();
const mockCurrent = jest.fn(() => true);
let mockSession: { platformAccountId: string; context: string; courseworkRevision: string | null; expiresAt: number };
jest.mock('../state/nuniSession', () => ({
  useNuniSession: () => ({ session: mockSession, bffRequest: mockBff, isSessionCurrent: mockCurrent }),
}));
jest.mock('../services/tronClassDataEnabled', () => ({
  isTronClassDataFetchEnabled: (scope: string) => scope === 'student-workspace',
}));
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]),
}));
const live = () => ({ ...connection, expiresAt: new Date(Date.now() + 60_000).toISOString() });
const courses = [{ ...snapshot.courses[0], schedule: '週一 09:00', href: 'https://tronclass.pu.edu.tw/course/10/content' }];
const courseIndex = {
  kind: 'course-index', revision, courses, fetchedAt: snapshot.fetchedAt, partial: false, errors: [],
};
const row = { id: 1, courseId: 10, courseName: '程式設計', href: '' };
const full = { ...snapshot, courses,
  otherActivities: [{ id: 56, courseId: 10, title: '期末問卷', type: 'survey', href: 'https://tronclass.pu.edu.tw/course/10/content' }],
  announcements: [{ ...row, title: '期中考日期', content: '', publishedAt: null, source: 'course' }],
  materials: [{ ...row, title: '第一週講義', type: 'file', files: [] }],
};

beforeEach(() => {
  mockBff.mockReset();
  mockCurrent.mockReturnValue(true);
  mockSession = { platformAccountId: 'pa-a', context: 'session-A', courseworkRevision: revision, expiresAt: Date.now() + 60_000 };
});

it('opens the course tab with the timetable, assignments, announcements and materials from one verified overview', async () => {
  mockBff.mockResolvedValueOnce(live()).mockResolvedValueOnce(courseIndex).mockResolvedValueOnce(full);
  const view = render(<CampusTimetable schoolId="tw-pu" view="coursework" />);
  expect(await view.findByText('程式設計 · 週一 09:00')).toBeTruthy();
  for (const title of ['期中作業', '期中考日期', '第一週講義']) {
    expect(view.getByText(`${title} · 程式設計`)).toBeTruthy();
  }
  expect(view.getByText('期末問卷')).toBeTruthy();
  expect(mockBff.mock.calls.map(call => call[2])).toEqual([
    { action: 'status' }, { action: 'courses', revision, courseContextVersion: 1 },
    { action: 'sync', revision, overviewContents: true, courseContextVersion: 1 },
  ]);
});

it.each(['pu', null])('uses the lightweight course list on the timetable and today surfaces (browsing school %s)', async schoolId => {
  mockBff.mockResolvedValueOnce(live()).mockResolvedValueOnce(courseIndex);
  const view = render(<CampusTimetable schoolId={schoolId} />);
  expect(await view.findByText('程式設計 · 週一 09:00')).toBeTruthy();
  expect(mockBff.mock.calls.map(call => call[2])).toEqual([{ action: 'status' }, { action: 'courses', revision, courseContextVersion: 1 }]);
});

it('does not read after a school switch or accept an earlier session’s late response', async () => {
  let finish!: (value: unknown) => void;
  mockBff.mockResolvedValueOnce(live()).mockResolvedValueOnce(courseIndex).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const view = render(<CampusTimetable schoolId="pu" view="coursework" />);
  expect(await view.findByText('程式設計 · 週一 09:00')).toBeTruthy();
  expect(view.queryByText(/第一週講義/)).toBeNull();
  view.rerender(<CampusTimetable schoolId="other" view="coursework" />);
  mockSession = { ...mockSession, context: 'session-B', courseworkRevision: nextRevision };
  mockBff.mockResolvedValueOnce(live());
  view.rerender(<CampusTimetable schoolId="pu" view="coursework" />);
  expect(await view.findByText('目前無法確認校方課務。')).toBeTruthy();
  await act(async () => finish(full));
  expect(view.queryByText(/第一週講義/)).toBeNull();
  expect(mockBff).toHaveBeenCalledTimes(4);
});

it('retries a failed first request without asking for school credentials', async () => {
  mockBff.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(live()).mockResolvedValueOnce(courseIndex).mockResolvedValueOnce(full);
  const view = render(<CampusTimetable schoolId="pu" view="coursework" />);
  fireEvent.press(await view.findByText('重新讀取課務'));
  expect(await view.findByText('期中作業 · 程式設計')).toBeTruthy();
});

it('does not request a course list for an account without a verified school login revision', () => {
  mockSession.courseworkRevision = null;
  const view = render(<CampusTimetable schoolId="pu" />);
  expect(view.queryByText('TronClass 課表')).toBeNull();
  expect(mockBff).not.toHaveBeenCalled();
});
