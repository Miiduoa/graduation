import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ActionPressable } from '../ui/interactive/ActionPressable';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';

const CHROME_MAX_FONT_SCALE = 1.3;
const APP_TOP_BAR_HEIGHT = 56;

type AppTopBarProps = {
  leading: 'brand' | 'back';
  onBack?: () => void;
  onAsk?: () => void;
  onNotifications?: () => void;
  unreadCount?: number;
  askTestID?: string;
  backTestID?: string;
  backLabel?: string;
  notificationsTestID?: string;
};

export function AppTopBar({
  leading,
  onBack,
  onAsk,
  onNotifications,
  unreadCount = 0,
  askTestID = 'top-bar-ask',
  backTestID = 'top-bar-back',
  backLabel = '返回',
  notificationsTestID = 'top-bar-notifications',
}: AppTopBarProps) {
  useThemeVersion();
  const insets = useSafeAreaInsets();
  const unreadText = unreadCount > 99 ? '99+' : String(unreadCount);

  return (
    <View
      testID="app-top-bar"
      style={[
        styles.bar,
        {
          paddingTop: insets.top,
          paddingLeft: Math.max(insets.left, 0) + (leading === 'back' ? 12 : 20),
          paddingRight: Math.max(insets.right, 0) + 20,
          backgroundColor: theme.colors.bg,
        },
      ]}
    >
      <View style={styles.row}>
        {leading === 'back' ? (
          <ActionPressable
            testID={backTestID}
            accessibilityRole="button"
            accessibilityLabel={backLabel}
            onPress={onBack}
            pressScale={1}
            style={styles.iconButton}
          >
            <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
          </ActionPressable>
        ) : leading === 'brand' ? (
          <Text
            testID="top-bar-wordmark"
            accessibilityRole="header"
            accessibilityLabel="nuni"
            maxFontSizeMultiplier={CHROME_MAX_FONT_SCALE}
            style={[styles.wordmark, { color: theme.colors.accent }]}
          >
            nuni
          </Text>
        ) : null}
        <View style={styles.spacer} />
        {onAsk ? (
          <ActionPressable
            testID={askTestID}
            accessibilityRole="button"
            accessibilityLabel="問 nuni"
            accessibilityHint="開啟對話，請 nuni 幫你查詢或安排"
            onPress={onAsk}
            hitSlop={{ top: 4, bottom: 4 }}
            style={[styles.ask, { backgroundColor: theme.colors.accentSoft }]}
          >
            <Text
              maxFontSizeMultiplier={CHROME_MAX_FONT_SCALE}
              numberOfLines={1}
              style={[styles.askLabel, { color: theme.colors.accent }]}
            >
              問 nuni
            </Text>
          </ActionPressable>
        ) : null}
        {onNotifications ? (
          <ActionPressable
            testID={notificationsTestID}
            accessibilityRole="button"
            accessibilityLabel={unreadCount > 0 ? `通知，${unreadCount} 則未讀` : '開啟通知'}
            onPress={onNotifications}
            pressScale={1}
            style={styles.iconButton}
          >
            <View>
              <Ionicons name="notifications-outline" size={22} color={theme.colors.text} />
              {unreadCount > 0 ? (
                <View
                  testID="top-bar-unread"
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                  style={[
                    styles.badge,
                    { backgroundColor: theme.colors.danger, borderColor: theme.colors.bg },
                  ]}
                >
                  <Text
                    maxFontSizeMultiplier={CHROME_MAX_FONT_SCALE}
                    style={[styles.badgeText, { color: theme.colors.onDanger }]}
                  >
                    {unreadText}
                  </Text>
                </View>
              ) : null}
            </View>
          </ActionPressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { width: '100%' },
  row: {
    minHeight: APP_TOP_BAR_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  spacer: { flex: 1 },
  wordmark: { fontSize: 22, lineHeight: 30, fontWeight: '700', letterSpacing: 0 },
  iconButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
  },
  ask: {
    minHeight: 44,
    minWidth: 92,
    paddingHorizontal: 16,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  askLabel: { fontSize: 16, lineHeight: 24, fontWeight: '500', letterSpacing: 0 },
  badge: {
    position: 'absolute',
    top: -5,
    right: -9,
    minWidth: 16,
    minHeight: 16,
    paddingHorizontal: 4,
    borderRadius: 9999,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontSize: 9, lineHeight: 12, fontWeight: '700' },
});
