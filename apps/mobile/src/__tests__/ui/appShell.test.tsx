import React from 'react';
import { act, fireEvent, render, renderHook } from '@testing-library/react-native';
import { Animated, Modal, Text } from 'react-native';
import { AppErrorBoundary } from '../../app/AppErrorBoundary';
import { TokenExpiredModal } from '../../app/TokenExpiredModal';
import { createStackScreenOptions, useStackScreenOptions } from '../../ui/navigationTheme';
import { ActionPressable } from '../../ui/interactive/ActionPressable';
import { SegmentedControl } from '../../ui/interactive/SegmentedControl';
import { ToggleSwitch } from '../../ui/interactive/ToggleSwitch';
import { LoadingOverlay } from '../../ui/feedback/LoadingOverlay';
import { FilterChips } from '../../ui/components';

let mockReducedMotion = false;
jest.mock('../../hooks/useReducedMotion', () => ({
  useReducedMotion: () => mockReducedMotion,
}));

const mockHaptics = { enabled: true, selection: jest.fn(), commit: jest.fn() };
jest.mock('../../ui/haptics', () => ({
  useHaptics: () => mockHaptics,
}));

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

const mockAuth = {
  tokenExpired: true,
  signOut: jest.fn(() => Promise.resolve()),
  clearTokenError: jest.fn(),
};
jest.mock('../../state/auth', () => ({ useAuth: () => mockAuth }));

beforeEach(() => {
  mockReducedMotion = false;
  mockHaptics.selection.mockClear();
  mockHaptics.commit.mockClear();
  mockAuth.tokenExpired = true;
  mockAuth.signOut.mockClear();
  mockAuth.clearTokenError.mockClear();
});
afterEach(() => jest.restoreAllMocks());

describe('stack screen options', () => {
  test('use the platform push with edge-swipe back by default', () => {
    const options = createStackScreenOptions();
    expect(options).toMatchObject({
      animation: 'default',
      gestureEnabled: true,
      headerBackButtonDisplayMode: 'minimal',
    });
    expect(options.animationDuration).toBeUndefined();
    // No presentation override: modals stay where screens declare them.
    expect(options.presentation).toBeUndefined();
  });

  test('fade briefly with reduced motion', () => {
    expect(createStackScreenOptions({ reducedMotion: true })).toMatchObject({
      animation: 'fade',
      animationDuration: 200,
      gestureEnabled: true,
    });
    mockReducedMotion = true;
    const hook = renderHook(() => useStackScreenOptions());
    expect(hook.result.current.animation).toBe('fade');
  });
});

describe('AppErrorBoundary', () => {
  function Broken(): React.ReactElement {
    throw new Error('Cannot read properties of undefined (reading "map")');
  }

  test('explains the problem in plain words and keeps the raw error behind 技術細節', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const view = render(
      <AppErrorBoundary>
        <Broken />
      </AppErrorBoundary>,
    );
    expect(view.getByRole('header', { name: '畫面暫時無法顯示' })).toBeTruthy();
    // The body adds the next step instead of repeating the button label.
    expect(view.getByText('若重試後仍出現，請完全關閉 App 再重新開啟。')).toBeTruthy();
    expect(view.getAllByText(/重新嘗試/)).toHaveLength(1);
    expect(view.queryByText(/reading "map"/)).toBeNull();

    const details = view.getByRole('button', { name: '技術細節' });
    expect(details).toHaveAccessibilityState({ expanded: false });
    fireEvent.press(details);
    expect(details).toHaveAccessibilityState({ expanded: true });
    expect(view.getByTestId('app-error-details')).toHaveTextContent(
      'Error: Cannot read properties of undefined (reading "map")',
    );
    expect(consoleError).toHaveBeenCalled();
  });

  test('重新嘗試 renders the screen again', () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    let shouldThrow = true;
    function Flaky() {
      if (shouldThrow) throw new Error('暫時性錯誤');
      return <Text>課表</Text>;
    }
    const view = render(
      <AppErrorBoundary>
        <Flaky />
      </AppErrorBoundary>,
    );
    shouldThrow = false;
    fireEvent.press(view.getByRole('button', { name: '重新嘗試' }));
    expect(view.getByText('課表')).toBeTruthy();
  });
});

describe('TokenExpiredModal', () => {
  test('names what the primary action does and offers offline browsing', async () => {
    const view = render(<TokenExpiredModal />);
    expect(view.UNSAFE_getByType(Modal).props.animationType).toBe('fade');
    expect(view.getByRole('header', { name: '登入狀態已過期' })).toBeTruthy();

    fireEvent.press(view.getByRole('button', { name: '離線繼續' }));
    expect(mockAuth.clearTokenError).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.press(view.getByRole('button', { name: '登出並重新登入' }));
    });
    expect(mockAuth.signOut).toHaveBeenCalledTimes(1);
  });

  test('appears without animation with reduced motion and renders nothing when the session is fine', () => {
    mockReducedMotion = true;
    const view = render(<TokenExpiredModal />);
    expect(view.UNSAFE_getByType(Modal).props.animationType).toBe('none');
    mockAuth.tokenExpired = false;
    view.rerender(<TokenExpiredModal />);
    expect(view.UNSAFE_queryByType(Modal)).toBeNull();
  });
});

