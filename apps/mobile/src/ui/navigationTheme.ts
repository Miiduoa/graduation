import { createContext, useContext, useMemo, type Context } from 'react';
import type { BottomTabNavigationOptions } from '@react-navigation/bottom-tabs';
import { NativeStackNavigationOptions } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StyleSheet } from 'react-native';

import { useReducedMotion } from '../hooks/useReducedMotion';
import { motionDuration } from './motion/tokens';
import { theme } from './theme';
import { useThemeVersion } from './useThemeStyleSheet';

// ── Scroll end spacing ────────────────────────────────────────────────
// The tab bar (CampusTabBar) is laid out *below* the tab scenes, not floating over
// them, and it already pads itself for the home indicator. Screens therefore no
// longer reserve ~96dp for it: content ends with one modest gap.
//
// These values live here, not in theme.ts: importing them from theme.ts once
// resolved to `undefined` at runtime through a circular import.

/**
 * Gap after the last row of a scrolling screen, in dp. Same value as
 * `theme.space.xl`; a literal so the module has no load-time dependency on theme.
 */
export const SCROLL_END_SPACING = 32;

/**
 * @deprecated Static fallback for code that cannot call a hook. Equals
 * {@link SCROLL_END_SPACING}; it no longer reserves room for a floating tab bar.
 * Prefer {@link useTabBarContentBottomPadding}, which also handles screens that are
 * shown outside the tabs.
 */
export const TAB_BAR_SCROLL_BOTTOM_PADDING = SCROLL_END_SPACING;

/** @deprecated Same as {@link TAB_BAR_SCROLL_BOTTOM_PADDING}. */
export const TAB_BAR_CONTENT_BOTTOM_PADDING = SCROLL_END_SPACING;

/**
 * True when the caller renders inside the bottom-tab navigator (also inside a stack
 * nested in a tab), where CampusTabBar sits below the scene. False for the guest
 * and sign-in stacks, and anything else rendered outside the tabs.
 */
export function useIsInsideTabBar(): boolean {
  return useContext(tabBarHeightContext()) !== undefined;
}

// Stand-in when the tab navigator is not available; its value is always "outside".
const OutsideTabsContext = createContext<number | undefined>(undefined);
let cachedTabBarHeightContext: Context<number | undefined> | undefined;

/**
 * The bottom-tab navigator's height context, loaded on first use rather than at import:
 * importing `@react-navigation/bottom-tabs` pulls in native-only views, and this module is
 * imported by nearly every screen (including tests that render on react-native-web).
 * The same module instance the navigator uses is returned, so the value is the real one.
 */
function tabBarHeightContext(): Context<number | undefined> {
  if (!cachedTabBarHeightContext) {
    try {
      const tabs =
        require('@react-navigation/bottom-tabs') as typeof import('@react-navigation/bottom-tabs');
      cachedTabBarHeightContext = tabs.BottomTabBarHeightContext ?? OutsideTabsContext;
    } catch {
      cachedTabBarHeightContext = OutsideTabsContext;
    }
  }
  return cachedTabBarHeightContext;
}

/**
 * Pure form of {@link useTabBarContentBottomPadding}, for tests and non-hook callers.
 * Inside the tabs the bar already covers the home indicator, so only the end gap is
 * needed; outside the tabs the content must also clear the safe-area inset.
 */
export function scrollContentBottomPadding({
  insideTabBar,
  bottomInset,
}: {
  insideTabBar: boolean;
  bottomInset: number;
}): number {
  return insideTabBar ? SCROLL_END_SPACING : Math.max(0, bottomInset) + SCROLL_END_SPACING;
}

/**
 * Bottom padding for a screen's scroll content (`contentContainerStyle.paddingBottom`).
 *
 * - Inside the tabs: {@link SCROLL_END_SPACING} (32dp).
 * - Outside the tabs: the safe-area bottom inset + {@link SCROLL_END_SPACING}.
 *
 * The name is historical (it used to add the floating tab bar's height); it is kept so
 * the many screens and test mocks that call it keep working.
 */
export function useTabBarContentBottomPadding(): number {
  const bottomInset = useSafeAreaInsets().bottom;
  const insideTabBar = useIsInsideTabBar();
  return scrollContentBottomPadding({ insideTabBar, bottomInset });
}

export type StackScreenOptionsInput = {
  /** Replace the platform push with a short cross-fade. */
  reducedMotion?: boolean;
};

/**
 * Shared native-stack options. Pushes use the platform transition (`default`: the
 * iOS push with its edge-swipe back, Android's system transition, which also
 * supports predictive back). Reduced motion swaps it for a fade. Tabs never slide.
 * The zero-argument call stays valid for existing callers and test mocks.
 */
export function createStackScreenOptions({
  reducedMotion = false,
}: StackScreenOptionsInput = {}): NativeStackNavigationOptions {
  return {
    headerStyle: {
      backgroundColor: theme.mode === 'dark' ? theme.colors.surface : theme.colors.bg,
    },
    headerTitleStyle: {
      color: theme.colors.text,
      fontSize: 17,
      fontWeight: '600',
    },
    headerTintColor: theme.colors.accent,
    headerShadowVisible: false,
    headerBackVisible: true,
    headerBackButtonDisplayMode: 'minimal',
    contentStyle: { backgroundColor: theme.colors.bg },
    animation: reducedMotion ? 'fade' : 'default',
    // iOS only; ignored by `default`. Keeps the reduced-motion fade brief.
    ...(reducedMotion ? { animationDuration: motionDuration.normal } : null),
    gestureEnabled: true,
  };
}

/** Stack options that follow the theme and the reduced-motion preference. */
export function useStackScreenOptions(): NativeStackNavigationOptions {
  const version = useThemeVersion();
  const reducedMotion = useReducedMotion();
  return useMemo(
    () => createStackScreenOptions({ reducedMotion }),
    // `version` re-reads the theme proxy after a theme change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reducedMotion, version],
  );
}

/**
 * Default bottom-tab options. The app renders its own CampusTabBar in normal layout
 * below the scenes; this style (used only by the default React Navigation bar) is kept
 * in the same flow, never floating, so scenes need no extra bottom padding.
 */
export function createTabScreenOptions(_routeName: string): BottomTabNavigationOptions {
  return {
    headerShown: false,
    tabBarStyle: {
      backgroundColor: theme.colors.surface,
      borderTopColor: theme.colors.border,
      borderTopWidth: StyleSheet.hairlineWidth,
      minHeight: 56,
    },
    tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
    tabBarActiveTintColor: theme.colors.accent,
    tabBarInactiveTintColor: theme.colors.textSecondary,
    tabBarItemStyle: { minHeight: 44 },
    sceneStyle: { backgroundColor: theme.colors.bg },
  };
}
