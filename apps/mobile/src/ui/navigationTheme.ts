import { useMemo } from 'react';
import { BottomTabNavigationOptions } from '@react-navigation/bottom-tabs';
import { NativeStackNavigationOptions } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StyleSheet } from 'react-native';

import { useReducedMotion } from '../hooks/useReducedMotion';
import { motionDuration } from './motion/tokens';
import { theme } from './theme';
import { useThemeVersion } from './useThemeStyleSheet';

// ── 所有與 tab bar 底部留白相關的計算 100% inline ──────────────
// 之前從 theme.ts 命名匯入 tabBarExtraScrollPadding 在 runtime 因 circular-import 取得 undefined，
// 整個函式 + 常數都搬進這個檔案，徹底斷開外部相依。

/** 貼底導覽列所需的 ScrollView 底部留白基準（單位 dp）。 */
export const TAB_BAR_SCROLL_BOTTOM_PADDING = 96;

/** 與舊 API 對齊：等同於 TAB_BAR_SCROLL_BOTTOM_PADDING */
export const TAB_BAR_CONTENT_BOTTOM_PADDING = TAB_BAR_SCROLL_BOTTOM_PADDING;

/** Inline：根據 device safe-area bottom 推算需要再多加多少 padding */
function calcExtraScrollPadding(insetsBottom: number): number {
  return Math.max(0, insetsBottom - 8);
}

/**
 * 主畫面 Tab 與共用 Screen 取得「捲動底部安全留白」的 hook。
 */
export function useTabBarContentBottomPadding(): number {
  const bottom = useSafeAreaInsets().bottom;
  return TAB_BAR_SCROLL_BOTTOM_PADDING + calcExtraScrollPadding(bottom);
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

export function createTabScreenOptions(_routeName: string): BottomTabNavigationOptions {
  return {
    headerShown: false,
    tabBarStyle: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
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
