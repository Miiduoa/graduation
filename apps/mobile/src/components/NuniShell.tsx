import React, { type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';

/** Consume the top inset once, above the navigator. The tab bar still owns the bottom inset. */
export function NuniShell({
  children,
  asking,
  onAsk,
  onNotifications,
  guest = false,
}: {
  children: ReactNode;
  asking: boolean;
  onAsk: () => void;
  onNotifications: () => void;
  guest?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const s = useThemeStyleSheet(createStyles);
  const bodyInsets = React.useMemo(() => ({ ...insets, top: 0 }), [insets]);
  return (
    <View style={[s.page, { paddingTop: insets.top }]}>
      <View style={[s.toolbar, { marginLeft: insets.left, marginRight: insets.right }]}>
        <Text allowFontScaling={false} style={s.brand}>
          nuni
        </Text>
        <ActionPressable
          accessibilityRole="button"
          testID={guest ? 'public-nuni-ask' : 'nuni-ask'}
          accessibilityLabel={asking ? '關閉問 nuni' : '問 nuni'}
          onPress={onAsk}
          style={({ pressed }) => [s.ask, pressed && s.pressed]}
        >
          <Text maxFontSizeMultiplier={1.4} style={s.label}>
            {asking ? '返回' : '問 nuni'}
          </Text>
        </ActionPressable>
        <ActionPressable
          accessibilityRole="button"
          testID={guest ? 'public-nuni-notifications' : 'nuni-notifications'}
          accessibilityLabel="開啟通知"
          onPress={onNotifications}
          style={({ pressed }) => [s.bell, pressed && s.pressed]}
        >
          <Ionicons name="notifications-outline" size={23} color={theme.colors.text} />
        </ActionPressable>
      </View>
      <SafeAreaInsetsContext.Provider value={bodyInsets}>{children}</SafeAreaInsetsContext.Provider>
    </View>
  );
}

const createStyles = () =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: theme.colors.bg },
    toolbar: {
      flexDirection: 'row',
      paddingLeft: 20,
      paddingRight: 18,
      alignItems: 'center',
      gap: 9,
      paddingVertical: 6,
    },
    brand: { flex: 1, color: theme.colors.accent, fontSize: 29, lineHeight: 36, fontWeight: '800' },
    ask: {
      minHeight: 52,
      minWidth: 92,
      paddingHorizontal: 16,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.colors.accentSoft,
    },
    label: { color: theme.colors.accent, fontSize: 16, lineHeight: 24, fontWeight: '600' },
    bell: {
      minWidth: 44,
      minHeight: 52,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 16,
    },
    pressed: { backgroundColor: theme.colors.surfaceInteractiveStrong },
  });
