import { useCallback } from 'react';
import { useHaptics } from '../ui/haptics';
import { useToast } from '../ui/Toast';

/** The toast host sits above the school-session swap; screens rendered without it skip the toast. */
function useOptionalToast() {
  try {
    return useToast();
  } catch {
    return null;
  }
}

/**
 * Confirms a school sign-out that has actually completed: a success haptic and a short
 * toast that survives the switch back to the guest landing. Call it only after
 * `signOutWithWarning()` resolved `true`; failures and cancellations explain themselves.
 */
export function useSignOutFeedback(): () => void {
  const haptics = useHaptics();
  const toast = useOptionalToast();
  return useCallback(() => {
    haptics.success();
    toast?.success('已登出 TronClass 帳號');
  }, [haptics, toast]);
}
