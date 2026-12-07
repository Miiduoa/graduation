import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import {
  BottomTabBarHeightCallbackContext,
  type BottomTabBarProps,
} from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAnimatedValue } from '../hooks/useAnimatedValue';
import { usePermissions } from '../hooks/usePermissions';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { useUnreadMessagingCount } from '../hooks/useUnreadMessagingCount';
import { AppActionIcon } from '../ui/AppActionIcon';
import type { GeneratedButtonIconId } from '../ui/generatedButtonIcons';
import { useHaptics } from '../ui/haptics';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { motionDuration, motionEasing, motionSpring } from '../ui/motion/tokens';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import {
  CHROME_MAX_FONT_SCALE,
  TAB_CONTENT_GAP,
  TAB_CONTENT_PADDING_BOTTOM,
  TAB_CONTENT_PADDING_TOP,
  TAB_ICON_SIZE,
  TAB_ITEM_MIN_HEIGHT,
  TAB_LABEL_LINE_HEIGHT,
  campusTabBarBottomPadding,
} from './campusTabBarMetrics';
import { tabsWithMessages } from './tabsWithMessages';

/**
 * Height of the bar for a font scale and bottom inset, for UI that floats above it.
 * Defined in ./campusTabBarMetrics (no hook imports), re-exported here as the bar's API.
 */
export { campusTabBarHeight } from './campusTabBarMetrics';

export type CampusTabItem = { key: string; label: string; icon: GeneratedButtonIconId };

const INDICATOR_WIDTH = 24;

type TabLayout = { x: number; width: number };

/**
 * App bottom navigation (今天｜探索｜課務｜交流｜我的).
 *
 * - The bar sits in normal layout flow under the tab scenes, so a taller bar (large
 *   text, home indicator) shortens the scene instead of covering its last rows.
 * - One indicator springs to the selected tab (snappy spring, native driver); with
 *   reduced motion it moves at once. Tabs themselves never slide.
 * - The selected tab shows a filled icon, the accent colour and the indicator; the
 *   label keeps one weight so the row never shifts.
 * - A selection haptic plays only when the selected tab actually changes.
 *
 * `CampusTabBarView` is shared by the school shell and the public shell (same names,
 * icons and order): `shellTabOf` maps a navigator route key to the school-shell tab key
 * (the public shell's route keys differ, see app/publicShell). The unread badge only
 * shows on 交流 and its count comes from the caller; the public shell reads no school messages.
 */
export function CampusTabBar(props: BottomTabBarProps) {
  const permissions = usePermissions();
  // 交流 Tab 的未讀徽章：即時訂閱自己的私訊未讀數
  const unreadMessages = useUnreadMessagingCount();
  const tabs = useMemo(() => tabsWithMessages(permissions.tabs), [permissions.tabs]);
  return <CampusTabBarView {...props} tabs={tabs} unreadMessages={unreadMessages} />;
}

