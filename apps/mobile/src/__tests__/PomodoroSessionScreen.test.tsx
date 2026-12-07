import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import PomodoroSessionScreen from '../screens/PomodoroSessionScreen';

const mockNavigation = { goBack: jest.fn(), setOptions: jest.fn() };
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({ params: { courseName: '資料結構' } }),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

beforeEach(() => {
  jest.clearAllMocks();
});

test('a finished phase is announced in place, not with a blocking dialog', () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const view = render(<PomodoroSessionScreen />);
  expect(mockNavigation.setOptions).toHaveBeenCalledWith({ title: '番茄專注' });
  fireEvent.press(view.getByRole('button', { name: '開始 25 分鐘' }));
  fireEvent.press(view.getByRole('button', { name: '跳過這顆番茄' }));
  expect(view.getByText('完成一顆番茄，接下來休息 5 分鐘。')).toBeTruthy();
  expect(view.getByText('這次已完成 1 顆番茄')).toBeTruthy();
  expect(alert).not.toHaveBeenCalled();
});

test('leaving with progress asks first and says nothing is kept', () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const view = render(<PomodoroSessionScreen />);
  fireEvent.press(view.getByRole('button', { name: '開始 25 分鐘' }));
  fireEvent.press(view.getByRole('button', { name: '離開番茄專注' }));
  expect(alert).toHaveBeenCalledWith(
    '結束這次專注？',
    '計時和番茄數只存在這個畫面，離開後不會保留。',
    expect.any(Array),
  );
  expect(mockNavigation.goBack).not.toHaveBeenCalled();
});

test('a phase that runs out ends exactly once and counts one tomato', () => {
  jest.useFakeTimers();
  try {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const view = render(<PomodoroSessionScreen />);
    fireEvent.press(view.getByRole('button', { name: '開始 25 分鐘' }));
    act(() => {
      jest.advanceTimersByTime(25 * 60 * 1000);
    });
    expect(view.getByText('完成一顆番茄，接下來休息 5 分鐘。')).toBeTruthy();
    expect(view.getByText('這次已完成 1 顆番茄')).toBeTruthy();
    // The break waits for the person: nothing keeps counting on its own.
    expect(view.getByRole('button', { name: '繼續' })).toBeTruthy();
    act(() => {
      jest.advanceTimersByTime(10 * 60 * 1000);
    });
    expect(view.getByText('這次已完成 1 顆番茄')).toBeTruthy();
    expect(alert).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});