describe('shared controls', () => {
  test('ActionPressable scales with the token, can stay still, and plays its haptic before the action', () => {
    const timing = jest.spyOn(Animated, 'timing');
    const order: string[] = [];
    mockHaptics.commit.mockImplementation(() => order.push('haptic'));
    const view = render(
      <>
        <ActionPressable onPress={() => order.push('action')} haptic="commit" pressScale={0.985}>
          <Text>送出問題</Text>
        </ActionPressable>
        <ActionPressable onPress={() => undefined} pressScale={1}>
          <Text>整列</Text>
        </ActionPressable>
      </>,
    );
    const send = view.getByRole('button', { name: '送出問題' });
    fireEvent(send, 'pressIn', {});
    expect(timing).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        toValue: 0.985,
        duration: 100,
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    fireEvent.press(send);
    expect(order).toEqual(['haptic', 'action']);

    timing.mockClear();
    fireEvent(view.getByRole('button', { name: '整列' }), 'pressIn', {});
    expect(timing).not.toHaveBeenCalled();
  });

  test('SegmentedControl plays a selection haptic only when the choice changes', () => {
    const onChange = jest.fn();
    const view = render(
      <SegmentedControl
        options={[
          { id: 'week', label: '本週' },
          { id: 'month', label: '本月' },
        ]}
        selected="week"
        onChange={onChange}
      />,
    );
    fireEvent.press(view.getByText('本週'));
    expect(mockHaptics.selection).not.toHaveBeenCalled();
    fireEvent.press(view.getByText('本月'));
    expect(mockHaptics.selection).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith('month');
  });

  test('FilterChips tick only when a press changes the selection', () => {
    const options = [
      { id: 'all', label: '全部' },
      { id: 'class', label: '課程' },
    ];
    const single = render(
      <FilterChips options={options} selected={['all']} onChange={jest.fn()} />,
    );
    fireEvent.press(single.getByRole('button', { name: '全部' }));
    expect(mockHaptics.selection).not.toHaveBeenCalled();
    fireEvent.press(single.getByRole('button', { name: '課程' }));
    expect(mockHaptics.selection).toHaveBeenCalledTimes(1);
    single.unmount();

    // In multi-select, pressing a selected chip clears it: that is a change.
    const multi = render(
      <FilterChips multi options={options} selected={['all']} onChange={jest.fn()} />,
    );
    fireEvent.press(multi.getByRole('button', { name: '全部' }));
    expect(mockHaptics.selection).toHaveBeenCalledTimes(2);
  });

  test('ToggleSwitch without a handler stays silent', () => {
    const view = render(<ToggleSwitch value={false} accessibilityLabel="課前提醒" />);
    fireEvent.press(view.getByRole('switch', { name: '課前提醒' }));
    expect(mockHaptics.selection).not.toHaveBeenCalled();
  });

  test('ToggleSwitch springs on the native driver, buzzes once per change and keeps its name', () => {
    const spring = jest.spyOn(Animated, 'spring');
    const onChange = jest.fn();
    const view = render(
      <ToggleSwitch value={false} onChange={onChange} accessibilityLabel="課前提醒" />,
    );
    fireEvent.press(view.getByRole('switch', { name: '課前提醒' }));
    expect(onChange).toHaveBeenCalledWith(true);
    expect(mockHaptics.selection).toHaveBeenCalledTimes(1);

    view.rerender(<ToggleSwitch value onChange={onChange} accessibilityLabel="課前提醒" />);
    expect(spring).toHaveBeenCalledWith(
      expect.anything(),
      // Thumb travel on the snappy spring token.
      expect.objectContaining({
        stiffness: 632,
        damping: 50,
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    expect(view.getByRole('switch', { name: '課前提醒' })).toHaveAccessibilityState({
      checked: true,
    });
  });

  test('ToggleSwitch moves without a spring with reduced motion', () => {
    mockReducedMotion = true;
    const spring = jest.spyOn(Animated, 'spring');
    const view = render(<ToggleSwitch value={false} accessibilityLabel="課前提醒" />);
    view.rerender(<ToggleSwitch value accessibilityLabel="課前提醒" />);
    expect(spring).not.toHaveBeenCalled();
  });

  test('LoadingOverlay is one busy progress element, not an alert, and does not spin with reduced motion', () => {
    const loop = jest.spyOn(Animated, 'loop');
    const view = render(<LoadingOverlay visible message="正在送出…" />);
    const overlay = view.getByRole('progressbar', { name: '正在送出…' });
    expect(overlay).toHaveAccessibilityState({ busy: true });
    expect(view.queryByRole('alert')).toBeNull();
    expect(loop).toHaveBeenCalledTimes(1);

    loop.mockClear();
    mockReducedMotion = true;
    view.rerender(<LoadingOverlay visible message="正在送出…" />);
    expect(loop).not.toHaveBeenCalled();
  });
});