export function CampusTabBarView({
  state,
  descriptors,
  navigation,
  tabs,
  unreadMessages = 0,
  shellTabOf = (name) => name,
  testIDPrefix = 'tab-',
}: BottomTabBarProps & {
  tabs: readonly CampusTabItem[];
  unreadMessages?: number;
  shellTabOf?: (routeName: string) => string | null;
  testIDPrefix?: string;
}) {
  useThemeVersion();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const haptics = useHaptics();
  const reportHeight = useContext(BottomTabBarHeightCallbackContext);

  const visibleRoutes = state.routes.filter((route) => {
    const key = shellTabOf(route.name);
    return !!key && tabs.some((tab) => tab.key === key);
  });
  const focusedKey = state.routes[state.index]?.key;

  const [layouts, setLayouts] = useState<Record<string, TabLayout>>({});
  const measure = useCallback((key: string, event: LayoutChangeEvent) => {
    const { x, width } = event.nativeEvent.layout;
    setLayouts((previous) =>
      previous[key]?.x === x && previous[key]?.width === width
        ? previous
        : { ...previous, [key]: { x, width } },
    );
  }, []);

  const focusedLayout = focusedKey ? layouts[focusedKey] : undefined;
  const indicatorTarget = focusedLayout
    ? focusedLayout.x + (focusedLayout.width - INDICATOR_WIDTH) / 2
    : null;
  const indicatorX = useAnimatedValue(0);
  const indicatorMotion = useRef<Animated.CompositeAnimation | null>(null);
  const placedFor = useRef<string | null>(null);

  useEffect(() => {
    if (indicatorTarget === null || !focusedKey) return;
    indicatorMotion.current?.stop();
    // First placement, a re-layout of the same tab (rotation, split view) and
    // reduced motion all jump directly; only a change of tab is animated.
    const tabChanged = placedFor.current !== null && placedFor.current !== focusedKey;
    placedFor.current = focusedKey;
    if (!tabChanged || reducedMotion) {
      indicatorX.setValue(indicatorTarget);
      return;
    }
    indicatorMotion.current = Animated.spring(indicatorX, {
      toValue: indicatorTarget,
      ...motionSpring.snappy,
      useNativeDriver: true,
      isInteraction: false,
    });
    indicatorMotion.current.start();
  }, [focusedKey, indicatorTarget, indicatorX, reducedMotion]);

  useEffect(() => () => indicatorMotion.current?.stop(), []);

  const renderTab = (route: (typeof visibleRoutes)[number]) => {
    const { options } = descriptors[route.key];
    const focused = route.key === focusedKey;
    const shellKey = shellTabOf(route.name) ?? route.name;
    const config = tabs.find((tab) => tab.key === shellKey);
    const label = config?.label ?? route.name;
    const isMessages = shellKey === '訊息';
    const showUnreadBadge = isMessages && unreadMessages > 0;
    const color = focused ? theme.colors.accent : theme.colors.textSecondary;

    return (
      <ActionPressable
        key={route.key}
        testID={`${testIDPrefix}${shellKey}`}
        accessibilityRole="tab"
        accessibilityState={focused ? { selected: true } : {}}
        accessibilityLabel={
          options.tabBarAccessibilityLabel ??
          `${label}${showUnreadBadge ? `，${unreadMessages} 則未讀訊息` : ''}`
        }
        // Switching tabs happens 100+ times a day: no press movement, like the
        // platform tab bars. The switch itself and the selection haptic are the feedback.
        pressScale={1}
        onLayout={(event) => measure(route.key, event)}
        onPress={() => {
          const event = navigation.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
          });
          if (!focused && !event.defaultPrevented) {
            haptics.selection();
            navigation.navigate(route.name);
          }
        }}
        onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
        style={styles.item}
      >
        <View style={styles.content}>
          <View>
            <AppActionIcon
              name={config?.icon ?? 'ic_tab_today'}
              size={TAB_ICON_SIZE}
              fallback="ionicon"
              active={focused}
              color={color}
            />
            {isMessages ? (
              <UnreadBadge count={unreadMessages} reducedMotion={reducedMotion} />
            ) : null}
          </View>
          <Text maxFontSizeMultiplier={CHROME_MAX_FONT_SCALE} style={[styles.label, { color }]}>
            {label}
          </Text>
        </View>
      </ActionPressable>
    );
  };

  return (
    <View
      accessibilityRole="tablist"
      onLayout={(event) => reportHeight?.(event.nativeEvent.layout.height)}
      style={[
        styles.bar,
        {
          paddingBottom: campusTabBarBottomPadding(insets.bottom),
          paddingLeft: Math.max(insets.left, 6),
          paddingRight: Math.max(insets.right, 6),
          backgroundColor: theme.colors.surface,
          borderTopColor: theme.colors.border,
        },
      ]}
    >
      {indicatorTarget !== null ? (
        <Animated.View
          testID="tab-indicator"
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
          style={[
            styles.indicator,
            { backgroundColor: theme.colors.accent, transform: [{ translateX: indicatorX }] },
          ]}
        />
      ) : null}
      {visibleRoutes.map(renderTab)}
    </View>
  );
}

/** Unread count. Pops slightly when the count goes up (not with reduced motion). */
function UnreadBadge({ count, reducedMotion }: { count: number; reducedMotion: boolean }) {
  const scale = useAnimatedValue(1);
  const previous = useRef(count);

  useEffect(() => {
    const increased = count > previous.current;
    previous.current = count;
    if (!increased || reducedMotion) {
      scale.setValue(1);
      return;
    }
    const pop = Animated.sequence([
      Animated.timing(scale, {
        toValue: 1.2,
        duration: motionDuration.instant,
        easing: motionEasing.standard,
        useNativeDriver: true,
        isInteraction: false,
      }),
      Animated.spring(scale, {
        toValue: 1,
        ...motionSpring.snappy,
        useNativeDriver: true,
        isInteraction: false,
      }),
    ]);
    pop.start();
    return () => {
      pop.stop();
      scale.setValue(1);
    };
  }, [count, reducedMotion, scale]);

  if (count <= 0) return null;
  const text = count > 99 ? '99+' : String(count);
  return (
    <Animated.View
      testID="tab-unread-badge"
      accessibilityLabel={`未讀訊息 ${count} 則`}
      style={[
        styles.badge,
        {
          backgroundColor: theme.colors.danger,
          borderColor: theme.colors.surface,
          transform: [{ scale }],
        },
      ]}
    >
      <Text
        maxFontSizeMultiplier={CHROME_MAX_FONT_SCALE}
        style={[styles.badgeText, { color: theme.colors.onDanger }]}
      >
        {text}
      </Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  item: { flex: 1, minHeight: TAB_ITEM_MIN_HEIGHT },
  content: {
    alignItems: 'center',
    gap: TAB_CONTENT_GAP,
    paddingTop: TAB_CONTENT_PADDING_TOP,
    paddingBottom: TAB_CONTENT_PADDING_BOTTOM,
    paddingHorizontal: 2,
  },
  indicator: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: INDICATOR_WIDTH,
    height: 2,
    borderBottomLeftRadius: 2,
    borderBottomRightRadius: 2,
  },
  label: {
    fontSize: 11,
    lineHeight: TAB_LABEL_LINE_HEIGHT,
    fontWeight: '500',
    letterSpacing: 0,
    textAlign: 'center',
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -10,
    minWidth: 16,
    // Grows with the 1.3× text cap instead of clipping the count.
    minHeight: 16,
    paddingHorizontal: 4,
    borderRadius: 9999,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
  },
  badgeText: { fontSize: 9, lineHeight: 12, fontWeight: '700' },
});
