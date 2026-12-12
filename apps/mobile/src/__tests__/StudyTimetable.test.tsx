import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { StudyTimetable, studyWeek } from '../components/StudyTimetable';
import { useTodayTimetableData } from '../hooks/useTodayTimetableData';
import { safeNavigate } from '../utils/safeNavigate';

const mockNavigation = { navigate: jest.fn() };
jest.mock('@react-navigation/native', () => ({ useNavigation: () => mockNavigation }));
jest.mock('../hooks/useTodayTimetableData', () => ({ useTodayTimetableData: jest.fn() }));
jest.mock('../utils/safeNavigate', () => ({ safeNavigate: jest.fn() }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

test('台北星期五午夜跨年仍屬於同一週，週末保留週六與週日', () => {
  const week = studyWeek(new Date('2026-12-31T16:05:00Z'));
  expect(week.map((day) => day.key)).toEqual([
    '2026-12-28',
    '2026-12-29',
    '2026-12-30',
    '2026-12-31',
    '2027-01-01',
  ]);
  expect(week[4]).toMatchObject({ label: '五', today: true });
  expect(studyWeek(new Date('2027-01-02T16:00:00Z'))[6]).toMatchObject({
    label: '日',
    today: true,
  });
});

test('課務分日使用指定日期與學期，保留課程、匯入和成績入口', () => {
  const now = new Date('2026-12-11T08:00:00+08:00');
  jest.mocked(useTodayTimetableData).mockImplementation((date) => ({
    status: 'ready',
    termKey: '115|1',
    classes:
      date.getUTCDate() === 10
        ? [
            {
              id: 'sample',
              title: '資料庫系統',
              location: '主顧樓 306',
              startAt: Date.parse('2026-12-10T10:10:00+08:00'),
              endAt: Date.parse('2026-12-10T12:00:00+08:00'),
              courseWorkNav: { kind: 'linked', screen: 'CourseHub', params: { courseId: 'db' } },
            },
          ]
        : [],
    nextDay: null,
    unplacedCount: 0,
    scope: null,
    refreshing: false,
    retry: jest.fn(),
    personalSchedule: null,
  }));
  const view = render(<StudyTimetable now={now} />);
  expect(view.getByText('這一天沒有排課。')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '12 月 10 日，星期四' }));
  fireEvent.press(view.getByText('資料庫系統'));
  expect(safeNavigate).toHaveBeenCalledWith(
    mockNavigation,
    'CourseHub',
    expect.objectContaining({ groupId: 'db' }),
  );
  fireEvent.press(view.getByText('完整課表'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'PersonalTimetable', {
    date: '2026-12-10',
    term: '115|1',
  });
  fireEvent.press(view.getByText('匯入課表'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'PersonalImport', {
    kind: 'timetable',
  });
  fireEvent.press(view.getByText('成績與學分'));
  fireEvent.press(view.getByText('學分規劃'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'CreditAuditStack');
});
