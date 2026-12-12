import React, { useContext } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { BottomTabBarHeightCallbackContext, type BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppActionIcon } from '../ui/AppActionIcon';
import type { GeneratedButtonIconId } from '../ui/generatedButtonIcons';
import { theme } from '../ui/theme';
import { useTabLabel } from '../i18n';
import { useThemeVersion } from '../ui/useThemeStyleSheet';

export type ShellTab = { key: string; label: string; icon: GeneratedButtonIconId };

/**
 * 學校殼層與公開殼層共用的分頁列：同樣的名稱、圖示與順序。
 * `shellTabOf` 把導覽 route key 換成學校殼層的分頁 key（公開殼層的 route key 不同，見 app/publicShell）。
 * 未讀徽章只在「交流」顯示，數字由呼叫端提供；公開殼層不讀任何學校訊息。
 * 選取的分頁與學校殼層相同：淡綠圓角底襯在圖示與名稱後（Figma Tab 元件）。
 */
export function ShellTabBar({
  state,
  descriptors,
  navigation,
  tabs,
  unreadMessages = 0,
  shellTabOf = (name) => name,
  testIDPrefix = 'tab-',
}: BottomTabBarProps & {
  tabs: readonly ShellTab[];
  unreadMessages?: number;
  shellTabOf?: (routeName: string) => string | null;
  testIDPrefix?: string;
}) {
  useThemeVersion();
  const tabLabel = useTabLabel();
  const insets = useSafeAreaInsets();
  const reportHeight = useContext(BottomTabBarHeightCallbackContext);

  const visibleRoutes = state.routes.filter((route) => {
    const key = shellTabOf(route.name);
    return !!key && tabs.some((tab) => tab.key === key);
  });

  const renderTab = (route: (typeof visibleRoutes)[number]) => {
    const originalIndex = state.routes.findIndex((r) => r.key === route.key);
    const { options } = descriptors[route.key];
    const focused = state.index === originalIndex;
    const shellKey = shellTabOf(route.name) ?? route.name;
    const config = tabs.find((t) => t.key === shellKey);
    const iconName = config?.icon ?? 'ic_tab_today';
    const showUnreadBadge = shellKey === '訊息' && unreadMessages > 0;
    const badgeLabel = unreadMessages > 99 ? '99+' : String(unreadMessages);

    return (
      <Pressable
        key={route.key}
        testID={`${testIDPrefix}${shellKey}`}
        accessibilityRole="tab"
        accessibilityState={focused ? { selected: true } : {}}
        accessibilityLabel={
          options.tabBarAccessibilityLabel ??
          `${tabLabel(config?.label ?? route.name)}${showUnreadBadge ? `，${unreadMessages} 則未讀訊息` : ''}`
        }
        onPress={() => {
          const event = navigation.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
          });
          if (!focused && !event.defaultPrevented) navigation.navigate(route.name);
        }}
        onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
        style={({ pressed }) => [
          tabStyles.item,
          { opacity: pressed ? 0.7 : 1 },
        ]}
      >
        <View
          style={[
            tabStyles.content,
            { backgroundColor: focused ? theme.colors.accentSoft : 'transparent' },
          ]}
        >
          <View>
            <AppActionIcon
              name={iconName}
              size={24}
              fallback="ionicon"
              active={focused}
              color={focused ? theme.colors.accent : theme.colors.textSecondary}
            />
            {showUnreadBadge ? (
              <View
                accessibilityLabel={`未讀訊息 ${unreadMessages} 則`}
                style={{
                  position: 'absolute',
                  top: -4,
                  right: -10,
                  minWidth: 16,
                  height: 16,
                  paddingHorizontal: 4,
                  borderRadius: 8,
                  backgroundColor: theme.colors.danger,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderWidth: 1.5,
                  borderColor: theme.colors.surface,
                }}
              >
                <Text style={{ color: theme.colors.onDanger, fontSize: 9, fontWeight: '700' }}>{badgeLabel}</Text>
              </View>
            ) : null}
          </View>
          <Text
            maxFontSizeMultiplier={1.3}
            style={{
              fontSize: 12,
              lineHeight: 18,
              fontWeight: '500',
              color: focused ? theme.colors.accent : theme.colors.textSecondary,
              letterSpacing: 0,
            }}
          >
            {tabLabel(config?.label ?? route.name)}
          </Text>
        </View>
      </Pressable>
    );
  };

  return (
    <View
      accessibilityRole="tablist"
      onLayout={(event) => reportHeight?.(event.nativeEvent.layout.height)}
      style={[
        tabStyles.bar,
        {
          paddingBottom: Math.max(insets.bottom, 4),
          paddingLeft: Math.max(insets.left, 6),
          paddingRight: Math.max(insets.right, 6),
          backgroundColor: theme.colors.surface,
          borderTopColor: theme.colors.border,
        },
      ]}
    >
      {visibleRoutes.map(renderTab)}
    </View>
  );
}

const tabStyles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  item: { flex: 1, minHeight: 58, alignItems: 'center', paddingTop: 4 },
  content: {
    alignItems: 'center',
    gap: 2,
    minWidth: 60,
    paddingTop: 5,
    paddingBottom: 4,
    paddingHorizontal: 4,
    borderRadius: 16,
  },
});
