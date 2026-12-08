import { useEffect, useMemo } from 'react';
import { Platform } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useOptionalAccessibility } from '../state/accessibility';

/**
 * Semantic haptics (docs/design/interface-v2-2026-12.md「觸覺回饋」).
 *
 * | kind        | iOS                          | Android (API < n: fallback)    | when                                  |
 * | ----------- | ---------------------------- | ------------------------------ | ------------------------------------- |
 * | selection   | selectionAsync               | Segment_Tick (<34: Clock_Tick) | tab change, segmented control, chips  |
 * | commit      | impactAsync(Light)           | Context_Click                  | sending a question, primary submit    |
 * | success     | notificationAsync(Success)   | Confirm (<30: Context_Click)   | ONLY after a verified server receipt  |
 * | warning     | notificationAsync(Warning)   | Reject (<30: Long_Press)       | uncertain or failed result            |
 * | destructive | impactAsync(Medium)          | Long_Press                     | the user commits a destructive action |
 *
 * Rules: one haptic per user action, never on scroll, streaming or entrance
 * animations, never the only feedback, and nothing fires automatically — shared
 * components only call `selection` for a selection the user changed. Calls are
 * fire-and-forget: they never throw, never delay the action, do nothing on web,
 * and respect the stored accessibility setting `hapticFeedback`.
 */
export type HapticKind = 'selection' | 'commit' | 'success' | 'warning' | 'destructive';

type HapticsModule = {
  selectionAsync?: () => Promise<void>;
  impactAsync?: (style?: unknown) => Promise<void>;
  notificationAsync?: (type?: unknown) => Promise<void>;
  performAndroidHapticsAsync?: (type: unknown) => Promise<void>;
  ImpactFeedbackStyle?: Record<string, unknown>;
  NotificationFeedbackType?: Record<string, unknown>;
  AndroidHaptics?: Record<string, unknown>;
};

// Tests sometimes mock only part of expo-haptics; read every member defensively.
const haptics = Haptics as unknown as HapticsModule;

type AndroidHapticChoice = [member: string, value: string, minApi: number];

/**
 * Android `HapticFeedbackConstants`, newest first. expo-haptics rejects a constant
 * the device's API level lacks (SEGMENT_TICK needs 34, CONFIRM/REJECT need 30), and
 * that rejection is not returned to the caller, so pick one the device has. The
 * last entry of each list exists on every supported API level (minSdk 24).
 */
const ANDROID_TYPES: Record<HapticKind, readonly AndroidHapticChoice[]> = {
  selection: [
    ['Segment_Tick', 'segment-tick', 34],
    ['Clock_Tick', 'clock-tick', 21],
  ],
  commit: [['Context_Click', 'context-click', 23]],
  success: [
    ['Confirm', 'confirm', 30],
    ['Context_Click', 'context-click', 23],
  ],
  warning: [
    ['Reject', 'reject', 30],
    ['Long_Press', 'long-press', 1],
  ],
  destructive: [['Long_Press', 'long-press', 1]],
};

function androidApiLevel(): number {
  const version = Platform.Version;
  return typeof version === 'number' ? version : Number.parseInt(String(version), 10) || 0;
}

function androidChoice(kind: HapticKind): AndroidHapticChoice {
  const choices = ANDROID_TYPES[kind];
  const api = androidApiLevel();
  return choices.find(([, , minApi]) => api >= minApi) ?? choices[choices.length - 1];
}

let enabledSetting = true;

/** Mirrors the accessibility setting for callers outside React (kept in sync by `HapticsPreferenceSync`). */
export function setHapticsEnabled(enabled: boolean): void {
  enabledSetting = enabled;
}

export function isHapticsEnabled(): boolean {
  return enabledSetting;
}

function settle(result: unknown): void {
  if (result && typeof (result as Promise<void>).catch === 'function') {
    (result as Promise<void>).catch(() => undefined);
  }
}

function call<A extends unknown[]>(
  fn: ((...args: A) => Promise<void>) | undefined,
  ...args: A
): boolean {
  if (typeof fn !== 'function') return false;
  try {
    settle(fn(...args));
  } catch {
    // Haptics are a supplement; a missing engine must never break the action.
  }
  return true;
}

function enumValue(
  source: Record<string, unknown> | undefined,
  member: string,
  fallback: string,
): unknown {
  return source?.[member] ?? fallback;
}

function playIOSStyle(kind: HapticKind): void {
  switch (kind) {
    case 'selection':
      call(haptics.selectionAsync);
      return;
    case 'commit':
      call(haptics.impactAsync, enumValue(haptics.ImpactFeedbackStyle, 'Light', 'light'));
      return;
    case 'destructive':
      call(haptics.impactAsync, enumValue(haptics.ImpactFeedbackStyle, 'Medium', 'medium'));
      return;
    case 'success':
      call(
        haptics.notificationAsync,
        enumValue(haptics.NotificationFeedbackType, 'Success', 'success'),
      );
      return;
    case 'warning':
      call(
        haptics.notificationAsync,
        enumValue(haptics.NotificationFeedbackType, 'Warning', 'warning'),
      );
      return;
  }
}

/** Plays `kind` now. `enabled: false` (or the stored setting) turns it into a no-op. */
export function triggerHaptic(kind: HapticKind, options: { enabled?: boolean } = {}): void {
  if (options.enabled === false || !enabledSetting) return;
  if (Platform.OS === 'web') return;
  if (Platform.OS === 'android') {
    const [member, value] = androidChoice(kind);
    if (call(haptics.performAndroidHapticsAsync, enumValue(haptics.AndroidHaptics, member, value)))
      return;
  }
  playIOSStyle(kind);
}

export type HapticsApi = Readonly<Record<HapticKind, () => void>> & { enabled: boolean };

function createApi(enabled: boolean): HapticsApi {
  const play = (kind: HapticKind) => () => triggerHaptic(kind, { enabled });
  return {
    enabled,
    selection: play('selection'),
    commit: play('commit'),
    success: play('success'),
    warning: play('warning'),
    destructive: play('destructive'),
  };
}

/** Module-level API for non-React callers; respects the synced setting. */
export const hapticFeedback: HapticsApi = createApi(true);

/** Haptics bound to the user's accessibility setting. */
export function useHaptics(): HapticsApi {
  const accessibility = useOptionalAccessibility();
  const enabled = accessibility?.settings.hapticFeedback !== false;
  return useMemo(() => createApi(enabled), [enabled]);
}

/** Keeps the module-level setting in step with the stored accessibility preference. */
export function HapticsPreferenceSync(): null {
  const accessibility = useOptionalAccessibility();
  const enabled = accessibility?.settings.hapticFeedback !== false;
  useEffect(() => {
    setHapticsEnabled(enabled);
  }, [enabled]);
  return null;
}
