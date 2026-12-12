import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { LearnWeekSchedule } from '../components/LearnWeekSchedule';
import type { ScheduleEvent, WeekSchedule } from '../state/schedule';

let mockSchedule: {
  schedule: WeekSchedule;
  loading: boolean;
  error: string | null;
  refreshSchedule: jest.Mock;
} | null = null;
jest.mock('../state/schedule', () => ({ useOptionalSchedule: () => mockSchedule }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

function week(events: Partial<Record<number, ScheduleEvent[]>>): WeekSchedule {
  const result: WeekSchedule = {};
  for (let day = 0; day <= 6; day += 1) result[day] = events[day] ?? [];
  return result;
}

const friday: ScheduleEvent = {
  id: 'db-fri',
  title: '資料庫系統',
  location: '主顧樓 306',
  dayOfWeek: 5,
  startTime: '10:10',
  endTime: '12:00',
  type: 'class',
};

// Friday 2026-12-11, local time.
const now = new Date(2026, 11, 11, 9, 0);

beforeEach(() => {
  mockSchedule = { schedule: week({}), loading: false, error: null, refreshSchedule: jest.fn(() => Promise.resolve([])) };
});

test('selects today and lists its classes with time, name and place', () => {
  mockSchedule!.schedule = week({ 5: [friday] });
  const onOpen = jest.fn();
  const view = render(<LearnWeekSchedule now={now} onOpenClass={onOpen} onImportTimetable={jest.fn()} />);
  // Monday–Friday only: no weekend classes.
  expect(view.getAllByRole('tab')).toHaveLength(5);
  expect(view.getByRole('tab', { name: '星期五 12/11，1 堂課' })).toHaveAccessibilityState({ selected: true });
  expect(view.getByText('10:10')).toBeTruthy();
  expect(view.getByText('主顧樓 306')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '10:10–12:00，資料庫系統，主顧樓 306' }));
  expect(onOpen).toHaveBeenCalledWith(friday);
  // No disclaimers about the timetable source.
  expect(view.queryByText(/為準|並不代表|依你自行編輯/)).toBeNull();
});

test('a day without classes says so, and a place-less class omits the place line', () => {
  mockSchedule!.schedule = week({ 5: [{ ...friday, location: '' }] });
  const view = render(<LearnWeekSchedule now={now} onOpenClass={jest.fn()} onImportTimetable={jest.fn()} />);
  expect(view.queryByText('教室未填')).toBeNull();
  fireEvent.press(view.getByRole('tab', { name: '星期一 12/7，沒有課' }));
  expect(view.getByText('這天沒有課')).toBeTruthy();
});

test('weekend appears only when the week has weekend classes', () => {
  mockSchedule!.schedule = week({ 6: [{ ...friday, id: 'sat', dayOfWeek: 6 }] });
  const view = render(<LearnWeekSchedule now={now} onOpenClass={jest.fn()} onImportTimetable={jest.fn()} />);
  expect(view.getAllByRole('tab')).toHaveLength(6);
});

test('empty, loading and failed timetables are distinct states', () => {
  const onImport = jest.fn();
  const empty = render(<LearnWeekSchedule now={now} onOpenClass={jest.fn()} onImportTimetable={onImport} />);
  expect(empty.getByText('尚未建立課表')).toBeTruthy();
  fireEvent.press(empty.getByRole('button', { name: '匯入課表' }));
  expect(onImport).toHaveBeenCalled();
  empty.unmount();

  mockSchedule!.loading = true;
  const loading = render(<LearnWeekSchedule now={now} onOpenClass={jest.fn()} onImportTimetable={jest.fn()} />);
  expect(loading.getByLabelText('正在讀取課表')).toHaveAccessibilityState({ busy: true });
  expect(loading.queryByText('尚未建立課表')).toBeNull();
  loading.unmount();

  mockSchedule!.loading = false;
  mockSchedule!.error = 'offline';
  const failed = render(<LearnWeekSchedule now={now} onOpenClass={jest.fn()} onImportTimetable={jest.fn()} />);
  expect(failed.getByText('課表暫時無法讀取')).toBeTruthy();
  expect(failed.queryByText('尚未建立課表')).toBeNull();
  fireEvent.press(failed.getByRole('button', { name: '重新讀取' }));
  expect(mockSchedule!.refreshSchedule).toHaveBeenCalled();
});
