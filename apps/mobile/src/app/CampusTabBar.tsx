import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePermissions } from '../hooks/usePermissions';
import { AppActionIcon } from '../ui/AppActionIcon';
import { NuniPresenceOrb } from '../ui/NuniPresence';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { MESSAGE_TAB } from './tabsWithMessages';
import { barKeyForRoute, ME_TAB_KEY, NUNI_TAB_KEY, primaryTabsForRole } from './primaryTabs';
import { unreadBadgeLabel, useUnreadMessagingBadge } from './unreadMessagingBadge';

/**
 * 底部分頁列：今天｜nuni｜我。
 * 其他角色入口的 route 仍掛在分頁導覽裡（不顯示在這裡），由「我」的應用清單、
 * 對話回覆、深層連結與通知進入；位於這些入口時以「我」標示目前位置。
 */
export function CampusTabBar({ state, descriptors, navigation }: BottomTabBarProps) {
  useThemeVersion();
  const insets = useSafeAreaInsets();
  const permissions = usePermissions();
  // 交流收進「我」：未讀私訊數改標在「我」。
  const unreadDms = useUnreadMessagingBadge();
  const tabs = primaryTabsForRole(permissions.tabs);
  const focusedRoute = state.routes[state.index];
  const activeBarKey = focusedRoute ? barKeyForRoute(focusedRoute.name, tabs) : null;
  const messagesInApps = tabs.apps.some((tab) => tab.key === MESSAGE_TAB.key);

  return (
    <View
      testID="campus-tab-bar"
      style={[
        styles.bar,
        {
          paddingBottom: Math.max(insets.bottom, 4),
          paddingLeft: Math.max(insets.left, 6),
          paddingRight: Math.max(insets.right, 6),
          backgroundColor: theme.colors.bg,
          borderTopColor: theme.colors.border,
        },
      ]}
    >
      {tabs.bar.map((tab) => {
        const route = state.routes.find((candidate) => candidate.name === tab.key);
        if (!route) return null;
        const options = descriptors[route.key]?.options;
        const routeFocused = focusedRoute?.key === route.key;
        const selected = activeBarKey === tab.key;
        const showUnreadBadge = tab.key === ME_TAB_KEY && messagesInApps && unreadDms > 0;
        const color = selected ? theme.colors.text : theme.colors.textSecondary;
        const spoken = tab.key === NUNI_TAB_KEY ? 'nuni 對話' : tab.label;
        return (
          <Pressable
            key={route.key}
            testID={`tab-${String(route.name)}`}
            accessibilityRole="tab"
            accessibilityState={selected ? { selected: true } : {}}
            accessibilityLabel={
              options?.tabBarAccessibilityLabel ??
              `${spoken}${showUnreadBadge ? `，${unreadDms} 則未讀訊息` : ''}`
            }
            accessibilityHint={selected && !routeFocused ? '回到「我」的應用清單' : undefined}
            onPress={() => {
              const event = navigation.emit({
                type: 'tabPress',
                target: route.key,
                canPreventDefault: true,
              });
              if (!routeFocused && !event.defaultPrevented) navigation.navigate(route.name);
            }}
            onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
            style={({ pressed }) => [
              styles.item,
              { backgroundColor: pressed ? theme.colors.surfaceInteractive : 'transparent' },
            ]}
          >
            <View style={styles.content}>
              <View
                style={[styles.indicator, { backgroundColor: selected ? theme.colors.text : 'transparent' }]}
              />
              <View style={styles.iconSlot}>
                {tab.icon ? (
                  <AppActionIcon name={tab.icon} size={21} fallback="ionicon" color={color} />
                ) : (
                  <NuniPresenceOrb
                    testID="tab-nuni-mark"
                    size={22}
                    state="rest"
                    tone={selected ? 'presence' : 'neutral'}
                  />
                )}
                {showUnreadBadge ? (
                  <View
                    testID="tab-unread-badge"
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                    style={[
                      styles.badge,
                      { backgroundColor: theme.colors.danger, borderColor: theme.colors.bg },
                    ]}
                  >
                    <Text style={[styles.badgeText, { color: theme.colors.onDanger }]}>
                      {unreadBadgeLabel(unreadDms)}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text
                style={{
                  fontSize: 11,
                  lineHeight: 15,
                  fontWeight: selected ? '700' : '500',
                  color,
                  letterSpacing: 0,
                }}
              >
                {tab.label}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  item: { flex: 1, minHeight: 56 },
  content: { alignItems: 'center', gap: 3, paddingBottom: 4, paddingHorizontal: 2 },
  indicator: { width: 20, height: 2, marginBottom: 4, borderRadius: 1 },
  iconSlot: { minWidth: 22, minHeight: 22, alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute',
    top: -4,
    right: -12,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
  },
  badgeText: { fontSize: 9, fontWeight: '700' },
});
