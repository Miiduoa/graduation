import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import type { NavigationAction } from '@react-navigation/native';
import PomodoroSessionScreen from '../screens/PomodoroSessionScreen';

let mockOwner = 'student-a';
let mockSchool = 'pu';
let mockRemove: (event: { data: { action: NavigationAction } }) => void;
let mockBlocked = false;
const mockNavigation = { goBack: jest.fn(), dispatch: jest.fn() };
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({ params: { owner: 'student-a', schoolId: 'pu', courseName: '資料庫系統' } }),
  usePreventRemove: (blocked: boolean, callback: typeof mockRemove) => {
    mockBlocked = blocked;
    mockRemove = callback;
  },
}));
jest.mock('../state/auth', () => ({
  useAuth: () => ({ user: { uid: mockOwner }, profile: { uid: mockOwner, schoolId: mockSchool } }),
}));

beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(Date.now());
  jest.clearAllMocks();
  mockOwner = 'student-a';
  mockSchool = 'pu';
});
afterEach(() => {
  jest.restoreAllMocks();
});

it('respects elapsed time on foreground, keeps pause stable and grants every fourth earned long break', () => {
  let foreground: (value: AppStateStatus) => void;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, handler) => {
    foreground = handler as typeof foreground;
    return { remove: jest.fn() };
  });
  const view = render(<PomodoroSessionScreen />);
  const press = (name: string) => fireEvent.press(view.getByRole('button', { name }));
  const wake = (seconds: number) =>
    act(() => {
      jest.mocked(Date.now).mockReturnValue(Date.now() + seconds * 1000);
      foreground('active');
    });
  press('開始 25 分鐘');
  wake(45);
  press('暫停');
  wake(90);
  expect(view.getByText('24:15')).toBeTruthy();
  press('繼續');
  press('跳過');
  expect(view.getByText('05:00')).toBeTruthy();
  press('跳過休息');
  for (let round = 1; round <= 4; round++) {
    press('開始 25 分鐘');
    wake(6000);
    if (round !== 4) {
      expect(view.getByText('05:00')).toBeTruthy();
      press('跳過休息');
    }
  }
  press('開始休息');
  wake(28);
  press('暫停');
  expect(view.getByText('14:32')).toBeTruthy();
  press('繼續休息');
  press('返回專注');
  expect(view.getByText('4')).toBeTruthy();
  press('開始 25 分鐘');
  press('結束本次計時');
  press('結束');
  expect(view.getByText('本次計時已結束')).toBeTruthy();
  press('再次開始');
  expect(view.getByText('0')).toBeTruthy();
});

it('guards stack back and drops the previous timer, pending back and course on account or campus change', () => {
  const view = render(<PomodoroSessionScreen />);
  const press = (name: string) => fireEvent.press(view.getByRole('button', { name }));
  press('開始 25 分鐘');
  expect(mockBlocked).toBe(true);
  const back = { type: 'GO_BACK' };
  act(() => mockRemove({ data: { action: back } }));
  press('繼續專注');
  expect(mockNavigation.dispatch).not.toHaveBeenCalled();
  act(() => mockRemove({ data: { action: back } }));
  press('結束');
  expect(mockNavigation.dispatch).toHaveBeenCalledWith(back);
  press('再次開始');
  press('開始 25 分鐘');
  mockSchool = 'other';
  view.rerender(<PomodoroSessionScreen />);
  expect(view.queryByText('資料庫系統')).toBeNull();
  expect(view.getByText('25:00')).toBeTruthy();
  expect(mockBlocked).toBe(false);
  press('開始 25 分鐘');
  mockSchool = 'pu';
  mockOwner = 'student-b';
  view.rerender(<PomodoroSessionScreen />);
  expect(mockBlocked).toBe(false);
  expect(view.queryByText('資料庫系統')).toBeNull();
});
