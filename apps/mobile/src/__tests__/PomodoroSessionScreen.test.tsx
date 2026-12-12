import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import PomodoroSessionScreen from '../screens/PomodoroSessionScreen';
import {
  focusTimerReducer,
  focusTimerView,
  initialFocusTimerState,
  type FocusTimerState,
} from '@campus/shared/src/focusTimer';

const mockNavigation = { goBack: jest.fn(), navigate: jest.fn() };
let mockParams: Record<string, unknown> = {};
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({ params: mockParams }),
}));

function run(state: FocusTimerState, ...types: Parameters<typeof focusTimerReducer>[1]['type'][]) {
  return types.reduce((s, type) => focusTimerReducer(s, { type } as never), state);
}

describe('focusTimer model', () => {
  it('maps every Figma state to its title and controls', () => {
    const idle = initialFocusTimerState;
    expect(focusTimerView(idle)).toMatchObject({ title: '專注計時', primary: 'start', secondary: ['leave'] });
    const focus = run(idle, 'start');
    expect(focusTimerView(focus)).toMatchObject({ title: '專注中', primary: 'pause', secondary: ['skip', 'requestEnd'] });
    expect(focusTimerView(run(focus, 'pause'))).toMatchObject({ title: '計時已暫停', primary: 'resume' });
    const shortBreak = run(focus, 'skip');
    expect(focusTimerView(shortBreak)).toMatchObject({ title: '短休息', clock: '05:00', primary: 'startBreak', secondary: ['skipBreak'] });
    expect(focusTimerView(run(shortBreak, 'resume')).title).toBe('休息中');
    expect(focusTimerView(run(shortBreak, 'resume', 'pause')).title).toBe('短休息已暫停');
    // A skipped focus round goes to a short break but is not counted as completed.
    expect(shortBreak.completedRounds).toBe(0);
    let s = idle;
    for (let i = 0; i < 4; i += 1) {
      s = run(s, 'start');
      while (s.phase === 'focus') s = run(s, 'tick');
      if (i < 3) s = run(s, 'skip');
    }
    expect(s.completedRounds).toBe(4);
    expect(focusTimerView(s)).toMatchObject({ title: '長休息', clock: '15:00', secondary: ['requestEnd'] });
    expect(focusTimerView(run(s, 'resume')).title).toBe('長休息中');
    expect(focusTimerView(run(s, 'resume', 'pause')).title).toBe('長休息已暫停');
  });

  it('stops the countdown while confirming the end, and resumes on cancel', () => {
    const focus = run(initialFocusTimerState, 'start');
    const confirming = run(focus, 'requestEnd');
    expect(confirming).toMatchObject({ confirmingEnd: true, running: false });
    expect(run(confirming, 'tick').secondsLeft).toBe(focus.secondsLeft);
    expect(run(confirming, 'cancelEnd')).toMatchObject({ confirmingEnd: false, running: true });
    expect(run(confirming, 'confirmEnd').phase).toBe('ended');
  });
});

describe('PomodoroSessionScreen', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockParams = {};
    mockNavigation.goBack.mockClear();
  });
  afterEach(() => jest.useRealTimers());

  it('starts, counts down, pauses and ends without claiming a saved record', () => {
    mockParams = { courseName: '資料庫系統' };
    const screen = render(<PomodoroSessionScreen />);
    expect(screen.getByText('專注計時')).toBeTruthy();
    expect(screen.getByTestId('focus-timer-clock').props.children).toBe('25:00');
    expect(screen.getAllByText('資料庫系統').length).toBeGreaterThan(0);

    fireEvent.press(screen.getByTestId('focus-timer-start'));
    act(() => {
      jest.advanceTimersByTime(3000);
    });
    expect(screen.getAllByText('專注中').length).toBeGreaterThan(0);
    expect(screen.getByTestId('focus-timer-clock').props.children).toBe('24:57');

    fireEvent.press(screen.getByTestId('focus-timer-pause'));
    expect(screen.getByText('計時已暫停')).toBeTruthy();

    fireEvent.press(screen.getByTestId('focus-timer-requestEnd'));
    expect(screen.getByTestId('focus-timer-confirm-end')).toBeTruthy();
    fireEvent.press(screen.getByTestId('focus-timer-confirm-end-action'));
    expect(screen.getAllByText('本次計時已結束').length).toBeGreaterThan(0);
    expect(screen.queryByText(/已儲存|已同步/)).toBeNull();
    expect(screen.queryByText(/AI/)).toBeNull();
  });

  it('does not show a sample course when none is passed', () => {
    const screen = render(<PomodoroSessionScreen />);
    expect(screen.queryByText('資料庫系統')).toBeNull();
    fireEvent.press(screen.getByTestId('focus-timer-leave'));
    expect(mockNavigation.goBack).toHaveBeenCalled();
  });
});
