import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import {
  BottomTabBarHeightCallbackContext,
  type BottomTabBarProps,
} from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CommonActions, StackActions } from '@react-navigation/native';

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
import { useTabLabel } from '../i18n';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { homeScreenForTab } from './tabHome';

export type CampusTabItem = { key: string; label: string; icon: GeneratedButtonIconId };

export { homeScreenForTab };

type TabRouteWithStack = BottomTabBarProps['state']['routes'][number];

/**
 * Bring a focused tab back to its home. The home in the stack is popped to; a stack
 * opened by a cross-tab jump without its home is reset to the home. Already on the
 * home, nothing happens here: the stack keeps its own tab-press behaviour.
 */
function returnToTabHome(
  navigation: BottomTabBarProps['navigation'],
  route: TabRouteWithStack,
): boolean {
  const home = homeScreenForTab(route.name);
  const stack = route.state;
  if (!home || !stack?.routes?.length || typeof stack.key !== 'string') return false;
  const current = stack.routes[stack.index ?? stack.routes.length - 1];
  if (!current || current.name === home) return false;
  const action = stack.routes.some((item) => item.name === home)
    ? StackActions.popTo(home)
    : CommonActions.reset({ index: 0, routes: [{ name: home }] });
  navigation.dispatch({ ...action, target: stack.key });
  return true;
}

/** Chrome text grows with the system size up to 1.3× so the bar never covers content. */
const CHROME_MAX_FONT_SCALE = 1.3;
/** Figma Tab component: the selected tab sits on a soft-green rounded rect behind icon and label. */
const INDICATOR_WIDTH = 60;
const INDICATOR_HEIGHT = 50;
const INDICATOR_TOP = 4;

type TabLayout = { x: number; width: number; height: number };

/**
 * App bottom navigation (Figma 2026-12: 今天｜課務｜校園｜交流｜我的).
 * The assistant is not a tab: every screen opens it from the top bar's 「問 nuni」.
 *
 * - The bar sits in normal layout flow under the tab scenes, so a taller bar (large
 *   text, home indicator) shortens the scene instead of covering its last rows.
 * - One soft-green pill springs to the selected tab (snappy spring, native driver);
 *   with reduced motion it moves at once. Tabs themselves never slide.
 * - The selected tab shows a filled icon, the brand colour and the pill; the
 *   label keeps one weight so the row never shifts.
 * - A selection haptic plays only when the selected tab actually changes.
 * - Tapping the selected tab from a deeper screen returns to that tab's home.
 * - 私訊未讀數顯示在交流分頁。
 */
export function CampusTabBar(props: BottomTabBarProps) {
  const permissions = usePermissions();
  // 「交流」內的訊息未讀徽章：即時訂閱自己的私訊未讀數
  const unreadMessages = useUnreadMessagingCount();
  const tabs = permissions.tabs;
  return <CampusTabBarView {...props} tabs={tabs} unreadMessages={unreadMessages} />;
}

export function CampusTabBarView({
  state,
  descriptors,
  navigation,
  tabs,
  unreadMessages,
}: BottomTabBarProps & { tabs: CampusTabItem[]; unreadMessages: number }) {
  useThemeVersion();
  const tabLabel = useTabLabel();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const haptics = useHaptics();
  const reportHeight = useContext(BottomTabBarHeightCallbackContext);

  const visibleRoutes = state.routes.filter((route) => tabs.some((tab) => tab.key === route.name));
  const focusedKey = state.routes[state.index]?.key;

  const [layouts, setLayouts] = useState<Record<string, TabLayout>>({});
  const measure = useCallback((key: string, event: LayoutChangeEvent) => {
    const { x, width, height } = event.nativeEvent.layout;
    setLayouts((previous) =>
      previous[key]?.x === x && previous[key]?.width === width && previous[key]?.height === height
        ? previous
        : { ...previous, [key]: { x, width, height } },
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
    const config = tabs.find((tab) => tab.key === route.name);
    const label = tabLabel(config?.label ?? route.name);
    const isConnect = route.name === '訊息';
    const showUnreadBadge = isConnect && unreadMessages > 0;
    const color = focused ? theme.colors.accent : theme.colors.textSecondary;

    return (
      <ActionPressable
        key={route.key}
        testID={`tab-${String(route.name)}`} // Maestro and native tests pin tab-Today to route name "Today".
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
          if (event.defaultPrevented) return;
          if (focused) {
            // Tapping the current tab from a screen deeper in it goes to that tab's home,
            // also when a cross-tab jump left a child screen at the bottom of the stack.
            returnToTabHome(navigation, route);
            return;
          }
          haptics.selection();
          // A deep link that opened only a child screen must not steal a first
          // visit to the tab home.
          const home = homeScreenForTab(route.name);
          const stackRoutes = state.routes.find((item) => item.key === route.key)?.state?.routes;
          const openedHome = !home || stackRoutes?.some((item) => item.name === home);
          if (home && !openedHome) {
            navigation.navigate(route.name, { screen: home });
            return;
          }
          navigation.navigate(route.name);
        }}
        onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
        style={({ pressed }) => [
          styles.item,
          {
            borderRadius: theme.radius.lg,
            // The sliding pill paints the selected background once it is measured;
            // the tab paints it itself only before that.
            backgroundColor: focused
              ? indicatorTarget === null
                ? theme.colors.accentSoft
                : 'transparent'
              : pressed
                ? theme.colors.surfaceInteractive
                : 'transparent',
          },
        ]}
      >
        <View style={styles.content}>
          <View>
            <AppActionIcon
              name={config?.icon ?? 'ic_tab_today'}
              size={24}
              fallback="ionicon"
              active={focused}
              color={color}
            />
            {isConnect ? (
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
          paddingBottom: Math.max(insets.bottom, 4),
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
            {
              backgroundColor: theme.colors.accentSoft,
              // Large text makes the tab taller; the pill keeps covering icon and label.
              height: Math.max(INDICATOR_HEIGHT, (focusedLayout?.height ?? 0) - INDICATOR_TOP * 2),
              transform: [{ translateX: indicatorX }],
            },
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
  item: { flex: 1, minHeight: 58 },
  content: { alignItems: 'center', gap: 2, paddingTop: 9, paddingBottom: 6, paddingHorizontal: 2 },
  indicator: {
    position: 'absolute',
    top: INDICATOR_TOP,
    left: 0,
    width: INDICATOR_WIDTH,
    height: INDICATOR_HEIGHT,
    borderRadius: 16,
  },
  label: {
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '500',
    letterSpacing: 0,
    textAlign: 'center',
  },
  badge: {
    position: 'absolute',
    top: -6,
    right: -12,
    minWidth: 18,
    // Grows with the 1.3× text cap instead of clipping the count.
    minHeight: 18,
    paddingHorizontal: 4,
    borderRadius: 9999,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
  },
  badgeText: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
});
