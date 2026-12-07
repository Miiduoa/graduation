import { Alert } from 'react-native';
import { renderHook } from '@testing-library/react-native';
import {
  SIGN_OUT_CLEANUP_BODY,
  SIGN_OUT_CLEANUP_TITLE,
  useSignOutFeedback,
} from '../screens/useSignOutFeedback';

const mockToast = { success: jest.fn() };
const mockHaptics = { success: jest.fn(), warning: jest.fn() };
jest.mock('../ui/Toast', () => ({ useToast: () => mockToast }));
jest.mock('../ui/haptics', () => ({ useHaptics: () => mockHaptics }));

beforeEach(() => jest.clearAllMocks());

test('a complete sign-out confirms once with a toast and the success haptic', () => {
  const alert = jest.spyOn(Alert, 'alert');
  const { result } = renderHook(() => useSignOutFeedback());
  result.current({ cleanupIncomplete: false });
  expect(mockToast.success).toHaveBeenCalledTimes(1);
  expect(mockToast.success).toHaveBeenCalledWith('已登出學校帳號');
  expect(mockHaptics.success).toHaveBeenCalledTimes(1);
  expect(alert).not.toHaveBeenCalled();
});

test('incomplete local cleanup replaces the success toast with one honest alert', () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const { result } = renderHook(() => useSignOutFeedback());
  result.current({ cleanupIncomplete: true });
  expect(alert).toHaveBeenCalledTimes(1);
  expect(alert.mock.calls[0][0]).toBe(SIGN_OUT_CLEANUP_TITLE);
  expect(alert.mock.calls[0][1]).toBe(SIGN_OUT_CLEANUP_BODY);
  // Never a second "success" message on top of the warning.
  expect(mockToast.success).not.toHaveBeenCalled();
  expect(mockHaptics.success).not.toHaveBeenCalled();
  expect(mockHaptics.warning).toHaveBeenCalledTimes(1);
});
