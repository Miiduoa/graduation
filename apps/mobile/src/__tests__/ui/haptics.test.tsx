import React from 'react';
import { render, renderHook } from '@testing-library/react-native';
import { Platform } from 'react-native';
import {
  HapticsPreferenceSync,
  hapticFeedback,
  isHapticsEnabled,
  setHapticsEnabled,
  triggerHaptic,
  useHaptics,
} from '../../ui/haptics';

// `__esModule` keeps the namespace import pointing at the mock object, so tests can
// remove members to imitate the partial mocks other suites use.
jest.mock('expo-haptics', () => ({ __esModule: true }));
const mockHaptics = jest.requireMock('expo-haptics') as Record<string, unknown>;
function resetHaptics() {
  for (const key of Object.keys(mockHaptics)) if (key !== '__esModule') delete mockHaptics[key];
  Object.assign(mockHaptics, {
    selectionAsync: jest.fn(() => Promise.resolve()),
    impactAsync: jest.fn(() => Promise.resolve()),
    notificationAsync: jest.fn(() => Promise.resolve()),
    performAndroidHapticsAsync: jest.fn(() => Promise.resolve()),
    ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
    NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
    AndroidHaptics: {
      Segment_Tick: 'segment-tick',
      Clock_Tick: 'clock-tick',
      Context_Click: 'context-click',
      Confirm: 'confirm',
      Reject: 'reject',
      Long_Press: 'long-press',
    },
  });
}
let mockAccessibility: { settings: { hapticFeedback: boolean } } | null = null;
jest.mock('../../state/accessibility', () => ({
  useOptionalAccessibility: () => mockAccessibility,
}));

const originalOS = Platform.OS;
const originalVersion = Platform.Version;
function setOS(
  os: typeof Platform.OS,
  version: number | string = os === 'android' ? 35 : originalVersion,
) {
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
  Object.defineProperty(Platform, 'Version', { configurable: true, get: () => version });
}

beforeEach(() => {
  resetHaptics();
  mockAccessibility = null;
  setHapticsEnabled(true);
  setOS('ios');
});
afterAll(() => {
  setOS(originalOS, originalVersion);
  setHapticsEnabled(true);
});

const fn = (name: string) => mockHaptics[name] as jest.Mock;

test('iOS maps each meaning to one system haptic', () => {
  triggerHaptic('selection');
  expect(fn('selectionAsync')).toHaveBeenCalledTimes(1);
  triggerHaptic('commit');
  expect(fn('impactAsync')).toHaveBeenLastCalledWith('light');
  triggerHaptic('destructive');
  expect(fn('impactAsync')).toHaveBeenLastCalledWith('medium');
  triggerHaptic('success');
  expect(fn('notificationAsync')).toHaveBeenLastCalledWith('success');
  triggerHaptic('warning');
  expect(fn('notificationAsync')).toHaveBeenLastCalledWith('warning');
  expect(fn('performAndroidHapticsAsync')).not.toHaveBeenCalled();
});

test('Android uses the platform haptic constants', () => {
  setOS('android');
  const kinds = ['selection', 'commit', 'success', 'warning', 'destructive'] as const;
  kinds.forEach((kind) => triggerHaptic(kind));
  expect(fn('performAndroidHapticsAsync').mock.calls.map(([type]) => type)).toEqual([
    'segment-tick',
    'context-click',
    'confirm',
    'reject',
    'long-press',
  ]);
  expect(fn('selectionAsync')).not.toHaveBeenCalled();
  expect(fn('notificationAsync')).not.toHaveBeenCalled();
});

test('older Android API levels get a constant the device has instead of a silent rejection', () => {
  // SEGMENT_TICK needs API 34 and CONFIRM/REJECT need API 30; expo-haptics rejects
  // them on older devices without returning the rejection, so nothing would play.
  setOS('android', 29);
  const kinds = ['selection', 'commit', 'success', 'warning', 'destructive'] as const;
  kinds.forEach((kind) => triggerHaptic(kind));
  expect(fn('performAndroidHapticsAsync').mock.calls.map(([type]) => type)).toEqual([
    'clock-tick',
    'context-click',
    'context-click',
    'long-press',
    'long-press',
  ]);

  fn('performAndroidHapticsAsync').mockClear();
  setOS('android', 33);
  triggerHaptic('selection');
  triggerHaptic('success');
  expect(fn('performAndroidHapticsAsync').mock.calls.map(([type]) => type)).toEqual([
    'clock-tick',
    'confirm',
  ]);
});

test('older Android builds without performAndroidHapticsAsync fall back to the shared calls', () => {
  setOS('android');
  delete mockHaptics.performAndroidHapticsAsync;
  triggerHaptic('selection');
  expect(fn('selectionAsync')).toHaveBeenCalledTimes(1);
});

test('does nothing on web or when the person turned haptics off', () => {
  setOS('web');
  triggerHaptic('selection');
  triggerHaptic('success');
  setOS('ios');
  triggerHaptic('commit', { enabled: false });
  setHapticsEnabled(false);
  hapticFeedback.selection();
  expect(isHapticsEnabled()).toBe(false);
  expect(fn('selectionAsync')).not.toHaveBeenCalled();
  expect(fn('impactAsync')).not.toHaveBeenCalled();
  expect(fn('notificationAsync')).not.toHaveBeenCalled();
});

test('never throws: partial mocks, rejections and synchronous errors are absorbed', async () => {
  // A partial mock (only impactAsync + ImpactFeedbackStyle), as some screen tests use.
  for (const key of [
    'selectionAsync',
    'notificationAsync',
    'NotificationFeedbackType',
    'AndroidHaptics',
  ]) {
    delete mockHaptics[key];
  }
  expect(() => triggerHaptic('selection')).not.toThrow();
  expect(() => triggerHaptic('success')).not.toThrow();

  resetHaptics();
  fn('selectionAsync').mockImplementation(() => Promise.reject(new Error('engine unavailable')));
  fn('impactAsync').mockImplementation(() => {
    throw new Error('engine unavailable');
  });
  expect(() => triggerHaptic('selection')).not.toThrow();
  expect(() => triggerHaptic('commit')).not.toThrow();
  // Let the swallowed rejection settle; an unhandled rejection would fail the suite.
  await Promise.resolve();
});

test('useHaptics follows the accessibility setting', () => {
  mockAccessibility = { settings: { hapticFeedback: false } };
  const hook = renderHook(() => useHaptics());
  expect(hook.result.current.enabled).toBe(false);
  hook.result.current.selection();
  expect(fn('selectionAsync')).not.toHaveBeenCalled();

  mockAccessibility = { settings: { hapticFeedback: true } };
  hook.rerender({});
  expect(hook.result.current.enabled).toBe(true);
  hook.result.current.selection();
  expect(fn('selectionAsync')).toHaveBeenCalledTimes(1);
});

test('HapticsPreferenceSync mirrors the stored setting for non-React callers', () => {
  mockAccessibility = { settings: { hapticFeedback: false } };
  const view = render(<HapticsPreferenceSync />);
  expect(isHapticsEnabled()).toBe(false);
  mockAccessibility = { settings: { hapticFeedback: true } };
  view.rerender(<HapticsPreferenceSync />);
  expect(isHapticsEnabled()).toBe(true);
});
