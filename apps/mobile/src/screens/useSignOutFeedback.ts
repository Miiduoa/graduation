import { useCallback } from 'react';
import { Alert } from 'react-native';
import type { SignOutOutcome } from '../state/auth';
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

/** Shown instead of the success toast when local reminders or caches were left behind. */
export const SIGN_OUT_CLEANUP_TITLE = '已登出，但有本機資料未清除';
export const SIGN_OUT_CLEANUP_BODY =
  '部分通知或快取沒有清掉。請到這台手機的通知設定檢查，以免收到舊帳號的提醒。';

/**
 * Confirms a school sign-out that has actually completed, with exactly one message:
 * a success haptic and a short toast that survives the switch back to the guest
 * landing, or — when local cleanup was incomplete — one alert that says so (warning
 * haptic, no success toast). Call it only with what `signOutWithWarning()` resolved
 * when it was not `false`; failures and cancellations explain themselves.
 */
export function useSignOutFeedback(): (outcome?: SignOutOutcome | true) => void {
  const haptics = useHaptics();
  const toast = useOptionalToast();
  return useCallback(
    (outcome) => {
      if (typeof outcome === 'object' && outcome.cleanupIncomplete) {
        haptics.warning();
        Alert.alert(SIGN_OUT_CLEANUP_TITLE, SIGN_OUT_CLEANUP_BODY, [{ text: '好' }]);
        return;
      }
      haptics.success();
      toast?.success('已登出學校帳號');
    },
    [haptics, toast],
  );
}
